import { useCallback, useEffect, useRef, useState } from 'react';
import type { TeamSetup } from '../../shared/team-setup';
import type { TeamCommand, TeamReceipt } from '../../shared/teams';
import { request, workspaceReadTimeout } from '../lib/api';

// Read a leader's roster only while its progress dialog is visible. Team
// membership and instruction verification can change independently.
export function useTeamSetup(threadId: string) {
  const [snapshot, setSnapshot] = useState<TeamSetup>();
  const [readFailed, setReadFailed] = useState(false);
  const session = useRef<AbortController | null>(null);
  const read = useRef<AbortController | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const refresh = useCallback(
    async function refresh() {
      window.clearTimeout(timer.current);
      read.current?.abort();
      const owner = session.current;
      if (!owner || document.hidden) return;
      const controller = new AbortController();
      read.current = controller;
      try {
        const data = await request<TeamSetup>(
          '/api/teams/setup?' + new URLSearchParams({ threadId }),
          undefined,
          AbortSignal.any([
            controller.signal,
            owner.signal,
            AbortSignal.timeout(workspaceReadTimeout),
          ]),
        );
        if (controller.signal.aborted || owner.signal.aborted) return;
        if (!data.enabled || data.teams.some((team) => team.leaderThreadId !== threadId))
          throw new Error('Invalid team scope');
        setSnapshot(data);
        setReadFailed(false);
        return data;
      } catch {
        if (controller.signal.aborted || owner.signal.aborted) return;
        setSnapshot(undefined);
        setReadFailed(true);
      } finally {
        if (!controller.signal.aborted && !owner.signal.aborted)
          timer.current = window.setTimeout(refresh, 5000);
      }
    },
    [threadId],
  );
  useEffect(() => {
    const owner = new AbortController();
    session.current = owner;
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      owner.abort();
      session.current = null;
      window.clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [refresh]);

  async function dispatch(command: TeamCommand) {
    const owner = session.current;
    if (
      !owner ||
      command.type !== 'dispatchTask' ||
      !snapshot?.teams.some(
        (team) => team.id === command.teamId && team.leaderThreadId === threadId,
      )
    )
      throw new DOMException('Teams unavailable', 'AbortError');
    try {
      return await request<TeamReceipt>(
        '/api/teams',
        command,
        AbortSignal.any([owner.signal, AbortSignal.timeout(35000)]),
      );
    } finally {
      if (!owner.signal.aborted) void refresh();
    }
  }

  return { snapshot, readFailed, refresh, dispatch };
}
