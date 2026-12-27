import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { request } from '../lib/api';
import { TeamsClient } from './client';

export function useTeams(connected: boolean, threadId?: string) {
  const [client] = useState(() => new TeamsClient());
  const state = useSyncExternalStore(client.subscribe, client.getState);
  const leader = state.status?.inbox?.threadId;
  useEffect(() => {
    if (!connected || !leader || leader !== threadId) return;
    const controller = new AbortController();
    let next = 0;
    function editing(event: Event) {
      if (
        !(event.target instanceof HTMLTextAreaElement) ||
        !event.target.closest('.composer-editor') ||
        performance.now() < next
      )
        return;
      next = performance.now() + 1500;
      // Failure must never block composition or sending. The server expires
      // the hint even when the tab closes without a blur event.
      void request(
        '/api/teams/input',
        { threadId },
        AbortSignal.any([controller.signal, AbortSignal.timeout(3000)]),
      ).catch(() => {});
    }
    document.addEventListener('input', editing, true);
    document.addEventListener('compositionstart', editing, true);
    return () => {
      controller.abort();
      document.removeEventListener('input', editing, true);
      document.removeEventListener('compositionstart', editing, true);
    };
  }, [connected, leader, threadId]);
  useLayoutEffect(() => client.select(threadId), [client, threadId]);
  useEffect(() => {
    if (!connected) return;
    client.resume();
    document.addEventListener('visibilitychange', client.resume);
    window.addEventListener('focus', client.resume);
    return () => {
      document.removeEventListener('visibilitychange', client.resume);
      window.removeEventListener('focus', client.resume);
      client.stop();
    };
  }, [client, connected]);
  return { ...state, client };
}
export type Teams = ReturnType<typeof useTeams>;
