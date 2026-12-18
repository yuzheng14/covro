import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../shared/errors.js';
import { teamSourceSchema } from '../../shared/teams.js';
import type {
  TeamActor,
  TeamCommand,
  TeamMember,
  TeamSource,
  TeamTask,
} from '../../shared/teams.js';
import type { AppTransaction } from '../db/index.js';
import {
  teams,
  teamMembers,
  teamTasks,
  teamResults,
  teamResultRevisions,
  teamReceipts,
} from '../db/schema.js';

type Command<T extends TeamCommand['type']> = Extract<TeamCommand, { type: T }>;
type Receipt = typeof teamReceipts.$inferSelect.receipt;
type Mutation = { receipt: Receipt; changed: boolean };
type Member = Pick<TeamMember, 'threadId' | 'projectId'>;
type Roster = Map<string, Member>;

/** Location supplied by the live caller, never part of the idempotency digest. */
export interface TeamReportAnchor {
  turnId: string;
  itemId?: string;
}

export function invalid(): never {
  throw new AppError('TEAM_INVALID', 'Invalid Teams command.', 400);
}
function forbidden(): never {
  throw new AppError('TEAM_FORBIDDEN', 'Teams access denied.', 403);
}
function missing(): never {
  throw new AppError('TEAM_NOT_FOUND', 'Teams record not found.', 404);
}
function match(expected: number, actual: number) {
  if (expected !== actual)
    throw new AppError(
      'TEAM_VERSION_CONFLICT',
      'Teams record changed. Refresh and try again.',
      409,
    );
}

function verified(directory: readonly TeamMember[], threadId: string, roster?: Roster): Member {
  const member = directory.find((m) => m.threadId === threadId);
  if (
    member?.available !== true ||
    (member.projectId !== null && !member.projectId) ||
    (roster && roster.get(threadId)?.projectId !== member.projectId)
  )
    forbidden();
  return { threadId, projectId: member.projectId };
}

function saveTeam(
  tx: AppTransaction,
  command: Command<'createTeam' | 'updateTeam'>,
  directory: readonly TeamMember[],
): Mutation {
  const { name, leaderThreadId, memberThreadIds } = command;
  const teamId = command.type === 'createTeam' ? randomUUID() : command.teamId;
  const ids = new Set([leaderThreadId, ...memberThreadIds]);
  const members = [...ids].map((id) => ({ teamId, ...verified(directory, id) }));
  let version = 1;
  if (command.type === 'createTeam') {
    tx.insert(teams).values({ id: teamId, name, leaderThreadId, version }).run();
  } else {
    const team = tx.select().from(teams).where(eq(teams.id, teamId)).get() ?? missing();
    match(command.expectedVersion, team.version);
    const previous = tx.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)).all();
    const removed = previous.filter((m) => !ids.has(m.threadId)).map((m) => m.threadId);
    for (const old of previous) {
      const retained = members.find((m) => m.threadId === old.threadId);
      if (retained && retained.projectId !== old.projectId) forbidden();
    }
    if (
      !removed.length &&
      members.length === previous.length &&
      name === team.name &&
      leaderThreadId === team.leaderThreadId
    )
      return { receipt: { teamId, version: team.version }, changed: false };
    version = team.version + 1;
    tx.update(teams).set({ name, leaderThreadId, version }).where(eq(teams.id, teamId)).run();
    if (removed.length) {
      // Release ownership before deleting members. Preserve completed work and its provenance.
      tx.update(teamTasks)
        .set({
          assigneeThreadId: null,
          version: sql`${teamTasks.version} + 1`,
          waiting: null,
          status: sql`CASE WHEN ${teamTasks.status} IN ('done','cancelled') THEN ${teamTasks.status} ELSE 'unassigned' END`,
        })
        .where(and(eq(teamTasks.teamId, teamId), inArray(teamTasks.assigneeThreadId, removed)))
        .run();
      tx.delete(teamMembers)
        .where(and(eq(teamMembers.teamId, teamId), inArray(teamMembers.threadId, removed)))
        .run();
    }
  }
  tx.insert(teamMembers).values(members).onConflictDoNothing().run();
  return { receipt: { teamId, version }, changed: true };
}

function patchTask(task: TeamTask, command: Command<'updateTask'>) {
  match(command.expectedVersion, task.version);
  const assigneeThreadId =
    command.assigneeThreadId === undefined ? task.assigneeThreadId : command.assigneeThreadId;
  const reassigned = assigneeThreadId !== task.assigneeThreadId;
  const initial = assigneeThreadId === null ? 'unassigned' : 'assigned';
  const status = command.status ?? (reassigned ? initial : task.status);
  if (reassigned && status !== initial) invalid();
  if (status === 'unassigned' && assigneeThreadId !== null) invalid();
  if (
    assigneeThreadId === null &&
    status !== 'unassigned' &&
    status !== 'cancelled' &&
    status !== 'done'
  )
    invalid();
  const waiting =
    command.waiting === undefined ? (status === 'blocked' ? task.waiting : null) : command.waiting;
  if ((status === 'blocked') !== !!waiting) invalid();
  return {
    assigneeThreadId,
    status,
    waiting,
    title: command.title ?? task.title,
    nextStep: command.nextStep ?? task.nextStep,
  };
}

function publish(
  tx: AppTransaction,
  task: TeamTask,
  command: Command<'publishResult'>,
  source: TeamSource,
): Mutation {
  match(command.expectedTaskVersion, task.version);
  const { teamId, taskId, title, summary, url, filePath } = command;
  const resultId = command.resultId ?? randomUUID();
  let version = 1;
  if (command.resultId) {
    const card =
      tx
        .select()
        .from(teamResults)
        .where(and(eq(teamResults.id, resultId), eq(teamResults.taskId, taskId)))
        .get() ?? missing();
    match(command.expectedVersion!, card.version);
    version = card.version + 1;
    tx.update(teamResults).set({ version }).where(eq(teamResults.id, resultId)).run();
  } else {
    tx.insert(teamResults).values({ id: resultId, taskId, version }).run();
  }
  tx.insert(teamResultRevisions)
    .values({ resultId, version, body: { title, summary, source, url, filePath } })
    .run();
  return { receipt: { teamId, taskId, resultId, version }, changed: true };
}

function markRead(
  tx: AppTransaction,
  { teamId, resultId, version }: Command<'markRead'>,
): Mutation {
  const row =
    tx
      .select({ card: teamResults })
      .from(teamResults)
      .innerJoin(teamTasks, eq(teamTasks.id, teamResults.taskId))
      .where(and(eq(teamTasks.teamId, teamId), eq(teamResults.id, resultId)))
      .get() ?? missing();
  if (version > row.card.version) invalid();
  const changed = version > row.card.readVersion;
  if (changed)
    tx.update(teamResults).set({ readVersion: version }).where(eq(teamResults.id, resultId)).run();
  return {
    receipt: { teamId, resultId, version: Math.max(row.card.readVersion, version) },
    changed,
  };
}

/** Authorize even retries against live ownership, but compare versions only on first execution. */
export function authorize(
  tx: AppTransaction,
  actor: TeamActor,
  command: TeamCommand,
  directory: readonly TeamMember[],
  current: { enabled: boolean; version: number },
  anchor?: TeamReportAnchor,
): () => Mutation {
  switch (command.type) {
    case 'setEnabled':
      if (actor.kind !== 'user') forbidden();
      return () => {
        match(command.expectedVersion, current.version);
        const changed = current.enabled !== command.enabled;
        return { receipt: { version: current.version + Number(changed) }, changed };
      };
    case 'createTeam':
    case 'updateTeam':
      if (actor.kind !== 'user') forbidden();
      return () => saveTeam(tx, command, directory);
    case 'markRead':
      if (actor.kind !== 'user') forbidden();
      return () => markRead(tx, command);
  }

  const { teamId } = command;
  const team = tx.select().from(teams).where(eq(teams.id, teamId)).get();
  if (!team) return actor.kind === 'user' ? missing() : forbidden();
  const members = tx.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)).all();
  const roster = new Map(members.map((m) => [m.threadId, m]));
  const agent = actor.kind === 'agent' ? verified(directory, actor.threadId, roster) : undefined;
  const { leaderThreadId } = team;
  const manager = !agent || leaderThreadId === agent.threadId;
  function source(explicit?: TeamSource): TeamSource {
    if (!explicit) {
      const leader = roster.get(leaderThreadId) ?? forbidden();
      return agent ?? { threadId: leader.threadId, projectId: leader.projectId };
    }
    if (agent && agent.threadId !== explicit.threadId) forbidden();
    if (verified(directory, explicit.threadId, roster).projectId !== explicit.projectId)
      forbidden();
    return explicit;
  }
  if (command.type === 'createTask') {
    if (!manager) forbidden();
    return () => {
      const { assigneeThreadId, title, nextStep } = command;
      if (assigneeThreadId) verified(directory, assigneeThreadId, roster);
      const taskId = randomUUID();
      tx.insert(teamTasks)
        .values({
          id: taskId,
          teamId,
          title,
          version: 1,
          nextStep: nextStep ?? '',
          assigneeThreadId,
          status: assigneeThreadId ? 'assigned' : 'unassigned',
          source: source(command.source),
        })
        .run();
      return { receipt: { teamId, taskId, version: 1 }, changed: true };
    };
  }
  const { taskId } = command;
  const task = tx
    .select()
    .from(teamTasks)
    .where(and(eq(teamTasks.id, taskId), eq(teamTasks.teamId, teamId)))
    .get();
  if (!task) return manager ? missing() : forbidden();
  if (!manager && task.assigneeThreadId !== agent?.threadId) forbidden();
  if (command.type === 'publishResult') {
    if (agent && task.assigneeThreadId !== agent.threadId) forbidden();
    return () => publish(tx, task, command, source(command.source));
  }
  if (!manager && (command.assigneeThreadId !== undefined || command.title !== undefined))
    forbidden();
  return () => {
    if (command.assigneeThreadId) verified(directory, command.assigneeThreadId, roster);
    const next = patchTask(task, command);
    // An agent reporting a blocker may be in a different session from the task's creator.
    if (command.waiting && (agent || command.waiting.source)) {
      let report = source(command.waiting.source);
      if (agent && !command.waiting.source && anchor) {
        const location = teamSourceSchema.safeParse({
          ...agent,
          turnId: anchor.turnId,
          ...(anchor.itemId !== undefined ? { itemId: anchor.itemId } : {}),
        });
        if (location.success) report = location.data;
      }
      next.waiting = { ...command.waiting, source: report };
    }
    const changed = !isDeepStrictEqual({ ...task, ...next }, task);
    const version = task.version + Number(changed);
    if (changed)
      tx.update(teamTasks)
        .set({ ...next, version })
        .where(eq(teamTasks.id, taskId))
        .run();
    return { receipt: { teamId, taskId, version }, changed };
  };
}
