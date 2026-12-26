import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Team } from '../../shared/teams.js';
import { keys } from './page-rows.js';
import { AppError } from '../../shared/errors.js';
import {
  defaultReviewPolicy,
  type ReviewPolicy,
  type ReviewRecord,
  type ReviewReport,
  type ReviewSkip,
} from '../../shared/team-reviews.js';
import type { AppTransaction } from '../db/index.js';
import { backgroundTasks, operations, teams, teamTasks } from '../db/schema.js';

export const reviewOperation = 'teams.review';
export const queued = 'teams.review.pending';
const policyKey = (id: string) => 'teams.review.policy:' + id;

export function reviewPolicy(tx: AppTransaction, teamId: string): ReviewPolicy | undefined {
  const row = tx
    .select({ snapshot: backgroundTasks.snapshot })
    .from(backgroundTasks)
    .where(eq(backgroundTasks.id, policyKey(teamId)))
    .get();
  return (row?.snapshot as { policy: ReviewPolicy; id: string } | undefined)?.policy;
}

// Called only for the browser's full board and overview. Do not decorate
// shared roster rows, which are also used by briefs and managed sessions.
export function loadReviewPolicies(tx: AppTransaction, list: Team[]) {
  if (!list.length) return;
  const byKey = new Map(list.map((t) => [policyKey(t.id), t]));
  const rows = tx
    .select({ id: backgroundTasks.id, snapshot: backgroundTasks.snapshot })
    .from(backgroundTasks)
    .where(inArray(backgroundTasks.id, keys(byKey.keys())))
    .all();
  for (const row of rows)
    byKey.get(row.id)!.reviewPolicy = (row.snapshot as { id: string; policy: ReviewPolicy }).policy;
}

export function savePolicy(tx: AppTransaction, teamId: string, policy: ReviewPolicy) {
  const id = policyKey(teamId);
  const snapshot = { id, policy };
  tx.insert(backgroundTasks)
    .values({ id, kind: 'teams.review.policy', fingerprint: teamId, snapshot })
    .onConflictDoUpdate({ target: backgroundTasks.id, set: { snapshot } })
    .run();
}

const day = 86_400_000;
const data = backgroundTasks.snapshot;
const selectedTeam = (teamId: string) => sql`json_extract(${data}, '$.teamId') = ${teamId}`;
const operation = sql<string>`json_extract(${data}, '$.operationId')`;
const timestamp = sql<number>`json_extract(${data}, '$.at')`;

// A reservation, including an uncertain send, costs one slot per team and UTC day.
// The durable ticket is the debit. The writer lock covers the final check and CAS.
function usage(tx: AppTransaction, teamId: string, now: number, except?: string) {
  const start = Math.floor(now / day) * day;
  return tx
    .select({ used: sql<number>`count(distinct ${operation})` })
    .from(backgroundTasks)
    .where(
      and(
        eq(backgroundTasks.kind, reviewOperation),
        selectedTeam(teamId),
        sql`${timestamp} >= ${start} and ${timestamp} < ${start + day}`,
        except ? sql`${operation} <> ${except}` : undefined,
      ),
    )
    .get()!.used;
}

export function reviewBlock(
  tx: AppTransaction,
  teamId: string,
  now: number,
  operationId?: string,
): ReviewSkip | undefined {
  const policy = reviewPolicy(tx, teamId);
  if (policy?.paused) return 'paused';
  if (policy?.limit && usage(tx, teamId, now, operationId) >= policy.limit) return 'limit';
}

// No job payloads, member messages, source identities or operation errors leave this boundary.
export function reviewReport(tx: AppTransaction, teamId: string, history: boolean): ReviewReport {
  if (!tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId)).get())
    throw new AppError('TEAM_NOT_FOUND', 'Teams record not found.', 404);
  const now = Date.now();
  const { limit } = reviewPolicy(tx, teamId) ?? defaultReviewPolicy;
  const used = usage(tx, teamId, now);
  const report: ReviewReport = {
    used,
    remaining: limit === null ? null : Math.max(0, limit - used),
    resetsAt: (Math.floor(now / day) + 1) * day,
  };
  if (!history) return report;
  report.recent = tx
    .select({
      taskId: teamTasks.id,
      title: teamTasks.title,
      at: timestamp,
      trigger: sql<
        ReviewRecord['trigger']
      >`case when json_extract(${data}, '$.kind') = 'ready' then 'ready' else 'inbox' end`,
      reason: sql<ReviewSkip | null>`json_extract(${data}, '$.reason')`,
      state: operations.state,
    })
    .from(backgroundTasks)
    .innerJoin(
      teamTasks,
      and(eq(teamTasks.teamId, teamId), sql`${teamTasks.id} = json_extract(${data}, '$.taskId')`),
    )
    .leftJoin(
      operations,
      and(eq(operations.clientOperationId, operation), eq(operations.kind, reviewOperation)),
    )
    .where(
      and(
        inArray(backgroundTasks.kind, [queued, reviewOperation]),
        selectedTeam(teamId),
        sql`${timestamp} is not null`,
      ),
    )
    .orderBy(desc(timestamp), sql`${backgroundTasks}.rowid desc`)
    .limit(20)
    .all()
    .map(({ state, reason, ...item }) => ({
      ...item,
      ...(reason && { reason }),
      status: reason
        ? 'skipped'
        : !state
          ? 'waiting'
          : state === 'accepted'
            ? 'dispatching'
            : state,
    }));
  return report;
}
