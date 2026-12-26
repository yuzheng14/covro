import { and, eq, inArray, sql } from 'drizzle-orm';
import type { TeamActor, TeamMilestone } from '../../shared/teams.js';
import type { AppTransaction } from '../db/index.js';
import { backgroundTasks, teamMembers, teams, teamTasks } from '../db/schema.js';
import { requestDigest } from '../db/operations.js';
import { taskGraph } from './store-graph.js';
import { reviewPolicy } from './review-policy.js';
import { expireMatching, registerJob, reviewing } from './review-tickets.js';
import type { ReviewJob } from './review-store.js';

type Task = typeof teamTasks.$inferSelect;
type Milestones = Pick<Task, 'status' | 'evidence'>;
export function milestoneChange(before: Milestones, after: Milestones) {
  const available = (row: Milestones) =>
    new Set(row.status === 'cancelled' ? [] : row.evidence?.map((e) => e.milestone));
  const old = available(before);
  const next = available(after);
  const added = [...next].filter((m) => !old.has(m));
  const lost = [...old].filter((m) => !next.has(m));
  if (added.length || lost.length) return { added, lost };
}

function actionable(
  task: Pick<
    Task,
    'status' | 'assigneeThreadId' | 'waiting' | 'deferredUntil' | 'dispatch' | 'decisionPending'
  >,
) {
  return (
    task.status === 'assigned' &&
    !!task.assigneeThreadId &&
    !task.waiting &&
    !task.deferredUntil &&
    !task.dispatch &&
    !task.decisionPending
  );
}

function member(tx: AppTransaction, teamId: string, threadId: string) {
  return tx
    .select({ threadId: teamMembers.threadId, projectId: teamMembers.projectId })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.threadId, threadId)))
    .get();
}

// Only a newly evidenced edge can unblock a pre-existing dependent. Editing
// its plan, adding a task or lifting a deferral never synthesizes an event.
export function readyReviews(
  tx: AppTransaction,
  actor: TeamActor,
  teamId: string,
  upstream: string,
  version: number,
  { added, lost }: { added: TeamMilestone[]; lost: TeamMilestone[] },
) {
  const jobs: ReviewJob[] = [];
  const team = tx.select().from(teams).where(eq(teams.id, teamId)).get();
  if (!team?.autoReview || !reviewPolicy(tx, teamId)?.ready) return jobs;
  const leader = member(tx, teamId, team.leaderThreadId);
  const source = actor.kind === 'agent' ? member(tx, teamId, actor.threadId) : leader;
  if (!leader || !source) return jobs;
  const automatic = actor.kind === 'agent' && reviewing(tx, actor.threadId);
  const scope = eq(teamTasks.teamId, teamId);
  const graph = taskGraph(tx, scope);
  const dependents = tx
    .select()
    .from(teamTasks)
    .where(
      and(
        scope,
        eq(teamTasks.status, 'assigned'),
        sql`exists (select 1 from json_each(${teamTasks.dependencies}) edge where json_extract(edge.value, '$.taskId') = ${upstream})`,
      ),
    )
    .all();
  for (const task of dependents) {
    const depends = (milestones: TeamMilestone[]) =>
      task.dependencies?.some((e) => e.taskId === upstream && milestones.includes(e.milestone));
    const fingerprint = requestDigest([teamId, 'ready', task.id]);
    if (depends(lost)) expireMatching(tx, eq(backgroundTasks.fingerprint, fingerprint), 'stale');
    if (
      automatic ||
      !depends(added) ||
      !actionable(task) ||
      graph.readiness(task.id).unmetDependencies
    )
      continue;
    const owner = member(tx, teamId, task.assigneeThreadId!);
    if (!owner) continue;
    const job = registerJob(tx, fingerprint, {
      id: 'review:' + requestDigest([fingerprint, upstream, version]),
      teamId,
      taskId: task.id,
      kind: 'ready',
      version,
      sourceThreadId: source.threadId,
      sourceProjectId: source.projectId,
      leaderThreadId: leader.threadId,
      leaderProjectId: leader.projectId,
      teamVersion: team.version,
      owner,
      itemId: readyKey(task.id),
      itemVersion: task.version,
    });
    if (job) jobs.push(job);
  }
  return jobs;
}

export const readyKey = (taskId: string) => 'ready:' + taskId;

export function currentReady(tx: AppTransaction, job: ReviewJob) {
  const { teamId, taskId, owner } = job;
  if (!owner || !reviewPolicy(tx, teamId)?.ready) return false;
  const team = tx.select().from(teams).where(eq(teams.id, teamId)).get();
  if (
    !team?.autoReview ||
    team.version !== job.teamVersion ||
    team.leaderThreadId !== job.leaderThreadId ||
    member(tx, teamId, owner.threadId)?.projectId !== owner.projectId ||
    member(tx, teamId, job.sourceThreadId)?.projectId !== job.sourceProjectId ||
    member(tx, teamId, job.leaderThreadId)?.projectId !== job.leaderProjectId
  )
    return false;
  const scope = eq(teamTasks.teamId, teamId);
  const task = tx
    .select()
    .from(teamTasks)
    .where(and(scope, eq(teamTasks.id, taskId)))
    .get();
  return (
    !!task &&
    task.version === job.itemVersion &&
    task.assigneeThreadId === owner.threadId &&
    !!task.dependencies?.length &&
    actionable(task) &&
    !taskGraph(
      tx,
      and(scope, inArray(teamTasks.id, [taskId, ...task.dependencies.map((edge) => edge.taskId)])),
    ).readiness(taskId).unmetDependencies
  );
}
