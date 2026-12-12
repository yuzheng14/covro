import { useEffect, useRef, useState } from 'react';
import { sessionMessagePeerId } from '../../shared/session-message';
import type { TurnView } from '../../shared/types';
import { api } from '../lib/api';

export function useAgentMessageTitles(turns: TurnView[], offline: boolean) {
  const [titles, setTitles] = useState(() => new Map<string, string>());
  const resolved = useRef(new Set<string>());
  const peers = new Set<string>();
  for (const turn of turns) {
    for (const { sessionMessage } of turn.items) {
      if (!sessionMessage) continue;
      const id = sessionMessagePeerId(sessionMessage);
      if (id) peers.add(id);
    }
  }

  // Streaming updates replace turn arrays even when the peer IDs stay the same.
  const peerIds = JSON.stringify([...peers].sort());
  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]);
    for (const id of JSON.parse(peerIds) as string[]) {
      if (resolved.current.has(id)) continue;
      // Request metadata by ID even when the peer is absent from the sidebar.
      void api.threadMetadata(id, signal).then(
        (metadata) => {
          const title = metadata.title?.trim();
          if (controller.signal.aborted || metadata.id !== id || !title) return;
          resolved.current.add(id);
          setTitles((previous) => new Map(previous).set(id, title));
        },
        () => {
          // The card still renders its fallback and peer ID.
        },
      );
    }
    return () => controller.abort();
  }, [peerIds, offline]);
  return titles;
}
