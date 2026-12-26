import { type SQL, and, count, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { isUserWaiting } from '../../shared/teams.js';
import { AppError } from '../../shared/errors.js';
import type {
  Team,
  TeamActor,
  TeamResult,
  TeamTask,
  TeamsSnapshot,
  TeamsStatus,
} from '../../shared/teams.js';
import { activeReview } from './review-store.js';
import { taskGraph } from './store-graph.js';
import type { AppTransaction } from '../db/index.js';
import {
  teamsState,
  teamInbox,
  teams,
  teamMembers,
  teamDecisions,
  teamTasks,
  teamResults,
  teamResultRevisions,
} from '../db/schema.js';

export function state(tx: AppTransaction) {
  const row = tx.select().from(teamsState).get();
  return { enabled: row?.enabled ?? false, version: row?.version ?? 0 };
}

/** The polling path never materializes task bodies or historical revisions. */
export function status(tx: AppTransaction, threadId?: string): TeamsStatus {
  const current = state(tx);
  if (!current.enabled) return { ...current, unreadCount: 0, waitingCount: 0 };
  const all = countFor(tx);
  if (
    !threadId ||
    !tx.select({ id: teams.id }).from(teams).where(eq(teams.leaderThreadId, threadId)).get()
  )
    return { ...current, ...all };
  return { ...current, ...all, inbox: { threadId, ...countFor(tx, threadId) } };
}

function countFor(tx: AppTransaction, threadId?: string) {
  const scope = threadId
    ? inArray(
        teamTasks.teamId,
        tx.select({ id: teams.id }).from(teams).where(eq(teams.leaderThreadId, threadId)),
      )
    : undefined;
  const unreadCount = tx
    .select({ n: count() })
    .from(teamResults)
    .innerJoin(teamTasks, eq(teamTasks.id, teamResults.taskId))
    .innerJoin(
      teamResultRevisions,
      and(
        eq(teamResultRevisions.resultId, teamResults.id),
        eq(teamResultRevisions.version, teamResults.version),
      ),
    )
    .where(
      and(
        scope,
        eq(teamResultRevisions.audience, 'user'),
        gt(teamResults.version, teamResults.readVersion),
      ),
    )
    .get()!.n;
  const waitingCount = tx
    .select({ n: count() })
    .from(teamTasks)
    .where(
      and(
        scope,
        eq(teamTasks.status, 'blocked'),
        sql`json_extract(${teamTasks.waiting}, '$.kind') = 'user'`,
        sql`json_extract(${teamTasks.waiting}, '$.audience') = 'user'`,
      ),
    )
    .get()!.n;
  return { unreadCount, waitingCount };
}

export function disabled(): never {
  throw new AppError('TEAMS_DISABLED', 'Teams is disabled.', 403);
}

export function rosterRows(tx: AppTransaction, visible?: SQL, agent?: string, brief = false) {
  const byId = new Map<string, Team>();
  for (const row of tx
    .select()
    .from(teams)
    .where(visible)
    .orderBy(sql`rowid`)
    .all()) {
    const team: Team = { ...row, members: [], tasks: [], results: [] };
    byId.set(row.id, team);
  }
  if (!byId.size) return byId;
  const roster =
    agent === undefined
      ? undefined
      : or(eq(teams.leaderThreadId, agent), eq(teamMembers.threadId, agent));
  for (const { member } of tx
    .select({ member: teamMembers })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(and(visible, roster))
    .orderBy(sql`${teamMembers}.rowid`)
    .all()) {
    const team = byId.get(member.teamId)!;
    if (!brief && member.role)
      (team.memberRoles ??= []).push({
        threadId: member.threadId,
        role: member.role,
        ...(member.responsibility && { responsibility: member.responsibility }),
      });
    team.members.push({
      threadId: member.threadId,
      projectId: member.projectId,
      title: '',
      available: false,
    });
  }

  return byId;
}

export function snapshot(
  tx: AppTransaction,
  actor: TeamActor,
  leaderThreadId?: string,
): TeamsSnapshot {
  const current = state(tx);
  const view: TeamsSnapshot = { ...current, teams: [], unreadCount: 0, waitingCount: 0 };
  if (!current.enabled) {
    if (actor.kind !== 'user') disabled();
    return view;
  }

  const agent = actor.kind === 'agent' ? actor.threadId : undefined;
  const visible =
    agent === undefined
      ? leaderThreadId
        ? eq(teams.leaderThreadId, leaderThreadId)
        : undefined
      : inArray(
          teams.id,
          tx
            .select({ id: teamMembers.teamId })
            .from(teamMembers)
            .where(eq(teamMembers.threadId, agent)),
        );
  const byId = rosterRows(tx, visible, agent);
  view.teams = [...byId.values()];
  if (!byId.size) return view;
  const assigned =
    agent === undefined
      ? undefined
      : or(eq(teams.leaderThreadId, agent), eq(teamTasks.assigneeThreadId, agent));
  const scope = and(visible, assigned);
  const tasks = new Map<string, TeamTask>();
  const graph = taskGraph(
    tx,
    visible && inArray(teamTasks.teamId, tx.select({ id: teams.id }).from(teams).where(visible)),
  );
  for (const {
    task: {
      teamId,
      parentTaskId,
      deliverable,
      deferredUntil,
      dependencies,
      evidence,
      decisionPending,
      dispatch,
      ...task
    },
  } of tx
    .select({ task: teamTasks })
    .from(teamTasks)
    .innerJoin(teams, eq(teams.id, teamTasks.teamId))
    .where(scope)
    .orderBy(sql`${teamTasks}.rowid`)
    .all()) {
    const item: TeamTask = {
      ...task,
      ...graph.readiness(task.id),
      ...(parentTaskId && { parentTaskId }),
      ...(deliverable && { deliverable }),
      ...(deferredUntil && { deferredUntil }),
      ...(dependencies?.length && { dependencies }),
      ...(evidence?.length && { evidence }),
      ...(decisionPending && { decisionPending }),
      ...(dispatch && { dispatch }),
    };
    tasks.set(task.id, item);
    byId.get(teamId)!.tasks.push(item);
    if (isUserWaiting(task.waiting)) view.waitingCount++;
  }

  for (const { taskId, version, body } of tx
    .select({
      taskId: teamDecisions.taskId,
      version: teamDecisions.version,
      body: teamDecisions.body,
    })
    .from(teamDecisions)
    .innerJoin(teamTasks, eq(teamTasks.id, teamDecisions.taskId))
    .innerJoin(teams, eq(teams.id, teamTasks.teamId))
    .where(scope)
    .orderBy(teamDecisions.version)
    .all()) {
    (tasks.get(taskId)!.decisions ??= []).push({ ...body, version });
  }

  if (!leaderThreadId) {
    const batch = agent && activeReview(tx, agent);
    if (batch) view.reviewItemIds = [];
    // Never fetch internal processing records for the personal brief. Assignees
    // only need their own outstanding requests for additional information.
    const own =
      agent === undefined
        ? undefined
        : or(
            eq(teams.leaderThreadId, agent),
            and(
              sql`json_extract(${teamInbox.body}, '$.source.threadId') = ${agent}`,
              sql`json_extract(${teamInbox.body}, '$.state') = 'needs_info'`,
            ),
          );
    for (const { row, leader, teamId } of tx
      .select({ row: teamInbox, leader: teams.leaderThreadId, teamId: teams.id })
      .from(teamInbox)
      .innerJoin(teamTasks, eq(teamTasks.id, teamInbox.taskId))
      .innerJoin(teams, eq(teams.id, teamTasks.teamId))
      .where(and(scope, own))
      .orderBy(sql`${teamInbox}.rowid`)
      .all()) {
      const { id, version, body, taskId, resultId } = row;
      const ticket = batch && batch.get(id);
      const team = byId.get(teamId)!;
      if (
        ticket &&
        team.autoReview &&
        team.version === ticket.teamVersion &&
        (version === ticket.version || (version === ticket.version + 1 && body.state === 'claimed'))
      )
        view.reviewItemIds!.push(id);
      const history =
        agent === undefined || agent === leader ? body.history : body.history.slice(-1);
      (tasks.get(taskId)!.inbox ??= []).push({
        ...body,
        id,
        version,
        ...(resultId && { resultId }),
        history,
      });
    }
  }
  const results = new Map<string, TeamResult>();
  for (const { teamId, card, revision } of tx
    .select({ teamId: teams.id, card: teamResults, revision: teamResultRevisions })
    .from(teamResults)
    .innerJoin(teamTasks, eq(teamTasks.id, teamResults.taskId))
    .innerJoin(teams, eq(teams.id, teamTasks.teamId))
    .innerJoin(teamResultRevisions, eq(teamResultRevisions.resultId, teamResults.id))
    .where(scope)
    .orderBy(desc(sql`${teamResults}.rowid`), desc(teamResultRevisions.version))
    .all()) {
    const body = { ...revision.body, ...(revision.audience && { audience: revision.audience }) };
    const previous = results.get(card.id);
    if (previous) {
      previous.history.push({ ...body, version: revision.version });
    } else {
      const result: TeamResult = { ...body, ...card, history: [] };
      results.set(card.id, result);
      byId.get(teamId)!.results.push(result);
      if (revision.audience === 'user' && card.readVersion < card.version) view.unreadCount++;
    }
  }
  if (leaderThreadId && agent === undefined) {
    for (const team of view.teams) {
      // Never send an internal revision, including a prior draft of a shared result.
      team.results = team.results.filter((r) => r.audience === 'user');
      const relevant = new Set(team.results.map((r) => r.taskId));
      for (const result of team.results)
        result.history = result.history.filter((v) => v.audience === 'user');
      for (const task of team.tasks) {
        if (!isUserWaiting(task.waiting)) task.waiting = null;
        if (task.decisions?.at(-1)?.audience !== 'user') delete task.decisionPending;
        if (task.decisions) task.decisions = task.decisions.filter((d) => d.audience === 'user');
        if (task.waiting || task.decisionPending) relevant.add(task.id);
      }
      team.tasks = team.tasks.filter((task) => relevant.has(task.id));
    }
  }
  return view;
}
