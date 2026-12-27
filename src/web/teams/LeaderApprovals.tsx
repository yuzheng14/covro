import { useEffect, useLayoutEffect, useRef } from 'react';
import { ChevronRight, ShieldAlert } from 'lucide-react';
import type { ApprovalReference, Project } from '../../shared/types';
import type { useApprovals } from '../hooks/useApprovals';
import { t } from '../i18n';
import { approvalRows, hasMember } from './leader-approvals';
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

function LeaderApprovals({
  rows,
  onLocate,
  onFocus,
}: {
  rows: (ReturnType<typeof approvalRows>[number] & { project: string })[];
  onFocus: (button: HTMLButtonElement) => void;
  onLocate: (ref: ApprovalReference, button: HTMLButtonElement) => void;
}) {
  return (
    <section className="leader-approvals">
      <h3>
        <ShieldAlert size={16} aria-hidden />
        {t('approvals:pending')}
      </h3>
      {rows.map(({ ref, title, task, project }) => (
        <button
          key={ref.actionId}
          type="button"
          className="leader-approval"
          aria-haspopup="dialog"
          onFocus={(event) => onFocus(event.currentTarget)}
          onClick={(event) => onLocate(ref, event.currentTarget)}
        >
          <span>
            <span>
              <strong>{t('approvals:' + labels[ref.kind])}</strong> · #
              <code>{ref.actionId.slice(-8)}</code>
            </span>
            <span>
              <bdi>{project}</bdi> / <bdi>{title || t('workspace:new_session')}</bdi>
            </span>
            {task && <span dir="auto">{t('approvals:assignedInTurn', { task })}</span>}
          </span>
          <span className="leader-approval-open">
            {t('teams:viewApproval')} <ChevronRight size={16} aria-hidden />
          </span>
        </button>
      ))}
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
  }: {
    scope: string;
    selected: string | null | undefined;
    epoch: string | undefined;
    projects: Project[];
  },
) {
  const projectName = (id: string | null) =>
    id === null ? t('common:unassigned') : projects.find((p) => p.id === id && p.available)?.name;
  const leader = inbox && inbox === selected && !readFailed ? inbox : undefined;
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
  const rows = approvalRows(snapshot, leader, epoch).flatMap((row) => {
    const project = projectName(row.ref.projectId);
    return project ? [{ ...row, project }] : [];
  });
  if (!rows.length) return null;

  async function locate(reference: ApprovalReference, button: HTMLButtonElement) {
    const fresh = await client.refresh();
    if (
      !leader ||
      !fresh ||
      client.getState().inbox !== leader ||
      !hasMember(fresh, leader, reference)
    )
      return;
    focused.current = button;
    returning.current = true;
    setView({ reference, leader, scope });
  }
  return (
    <LeaderApprovals
      rows={rows}
      onFocus={(button) => {
        focused.current = button;
      }}
      onLocate={locate}
    />
  );
}
