import type { TeamDependency, TeamTask } from './teams.js';

export function unmetPrerequisites(tasks: ReadonlyMap<string, TeamTask>, edges: TeamDependency[]) {
  return edges.filter(({ taskId, milestone }) => {
    const target = tasks.get(taskId);
    return (
      !target ||
      target.status === 'cancelled' ||
      !target.evidence?.some((item) => item.milestone === milestone)
    );
  });
}

// A parent waits for its children, and each task waits for its prerequisites.
// Validate the proposed replacement, including mixed cycles through a new child.
export function createsTaskCycle(
  tasks: TeamTask[],
  id: string | undefined,
  parentTaskId: string | undefined,
  dependencies: TeamDependency[],
) {
  const waitsFor = new Map<string, string[]>();
  for (const task of tasks) {
    if (task.id !== id) waitsFor.set(task.id, task.dependencies?.map((d) => d.taskId) ?? []);
  }
  const queue = dependencies.map((d) => d.taskId);
  for (const task of tasks) {
    if (task.id === id || !task.parentTaskId) continue;
    if (task.parentTaskId === id) queue.push(task.id);
    else waitsFor.get(task.parentTaskId)?.push(task.id);
  }
  const visited = new Set<string>();
  for (const next of queue) {
    if (next === id || next === parentTaskId) return true;
    if (visited.has(next)) continue;
    visited.add(next);
    for (const target of waitsFor.get(next) ?? []) queue.push(target);
  }
  return parentTaskId !== undefined && parentTaskId === id;
}

export function needsAssigneePickup(task: TeamTask) {
  return !!task.decisionPending || (!!task.dispatch && !task.dispatch.accepted);
}

export function taskPath(tasks: TeamTask[], taskId: string): TeamTask[] {
  const byId = new Map(tasks.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const path: TeamTask[] = [];
  let item = byId.get(taskId);
  while (item && !seen.has(item.id)) {
    path.push(item);
    seen.add(item.id);
    item = item.parentTaskId ? byId.get(item.parentTaskId) : undefined;
  }
  return path.reverse();
}
