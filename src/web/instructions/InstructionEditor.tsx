import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import {
  MAX_INSTRUCTION_LENGTH,
  type InstructionRecord,
  type SaveInstructions,
} from '../../shared/instructions';
import { Button } from '../components/ui/button';
import { Switch } from '../components/ui/switch';
import { DiscardChanges, SettingsForm } from '../components/SettingsForm';
import { SettingsSurface, useSettingsLeaveGuard } from '../components/SettingsSurface';
import { t } from '../i18n';
import { HttpError, request, workspaceReadTimeout } from '../lib/api';
import { EffectiveLayers } from './EffectiveLayers';
import './instructions.css';

type Scope =
  | { scope: 'instance' }
  | { scope: 'team'; teamId: string; name: string }
  | { scope: 'session'; threadId: string; name: string };
type Draft = Pick<InstructionRecord, 'content' | 'enabled'> & { restore?: boolean };

function InstructionFields({
  children,
  busy,
  onSubmit,
}: {
  children: ReactNode;
  busy: boolean;
  onSubmit?: () => void;
}) {
  const fields = <div className="instruction-fields">{children}</div>;
  return onSubmit ? (
    <SettingsForm busy={busy} onSubmit={onSubmit}>
      {fields}
    </SettingsForm>
  ) : (
    fields
  );
}

export function InstructionEditor(props: Scope & { offline: boolean; onClose: () => void }) {
  const { scope, offline, onClose } = props;
  const path =
    props.scope === 'instance'
      ? '/api/instructions/instance'
      : props.scope === 'team'
        ? '/api/teams/' + encodeURIComponent(props.teamId) + '/instructions'
        : '/api/threads/' + encodeURIComponent(props.threadId) + '/instructions';
  const heading = useId();
  const field = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [snapshot, setSnapshot] = useState<InstructionRecord>();
  const [draft, setDraft] = useState<Draft>({ enabled: true, content: '' });
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [discard, setDiscard] = useState<'close' | 'reload'>();
  const [error, setError] = useState<string>();
  const defaults = snapshot?.defaultContent;
  const useDefault = defaults !== undefined && !draft.content.trim();
  const content = useDefault ? '' : draft.content;
  const dirty = snapshot && (snapshot.content !== content || snapshot.enabled !== draft.enabled);
  const busy = loading || saving;
  const disabled = busy || offline;
  const title = t(`instructions:${scope}`, {
    name: props.scope === 'team' ? props.name : undefined,
  });
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  function accept(value: InstructionRecord) {
    setSnapshot(value);
    setDraft({
      content: value.content,
      enabled: value.enabled,
      restore: !!value.defaultContent && !value.content,
    });
    setError(undefined);
  }
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    void request<InstructionRecord>(
      path,
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]),
    )
      .then((value) => {
        if (!controller.signal.aborted) accept(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('common:requestFailed');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [path, reload]);
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  function leave(action: 'close' | 'reload', confirmed = false) {
    if (saving) return;
    if (dirty && !confirmed) return setDiscard(action);
    setDiscard(undefined);
    if (action === 'close') onClose();
    else setReload((n) => n + 1);
  }
  useSettingsLeaveGuard(() => leave('close'));
  async function save() {
    if (!snapshot || !dirty || disabled) return;
    setSaving(true);
    setError(undefined);
    try {
      accept(
        await request<InstructionRecord>(path, {
          content,
          enabled: draft.enabled,
          expectedVersion: snapshot.version,
        } satisfies SaveInstructions),
      );
    } catch (problem) {
      setError(
        problem instanceof HttpError && problem.status === 409
          ? 'instructions:conflict'
          : 'common:requestFailed',
      );
    } finally {
      setSaving(false);
    }
  }
  return (
    <SettingsSurface
      ref={dialog}
      className="project-dialog instruction-editor"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        leave('close');
      }}
    >
      <div className="project-dialog-heading">
        <h2 id={heading}>{title}</h2>
        <Button
          className="ui-button"
          size="icon"
          variant="ghost"
          aria-label={t('common:close')}
          disabled={saving}
          onClick={() => leave('close')}
        >
          <X size={18} />
        </Button>
      </div>
      <InstructionFields
        busy={busy}
        onSubmit={scope === 'instance' ? () => void save() : undefined}
      >
        <span id={field + '-scope'}>
          {props.scope === 'session'
            ? t('instructions:sessionHint', { name: props.name })
            : t(props.scope === 'team' ? 'instructions:rulesHint' : 'instructions:instanceHint')}
        </span>
        {loading && <span role="status">{t('common:loading_2')}</span>}
        {snapshot && (
          <>
            <div className="ui-row">
              <label htmlFor={field}>{t('instructions:enabled')}</label>
              <Switch
                id={field}
                disabled={disabled}
                checked={draft.enabled}
                onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
              />
            </div>
            <textarea
              className="ui-input"
              rows={scope === 'session' ? 5 : scope === 'team' ? 8 : 13}
              aria-label={title}
              aria-describedby={field + '-scope' + (error ? ' ' + field + '-error' : '')}
              maxLength={MAX_INSTRUCTION_LENGTH}
              spellCheck={false}
              value={draft.restore ? defaults : draft.content}
              disabled={disabled}
              onChange={(event) =>
                setDraft({ ...draft, content: event.target.value, restore: false })
              }
            />
            <div className="ui-row">
              <span role="status">
                {dirty
                  ? t('sidebar:instructions_unsaved')
                  : snapshot.version
                    ? t('instructions:saved', { version: snapshot.version })
                    : null}
                {useDefault && (
                  <>
                    {(dirty || snapshot.version > 0) && ' · '}
                    {t('instructions:defaults')}
                  </>
                )}
                {!useDefault && !dirty && !snapshot.version && t('instructions:empty')}
              </span>
              <Button
                className="ui-button"
                size="sm"
                variant="ghost"
                disabled={
                  disabled ||
                  (defaults === undefined ? !draft.content : draft.restore && draft.enabled)
                }
                onClick={() =>
                  setDraft(
                    defaults === undefined
                      ? { ...draft, content: '' }
                      : { content: '', enabled: true, restore: true },
                  )
                }
              >
                {t(defaults === undefined ? 'instructions:clear' : 'instructions:restore')}
              </Button>
            </div>
            {defaults && !useDefault && (
              <details className="instruction-defaults">
                <summary>{t('instructions:defaults')}</summary>
                <div className="instruction-text">{defaults}</div>
              </details>
            )}
          </>
        )}
        {error && (
          <div id={field + '-error'} role="alert" className="ui-error">
            {t(error)}
          </div>
        )}
        <div className="ui-actions">
          <Button
            className="ui-button"
            variant="secondary"
            disabled={disabled}
            onClick={() => leave('reload')}
          >
            {t('common:reload')}
          </Button>
          <Button
            className="ui-button"
            disabled={disabled || !dirty || error === 'instructions:conflict'}
            aria-busy={saving}
            type={scope === 'instance' ? 'submit' : 'button'}
            onClick={scope === 'instance' ? undefined : () => void save()}
          >
            {t('teams:save')}
          </Button>
        </div>
        {snapshot && props.scope === 'session' && (
          <EffectiveLayers
            key={snapshot.version + '-' + reload + '-' + (error === 'instructions:conflict')}
            path={path}
            version={error === 'instructions:conflict' ? undefined : snapshot.version}
            threadId={props.threadId}
            offline={offline}
          />
        )}
      </InstructionFields>
      {discard && (
        <DiscardChanges
          message={t('sidebar:instructions_discard')}
          onKeep={() => setDiscard(undefined)}
          onDiscard={() => leave(discard, true)}
        />
      )}
    </SettingsSurface>
  );
}
