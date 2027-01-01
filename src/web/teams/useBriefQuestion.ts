import { useLayoutEffect, useState } from 'react';
import type { TeamSource } from '../../shared/teams';
import type { AttentionTarget } from '../../shared/types';
import { scopeKey } from '../../shared/workspace-scope';
import type { useWorkspace } from '../hooks/useWorkspace';
import type { LeaderRow } from './leader-approvals';
import type { Teams } from './useTeams';

type Visit = {
  leader: string;
  scope: string;
  member: string;
  key: string;
  scrollTop: number;
  returning?: { pending?: Teams['status']; opening?: boolean };
};

// The member's own conversation remains the only place to answer a native question.
// Keep a return point for this visit only, without copying either session's draft.
export function useBriefQuestion(teams: Teams, workspace: ReturnType<typeof useWorkspace>) {
  const [teamSource, setTeamSource] = useState<TeamSource & { target?: AttentionTarget }>();
  const [visit, setVisit] = useState<Visit>();
  const { selectedId, projectId, authRequired } = workspace;
  const { client, status, inbox, open, snapshot, readFailed } = teams;

  function openQuestion(
    { ref, key }: Extract<LeaderRow, { kind: 'question' }>,
    button: HTMLButtonElement,
  ) {
    if (!inbox || inbox !== selectedId) return;
    setVisit({
      leader: inbox,
      scope: projectId,
      member: ref.threadId,
      key,
      scrollTop: button.closest('dialog')?.scrollTop ?? 0,
    });
    client.visit(false);
    workspace.clearNotificationTarget();
    setTeamSource({
      threadId: ref.threadId,
      projectId: ref.projectId,
      turnId: ref.turnId,
      target: ref.target,
    });
    void workspace.selectThread(ref.threadId, scopeKey(ref.projectId));
  }

  useLayoutEffect(() => {
    if (!visit) return;
    if (
      authRequired ||
      !status?.enabled ||
      readFailed ||
      selectedId !== (visit.returning ? visit.leader : visit.member)
    ) {
      setVisit(undefined);
      return;
    }
    if (!visit.returning) return;
    if (projectId !== visit.scope || (open && inbox !== visit.leader)) {
      setVisit(undefined);
      return;
    }
    if (!open) {
      // select() clears the old inbox before fetching the new leader status.
      // Only honor this return once, even if the user closes the loading dialog.
      if (visit.returning.opening) setVisit(undefined);
      else if (status.inbox?.threadId === visit.leader) {
        setVisit({ ...visit, returning: { opening: true } });
        client.visit(true, visit.leader);
      } else if (!visit.returning.pending) {
        setVisit({ ...visit, returning: { pending: client.getState().status } });
      } else if (status !== visit.returning.pending) setVisit(undefined);
      return;
    }
    if (!snapshot) return;
    const dialog = document.querySelector('.leader-inbox')?.closest('dialog');
    if (dialog) {
      dialog.scrollTop = visit.scrollTop;
      const row = [...dialog.querySelectorAll<HTMLButtonElement>('.leader-question')].find(
        (button) => button.dataset.questionKey === visit.key,
      );
      row?.focus({ preventScroll: true });
    }
    setVisit(undefined);
  }, [
    visit,
    selectedId,
    projectId,
    authRequired,
    status,
    open,
    inbox,
    snapshot,
    readFailed,
    client,
  ]);

  const backToBrief =
    visit && !visit.returning && selectedId === visit.member && status?.enabled && !authRequired
      ? () => {
          setVisit({ ...visit, returning: {} });
          workspace.clearNotificationTarget();
          void workspace.selectThread(visit.leader, visit.scope);
        }
      : undefined;
  return { teamSource, setTeamSource, openQuestion, backToBrief };
}
