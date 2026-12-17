import { useEffect, useState, useSyncExternalStore } from 'react';
import { TeamsClient } from './client';

export function useTeams(connected: boolean) {
  const [client] = useState(() => new TeamsClient());
  const state = useSyncExternalStore(client.subscribe, client.getState);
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
