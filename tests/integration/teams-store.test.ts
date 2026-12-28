import { afterEach, expect, it } from 'vitest';
import type { TeamActor, TeamCommand, TeamMember } from '../../src/shared/teams.js';
import { TeamsStore } from '../../src/server/teams/store.js';
import { openDatabase } from '../../src/server/db/index.js';
import { captureLogger } from '../fixtures/logging.js';
import { databaseHarness } from './domain-db-helpers.js';

const user: TeamActor = { kind: 'user' };
const agent = (threadId: string): TeamActor => ({ kind: 'agent', threadId });
const lead = agent('lead');
const owner = agent('worker');
const directory: TeamMember[] = ['lead', 'worker', 'other', 'free', 'second', 'last'].map(
  (threadId, i) => ({
    threadId,
    projectId: ['one', 'two', 'two', null, null, 'one'][i]!,
    available: true,
    title: 'Private name',
  }),
);
const enable = {
  type: 'setEnabled',
  requestKey: 'opt-in',
  expectedVersion: 0,
  enabled: true,
} as const;
const roster = {
  leaderThreadId: 'lead',
  name: 'Release team',
  memberThreadIds: directory.map((m) => m.threadId),
};
const create = { type: 'createTeam', requestKey: 'new-team', ...roster } as const;
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close();
});
function setup() {
  const { db, filename, close } = databaseHarness();
  cleanup.push(close);
  const { logger, records } = captureLogger();
  const store = new TeamsStore(db.database, logger);
  const run = (actor: TeamActor, command: TeamCommand) => store.execute(actor, command, directory);
  return { store, run, filename, records, sqlite: db.database.$client };
}
function release() {
  const harness = setup();
  const { run } = harness;
  run(user, enable);
  const teamId = run(user, create).teamId!;
  const assign = {
    type: 'createTask',
    teamId,
    requestKey: 'assign',
    title: 'Prepare announcement',
    assigneeThreadId: 'worker',
  } as const;
  const taskId = run(lead, assign).taskId!;
  const patch = {
    type: 'updateTask',
    teamId,
    taskId,
    expectedVersion: 1,
    requestKey: 'accept',
    status: 'in_progress',
  } as const;
  const publish = {
    type: 'publishResult',
    teamId,
    taskId,
    expectedTaskVersion: 1,
    requestKey: 'private-key',
    title: 'Private title',
    summary: 'Private body',
    filePath: 'private.txt',
    url: 'https://example.org/private',
  } as const;
  return { ...harness, teamId, taskId, assign, patch, publish };
}

it('records progress once per changed note, independent of results or waiting states', () => {
  const { sqlite, store, run, records, patch } = release();
  const first = { ...patch, nextStep: '25% draft' };
  run(owner, first);
  expect(run(owner, first).replayed).toBe(true);
  const half = { ...patch, expectedVersion: 2, nextStep: '50% preview', requestKey: 'half' };
  run(owner, half);
  run(owner, { ...half, expectedVersion: 3, requestKey: 'unchanged' });
  const current = store.read(user).teams[0]!.tasks[0]!;
  run(owner, {
    ...patch,
    requestKey: 'blocked',
    expectedVersion: current.version,
    status: 'blocked',
    nextStep: 'ask QA',
    waiting: { kind: 'other', target: 'QA', reason: 'verify' },
  });
  expect(
    sqlite.prepare('SELECT version,note FROM team_task_progress ORDER BY version').all(),
  ).toEqual([
    { version: 2, note: '25% draft' },
    { version: 3, note: '50% preview' },
  ]);
  expect(store.status().unreadCount).toBe(0);
  expect(JSON.stringify(records)).not.toMatch(/25% draft|50% preview|ask QA/);
});

it('defaults off, gates reads and retries when disabled, and preserves data across restart', () => {
  const { store, run, filename } = setup();
  expect(store.read(user)).toEqual({
    enabled: false,
    version: 0,
    unreadCount: 0,
    waitingCount: 0,
    teams: [],
  });
  expect(() => run(user, create)).toThrowError(expect.objectContaining({ code: 'TEAMS_DISABLED' }));
  expect(() => run(lead, enable)).toThrowError(expect.objectContaining({ code: 'TEAM_FORBIDDEN' }));
  run(user, enable);
  const original = run(user, create);
  const before = store.read(user);
  expect(before.teams[0]?.members).toHaveLength(6);
  expect(JSON.stringify(before)).not.toContain('Private name');
  expect(() => run(user, { ...enable, enabled: false, requestKey: 'stale' })).toThrowError(
    expect.objectContaining({ code: 'TEAM_VERSION_CONFLICT' }),
  );
  run(user, { ...enable, enabled: false, requestKey: 'disable', expectedVersion: 2 });
  expect(store.status()).toEqual({ enabled: false, version: 3, unreadCount: 0, waitingCount: 0 });
  expect(store.read(user).teams).toEqual([]);
  expect(() => store.read(lead)).toThrowError(expect.objectContaining({ code: 'TEAMS_DISABLED' }));
  expect(() => run(user, create)).toThrowError(expect.objectContaining({ code: 'TEAMS_DISABLED' }));
  expect(run(user, enable).replayed).toBe(true);
  expect(store.status().enabled).toBe(false);
  const reopened = openDatabase(filename);
  cleanup.push(reopened.close);
  const other = new TeamsStore(reopened.database);
  expect(other.status().enabled).toBe(false);
  other.execute(user, { ...enable, requestKey: 'reopen', expectedVersion: 3 });
  expect(other.read(user)).toEqual({ ...before, version: 4 });
  expect(other.execute(user, create, directory)).toEqual({ ...original, replayed: true });
});

it('binds role, current assignment and verified identity before returning any old receipt', () => {
  const { store, run, teamId, taskId, assign, patch, publish } = release();
  const denied = expect.objectContaining({ code: 'TEAM_FORBIDDEN' });
  expect(() => run(owner, create)).toThrowError(denied);
  expect(() => run(owner, assign)).toThrowError(denied);
  expect(() => run(owner, { ...patch, assigneeThreadId: 'other' })).toThrowError(denied);
  expect(() => run(owner, { ...patch, title: 'Change' })).toThrowError(denied);
  expect(() => store.execute(owner, patch)).toThrowError(denied);
  expect(() => store.execute(owner, patch, [{ ...directory[1]!, projectId: 'one' }])).toThrowError(
    denied,
  );
  expect(() => store.execute(owner, patch, [{ ...directory[1]!, available: false }])).toThrowError(
    denied,
  );
  expect(() => run(agent('other'), patch)).toThrowError(denied);
  expect(() =>
    run(lead, { ...assign, requestKey: 'foreign', assigneeThreadId: 'outside' }),
  ).toThrowError(denied);
  const receipt = run(owner, publish);
  expect(() =>
    run(owner, {
      type: 'markRead',
      teamId,
      resultId: receipt.resultId!,
      version: 1,
      requestKey: 'read',
    }),
  ).toThrowError(denied);
  run(owner, patch);
  expect(run(owner, patch)).toMatchObject({ replayed: true, version: 2 });
  run(lead, {
    ...patch,
    requestKey: 'move',
    expectedVersion: 2,
    status: 'assigned',
    assigneeThreadId: 'free',
  });
  expect(store.read(owner).teams[0]).toMatchObject({ tasks: [], results: [] });
  expect(store.read(agent('free')).teams[0]?.tasks[0]).toMatchObject({
    id: taskId,
    status: 'assigned',
    version: 3,
  });
  expect(() => run(owner, publish)).toThrowError(denied);
  expect(() => run(owner, patch)).toThrowError(denied);
  expect(() =>
    run(agent('free'), {
      ...publish,
      expectedTaskVersion: 3,
      source: { threadId: 'second', projectId: null },
    }),
  ).toThrowError(denied);
  expect(() => run(agent('free'), publish)).toThrowError(
    expect.objectContaining({ code: 'TEAM_VERSION_CONFLICT' }),
  );
  run(user, {
    ...roster,
    type: 'updateTeam',
    teamId,
    expectedVersion: 1,
    requestKey: 'remove',
    leaderThreadId: 'other',
    memberThreadIds: ['other', 'worker'],
  });
  expect(() => run(lead, assign)).toThrowError(denied);
  expect(store.read(agent('free')).teams).toEqual([]);
  expect(store.read(user).teams[0]?.tasks[0]).toMatchObject({
    id: taskId,
    assigneeThreadId: null,
    status: 'unassigned',
    version: 4,
  });
  expect(store.read(user).teams[0]?.results[0]?.id).toBe(receipt.resultId);
});

it('keeps waiting, delivery and per-revision reads independent across clients', () => {
  const { store, run, filename, teamId, patch, publish } = release();
  run(user, {
    type: 'updateTeam',
    ...roster,
    leaderThreadId: 'worker',
    expectedVersion: 1,
    requestKey: 'lead-worker',
    teamId,
  });
  const other = openDatabase(filename);
  cleanup.push(other.close);
  const phone = new TeamsStore(other.database);
  const blocked = {
    ...patch,
    status: 'blocked',
    waiting: {
      kind: 'user',
      reason: 'Choose a cover',
      source: { threadId: 'worker', projectId: 'two', turnId: 'issue', itemId: 'cover' },
    },
  } as const;
  expect(() => run(owner, { ...patch, status: 'blocked' })).toThrowError(
    expect.objectContaining({ code: 'TEAM_INVALID' }),
  );
  expect(() => run(owner, { ...blocked, status: 'done' })).toThrowError(
    expect.objectContaining({ code: 'TEAM_INVALID' }),
  );
  run(owner, blocked);
  expect(() => phone.execute(owner, patch, directory)).toThrowError(
    expect.objectContaining({ code: 'TEAM_REQUEST_CONFLICT' }),
  );
  expect(() => phone.execute(owner, { ...patch, requestKey: 'stale' }, directory)).toThrowError(
    expect.objectContaining({ code: 'TEAM_VERSION_CONFLICT' }),
  );
  const first = { ...publish, expectedTaskVersion: 2, audience: 'user' as const };
  const receipt = run(owner, first);
  const resultId = receipt.resultId!;
  expect(phone.execute(owner, first, directory)).toEqual({ ...receipt, replayed: true });
  const read = { type: 'markRead', requestKey: 'open', teamId, resultId, version: 1 } as const;
  expect(phone.status()).toMatchObject({ unreadCount: 1, waitingCount: 1 });
  expect(() => run(user, { ...read, version: 2 })).toThrowError(
    expect.objectContaining({ code: 'TEAM_INVALID' }),
  );
  const revision = {
    ...first,
    resultId,
    expectedVersion: 1,
    requestKey: 'revision',
    summary: 'Revised',
    filePath: undefined,
    url: undefined,
  };
  run(owner, revision);
  expect(() =>
    phone.execute(owner, { ...revision, requestKey: 'concurrent' }, directory),
  ).toThrowError(expect.objectContaining({ code: 'TEAM_VERSION_CONFLICT' }));
  phone.execute(user, read);
  expect(store.status()).toMatchObject({ unreadCount: 1, waitingCount: 1 });
  const view = store.read(user);
  expect(view.teams[0]?.results).toEqual([
    {
      id: resultId,
      taskId: patch.taskId,
      title: first.title,
      summary: 'Revised',
      audience: 'user',
      version: 2,
      readVersion: 1,
      source: { threadId: 'worker', projectId: 'two' },
      history: [
        {
          version: 1,
          title: first.title,
          summary: first.summary,
          audience: 'user',
          filePath: first.filePath,
          url: first.url,
          source: { threadId: 'worker', projectId: 'two' },
        },
      ],
    },
  ]);
  expect(run(owner, first)).toEqual({ ...receipt, replayed: true });
  phone.execute(user, { ...read, requestKey: 'open-2', version: 2 });
  const after = store.status();
  run(user, { ...read, requestKey: 'late' });
  expect(after).toMatchObject({ unreadCount: 0, waitingCount: 1 });
  expect(store.status()).toEqual(after);
  expect(store.read(user).teams[0]?.tasks[0]).toMatchObject({
    status: 'blocked',
    version: 2,
    waiting: blocked.waiting,
  });
  run(owner, {
    ...blocked,
    requestKey: 'review',
    expectedVersion: 2,
    waiting: { kind: 'other', target: 'Maintainer', reason: 'Merge' },
  });
  expect(phone.status().waitingCount).toBe(0);
  run(owner, { ...patch, requestKey: 'resume', expectedVersion: 3 });
  expect(store.read(user).teams[0]?.tasks[0]).toMatchObject({
    status: 'in_progress',
    waiting: null,
  });
});

it('rolls back all effects when receipt insertion fails and logs only outcomes after commit', () => {
  const { store, run, publish, sqlite, records } = release();
  const before = store.read(user);
  records.length = 0;
  sqlite.exec(
    "CREATE TEMP TRIGGER fail_receipt BEFORE INSERT ON team_receipts BEGIN SELECT RAISE(ABORT,'Private error'); END",
  );
  expect(() => run(owner, publish)).toThrowError(
    expect.objectContaining({ code: 'TEAM_STORAGE_FAILED' }),
  );
  expect(store.read(user)).toEqual(before);
  expect(records).toMatchObject([{ event: 'teams.failed', outcome: 'failed' }]);
  sqlite.exec('DROP TRIGGER fail_receipt');
  const receipt = run(owner, publish);
  expect(run(owner, publish)).toEqual({ ...receipt, replayed: true });
  expect(() => run(owner, { ...publish, summary: 'Changed' })).toThrowError(
    expect.objectContaining({ code: 'TEAM_REQUEST_CONFLICT' }),
  );
  expect(records.filter((r) => r.event === 'teams.committed')).toHaveLength(1);
  expect(records.map((r) => r.outcome)).toEqual(['failed', 'success', 'success', 'rejected']);
  expect(new Set(records.map((r) => r.operationId)).size).toBe(1);
  expect(records[1]).toMatchObject({
    component: 'teams_store',
    threadId: 'worker',
    operationId: expect.any(String),
  });
  expect(JSON.stringify(records)).not.toMatch(/private|example\.org/i);
  expect(JSON.stringify(sqlite.prepare('SELECT * FROM team_receipts').all())).not.toMatch(
    /private|example\.org/i,
  );
  expect(sqlite.pragma('foreign_key_check')).toEqual([]);
});

it('isolates five assignments and keeps twenty progress writes out of session inputs', () => {
  const { store, run, sqlite, assign, taskId, patch, publish } = release();
  const jobs = directory.slice(1).map(({ threadId }, i) => {
    const id =
      i === 0
        ? taskId
        : run(lead, { ...assign, requestKey: 'create-' + i, assigneeThreadId: threadId }).taskId!;
    const actor = agent(threadId);
    const receipt = run(actor, { ...patch, taskId: id });
    expect(receipt).toMatchObject({ version: 2, replayed: false });
    return { actor, id };
  });
  run(owner, { ...publish, expectedTaskVersion: 2 });
  for (let i = 0; i < 20; i++) {
    const { actor, id } = jobs[i % jobs.length]!;
    run(actor, {
      ...patch,
      taskId: id,
      requestKey: 'step-' + i,
      expectedVersion: 2 + Math.floor(i / jobs.length),
      nextStep: 'Check ' + i,
    });
  }
  for (const { actor, id } of jobs) {
    const view = store.read(actor);
    expect(view.teams[0]?.tasks.map((task) => task.id)).toEqual([id]);
    expect(view.unreadCount).toBe(0);
    expect(view.teams[0]?.tasks[0]).toMatchObject({ version: 6, status: 'in_progress' });
  }
  expect(store.read(lead).teams[0]?.tasks).toHaveLength(5);
  expect(store.read(user).unreadCount).toBe(0);
  for (const name of [
    'session_messages',
    'operations',
    'pending_user_messages',
    'execution_markers',
    'question_action_history',
    'turn_completion_reads',
  ])
    expect(sqlite.prepare(`SELECT * FROM ${name}`).all()).toEqual([]);
});

it('rejects stale membership edits, identity substitution and references across teams', () => {
  const { run, store, publish, assign, teamId, patch } = release();
  const resultId = run(owner, publish).resultId!;
  const second = run(user, { ...create, requestKey: 'separate' }).teamId!;
  const otherTask = run(lead, { ...assign, requestKey: 'other-task', teamId: second }).taskId!;
  const missing = expect.objectContaining({ code: 'TEAM_NOT_FOUND' });
  const denied = expect.objectContaining({ code: 'TEAM_FORBIDDEN' });
  expect(() => run(user, { ...patch, teamId: second })).toThrowError(missing);
  expect(() =>
    run(owner, {
      ...publish,
      teamId: second,
      taskId: otherTask,
      resultId,
      expectedVersion: 1,
      requestKey: 'wrong-card',
    }),
  ).toThrowError(missing);
  expect(() =>
    run(user, { type: 'markRead', teamId: second, resultId, version: 1, requestKey: 'wrong-read' }),
  ).toThrowError(missing);
  const change = {
    type: 'updateTeam',
    teamId,
    requestKey: 'change',
    expectedVersion: 1,
    ...roster,
    leaderThreadId: 'other',
  } as const;
  expect(() =>
    store.execute(
      user,
      change,
      directory.map((m) => (m.threadId === 'worker' ? { ...m, projectId: 'substituted' } : m)),
    ),
  ).toThrowError(denied);
  run(user, change);
  expect(() => run(lead, assign)).toThrowError(denied);
  expect(() => run(user, { ...change, requestKey: 'stale', leaderThreadId: 'lead' })).toThrowError(
    expect.objectContaining({ code: 'TEAM_VERSION_CONFLICT' }),
  );
  const [firstTeam, secondTeam] = store.read(lead).teams;
  expect(firstTeam).toMatchObject({ version: 2, leaderThreadId: 'other', tasks: [], results: [] });
  expect(secondTeam?.tasks.map((t) => t.id)).toEqual([otherTask]);
  expect(store.status().unreadCount).toBe(0);
});

it('distinguishes a lost creation receipt from a fresh command and ignores unchanged patches', () => {
  const { run, store, assign, taskId, patch, records } = release();
  const version = store.status().version;
  const { title, ...fields } = assign;
  expect(run(lead, { title, ...fields })).toMatchObject({ replayed: true, taskId, version: 1 });
  expect(() => run(lead, { ...assign, title: 'Different' })).toThrowError(
    expect.objectContaining({ code: 'TEAM_REQUEST_CONFLICT' }),
  );
  expect(run(owner, { ...patch, status: 'assigned' })).toMatchObject({
    replayed: false,
    version: 1,
  });
  expect(store.status().version).toBe(version);
  expect(store.read(user).teams[0]?.tasks).toHaveLength(1);
  expect(records.filter((r) => r.event === 'teams.committed')).toHaveLength(3);
});

it('keeps the original assignment source and routes new waits to the reporting agent', () => {
  const { run, store, patch } = release();
  const waiting = { kind: 'user', reason: 'Choose a cover' } as const;
  const blocked = { ...patch, status: 'blocked', waiting } as const;
  expect(() =>
    run(owner, {
      ...blocked,
      waiting: { ...waiting, source: { threadId: 'other', projectId: 'two' } },
    }),
  ).toThrowError(expect.objectContaining({ code: 'TEAM_FORBIDDEN' }));
  run(owner, blocked);
  expect(store.read(user).teams[0]?.tasks[0]).toMatchObject({
    source: { threadId: 'lead', projectId: 'one' },
    waiting: { ...waiting, source: { threadId: 'worker', projectId: 'two' } },
  });
});

it('keeps the first reporting turn across retries and respects an explicit question', () => {
  const { store, patch } = release();
  const waiting = { kind: 'user', reason: 'Choose a cover' } as const;
  const block = { ...patch, status: 'blocked', waiting } as const;
  const member = { threadId: 'worker', projectId: 'two' };
  const first = store.execute(owner, block, directory, { turnId: 'report' });
  const retry = store.execute(owner, block, directory, { turnId: 'later' });
  expect(retry).toEqual({ ...first, replayed: true });
  const readTask = () => store.read(user).teams[0]!.tasks[0]!;
  expect(readTask().waiting?.source).toEqual({ ...member, turnId: 'report' });
  expect(readTask().source).toEqual({ threadId: 'lead', projectId: 'one' });

  const source = { ...member, turnId: 'earlier', itemId: 'question' };
  const explicit = { ...block, waiting: { ...waiting, source } };
  expect(() => store.execute(owner, explicit, directory, { turnId: 'later' })).toThrowError(
    expect.objectContaining({ code: 'TEAM_REQUEST_CONFLICT' }),
  );
  store.execute(
    owner,
    { ...explicit, requestKey: 'question', expectedVersion: first.version },
    directory,
    { turnId: 'later' },
  );
  expect(readTask().waiting?.source).toEqual(source);
});

it('limits implicit report locations to the verified member and falls back to their session', () => {
  const { store, patch } = release();
  const waiting = { kind: 'user', reason: 'Choose a cover' } as const;
  const block = { ...patch, status: 'blocked', waiting } as const;
  const anchor = { turnId: 'report', itemId: 'question', threadId: 'other', projectId: 'one' };
  const first = store.execute(owner, block, directory, anchor);
  const location = () => store.read(user).teams[0]!.tasks[0]!.waiting?.source;
  const member = { threadId: 'worker', projectId: 'two' };
  expect(location()).toEqual({ ...member, turnId: 'report', itemId: 'question' });
  const second = store.execute(
    owner,
    { ...block, requestKey: 'fallback', expectedVersion: first.version },
    directory,
    { turnId: ' ' },
  );
  expect(location()).toEqual(member);
  store.execute(
    user,
    { ...block, requestKey: 'manual', expectedVersion: second.version },
    directory,
    anchor,
  );
  expect(location()).toBeUndefined();
});

it('keeps role descriptions scoped to visible members and separate from permissions', () => {
  const { run, store, teamId, assign, records } = release();
  const role = { threadId: 'worker', role: 'Leader', responsibility: 'Private review' };
  const update = {
    type: 'updateTeam',
    teamId,
    ...roster,
    memberRoles: [role, { threadId: 'other', role: 'Reviewer' }],
    requestKey: 'roles',
    expectedVersion: 1,
  } as const;
  const command = { ...update, memberRoles: [...update.memberRoles] };
  const denied = expect.objectContaining({ code: 'TEAM_FORBIDDEN' });
  expect(() => run(lead, command)).toThrowError(denied);
  expect(() =>
    run(user, { ...command, memberRoles: [{ ...role, threadId: 'unknown' }] }),
  ).toThrowError(expect.objectContaining({ code: 'TEAM_INVALID' }));
  expect(run(user, command).version).toBe(2);
  expect(store.read(owner).teams[0]?.memberRoles).toEqual([role]);
  expect(store.read(lead).teams[0]?.memberRoles).toEqual(command.memberRoles);
  expect(() => run(owner, assign)).toThrowError(denied);
  expect(
    run(user, { ...command, requestKey: 'noop', expectedVersion: 2, memberRoles: undefined })
      .version,
  ).toBe(2);
  run(user, {
    ...command,
    requestKey: 'drop',
    expectedVersion: 2,
    memberThreadIds: ['other'],
    memberRoles: undefined,
  });
  expect(store.read(user).teams[0]?.memberRoles).toEqual([command.memberRoles[1]]);
  run(user, { ...command, requestKey: 'clear', expectedVersion: 3, memberRoles: [] });
  expect(store.read(user).teams[0]?.memberRoles).toBeUndefined();
  expect(JSON.stringify(records)).not.toContain('Private review');
});

it('routes every revision explicitly, keeping the inbox separate from leader work and late reads', () => {
  const { store, run, publish, teamId, filename } = release();
  const phoneDb = openDatabase(filename);
  cleanup.push(phoneDb.close);
  const phone = new TeamsStore(phoneDb.database);
  const internal = { ...publish, audience: undefined };
  const resultId = run(owner, internal).resultId!;
  const card = () => store.read(user).teams[0]!.results[0]!;
  const counts = (n: number) => {
    expect(store.status().unreadCount).toBe(n);
    expect(phone.read(user).unreadCount).toBe(n);
  };
  const mark = { type: 'markRead', teamId, resultId, requestKey: 'mark', version: 1 } as const;
  const route = {
    type: 'setResultAudience',
    teamId,
    resultId,
    requestKey: 'forward',
    expectedVersion: 1,
    audience: 'user',
  } as const;
  const denied = expect.objectContaining({ code: 'TEAM_FORBIDDEN' });
  expect(card()).toMatchObject({ audience: 'leader', summary: publish.summary, readVersion: 0 });
  counts(0);
  expect(() => run(user, mark)).toThrowError(denied);
  expect(() => run(owner, route)).toThrowError(denied);
  const forward = run(lead, route);
  expect(phone.execute(lead, route, directory)).toEqual({ ...forward, replayed: true });
  expect(card()).toMatchObject({
    version: 2,
    audience: 'user',
    readVersion: 0,
    source: { threadId: 'worker' },
    filePath: publish.filePath,
    url: publish.url,
    history: [{ version: 1, audience: 'leader' }],
  });
  counts(1);
  expect(() => run(user, mark)).toThrowError(denied);
  const before = store.status();
  expect(run(user, { ...route, expectedVersion: 2 }).version).toBe(2);
  expect(store.status()).toEqual(before);
  const resend = {
    ...internal,
    expectedVersion: 2,
    resultId,
    requestKey: 'draft',
    summary: 'New draft',
  };
  run(owner, resend);
  expect(card()).toMatchObject({ version: 3, audience: 'leader', readVersion: 0 });
  counts(0);
  expect(() => phone.execute(user, { ...mark, version: 2 })).toThrowError(denied);
  expect(() =>
    phone.execute(user, { ...route, requestKey: 'late', expectedVersion: 2 }),
  ).toThrowError(expect.objectContaining({ code: 'TEAM_VERSION_CONFLICT' }));
  const direct = {
    ...publish,
    expectedVersion: 3,
    resultId,
    requestKey: 'deliver',
    audience: 'user' as const,
    summary: 'Final',
  };
  expect(() => run(owner, direct)).toThrowError(denied);
  run(user, direct);
  expect(card().audience).toBe('user');
  counts(1);
  expect(() => run(user, { ...mark, version: 3 })).toThrowError(denied);
  run(user, { ...mark, version: 4 });
  counts(0);
  run(user, { ...route, expectedVersion: 4, audience: 'leader', requestKey: 'withdraw' });
  expect(card()).toMatchObject({ version: 5, readVersion: 4, audience: 'leader' });
  counts(0);
  run(lead, { ...route, expectedVersion: 5, requestKey: 'forward-again' });
  counts(1);
  expect(phone.execute(user, { ...mark, version: 4, requestKey: 'late-read' }).version).toBe(4);
  expect(card().history.map((r) => [r.version, r.audience])).toEqual([
    [5, 'leader'],
    [4, 'user'],
    [3, 'leader'],
    [2, 'user'],
    [1, 'leader'],
  ]);
  counts(1);
});

it('rejects cross-team rerouting, stale publication and a demoted leader replay', () => {
  const { run, store, publish, teamId } = release();
  const resultId = run(user, { ...publish, audience: 'user' }).resultId!;
  const route = {
    type: 'setResultAudience',
    teamId,
    resultId,
    requestKey: 'route',
    expectedVersion: 1,
    audience: 'leader',
  } as const;
  const second = run(user, { ...create, requestKey: 'second' }).teamId!;
  expect(() => run(user, { ...route, teamId: second })).toThrowError(
    expect.objectContaining({ code: 'TEAM_NOT_FOUND' }),
  );
  run(lead, route);
  expect(() =>
    run(owner, { ...publish, requestKey: 'replace', expectedVersion: 1, resultId }),
  ).toThrowError(expect.objectContaining({ code: 'TEAM_VERSION_CONFLICT' }));
  expect(store.status().unreadCount).toBe(0);
  run(user, {
    ...roster,
    type: 'updateTeam',
    requestKey: 'demote',
    teamId,
    leaderThreadId: 'worker',
    expectedVersion: 1,
  });
  expect(() => run(lead, route)).toThrowError(expect.objectContaining({ code: 'TEAM_FORBIDDEN' }));
});

it('pins one public revision, independent of newer work, reads and closure, until withdrawn', () => {
  const { teamId, taskId, run, store, filename, assign } = release();
  const publish = {
    type: 'publishResult',
    teamId,
    taskId,
    expectedTaskVersion: 1,
    audience: 'user',
    title: 'Draft',
    summary: 'Original',
    requestKey: 'draft',
  } as const;
  const resultId = run(user, publish).resultId!;
  run(owner, {
    ...publish,
    resultId,
    expectedVersion: 1,
    audience: 'leader',
    title: 'INTERNAL',
    requestKey: 'internal',
  });
  const select = {
    type: 'updateTask',
    teamId,
    taskId,
    expectedVersion: 1,
    finalResult: { resultId, version: 1 },
    requestKey: 'select',
  } as const;
  const invalid = expect.objectContaining({ code: 'TEAM_INVALID' });
  expect(() => run(user, select)).toThrowError(invalid);
  run(user, {
    ...publish,
    resultId,
    expectedVersion: 2,
    title: 'Revision',
    requestKey: 'revision',
  });
  const pin = { ...select, finalResult: { resultId, version: 3 } };
  expect(() => run(owner, pin)).toThrowError(expect.objectContaining({ code: 'TEAM_FORBIDDEN' }));
  expect(() => run(lead, { ...pin, finalResult: { resultId, version: 2 } })).toThrowError(invalid);
  const second = run(lead, { ...assign, requestKey: 'other-task' }).taskId!;
  expect(() => run(lead, { ...pin, taskId: second })).toThrowError(invalid);
  expect(() => run(lead, { ...pin, finalResult: { resultId, version: 4 } })).toThrowError(invalid);
  const saved = run(lead, pin);
  expect(run(lead, pin)).toEqual({ ...saved, replayed: true });
  expect(store.status().unreadCount).toBe(1);
  expect(store.read(user).teams[0]!.tasks[0]!.status).toBe('assigned');
  expect(() => run(user, select)).toThrowError(
    expect.objectContaining({ code: 'TEAM_VERSION_CONFLICT' }),
  );
  run(user, {
    ...publish,
    expectedTaskVersion: 2,
    resultId,
    expectedVersion: 3,
    title: 'Follow-up',
    requestKey: 'new-head',
  });
  run(lead, {
    type: 'updateTask',
    teamId,
    taskId,
    expectedVersion: 2,
    requestKey: 'done',
    status: 'done',
  });
  run(user, { ...publish, expectedTaskVersion: 3, title: 'Test report', requestKey: 'report' });
  const other = openDatabase(filename);
  cleanup.push(other.close);
  const phone = new TeamsStore(other.database);
  const view = () => phone.read(user).teams[0]!.tasks[0]!;
  expect(view()).toMatchObject({
    status: 'done',
    version: 3,
    finalResult: { resultId, title: 'Revision', version: 3 },
  });
  expect(phone.read(user, 'lead').teams[0]!.results).toHaveLength(1);
  expect(phone.read(user, 'lead').teams[0]!.results[0]).toMatchObject({
    version: 4,
    finalVersion: 3,
    finalTitle: 'Revision',
    readVersion: 0,
  });
  expect(JSON.stringify(phone.read(user, 'lead'))).not.toContain('INTERNAL');
  run(user, { type: 'markRead', teamId, resultId, version: 3, requestKey: 'read-final' });
  expect(store.status().unreadCount).toBe(0);
  expect(view().version).toBe(3);
  const route = {
    type: 'setResultAudience',
    teamId,
    resultId,
    expectedVersion: 4,
    audience: 'leader',
    requestKey: 'withdraw',
  } as const;
  run(lead, route);
  expect(view().finalResult).toBeUndefined();
  expect(view().version).toBe(4);
  expect(phone.read(user, 'lead').teams[0]!.results).toHaveLength(0);
  run(lead, { ...route, expectedVersion: 5, audience: 'user', requestKey: 'return' });
  expect(view().finalResult).toBeUndefined();
  run(user, { ...select, expectedVersion: 4, requestKey: 'choose-draft' });
  expect(view().finalResult).toEqual({ resultId, version: 1, title: 'Draft' });
  run(user, { ...select, expectedVersion: 5, requestKey: 'clear', finalResult: null });
  expect(view().finalResult).toBeUndefined();
  run(user, { ...select, expectedVersion: 6, requestKey: 'again' });
  run(owner, {
    ...publish,
    expectedTaskVersion: 7,
    resultId,
    expectedVersion: 6,
    audience: 'leader',
    requestKey: 'private-revision',
  });
  expect(view().finalResult).toBeUndefined();
});
