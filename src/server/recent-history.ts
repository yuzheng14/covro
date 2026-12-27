import { historyCursor, INITIAL_HISTORY_TURNS, retainedPosition } from '../codex/history-cursor.js';
import type { ItemView, ThreadView, TurnView } from '../shared/types.js';
import { isActive } from './projection.js';

// At 16 KiB/s this leaves roughly two seconds of the ten-second read deadline
// for upstream reads, round trips and parsing. Never discard actionable state to fit.
export const RECENT_HISTORY_BYTES = 128 * 1024;
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

function previewItem(item: ItemView, active: boolean): ItemView {
  if (item.questions?.length || item.questionReplies?.length || item.autoReview) return item;
  const preview = { ...item };
  delete preview.images;
  delete preview.attachments;
  delete preview.changes;
  if (!active || item.status === 'completed') {
    delete preview.details;
    delete preview.output;
  }
  return preview;
}

function previewTurn(turn: TurnView, cursor: string, budget: number): TurnView {
  // Keep the rest of an ordinary turn intact when only its inline images are large.
  // A client without the matching submission still needs the normal expansion cursor.
  if (turn.items.some((item) => item.type === 'userMessage' && item.images?.length)) {
    const withoutImages = {
      ...turn,
      detailsCursor: cursor,
      detailsImagesOnly: true,
      items: turn.items.map((item) =>
        item.type === 'userMessage' && item.images?.length
          ? { ...item, imageCount: item.imageCount ?? item.images.length, images: undefined }
          : item,
      ),
    };
    if (bytes(withoutImages) <= budget) return withoutImages;
  }
  const active = isActive(turn.status);
  const preview = {
    ...turn,
    detailsCursor: cursor,
    diff: undefined,
    items: turn.items.map((item) => previewItem(item, active)),
  };
  if (bytes(preview) <= budget) return preview;
  // Preserve the tail of a very long reply. Live append offsets and pending
  // decisions must stay intact even when they exceed the soft byte limit.
  let remaining = budget - bytes({ ...preview, items: [] });
  for (let i = preview.items.length - 1; i >= 0; i--) {
    const item = preview.items[i]!;
    if (
      bytes(item) > remaining &&
      item.text &&
      !item.questions &&
      !item.questionReplies &&
      (!active || item.status === 'completed' || item.type === 'userMessage')
    ) {
      preview.items[i] = {
        ...item,
        text:
          '…' +
          item.text
            .slice(-Math.max(256, Math.floor(remaining / 6)))
            .replace(/^[\uDC00-\uDFFF]/, ''),
        truncated: true,
      };
    }
    remaining -= bytes(preview.items[i]) + 1;
  }
  return preview;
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
  const turns = thread.turns;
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
    if (cost > available) {
      // Keep an oversized reply readable when the next turn starts. This also
      // prevents an approval from evicting the context the reader just saw.
      if (start === turns.length || cost > RECENT_HISTORY_BYTES) {
        const cursor = historyCursor(thread.id, epoch, { retainedTurnId: turn.id });
        const preview = previewTurn(turn, cursor, available);
        if (start === turns.length || bytes(preview) + 1 <= available)
          return { ...thread, history: next, turns: [preview, ...turns.slice(start)] };
      }
      break;
    }
    history = next;
    used += cost;
    start--;
  }
  return start ? { ...thread, history, turns: turns.slice(start) } : thread;
}
