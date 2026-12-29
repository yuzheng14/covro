import { useEffect, useMemo, useRef, useState } from 'react';
import { sessionMessagePeerId } from '../../shared/session-message';
import type { ThreadView, ThreadSummary, TurnView } from '../../shared/types';
import { api } from '../lib/api';

export type AgentPeer = Pick<ThreadView, 'title' | 'projectId' | 'archived'>;

export function useAgentMessagePeers(
  turns: TurnView[],
  offline: boolean,
  knownPeers?: ThreadSummary[],
) {
  const [metadataById, setMetadata] = useState(() => new Map<string, AgentPeer>());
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
          if (controller.signal.aborted || metadata.id !== id) return;
          const { title, projectId, archived } = metadata;
          resolved.current.add(id);
          setMetadata((previous) => new Map(previous).set(id, { title, projectId, archived }));
        },
        () => {
          // The card still renders its fallback and peer ID.
        },
      );
    }
    return () => controller.abort();
  }, [peerIds, offline]);
  return useMemo(() => {
    const peers = new Map(metadataById);
    for (const peer of knownPeers ?? []) {
      peers.set(peer.id, {
        title: peer.title?.trim() || peers.get(peer.id)?.title || '',
        projectId: peer.projectId,
        archived: peer.archived,
      });
    }
    return peers;
  }, [metadataById, knownPeers]);
}
