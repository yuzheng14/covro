import type { TeamTask } from '../../shared/teams';
import type { Followup, followups } from './followups';
import type { TaskGroup } from './task-tree';

function issue(row: Followup) {
  const { task, active, missing, internal, review, deferred, ownerAvailable } = row;
  if (!active) return review ? 'needsReview' : undefined;
  if (deferred && !row.due) return;
  if (internal) return 'awaitLeader';
  if (task.status === 'blocked' && task.waiting?.kind === 'user') return 'questions';
  if (task.status === 'blocked' || task.waiting) return 'blocked';
  if (missing.length) return 'dependencies';
  if (task.dispatch && !task.dispatch.accepted) {
    if (task.dispatch.status === 'failed') return 'deliveryFailed';
    if (task.dispatch.status === 'unknown') return 'unknown';
  }
  if (row.due) return 'reviewDue';
  if (!ownerAvailable) return task.assigneeThreadId ? 'unavailable' : 'unassigned';
}

export type Issue = NonNullable<ReturnType<typeof issue>>;

// Fold each subtree into its parent in reverse preorder. No recursion or
// per-leaf walk to the root, including on unusually deep plans.
export function boardView(forest: TaskGroup[], data: ReturnType<typeof followups>) {
  const issues = new Map<string, Issue>();
  const missing = new Map<string, Followup['missing'][number]>();
  for (const row of data.rows) {
    const reason = issue(row);
    if (reason) issues.set(row.task.id, reason);
    if (row.missing[0]) missing.set(row.task.id, row.missing[0]);
  }
  const counts = new Map<string, number>();
  const unread = new Set<string>();
  const groups = forest.map((group) => {
    const questions: TeamTask[] = [];
    const blockers: { task: TeamTask; reason: Issue }[] = [];
    for (const { task, depth } of group.rows.toReversed()) {
      const reason = issues.get(task.id);
      if (reason === 'questions') questions.push(task);
      else if (reason) blockers.push({ task, reason });
      const count = (counts.get(task.id) ?? 0) + Number(!!reason);
      if (!count) continue;
      counts.set(task.id, count);
      if (depth && task.parentTaskId)
        counts.set(task.parentTaskId, (counts.get(task.parentTaskId) ?? 0) + count);
    }
    const results = group.groups.deliveries.flatMap(({ result }) => result ?? []);
    const fresh = results.filter((r) => r.version > r.readVersion);
    const seen = results.filter((r) => r.version <= r.readVersion);
    for (const r of fresh) unread.add(r.taskId);
    const priority = questions.length ? 0 : fresh.length ? 1 : 2;
    return {
      group,
      questions: questions.reverse(),
      blockers: blockers
        .reverse()
        .sort((a, b) => Number(b.reason === 'blocked') - Number(a.reason === 'blocked')),
      fresh,
      seen,
      priority,
    };
  });
  return { groups, counts, issues, unread, missing, tasks: data.tasks };
}

export type BoardView = ReturnType<typeof boardView>;

export function treeRows(
  forest: TaskGroup[],
  collapsed: Set<string>,
  filter?: Map<string, number>,
) {
  const visible = [];
  const path: TeamTask[] = [];
  let hiddenBelow = Infinity;
  for (const group of forest) {
    for (const row of group.rows) {
      const { depth, task, children } = row;
      if (depth > hiddenBelow || (filter && !filter.has(task.id))) continue;
      hiddenBelow = collapsed.has(task.id) ? depth : Infinity;
      const branch = children.some((child) => !filter || filter.has(child.id));
      visible.push({ ...row, branch, parent: path[depth - 1] });
      path[depth] = task;
    }
  }
  return visible;
}
