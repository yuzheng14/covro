import { SettingsSurface, useSettingsLeaveGuard } from './SettingsSurface';
import { errorMessage } from '../lib/error-message';
import { message, displayMessage, messageDetails } from '../i18n/messages';
import { t, formatList } from '../i18n';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Download, Upload, FileCode2 } from 'lucide-react';
import type {
  GatewayConfig,
  GatewayConfigImport,
  GatewayConfigSnapshot,
} from '../../shared/gateway-config';
import { api, HttpError } from '../lib/api';
import {
  configChanges,
  configFields,
  configFieldValue,
  configFormErrors,
  configForm,
  formConfig,
  reapplyConfigEdits,
  type ConfigField,
  type ConfigForm,
  type ConfigFormErrors,
} from '../lib/gateway-config';
import { Button } from './ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { DiscardChanges, FormField, SettingsForm } from './SettingsForm';
import { ServiceRestartControl } from './ServiceRestart';

const describeFailure = (error: unknown) =>
  error instanceof HttpError
    ? errorMessage(error.problem)
    : error instanceof Error
      ? error.message
      : t('settings:operation_failed_please_retry');

const groups = {
  network: 'network_and_access',
  paths: 'paths',
  advanced: 'advanced_settings',
} as const;
type Group = keyof typeof groups;
type Change = ReturnType<typeof configChanges>[number];

function Changes({ items }: { items: Change[] }) {
  return (
    <div className="gateway-changes">
      {items.map((change) => (
        <div key={change.key}>
          <strong>{change.label}</strong>
          <span>{t('settings:saved', { v0: change.before || t('settings:not_set') })}</span>
          <span>{t('settings:change_to', { v0: change.after || t('settings:not_set') })}</span>
        </div>
      ))}
    </div>
  );
}

function ReviewChanges({
  changes,
  running,
  preview,
}: {
  changes: Change[];
  running: GatewayConfig;
  preview: GatewayConfig;
}) {
  const differs = new Set(configChanges(running, preview).map(({ key }) => key));
  const immediate = changes.filter((item) => item.key === 'workDir');
  const restart = changes.filter((item) => item.key !== 'workDir' && differs.has(item.key));
  const restored = changes.filter((item) => item.key !== 'workDir' && !differs.has(item.key));
  const access = restart.some((item) =>
    ['host', 'port', 'publicOrigin', 'mode', 'issuer', 'audience'].includes(item.key),
  );
  if (!changes.length) return <p>{t('settings:no_differences_from_the_saved_configuration')}</p>;
  return (
    <>
      {immediate.length > 0 && (
        <section>
          <h4>{t('settings:afterSave')}</h4>
          <Changes items={immediate} />
          <p>{t(immediate[0]?.after ? 'settings:workApplied' : 'settings:workCleared')}</p>
        </section>
      )}
      {restored.length > 0 && (
        <section>
          <h4>{t('settings:keepRunningValue')}</h4>
          <Changes items={restored} />
        </section>
      )}
      {restart.length > 0 && (
        <section>
          <h4>{t('settings:afterRestart')}</h4>
          <Changes items={restart} />
          <p>
            {t(
              access
                ? 'settings:accessChanged'
                : 'settings:saving_does_not_restart_the_service_or_interrupt',
            )}
          </p>
        </section>
      )}
    </>
  );
}

export function GatewaySettings({
  onClose: onDismiss,
  connected = true,
  initialSection,
  focusBinary,
}: {
  onClose: () => void;
  connected?: boolean;
  initialSection: Group | 'restart';
  focusBinary?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const onClose = () => {
    dialog.current?.close();
    onDismiss();
  };
  const fileInput = useRef<HTMLInputElement>(null);
  const restartOnly = initialSection === 'restart';
  const [section, setSection] = useState<Group>(restartOnly ? 'network' : initialSection);
  const [settledRestart, setSettledRestart] = useState<string>();
  const [readAttempt, setReadAttempt] = useState(0);
  const errorSummary = useRef<HTMLDivElement>(null);
  const reviewTitle = useRef<HTMLHeadingElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const reloadNotice = useRef<HTMLParagraphElement>(null);
  const focusReloadNotice = useRef(false);
  const inFlight = useRef(false);
  const [saved, setSaved] = useState(false);
  const [snapshot, setSnapshot] = useState<GatewayConfigSnapshot>();
  const [form, setForm] = useState<ConfigForm>();
  const [review, setReview] = useState<GatewayConfig>();
  const [imported, setImported] = useState<GatewayConfigImport>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fieldErrors, setFieldErrors] = useState<ConfigFormErrors>({});
  const [conflict, setConflict] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const dirty =
    !!snapshot &&
    !!form &&
    JSON.stringify(formConfig(form, snapshot.saved)) !== JSON.stringify(snapshot.saved);

  useEffect(() => {
    dialog.current?.showModal();
    return () => dialog.current?.close();
  }, []);
  useEffect(() => {
    // A terminal restart may have replaced the runtime while this page stayed open.
    // Never present the previous snapshot as the outcome of the new attempt.
    setSnapshot(undefined);
    setBusy(true);
    setError('');
    const controller = new AbortController();
    void api
      .gatewayConfig()
      .then((next) => {
        if (!controller.signal.aborted) {
          setSnapshot(next);
          setForm(configForm(next.saved));
        }
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) setError(describeFailure(failure));
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [settledRestart, readAttempt]);
  useEffect(() => {
    const prevent = (event: BeforeUnloadEvent) => {
      if (dirty || imported) event.preventDefault();
    };
    window.addEventListener('beforeunload', prevent);
    return () => window.removeEventListener('beforeunload', prevent);
  }, [dirty, imported]);

  const loaded = Boolean(snapshot);
  useEffect(() => {
    if (focusBinary && loaded) revealField('binary');
  }, [focusBinary, loaded]);
  useEffect(() => {
    if (error) errorSummary.current?.focus();
  }, [error]);
  useEffect(() => {
    // A frame can run before React mounts the notice, or be suspended in a background tab.
    if (notice && focusReloadNotice.current) {
      focusReloadNotice.current = false;
      reloadNotice.current?.focus();
    }
  }, [notice]);
  useEffect(() => {
    if (review || imported) reviewTitle.current?.focus({ preventScroll: true });
    editor.current?.closest('.settings-content')?.scrollTo(0, 0);
  }, [review, imported, section]);

  function revealField(key: ConfigField['key']) {
    const field = configFields.find((item) => item.key === key);
    if (!field) return;
    setSection(field.group);
    requestAnimationFrame(() => {
      const control = document.getElementById('gateway-' + key);
      control?.focus({ preventScroll: true });
      control?.closest('label')?.scrollIntoView({ block: 'nearest' });
    });
  }
  const close = () => {
    if (busy && snapshot) return;
    if (dirty || imported) setConfirmClose(true);
    else onClose();
  };
  async function run(action: () => Promise<void>, saving = false) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (failure) {
      if (saving && (!(failure instanceof HttpError) || failure.status >= 500)) {
        setConflict(true);
        setError(message('settings:readBack'));
      } else setError(describeFailure(failure));
      if (
        saving &&
        failure instanceof HttpError &&
        ['CONFIG_CONFLICT', 'CONFIG_READ_ONLY'].includes(failure.problem.code)
      )
        setConflict(true);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  async function reload(keepDraft = false) {
    await run(async () => {
      const next = await api.gatewayConfig();
      const draft =
        keepDraft && snapshot && form
          ? reapplyConfigEdits(snapshot.saved, form, next.saved)
          : configForm(next.saved);
      if (keepDraft && !next.writable) throw new Error(t('errors:CONFIG_READ_ONLY'));
      setSnapshot(next);
      setForm(draft);
      if (keepDraft) {
        const matches = !configChanges(next.saved, formConfig(draft, next.saved)).length;
        focusReloadNotice.current = true;
        setNotice(message(matches ? 'settings:draftMatches' : 'settings:draftReapplied'));
      }
      setFieldErrors({});
      setReview(undefined);
      setImported(undefined);
      setConflict(false);
      setSaved(false);
    });
  }
  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    await run(async () => {
      if (file.size > 256 * 1024)
        throw new Error(t('settings:configuration_files_cannot_exceed_256_kib'));
      let value: unknown;
      try {
        value = JSON.parse(await file.text());
      } catch {
        throw new Error(t('settings:cannot_parse_json_check_the_file_format'));
      }
      setImported(await api.importGatewayConfig(value));
      setReview(undefined);
    });
  }
  async function exportFile() {
    await run(async () => {
      const saved = await api.exportGatewayConfig();
      const url = URL.createObjectURL(
        new Blob([`${JSON.stringify(saved, null, 2)}\n`], { type: 'application/json' }),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = 'codex-web-config.json';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice(message('settings:exported_saved_configuration_from_the_file_unsaved_edits'));
    });
  }
  const running = snapshot && configForm(snapshot.running);
  const preview = imported?.config ?? review;
  const pending = snapshot?.restartRequired ? configChanges(snapshot.running, snapshot.saved) : [];
  const changes = snapshot && preview ? configChanges(snapshot.saved, preview) : [];
  function field(item: ConfigField) {
    if (!form || !running) return null;
    if (['issuer', 'audience'].includes(item.key) && form.mode !== 'cloudflare-access') return null;
    const help =
      item.key === 'binary' || item.key === 'home'
        ? item.help + ' ' + t('settings:afterRestart')
        : item.key === 'host' || item.key === 'port'
          ? undefined
          : item.help;
    const props = {
      id: `gateway-${item.key}`,
      'aria-labelledby': `gateway-${item.key}-label`,
      'aria-describedby':
        [
          help && 'gateway-' + item.key + '-help',
          fieldErrors[item.key] && 'gateway-' + item.key + '-error',
        ]
          .filter(Boolean)
          .join(' ') || undefined,
      'aria-invalid': !!fieldErrors[item.key],
      value: form[item.key],
      disabled: busy || !snapshot?.writable,
      onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
        setForm({ ...form, [item.key]: event.target.value });
        setFieldErrors((previous) => ({ ...previous, [item.key]: undefined }));
        setNotice('');
      },
    };
    return (
      <FormField
        key={item.key}
        id={props.id}
        label={item.label}
        help={help}
        error={fieldErrors[item.key]}
        running={
          form[item.key] !== running[item.key] &&
          t('settings:currently_running', {
            v0: configFieldValue(item, running[item.key]) || t('settings:not_set'),
          })
        }
      >
        {'multiline' in item ? (
          <textarea {...props} rows={item.key === 'publicOrigin' ? 2 : 3} spellCheck={false} />
        ) : (
          <input
            {...props}
            type={'type' in item ? item.type : 'text'}
            inputMode={'unit' in item ? 'decimal' : undefined}
            spellCheck={false}
          />
        )}
      </FormField>
    );
  }

  async function validate() {
    if (!form || !snapshot?.writable || busy || !dirty || conflict) return;
    const errors = configFormErrors(form);
    setFieldErrors(errors);
    setError('');
    const invalid = configFields.find((item) => errors[item.key]);
    if (invalid) {
      revealField(invalid.key);
      return;
    }
    await run(async () => {
      try {
        setReview((await api.importGatewayConfig(formConfig(form, snapshot.saved))).config);
      } catch (problem) {
        if (problem instanceof HttpError && problem.problem.code === 'INVALID_CONFIG') {
          const reason = problem.problem.message;
          const invalidField =
            configFields.find((item) => reason.includes(item.key))?.key ??
            (/Development origins/.test(reason)
              ? 'developmentOrigins'
              : /public origins/.test(reason)
                ? 'publicOrigin'
                : undefined);
          if (invalidField) {
            setFieldErrors({
              [invalidField]: displayMessage(describeFailure(problem)) + ' ' + reason,
            });
            revealField(invalidField);
            return;
          }
        }
        throw problem;
      }
    });
  }

  useSettingsLeaveGuard(close);
  return (
    <SettingsSurface
      ref={dialog}
      className="project-dialog gateway-dialog"
      aria-labelledby="gateway-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <h2 className="sr-only" id="gateway-title">
        {t('common:service_settings')}
      </h2>
      <div ref={editor}>
        {restartOnly && (
          <ServiceRestartControl connected={connected} onSettled={setSettledRestart} />
        )}
        {error && (
          <div className="gateway-error" role="alert" ref={errorSummary} tabIndex={-1}>
            <p>{displayMessage(error)}</p>
            {messageDetails(error) && (
              <details>
                <summary>{t('common:technical_details')}</summary>
                <pre>{messageDetails(error)}</pre>
              </details>
            )}
          </div>
        )}
        {!snapshot && (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() => setReadAttempt((value) => value + 1)}
          >
            {busy ? t('settings:loading_configuration') : t('settings:reload_configuration')}
          </Button>
        )}
        {snapshot && form && (
          <>
            {(saved || restartOnly || snapshot.restartRequired) && !preview && (
              <div className="gateway-status" role="status" data-pending={snapshot.restartRequired}>
                <strong>
                  {t(
                    snapshot.restartRequired
                      ? 'settings:saved_restart_to_apply'
                      : 'settings:saved_and_running_configurations_match',
                  )}
                </strong>
                {pending.length > 0 && (
                  <details>
                    <summary>{t('settings:pendingRestart')}</summary>
                    {pending.map((item) => (
                      <div key={item.key}>
                        <strong>{item.label}</strong> · {item.before || t('settings:not_set')} →{' '}
                        {item.after || t('settings:not_set')}
                      </div>
                    ))}
                    {pending.some((item) =>
                      ['host', 'port', 'mode', 'publicOrigin', 'issuer', 'audience'].includes(
                        item.key,
                      ),
                    ) && <p>{t('settings:accessChanged')}</p>}
                  </details>
                )}
              </div>
            )}
            {!restartOnly && (
              <>
                {!snapshot.writable && <p className="gateway-error">{snapshot.readOnlyReason}</p>}
                {notice && (
                  <p className="gateway-notice" role="status" tabIndex={-1} ref={reloadNotice}>
                    {displayMessage(notice)}
                  </p>
                )}
                {conflict && (
                  <div className="gateway-conflict">
                    <Button disabled={busy} onClick={() => void reload(true)}>
                      {t('settings:keepDraftReload')}
                    </Button>
                    <Button variant="secondary" disabled={busy} onClick={() => void reload()}>
                      {t('settings:discard_edits_and_reload')}
                    </Button>
                  </div>
                )}
                {confirmClose && (
                  <DiscardChanges
                    message={t('settings:discard_unsaved_changes')}
                    onKeep={() => setConfirmClose(false)}
                    onDiscard={onClose}
                    discardLabel={t('settings:discard_changes_and_close')}
                  />
                )}
                {preview ? (
                  <section
                    className="gateway-review"
                    aria-label={
                      imported
                        ? t('settings:import_configuration_preview')
                        : t('settings:save_configuration_preview')
                    }
                  >
                    <h3 ref={reviewTitle} tabIndex={-1}>
                      {imported
                        ? t('settings:preview_imported_configuration')
                        : t('settings:confirm_configuration_changes')}
                    </h3>
                    {imported && (
                      <p>{t('settings:applying_to_the_form_replaces_editable_settings_but')}</p>
                    )}
                    {imported && (
                      <p>
                        {t('settings:keep_the_current_data_directory_and_initial_project', {
                          v0:
                            imported.preserved.length > 0
                              ? t('settings:ignored_from_the_imported_file', {
                                  v0: formatList(imported.preserved),
                                })
                              : '',
                        })}
                      </p>
                    )}
                    <ReviewChanges changes={changes} running={snapshot.running} preview={preview} />
                    <details className="gateway-json">
                      <summary>{t('settings:view_full_json')}</summary>
                      <pre>{JSON.stringify(preview, null, 2)}</pre>
                    </details>
                    <div className="project-dialog-actions">
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => {
                          setImported(undefined);
                          setReview(undefined);
                          setError('');
                          requestAnimationFrame(() =>
                            document
                              .querySelector<HTMLElement>('.gateway-tabs [aria-pressed="true"]')
                              ?.focus(),
                          );
                        }}
                      >
                        {t('settings:back_to_editing')}
                      </Button>
                      {imported ? (
                        <Button
                          disabled={busy}
                          onClick={() => {
                            setForm(configForm(imported.config));
                            setFieldErrors({});
                            setImported(undefined);
                            setNotice(
                              message(
                                'settings:imported_configuration_applied_to_form_not_saved_yet',
                              ),
                            );
                          }}
                        >
                          {t('settings:apply_to_form')}
                        </Button>
                      ) : (
                        <Button
                          disabled={busy || conflict || !changes.length}
                          onClick={() =>
                            void run(async () => {
                              const next = await api.saveGatewayConfig(snapshot.revision, preview);
                              setSnapshot(next);
                              setSaved(true);
                              setForm(configForm(next.saved));
                              setReview(undefined);
                            }, true)
                          }
                        >
                          {busy ? t('common:saving') : t('settings:confirm_save')}
                        </Button>
                      )}
                    </div>
                  </section>
                ) : (
                  <SettingsForm busy={busy} onSubmit={() => void validate()}>
                    <div
                      className="gateway-tabs"
                      role="group"
                      aria-label={t('common:service_settings')}
                    >
                      {(Object.keys(groups) as Group[]).map((group) => (
                        <Button
                          key={group}
                          variant="ghost"
                          aria-pressed={section === group}
                          disabled={busy}
                          onClick={() => setSection(group)}
                        >
                          {t('settings:' + groups[group])}
                        </Button>
                      ))}
                    </div>
                    <fieldset disabled={busy || !snapshot.writable}>
                      <section
                        className="gateway-section"
                        aria-labelledby="gateway-section-heading"
                      >
                        <div className="gateway-section-title">
                          <h3 id="gateway-section-heading">
                            {section === 'network'
                              ? t('settings:connections')
                              : section === 'paths'
                                ? t('settings:path_settings')
                                : t('settings:advanced_settings')}
                          </h3>
                          {section !== 'paths' && <small>{t('settings:afterRestart')}</small>}
                        </div>
                        {section === 'network' ? (
                          <div className="gateway-fields gateway-network">
                            {configFields
                              .filter(
                                (item) =>
                                  item.group === 'network' &&
                                  item.key !== 'issuer' &&
                                  item.key !== 'audience',
                              )
                              .map(field)}
                            <label className="project-field">
                              <span>{t('common:authentication_mode')}</span>
                              <Select
                                value={form.mode}
                                disabled={
                                  busy ||
                                  !snapshot.writable ||
                                  form.mode === 'password' ||
                                  running?.mode === 'password'
                                }
                                onValueChange={(value) =>
                                  setForm({ ...form, mode: value as ConfigForm['mode'] })
                                }
                              >
                                <SelectTrigger aria-label={t('common:authentication_mode')}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {form.mode === 'password' && (
                                    <SelectItem value="password">{t('auth:password')}</SelectItem>
                                  )}
                                  <SelectItem value="local">
                                    {t('settings:local_tailscale_local')}
                                  </SelectItem>
                                  <SelectItem value="cloudflare-access">
                                    Cloudflare Access
                                  </SelectItem>
                                </SelectContent>
                              </Select>
                              <small>
                                {form.mode !== 'cloudflare-access'
                                  ? t('auth:changeInSettings')
                                  : t('settings:local_mode_listens_only_on_loopback_addresses_use')}
                              </small>
                              {form.mode !== running?.mode && (
                                <small className="gateway-running">
                                  {t('settings:currently_running', { v0: running?.mode })}
                                </small>
                              )}
                            </label>
                            {configFields
                              .filter((item) => item.key === 'issuer' || item.key === 'audience')
                              .map(field)}
                          </div>
                        ) : section === 'paths' ? (
                          <>
                            <div className="gateway-fields gateway-paths">
                              {configFields.filter((item) => item.group === 'paths').map(field)}
                            </div>
                            <div className="gateway-file">
                              <span>{t('settings:data_directory_read_only')}</span>
                              <code>{snapshot.saved.dataDir}</code>
                              <span>{t('settings:current_runtime_directory')}</span>
                              <code>{snapshot.running.dataDir}</code>
                            </div>
                            <p className="gateway-help">
                              {t(
                                'settings:changing_the_data_directory_requires_database_migration_while',
                              )}
                            </p>
                          </>
                        ) : (
                          <div className="gateway-fields">
                            {configFields.filter((item) => item.group === 'advanced').map(field)}
                          </div>
                        )}
                      </section>
                    </fieldset>
                    <details className="gateway-file-tools">
                      <summary>
                        <FileCode2 size={16} aria-hidden />
                        {t('settings:fileTools')}
                      </summary>
                      <div className="gateway-file">
                        <span>{t('settings:configuration_file')}</span>
                        <code>{snapshot.path}</code>
                      </div>
                      <div className="gateway-tools">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busy || !snapshot.writable || conflict}
                          onClick={() => fileInput.current?.click()}
                        >
                          <Upload size={15} aria-hidden="true" />
                          {t('settings:import_configuration')}
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={busy}
                          onClick={() => void exportFile()}
                        >
                          <Download size={15} aria-hidden="true" />
                          {t('settings:export_saved_configuration')}
                        </Button>
                        <input
                          ref={fileInput}
                          type="file"
                          accept=".json,application/json"
                          aria-label={t('settings:choose_configuration_file')}
                          hidden
                          onChange={(event) => void importFile(event)}
                        />
                      </div>
                      <p className="gateway-help">
                        {t('settings:import_updates_service_settings_only_export_includes_initial')}
                      </p>
                    </details>
                    <div className="project-dialog-actions settings-save">
                      <span>{t(dirty ? 'settings:unsaved_changes' : 'settings:savedStatus')}</span>
                      <Button
                        variant="secondary"
                        disabled={busy || !dirty || !snapshot.writable || conflict}
                        onClick={() => {
                          setForm(configForm(snapshot.saved));
                          setError('');
                          setNotice('');
                          setFieldErrors({});
                        }}
                      >
                        {t('settings:undo')}
                      </Button>
                      <Button
                        type="submit"
                        disabled={busy || !dirty || !snapshot.writable || conflict}
                      >
                        {busy ? t('settings:validating') : t('settings:review_changes')}
                      </Button>
                    </div>
                  </SettingsForm>
                )}
              </>
            )}
          </>
        )}
      </div>
    </SettingsSurface>
  );
}
