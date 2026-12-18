import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import type { Team, TeamSource } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { t } from '../i18n';
import { TeamBoard } from './TeamBoard';
import type { Teams } from './useTeams';

function hasUnread(team: Team) {
  return team.results.some((result) => result.version > result.readVersion);
}
function needsInput(team: Team) {
  return team.tasks.some((task) => task.waiting?.kind === 'user');
}

export function TeamsDialog({
  teams,
  onSource,
}: {
  teams: Teams;
  onSource: (source: TeamSource) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { client, snapshot, readFailed } = teams;
  const navigation = useRef(0);
  const [sourceFailed, setSourceFailed] = useState(false);
  const [selected, setSelected] = useState<string>();
  const list = snapshot?.teams ?? [];
  const current =
    list.find((team) => team.id === selected) ??
    list.find(hasUnread) ??
    list.find(needsInput) ??
    list[0];
  // Once a board is visible, a new result in another team must not switch it.
  useLayoutEffect(() => {
    if (current) setSelected(current.id);
  }, [current]);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  async function openSource(source: TeamSource) {
    const attempt = ++navigation.current;
    setSourceFailed(false);
    const fresh = await client.refresh();
    if (attempt !== navigation.current || !ref.current?.open || !client.getState().open) return;
    const team = fresh?.teams.find((team) => team.id === current?.id);
    if (
      !team?.members.some(
        (m) => m.available && m.threadId === source.threadId && m.projectId === source.projectId,
      )
    ) {
      setSourceFailed(true);
      return;
    }
    onSource(source);
  }
  function back() {
    client.visit(false);
  }
  return (
    <dialog
      ref={ref}
      className="teams-dialog"
      aria-label="Teams"
      onCancel={(event) => {
        event.preventDefault();
        back();
      }}
    >
      <header className="teams-bar">
        <div>
          <Button variant="ghost" onClick={back} className="teams-back">
            <ArrowLeft size={17} aria-hidden />
            {t('workspace:workspace')}
          </Button>
          <strong>Teams</strong>
        </div>
      </header>
      <div className="teams-page">
        {sourceFailed && !readFailed && (
          <div role="alert" className="teams-alert">
            {t('teams:unavailable')}
          </div>
        )}
        {readFailed && (
          <div role="alert" className="teams-alert">
            {t('teams:readFailed')}
            <Button size="sm" variant="ghost" onClick={() => void client.refresh()}>
              {t('settings:retry')}
            </Button>
          </div>
        )}
        {!snapshot ? (
          !readFailed && <p role="status">{t('common:loading_2')}</p>
        ) : current ? (
          <>
            <div className="teams-heading">
              <div>
                <div className="teams-picker">
                  <h1>{current.name}</h1>
                  {list.length > 1 && (
                    <>
                      <ChevronDown size={18} aria-hidden />
                      <select
                        aria-label={t('teams:switch')}
                        value={current.id}
                        onChange={(event) => {
                          navigation.current++;
                          setSourceFailed(false);
                          setSelected(event.target.value);
                        }}
                      >
                        {list.map((team) => (
                          <option key={team.id} value={team.id}>
                            {team.name}
                            {hasUnread(team) || needsInput(team) ? ' •' : ''}
                          </option>
                        ))}
                      </select>
                    </>
                  )}
                </div>
                <p>
                  {t(current.members.length === 2 ? 'teams:oneMember' : 'teams:members', {
                    n: current.members.length - 1,
                  })}
                </p>
              </div>
            </div>
            <TeamBoard team={current} onCommand={client.command} onOpenSource={openSource} />
          </>
        ) : (
          <h1>{t('teams:empty')}</h1>
        )}
      </div>
    </dialog>
  );
}
