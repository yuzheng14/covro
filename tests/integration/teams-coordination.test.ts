import { afterEach, expect, it } from 'vitest';
import type { TeamActor, TeamCommand, TeamWaiting } from '../../src/shared/teams.js';
import { TeamsStore } from '../../src/server/teams/store.js';
import { openDatabase } from '../../src/server/db/index.js';
import { captureLogger } from '../fixtures/logging.js';
import { databaseHarness } from './domain-db-helpers.js';

const user = { kind: 'user' } as const;
const lead = { kind: 'agent', threadId: 'lead' } as const;
const member = { kind: 'agent', threadId: 'a' } as const;
const peers = ['lead', 'a', 'b'].map((threadId) => ({
  threadId,
  projectId: null,
  available: true,
  title: 'Private name',
}));
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close();
});
const error = (code: string) => expect.objectContaining({ code });
const denied = error('TEAM_FORBIDDEN');
const stale = error('TEAM_VERSION_CONFLICT');
const edge = (taskId: string) => ({ taskId, milestone: 'merged' as const });
const proof = {
  milestone: 'merged',
  url: 'https://example.org/private',
  note: 'Private review',
} as const;
function setup() {
  const { db, filename, close } = databaseHarness();
  cleanup.push(close);
  const { logger, records } = captureLogger();
  const store = new TeamsStore(db.database, logger);
  function reopen() {
    const copy = openDatabase(filename);
    cleanup.push(copy.close);
    return new TeamsStore(copy.database);
  }
  const run = (actor: TeamActor, c: TeamCommand) => store.execute(actor, c, peers);
  run(user, { type: 'setEnabled', expectedVersion: 0, enabled: true, requestKey: 'on' });
  const roster = { leaderThreadId: 'lead', memberThreadIds: ['a', 'b'], name: 'Testing' };
  const team = { ...roster, type: 'createTeam', requestKey: 'team' } as const;
  const teamId = run(user, team).teamId!;
  const create = {
    type: 'createTask',
    requestKey: 'root',
    teamId,
    assigneeThreadId: 'a',
    title: 'Private task',
  } as const;
  const taskId = run(lead, create).taskId!;
  const patch = {
    type: 'updateTask',
    requestKey: 'update',
    teamId,
    taskId,
    expectedVersion: 1,
  } as const;
  const read = (id = taskId) => store.read(user).teams[0]!.tasks.find((t) => t.id === id)!;
  return {
    store,
    records,
    run,
    reopen,
    read,
    team,
    teamId,
    taskId,
    create,
    patch,
    sqlite: db.database.$client,
  };
}

it('lets members decompose only their work and protects the parent in both write orders', () => {
  const { run, create, patch, read, taskId, reopen } = setup();
  const phone = reopen();
  const child = { ...create, parentTaskId: taskId, deliverable: 'A link', requestKey: 'child' };
  const finish = { ...patch, status: 'done' } as const;
  expect(() => run(member, { ...child, assigneeThreadId: 'b' })).toThrowError(denied);
  expect(() => run(member, { ...child, assigneeThreadId: null })).toThrowError(denied);
  const other = run(lead, { ...create, assigneeThreadId: 'b', requestKey: 'other' }).taskId!;
  expect(() => run(member, { ...child, parentTaskId: other })).toThrowError(denied);
  expect(() => run(member, { ...child, dependencies: [edge(other)] })).toThrowError(denied);
  const id = run(member, child).taskId!;
  expect(run(member, child)).toMatchObject({ taskId: id, replayed: true });
  expect(read(id)).toMatchObject({ parentTaskId: taskId, deliverable: 'A link' });
  expect(read().openChildCount).toBe(1);
  expect(() => phone.execute(member, finish, peers)).toThrowError(error('TEAM_TASK_CHILDREN'));
  for (const fields of [{ parentTaskId: null }, { deliverable: null }, { dependencies: [] }]) {
    expect(() => run(member, { ...patch, taskId: id, ...fields })).toThrowError(denied);
  }
  run(member, { ...finish, taskId: id, requestKey: 'close-child' });
  phone.execute(member, finish, peers);
  expect(() => run(member, { ...child, requestKey: 'late' })).toThrowError(
    error('TEAM_TASK_CHILDREN'),
  );
  expect(() =>
    run(member, {
      ...patch,
      taskId: id,
      expectedVersion: 2,
      status: 'assigned',
      requestKey: 'reopen',
    }),
  ).toThrowError(error('TEAM_TASK_CHILDREN'));
  expect(read().status).toBe('done');
  expect(read().openChildCount).toBeUndefined();
});

it('rejects self, cross-team and mixed hierarchy/dependency cycles without committing a receipt', () => {
  const { run, reopen, create, patch, taskId, store, team } = setup();
  const phone = reopen();
  const teamId = run(user, { ...team, requestKey: 'foreign' }).teamId!;
  const foreign = run(user, { ...create, teamId }).taskId!;
  for (const target of [foreign, 'missing']) {
    for (const fields of [{ parentTaskId: target }, { dependencies: [edge(target)] }]) {
      expect(() => run(user, { ...patch, ...fields })).toThrowError(error('TEAM_INVALID'));
      expect(() => run(user, { ...create, requestKey: 'create', ...fields })).toThrowError(
        error('TEAM_INVALID'),
      );
    }
  }
  const child = run(lead, { ...create, requestKey: 'child', parentTaskId: taskId }).taskId!;
  const other = run(lead, { ...create, requestKey: 'other' }).taskId!;
  run(lead, { ...patch, taskId: child, dependencies: [edge(other)] });
  const before = store.read(user);
  for (const fields of [
    { parentTaskId: child },
    { parentTaskId: taskId },
    { dependencies: [edge(taskId)] },
    { taskId: other, dependencies: [edge(child)] },
    { taskId: other, dependencies: [edge(taskId)] },
  ])
    expect(() => phone.execute(user, { ...patch, ...fields }, peers)).toThrowError(
      error('TEAM_TASK_CYCLE'),
    );
  expect(store.read(user)).toEqual(before);
  expect(phone.execute(user, { ...patch, deliverable: 'Report' }, peers).replayed).toBe(false);
});

it('checks evidence from the latest commit, reopens review without interrupting work and hides foreign details', () => {
  const { run, reopen, create, patch, taskId, store, read, records } = setup();
  const phone = reopen();
  const id = run(lead, {
    ...create,
    requestKey: 'upstream',
    assigneeThreadId: 'b',
    title: 'Hidden',
  }).taskId!;
  const upstream = { ...patch, taskId: id };
  run(lead, { ...patch, dependencies: [edge(id)] });
  const accept = { ...patch, expectedVersion: 2, status: 'in_progress' } as const;
  const missing = error('TEAM_TASK_DEPENDENCY');
  run(user, { ...upstream, status: 'done', evidence: [{ ...proof, milestone: 'published' }] });
  expect(() => run(member, accept)).toThrowError(missing);
  run(user, { ...upstream, expectedVersion: 2, evidence: [proof], requestKey: 'proof' });
  expect(read().unmetDependencies).toBeUndefined();
  const view = store.read(member);
  expect(view.teams[0]?.tasks.map((t) => t.id)).toEqual([taskId]);
  expect(JSON.stringify(view)).not.toMatch(/Hidden|example.org|Private review/);
  phone.execute(member, accept, peers);
  run(user, { ...upstream, expectedVersion: 3, evidence: [], requestKey: 'withdraw' });
  expect(read()).toMatchObject({
    status: 'in_progress',
    version: 3,
    unmetDependencies: [edge(id)],
  });
  const finish = { ...patch, status: 'done', expectedVersion: 3, requestKey: 'finish' } as const;
  expect(() => phone.execute(member, finish, peers)).toThrowError(missing);
  run(user, {
    ...upstream,
    expectedVersion: 4,
    status: 'cancelled',
    evidence: [proof],
    requestKey: 'cancel',
  });
  expect(() => phone.execute(member, finish, peers)).toThrowError(missing);
  run(user, { ...upstream, expectedVersion: 5, status: 'done', requestKey: 'confirm' });
  phone.execute(member, finish, peers);
  expect(read().status).toBe('done');
  expect(JSON.stringify(records)).not.toMatch(/example.org|Private review|Hidden/);
});

it('retains explicit deferrals through restart until a deliberate resume', () => {
  const { run, reopen, read, patch } = setup();
  const deferredUntil = '2024-01-02';
  run(member, { ...patch, deferredUntil });
  const other = reopen();
  expect(other.read(user).teams[0]?.tasks[0]?.deferredUntil).toBe(deferredUntil);
  const advance = {
    ...patch,
    expectedVersion: 2,
    status: 'in_progress',
    requestKey: 'resume',
  } as const;
  expect(() => other.execute(lead, { ...advance, expectedVersion: 1 }, peers)).toThrowError(stale);
  expect(() => other.execute(lead, advance, peers)).toThrowError(error('TEAM_TASK_DEFERRED'));
  expect(() => other.execute(lead, { ...advance, status: 'done' }, peers)).toThrowError(
    error('TEAM_TASK_DEFERRED'),
  );
  other.execute(member, { ...advance, deferredUntil: null }, peers);
  expect(read().deferredUntil).toBeUndefined();
});

it('does not replay a member creation receipt after the subtask moves away', () => {
  const { run, taskId, create, patch } = setup();
  const child = { ...create, parentTaskId: taskId, requestKey: 'child' };
  const id = run(member, child).taskId!;
  run(lead, { ...patch, taskId: id, assigneeThreadId: 'b' });
  expect(() => run(member, child)).toThrowError(denied);
});

it('records user decisions in order, anchors corrections and requires the assignee to accept', () => {
  const { run, store, reopen, patch, read, records, sqlite } = setup();
  const wait = { kind: 'user', reason: 'Private question', options: ['A', 'B'] } as const;
  const block = {
    ...patch,
    status: 'blocked',
    waiting: { ...wait, options: [...wait.options] },
    deferredUntil: '2028-01-01',
  } satisfies TeamCommand;
  store.execute(member, block, peers, { turnId: 'turn', itemId: 'item' });
  const answer = {
    ...patch,
    type: 'decideTask',
    expectedVersion: 2,
    answer: 'Private answer',
    reason: 'Private reason',
  } as const;
  expect(() => run(member, answer)).toThrowError(denied);
  const phone = reopen();
  expect(store.status().waitingCount).toBe(0);
  const receipt = run(user, answer);
  expect(phone.execute(user, answer)).toEqual({ ...receipt, replayed: true });
  expect(() => phone.execute(user, { ...answer, requestKey: 'stale' })).toThrowError(stale);
  expect(store.status().waitingCount).toBe(0);
  expect(read()).toMatchObject({
    waiting: null,
    decisionPending: true,
    status: 'assigned',
    version: 3,
  });
  expect(read().deferredUntil).toBeUndefined();
  expect(store.read({ kind: 'agent', threadId: 'b' }).teams[0]?.tasks).toEqual([]);
  const corrected = {
    ...answer,
    answer: 'B',
    reason: undefined,
    expectedVersion: 3,
    requestKey: 'correct',
  };
  phone.execute(user, corrected);
  const question = {
    question: wait.reason,
    answeredBy: user,
    audience: 'leader',
    options: wait.options,
    source: { threadId: 'a', projectId: null, turnId: 'turn', itemId: 'item' },
  };
  expect(read().decisions).toEqual([
    { ...question, version: 3, answer: answer.answer, reason: answer.reason },
    { ...question, version: 4, answer: 'B' },
  ]);
  expect(sqlite.prepare('SELECT * FROM operations').all()).toEqual([]);
  const accept = {
    ...patch,
    requestKey: 'accept',
    expectedVersion: 4,
    status: 'in_progress',
  } as const;
  for (const actor of [lead, user])
    expect(() => run(actor, accept)).toThrowError(error('TEAM_TASK_ACCEPTANCE'));
  expect(() => run(member, { ...accept, status: 'done' })).toThrowError(
    error('TEAM_TASK_ACCEPTANCE'),
  );
  run(member, accept);
  expect(read().decisionPending).toBeUndefined();
  expect(() => run(user, { ...answer, requestKey: 'late', expectedVersion: 5 })).toThrowError(
    error('TEAM_DECISION_EXPIRED'),
  );
  expect(reopen().read(member).teams[0]?.tasks[0]?.decisions).toHaveLength(2);
  expect(JSON.stringify(records)).not.toMatch(/Private|question|answer/);
});

it('invalidates replaced, non-user and reassigned questions', () => {
  const { run, patch, read } = setup();
  const block = {
    ...patch,
    status: 'blocked',
    waiting: { kind: 'user', reason: 'Which?' },
  } as const;
  const answer = {
    ...patch,
    type: 'decideTask',
    requestKey: 'answer',
    expectedVersion: 2,
    answer: 'B',
  } as const;
  run(member, block);
  run(member, {
    ...block,
    expectedVersion: 2,
    requestKey: 'replace',
    waiting: { kind: 'other', target: 'Review', reason: 'Pending' },
  });
  expect(() => run(user, answer)).toThrowError(stale);
  expect(() => run(user, { ...answer, expectedVersion: 3 })).toThrowError(
    error('TEAM_DECISION_EXPIRED'),
  );
  run(member, { ...block, expectedVersion: 3, requestKey: 'new' });
  run(lead, { ...patch, expectedVersion: 4, assigneeThreadId: 'b' });
  expect(() => run(user, { ...answer, expectedVersion: 5 })).toThrowError(
    error('TEAM_DECISION_EXPIRED'),
  );
  expect(read().decisions).toBeUndefined();
});

it('reserves once, recovers after a lost receipt, and fences progress from delivery', () => {
  const { store, reopen, run, read, patch, sqlite, records } = setup();
  const send = { ...patch, type: 'dispatchTask', requestKey: 'private.dispatch' } as const;
  const conflict = error('TEAM_DISPATCH_CONFLICT');
  const changes = () => sqlite.prepare('SELECT total_changes()').pluck().get();
  const before = changes();
  expect(store.readDispatch(user, send, peers)).toBeUndefined();
  expect(() => run(user, send)).toThrowError(error('TEAM_INVALID'));
  expect(() => store.reserveDispatch(member, send, peers)).toThrowError(denied);
  expect(() => store.reserveDispatch(lead, send, [peers[0]!])).toThrowError(denied);
  expect(() => store.finishDispatch(user, send, peers, { status: 'queued' })).toThrowError(
    conflict,
  );
  expect(changes()).toBe(before);
  const first = store.reserveDispatch(user, send, peers);
  expect(first).toMatchObject({
    version: 2,
    replayed: false,
    dispatch: { assigneeThreadId: 'a', accepted: false, status: 'pending' },
  });
  expect(first.dispatch.operationId).toMatch(/^[\da-f-]{36}$/);
  const second = reopen();
  const version = store.status().version;
  const count = changes();
  expect(second.readDispatch(user, send, peers)).toEqual({ ...first, replayed: true });
  expect(second.reserveDispatch(user, send, peers)).toEqual({ ...first, replayed: true });
  expect(() => second.reserveDispatch(lead, { ...send, expectedVersion: 2 }, peers)).toThrowError(
    conflict,
  );
  expect(() => store.readDispatch(user, { ...send, expectedVersion: 2 }, peers)).toThrowError(
    error('TEAM_REQUEST_CONFLICT'),
  );
  expect(() =>
    run(user, { ...patch, requestKey: send.requestKey, status: 'assigned' }),
  ).toThrowError(error('TEAM_REQUEST_CONFLICT'));
  expect(store.status().version).toBe(version);
  expect(changes()).toBe(count);
  const pending = second.finishDispatch(user, send, peers, { status: 'unknown' });
  expect(pending).toMatchObject({
    replayed: false,
    version: 3,
    dispatch: { status: 'unknown', accepted: false },
  });
  expect(store.finishDispatch(user, send, peers, { status: 'failed' })).toEqual({
    ...pending,
    replayed: true,
  });
  expect(() =>
    second.reserveDispatch(user, { ...send, expectedVersion: 3, requestKey: 'retry' }, peers),
  ).toThrowError(conflict);
  const accept = { ...patch, expectedVersion: 3, status: 'in_progress' } as const;
  for (const actor of [user, lead])
    expect(() => run(actor, accept)).toThrowError(error('TEAM_TASK_ACCEPTANCE'));
  run(member, accept);
  expect(read().dispatch).toMatchObject({ status: 'unknown', accepted: true });
  const final = second.finishDispatch(user, send, peers, { status: 'delivered', turnId: 'turn' });
  expect(final).toMatchObject({
    version: 5,
    dispatch: { accepted: true, status: 'delivered', turnId: 'turn' },
  });
  const replay = { ...final, replayed: true };
  expect(second.finishDispatch(user, send, peers, { status: 'unknown' })).toEqual(replay);
  expect(store.readDispatch(user, send, peers)).toEqual(replay);
  expect(store.reserveDispatch(user, send, peers)).toEqual(replay);
  expect(() =>
    store.finishDispatch(user, send, peers, { status: 'delivered', turnId: 'other' }),
  ).toThrowError(conflict);
  expect(read()).toMatchObject({ status: 'in_progress', dispatch: final.dispatch });
  expect(sqlite.prepare('SELECT * FROM operations').all()).toEqual([]);
  expect(records).toContainEqual(
    expect.objectContaining({
      event: 'teams.dispatch_committed',
      state: 'pending',
      operationId: first.dispatch.operationId,
    }),
  );
  expect(JSON.stringify(records)).not.toMatch(/private\.dispatch|Private task/);
});

it('requires new authorization after membership changes and rejects superseded dispatch callbacks', () => {
  const { store, run, read, patch, team } = setup();
  const send = { ...patch, type: 'dispatchTask', requestKey: 'send' } as const;
  const first = store.reserveDispatch(lead, send, peers);
  const failed = store.finishDispatch(lead, send, peers, { status: 'failed' });
  expect(store.reserveDispatch(lead, send, peers)).toEqual({ ...failed, replayed: true });
  const retry = { ...send, requestKey: 'retry', expectedVersion: 3 };
  const second = store.reserveDispatch(lead, retry, peers);
  expect(second.dispatch.operationId).not.toBe(first.dispatch.operationId);
  const conflict = error('TEAM_DISPATCH_CONFLICT');
  expect(() => store.finishDispatch(lead, send, peers, { status: 'delivered' })).toThrowError(
    conflict,
  );
  run(user, { ...patch, assigneeThreadId: 'b', expectedVersion: 4 });
  expect(read().dispatch).toBeUndefined();
  run(user, { ...patch, assigneeThreadId: 'a', expectedVersion: 5, requestKey: 'back' });
  expect(() => store.readDispatch(lead, retry, peers)).toThrowError(conflict);
  expect(() => store.finishDispatch(lead, retry, peers, { status: 'delivered' })).toThrowError(
    conflict,
  );
  const latest = { ...send, expectedVersion: 6, requestKey: 'latest' };
  store.reserveDispatch(lead, latest, peers);
  const roster = {
    ...team,
    type: 'updateTeam',
    teamId: patch.teamId,
    expectedVersion: 1,
    requestKey: 'demote',
    leaderThreadId: 'b',
    memberThreadIds: ['lead', 'a'],
  } as const;
  run(user, { ...roster, memberThreadIds: [...roster.memberThreadIds] });
  expect(() => store.readDispatch(lead, latest, peers)).toThrowError(denied);
  expect(() => store.finishDispatch(lead, latest, peers, { status: 'queued' })).toThrowError(
    denied,
  );
  run(user, { ...roster, memberThreadIds: [], requestKey: 'remove', expectedVersion: 2 });
  expect(read()).toMatchObject({ status: 'unassigned', assigneeThreadId: null });
  expect(read().dispatch).toBeUndefined();
});

it('gates reservation on live prerequisites, deferrals, the feature flag and the current owner', () => {
  const { store, run, create, read, patch } = setup();
  const upstream = run(user, { ...create, assigneeThreadId: 'b' }).taskId!;
  const send = { ...patch, type: 'dispatchTask', requestKey: 'send', expectedVersion: 2 } as const;
  run(lead, { ...patch, dependencies: [edge(upstream)] });
  expect(() => store.reserveDispatch(lead, send, peers)).toThrowError(
    error('TEAM_TASK_DEPENDENCY'),
  );
  run(user, { ...patch, taskId: upstream, evidence: [proof] });
  run(member, { ...patch, expectedVersion: 2, deferredUntil: '2030-01-01' });
  expect(() => store.reserveDispatch(user, { ...send, expectedVersion: 3 }, peers)).toThrowError(
    error('TEAM_TASK_DEFERRED'),
  );
  run(member, { ...patch, expectedVersion: 3, requestKey: 'resume', deferredUntil: null });
  const latest = { ...send, expectedVersion: 4 };
  const receipt = store.reserveDispatch(user, latest, peers);
  expect(() =>
    store.readDispatch(user, latest, [{ ...peers[1]!, projectId: 'different' }]),
  ).toThrowError(denied);
  const forged = { ...receipt.dispatch, status: 'delivered' as const, accepted: true };
  expect(() => store.finishDispatch(user, latest, peers, forged)).toThrowError(
    error('TEAM_INVALID'),
  );
  expect(read().dispatch?.accepted).toBe(false);
  run(user, {
    type: 'setEnabled',
    expectedVersion: store.status().version,
    enabled: false,
    requestKey: 'off',
  });
  expect(() => store.finishDispatch(user, latest, peers, { status: 'queued' })).toThrowError(
    error('TEAMS_DISABLED'),
  );
  expect(() => store.readDispatch(user, latest, peers)).toThrowError(error('TEAMS_DISABLED'));
});

it('rolls back the reservation and logs only a sanitized failure when receipt storage fails', () => {
  const { store, patch, read, sqlite, records } = setup();
  const send = { ...patch, type: 'dispatchTask' } as const;
  sqlite.exec(
    "CREATE TRIGGER fail_reservation BEFORE INSERT ON team_receipts BEGIN SELECT RAISE(ABORT,'secret error'); END;",
  );
  const before = store.status();
  expect(() => store.reserveDispatch(user, send, peers)).toThrowError(error('TEAM_STORAGE_FAILED'));
  expect(store.status()).toEqual(before);
  expect(read().dispatch).toBeUndefined();
  expect(records.at(-1)).toMatchObject({ event: 'teams.failed', outcome: 'failed' });
  expect(JSON.stringify(records)).not.toMatch(/secret error|Private task|dispatch_committed/);
  sqlite.exec('DROP TRIGGER fail_reservation');
  expect(store.reserveDispatch(user, send, peers).replayed).toBe(false);
});

const brief = {
  context: 'Private context',
  impact: 'Delay by one day',
  recommendation: 'Choose B',
};

it('keeps a self-contained brief tied to the exact question the user answers', () => {
  const { run, patch, read, records, reopen } = setup();
  const waiting = { kind: 'user', reason: 'Which edition?', options: ['A', 'B'] } as const;
  const ask = {
    ...patch,
    status: 'blocked' as const,
    waiting: { ...waiting, options: [...waiting.options] },
  };
  run(member, ask);
  const route = {
    ...patch,
    type: 'setWaitingAudience',
    audience: 'user',
    expectedVersion: 2,
    requestKey: 'route',
  } as const;
  expect(() => run(lead, route)).toThrowError(error('TEAM_INVALID'));
  expect(() => run(member, { ...route, brief })).toThrowError(denied);
  run(lead, { ...route, brief });
  const updated = { ...brief, recommendation: 'Choose A' };
  run(lead, { ...route, expectedVersion: 3, requestKey: 'clarify', brief: updated });
  const answer = {
    ...patch,
    type: 'decideTask',
    answer: 'A',
    expectedVersion: 3,
    requestKey: 'answer',
  } as const;
  expect(() => run(user, answer)).toThrowError(stale);
  run(user, { ...answer, expectedVersion: 4 });
  expect(read().waiting).toBeNull();
  expect(reopen().read(user).teams[0]?.tasks[0]?.decisions).toMatchObject([
    {
      brief: updated,
      question: waiting.reason,
      options: waiting.options,
      answeredBy: user,
      answer: 'A',
    },
  ]);
  expect(JSON.stringify(records)).not.toMatch(/Private context|Choose A|Which edition/);
});

it('routes only a current, explicitly reviewed question and preserves who answered it', () => {
  const { store, reopen, run, patch, read, sqlite, records } = setup();
  const phone = reopen();
  const waiting = {
    kind: 'user',
    reason: 'Private edition',
    options: ['A', 'B'],
  } satisfies TeamWaiting;
  const ask = { ...patch, status: 'blocked', waiting } satisfies TeamCommand;
  const forward = {
    ...patch,
    type: 'setWaitingAudience',
    brief,
    expectedVersion: 2,
    audience: 'user',
  } as const;
  const answer = {
    ...patch,
    type: 'decideTask',
    answer: 'B',
    expectedVersion: 3,
    requestKey: 'answer',
  } as const;
  expect(() => run(member, { ...ask, waiting: { ...waiting, audience: 'user' } })).toThrowError(
    denied,
  );
  store.execute(member, ask, peers, { turnId: 'turn' });
  const source = { threadId: 'a', projectId: null, turnId: 'turn' };
  expect(read().waiting).toEqual({ ...waiting, source, audience: 'leader' });
  expect(store.read(user).waitingCount).toBe(0);
  expect(() => run(member, forward)).toThrowError(denied);
  expect(() => run(member, answer)).toThrowError(denied);
  const sent = run(lead, forward);
  expect(phone.execute(lead, forward, peers)).toEqual({ ...sent, replayed: true });
  expect(read().waiting).toEqual({
    ...waiting,
    source,
    audience: 'user',
    requestType: 'decision',
    requestVersion: 3,
    brief,
  });
  expect(phone.status().waitingCount).toBe(1);
  expect(phone.read(user).waitingCount).toBe(1);
  expect(() => run(lead, answer)).toThrowError(denied);
  run(lead, {
    ...forward,
    brief: undefined,
    requestKey: 'recall',
    expectedVersion: 3,
    audience: 'leader',
  });
  expect(read().waiting?.brief).toBeUndefined();
  expect(phone.status().waitingCount).toBe(0);
  expect(() => phone.execute(user, answer)).toThrowError(stale);
  const solve = { ...answer, expectedVersion: 4 };
  const receipt = run(lead, solve);
  expect(run(lead, solve)).toEqual({ ...receipt, replayed: true });
  run(lead, { ...solve, expectedVersion: 5, answer: 'A', requestKey: 'clarify' });
  run(user, { ...solve, expectedVersion: 6, answer: 'Both' });
  expect(() => run(lead, { ...solve, expectedVersion: 7, requestKey: 'override' })).toThrowError(
    denied,
  );
  expect(read().decisions).toMatchObject([
    { version: 5, answer: 'B', answeredBy: lead, audience: 'leader', source },
    { version: 6, answer: 'A', answeredBy: lead, audience: 'leader', source },
    { version: 7, answer: 'Both', answeredBy: user, audience: 'leader', source },
  ]);
  expect(read()).toMatchObject({ status: 'assigned', decisionPending: true });
  expect(sqlite.prepare('SELECT * FROM operations').all()).toEqual([]);
  expect(JSON.stringify(records)).not.toMatch(/Private edition|Both/);
});

it('never carries approval to a changed question or returns stale handoff receipts', () => {
  const { store, run, read, patch, team } = setup();
  const ask = {
    ...patch,
    status: 'blocked',
    waiting: { kind: 'user', reason: 'Question' },
  } as const;
  const forward = {
    ...patch,
    type: 'setWaitingAudience',
    brief,
    expectedVersion: 2,
    audience: 'user',
  } as const;
  run(member, ask);
  run(lead, forward);
  run(member, {
    ...ask,
    expectedVersion: 3,
    requestKey: 'new',
    waiting: { kind: 'user', reason: 'Different' },
  });
  expect(read().waiting).toMatchObject({ reason: 'Different', audience: 'leader' });
  expect(read().waiting?.brief).toBeUndefined();
  expect(store.status().waitingCount).toBe(0);
  expect(() => run(lead, forward)).toThrowError(stale);
  const send = { ...forward, expectedVersion: 4, requestKey: 'new' };
  run(lead, send);
  run(user, { ...patch, assigneeThreadId: 'b', expectedVersion: 5 });
  expect(() => run(lead, send)).toThrowError(stale);
  expect(store.status().waitingCount).toBe(0);
  run(user, {
    ...team,
    type: 'updateTeam',
    leaderThreadId: 'b',
    teamId: patch.teamId,
    memberThreadIds: ['lead', 'a'],
    expectedVersion: 1,
    requestKey: 'demote',
  });
  expect(() => run(lead, send)).toThrowError(denied);
  run(user, {
    type: 'setEnabled',
    enabled: false,
    expectedVersion: store.status().version,
    requestKey: 'disable',
  });
  expect(() => run(lead, send)).toThrowError(error('TEAMS_DISABLED'));
});

it('keeps explicit user publication tied to current leadership and assignment on replay', () => {
  const { run, store, create, team, taskId, teamId } = setup();
  const publish = {
    type: 'publishResult',
    requestKey: 'deliver',
    taskId,
    teamId,
    title: 'Report',
    summary: 'Summary',
    expectedTaskVersion: 1,
    audience: 'user',
  } as const;
  expect(() => run(member, publish)).toThrowError(denied);
  expect(() => run(lead, publish)).toThrowError(denied);
  expect(store.status().unreadCount).toBe(0);
  const own = {
    ...publish,
    taskId: run(lead, { ...create, assigneeThreadId: 'lead', requestKey: 'own' }).taskId!,
  };
  run(lead, own);
  expect(store.status().unreadCount).toBe(1);
  run(user, {
    ...team,
    type: 'updateTeam',
    teamId,
    leaderThreadId: 'b',
    memberThreadIds: ['lead', 'a'],
    requestKey: 'demote',
    expectedVersion: 1,
  });
  expect(() => run(lead, own)).toThrowError(denied);
  expect(run(lead, { ...own, requestKey: 'internal', audience: 'leader' }).version).toBe(1);
  expect(store.status().unreadCount).toBe(1);
});

it('defaults automatic review off, persists explicit opt-in per team and protects it across old clients', () => {
  const { store, reopen, run, team, teamId } = setup();
  const read = () => store.read(user).teams[0]!;
  expect(read().autoReview).toBe(false);
  const change = {
    ...team,
    type: 'updateTeam' as const,
    teamId,
    requestKey: 'on-review',
    expectedVersion: 1,
    autoReview: true,
  };
  expect(() => run(lead, change)).toThrowError(denied);
  expect(() => run(member, change)).toThrowError(denied);
  run(user, change);
  expect(read()).toMatchObject({ autoReview: true, version: 2 });
  expect(() => run(user, { ...change, requestKey: 'stale', autoReview: false })).toThrowError(
    stale,
  );
  run(user, {
    ...change,
    requestKey: 'rename',
    name: 'New team',
    expectedVersion: 2,
    autoReview: undefined,
  });
  expect(reopen().read(lead).teams[0]).toMatchObject({ autoReview: true, version: 3 });
  run(user, { ...team, autoReview: true, requestKey: 'second' });
  run(user, { ...change, requestKey: 'stop', autoReview: false, expectedVersion: 3 });
  expect(store.read(user).teams.map((t) => t.autoReview)).toEqual([false, true]);
});

it('fences late deliveries and pickup against the exact public reply and handler', () => {
  const { run, read, patch, store, reopen } = setup();
  const block = {
    ...patch,
    status: 'blocked',
    waiting: {
      kind: 'user',
      audience: 'user',
      reason: 'Retest',
      requestType: 'acceptance',
      acceptance: { steps: 'Rotate', expected: 'Visible' },
    },
  } as const;
  run(lead, block);
  store.execute(
    lead,
    { ...block, expectedVersion: 2, nextStep: 'progress', requestKey: 'progress' },
    peers,
    { turnId: 'progress-anchor' },
  );
  expect(read().waiting).toMatchObject({
    requestVersion: 2,
    source: { turnId: 'progress-anchor' },
  });
  const feedback = {
    ...patch,
    type: 'decideTask',
    expectedVersion: 3,
    requestKey: 'phone',
    outcome: 'issue',
    answer: 'Overlap',
  } as const;
  const phone = reopen();
  phone.execute(user, feedback);
  const dispatch = {
    ...patch,
    type: 'dispatchTask',
    expectedVersion: 4,
    requestKey: 'send',
  } as const;
  expect(store.reserveDispatch(lead, dispatch, peers).dispatch.decisionVersion).toBe(4);
  expect(() =>
    run(user, { ...feedback, expectedVersion: 5, requestKey: 'duplicate' }),
  ).toThrowError(error('TEAM_DECISION_EXPIRED'));
  run(user, { ...feedback, expectedVersion: 5, answer: 'Clipped', requestKey: 'correction' });
  expect(() => store.finishDispatch(lead, dispatch, peers, { status: 'delivered' })).toThrowError(
    error('TEAM_DISPATCH_CONFLICT'),
  );
  const retry = { ...dispatch, expectedVersion: 6, requestKey: 'new-send' };
  store.reserveDispatch(lead, retry, peers);
  store.finishDispatch(lead, retry, peers, { status: 'delivered' });
  expect(read()).toMatchObject({
    decisionPending: true,
    dispatch: { accepted: false, decisionVersion: 6 },
  });
  const confirm = {
    ...patch,
    expectedVersion: 8,
    status: 'in_progress',
    requestKey: 'take',
  } as const;
  expect(() => run(member, confirm)).toThrowError(error('TEAM_TASK_ACCEPTANCE'));
  expect(() => run(member, { ...confirm, decisionVersion: 4 })).toThrowError(stale);
  const accept = { ...confirm, decisionVersion: 6 };
  expect(() => run(lead, accept)).toThrowError(error('TEAM_TASK_ACCEPTANCE'));
  run(member, accept);
  expect(phone.execute(member, accept, peers).replayed).toBe(true);
  expect(read().decisions).toMatchObject([
    { version: 4, requestVersion: 2, handlerThreadId: 'a' },
    { version: 6, requestVersion: 2, handlerThreadId: 'a', acceptedVersion: 9 },
  ]);
  expect(read().decisions?.[0]).not.toHaveProperty('acceptedVersion');
  expect(store.read(user, 'lead').teams[0]!.tasks).toEqual([]);
  run(lead, { ...block, expectedVersion: 9, requestKey: 'again' });
  run(user, { ...feedback, expectedVersion: 10, requestKey: 'second' });
  expect(() => run(member, { ...accept, expectedVersion: 11, requestKey: 'old' })).toThrowError(
    stale,
  );
  run(lead, { ...patch, expectedVersion: 11, requestKey: 'reassign', assigneeThreadId: 'b' });
  expect(() =>
    run(
      { kind: 'agent', threadId: 'b' },
      { ...accept, decisionVersion: 11, expectedVersion: 12, requestKey: 'wrong-owner' },
    ),
  ).toThrowError(error('TEAM_DECISION_EXPIRED'));
  expect(read().decisions?.at(-1)).toMatchObject({
    version: 11,
    requestVersion: 10,
    handlerThreadId: 'a',
  });
  expect(read().decisions?.at(-1)).not.toHaveProperty('acceptedVersion');
  expect(read().decisionPending).toBeUndefined();
});
