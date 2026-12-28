import { t } from '../i18n';
import type { ThreadView, TurnView } from '../../shared/types';

/** Replace whole turns by stable ID: snapshots can correct items, status and output. */
export function mergeHistoryTurns(older: TurnView[], newer: TurnView[]): TurnView[] {
  const replacements = new Map(newer.map((turn) => [turn.id, turn]));
  const known = new Set(older.map((turn) => turn.id));
  return [
    ...older.map((turn) => replacements.get(turn.id) ?? turn),
    ...newer.filter((turn) => !known.has(turn.id)),
  ];
}

export interface HistoryChunk {
  cursor: string;
  page: ThreadView;
}

/** Only hydrate previews from a matching submission in this open conversation. */
function restoreImages(previous: ThreadView, latest: ThreadView): ThreadView {
  if (!latest.turns.some((turn) => turn.detailsCursor)) return latest;
  const turns = latest.turns.map((turn) => {
    if (!turn.detailsCursor) return turn;
    const prior = previous.turns.find((entry) => entry.id === turn.id);
    let restored = false;
    const items = turn.items.map((item) => {
      if (item.type !== 'userMessage' || item.images?.length || !item.imageCount) return item;
      const images =
        prior?.items.find(
          (old) => old.type === item.type && old.id === item.id && old.clientId === item.clientId,
        )?.images ??
        previous.pendingMessages?.find(
          (m) =>
            m.id === item.clientId &&
            m.threadId === latest.id &&
            (!m.turnId || m.turnId === turn.id),
        )?.item.images;
      if (images?.length !== item.imageCount) return item;
      restored = true;
      return { ...item, images };
    });
    if (!restored) return turn;
    const complete =
      turn.detailsImagesOnly &&
      items.every(
        (item) =>
          item.type !== 'userMessage' ||
          !item.imageCount ||
          item.images?.length === item.imageCount,
      );
    return complete
      ? { ...turn, items, detailsCursor: undefined, detailsImagesOnly: undefined }
      : { ...turn, items };
  });
  return { ...latest, turns };
}

/** History pages never replace live metadata, actions, or execution ownership. */
export class HistoryWindow {
  readonly chunks: HistoryChunk[] = [];
  private retained?: { turns: TurnView[]; cursor: string | null };
  constructor(public latest: ThreadView) {}
  // The active reader can also display unverified disk pages. Never let those
  // mutate the verified history owned by the live subscription.
  fork() {
    const copy = new HistoryWindow(this.latest);
    copy.chunks.push(...this.chunks);
    copy.retained = this.retained;
    return copy;
  }
  clearHistory() {
    this.chunks.length = 0;
    this.retained = undefined;
  }
  update(latest: ThreadView, previousCached = false) {
    const previous = this.latest;
    const same = previous.id === latest.id && previous.projectId === latest.projectId;
    this.latest = same && !previousCached ? restoreImages(previous, latest) : latest;
    if (!same || !latest.history?.olderCursor) {
      this.clearHistory();
      return;
    }
    // Revalidate opened offline pages only when the server confirms their boundary.
    // Never reuse images or a prefix from an unverified device snapshot.
    if (previousCached) {
      this.retained = undefined;
      if (previous.history?.olderCursor !== latest.history.olderCursor) this.chunks.length = 0;
      return;
    }
    // An authoritative update owns its entire suffix. Keep only a contiguous
    // prefix, even before the first manual page load. Never splice across a gap.
    const first = latest.turns[0]?.id;
    if (first === previous.turns[0]?.id) return;
    const known = [...(this.retained?.turns ?? []), ...previous.turns];
    const split =
      latest.history.previousTurnId && latest.history.previousTurnId === known.at(-1)?.id
        ? known.length
        : known.findIndex((turn) => turn.id === first);
    if (split > 0) {
      this.retained = {
        turns: known.slice(0, split),
        cursor: this.retained ? this.retained.cursor : (previous.history?.olderCursor ?? null),
      };
    } else {
      this.retained = undefined;
      if (split < 0 && !latest.turns.some((turn) => turn.id === known[0]?.id))
        this.chunks.length = 0;
    }
  }
  get cursor(): string | null {
    if (this.chunks.length) return this.chunks.at(-1)!.page.history?.olderCursor ?? null;
    return this.retained ? this.retained.cursor : (this.latest.history?.olderCursor ?? null);
  }
  append(cursor: string, page: ThreadView) {
    if (page.id !== this.latest.id || page.projectId !== this.latest.projectId)
      throw new Error(t('errors:this_history_chunk_does_not_belong_to_the'));
    if (this.cursor !== cursor || this.chunks.some((chunk) => chunk.cursor === cursor)) return;
    if (
      page.history?.olderCursor &&
      (page.history.olderCursor === cursor ||
        this.chunks.some((chunk) => chunk.cursor === page.history!.olderCursor))
    )
      throw new Error(t('errors:history_pagination_did_not_advance_retry_syncing_the'));
    this.chunks.push({ cursor, page });
  }
  replace(cursor: string, page: ThreadView) {
    const index = this.chunks.findIndex((chunk) => chunk.cursor === cursor);
    if (index < 0) return this.append(cursor, page);
    if (page.id !== this.latest.id || page.projectId !== this.latest.projectId)
      throw new Error(t('errors:this_history_chunk_does_not_belong_to_the'));
    const previous = this.chunks[index]!;
    this.chunks[index] = { cursor, page };
    if (previous.page.history?.olderCursor !== page.history?.olderCursor)
      this.chunks.splice(index + 1);
  }
  /** Locate the authoritative page without fetching unrelated history. */
  getHistoryCursor(targetId: string): string | undefined {
    const contains = (page: ThreadView) =>
      page.turns.some(
        (turn) => turn.id === targetId || turn.items.some((item) => item.id === targetId),
      );
    if (contains(this.latest)) return undefined;
    return this.chunks.find((chunk) => contains(chunk.page))?.cursor;
  }
  get view(): ThreadView {
    let turns: TurnView[] = [];
    for (const chunk of this.chunks.slice().reverse())
      turns = mergeHistoryTurns(turns, chunk.page.turns);
    return {
      ...this.latest,
      turns: mergeHistoryTurns(
        mergeHistoryTurns(turns, this.retained?.turns ?? []),
        this.latest.turns,
      ),
      history: { olderCursor: this.cursor },
    };
  }
}
