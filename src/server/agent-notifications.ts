import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { ItemView, TurnView } from '../shared/types.js';
import type { AppDatabase } from './db/index.js';
import { requestDigest } from './db/operations.js';
import { operations } from './db/schema.js';
import { hashedOperationKey } from './mcp/tools.js';

export const notifyUserInput = z
  .object({
    title: z
      .string()
      .max(120)
      .refine((value) => Boolean(value.trim()), 'Title is required'),
    message: z
      .string()
      .max(600)
      .refine((value) => Boolean(value.trim()), 'Message is required'),
    request_key: z
      .string()
      .uuid()
      .optional()
      .describe('Reuse this key and identical content to retry the same notification.'),
  })
  .strict();

export function notificationIdentity(threadId: string, itemId: string, key?: string) {
  const requestKey = key ?? hashedOperationKey('covro.agent.notification.native', threadId, itemId);
  return { requestKey, id: hashedOperationKey('covro.agent.notification', threadId, requestKey) };
}

const call = z.object({ tool: z.literal('notify_user'), arguments: notifyUserInput });
const source = z.object({ threadId: z.string(), turnId: z.string(), itemId: z.string() });

/**
 * Only the original accepted call can become a notice. Re-read its content from
 * the authorized native page, never from a tool result or a second text store.
 */
export function withAgentNotifications(database: AppDatabase, threadId: string, turns: TurnView[]) {
  const candidates = [];
  for (const turn of turns) {
    for (const item of turn.items) {
      if (
        item.type !== 'mcpToolCall' ||
        (item.details as { tool?: unknown } | null)?.tool !== 'notify_user'
      )
        continue;
      const parsed = call.safeParse(item.details);
      if (!parsed.success) continue;
      const { title, message, request_key } = parsed.data.arguments;
      const { id } = notificationIdentity(threadId, item.id, request_key);
      candidates.push({ turn, item, id, title, message });
    }
  }
  if (!candidates.length) return turns;

  const ids = JSON.stringify(candidates.map((c) => c.id));
  const rows = database
    .select({
      id: operations.clientOperationId,
      result: operations.result,
      digest: operations.requestDigest,
    })
    .from(operations)
    .where(
      and(
        sql`${operations.clientOperationId} in (select value from json_each(${ids}))`,
        eq(operations.target, threadId),
        eq(operations.kind, 'agent.notification'),
        eq(operations.state, 'acknowledged'),
      ),
    )
    .all();
  const receipts = new Map(rows.map((row) => [row.id, row]));
  const decorated = new Map<ItemView, ItemView>();
  for (const { turn, item, id, title, message } of candidates) {
    const receipt = receipts.get(id);
    if (!receipt) continue;
    const location = source.safeParse(receipt.result);
    if (
      !location.success ||
      location.data.threadId !== threadId ||
      location.data.turnId !== turn.id ||
      location.data.itemId !== item.id ||
      receipt.digest !== requestDigest({ title, message })
    )
      continue;
    decorated.set(item, { ...item, agentNotification: { id, title, message } });
    receipts.delete(id);
  }
  if (!decorated.size) return turns;
  return turns.map((turn) =>
    turn.items.some((item) => decorated.has(item))
      ? { ...turn, items: turn.items.map((item) => decorated.get(item) ?? item) }
      : turn,
  );
}
