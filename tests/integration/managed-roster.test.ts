import { expect, it, vi } from 'vitest';
import { operationId } from './domain-helpers.js';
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
  const state = (await teams.setup(user, session.threadId)).teams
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
