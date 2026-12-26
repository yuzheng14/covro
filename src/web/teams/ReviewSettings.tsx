import { useEffect, useState } from 'react';
import { ChevronRight, RefreshCw } from 'lucide-react';
import type { ReviewPolicy, ReviewRecord, ReviewReport } from '../../shared/team-reviews';
import { Switch } from '../components/ui/switch';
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
  onChange: (value: ReviewPolicy, enabled: boolean) => void;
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

  const { limit, paused, ready } = value;
  const mode = !enabled ? 'off' : paused ? 'pause' : 'on';
  const remaining = limit === null || !report ? null : Math.max(0, limit - report.used);
  const exhausted = remaining === 0;
  return (
    <div className="review-settings">
      <div className="review-mode">
        <strong id="review-label">{t('teamRoles:autoReview')}</strong>
        <div
          className="team-review-modes"
          role="radiogroup"
          aria-labelledby="review-label"
          aria-describedby="review-quota"
        >
          {(['off', 'on', 'pause'] as const).map((key) => (
            <label key={key}>
              <input
                type="radio"
                name="review-mode"
                value={key}
                checked={mode === key}
                onChange={() => onChange({ ...value, paused: key === 'pause' }, key !== 'off')}
              />
              <span>{t('teamRoles:' + key)}</span>
            </label>
          ))}
        </div>
      </div>
      <small id="review-quota">{t('teamRoles:quota')}</small>
      {enabled && (
        <>
          <label className="review-ready">
            {t('teamRoles:notifyReady')}
            <Switch
              checked={ready}
              onCheckedChange={(ready) => onChange({ ...value, ready }, enabled)}
            />
          </label>
          <label className="review-limit">
            <span>{t('teamRoles:dailyLimit')}</span>
            {report && (
              <span className="review-usage" role="status" data-exhausted={exhausted}>
                {t(
                  remaining === null
                    ? 'teamRoles:used'
                    : exhausted
                      ? 'teamRoles:reached'
                      : 'teamRoles:remaining',
                  { used: report.used, n: remaining },
                )}
              </span>
            )}
            <input
              type="number"
              min={1}
              max={999}
              step={1}
              inputMode="numeric"
              aria-label={t('teamRoles:dailyLimit')}
              aria-describedby="review-period"
              value={limit ?? ''}
              placeholder={t('teamRoles:unlimited')}
              onChange={(e) =>
                onChange(
                  { ...value, limit: e.target.value === '' ? null : e.target.valueAsNumber },
                  enabled,
                )
              }
            />
          </label>
          <small id="review-period">{t('teamRoles:period')}</small>
        </>
      )}
      {teamId && (
        <details onToggle={(e) => setHistory(e.currentTarget.open)}>
          <summary>
            {t('teamRoles:activity')}
            <ChevronRight size={16} aria-hidden />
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
