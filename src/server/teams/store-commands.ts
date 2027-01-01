import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { AppError } from '../../shared/errors.js';
import { requireConversation } from './contact.js';
import { publicRevision, withdrawFinal } from './final-results.js';
import { milestoneChange } from './review-ready.js';
import { reviewPolicy, savePolicy } from './review-policy.js';
import { terminal, validateTask } from './store-graph.js';
import { teamSourceSchema } from '../../shared/teams.js';
import type { TeamActor, TeamCommand, TeamMember, TeamSource } from '../../shared/teams.js';
import type { AppTransaction } from '../db/index.js';
import {
  teams,
  teamMembers,
  teamDecisions,
  teamTasks,
  teamTaskProgress,
  teamResults,
  teamResultRevisions,
  teamReceipts,
} from '../db/schema.js';

type Command<T extends TeamCommand['type']> = Extract<TeamCommand, { type: T }>;
type StoredTask = typeof teamTasks.$inferSelect;
type Receipt = typeof teamReceipts.$inferSelect.receipt;
export type Mutation = {
  receipt: Receipt;
  changed: boolean;
  milestones?: ReturnType<typeof milestoneChange>;
  questionChanged?: boolean;
  reassigned?: boolean;
  leaderChanged?: boolean;
  correctedVersion?: number;
};
type Member = Pick<TeamMember, 'threadId' | 'projectId'>;
type Roster = Map<string, Member>;

/** Trusted request context. Never accepted from a command or included in its digest. */
export interface TeamReportAnchor {
  turnId?: string;
  itemId?: string;
  verifyAssignment?: () => void;
}

export function invalid(): never {
  throw new AppError('TEAM_INVALID', 'Invalid Teams command.', 400);
}
export function forbidden(): never {
  throw new AppError('TEAM_FORBIDDEN', 'Teams access denied.', 403);
}
export function missing(): never {
  throw new AppError('TEAM_NOT_FOUND', 'Teams record not found.', 404);
}
export function match(expected: number, actual: number) {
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

function releaseMembers(tx: AppTransaction, teamId: string, removed: string[]) {
  // Release ownership before deleting members. Preserve completed work and its provenance.
  tx.update(teamTasks)
    .set({
      assigneeThreadId: null,
      version: sql`${teamTasks.version} + 1`,
      waiting: null,
      decisionPending: false,
      dispatch: null,
      status: sql`CASE WHEN ${teamTasks.status} IN ('done','cancelled') THEN ${teamTasks.status} ELSE 'unassigned' END`,
    })
    .where(and(eq(teamTasks.teamId, teamId), inArray(teamTasks.assigneeThreadId, removed)))
    .run();
  tx.delete(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), inArray(teamMembers.threadId, removed)))
    .run();
}

function saveTeam(
  tx: AppTransaction,
  command: Command<'createTeam' | 'updateTeam'>,
  directory: readonly TeamMember[],
): Mutation {
  const { name, leaderThreadId, memberThreadIds } = command;
  const teamId = command.type === 'createTeam' ? randomUUID() : command.teamId;
  const ids = new Set([leaderThreadId, ...memberThreadIds]);
  const roles = new Map(command.memberRoles?.map((role) => [role.threadId, role]));
  for (const id of roles.keys()) if (!ids.has(id)) invalid();
  const protectedIds = new Set(command.residentThreadIds);
  for (const id of protectedIds) if (!ids.has(id)) invalid();
  const members = [...ids].map((id) => ({
    resident: protectedIds.has(id),
    teamId,
    ...verified(directory, id),
    role: roles.get(id)?.role ?? null,
    responsibility: roles.get(id)?.responsibility ?? null,
  }));
  let version = 1;
  let leaderChanged = false;
  if (command.type === 'createTeam') {
    tx.insert(teams)
      .values({
        id: teamId,
        name,
        leaderThreadId,
        version,
        autoReview: command.autoReview ?? false,
      })
      .run();
  } else {
    const team = tx.select().from(teams).where(eq(teams.id, teamId)).get() ?? missing();
    match(command.expectedVersion, team.version);
    const autoReview = command.autoReview ?? team.autoReview;
    const previous = tx.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)).all();
    const removed = previous.filter((m) => !ids.has(m.threadId)).map((m) => m.threadId);
    let rosterChanged = false;
    for (const old of previous) {
      const retained = members.find((m) => m.threadId === old.threadId);
      if (!retained) continue;
      if (retained.projectId !== old.projectId) forbidden();
      if (!command.residentThreadIds) retained.resident = old.resident;
      if (!command.memberRoles) {
        retained.role = old.role;
        retained.responsibility = old.responsibility;
      }
      if (
        old.resident !== retained.resident ||
        old.role !== retained.role ||
        old.responsibility !== retained.responsibility
      )
        rosterChanged = true;
    }
    if (
      !removed.length &&
      !rosterChanged &&
      (!command.reviewPolicy ||
        isDeepStrictEqual(command.reviewPolicy, reviewPolicy(tx, teamId))) &&
      members.length === previous.length &&
      autoReview === team.autoReview &&
      name === team.name &&
      leaderThreadId === team.leaderThreadId
    )
      return { receipt: { teamId, version: team.version }, changed: false };
    leaderChanged = team.leaderThreadId !== leaderThreadId;
    version = team.version + 1;
    tx.update(teams)
      .set({ name, leaderThreadId, version, autoReview })
      .where(eq(teams.id, teamId))
      .run();
    if (removed.length) releaseMembers(tx, teamId, removed);
  }
  if (command.reviewPolicy) savePolicy(tx, teamId, command.reviewPolicy);
  tx.insert(teamMembers)
    .values(members)
    .onConflictDoUpdate({
      target: [teamMembers.teamId, teamMembers.threadId],
      set: {
        role: sql`excluded.role`,
        responsibility: sql`excluded.responsibility`,
        resident: sql`excluded.resident`,
      },
    })
    .run();
  return { receipt: { teamId, version }, changed: true, leaderChanged };
}

function latestDecision(tx: AppTransaction, taskId: string) {
  return tx
    .select()
    .from(teamDecisions)
    .where(eq(teamDecisions.taskId, taskId))
    .orderBy(desc(teamDecisions.version))
    .get();
}

// A transport receipt can race an edit, a second request or reassignment.
// Only the current handler can sign the exact version still pending in this transaction.
function confirmDecision(tx: AppTransaction, task: StoredTask, decisionVersion?: number) {
  const latest = latestDecision(tx, task.id) ?? invalid();
  if (decisionVersion !== undefined) match(decisionVersion, latest.version);
  if (task.dispatch?.decisionVersion) match(task.dispatch.decisionVersion, latest.version);
  const { handlerThreadId, acceptedVersion } = latest.body;
  if (
    acceptedVersion ||
    (handlerThreadId && (handlerThreadId !== task.assigneeThreadId || !decisionVersion))
  )
    throw new AppError(
      'TEAM_TASK_ACCEPTANCE',
      'Confirm the latest feedback version as its assigned handler.',
      409,
    );
  tx.update(teamDecisions)
    .set({
      body: {
        ...latest.body,
        handlerThreadId: task.assigneeThreadId!,
        acceptedVersion: task.version + 1,
      },
    })
    .where(and(eq(teamDecisions.taskId, task.id), eq(teamDecisions.version, latest.version)))
    .run();
}

function patchTask(
  tx: AppTransaction,
  task: StoredTask,
  command: Command<'updateTask'>,
  actor: TeamActor,
) {
  match(command.expectedVersion, task.version);
  if (command.finalResult && !publicRevision(tx, task.id, command.finalResult)) invalid();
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
  const waiting: StoredTask['waiting'] =
    command.waiting === undefined ? (status === 'blocked' ? task.waiting : null) : command.waiting;
  if ((status === 'blocked') !== !!waiting) invalid();
  const accepting =
    actor.kind === 'agent' &&
    actor.threadId === task.assigneeThreadId &&
    command.status === 'in_progress';
  if (
    (task.decisionPending || (task.dispatch && !task.dispatch.accepted)) &&
    !reassigned &&
    !accepting &&
    (status === 'in_progress' || status === 'done')
  )
    throw new AppError(
      'TEAM_TASK_ACCEPTANCE',
      'The assignee must explicitly accept the handoff.',
      409,
    );
  if (command.decisionVersion && (!accepting || !task.decisionPending))
    throw new AppError('TEAM_DECISION_EXPIRED', 'No matching feedback is pending.', 409);
  if (accepting && task.decisionPending) confirmDecision(tx, task, command.decisionVersion);
  if (terminal(status) && command.deferredUntil) invalid();
  const deferredUntil = terminal(status)
    ? null
    : command.deferredUntil === undefined
      ? task.deferredUntil
      : command.deferredUntil;
  return {
    finalResult: command.finalResult === undefined ? task.finalResult : command.finalResult,
    parentTaskId: command.parentTaskId === undefined ? task.parentTaskId : command.parentTaskId,
    deliverable: command.deliverable === undefined ? task.deliverable : command.deliverable,
    evidence:
      command.evidence === undefined
        ? task.evidence
        : command.evidence.length
          ? command.evidence
          : null,
    dependencies:
      command.dependencies === undefined
        ? task.dependencies
        : command.dependencies.length
          ? command.dependencies
          : null,
    deferredUntil,
    dispatch:
      reassigned || (task.decisionPending && !accepting && status !== 'assigned')
        ? null
        : accepting && task.dispatch
          ? { ...task.dispatch, accepted: true }
          : task.dispatch,
    decisionPending: task.decisionPending && !reassigned && !accepting && status === 'assigned',
    assigneeThreadId,
    status,
    waiting,
    title: command.title ?? task.title,
    nextStep: command.nextStep ?? task.nextStep,
  };
}

function routeQuestion(
  tx: AppTransaction,
  task: StoredTask,
  command: Command<'setWaitingAudience'>,
): Mutation {
  const { teamId, taskId, audience, expectedVersion } = command;
  match(expectedVersion, task.version);
  if (task.waiting?.kind !== 'user')
    throw new AppError('TEAM_DECISION_EXPIRED', 'There is no current question to route.', 409);
  if (command.requestType === 'decision' && !task.waiting.options?.length) invalid();
  const waiting = { ...task.waiting, audience };
  if (audience === 'leader' || command.requestType === 'acceptance') {
    delete waiting.brief;
    delete waiting.acceptance;
    delete waiting.requestType;
  }
  if (command.acceptance) {
    delete waiting.options;
    waiting.acceptance = command.acceptance;
    waiting.requestType = 'acceptance';
  } else if (command.brief || command.requestType) {
    delete waiting.acceptance;
    if (command.brief) waiting.brief = command.brief;
    waiting.requestType = 'decision';
  }
  if (audience === 'user') waiting.requestType ??= 'decision';
  const changed = !isDeepStrictEqual(waiting, {
    ...task.waiting,
    audience: task.waiting.audience ?? 'leader',
  });
  const version = task.version + Number(changed);
  if (changed) {
    if (audience === 'user') waiting.requestVersion = version;
    else delete waiting.requestVersion;
    tx.update(teamTasks).set({ version, waiting }).where(eq(teamTasks.id, taskId)).run();
  }
  return { changed, receipt: { teamId, taskId, version } };
}

export function decide(
  tx: AppTransaction,
  task: StoredTask,
  command: Command<'decideTask'>,
  actor: TeamActor,
): Mutation {
  const { teamId, taskId, answer, reason } = command;
  match(command.expectedVersion, task.version);
  // Corrections stay bound to the last unanswered handoff. A new wait always
  // takes precedence, even if its text happens to match an older question.
  const previous = task.decisionPending ? latestDecision(tx, taskId) : undefined;
  const question =
    task.waiting?.kind === 'user'
      ? {
          question: task.waiting.reason,
          requestVersion: task.waiting.requestVersion,
          requestType: task.waiting.requestType,
          acceptance: task.waiting.acceptance,
          brief: task.waiting.brief,
          audience: task.waiting.audience ?? 'leader',
          options: task.waiting.options,
          source: task.waiting.source,
        }
      : previous?.body;
  if (!question || !task.assigneeThreadId)
    throw new AppError(
      'TEAM_DECISION_EXPIRED',
      'There is no current user question or pending decision.',
      409,
    );
  if (
    actor.kind === 'agent' &&
    (question.audience !== 'leader' || previous?.body.answeredBy?.kind === 'user')
  )
    forbidden();
  if (
    !!question.acceptance !== !!command.outcome ||
    (command.outcome && (reason || (command.outcome === 'passed' && answer !== 'passed')))
  )
    invalid();
  if (
    previous &&
    previous.body.answer === answer &&
    previous.body.reason === reason &&
    previous.body.outcome === command.outcome &&
    isDeepStrictEqual(previous.body.answeredBy, actor)
  )
    throw new AppError('TEAM_DECISION_EXPIRED', 'This response is already recorded.', 409);
  const version = task.version + 1;
  tx.insert(teamDecisions)
    .values({
      taskId,
      version,
      body: {
        question: question.question,
        ...(question.audience === 'user' && {
          requestVersion: question.requestVersion ?? previous?.version ?? task.version,
          handlerThreadId: task.assigneeThreadId,
        }),
        requestType: question.requestType,
        acceptance: question.acceptance,
        outcome: command.outcome,
        brief: question.brief,
        audience: question.audience,
        answeredBy:
          actor.kind === 'user' ? { kind: 'user' } : { kind: 'agent', threadId: actor.threadId },
        options: question.options,
        source: question.source,
        answer,
        reason,
      },
    })
    .run();
  tx.update(teamTasks)
    .set({
      version,
      status: 'assigned',
      waiting: null,
      decisionPending: true,
      deferredUntil: null,
      dispatch: null,
    })
    .where(eq(teamTasks.id, taskId))
    .run();
  return {
    receipt: { teamId, taskId, version },
    changed: true,
    correctedVersion: previous?.version,
  };
}

function publish(
  tx: AppTransaction,
  task: StoredTask,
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
    if (command.audience !== 'user') withdrawFinal(tx, taskId, resultId);
    tx.update(teamResults).set({ version }).where(eq(teamResults.id, resultId)).run();
  } else {
    tx.insert(teamResults).values({ id: resultId, taskId, version }).run();
  }
  tx.insert(teamResultRevisions)
    .values({
      resultId,
      version,
      audience: command.audience ?? 'leader',
      body: { title, summary, source, url, filePath },
    })
    .run();
  return { receipt: { teamId, taskId, resultId, version }, changed: true };
}

export function currentResult(tx: AppTransaction, teamId: string, resultId: string) {
  return (
    tx
      .select({ card: teamResults, revision: teamResultRevisions })
      .from(teamResults)
      .innerJoin(teamTasks, eq(teamTasks.id, teamResults.taskId))
      .innerJoin(
        teamResultRevisions,
        and(
          eq(teamResultRevisions.resultId, teamResults.id),
          eq(teamResultRevisions.version, teamResults.version),
        ),
      )
      .where(and(eq(teamTasks.teamId, teamId), eq(teamResults.id, resultId)))
      .get() ?? missing()
  );
}

/** A handoff revises only routing. The reporting session and its reference scope stay intact. */
export function setAudience(tx: AppTransaction, command: Command<'setResultAudience'>): Mutation {
  const { teamId, resultId, audience, expectedVersion } = command;
  const { card, revision } = currentResult(tx, teamId, resultId);
  match(expectedVersion, card.version);
  const changed = audience !== revision.audience;
  const version = card.version + Number(changed);
  if (changed) {
    if (audience !== 'user') withdrawFinal(tx, card.taskId, resultId);
    tx.insert(teamResultRevisions)
      .values({ resultId, version, audience, body: revision.body })
      .run();
    tx.update(teamResults).set({ version }).where(eq(teamResults.id, resultId)).run();
  }
  return { receipt: { teamId, taskId: card.taskId, resultId, version }, changed };
}

function markRead(
  tx: AppTransaction,
  { teamId, resultId, version }: Command<'markRead'>,
): Mutation {
  const row = currentResult(tx, teamId, resultId);
  if (version > row.card.version) invalid();
  if (row.revision.audience !== 'user') forbidden();
  if (version !== row.card.version) {
    const requested = tx
      .select({ audience: teamResultRevisions.audience })
      .from(teamResultRevisions)
      .where(
        and(eq(teamResultRevisions.resultId, resultId), eq(teamResultRevisions.version, version)),
      )
      .get();
    if (requested?.audience !== 'user') forbidden();
  }
  const changed = version > row.card.readVersion;
  if (changed)
    tx.update(teamResults).set({ readVersion: version }).where(eq(teamResults.id, resultId)).run();
  return {
    receipt: { teamId, resultId, version: Math.max(row.card.readVersion, version) },
    changed,
  };
}

export function accessTeam(
  tx: AppTransaction,
  teamId: string,
  actor: TeamActor,
  directory: readonly TeamMember[],
) {
  const team = tx.select().from(teams).where(eq(teams.id, teamId)).get();
  if (!team) return actor.kind === 'user' ? missing() : forbidden();
  const members = tx.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)).all();
  const roster = new Map(members.map((m) => [m.threadId, m]));
  const agent = actor.kind === 'agent' ? verified(directory, actor.threadId, roster) : undefined;
  const { leaderThreadId } = team;
  const manager = !agent || leaderThreadId === agent.threadId;
  return { leaderThreadId, roster, agent, manager, teamVersion: team.version };
}

export function dispatchTarget(
  tx: AppTransaction,
  actor: TeamActor,
  command: Command<'dispatchTask'>,
  directory: readonly TeamMember[],
  previous?: Receipt['dispatch'],
) {
  const { teamId, taskId } = command;
  const { roster, manager, agent } = accessTeam(tx, teamId, actor, directory);
  if (!manager) forbidden();
  const task =
    tx
      .select()
      .from(teamTasks)
      .where(and(eq(teamTasks.teamId, teamId), eq(teamTasks.id, taskId)))
      .get() ?? missing();
  if (!task.assigneeThreadId)
    throw new AppError('TEAM_DISPATCH_CONFLICT', 'Assign this task before dispatch.', 409);
  // A caller resuming an in-flight send only has the original target's live identity.
  // Distinguish an invalidated reservation from a missing identity proof.
  if (previous && task.dispatch?.operationId !== previous.operationId)
    throw new AppError('TEAM_DISPATCH_CONFLICT', 'The original assignment has changed.', 409);
  if (task.assigneeThreadId === agent?.threadId) forbidden();
  verified(directory, task.assigneeThreadId, roster);
  return { ...task, assigneeThreadId: task.assigneeThreadId };
}

// Apply only the selected delta to the latest roster inside the receipt
// transaction. Concurrent additions cannot drop another member. An offline
// sibling neither blocks this change nor acquires any new access.
function changeMember(
  tx: AppTransaction,
  actor: TeamActor,
  command: Command<'changeMember'>,
  directory: readonly TeamMember[],
) {
  const { teamId, threadId, action, expectedVersion, role, responsibility } = command;
  const { manager, agent, leaderThreadId, roster, teamVersion } = accessTeam(
    tx,
    teamId,
    actor,
    directory,
  );
  if (
    !manager ||
    !agent?.projectId ||
    (threadId === leaderThreadId && (action === 'add' || action === 'remove'))
  )
    forbidden();
  const previous = roster.get(threadId);
  if (previous && previous.projectId !== agent.projectId) forbidden();
  if (action === 'set_resident' && !previous) forbidden();
  if (action !== 'remove' && verified(directory, threadId).projectId !== agent.projectId)
    forbidden();
  return () => {
    if (expectedVersion !== undefined) match(expectedVersion, teamVersion);
    if (action === 'add' ? !!previous : !previous)
      throw new AppError('TEAM_MEMBER_CONFLICT', 'Check the current team roster.', 409);
    if (action === 'add' && roster.size >= 101) invalid();
    if (action === 'remove') releaseMembers(tx, teamId, [threadId]);
    else if (action === 'set_resident') {
      if (previous?.resident === command.resident)
        return { receipt: { teamId, version: teamVersion }, changed: false };
      tx.update(teamMembers)
        .set({ resident: command.resident })
        .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.threadId, threadId)))
        .run();
    } else {
      if (!role || !responsibility) invalid();
      if (previous?.role === role && previous.responsibility === responsibility)
        return { receipt: { teamId, version: teamVersion }, changed: false };
      tx.insert(teamMembers)
        .values({
          teamId,
          threadId,
          projectId: agent.projectId,
          role,
          responsibility,
          resident: command.resident ?? false,
        })
        .onConflictDoUpdate({
          target: [teamMembers.teamId, teamMembers.threadId],
          set: { role, responsibility },
        })
        .run();
    }
    const version = teamVersion + 1;
    tx.update(teams).set({ version }).where(eq(teams.id, teamId)).run();
    return { receipt: { teamId, version }, changed: true };
  };
}

// A live call identifies the session, not who initiated the work. A capacity retry
// must retain its original source. Check both turns for peer input, even pending steers.
function userTurn(tx: AppTransaction, threadId: string, turnId: string) {
  return !!tx.get(sql`SELECT 1 FROM execution_markers e
    JOIN operations o ON o.client_operation_id=e.operation_id
    JOIN execution_markers first ON first.thread_id=e.thread_id
      AND first.turn_id=coalesce(json_extract(o.result,'$.retryOf'),e.turn_id)
    JOIN operations source ON source.client_operation_id=first.operation_id
    WHERE e.thread_id=${threadId} AND e.turn_id=${turnId} AND e.ended_at IS NULL AND e.state='active'
      AND o.kind='turn.start' AND o.state='acknowledged' AND source.kind='turn.start'
      AND NOT EXISTS (SELECT 1 FROM session_loops WHERE last_operation_id=first.operation_id)
      AND NOT EXISTS (SELECT 1 FROM operations parent WHERE parent.kind='session.create'
        AND json_extract(parent.result,'$.promptOperationId')=first.operation_id)
      AND NOT EXISTS (SELECT 1 FROM session_messages s JOIN operations m ON m.client_operation_id=s.operation_id
        LEFT JOIN pending_user_messages p ON p.id=s.operation_id
        WHERE s.target_thread_id=e.thread_id AND m.state!='failed'
        AND (s.observed_turn_id IN (e.turn_id,first.turn_id) OR p.turn_id IN (e.turn_id,first.turn_id)
          OR json_extract(m.result,'$.turnId') IN (e.turn_id,first.turn_id)))`);
}

/** Authorize even retries against live ownership, but compare versions only on first execution. */
export function authorize(
  tx: AppTransaction,
  actor: TeamActor,
  command: TeamCommand,
  directory: readonly TeamMember[],
  current: { enabled: boolean; version: number },
  anchor?: TeamReportAnchor,
  prior?: Receipt,
): () => Mutation {
  switch (command.type) {
    case 'submitRequest':
    case 'handleInbox':
    case 'dispatchTask':
      return invalid();
    case 'setEnabled':
      if (actor.kind !== 'user') forbidden();
      return () => {
        match(command.expectedVersion, current.version);
        const changed = current.enabled !== command.enabled;
        return { receipt: { version: current.version + Number(changed) }, changed };
      };
    case 'changeMember':
      return changeMember(tx, actor, command, directory);
    case 'createManagedTeam': {
      if (actor.kind !== 'agent') forbidden();
      const { projectId, name, requestKey, role, responsibility } = command;
      const { threadId } = actor;
      if (verified(directory, threadId).projectId !== projectId) forbidden();
      if (!anchor?.turnId || !userTurn(tx, threadId, anchor.turnId))
        throw new AppError(
          'TEAM_USER_TURN_REQUIRED',
          'Team creation requires a direct user turn in the current project session.',
          403,
        );
      if (prior) {
        if (!prior.teamId || !accessTeam(tx, prior.teamId, actor, directory).manager) forbidden();
      }
      return () => {
        const existing = tx
          .select({ name: teams.name })
          .from(teams)
          .innerJoin(
            teamMembers,
            and(eq(teams.id, teamMembers.teamId), eq(teams.leaderThreadId, teamMembers.threadId)),
          )
          .where(eq(teamMembers.projectId, projectId))
          .all();
        if (
          existing.some(
            (row) =>
              row.name.trim().normalize().toLowerCase() === name.trim().normalize().toLowerCase(),
          )
        )
          throw new AppError(
            'TEAM_NAME_CONFLICT',
            'This project already has a team with that name.',
            409,
          );
        return saveTeam(
          tx,
          {
            type: 'createTeam',
            name,
            requestKey,
            leaderThreadId: threadId,
            memberThreadIds: [],
            memberRoles: [{ threadId, role, responsibility }],
          },
          directory,
        );
      };
    }
    case 'createTeam':
    case 'updateTeam':
      if (actor.kind !== 'user') forbidden();
      return () => saveTeam(tx, command, directory);
    case 'markRead':
      if (actor.kind !== 'user') forbidden();
      return () => markRead(tx, command);
  }

  const { teamId } = command;
  const { leaderThreadId, roster, agent, manager } = accessTeam(tx, teamId, actor, directory);
  if (command.type === 'setResultAudience') {
    if (!manager) forbidden();
    return () => setAudience(tx, command);
  }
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
  function checkParent(parentTaskId?: string | null) {
    if (
      parentTaskId &&
      !tx
        .select({ id: teamTasks.id })
        .from(teamTasks)
        .where(and(eq(teamTasks.teamId, teamId), eq(teamTasks.id, parentTaskId)))
        .get()
    )
      invalid();
  }
  if (command.type === 'createTask') {
    if (agent && !manager) {
      if (!command.parentTaskId || command.assigneeThreadId !== agent.threadId) forbidden();
      const targets = new Set([
        command.parentTaskId,
        ...(command.dependencies ?? []).map((edge) => edge.taskId),
      ]);
      if (prior?.taskId) targets.add(prior.taskId);
      const own = tx
        .select({ id: teamTasks.id })
        .from(teamTasks)
        .where(
          and(
            eq(teamTasks.teamId, teamId),
            eq(teamTasks.assigneeThreadId, agent.threadId),
            inArray(teamTasks.id, [...targets]),
          ),
        )
        .all();
      if (own.length !== targets.size) forbidden();
    }
    return () => {
      const { assigneeThreadId, title, nextStep } = command;
      if (assigneeThreadId) verified(directory, assigneeThreadId, roster);
      checkParent(command.parentTaskId);
      anchor?.verifyAssignment?.();
      const taskId = randomUUID();
      tx.insert(teamTasks)
        .values({
          id: taskId,
          teamId,
          title,
          version: 1,
          nextStep: nextStep ?? '',
          parentTaskId: command.parentTaskId,
          deliverable: command.deliverable,
          deferredUntil: command.deferredUntil,
          dependencies: command.dependencies?.length ? command.dependencies : null,
          evidence: command.evidence?.length ? command.evidence : null,
          assigneeThreadId,
          status: assigneeThreadId ? 'assigned' : 'unassigned',
          source: source(command.source),
        })
        .run();
      if (command.parentTaskId || command.dependencies?.length)
        validateTask(tx, teamId, taskId, { checkLinks: true });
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
  if (command.type === 'setWaitingAudience' || command.type === 'decideTask') {
    if (!manager) forbidden();
    if (prior) match(prior.version, task.version);
    if (
      agent &&
      command.type === 'setWaitingAudience' &&
      command.audience === 'user' &&
      !command.brief &&
      !command.acceptance
    )
      invalid();
    return command.type === 'setWaitingAudience'
      ? () => routeQuestion(tx, task, command)
      : () => decide(tx, task, command, actor);
  }
  if (command.type === 'publishResult') {
    if (agent && task.assigneeThreadId !== agent.threadId) forbidden();
    if (!manager && command.audience === 'user') forbidden();
    return () => publish(tx, task, command, source(command.source));
  }
  if (
    !manager &&
    (command.waiting?.audience === 'user' ||
      command.assigneeThreadId !== undefined ||
      command.title !== undefined ||
      command.finalResult !== undefined ||
      command.parentTaskId !== undefined ||
      command.dependencies !== undefined ||
      command.deliverable !== undefined)
  )
    forbidden();
  return () => {
    if (command.assigneeThreadId) verified(directory, command.assigneeThreadId, roster);
    const next = patchTask(tx, task, command, actor);
    if (command.agreement) {
      if (
        !agent ||
        task.assigneeThreadId !== agent.threadId ||
        next.assigneeThreadId !== agent.threadId ||
        command.nextStep !== undefined ||
        (next.status !== 'in_progress' && next.status !== 'done')
      )
        invalid();
      const { questionId, conclusion } = command.agreement;
      const { peer, answered } = requireConversation(tx, agent.threadId, command, questionId);
      if (!answered || !roster.has(peer))
        throw new AppError(
          'TEAM_REPLY_REQUIRED',
          'Wait for a linked reply before recording agreement.',
          409,
        );
      next.nextStep = 'Agreement (' + agent.threadId + ', ' + peer + '): ' + conclusion;
    }
    checkParent(command.parentTaskId);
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
    // An ordinary member replacing even a previously forwarded question starts a new review.
    if (command.waiting?.kind === 'user' && next.waiting) {
      next.waiting = {
        ...next.waiting,
        audience: command.waiting.audience ?? (manager ? 'user' : 'leader'),
      };
    }
    // Progress and changed turn/item anchors alone do not start a new request.
    const question = (wait: StoredTask['waiting']) =>
      wait?.kind === 'user'
        ? {
            reason: wait.reason,
            options: wait.options,
            brief: wait.brief,
            requestType: wait.requestType ?? 'decision',
            acceptance: wait.acceptance,
            source: wait.source?.threadId,
            audience: wait.audience ?? 'leader',
          }
        : null;
    const questionChanged = !isDeepStrictEqual(question(task.waiting), question(next.waiting));
    if (command.waiting && next.waiting?.audience === 'user') {
      next.waiting.requestType ??= 'decision';
      next.waiting.requestVersion = questionChanged
        ? task.version + 1
        : (task.waiting?.requestVersion ?? task.version);
    }
    const changed = !isDeepStrictEqual({ ...task, ...next }, task);
    const version = task.version + Number(changed);
    if (changed) {
      tx.update(teamTasks)
        .set({ ...next, version })
        .where(eq(teamTasks.id, taskId))
        .run();
      // Append only explicit updates, in the same transaction as the task.
      // Neither a wait nor a change of ownership copies the previous note.
      const note = command.agreement ? next.nextStep : command.nextStep?.trim();
      if (
        note &&
        note !== task.nextStep.trim() &&
        (next.status === 'in_progress' || next.status === 'done')
      ) {
        tx.insert(teamTaskProgress).values({ taskId, version, recordedAt: Date.now(), note }).run();
      }
      const linksChanged =
        task.parentTaskId !== next.parentTaskId ||
        !isDeepStrictEqual(task.dependencies, next.dependencies);
      const advance =
        (task.status !== next.status && next.status === 'in_progress') ||
        ((task.status !== next.status || linksChanged) && next.status === 'done');
      validateTask(tx, teamId, taskId, {
        checkLinks: linksChanged || terminal(task.status) !== terminal(next.status),
        advance,
        deferredUntil:
          command.deferredUntil === undefined ? task.deferredUntil : command.deferredUntil,
      });
    }
    return {
      receipt: { teamId, taskId, version },
      changed,
      questionChanged,
      milestones: milestoneChange(task, next),
      reassigned: task.assigneeThreadId !== next.assigneeThreadId,
    };
  };
}
