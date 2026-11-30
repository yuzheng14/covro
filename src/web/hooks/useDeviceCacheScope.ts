import { useEffect, useState } from 'react';
import type { Project, SystemInfo } from '../../shared/types';
import { api } from '../lib/api';
import type { ConnectionState } from '../lib/realtime';

/** Resolve both browser storage scopes through the authenticated gateway. */
export function useDeviceCacheScope(
  forbidden: boolean,
  connection: ConnectionState,
  projects: Project[],
  system?: SystemInfo,
) {
  const runtime = system?.codexEpoch;
  const context = JSON.stringify([
    runtime,
    projects.map((project) => [project.id, project.rootPath, project.available]),
  ]);
  const [confirmed, setConfirmed] = useState<{
    context: string;
    runtime?: string;
    scope: string;
    preferenceScope?: string;
  }>();
  useEffect(() => {
    if (forbidden) {
      setConfirmed(undefined);
      return;
    }
    let active = true;
    void api
      .historyCacheContext()
      .then(({ scope, preferenceScope }) => {
        if (active) setConfirmed({ context, runtime, scope, preferenceScope });
      })
      .catch(() => {
        // A confirmed identity remains usable during a transient outage.
      });
    return () => {
      active = false;
    };
  }, [forbidden, connection, context, runtime]);
  return {
    cacheScope: !forbidden && confirmed?.context === context ? confirmed.scope : undefined,
    // Preferences are independent of order, availability and additions/removals.
    preferenceScope:
      !forbidden && confirmed?.runtime === runtime ? confirmed?.preferenceScope : undefined,
  };
}
