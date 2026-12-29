import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { asyncQuestionId, encodeQuestionReplies } from '../shared/async-questions.js';
import { AppError } from '../shared/errors.js';
import { isApprovalAction } from '../shared/thread-attention.js';
import { indexQuestionReplies } from '../shared/pending-questions.js';
import { operationSchema, resolveActionSchema } from '../shared/validation.js';
import type {
  DelegatedRequest,
  DelegatedSession,
  DelegationInbox,
  SubmitDelegatedDecision,
} from '../shared/delegations.js';
import type { PendingAction, ThreadView } from '../shared/types.js';
import type { CodexClient } from '../codex/types.js';
import type { QuestionTrackingStore } from './db/question-tracking.js';
import { isActive, type Projection } from './projection.js';
import { requestDigest, type OperationStore } from './db/operations.js';
import { operations } from './db/schema.js';
import { sessionCreationResult } from './session-creation.js';
import type { WorkspaceOwnership } from './workspaces.js';

export function delegationScope({ projectId, workspaceKey, cwd }: WorkspaceOwnership) {
  return requestDigest({ projectId, workspaceKey, cwd });
}

const origin = z.object({
  sourceThreadId: z.string().min(1),
  sourceTurnId: z.string().min(1),
  sourceCallId: z.string().min(1),
  sourceScope: z.string(),
  targetScope: z.string(),
});

/** No inference from MCP output, user-supplied metadata, titles or message traffic. */
export function delegationsFor(store: OperationStore, sourceThreadId: string, creationId?: string) {
  const rows = store.database
    .select({
      id: operations.clientOperationId,
      result: operations.result,
    })
    .from(operations)
    .where(
      and(
        eq(operations.kind, 'session.create'),
        eq(operations.state, 'acknowledged'),
        sql`json_extract(${operations.result}, '$.delegation.sourceThreadId') = ${sourceThreadId}`,
        creationId ? eq(operations.clientOperationId, creationId) : undefined,
      ),
    )
    .orderBy(desc(operations.createdAt), desc(operations.clientOperationId))
    .all();
  return rows.flatMap(({ id, result }) => {
    const saved = z.object({ delegation: origin }).safeParse(result);
    if (!saved.success) return [];
    const creation = sessionCreationResult(store, result);
    const { threadId, turnId } = creation;
    const prompt = store.get(creation.promptOperationId);
    if (
      !threadId ||
      !turnId ||
      threadId === sourceThreadId ||
      prompt?.kind !== 'turn.start' ||
      prompt.state !== 'acknowledged' ||
      prompt.target !== threadId
    )
      return [];
    return [{ id, threadId, ...saved.data.delegation }];
  });
}

export const delegatedDecisionSchema = operationSchema.extend({
  creationId: z.uuid(),
  version: z.string().regex(/^[a-f0-9]{64}$/),
  decision: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('action'), resolution: resolveActionSchema.shape.resolution }),
    z.strictObject({
      kind: z.literal('question'),
      answers: z.array(z.string().trim().min(1).max(10000)).min(1).max(100),
    }),
    z.strictObject({ kind: z.literal('retry'), confirm: z.literal(true) }),
  ]),
});

export const staleDelegation = () =>
  new AppError('DELEGATION_STALE', 'Review the original request again.', 409);

function identifiable(action: PendingAction) {
  switch (action.kind) {
    case 'questions':
      return (
        action.questions?.length &&
        action.questions.every((q) => !q.isSecret && q.id && q.question) &&
        new Set(action.questions.map((q) => q.id)).size === action.questions.length
      );
    case 'command':
      return action.command?.trim() && action.cwd;
    case 'permissions':
      return action.permissionRequest && action.cwd;
    case 'elicitation':
      return action.elicitation?.serverName && !action.elicitation.schemaError;
    case 'network':
      return (action.details as { network?: { host?: string } })?.network?.host;
    case 'file':
      return (action.details as { grantRoot?: string })?.grantRoot;
    default:
      return false;
  }
}

type Relationship = ReturnType<typeof delegationsFor>[number];

export class DelegatedRequests {
  constructor(
    private readonly store: OperationStore,
    private readonly projection: Projection,
    private readonly codex: CodexClient,
    private readonly tracking: QuestionTrackingStore,
    private readonly workspace: (id: string) => WorkspaceOwnership,
    private readonly assertManaged: (thread: ThreadView) => void,
  ) {}

  private thread(id: string, scope: string) {
    const current = this.projection.get(id);
    const owner = this.workspace(id);
    if (
      delegationScope(owner) !== scope ||
      current?.archived ||
      (current && (current.projectId !== owner.projectId || current.cwd !== owner.cwd))
    )
      throw staleDelegation();
    return { current, owner };
  }

  /** Return request payloads for just one selected child, never for the entire roster. */
  read(
    source: string,
    creationId?: string,
    options?: { claimed?: boolean; countsOnly?: boolean },
  ): DelegationInbox {
    const submitting = options?.claimed !== undefined;
    const inbox: DelegationInbox = { sessions: [], requests: [], unverified: false };
    const relationships = delegationsFor(this.store, source, submitting ? creationId : undefined);
    for (const relation of relationships) {
      try {
        const parent = this.thread(source, relation.sourceScope).current;
        if (!parent) throw staleDelegation();
        this.assertManaged(parent);
        const { current, owner } = this.thread(relation.threadId, relation.targetScope);
        const session: DelegatedSession = {
          creationId: relation.id,
          threadId: relation.threadId,
          projectId: owner.projectId,
          title: current?.title ?? '',
        };
        if (current) this.assertManaged(current);
        inbox.sessions.push(session);
        // Siblings contribute counts only. Never return their prompts or operations.
        const candidate: DelegationInbox = { sessions: [], requests: [], unverified: false };
        const selectable =
          !options?.countsOnly &&
          (creationId ? creationId === relation.id : !inbox.requests.length);
        if (current) {
          this.collect(candidate, relation, current, options?.claimed ?? false, !selectable);
          session.additionalCount = candidate.requests.filter(
            (row) => row.kind !== 'action' || !isApprovalAction(row.action),
          ).length;
          if (candidate.unverified) session.unverified = true;
        } else candidate.unverified = true;
        if (selectable && (!inbox.selected || creationId || candidate.requests.length)) {
          inbox.selected = session;
          inbox.requests = candidate.requests;
          inbox.unverified = candidate.unverified;
        }
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        if (creationId === relation.id) inbox.unverified = true;
      }
    }
    if (!inbox.selected) inbox.unverified = true;
    return inbox;
  }

  private collect(
    inbox: DelegationInbox,
    relation: Relationship,
    thread: ThreadView,
    submitting: boolean,
    countOnly: boolean,
  ) {
    const turn = thread.turns.at(-1);
    const marker = this.store.activeForThread(thread.id);
    const active = !!turn && isActive(turn.status);
    const epoch = this.codex.epoch;
    if (
      !turn ||
      turn.threadId !== thread.id ||
      thread.status === 'unknown' ||
      turn.status === 'unknown' ||
      (active
        ? marker?.turnId !== turn.id || marker.codexEpoch !== epoch || marker.state !== 'active'
        : marker || isActive(thread.status))
    )
      throw staleDelegation();
    const version = (payload: unknown) =>
      countOnly ? '' : requestDigest({ relation, epoch, turnId: turn.id, active, payload });
    for (const action of thread.actions) {
      if (action.status === 'responding') inbox.unverified = true;
      if (action.status !== 'pending') continue;
      if (
        !active ||
        action.codexEpoch !== epoch ||
        action.threadId !== thread.id ||
        action.turnId !== turn.id ||
        !identifiable(action)
      ) {
        inbox.unverified = true;
        continue;
      }
      inbox.requests.push({
        kind: 'action',
        version: version(action),
        turnId: turn.id,
        action: countOnly ? action : structuredClone(action),
      });
    }
    const tracking = this.tracking.states(thread.id);
    const replies = indexQuestionReplies(thread.turns);
    // A forwarded Agent message can start a later turn without answering a phase
    // question. Never steer an old question into a different active turn.
    for (const original of thread.turns) {
      if (original.status !== 'completed' && !(active && original === turn)) continue;
      for (const item of original.items) {
        if (item.type !== 'agentMessage' || !item.questions?.length) continue;
        const ids = item.questions.map((_, index) => asyncQuestionId(item.id, index));
        if (
          replies.has(item.id) ||
          ids.some((id) => replies.has(id) || tracking[id]?.status === 'dismissed') ||
          (!submitting && ids.some((id) => tracking[id]))
        ) {
          if (!ids.every((id) => replies.has(id) || tracking[id]?.status === 'dismissed'))
            inbox.unverified = true;
          continue;
        }
        if (
          (active && original !== turn) ||
          original.threadId !== thread.id ||
          !item.id ||
          item.questions.some((q) => !q.title.trim())
        ) {
          inbox.unverified = true;
          continue;
        }
        const payload = { turnId: original.id, itemId: item.id, questions: item.questions };
        inbox.requests.push({
          kind: 'question',
          version: version(payload),
          latestTurnId: turn.id,
          active,
          ...payload,
        });
      }
    }
    for (const denial of this.codex.listGuardianDenials?.(thread.id) ?? []) {
      const review = denial.review;
      const evidence = turn.items.find((i) => i.autoReview?.reviewId === denial.id)?.autoReview;
      // Tool names and file lists alone cannot verify arguments or patch contents.
      if (
        active ||
        !this.codex.approveGuardianDenial ||
        turn.id !== denial.turnId ||
        review.status !== 'denied' ||
        review.reviewId !== denial.id ||
        !review.targetItemId ||
        !['command', 'execve', 'networkAccess'].includes(review.presentation?.kind ?? '') ||
        !evidence ||
        requestDigest(evidence) !== requestDigest(review)
      ) {
        inbox.unverified = true;
        continue;
      }
      inbox.requests.push({ kind: 'retry', version: version(denial), turnId: turn.id, denial });
    }
  }

  require(source: string, input: SubmitDelegatedDecision, claimed = false) {
    const { selected, requests } = this.read(source, input.creationId, { claimed });
    const request = requests.find((row) => row.version === input.version);
    if (!selected || !request || request.kind !== input.decision.kind) throw staleDelegation();
    return { threadId: selected.threadId, request };
  }
}

type Phase = Extract<DelegatedRequest, { kind: 'question' }>;

export function phaseReply(request: Phase, answers: string[]) {
  if (answers.length !== request.questions.length) throw staleDelegation();
  const text = encodeQuestionReplies(
    request.questions.map(({ title }, index) => ({
      questionItemId: asyncQuestionId(request.itemId, index),
      question: title,
      answer: answers[index]!,
    })),
  );
  if (text.length > 100000) throw new AppError('VALIDATION_ERROR', 'Reply is too long.');
  return text;
}

/** Called against the very same native read used to claim these answers. */
export function verifyPhase(history: ThreadView, threadId: string, request: Phase) {
  const turn = history.turns.find((t) => t.id === request.turnId);
  const latest = history.turns.at(-1);
  const matches = history.turns.flatMap((t) =>
    t.items.filter((item) => item.type === 'agentMessage' && item.id === request.itemId),
  );
  if (
    history.id !== threadId ||
    history.archived ||
    history.historyTruncated ||
    history.status === 'unknown' ||
    !turn ||
    latest?.id !== request.latestTurnId ||
    latest.threadId !== threadId ||
    turn.threadId !== threadId ||
    (request.active
      ? latest !== turn || !isActive(turn.status)
      : turn.status !== 'completed' ||
        isActive(history.status) ||
        history.turns.some((t) => isActive(t.status))) ||
    matches.length !== 1 ||
    !turn.items.includes(matches[0]!) ||
    requestDigest(matches[0]!.questions) !== requestDigest(request.questions)
  )
    throw staleDelegation();
}
