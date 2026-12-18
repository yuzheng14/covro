import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { Authenticator } from '../../src/server/auth.js';
import { parseConfig } from '../../src/server/config.js';
import { createApp } from '../../src/server/http.js';
import type { ThreadView } from '../../src/shared/types.js';
import { captureLogger } from '../fixtures/logging.js';
import { deferred, harness, operationId } from './domain-helpers.js';

const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0)) close();
});

const origin = 'http://127.0.0.1:15510';
const url = origin + '/api/teams';
const enable = {
  type: 'setEnabled',
  enabled: true,
  expectedVersion: 0,
  requestKey: 'PRIVATE_KEY',
};
const roster = {
  type: 'createTeam',
  name: 'PRIVATE_RELEASE',
  leaderThreadId: 'thread-1',
  memberThreadIds: ['thread-2'],
  requestKey: 'PRIVATE_TEAM',
};
function setup(authenticate?: Authenticator) {
  const { logger, records } = captureLogger();
  const ctx = harness(logger, { withUnassigned: true });
  cleanup.push(ctx.close);
  const config = parseConfig(
    { port: 15510, publicOrigin: [origin], dataDir: ctx.directory },
    join(ctx.directory, 'config.json'),
  );
  const app = createApp({
    config,
    service: ctx.service,
    staticDir: ctx.directory,
    authenticate,
    logger,
  });
  const post = (input: unknown, headers: Record<string, string> = {}) =>
    app.request(url, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json', ...headers },
      body: JSON.stringify(input),
    });
  return { ...ctx, app, post, records };
}

it('inherits origin, body, maintenance and authentication checks and disallows caller overrides', async () => {
  const { app, post, service, records } = setup();
  expect((await app.request(url, { method: 'POST', body: '{}' })).status).toBe(403);
  expect((await post(enable, { origin: 'https://other.invalid' })).status).toBe(403);
  expect((await post(enable, { 'content-type': 'text/plain' })).status).toBe(415);
  expect((await post({ ...enable, extra: 'x'.repeat(512 * 1024) })).status).toBe(413);
  for (const field of [
    { actor: { kind: 'agent' } },
    { threadId: 'thread-1' },
    { projectId: null },
    { enabled: 'true' },
  ]) {
    const response = await post({ ...enable, ...field });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('PRIVATE_');
  }
  expect(
    (
      await app.request(url, {
        method: 'DELETE',
        headers: { origin, 'content-type': 'application/json' },
      })
    ).status,
  ).toBe(404);
  service.setMaintenance(true, 'backup');
  expect((await post(enable)).status).toBe(503);
  expect(service.teams.status().enabled).toBe(false);
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
  const stale = setup(async () => ({ expiresAt: Date.now() - 10 }));
  expect((await stale.post(enable)).status).toBe(401);
  expect((await stale.app.request(url + '/status')).status).toBe(401);
  expect((await stale.app.request(url)).status).toBe(401);
});

it('uses no-store snapshots and lightweight status polls, versioned reads and durable receipts without dispatch', async () => {
  const { app, post, service, codex, records } = setup();
  const metadata = vi.spyOn(codex, 'readThreadMetadata');
  const status = async () => {
    const response = await app.request(url + '/status');
    expect(response.headers.get('cache-control')).toBe('no-store');
    return response.json();
  };
  const empty = { enabled: false, version: 0, waitingCount: 0, unreadCount: 0 };
  expect(await status()).toEqual(empty);
  expect(await (await app.request(url)).json()).toEqual({ ...empty, teams: [] });
  expect((await post(roster)).status).toBe(403);
  expect(metadata).not.toHaveBeenCalled();
  const enabled = await post(enable);
  expect(enabled.headers.get('cache-control')).toBe('no-store');
  expect(await enabled.json()).toMatchObject({ version: 1, replayed: false });
  await service.createThread('project', { clientOperationId: operationId() });
  await service.createThread(null, { clientOperationId: operationId() });
  const created = await post(roster);
  const { teamId } = await created.json();
  expect(teamId).toBeTruthy();
  expect(await (await post(roster)).json()).toMatchObject({ teamId, replayed: true });
  expect((await post({ ...roster, name: 'PRIVATE_OTHER' })).status).toBe(409);
  const { taskId } = await (
    await post({
      type: 'createTask',
      teamId,
      title: 'PRIVATE_TITLE',
      assigneeThreadId: 'thread-2',
      requestKey: operationId(),
    })
  ).json();
  const publish = {
    type: 'publishResult',
    audience: 'user',
    teamId,
    taskId,
    expectedTaskVersion: 1,
    title: 'PRIVATE_TITLE',
    summary: 'PRIVATE_RESULT',
    source: { threadId: 'thread-2', projectId: null },
    requestKey: operationId(),
  };
  const { resultId } = await (await post(publish)).json();
  expect(resultId).toBeTruthy();
  const next = await post({
    ...publish,
    requestKey: operationId(),
    resultId,
    expectedVersion: 1,
    summary: 'PRIVATE_REVISION',
  });
  expect(next.status).toBe(200);
  const block = await post({
    type: 'updateTask',
    teamId,
    taskId,
    expectedVersion: 1,
    status: 'blocked',
    waiting: { kind: 'user', reason: 'PRIVATE_QUESTION' },
    requestKey: operationId(),
  });
  expect(block.status).toBe(200);
  const read = (version: number) =>
    post({ type: 'markRead', teamId, resultId, version, requestKey: operationId() });
  expect((await read(1)).status).toBe(200);
  metadata.mockClear();
  expect(await status()).toEqual({ enabled: true, version: 7, unreadCount: 1, waitingCount: 1 });
  expect(metadata).not.toHaveBeenCalled();
  const snapshot = await app.request(url);
  expect(snapshot.headers.get('cache-control')).toBe('no-store');
  expect(await snapshot.json()).toMatchObject({
    teams: [{ id: teamId, results: [{ id: resultId, readVersion: 1, version: 2 }] }],
  });
  expect((await read(2)).status).toBe(200);
  expect(await status()).toEqual({ enabled: true, version: 8, unreadCount: 0, waitingCount: 1 });
  expect(
    (await post({ ...enable, enabled: false, expectedVersion: 8, requestKey: operationId() }))
      .status,
  ).toBe(200);
  expect(await (await app.request(url)).json()).toEqual({ ...empty, version: 9, teams: [] });
  expect((await post(publish)).status).toBe(403);
  expect(codex).toMatchObject({ starts: 0, steers: 0, resumes: 0, replies: 0 });
  const committed = records.find((r) => r.event === 'teams.committed' && r.kind === 'createTeam');
  expect(committed).toMatchObject({
    requestId: created.headers.get('x-request-id'),
    operationId: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'http.completed',
      route: '/api/teams',
      operationId: committed!.operationId,
      status: 200,
    }),
  );
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'http.failed',
      route: '/api/teams',
      errorCode: 'TEAMS_DISABLED',
      status: 403,
    }),
  );
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
});

it.each(['read', 'write'])(
  'rejects a revoked login during a pending %s without leaking data or committing',
  async (kind) => {
    const listeners = new Set<() => void>();
    const { app, post, service, codex } = setup(async () => ({
      onRevoked: (stop) => {
        listeners.add(stop);
        return () => listeners.delete(stop);
      },
    }));
    await post(enable);
    await service.createThread('project', { clientOperationId: operationId() });
    await service.createThread(null, { clientOperationId: operationId() });
    if (kind === 'read') await post(roster);
    const version = service.teams.status().version;
    const gate = deferred<ThreadView>();
    const entered = deferred<void>();
    vi.spyOn(codex, 'readThreadMetadata').mockImplementationOnce(() => {
      entered.resolve();
      return gate.promise;
    });
    const pending = kind === 'read' ? app.request(url) : post(roster);
    await entered.promise;
    expect(listeners.size).toBe(1);
    for (const revoke of listeners) revoke();
    gate.resolve(codex.threads.get('thread-1')!);
    const result = await pending;
    expect(result.status).toBe(401);
    expect(await result.text()).not.toContain('PRIVATE_');
    expect(listeners.size).toBe(0);
    expect(service.teams.status().version).toBe(version);
  },
);
