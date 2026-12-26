import { useEffect, useRef, useState } from 'react';
import type { ThreadView, TurnView } from '../../shared/types';
import { api } from '../lib/api';
import { readableError } from '../lib/utils';
import { t } from '../i18n';

interface Details {
  cursor: string;
  turn?: TurnView;
  error?: string;
}

/** The conversation remounts per thread. Never replace live metadata or append offsets. */
export function useTurnDetails(thread: ThreadView | undefined) {
  const [details, setDetails] = useState<Details>();
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pending.current?.abort(), []);

  async function expand(turn: TurnView) {
    const cursor = turn.detailsCursor;
    if (!thread || !cursor || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setDetails({ cursor });
    try {
      const page = await api.threadHistory(
        thread.id,
        cursor,
        AbortSignal.any([controller.signal, AbortSignal.timeout(35000)]),
      );
      if (controller.signal.aborted) return;
      const full = page.turns[0];
      if (
        page.id !== thread.id ||
        page.projectId !== thread.projectId ||
        page.turns.length !== 1 ||
        full?.threadId !== thread.id ||
        full.id !== turn.id
      )
        throw new Error(t('errors:this_history_chunk_does_not_belong_to_the'));
      setDetails({ cursor, turn: full });
    } catch (problem) {
      if (!controller.signal.aborted) setDetails({ cursor, error: readableError(problem) });
    } finally {
      pending.current = undefined;
    }
  }

  const complete = details?.turn;
  const view =
    complete && thread
      ? {
          ...thread,
          turns: thread.turns.map((turn) => {
            if (turn.id !== complete.id || turn.detailsCursor !== details.cursor) return turn;
            const byId = new Map(complete.items.map((item) => [item.id, item]));
            return {
              ...turn,
              detailsCursor: undefined,
              diff: turn.diff ?? complete.diff,
              items: turn.items.map((item) => {
                const full = byId.get(item.id);
                if (!full || full.type !== item.type) return item;
                // The retained source may itself be capped. Restore its text and
                // truncation flag without replacing newer status or reply fields.
                const restored = { ...full, ...item };
                if (item.truncated && full.text !== undefined) {
                  restored.text = full.text;
                  restored.truncated = full.truncated;
                }
                return restored;
              }),
            };
          }),
        }
      : thread;
  return { view, expand, details };
}
