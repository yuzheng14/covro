import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { AppError } from '../../shared/errors.js';
import type { TeamDispatch, TeamDispatchCommand, TeamDispatchOutcome } from '../../shared/teams.js';
import type { AppTransaction } from '../db/index.js';
import { teamTasks, teamDecisions } from '../db/schema.js';
import { type dispatchTarget, invalid, match } from './store-commands.js';
import { validateTask } from './store-graph.js';

export type DispatchAction = 'read' | 'reserve' | { outcome: TeamDispatchOutcome };
const outcomeSchema = z.strictObject({
  status: z.enum(['pending', 'queued', 'delivered', 'failed', 'unknown']),
  turnId: z
    .string()
    .trim()
    .min(1)
    .max(256)
    .refine((id) => !id.includes('\0'))
    .optional(),
});

function conflict(): never {
  throw new AppError(
    'TEAM_DISPATCH_CONFLICT',
    'This dispatch is unavailable or has been superseded.',
    409,
  );
}

/** Prior receipts bind the original request to an opaque operation. Always return
 * current acceptance and task version so the gateway can fence asynchronous I/O. */
export function dispatchTask(
  tx: AppTransaction,
  command: TeamDispatchCommand,
  task: ReturnType<typeof dispatchTarget>,
  action: DispatchAction,
  previous: TeamDispatch | undefined,
) {
  const { teamId, taskId } = command;
  const { assigneeThreadId, dispatch } = task;
  let next: TeamDispatch;
  if (!previous) {
    if (action === 'read') return;
    if (action !== 'reserve') conflict();
    match(command.expectedVersion, task.version);
    if (
      task.status !== 'assigned' ||
      (dispatch && (dispatch.status !== 'failed' || dispatch.accepted))
    )
      conflict();
    validateTask(tx, teamId, taskId, { advance: true, deferredUntil: task.deferredUntil });
    next = { operationId: randomUUID(), assigneeThreadId, status: 'pending', accepted: false };
    if (task.decisionPending)
      next.decisionVersion =
        tx
          .select({ version: teamDecisions.version })
          .from(teamDecisions)
          .where(eq(teamDecisions.taskId, taskId))
          .orderBy(desc(teamDecisions.version))
          .get()?.version ?? invalid();
  } else {
    if (
      !dispatch ||
      dispatch.operationId !== previous.operationId ||
      dispatch.assigneeThreadId !== assigneeThreadId
    )
      conflict();
    const replay = {
      receipt: { teamId, taskId, dispatch, version: task.version },
      changed: false,
      replayed: true,
    };
    if (typeof action === 'string') return replay;
    const parsed = outcomeSchema.safeParse(action.outcome);
    if (!parsed.success) invalid();
    const { status, turnId } = parsed.data;
    if (turnId && dispatch.turnId && dispatch.turnId !== turnId) conflict();
    // Late callbacks cannot downgrade terminal outcomes or make an uncertain submission retryable.
    if (
      dispatch.status === 'delivered' ||
      dispatch.status === 'failed' ||
      (dispatch.status !== 'pending' && (status === 'pending' || status === 'failed')) ||
      (dispatch.status === status && (!turnId || dispatch.turnId === turnId))
    )
      return replay;
    next = { ...dispatch, status, ...(turnId && { turnId }) };
  }
  const version = task.version + 1;
  tx.update(teamTasks).set({ version, dispatch: next }).where(eq(teamTasks.id, taskId)).run();
  return { receipt: { teamId, taskId, version, dispatch: next }, changed: true, replayed: false };
}
