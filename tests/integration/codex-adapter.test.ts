import type { ActionResolution } from '../../src/shared/types.js';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CodexAdapter,
  type AdapterEvent,
  type CodexAdapterOptions,
} from '../../src/codex/adapter.js';
import { mapItem, mapThread, permissionSettings } from '../../src/codex/mapping.js';
import type { Thread } from '../../src/codex/generated/v2/Thread.js';
import type { ThreadItem } from '../../src/codex/generated/v2/ThreadItem.js';
import type { SimulatorOptions } from '../fixtures/app-server.js';
import { captureLogger } from '../fixtures/logging.js';
import { withLogContext } from '../../src/logging/context.js';
const adapters: CodexAdapter[] = [];
const dirs: string[] = [];
async function messages(dir: string): Promise<Record<string, unknown>[]> {
  const text = await readFile(join(dir, 'requests.jsonl'), 'utf8');
  // Background helper requests can append while readFile is in flight. Parse only complete
  // JSONL records; malformed completed records must still fail the test.
  return text
    .slice(0, text.lastIndexOf('\n') + 1)
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}
afterEach(async () => {
  await Promise.all(adapters.splice(0).map((adapter) => adapter.stop()));
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function fixture(
  options: SimulatorOptions = {},
  timeout = 5000,
  overrides: Partial<CodexAdapterOptions> = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'codex-adapter-'));
  dirs.push(dir);
  const adapter = new CodexAdapter({
    binary: process.execPath,
    args: [
      '--import',
      'tsx',
      resolve('tests/fixtures/app-server.ts'),
      '--options',
      JSON.stringify({ ...options, logPath: join(dir, 'requests.jsonl') }),
    ],
    requestTimeoutMs: timeout,
    ...overrides,
  });
  adapters.push(adapter);
  const events: AdapterEvent[] = [];
  adapter.onEvent((event) => events.push(event));
  await adapter.start();
  return {
    adapter,
    events,
    dir,
    requests: async () =>
      (await messages(dir)) as { method: string; params: Record<string, unknown> }[],
  };
}
async function replies(
  dir: string,
): Promise<{ id: string | number; result?: unknown; error?: unknown }[]> {
  return (await messages(dir)).filter((message) => !Object.hasOwn(message, 'method')) as {
    id: string | number;
    result?: unknown;
    error?: unknown;
  }[];
}
async function waitFor<T>(get: () => T | undefined): Promise<T> {
  for (let i = 0; i < 150; i++) {
    const value = get();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for simulator event');
}

describe('verified protocol adapter with a real subprocess', () => {
  it('rechecks the session provider for media and never dispatches unsupported input', async () => {
    const { adapter, requests, dir } = await fixture({
      codexVersion: '0.180.0',
      modelProvider: 'current',
      threadModelProviders: ['old'],
      providerModels: {
        current: [{ id: 'simulated-model', efforts: ['medium'] }],
        old: [
          {
            id: 'simulated-model',
            efforts: ['medium'],
            inputModalities: ['text', 'image', 'audio'],
          },
          { id: 'silent', efforts: ['medium'], inputModalities: ['text'] },
        ],
      },
    });
    const thread = await adapter.createThread(dir);
    expect(thread.runtimeSettings?.modelCatalog?.models[0]?.inputModalities).toEqual([
      'text',
      'image',
      'audio',
    ]);
    const audio = [{ kind: 'audio' as const, path: join(dir, 'upload.wav') }];
    const send = (model?: string) =>
      adapter.startTurn(
        thread.id,
        dir,
        '',
        model ? { model } : undefined,
        undefined,
        undefined,
        'message',
        undefined,
        audio,
      );
    await expect(send('silent')).rejects.toMatchObject({ code: 'AUDIO_INPUT_UNAVAILABLE' });
    await send();
    const calls = await requests();
    expect(
      calls.filter((call) => call.method === 'turn/start').map((call) => call.params.input),
    ).toEqual([[{ type: 'localAudio', path: audio[0]!.path }]]);
    expect(calls.filter((call) => call.method === 'model/list').at(-1)?.params.modelProvider).toBe(
      'old',
    );
    expect(calls.some((call) => call.method === 'mcpServerStatus/list')).toBe(false);
    await expect(
      adapter.steerTurn(thread.id, 'turn', '', undefined, 'second', [
        { kind: 'video', path: join(dir, 'upload.mp4') },
      ]),
    ).rejects.toMatchObject({ code: 'VIDEO_TOOL_UNAVAILABLE' });
    expect((await requests()).some((call) => call.method === 'turn/steer')).toBe(false);
  });
  it.each([null, 'retired-model'])(
    'does not infer effort or Fast from another catalog model when the effective model is %s',
    async (configModel) => {
      const { adapter, requests } = await fixture({
        codexVersion: '0.180.0',
        configModel,
      });
      await expect(adapter.createThread('/tmp', { serviceTier: 'fast' })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
      await expect(adapter.createThread('/tmp', { reasoningEffort: 'low' })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
      expect((await requests()).filter((entry) => entry.method === 'thread/start')).toHaveLength(0);
      await expect(adapter.createThread('/tmp')).resolves.toHaveProperty('id');
    },
  );
  it('forwards Persistent unchanged only for the provider advertising it on this model', async () => {
    const model = 'shared';
    const { adapter, requests } = await fixture({
      codexVersion: '0.180.0',
      modelProvider: 'primary',
      configModel: model,
      threadModelProviders: ['limited', 'primary'],
      providerModels: {
        primary: [{ id: model, efforts: ['medium', 'persistent'] }],
        limited: [{ id: model, efforts: ['medium'] }],
      },
    });
    const limited = await adapter.createThread('/tmp');
    const primary = await adapter.createThread('/tmp');
    const settings = { model, reasoningEffort: 'persistent' };
    await expect(adapter.startTurn(limited.id, '/tmp', 'blocked', settings)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
    await expect(
      adapter.saveModelDefaults({ ...settings, modelProvider: 'limited' }),
    ).resolves.toEqual({ status: 'threadOnly' });
    const snapshot = await adapter.readGlobalDefaults();
    await adapter.saveGlobalDefaults({
      version: snapshot.version,
      settings: { ...settings, permissionMode: null },
    });
    expect((await adapter.readGlobalDefaults()).settings).toMatchObject(settings);
    await adapter.startTurn(primary.id, '/tmp', 'allowed', settings);
    const calls = await requests();
    // Automatic title generation may already have started a turn on its own thread.
    const starts = calls.filter((entry) => entry.method === 'turn/start');
    expect(starts.filter((entry) => entry.params.threadId === limited.id)).toHaveLength(0);
    expect(starts.filter((entry) => entry.params.threadId === primary.id)).toMatchObject([
      { params: { effort: 'persistent' } },
    ]);
    expect(calls.filter((entry) => entry.method === 'config/batchWrite')).toMatchObject([
      {
        params: {
          edits: [
            { keyPath: 'model', value: model },
            { keyPath: 'model_reasoning_effort', value: 'persistent' },
          ],
        },
      },
    ]);
  });
  it('keeps a resumed provider catalog on every page and validates effort and Fast against that provider', async () => {
    const { adapter, requests } = await fixture({
      codexVersion: '0.180.0',
      modelProvider: 'current',
      threadModelProviders: ['old'],
      modelPageSize: 1,
      providerModels: {
        current: [{ id: 'current-only', efforts: ['low'], tiers: ['fast'] }],
        old: [
          { id: 'simulated-model', efforts: ['medium'] },
          { id: 'old-only', efforts: ['high'] },
        ],
      },
    });
    const thread = await adapter.createThread('/tmp');
    expect(thread.runtimeSettings?.modelCatalog).toMatchObject({
      provider: 'old',
      models: [{ id: 'simulated-model' }, { id: 'old-only' }],
    });
    expect((await adapter.readThread(thread.id)).runtimeSettings?.modelCatalog?.provider).toBe(
      'old',
    );
    await expect(
      adapter.startTurn(thread.id, '/tmp', 'wrong provider', { model: 'current-only' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      adapter.startTurn(thread.id, '/tmp', 'wrong tier', {
        model: 'old-only',
        serviceTier: 'fast',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      adapter.startTurn(thread.id, '/tmp', 'wrong effort', {
        model: 'old-only',
        reasoningEffort: 'low',
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await adapter.startTurn(thread.id, '/tmp', 'old provider', {
      model: 'old-only',
      reasoningEffort: 'high',
    });
    const calls = await requests();
    expect(
      calls.filter((entry) => entry.method === 'turn/start' && entry.params.threadId === thread.id),
    ).toHaveLength(1);
    const pages = calls.filter(
      (entry) => entry.method === 'model/list' && entry.params.cursor === '1',
    );
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.every((entry) => entry.params.modelProvider === 'old')).toBe(true);
    expect(
      (await adapter.resumeThread(thread.id, '/tmp')).runtimeSettings?.modelCatalog?.provider,
    ).toBe('old');
  });
  it('keeps history readable when its provider catalog fails, without borrowing the default catalog', async () => {
    const { adapter, requests } = await fixture({
      codexVersion: '0.180.0',
      modelProvider: 'current',
      threadModelProviders: ['old'],
      providerModelFailure: 'old',
    });
    const thread = await adapter.createThread('/tmp');
    expect((await adapter.readThread(thread.id)).runtimeSettings?.modelCatalog).toEqual({
      provider: 'old',
      models: [],
      unavailable: true,
    });
    await expect(
      adapter.startTurn(thread.id, '/tmp', 'blocked selection', { model: 'simulated-model' }),
    ).rejects.toMatchObject({ rpcCode: -32600 });
    expect((await requests()).filter((entry) => entry.method === 'turn/start')).toHaveLength(0);
  });
  it('does not persist a foreign provider selection as the new-session default, even for a shared model name', async () => {
    const { adapter, requests } = await fixture({
      codexVersion: '0.180.0',
      modelProvider: 'current',
    });
    expect(
      await adapter.saveModelDefaults({
        model: 'simulated-model',
        reasoningEffort: 'medium',
        modelProvider: 'old',
      }),
    ).toEqual({ status: 'threadOnly' });
    expect((await requests()).some((entry) => entry.method === 'config/batchWrite')).toBe(false);
    expect(
      await adapter.saveModelDefaults({
        model: 'simulated-model',
        reasoningEffort: 'medium',
        modelProvider: 'current',
      }),
    ).toEqual({ status: 'ok' });
    expect((await requests()).filter((entry) => entry.method === 'config/batchWrite')).toHaveLength(
      1,
    );
  });

  it('uses native fuzzy file search roots and cancels only its own token without starting another scan', async () => {
    const logs = captureLogger();
    const { adapter, dir, requests } = await fixture({}, 5000, { logger: logs.logger });
    await writeFile(join(dir, '中文 space.txt'), 'fixture');
    const result = await adapter.searchFiles(dir, '中文', new AbortController().signal);
    expect(result.files[0]).toMatchObject({
      root: dir,
      path: '中文 space.txt',
      match_type: 'file',
    });
    const controller = new AbortController();
    const pending = withLogContext({ requestId: 'file-request', threadId: 'file-thread' }, () =>
      adapter.searchFiles(dir, 'PRIVATE_FILE_QUERY', controller.signal),
    );
    withLogContext({ requestId: 'other-request', operationId: 'other-operation' }, () =>
      controller.abort(),
    );
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await expect
      .poll(
        async () =>
          (await requests()).filter((request) => request.method === 'fuzzyFileSearch').length,
      )
      .toBe(3);
    const searches = (await requests()).filter((request) => request.method === 'fuzzyFileSearch');
    expect(searches.at(-1)?.params).toEqual({
      query: '',
      roots: [],
      cancellationToken: searches.at(-2)?.params.cancellationToken,
    });
    expect(searches[0]?.params.cancellationToken).not.toBe(
      searches.at(-1)?.params.cancellationToken,
    );
    const cancelled = logs.records.find((record) => record.event === 'file_search.cancelled')!;
    expect(cancelled).toMatchObject({
      level: 20,
      requestId: 'file-request',
      threadId: 'file-thread',
      jobId: searches.at(-1)?.params.cancellationToken,
      reason: 'aborted',
    });
    const correlated = logs.records.filter((record) => record.jobId === cancelled.jobId);
    expect(correlated.filter((record) => record.event === 'rpc.started')).toHaveLength(2);
    expect(correlated.every((record) => record.requestId === 'file-request')).toBe(true);
    expect(correlated.every((record) => record.operationId === undefined)).toBe(true);
    const serialized = JSON.stringify(logs.records);
    for (const secret of ['PRIVATE_FILE_QUERY', '中文 space.txt', dir])
      expect(serialized).not.toContain(secret);
  });
  it.each(['account/read', 'model/list'])(
    'preserves the %s startup error in diagnostics after process cleanup',
    async (method) => {
      const adapter = new CodexAdapter({
        binary: process.execPath,
        args: [
          '--import',
          'tsx',
          resolve('tests/fixtures/app-server.ts'),
          '--options',
          JSON.stringify({ unsupportedMethod: method }),
        ],
      });
      adapters.push(adapter);
      const events: AdapterEvent[] = [];
      adapter.onEvent((event) => events.push(event));

      await expect(adapter.start()).rejects.toMatchObject({
        code: 'PROTOCOL_INCOMPATIBLE',
        message: 'Method not found',
      });
      expect(adapter.pid).toBeUndefined();
      expect(adapter.diagnostics()).toMatchObject({
        ready: false,
        connection: 'unavailable',
        error: 'Method not found',
      });
      expect(events.findLast((event) => event.type === 'runtime')).toMatchObject({
        diagnostics: { ready: false, error: 'Method not found' },
      });
      await adapter.stop();
      expect(adapter.diagnostics().error).toBe('Method not found');
    },
  );
  it.each([false, true])(
    'retries an initial handshake failure unless explicitly stopped (stop: %s)',
    async (stop) => {
      const dir = await mkdtemp(join(tmpdir(), 'codex-startup-'));
      dirs.push(dir);
      const logPath = join(dir, 'requests.jsonl');
      const adapter = new CodexAdapter({
        binary: process.execPath,
        args: [
          '--import',
          'tsx',
          resolve('tests/fixtures/app-server.ts'),
          '--options',
          JSON.stringify({ initializeFailureOncePath: join(dir, 'failed'), logPath }),
        ],
      });
      adapters.push(adapter);
      await expect(adapter.start()).rejects.toMatchObject({
        code: 'CODEX_REQUEST_FAILED',
        message: 'Temporary initialization failure',
      });
      expect(adapter.diagnostics().error).toBe('Temporary initialization failure');
      const epoch = adapter.epoch;
      if (stop) {
        await adapter.stop();
        await new Promise((resolve) => setTimeout(resolve, 1200));
        expect(adapter.ready).toBe(false);
        expect(adapter.epoch).toBe(epoch);
      } else {
        await expect.poll(() => adapter.ready, { timeout: 5000 }).toBe(true);
        expect(adapter.epoch).not.toBe(epoch);
        expect(adapter.diagnostics()).toMatchObject({ connection: 'ready', error: undefined });
      }
      const requests = (await readFile(logPath, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { method: string });
      expect(requests.filter((request) => request.method === 'initialize')).toHaveLength(
        stop ? 1 : 2,
      );
      expect(requests.some((request) => request.method === 'turn/start')).toBe(false);
    },
  );
  it('does not restart a healthy process when a duplicate start is rejected', async () => {
    const { adapter, requests } = await fixture();
    const pid = adapter.pid;
    const epoch = adapter.epoch;
    await expect(adapter.start()).rejects.toMatchObject({ code: 'CODEX_BUSY' });
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(adapter.ready).toBe(true);
    expect(adapter.pid).toBe(pid);
    expect(adapter.epoch).toBe(epoch);
    expect((await requests()).filter((request) => request.method === 'initialize')).toHaveLength(1);
  });
  it('waits for terminal evidence after an interrupt receipt and rejects steering the finished turn', async () => {
    const { adapter, events, requests } = await fixture({
      approval: 'command',
      interruptCompletionDelayMs: 200,
    });
    const thread = await adapter.createThread('/tmp');
    const turn = await adapter.startTurn(thread.id, thread.cwd, 'wait for approval');
    const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
    if (incoming.type !== 'action') throw new Error('Wrong event');
    await adapter.interruptTurn(thread.id, turn.id);
    expect(
      events.some((event) => event.type === 'turn' && event.turn.status === 'interrupted'),
    ).toBe(false);
    expect((await adapter.readThread(thread.id)).turns[0]?.status).toBe('running');
    await waitFor(() =>
      events.find((event) => event.type === 'turn' && event.turn.status === 'interrupted'),
    );
    await expect(
      adapter.respond(incoming.action.actionId, { decision: 'accept' }),
    ).rejects.toMatchObject({ code: 'ACTION_EXPIRED' });
    await expect(adapter.steerTurn(thread.id, turn.id, 'keep this draft')).rejects.toMatchObject({
      code: 'CODEX_REQUEST_FAILED',
    });
    expect(
      (await requests()).filter(
        (request) => request.method === 'turn/start' && request.params.threadId === thread.id,
      ),
    ).toHaveLength(1);
    expect(
      (await requests()).find((request) => request.method === 'turn/steer')?.params.expectedTurnId,
    ).toBe(turn.id);
  });
  it.each([false, true])(
    'distinguishes unloaded history from unfinished work after restarting (paginated: %s)',
    async (paginated) => {
      const dir = await mkdtemp(join(tmpdir(), 'codex-restart-'));
      dirs.push(dir);
      const { adapter, events } = await fixture({
        paginated,
        historyPath: join(dir, 'history.json'),
      });
      const empty = await adapter.createThread('/tmp');
      const finished = await adapter.createThread('/tmp');
      const turn = await adapter.startTurn(finished.id, finished.cwd, 'saved task');
      await waitFor(() =>
        events.find(
          (event) =>
            event.type === 'turn' && event.turn.id === turn.id && event.turn.status === 'completed',
        ),
      );
      const unfinished = await adapter.createThread('/tmp');
      await adapter.startTurn(unfinished.id, unfinished.cwd, '[approval] unfinished task');
      await adapter.stop();
      await adapter.start();
      expect((await adapter.listThreads('/tmp')).data.map((thread) => thread.status)).toEqual([
        'idle',
        'idle',
        'idle',
      ]);
      expect((await adapter.readThread(empty.id)).status).toBe('idle');
      expect((await adapter.readThread(finished.id)).status).toBe('completed');
      expect((await adapter.readThreadMetadata(finished.id)).status).toBe('idle');
      expect((await adapter.readThread(unfinished.id)).status).toBe('unknown');
      expect((await adapter.readThread(unfinished.id)).turns.at(-1)?.status).toBe('running');
    },
  );

  it('retains async questions through live events and history without creating a blocking RPC action', async () => {
    const { adapter, events, requests } = await fixture();
    const thread = await adapter.createThread('/tmp');
    const turn = await adapter.startTurn(thread.id, '/tmp', '[async-questions-running]');
    const incoming = await waitFor(() =>
      events.find((event) => event.type === 'item' && event.item.questions?.length),
    );
    if (incoming.type !== 'item') throw new Error('Wrong event');
    expect(incoming.item.delivery).toBe('async');
    expect(incoming.item.questions).toHaveLength(2);
    expect(events.some((event) => event.type === 'action')).toBe(false);
    const history = await adapter.readThread(thread.id);
    expect(history.turns[0]!.status).toBe('running');
    expect(history.turns[0]!.items.find((item) => item.id === incoming.item.id)!.questions).toEqual(
      incoming.item.questions,
    );
    await adapter.steerTurn(thread.id, turn.id, '继续执行');
    await waitFor(() =>
      events.find((event) => event.type === 'turn' && event.turn.status === 'completed'),
    );
    expect((await requests()).filter((request) => request.method === 'turn/steer')).toHaveLength(1);
  });
  it('preserves creator identity separately from source in creation, notifications and history', async () => {
    const { adapter, events } = await fixture();
    const thread = await adapter.createThread('/tmp');
    const identity = { id: thread.id, source: 'vscode', originator: 'codex_web_ui' };
    expect(thread).toMatchObject(identity);
    expect(events).toContainEqual(
      expect.objectContaining({ type: 'thread', thread: expect.objectContaining(identity) }),
    );
    expect(await adapter.readThreadMetadata(thread.id)).toMatchObject(identity);
    expect(await adapter.readThread(thread.id)).toMatchObject(identity);
    expect((await adapter.listThreads('/tmp')).data).toContainEqual(
      expect.objectContaining(identity),
    );
  });

  it.each([null, undefined])(
    'keeps a missing creator unknown (%s) without deriving it from source',
    (originator) => {
      const thread = {
        id: 'legacy',
        cwd: '/tmp',
        source: 'vscode',
        status: { type: 'idle' },
        turns: [],
        updatedAt: 0,
        ...(originator === undefined ? {} : { originator }),
      } as unknown as Thread;
      expect(mapThread(thread)).toMatchObject({ source: 'vscode', originator: null });
    },
  );
  it('persists the model and effort as one native config edit without changing existing threads or permissions', async () => {
    const { adapter, requests } = await fixture({ models: ['simulated-model', 'other-model'] });
    const previous = await adapter.createThread('/tmp');
    const before = previous.runtimeSettings;
    expect(
      await adapter.saveModelDefaults({ model: 'other-model', reasoningEffort: 'high' }),
    ).toEqual({ status: 'ok' });
    expect(
      (await requests()).filter((entry) => entry.method === 'config/batchWrite'),
    ).toMatchObject([
      {
        method: 'config/batchWrite',
        params: {
          edits: [
            { keyPath: 'model', value: 'other-model', mergeStrategy: 'replace' },
            { keyPath: 'model_reasoning_effort', value: 'high', mergeStrategy: 'replace' },
          ],
          reloadUserConfig: false,
        },
      },
    ]);
    expect(await adapter.readRuntimeSettings('/tmp')).toMatchObject({
      model: 'other-model',
      reasoningEffort: 'high',
      sandbox: 'read-only',
      approvalReviewer: 'user',
    });
    expect((await adapter.createThread('/tmp')).runtimeSettings).toMatchObject({
      model: 'other-model',
      reasoningEffort: 'high',
      permissionMode: 'read-only',
    });
    expect((await adapter.readThread(previous.id)).runtimeSettings).toMatchObject({
      model: before!.model,
      reasoningEffort: before!.reasoningEffort,
    });
  });

  it('clears an explicit effort when saving a model default and reports overridden writes without exposing config metadata', async () => {
    const { adapter } = await fixture({ configWriteStatus: 'okOverridden' });
    expect(
      await adapter.saveModelDefaults({ model: 'simulated-model', reasoningEffort: null }),
    ).toEqual({ status: 'okOverridden' });
    expect((await adapter.readRuntimeSettings('/tmp')).reasoningEffort).toBeNull();
  });

  it('rejects invalid pairs before writing and leaves execution available if config writes are unsupported', async () => {
    const { adapter, requests } = await fixture();
    for (const settings of [
      { model: 'missing', reasoningEffort: 'high' },
      { model: 'simulated-model', reasoningEffort: 'missing' },
    ])
      await expect(adapter.saveModelDefaults(settings)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    expect((await requests()).some((entry) => entry.method === 'config/batchWrite')).toBe(false);
    const unsupported = (await fixture({ unsupportedMethod: 'config/batchWrite' })).adapter;
    await expect(
      unsupported.saveModelDefaults({ model: 'simulated-model', reasoningEffort: 'high' }),
    ).rejects.toMatchObject({ code: 'PROTOCOL_INCOMPATIBLE' });
    expect(unsupported.ready).toBe(true);
    expect((await unsupported.createThread('/tmp')).runtimeSettings?.reasoningEffort).toBe(
      'medium',
    );
  });

  it('does not replace defaults when the owning server rejects a config write', async () => {
    const { adapter } = await fixture({ configWriteFailure: true });
    await expect(
      adapter.saveModelDefaults({ model: 'simulated-model', reasoningEffort: 'high' }),
    ).rejects.toThrow('not writable');
    expect((await adapter.readRuntimeSettings('/tmp')).reasoningEffort).toBe('medium');
  });

  it('keeps metadata history evidence without turns and identifies missing saved IDs', async () => {
    const { adapter } = await fixture();
    const empty = await adapter.createThread('/tmp');
    expect(await adapter.readThreadMetadata(empty.id)).toMatchObject({
      hasMessages: false,
      turns: [],
    });
    await adapter.startTurn(empty.id, '/tmp', 'saved message');
    expect(await adapter.readThreadMetadata(empty.id)).toMatchObject({
      hasMessages: true,
      turns: [],
    });
    for (const read of [adapter.readThread.bind(adapter), adapter.readThreadMetadata.bind(adapter)])
      await expect(read('missing-thread')).rejects.toMatchObject({
        code: 'THREAD_NOT_FOUND',
        status: 404,
      });
  });

  it.each([
    [9, 142],
    [1, 1279],
  ])(
    'loads and resumes oversized history (%i turns, %i items each) within the old 8 MiB limit',
    async (turns, itemsPerTurn) => {
      const { adapter, requests } = await fixture(
        {
          paginated: true,
          history: { turns, itemsPerTurn, itemBytes: 7000 },
        },
        5000,
        { maxLineBytes: 8 * 1024 * 1024 },
      );
      const thread = await adapter.createThread('/tmp');
      const history = await adapter.readThread(thread.id);
      expect(history.turns).toHaveLength(turns);
      for (const turn of history.turns) {
        expect(turn.items).toHaveLength(itemsPerTurn);
        expect(turn.items.every((item) => item.output?.length === 7000)).toBe(true);
      }
      expect((await adapter.resumeThread(thread.id, thread.cwd)).turns).toEqual(history.turns);
      expect(adapter.ready).toBe(true);
      const calls = await requests();
      expect(
        calls
          .filter((call) => call.method === 'thread/turns/list')
          .every((call) => call.params.itemsView === 'summary'),
      ).toBe(true);
      expect(
        calls
          .filter((call) => call.method === 'thread/items/list')
          .every((call) => call.params.limit === 20),
      ).toBe(true);
      expect(calls.find((call) => call.method === 'thread/resume')?.params.excludeTurns).toBe(true);
    },
  );
  it('falls back to full history for one thread without disabling pagination for others', async () => {
    const { logger, records } = captureLogger();
    const { adapter } = await fixture(
      {
        paginated: true,
        history: { turns: 5, itemsPerTurn: 2, itemBytes: 10 },
        historyPageSize: 2,
        unsupportedTurnPaginationForName: 'Unsupported history',
      },
      5000,
      { logger },
    );
    const first = await adapter.createThread('/tmp');
    const second = await adapter.createThread('/tmp');
    const recent = await adapter.readThreadPage(first.id);
    const cursor = recent.history?.olderCursor;
    expect(cursor).toBeTruthy();
    await adapter.renameThread(first.id, 'Unsupported history');

    await expect(adapter.readThreadPage(first.id, cursor!)).rejects.toMatchObject({
      code: 'HISTORY_CURSOR_EXPIRED',
    });
    const fallback = await adapter.readThreadPage(first.id);
    expect(fallback.turns).toHaveLength(5);
    expect(fallback.turns.slice(-2)).toEqual(recent.turns);
    expect(fallback.history?.olderCursor).toBeFalsy();
    expect((await adapter.readThread(first.id)).turns).toEqual(fallback.turns);
    expect((await adapter.readExecutionHistory(first.id, fallback.turns[0]!.id)).turns).toEqual(
      fallback.turns,
    );
    expect((await adapter.resumeThread(first.id, first.cwd)).turns).toEqual(fallback.turns);
    expect((await adapter.readThreadPage(second.id)).turns).toHaveLength(2);
    expect(adapter.diagnostics().capabilities).toContain('thread/turns/list');
    const unavailable = records.filter(
      (record) => record.event === 'codex.history_pagination_unavailable',
    );
    expect(unavailable).toHaveLength(5);
    for (const record of unavailable)
      expect(record).toMatchObject({
        threadId: first.id,
        codexEpoch: adapter.epoch,
        errorCode: 'PROTOCOL_INCOMPATIBLE',
        rpcCode: -32601,
      });
    expect(JSON.stringify(unavailable)).not.toContain('paginated_threads is not supported yet');
  });

  it.each(['thread/turns/list', 'thread/items/list'])(
    'keeps using the full read when the server does not implement %s',
    async (unsupportedMethod) => {
      const { adapter, requests } = await fixture({
        paginated: true,
        history: { turns: 3, itemsPerTurn: 2, itemBytes: 10 },
        unsupportedMethod,
      });
      const thread = await adapter.createThread('/tmp');
      const { turns } = await adapter.readThreadPage(thread.id);
      expect(turns).toHaveLength(3);
      expect(turns.every((turn) => turn.items.length >= 2)).toBe(true);
      const paginationRequests = async () =>
        (await requests()).filter((entry) => entry.method === unsupportedMethod);
      const initialAttempts = (await paginationRequests()).length;
      expect(initialAttempts).toBeGreaterThan(0);
      expect((await adapter.readThread(thread.id)).turns).toEqual(turns);
      expect(await paginationRequests()).toHaveLength(initialAttempts);
    },
  );

  it('retains legacy history above 8 MiB with the new bounded default', async () => {
    const { adapter } = await fixture({
      history: { turns: 1, itemsPerTurn: 1, itemBytes: 9 * 1024 * 1024 },
    });
    const thread = await adapter.createThread('/tmp');
    expect(
      (await adapter.resumeThread(thread.id, thread.cwd)).turns[0]?.items[0]?.output?.length,
    ).toBe(9 * 1024 * 1024);
    expect(adapter.ready).toBe(true);
  });
  it('recovers from an oversized frame with a new epoch without replaying a turn', async () => {
    const { adapter, requests } = await fixture({ hugeLineBytes: 4096 }, 5000, {
      maxLineBytes: 2048,
    });
    const thread = await adapter.createThread('/tmp');
    const epoch = adapter.epoch;
    await expect(adapter.startTurn(thread.id, thread.cwd, 'private prompt')).rejects.toMatchObject({
      code: 'PROTOCOL_ERROR',
      uncertain: true,
      details: {
        maxLineBytes: 2048,
        pendingRequests: [expect.objectContaining({ method: 'turn/start' })],
      },
    });
    // Recovery includes the one-second restart backoff and a real subprocess handshake.
    await expect
      .poll(() => adapter.ready && adapter.epoch !== epoch, { timeout: 10_000 })
      .toBe(true);
    expect(await adapter.createThread('/tmp')).toHaveProperty('id');
    expect((await requests()).filter((call) => call.method === 'turn/start')).toHaveLength(1);
  });
  it('cancels a scheduled restart when stopped explicitly', async () => {
    const { adapter, requests } = await fixture({ crashAfterDispatch: true });
    const thread = await adapter.createThread('/tmp');
    await expect(adapter.startTurn(thread.id, thread.cwd, 'crash')).rejects.toMatchObject({
      uncertain: true,
    });
    await adapter.stop();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(adapter.ready).toBe(false);
    expect((await requests()).filter((call) => call.method === 'initialize')).toHaveLength(1);
  });
  it.each([false, true])(
    'uses native archive/list/unarchive for paginated=%s without relying on rollout paths',
    async (paginated) => {
      const { adapter, events, requests } = await fixture({ paginated });
      const thread = await adapter.createThread('/tmp');
      await adapter.archiveThread(thread.id);
      expect((await adapter.listThreads('/tmp')).data).toEqual([]);
      expect((await adapter.listThreads('/tmp', undefined, true)).data).toMatchObject([
        { id: thread.id, archived: true },
      ]);
      expect(await adapter.readThread(thread.id)).toMatchObject({ archived: true });
      expect(await adapter.readThreadMetadata(thread.id)).toMatchObject({ archived: true });
      expect(events).toContainEqual({ type: 'threadArchive', threadId: thread.id, archived: true });
      expect(await adapter.unarchiveThread(thread.id)).toMatchObject({
        id: thread.id,
        archived: false,
      });
      expect(await adapter.readThread(thread.id)).toMatchObject({ archived: false });
      const calls = await requests();
      expect(calls.filter((entry) => entry.method === 'thread/archive')).toHaveLength(1);
      expect(calls.filter((entry) => entry.method === 'thread/unarchive')).toHaveLength(1);
      const indexed = calls.filter(
        (entry) => entry.method === 'thread/list' && entry.params.includedThreadIds,
      );
      expect(indexed.map((entry) => entry.params.archived)).toEqual([true, true, true, false]);
      for (const entry of indexed) {
        expect(entry.params).toMatchObject({
          cwd: '/tmp',
          includedThreadIds: [thread.id],
          useStateDbOnly: true,
          limit: 1,
        });
      }
      expect(
        calls.filter((entry) => entry.method === 'thread/list' && !entry.params.includedThreadIds),
      ).toHaveLength(2);
    },
  );

  it.each([
    ['missing', [true, false], 'thread_not_indexed'],
    ['unavailable', [true], 'state_db_unavailable'],
  ] as const)(
    'falls back to native archive discovery if the thread index is %s',
    async (archiveIndex, filters, reason) => {
      const logs = captureLogger();
      const { adapter, requests } = await fixture({ archiveIndex, paginated: true }, 5000, {
        logger: logs.logger,
      });
      const thread = await adapter.createThread('/tmp/project');
      await adapter.archiveThread(thread.id);
      expect(await adapter.readThreadMetadata(thread.id)).toMatchObject({ archived: true });
      const lookups = (await requests()).filter((entry) => entry.method === 'thread/list');
      expect(
        lookups.map((entry) => [entry.params.includedThreadIds, entry.params.archived]),
      ).toEqual([...filters.map((archived) => [[thread.id], archived]), [undefined, true]]);
      expect(
        logs.records.find((entry) => entry.event === 'codex.archive_lookup_fallback'),
      ).toMatchObject({
        threadId: thread.id,
        codexEpoch: adapter.epoch,
        reason,
      });
    },
  );

  it('keeps archive discovery on older app-servers that ignore includedThreadIds', async () => {
    const { adapter, requests } = await fixture({ codexVersion: '0.170.0' });
    const thread = await adapter.createThread('/tmp/project');
    await adapter.archiveThread(thread.id);
    expect(await adapter.readThreadMetadata(thread.id)).toMatchObject({ archived: true });
    const lookups = (await requests()).filter((entry) => entry.method === 'thread/list');
    expect(lookups).toHaveLength(1);
    expect(lookups[0]?.params).toMatchObject({ cwd: '/tmp/project', archived: true, limit: 100 });
    expect(lookups[0]?.params).not.toHaveProperty('includedThreadIds');
  });

  it('archives when an unrelated helper unloads after the loaded-thread snapshot', async () => {
    const { adapter } = await fixture({ vanishedLoadedThread: true });
    const thread = await adapter.createThread('/tmp/project');
    await adapter.archiveThread(thread.id);
    expect(await adapter.readThreadMetadata(thread.id)).toMatchObject({ archived: true });
  });

  it('does not send archive for an idle parent with an active spawned descendant', async () => {
    const { adapter, requests } = await fixture({ activeArchiveDescendant: true });
    const thread = await adapter.createThread('/tmp');
    await expect(adapter.archiveThread(thread.id)).rejects.toMatchObject({ code: 'THREAD_BUSY' });
    expect((await requests()).some((entry) => entry.method === 'thread/archive')).toBe(false);
  });

  it('reports unsupported native archive and removes its capability without a local fallback', async () => {
    const { adapter } = await fixture({ unsupportedMethod: 'thread/archive' });
    const thread = await adapter.createThread('/tmp');
    await expect(adapter.archiveThread(thread.id)).rejects.toBeDefined();
    expect(adapter.diagnostics().capabilities).not.toContain('thread/archive');
    expect(await adapter.readThread(thread.id)).toMatchObject({ archived: false });
  });

  it.each([
    [-32600, 'thread {threadId} already has an active writer', 'THREAD_IN_USE'],
    [-32600, 'thread another-thread already has an active writer', 'CODEX_REQUEST_FAILED'],
    [-32600, 'Invalid history format', 'CODEX_REQUEST_FAILED'],
    [-32000, 'thread {threadId} already has an active writer', 'CODEX_REQUEST_FAILED'],
  ] as const)(
    'maps only the exact resume writer conflict (%s, %s)',
    async (code, message, expected) => {
      const { adapter } = await fixture({ resumeFailure: { code, message } });
      const thread = await adapter.createThread('/tmp');
      await expect(adapter.resumeThread(thread.id, thread.cwd)).rejects.toMatchObject({
        code: expected,
      });
    },
  );

  it('sends image-only turns and text-plus-image steering as native image input, and restores history', async () => {
    const { adapter, requests } = await fixture({ turnDelayMs: 2000 });
    const image = `data:image/png;base64,${Buffer.alloc(4 * 1024 * 1024).toString('base64')}`;
    const images = [image, ...Array<string>(4).fill('data:image/png;base64,aGVsbG8=')];
    const thread = await adapter.createThread('/tmp');
    const turn = await adapter.startTurn(
      thread.id,
      thread.cwd,
      '',
      undefined,
      images,
      undefined,
      'first-client',
    );
    await adapter.steerTurn(thread.id, turn.id, '  看第二张图\n', images, 'steer-client');
    const calls = (await requests()).filter((entry) =>
      ['turn/start', 'turn/steer'].includes(entry.method),
    );
    expect(calls[0]?.params.clientUserMessageId).toBe('first-client');
    expect(calls[1]?.params.clientUserMessageId).toBe('steer-client');
    expect(calls[0]?.params.input).toEqual(images.map((url) => ({ type: 'image', url })));
    expect(calls[1]?.params.input).toEqual([
      { type: 'text', text: '  看第二张图\n', text_elements: [] },
      ...images.map((url) => ({ type: 'image', url })),
    ]);
    const history = await adapter.readThread(thread.id);
    expect(history.turns[0]?.items.filter((item) => item.type === 'userMessage')).toMatchObject([
      { clientId: 'first-client', text: '', images, imageCount: 5 },
      { clientId: 'steer-client', text: '  看第二张图\n', images, imageCount: 5 },
    ]);
    const hidden = mapItem({
      id: 'external',
      type: 'userMessage',
      clientId: null,
      content: [
        { type: 'image', url: 'https://example.com/private.png' },
        { type: 'localImage', path: '/private/image.png' },
      ],
    });
    expect(hidden).toMatchObject({
      images: [],
      imageCount: 2,
      localAttachmentPaths: ['/private/image.png'],
    });
    await adapter.interruptTurn(thread.id, turn.id);
  });
  it('preserves custom permission identities and their separately reported network access', () => {
    expect(
      permissionSettings(
        { type: 'externalSandbox', networkAccess: 'enabled' },
        {
          granular: {
            sandbox_approval: true,
            rules: false,
            skill_approval: true,
            request_permissions: true,
            mcp_elicitations: false,
          },
        },
        'auto_review',
      ),
    ).toMatchObject({
      sandbox: 'external-sandbox',
      approvalPolicy: 'granular',
      approvalReviewer: 'auto_review',
      networkAccess: true,
    });
    expect(permissionSettings()).toMatchObject({
      sandbox: null,
      approvalPolicy: null,
      approvalReviewer: null,
      networkAccess: null,
    });
  });
  it.each([false, true])(
    'reads title metadata without fetching history (paginated: %s) and maps name updates',
    async (paginated) => {
      const { adapter, events, requests } = await fixture({
        paginated,
        threadNames: ['自定义名称', ''],
        turnDelayMs: 10,
      });
      const thread = await adapter.createThread('/tmp');
      expect(thread.title).toBe('新会话');
      for (const [index, prompt] of ['第一条消息', '后续问题'].entries()) {
        const turn = await adapter.startTurn(thread.id, thread.cwd, prompt);
        await waitFor(() =>
          events.find(
            (event) =>
              event.type === 'turn' &&
              event.turn.id === turn.id &&
              event.turn.status === 'completed',
          ),
        );
        expect(events).toContainEqual({
          type: 'threadName',
          threadId: thread.id,
          name: index === 0 ? '自定义名称' : undefined,
        });
        const metadata = await adapter.readThreadMetadata(thread.id);
        expect(metadata.title).toBe(index === 0 ? '自定义名称' : '第一条消息');
        expect(metadata.turns).toEqual([]);
      }
      const historyRequests = (await requests()).filter(
        (request) =>
          request.method.startsWith('thread/') &&
          !['thread/start', 'thread/read', 'thread/list'].includes(request.method),
      );
      expect(historyRequests).toEqual([]);
      expect(
        (await requests())
          .filter((request) => request.method === 'thread/read')
          .map((request) => request.params),
      ).toEqual([
        { threadId: thread.id, includeTurns: false },
        { threadId: thread.id, includeTurns: false },
      ]);
    },
  );
  it('reads project-scoped defaults without exposing the rest of the config', async () => {
    const { adapter, requests } = await fixture({
      configModel: 'custom-model',
      configEffort: 'high',
    });
    expect(await adapter.readRuntimeSettings('/tmp/project')).toMatchObject({
      model: 'custom-model',
      reasoningEffort: 'high',
      sandbox: 'read-only',
      approvalPolicy: 'on-request',
      approvalReviewer: 'user',
    });
    expect((await requests()).find((entry) => entry.method === 'config/read')?.params).toEqual({
      cwd: '/tmp/project',
      includeLayers: false,
    });
  });
  it('preserves unknown defaults and keeps a missing config API from disabling execution', async () => {
    const { adapter } = await fixture({ configModel: null, configEffort: null });
    expect(await adapter.readRuntimeSettings('/tmp')).toMatchObject({
      model: null,
      reasoningEffort: null,
    });
    const unsupported = (await fixture({ unsupportedMethod: 'config/read' })).adapter;
    await expect(unsupported.readRuntimeSettings('/tmp')).rejects.toMatchObject({
      code: 'PROTOCOL_INCOMPATIBLE',
    });
    expect(unsupported.ready).toBe(true);
    expect((await unsupported.createThread('/tmp')).runtimeSettings?.model).toBe('simulated-model');
  });
  it.each([false, true])(
    'reports confirmed settings across create, turn, read, resume and fork (paginated: %s)',
    async (paginated) => {
      const { adapter, events } = await fixture({ paginated });
      const thread = await adapter.createThread('/tmp', { reasoningEffort: 'low' });
      expect(thread.runtimeSettings).toMatchObject({
        model: 'simulated-model',
        reasoningEffort: 'low',
        sandbox: 'read-only',
        approvalPolicy: 'on-request',
        networkAccess: false,
        approvalReviewer: 'user',
      });
      await adapter.startTurn(thread.id, '/tmp', 'settings', { reasoningEffort: 'high' });
      await waitFor(() => events.find((event) => event.type === 'threadSettings'));
      expect(events.findLast((event) => event.type === 'threadSettings')).toMatchObject({
        type: 'threadSettings',
        threadId: thread.id,
        settings: {
          model: 'simulated-model',
          reasoningEffort: 'high',
          sandbox: 'read-only',
          approvalPolicy: 'on-request',
          networkAccess: false,
          approvalReviewer: 'user',
        },
      });
      expect((await adapter.readThread(thread.id)).runtimeSettings?.reasoningEffort).toBe('high');
      expect((await adapter.resumeThread(thread.id, '/tmp')).runtimeSettings?.reasoningEffort).toBe(
        'high',
      );
      expect(
        (await adapter.forkThread(thread.id, '/tmp', { reasoningEffort: 'low' })).runtimeSettings
          ?.reasoningEffort,
      ).toBe('low');
    },
  );
  it('handshakes before business operations, maps deltas/tool output, paginates history and explicitly includes CLI sources', async () => {
    const { adapter, events, requests } = await fixture({
      fragmentBytes: 1,
      paginated: true,
      turnDelayMs: 100,
    });
    const thread = await adapter.createThread('/tmp');
    const turn = await adapter.startTurn(thread.id, '/tmp', '你好');
    expect(turn.status).toBe('running');
    await waitFor(() =>
      events.find((event) => event.type === 'turn' && event.turn.status === 'completed'),
    );
    const history = await adapter.readThread(thread.id);
    expect(history.turns[0]?.items.some((item) => item.output?.includes('你好 Codex'))).toBe(true);
    expect(history.turns[0]?.items.some((item) => item.changes?.[0]?.diff.includes('+你好'))).toBe(
      true,
    );
    await adapter.listThreads('/tmp');
    const list = (await requests()).find(
      (entry) =>
        entry.method === 'thread/list' && !entry.params.archived && !entry.params.includedThreadIds,
    );
    const methods = (await requests()).map((entry) => entry.method);
    expect(methods.slice(0, 4)).toEqual([
      'initialize',
      'initialized',
      'account/read',
      'model/list',
    ]);
    expect(list?.params.sourceKinds).toEqual(['cli', 'appServer', 'vscode']);
    expect(list?.params.cwd).toBe('/tmp');
    expect(adapter.diagnostics().authenticated).toBe(true);
    expect(adapter.diagnostics().compatibility).toBe('verified'); // The initialized app-server, rather than the fixture's Node launcher, reports Codex.
  });
  it('requests only indexed pins in the same project without reading thread history', async () => {
    const { adapter, requests, dir } = await fixture();
    const pinned = await adapter.createThread(dir);
    await adapter.createThread(dir);
    const page = await adapter.listThreads(dir, undefined, false, undefined, [pinned.id]);
    expect(page.data.map((row) => row.id)).toEqual([pinned.id]);
    const reads = (await requests()).filter((call) =>
      ['thread/list', 'thread/read'].includes(call.method),
    );
    expect(reads).toMatchObject([
      {
        method: 'thread/list',
        params: {
          cwd: dir,
          archived: false,
          includedThreadIds: [pinned.id],
          useStateDbOnly: true,
          limit: 1,
          modelProviders: [],
          sourceKinds: ['cli', 'appServer', 'vscode'],
        },
      },
    ]);
  });
  it.each([false, true])(
    'filters history upstream by exact CWD without scanning aliases, subdirectories or other projects (archived: %s)',
    async (archived) => {
      const { adapter, requests } = await fixture();
      const matching = await adapter.createThread('/tmp/project');
      const alias = await adapter.createThread('/tmp/project-alias');
      const nested = await adapter.createThread('/tmp/project/nested');
      const other = await adapter.createThread('/tmp/other-project');
      if (archived)
        for (const thread of [matching, alias, nested, other])
          await adapter.archiveThread(thread.id);

      const page = await adapter.listThreads('/tmp/project', 'opaque-cursor', archived);
      expect(page.data.map((thread) => thread.id)).toEqual([matching.id]);
      expect(page.nextCursor).toBeNull();
      const reads = (await requests()).filter((entry) => entry.method === 'thread/list');
      expect(reads).toHaveLength(1);
      expect(reads[0]?.params).toMatchObject({
        modelProviders: [],
        cwd: '/tmp/project',
        cursor: 'opaque-cursor',
        limit: 30,
        archived,
        sourceKinds: ['cli', 'appServer', 'vscode'],
        sortKey: 'updated_at',
        sortDirection: 'desc',
      });
    },
  );
  it('finds old-provider active and archived history without widening the project boundary', async () => {
    const { adapter, requests } = await fixture({
      modelProvider: 'current',
      threadModelProviders: ['old', 'old', 'current', 'old'],
    });
    const active = await adapter.createThread('/tmp/project');
    const archived = await adapter.createThread('/tmp/project');
    const current = await adapter.createThread('/tmp/project');
    await adapter.createThread('/tmp/other-project');
    await adapter.archiveThread(archived.id);
    expect((await adapter.listThreads('/tmp/project')).data.map((thread) => thread.id)).toEqual([
      active.id,
      current.id,
    ]);
    expect(
      (await adapter.listThreads('/tmp/project', undefined, true)).data.map((thread) => thread.id),
    ).toEqual([archived.id]);
    expect(await adapter.readThread(archived.id)).toMatchObject({ archived: true });
    expect(await adapter.readThreadMetadata(archived.id)).toMatchObject({ archived: true });
    expect((await requests()).filter((entry) => entry.method === 'thread/list')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          params: expect.objectContaining({
            modelProviders: [],
            archived: true,
            cwd: '/tmp/project',
          }),
        }),
      ]),
    );
  });
  it('allows events before delayed acknowledgement; a timeout never resends a prompt', async () => {
    const { adapter, events, requests } = await fixture({ ackDelayMs: 800, turnDelayMs: 10 }, 500);
    const thread = await adapter.createThread('/tmp');
    await expect(adapter.startTurn(thread.id, '/tmp', 'test')).rejects.toMatchObject({
      uncertain: true,
    });
    expect(events.some((event) => event.type === 'turn' && event.turn.status === 'completed')).toBe(
      true,
    );
    expect(
      (await requests()).filter(
        (entry) => entry.method === 'turn/start' && entry.params.threadId === thread.id,
      ),
    ).toHaveLength(1);
  });
  it.each([false, true])(
    'forks complete persisted history (paginated: %s) into an independent thread',
    async (paginated) => {
      const { adapter, events, requests } = await fixture({
        paginated,
        historyPageSize: 1,
        historyItemSummaries: true,
        turnDelayMs: 10,
        titleOutput: JSON.stringify({ title: 'Persisted source title' }),
      });
      const source = await adapter.createThread('/tmp/project');
      expect(source).not.toHaveProperty('forkedFromId');
      for (const text of ['first question', 'second question']) {
        const turn = await adapter.startTurn(source.id, source.cwd, text);
        await waitFor(() =>
          events.find(
            (event) =>
              event.type === 'turn' &&
              event.turn.id === turn.id &&
              event.turn.status === 'completed',
          ),
        );
      }
      // Auto-naming finishes after the user turn; compare stable persisted snapshots.
      await waitFor(() =>
        events.find(
          (event) =>
            event.type === 'threadName' &&
            event.threadId === source.id &&
            event.name === 'Persisted source title',
        ),
      );
      const before = await adapter.readThread(source.id);
      const fork = await adapter.forkThread(source.id, source.cwd, {
        model: 'simulated-model',
        reasoningEffort: 'high',
        approvalPolicy: 'untrusted',
        sandbox: 'read-only',
      });
      expect(fork.id).not.toBe(source.id);
      expect(fork).toMatchObject({
        forkedFromId: source.id,
        cwd: source.cwd,
        source: 'vscode',
        originator: 'codex_web_ui',
        status: 'idle',
        actions: [],
      });
      expect(fork.turns).toEqual(before.turns.map((turn) => ({ ...turn, threadId: fork.id })));
      expect(fork.turns).toHaveLength(2);
      expect(fork.turns[0]?.items).toHaveLength(4);
      expect(await adapter.readThread(source.id)).toEqual(before);
      const dispatched = await requests();
      expect(dispatched.filter((request) => request.method === 'thread/fork')).toEqual([
        {
          method: 'thread/fork',
          params: {
            threadId: source.id,
            cwd: source.cwd,
            model: 'simulated-model',
            approvalPolicy: 'untrusted',
            sandbox: 'read-only',
            config: { model_reasoning_effort: 'high' },
            excludeTurns: true,
          },
          id: expect.any(Number),
        },
      ]);
      expect(
        dispatched.some((request) => ['thread/resume', 'turn/interrupt'].includes(request.method)),
      ).toBe(false);
      const forkReads = dispatched.filter((request) => request.params?.threadId === fork.id);
      if (paginated) {
        expect(forkReads.filter((request) => request.method === 'thread/turns/list')).toHaveLength(
          2,
        );
        expect(forkReads.filter((request) => request.method === 'thread/items/list')).toHaveLength(
          8,
        );
      } else {
        expect(forkReads).toContainEqual({
          method: 'thread/read',
          params: { threadId: fork.id, includeTurns: true },
          id: expect.any(Number),
        });
      }
    },
  );
  it('forks an active thread without interrupting it or sharing mutable history', async () => {
    const { adapter, requests } = await fixture({ turnDelayMs: 5000 });
    const source = await adapter.createThread('/tmp');
    const active = await adapter.startTurn(source.id, source.cwd, 'still running');
    const fork = await adapter.forkThread(source.id, source.cwd);
    expect(fork).toMatchObject({
      status: 'idle',
      turns: [{ id: active.id, status: 'interrupted' }],
    });
    const continued = await adapter.startTurn(fork.id, fork.cwd, 'continue separately');
    expect(continued.status).toBe('running');
    const original = await adapter.readThread(source.id);
    expect(original).toMatchObject({
      status: 'running',
      turns: [{ id: active.id, status: 'running' }],
    });
    expect(original.turns).toHaveLength(1);
    expect((await adapter.readThread(fork.id)).turns).toHaveLength(2);
    expect(
      (await requests()).some((request) =>
        ['thread/resume', 'turn/interrupt'].includes(request.method),
      ),
    ).toBe(false);
  });
  it('keeps source approvals valid and creates no copied pending action when forking', async () => {
    const { adapter, events } = await fixture({ approval: 'command' });
    const source = await adapter.createThread('/tmp');
    await adapter.startTurn(source.id, source.cwd, 'wait for approval');
    const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
    if (incoming.type !== 'action') throw new Error('Wrong event');
    const fork = await adapter.forkThread(source.id, source.cwd);
    expect(fork.actions).toEqual([]);
    expect(events.filter((event) => event.type === 'action')).toHaveLength(1);
    expect((await adapter.readThread(source.id)).status).toBe('waitingApproval');
    await adapter.respond(incoming.action.actionId, { decision: 'accept' });
    await waitFor(() =>
      events.find(
        (event) => event.type === 'actionResolved' && event.actionId === incoming.action.actionId,
      ),
    );
  });
  it('validates fork settings before dispatch and disables an explicitly unsupported fork method', async () => {
    const { adapter, requests } = await fixture({ unsupportedMethod: 'thread/fork' });
    const source = await adapter.createThread('/tmp');
    await expect(
      adapter.forkThread(source.id, source.cwd, { model: 'missing' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      adapter.forkThread(source.id, source.cwd, { reasoningEffort: 'missing' }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect((await requests()).filter((request) => request.method === 'thread/fork')).toHaveLength(
      0,
    );
    expect(adapter.diagnostics().capabilities).toContain('thread/fork');
    await expect(adapter.forkThread(source.id, source.cwd)).rejects.toMatchObject({
      code: 'PROTOCOL_INCOMPATIBLE',
      uncertain: false,
    });
    await expect(adapter.forkThread(source.id, source.cwd)).rejects.toMatchObject({
      code: 'PROTOCOL_INCOMPATIBLE',
      uncertain: false,
    });
    expect(adapter.diagnostics().capabilities).not.toContain('thread/fork');
    expect(adapter.ready).toBe(true);
    expect((await requests()).filter((request) => request.method === 'thread/fork')).toHaveLength(
      1,
    );
  });
  it.each([
    { forkHistoryReadError: true },
    { unsupportedMethod: 'thread/read' },
    { malformedForkReceipt: true },
  ])(
    'keeps a completed fork uncertain when its receipt or history cannot be read: %j',
    async (options) => {
      const { adapter, requests } = await fixture(options);
      const source = await adapter.createThread('/tmp');
      const failure = await adapter
        .forkThread(source.id, source.cwd)
        .catch((error: unknown) => error);
      const fork = (await adapter.listThreads(source.cwd)).data.find(
        (thread) => thread.forkedFromId === source.id,
      );
      expect(fork).toBeDefined();
      expect(failure).toMatchObject({
        uncertain: true,
        message: expect.stringContaining(fork!.id),
      });
      expect((await requests()).filter((request) => request.method === 'thread/fork')).toHaveLength(
        1,
      );
    },
  );
  it.each(['command', 'file', 'network'] as const)(
    'keeps %s approval pending across listeners and resolves only with upstream evidence',
    async (approval) => {
      const { adapter, events } = await fixture({ approval });
      const thread = await adapter.createThread('/tmp');
      await adapter.startTurn(thread.id, '/tmp', 'approval');
      const incoming = await waitFor(() =>
        events.find((event) => event.type === 'action' && event.action.status === 'pending'),
      );
      if (incoming.type !== 'action') throw new Error('Wrong event');
      expect(incoming.action.rpcId).toBe(0);
      expect(incoming.action.kind).toBe(approval);
      await expect(
        adapter.respond(incoming.action.actionId, { decision: 'invented' }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await adapter.respond(incoming.action.actionId, { decision: 'accept' });
      await expect(
        adapter.respond(incoming.action.actionId, { decision: 'accept' }),
      ).rejects.toMatchObject({ code: 'ACTION_CONFLICT' });
      await waitFor(() => events.find((event) => event.type === 'actionResolved'));
      if (approval === 'network') expect(incoming.action.title).toContain('https://example.com');
    },
  );
  it('keeps command approval decisions separate when callbacks share an item', async () => {
    const { adapter, events, dir } = await fixture({
      approval: 'command',
      retryCommandApproval: true,
    });
    const thread = await adapter.createThread('/tmp');
    await adapter.startTurn(thread.id, thread.cwd, 'independent approval callbacks');
    const initial = await waitFor(() =>
      events.find((event) => event.type === 'action' && event.action.rpcId === 0),
    );
    if (initial.type !== 'action') throw new Error('Expected first approval');
    await adapter.respond(initial.action.actionId, { decision: 'accept' });

    const retry = await waitFor(() =>
      events.find((event) => event.type === 'action' && event.action.rpcId === 1),
    );
    if (retry.type !== 'action') throw new Error('Expected second approval');
    expect(retry.action).toMatchObject({ kind: 'command', rpcId: 1, status: 'pending' });
    expect(retry.action.actionId).not.toBe(initial.action.actionId);
    expect(await replies(dir)).toEqual([{ id: 0, result: { decision: 'accept' } }]);

    await adapter.respond(retry.action.actionId, { decision: 'decline' });
    await waitFor(() =>
      events.find(
        (event) => event.type === 'actionResolved' && event.actionId === retry.action.actionId,
      ),
    );
    expect(await replies(dir)).toEqual([
      { id: 0, result: { decision: 'accept' } },
      { id: 1, result: { decision: 'decline' } },
    ]);
  });
  it.each(['accept', 'decline', 'cancel'] as const)(
    'requires a fresh human decision (%s) despite advertised reusable approvals and replay',
    async (decision) => {
      const logs = captureLogger();
      const { adapter, events, requests, dir } = await fixture(
        {
          approval: 'human-command',
          replayApproval: true,
        },
        5000,
        { logger: logs.logger },
      );
      const thread = await adapter.createThread('/tmp');
      await adapter.startTurn(thread.id, thread.cwd, 'managed human checkpoint');
      const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
      if (incoming.type !== 'action') throw new Error('Wrong event');
      expect(incoming.action.requiresHumanApproval).toBe(true);
      expect(incoming.action.options.map((option) => option.id)).toEqual([
        'accept',
        'decline',
        'cancel',
      ]);
      expect(
        (await requests()).find((entry) => entry.method === 'initialize')?.params,
      ).toMatchObject({ capabilities: { experimentalApi: true, requiredHumanApproval: true } });
      // Mutating the browser projection must not enlarge the original request's decisions.
      incoming.action.options.push({ id: 'acceptForSession', label: 'forged' });
      for (const invalid of [
        { decision: 'acceptForSession' },
        { decision: 'acceptWithRule' },
        { decision: 'networkRule:0' },
        { decision: 'accept', persist: 'session' },
      ] as const)
        await expect(adapter.respond(incoming.action.actionId, invalid)).rejects.toMatchObject({
          code: 'VALIDATION_ERROR',
        });
      expect(await replies(dir)).toEqual([]);
      expect(logs.records.filter((record) => record.event === 'action.reply_sent')).toEqual([]);
      await adapter.respond(incoming.action.actionId, { decision });
      await waitFor(() => events.find((event) => event.type === 'actionResolved'));
      expect(events.filter((event) => event.type === 'action')).toHaveLength(1);
      expect((await replies(dir)).map((reply) => reply.result)).toEqual([{ decision }]);
      const actions = logs.records.filter((record) => String(record.event).startsWith('action.'));
      expect(actions.map((record) => record.event)).toEqual([
        'action.requested',
        'action.replayed',
        'action.reply_sent',
        'action.resolved',
      ]);
      for (const record of actions)
        expect(record).toMatchObject({
          actionId: incoming.action.actionId,
          rpcId: String(incoming.action.rpcId),
          threadId: thread.id,
          turnId: incoming.action.turnId,
          codexEpoch: adapter.epoch,
          kind: 'command',
          reason: 'human_command',
        });
      const output = JSON.stringify(logs.records);
      expect(output).not.toContain('managed human checkpoint');
      expect(output).not.toContain(thread.cwd);
      if (incoming.action.command) expect(output).not.toContain(incoming.action.command);
      if (incoming.action.reason) expect(output).not.toContain(incoming.action.reason);
      await expect(
        adapter.respond(incoming.action.actionId, { decision: 'accept' }),
      ).rejects.toMatchObject({ code: 'ACTION_EXPIRED' });
    },
  );
  it.each<{ approval: 'command' | 'questions'; answer: ActionResolution }>([
    { approval: 'command', answer: { decision: 'accept' } },
    { approval: 'questions', answer: { answers: { theme: ['深色'], name: ['恢复后的回答'] } } },
  ])(
    'keeps one $approval action when requests replay after resume history',
    async ({ approval, answer }) => {
      const logs = captureLogger();
      const { adapter, events, dir } = await fixture(
        { approval, replayApprovalAfterResume: true, fragmentBytes: 37 },
        5000,
        { logger: logs.logger },
      );
      const thread = await adapter.createThread('/tmp');
      const turn = await adapter.startTurn(thread.id, thread.cwd, 'resume with pending input');
      const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
      expect(incoming.action).toMatchObject({ kind: approval, rpcId: 0, threadId: thread.id });
      for (const expected of [1, 2]) {
        const resumed = await adapter.resumeThread(thread.id, thread.cwd);
        expect(resumed.turns.at(-1)?.id).toBe(turn.id);
        await waitFor(() =>
          logs.records.filter((entry) => entry.event === 'action.replayed').length === expected
            ? true
            : undefined,
        );
      }
      expect(events.filter((event) => event.type === 'action')).toEqual([incoming]);
      expect(await replies(dir)).toEqual([]);

      await adapter.respond(incoming.action.actionId, answer);
      await waitFor(() =>
        events.find(
          (event) => event.type === 'actionResolved' && event.actionId === incoming.action.actionId,
        ),
      );
      await waitFor(() =>
        events.find(
          (event) =>
            event.type === 'turn' && event.turn.id === turn.id && event.turn.status === 'completed',
        ),
      );
      await adapter.resumeThread(thread.id, thread.cwd);
      expect(events.filter((event) => event.type === 'action')).toEqual([incoming]);
      expect(await replies(dir)).toEqual([{ id: 0, result: expect.any(Object) }]);
    },
  );
  it.each(['human-command', 'network'] as const)(
    'expires a withdrawn %s approval without sending a late decision',
    async (approval) => {
      const logs = captureLogger();
      const { adapter, events, dir } = await fixture(
        { approval, withdrawApprovalAfterMs: 80 },
        5000,
        { logger: logs.logger },
      );
      const thread = await adapter.createThread('/tmp');
      await adapter.startTurn(thread.id, thread.cwd, 'withdraw approval');
      const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
      if (incoming.type !== 'action') throw new Error('Wrong event');
      await waitFor(() => events.find((event) => event.type === 'actionResolved'));
      await expect(
        adapter.respond(incoming.action.actionId, { decision: 'cancel' }),
      ).rejects.toMatchObject({ code: 'ACTION_EXPIRED' });
      expect(await replies(dir)).toEqual([]);
      expect(
        logs.records
          .filter((record) => String(record.event).startsWith('action.'))
          .map((record) => record.event),
      ).toEqual(['action.requested', 'action.resolved']);
    },
  );
  it('validates every structured question and exact option/free-text constraints', async () => {
    const { adapter, events, dir } = await fixture({ approval: 'questions' });
    const thread = await adapter.createThread('/tmp');
    await adapter.startTurn(thread.id, '/tmp', 'questions');
    const incoming = await waitFor(() =>
      events.find((event) => event.type === 'action' && event.action.kind === 'questions'),
    );
    if (incoming.type !== 'action') throw new Error('Wrong event');
    await expect(
      adapter.respond(incoming.action.actionId, { answers: { theme: ['其他'], name: ['名字'] } }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(
      adapter.respond(incoming.action.actionId, { answers: { theme: ['深色'] } }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await adapter.respond(incoming.action.actionId, {
      answers: { theme: ['深色'], name: ['名字'] },
    });
    await waitFor(() => events.find((event) => event.type === 'actionResolved'));
    const messages = (await readFile(join(dir, 'requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(messages.find((message) => Object.hasOwn(message, 'result'))).toEqual({
      id: 0,
      result: { answers: { theme: { answers: ['深色'] }, name: { answers: ['名字'] } } },
    });
  });
  it('sends explicit native skips as empty lists and refuses empty strings or unmarked omissions', async () => {
    const { adapter, events, dir } = await fixture({ approval: 'questions' });
    const thread = await adapter.createThread('/tmp');
    await adapter.startTurn(thread.id, '/tmp', 'questions');
    const incoming = await waitFor(() =>
      events.find((event) => event.type === 'action' && event.action.kind === 'questions'),
    );
    if (incoming.type !== 'action') throw new Error('Wrong event');
    for (const resolution of [
      { answers: { theme: [], name: ['name'] } },
      { answers: { theme: [''], name: ['name'] } },
      { answers: { name: ['name'] }, skippedQuestionIds: ['unknown'] },
      { answers: { theme: ['深色'], name: ['name'] }, skippedQuestionIds: ['theme'] },
    ] as ActionResolution[])
      await expect(adapter.respond(incoming.action.actionId, resolution)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    await adapter.respond(incoming.action.actionId, {
      answers: { name: ['name'] },
      skippedQuestionIds: ['theme'],
    });
    // stdin write completion is not receipt by the fixture; native resolution follows consumption.
    await waitFor(() =>
      events.find(
        (event) => event.type === 'actionResolved' && event.actionId === incoming.action.actionId,
      ),
    );
    const messages = (await readFile(join(dir, 'requests.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(messages.find((message) => Object.hasOwn(message, 'result'))).toEqual({
      id: 0,
      result: { answers: { theme: { answers: [] }, name: { answers: ['name'] } } },
    });
  });
  it.each([
    ['accept', 'turn'],
    ['acceptForSession', 'session'],
    ['decline', 'turn'],
  ] as const)(
    'answers permission %s with the exact original profile and %s scope',
    async (decision, scope) => {
      const permissions = {
        network: { enabled: true },
        fileSystem: {
          read: ['/tmp/reference'],
          write: ['/tmp/report.txt'],
          globScanMaxDepth: 2,
          entries: [
            {
              path: { type: 'glob_pattern' as const, pattern: '/tmp/reports/*.png' },
              access: 'write' as const,
            },
            {
              path: { type: 'special' as const, value: { kind: 'tmpdir' as const } },
              access: 'read' as const,
            },
            { path: { type: 'path' as const, path: '/tmp/private' }, access: 'deny' as const },
          ],
        },
      };
      const { adapter, events, dir } = await fixture({ approval: 'permissions', permissions });
      const thread = await adapter.createThread('/tmp');
      await adapter.startTurn(thread.id, thread.cwd, 'permission scope');
      const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
      if (incoming.type !== 'action') throw new Error('Wrong event');
      expect(incoming.action).toMatchObject({
        kind: 'permissions',
        status: 'pending',
      });
      expect(incoming.action.blocking).not.toBe(false);
      expect(incoming.action.options.map((option) => option.id)).toEqual([
        'accept',
        'acceptForSession',
        'decline',
      ]);
      const unsubscribe = adapter.onEvent(() => {});
      unsubscribe();
      expect((await adapter.readThread(thread.id)).status).toBe('waitingApproval');
      expect(await replies(dir)).toEqual([]);
      await expect(
        adapter.respond(incoming.action.actionId, {
          decision: 'accept',
          content: { network: true },
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await expect(
        adapter.respond(incoming.action.actionId, { decision: 'cancel' }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(await replies(dir)).toEqual([]);
      await adapter.respond(incoming.action.actionId, { decision });
      await expect(adapter.respond(incoming.action.actionId, { decision })).rejects.toMatchObject({
        code: 'ACTION_CONFLICT',
      });
      await waitFor(() => events.find((event) => event.type === 'actionResolved'));
      expect(await replies(dir)).toEqual([
        { id: 0, result: { permissions: decision === 'decline' ? {} : permissions, scope } },
      ]);
      await expect(adapter.respond(incoming.action.actionId, { decision })).rejects.toMatchObject({
        code: 'ACTION_EXPIRED',
      });
      await waitFor(() =>
        events.find(
          (event) =>
            event.type === 'turn' &&
            event.turn.status === (decision === 'decline' ? 'interrupted' : 'completed'),
        ),
      );
    },
  );
  it.each([
    { network: { enabled: true }, fileSystem: null },
    { network: null, fileSystem: { read: null, write: ['/tmp/only-this-file'] } },
    { network: null, fileSystem: null },
  ])('never adds omitted requested permissions: %j', async (permissions) => {
    const { adapter, events, dir } = await fixture({ approval: 'permissions', permissions });
    const thread = await adapter.createThread('/tmp');
    await adapter.startTurn(thread.id, thread.cwd, 'limited permissions');
    const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
    if (incoming.type !== 'action') throw new Error('Wrong event');
    await adapter.respond(incoming.action.actionId, { decision: 'accept' });
    await waitFor(() => events.find((event) => event.type === 'actionResolved'));
    expect(await replies(dir)).toEqual([
      {
        id: 0,
        result: {
          permissions: Object.fromEntries(
            Object.entries(permissions).filter(([, value]) => value !== null),
          ),
          scope: 'turn',
        },
      },
    ]);
  });
  it.each([
    ['elicitation-approval', false],
    ['elicitation-session', true],
    ['elicitation-session-array', true],
    ['elicitation-session', true, null],
  ] as const)(
    'maps %s scope to MCP metadata and null content',
    async (approval, allowSession, schema: null | undefined = undefined) => {
      const { adapter, events, dir } = await fixture({
        approval,
        ...(schema === null ? { elicitationSchema: null } : {}),
      });
      const thread = await adapter.createThread('/tmp');
      await adapter.startTurn(thread.id, thread.cwd, 'approve MCP tool');
      const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
      if (incoming.type !== 'action') throw new Error('Wrong event');
      expect(incoming.action.elicitation?.approval).toEqual({ allowSession });
      expect(incoming.action.options.map((option) => option.id)).toEqual(
        allowSession
          ? ['accept', 'acceptSession', 'decline', 'cancel']
          : ['accept', 'decline', 'cancel'],
      );
      // The normalized browser projection cannot grant a capability absent from the RPC request.
      incoming.action.elicitation!.approval!.allowSession = true;
      for (const resolution of [
        { decision: 'acceptForSession' },
        { decision: 'accept', content: {} },
        { decision: 'decline', persist: 'session' as const },
        ...(!allowSession ? [{ decision: 'accept', persist: 'session' as const }] : []),
      ])
        await expect(adapter.respond(incoming.action.actionId, resolution)).rejects.toMatchObject({
          code: 'VALIDATION_ERROR',
        });
      expect(await replies(dir)).toEqual([]);
      await adapter.respond(
        incoming.action.actionId,
        allowSession ? { decision: 'accept', persist: 'session' } : { decision: 'accept' },
      );
      await waitFor(() => events.find((event) => event.type === 'actionResolved'));
      expect(await replies(dir)).toEqual([
        {
          id: 0,
          result: {
            action: 'accept',
            content: null,
            _meta: allowSession ? { persist: 'session' } : null,
          },
        },
      ]);
    },
  );

  it.each(['command', 'permissions', 'elicitation-form', 'elicitation-url'] as const)(
    'rejects MCP persistence on %s without consuming the request',
    async (approval) => {
      const { adapter, events, dir } = await fixture({
        approval,
        elicitationMeta: { persist: 'session', codex_approval_kind: 'mcp_tool_call' },
      });
      const thread = await adapter.createThread('/tmp');
      await adapter.startTurn(thread.id, thread.cwd, 'keep protocol scopes separate');
      const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
      if (incoming.type !== 'action') throw new Error('Wrong event');
      expect(incoming.action.elicitation?.approval).toBeUndefined();
      await expect(
        adapter.respond(incoming.action.actionId, {
          decision: 'accept',
          persist: 'session',
        }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      expect(await replies(dir)).toEqual([]);
      await adapter.respond(incoming.action.actionId, { decision: 'decline' });
      await waitFor(() => events.find((event) => event.type === 'actionResolved'));
    },
  );

  it.each(['elicitation-form', 'elicitation-openai', 'elicitation-openai-form'] as const)(
    'accepts %s typed values only after valid explicit input',
    async (approval) => {
      const { adapter, events, dir } = await fixture({ approval, elicitationTurnId: null });
      const thread = await adapter.createThread('/tmp');
      await adapter.startTurn(thread.id, thread.cwd, 'structured MCP input');
      const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
      if (incoming.type !== 'action') throw new Error('Wrong event');
      expect(incoming.action).toMatchObject({
        kind: 'elicitation',
        status: 'pending',
        elicitation: { mode: 'form', serverName: '截图发布服务' },
      });
      expect(incoming.action.turnId).toBeUndefined();
      expect(incoming.action.elicitation?.schemaError).toBeUndefined();
      const content = {
        project: '截图项目',
        retries: 0,
        rating: 4.5,
        notify: false,
        environment: 'preview',
        channels: ['web', 'mobile'],
      };
      for (const invalid of [
        {},
        { ...content, retries: '2' },
        { ...content, retries: 1.5 },
        { ...content, retries: 6 },
        { ...content, rating: -1 },
        { ...content, notify: 'false' },
        { ...content, environment: 'invented' },
        { ...content, channels: [] },
        { ...content, channels: ['web', 'web'] },
        { ...content, channels: ['invented'] },
        { ...content, unexpected: 'field' },
      ]) {
        await expect(
          adapter.respond(incoming.action.actionId, { decision: 'accept', content: invalid }),
        ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      }
      expect(await replies(dir)).toEqual([]);
      expect((await adapter.readThread(thread.id)).status).toBe('waitingInput');
      await adapter.respond(incoming.action.actionId, { decision: 'accept', content });
      await waitFor(() => events.find((event) => event.type === 'actionResolved'));
      expect(await replies(dir)).toEqual([
        { id: 0, result: { action: 'accept', content, _meta: null } },
      ]);
      await waitFor(() =>
        events.find((event) => event.type === 'turn' && event.turn.status === 'completed'),
      );
    },
  );
  it.each(['decline', 'cancel'] as const)(
    'returns MCP %s unchanged without content or tool execution',
    async (decision) => {
      const { adapter, events, dir } = await fixture({ approval: 'elicitation-form' });
      const thread = await adapter.createThread('/tmp');
      await adapter.startTurn(thread.id, thread.cwd, 'structured MCP input');
      const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
      if (incoming.type !== 'action') throw new Error('Wrong event');
      await expect(
        adapter.respond(incoming.action.actionId, { decision, content: { project: 'unexpected' } }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
      await adapter.respond(incoming.action.actionId, { decision });
      await waitFor(() => events.find((event) => event.type === 'actionResolved'));
      expect(await replies(dir)).toEqual([
        { id: 0, result: { action: decision, content: null, _meta: null } },
      ]);
      const interrupted = await waitFor(() =>
        events.find((event) => event.type === 'turn' && event.turn.status === 'interrupted'),
      );
      if (interrupted.type !== 'turn') throw new Error('Wrong event');
      expect(interrupted.turn.items.some((item) => item.type === 'commandExecution')).toBe(false);
    },
  );
  it('keeps URL elicitation waiting until explicitly acknowledged and returns no form content', async () => {
    const { adapter, events, dir } = await fixture({ approval: 'elicitation-url' });
    const thread = await adapter.createThread('/tmp');
    await adapter.startTurn(thread.id, thread.cwd, 'authorize external service');
    const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
    if (incoming.type !== 'action') throw new Error('Wrong event');
    expect(incoming.action.elicitation).toMatchObject({
      mode: 'url',
      url: 'https://example.com/authorize?service=screenshots',
    });
    expect(await replies(dir)).toEqual([]);
    await expect(
      adapter.respond(incoming.action.actionId, { decision: 'accept', content: {} }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await adapter.respond(incoming.action.actionId, { decision: 'accept' });
    await waitFor(() => events.find((event) => event.type === 'actionResolved'));
    expect(await replies(dir)).toEqual([
      { id: 0, result: { action: 'accept', content: null, _meta: null } },
    ]);
  });
  it('shows unsupported form schemas as pending, rejects accept, and lets the user explicitly decline', async () => {
    const { adapter, events, dir } = await fixture({ approval: 'elicitation-malformed' });
    const thread = await adapter.createThread('/tmp');
    await adapter.startTurn(thread.id, thread.cwd, 'unknown form schema');
    const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
    if (incoming.type !== 'action') throw new Error('Wrong event');
    expect(incoming.action).toMatchObject({
      kind: 'elicitation',
      status: 'pending',
      elicitation: { schemaError: expect.any(String) },
    });
    expect(await replies(dir)).toEqual([]);
    await expect(
      adapter.respond(incoming.action.actionId, { decision: 'accept', content: {} }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await adapter.respond(incoming.action.actionId, { decision: 'decline' });
    await waitFor(() => events.find((event) => event.type === 'actionResolved'));
    expect(await replies(dir)).toEqual([
      { id: 0, result: { action: 'decline', content: null, _meta: null } },
    ]);
  });
  it.each(['permissions', 'elicitation-form'] as const)(
    'expires %s requests on interrupted turns without granting or answering',
    async (approval) => {
      const { adapter, events, dir } = await fixture({ approval });
      const thread = await adapter.createThread('/tmp');
      const turn = await adapter.startTurn(thread.id, thread.cwd, 'interrupt approval');
      const incoming = await waitFor(() => events.find((event) => event.type === 'action'));
      if (incoming.type !== 'action') throw new Error('Wrong event');
      await adapter.interruptTurn(thread.id, turn.id);
      await waitFor(() =>
        events.find((event) => event.type === 'turn' && event.turn.status === 'interrupted'),
      );
      await expect(
        adapter.respond(incoming.action.actionId, { decision: 'decline' }),
      ).rejects.toMatchObject({ code: 'ACTION_EXPIRED' });
      expect(await replies(dir)).toEqual([]);
    },
  );
  it('preserves the upstream nonblocking question contract', async () => {
    const { adapter, events } = await fixture({
      approval: 'questions',
      nonblockingQuestions: true,
    });
    const thread = await adapter.createThread('/tmp');
    await adapter.startTurn(thread.id, '/tmp', 'questions');
    const incoming = await waitFor(() =>
      events.find((event) => event.type === 'action' && event.action.kind === 'questions'),
    );
    expect(incoming).toMatchObject({ action: { blocking: false } });
    expect(
      events.some((event) => event.type === 'threadStatus' && event.status === 'running'),
    ).toBe(true);
  });
  it('rejects unsupported interactive RPC and reports compatibility trouble without silently waiting', async () => {
    const { adapter, events } = await fixture({ approval: 'unsupported' });
    const thread = await adapter.createThread('/tmp');
    await adapter.startTurn(thread.id, '/tmp', 'unsupported');
    const event = await waitFor(() => events.find((entry) => entry.type === 'action'));
    expect(event).toMatchObject({ action: { kind: 'unsupported', status: 'expired' } });
    await waitFor(() =>
      events.find((entry) => entry.type === 'turn' && entry.turn.status === 'interrupted'),
    );
  });
  it('interrupts the actual turn and makes old actions invalid after process shutdown', async () => {
    const { adapter, events } = await fixture({ approval: 'command' });
    const thread = await adapter.createThread('/tmp');
    const turn = await adapter.startTurn(thread.id, '/tmp', 'wait');
    const action = await waitFor(() => events.find((event) => event.type === 'action'));
    await adapter.interruptTurn(thread.id, turn.id);
    await waitFor(() =>
      events.find((event) => event.type === 'turn' && event.turn.status === 'interrupted'),
    );
    if (action.type !== 'action') throw new Error('Wrong event');
    await expect(
      adapter.respond(action.action.actionId, { decision: 'accept' }),
    ).rejects.toMatchObject({ code: 'ACTION_EXPIRED' });
    await adapter.stop();
    expect(adapter.ready).toBe(false);
  });
  it('keeps a malformed mutating receipt uncertain because the turn may already have started', async () => {
    const { adapter } = await fixture({ malformedTurnReceipt: true });
    const thread = await adapter.createThread('/tmp');
    await expect(
      adapter.startTurn(thread.id, '/tmp', 'malformed acknowledgement'),
    ).rejects.toMatchObject({ code: 'PROTOCOL_INCOMPATIBLE', uncertain: true });
  });
  it('marks pending dispatch uncertain when its own child crashes', async () => {
    const { adapter } = await fixture({ crashAfterDispatch: true });
    const thread = await adapter.createThread('/tmp');
    await expect(adapter.startTurn(thread.id, '/tmp', 'crash')).rejects.toMatchObject({
      uncertain: true,
    });
    expect(adapter.ready).toBe(false);
  });
  it('disables a missing method after an explicit upstream unsupported response', async () => {
    const { adapter, requests } = await fixture({ unsupportedMethod: 'thread/start' });
    await expect(adapter.createThread('/tmp')).rejects.toMatchObject({
      code: 'PROTOCOL_INCOMPATIBLE',
      uncertain: false,
    });
    await expect(adapter.createThread('/tmp')).rejects.toMatchObject({
      code: 'PROTOCOL_INCOMPATIBLE',
    });
    expect((await requests()).filter((entry) => entry.method === 'thread/start')).toHaveLength(1);
  });
  it('preserves readable future activity items using their stable upstream ID', () => {
    const item = {
      id: 'new-tool',
      type: 'futureTool',
      payload: { result: 'hello' },
    } as unknown as ThreadItem;
    expect(mapItem(item)).toEqual({ id: 'new-tool', type: 'futureTool', details: item });
  });
  it.each([
    {},
    { startedAtMs: 1700000000123, completedAtMs: 1700000000456 },
    { startedAtMs: null, completedAtMs: null },
  ])(
    'accepts flat optional item lifecycle fields without inferring a turn terminal: %j',
    (timing) => {
      const item: ThreadItem = {
        type: 'agentMessage',
        moderation: null,
        fileEnvironment: {
          environmentId: 'fixture-origin',
          cwd: '/example/workspace',
          workspaceRoots: ['/example/workspace'],
        },
        id: 'timed-message',
        text: 'Still working',
        phase: 'commentary',
        memoryCitation: null,
        delivery: null,
        questions: null,
        ...timing,
      };
      expect(mapItem(item)).toEqual({
        type: 'agentMessage',
        moderation: null,
        id: 'timed-message',
        text: 'Still working',
        phase: 'commentary',
      });
    },
  );
  it.each([{ fileId: 'attachment-image' }, { result: 'legacy-inline-image' }])(
    'preserves generated image references and legacy results without exposing backend metadata: %j',
    (image) => {
      const item: ThreadItem = {
        id: 'generated-image',
        generationId: 'generation-166',
        type: 'imageGeneration',
        status: 'completed',
        revisedPrompt: null,
        failure: null,
        inputImages: [{ path: '/tmp/input.png', sha256: 'a'.repeat(64) }],
        ...image,
      };
      const expected = {
        id: item.id,
        type: 'imageGeneration',
        status: 'completed',
        details: item,
      };
      expect(mapItem(item)).toEqual(expected);
      expect(mapItem({ ...item, imageMetadata: { surfaceSpecific: 'hidden' } })).toEqual(expected);
    },
  );
});

it('maps Fast defaults, confirmed tiers and explicit clearing across native lifecycle RPCs', async () => {
  const { adapter, events, requests } = await fixture({
    configOverrides: { service_tier: 'fast' },
  });
  expect((await adapter.readRuntimeSettings('/tmp')).serviceTier).toBe('fast');
  expect(adapter.diagnostics().models[0]?.serviceTiers).toContain('fast');
  const thread = await adapter.createThread('/tmp', { serviceTier: 'fast' });
  expect(thread.runtimeSettings?.serviceTier).toBe('fast');
  // Stored Thread metadata has no tier. It must never claim standard speed.
  expect((await adapter.readThread(thread.id)).runtimeSettings?.serviceTier).toBeUndefined();
  expect((await adapter.resumeThread(thread.id, '/tmp')).runtimeSettings?.serviceTier).toBe('fast');
  expect((await adapter.forkThread(thread.id, '/tmp')).runtimeSettings?.serviceTier).toBe('fast');
  expect(
    (await adapter.forkThread(thread.id, '/tmp', { serviceTier: null })).runtimeSettings
      ?.serviceTier,
  ).toBeNull();
  await adapter.startTurn(thread.id, '/tmp', '关闭 Fast', { serviceTier: null });
  await waitFor(() => events.find((event) => event.type === 'threadSettings'));
  expect(events.findLast((event) => event.type === 'threadSettings')).toMatchObject({
    settings: { serviceTier: null },
  });
  const calls = await requests();
  expect(
    calls.find((entry) => entry.method === 'thread/start' && !entry.params.ephemeral)?.params
      .serviceTier,
  ).toBe('fast');
  expect(calls.find((entry) => entry.method === 'turn/start')?.params).toHaveProperty(
    'serviceTier',
    null,
  );
  expect(calls.find((entry) => entry.method === 'thread/resume')?.params).not.toHaveProperty(
    'serviceTier',
  );
});

it('maps native skills/list with the exact cwd and explicit cache refresh', async () => {
  const { adapter, requests } = await fixture();
  const catalog = await adapter.listSkills('/server/project', true);
  expect(catalog.cwd).toBe('/server/project');
  expect(catalog.skills.map((skill) => skill.path)).toEqual([
    '/server/project/repo/SKILL.md',
    '/server/project/user/SKILL.md',
  ]);
  expect((await requests()).find((entry) => entry.method === 'skills/list')?.params).toEqual({
    cwds: ['/server/project'],
    forceReload: true,
  });
});

it('preserves native skill items alongside text and images in turn starts', async () => {
  const { adapter, requests } = await fixture();
  const thread = await adapter.createThread('/test/project');
  const skills = [
    { name: 'review-code', path: '/test/project/repo/SKILL.md', cwd: '/test/project' },
  ];
  await adapter.startTurn(
    thread.id,
    '/test/project',
    '$review-code [approval]',
    undefined,
    undefined,
    skills,
  );
  const native = (await requests()).filter(
    (entry) => entry.params?.threadId === thread.id && entry.method === 'turn/start',
  );
  expect(native.map((entry) => entry.method)).toEqual(['turn/start']);
  for (const request of native)
    expect(request.params.input).toContainEqual({
      type: 'skill',
      name: skills[0]!.name,
      path: skills[0]!.path,
    });
});

describe('configured permission precedence', () => {
  it.each(['0.171.0', '0.172.0', '0.173.0', '0.174.0', '0.175.0', '0.177.1'])(
    'does not label a writable layered configuration read-only on Codex %s',
    async (codexVersion) => {
      const user = { type: 'user' as const, file: '/tmp/user-config.toml', profile: null };
      const project = { type: 'project' as const, dotCodexFolder: '/tmp/project/.codex' };
      const { adapter, requests } = await fixture(
        {
          codexVersion,
          configOverrides: { default_permissions: ':read-only', sandbox_mode: 'workspace-write' },
          configLayers: [
            {
              name: user,
              version: 'user-v1',
              config: { default_permissions: ':read-only' },
              disabledReason: null,
            },
            {
              name: project,
              version: 'project-v1',
              config: { sandbox_mode: 'workspace-write' },
              disabledReason: null,
            },
          ],
          configOrigins: {
            default_permissions: { name: user, version: 'user-v1' },
            sandbox_mode: { name: project, version: 'project-v1' },
          },
          threadSandbox: 'workspace-write',
        },
        15000,
      );
      expect((await adapter.readRuntimeSettings('/tmp/project')).permissionMode).toBe(null);
      expect((await adapter.readGlobalDefaults()).settings.permissionMode).toBe(null);
      const thread = await adapter.createThread('/tmp/project');
      expect(thread.runtimeSettings).toMatchObject({
        sandbox: 'workspace-write',
        permissionMode: 'ask',
      });
      const start = (await requests()).find((call) => call.method === 'thread/start')!;
      expect(start.params).not.toHaveProperty('sandbox');
      expect(start.params).not.toHaveProperty('permissions');
    },
  );

  const mixedConfigs: NonNullable<SimulatorOptions['configOverrides']>[] = [
    { default_permissions: ':read-only', sandbox_mode: 'workspace-write' },
    { default_permissions: ':workspace', sandbox_mode: 'read-only' },
    { default_permissions: ':read-only', sandbox_mode: 'read-only' },
    {
      default_permissions: ':danger-full-access',
      sandbox_mode: 'workspace-write',
      approval_policy: 'never',
    },
  ];
  it.each(mixedConfigs)(
    'keeps mixed permission mechanisms undetermined: %j',
    async (configOverrides) => {
      const { adapter } = await fixture({ configOverrides });
      expect((await adapter.readRuntimeSettings('/tmp')).permissionMode).toBe(null);
      expect((await adapter.readGlobalDefaults()).settings.permissionMode).toBe(null);
    },
  );

  const standardConfigs: {
    config: NonNullable<SimulatorOptions['configOverrides']>;
    mode: string;
  }[] = [
    { config: { sandbox_mode: 'read-only' }, mode: 'read-only' },
    { config: { sandbox_mode: 'workspace-write' }, mode: 'ask' },
    {
      config: { sandbox_mode: 'workspace-write', approvals_reviewer: 'auto_review' },
      mode: 'auto-review',
    },
    {
      config: { sandbox_mode: 'danger-full-access', approval_policy: 'never' },
      mode: 'full-access',
    },
    { config: { sandbox_mode: null, default_permissions: ':read-only' }, mode: 'read-only' },
    { config: { sandbox_mode: null, default_permissions: ':workspace' }, mode: 'ask' },
  ];
  it.each(standardConfigs)(
    'retains unambiguous standard permission modes: $mode $config',
    async ({ config, mode }) => {
      const { adapter } = await fixture({ configOverrides: config });
      expect((await adapter.readRuntimeSettings('/tmp')).permissionMode).toBe(mode);
      expect((await adapter.readGlobalDefaults()).settings.permissionMode).toBe(mode);
    },
  );
});

describe('global session defaults', () => {
  it('uses the global provider catalog for defaults and awaits validation before writing', async () => {
    const { adapter, requests } = await fixture({
      codexVersion: '0.180.0',
      modelProvider: 'startup',
      configOverrides: { model_provider: 'global' },
      configModel: 'global-first',
      configEffort: 'high',
      modelPageSize: 1,
      providerModels: {
        startup: [{ id: 'startup-only', efforts: ['high'] }],
        global: [
          { id: 'global-first', efforts: ['high'] },
          { id: 'global-second', efforts: ['low'] },
        ],
        other: [{ id: 'other-only', efforts: ['high'] }],
      },
    });
    const before = (await requests()).length;
    const initial = await adapter.readGlobalDefaults();
    expect(initial.models.map((model) => model.id)).toEqual(['global-first', 'global-second']);
    await adapter.saveGlobalDefaults({
      version: initial.version,
      settings: { model: 'global-second', reasoningEffort: 'low', permissionMode: null },
    });
    const saved = await adapter.readGlobalDefaults();
    for (const settings of [
      { model: 'other-only', reasoningEffort: 'high', permissionMode: null },
      { model: 'global-second', reasoningEffort: 'high', permissionMode: null },
    ])
      await expect(
        adapter.saveGlobalDefaults({ version: saved.version, settings }),
      ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const calls = (await requests()).slice(before);
    expect(calls.filter((call) => call.method === 'config/batchWrite')).toHaveLength(1);
    expect(
      calls
        .filter((call) => call.method === 'config/read')
        .every((call) => !('cwd' in call.params)),
    ).toBe(true);
    const pages = calls.filter(
      (call) => call.method === 'model/list' && call.params.cursor === '1',
    );
    expect(pages.length).toBeGreaterThan(0);
    expect(pages.every((call) => call.params.modelProvider === 'global')).toBe(true);
  });

  it('reads user defaults without project cwd and atomically saves for new threads only', async () => {
    const { adapter, requests } = await fixture({ models: ['simulated-model', 'other-model'] });
    const existing = await adapter.createThread('/tmp');
    const initial = await adapter.readGlobalDefaults();
    expect(initial.settings.permissionMode).toBe('read-only');
    expect(JSON.stringify(initial)).not.toContain('private-test-key');
    expect(JSON.stringify(initial)).not.toContain('private instructions');
    await adapter.saveGlobalDefaults({
      version: initial.version,
      settings: { model: 'other-model', reasoningEffort: 'high', permissionMode: 'auto-review' },
    });
    const saved = await adapter.readGlobalDefaults();
    expect(saved.settings).toEqual({
      model: 'other-model',
      reasoningEffort: 'high',
      permissionMode: 'auto-review',
    });
    const calls = await requests();
    expect(
      calls
        .filter((call) => call.method === 'config/read' && call.params.includeLayers === true)
        .every((call) => !('cwd' in call.params)),
    ).toBe(true);
    const write = calls.find((call) => call.method === 'config/batchWrite')!;
    expect(write.params.reloadUserConfig).toBe(false);
    expect(write.params.expectedVersion).toBe(initial.version);
    expect(write.params).not.toHaveProperty('filePath');
    expect((await adapter.resumeThread(existing.id, '/tmp')).runtimeSettings).toMatchObject({
      model: 'simulated-model',
      permissionMode: 'read-only',
    });
    expect((await adapter.createThread('/tmp')).runtimeSettings).toMatchObject({
      model: 'other-model',
      reasoningEffort: 'high',
      permissionMode: 'auto-review',
    });
    await expect(
      adapter.saveGlobalDefaults({
        version: initial.version,
        settings: { model: 'simulated-model', reasoningEffort: 'medium', permissionMode: 'ask' },
      }),
    ).rejects.toThrow();
    expect((await adapter.readGlobalDefaults()).settings).toEqual(saved.settings);
  });
  it('rejects invalid models, efforts and unavailable automatic review before writing', async () => {
    const { adapter, requests } = await fixture({ guardianApproval: false });
    for (const settings of [
      { model: 'missing', reasoningEffort: 'high', permissionMode: null },
      { model: 'simulated-model', reasoningEffort: 'unsupported', permissionMode: null },
      { model: null, reasoningEffort: 'high', permissionMode: null },
      { model: 'simulated-model', reasoningEffort: 'high', permissionMode: 'auto-review' as const },
    ])
      await expect(
        adapter.saveGlobalDefaults({
          version: null,
          settings,
        }),
      ).rejects.toThrow();
    expect((await requests()).some((call) => call.method === 'config/batchWrite')).toBe(false);
  });
  it('does not rewrite permission keys when preserving an existing custom profile', async () => {
    const { adapter, requests } = await fixture({
      configOverrides: { default_permissions: 'custom-profile' },
    });
    const initial = await adapter.readGlobalDefaults();
    expect(initial.settings.permissionMode).toBe(null);
    await adapter.saveGlobalDefaults({
      version: initial.version,
      settings: { model: 'simulated-model', reasoningEffort: null, permissionMode: null },
    });
    expect(
      (await requests()).find((call) => call.method === 'config/batchWrite')?.params.edits,
    ).toEqual([
      { keyPath: 'model', value: 'simulated-model', mergeStrategy: 'replace' },
      { keyPath: 'model_reasoning_effort', value: null, mergeStrategy: 'replace' },
    ]);
  });
});

describe('MCP configuration reload', () => {
  it('invalidates plugin caches first and only verifies loaded sessions', async () => {
    const { adapter, requests, dir } = await fixture({ videoTool: true });
    const thread = await adapter.createThread(dir);
    const start = (await requests()).length;
    const receipt = await adapter.reloadMcpConfig();
    expect(await receipt.verify('unloaded')).toEqual({ status: 'unverified', servers: [] });
    expect(await receipt.verify(thread.id)).toEqual({
      status: 'reloaded',
      servers: [{ name: 'codex_apps', status: 'connected' }],
    });
    receipt.close();
    const calls = (await requests()).slice(start).filter((r) => !r.method?.startsWith('account/'));
    expect(calls.map((r) => r.method)).toEqual([
      'config/batchWrite',
      'config/mcpServer/reload',
      'thread/loaded/list',
      'thread/loaded/list',
      'mcpServerStatus/list',
    ]);
    expect(calls[0]?.params).toEqual({ edits: [], reloadUserConfig: false });
    expect(calls[1]).not.toHaveProperty('params');
    expect(calls.at(-1)?.params).toEqual({
      threadId: thread.id,
      detail: 'toolsAndAuthOnly',
      cursor: null,
      limit: 50,
    });
  });
  it('does not depend on the cache side effect for another CLI version', async () => {
    const { adapter, requests } = await fixture({ codexVersion: '9.9.9' });
    await expect(adapter.reloadMcpConfig()).rejects.toMatchObject({
      code: 'PROTOCOL_INCOMPATIBLE',
    });
    expect((await requests()).filter((r) => r.method?.startsWith('config/'))).toEqual([]);
  });
  it('stops after an unacknowledged cache refresh', async () => {
    const { adapter, requests } = await fixture({ configWriteFailure: true });
    await expect(adapter.reloadMcpConfig()).rejects.toBeInstanceOf(Error);
    expect((await requests()).filter((r) => r.method === 'config/mcpServer/reload')).toEqual([]);
  });
  it('never sends an old verification to a replacement app-server', async () => {
    const { adapter, requests } = await fixture();
    const receipt = await adapter.reloadMcpConfig();
    await adapter.stop();
    await adapter.start();
    await expect(receipt.verify('old')).rejects.toMatchObject({ code: 'CODEX_UNAVAILABLE' });
    receipt.close();
    expect((await requests()).filter((r) => r.method === 'thread/loaded/list')).toEqual([]);
  });
});
