import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, MessageCircleQuestion, ShieldAlert } from 'lucide-react';
import type { Project } from '../../shared/types';
import type { useApprovals } from '../hooks/useApprovals';
import { t } from '../i18n';
import { leaderRows, hasMember, type LeaderRow } from './leader-approvals';
import type { Teams } from './useTeams';
import './leader-approvals.css';

const labels = {
  command: 'command',
  file: 'applyPatch',
  network: 'networkAccess',
  permissions: 'requestPermissions',
  elicitation: 'mcpToolCall',
  questions: 'unknownAction',
  unsupported: 'unknownAction',
} as const;

function LeaderRequests({
  rows,
  onLocate,
  onFocus,
}: {
  rows: (LeaderRow & { project: string })[];
  onFocus: (button: HTMLButtonElement) => void;
  onLocate: (row: LeaderRow, button: HTMLButtonElement) => void;
}) {
  return (
    <section className="leader-approvals">
      <h3>{t('teams:memberRequests')}</h3>
      {rows.map((row) => {
        const approval = row.kind === 'approval';
        const Icon = approval ? ShieldAlert : MessageCircleQuestion;
        return (
          <button
            key={row.key}
            data-question-key={approval ? undefined : row.key}
            type="button"
            className={approval ? 'leader-approval' : 'leader-question'}
            aria-haspopup={approval ? 'dialog' : undefined}
            onFocus={(event) => onFocus(event.currentTarget)}
            onClick={(event) => onLocate(row, event.currentTarget)}
          >
            <span>
              <span className="leader-request-kind">
                <Icon size={16} aria-hidden />
                <strong>
                  {approval ? t('approvals:' + labels[row.ref.kind]) : t('teams:memberQuestion')}
                </strong>
                <span>
                  #<code>{(approval ? row.ref.actionId : row.ref.target.id).slice(-8)}</code>
                </span>
              </span>
              {row.task && (
                <span dir="auto">{t('approvals:assignedInTurn', { task: row.task })}</span>
              )}
              <span>
                <bdi>{row.project}</bdi> / <bdi>{row.title || t('workspace:new_session')}</bdi>
              </span>
            </span>
            <span className="leader-approval-open">
              {t(approval ? 'teams:viewApproval' : 'teamBoard:question')}{' '}
              <ChevronRight size={16} aria-hidden />
            </span>
          </button>
        );
      })}
    </section>
  );
}

export function useLeaderApprovals(
  { client, inbox, snapshot, readFailed }: Teams,
  { view, setView, snapshot: center }: ReturnType<typeof useApprovals>,
  {
    scope,
    selected,
    epoch,
    projects,
    onQuestion,
  }: {
    scope: string;
    selected: string | null | undefined;
    epoch: string | undefined;
    projects: Project[];
    onQuestion: (row: Extract<LeaderRow, { kind: 'question' }>, button: HTMLButtonElement) => void;
  },
) {
  const projectName = (id: string | null) =>
    id === null ? t('common:unassigned') : projects.find((p) => p.id === id && p.available)?.name;
  const leader = inbox && inbox === selected && !readFailed ? inbox : undefined;
  const [stale, setStale] = useState<string>();
  useEffect(() => {
    if (!leader) setStale(undefined);
  }, [leader]);
  const target = typeof view === 'string' ? undefined : view;
  const focused = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  const lastTotal = useRef<number>(undefined);
  const total = center?.total;
  useEffect(() => {
    // Approval changes do not advance the Teams version.
    if (total === undefined) return;
    if (leader && lastTotal.current !== undefined && lastTotal.current !== total)
      void client.refresh();
    lastTotal.current = total;
  }, [client, leader, total]);

  useLayoutEffect(() => {
    if (target) {
      if (
        !leader ||
        !snapshot ||
        leader !== target.leader ||
        scope !== target.scope ||
        epoch !== target.reference.codexEpoch ||
        !projectName(target.reference.projectId) ||
        !hasMember(snapshot, leader, target.reference)
      )
        setView('counts');
      return;
    }
    const button = focused.current;
    const restore = returning.current;
    returning.current = false;
    if (!leader) {
      focused.current = null;
      return;
    }
    if (!button) return;
    if (restore) void client.refresh();
    if (button.isConnected) {
      if (restore) button.focus({ preventScroll: true });
      return;
    }
    focused.current = null;
    if (!restore && document.activeElement !== document.body) return;
    // Keep the original briefing mounted. Never focus the next request if a
    // decision, another browser, or a retry removed the button we came from.
    document
      .querySelector('.leader-inbox')
      ?.closest('dialog')
      ?.querySelector<HTMLButtonElement>('.tb-bar button')
      ?.focus({ preventScroll: true });
  }, [client, target, scope, epoch, leader, snapshot, setView, projects]);

  if (!leader || !snapshot || !epoch) return null;
  const rows = leaderRows(snapshot, leader, epoch).flatMap((row) => {
    const project = projectName(row.projectId);
    return project ? [{ ...row, project }] : [];
  });

  async function locate(row: LeaderRow, button: HTMLButtonElement) {
    setStale(undefined);
    const fresh = await client.refresh();
    if (!leader || !epoch || !fresh || client.getState().inbox !== leader) return;
    const current = leaderRows(fresh, leader, epoch).find((item) => item.key === row.key);
    if (!current || !button.isConnected) {
      setStale(leader);
      return;
    }
    if (current.kind === 'question') return onQuestion(current, button);
    focused.current = button;
    returning.current = true;
    setView({ reference: current.ref, leader, scope });
  }
  if (!rows.length && stale !== leader) return null;
  return (
    <>
      {stale === leader && <p role="status">{t('teams:requestChanged')}</p>}
      {!!rows.length && (
        <LeaderRequests
          rows={rows}
          onFocus={(button) => {
            focused.current = button;
          }}
          onLocate={locate}
        />
      )}
    </>
  );
}
