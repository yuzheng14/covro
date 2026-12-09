import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { SessionMessageStatus } from '../../shared/session-message.js';
import type { ItemView, TurnView } from '../../shared/types.js';
import type { AppDatabase } from './index.js';
import { operations, pendingUserMessages, sessionMessages } from './schema.js';

type Message = typeof sessionMessages.$inferSelect;
type MessageReceipt = { turnId: string; delivery: 'start' | 'steer' };

export class SessionMessageStore {
  constructor(private readonly database: AppDatabase) {}

  record(message: Omit<Message, 'observedTurnId'>): void {
    this.database.insert(sessionMessages).values(message).run();
  }

  private receipts() {
    return this.database
      .select({
        message: sessionMessages,
        state: operations.state,
        error: operations.error,
        result: operations.result,
        pending: pendingUserMessages.status,
        pendingTurnId: pendingUserMessages.turnId,
      })
      .from(sessionMessages)
      .innerJoin(operations, eq(operations.clientOperationId, sessionMessages.operationId))
      .leftJoin(pendingUserMessages, eq(pendingUserMessages.id, sessionMessages.operationId));
  }

  receipt(operationId: string) {
    const row = this.receipts().where(eq(sessionMessages.operationId, operationId)).get();
    if (row) return messageReceipt(row);
  }

  sourcesWithUnconfirmedInput(threadId: string, turnId: string): string[] {
    return this.database
      .selectDistinct({ source: sessionMessages.sourceThreadId })
      .from(pendingUserMessages)
      .innerJoin(sessionMessages, eq(pendingUserMessages.id, sessionMessages.operationId))
      .where(
        and(
          eq(pendingUserMessages.threadId, threadId),
          eq(pendingUserMessages.turnId, turnId),
          eq(pendingUserMessages.status, 'unknown'),
        ),
      )
      .all()
      .map(({ source }) => source);
  }

  /** Decorate history by native identity. Text and tool result contents grant no provenance. */
  history(threadId: string, turns: TurnView[], onObserved: (sourceThreadId: string) => void) {
    const ids = turns.flatMap((turn) =>
      turn.items.flatMap((item) =>
        item.type === 'mcpToolCall'
          ? [item.id]
          : item.type === 'userMessage' && item.clientId
            ? [item.clientId]
            : [],
      ),
    );
    if (!ids.length) return turns;
    const itemIds = sql`(select value from json_each(${JSON.stringify(ids)}))`;
    const rows = this.receipts()
      .where(
        or(
          and(
            eq(sessionMessages.sourceThreadId, threadId),
            sql`${sessionMessages.sourceCallId} in ${itemIds}`,
          ),
          and(
            eq(sessionMessages.targetThreadId, threadId),
            sql`${sessionMessages.operationId} in ${itemIds}`,
          ),
        ),
      )
      .all();
    if (!rows.length) return turns;
    const incoming = new Map(
      rows
        .filter((row) => row.message.targetThreadId === threadId)
        .map((row) => [row.message.operationId, row]),
    );
    const outgoing = new Map(
      rows
        .filter((row) => row.message.sourceThreadId === threadId)
        .map((row) => [row.message.sourceCallId, row]),
    );
    return turns.map((turn) => {
      let decorated = false;
      const items = turn.items.map((item): ItemView => {
        const received =
          item.type === 'userMessage' && item.clientId ? incoming.get(item.clientId) : undefined;
        const sent = item.type === 'mcpToolCall' ? outgoing.get(item.id) : undefined;
        const row = received ?? sent;
        if (!row) return item;
        const { message } = row;
        if (received) {
          const receipt = messageReceipt(row);
          if (
            row.state === 'accepted' ||
            row.state === 'failed' ||
            (receipt.turnId && receipt.turnId !== turn.id)
          )
            return item;
          if (
            !message.observedTurnId &&
            this.database
              .update(sessionMessages)
              .set({ observedTurnId: turn.id })
              .where(
                and(
                  eq(sessionMessages.operationId, message.operationId),
                  isNull(sessionMessages.observedTurnId),
                ),
              )
              .run().changes
          ) {
            message.observedTurnId = turn.id;
            onObserved(message.sourceThreadId);
          }
        } else if (message.sourceTurnId !== turn.id) return item;
        decorated = true;
        return {
          ...item,
          text: message.body,
          questionReplies: undefined,
          sessionMessage: {
            kind: message.kind,
            sourceThreadId: message.sourceThreadId,
            targetThreadId: message.targetThreadId,
            direction: received ? 'incoming' : 'outgoing',
            status: received ? 'delivered' : messageReceipt(row).status,
          },
        };
      });
      return decorated ? { ...turn, items } : turn;
    });
  }
}

function messageReceipt(row: {
  message: Message;
  result: unknown;
  state: typeof operations.$inferSelect.state;
  error: typeof operations.$inferSelect.error;
  pending: typeof pendingUserMessages.$inferSelect.status | null;
  pendingTurnId: string | null;
}) {
  const result = row.result as MessageReceipt | null;
  let status: SessionMessageStatus;
  if (row.message.observedTurnId) status = 'delivered';
  else if (row.state === 'acknowledged')
    status =
      result?.delivery === 'start' ? 'delivered' : row.pending === 'unknown' ? 'unknown' : 'queued';
  else if (row.state === 'failed' || row.state === 'unknown') status = row.state;
  else status = 'pending';
  return {
    status,
    targetThreadId: row.message.targetThreadId,
    turnId: row.message.observedTurnId ?? result?.turnId ?? row.pendingTurnId ?? undefined,
    error: status === 'failed' || status === 'unknown' ? row.error : undefined,
  };
}
