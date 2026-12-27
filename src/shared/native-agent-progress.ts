import { z } from 'zod';
import type { TurnView } from './types.js';

const id = z.string().trim().min(1);
const time = z.number().int().nonnegative().nullish();
const agentState = z.object({
  status: z.enum([
    'pendingInit',
    'running',
    'interrupted',
    'completed',
    'errored',
    'shutdown',
    'notFound',
  ]),
  message: z.string().nullish(),
});
const nativeItem = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('collabAgentToolCall'),
    id,
    senderThreadId: id,
    receiverThreadIds: z.array(id),
    agentsStates: z.record(id, agentState).default({}),
    tool: id,
    status: z.enum(['inProgress', 'completed', 'failed', 'interrupted']),
  }),
  z.object({
    type: z.literal('subAgentActivity'),
    id,
    agentThreadId: id,
    agentPath: id.nullish(),
    kind: z.enum(['started', 'interacted', 'interrupted', 'completed']),
    startedAtMs: time,
    completedAtMs: time,
  }),
]);

export interface NativeAgentProgress {
  threadId: string;
  turnId: string;
  agentThreadId: string;
  agentPath?: string;
  itemIds: string[];
  /** Last explicit observation. A started activity alone does not prove the agent is still running. */
  status: z.infer<typeof agentState>['status'] | 'started' | 'unknown';
  result?: string;
  error?: string;
  /** Elapsed time between two distinct V2 lifecycle observations, never a tool duration. */
  durationMs?: number;
}

/** Read one parent turn in item order. Never follow a child thread or parse internal messages. */
export function nativeAgentProgress(
  turn: Pick<TurnView, 'threadId' | 'id' | 'items'>,
): NativeAgentProgress[] {
  const items = new Map<string, z.infer<typeof nativeItem>>();
  for (const item of turn.items) {
    if (item.truncated || (item.type !== 'collabAgentToolCall' && item.type !== 'subAgentActivity'))
      continue;
    const parsed = nativeItem.safeParse(item.details);
    if (!parsed.success || parsed.data.type !== item.type || parsed.data.id !== item.id) continue;
    const data = parsed.data;
    if (data.type === 'collabAgentToolCall' && data.senderThreadId !== turn.threadId) continue;
    // A late item/started replay must not overwrite an already completed call.
    const previous = items.get(item.id);
    if (previous?.type === 'collabAgentToolCall' && previous.status !== 'inProgress') continue;
    if (previous?.type === 'subAgentActivity' && previous.completedAtMs != null) continue;
    items.set(item.id, data);
  }

  const rows = new Map<string, NativeAgentProgress>();
  const starts = new Map<string, number>();
  function record(agentThreadId: string, itemId: string) {
    const row: NativeAgentProgress = rows.get(agentThreadId) ?? {
      threadId: turn.threadId,
      turnId: turn.id,
      agentThreadId,
      status: 'unknown',
      itemIds: [],
    };
    row.itemIds.push(itemId);
    rows.set(agentThreadId, row);
    return row;
  }
  for (const item of items.values()) {
    if (item.type === 'collabAgentToolCall') {
      for (const target of new Set([
        ...item.receiverThreadIds,
        ...Object.keys(item.agentsStates),
      ])) {
        const row = record(target, item.id);
        const state = Object.hasOwn(item.agentsStates, target)
          ? item.agentsStates[target]
          : undefined;
        // closeAgent can report the previous state (including running).
        if (item.tool === 'closeAgent' && item.status === 'completed') {
          if (row.status !== 'completed' && row.status !== 'errored') row.status = 'unknown';
          continue;
        }
        if (!state) continue;
        starts.delete(target);
        delete row.durationMs;
        row.status = state.status;
        delete row.result;
        delete row.error;
        if (state.message?.trim()) {
          if (state.status === 'completed') row.result = state.message;
          if (state.status === 'errored') row.error = state.message;
        }
      }
      continue;
    }
    const target = item.agentThreadId;
    const row = record(target, item.id);
    if (item.agentPath) row.agentPath = item.agentPath;
    if (item.kind === 'interacted') continue;
    row.status = item.kind;
    delete row.durationMs;
    delete row.result;
    delete row.error;
    const start = starts.get(target);
    starts.delete(target);
    if (item.kind === 'started') {
      if (item.startedAtMs != null) starts.set(target, item.startedAtMs);
    } else if (start != null && item.completedAtMs != null && item.completedAtMs >= start) {
      row.durationMs = item.completedAtMs - start;
    }
  }
  return [...rows.values()];
}
