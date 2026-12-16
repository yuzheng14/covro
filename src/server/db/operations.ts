import { AppError } from '../../shared/errors.js';
import { nullLogger, type Logger } from '../../logging/logger.js';
import { errorFields } from '../../logging/fields.js';
import { createHash } from 'node:crypto';
import { and, asc, eq, getTableColumns, isNull, ne, or } from 'drizzle-orm';
import type { AppDatabase, AppTransaction } from './index.js';
import { executionMarkers, operations, pendingUserMessages, threadLinks } from './schema.js';
import type { ApiError, ItemView, PendingUserMessage } from '../../shared/types.js';

export type OperationRow = typeof operations.$inferSelect;
export type ExecutionMarker = typeof executionMarkers.$inferSelect;
export type ThreadLink = typeof threadLinks.$inferSelect;

const messageIdentity = {
  operationId: pendingUserMessages.id,
  threadId: pendingUserMessages.threadId,
  turnId: pendingUserMessages.turnId,
};

export class StoreConflict extends Error {
  constructor(
    public readonly code: 'OPERATION_CONFLICT' | 'THREAD_BUSY',
    message: string,
    public readonly threadId?: string,
  ) {
    super(message);
  }
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function requestDigest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

/** Every transaction is synchronous; no process/network work occurs inside one. */
export class OperationStore {
  constructor(
    public readonly database: AppDatabase,
    private readonly logger: Logger = nullLogger,
  ) {}

  accept(
    clientOperationId: string,
    kind: string,
    target: string,
    request: unknown,
    acknowledged?: { projectId: string | null; result: unknown },
  ): { operation: OperationRow; inserted: boolean } {
    const digest = requestDigest(request);
    return this.database.transaction((tx) => {
      const now = Date.now();
      const inserted =
        tx
          .insert(operations)
          .values({
            clientOperationId,
            kind,
            target,
            requestDigest: digest,
            state: acknowledged ? 'acknowledged' : 'accepted',
            projectId: acknowledged?.projectId,
            result: acknowledged?.result,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing({ target: operations.clientOperationId })
          .run().changes === 1;
      const operation = tx
        .select()
        .from(operations)
        .where(eq(operations.clientOperationId, clientOperationId))
        .get();
      if (!operation) throw new Error('Operation insert did not persist');
      if (
        operation.kind !== kind ||
        operation.target !== target ||
        operation.requestDigest !== digest
      ) {
        throw new StoreConflict('OPERATION_CONFLICT', '同一操作 ID 已用于不同的请求');
      }
      return { operation, inserted };
    });
  }

  get(id: string): OperationRow | undefined {
    return this.database
      .select()
      .from(operations)
      .where(eq(operations.clientOperationId, id))
      .get();
  }

  associateProject(id: string, projectId: string | null): void {
    this.database
      .update(operations)
      .set({ projectId })
      .where(and(eq(operations.clientOperationId, id), eq(operations.state, 'accepted')))
      .run();
  }

  /** Includes older rows whose project can be recovered from their stable target/link. */
  pendingProjectOperations(projectId: string | null): OperationRow[] {
    return this.database
      .select()
      .from(operations)
      .where(
        or(
          eq(operations.state, 'accepted'),
          eq(operations.state, 'dispatching'),
          and(eq(operations.state, 'unknown'), isNull(operations.reconciledAt)),
        ),
      )
      .all()
      .filter((operation) => {
        if (
          ![
            'session.create',
            'thread.create',
            'thread.resume',
            'thread.fork',
            'thread.continue',
            'thread.archive',
            'thread.rename',
          ].includes(operation.kind)
        )
          return false;
        const owner =
          operation.projectId ??
          (operation.kind === 'thread.create' || operation.kind === 'session.create'
            ? operation.target === '@unassigned'
              ? null
              : operation.target
            : this.getThreadLink(operation.target)?.projectId);
        return owner === projectId;
      });
  }

  // Only a failed Web submission is replaceable. Never consume a receipt, a
  // possibly delivered intent, an Agent message, or a different thread's row.
  requireFailedMessage(
    threadId: string,
    id: string,
    db: AppDatabase | AppTransaction = this.database,
  ) {
    const row = db
      .select({ item: pendingUserMessages.item })
      .from(pendingUserMessages)
      .innerJoin(operations, eq(operations.clientOperationId, pendingUserMessages.id))
      .where(
        and(
          eq(pendingUserMessages.id, id),
          eq(pendingUserMessages.threadId, threadId),
          eq(operations.target, threadId),
          eq(pendingUserMessages.status, 'failed'),
          eq(operations.state, 'failed'),
          or(eq(operations.kind, 'turn.start'), eq(operations.kind, 'turn.steer')),
        ),
      )
      .get();
    if (
      !row ||
      row.item.type !== 'userMessage' ||
      row.item.sessionMessage ||
      row.item.questionReplies?.length
    )
      throw new AppError(
        'FAILED_MESSAGE_CHANGED',
        'This failed message is no longer available.',
        409,
      );
  }

  removeFailedMessage(threadId: string, id: string, tx?: AppTransaction): void {
    if (!tx)
      return this.database.transaction((transaction) =>
        this.removeFailedMessage(threadId, id, transaction),
      );
    this.requireFailedMessage(threadId, id, tx);
    tx.delete(pendingUserMessages).where(eq(pendingUserMessages.id, id)).run();
  }

  requireUnknownSteer(
    threadId: string,
    id: string,
    turnId: string,
    db: AppDatabase | AppTransaction = this.database,
  ) {
    const row = db
      .select({ item: pendingUserMessages.item })
      .from(pendingUserMessages)
      .innerJoin(operations, eq(operations.clientOperationId, pendingUserMessages.id))
      .where(
        and(
          eq(pendingUserMessages.threadId, threadId),
          eq(pendingUserMessages.id, id),
          eq(pendingUserMessages.turnId, turnId),
          eq(pendingUserMessages.status, 'unknown'),
          eq(operations.target, threadId),
          eq(operations.kind, 'turn.steer'),
          or(eq(operations.state, 'acknowledged'), eq(operations.state, 'unknown')),
        ),
      )
      .get();
    if (
      !row ||
      row.item.type !== 'userMessage' ||
      row.item.sessionMessage ||
      row.item.questionReplies?.length
    )
      throw new AppError(
        'INTERRUPTED_MESSAGE_CHANGED',
        'Message state changed. Refresh the session.',
        409,
      );
  }

  removeUnknownSteer(threadId: string, id: string, turnId: string, tx?: AppTransaction): void {
    if (!tx)
      return this.database.transaction((transaction) =>
        this.removeUnknownSteer(threadId, id, turnId, transaction),
      );
    this.requireUnknownSteer(threadId, id, turnId, tx);
    tx.delete(pendingUserMessages).where(eq(pendingUserMessages.id, id)).run();
  }

  dispatch(
    id: string,
    marker?: { threadId: string; workspaceKey: string; codexEpoch: string },
    message?: Pick<PendingUserMessage, 'threadId' | 'turnId' | 'item'>,
    beforeDispatch?: (tx: AppTransaction) => void,
    replaceFailedId?: string,
    interrupted?: { id: string; turnId: string },
  ): void {
    this.database.transaction((tx) => {
      if (marker) {
        const occupied = tx
          .select()
          .from(executionMarkers)
          .where(
            and(isNull(executionMarkers.endedAt), eq(executionMarkers.threadId, marker.threadId)),
          )
          .get();
        if (occupied)
          throw new StoreConflict(
            'THREAD_BUSY',
            '该会话的上一轮执行尚未结束，请追加要求或等待结束',
            occupied.threadId,
          );
      }
      beforeDispatch?.(tx);
      if (message && interrupted)
        this.removeUnknownSteer(message.threadId, interrupted.id, interrupted.turnId, tx);
      if (message && replaceFailedId)
        this.removeFailedMessage(message.threadId, replaceFailedId, tx);
      const updated = tx
        .update(operations)
        .set({ state: 'dispatching', updatedAt: Date.now() })
        .where(and(eq(operations.clientOperationId, id), eq(operations.state, 'accepted')))
        .run();
      if (updated.changes !== 1)
        throw new StoreConflict('OPERATION_CONFLICT', '操作已经派发或结束');
      if (marker)
        tx.insert(executionMarkers)
          .values({ operationId: id, ...marker, state: 'active', createdAt: Date.now() })
          .run();
      if (message)
        tx.insert(pendingUserMessages)
          .values({ ...message, id, status: 'submitting', createdAt: Date.now() })
          .run();
    });
    this.logger.info('operation.dispatched', { operationId: id, state: 'dispatching' });
    if (message)
      this.logger.info('user_message.pending', {
        operationId: id,
        threadId: message.threadId,
        turnId: message.turnId,
        state: 'submitting',
      });
  }

  /** Save child operation references before a multi-step operation starts any effects. */
  checkpoint(id: string, result: unknown): void {
    this.database
      .update(operations)
      .set({ result, updatedAt: Date.now() })
      .where(and(eq(operations.clientOperationId, id), eq(operations.state, 'dispatching')))
      .run();
  }

  acknowledge(id: string, result: unknown, turnId?: string): OperationRow {
    const messages = this.database.transaction((tx) => {
      tx.update(operations)
        .set({ state: 'acknowledged', result, error: null, updatedAt: Date.now() })
        .where(and(eq(operations.clientOperationId, id), eq(operations.state, 'dispatching')))
        .run();
      if (turnId !== undefined)
        tx.update(executionMarkers)
          .set({ turnId })
          .where(eq(executionMarkers.operationId, id))
          .run();
      return tx
        .update(pendingUserMessages)
        .set({ status: 'submitted', ...(turnId ? { turnId } : {}) })
        .where(and(eq(pendingUserMessages.id, id), eq(pendingUserMessages.status, 'submitting')))
        .returning(messageIdentity)
        .all();
    });
    for (const message of messages)
      this.logger.info('user_message.submitted', { ...message, state: 'submitted' });
    return this.get(id)!;
  }

  /** Retained native tool output can prove a restart turn was started after a lost receipt. */
  confirmRestartContinuation(id: string, threadId: string, turnId: string): boolean {
    return this.database.transaction((tx) => {
      const result = tx
        .update(operations)
        .set({
          state: 'acknowledged',
          result: { threadId, turnId },
          error: null,
          updatedAt: Date.now(),
        })
        .where(
          and(
            eq(operations.clientOperationId, id),
            eq(operations.kind, 'service.restart.resume'),
            eq(operations.target, threadId),
            eq(operations.state, 'unknown'),
          ),
        )
        .run();
      if (!result.changes) return false;
      tx.update(executionMarkers)
        .set({ turnId })
        .where(and(eq(executionMarkers.operationId, id), isNull(executionMarkers.endedAt)))
        .run();
      return true;
    });
  }

  confirmWorkspaceCreation(id: string, threadId: string): OperationRow {
    const operation = this.get(id)!;
    this.database
      .update(operations)
      .set({
        state: 'acknowledged',
        error: null,
        updatedAt: Date.now(),
        result: {
          threadId,
          ...(operation.kind === 'thread.fork' ? { forkedFromId: operation.target } : {}),
        },
      })
      .where(and(eq(operations.clientOperationId, id), eq(operations.state, 'unknown')))
      .run();
    return this.get(id)!;
  }

  fail(id: string, error: ApiError, uncertain = false): OperationRow {
    const messages = this.database.transaction((tx) => {
      const changed = tx
        .update(operations)
        .set({ state: uncertain ? 'unknown' : 'failed', error, updatedAt: Date.now() })
        .where(
          and(
            eq(operations.clientOperationId, id),
            or(eq(operations.state, 'accepted'), eq(operations.state, 'dispatching')),
          ),
        )
        .run();
      // A late rejection must not turn an already-recovered unknown execution into a release.
      if (changed.changes === 0) return [];
      const messages = tx
        .update(pendingUserMessages)
        .set({ status: uncertain ? 'unknown' : 'failed' })
        .where(eq(pendingUserMessages.id, id))
        .returning(messageIdentity)
        .all();
      tx.update(executionMarkers)
        .set(uncertain ? { state: 'unknown' } : { state: 'terminal', endedAt: Date.now() })
        .where(and(eq(executionMarkers.operationId, id), isNull(executionMarkers.endedAt)))
        .run();
      return messages;
    });
    for (const message of messages)
      this.logger.warn(uncertain ? 'user_message.unknown' : 'user_message.failed', {
        ...message,
        state: uncertain ? 'unknown' : 'failed',
        uncertain,
        ...errorFields(error),
      });
    return this.get(id)!;
  }

  /** Includes acknowledged requests with unfinished turns; none of these are retried. */
  recover(): void {
    this.logger.info('operation.recovery_started');
    const messages = this.database.transaction((tx) => {
      const messages = tx
        .update(pendingUserMessages)
        .set({ status: 'unknown' })
        .where(
          and(ne(pendingUserMessages.status, 'failed'), ne(pendingUserMessages.status, 'unknown')),
        )
        .returning(messageIdentity)
        .all();
      tx.update(operations)
        .set({
          state: 'failed',
          error: { code: 'NOT_DISPATCHED', message: '服务在派发前停止；操作没有执行' },
          updatedAt: Date.now(),
        })
        .where(eq(operations.state, 'accepted'))
        .run();
      tx.update(operations)
        .set({
          state: 'unknown',
          error: { code: 'RESULT_UNKNOWN', message: '运行时已停止，提交结果需要核对' },
          updatedAt: Date.now(),
        })
        .where(eq(operations.state, 'dispatching'))
        .run();
      tx.update(executionMarkers)
        .set({ state: 'unknown' })
        .where(isNull(executionMarkers.endedAt))
        .run();
      return messages;
    });
    for (const message of messages)
      this.logger.warn('user_message.unknown', {
        ...message,
        state: 'unknown',
        reason: 'runtime_recovery',
      });
  }

  activeMarkers(): ExecutionMarker[] {
    return this.database
      .select()
      .from(executionMarkers)
      .where(isNull(executionMarkers.endedAt))
      .all();
  }

  unresolvedOperations(): OperationRow[] {
    return this.database
      .select()
      .from(operations)
      .where(
        or(
          eq(operations.state, 'accepted'),
          eq(operations.state, 'dispatching'),
          and(
            eq(operations.state, 'unknown'),
            isNull(operations.reconciledAt),
            // A restart receipt is verified by the durable supervisor status, not a Codex turn.
            ne(operations.kind, 'service.restart'),
          ),
        ),
      )
      .all();
  }

  capacityRetryTurns(threadId: string): Map<string, string> {
    const rows = this.database
      .select({ result: operations.result })
      .from(operations)
      .where(and(eq(operations.target, threadId), eq(operations.kind, 'turn.start')))
      .all();
    const links = new Map<string, string>();
    for (const { result } of rows) {
      if (typeof result !== 'object' || result === null) continue;
      const value = result as { turnId?: unknown; retryOf?: unknown };
      if (typeof value.turnId === 'string' && typeof value.retryOf === 'string')
        links.set(value.turnId, value.retryOf);
    }
    return links;
  }

  marker(operationId: string): ExecutionMarker | undefined {
    return this.database
      .select()
      .from(executionMarkers)
      .where(eq(executionMarkers.operationId, operationId))
      .get();
  }

  activeForThread(threadId: string): ExecutionMarker | undefined {
    return this.database
      .select()
      .from(executionMarkers)
      .where(and(eq(executionMarkers.threadId, threadId), isNull(executionMarkers.endedAt)))
      .get();
  }

  attachTurn(operationId: string, turnId: string): void {
    this.database
      .update(pendingUserMessages)
      .set({ turnId })
      .where(and(eq(pendingUserMessages.id, operationId), isNull(pendingUserMessages.turnId)))
      .run();
    this.database
      .update(executionMarkers)
      .set({ turnId })
      .where(and(eq(executionMarkers.operationId, operationId), isNull(executionMarkers.endedAt)))
      .run();
  }

  finishTurn(threadId: string, turnId: string, codexEpoch: string): void {
    const messages = this.database
      .update(pendingUserMessages)
      .set({ status: 'unknown' })
      .where(
        and(
          eq(pendingUserMessages.threadId, threadId),
          eq(pendingUserMessages.turnId, turnId),
          ne(pendingUserMessages.status, 'failed'),
          ne(pendingUserMessages.status, 'unknown'),
        ),
      )
      .returning(messageIdentity)
      .all();
    for (const message of messages)
      this.logger.warn('user_message.unknown', {
        ...message,
        codexEpoch,
        state: 'unknown',
        reason: 'turn_finished',
      });
    const changed = this.database
      .update(executionMarkers)
      .set({ state: 'terminal', endedAt: Date.now() })
      .where(
        and(
          eq(executionMarkers.threadId, threadId),
          eq(executionMarkers.turnId, turnId),
          eq(executionMarkers.codexEpoch, codexEpoch),
          isNull(executionMarkers.endedAt),
        ),
      )
      .run();
    if (changed.changes) this.logger.info('execution.finished', { threadId, turnId, codexEpoch });
  }

  pendingMessages(
    threadId: string,
    isInterrupted?: (turnId: string) => boolean,
  ): PendingUserMessage[] {
    return this.database
      .select({
        ...getTableColumns(pendingUserMessages),
        operationKind: operations.kind,
        operationState: operations.state,
        startedTurn: executionMarkers.operationId,
      })
      .from(pendingUserMessages)
      .innerJoin(operations, eq(operations.clientOperationId, pendingUserMessages.id))
      .leftJoin(executionMarkers, eq(executionMarkers.operationId, pendingUserMessages.id))
      .where(eq(pendingUserMessages.threadId, threadId))
      .orderBy(asc(pendingUserMessages.createdAt), asc(pendingUserMessages.id))
      .all()
      .map(({ turnId, operationKind, operationState, startedTurn, ...message }) => ({
        ...message,
        ...(message.status === 'unknown' &&
        turnId &&
        operationKind === 'turn.steer' &&
        (operationState === 'acknowledged' || operationState === 'unknown') &&
        message.item.type === 'userMessage' &&
        !message.item.sessionMessage &&
        !message.item.questionReplies?.length &&
        isInterrupted?.(turnId)
          ? { recovery: 'server' as const, interrupted: true as const }
          : {}),
        ...(message.status === 'failed' &&
        operationState === 'failed' &&
        (operationKind === 'turn.start' || operationKind === 'turn.steer') &&
        message.item.type === 'userMessage' &&
        !message.item.sessionMessage &&
        !message.item.questionReplies?.length
          ? { recovery: 'server' as const }
          : {}),
        kind:
          operationKind === 'turn.steer' || (operationKind === 'session.message' && !startedTurn)
            ? 'steer'
            : 'start',
        ...(turnId ? { turnId } : {}),
      }));
  }

  /** Only a matching native item confirms delivery. Receipts and terminal turns do not. */
  confirmMessage(threadId: string, turnId: string, item: ItemView): void {
    if (item.type !== 'userMessage' || !item.clientId) return;
    const changed = this.database
      .delete(pendingUserMessages)
      .where(
        and(
          eq(pendingUserMessages.id, item.clientId),
          eq(pendingUserMessages.threadId, threadId),
          or(isNull(pendingUserMessages.turnId), eq(pendingUserMessages.turnId, turnId)),
        ),
      )
      .run();
    if (changed.changes)
      this.logger.info('user_message.confirmed', {
        operationId: item.clientId,
        threadId,
        turnId,
      });
  }

  /** Keys the release to the original execution; an old decision cannot unlock a later turn. */
  reconcile(targetOperationId: string, reconciliationOperationId: string): void {
    this.database.transaction((tx) => {
      const now = Date.now();
      tx.update(operations)
        .set({ reconciledAt: now, reconciliationDecision: 'confirmed-ended' })
        .where(
          and(eq(operations.clientOperationId, targetOperationId), isNull(operations.reconciledAt)),
        )
        .run();
      tx.update(executionMarkers)
        .set({ state: 'reconciled', endedAt: now, reconciledAt: now, reconciliationOperationId })
        .where(
          and(
            eq(executionMarkers.operationId, targetOperationId),
            isNull(executionMarkers.endedAt),
          ),
        )
        .run();
      tx.update(operations)
        .set({
          state: 'acknowledged',
          result: { targetOperationId, decision: 'confirmed-ended', reconciledAt: now },
          updatedAt: now,
        })
        .where(
          and(
            eq(operations.clientOperationId, reconciliationOperationId),
            eq(operations.state, 'dispatching'),
          ),
        )
        .run();
    });
    this.logger.info('operation.reconciled', {
      operationId: targetOperationId,
      jobId: reconciliationOperationId,
    });
  }

  linkThread(link: Omit<ThreadLink, 'updatedAt'>): void {
    this.database
      .insert(threadLinks)
      .values({ ...link, updatedAt: Date.now() })
      .onConflictDoUpdate({ target: threadLinks.threadId, set: { ...link, updatedAt: Date.now() } })
      .run();
  }

  getThreadLink(threadId: string): ThreadLink | undefined {
    return this.database.select().from(threadLinks).where(eq(threadLinks.threadId, threadId)).get();
  }
}
