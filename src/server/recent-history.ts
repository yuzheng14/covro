import { historyCursor, INITIAL_HISTORY_TURNS, retainedPosition } from '../codex/history-cursor.js';
import { nativeAgentProgress, type NativeAgentProgress } from '../shared/native-agent-progress.js';
import type { ItemView, ThreadView, TurnView } from '../shared/types.js';

// At 16 KiB/s this leaves roughly two seconds of the ten-second read deadline
// for upstream reads, round trips and parsing. Never discard actionable state to fit.
export const RECENT_HISTORY_BYTES = 128 * 1024;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function readingItem(item: ItemView): ItemView {
  if (item.type === 'userMessage' && item.images?.length)
    return {
      ...item,
      images: undefined,
      imageCount: item.imageCount ?? item.images.length,
      deferredImages: item.images.length,
    };
  if (item.changes?.length)
    return { ...item, changes: undefined, changePaths: item.changes.map((change) => change.path) };
  if (
    item.questions?.length ||
    item.questionReplies?.length ||
    item.autoReview ||
    item.agentNotification ||
    item.sessionMessage
  )
    return item;
  if (item.type === 'commandExecution' && item.output)
    return { ...item, output: '', outputDeferred: true, outputLength: item.output.length };
  if (item.details !== undefined) {
    // The collapsed activity needs its label and failure flags, never arguments or results.
    const detail = item.details as Record<string, unknown> | null;
    return {
      ...item,
      outputDeferred: true,
      details: {
        server: typeof detail?.server === 'string' ? detail.server : undefined,
        namespace: typeof detail?.namespace === 'string' ? detail.namespace : undefined,
        tool: typeof detail?.tool === 'string' ? detail.tool : undefined,
        error: detail?.error != null ? true : undefined,
        success: typeof detail?.success === 'boolean' ? detail.success : undefined,
        failure: detail?.failure != null ? true : undefined,
      },
    };
  }
  return item;
}

// A successful wait can report a failed agent. Keep the latest observation
// and a short summary only, leaving full tool arguments and output on demand.
function agentSummary(agent: NativeAgentProgress): NativeAgentProgress {
  const preview = (text: string) =>
    text.length <= 256 ? text : text.slice(0, 256).replace(/[\uD800-\uDBFF]$/, '') + '…';
  return {
    ...agent,
    itemIds: agent.itemIds.slice(-1),
    ...(agent.error && { error: preview(agent.error) }),
    ...(agent.result && { result: preview(agent.result) }),
  };
}

export function readingTurn(turn: TurnView): TurnView {
  const agents = turn.nativeAgents ?? nativeAgentProgress(turn).map(agentSummary);
  return {
    ...turn,
    ...(agents.length && { nativeAgents: agents }),
    ...(turn.diff !== undefined ? { diff: undefined, diffDeferred: true } : {}),
    items: turn.items.map(readingItem),
  };
}

export function precedingHistory(thread: ThreadView, epoch: string, first: string) {
  return {
    olderCursor: historyCursor(
      thread.id,
      epoch,
      thread.historyMode === 'paginated' &&
        thread.history &&
        !(
          thread.history.olderCursor &&
          retainedPosition(thread.history.olderCursor, thread.id, epoch)
        )
        ? { beforeTurnId: first }
        : { beforeRetainedTurnId: first },
    ),
  };
}

/** Operates on the decorated transport view. The projection remains available for expansion. */
export function recentHistory(
  thread: ThreadView,
  epoch: string,
  mode: 'snapshot' | 'live' = 'snapshot',
): ThreadView {
  const turns = thread.turns.map(readingTurn);
  if (!turns.length) return thread;
  // A live patch already carries pending submissions separately. Their transient
  // payload must not turn the preceding reply into a preview while a send settles.
  let used = bytes({
    ...thread,
    turns: [],
    history: undefined,
    pendingMessages: mode === 'live' ? undefined : thread.pendingMessages,
  });
  let start = turns.length;
  let history = thread.history;
  while (start > Math.max(0, turns.length - INITIAL_HISTORY_TURNS)) {
    const turn = turns[start - 1]!;
    const next =
      start > 1
        ? { ...precedingHistory(thread, epoch, turn.id), previousTurnId: turns[start - 2]!.id }
        : thread.history;
    const cost = bytes(turn) + (start < turns.length ? 1 : 0);
    const available = RECENT_HISTORY_BYTES - used - (next ? bytes({ history: next }) : 0);
    // Page at a turn boundary, never inside a prompt or reply. The newest
    // turn is always readable even if its text alone exceeds the soft budget.
    if (cost > available && start !== turns.length) break;
    history = next;
    used += cost;
    start--;
  }
  return { ...thread, history, turns: turns.slice(start) };
}
