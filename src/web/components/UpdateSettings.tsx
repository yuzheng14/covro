import { displayMessage } from '../i18n/messages';
import { t, formatList, formatDate } from '../i18n';
import type { CodexCompatibility } from '../../shared/codex-compatibility';
import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CircleAlert,
  CircleCheck,
  Clock3,
  Download,
  ExternalLink,
  History,
  RefreshCw,
  CodeXml,
} from 'lucide-react';
import {
  automaticRepeat,
  automaticUpdateWaiting,
  releaseChannels,
  updateActive,
  updateCanCheck,
  type ReleaseChannel,
  type UpdateStatus,
} from '../../shared/updates';
import { compareVersions, validVersion } from '../../shared/versions';
import type { Updates } from '../hooks/useUpdates';
import { Button } from './ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Switch } from './ui/switch';
import { UpdateGithubQuery, useGithubQuery } from './UpdateGithubQuery';
import { UpdateReleaseNotes } from './UpdateReleaseNotes';
import { UpdateRunDetails } from './UpdateRunDetails';
import { releasesUrl } from '../../shared/release-notes';

const labels: Record<ReleaseChannel, string> = {
  get stable() {
    return t('updates:stable');
  },
  get beta() {
    return t('updates:beta');
  },
  get dev() {
    return t('updates:development');
  },
};
const phaseLabels = {
  get installing() {
    return t('updates:installing_candidate_version');
  },
  get waiting() {
    return t('updates:waiting_for_tasks_to_finish');
  },
  get stopping() {
    return t('updates:backing_up_and_restarting');
  },
  get verifying() {
    return t('updates:verifying_new_version');
  },
  get succeeded() {
    return t('updates:update_successful');
  },
  get rolledBack() {
    return t('updates:previous_version_restored');
  },
  get cancelled() {
    return t('updates:cancelled');
  },
  get failed() {
    return t('updates:update_failed');
  },
};
const compatibilityLabels = {
  get verified() {
    return t('updates:verified');
  },
  get unverified() {
    return t('updates:unverified');
  },
  get unsupported() {
    return t('updates:explicitly_unsupported');
  },
  get unknown() {
    return t('updates:cannot_confirm');
  },
};

function Compatibility({ value, title }: { value: CodexCompatibility; title: string }) {
  return (
    <div>
      <strong>
        {title} · {value.version ?? t('updates:unrecognized')} · {compatibilityLabels[value.status]}
      </strong>
      {value.manifest && (
        <p>
          {t('updates:recommended_verified', {
            v0: value.manifest.recommended,
            v1: formatList(value.manifest.verified),
          })}
        </p>
      )}
    </div>
  );
}

function automaticStatus(status: UpdateStatus) {
  const { settings, available, run, automaticTarget, automaticError } = status;
  if (!settings.automatic) return t('updates:disabled');
  if (automaticError && updateCanCheck(run)) return t('updates:automaticCheckFailed');
  if (automaticUpdateWaiting(run)) return t('updates:stopAuto');
  if (updateActive(run)) return t('updates:locked');
  if (!available || available.requestedChannel !== settings.channel || status.checkError)
    return t('updates:waitingCheck');
  if (!automaticTarget) {
    if (available.version === status.version && !status.runtime?.migration)
      return t('updates:no_updates_available');
    return t('updates:ineligible');
  }
  if (automaticRepeat(run, automaticTarget))
    return t('updates:noRepeat', { version: automaticTarget.version });
  return [
    t('updates:automaticTarget'),
    automaticTarget.channel === settings.channel
      ? automaticTarget.version
      : labels[automaticTarget.channel] + ' ' + automaticTarget.version,
    'Codex ' +
      automaticTarget.codex.version +
      ' ' +
      compatibilityLabels[automaticTarget.codex.status],
  ].join(' · ');
}

export function UpdateSettings({
  updates,
  visible,
  onOpenPaths,
}: {
  updates: Updates;
  visible: boolean;
  onOpenPaths: () => void;
}) {
  const { status, busy, checking, checkError, error, reloadError } = updates;
  const github = useGithubQuery(visible);
  const [preview, setPreview] = useState<{
    channel: ReleaseChannel;
    subscription: ReleaseChannel;
  }>();
  const run = status?.run;
  const active = updateActive(run);
  const pending = automaticUpdateWaiting(run);
  const subscription = status?.settings.channel ?? 'stable';
  const channel =
    run && active && !pending
      ? run.channel
      : !pending && preview?.subscription === subscription
        ? preview.channel
        : subscription;
  const [downgradeConsent, setDowngradeConsent] = useState<string>();

  const available =
    (status?.available?.requestedChannel ?? status?.available?.channel) === channel
      ? status?.available
      : undefined;
  const selected = active
    ? (run?.candidate ??
      (available &&
      available.version === run?.target &&
      (!run.commit || available.commit === run.commit)
        ? available
        : undefined))
    : available;
  const checkFailure = updateCanCheck(run) && !checking && (checkError || status?.checkError);
  const canCheck = updateCanCheck(status?.run);
  const migration = Boolean(status?.runtime?.migration);
  const current =
    selected &&
    status &&
    validVersion(status.version) &&
    compareVersions(selected.version, status.version) === 0;
  const [codexConsent, setCodexConsent] = useState<string>();
  const identity = JSON.stringify([
    channel,
    selected?.version,
    selected?.commit,
    selected?.channel,
    selected?.codex,
    selected?.codexError,
    selected?.codexTarget,
    status?.runtime,
    active,
  ]);
  const confirmedCodex = codexConsent === identity;
  const compatibility = selected?.codex;
  const needsCodexConsent = (!current || migration) && compatibility?.status === 'unverified';
  const codexBlocked =
    (!current || migration) &&
    selected &&
    (!compatibility ||
      compatibility.status === 'unknown' ||
      compatibility.status === 'unsupported' ||
      (needsCodexConsent && !confirmedCodex));
  useEffect(() => {
    setCodexConsent(undefined);
    setDowngradeConsent(undefined);
  }, [identity, visible]);

  useEffect(() => {
    setPreview(undefined);
  }, [subscription]);

  const allowDowngrade = downgradeConsent === identity;
  const target = active ? run?.target : selected?.version;
  const source = active ? (run?.sourceChannel ?? selected?.channel) : selected?.channel;
  const onlySubscription = current && !migration;
  const restart = target && (!onlySubscription || active);
  const risk =
    restart && (!compatibility || compatibility.status !== 'verified' || selected?.codexError);
  const blocked = Boolean(status?.runtime?.error || selected?.codexError || codexBlocked);
  const latestLabel = available?.preinstalled
    ? t('updates:target_version')
    : t('updates:channelLatest');
  const targetLabel = active
    ? run?.automatic
      ? t('updates:automaticTarget')
      : t('updates:plan')
    : latestLabel;
  // The installed version is a fallback for reading notes only, never an install target.
  const notes = target
    ? { version: target, label: targetLabel }
    : status && { version: status.version, label: t('updates:releaseNotesInstalled') };
  const differentCheck =
    pending &&
    available &&
    (available.version !== target ||
      available.commit !== selected?.commit ||
      available.codex.status !== compatibility?.status ||
      available.codex.version !== compatibility?.version);
  const previous = run && !active ? run : undefined;
  const phase =
    run &&
    (run.phase === 'waiting' && run.transactionStartedAt
      ? t('updates:frozen')
      : phaseLabels[run.phase]);
  const needsReview = previous?.phase === 'failed' || previous?.phase === 'rolledBack';
  const lastResult = previous && (
    <section className="update-progress update-last" data-phase={previous.phase}>
      <strong role={needsReview ? 'status' : undefined}>
        <History size={16} aria-hidden />
        {t('updates:lastRun')} · {previous.from} → {previous.target} · {phase}
      </strong>
      <small>
        {formatDate(new Date(previous.updatedAt), { dateStyle: 'short', timeStyle: 'short' })}
        {previous.sourceChannel && ' · ' + labels[previous.sourceChannel]}
      </small>
      {needsReview && (
        <p>
          {t('updates:lastReported', {
            version:
              status && validVersion(status.version) ? status.version : t('updates:unrecognized'),
          })}
        </p>
      )}
      <p>{t(`updates:${previous.phase}Description`)}</p>
      <UpdateRunDetails run={previous} />
    </section>
  );
  function decisionTitle() {
    if (active) return phase;
    if (!status) return t('common:loading_2');
    if (checking) return t('updates:checking_for_updates');
    if (!target) return t('updates:current_covro');
    if (onlySubscription) return t('updates:this_channel_is_already_at_the_current_version');
    if (risk) return compatibilityLabels[compatibility?.status ?? 'unknown'];
    if (
      selected?.downgrade ||
      migration ||
      !status.supported ||
      status.runtime?.error ||
      checkError
    )
      return t('updates:target_version');
    return t('updates:ready');
  }
  const Mark = active
    ? Clock3
    : risk || checkFailure || status?.runtime?.error
      ? CircleAlert
      : target
        ? CircleCheck
        : RefreshCw;
  const pathButton = (
    <Button variant="ghost" size="sm" onClick={onOpenPaths}>
      {t('settings:path_settings')}
    </Button>
  );
  const targetCodex = compatibility?.version ?? (active ? run?.codex?.version : undefined);
  const runtime =
    active && run?.runtime
      ? { current: run.runtime.from, target: run.runtime.target }
      : status?.runtime;
  const check = () => {
    setCodexConsent(undefined);
    setDowngradeConsent(undefined);
    void updates.check(pending ? undefined : channel);
  };
  const install = () => {
    setCodexConsent(undefined);
    setDowngradeConsent(undefined);
    if (!selected || !status) return;
    if (onlySubscription) {
      void updates.configure({ ...status.settings, channel });
      return;
    }
    void updates.start(
      channel,
      allowDowngrade,
      needsCodexConsent && confirmedCodex && compatibility?.version
        ? { version: compatibility.version, target: selected.version }
        : undefined,
    );
  };
  return (
    <section
      className="update-settings"
      aria-label={t('sidebar:settings_category_updates')}
      hidden={!visible}
    >
      {needsReview && lastResult}
      {status?.checkedAt && (
        <div className="update-settings-heading">
          <small>
            {t('updates:checked', {
              time: formatDate(new Date(status.checkedAt), {
                dateStyle: 'short',
                timeStyle: 'short',
              }),
            })}
          </small>
        </div>
      )}
      <section
        className={active ? 'update-decision update-progress' : 'update-decision'}
        data-phase={active ? run?.phase : undefined}
        data-warning={Boolean(risk || checkFailure || status?.runtime?.error)}
      >
        <div className="update-line">
          <strong role="status">
            <Mark size={16} aria-hidden />
            {decisionTitle()}
          </strong>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy || checking || !canCheck}
            onClick={check}
          >
            <RefreshCw size={16} aria-hidden />
            {checking && canCheck
              ? t('updates:checking_for_updates')
              : t('updates:check_for_updates')}
          </Button>
        </div>
        <section aria-label={restart ? t('updates:target_version_compatibility') : undefined}>
          {status && (
            <div className="update-versions">
              <section
                className="update-codex"
                aria-label={t('updates:current_codex')}
                data-state={status.codex.status}
              >
                <small>{t('updates:current_covro')}</small>
                <strong>{status.version}</strong>
                <span>Codex {status.codex.version ?? t('updates:unrecognized')}</span>
                <small>{compatibilityLabels[status.codex.status]}</small>
              </section>
              {restart && (
                <>
                  <ArrowRight size={20} aria-hidden />
                  <section
                    className={differentCheck ? 'update-codex' : 'update-codex update-available'}
                    data-state={compatibility?.status}
                  >
                    <small>
                      {targetLabel}
                      {source && ' · ' + labels[source]}
                    </small>
                    <strong>{target}</strong>
                    <span>
                      {t('updates:after_restart')} {targetCodex ?? t('updates:unrecognized')}
                    </span>
                    <small>{compatibilityLabels[compatibility?.status ?? 'unknown']}</small>
                  </section>
                </>
              )}
            </div>
          )}
          {runtime && (migration || status?.runtime?.error) && (
            <p>
              Node.js {runtime.current.nodeVersion}{' '}
              {runtime.target && ' → ' + runtime.target.nodeVersion}
            </p>
          )}
          {status?.runtime?.error && !active && (
            <div className="inline-error" role="alert">
              <p>{t('updates:runtime_unavailable')}</p>
              <details>
                <summary>{t('common:technical_details')}</summary>
                <pre>{status.runtime.error}</pre>
              </details>
            </div>
          )}
          {risk && !active && (
            <div className="update-warning update-compatibility-warning">
              <div>
                {selected?.codexError
                  ? t('updates:restart_unavailable')
                  : t(
                      `updates:${compatibility?.status === 'unverified' ? 'unverified_combination' : compatibility?.status === 'unsupported' ? 'unsupported_combination' : 'unknown_compatibility'}`,
                      { version: targetCodex },
                    )}
                {compatibility?.manifest && (
                  <p>
                    {t('updates:recommended_verified', {
                      v0: compatibility.manifest.recommended,
                      v1: formatList(compatibility.manifest.verified),
                    })}
                  </p>
                )}
              </div>
              {pathButton}
            </div>
          )}
        </section>
        {status && !status.supported && (
          <div className="update-warning">
            <p>{t('updates:manualUpdate')}</p>
            {status.unsupportedReason && (
              <details>
                <summary>{t('common:technical_details')}</summary>
                <pre>{status.unsupportedReason}</pre>
              </details>
            )}
          </div>
        )}
        {(error || checkFailure || reloadError) && (
          <div className="inline-error" role="alert">
            <p>{displayMessage(reloadError ?? error) ?? t('updates:checkFailed')}</p>
            {checkFailure && (
              <details>
                <summary>{t('common:technical_details')}</summary>
                <pre>{checkFailure}</pre>
              </details>
            )}
          </div>
        )}
        {previous && previous.target === target && previous.phase === 'cancelled' && (
          <p className="update-warning">
            {t('updates:lastRun')} · {previous.target} · {phase}
          </p>
        )}
        {run && active ? (
          <>
            <p>{t(`updates:${run.phase}Description`)}</p>
            <div className="update-actions">
              <span>{t(pending ? 'updates:recheck' : 'updates:locked')}</span>
              {pending && (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void updates.cancel(run.id)}
                >
                  {t(
                    updates.cancelling
                      ? 'updates:cancelRequested'
                      : 'updates:cancel_pending_update',
                  )}
                </Button>
              )}
            </div>
            {differentCheck && (
              <p className="update-available">
                {latestLabel} · {available.version} ·{' '}
                {available.version === status?.version
                  ? t('updates:this_channel_is_already_at_the_current_version')
                  : compatibilityLabels[available.codex.status]}{' '}
                · Codex {available.codex.version ?? t('updates:unrecognized')}
              </p>
            )}
            <UpdateRunDetails run={run} />
          </>
        ) : (
          status?.supported &&
          selected &&
          (!onlySubscription || channel !== subscription) && (
            <>
              {needsCodexConsent && !selected.codexError && (
                <label className="update-downgrade update-codex-consent">
                  <input
                    type="checkbox"
                    aria-label={t('updates:allow_trying_an_unverified_codex_combination')}
                    checked={confirmedCodex}
                    disabled={busy || checking}
                    onChange={(event) =>
                      setCodexConsent(event.target.checked ? identity : undefined)
                    }
                  />
                  {t('updates:i_agree_to_try_the_unverified_combination_of', {
                    v0: compatibility.version,
                    v1: target,
                  })}
                </label>
              )}
              {selected.downgrade && (
                <label className="update-downgrade">
                  <input
                    type="checkbox"
                    checked={allowDowngrade}
                    disabled={busy || checking}
                    onChange={(event) =>
                      setDowngradeConsent(event.target.checked ? identity : undefined)
                    }
                  />
                  {t('updates:allow_downgrade_incompatible_databases_still_block_switching')}
                </label>
              )}
              <div className="update-actions">
                <span>
                  {onlySubscription ? t('updates:noRestart') : t('updates:noCli')}{' '}
                  {source !== channel && t('updates:retained', { channel: labels[channel] })}
                </span>
                <Button
                  disabled={
                    busy ||
                    checking ||
                    blocked ||
                    !!reloadError ||
                    !!checkError ||
                    !!(selected.downgrade && !allowDowngrade)
                  }
                  onClick={install}
                >
                  {!onlySubscription && <Download size={16} aria-hidden />}
                  {onlySubscription
                    ? t('updates:use_this_channel')
                    : current && migration
                      ? t('updates:migrate_and_restart')
                      : selected.downgrade
                        ? t('updates:switch_and_restart', { version: target })
                        : t('updates:update_and_restart')}
                </Button>
              </div>
            </>
          )
        )}
      </section>
      {status && (
        <UpdatePreferences
          key={JSON.stringify([subscription, run?.id, pending, visible])}
          updates={updates}
          status={status}
          channel={channel}
          preview={(next) => setPreview({ channel: next, subscription })}
        />
      )}
      <UpdateGithubQuery query={github} />
      <UpdateReleaseNotes
        source={notes}
        method={github.method}
        loadFailed={github.loadFailed}
        checking={checking && !target}
      />
      {!needsReview && lastResult}
      {status && (
        <details className="update-fold update-runtime">
          <summary>
            <CodeXml size={16} aria-hidden />
            {t('updates:installation_source')}
          </summary>
          <p>
            {t(
              channel === 'stable'
                ? 'updates:verified_releases_for_everyday_use'
                : channel === 'beta'
                  ? 'updates:try_features_being_prepared_for_release'
                  : 'updates:follows_checked_main_commits_for_developers_testing_new',
            )}
          </p>
          <div className="update-source">
            {t('updates:version_source_official_npm_registry', {
              v0: source
                ? source === 'stable'
                  ? 'latest'
                  : source
                : channel === 'stable'
                  ? 'latest'
                  : `latest / ${channel}`,
            })}
          </div>
          {status && (
            <>
              <p>
                Covro {status.version} <code>{status.commit}</code>
              </p>
              <Compatibility title={t('updates:current_codex')} value={status.codex} />
            </>
          )}
          {selected && (
            <>
              <p>
                Covro {selected.version} <code>{selected.commit}</code>
              </p>
              {compatibility && (
                <Compatibility title={t('updates:after_restart')} value={compatibility} />
              )}
              {selected.codexTarget && (
                <pre>
                  {selected.codexTarget.identity.resolved}
                  {'\n'}
                  {selected.codexTarget.identity.executable}
                </pre>
              )}
            </>
          )}
          {runtime && (
            <>
              <pre>
                Node.js {runtime.current.nodeVersion}
                {'\n'}
                {runtime.current.node}
                {'\n'}
                {runtime.current.entry}
              </pre>
              {runtime.target && (
                <pre>
                  → {runtime.target.nodeVersion}
                  {'\n'}
                  {runtime.target.node}
                  {'\n'}
                  {runtime.target.entry}
                </pre>
              )}
            </>
          )}
          <p>
            {t('updates:updates_preserve_configuration_projects_and_session_history_processing')}
          </p>
        </details>
      )}
      <div className="update-line">
        {(!risk || active) && pathButton}
        <a href={releasesUrl} target="_blank" rel="noreferrer">
          {t('updates:update_history')} <ExternalLink size={12} aria-hidden />
        </a>
      </div>
    </section>
  );
}

function UpdatePreferences({
  updates,
  status,
  channel,
  preview,
}: {
  updates: Updates;
  status: UpdateStatus;
  channel: ReleaseChannel;
  preview: (value: ReleaseChannel) => void;
}) {
  const { busy, checking, savingSettings, settingsError } = updates;
  const subscription = status.settings.channel;
  const active = updateActive(status.run);
  const pending = automaticUpdateWaiting(status.run);
  const canCheck = updateCanCheck(status.run);
  const [planChannel, setPlanChannel] = useState<ReleaseChannel>();
  return (
    <section className="update-preferences">
      <h4>{t('updates:preferences')}</h4>
      <div className="update-channel">
        <div>
          <strong>{t('updates:release_channel')}</strong>
          <p>
            {!active && channel !== subscription
              ? t('updates:subscribed_to_switches_to_after_a_successful_update', {
                  v0: labels[subscription],
                  v1: labels[channel],
                })
              : active
                ? labels[subscription]
                : t('updates:subscribed', { channel: labels[subscription] })}
          </p>
        </div>
        <Select
          value={pending ? (planChannel ?? subscription) : channel}
          disabled={busy || checking || !canCheck}
          onValueChange={(value) => {
            const next = value as ReleaseChannel;
            if (pending) {
              setPlanChannel(next);
              return;
            }
            preview(next);
            void updates.check(next);
          }}
        >
          <SelectTrigger aria-label={t('updates:release_channel')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {releaseChannels.map((entry) => (
              <SelectItem key={entry} value={entry}>
                {labels[entry]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {pending && planChannel && planChannel !== subscription && (
        <div className="update-warning">
          <p>{t('updates:changePlan')}</p>
          <Button variant="ghost" disabled={busy} onClick={() => setPlanChannel(undefined)}>
            {t('common:cancel')}
          </Button>
          <Button
            disabled={busy || checking}
            onClick={async () => {
              if (await updates.configure({ ...status.settings, channel: planChannel }))
                void updates.check();
            }}
          >
            {t('updates:savePlan')}
          </Button>
        </div>
      )}
      {status.supported && (
        <div className="update-control">
          <div>
            <strong id="update-automatic-label">{t('updates:auto_update_when_idle')}</strong>
            <p id="update-automatic-description">{automaticStatus(status)}</p>
          </div>
          <Switch
            aria-labelledby="update-automatic-label"
            aria-describedby="update-automatic-description"
            aria-busy={savingSettings || undefined}
            aria-disabled={busy || undefined}
            checked={status.settings.automatic}
            disabled={!canCheck}
            onCheckedChange={async (automatic) => {
              if (
                (await updates.configure({ ...status.settings, automatic })) &&
                automatic &&
                channel === subscription
              )
                void updates.check();
            }}
          />
        </div>
      )}
      {savingSettings && <p role="status">{t('common:saving')}</p>}
      {settingsError && (
        <p className="inline-error" role="alert">
          {displayMessage(settingsError)}
        </p>
      )}
    </section>
  );
}
