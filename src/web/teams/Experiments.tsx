import { Users } from 'lucide-react';
import { useEffect } from 'react';
import { Button } from '../components/ui/button';
import { Switch } from '../components/ui/switch';
import { t } from '../i18n';
import type { Teams } from './useTeams';

export function Experiments({ teams, offline }: { teams: Teams; offline: boolean }) {
  const { status, client, saving, saveFailed, readFailed } = teams;
  useEffect(() => {
    void client.refresh();
  }, [client]);
  return (
    <section className="notification-dialog settings-section" aria-labelledby="teams-setting">
      <div className="notification-control">
        <strong id="teams-setting">
          <Users size={16} aria-hidden />
          Teams
        </strong>
        <Switch
          aria-labelledby="teams-setting"
          aria-describedby="teams-description"
          checked={status?.enabled ?? false}
          disabled={offline || saving || !status || readFailed}
          onCheckedChange={(enabled) => void client.toggle(enabled)}
        />
      </div>
      <p id="teams-description">{t('teams:description')}</p>
      {(readFailed || saveFailed) && (
        <p className="inline-error" role="alert">
          {readFailed ? t('teams:readFailed') : t('teams:saveFailed')}
          {readFailed && (
            <Button
              size="sm"
              variant="ghost"
              disabled={offline}
              onClick={() => void client.refresh()}
            >
              {t('settings:retry')}
            </Button>
          )}
        </p>
      )}
    </section>
  );
}
