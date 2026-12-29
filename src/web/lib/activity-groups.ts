import { nativeAgentProgress, type NativeAgentProgress } from '../../shared/native-agent-progress';
import type { ItemView, TurnView } from '../../shared/types';

export type ConversationItemGroup =
  | { kind: 'message'; key: string; item: ItemView }
  | { kind: 'activity'; key: string; items: ItemView[]; agents?: NativeAgentProgress[] };

/** Call once per turn: human prompts, replies and turn boundaries must never disappear into a disclosure. */
export function groupConversationItems(items: readonly ItemView[]): ConversationItemGroup[] {
  const groups: ConversationItemGroup[] = [];
  for (const item of items) {
    if (
      item.agentNotification ||
      (!item.sessionMessage && (item.type === 'userMessage' || item.type === 'agentMessage')) ||
      item.type === 'exitedReviewMode' ||
      item.type === 'contextCompaction'
    ) {
      groups.push({
        kind: 'message',
        key: `message:${item.type === 'userMessage' ? (item.clientId ?? item.id) : item.id}`,
        item,
      });
      continue;
    }
    const previous = groups.at(-1);
    if (previous?.kind === 'activity') previous.items.push(item);
    // Even a single activity keeps the same wrapper and key when streaming appends more items.
    else
      groups.push({
        kind: 'activity',
        key: `activity:${item.id}`,
        items: [item],
      });
  }
  return groups;
}

// Show each agent only beside its latest observation. A message can separate
// its start from its result, so derive state from the entire parent turn.
export function groupTurnItems(turn: TurnView) {
  const groups = groupConversationItems(turn.items);
  const agents = turn.nativeAgents ?? nativeAgentProgress(turn);
  if (!agents.length) return groups;
  const byId = new Map<string, Extract<ConversationItemGroup, { kind: 'activity' }>>();
  for (const group of groups) {
    if (group.kind === 'activity') for (const item of group.items) byId.set(item.id, group);
  }
  for (const agent of agents) {
    const group = byId.get(agent.itemIds.at(-1)!);
    if (group) (group.agents ??= []).push(agent);
  }
  return groups;
}

export interface ActivityGroupStatus {
  total: number;
  reviews: number;
  agentMessages: { incoming: number; outgoing: number };
  running: number;
  completed: number;
  failed: number;
  denied: number;
  timedOut: number;
  interrupted: number;
  unknown: number;
}

function toolDetails(item: ItemView) {
  return item.details && typeof item.details === 'object' && !Array.isArray(item.details)
    ? (item.details as Record<string, unknown>)
    : undefined;
}

/** The invocation can complete successfully while the tool itself reports a failure. */
export function activityFailed(item: ItemView) {
  const details = toolDetails(item);
  return Boolean(
    item.error ||
    item.status === 'failed' ||
    (item.type === 'mcpToolCall' && details?.error != null) ||
    (item.type === 'dynamicToolCall' && details?.success === false) ||
    (item.type === 'imageGeneration' && details?.failure != null),
  );
}

/** Only identify the tool here. Arguments and results stay behind the disclosure. */
export function activityTarget(item: ItemView) {
  if (item.command) return item.command;
  if (item.type === 'fileChange') return item.changePaths?.[0] ?? item.changes?.[0]?.path;
  if (item.type !== 'mcpToolCall' && item.type !== 'dynamicToolCall') return undefined;
  const details = toolDetails(item);
  const server = details?.server ?? details?.namespace;
  const tool = details?.tool;
  return typeof tool === 'string'
    ? typeof server === 'string' && server
      ? server + ' · ' + tool
      : tool
    : undefined;
}

/** Keep individual diagnostics separate from the outcome of the turn. */
export function summarizeActivities(items: readonly ItemView[]): ActivityGroupStatus {
  const result: ActivityGroupStatus = {
    total: items.length,
    reviews: 0,
    agentMessages: { incoming: 0, outgoing: 0 },
    running: 0,
    completed: 0,
    failed: 0,
    denied: 0,
    timedOut: 0,
    interrupted: 0,
    unknown: 0,
  };
  let delivered: Set<string> | undefined;
  for (const item of items) {
    const message = item.sessionMessage;
    if (message?.status === 'delivered') {
      // Incoming items keep the operation ID across live updates and history.
      // Outgoing messages are attached to their original tool call.
      const key = message.direction === 'incoming' ? (item.clientId ?? item.id) : item.id;
      const identity = message.direction + ':' + key;
      delivered ??= new Set();
      if (!delivered.has(identity)) {
        delivered.add(identity);
        result.agentMessages[message.direction]++;
      }
    }
    const isReview = item.type === 'autoApprovalReview';
    if (isReview) result.reviews += 1;
    const status = isReview ? (item.autoReview?.status ?? 'unknown') : item.status;
    if (activityFailed(item)) result.failed += 1;
    else if (status === 'denied' || status === 'declined') result.denied += 1;
    else if (status === 'timedOut') result.timedOut += 1;
    else if (status === 'aborted' || status === 'interrupted') result.interrupted += 1;
    else if (status === 'inProgress' || status === 'running') result.running += 1;
    else if (status === 'approved' || status === 'completed') result.completed += 1;
    else if (status) result.unknown += 1;
  }
  return result;
}
