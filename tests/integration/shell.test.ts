import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { CodexAdapter } from '../../src/codex/adapter.js';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import { GatewayService } from '../../src/server/service.js';
import { ProjectRegistry } from '../../src/server/projects.js';
import { shellActive } from '../../src/shared/shell.js';
import { captureLogger } from '../fixtures/logging.js';
import { databaseHarness } from './domain-db-helpers.js';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
});
async function setup(confirm = true, unsupportedMethod?: string) {
  const db = databaseHarness();
  const project = realpathSync(db.directory) + '/project';
  mkdirSync(project);
  const second = join(db.directory, 'second');
  mkdirSync(second);
  const log = join(db.directory, 'requests.jsonl');
  const codex = new CodexAdapter({
    binary: process.execPath,
    requestTimeoutMs: 1000,
    args: [
      '--import',
      'tsx',
      resolve('tests/fixtures/app-server.ts'),
      '--options',
      JSON.stringify({ logPath: log, unsupportedMethod, codexVersion: '99.0.0' }),
    ],
  });
  const config = parseConfig(
    {
      projects: [
        { id: 'test', name: 'Test', path: project },
        { id: 'second', name: 'Second', path: second },
      ],
    },
    join(db.directory, 'config.json'),
  );
  const { logger, records } = captureLogger();
  const service = new GatewayService({
    workspacesRoot: join(db.directory, 'data', 'workspaces'),
    logger,
    store: db.store,
    projects: new ProjectRegistry(config.projects),
    codex,
  });
  cleanups.push(async () => {
    await service.shutdown();
    db.close();
  });
  await codex.start();
  if (confirm)
    await service.confirmCompatibility({
      clientOperationId: randomUUID(),
      codexEpoch: codex.epoch,
      codexVersion: service.getSystem().codexVersion!,
      verifiedVersion: service.getSystem().verifiedVersion,
      confirm: true,
    });
  const app = createApp({ config, service, logger, staticDir: db.directory });
  const post = (path: string, body: object, origin = 'http://127.0.0.1:8787') =>
    app.request(`http://127.0.0.1:8787${path}`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const start = async (command: string, projectId = 'test', id = randomUUID()) => {
    const response = await post(`/api/projects/${projectId}/shell`, {
      clientOperationId: id,
      command,
    });
    return { response, op: await response.json(), id };
  };
  const createThread = async (projectId: string | null = null) => {
    const op = await service.createThread(projectId, { clientOperationId: randomUUID() });
    const { threadId } = op.result as { threadId: string };
    return { threadId, cwd: db.store.getThreadLink(threadId)!.cwd };
  };
  const startThread = async (threadId: string, command = 'pwd', id = randomUUID()) => {
    const response = await post(`/api/threads/${threadId}/shell`, {
      clientOperationId: id,
      command,
    });
    return { response, op: await response.json(), id };
  };
  const run = (id: string) => service.shell.snapshot().commands.find((entry) => entry.id === id)!;
  const finished = (id: string) =>
    expect.poll(() => Boolean(run(id) && !shellActive(run(id)))).toBe(true);
  return {
    ...db,
    project,
    second,
    records,
    createThread,
    startThread,
    service,
    codex,
    app,
    post,
    start,
    run,
    finished,
    requests: () =>
      readFileSync(log, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
  };
}

it('executes in the canonical registered directory, streams both channels, records failure, and deduplicates receipts', async () => {
  const h = await setup();
  const command = "printf 'hello 中文\\n'; pwd; printf 'failure details\\n' >&2; exit 7";
  const { id, op } = await h.start(command);
  expect(op.status).toBe('acknowledged');
  await h.finished(id);
  expect(h.run(id)).toMatchObject({ cwd: h.project, status: 'failed', exitCode: 7 });
  expect(
    h
      .run(id)
      .output.filter((part) => part.stream === 'stdout')
      .map((part) => part.text)
      .join(''),
  ).toContain(`hello 中文\n${h.project}`);
  expect(
    h
      .run(id)
      .output.some((part) => part.stream === 'stderr' && part.text.includes('failure details')),
  ).toBe(true);
  expect((await h.start(command, 'test', id)).op).toEqual(op);
  expect((await h.start('different command', 'test', id)).response.status).toBe(409);
  const exec = h.requests().filter((request) => request.method === 'command/exec');
  expect(exec).toHaveLength(1);
  expect(exec[0].params).toMatchObject({
    cwd: h.project,
    streamStdoutStderr: true,
    tty: false,
    streamStdin: false,
    timeoutMs: 600000,
  });
  expect(exec[0].params).not.toHaveProperty('sandboxPolicy');
  expect(h.requests().some((request) => request.method === 'thread/start')).toBe(false);
  const snapshot = h.service.shell.snapshot();
  expect(h.service.shell.snapshot(snapshot.epoch, snapshot.revision).commands).toEqual([]);
});

it('retains live output independently of browser requests, separates projects and interrupts a running process', async () => {
  const h = await setup();
  const { id } = await h.start("printf 'first\\n'; sleep 0.3; printf 'second\\n'; sleep 30");
  await expect
    .poll(() =>
      h
        .run(id)
        .output.map((part) => part.text)
        .join(''),
    )
    .toContain('first');
  expect(h.run(id).status).toBe('running');
  expect(h.service.restartBlockers(true)).toContain('shell');
  expect((await h.start('pwd')).op).toMatchObject({ error: { code: 'SHELL_BUSY' } });
  expect(() => h.service.removeProject('test')).toThrow('活动任务');
  expect(h.service.prepareUpdate()).toMatchObject({ ready: false, reason: '等待 Shell 命令结束' });
  const other = await h.start('pwd', 'second');
  await h.finished(other.id);
  expect(
    h
      .run(other.id)
      .output.map((part) => part.text)
      .join(''),
  ).toContain(h.second);
  await expect
    .poll(() =>
      h
        .run(id)
        .output.map((part) => part.text)
        .join(''),
    )
    .toContain('second');
  const response = await h.post(`/api/shell/${id}/interrupt`, { clientOperationId: randomUUID() });
  expect((await response.json()).status).toBe('acknowledged');
  await h.finished(id);
  expect(h.run(id).status).toBe('interrupted');
  expect(h.run(id).exitCode).toBeTypeOf('number');
});

it('enforces existing Origin, maintenance, project and compatibility gates without accepting a client cwd or permission override', async () => {
  const h = await setup(false);
  expect((await h.start('pwd')).op.error.code).toBe('COMPATIBILITY_CONFIRMATION_REQUIRED');
  for (const extra of [
    { cwd: '/tmp' },
    { sandboxPolicy: { type: 'dangerFullAccess' } },
    { command: ' ' },
    { command: 'a\0b' },
  ]) {
    expect(
      (
        await h.post('/api/projects/test/shell', {
          clientOperationId: randomUUID(),
          command: 'pwd',
          ...extra,
        })
      ).status,
    ).toBe(400);
  }
  expect(
    (
      await h.post(
        '/api/projects/test/shell',
        { clientOperationId: randomUUID(), command: 'pwd' },
        'https://foreign.test',
      )
    ).status,
  ).toBe(403);
  h.service.setMaintenance(true);
  expect((await h.start('pwd')).response.status).toBe(503);
  h.service.setMaintenance(false);
  const diagnostics = h.service.getSystem();
  await h.service.confirmCompatibility({
    clientOperationId: randomUUID(),
    codexEpoch: h.codex.epoch,
    codexVersion: diagnostics.codexVersion!,
    verifiedVersion: diagnostics.verifiedVersion,
    confirm: true,
  });
  expect((await h.start('pwd', 'unknown')).op.error.code).toBe('PROJECT_NOT_FOUND');
  rmSync(h.project, { recursive: true });
  expect((await h.start('pwd')).op.error.code).toBe('PROJECT_UNAVAILABLE');
  expect(h.requests().some((request) => request.method === 'command/exec')).toBe(false);
});

it('bounds output and keeps the received bytes when the Codex transport disconnects', async () => {
  const h = await setup();
  const noisy = await h.start("head -c 100000 /dev/zero | tr '\\0' x");
  await h.finished(noisy.id);
  expect(h.run(noisy.id).truncated).toBe(true);
  expect(
    Buffer.byteLength(
      h
        .run(noisy.id)
        .output.map((part) => part.text)
        .join(''),
    ),
  ).toBeLessThanOrEqual(65536);
  const unicode = await h.start(
    `node -e 'process.stdout.write("中".repeat(40000)); process.stderr.write("文".repeat(40000))'`,
  );
  await h.finished(unicode.id);
  expect(h.run(unicode.id).truncated).toBe(true);
  expect(
    Buffer.byteLength(
      h
        .run(unicode.id)
        .output.map((part) => part.text)
        .join(''),
    ),
  ).toBeLessThanOrEqual(65536);
  const live = await h.start("printf 'keep this output'; sleep 30");
  await expect
    .poll(() =>
      h
        .run(live.id)
        .output.map((part) => part.text)
        .join(''),
    )
    .toContain('keep this output');
  await h.codex.stop();
  await h.finished(live.id);
  expect(h.run(live.id)).toMatchObject({
    status: 'unknown',
    error: expect.stringContaining('执行结果未知'),
  });
  expect(h.records).toContainEqual(
    expect.objectContaining({
      event: 'shell.finished',
      operationId: live.id,
      outcome: 'unknown',
      uncertain: true,
    }),
  );
  expect(JSON.stringify(h.records)).not.toContain('keep this output');
  expect(
    h
      .run(live.id)
      .output.map((part) => part.text)
      .join(''),
  ).toContain('keep this output');
});

it('surfaces an unsupported upstream command interface instead of using an unrestricted host fallback', async () => {
  const h = await setup(true, 'command/exec');
  const { id } = await h.start('pwd');
  await h.finished(id);
  expect(h.run(id)).toMatchObject({
    status: 'failed',
    error: expect.stringContaining('Method not found'),
  });
  expect(h.service.getSystem().capabilities).not.toContain('command/exec');
});

it('binds concurrent runs and receipts to independent session workspaces and the project', async () => {
  const h = await setup();
  const a = await h.createThread();
  const b = await h.createThread();
  expect(a.cwd).not.toBe(b.cwd);
  const command = "printf 'private-output\\n'; pwd; sleep 30";
  const first = await h.startThread(a.threadId, command);
  expect(first.op).toMatchObject({
    status: 'acknowledged',
    target: a.threadId,
    result: { shellCommand: { projectId: null, threadId: a.threadId, cwd: a.cwd } },
  });
  expect((await h.startThread(a.threadId, command, first.id)).op).toEqual(first.op);
  expect((await h.startThread(b.threadId, command, first.id)).response.status).toBe(409);
  expect((await h.start(command, 'test', first.id)).response.status).toBe(409);
  expect((await h.startThread(a.threadId)).op.error.code).toBe('SHELL_BUSY');
  expect(h.service.restartBlockers(true)).toContain('shell');
  const second = await h.startThread(b.threadId);
  const project = await h.start('pwd');
  await h.finished(second.id);
  await h.finished(project.id);
  expect(h.run(second.id)).toMatchObject({
    threadId: b.threadId,
    projectId: null,
    cwd: b.cwd,
    status: 'completed',
  });
  expect(h.run(project.id)).toMatchObject({ projectId: 'test', cwd: h.project });
  const stdout = (id: string) =>
    h
      .run(id)
      .output.map((part) => part.text)
      .join('')
      .trim();
  expect(stdout(second.id)).toBe(b.cwd);
  expect(stdout(project.id)).toBe(h.project);
  await expect.poll(() => stdout(first.id)).toBe(`private-output\n${a.cwd}`);
  await h.post(`/api/shell/${first.id}/interrupt`, { clientOperationId: randomUUID() });
  await h.finished(first.id);
  expect(h.run(first.id).status).toBe('interrupted');
  const exec = h.requests().filter(({ method }) => method === 'command/exec');
  expect(exec.map(({ params }) => params.cwd)).toEqual([a.cwd, b.cwd, h.project]);
  for (const { params } of exec) {
    expect(params).toMatchObject({
      timeoutMs: 600000,
      tty: false,
      streamStdin: false,
      streamStdoutStderr: true,
    });
    for (const field of ['sandboxPolicy', 'permissionProfile', 'permissions', 'env', 'threadId'])
      expect(params).not.toHaveProperty(field);
  }
  expect(h.requests().filter(({ method }) => method === 'thread/start')).toHaveLength(2);
  expect(h.requests().some(({ method }) => ['thread/resume', 'turn/start'].includes(method))).toBe(
    false,
  );
  expect(h.records).toContainEqual(
    expect.objectContaining({
      event: 'shell.finished',
      operationId: first.id,
      threadId: a.threadId,
      outcome: 'interrupted',
      durationMs: expect.any(Number),
    }),
  );
  expect(h.records).toContainEqual(
    expect.objectContaining({
      event: 'shell.finished',
      operationId: second.id,
      threadId: b.threadId,
      outcome: 'completed',
      exitCode: 0,
    }),
  );
  expect(JSON.stringify(h.records)).not.toContain('private-output');
  expect(JSON.stringify(h.records)).not.toContain(h.directory);
});

it('refuses missing, assigned, mismatched and redirected session directories without dispatching', async () => {
  const h = await setup();
  const a = await h.createThread();
  const b = await h.createThread();
  const project = await h.createThread('test');
  expect((await h.startThread('missing')).op.error.code).toBe('THREAD_NOT_FOUND');
  expect((await h.startThread(project.threadId)).op.error.code).toBe('PROJECT_OWNERSHIP');
  const link = h.store.getThreadLink(a.threadId)!;
  h.store.linkThread({ ...link, cwd: b.cwd });
  expect((await h.startThread(a.threadId)).op.error.code).toBe('PROJECT_OWNERSHIP');
  h.store.linkThread(link);
  const actual = await h.codex.readThreadMetadata(a.threadId);
  const read = vi.spyOn(h.codex, 'readThreadMetadata');
  read.mockResolvedValueOnce({ ...actual, cwd: b.cwd });
  expect((await h.startThread(a.threadId)).op.error.code).toBe('PROJECT_OWNERSHIP');
  read.mockImplementationOnce(async () => {
    renameSync(a.cwd, a.cwd + '-saved');
    return actual;
  });
  const missing = await h.startThread(a.threadId);
  expect(missing.op.error.code).toBe('WORKSPACE_UNAVAILABLE');
  expect(h.records).toContainEqual(
    expect.objectContaining({
      event: 'operation.failed',
      operationId: missing.id,
      threadId: a.threadId,
      errorCode: 'WORKSPACE_UNAVAILABLE',
    }),
  );
  symlinkSync(b.cwd, a.cwd, 'junction');
  expect((await h.startThread(a.threadId)).op.error.code).toBe('WORKSPACE_UNAVAILABLE');
  expect(h.service.shell.snapshot().commands).toEqual([]);
  expect(h.requests().some(({ method }) => method === 'command/exec')).toBe(false);
});

it('gates the session endpoint and rejects client paths, permissions and alternate identities', async () => {
  const h = await setup(false);
  expect((await h.startThread('missing')).op.error.code).toBe(
    'COMPATIBILITY_CONFIRMATION_REQUIRED',
  );
  const path = '/api/threads/missing/shell';
  const body = { clientOperationId: randomUUID(), command: 'pwd' };
  expect((await h.post(path, body, 'https://foreign.test')).status).toBe(403);
  for (const extra of [
    { cwd: h.project },
    { projectId: 'test' },
    { threadId: 'other' },
    { env: {} },
    { sandboxPolicy: { type: 'dangerFullAccess' } },
    { permissions: ':danger-full-access' },
    { permissionProfile: ':danger-full-access' },
    { command: ' ' },
  ])
    expect((await h.post(path, { ...body, ...extra })).status).toBe(400);
  h.service.setMaintenance(true);
  expect((await h.startThread('missing')).response.status).toBe(503);
  expect(h.requests().some(({ method }) => method === 'command/exec')).toBe(false);
});

it('counts unassigned and project commands toward the same four-run limit', async () => {
  const h = await setup();
  const a = await h.createThread();
  const b = await h.createThread();
  const c = await h.createThread();
  const active = [
    await h.startThread(a.threadId, 'sleep 30'),
    await h.startThread(b.threadId, 'sleep 30'),
    await h.start('sleep 30'),
    await h.start('sleep 30', 'second'),
  ];
  expect(active.every(({ op }) => op.status === 'acknowledged')).toBe(true);
  expect((await h.startThread(c.threadId)).op.error.code).toBe('SHELL_BUSY');
  expect(h.service.shell.snapshot().commands).toHaveLength(4);
  for (const { id } of active) {
    await h.post(`/api/shell/${id}/interrupt`, { clientOperationId: randomUUID() });
    await h.finished(id);
  }
  expect(h.service.restartBlockers()).not.toContain('shell');
  const retry = await h.startThread(c.threadId);
  expect(retry.op.status).toBe('acknowledged');
  await h.finished(retry.id);
  expect(h.run(retry.id)).toMatchObject({ status: 'completed', cwd: c.cwd });
});
