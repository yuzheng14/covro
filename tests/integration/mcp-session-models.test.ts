import { readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it, vi } from 'vitest';
import { CodexAdapter } from '../../src/codex/adapter.js';
import { CODEX_COMPATIBILITY } from '../../src/codex/compatibility.js';
import type { CodexClient } from '../../src/codex/types.js';
import { CodexError } from '../../src/codex/transport.js';
import { AppError } from '../../src/shared/errors.js';
import type { RuntimeSettings } from '../../src/shared/types.js';
import { operationId, deferred } from './domain-helpers.js';
import { cleanup, setupManaged, type ToolArguments } from './managed-mcp-helpers.js';

const request = () => ({
  project_id: 'project',
  prompt: 'Check the target',
  request_key: operationId(),
});

const defaults: RuntimeSettings = {
  modelProvider: 'target',
  model: 'base',
  reasoningEffort: 'medium',
  serviceTier: null,
  modelCatalog: {
    provider: 'target',
    models: [
      {
        id: 'base',
        name: 'Base',
        description: '',
        reasoningEfforts: ['medium', 'high'],
        serviceTiers: ['fast'],
      },
      {
        id: 'other',
        name: 'Other',
        description: '',
        reasoningEfforts: ['medium'],
        serviceTiers: [],
      },
    ],
  },
};
const source: RuntimeSettings = {
  modelProvider: 'target',
  model: 'base',
  reasoningEffort: 'high',
  serviceTier: 'fast',
  permissionMode: 'full-access',
  sandbox: 'danger-full-access',
  approvalPolicy: 'never',
  approvalReviewer: 'auto_review',
  networkAccess: true,
  writableRoots: ['/private'],
  collaborationMode: 'plan',
};

async function configured() {
  const ctx = await setupManaged({ withUnassigned: true });
  const { codex, session } = ctx;
  const setSource = (settings: RuntimeSettings) =>
    codex.emit({ type: 'threadSettings', threadId: session.threadId, settings });
  const read = vi.spyOn(codex, 'readRuntimeSettings').mockResolvedValue(defaults);
  const original = codex.createThread.bind(codex);
  const create = vi.spyOn(codex, 'createThread').mockImplementation(async (cwd, settings) => {
    const thread = await original(cwd, settings);
    thread.runtimeSettings = { ...defaults, ...settings };
    return thread;
  });
  const start = vi.spyOn(codex, 'startTurn');
  return { ...ctx, read, create, start, setSource };
}

async function setupAdapter() {
  const ctx = await setupManaged({ withUnassigned: true });
  const { directory } = ctx;
  const codex: CodexClient = ctx.codex;
  const logPath = join(directory, 'model-requests.jsonl');
  const adapter = new CodexAdapter({
    binary: process.execPath,
    args: [
      '--import',
      'tsx',
      resolve('tests/fixtures/app-server.ts'),
      '--options',
      JSON.stringify({
        logPath,
        codexVersion: CODEX_COMPATIBILITY.recommended,
        configModel: 'base',
        modelProvider: 'target',
        modelPageSize: 1,
        providerModels: {
          target: [
            { id: 'base', efforts: ['medium'] },
            { id: 'advanced', efforts: ['high'], tiers: ['fast'] },
          ],
        },
      }),
    ],
  });
  cleanup.push(() => adapter.stop());
  await adapter.start();
  vi.spyOn(codex, 'readRuntimeSettings').mockImplementation(
    adapter.readRuntimeSettings.bind(adapter),
  );
  vi.spyOn(codex, 'createThread').mockImplementation(adapter.createThread.bind(adapter));
  const start = vi.spyOn(codex, 'startTurn').mockImplementation(adapter.startTurn.bind(adapter));
  const requests = () => {
    const raw = readFileSync(logPath, 'utf8');
    return raw
      .slice(0, raw.lastIndexOf('\n'))
      .split('\n')
      .map((line) => JSON.parse(line) as { method: string; params: Record<string, unknown> });
  };
  return { ...ctx, adapter, start, requests };
}

it('rechecks the caller after native validation and withholds the first turn after access expires', async () => {
  const { observe, session, call, start, adapter, requests } = await setupAdapter();
  const id = operationId();
  const args = { ...request(), model: 'base' };
  start.mockImplementationOnce((...params) => {
    observe(session, id, 'create_session', args, { started: false });
    return adapter.startTurn(...params);
  });
  const result = await call('create_session', args, session, id);
  expect(result).toMatchObject({
    isError: true,
    structuredContent: {
      stage: 'created',
      status: 'failed',
      thread_id: expect.any(String),
      error: { code: 'MCP_SESSION_REQUIRED' },
    },
  });
  expect(requests().some(({ method }) => method === 'turn/start')).toBe(false);
  expect(await call('create_session', args)).toEqual(result);
});

it('passes independent choices through the gateway to the actual thread/start and first turn/start RPCs', async () => {
  const { directory, project, call, service, requests, adapter } = await setupAdapter();
  const first = { ...request(), model: 'advanced', reasoning_effort: 'high', service_tier: 'fast' };
  const second = { ...request(), project_id: null, model: 'base', service_tier: null };
  for (const args of [first, second]) {
    expect(
      (await call('list_models', { project_id: args.project_id })).structuredContent,
    ).toMatchObject({
      models: [{ model: 'base' }, { model: 'advanced', service_tiers: ['fast'] }],
    });
    const reply = await call('create_session', args);
    expect(reply.structuredContent).toMatchObject({
      status: 'acknowledged',
      stage: 'submitted',
      turn_id: expect.any(String),
      requested_settings: { model: args.model, service_tier: args.service_tier },
      confirmed_settings: {
        model: args.model,
        service_tier: args.service_tier,
        service_tier_known: true,
      },
    });
    const threadId = String((reply.structuredContent as { thread_id: string }).thread_id);
    expect(adapter.captureToolTurnSettings(threadId)).toMatchObject({
      model: args.model,
      serviceTier: args === first ? 'priority' : 'default',
      effort: args === first ? 'high' : 'medium',
    });
    expect(service.projection.get(threadId)?.runtimeSettings).toMatchObject({
      model: args.model,
      serviceTier: args.service_tier,
      reasoningEffort: args === first ? 'high' : 'medium',
    });
    expect(await call('create_session', args)).toEqual(reply);
  }
  const calls = requests();
  const starts = calls
    .filter((c) => c.method === 'thread/start' && !c.params.ephemeral)
    .map((c) => c.params);
  expect(starts).toEqual([
    {
      cwd: realpathSync(project),
      model: 'advanced',
      config: { model_reasoning_effort: 'high' },
      serviceTier: 'fast',
    },
    {
      cwd: expect.stringContaining(realpathSync(join(directory, 'workspaces')) + '/'),
      model: 'base',
      config: { model_reasoning_effort: 'medium' },
      serviceTier: null,
    },
  ]);
  expect(
    calls
      .filter(
        (c) =>
          c.method === 'turn/start' &&
          starts.some((s) => s.cwd === c.params.cwd) &&
          !c.params.outputSchema,
      )
      .map((c) => c.params),
  ).toMatchObject([
    { model: 'advanced', effort: 'high', serviceTier: 'fast' },
    { model: 'base', effort: 'medium', serviceTier: null },
  ]);
  expect(calls.some((c) => c.method === 'config/batchWrite')).toBe(false);
});

it('restricts every selection to a live matching managed call while preserving legacy calls', async () => {
  const { managed, client, read, create, start, call } = await configured();
  const args = { ...request(), model: 'base' };
  const schema = async (connection: typeof managed) =>
    (await connection.listTools()).tools.find((t) => t.name === 'create_session')!.inputSchema;
  expect((await schema(client)).properties).not.toHaveProperty('model');
  expect(Object.keys((await schema(managed)).properties!)).toEqual(
    expect.arrayContaining(['model', 'reasoning_effort', 'service_tier', 'inherit_settings']),
  );
  expect(await client.callTool({ name: 'create_session', arguments: args })).toMatchObject({
    isError: true,
  });
  expect(await managed.callTool({ name: 'create_session', arguments: args })).toMatchObject({
    structuredContent: { error: { code: 'MCP_SESSION_REQUIRED' } },
  });
  const invalid: ToolArguments[] = [
    { sandbox: 'read-only' },
    { inherit_settings: 'yes' },
    { service_tier: 'priority' },
    { source_thread_id: 'other' },
    { model: '' },
  ];
  for (const extra of invalid) {
    expect(await call('create_session', { ...args, ...extra })).toMatchObject({ isError: true });
  }
  expect(create).not.toHaveBeenCalled();
  expect(
    (await call('create_session', { ...request(), inherit_settings: true })).structuredContent,
  ).toMatchObject({ error: { code: 'MODEL_INHERITANCE_UNAVAILABLE' } });
  expect(
    (await call('create_session', { ...request(), inherit_settings: false })).structuredContent,
  ).toMatchObject({ stage: 'submitted' });
  expect(read).not.toHaveBeenCalled();
  expect(start.mock.calls[0]?.[3]).toBeUndefined();
});

it('snapshots only model settings once, including a live tier, and rejects changed requests or callers', async () => {
  const { session, other, call, service, read, setSource, start, create } = await configured();
  setSource(source);
  service.projection.get(session.threadId)!.liveSettings = {
    turnId: session.turnId,
    serviceTier: null,
    approvalReviewer: 'auto_review',
  };
  const args = { ...request(), inherit_settings: true, notifications: false };
  const delayed = deferred<RuntimeSettings>();
  read.mockReturnValueOnce(delayed.promise);
  const first = call('create_session', args);
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  setSource({ ...source, model: 'other', reasoningEffort: 'medium' });
  expect((await call('create_session', args)).structuredContent).toMatchObject({
    status: 'dispatching',
  });
  delayed.resolve(defaults);
  const receipt = await first;
  expect(receipt.structuredContent).toMatchObject({
    requested_settings: { inherit_settings: true },
    confirmed_settings: { model: 'base', reasoning_effort: 'high', service_tier: null },
    stage: 'submitted',
  });
  expect(await call('create_session', args)).toEqual(receipt);
  expect((await call('create_session', args, other)).structuredContent).toMatchObject({
    error: { code: 'OPERATION_CONFLICT' },
  });
  const changes: ToolArguments[] = [
    { model: 'base' },
    { reasoning_effort: 'high' },
    { service_tier: null },
    { inherit_settings: false },
  ];
  for (const change of changes) {
    expect((await call('create_session', { ...args, ...change })).structuredContent).toMatchObject({
      error: { code: 'OPERATION_CONFLICT' },
    });
  }
  expect(read).toHaveBeenCalledOnce();
  expect(start).toHaveBeenCalledOnce();
  expect(create).toHaveBeenCalledOnce();
  const picked = { model: 'base', reasoningEffort: 'high', serviceTier: null };
  expect(create.mock.calls[0]?.[1]).toEqual(picked);
  expect(start.mock.calls[0]?.[3]).toEqual(picked);
  expect(JSON.stringify(receipt)).not.toMatch(/approval|sandbox|private|full-access|plan/);
});

it('distinguishes an omitted tier from a deliberate reset of the target default', async () => {
  const { call, read, start } = await configured();
  read.mockResolvedValue({ ...defaults, serviceTier: 'fast' });
  const args = { ...request(), prompt: 'x'.repeat(100_000), model: 'base' };
  const keep = await call('create_session', args);
  expect(keep.structuredContent).toMatchObject({ confirmed_settings: { service_tier: 'fast' } });
  expect(keep.structuredContent).not.toHaveProperty('requested_settings.service_tier');
  expect(
    (await call('create_session', { ...args, service_tier: null })).structuredContent,
  ).toMatchObject({
    error: { code: 'OPERATION_CONFLICT' },
  });
  const reset = await call('create_session', { ...request(), model: 'base', service_tier: null });
  expect(reset.structuredContent).toMatchObject({
    requested_settings: { service_tier: null },
    confirmed_settings: { service_tier: null },
  });
  expect(start.mock.calls.map((call) => call[3]?.serviceTier)).toEqual(['fast', null]);
});

it('honors partial overrides, revalidates after changing model and never borrows a provider', async () => {
  const { call, setSource, create, start, read } = await configured();
  setSource(source);
  const inherited = { ...request(), inherit_settings: true };
  const ok = await call('create_session', {
    ...inherited,
    service_tier: null,
    reasoning_effort: 'medium',
  });
  expect(ok.structuredContent).toMatchObject({
    confirmed_settings: { model: 'base', reasoning_effort: 'medium', service_tier: null },
  });
  expect(
    (await call('create_session', { ...request(), inherit_settings: true })).structuredContent,
  ).toMatchObject({
    confirmed_settings: { model: 'base', reasoning_effort: 'high', service_tier: 'fast' },
  });
  expect(
    (await call('create_session', { ...request(), reasoning_effort: 'high' })).structuredContent,
  ).toMatchObject({
    confirmed_settings: { model: 'base', reasoning_effort: 'high', service_tier: null },
  });
  expect((await call('list_models', { project_id: 'project' })).structuredContent).toMatchObject({
    models: [{ model: 'base' }, { model: 'other' }],
  });
  read.mockResolvedValueOnce({ ...defaults, modelCatalog: { provider: 'target', models: [] } });
  expect(
    (await call('create_session', { ...request(), model: 'base' })).structuredContent,
  ).toMatchObject({ error: { code: 'MODEL_UNAVAILABLE' } });
  for (const [params, code] of [
    [{ inherit_settings: true, model: 'other' }, 'MODEL_EFFORT_UNSUPPORTED'],
    [
      { inherit_settings: true, model: 'other', reasoning_effort: 'medium' },
      'MODEL_TIER_UNSUPPORTED',
    ],
    [{ model: 'unknown' }, 'MODEL_UNAVAILABLE'],
    [{ model: 'other', service_tier: 'fast' }, 'MODEL_TIER_UNSUPPORTED'],
  ] as const) {
    expect(
      (await call('create_session', { ...request(), ...params })).structuredContent,
    ).toMatchObject({ error: { code } });
  }
  setSource({ ...source, modelProvider: 'different' });
  expect(
    (await call('create_session', { ...request(), inherit_settings: true })).structuredContent,
  ).toMatchObject({ error: { code: 'MODEL_PROVIDER_MISMATCH' } });
  expect(start).toHaveBeenCalledTimes(3);
  expect(create).toHaveBeenCalledTimes(3);
});

it('blocks dispatch if the caller expires during discovery', async () => {
  const { call, session, observe, read, create, start } = await configured();
  const id = operationId();
  const args = { ...request(), model: 'base' };
  read.mockImplementationOnce(async () => {
    observe(session, id, 'create_session', args, { started: false });
    return defaults;
  });
  expect((await call('create_session', args, session, id)).structuredContent).toMatchObject({
    error: { code: 'MCP_SESSION_REQUIRED' },
  });
  expect(create).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});

it.each(['mismatch', 'rejected', 'lost', 'creation lost'])(
  'replays a %s receipt with the original known settings and no duplicate dispatch',
  async (failure) => {
    const { call, create, start, read, codex } = await configured();
    if (failure === 'mismatch') {
      const normal = create.getMockImplementation()!;
      create.mockImplementationOnce(async (cwd, settings) => {
        const thread = await normal(cwd, settings);
        thread.runtimeSettings = { ...defaults, model: 'other' };
        return thread;
      });
    } else if (failure === 'creation lost')
      create.mockRejectedValueOnce(new CodexError('RESULT_UNKNOWN', 'lost', true));
    else
      start.mockRejectedValueOnce(
        failure === 'lost'
          ? new CodexError('RESULT_UNKNOWN', 'lost', true)
          : new AppError('REJECTED', 'failed'),
      );
    const args = { ...request(), model: 'base', reasoning_effort: 'high' };
    const result = await call('create_session', args);
    const missing = failure === 'creation lost';
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        stage: missing ? 'creating' : 'created',
        status: failure.includes('lost') ? 'unknown' : 'failed',
        requested_settings: { model: 'base', reasoning_effort: 'high' },
        ...(!missing
          ? {
              thread_id: expect.any(String),
              url: expect.any(String),
              confirmed_settings: { model: failure === 'mismatch' ? 'other' : 'base' },
            }
          : {}),
      },
    });
    expect(await call('create_session', args)).toEqual(result);
    expect(read).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
    expect(start).toHaveBeenCalledTimes(failure === 'mismatch' || missing ? 0 : 1);
    expect(codex.steers).toBe(0);
  },
);
