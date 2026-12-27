import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { ReviewSkip } from '../../shared/team-reviews.js';
import type { AppTransaction } from '../db/index.js';
import { backgroundTasks, executionMarkers, operations } from '../db/schema.js';
import { queued, reviewBlock, reviewOperation } from './review-policy.js';
import type { ReviewJob } from './review-store.js';

export function reviewing(tx: AppTransaction, threadId: string) {
  return tx
    .select({ id: executionMarkers.operationId })
    .from(executionMarkers)
    .innerJoin(operations, eq(operations.clientOperationId, executionMarkers.operationId))
    .where(
      and(
        eq(executionMarkers.threadId, threadId),
        isNull(executionMarkers.endedAt),
        eq(operations.kind, reviewOperation),
      ),
    )
    .get();
}

export function registerJob(tx: AppTransaction, fingerprint: string, job: ReviewJob) {
  const at = Date.now();
  const reason = reviewBlock(tx, job.teamId, at);
  const snapshot = reason ? skipped(job, at, reason) : { ...job, at };
  const saved = tx
    .insert(backgroundTasks)
    .values({ id: job.id, kind: reason ? reviewOperation : queued, fingerprint, snapshot })
    .onConflictDoNothing()
    .run();
  if (saved.changes) return reason ? { ...job, skipReason: reason } : job;
}

function skipped({ id, taskId, teamId, kind }: ReviewJob, at: number, reason: ReviewSkip) {
  return { id, taskId, teamId, kind, at, reason };
}

export function expireMatching(tx: AppTransaction, scope: SQL | undefined, reason: ReviewSkip) {
  const data = backgroundTasks.snapshot;
  // Strip all membership and source proofs, including those in pre-upgrade jobs.
  return tx
    .update(backgroundTasks)
    .set({
      kind: reviewOperation,
      snapshot: sql`json_object('id', ${backgroundTasks.id},'teamId', json_extract(${data}, '$.teamId'),
      'kind',json_extract(${data}, '$.kind'),'taskId',json_extract(${data}, '$.taskId'),'at',${Date.now()},'reason',${reason})`,
    })
    .where(and(eq(backgroundTasks.kind, queued), scope))
    .run().changes;
}

/** Debit in the same transaction as the execution marker. Unclaimed tickets
 * become durable, non-replayable tombstones even if the send was interrupted. */
export function settleReview(
  tx: AppTransaction,
  job: ReviewJob,
  operationId?: string,
  reason: ReviewSkip = 'stale',
  at = Date.now(),
) {
  const block = operationId && reviewBlock(tx, job.teamId, at, operationId);
  const { id, teamId, taskId, kind, itemId, itemVersion, teamVersion } = job;
  const snapshot =
    operationId && !block
      ? { id, teamId, taskId, kind, at, operationId, itemId, itemVersion, teamVersion }
      : skipped(job, at, block || reason);
  const result = tx
    .update(backgroundTasks)
    .set({ kind: reviewOperation, snapshot })
    .where(and(eq(backgroundTasks.id, id), eq(backgroundTasks.kind, queued)))
    .run();
  return result.changes === 1 && !block;
}
