import { useEffect, useState } from 'react';
import { ChevronRight, RefreshCw } from 'lucide-react';
import type { ReviewPolicy, ReviewRecord, ReviewReport } from '../../shared/team-reviews';
import { Button } from '../components/ui/button';
import { formatDate, t } from '../i18n';
import { request, workspaceReadTimeout } from '../lib/api';
import './review-settings.css';

function Activity({ rows }: { rows: ReviewRecord[] }) {
  if (!rows.length) return <p>{t('teamRoles:noReviews')}</p>;
  return (
    <ol>
      {rows.map(({ at, taskId, title, trigger, status, reason }, i) => (
        <li key={taskId + '-' + at + '-' + i}>
          <strong>{title}</strong>
          <time dateTime={new Date(at).toISOString()}>
            {formatDate(new Date(at), {
              month: 'short',
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            })}
          </time>
          <span>
            {t('teamRoles:trigger_' + trigger)} · {t('teamRoles:review_' + status)}
            {reason && ' · ' + t('teamRoles:skip_' + reason)}
          </span>
        </li>
      ))}
    </ol>
  );
}

interface Props {
  teamId?: string;
  enabled: boolean;
  value: ReviewPolicy;
  onChange: (value: ReviewPolicy) => void;
}

export function ReviewSettings({ teamId, enabled, value, onChange }: Props) {
  const [history, setHistory] = useState(false);
  const [reload, setReload] = useState(0);
  const [report, setReport] = useState<ReviewReport>();
  const [failed, setFailed] = useState(false);
  const read = !!teamId && (enabled || history);
  useEffect(() => {
    if (!teamId || !read) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]);
    const path =
      '/api/teams/' + encodeURIComponent(teamId) + '/reviews' + (history ? '?history=1' : '');
    setFailed(false);
    setReport(undefined);
    void request<ReviewReport>(path, undefined, signal)
      .then((data) => {
        if (!controller.signal.aborted) setReport(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [teamId, read, history, reload]);

  if (!enabled && !teamId) return null;
  const { limit, paused, ready } = value;
  const remaining = limit === null ? null : Math.max(0, limit - (report?.used ?? 0));
  const exhausted = remaining === 0;
  return (
    <div className="review-settings">
      {enabled && (
        <>
          <label className="teams-auto-review">
            <input
              type="checkbox"
              checked={ready}
              onChange={(e) => onChange({ ...value, ready: e.target.checked })}
            />
            {t('teamRoles:notifyReady')}
          </label>
          <label className="teams-auto-review">
            <input
              type="checkbox"
              checked={paused}
              onChange={(e) => onChange({ ...value, paused: e.target.checked })}
            />
            {t('teamRoles:pause')}
          </label>
          <label className="review-limit">
            {t('teamRoles:dailyLimit')}
            <input
              type="number"
              min={1}
              max={999}
              step={1}
              inputMode="numeric"
              value={limit ?? ''}
              placeholder={t('teamRoles:unlimited')}
              onChange={(e) =>
                onChange({ ...value, limit: e.target.value === '' ? null : e.target.valueAsNumber })
              }
            />
          </label>
          <small>{t('teamRoles:period')}</small>
          {report && (
            <div className="review-usage" role="status" data-exhausted={exhausted}>
              {paused && <strong>{t('teamRoles:skip_paused')} · </strong>}
              {t(
                remaining === null
                  ? 'teamRoles:used'
                  : exhausted
                    ? 'teamRoles:reached'
                    : 'teamRoles:remaining',
                { used: report.used, n: remaining },
              )}
            </div>
          )}
        </>
      )}
      {teamId && (
        <details onToggle={(e) => setHistory(e.currentTarget.open)}>
          <summary>
            <ChevronRight size={16} aria-hidden />
            {t('teamRoles:activity')}
          </summary>
          {history && report?.recent && <Activity rows={report.recent} />}
        </details>
      )}
      {read && !report && !failed && <p>{t('common:loading')}</p>}
      {failed && read && <p role="alert">{t('teams:readFailed')}</p>}
      {read && (failed || (history && report)) && (
        <Button type="button" variant="ghost" size="sm" onClick={() => setReload((n) => n + 1)}>
          <RefreshCw size={14} aria-hidden />
          {t(failed ? 'settings:retry' : 'teamRoles:refresh')}
        </Button>
      )}
    </div>
  );
}
