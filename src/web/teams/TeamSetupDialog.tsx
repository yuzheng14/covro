import { useState } from 'react';
import { ArrowUpRight, ChevronDown, ListFilter, RefreshCw, UsersRound } from 'lucide-react';
import { isUserWaiting, type Team, type TeamMember, type TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { t } from '../i18n';
import { label, memberName } from './board';
import { BoardDialog } from './BoardDialog';
import { TaskDispatch, useTaskDispatch } from './TaskDispatch';
import { useTeamSetup } from './useTeamSetup';
import './team-setup.css';

type Setup = ReturnType<typeof useTeamSetup>;

function Member({ team, member }: { team: Team; member: TeamMember }) {
  const { threadId, readiness } = member;
  const role = team.memberRoles?.find((entry) => entry.threadId === threadId);
  const leader = team.leaderThreadId === threadId;
  const state = !member.available ? 'unavailable' : (readiness?.state ?? 'preparing');
  return (
    <>
      <div className="ui-row">
        <strong>
          {member.available
            ? memberName(team, threadId) || t('sidebar:untitled_session')
            : threadId.slice(-10)}
          {leader && ' · ' + t('teams:leader')}
        </strong>
        <span data-state={state}>{t('teamRoles:' + state)}</span>
      </div>
      {role && (
        <div>
          {role.role}
          {role.responsibility && ' · ' + role.responsibility}
        </div>
      )}
      {readiness?.revision && (
        <details>
          <summary>
            <ChevronDown size={14} aria-hidden />
            {t('instructions:title')} · {t('instructions:' + (readiness.status ?? 'unconfirmed'))}
          </summary>
          {t('instructions:revision')} · <code>{readiness.revision}</code>
        </details>
      )}
    </>
  );
}

function attention(task: TeamTask) {
  return (
    task.status === 'blocked' ||
    (task.status === 'assigned' &&
      task.dispatch?.assigneeThreadId === task.assigneeThreadId &&
      !task.dispatch.accepted &&
      (task.dispatch.status === 'failed' || task.dispatch.status === 'unknown'))
  );
}

function TeamProgress({
  team,
  onOpen,
  dispatch,
  refresh,
}: { team: Team; onOpen: () => void } & Pick<Setup, 'dispatch' | 'refresh'>) {
  const { attempts, send } = useTaskDispatch(team, dispatch);
  const [filter, setFilter] = useState(false);
  const issues = team.tasks.filter(attention);
  const onlyIssues = filter && issues.length > 0;
  const tasks = new Map<string | null, TeamTask[]>();
  for (const task of onlyIssues ? issues : team.tasks) {
    const owner = task.assigneeThreadId;
    if (!tasks.has(owner)) tasks.set(owner, []);
    tasks.get(owner)!.push(task);
  }
  const ready = team.members.filter((member) => member.readiness?.state === 'ready').length;
  const running = team.tasks.filter((task) => task.status === 'in_progress').length;
  const results = team.results.filter((result) => result.audience === 'user');
  return (
    <section className="setup-team" aria-label={team.name}>
      <div className="ui-row">
        <div>
          <strong>{team.name}</strong>
          <div className="setup-counts">
            <span>{t('teamRoles:readiness', { ready, total: team.members.length })}</span>
            {running > 0 && <span>{t('teamRoles:executing', { n: running })}</span>}
            {issues.length > 0 && (
              <Button
                className="ui-button setup-filter"
                variant={onlyIssues ? 'secondary' : 'ghost'}
                size="sm"
                aria-pressed={onlyIssues}
                onClick={() => setFilter(!filter)}
              >
                <ListFilter size={14} aria-hidden />
                {t('teamRoles:needsAttention', { n: issues.length })}
              </Button>
            )}
          </div>
        </div>
        <Button variant="secondary" size="sm" className="ui-button" onClick={onOpen}>
          {t('teamRoles:viewTeam')}
          <ArrowUpRight size={15} aria-hidden />
        </Button>
      </div>
      {!onlyIssues && results.length > 0 && (
        <section className="ui-card setup-results">
          <strong>{label('results')}</strong>
          {results.map((result) => (
            <details key={result.id}>
              <summary>
                <ChevronDown size={14} aria-hidden />
                {result.title}
              </summary>
              <div>{result.summary}</div>
            </details>
          ))}
        </section>
      )}
      {team.members
        .filter((member) => !onlyIssues || tasks.has(member.threadId))
        .map((member) => (
          <article className="ui-card" key={member.threadId}>
            <Member team={team} member={member} />
            {tasks.get(member.threadId)?.map((task) => (
              <div key={task.id} className="setup-task">
                <div className="ui-row">
                  <strong>{task.title}</strong>
                  <span data-state={attention(task) ? 'blocked' : task.status}>
                    {label(task.status)}
                  </span>
                </div>
                {task.waiting && (
                  <div data-state="blocked">
                    {task.waiting.kind === 'user' && !isUserWaiting(task.waiting)
                      ? t('teamFollowups:internal')
                      : task.waiting.reason}
                  </div>
                )}
                {!task.dispatch &&
                task.status === 'assigned' &&
                (task.deferredUntil || task.unmetDependencies?.length) ? (
                  <div data-state="blocked">
                    {label(task.deferredUntil ? 'deferred' : 'dispatchBlocked')}
                  </div>
                ) : null}
                {task.status === 'assigned' &&
                  task.dispatch?.assigneeThreadId === member.threadId && (
                    <div className="setup-dispatch">
                      <TaskDispatch
                        team={team}
                        task={task}
                        retryOnly
                        attempt={attempts.get(task.id)}
                        send={send}
                        onRefresh={refresh}
                      />
                    </div>
                  )}
              </div>
            ))}
          </article>
        ))}
      {tasks.has(null) && (
        <div className="ui-card">
          <strong>{t('teamRoles:unassignedTasks')}</strong>
          {tasks.get(null)?.map((task) => (
            <span key={task.id}>{task.title}</span>
          ))}
        </div>
      )}
    </section>
  );
}

export function TeamSetupDialog({
  threadId,
  projectId,
  projectName,
  onClose,
  onOpen,
}: {
  threadId: string;
  projectId: string | null;
  projectName?: string;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const { snapshot, readFailed, refresh, dispatch } = useTeamSetup(threadId);
  return (
    <BoardDialog title={t('teamRoles:setup')} onClose={onClose}>
      <div className="team-setup">
        <div className="setup-toolbar">
          <strong dir="auto">{projectName ?? projectId ?? t('common:unassigned')}</strong>
          <Button
            className="ui-button"
            size="icon"
            variant="ghost"
            title={t('teamRoles:refresh')}
            aria-label={t('teamRoles:refresh')}
            onClick={() => void refresh()}
          >
            <RefreshCw size={15} aria-hidden />
          </Button>
        </div>
        {readFailed ? (
          <div role="alert" className="ui-error">
            {t('teams:readFailed')}
          </div>
        ) : !snapshot ? (
          <div role="status">{t('common:loading_2')}</div>
        ) : !snapshot.teams.length ? (
          <div className="setup-empty" role="status">
            <UsersRound size={24} aria-hidden />
            {t('teamRoles:emptySetup')}
          </div>
        ) : (
          snapshot.teams.map((team) => (
            <TeamProgress
              key={team.id}
              team={team}
              dispatch={dispatch}
              refresh={refresh}
              onOpen={() => onOpen(team.id)}
            />
          ))
        )}
      </div>
    </BoardDialog>
  );
}
