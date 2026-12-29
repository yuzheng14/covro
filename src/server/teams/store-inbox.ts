import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { and, eq, sql } from 'drizzle-orm';
import { AppError } from '../../shared/errors.js';
import type {
  InboxEvent,
  TeamActor,
  TeamCommand,
  TeamMember,
  TeamReceipt,
  TeamSource,
  TeamWaiting,
} from '../../shared/teams.js';
import type { AppTransaction } from '../db/index.js';
import { requireConversation } from './contact.js';
import { activeReview } from './review-store.js';
import { teamInbox, teamTasks } from '../db/schema.js';
import {
  accessTeam,
  currentResult,
  decide,
  forbidden,
  invalid,
  match,
  missing,
  setAudience,
  type TeamReportAnchor,
} from './store-commands.js';

type Row = typeof teamInbox.$inferSelect;
type Body = Row['body'];
type Task = typeof teamTasks.$inferSelect;
type Receipt = Omit<TeamReceipt, 'requestKey' | 'type' | 'replayed'>;
type Submit = Extract<TeamCommand, { type: 'submitRequest' }>;
type Handle = Extract<TeamCommand, { type: 'handleInbox' }>;

function conflict(): never {
  throw new AppError(
    'TEAM_INBOX_CONFLICT',
    'Check the current request and handoff before acting.',
    409,
  );
}

function add(tx: AppTransaction, taskId: string, body: Body, resultId?: string) {
  return tx
    .insert(teamInbox)
    .values({ id: randomUUID(), taskId, version: 1, body, resultId })
    .returning()
    .get();
}

function change(tx: AppTransaction, row: Row, event: InboxEvent, patch: Partial<Body> = {}) {
  const body = { ...row.body, ...patch, state: event.state, history: [...row.body.history, event] };
  return (
    tx
      .update(teamInbox)
      .set({ version: row.version + 1, body })
      .where(and(eq(teamInbox.id, row.id), eq(teamInbox.version, row.version)))
      .returning()
      .get() ?? conflict()
  );
}

function current(tx: AppTransaction, taskId: string) {
  return tx
    .select()
    .from(teamInbox)
    .where(and(eq(teamInbox.taskId, taskId), sql`json_extract(${teamInbox.body}, '$.current') = 1`))
    .get();
}

function detach(tx: AppTransaction, row: Row) {
  // The request remains active, with its claim or request for details intact.
  tx.update(teamInbox)
    .set({ version: row.version + 1, body: { ...row.body, current: false } })
    .where(eq(teamInbox.id, row.id))
    .run();
}

function submit(
  tx: AppTransaction,
  task: Task,
  command: Submit,
  source: TeamSource,
  actor: TeamActor,
  row?: Row,
) {
  if (task.status === 'done' || task.status === 'cancelled') conflict();
  const { kind, text, options } = command;
  if (row) {
    if (
      row.body.state !== 'needs_info' ||
      row.body.kind !== kind ||
      options ||
      row.body.source.threadId !== source.threadId ||
      row.body.source.projectId !== source.projectId
    )
      conflict();
    return change(tx, row, { state: 'pending', actor, note: text });
  }
  let escalation: Body['escalation'];
  if (command.escalation) {
    const { questionId, reason } = command.escalation;
    const { peer, answered } = requireConversation(tx, source.threadId, command, questionId);
    if ((answered && reason === 'no_response') || (!answered && reason === 'disagreement'))
      conflict();
    const sent = tx
      .select({ id: teamInbox.id })
      .from(teamInbox)
      .where(
        and(
          eq(teamInbox.taskId, task.id),
          sql`json_extract(${teamInbox.body}, '$.escalation.questionId')=${questionId}`,
        ),
      )
      .get();
    if (sent) conflict();
    escalation = { ...command.escalation, peerThreadId: peer };
  }
  // An exact active request cannot be resubmitted under another key.
  const duplicate = tx
    .select({ id: teamInbox.id })
    .from(teamInbox)
    .where(
      and(
        eq(teamInbox.taskId, task.id),
        sql`json_extract(${teamInbox.body}, '$.kind') = ${kind}
      AND json_extract(${teamInbox.body}, '$.source.threadId') = ${source.threadId}
      AND json_extract(${teamInbox.body}, '$.text') = ${text}
      AND coalesce(json_extract(${teamInbox.body}, '$.options'),'[]') = ${JSON.stringify(options ?? [])}
      AND json_extract(${teamInbox.body}, '$.state') IN ('pending','claimed','needs_info','forwarded')`,
      ),
    )
    .get();
  if (duplicate) conflict();
  return add(tx, task.id, {
    kind,
    text,
    options,
    source,
    escalation,
    state: 'pending',
    history: [],
  });
}

/** Only one decision can be awaiting user input or assignee acceptance on a task.
 * Moving an independent question into that slot must not erase another handoff. */
function resolveQuestion(
  tx: AppTransaction,
  task: Task,
  row: Row,
  command: Handle,
  actor: TeamActor,
) {
  const { teamId, taskId, resolution, requestKey } = command;
  if (resolution.action !== 'answer' && resolution.action !== 'forward') invalid();
  const { source, text, options } = row.body;
  if (
    task.assigneeThreadId !== source.threadId ||
    task.status === 'cancelled' ||
    task.status === 'done' ||
    task.decisionPending ||
    task.waiting?.kind === 'other' ||
    task.waiting?.audience === 'user' ||
    (task.dispatch && !task.dispatch.accepted && task.dispatch.status !== 'failed')
  )
    conflict();
  const previous = current(tx, task.id);
  if (previous && previous.id !== row.id) detach(tx, previous);
  const waiting: TeamWaiting = {
    kind: 'user',
    audience: 'leader',
    source,
    reason: text,
    options: options ?? undefined,
  };
  if (resolution.action === 'answer') {
    const { answer, reason } = resolution;
    const saved = decide(
      tx,
      { ...task, waiting },
      {
        type: 'decideTask',
        teamId,
        taskId,
        requestKey,
        expectedVersion: task.version,
        answer,
        reason,
      },
      actor,
    );
    return change(
      tx,
      row,
      { actor, state: 'answered', decisionVersion: saved.receipt.version },
      { current: false },
    );
  }
  if (!resolution.acceptance && (!resolution.brief || !resolution.options?.length)) invalid();
  tx.update(teamTasks)
    .set({
      version: task.version + 1,
      status: 'blocked',
      waiting: {
        ...waiting,
        audience: 'user',
        brief: resolution.brief,
        requestVersion: task.version + 1,
        requestType: resolution.requestType ?? 'decision',
        acceptance: resolution.acceptance,
        options: resolution.options,
      },
    })
    .where(eq(teamTasks.id, taskId))
    .run();
  return change(
    tx,
    row,
    { actor, state: 'forwarded', brief: resolution.brief, acceptance: resolution.acceptance },
    { current: true, options: resolution.options },
  );
}

function handle(tx: AppTransaction, task: Task, row: Row, command: Handle, actor: TeamActor) {
  const { resolution, teamId, requestKey } = command;
  const { state, history, resultVersion } = row.body;
  if (actor.kind !== 'agent') forbidden();
  const batch = activeReview(tx, actor.threadId);
  if (batch) {
    const ticket = batch.get(row.id);
    if (
      !ticket ||
      ticket.teamVersion !== command.expectedTeamVersion ||
      ticket.version + Number(resolution.action !== 'claim') !== row.version
    )
      conflict();
  }
  if (resolution.action === 'claim') {
    if (state !== 'pending') conflict();
    return change(tx, row, { actor, state: 'claimed', resultVersion });
  }
  if (state !== 'claimed' || !isDeepStrictEqual(history.at(-1)?.actor, actor)) conflict();
  if (resolution.action === 'request_info') {
    if (
      task.assigneeThreadId !== row.body.source.threadId ||
      task.status === 'cancelled' ||
      (!row.resultId && task.status === 'done')
    )
      conflict();
    return change(tx, row, { actor, state: 'needs_info', note: resolution.note, resultVersion });
  }
  if (resolution.action === 'keep') {
    if (!row.resultId && row.body.current) conflict();
    return change(tx, row, { actor, state: 'kept', note: resolution.note, resultVersion });
  }
  if (!row.resultId) return resolveQuestion(tx, task, row, command, actor);
  if (
    resolution.action !== 'forward' ||
    resolution.requestType ||
    resolution.brief ||
    resolution.options ||
    !resultVersion
  )
    invalid();
  const saved = setAudience(tx, {
    type: 'setResultAudience',
    teamId,
    requestKey,
    resultId: row.resultId,
    expectedVersion: resultVersion,
    audience: 'user',
  });
  if (!saved.changed) conflict();
  const version = saved.receipt.version;
  return change(
    tx,
    row,
    { actor, state: 'forwarded', resultVersion: version },
    { resultVersion: version },
  );
}

export function authorizeInbox(
  tx: AppTransaction,
  actor: TeamActor,
  command: Submit | Handle,
  directory: readonly TeamMember[],
  anchor?: TeamReportAnchor,
  prior?: Receipt,
): () => { changed: boolean; receipt: Receipt } {
  if (actor.kind !== 'agent') forbidden();
  const { teamId, taskId } = command;
  const { manager, agent, teamVersion } = accessTeam(tx, teamId, actor, directory);
  if (!agent || manager !== (command.type === 'handleInbox')) forbidden();
  const task =
    tx
      .select()
      .from(teamTasks)
      .where(and(eq(teamTasks.teamId, teamId), eq(teamTasks.id, taskId)))
      .get() ?? forbidden();
  if (!manager && task.assigneeThreadId !== agent.threadId) forbidden();
  const itemId = command.itemId ?? prior?.itemId;
  const row = itemId
    ? (tx
        .select()
        .from(teamInbox)
        .where(and(eq(teamInbox.id, itemId), eq(teamInbox.taskId, taskId)))
        .get() ?? (manager ? missing() : forbidden()))
    : undefined;
  if (prior?.itemId) {
    if (!row || prior.itemId !== row.id) conflict();
    match(prior.teamVersion!, teamVersion);
    match(prior.taskVersion!, task.version);
    match(prior.version, row.version);
  }
  return () => {
    match(command.expectedTaskVersion, task.version);
    if (command.type === 'handleInbox') match(command.expectedTeamVersion, teamVersion);
    if (row) match(command.expectedVersion!, row.version);
    const saved =
      command.type === 'submitRequest'
        ? submit(tx, task, command, { ...agent, ...anchor }, actor, row)
        : handle(tx, task, row ?? missing(), command, actor);
    const taskVersion = tx
      .select({ v: teamTasks.version })
      .from(teamTasks)
      .where(eq(teamTasks.id, taskId))
      .get()!.v;
    return {
      changed: true,
      receipt: {
        teamId,
        taskId,
        itemId: saved.id,
        version: saved.version,
        teamVersion,
        taskVersion,
        resultVersion: saved.body.resultVersion,
      },
    };
  };
}

/** Mirror legacy writes in their own transaction, including web decisions, without
 * replaying them or turning a progress update into a new inbox item. */
export function syncInbox(
  tx: AppTransaction,
  actor: TeamActor,
  command: TeamCommand,
  mutation: {
    receipt: Receipt;
    questionChanged?: boolean;
    reassigned?: boolean;
    leaderChanged?: boolean;
    correctedVersion?: number;
  },
) {
  const { teamId, taskId, resultId } = mutation.receipt;
  if (!teamId) return;
  if (command.type === 'updateTeam' || command.type === 'changeMember' || mutation.reassigned) {
    const rows = tx
      .select({ row: teamInbox, owner: teamTasks.assigneeThreadId })
      .from(teamInbox)
      .innerJoin(teamTasks, eq(teamTasks.id, teamInbox.taskId))
      .where(and(eq(teamTasks.teamId, teamId), taskId ? eq(teamTasks.id, taskId) : undefined))
      .all();
    for (const { row, owner } of rows) {
      const lost = mutation.reassigned || !owner;
      if (
        (lost && row.body.current) ||
        ((lost || mutation.leaderChanged) && row.body.state === 'claimed') ||
        (lost && row.body.state === 'needs_info')
      )
        change(tx, row, { actor, state: 'pending' }, lost ? { current: false } : {});
    }
    return;
  }
  if (!taskId) return;
  if (resultId && (command.type === 'publishResult' || command.type === 'setResultAudience')) {
    const { revision } = currentResult(tx, teamId, resultId);
    const row = tx.select().from(teamInbox).where(eq(teamInbox.resultId, resultId)).get();
    const { title: text, source } = revision.body;
    const resultVersion = revision.version;
    const state = revision.audience === 'leader' ? 'pending' : 'forwarded';
    if (row) change(tx, row, { actor, state, resultVersion }, { text, source, resultVersion });
    else if (state === 'pending')
      add(
        tx,
        taskId,
        { kind: 'result', text, source, resultVersion, state, history: [] },
        resultId,
      );
    return;
  }
  if (
    !mutation.questionChanged &&
    command.type !== 'setWaitingAudience' &&
    command.type !== 'decideTask'
  )
    return;
  const task = tx.select().from(teamTasks).where(eq(teamTasks.id, taskId)).get()!;
  // Corrections follow the previous decision version, never the text of the question.
  const row = mutation.correctedVersion
    ? tx
        .select()
        .from(teamInbox)
        .where(
          and(
            eq(teamInbox.taskId, taskId),
            sql`json_extract(${teamInbox.body}, '$.history[#-1].decisionVersion') = ${mutation.correctedVersion}`,
          ),
        )
        .get()
    : current(tx, taskId);
  if (command.type === 'decideTask') {
    if (row)
      change(
        tx,
        row,
        { actor, state: 'answered', decisionVersion: task.version },
        { current: false },
      );
    return;
  }
  const wait = task.waiting;
  if (command.type === 'setWaitingAudience' && row) {
    change(tx, row, {
      actor,
      state: command.audience === 'user' ? 'forwarded' : 'pending',
      brief: command.brief,
      acceptance: command.acceptance,
    });
    return;
  }
  if (row) {
    if (wait?.kind === 'user' && row.body.state !== 'forwarded') detach(tx, row);
    else
      change(
        tx,
        row,
        { actor, state: wait?.kind === 'user' ? 'pending' : 'withdrawn' },
        { current: false },
      );
  }
  if (wait?.kind === 'user' && wait.audience !== 'user') {
    const source = wait.source ?? task.source;
    const existing = tx
      .select()
      .from(teamInbox)
      .where(eq(teamInbox.taskId, taskId))
      .all()
      .find(
        ({ body }) =>
          body.kind === 'question' &&
          ['pending', 'claimed', 'needs_info'].includes(body.state) &&
          body.source.threadId === source.threadId &&
          body.text === wait.reason &&
          isDeepStrictEqual(body.options ?? [], wait.options ?? []),
      );
    if (existing) {
      // A previously submitted request may now also be blocking progress.
      // The task version fences the change of wait. Preserve the pending
      // ticket version so its original wake-up can still happen exactly once.
      tx.update(teamInbox)
        .set({
          body: { ...existing.body, current: true },
          version: existing.version + Number(existing.body.state !== 'pending'),
        })
        .where(eq(teamInbox.id, existing.id))
        .run();
      return true;
    } else
      add(tx, taskId, {
        kind: 'question',
        text: wait.reason,
        options: wait.options,
        source,
        state: 'pending',
        current: true,
        history: [],
      });
  }
}
