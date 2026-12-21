import { expect, it } from 'vitest';
import type { Team, TeamTask } from '../../src/shared/teams';
import { taskPath } from '../../src/shared/team-plan';
import { taskForest, taskLevel } from '../../src/web/teams/task-tree';

const source = { threadId: 'owner', projectId: 'docs' };
function task(id: string, parentTaskId?: string): TeamTask {
  return {
    id,
    title: id,
    parentTaskId,
    version: 1,
    source,
    status: 'assigned',
    assigneeThreadId: 'owner',
    nextStep: '',
    waiting: null,
  };
}
function forest(tasks: TeamTask[], results: Team['results'] = []) {
  return taskForest(
    { id: 'x', name: 'x', leaderThreadId: 'owner', version: 1, members: [], tasks, results },
    new Map(tasks.map((t) => [t.id, t])),
  );
}
it('counts leaf work once, excludes cancellations and separates user-facing results from handoffs', () => {
  const tasks: TeamTask[] = [
    task('31'),
    task('32'),
    task('form', '31'),
    { ...task('select', 'form'), status: 'done' },
    { ...task('footer', 'form'), status: 'cancelled' },
    task('issue', '32'),
    { ...task('help', 'issue'), dependencies: [{ taskId: 'select', milestone: 'published' }] },
    { ...task('mobile', 'issue'), status: 'in_progress' },
    { ...task('tests', 'issue'), status: 'unassigned', assigneeThreadId: null },
    { ...task('review', 'issue'), deferredUntil: '2030-01-01' },
    {
      ...task('input', 'issue'),
      status: 'blocked',
      waiting: { kind: 'user', audience: 'user', reason: 'Which?' },
    },
  ];
  const result = {
    id: 'r',
    taskId: 'select',
    title: 'Guide',
    summary: 'OK',
    source,
    version: 2,
    readVersion: 0,
    history: [],
  };
  const [a, b] = forest(tasks, [
    { ...result, audience: 'user' },
    { ...result, id: 'old' },
    { ...result, id: 'private', audience: 'leader' },
  ]);
  expect(a!.total).toBe(1);
  expect(a!.groups.done).toHaveLength(1);
  expect(a!.groups.cancelled).toHaveLength(1);
  expect(a!.groups.deliveries).toHaveLength(1);
  expect(b!.total).toBe(5);
  expect(b!.groups.waiting).toHaveLength(2);
  expect(b!.groups.questions).toHaveLength(1);
  expect(b!.groups.blocked).toHaveLength(1);
  expect(b!.groups.unassigned).toHaveLength(1);
  expect(b!.groups.in_progress).toHaveLength(1);
  expect(b!.groups.assigned).toHaveLength(0);
});
it('finds deep paths iteratively and never exposes a descendant of a closed branch', () => {
  const tasks = Array.from({ length: 5000 }, (_, i) =>
    task(String(i), i ? String(i - 1) : undefined),
  );
  const [root] = forest(tasks);
  expect(taskPath(tasks, '4999')).toEqual(tasks);
  expect(taskPath(tasks, 'missing')).toEqual([]);
  expect(taskLevel([root!]).visible.map((r) => r.task.id)).toEqual(['0']);
  const branch = taskLevel([root!], '4998');
  expect(branch.parent?.id).toBe('4997');
  expect(branch.visible.map((r) => r.task.id)).toEqual(['4999']);
  expect(taskLevel([root!], '4999').visible).toHaveLength(0);
  expect(taskLevel([root!], 'removed').visible.map((r) => r.task.id)).toEqual(['0']);
});

it('keeps internal and legacy questions out of the user count until forwarded', () => {
  const items: TeamTask[] = [task('root')];
  for (const audience of [undefined, 'leader', 'user'] as const) {
    items.push({
      ...task(String(audience), 'root'),
      status: 'blocked',
      waiting: { kind: 'user', reason: 'Review?', audience },
    });
  }
  const { groups } = forest(items)[0]!;
  expect(groups.questions.map(({ task }) => task.id)).toEqual(['user']);
  expect(groups.waiting.map(({ task }) => task.id)).toEqual(['undefined', 'leader']);
  expect(groups.blocked.map(({ task }) => task.id)).toEqual(['user']);
});
