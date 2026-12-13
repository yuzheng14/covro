import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import {
  previewModes,
  type PreviewAccessSettings,
  type SavePreviewAccess,
} from '../../shared/preview-access';
import { t } from '../i18n';
import { displayMessage } from '../i18n/messages';
import { request } from '../lib/api';
import { readableError } from '../lib/utils';
import { CommandDialog } from './CommandDialog';
import { DiscardChanges } from './SettingsForm';
import { useSettingsLeaveGuard } from './SettingsSurface';
import { Button } from './ui/button';

const endpoint = '/api/settings/preview-access';

export function PreviewAccessEditor({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useState<PreviewAccessSettings>();
  const [draft, setDraft] = useState<PreviewAccessSettings>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [applied, setApplied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [discard, setDiscard] = useState<'close' | 'reload'>();
  const foldersChanged =
    saved && draft && JSON.stringify(draft.directories) !== JSON.stringify(saved.directories);
  const hasEdits = draft && saved && (saved.mode !== draft.mode || foldersChanged);
  const canSave = saved?.mode !== draft?.mode || (draft?.mode === 'custom' && foldersChanged);
  useSettingsLeaveGuard(() => {
    if (saving || confirm) return;
    if (hasEdits) setDiscard('close');
    else onClose();
  });
  useEffect(() => {
    if (!hasEdits) return;
    const prevent = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [hasEdits]);

  useEffect(() => {
    const controller = new AbortController();
    setError(undefined);
    setApplied(false);
    void request<PreviewAccessSettings>(endpoint, undefined, controller.signal).then(
      (value) => {
        if (controller.signal.aborted) return;
        setSaved(value);
        setDraft(value);
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) setError(readableError(failure));
      },
    );
    return () => controller.abort();
  }, [attempt]);

  function edit(next: PreviewAccessSettings) {
    setError(undefined);
    setApplied(false);
    setDraft(next);
  }
  function cancel() {
    setConfirm(false);
    if (saved) edit(saved);
  }
  async function save(input: SavePreviewAccess) {
    setConfirm(false);
    setSaving(true);
    setError(undefined);
    try {
      const value = await request<PreviewAccessSettings>(endpoint, {
        ...input,
        directories: input.mode === 'custom' ? input.directories : [],
      });
      setDraft(value);
      setSaved(value);
      setApplied(true);
    } catch (failure) {
      setError(readableError(failure));
    } finally {
      setSaving(false);
    }
  }

  function reload() {
    setDiscard(undefined);
    setDraft(undefined);
    setAttempt(attempt + 1);
  }

  const failure = error && (
    <div role="alert" className="preview-access-error">
      {displayMessage(error)}
      <Button
        variant="secondary"
        size="sm"
        onClick={() => (hasEdits ? setDiscard('reload') : reload())}
      >
        {t('common:reload')}
      </Button>
    </div>
  );
  if (!saved || !draft) return failure || <p role="status">{t('common:loading_2')}</p>;
  const { mode, directories } = draft;
  return (
    <section className="preview-access" aria-label={t('settings:previewAccess')}>
      <div className="settings-pane-heading">
        <p>{t('settings:previewImpact')}</p>
      </div>
      <fieldset disabled={saving}>
        {previewModes.map((value) => (
          <div key={value}>
            <label className="preview-mode">
              <input
                type="radio"
                name="preview-access"
                checked={mode === value}
                onChange={() => edit({ ...draft, mode: value })}
                aria-label={t(`settings:previewMode_${value}`)}
              />
              <span>
                <strong>{t(`settings:previewMode_${value}`)}</strong>
                <small>{t(`settings:previewHelp_${value}`)}</small>
              </span>
            </label>
            {value === 'custom' && mode === value && (
              <div className="preview-directories">
                {directories.map((path, index) => (
                  <div className="project-field" key={index}>
                    <input
                      aria-label={t('settings:previewDirectory', { v0: index + 1 })}
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={4096}
                      value={path}
                      placeholder={t('settings:previewAbsolute')}
                      onChange={(event) =>
                        edit({
                          ...draft,
                          directories: directories.map((v, i) =>
                            i === index ? event.target.value : v,
                          ),
                        })
                      }
                    />
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={t('settings:previewRemove', { v0: index + 1 })}
                      onClick={() =>
                        edit({ ...draft, directories: directories.filter((_, i) => i !== index) })
                      }
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </Button>
                  </div>
                ))}
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={directories.length >= 64}
                  onClick={() => edit({ ...draft, directories: [...directories, ''] })}
                >
                  <Plus size={15} aria-hidden="true" />
                  {t('settings:previewAdd')}
                </Button>
              </div>
            )}
          </div>
        ))}
      </fieldset>
      {failure}
      <div className="project-dialog-actions">
        {applied && <span role="status">{t('settings:previewApplied')}</span>}
        {hasEdits && (
          <Button variant="secondary" disabled={saving} onClick={cancel}>
            {t('common:cancel')}
          </Button>
        )}
        <Button
          disabled={saving || !canSave}
          onClick={() => (mode === 'full' ? setConfirm(true) : void save(draft))}
        >
          {t(saving ? 'common:saving' : 'settings:previewSave')}
        </Button>
      </div>
      {discard && (
        <DiscardChanges
          message={t('settings:discard_unsaved_changes')}
          onKeep={() => setDiscard(undefined)}
          discardLabel={t(
            discard === 'close'
              ? 'settings:discard_changes_and_close'
              : 'settings:discard_edits_and_reload',
          )}
          onDiscard={discard === 'close' ? onClose : reload}
        />
      )}
      <CommandDialog
        open={confirm}
        onClose={cancel}
        title={t('settings:previewConfirmTitle')}
        portal
      >
        <p className="preview-risk">{t('settings:previewRisk')}</p>
        <div className="project-dialog-actions">
          <Button variant="secondary" onClick={cancel}>
            {t('common:cancel')}
          </Button>
          <Button
            variant="destructive"
            onClick={() => void save({ ...draft, confirmFullAccess: true })}
          >
            {t('settings:previewEnable')}
          </Button>
        </div>
      </CommandDialog>
    </section>
  );
}
