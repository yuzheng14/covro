/** Explicit fixture-backed browser test entry. Production never imports this module. */
import { mkdtemp, rm, mkdir, writeFile, rename, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CovroTools } from '../src/server/mcp/tools.js';
import { isDeepStrictEqual } from 'node:util';
import { CodexAdapter } from '../src/codex/adapter.js';
import type { CodexClient, CodexDiagnostics, CodexEvent } from '../src/codex/types.js';
import { parseConfig } from '../src/server/config.js';
import { startGateway } from '../src/server/main.js';
import { AppError } from '../src/shared/errors.js';
import { systemInspector } from '../src/server/preview/processes.js';

/** Test-only diagnostics controls; the production adapter has no hook. */
class ControlledFixture implements CodexClient {
  managedSessionCall?: CodexClient['managedSessionCall'];
  get mediaInput() {
    return this.inner.mediaInput;
  }
  readGlobalDefaults = () => this.inner.readGlobalDefaults!();
  saveGlobalDefaults: NonNullable<CodexClient['saveGlobalDefaults']> = (input) =>
    this.inner.saveGlobalDefaults!(input);
  refreshAccountUsage = () => this.inner.refreshAccountUsage!();
  executeCommand: NonNullable<CodexClient['executeCommand']> = (...args) =>
    this.inner.executeCommand!(...args);
  terminateCommand: NonNullable<CodexClient['terminateCommand']> = (...args) =>
    this.inner.terminateCommand!(...args);
  private version = 'fixture-unverified-1';
  private unavailable = false;
  private seedingExternal = false;
  private readonly externalFailures = new Map<string, AppError>();
  private readonly listeners = new Set<(event: CodexEvent) => void>();
  constructor(
    private readonly inner: CodexClient,
    private readonly historyPath: string,
  ) {
    inner.onEvent((event) => {
      // History written by another app-server has no live notifications in this gateway.
      if (this.seedingExternal && event.type !== 'runtime') return;
      this.publish(
        event.type === 'runtime' ? { type: 'runtime', diagnostics: this.diagnostics() } : event,
      );
    });
  }
  // Test-only home shared with the browser fixture. Never use the developer's home.
  imageOutput() {
    const userHome = join(this.historyPath, '..', 'user');
    const epoch = this.epoch;
    return {
      userHome,
      home: join(userHome, '.codex'),
      isCurrent: () => this.ready && this.epoch === epoch,
      directoryMatches: async (path: string) =>
        path === join(userHome, '.codex', 'skills', 'release-notes') ||
        path === join(userHome, '.codex', 'generated_images'),
    };
  }
  get epoch() {
    return this.inner.epoch;
  }
  get pid() {
    return this.inner.pid;
  }
  get ready() {
    return this.inner.ready && !this.unavailable;
  }
  diagnostics(): CodexDiagnostics {
    return {
      ...this.inner.diagnostics(),
      codexVersion: this.version,
      compatibility: 'unverified',
      ready: this.ready,
      ...(this.unavailable
        ? { connection: 'unavailable' as const, error: '测试进程已不可用' }
        : {}),
    };
  }
  onEvent(listener: (event: CodexEvent) => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  start() {
    return this.inner.start();
  }
  stop() {
    return this.inner.stop();
  }
  archiveThread: CodexClient['archiveThread'] = (...args) => this.inner.archiveThread(...args);
  renameThread: CodexClient['renameThread'] = (...args) => this.inner.renameThread(...args);
  unarchiveThread: CodexClient['unarchiveThread'] = (...args) =>
    this.inner.unarchiveThread(...args);
  listThreads: CodexClient['listThreads'] = (...args) => this.inner.listThreads(...args);
  listSkills: NonNullable<CodexClient['listSkills']> = (...args) => this.inner.listSkills!(...args);
  searchFiles: NonNullable<CodexClient['searchFiles']> = (...args) =>
    this.inner.searchFiles!(...args);
  readRuntimeSettings: CodexClient['readRuntimeSettings'] = (...args) =>
    this.inner.readRuntimeSettings(...args);
  updateLiveSettings: NonNullable<CodexClient['updateLiveSettings']> = (...args) =>
    this.inner.updateLiveSettings!(...args);
  saveModelDefaults: CodexClient['saveModelDefaults'] = (...args) =>
    this.inner.saveModelDefaults(...args);
  readThreadPage: CodexClient['readThreadPage'] = (...args) => this.inner.readThreadPage!(...args);
  readThreadTurnItems: CodexClient['readThreadTurnItems'] = (...args) =>
    this.inner.readThreadTurnItems!(...args);
  readThread: CodexClient['readThread'] = (...args) => this.inner.readThread(...args);
  readThreadMetadata: CodexClient['readThreadMetadata'] = (...args) =>
    this.inner.readThreadMetadata(...args);
  createThread: CodexClient['createThread'] = (...args) => this.inner.createThread(...args);
  forkThread: CodexClient['forkThread'] = (...args) => this.inner.forkThread(...args);
  resumeThread: CodexClient['resumeThread'] = async (...args) => {
    const failure = this.externalFailures.get(args[0]);
    if (failure) throw failure;
    return this.inner.resumeThread(...args);
  };
  async seedExternal(cwd: string, state: 'free' | 'occupied' | 'error') {
    // Deliberately bypass the gateway's create/resume methods: this history is unmanaged.
    this.seedingExternal = true;
    try {
      const thread = await this.inner.createThread(cwd);
      if (state !== 'free')
        this.externalFailures.set(
          thread.id,
          state === 'occupied'
            ? new AppError('THREAD_IN_USE', '此会话正被其他进程使用', 409)
            : new AppError('CODEX_REQUEST_FAILED', '测试历史格式无法恢复', 400),
        );
      await this.inner.startTurn(thread.id, cwd, '已保存的会话历史');
      for (let i = 0; i < 100; i++) {
        const history = await this.inner.readThread(thread.id);
        if (history.turns.some((turn) => turn.status === 'completed')) return thread.id;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      throw new Error('External fixture did not finish');
    } finally {
      this.seedingExternal = false;
    }
  }
  releaseExternal(id: string) {
    this.externalFailures.delete(id);
  }
  startTurn: CodexClient['startTurn'] = (...args) => this.inner.startTurn(...args);
  startReview: CodexClient['startReview'] = (...args) => this.inner.startReview(...args);
  steerTurn: CodexClient['steerTurn'] = (...args) => this.inner.steerTurn(...args);
  interruptTurn: CodexClient['interruptTurn'] = (...args) => this.inner.interruptTurn(...args);
  getGoal = (id: string) => this.inner.getGoal!(id);
  mutateGoal: NonNullable<CodexClient['mutateGoal']> = (...args) => this.inner.mutateGoal!(...args);
  recapThread = (id: string, prompt: string) => this.inner.recapThread!(id, prompt);
  listGuardianDenials = (id: string) => this.inner.listGuardianDenials!(id);
  approveGuardianDenial = (id: string, denialId: string) =>
    this.inner.approveGuardianDenial!(id, denialId);
  compactThread: CodexClient['compactThread'] = (...args) => this.inner.compactThread(...args);
  respond: CodexClient['respond'] = (...args) => this.inner.respond(...args);
  async reset(version = 'fixture-unverified-1') {
    await this.stop();
    await rm(this.historyPath, { force: true });
    this.version = version;
    this.unavailable = false;
    this.externalFailures.clear();
  }
  update(version: string | undefined, unavailable: boolean | undefined) {
    if (version !== undefined) this.version = version;
    if (unavailable !== undefined) this.unavailable = unavailable;
    this.publish({ type: 'runtime', diagnostics: this.diagnostics() });
  }
  private publish(event: CodexEvent) {
    for (const listener of this.listeners) listener(event);
  }
  previewExecution(threadId: string, cwd: string, itemId: string) {
    this.publish({
      type: 'previewExecution',
      threadId,
      cwd,
      itemId,
      command: 'pnpm dev',
      source: 'agent',
    });
  }
}

// External fixture sessions must use the same canonical cwd as the project registry.
const root = await realpath(await mkdtemp(join(tmpdir(), 'codex-web-e2e-')));
const project = join(root, 'project');
const otherProject = join(root, 'other-project');
const historyPath = join(root, 'history.json');
const accountUsagePath = join(root, 'account-usage.json');
const fixtureOptionsPath = join(root, 'fixture-options.json');
const port = Number(process.env.E2E_PORT ?? 8788);
const origin = `http://127.0.0.1:${port}`;
await mkdir(project);
await mkdir(otherProject);
for (const path of ['docs/中文 说明.md', 'a/same.ts', 'b/same.ts', 'README.md']) {
  const target = join(project, path);
  await mkdir(join(target, '..'), { recursive: true });
  await writeFile(target, 'Fixture file reference content\n');
}
await writeFile(join(otherProject, 'other-only.txt'), 'Other workspace\n');
const config = parseConfig(
  {
    port,
    publicOrigin: [origin],
    dataDir: join(root, 'data'),
    projects: [
      { id: 'fixture', name: '测试项目', path: project },
      { id: 'fixture-other', name: '另一个项目', path: otherProject },
      { id: 'fixture-unavailable', name: '不可用项目', path: join(root, 'missing-project') },
    ],
  },
  join(root, 'config.json'),
);
config.demo = true;
const codex = new ControlledFixture(
  new CodexAdapter({
    // Windows cannot execute a POSIX shebang launcher. Run the same explicit
    // protocol fixture with Node; this never invokes the installed Codex CLI.
    binary: process.platform === 'win32' ? process.execPath : resolve('tests/fixtures/codex.mjs'),
    args: [
      ...(process.platform === 'win32'
        ? ['--import', import.meta.resolve('tsx'), resolve('tests/fixtures/app-server.ts')]
        : []),
      '--options',
      JSON.stringify({
        // Browser tests exercise user flows with realistic pipe chunks. Bytewise UTF-8
        // and JSONL fragmentation are covered by codex-transport.test.ts.
        fragmentBytes: 16 * 1024,
        turnDelayMs: 800,
        titleDelayMs: 1500,
        historyPath,
        accountUsagePath,
        optionsPath: fixtureOptionsPath,
        models: ['simulated-model', 'simulated-alternative'],
      }),
    ],
  }),
  historyPath,
);
const nativeInspector = systemInspector();
// Fixtures run under this host process rather than a native Codex executor.
const overrides = {
  codex,
  staticDir: resolve('dist/web'),
  previewInspector: nativeInspector
    ? {
        snapshot: () => nativeInspector.snapshot(process.pid),
        connected: nativeInspector.connected.bind(nativeInspector),
      }
    : undefined,
};
let runtime = await startGateway(config, overrides);
const previewChildren = new Map<string, ChildProcess>();
async function seedPreview(threadId: string, projectId: string) {
  const target = runtime.service.listProjects().find((p) => p.id === projectId && p.available);
  if (!target || !runtime.service.previewContext(threadId, target.canonicalRoot))
    throw new Error('Invalid fixture preview ownership');
  const cwd = target.canonicalRoot;
  const tag = projectId === 'fixture' ? 'Atlas' : 'Beacon';
  await mkdir(join(cwd, 'public'), { recursive: true });
  await writeFile(
    join(cwd, 'public', 'logo.svg'),
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="12" fill="${tag === 'Atlas' ? '#06b6d4' : '#a855f7'}"/></svg>`,
  );
  await writeFile(
    join(cwd, 'index.html'),
    `<html><head><title>${tag}</title><link rel="icon" href="/logo.svg"></head><body style="font-family:system-ui;padding:40px;background:#111827;color:#fff"><img src="/logo.svg" width="64" height="64"><h1>${tag}</h1><p id="state"></p><a style="color:#67e8f9" href="/deep/route">Open a route</a><script type="module" src="/main.js"></script></body></html>`,
  );
  await writeFile(
    join(cwd, 'main.js'),
    `document.querySelector('#state').textContent='Isolated Vite fixture · '+location.pathname.slice(import.meta.env.BASE_URL.length);if(import.meta.hot)import.meta.hot.accept();`,
  );
  const itemId = `fixture-preview-${randomUUID()}`;
  const child = fork(resolve('scripts/preview-probes/vite-child.ts'), [cwd, tag], {
    cwd,
    execArgv: ['--import', import.meta.resolve('tsx')],
    env: { ...process.env, CODEX_THREAD_ID: threadId, CODEX_TOOL_CALL_ID: itemId },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  await Promise.race([
    once(child, 'message'),
    once(child, 'exit').then(() => {
      throw new Error('Preview fixture exited');
    }),
  ]);
  previewChildren.set(threadId, child);
  codex.previewExecution(threadId, cwd, itemId);
}

// Separate loopback control listener exists only in this explicit test entry. Requests from a
// browser Origin are refused. It never adds a route or bypass to the production gateway.
let controlling = Promise.resolve();
const control = createServer((request, response) => {
  void (async () => {
    if (
      request.method !== 'POST' ||
      request.url !== '/runtime' ||
      request.headers.origin ||
      request.headers['content-type'] !== 'application/json'
    ) {
      response.writeHead(404).end();
      return;
    }
    let body = '';
    for await (const chunk of request) {
      body += String(chunk);
      if (Buffer.byteLength(body) > 4096) {
        response.writeHead(413).end();
        return;
      }
    }
    const input = JSON.parse(body) as {
      reset?: boolean;
      restart?: boolean;
      version?: string;
      unavailable?: boolean;
      external?: 'free' | 'occupied' | 'error';
      releaseThreadId?: string;
      delegate?: { threadId: string; prompt: string };
      wakeByAgent?: string;
      accountUsage?: object;
      fixtureOptions?: object;
      preview?: { threadId: string; projectId: string };
      stopPreview?: string;
    };
    if (
      input.version !== undefined &&
      (typeof input.version !== 'string' || input.version.length > 80)
    ) {
      response.writeHead(400).end();
      return;
    }
    if (input.unavailable !== undefined && typeof input.unavailable !== 'boolean') {
      response.writeHead(400).end();
      return;
    }
    let delegatedThreadId: string | undefined;
    let externalThreadId: string | undefined;
    const work = controlling.then(async () => {
      if (input.reset === true) {
        for (const child of previewChildren.values()) child.kill();
        previewChildren.clear();
      }
      if (input.reset === true) await rm(accountUsagePath, { force: true });
      if (input.reset === true) await rm(fixtureOptionsPath, { force: true });
      if (input.fixtureOptions)
        await writeFile(fixtureOptionsPath, JSON.stringify(input.fixtureOptions));
      if (input.accountUsage) {
        await writeFile(`${accountUsagePath}.tmp`, JSON.stringify(input.accountUsage));
        await rename(`${accountUsagePath}.tmp`, accountUsagePath);
      }
      if (input.restart === true) {
        await runtime.close();
        runtime = await startGateway(config, overrides);
      } else if (input.reset === true) {
        // A test reset must clear durable gateway intent as well as upstream history.
        // Restart above deliberately preserves that data for recovery tests.
        await runtime.close();
        await rm(join(root, 'data'), { recursive: true, force: true });
        await codex.reset(input.version);
        runtime = await startGateway(config, overrides);
      } else codex.update(input.version, input.unavailable);
      if (input.releaseThreadId) codex.releaseExternal(input.releaseThreadId);
      if (input.external) externalThreadId = await codex.seedExternal(project, input.external);
      if (input.delegate) {
        // Simulate only the owned stdio tool observation. Use the real MCP handler,
        // gateway and protocol fixture for creation and subsequent decisions.
        const { threadId, prompt } = input.delegate;
        const turnId = runtime.service.projection.get(threadId)?.turns.at(-1)?.id;
        const callId = randomUUID();
        const args = { project_id: 'fixture', prompt, request_key: randomUUID() };
        codex.managedSessionCall = (owner, id, tool, supplied) =>
          owner === threadId &&
          id === callId &&
          tool === 'create_session' &&
          isDeepStrictEqual(args, supplied)
            ? turnId
            : undefined;
        try {
          const tools = new CovroTools(runtime.service, origin);
          const receipt = await tools.createSession(
            args,
            { threadId, callId },
            new AbortController().signal,
          );
          if (receipt.isError || typeof receipt.structuredContent.thread_id !== 'string')
            throw new Error('Fixture delegation failed');
          delegatedThreadId = receipt.structuredContent.thread_id;
        } finally {
          codex.managedSessionCall = undefined;
        }
      }
      if (input.wakeByAgent) {
        const source = await runtime.service.createThread('fixture', {
          clientOperationId: randomUUID(),
        });
        const { threadId } = source.result as { threadId: string };
        // Synthetic caller in the loopback control fixture. Run the ordinary
        // gateway delivery path and keep its new target turn alive for tests.
        const receipt = await runtime.service.sendSessionMessage(
          input.wakeByAgent,
          { clientOperationId: randomUUID(), message: '[approval] Review the second task' },
          { threadId, callId: randomUUID(), turnId: randomUUID(), assertCurrent: () => {} },
        );
        if (receipt.status === 'failed') throw new Error('Fixture delivery failed');
      }
      if (input.preview) await seedPreview(input.preview.threadId, input.preview.projectId);
      if (input.stopPreview) {
        const child = previewChildren.get(input.stopPreview);
        child?.kill();
        if (child) previewChildren.delete(input.stopPreview);
      }
    });
    controlling = work.catch(() => {});
    await work;
    response
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify({ ...runtime.service.getSystem(), externalThreadId, delegatedThreadId }));
  })().catch((error: unknown) => {
    response.writeHead(500).end(error instanceof Error ? error.message : 'Fixture control failed');
  });
});
await new Promise<void>((resolveListening, reject) => {
  control.once('error', reject);
  control.listen(port + 1, '127.0.0.1', resolveListening);
});
console.log(`Explicit fixture server: ${origin}`);
let closing = false;
const close = () => {
  if (closing) return;
  closing = true;
  control.close();
  control.closeAllConnections();
  for (const child of previewChildren.values()) child.kill();
  void runtime.close().finally(async () => {
    nativeInspector?.close?.();
    await rm(root, { recursive: true, force: true });
  });
};
process.once('SIGINT', close);
process.once('SIGTERM', close);
process.on('message', (message) => {
  if (message === 'close') close();
});
