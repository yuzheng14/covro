import { randomUUID } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { openDatabase } from '../../src/server/db/index.js';
import { TeamsStore } from '../../src/server/teams/store.js';
import { currentReview, type ReviewJob } from '../../src/server/teams/review-store.js';
import type { TeamActor, TeamCommand } from '../../src/shared/teams.js';
import { captureLogger } from '../fixtures/logging.js';
import { databaseHarness } from './domain-db-helpers.js';

const user = { kind: 'user' } as const;
const leader = { kind: 'agent', threadId: 'leader' } as const;
const member = { kind: 'agent', threadId: 'member' } as const;
const other = { kind: 'agent', threadId: 'other' } as const;
const members = ['leader', 'member', 'other', 'third', 'fourth'].map((threadId) => ({
  threadId,
  projectId: null,
  title: threadId,
  available: true,
}));
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close();
});
const stale = expect.objectContaining({ code: 'TEAM_VERSION_CONFLICT' });
const denied = expect.objectContaining({ code: 'TEAM_FORBIDDEN' });
const conflict = expect.objectContaining({ code: 'TEAM_INBOX_CONFLICT' });
function setup(autoReview = false) {
  const { db, filename, close } = databaseHarness();
  cleanup.push(close);
  const { logger, records } = captureLogger();
  const jobs: ReviewJob[] = [];
  const store = new TeamsStore(db.database, logger, (job) => jobs.push(job));
  const run = (actor: TeamActor, command: TeamCommand) =>
    store.execute(actor, command, members, { turnId: 'turn' });
  const toggle = (enabled: boolean) =>
    run(user, {
      type: 'setEnabled',
      enabled,
      requestKey: randomUUID(),
      expectedVersion: store.status().version,
    });
  toggle(true);
  const roster = {
    leaderThreadId: 'leader',
    name: 'Team',
    memberThreadIds: members.map((m) => m.threadId),
    autoReview,
  };
  const teamId = run(user, { type: 'createTeam', ...roster, requestKey: 'team' }).teamId!;
  const taskId = run(user, {
    type: 'createTask',
    teamId,
    title: 'Task',
    requestKey: 'task',
    assigneeThreadId: 'member',
  }).taskId!;
  const task = { taskId, teamId };
  const read = (actor: TeamActor = leader) => store.read(actor).teams[0]!.tasks[0]!;
  const request = {
    type: 'submitRequest',
    ...task,
    kind: 'question',
    expectedTaskVersion: 1,
    text: 'PRIVATE_A',
    requestKey: 'A',
  } as const;
  const claim = (itemId: string, expectedVersion = 1) =>
    ({
      type: 'handleInbox',
      ...task,
      itemId,
      expectedVersion,
      expectedTeamVersion: 1,
      expectedTaskVersion: read(user).version,
      requestKey: randomUUID(),
      resolution: { action: 'claim' },
    }) as const;
  const reopen = () => {
    const other = openDatabase(filename);
    cleanup.push(other.close);
    return new TeamsStore(other.database);
  };
  return {
    run,
    read,
    store,
    request,
    claim,
    task,
    roster,
    toggle,
    records,
    jobs,
    db: db.database,
    reopen,
  };
}

it('keeps separate questions through restart and serializes signed answers, forwarding, and acceptance', () => {
  const { run, store, read, request, claim, task, reopen, records, jobs } = setup();
  const first = run(member, request);
  expect(run(member, request)).toEqual({ ...first, replayed: true });
  expect(() => run(member, { ...request, requestKey: 'duplicate' })).toThrowError(conflict);
  expect(() => run(member, { ...request, text: 'changed' })).toThrowError(
    expect.objectContaining({ code: 'TEAM_REQUEST_CONFLICT' }),
  );
  const second = run(member, { ...request, text: 'PRIVATE_B', requestKey: 'B' });
  expect(read().inbox?.map((i) => i.text)).toEqual(['PRIVATE_A', 'PRIVATE_B']);
  expect(read(member).inbox).toBeUndefined();
  expect(store.read(user, 'leader').teams[0]!.tasks).toEqual([]);
  const take = claim(first.itemId!);
  const phone = reopen();
  const saved = run(leader, take);
  expect(phone.execute(leader, take, members)).toEqual({ ...saved, replayed: true });
  expect(() => phone.execute(leader, { ...take, requestKey: 'race' }, members)).toThrowError(stale);
  expect(() => run(user, take)).toThrowError(denied);
  expect(() => run(member, take)).toThrowError(denied);
  const answer = {
    ...claim(first.itemId!, 2),
    resolution: { action: 'answer', answer: 'PRIVATE_ANSWER' },
  } as const;
  const decision = run(leader, answer);
  expect(decision).toMatchObject({ version: 3, taskVersion: 2 });
  expect(() => run(leader, take)).toThrowError(stale);
  expect(read()).toMatchObject({
    decisionPending: true,
    decisions: [{ question: 'PRIVATE_A', answer: 'PRIVATE_ANSWER', answeredBy: leader }],
  });
  const next = claim(second.itemId!);
  run(leader, next);
  const brief = { context: 'Context', impact: 'Impact', recommendation: 'A' };
  const route = {
    ...claim(second.itemId!, 2),
    resolution: { action: 'forward' as const, brief, options: ['A', 'B'] },
  };
  expect(() => run(leader, route)).toThrowError(conflict);
  run(member, {
    type: 'updateTask',
    ...task,
    expectedVersion: 2,
    requestKey: 'accept',
    status: 'in_progress',
  });
  expect(() => run(leader, route)).toThrowError(stale);
  expect(() =>
    run(leader, { ...route, expectedTaskVersion: 3, resolution: { action: 'forward', brief } }),
  ).toThrowError(expect.objectContaining({ code: 'TEAM_INVALID' }));
  run(leader, { ...route, expectedTaskVersion: 3 });
  const personal = store.read(user, 'leader');
  expect(personal.waitingCount).toBe(1);
  expect(personal.teams[0]!.tasks[0]!.waiting).toMatchObject({
    reason: 'PRIVATE_B',
    brief,
    options: ['A', 'B'],
  });
  expect(JSON.stringify(personal)).not.toMatch(/PRIVATE_A|inbox/);
  run(user, { type: 'decideTask', ...task, expectedVersion: 4, requestKey: 'user', answer: 'B' });
  expect(read().inbox?.[1]?.history.at(-1)).toEqual({
    actor: user,
    state: 'answered',
    decisionVersion: 5,
  });
  expect(read().decisions?.at(-1)?.answeredBy).toEqual(user);
  expect(jobs).toEqual([]);
  expect(JSON.stringify(records)).not.toContain('PRIVATE_');
  expect(records).toContainEqual(
    expect.objectContaining({ event: 'teams.committed', state: 'answer' }),
  );
});

it('recovers a request for more information, then invalidates the old claim on a supplement or leadership change', () => {
  const { run, read, store, request, claim, task, roster, toggle, jobs, db, reopen } = setup(true);
  const ask = { ...request, kind: 'collaboration' } as const;
  const itemId = run(member, ask).itemId!;
  const take = claim(itemId);
  expect(db.transaction((tx) => currentReview(tx, jobs[0]!))).toBe(true);
  run(leader, take);
  expect(db.transaction((tx) => currentReview(tx, jobs[0]!))).toBe(false);
  const details = {
    ...claim(itemId, 2),
    resolution: { action: 'request_info', note: 'PRIVATE_DETAILS' },
  } as const;
  run(leader, details);
  expect(reopen().read(member).teams[0]!.tasks[0]!.inbox?.[0]?.history).toEqual([
    { state: 'needs_info', actor: leader, note: 'PRIVATE_DETAILS' },
  ]);
  expect(store.read(other).teams[0]!.tasks).toEqual([]);
  const more = { ...ask, expectedVersion: 3, itemId, text: 'PRIVATE_MORE', requestKey: 'more' };
  expect(() => run(other, more)).toThrowError(denied);
  run(member, more);
  expect(run(member, more).replayed).toBe(true);
  expect(jobs).toHaveLength(2);
  expect(read().inbox).toMatchObject([{ state: 'pending', version: 4 }]);
  const again = claim(itemId, 4);
  run(leader, again);
  run(user, {
    type: 'updateTeam',
    ...roster,
    teamId: task.teamId,
    requestKey: 'transfer',
    expectedVersion: 1,
    leaderThreadId: 'other',
  });
  expect(() => run(leader, again)).toThrowError(denied);
  expect(read(other).inbox).toMatchObject([{ state: 'pending', version: 6 }]);
  expect(() => run(other, claim(itemId, 6))).toThrowError(stale);
  const latest = { ...claim(itemId, 6), expectedTeamVersion: 2 };
  run(other, latest);
  toggle(false);
  expect(() => run(other, latest)).toThrowError(
    expect.objectContaining({ code: 'TEAMS_DISABLED' }),
  );
  toggle(true);
  expect(read(other).inbox?.[0]?.state).toBe('claimed');
  run(user, {
    type: 'updateTask',
    ...task,
    requestKey: 'move',
    expectedVersion: 1,
    assigneeThreadId: 'other',
  });
  expect(() => run(member, more)).toThrowError(denied);
  expect(() => run(other, latest)).toThrowError(stale);
  expect(read(other).inbox?.[0]?.state).toBe('pending');
});

it('replaces only the result head and never conflates claim, keep, share or user read', () => {
  const { run, store, read, task, claim, db, jobs } = setup(true);
  const result = {
    type: 'publishResult',
    ...task,
    expectedTaskVersion: 1,
    title: 'Draft',
    summary: 'PRIVATE_DRAFT',
    requestKey: 'draft',
  } as const;
  const resultId = run(member, result).resultId!;
  const itemId = read().inbox![0]!.id;
  const take = claim(itemId);
  run(leader, take);
  run(leader, { ...claim(itemId, 2), resolution: { action: 'keep', note: 'internal' } });
  expect(store.status().unreadCount).toBe(0);
  expect(db.transaction((tx) => currentReview(tx, jobs[0]!))).toBe(false);
  run(member, {
    ...result,
    resultId,
    expectedVersion: 1,
    requestKey: 'end',
    title: 'Final',
    summary: 'Ready',
  });
  expect(() => run(leader, take)).toThrowError(stale);
  expect(read().inbox).toMatchObject([
    { id: itemId, resultVersion: 2, version: 4, state: 'pending' },
  ]);
  expect(db.transaction((tx) => currentReview(tx, jobs[1]!))).toBe(true);
  run(leader, claim(itemId, 4));
  const forward = { ...claim(itemId, 5), resolution: { action: 'forward' } } as const;
  db.$client.exec(
    "CREATE TRIGGER fail_receipt BEFORE INSERT ON team_receipts BEGIN SELECT RAISE(ABORT,'fail'); END",
  );
  expect(() => run(leader, forward)).toThrowError(
    expect.objectContaining({ code: 'TEAM_STORAGE_FAILED' }),
  );
  expect(read().inbox?.[0]?.state).toBe('claimed');
  expect(store.status().unreadCount).toBe(0);
  db.$client.exec('DROP TRIGGER fail_receipt');
  run(leader, forward);
  expect(run(leader, forward).replayed).toBe(true);
  expect(store.status().unreadCount).toBe(1);
  expect(store.read(user).teams[0]!.results[0]!.history).toHaveLength(2);
  expect(JSON.stringify(store.read(user, 'leader'))).not.toMatch(/PRIVATE_DRAFT|internal|inbox/);
  run(user, { type: 'markRead', teamId: task.teamId, resultId, version: 3, requestKey: 'read' });
  expect(store.status().unreadCount).toBe(0);
  expect(read().inbox?.[0]).toMatchObject({ state: 'forwarded', version: 6 });
});

it('preserves two legacy blockers independently and never repeats the same wait for progress', () => {
  const { run, read, task, claim, jobs } = setup(true);
  const block = {
    type: 'updateTask',
    ...task,
    expectedVersion: 1,
    requestKey: 'a',
    status: 'blocked',
    waiting: { kind: 'user', reason: 'A' },
  } as const;
  run(member, block);
  run(member, { ...block, expectedVersion: 2, requestKey: 'progress', nextStep: 'working' });
  run(member, {
    ...block,
    expectedVersion: 3,
    requestKey: 'b',
    waiting: { kind: 'user', reason: 'B' },
  });
  expect(jobs).toHaveLength(2);
  const [first, second] = read().inbox!;
  expect(first).toMatchObject({ text: 'A', current: false });
  expect(second).toMatchObject({ text: 'B', current: true });
  run(leader, claim(first!.id, first!.version));
  run(leader, {
    ...claim(first!.id, first!.version + 1),
    resolution: { action: 'answer', answer: 'A1' },
  });
  expect(read().decisions?.[0]?.question).toBe('A');
  expect(read().inbox?.[1]).toMatchObject({ text: 'B', current: false, state: 'pending' });
});

it('retains the claim when the same request becomes a blocker and follows subsequent corrections by version', () => {
  const { run, read, claim, task, jobs, request } = setup(true);
  const id = run(member, request).itemId!;
  run(leader, claim(id));
  run(member, {
    ...task,
    type: 'updateTask',
    expectedVersion: 1,
    status: 'blocked',
    requestKey: 'block',
    waiting: { kind: 'user', reason: request.text },
  });
  expect(jobs).toHaveLength(1);
  expect(read().inbox).toMatchObject([{ id, version: 3, state: 'claimed', current: true }]);
  run(leader, { ...claim(id, 3), resolution: { action: 'answer', answer: 'First' } });
  run(leader, {
    ...task,
    type: 'decideTask',
    expectedVersion: 3,
    answer: 'Correction',
    requestKey: 'edit',
  });
  run(user, {
    ...task,
    type: 'decideTask',
    expectedVersion: 4,
    answer: 'Final',
    requestKey: 'edit-user',
  });
  expect(read().inbox![0]!.history).toMatchObject([
    { state: 'claimed' },
    { state: 'answered', decisionVersion: 3, actor: leader },
    { state: 'answered', decisionVersion: 4, actor: leader },
    { state: 'answered', decisionVersion: 5, actor: user },
  ]);
});

it('keeps the one pending automatic review if a request becomes a blocker before the leader is idle', () => {
  const { run, read, task, jobs, request, db } = setup(true);
  const id = run(member, request).itemId!;
  run(member, {
    ...task,
    type: 'updateTask',
    expectedVersion: 1,
    status: 'blocked',
    requestKey: 'block',
    waiting: { kind: 'user', reason: request.text },
  });
  expect(jobs).toHaveLength(1);
  expect(read().inbox).toMatchObject([{ id, state: 'pending', current: true }]);
  expect(db.transaction((tx) => currentReview(tx, jobs[0]!))).toBe(true);
});

it('lets only the leader forward a manual check and only the user report its outcome', () => {
  const { run, request, claim, store, task, read } = setup();
  const { itemId } = run(member, { ...request, text: '#648 Edge', options: ['internal'] });
  run(leader, claim(itemId!));
  const acceptance = { steps: 'Rotate and type', expected: 'No overlap' };
  const forward = {
    ...claim(itemId!, 2),
    resolution: { action: 'forward', requestType: 'acceptance', acceptance },
  } as const;
  expect(() => run(member, forward)).toThrowError(denied);
  expect(() =>
    run(leader, { ...forward, resolution: { ...forward.resolution, options: ['A'] } }),
  ).toThrow();
  run(leader, forward);
  const brief = store.read(user, 'leader');
  expect(brief.teams[0]!.tasks[0]!.waiting).toMatchObject({
    acceptance,
    requestType: 'acceptance',
  });
  expect(JSON.stringify(brief)).not.toContain('internal');
  const feedback = {
    type: 'decideTask',
    ...task,
    expectedVersion: 2,
    requestKey: 'check',
    answer: 'passed',
  } as const;
  expect(() => run(user, feedback)).toThrow();
  const pass = { ...feedback, outcome: 'passed' } as const;
  expect(() => run(leader, pass)).toThrowError(denied);
  expect(() => run(user, { ...pass, outcome: 'issue', answer: ' ' })).toThrow();
  run(user, pass);
  expect(run(user, pass).replayed).toBe(true);
  expect(() => run(user, { ...pass, requestKey: 'again' })).toThrowError(stale);
  expect(read()).toMatchObject({
    status: 'assigned',
    decisionPending: true,
    decisions: [{ outcome: 'passed', acceptance }],
  });
  expect(store.status().waitingCount).toBe(0);
});
