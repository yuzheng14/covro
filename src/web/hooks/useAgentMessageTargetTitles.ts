import { useEffect, useRef, useState } from 'react';
import type { TurnView } from '../../shared/types';
import { api } from '../lib/api';

export function useAgentMessageTargetTitles(turns: TurnView[], offline: boolean) {
  const [titles, setTitles] = useState(() => new Map<string, string>());
  const resolved = useRef(new Set<string>());
  const targets = new Set<string>();
  for (const turn of turns)
    for (const item of turn.items)
      if (item.sessionMessage?.direction === 'outgoing')
        targets.add(item.sessionMessage.targetThreadId);

  // Streaming updates replace turn arrays even when the recipient IDs stay the same.
  const targetIds = JSON.stringify([...targets].sort());
  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]);
    for (const id of JSON.parse(targetIds) as string[]) {
      if (resolved.current.has(id)) continue;
      // Request metadata by ID so the target need not be shown in any sidebar.
      void api.threadMetadata(id, signal).then(
        (target) => {
          const title = target.title?.trim();
          if (controller.signal.aborted || target.id !== id || !title) return;
          resolved.current.add(id);
          setTitles((previous) => new Map(previous).set(id, title));
        },
        () => {
          // The sending card still renders its fallback and recipient ID.
        },
      );
    }
    return () => controller.abort();
  }, [targetIds, offline]);
  return titles;
}
