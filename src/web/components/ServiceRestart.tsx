import { useEffect } from 'react';
import { RotateCw } from 'lucide-react';
import { formatList, t } from '../i18n';
import { useServiceRestart, type ServiceRestart } from '../hooks/useServiceRestart';
import { Button } from './ui/button';

function statusText(restart: ServiceRestart, connected: boolean) {
  const run = restart.status?.run;
  if (restart.unreachable) return t('settings:restart_unreachable');
  if (restart.disconnected)
    return t(
      restart.active ? 'settings:restart_reconnecting' : 'settings:restart_status_unavailable',
    );
  if (run?.phase === 'failed') return t('settings:restart_failed');
  if (!run) return '';
  if (run.phase === 'succeeded' && !connected) return t('settings:restart_reconnecting');
  return t(`settings:restart_phase_${run.phase}`);
}

export function ServiceRestartControl({
  connected,
  onSettled,
}: {
  connected: boolean;
  onSettled: (id: string) => void;
}) {
  const restart = useServiceRestart();
  const { status } = restart;
  const run = status?.run;
  const settled =
    !restart.active && !restart.disconnected && (connected || run?.phase !== 'succeeded')
      ? run?.id
      : undefined;
  useEffect(() => {
    if (settled) onSettled(settled);
  }, [settled, onSettled]);
  const blockers = status?.blockers ?? [];
  const tasks = formatList(blockers.map((blocker) => t(`settings:restart_blocker_${blocker}`)));
  const text = statusText(restart, connected);
  const waiting = status?.run?.phase === 'waiting';
  return (
    <section className="service-restart" aria-labelledby="service-restart-title">
      <h3 className="sr-only" id="service-restart-title">
        {t('settings:restart_title')}
      </h3>
      <p>
        {status?.supported === false
          ? t('settings:restart_unsupported')
          : t('settings:restart_description')}
      </p>
      {status?.supported && !restart.active && !restart.disconnected && tasks && (
        <p>{t('settings:restart_busy', { tasks })}</p>
      )}
      {text && (
        <div
          className="gateway-status"
          role="status"
          data-pending={restart.active || restart.disconnected || !connected}
          data-failed={status?.run?.phase === 'failed' || restart.unreachable}
        >
          <strong>{text}</strong>
          {waiting && !restart.disconnected && tasks && <span>{tasks}</span>}
          {status?.run?.failure && (
            <span>{t(`settings:restart_failure_${status.run.failure}`)}</span>
          )}
        </div>
      )}
      {run && (run.phase === 'failed' || restart.unreachable) && (
        <details>
          <summary>{t('common:technical_details')}</summary>
          <p>{t('settings:restart_recovery_help')}</p>
          <code>{run.id}</code>
        </details>
      )}
      {restart.error && (
        <p className="gateway-error" role="alert">
          {t(
            restart.error === 'unknown'
              ? 'settings:restart_receipt_unknown'
              : restart.error === 'cancel'
                ? 'settings:restart_cancel_unknown'
                : 'settings:restart_request_failed',
          )}
        </p>
      )}
      {status?.supported && (
        <Button
          variant="secondary"
          size="sm"
          disabled={restart.busy || restart.disconnected || (!waiting && restart.active)}
          onClick={() => void restart.submit(waiting)}
        >
          {!waiting && <RotateCw size={15} aria-hidden="true" />}
          {waiting
            ? t('settings:restart_cancel')
            : t(
                restart.error === 'unknown'
                  ? 'settings:restart_retry_request'
                  : 'settings:restart_when_idle',
              )}
        </Button>
      )}
    </section>
  );
}
