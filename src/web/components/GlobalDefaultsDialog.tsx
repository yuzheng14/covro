import { notifyDefaultsChanged } from '../hooks/useRuntimeDefaults';
import { SettingsSurface, useSettingsLeaveGuard } from './SettingsSurface';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { GlobalDefaultsSnapshot, GlobalDefaultSettings } from '../../shared/global-defaults';
import { api, HttpError } from '../lib/api';
import { readableError } from '../lib/utils';
import { permissionModeUnavailable } from '../lib/permissions';
import { displayMessage } from '../i18n/messages';
import { t } from '../i18n';
import { Button } from './ui/button';
import { DiscardChanges, FormField, SettingsForm } from './SettingsForm';
import { recoverDefaults } from '../lib/recover-defaults';
import './ai-settings.css';
import { ReasoningGauge, ReasoningOption } from './ReasoningGauge';
import { effortLabel } from '../lib/settings';
import { PermissionModeSelect } from './PermissionModeSelect';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
const automatic = '__codex_default__';
export function GlobalDefaultsDialog({
  disabled,
  codexEpoch,
  onClose,
}: {
  disabled: boolean;
  codexEpoch?: string;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false);
  const [snapshot, setSnapshot] = useState<GlobalDefaultsSnapshot>();
  const [draft, setDraft] = useState<GlobalDefaultSettings>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState<string>();
  const [uncertain, setUncertain] = useState(false);
  const [reloadRequired, setReloadRequired] = useState(false);
  const [effortReset, setEffortReset] = useState(false);
  const [recovery, setRecovery] = useState<Partial<GlobalDefaultSettings>>();
  const [discard, setDiscard] = useState(false);
  const dirty = Boolean(
    snapshot && draft && JSON.stringify(snapshot.settings) !== JSON.stringify(draft),
  );
  const model = snapshot?.models.find((value) => value.id === draft?.model);
  const unavailable = draft?.permissionMode
    ? permissionModeUnavailable(draft.permissionMode, snapshot?.capabilities, draft.model)
    : undefined;
  const invalidEffort =
    draft?.reasoningEffort != null && !model?.reasoningEfforts.includes(draft.reasoningEffort);
  const effortHelp = effortReset
    ? t('settings:effortReset')
    : !invalidEffort && draft?.reasoningEffort === 'persistent'
      ? t('settings:persistentDescription')
      : undefined;
  function accept(value: GlobalDefaultsSnapshot) {
    setEffortReset(false);
    setSnapshot(value);
    setDraft(value.settings);
  }
  const refreshCatalog = useEffectEvent((value: GlobalDefaultsSnapshot) => {
    if (dirty && snapshot) {
      // Keep the edit's revision for conflict detection, but validate against the new provider.
      setSnapshot({ ...snapshot, models: value.models, capabilities: value.capabilities });
    } else {
      accept(value);
      setStatus(undefined);
      setError(undefined);
      setReloadRequired(false);
      setUncertain(false);
    }
  });
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useEffect(() => {
    if (disabled) return;
    const controller = new AbortController();
    setLoading(true);
    void api
      .globalDefaults(controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) refreshCatalog(value);
      })
      .catch((problem: unknown) => {
        if (!controller.signal.aborted) {
          setError(readableError(problem));
          setReloadRequired(true);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [disabled, codexEpoch]);
  useEffect(() => {
    if (!dirty) return;
    const prevent = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [dirty]);
  const close = () => {
    if (busy.current) return;
    if (dirty) setDiscard(true);
    else onClose();
  };
  async function reload() {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError(undefined);
    setStatus(undefined);
    try {
      const latest = await api.globalDefaults();
      if (snapshot && draft && dirty)
        setRecovery(recoverDefaults(snapshot.settings, draft, latest.settings));
      accept(latest);
      setUncertain(false);
      setReloadRequired(false);
      notifyDefaultsChanged();
    } catch (problem) {
      setError(readableError(problem));
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }
  async function save() {
    if (
      !dirty ||
      !snapshot ||
      !draft ||
      busy.current ||
      disabled ||
      unavailable ||
      invalidEffort ||
      reloadRequired
    )
      return;
    busy.current = true;
    setSaving(true);
    setError(undefined);
    setStatus(undefined);
    try {
      const result = await api.saveGlobalDefaults({ version: snapshot.version, settings: draft });
      accept(await api.globalDefaults());
      setUncertain(false);
      setReloadRequired(false);
      setStatus(
        t(
          result.status === 'okOverridden'
            ? 'settings:global_defaults_overridden'
            : 'settings:global_defaults_saved',
        ),
      );
      notifyDefaultsChanged();
    } catch (problem) {
      setError(readableError(problem));
      setReloadRequired(true);
      const details = problem instanceof HttpError ? problem.problem.details : undefined;
      const reportedUncertain =
        typeof details === 'object' && details !== null && 'uncertain' in details
          ? details.uncertain
          : undefined;
      const definiteFailure =
        problem instanceof HttpError &&
        (reportedUncertain === false || (reportedUncertain !== true && problem.status < 500));
      setUncertain(!definiteFailure);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  function change(value: Partial<GlobalDefaultSettings>) {
    if ('reasoningEffort' in value && !('model' in value)) setEffortReset(false);
    setRecovery(undefined);
    if (draft) setDraft({ ...draft, ...value });
    setStatus(undefined);
    setDiscard(false);
  }
  useSettingsLeaveGuard(close);
  return (
    <SettingsSurface
      ref={dialog}
      className="project-dialog global-defaults-dialog"
      aria-labelledby="global-defaults-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h4 id="global-defaults-title">{t('settings:global_defaults_title')}</h4>
      <SettingsForm busy={loading || saving} onSubmit={() => void save()}>
        <p className="subtle">{t('settings:global_defaults_description')}</p>
        {loading && <p role="status">{t('common:loading_2')}</p>}
        {snapshot && draft && (
          <>
            <fieldset
              aria-labelledby="global-defaults-title"
              className="global-defaults-fields"
              disabled={disabled || loading || saving}
            >
              <FormField id="default-model" label={t('settings:global_default_model')}>
                <Select
                  value={draft.model ?? automatic}
                  onValueChange={(value) => {
                    const selected = snapshot.models.find((item) => item.id === value);
                    setEffortReset(
                      Boolean(
                        draft.reasoningEffort &&
                        !selected?.reasoningEfforts.includes(draft.reasoningEffort),
                      ),
                    );
                    change({
                      model: value === automatic ? null : value,
                      reasoningEffort:
                        draft.reasoningEffort &&
                        selected?.reasoningEfforts.includes(draft.reasoningEffort)
                          ? draft.reasoningEffort
                          : null,
                    });
                  }}
                >
                  <SelectTrigger
                    className="ui-input"
                    id="default-model"
                    aria-label={t('settings:global_default_model')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="ui-popover">
                    <SelectItem value={automatic}>
                      {t('settings:global_defaults_automatic')}
                    </SelectItem>
                    {draft.model && !model && (
                      <SelectItem value={draft.model} disabled>
                        {draft.model}
                      </SelectItem>
                    )}
                    {snapshot.models.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.id}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <FormField
                id="default-effort"
                label={t('settings:global_default_effort')}
                error={invalidEffort ? t('settings:global_defaults_invalid_effort') : undefined}
                help={effortHelp}
              >
                <Select
                  value={draft.reasoningEffort ?? automatic}
                  onValueChange={(value) =>
                    change({ reasoningEffort: value === automatic ? null : value })
                  }
                >
                  <SelectTrigger
                    className="ui-input"
                    id="default-effort"
                    data-value={draft.reasoningEffort ?? automatic}
                    aria-invalid={invalidEffort || undefined}
                    aria-describedby={
                      invalidEffort
                        ? 'default-effort-error'
                        : effortReset
                          ? 'default-effort-help'
                          : effortHelp
                            ? 'default-effort-value default-effort-help'
                            : undefined
                    }
                    aria-label={t('settings:global_default_effort')}
                  >
                    <SelectValue>
                      {draft.reasoningEffort ? (
                        <span className="global-effort-value" id="default-effort-value">
                          <ReasoningGauge effort={draft.reasoningEffort} />
                          <span>{effortLabel(draft.reasoningEffort)}</span>
                        </span>
                      ) : (
                        t('settings:global_defaults_model_effort')
                      )}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent className="ui-popover">
                    <SelectItem value={automatic}>
                      {t('settings:global_defaults_model_effort')}
                    </SelectItem>
                    {model?.reasoningEfforts.map((value) => (
                      <ReasoningOption key={value} effort={value} />
                    ))}
                  </SelectContent>
                </Select>
              </FormField>

              <FormField
                id="default-permission"
                label={t('settings:global_default_permission')}
                error={unavailable}
                help={
                  draft.permissionMode && draft.permissionMode !== snapshot.settings.permissionMode
                    ? t('settings:permissionReset')
                    : undefined
                }
              >
                <PermissionModeSelect
                  triggerClassName="ui-input"
                  id="default-permission"
                  error={!!unavailable}
                  describedBy={
                    unavailable
                      ? 'default-permission-error'
                      : draft.permissionMode &&
                          draft.permissionMode !== snapshot.settings.permissionMode
                        ? 'default-permission-help'
                        : undefined
                  }
                  value={draft.permissionMode ?? automatic}
                  label={t('settings:global_default_permission')}
                  capabilities={snapshot.capabilities}
                  model={draft.model}
                  disabled={disabled || loading || saving}
                  extraOptions={[
                    {
                      value: automatic,
                      label: t('settings:global_defaults_keep_permission'),
                      icon: 'settings',
                    },
                  ]}
                  onChange={(value) =>
                    change({ permissionMode: value === automatic ? null : value })
                  }
                />
              </FormField>
            </fieldset>
          </>
        )}
        {error && (
          <p className="ui-error" role="alert">
            {displayMessage(error)}
          </p>
        )}
        {status && <p role="status">{status}</p>}
        {uncertain && <p className="subtle">{t('settings:global_defaults_uncertain')}</p>}
        {recovery && (
          <div className="ui-row defaults-recovery">
            <span role="status">{t('settings:defaultsReloaded')}</span>
            <Button
              className="ui-button"
              variant="secondary"
              disabled={disabled || loading || saving}
              onClick={() => change(recovery)}
            >
              {t('settings:restoreEdits')}
            </Button>
          </div>
        )}
        {discard && (
          <DiscardChanges
            message={t('settings:global_defaults_discard')}
            onKeep={() => setDiscard(false)}
            onDiscard={onClose}
          />
        )}
        <div className="project-dialog-actions ui-actions defaults-actions">
          {snapshot && !error && !status && !recovery && (
            <span>{t(dirty ? 'sidebar:instructions_unsaved' : 'settings:savedStatus')}</span>
          )}
          {dirty && !reloadRequired ? (
            <Button
              className="ui-button"
              variant="secondary"
              disabled={saving || loading}
              onClick={() => {
                if (snapshot) accept(snapshot);
              }}
            >
              {t('settings:undo')}
            </Button>
          ) : (
            <Button
              className="ui-button"
              variant="secondary"
              disabled={disabled || saving || loading}
              onClick={() => void reload()}
            >
              {t('settings:global_defaults_reload')}
            </Button>
          )}
          <Button
            className="ui-button"
            aria-busy={saving}
            disabled={
              disabled ||
              loading ||
              saving ||
              !dirty ||
              !snapshot ||
              Boolean(unavailable) ||
              invalidEffort ||
              reloadRequired
            }
            type="submit"
          >
            {t(saving ? 'settings:global_defaults_saving' : 'settings:global_defaults_save')}
          </Button>
        </div>
      </SettingsForm>
    </SettingsSurface>
  );
}
