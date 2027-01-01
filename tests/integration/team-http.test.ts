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

it('validates roles, dependencies, evidence and decisions without sending a message', async () => {
  const { app, post, service, codex, records } = setup();
  await post(enable);
  await service.createThread('project', { clientOperationId: operationId() });
  await service.createThread(null, { clientOperationId: operationId() });
  const role = { threadId: 'thread-2', role: 'PRIVATE_ROLE', responsibility: 'PRIVATE_SCOPE' };
  const metadata = vi.spyOn(codex, 'readThreadMetadata');
  for (const memberRoles of [
    [role, role],
    [{ ...role, threadId: 'outsider' }],
    [{ ...role, leader: true }],
  ]) {
    expect((await post({ ...roster, memberRoles })).status).toBe(400);
  }
  expect(metadata).not.toHaveBeenCalled();
  const { teamId } = await (await post({ ...roster, memberRoles: [role] })).json();
  const task = {
    type: 'createTask',
    teamId,
    title: 'PRIVATE_TASK',
    assigneeThreadId: 'thread-2',
    requestKey: operationId(),
    deliverable: 'PRIVATE_OUTPUT',
  };
  for (const fields of [
    { dependencies: [{ taskId: 'a', milestone: 'done' }] },
    { evidence: [{ milestone: 'merged', url: 'file:///PRIVATE_EVIDENCE' }] },
    { deferredUntil: 'someday' },
    { dispatch: { status: 'delivered' } },
    { decisions: [] },
  ])
    expect((await post({ ...task, ...fields })).status).toBe(400);
  const { taskId } = await (await post(task)).json();
  const block = {
    type: 'updateTask',
    teamId,
    taskId,
    expectedVersion: 1,
    requestKey: operationId(),
    status: 'blocked',
    waiting: { kind: 'user', reason: 'PRIVATE_QUESTION', options: ['A', 'B'] },
  };
  expect((await post({ ...block, waiting: { ...block.waiting, options: [' '] } })).status).toBe(
    400,
  );
  expect((await post(block)).status).toBe(200);
  const answer = {
    type: 'decideTask',
    teamId,
    taskId,
    expectedVersion: 2,
    requestKey: operationId(),
    answer: 'A',
    reason: 'PRIVATE_REASON',
  };
  expect((await post({ ...answer, send: true })).status).toBe(400);
  expect((await post({ ...answer, expectedVersion: 1 })).status).toBe(409);
  expect((await post(answer)).status).toBe(200);
  expect(await (await post(answer)).json()).toMatchObject({ replayed: true });
  expect(await (await app.request(url)).json()).toMatchObject({
    teams: [
      {
        memberRoles: [role],
        tasks: [
          {
            id: taskId,
            status: 'assigned',
            decisionPending: true,
            deliverable: task.deliverable,
            decisions: [
              {
                question: block.waiting.reason,
                options: block.waiting.options,
                answer: 'A',
                reason: answer.reason,
              },
            ],
          },
        ],
      },
    ],
  });
  expect(codex).toMatchObject({ starts: 0, steers: 0, resumes: 0, replies: 0 });
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
});

it('allows only the current task and version at dispatch and includes the complete latest decision', async () => {
  const { post, app, codex, service, records } = setup();
  await post(enable);
  await service.createThread('project', { clientOperationId: operationId() });
  await service.createThread(null, { clientOperationId: operationId() });
  const { teamId } = await (await post(roster)).json();
  const { taskId } = await (
    await post({
      type: 'createTask',
      teamId,
      title: 'PRIVATE_TITLE',
      deliverable: '🌱'.repeat(1000),
      assigneeThreadId: 'thread-2',
      requestKey: operationId(),
    })
  ).json();
  const command = {
    type: 'dispatchTask',
    teamId,
    taskId,
    expectedVersion: 1,
    requestKey: 'PRIVATE_DISPATCH',
  };
  const metadata = vi.spyOn(codex, 'readThreadMetadata');
  for (const fields of [
    { message: 'PRIVATE_OVERRIDE' },
    { sourceThreadId: 'thread-1' },
    { targetThreadId: 'thread-1' },
    { assigneeThreadId: 'thread-1' },
    { actor: { kind: 'agent' } },
    { settings: { approvalPolicy: 'never' } },
    { expectedVersion: 0 },
    { requestKey: '' },
  ]) {
    const response = await post({ ...command, ...fields });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain('PRIVATE_');
  }
  expect(metadata).not.toHaveBeenCalled();
  expect(
    (
      await post({
        ...command,
        type: 'updateTask',
        status: 'blocked',
        waiting: { kind: 'user', reason: 'PRIVATE_QUESTION' },
        requestKey: operationId(),
      })
    ).status,
  ).toBe(200);
  const answer = 'A'.repeat(2000);
  for (const [version, text] of [
    [2, 'PRIVATE_OLD'],
    [3, answer],
  ] as const) {
    expect(
      (
        await post({
          ...command,
          type: 'decideTask',
          requestKey: operationId(),
          expectedVersion: version,
          answer: text,
        })
      ).status,
    ).toBe(200);
  }
  expect((await post(command)).status).toBe(409);
  expect(codex.starts).toBe(0);
  const current = { ...command, expectedVersion: 4 };
  const sent = await post(current);
  expect(sent.status).toBe(200);
  const receipt = await sent.json();
  expect(receipt.dispatch).toMatchObject({
    assigneeThreadId: 'thread-2',
    status: 'delivered',
    accepted: false,
  });
  const turn = codex.threads.get('thread-2')!.turns[0]!;
  const text = turn.items[0]!.text!;
  expect(text).toContain('Decision from user: ' + answer);
  expect(text).not.toContain('PRIVATE_OLD');
  expect(text.length).toBeLessThanOrEqual(4000);
  expect(text.endsWith('…')).toBe(true);
  expect((await (await post(current)).json()).replayed).toBe(true);
  expect((await (await app.request(url)).json()).teams[0].tasks[0].dispatch).toEqual(
    receipt.dispatch,
  );
  expect(codex).toMatchObject({ starts: 1, steers: 0, replies: 0 });
  expect(codex.threads.get('thread-1')!.turns).toHaveLength(0);
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'teams.dispatch_finished',
      requestId: sent.headers.get('x-request-id'),
      operationId: receipt.dispatch.operationId,
      outcome: 'delivered',
    }),
  );
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
});

it('withholds the receipt after login revocation and lets the next login check it without resending', async () => {
  const listeners = new Set<() => void>();
  const { post, service, codex } = setup(async () => ({
    onRevoked: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  }));
  await post(enable);
  await service.createThread('project', { clientOperationId: operationId() });
  await service.createThread(null, { clientOperationId: operationId() });
  const { teamId } = await (await post(roster)).json();
  const { taskId } = await (
    await post({
      type: 'createTask',
      teamId,
      title: 'PRIVATE_TITLE',
      assigneeThreadId: 'thread-2',
      requestKey: operationId(),
    })
  ).json();
  const command = {
    type: 'dispatchTask',
    teamId,
    taskId,
    expectedVersion: 1,
    requestKey: operationId(),
  };
  codex.onStart = () => {
    for (const revoke of listeners) revoke();
  };
  const response = await post(command);
  expect(response.status).toBe(401);
  expect(await response.text()).not.toContain('assigneeThreadId');
  expect(listeners.size).toBe(0);
  const version = service.teams.status().version;
  expect(await (await post(command)).json()).toMatchObject({
    replayed: true,
    dispatch: { assigneeThreadId: 'thread-2', status: 'delivered', accepted: false },
  });
  expect(service.teams.status().version).toBe(version);
  expect(codex.starts).toBe(1);
});

it('checks audience inputs and keeps read versions separate from manual routing', async () => {
  const { post, app, codex, service, records } = setup();
  await post(enable);
  await service.createThread('project', { clientOperationId: operationId() });
  await service.createThread(null, { clientOperationId: operationId() });
  const { teamId } = await (await post(roster)).json();
  const { taskId } = await (
    await post({
      type: 'createTask',
      teamId,
      assigneeThreadId: 'thread-2',
      title: 'PRIVATE_TASK',
      requestKey: operationId(),
    })
  ).json();
  const publish = {
    type: 'publishResult',
    teamId,
    taskId,
    expectedTaskVersion: 1,
    title: 'PRIVATE_RESULT',
    summary: 'PRIVATE_SUMMARY',
    requestKey: operationId(),
  };
  expect((await post({ ...publish, audience: 'everyone' })).status).toBe(400);
  const { resultId } = await (await post(publish)).json();
  const route = {
    type: 'setResultAudience',
    teamId,
    resultId,
    expectedVersion: 1,
    audience: 'user',
    requestKey: operationId(),
  };
  for (const fields of [
    { audience: undefined },
    { audience: 'all' },
    { actor: { kind: 'agent' } },
    { summary: 'PRIVATE_REPLACEMENT' },
  ]) {
    expect((await post({ ...route, ...fields })).status).toBe(400);
  }
  expect(service.teams.status().unreadCount).toBe(0);
  expect(await (await post(route)).json()).toMatchObject({ version: 2, replayed: false });
  expect((await post({ ...route, audience: 'leader' })).status).toBe(409);
  expect(service.teams.status().unreadCount).toBe(1);
  expect(
    (await post({ type: 'markRead', teamId, resultId, version: 2, requestKey: operationId() }))
      .status,
  ).toBe(200);
  expect(
    (await post({ ...route, audience: 'leader', requestKey: operationId(), expectedVersion: 2 }))
      .status,
  ).toBe(200);
  const view = await (await app.request(url)).json();
  expect(view).toMatchObject({
    unreadCount: 0,
    teams: [
      {
        results: [
          {
            id: resultId,
            summary: publish.summary,
            version: 3,
            readVersion: 2,
            audience: 'leader',
            history: [
              { version: 2, audience: 'user' },
              { version: 1, audience: 'leader' },
            ],
          },
        ],
      },
    ],
  });
  expect(codex).toMatchObject({ starts: 0, steers: 0, replies: 0, resumes: 0 });
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
});

it('validates user routing and records the login as the decision author without sending', async () => {
  const { post, app, service, codex, records } = setup();
  await post(enable);
  await service.createThread('project', { clientOperationId: operationId() });
  await service.createThread(null, { clientOperationId: operationId() });
  expect((await post({ ...roster, autoReview: 'true' })).status).toBe(400);
  const { teamId } = await (await post({ ...roster, autoReview: true })).json();
  const { taskId } = await (
    await post({
      type: 'createTask',
      teamId,
      assigneeThreadId: 'thread-2',
      title: 'PRIVATE_TASK',
      requestKey: operationId(),
    })
  ).json();
  const waiting = { kind: 'user', reason: 'PRIVATE_QUESTION', audience: 'leader' };
  const block = {
    type: 'updateTask',
    teamId,
    taskId,
    status: 'blocked',
    expectedVersion: 1,
    requestKey: operationId(),
    waiting,
  };
  for (const extra of [{ kind: 'other', target: 'team' }, { audience: 'everyone' }])
    expect((await post({ ...block, waiting: { ...waiting, ...extra } })).status).toBe(400);
  expect((await post(block)).status).toBe(200);
  expect(service.teams.status().waitingCount).toBe(0);
  const route = {
    type: 'setWaitingAudience',
    teamId,
    taskId,
    audience: 'user',
    expectedVersion: 2,
    requestKey: operationId(),
  };
  for (const extra of [{ audience: undefined }, { audience: 'everyone' }, { waiting }])
    expect((await post({ ...route, ...extra })).status).toBe(400);
  expect((await post({ ...route, expectedVersion: 1 })).status).toBe(409);
  expect((await post(route)).status).toBe(200);
  expect(service.teams.status().waitingCount).toBe(1);
  const decide = {
    type: 'decideTask',
    teamId,
    taskId,
    answer: 'PRIVATE_ANSWER',
    expectedVersion: 3,
    requestKey: operationId(),
  };
  for (const extra of [
    { audience: 'leader' },
    { answeredBy: { kind: 'agent', threadId: 'thread-1' } },
  ])
    expect((await post({ ...decide, ...extra })).status).toBe(400);
  expect((await post(decide)).status).toBe(200);
  expect(await (await app.request(url)).json()).toMatchObject({
    waitingCount: 0,
    teams: [
      {
        autoReview: true,
        tasks: [
          {
            id: taskId,
            decisionPending: true,
            decisions: [{ answeredBy: { kind: 'user' }, audience: 'user', answer: decide.answer }],
          },
        ],
      },
    ],
  });
  expect(codex).toMatchObject({ starts: 0, steers: 0, replies: 0, resumes: 0 });
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
});

it('only shows reviewed questions and deliverables in the matching leader session', async () => {
  const { post, app, service, records } = setup();
  await post(enable);
  await service.createThread('project', { clientOperationId: operationId() });
  await service.createThread(null, { clientOperationId: operationId() });
  const { teamId } = await (await post(roster)).json();
  async function task(title: string) {
    return (
      await (
        await post({
          type: 'createTask',
          teamId,
          title,
          assigneeThreadId: 'thread-2',
          requestKey: operationId(),
        })
      ).json()
    ).taskId;
  }
  const taskId = await task('Release');
  const secret = await task('PRIVATE_INTERNAL');
  const read = async (path: string) => (await app.request(url + path)).json();
  const at = '?leaderThreadId=thread-1';
  const brief = {
    context: 'Select a channel',
    impact: 'Public availability',
    recommendation: 'Preview first',
  };
  const block = {
    type: 'updateTask',
    teamId,
    taskId,
    status: 'blocked',
    expectedVersion: 1,
    waiting: { kind: 'user', audience: 'leader', reason: 'PRIVATE_QUESTION' },
    requestKey: operationId(),
  };
  expect((await post(block)).status).toBe(200);
  const note = {
    type: 'publishResult',
    teamId,
    taskId: secret,
    title: 'PRIVATE_HANDOFF',
    summary: 'PRIVATE_DRAFT',
    expectedTaskVersion: 1,
    requestKey: operationId(),
  };
  const { resultId } = await (await post(note)).json();
  expect(resultId).toBeTruthy();
  expect(await read('/status' + at)).toMatchObject({
    inbox: { threadId: 'thread-1', unreadCount: 0, waitingCount: 0 },
  });
  expect(JSON.stringify(await read(at))).not.toMatch(/PRIVATE_(QUESTION|INTERNAL|HANDOFF|DRAFT)/);
  expect(
    (
      await post({
        type: 'setWaitingAudience',
        teamId,
        taskId,
        expectedVersion: 2,
        audience: 'user',
        brief,
        requestKey: operationId(),
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await post({
        ...note,
        title: 'Release copy',
        summary: 'Ready',
        audience: 'user',
        resultId,
        expectedVersion: 1,
        requestKey: operationId(),
      })
    ).status,
  ).toBe(200);
  expect(await read('/status' + at)).toMatchObject({
    inbox: { threadId: 'thread-1', unreadCount: 1, waitingCount: 1 },
  });
  expect(await read('/status?leaderThreadId=thread-2')).not.toHaveProperty('inbox');
  expect(await read('?leaderThreadId=thread-2')).toMatchObject({
    teams: [],
    waitingCount: 0,
    unreadCount: 0,
  });
  expect((await app.request(url + '?leaderThreadId=')).status).toBe(400);
  const inbox = await read(at);
  expect(inbox).toMatchObject({
    teams: [
      {
        tasks: [{ waiting: { brief } }, { id: secret }],
        results: [{ version: 2, history: [], summary: 'Ready' }],
      },
    ],
  });
  expect(JSON.stringify(inbox)).not.toMatch(/PRIVATE_DRAFT|PRIVATE_HANDOFF/);
  expect(JSON.stringify(await read(''))).toContain('PRIVATE_DRAFT');
  expect(JSON.stringify(records)).not.toMatch(/PRIVATE_|Select a channel|Preview first/);
});

it('adds only live, accessible member locators to the browser briefing and pins native reads', async () => {
  const { post, app, service, codex, records } = setup();
  await post(enable);
  for (const project of ['project', null, 'project'])
    await service.createThread(project, { clientOperationId: operationId() });
  expect((await post(roster)).status).toBe(200);
  const original = {
    actionId: operationId(),
    codexEpoch: codex.epoch,
    rpcId: 12,
    kind: 'network' as const,
    threadId: 'thread-2',
    turnId: 'turn',
  };
  const action = {
    ...original,
    status: 'pending' as const,
    title: 'PRIVATE_HOST',
    command: 'PRIVATE_COMMAND',
    reason: 'PRIVATE_REASON',
    details: { itemId: 'item', url: 'PRIVATE_URL' },
    options: [{ id: 'accept', label: 'PRIVATE_SCOPE' }],
  };
  const second = { ...original, actionId: operationId(), rpcId: '12' };
  for (const item of [
    action,
    { ...action, ...second },
    { ...action, actionId: operationId(), rpcId: 14, threadId: 'thread-3' },
    { ...action, actionId: operationId(), rpcId: 15, threadId: 'thread-1' },
    { ...action, actionId: operationId(), rpcId: 16, kind: 'questions' as const },
  ])
    codex.emit({ type: 'action', action: item });
  const read = async (path = '?leaderThreadId=thread-1') => (await app.request(url + path)).json();
  expect((await read()).approvals).toEqual([
    { ...original, projectId: null },
    { ...second, projectId: null },
  ]);
  for (const view of [
    await read(''),
    await read('/status?leaderThreadId=thread-1'),
    await read('?leaderThreadId=thread-2'),
    await service.teams.read({ kind: 'user' }, 'thread-1'),
  ]) {
    expect(view).not.toHaveProperty('approvals');
    expect(JSON.stringify(view)).not.toContain(original.actionId);
  }
  expect(JSON.stringify((await read()).approvals)).not.toMatch(/PRIVATE_|accept|itemId/);
  const endpoint = origin + '/api/approvals?scope=project&view=all&actionId=' + original.actionId;
  expect((await (await app.request(endpoint)).json()).entries).toMatchObject([
    { action: original },
  ]);
  codex.emit({ type: 'actionResolved', actionId: original.actionId });
  expect((await (await app.request(endpoint)).json()).entries).toEqual([]);
  expect((await read()).approvals).toEqual([{ ...second, projectId: null }]);
  codex.threads.get('thread-2')!.archived = true;
  expect((await read()).approvals).toEqual([]);
  expect(codex).toMatchObject({ starts: 0, steers: 0, replies: 0, resumes: 0 });
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
});

it('serves bounded, on-demand coordination diagnostics to a current browser identity only', async () => {
  const { app, post, service, codex } = setup();
  await post(enable);
  await service.createThread('project', { clientOperationId: operationId() });
  await service.createThread(null, { clientOperationId: operationId() });
  const reviewPolicy = { ready: true, paused: true, limit: 3 };
  const { teamId } = await (await post({ ...roster, autoReview: true, reviewPolicy })).json();
  const path = url + '/' + teamId + '/reviews';
  const read = () => app.request(path + '?history=1');
  const snapshot = await (await app.request(url)).json();
  expect(snapshot.teams[0].reviewPolicy).toEqual(reviewPolicy);
  const board = await (await app.request(url + '/overview')).json();
  expect(board.teams[0].reviewPolicy).toEqual(reviewPolicy);
  const brief = await (await app.request(url + '?leaderThreadId=' + roster.leaderThreadId)).json();
  expect(brief.teams[0].id).toBe(teamId);
  expect(brief.teams[0]).not.toHaveProperty('reviewPolicy');
  const newer = await app.request(url + '/page', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'brief', leaderThreadId: roster.leaderThreadId }),
  });
  expect(newer.status).toBe(200);
  expect(await newer.text()).not.toContain('reviewPolicy');
  expect((await post({ ...roster, reviewPolicy: { ...reviewPolicy, limit: 0 } })).status).toBe(400);
  const metadata = vi.spyOn(codex, 'readThreadMetadata');
  const usage = await app.request(path);
  expect(usage.headers.get('cache-control')).toBe('no-store');
  expect(await usage.json()).toEqual({ used: 0, remaining: 3, resetsAt: expect.any(Number) });
  expect(await (await read()).json()).toMatchObject({ recent: [] });
  expect(metadata).not.toHaveBeenCalled();
  expect((await app.request(url + '/missing/reviews')).status).toBe(404);
  const input = await app.request(url + '/input', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ threadId: roster.leaderThreadId }),
  });
  expect(input.status).toBe(200);
  expect(service.teams.editing(roster.leaderThreadId)).toBe(true);
  await post({
    ...enable,
    requestKey: operationId(),
    expectedVersion: snapshot.version,
    enabled: false,
  });
  expect((await read()).status).toBe(403);
});

it('serves progress without browser grants and keeps managed creation exclusive to MCP', async () => {
  const { app, post, service, records } = setup();
  const threadId = 'thread-1';
  const read = async () => (await app.request(url + '/setup?threadId=' + threadId)).json();
  await post(enable);
  await service.createThread('project', { clientOperationId: operationId() });
  const removed = await app.request(url + '/authorization', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ threadId, projectId: 'project', name: roster.name }),
  });
  expect(removed.status).toBe(404);
  expect(
    (
      await post({
        type: 'createManagedTeam',
        requestKey: operationId(),
        projectId: 'project',
        name: roster.name,
        role: 'Lead',
        responsibility: 'Coordinate',
      })
    ).status,
  ).toBe(403);
  expect((await app.request(url + '/setup?threadId=')).status).toBe(400);
  expect(await read()).toEqual({ enabled: true, teams: [] });
  await post({ ...roster, memberThreadIds: [] });
  expect(await read()).toMatchObject({ teams: [{ name: roster.name, leaderThreadId: threadId }] });
  await post({ ...enable, enabled: false, expectedVersion: 2, requestKey: operationId() });
  expect(await read()).toEqual({ enabled: false, teams: [] });
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
});

it('keeps deferred status scoped to the original team and separates its archive protection in the browser', async () => {
  const { app, post, service, codex, db } = setup();
  await post(enable);
  const ops = [operationId(), operationId(), operationId()];
  for (const clientOperationId of ops) await service.createThread('project', { clientOperationId });
  const threadId = 'thread-2';
  const { teamId } = await (await post({ ...roster, residentThreadIds: [threadId] })).json();
  await post({ ...roster, name: 'Second', requestKey: operationId() });
  const list = async () => {
    const response = await app.request(url + '/standby');
    expect(response.headers.get('cache-control')).toBe('no-store');
    return (await response.json()).members;
  };
  expect(await list()).toEqual([]);
  db.database.$client
    .prepare(
      `INSERT INTO operations(client_operation_id,kind,target,project_id,request_digest,state,result,created_at,updated_at)
 VALUES (?,'session.create','project','project','seed','acknowledged',?,1,1)`,
    )
    .run(
      operationId(),
      JSON.stringify({
        deferredTeamId: teamId,
        creationOperationId: ops[1],
        threadId,
        stage: 'created',
      }),
    );
  await codex.renameThread(threadId, 'Sage');
  const original = await list();
  expect(original).toMatchObject([
    { threadId, projectId: 'project', title: 'Sage', teamName: roster.name, startup: 'standby' },
  ]);
  expect(await list()).toEqual(original);
  expect(service.teams.protectsSession(threadId)).toBe(true);
  expect(
    (
      await post({
        ...roster,
        type: 'updateTeam',
        teamId,
        residentThreadIds: [],
        expectedVersion: 1,
        requestKey: operationId(),
      })
    ).status,
  ).toBe(200);
  expect(service.teams.protectsSession(threadId)).toBe(false);
  expect(await list()).toEqual(original);
  codex.threads.get(threadId)!.archived = true;
  expect(await list()).toEqual([]);
  codex.threads.get(threadId)!.archived = false;
  expect(
    (
      await post({
        ...roster,
        type: 'updateTeam',
        teamId,
        memberThreadIds: [],
        expectedVersion: 2,
        requestKey: operationId(),
      })
    ).status,
  ).toBe(200);
  expect(await list()).toEqual([]);
  expect(codex).toMatchObject({ starts: 0, steers: 0, replies: 0, resumes: 0 });
});
