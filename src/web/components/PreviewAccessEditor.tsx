import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Check,
  FileText,
  Folder,
  FolderOpen,
  Image,
  Plus,
  Timer,
  Trash2,
  TriangleAlert,
} from 'lucide-react';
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
import { PreviewModeIcon } from './PreviewModeIcon';
import { DiscardChanges } from './SettingsForm';
import { useSettingsLeaveGuard } from './SettingsSurface';
import { Button } from './ui/button';
import './preview-access.css';

const endpoint = '/api/settings/preview-access';

function StandardScope() {
  return (
    <div className="preview-scope">
      <h4>{t('settings:previewIncluded')}</h4>
      <ul>
        <li>
          <FolderOpen aria-hidden="true" />
          {t('settings:previewWorkspace')}
        </li>
        <li>
          <Image aria-hidden="true" />
          {t('settings:previewImages')}
        </li>
        <li>
          <FileText aria-hidden="true" />
          {t('settings:previewSkills')}
        </li>
        <li>
          <Timer aria-hidden="true" />
          {t('settings:previewTemp')}
          <small>{t('settings:previewProjects')}</small>
        </li>
      </ul>
    </div>
  );
}

function DirectoryList({
  paths,
  onChange,
}: {
  paths: string[];
  onChange: (paths: string[]) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const add = useRef<HTMLButtonElement>(null);
  const focusIndex = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (focusIndex.current === undefined) return;
    const fields = list.current?.querySelectorAll('input');
    (fields?.[focusIndex.current] ?? add.current)?.focus();
    focusIndex.current = undefined;
  }, [paths]);

  return (
    <div className="preview-directories" ref={list}>
      <div className="preview-folders-heading">
        <h4>{t('settings:previewExtra')}</h4>
        <Button
          ref={add}
          variant="secondary"
          size="sm"
          disabled={paths.length >= 64}
          onClick={() => {
            focusIndex.current = paths.length;
            onChange([...paths, '']);
          }}
        >
          <Plus size={16} aria-hidden="true" />
          {t('settings:previewAdd')}
        </Button>
      </div>
      {paths.length > 0 && (
        <div className="preview-paths">
          {paths.map((path, index) => (
            <div className="preview-path" key={index}>
              <Folder size={18} aria-hidden="true" />
              <input
                className="mono"
                aria-label={t('settings:previewDirectory', { v0: index + 1 })}
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                maxLength={4096}
                value={path}
                placeholder={t('settings:previewAbsolute')}
                onChange={(event) =>
                  onChange(paths.map((v, i) => (i === index ? event.target.value : v)))
                }
              />
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('settings:previewRemove', { v0: index + 1 })}
                onClick={() => {
                  focusIndex.current = Math.min(index, paths.length - 2);
                  onChange(paths.filter((_, i) => i !== index));
                }}
              >
                <Trash2 size={16} aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>
      )}
      <p>{t(paths.length ? 'settings:previewPathHint' : 'settings:previewEmpty')}</p>
    </div>
  );
}

export function PreviewAccessEditor({ onClose }: { onClose: () => void }) {
  const [saved, setSaved] = useState<PreviewAccessSettings>();
  const [draft, setDraft] = useState<PreviewAccessSettings>();
  const [error, setError] = useState<string>();
  const errorRef = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [applied, setApplied] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [discard, setDiscard] = useState<'close' | 'reload'>();
  const foldersChanged =
    saved && draft && JSON.stringify(draft.directories) !== JSON.stringify(saved.directories);
  const hasEdits = draft && saved && (saved.mode !== draft.mode || foldersChanged);
  const canSave = saved?.mode !== draft?.mode || (draft?.mode === 'custom' && foldersChanged);
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ block: 'nearest' });
  }, [error]);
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
    <div ref={errorRef} role="alert" className="preview-access-error">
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
    <section className="preview-access settings-form" aria-label={t('settings:previewAccess')}>
      <p className="preview-impact">{t('settings:previewImpact')}</p>
      <fieldset disabled={saving} aria-label={t('settings:previewAccess')}>
        <div className="preview-modes">
          {previewModes.map((value) => (
            <label className="preview-mode" key={value}>
              <input
                type="radio"
                name="preview-access"
                checked={mode === value}
                onChange={() => edit({ ...draft, mode: value })}
                aria-label={t(`settings:previewMode_${value}`)}
                aria-describedby={`preview-help-${value}`}
              />
              <span className="preview-indicator" aria-hidden="true">
                {mode === value && <Check size={13} strokeWidth={3} />}
              </span>
              <PreviewModeIcon mode={value} />
              <strong>{t(`settings:previewMode_${value}`)}</strong>
              <small id={`preview-help-${value}`}>{t(`settings:previewHelp_${value}`)}</small>
            </label>
          ))}
        </div>
        {mode === 'standard' && <StandardScope />}
        {mode === 'custom' && (
          <DirectoryList
            paths={directories}
            onChange={(next) => edit({ ...draft, directories: next })}
          />
        )}
        {mode === 'full' && (
          <div className="preview-warning">
            <TriangleAlert size={19} aria-hidden="true" />
            <div>
              <h4>{t('settings:previewWarning')}</h4>
              <p>{t('settings:previewExposure')}</p>
            </div>
          </div>
        )}
      </fieldset>
      {failure}
      <div className="settings-save">
        <span role="status">
          {applied ? (
            <>
              <Check size={16} aria-hidden="true" />
              {t('settings:previewApplied')}
            </>
          ) : mode === 'custom' && mode === saved.mode && foldersChanged ? (
            t('settings:previewUnsaved')
          ) : (
            <>
              {t('settings:previewActive')}{' '}
              <strong>{t(`settings:previewMode_${saved.mode}`)}</strong>
            </>
          )}
        </span>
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
        className="preview-confirm"
        open={confirm}
        onClose={cancel}
        title={t('settings:previewConfirmTitle')}
        portal
      >
        <div className="preview-warning">
          <TriangleAlert size={19} aria-hidden="true" />
          <p>{t('settings:previewRisk')}</p>
        </div>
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
