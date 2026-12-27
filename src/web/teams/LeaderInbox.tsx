import { PageContext, PageEnd } from './pages';
import { useState, type ReactNode } from 'react';
import { ChevronRight, Inbox } from 'lucide-react';
import type { TeamSource } from '../../shared/teams';
import { isUserWaiting } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { t, formatNumber } from '../i18n';
import { BoardDialog } from './BoardDialog';
import { Results, ResultHost } from './ResultDetails';
import { TeamDecisions } from './TeamFollowups';
import type { Teams } from './useTeams';

export function LeaderEntry({ teams }: { teams: Teams }) {
  const inbox = teams.status?.inbox;
  if (!inbox) return null;
  const { threadId, waitingCount, unreadCount } = inbox;
  return (
    <Button
      className="teams-entry teams-strip leader-entry"
      size="sm"
      variant="ghost"
      aria-haspopup="dialog"
      onClick={(event) => {
        // WebKit may leave a tapped button unfocused. Give the dialog a return target.
        event.currentTarget.focus({ preventScroll: true });
        teams.client.visit(true, threadId);
      }}
    >
      <Inbox size={16} aria-hidden />
      {t('teams:inbox')}
      {waitingCount > 0 && (
        <span className="teams-wait">{t('teams:waiting', { n: waitingCount })}</span>
      )}
      {unreadCount > 0 && (
        <span className="teams-new">
          {t(unreadCount === 1 ? 'teams:oneResult' : 'teams:results', { n: unreadCount })}
        </span>
      )}
      <ChevronRight size={16} aria-hidden />
    </Button>
  );
}

export function LeaderInbox({
  teams,
  onSource,
  approvals,
}: {
  approvals?: ReactNode;
  teams: Teams;
  onSource: (source: TeamSource) => void;
}) {
  const { client, snapshot, inbox, readFailed } = teams;
  const [unavailable, setUnavailable] = useState(false);
  const list = snapshot?.teams.filter(
    (team) =>
      team.leaderThreadId === inbox &&
      (team.results.some((r) => r.audience === 'user') ||
        team.tasks.some((task) => isUserWaiting(task.waiting) || task.decisionPending)),
  );
  // Dispatch labels can be outside the page. Only actionable rows count.
  const loaded =
    list?.reduce(
      (sum, team) =>
        sum +
        team.results.length +
        team.tasks.filter((task) => isUserWaiting(task.waiting) || task.decisionPending).length,
      0,
    ) ?? 0;
  async function open(teamId: string, source: TeamSource) {
    setUnavailable(false);
    const fresh = await client.refresh();
    if (client.getState().inbox !== inbox || !fresh) return;
    if (
      !fresh.teams.some(
        (team) =>
          team.id === teamId &&
          team.leaderThreadId === inbox &&
          team.members.some(
            (m) =>
              m.available && m.threadId === source.threadId && m.projectId === source.projectId,
          ),
      )
    ) {
      setUnavailable(true);
      return;
    }
    onSource(source);
  }
  return (
    <BoardDialog title={t('teams:inbox')} onClose={() => client.visit(false)}>
      <div className="leader-inbox">
        {approvals}
        {readFailed ? (
          <div role="alert">
            {t('teams:readFailed')}{' '}
            <Button size="sm" variant="secondary" onClick={() => void client.refresh()}>
              {t('settings:retry')}
            </Button>
          </div>
        ) : !list ? (
          <p role="status">{t('common:loading_2')}</p>
        ) : (
          !approvals && !list.length && <p role="status">{t('teams:inboxEmpty')}</p>
        )}
        {unavailable && <p role="alert">{t('teams:unavailable')}</p>}
        {list?.map((team) => {
          const props = {
            team,
            onCommand: client.command,
            onOpenSource: (source: TeamSource) => void open(team.id, source),
          };
          return (
            <section key={team.id}>
              <h3>{team.name}</h3>
              <PageContext.Provider value={client.reader(team.id)}>
                <TeamDecisions {...props} />
              </PageContext.Provider>
              <div className="tb-highlights">
                <PageContext.Provider value={client.reader(team.id)}>
                  <ResultHost {...props}>
                    <Results {...props} />
                  </ResultHost>
                </PageContext.Provider>
              </div>
            </section>
          );
        })}
        <PageEnd
          title={
            snapshot?.total
              ? formatNumber(loaded) + ' / ' + formatNumber(snapshot.total)
              : undefined
          }
          page={{
            enabled: !!teams.nextCursor,
            load: client.moreBrief,
            data: { nextCursor: teams.nextCursor },
            loading: teams.loadingMore,
            failed: teams.moreFailed,
          }}
        />
      </div>
    </BoardDialog>
  );
}
