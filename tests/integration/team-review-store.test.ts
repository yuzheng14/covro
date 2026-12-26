import { afterEach, expect, it, vi } from 'vitest';
import { openDatabase } from '../../src/server/db/index.js';
import { backgroundTasks } from '../../src/server/db/schema.js';
import {
  currentReview,
  expireReviews,
  registerTeamReview,
  settleReview,
  type ReviewJob,
} from '../../src/server/teams/review-store.js';
import { TeamsStore } from '../../src/server/teams/store.js';
import { captureLogger } from '../fixtures/logging.js';
import { databaseHarness } from './domain-db-helpers.js';

const user = { kind: 'user' } as const;
const member = { kind: 'agent', threadId: 'member' } as const;
const directory = ['leader', 'member'].map((threadId) => ({
  threadId,
  projectId: null,
  available: true,
  title: '',
}));
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanup.splice(0).reverse()) close();
});

function setup() {
  const { db, filename, close } = databaseHarness();
  cleanup.push(close);
  const { logger, records } = captureLogger();
  const notify = vi.fn<(job: ReviewJob) => void>();
  const store = new TeamsStore(db.database, logger, notify);
  store.execute(user, { type: 'setEnabled', requestKey: 'on', enabled: true, expectedVersion: 0 });
  const teamId = store.execute(
    user,
    {
      type: 'createTeam',
      name: 'PRIVATE_TEAM',
      leaderThreadId: 'leader',
      memberThreadIds: ['member'],
      autoReview: true,
      requestKey: 'team',
    },
    directory,
  ).teamId!;
  const taskId = store.execute(
    user,
    {
      type: 'createTask',
      teamId,
      title: 'PRIVATE_TASK',
      assigneeThreadId: 'member',
      requestKey: 'task',
    },
    directory,
  ).taskId!;
  const command = {
    type: 'updateTask',
    teamId,
    taskId,
    status: 'blocked',
    waiting: { kind: 'user', reason: 'PRIVATE_REASON' },
    requestKey: 'report',
    expectedVersion: 1,
  } as const;
  const report = () => store.execute(member, command, directory, { turnId: 'first' });
  const jobs = () => db.database.select().from(backgroundTasks).all();
  const other = openDatabase(filename);
  cleanup.push(other.close);
  return { notify, store, jobs, command, report, records, db: db.database, other: other.database };
}

it('rolls back registration with the member mutation and delivers a callback only after commit', () => {
  const { notify, store, jobs, report, records, db, other } = setup();
  db.$client.exec(`CREATE TRIGGER reject_receipt BEFORE INSERT ON team_receipts
    BEGIN SELECT RAISE(ABORT,'PRIVATE_SQL'); END`);
  expect(report).toThrowError(expect.objectContaining({ code: 'TEAM_STORAGE_FAILED' }));
  expect(store.read(user).teams[0]?.tasks[0]?.version).toBe(1);
  expect(jobs()).toEqual([]);
  expect(notify).not.toHaveBeenCalled();
  expect(records.some((r) => r.event === 'teams.review_registered')).toBe(false);
  db.$client.exec('DROP TRIGGER reject_receipt');
  notify.mockImplementation((job) => {
    if (other.transaction((tx) => currentReview(tx, job))) throw new Error('PRIVATE_CALLBACK');
  });
  expect(report().version).toBe(2);
  expect(report().replayed).toBe(true);
  expect(notify).toHaveBeenCalledTimes(1);
  expect(records.some((r) => r.event === 'teams.review_schedule_failed')).toBe(true);
  expect(JSON.stringify([records, jobs()])).not.toContain('PRIVATE_');
});

it('preserves a question across progress, expires it on replacement, and fences concurrent reservations on disk', () => {
  const { notify, store, command, report, db, other } = setup();
  report();
  store.execute(
    member,
    { ...command, expectedVersion: 2, requestKey: 'progress', nextStep: 'PRIVATE_NOTE' },
    directory,
    { turnId: 'second' },
  );
  expect(notify).toHaveBeenCalledTimes(1);
  const original = notify.mock.calls[0]![0];
  expect(other.transaction((tx) => currentReview(tx, original))).toBe(true);
  store.execute(
    member,
    {
      ...command,
      expectedVersion: 3,
      requestKey: 'new',
      waiting: { kind: 'user', reason: 'PRIVATE_NEW' },
    },
    directory,
  );
  expect(other.transaction((tx) => currentReview(tx, original))).toBe(false);
  const next = notify.mock.calls[1]![0];
  expect(next.version).toBe(4);
  expect(other.transaction((tx) => registerTeamReview(tx, next))).toBeUndefined();
  expect(db.transaction((tx) => settleReview(tx, next, 'first-operation'))).toBe(true);
  expect(other.transaction((tx) => settleReview(tx, next, 'competing-operation'))).toBe(false);
  expect(other.transaction((tx) => registerTeamReview(tx, next))).toBeUndefined();
});

it('keeps pending identities through a crash but never treats old work as a new delivery', () => {
  const { notify, command, report, other } = setup();
  report();
  const pending = notify.mock.calls[0]![0];
  expect(other.transaction(expireReviews)).toBe(1);
  expect(other.transaction((tx) => registerTeamReview(tx, pending))).toBeUndefined();
  expect(other.transaction((tx) => currentReview(tx, pending))).toBe(false);
  const fresh = new TeamsStore(other);
  expect(fresh.execute(member, command, directory).replayed).toBe(true);
  expect(other.transaction(expireReviews)).toBe(0);
});

it('ignores twenty ordinary progress reports from five members and charges one team per UTC batch', () => {
  const { db, close, filename } = databaseHarness();
  cleanup.push(close);
  const jobs: ReviewJob[] = [];
  const store = new TeamsStore(db.database, undefined, (job) => jobs.push(job));
  const other = openDatabase(filename);
  cleanup.push(other.close);
  const people = ['leader', 'm1', 'm2', 'm3', 'm4', 'm5'].map((threadId) => ({
    ...directory[0]!,
    threadId,
  }));
  const ids = people.slice(1).map((m) => m.threadId);
  store.execute(user, {
    type: 'setEnabled',
    enabled: true,
    expectedVersion: 0,
    requestKey: 'enable',
  });
  const roster = {
    name: 'Demo',
    leaderThreadId: 'leader',
    memberThreadIds: ids,
    autoReview: true,
    reviewPolicy: { ready: true, paused: false, limit: 1 },
  };
  const create = (key: string) =>
    store.execute(user, { ...roster, type: 'createTeam', requestKey: key }, people).teamId!;
  const a = create('a');
  const b = create('b');
  const assign = (teamId: string, id: string) =>
    store.execute(
      user,
      { type: 'createTask', title: 'Check', teamId, assigneeThreadId: id, requestKey: teamId + id },
      people,
    ).taskId!;
  const tasks = ids.map((id) => assign(a, id));
  for (let version = 1; version <= 4; version++)
    ids.forEach((threadId, i) =>
      store.execute(
        { kind: 'agent', threadId },
        {
          type: 'updateTask',
          teamId: a,
          taskId: tasks[i]!,
          expectedVersion: version,
          requestKey: 'report' + version,
          nextStep: 'PRIVATE_STEP' + version,
        },
        people,
      ),
    );
  expect(jobs).toEqual([]);
  const submit = (teamId: string, taskId: string, key: string) =>
    store.execute(
      { kind: 'agent', threadId: 'm1' },
      {
        type: 'submitRequest',
        teamId,
        taskId,
        expectedTaskVersion: teamId === a ? 5 : 1,
        requestKey: key,
        kind: 'collaboration',
        text: 'PRIVATE_TEXT' + key,
      },
      people,
    );
  const task = tasks[0]!;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 0, 1, 23, 59, 59));
  try {
    submit(a, task, 'first');
    submit(a, task, 'second');
    submit(b, assign(b, 'm1'), 'third');
    expect(db.database.transaction((tx) => settleReview(tx, jobs[0]!, 'batch'))).toBe(true);
    expect(other.database.transaction((tx) => settleReview(tx, jobs[1]!, 'another'))).toBe(false);
    expect(other.database.transaction((tx) => settleReview(tx, jobs[2]!, 'third'))).toBe(true);
    expect(store.reviews(a, true)).toMatchObject({ used: 1, remaining: 0 });
    expect(store.reviews(b, true)).toMatchObject({ used: 1, remaining: 0 });
    for (let i = 0; i < 24; i++) submit(a, task, 'late' + i);
    expect(jobs).toHaveLength(3);
    expect(store.reviews(a, true).recent).toHaveLength(20);
    expect(JSON.stringify(store.reviews(a, true))).not.toContain('PRIVATE');
    clock.mockReturnValue(Date.UTC(2026, 0, 2));
    expect(store.reviews(a, false)).toMatchObject({ used: 0, remaining: 1 });
    submit(a, task, 'later');
    expect(jobs).toHaveLength(4);
  } finally {
    clock.mockRestore();
  }
});
