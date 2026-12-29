import { and, eq, sql } from 'drizzle-orm';
import type { ReviewSkip } from '../../shared/team-reviews.js';
import type { TeamActor, TeamCommand, TeamReceipt, TeamsSnapshot } from '../../shared/teams.js';
import type { AppTransaction } from '../db/index.js';
import { requestDigest } from '../db/operations.js';
import {
  backgroundTasks,
  teamMembers,
  teamInbox,
  teamResultRevisions,
  teamResults,
  teams,
  teamsState,
  teamTasks,
} from '../db/schema.js';

import { queued, reviewOperation } from './review-policy.js';
import { currentReady, readyKey } from './review-ready.js';
import { expireMatching, registerJob, reviewing } from './review-tickets.js';
export { settleReview } from './review-tickets.js';
export { reviewOperation } from './review-policy.js';

export interface ReviewEvent {
  teamId: string;
  sourceThreadId: string;
  taskId: string;
  resultId?: string;
  kind: 'question' | 'result' | 'request' | 'ready';
  itemId?: string;
  version: number;
}

export interface ReviewJob extends ReviewEvent {
  itemId: string;
  itemVersion: number;
  skipReason?: ReviewSkip;
  owner?: { threadId: string; projectId: string | null };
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
  if (reviewing(tx, sourceThreadId)) return;
  const fingerprint = requestDigest([
    teamId,
    kind,
    kind === 'request' ? event.itemId : (resultId ?? taskId),
  ]);
  const id = 'review:' + requestDigest([fingerprint, event.version]);
  const job = { teamId, taskId, sourceThreadId, kind, resultId, version, ...target, id };
  return registerJob(tx, fingerprint, job);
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
    expireMatching(tx, undefined, 'disabled');
    // A running tool-only turn can outlive opt-out. Invalidate its batch proof,
    // preserving historical usage and receipt attribution.
    tx.update(backgroundTasks)
      .set({ snapshot: sql`json_remove(${backgroundTasks.snapshot}, '$.itemId')` })
      .where(
        and(
          eq(backgroundTasks.kind, reviewOperation),
          sql`json_extract(${backgroundTasks.snapshot}, '$.itemId') is not null`,
        ),
      )
      .run();
    return;
  }
  if (command.type === 'updateTeam' || command.type === 'changeMember') {
    expireMatching(
      tx,
      sql`json_extract(${backgroundTasks.snapshot}, '$.teamId') = ${command.teamId}`,
      command.type === 'changeMember'
        ? 'stale'
        : command.autoReview === false
          ? 'disabled'
          : command.reviewPolicy?.paused
            ? 'paused'
            : 'stale',
    );
    return;
  }
  if (questionChanged || command.type === 'decideTask' || command.type === 'setWaitingAudience') {
    // A later return to the same audience must never revive an old question.
    const fingerprint = requestDigest([receipt.teamId, 'question', receipt.taskId]);
    expireMatching(tx, eq(backgroundTasks.fingerprint, fingerprint), 'stale');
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
  return expireMatching(tx, undefined, 'reset');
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
  if (job.kind === 'ready')
    return !!tx.select().from(teamsState).get()?.enabled && currentReady(tx, job);
  const now = eligible(tx, job);
  return (
    now?.teamVersion === job.teamVersion &&
    now.itemVersion === job.itemVersion &&
    now.leaderThreadId === job.leaderThreadId &&
    now.sourceProjectId === job.sourceProjectId &&
    now.leaderProjectId === job.leaderProjectId
  );
}

/** During an automatic turn, restrict the inbox to the exact revisions reserved
 * for this turn. Startup and manual review never infer work from old tickets. */
export function activeReview(tx: AppTransaction, threadId: string) {
  const operation = reviewing(tx, threadId);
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
        sql`json_extract(${backgroundTasks.snapshot}, '$.itemId') is not null`,
        sql`json_extract(${backgroundTasks.snapshot}, '$.operationId') = ${operation.id}`,
      ),
    )
    .all();
  return new Map(batch.map((row) => [row.id, row]));
}

// Applied only to the tasks already visible on this leader's current page.
export function markReadyTasks(
  view: TeamsSnapshot,
  agent: string,
  batch: NonNullable<ReturnType<typeof activeReview>>,
) {
  for (const team of view.teams) {
    if (team.leaderThreadId !== agent || !team.autoReview) continue;
    for (const task of team.tasks) {
      const ticket = batch.get(readyKey(task.id));
      if (
        ticket &&
        ticket.teamVersion === team.version &&
        ticket.version === task.version &&
        !task.unmetDependencies?.length
      )
        (view.reviewReadyTaskIds ??= []).push(task.id);
    }
  }
}
