import { and, count, desc, eq, gt, inArray, or, sql } from 'drizzle-orm';
import { AppError } from '../../shared/errors.js';
import type {
  Team,
  TeamActor,
  TeamResult,
  TeamsSnapshot,
  TeamsStatus,
} from '../../shared/teams.js';
import type { AppTransaction } from '../db/index.js';
import {
  teamsState,
  teams,
  teamMembers,
  teamTasks,
  teamResults,
  teamResultRevisions,
} from '../db/schema.js';

export function state(tx: AppTransaction) {
  const row = tx.select().from(teamsState).get();
  return { enabled: row?.enabled ?? false, version: row?.version ?? 0 };
}

/** The polling path never materializes task bodies or historical revisions. */
export function status(tx: AppTransaction): TeamsStatus {
  const current = state(tx);
  if (!current.enabled) return { ...current, unreadCount: 0, waitingCount: 0 };
  const unreadCount = tx
    .select({ n: count() })
    .from(teamResults)
    .where(gt(teamResults.version, teamResults.readVersion))
    .get()!.n;
  const waitingCount = tx
    .select({ n: count() })
    .from(teamTasks)
    .where(
      and(
        eq(teamTasks.status, 'blocked'),
        sql`json_extract(${teamTasks.waiting}, '$.kind') = 'user'`,
      ),
    )
    .get()!.n;
  return { ...current, unreadCount, waitingCount };
}

export function disabled(): never {
  throw new AppError('TEAMS_DISABLED', 'Teams is disabled.', 403);
}

export function snapshot(tx: AppTransaction, actor: TeamActor): TeamsSnapshot {
  const current = state(tx);
  const view: TeamsSnapshot = { ...current, teams: [], unreadCount: 0, waitingCount: 0 };
  if (!current.enabled) {
    if (actor.kind !== 'user') disabled();
    return view;
  }

  const agent = actor.kind === 'agent' ? actor.threadId : undefined;
  const visible =
    agent === undefined
      ? undefined
      : inArray(
          teams.id,
          tx
            .select({ id: teamMembers.teamId })
            .from(teamMembers)
            .where(eq(teamMembers.threadId, agent)),
        );
  const byId = new Map<string, Team>();
  for (const row of tx
    .select()
    .from(teams)
    .where(visible)
    .orderBy(sql`rowid`)
    .all()) {
    const team: Team = { ...row, members: [], tasks: [], results: [] };
    byId.set(row.id, team);
    view.teams.push(team);
  }
  if (!byId.size) return view;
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
    byId.get(member.teamId)!.members.push({
      threadId: member.threadId,
      projectId: member.projectId,
      title: '',
      available: false,
    });
  }

  const assigned =
    agent === undefined
      ? undefined
      : or(eq(teams.leaderThreadId, agent), eq(teamTasks.assigneeThreadId, agent));
  const scope = and(visible, assigned);
  for (const {
    task: { teamId, ...task },
  } of tx
    .select({ task: teamTasks })
    .from(teamTasks)
    .innerJoin(teams, eq(teams.id, teamTasks.teamId))
    .where(scope)
    .orderBy(sql`${teamTasks}.rowid`)
    .all()) {
    byId.get(teamId)!.tasks.push(task);
    if (task.waiting?.kind === 'user') view.waitingCount++;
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
    const previous = results.get(card.id);
    if (previous) {
      previous.history.push({ ...revision.body, version: revision.version });
    } else {
      const result: TeamResult = { ...revision.body, ...card, history: [] };
      results.set(card.id, result);
      byId.get(teamId)!.results.push(result);
      if (card.readVersion < card.version) view.unreadCount++;
    }
  }
  return view;
}
