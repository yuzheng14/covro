import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { TeamsClient } from './client';

export function useTeams(connected: boolean, threadId?: string) {
  const [client] = useState(() => new TeamsClient());
  const state = useSyncExternalStore(client.subscribe, client.getState);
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
