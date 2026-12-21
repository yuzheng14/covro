import { and, eq, isNull, sql } from 'drizzle-orm';
import type { TeamActor, TeamCommand, TeamReceipt } from '../../shared/teams.js';
import type { AppTransaction } from '../db/index.js';
import { requestDigest } from '../db/operations.js';
import {
  backgroundTasks,
  executionMarkers,
  operations,
  teamMembers,
  teamInbox,
  teamResultRevisions,
  teamResults,
  teams,
  teamsState,
  teamTasks,
} from '../db/schema.js';

export const reviewOperation = 'teams.review';
const queued = 'teams.review.pending';

export interface ReviewEvent {
  teamId: string;
  sourceThreadId: string;
  taskId: string;
  resultId?: string;
  kind: 'question' | 'result' | 'request';
  itemId?: string;
  version: number;
}

export interface ReviewJob extends ReviewEvent {
  itemId: string;
  itemVersion: number;
  id: string;
  leaderThreadId: string;
  teamVersion: number;
  leaderProjectId: string | null;
  sourceProjectId: string | null;
}

function eligible(tx: AppTransaction, event: ReviewEvent, fresh = false) {
  const { teamId, taskId, sourceThreadId, resultId, version } = event;
  if (!tx.select().from(teamsState).get()?.enabled) return;
  const team = tx.select().from(teams).where(eq(teams.id, teamId)).get();
  if (!team?.autoReview || team.leaderThreadId === sourceThreadId) return;
  const member = (id: string) =>
    tx
      .select({ projectId: teamMembers.projectId })
      .from(teamMembers)
      .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.threadId, id)))
      .get();
  const leader = member(team.leaderThreadId);
  const source = member(sourceThreadId);
  if (!leader || !source) return;

  const task = tx
    .select({ waiting: teamTasks.waiting, version: teamTasks.version, status: teamTasks.status })
    .from(teamTasks)
    .where(
      and(
        eq(teamTasks.id, taskId),
        eq(teamTasks.teamId, teamId),
        eq(teamTasks.assigneeThreadId, sourceThreadId),
      ),
    )
    .get();
  if (!task || task.status === 'cancelled') return;
  const item = tx
    .select()
    .from(teamInbox)
    .where(
      and(
        eq(teamInbox.taskId, taskId),
        event.itemId
          ? eq(teamInbox.id, event.itemId)
          : resultId
            ? eq(teamInbox.resultId, resultId)
            : sql`json_extract(${teamInbox.body}, '$.current') = 1`,
      ),
    )
    .get();
  if (!item || item.body.state !== 'pending' || item.body.source.threadId !== sourceThreadId)
    return;
  if (event.kind === 'request') {
    if (item.version !== version || item.resultId) return;
  } else if (event.kind === 'result') {
    if (
      !resultId ||
      !tx
        .select({ id: teamResults.id })
        .from(teamResults)
        .innerJoin(
          teamResultRevisions,
          and(
            eq(teamResultRevisions.resultId, teamResults.id),
            eq(teamResultRevisions.version, teamResults.version),
          ),
        )
        .where(
          and(
            eq(teamResults.id, resultId),
            eq(teamResults.taskId, taskId),
            eq(teamResults.version, version),
            eq(teamResultRevisions.audience, 'leader'),
            sql`json_extract(${teamResultRevisions.body}, '$.source.threadId') = ${sourceThreadId}`,
          ),
        )
        .get()
    )
      return;
  } else if (
    (fresh ? task.version !== version : task.version < version) ||
    task.waiting?.kind !== 'user' ||
    task.waiting.audience !== 'leader' ||
    task.waiting.source?.threadId !== sourceThreadId
  )
    return;
  return {
    itemId: item.id,
    itemVersion: item.version,
    leaderThreadId: team.leaderThreadId,
    teamVersion: team.version,
    leaderProjectId: leader.projectId,
    sourceProjectId: source.projectId,
  };
}

/** Only call for a fresh, authorized member mutation, in the mutation's transaction.
 * An event is never synthesized from a list, a restored DB or a replayed receipt. */
export function registerTeamReview(tx: AppTransaction, event: ReviewEvent): ReviewJob | undefined {
  const { teamId, taskId, sourceThreadId, kind, resultId, version } = event;
  if (
    !Number.isSafeInteger(version) ||
    version < 1 ||
    (kind === 'request'
      ? !event.itemId || !!resultId
      : kind === 'question'
        ? resultId !== undefined
        : kind !== 'result' || !resultId)
  )
    return;
  const target = eligible(tx, event, true);
  if (!target) return;
  // A leader can be a member elsewhere. Do not let an automated turn ping another leader.
  if (
    tx
      .select({ id: executionMarkers.operationId })
      .from(executionMarkers)
      .innerJoin(operations, eq(operations.clientOperationId, executionMarkers.operationId))
      .where(
        and(
          eq(executionMarkers.threadId, event.sourceThreadId),
          isNull(executionMarkers.endedAt),
          eq(operations.kind, reviewOperation),
        ),
      )
      .get()
  )
    return;
  const fingerprint = requestDigest([
    teamId,
    kind,
    kind === 'request' ? event.itemId : (resultId ?? taskId),
  ]);
  const id = 'review:' + requestDigest([fingerprint, event.version]);
  const job = { teamId, taskId, sourceThreadId, kind, resultId, version, ...target, id };
  const saved = tx
    .insert(backgroundTasks)
    .values({ id, kind: queued, fingerprint, snapshot: job })
    .onConflictDoNothing()
    .run();
  if (saved.changes) return job;
}

export function reviewMutation(
  tx: AppTransaction,
  actor: TeamActor,
  command: TeamCommand,
  receipt: Omit<TeamReceipt, 'requestKey' | 'replayed' | 'type'>,
  questionChanged: boolean,
  existingQuestion = false,
) {
  if (command.type === 'setEnabled' && !command.enabled) {
    expireReviews(tx);
    return;
  }
  if (questionChanged || command.type === 'decideTask' || command.type === 'setWaitingAudience') {
    // A later return to the same audience must never revive an old question.
    const fingerprint = requestDigest([receipt.teamId, 'question', receipt.taskId]);
    tx.update(backgroundTasks)
      .set({ kind: reviewOperation, snapshot: null })
      .where(and(eq(backgroundTasks.kind, queued), eq(backgroundTasks.fingerprint, fingerprint)))
      .run();
  }
  if (actor.kind !== 'agent' || !receipt.teamId || !receipt.taskId) return;
  const source = {
    teamId: receipt.teamId,
    sourceThreadId: actor.threadId,
    taskId: receipt.taskId,
    version: receipt.version,
  };
  if (command.type === 'submitRequest' && receipt.itemId)
    return registerTeamReview(tx, { ...source, kind: 'request', itemId: receipt.itemId });
  if (command.type === 'publishResult' && receipt.resultId)
    return registerTeamReview(tx, { ...source, kind: 'result', resultId: receipt.resultId });
  if (
    !existingQuestion &&
    command.type === 'updateTask' &&
    questionChanged &&
    command.waiting?.kind === 'user'
  )
    return registerTeamReview(tx, { ...source, kind: 'question' });
}

export function expireReviews(tx: AppTransaction) {
  return tx
    .update(backgroundTasks)
    .set({ kind: reviewOperation, snapshot: null })
    .where(eq(backgroundTasks.kind, queued))
    .run().changes;
}

export function currentReview(tx: AppTransaction, job: ReviewJob) {
  if (
    !tx
      .select({ id: backgroundTasks.id })
      .from(backgroundTasks)
      .where(and(eq(backgroundTasks.id, job.id), eq(backgroundTasks.kind, queued)))
      .get()
  )
    return false;
  const now = eligible(tx, job);
  return (
    now?.teamVersion === job.teamVersion &&
    now.itemVersion === job.itemVersion &&
    now.leaderThreadId === job.leaderThreadId &&
    now.sourceProjectId === job.sourceProjectId &&
    now.leaderProjectId === job.leaderProjectId
  );
}

/** Compare-and-set each identity in the same transaction as the execution marker.
 * Tombstones survive opt-out, restart, failed sends and missing acknowledgments. */
export function settleReview(tx: AppTransaction, job: ReviewJob, operationId?: string) {
  const snapshot = operationId
    ? {
        id: job.id,
        operationId,
        itemId: job.itemId,
        itemVersion: job.itemVersion,
        teamVersion: job.teamVersion,
      }
    : null;
  return (
    tx
      .update(backgroundTasks)
      .set({ kind: reviewOperation, snapshot })
      .where(and(eq(backgroundTasks.id, job.id), eq(backgroundTasks.kind, queued)))
      .run().changes === 1
  );
}

/** During an automatic turn, restrict the inbox to the exact revisions reserved
 * for this turn. Startup and manual review never infer work from old tickets. */
export function activeReview(tx: AppTransaction, threadId: string) {
  const operation = tx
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
  if (!operation) return;
  const batch = tx
    .select({
      id: sql<string>`json_extract(${backgroundTasks.snapshot}, '$.itemId')`,
      version: sql<number>`json_extract(${backgroundTasks.snapshot}, '$.itemVersion')`,
      teamVersion: sql<number>`json_extract(${backgroundTasks.snapshot}, '$.teamVersion')`,
    })
    .from(backgroundTasks)
    .where(
      and(
        eq(backgroundTasks.kind, reviewOperation),
        sql`json_extract(${backgroundTasks.snapshot}, '$.operationId') = ${operation.id}`,
      ),
    )
    .all();
  return new Map(batch.map((row) => [row.id, row]));
}
