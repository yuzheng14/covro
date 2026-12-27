import { isUserWaiting } from '../../shared/teams';
import type { Team, TeamTask } from '../../shared/teams';
import { unmetPrerequisites } from '../../shared/team-plan';
import { reviewDate } from './followups';
export function taskRows(tasks: TeamTask[]) {
  const children = new Map<string | undefined, TeamTask[]>();
  for (const task of tasks) {
    const group = children.get(task.parentTaskId) ?? [];
    group.push(task);
    children.set(task.parentTaskId, group);
  }
  const rows: { task: TeamTask; depth: number; children: TeamTask[] }[] = [];
  const seen = new Set<string>();
  // A partial snapshot may omit the parent. Keep every visible task reachable exactly once.
  const ids = new Set(tasks.map((task) => task.id));
  const roots = tasks.filter((task) => !task.parentTaskId || !ids.has(task.parentTaskId));
  for (const root of [...roots, ...tasks]) {
    const stack = [{ task: root, depth: 0 }];
    while (stack.length) {
      const { task, depth } = stack.pop()!;
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      const group = children.get(task.id) ?? [];
      rows.push({ task, depth, children: group });
      for (let i = group.length - 1; i >= 0; i--) stack.push({ task: group[i]!, depth: depth + 1 });
    }
  }
  return rows;
}

type Row = ReturnType<typeof taskRows>[number];
type Entry = { task: TeamTask; result?: Team['results'][number] };
export type Category = TeamTask['status'] | 'waiting' | 'questions' | 'deliveries';
export type TaskGroup = {
  root: TeamTask;
  rows: Row[];
  groups: Record<Category, Entry[]>;
  total: number;
};

function category(task: TeamTask, tasks: Map<string, TeamTask>, deferred: boolean): Category {
  if (task.status === 'done' || task.status === 'cancelled') return task.status;
  if (deferred) return 'waiting';
  if (isUserWaiting(task.waiting)) return 'blocked';
  if (
    task.waiting ||
    task.deferredUntil ||
    task.unmetDependencies?.length ||
    unmetPrerequisites(tasks, task.dependencies ?? []).length
  )
    return 'waiting';
  return task.status;
}

// Prerequisites affect readiness only. A cross-project edge must never
// reparent a task or count it under both releases.
export function taskForest(team: Team, tasks: Map<string, TeamTask>, now = Date.now()) {
  const roots: TaskGroup[] = [];
  const owners = new Map<string, TaskGroup>();
  for (const row of taskRows(team.tasks)) {
    const { task, depth, children } = row;
    if (!depth)
      roots.push({
        root: task,
        rows: [],
        total: 0,
        groups: {
          assigned: [],
          in_progress: [],
          blocked: [],
          waiting: [],
          done: [],
          cancelled: [],
          unassigned: [],
          questions: [],
          deliveries: [],
        },
      });
    const root = roots.at(-1)!;
    root.rows.push(row);
    owners.set(task.id, root);
    const deferred = !!task.deferredUntil && reviewDate(task.deferredUntil).getTime() > now;
    if (!deferred && task.status === 'blocked' && isUserWaiting(task.waiting))
      root.groups.questions.push({ task });
    if (!children.length) {
      root.groups[category(task, tasks, deferred)].push({ task });
      if (task.status !== 'cancelled') root.total++;
    }
  }
  for (const result of team.results) {
    if (result.audience !== 'user') continue;
    const task = tasks.get(result.taskId);
    if (task) owners.get(task.id)?.groups.deliveries.push({ task, result });
  }
  return roots;
}

export function taskLevel(forest: TaskGroup[], id?: string) {
  const rows = new Map(
    forest.flatMap((group) => group.rows.map((row) => [row.task.id, row] as const)),
  );
  const current = id ? rows.get(id) : undefined;
  const parent = current?.task.parentTaskId ? rows.get(current.task.parentTaskId)?.task : undefined;
  const visible = current ? current.children : forest.map((group) => group.root);
  const group = forest.find((group) => group.root.id === current?.task.id);
  return { current, parent, group, visible: visible.map((task) => rows.get(task.id)!) };
}
