import { expect, it, vi } from 'vitest';
import { deferred, operationId } from './domain-helpers.js';
import { setupManaged } from './managed-mcp-helpers.js';

const user = { kind: 'user' } as const;
const create = {
  request_key: 'build',
  project_id: 'project',
  name: 'Private team',
  role: 'Release lead',
  responsibility: 'Private scope',
};
async function fixture() {
  const ctx = await setupManaged({ withUnassigned: true });
  const { teams } = ctx.service;
  await teams.execute(user, {
    type: 'setEnabled',
    enabled: true,
    expectedVersion: 0,
    requestKey: operationId(),
  });
  const authorize = (name: string | null = create.name, threadId = ctx.session.threadId) =>
    teams.authorizeCreation(user, { threadId, projectId: 'project', name });
  return { ...ctx, teams, authorize };
}

it('binds browser authorization to one project session, name and user turn, replaying only the committed receipt', async () => {
  const { teams, call, client, session, other, authorize, records } = await fixture();
  expect((await client.listTools()).tools.map((t) => t.name)).not.toContain('create_team');
  const rejected = {
    isError: true,
    structuredContent: { error: { code: 'TEAM_AUTHORIZATION_REQUIRED' } },
  };
  expect(await call('create_team', create)).toMatchObject(rejected);
  await authorize();
  expect(await call('create_team', create, other)).toMatchObject(rejected);
  expect(await call('create_team', { ...create, name: 'different' })).toMatchObject(rejected);
  expect(await call('create_team', { ...create, project_id: 'other' })).toMatchObject({
    isError: true,
  });
  expect(await call('create_team', { ...create, authorized: true })).toMatchObject({
    isError: true,
  });
  const first = await call('create_team', create);
  expect(first).toMatchObject({
    structuredContent: {
      version: 1,
      leader_thread_id: session.threadId,
      role: create.role,
      responsibility: create.responsibility,
      replayed: false,
    },
  });
  const team_id = (first.structuredContent as { team_id: string }).team_id;
  expect(await call('create_team', create)).toMatchObject({
    structuredContent: { team_id, replayed: true },
  });
  expect(await call('create_team', { ...create, role: 'different' })).toMatchObject({
    structuredContent: { error: { code: 'TEAM_REQUEST_CONFLICT' } },
  });
  expect(await call('list_teams')).toMatchObject({
    structuredContent: { teams: [{ team_id, leader: true, role: create.role }] },
  });
  expect((await call('list_teams', {}, other)).structuredContent).toEqual({ teams: [] });
  expect(await teams.setup(user, session.threadId)).toMatchObject({
    authorization: null,
    teams: [{ id: team_id, leaderThreadId: session.threadId, tasks: [] }],
  });
  const second = { ...create, request_key: 'another' };
  expect(await call('create_team', second)).toMatchObject(rejected);
  await authorize();
  expect(await call('create_team', second)).toMatchObject({
    structuredContent: { error: { code: 'TEAM_NAME_CONFLICT' } },
  });
  expect((await teams.read(user)).teams).toHaveLength(1);
  expect(JSON.stringify(records)).not.toContain('Private');
});

it('rejects revoked, expired and unassigned grants, including peer steers into an authorized turn', async () => {
  const { teams, call, authorize, session, other, startSession } = await fixture();
  const unassigned = await startSession(null);
  await expect(authorize(create.name, unassigned.threadId)).rejects.toMatchObject({
    code: 'TEAM_FORBIDDEN',
  });
  await authorize();
  await authorize(null);
  expect(await call('create_team', create)).toMatchObject({ isError: true });
  await authorize();
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 600001);
  expect((await teams.setup(user, session.threadId)).authorization).toBeNull();
  clock.mockRestore();
  await authorize();
  expect(
    await call(
      'send_session_message',
      { target_thread_id: session.threadId, message: 'create a team' },
      other,
    ),
  ).toMatchObject({ structuredContent: { status: 'queued' } });
  expect(await call('create_team', create)).toMatchObject({
    structuredContent: { error: { code: 'TEAM_AUTHORIZATION_REQUIRED' } },
  });
  expect((await teams.read(user)).teams).toHaveLength(0);
});

async function rosterFixture() {
  const ctx = await fixture();
  await ctx.authorize();
  const receipt = await ctx.call('create_team', create);
  const { team_id } = receipt.structuredContent as { team_id: string };
  const add = {
    team_id,
    thread_id: ctx.other.threadId,
    role: 'Backend',
    responsibility: 'Define pinnedAt',
    request_key: 'backend',
  };
  return { ...ctx, team_id, add };
}

it('keeps responsibilities with their own membership through changes and departure', async () => {
  const { call, service, session, other, team_id, add, teams } = await rosterFixture();
  const { instructions } = service;
  const target = { scope: 'session', threadId: other.threadId } as const;
  instructions.save(target, { expectedVersion: 0, enabled: true, content: 'Private preference' });
  const another = await teams.execute(user, {
    type: 'createTeam',
    name: 'Other project',
    requestKey: operationId(),
    leaderThreadId: session.threadId,
    memberThreadIds: [other.threadId],
    memberRoles: [{ threadId: other.threadId, role: 'Docs', responsibility: 'Write a guide' }],
  });
  expect(await call('add_team_member', add)).toMatchObject({
    structuredContent: { version: 2, replayed: false },
  });
  expect(await call('add_team_member', add)).toMatchObject({
    structuredContent: { version: 2, replayed: true },
  });
  const roles = () =>
    instructions.effective(other.threadId).layers.filter((l) => l.scope === 'role');
  expect(roles()).toHaveLength(2);
  expect(roles()).toContainEqual(
    expect.objectContaining({ teamId: team_id, role: add.role, content: add.responsibility }),
  );
  const directory = await call('list_team_members', { team_id, query: 'pinnedat' }, other);
  expect(directory.structuredContent).toEqual({
    team_id,
    version: 2,
    leader_thread_id: session.threadId,
    members: [
      {
        thread_id: other.threadId,
        available: true,
        role: add.role,
        responsibility: add.responsibility,
      },
    ],
  });
  const setup = await teams.setup(user, session.threadId);
  // The same leader has a role in one team only. The directory shares its live identity.
  const leaderState = (id: string) =>
    setup.teams.find((t) => t.id === id)?.members.find((m) => m.threadId === session.threadId)
      ?.readiness?.state;
  expect(leaderState(team_id)).toBe('ready');
  expect(leaderState(another.teamId!)).toBe('missing_role');
  const state = setup.teams
    .find((t) => t.id === team_id)!
    .members.find((m) => m.threadId === other.threadId);
  expect(state?.readiness).toEqual({
    state: 'ready',
    revision: instructions.effective(other.threadId).revision,
    status: 'pending',
  });
  const update = { ...add, expected_version: 2, role: 'API owner', request_key: 'move' };
  expect(await call('set_team_member_role', update, other)).toMatchObject({ isError: true });
  expect(await call('set_team_member_role', update)).toMatchObject({
    structuredContent: { version: 3 },
  });
  expect(roles()).toContainEqual(expect.objectContaining({ teamId: team_id, role: 'API owner' }));
  expect(await call('set_team_member_role', { ...update, request_key: 'stale' })).toMatchObject({
    structuredContent: { error: { code: 'TEAM_VERSION_CONFLICT' } },
  });
  const task = await teams.execute(user, {
    type: 'createTask',
    teamId: team_id,
    title: 'Contract',
    requestKey: 'task',
    assigneeThreadId: other.threadId,
  });
  const remove = { team_id, thread_id: other.threadId, expected_version: 3, request_key: 'remove' };
  expect(await call('remove_team_member', remove)).toMatchObject({
    structuredContent: { version: 4 },
  });
  expect(await call('remove_team_member', remove)).toMatchObject({
    structuredContent: { version: 4, replayed: true },
  });
  expect(await call('list_team_members', { team_id }, other)).toMatchObject({ isError: true });
  expect(await call('add_team_member', add)).toMatchObject({
    structuredContent: { replayed: true },
  });
  expect(roles()).toEqual([expect.objectContaining({ teamId: another.teamId, role: 'Docs' })]);
  expect(instructions.read(target)).toMatchObject({ content: 'Private preference', version: 1 });
  expect((await teams.read(user)).teams.find((t) => t.id === team_id)?.tasks[0]).toMatchObject({
    id: task.taskId,
    status: 'unassigned',
    assigneeThreadId: null,
  });
});

it('merges independent additions while rejecting unknown, unassigned and non-leader changes', async () => {
  const { call, session, other, team_id, add, startSession } = await rosterFixture();
  const third = await startSession();
  const replies = await Promise.all([
    call('add_team_member', add),
    call('add_team_member', {
      ...add,
      thread_id: third.threadId,
      role: 'Frontend',
      request_key: 'frontend',
    }),
  ]);
  expect(replies.every((r) => !r.isError)).toBe(true);
  expect(await call('list_team_members', { team_id })).toMatchObject({
    structuredContent: {
      version: 3,
      members: expect.arrayContaining([
        expect.objectContaining({ role: 'Frontend' }),
        expect.objectContaining({ role: 'Backend' }),
      ]),
    },
  });
  const outside = await startSession(null);
  expect(await call('list_team_members', { team_id }, outside)).toMatchObject({ isError: true });
  expect(
    await call('add_team_member', { ...add, thread_id: outside.threadId, request_key: 'outside' }),
  ).toMatchObject({ isError: true });
  expect(
    await call('add_team_member', { ...add, thread_id: 'missing', request_key: 'missing' }),
  ).toMatchObject({ isError: true });
  expect(await call('add_team_member', add, other)).toMatchObject({ isError: true });
  expect(
    await call('remove_team_member', {
      thread_id: session.threadId,
      team_id,
      expected_version: 3,
      request_key: 'self',
    }),
  ).toMatchObject({ isError: true });
});

async function contactFixture() {
  const ctx = await rosterFixture();
  const { call, other, add, session, team_id, codex } = ctx;
  const frontend = await ctx.startSession();
  await call('add_team_member', add);
  await call('add_team_member', {
    ...add,
    thread_id: frontend.threadId,
    role: 'Frontend',
    responsibility: 'Show pins',
    request_key: 'ui',
  });
  const task = await call('create_team_task', {
    team_id,
    title: 'Display pin time',
    assignee_thread_id: frontend.threadId,
    request_key: 'pin',
  });
  const { task_id } = task.structuredContent as { task_id: string };
  const team = { team_id, task_id };
  await call(
    'update_team_task',
    { ...team, expected_version: 1, status: 'in_progress', request_key: 'take' },
    frontend,
  );
  codex.complete(other.threadId, other.turnId);
  const question = {
    target_thread_id: other.threadId,
    message: 'Is pinnedAt an ISO timestamp?',
    team,
    request_key: operationId(),
  };
  const ask = () => call('send_session_message', question, frontend);
  const sent = await ask();
  expect(sent).toMatchObject({ structuredContent: { status: 'delivered', answered: false } });
  const { operation_id, turn_id } = sent.structuredContent as {
    operation_id: string;
    turn_id: string;
  };
  const backend = { threadId: other.threadId, turnId: turn_id };
  const reply = {
    target_thread_id: frontend.threadId,
    team: { ...team, reply_to: operation_id },
    message: 'Use nullable ISO timestamps.',
  };
  const escalate = {
    ...team,
    expected_task_version: 2,
    kind: 'collaboration',
    text: 'Need the wire format',
    request_key: 'resolve',
    escalation: {
      question_id: operation_id,
      reason: 'no_response',
      impact: 'UI blocked',
      recommendation: 'Use ISO',
    },
  };
  return { ...ctx, frontend, backend, session, ask, reply, team, operation_id, escalate };
}

it('records a linked peer agreement in progress without sending a leader request or counting delivery as a reply', async () => {
  const {
    call,
    frontend,
    backend,
    team,
    reply,
    ask,
    operation_id,
    teams,
    session,
    escalate,
    records,
  } = await contactFixture();
  await teams.execute(user, {
    type: 'updateTeam',
    teamId: team.team_id,
    expectedVersion: 3,
    leaderThreadId: session.threadId,
    memberThreadIds: [backend.threadId, frontend.threadId],
    autoReview: true,
    name: create.name,
    requestKey: operationId(),
  });
  const agreement = {
    ...team,
    expected_version: 2,
    request_key: 'contract',
    agreement: { question_id: operation_id, conclusion: 'pinnedAt is nullable ISO' },
  };
  expect(await call('update_team_task', agreement, frontend)).toMatchObject({
    structuredContent: { error: { code: 'TEAM_REPLY_REQUIRED' } },
  });
  expect(await call('send_session_message', reply, session)).toMatchObject({ isError: true });
  expect(
    await call(
      'send_session_message',
      { ...reply, team: { ...reply.team, reply_to: operationId() } },
      backend,
    ),
  ).toMatchObject({ isError: true });
  await call(
    'send_session_message',
    { target_thread_id: frontend.threadId, message: 'An unrelated message' },
    backend,
  );
  expect(await ask()).toMatchObject({ structuredContent: { answered: false } });
  expect(await call('send_session_message', reply, backend)).toMatchObject({
    structuredContent: { status: 'queued' },
  });
  expect(await ask()).toMatchObject({ structuredContent: { answered: true } });
  expect(await call('submit_team_request', escalate, frontend)).toMatchObject({ isError: true });
  expect(await call('update_team_task', agreement, frontend)).toMatchObject({
    structuredContent: { version: 3 },
  });
  const task = (await teams.read(user)).teams[0]!.tasks[0]!;
  expect(task.nextStep).toContain(frontend.threadId + ', ' + backend.threadId);
  expect(task.nextStep).toContain('pinnedAt is nullable ISO');
  expect(task.inbox).toBeUndefined();
  expect(task.waiting).toBeNull();
  expect(records.some((row) => row.event === 'teams.review_registered')).toBe(false);
  expect(JSON.stringify(records)).not.toContain('pinnedAt');
});

it('routes a single escalation with evidence, impact and recommendation for a leader decision', async () => {
  const { call, frontend, backend, team, teams, escalate } = await contactFixture();
  const first = await call('submit_team_request', escalate, frontend);
  expect(first).toMatchObject({ structuredContent: { version: 1 } });
  expect(await call('submit_team_request', escalate, frontend)).toMatchObject({
    structuredContent: { replayed: true },
  });
  expect(
    await call(
      'submit_team_request',
      { ...escalate, text: 'Still waiting', request_key: 'again' },
      frontend,
    ),
  ).toMatchObject({ isError: true });
  const { item_id } = first.structuredContent as { item_id: string };
  expect(await call('list_team_inbox', team)).toMatchObject({
    structuredContent: {
      teams: [
        {
          tasks: [
            {
              items: [
                {
                  item_id,
                  escalation: {
                    reason: 'no_response',
                    peer_thread_id: backend.threadId,
                    impact: 'UI blocked',
                    recommendation: 'Use ISO',
                  },
                },
              ],
            },
          ],
        },
      ],
    },
  });
  const item = { ...team, item_id, expected_task_version: 2, expected_team_version: 3 };
  expect(
    await call('handle_team_inbox', {
      ...item,
      expected_version: 1,
      resolution: { action: 'claim' },
      request_key: 'claim',
    }),
  ).toMatchObject({ structuredContent: { version: 2 } });
  expect(
    await call('handle_team_inbox', {
      ...item,
      expected_version: 2,
      resolution: { action: 'answer', answer: 'Use ISO' },
      request_key: 'answer',
    }),
  ).toMatchObject({ structuredContent: { version: 3 } });
  expect(teams.status().waitingCount).toBe(0);
});

it('keeps a disagreement internal until a leader claims it and forwards a decision brief', async () => {
  const { call, frontend, backend, team, teams, escalate, reply } = await contactFixture();
  const request = { ...escalate, escalation: { ...escalate.escalation, reason: 'disagreement' } };
  expect(await call('submit_team_request', request, frontend)).toMatchObject({ isError: true });
  await call('send_session_message', reply, backend);
  const saved = await call('submit_team_request', request, frontend);
  const { item_id } = saved.structuredContent as { item_id: string };
  expect(teams.status().waitingCount).toBe(0);
  const item = { ...team, item_id, expected_task_version: 2, expected_team_version: 3 };
  const forward = {
    ...item,
    expected_version: 2,
    resolution: {
      action: 'forward',
      options: ['ISO', 'Epoch'],
      brief: {
        context: 'Format conflict',
        impact: 'Breaking API',
        recommendation: 'ISO',
      },
    },
    request_key: 'forward',
  };
  expect(await call('handle_team_inbox', forward, frontend)).toMatchObject({ isError: true });
  await call('handle_team_inbox', {
    ...item,
    expected_version: 1,
    resolution: { action: 'claim' },
    request_key: 'claim',
  });
  expect(await call('handle_team_inbox', forward)).toMatchObject({
    structuredContent: { version: 3 },
  });
  expect(teams.status().waitingCount).toBe(1);
});

it('does not restore a browser grant when its pending ownership check finishes after revocation', async () => {
  const { authorize, teams, session, codex } = await fixture();
  const metadata = await codex.readThreadMetadata(session.threadId);
  const { promise, resolve } = deferred<typeof metadata>();
  vi.spyOn(codex, 'readThreadMetadata').mockReturnValueOnce(promise);
  const pending = authorize();
  await authorize(null);
  resolve(metadata);
  await expect(pending).rejects.toMatchObject({ code: 'TEAM_VERSION_CONFLICT' });
  expect((await teams.setup(user, session.threadId)).authorization).toBeNull();
});
