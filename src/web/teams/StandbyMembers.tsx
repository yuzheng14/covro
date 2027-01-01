import { useEffect, useRef, useState } from 'react';
import { UsersRound, ChevronRight } from 'lucide-react';
import type { StandbyMember } from '../../shared/team-setup';
import type { TeamsStatus } from '../../shared/teams';
import { request } from '../lib/api';
import { t } from '../i18n';
import { BoardDialog } from './BoardDialog';
import './standby.css';

// Reuse the Teams visibility/reconnect clock. A roster change bumps its version,
// but the first turn, a rename, or revocation can happen without a team write.
export function useStandby(status?: TeamsStatus) {
  const [members, setMembers] = useState<StandbyMember[]>([]);
  const empty = useRef<{ version: number; until: number } | undefined>(undefined);
  useEffect(() => {
    if (!status?.enabled) {
      empty.current = undefined;
      setMembers([]);
      return;
    }
    if (empty.current?.version === status.version && empty.current.until > Date.now()) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    void request<{ members: StandbyMember[] }>('/api/teams/standby', undefined, signal)
      .then(({ members }) => {
        if (controller.signal.aborted) return;
        if (!members.length) empty.current = { version: status.version, until: Date.now() + 30000 };
        setMembers(members);
      })
      .catch(() => {
        if (!controller.signal.aborted) setMembers([]);
      });
    return () => controller.abort();
  }, [status]);
  return status?.enabled ? members : [];
}

export function StandbyMembers({ members }: { members: StandbyMember[] }) {
  const [open, setOpen] = useState(false);
  const label = t('teamRoles:standbyTitle', { n: members.length });
  return (
    <>
      <button
        type="button"
        className="standby-entry"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <UsersRound size={15} aria-hidden />
        <span>{label}</span>
        <ChevronRight size={14} aria-hidden />
      </button>
      {open && (
        <BoardDialog title={label} onClose={() => setOpen(false)}>
          <StandbyList members={members} />
        </BoardDialog>
      )}
    </>
  );
}

export function StandbyList({ members }: { members: StandbyMember[] }) {
  const teams = new Set(members.map((m) => m.teamName));
  return (
    <div className="standby-list">
      {teams.size === 1 && <h3>{members[0]?.teamName}</h3>}
      <ul>
        {members.map((m) => (
          <li key={m.threadId}>
            <div>
              <strong>{m.title || m.role || t('sidebar:untitled_session')}</strong>
              {teams.size > 1 && <span>{m.teamName}</span>}
              {m.role && m.role !== m.title && m.title && <span>{m.role}</span>}
            </div>
            <span data-startup={m.startup}>{t('teamRoles:startup_' + m.startup)}</span>
          </li>
        ))}
      </ul>
      <p>{t('teamRoles:firstTurn')}</p>
    </div>
  );
}
