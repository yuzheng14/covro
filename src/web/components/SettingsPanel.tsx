import { isActive } from './Status';
import { displayMessage } from '../i18n/messages';
import { t } from '../i18n';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { BookmarkPlus, Check, Zap } from 'lucide-react';
import type { Settings, LiveSettings, ThreadView } from '../../shared/types';
import type { useRuntimeDefaults } from '../hooks/useRuntimeDefaults';
import {
  chooseModel,
  effortLabel,
  type modelSelection,
  type SaveModelDefaults,
  pendingSettings,
  permissionLabel,
  selectedModelDefaults,
  speedLabel,
} from '../lib/settings';
import { SessionPermissionModeSelect } from './SessionPermissionModeSelect';
import { permissionModes } from '../lib/permissions';
import { ContextUsage } from './ContextUsage';
import { ModelSettingsPopover } from './ModelSettingsPopover';
import { CollaborationModeSelect } from './CollaborationModeSelect';
import { ReasoningGauge, ReasoningOption } from './ReasoningGauge';
import { ControlHint } from './ControlHint';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';

export function SettingsPanel({
  settings,
  attachmentControl,
  children,
  selection,
  thread,
  projectId,
  defaults,
  runtimeKey,
  disabled,
  threadLoading,
  onChange,
  onLiveSettings,
  liveSettingsPending,
  onSaveModelDefaults,
  savingModelDefaults,
  offline,
}: {
  offline: boolean;
  settings: Settings;
  attachmentControl: ReactNode;
  children: ReactNode;
  selection: ReturnType<typeof modelSelection>;
  thread?: ThreadView;
  projectId?: string;
  defaults: ReturnType<typeof useRuntimeDefaults>;
  runtimeKey?: string;
  disabled: boolean;
  threadLoading?: boolean;
  onChange: (settings: Settings) => void;
  onLiveSettings: (settings: LiveSettings) => void;
  liveSettingsPending: boolean;
  onSaveModelDefaults: SaveModelDefaults;
  savingModelDefaults: boolean;
}) {
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [effortMenuOpen, setEffortMenuOpen] = useState(false);
  const effortHintId = useId();
  const speedHintId = useId();
  const current = thread ? thread.runtimeSettings : defaults.value;
  const { models, model, selectedModel, effort, invalidEffort, unavailable } = selection;
  // Saving a new-session default briefly clears the catalog while it is reread.
  // Keep the panel open, but scope menus and save notices to the current provider.
  const sessionScope = JSON.stringify([projectId, thread?.id]);
  const scope = JSON.stringify([projectId, thread?.id, current?.modelProvider]);
  type SaveState = 'saving' | Awaited<ReturnType<SaveModelDefaults>>;
  const [saveNotice, setSaveNotice] = useState<{ selection: string; state: SaveState }>();
  const [adjustment, setAdjustment] = useState<{ selection: string; previous: string }>();
  const selectionKey = (name: string, level: string) => JSON.stringify([scope, name, level]);
  const selectionId = selectionKey(model, effort);
  const notice = saveNotice?.selection === selectionId ? saveNotice.state : undefined;
  const saving = savingModelDefaults || notice === 'saving';
  const saved = notice === 'ok' || notice === 'okOverridden';
  const canSave =
    selectedModel &&
    !unavailable &&
    !invalidEffort &&
    (effort
      ? selectedModel.reasoningEfforts.includes(effort)
      : !selectedModel.reasoningEfforts.length);
  const adjustedFrom = adjustment?.selection === selectionId ? adjustment.previous : undefined;
  useEffect(() => {
    setModelMenuOpen(false);
    setEffortMenuOpen(false);
  }, [disabled, scope]);
  // A saved/occupied thread has no effective permission query. Defaults supply availability
  // for a future fork only; never use their permission values as the thread's actual state.
  const permissions =
    current?.permissionCapabilities || thread?.managed
      ? current
      : {
          ...current,
          model: current?.model ?? null,
          reasoningEffort: current?.reasoningEffort ?? null,
          permissionCapabilities: defaults.value?.permissionCapabilities,
        };
  const unknown =
    threadLoading || (defaults.loading && !thread)
      ? t('common:loading_2')
      : t('common:not_reported');
  const label = effortLabel(effort) || unknown;
  const currentEffort = effortLabel(current?.reasoningEffort ?? '') || unknown;
  const selectionError = unavailable
    ? t('settings:model_catalog_unavailable')
    : invalidEffort && current
      ? t('settings:effortUnavailable', { effort: label })
      : undefined;
  const effortHint =
    selectionError ?? (effort === 'persistent' ? t('settings:persistentDescription') : undefined);
  const effortTierLabel = effort === 'max' ? 'Max' : effort === 'ultra' ? 'Ultra' : null;
  const tier = settings.serviceTier !== undefined ? settings.serviceTier : current?.serviceTier;
  const fast = tier === 'fast';
  const mode = settings.collaborationMode ?? current?.collaborationMode;
  const fastAvailable = selectedModel?.serviceTiers?.includes('fast');
  const changes = pendingSettings(settings, current);

  const active = Boolean(thread?.managed && isActive(thread.status));
  const live =
    active && thread?.liveSettings?.turnId === thread?.turns.at(-1)?.id
      ? thread?.liveSettings
      : undefined;
  const currentModel = models.find((entry) => entry.id === current?.model);
  const liveFast = active && current?.liveSettingsCapabilities?.fast;
  const currentSpeed = live?.serviceTier !== undefined ? live.serviceTier : current?.serviceTier;
  const selectedPermission = settings.permissionMode ?? current?.permissionMode;
  const observedPermissions =
    live?.approvalReviewer &&
    current &&
    (current.permissionMode === 'ask' || current.permissionMode === 'auto-review')
      ? {
          ...current,
          ...permissions,
          approvalReviewer: live.approvalReviewer,
          permissionMode:
            live.approvalReviewer === 'user' ? ('ask' as const) : ('auto-review' as const),
        }
      : permissions;
  const speedPending = tier !== currentSpeed;
  const permissionPending = selectedPermission !== observedPermissions?.permissionMode;
  const pending = Object.keys(changes).length > 0 || speedPending || permissionPending;
  const fastApplied =
    live?.serviceTier !== undefined &&
    live.serviceTier === tier &&
    (changes.serviceTier !== undefined || live.serviceTier !== current?.serviceTier);
  const reviewerApplied =
    live?.approvalReviewer &&
    !permissionPending &&
    (changes.permissionMode !== undefined || live.approvalReviewer !== current?.approvalReviewer) &&
    (selectedPermission === 'ask' || selectedPermission === 'auto-review');
  function changeOtherSettings(next: Settings) {
    // Deltas for an unrelated control must not unpin a draft's explicit model pair.
    onChange(
      !thread && settings.model
        ? { ...next, model: settings.model, reasoningEffort: settings.reasoningEffort }
        : next,
    );
  }
  function changePermission(next: Settings) {
    changeOtherSettings(next);
    const mode = next.permissionMode ?? current?.permissionMode;
    if (
      active &&
      current?.liveSettingsCapabilities?.reviewer &&
      (current.permissionMode === 'ask' || current.permissionMode === 'auto-review') &&
      (mode === 'ask' || mode === 'auto-review')
    )
      onLiveSettings({ permissionMode: mode });
  }
  function changeSpeed() {
    const value = fast ? null : 'fast';
    changeOtherSettings(pendingSettings({ ...settings, serviceTier: value }, current));
    if (liveFast && (value === null || currentModel?.serviceTiers?.includes('fast')))
      onLiveSettings({ serviceTier: value });
  }
  function changeModel(next: Settings, nextModel: string, nextEffort: string | null) {
    setSaveNotice(undefined);
    setAdjustment(
      effort && effort !== nextEffort && model !== nextModel
        ? { selection: selectionKey(nextModel, nextEffort ?? ''), previous: effort }
        : undefined,
    );
    // A draft with an explicit selection keeps its pair even if another tab changes defaults.
    onChange(
      thread ? next : { ...next, model: nextModel, reasoningEffort: nextEffort ?? undefined },
    );
  }
  async function saveModelDefaults() {
    if (!canSave || saving || disabled || offline) return;
    const proposal = { selection: selectionId, state: 'saving' } as const;
    setSaveNotice(proposal);
    const state = await onSaveModelDefaults({
      model,
      reasoningEffort: effort || null,
      modelProvider: current?.modelCatalog?.provider ?? current?.modelProvider,
    });
    setSaveNotice((previous) => (previous === proposal ? { ...proposal, state } : previous));
  }
  return (
    <div className="settings-panel" role="group" aria-label={t('settings:runtime_settings')}>
      {pending && (
        <div className="settings-pending" role="status">
          <span>
            {t('settings:current', {
              v0:
                (invalidEffort && selectionError) ||
                (!thread
                  ? t('settings:applies_when_creating_a_session')
                  : thread.managed
                    ? t('settings:applies_to_the_next_task')
                    : t('settings:applies_when_sending_after_resume_or_forking')),
              v1: current?.model ?? t('common:not_reported'),
              v2: currentEffort,
              v3:
                (changes.serviceTier !== undefined || speedPending) &&
                !fastApplied &&
                t('settings:pending_speed_current', {
                  v0: speedLabel(tier),
                  v1: speedLabel(currentSpeed, unknown),
                }),
              v4:
                selectedPermission &&
                selectedPermission !== 'custom' &&
                (changes.permissionMode || permissionPending) &&
                !reviewerApplied &&
                t('settings:pending_permissions_current', {
                  v0: permissionModes[selectedPermission].label,
                  v1: permissionLabel(observedPermissions),
                }),
            })}
          </span>
          {changes.collaborationMode && (
            <span>
              {t('commands:modePending', {
                selected:
                  changes.collaborationMode === 'plan'
                    ? t('commands:planMode')
                    : t('commands:executeMode'),
                current:
                  current?.collaborationMode === 'plan'
                    ? t('commands:planMode')
                    : current?.collaborationMode === 'default'
                      ? t('commands:executeMode')
                      : t('common:not_reported'),
              })}
            </span>
          )}
          <button
            type="button"
            disabled={disabled || saving}
            onClick={() => {
              onChange({});
              if (active) {
                const rollback: LiveSettings = {};
                if (
                  (live?.serviceTier !== undefined ||
                    (liveFast && changes.serviceTier !== undefined)) &&
                  (current?.serviceTier === 'fast' || current?.serviceTier === null)
                )
                  rollback.serviceTier = current.serviceTier;
                if (
                  (live?.approvalReviewer || changes.permissionMode) &&
                  (current?.permissionMode === 'ask' || current?.permissionMode === 'auto-review')
                )
                  rollback.permissionMode = current.permissionMode;
                if (Object.keys(rollback).length) onLiveSettings(rollback);
              }
              setAdjustment(undefined);
              setSaveNotice(undefined);
            }}
          >
            {thread && (changes.model !== undefined || changes.reasoningEffort !== undefined)
              ? t('settings:undo_session_changes')
              : t('settings:undo_changes')}
          </button>
        </div>
      )}
      {active &&
        (fastApplied ||
          reviewerApplied ||
          changes.permissionMode ||
          permissionPending ||
          changes.serviceTier !== undefined ||
          speedPending ||
          liveSettingsPending) && (
          <div className="settings-live-status settings-pending" role="status">
            {liveSettingsPending ? (
              <span>{t('settings:live_updating')}</span>
            ) : (
              <>
                {fastApplied && <span>{t('settings:live_fast_applied')}</span>}
                {reviewerApplied && <span>{t('settings:live_reviewer_applied')}</span>}
                {(changes.permissionMode || permissionPending) && !reviewerApplied && (
                  <span>{t('settings:live_permissions_deferred')}</span>
                )}
                {(changes.serviceTier !== undefined || speedPending) && !fastApplied && (
                  <span>{t('settings:live_fast_deferred')}</span>
                )}
              </>
            )}
          </div>
        )}
      {!thread && defaults.error && (
        <p className="settings-error" role="status">
          {displayMessage(defaults.error)}{' '}
          <button type="button" onClick={defaults.retry}>
            {t('settings:retry')}
          </button>
        </p>
      )}
      {selectionError && !(pending && invalidEffort) && (
        <p className="settings-error" role="status">
          {selectionError}
        </p>
      )}
      <div className="composer-actions">
        <div className="composer-context">
          {attachmentControl}
          <ModelSettingsPopover
            scope={sessionScope}
            onClose={() => {
              setSaveNotice((previous) =>
                previous?.state === 'ok' || previous?.state === 'okOverridden'
                  ? undefined
                  : previous,
              );
            }}
            disabled={Boolean(threadLoading) || (!model && !models.length && !defaults.loading)}
            description={
              <>
                <span>{t('settings:model', { v0: model || unknown })}</span>
                <span>{t('settings:reasoning_effort', { v0: label })}</span>
                {effortHint && <span>{effortHint}</span>}
                <span>{speedLabel(tier, unknown)}</span>
              </>
            }
            summary={
              <>
                {fast && <Zap size={14} aria-hidden="true" className="settings-summary-fast" />}
                <span className="settings-model-value">{model || unknown}</span>
                <span className="settings-summary-effort reasoning-tier" data-effort={effort}>
                  {effort === 'persistent' && <ReasoningGauge effort={effort} />}
                  <span>{label}</span>
                </span>
                {mode === 'plan' && <span className="settings-plan-badge">Plan</span>}
              </>
            }
          >
            <CollaborationModeSelect
              settings={settings}
              current={current}
              disabled={disabled || saving || Boolean(threadLoading)}
              onChange={changeOtherSettings}
            />
            <div className="model-scope">
              <span>{t('settings:modelReasoning')}</span>
              {!saved && (
                <span>{!thread ? t('settings:draftScope') : t('settings:sessionScope')}</span>
              )}
            </div>
            <Select
              value={model}
              disabled={disabled || !models.length}
              open={modelMenuOpen}
              onOpenChange={(open) => {
                if (!saving || !open) setModelMenuOpen(open);
              }}
              onValueChange={(value) => {
                if (saving) return;
                const selected = models.find((entry) => entry.id === value);
                if (selected) {
                  const pair = selectedModelDefaults(settings, current, selected);
                  changeModel(
                    chooseModel(settings, current, selected),
                    pair.model,
                    pair.reasoningEffort,
                  );
                }
              }}
            >
              <ControlHint
                content={
                  <>
                    <span>{t('settings:model', { v0: model || unknown })}</span>
                    {active && <span>{t('settings:next_turn')}</span>}
                  </>
                }
                suppressed={modelMenuOpen}
              >
                <SelectTrigger
                  className="settings-choice settings-model"
                  aria-label={t('settings:model_2')}
                  aria-disabled={saving || undefined}
                  data-value={model}
                >
                  <span className="settings-model-value">
                    <SelectValue placeholder={unknown}>{model || unknown}</SelectValue>
                  </span>
                </SelectTrigger>
              </ControlHint>
              <SelectContent side="top" aria-label={t('settings:model_2')}>
                {model && !selectedModel && (
                  <SelectItem value={model} disabled>
                    {model}
                  </SelectItem>
                )}
                {models.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    {entry.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={effort}
              disabled={disabled || !selectedModel?.reasoningEfforts.length}
              open={effortMenuOpen}
              onOpenChange={(open) => {
                if (!saving || !open) setEffortMenuOpen(open);
              }}
              onValueChange={(value) => {
                if (saving || !selectedModel?.reasoningEfforts.includes(value)) return;
                changeModel(
                  pendingSettings({ ...settings, reasoningEffort: value }, current),
                  model,
                  value,
                );
              }}
            >
              <ControlHint
                id={effortHintId}
                suppressed={effortMenuOpen}
                content={
                  <>
                    <span>{t('settings:reasoning_effort', { v0: label })}</span>
                    {effortHint && <span>{effortHint}</span>}
                    {active && !invalidEffort && <span>{t('settings:next_turn')}</span>}
                    {!invalidEffort && changes.reasoningEffort !== undefined && (
                      <span>{t('settings:pending_current', { v0: currentEffort })}</span>
                    )}
                  </>
                }
              >
                <SelectTrigger
                  className="settings-choice settings-effort reasoning-tier"
                  aria-label={t('settings:reasoning_effort_2')}
                  aria-disabled={saving || undefined}
                  aria-describedby={effortHintId}
                  aria-invalid={invalidEffort || undefined}
                  data-value={effort}
                  data-effort={effort}
                >
                  <span className="reasoning-effort-display" key={effort} aria-hidden="true">
                    <ReasoningGauge effort={effort} />
                    {effortTierLabel && (
                      <span className="reasoning-tier-label">{effortTierLabel}</span>
                    )}
                  </span>
                  <span className="settings-effort-value">
                    <SelectValue placeholder={unknown}>{label}</SelectValue>
                  </span>
                </SelectTrigger>
              </ControlHint>
              <SelectContent side="top" aria-label={t('settings:reasoning_effort_2')}>
                {selectedModel?.reasoningEfforts.map((entry) => (
                  <ReasoningOption key={entry} effort={entry} />
                ))}
              </SelectContent>
            </Select>
            <div className="model-default-action">
              {adjustedFrom && (
                <p role="status">
                  {t('settings:effortChanged', {
                    previous: effortLabel(adjustedFrom),
                    next: effortLabel(effort) || t('settings:global_defaults_model_effort'),
                  })}
                </p>
              )}
              <button
                type="button"
                className="model-default-save"
                data-saved={saved}
                disabled={
                  disabled || offline || saving || !canSave || saved || notice === 'threadOnly'
                }
                onClick={() => void saveModelDefaults()}
              >
                {saved ? (
                  <Check size={16} aria-hidden="true" />
                ) : (
                  <BookmarkPlus size={16} aria-hidden="true" />
                )}
                <span
                  className="settings-defaults"
                  data-state={notice === 'ok' ? 'saved' : notice}
                  aria-live="polite"
                >
                  {notice === 'saving'
                    ? t('settings:saving_default_model_and_reasoning_effort')
                    : saved
                      ? t('settings:saved_as_codex_defaults_for_new_sessions')
                      : notice === 'failed'
                        ? t('settings:save_defaults_again')
                        : t('settings:setNewSessionDefaults')}
                </span>
              </button>
              {notice === 'failed' && <p role="alert">{t('settings:modelDefaultsFailed')}</p>}
              {notice === 'unknown' && (
                <p role="status">
                  {t('settings:could_not_confirm_defaults_were_saved_pending_selections')}
                </p>
              )}
              {notice === 'threadOnly' && (
                <p role="status">{t('settings:modelProviderMismatch')}</p>
              )}
              {notice === 'okOverridden' && (
                <p role="status">
                  {t('settings:defaults_saved_but_overridden_by_higher_priority_configuration')}
                </p>
              )}
            </div>
            <ControlHint
              id={speedHintId}
              content={
                <>
                  <span>{speedLabel(tier, unknown)}</span>
                  <span>
                    {fast
                      ? t('settings:turn_fast_off')
                      : fastAvailable
                        ? t('settings:turn_fast_on_faster_replies_increased_usage')
                        : t('settings:fast_is_unavailable_for_this_model')}
                  </span>
                  {changes.serviceTier !== undefined && (
                    <span>
                      {t('settings:pending_current', {
                        v0: speedLabel(currentSpeed, unknown),
                      })}
                    </span>
                  )}
                </>
              }
            >
              <button
                type="button"
                className="settings-choice settings-speed"
                aria-label={t('settings:fast_mode')}
                aria-describedby={speedHintId}
                aria-pressed={tier === undefined ? 'mixed' : fast}
                disabled={disabled || Boolean(threadLoading) || (!fast && !fastAvailable)}
                data-fast={fast}
                data-pending={changes.serviceTier !== undefined && !fastApplied}
                onClick={changeSpeed}
              >
                <Zap
                  size={18}
                  strokeWidth={1.7}
                  fill={fast ? 'currentColor' : 'none'}
                  aria-hidden="true"
                />
                <span>{t('settings:fast_mode')}</span>
                <span className="settings-speed-state" aria-hidden="true">
                  <span />
                </span>
              </button>
            </ControlHint>
          </ModelSettingsPopover>
          <SessionPermissionModeSelect
            settings={changes}
            current={permissions}
            unknown={unknown}
            disabled={disabled || Boolean(threadLoading)}
            scope={`${projectId}:${thread?.id ?? ''}:${runtimeKey}`}
            onChange={changePermission}
          />
        </div>
        <div className="composer-send-controls">
          {thread && <ContextUsage key={thread.id} usage={thread.tokenUsage} offline={offline} />}
          {children}
        </div>
      </div>
    </div>
  );
}
