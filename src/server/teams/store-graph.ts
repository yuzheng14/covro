import { eq, type SQL } from 'drizzle-orm';
import { AppError } from '../../shared/errors.js';
import type { TeamTaskStatus } from '../../shared/teams.js';
import type { AppTransaction } from '../db/index.js';
import { teamTasks } from '../db/schema.js';

export function terminal(status: TeamTaskStatus) {
  return status === 'done' || status === 'cancelled';
}

function invalidLink(): never {
  throw new AppError('TEAM_INVALID', 'Task links must stay within one team.', 400);
}

function childrenOpen(): never {
  throw new AppError('TEAM_TASK_CHILDREN', 'Resolve open subtasks before closing the parent.', 409);
}

/** Build a wait graph from the transaction snapshot. Include hidden prerequisites, but
 * only expose the readiness of edges that belong to the caller's own visible tasks. */
export function taskGraph(tx: AppTransaction, scope?: SQL) {
  const { id, parentTaskId, status, dependencies, evidence } = teamTasks;
  const rows = tx
    .select({ id, parentTaskId, status, dependencies, evidence })
    .from(teamTasks)
    .where(scope)
    .all();
  const nodes = new Map(rows.map((row) => [row.id, row]));
  const children = new Map<string, string[]>();
  for (const row of rows) {
    if (!row.parentTaskId) continue;
    const list = children.get(row.parentTaskId) ?? [];
    list.push(row.id);
    children.set(row.parentTaskId, list);
  }

  function readiness(taskId: string) {
    const task = nodes.get(taskId) ?? invalidLink();
    const openChildCount = children
      .get(taskId)
      ?.filter((child) => !terminal(nodes.get(child)!.status)).length;
    const unmetDependencies = task.dependencies?.filter((edge) => {
      const upstream = nodes.get(edge.taskId);
      return (
        upstream?.status === 'cancelled' ||
        !upstream?.evidence?.some((item) => item.milestone === edge.milestone)
      );
    });
    return {
      ...(openChildCount ? { openChildCount } : {}),
      ...(unmetDependencies?.length ? { unmetDependencies } : {}),
    };
  }

  // Parent waits for child, dependent waits for prerequisite. Peel leaves
  // iteratively so a long valid chain cannot overflow the call stack.
  function validateLinks() {
    const incoming = new Map(rows.map((row) => [row.id, 0]));
    const edges = new Map<string, string[]>();
    for (const row of rows) {
      if (row.parentTaskId) {
        const parent = nodes.get(row.parentTaskId) ?? invalidLink();
        if (terminal(parent.status) && !terminal(row.status)) childrenOpen();
      }
      const targets = [
        ...(children.get(row.id) ?? []),
        ...(row.dependencies ?? []).map((edge) => edge.taskId),
      ];
      for (const target of targets)
        incoming.set(target, (incoming.get(target) ?? invalidLink()) + 1);
      edges.set(row.id, targets);
    }
    const queue = rows.filter((row) => !incoming.get(row.id)).map((row) => row.id);
    for (const key of queue) {
      for (const target of edges.get(key)!) {
        const count = incoming.get(target)! - 1;
        incoming.set(target, count);
        if (!count) queue.push(target);
      }
    }
    if (queue.length !== rows.length)
      throw new AppError(
        'TEAM_TASK_CYCLE',
        'Task hierarchy and dependencies must be acyclic.',
        409,
      );
  }

  return { readiness, validateLinks };
}

export function validateTask(
  tx: AppTransaction,
  teamId: string,
  taskId: string,
  {
    checkLinks,
    advance,
    deferredUntil,
  }: { checkLinks?: boolean; advance?: boolean; deferredUntil?: string | null },
) {
  if (!checkLinks && !advance) return;
  const graph = taskGraph(tx, eq(teamTasks.teamId, teamId));
  if (checkLinks) graph.validateLinks();
  if (!advance) return;
  if (deferredUntil)
    throw new AppError('TEAM_TASK_DEFERRED', 'Clear the deferral before proceeding.', 409);
  if (graph.readiness(taskId).unmetDependencies)
    throw new AppError('TEAM_TASK_DEPENDENCY', 'Required milestone evidence is missing.', 409);
}
