import { expect, it } from 'vitest';
import type { Team, TeamTask } from '../../src/shared/teams';
import { boardView, overviewGroups, treeRows } from '../../src/web/teams/board-view';
import { followups } from '../../src/web/teams/followups';
import { taskForest } from '../../src/web/teams/task-tree';

const source = { threadId: 'owner', projectId: null };
function task(id: string, parentTaskId?: string, patch?: Partial<TeamTask>): TeamTask {
  return {
    id,
    title: id,
    parentTaskId,
    version: 1,
    source,
    assigneeThreadId: 'owner',
    status: 'in_progress',
    nextStep: 'Review',
    waiting: null,
    ...patch,
  };
}
function snapshot(tasks: TeamTask[], results: Team['results'] = [], now = Date.UTC(2026, 0, 1)) {
  const team: Team = {
    id: 't',
    name: 'team',
    version: 1,
    leaderThreadId: source.threadId,
    members: [{ ...source, title: 'Lead', available: true }],
    tasks,
    results,
  };
  const data = followups(team, now);
  const forest = taskForest(team, data.tasks, now);
  const view = boardView(forest, data);
  return {
    ...view,
    forest,
    filtered: (closed: string[] = []) =>
      treeRows(forest, new Set(closed), view.counts).map((r) => r.task.id),
  };
}

it('ignores empty assignments but keeps due plans, unmet prerequisites and unavailable owners', () => {
  const plan = { status: 'unassigned' as const, assigneeThreadId: null, nextStep: '' };
  const view = snapshot([
    task('release', undefined, plan),
    task('planned', 'release', plan),
    task('due', 'release', { ...plan, deferredUntil: '2025-12-01' }),
    task('waiting', 'release', {
      ...plan,
      dependencies: [{ taskId: 'planned', milestone: 'merged' }],
    }),
    task('lost', 'release', { status: 'assigned', assigneeThreadId: 'removed' }),
  ]);
  expect([...view.issues]).toEqual([
    ['due', 'reviewDue'],
    ['waiting', 'dependencies'],
    ['lost', 'unavailable'],
  ]);
  expect(view.counts.get('release')).toBe(3);
  expect(view.filtered()).toEqual(['release', 'due', 'waiting', 'lost']);
});

it('follows only parent edges for exceptions and keeps every affected ancestor exactly once', () => {
  const view = snapshot([
    task('root'),
    task('one', 'root'),
    task('two', 'one', {
      status: 'blocked',
      waiting: { kind: 'other', reason: 'waiting', target: 'X' },
    }),
    task('child', 'two', { dependencies: [{ taskId: 'elsewhere', milestone: 'merged' }] }),
    task('leaf', 'one'),
    task('elsewhere'),
    task('cancelled', 'root', { status: 'cancelled', assigneeThreadId: null }),
  ]);
  expect(view.filtered()).toEqual(['root', 'one', 'two', 'child']);
  expect(view.counts.get('root')).toBe(2);
  expect(view.filtered(['one'])).toEqual(['root', 'one']);
  expect(view.filtered(['root'])).toEqual(['root']);
  expect(view.groups[0]!.blockers.map((b) => b.reason)).toEqual(['blocked', 'dependencies']);
  expect(treeRows(view.forest, new Set(['two'])).map((r) => r.task.id)).toEqual([
    'root',
    'one',
    'two',
    'leaf',
    'cancelled',
    'elsewhere',
  ]);
});

it('does not surface deferred work early and routes only public questions on the review date', () => {
  const tasks = [
    task('root'),
    ...([undefined, 'leader', 'user'] as const).map((audience) =>
      task(String(audience), 'root', {
        status: 'blocked',
        waiting: { kind: 'user', audience, reason: 'Review?' },
        deferredUntil: '2026-04-10T12:00:00Z',
      }),
    ),
  ];
  const before = snapshot(tasks);
  expect(before.filtered()).toEqual([]);
  expect(before.groups[0]!.questions).toEqual([]);
  expect(before.groups[0]!.group.groups.questions).toEqual([]);
  expect(before.groups[0]!.group.groups.blocked).toEqual([]);
  expect(treeRows(before.forest, new Set())).toHaveLength(4);
  const due = snapshot(tasks, [], Date.UTC(2026, 3, 10, 12));
  expect(due.groups[0]!.questions.map((t) => t.id)).toEqual(['user']);
  expect(due.groups[0]!.blockers.map((b) => b.reason)).toEqual(['awaitLeader', 'awaitLeader']);
  expect(due.filtered()).toEqual(['root', 'undefined', 'leader', 'user']);
});

it('separates read, new and internal work without changing the parent stage', () => {
  const tasks = [
    task('a'),
    task('b', 'a', { status: 'done' }),
    task('c', 'a', { status: 'cancelled' }),
    task('d'),
  ];
  const result = {
    id: 'new',
    taskId: 'b',
    summary: 'text',
    title: 'file',
    source,
    version: 2,
    readVersion: 1,
    history: [],
    audience: 'user' as const,
  };
  const [root, other] = snapshot(tasks, [
    result,
    { ...result, id: 'old', readVersion: 2 },
    { ...result, id: 'note', audience: 'leader' },
    { ...result, id: 'legacy', audience: undefined },
    { ...result, id: 'elsewhere', taskId: 'd' },
  ]).groups;
  expect(root!.fresh).toEqual([]);
  expect(root!.latest?.id).toBe('new');
  expect(root!.seen.map((r) => r.id)).toEqual(['old']);
  expect(other!.fresh.map((r) => r.id)).toEqual(['elsewhere']);
  expect(root!.group.total).toBe(1);
  expect(root!.group.groups.done).toHaveLength(1);
  expect(root!.group.root.status).toBe('in_progress');
});

it('counts closed roots once while keeping active branches, questions and reviews visible', () => {
  const done = { status: 'done' } as const;
  const view = snapshot([
    task('past', undefined, done),
    task('leaf', 'past', done),
    task('cancelled', undefined, { status: 'cancelled' }),
    task('active', undefined, done),
    task('branch', 'active'),
    task('end', 'branch', done),
    task('partial', undefined, { ...done, openChildCount: 1 }),
    task('decision', undefined, done),
    task('question', 'decision', {
      status: 'blocked',
      waiting: { kind: 'user', audience: 'user', reason: 'Publish?' },
    }),
    task('review', undefined, done),
    task('proof', 'review', {
      ...done,
      unmetDependencies: [{ taskId: 'other', milestone: 'published' }],
    }),
  ]);
  const overview = overviewGroups(view, false);
  expect(overview.count).toBe(2);
  expect(overview.groups.map((g) => g.group.root.id)).toEqual([
    'active',
    'partial',
    'decision',
    'review',
  ]);
  expect(view.issues.get('proof')).toBe('needsReview');
  expect(overviewGroups(view, true).groups).toBe(view.groups);
  expect(view.filtered()).toEqual(['decision', 'question', 'review', 'proof']);
});

it('handles deep branches without expanding unrelated roots or losing unavailable work', () => {
  const chain = Array.from({ length: 5000 }, (_, i) =>
    task(String(i), i ? String(i - 1) : undefined),
  );
  const view = snapshot([
    ...chain,
    task('end', '4999', { assigneeThreadId: 'gone' }),
    task('quiet'),
  ]);
  expect(view.filtered()).toHaveLength(5001);
  expect(view.filtered(['1'])).toEqual(['0', '1']);
  expect(view.issues.get('end')).toBe('unavailable');
});

it('keeps a partial subtree together even if its first visible task comes last', () => {
  const view = snapshot([
    task('leaf', 'part', {
      status: 'blocked',
      waiting: { kind: 'other', target: 'review', reason: 'waiting' },
    }),
    task('part', 'missing'),
  ]);
  expect(view.groups).toHaveLength(1);
  expect(view.filtered()).toEqual(['part', 'leaf']);
});
