import { useEffect, useId, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import type { TeamMember } from '../../shared/teams';
import type { Project } from '../../shared/types';
import { scopeKey, UNASSIGNED_SCOPE } from '../../shared/workspace-scope';
import { Button } from '../components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { t } from '../i18n';
import { api, workspaceReadTimeout } from '../lib/api';

export function SessionName({
  member,
  peers,
  project,
  leader,
}: {
  member: TeamMember;
  peers: TeamMember[];
  project?: string;
  leader?: boolean;
}) {
  const suffix = member.threadId.slice(-10);
  const ambiguous = peers.some(
    (other) => other.threadId !== member.threadId && other.threadId.endsWith(suffix),
  );

  return (
    <span className="teams-session-name">
      <strong>
        {member.available ? member.title || t('sidebar:untitled_session') : t('teams:unavailable')}
        {leader && <span className="teams-leader">{t('teams:leader')}</span>}
      </strong>
      <small title={member.threadId}>
        {project && <>{project} · </>}
        <bdi>{ambiguous ? member.threadId : suffix}</bdi>
      </small>
    </span>
  );
}

interface PickerProps {
  projects: Project[];
  projectId: string;
  disabled: boolean;
  roster: TeamMember[];
  onAdd: (member: TeamMember) => void;
}
export function SessionPicker({ projects, projectId, roster, disabled, onAdd }: PickerProps) {
  const triggerId = useId();
  const [scope, setScope] = useState(projectId);
  const available = projects.filter((project) => project.available);
  const active =
    scope === UNASSIGNED_SCOPE || available.some((project) => project.id === scope)
      ? scope
      : (available[0]?.id ?? UNASSIGNED_SCOPE);
  return (
    <div className="teams-directory">
      <label htmlFor={triggerId}>{t('teams:choose')}</label>
      <Select disabled={disabled} value={active} onValueChange={setScope}>
        <SelectTrigger id={triggerId}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="teams-project-menu" align="start">
          {available.map((project) => (
            <SelectItem key={project.id} value={project.id}>
              {project.name}
            </SelectItem>
          ))}
          <SelectItem value={UNASSIGNED_SCOPE}>{t('common:unassigned')}</SelectItem>
        </SelectContent>
      </Select>
      <SessionList key={active} scope={active} roster={roster} onAdd={onAdd} />
    </div>
  );
}

// Page the session directory independently. The sidebar may be filtered, collapsed
// or showing archived sessions, and its selection must not change during editing.
function SessionList({
  scope,
  roster,
  onAdd,
}: Pick<PickerProps, 'roster' | 'onAdd'> & { scope: string }) {
  const [rows, setRows] = useState<TeamMember[]>([]);
  const [query, setQuery] = useState<{ cursor?: string }>({});
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]);
    void api
      .threads(scope, query.cursor, false, signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setRows((previous) => {
          const entries = new Map(previous.map((m) => [m.threadId, m]));
          for (const thread of page.data) {
            if (
              thread.archived ||
              thread.historyVisible === false ||
              scopeKey(thread.projectId) !== scope
            )
              continue;
            entries.set(thread.id, {
              threadId: thread.id,
              projectId: thread.projectId,
              title: thread.title,
              available: true,
            });
          }
          return [...entries.values()];
        });
        setNext(page.nextCursor);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [scope, query]);
  return (
    <div className="teams-options" aria-busy={loading}>
      {rows.map((member) => {
        const added = roster.some((entry) => entry.threadId === member.threadId);
        return (
          <button
            type="button"
            className="teams-option"
            key={member.threadId}
            disabled={added || roster.length >= 101}
            onClick={() => onAdd(member)}
          >
            <SessionName member={member} peers={rows} />
            {added ? <Check size={16} /> : <Plus size={16} />}
          </button>
        );
      })}
      {loading ? (
        <p role="status">{t('common:loading_2')}</p>
      ) : failed ? (
        <p role="alert">
          {t('teams:listFailed')}{' '}
          <Button size="sm" variant="ghost" onClick={() => setQuery({ ...query })}>
            {t('settings:retry')}
          </Button>
        </p>
      ) : next ? (
        <Button variant="ghost" onClick={() => setQuery({ cursor: next })}>
          {t('sidebar:load_more_sessions')}
        </Button>
      ) : (
        !rows.length && <p>{t('teams:noSessions')}</p>
      )}
    </div>
  );
}
