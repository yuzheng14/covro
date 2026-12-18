import { isUserWaiting } from '../../shared/teams';
import { useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, Plus, Users } from 'lucide-react';
import type { Team, TeamSource } from '../../shared/teams';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { Button } from '../components/ui/button';
import { t } from '../i18n';
import type { Project } from '../../shared/types';
import { TeamEditor } from './TeamEditor';
import { TeamBoard } from './TeamBoard';
import type { Teams } from './useTeams';

function hasUnread(team: Team) {
  return team.results.some(
    (result) => result.audience === 'user' && result.version > result.readVersion,
  );
}
function needsInput(team: Team) {
  return team.tasks.some((task) => isUserWaiting(task.waiting));
}

export function TeamsDialog({
  teams,
  projects,
  projectId,
  onSource,
}: {
  teams: Teams;
  projects: Project[];
  projectId: string;
  onSource: (source: TeamSource) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { client, snapshot, readFailed } = teams;
  const navigation = useRef(0);
  const [sourceFailed, setSourceFailed] = useState(false);
  const [editor, setEditor] = useState<Team | 'new'>();
  const [selected, setSelected] = useState<string>();
  const list = snapshot?.teams ?? [];
  const current =
    list.find((team) => team.id === selected) ??
    list.find(hasUnread) ??
    list.find(needsInput) ??
    list[0];
  // Once a board is visible, a new result in another team must not switch it.
  useLayoutEffect(() => {
    if (current && !selected) setSelected(current.id);
  }, [current, selected]);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  async function openSource(source: TeamSource) {
    const attempt = ++navigation.current;
    setSourceFailed(false);
    const fresh = await client.refresh();
    if (attempt !== navigation.current || !ref.current?.open || !client.getState().open)
      return false;
    const team = fresh?.teams.find((team) => team.id === current?.id);
    if (
      !team?.members.some(
        (m) => m.available && m.threadId === source.threadId && m.projectId === source.projectId,
      )
    ) {
      if (!editor) setSourceFailed(true);
      return false;
    }
    onSource(source);
    return true;
  }
  function edit(team: Team | 'new') {
    navigation.current++;
    setSourceFailed(false);
    setEditor(team);
    if (team !== 'new') void client.refresh();
  }
  const create = (
    <Button className="teams-create" onClick={() => edit('new')}>
      <Plus size={16} aria-hidden />
      {t('teams:create')}
    </Button>
  );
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
          {current && create}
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
                <h1 aria-label={current.name}>
                  {list.length > 1 ? (
                    <Select
                      value={current.id}
                      onValueChange={(value) => {
                        navigation.current++;
                        setSourceFailed(false);
                        setSelected(value);
                      }}
                    >
                      <SelectTrigger className="teams-picker" aria-label={t('teams:switch')}>
                        <SelectValue>{current.name}</SelectValue>
                      </SelectTrigger>
                      <SelectContent align="start">
                        {list.map((team) => (
                          <SelectItem key={team.id} value={team.id}>
                            {team.name}
                            {hasUnread(team) || needsInput(team) ? ' •' : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    current.name
                  )}
                </h1>
                <p>
                  {t(current.members.length === 2 ? 'teams:oneMember' : 'teams:members', {
                    n: current.members.length - 1,
                  })}
                </p>
              </div>
              <Button
                className="teams-manage"
                variant="secondary"
                onClick={() => edit(current)}
                aria-label={t('teams:manage')}
              >
                <Users size={16} aria-hidden />
                <span>{t('teams:manage')}</span>
              </Button>
            </div>
            <TeamBoard
              team={current}
              onCommand={client.command}
              onOpenSource={openSource}
              onRefresh={client.refresh}
            />
          </>
        ) : (
          <div className="teams-empty">
            <Users size={32} aria-hidden />
            <h1>{t('teams:empty')}</h1>
            {create}
          </div>
        )}
      </div>
      {editor && (
        <TeamEditor
          initial={editor === 'new' ? undefined : editor}
          latest={editor === 'new' ? undefined : current}
          projects={projects}
          projectId={projectId}
          client={client}
          onSource={openSource}
          onClose={(id) => {
            navigation.current++;
            setEditor(undefined);
            if (id) setSelected(id);
          }}
        />
      )}
    </dialog>
  );
}
