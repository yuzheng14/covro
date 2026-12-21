import { Users } from 'lucide-react';
import { Button } from '../components/ui/button';
import { t } from '../i18n';
import type { Teams } from './useTeams';
import './teams.css';

export function TeamsEntry({ teams, strip = false }: { teams: Teams; strip?: boolean }) {
  const { status } = teams;
  if (!status?.enabled || teams.saving) return null;
  const { unreadCount, waitingCount } = status.inbox ? { unreadCount: 0, waitingCount: 0 } : status;
  const attention = unreadCount > 0 || waitingCount > 0;
  if (strip && !attention) return null;
  return (
    <Button
      className={strip ? 'teams-entry teams-strip' : 'teams-entry'}
      variant="ghost"
      size="sm"
      data-counts={attention || undefined}
      aria-haspopup="dialog"
      onClick={() => teams.client.visit(true)}
    >
      <Users size={17} aria-hidden />
      <span>Teams</span>
      {unreadCount > 0 && (
        <span className="teams-new">
          {t(unreadCount === 1 ? 'teams:oneResult' : 'teams:results', { n: unreadCount })}
        </span>
      )}
      {waitingCount > 0 && (
        <span className="teams-wait">{t('teams:waiting', { n: waitingCount })}</span>
      )}
    </Button>
  );
}
