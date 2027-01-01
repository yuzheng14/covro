import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { t } from '../i18n';
import { Button } from './ui/button';

// Each editor keeps its own revision, validation and save protocol.
export function SettingsForm({
  children,
  onSubmit,
  busy,
}: {
  children: ReactNode;
  onSubmit: () => void;
  busy: boolean;
}) {
  return (
    <form
      className="settings-form"
      noValidate
      aria-busy={busy}
      onFocusCapture={(event) => {
        if (!event.target.matches('input,textarea,[role="combobox"],[role="switch"]')) return;
        event.currentTarget.querySelector('[data-edit-focus]')?.removeAttribute('data-edit-focus');
        event.target.setAttribute('data-edit-focus', '');
      }}
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) onSubmit();
      }}
    >
      {children}
    </form>
  );
}

export function FormField({
  id,
  label,
  help,
  error,
  children,
  running,
}: {
  running?: ReactNode;
  id: string;
  label: string;
  help?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="project-field" data-slot="form-item" htmlFor={id}>
      <span data-slot="form-label" id={id + '-label'}>
        {label}
      </span>
      {children}
      {help && (
        <small data-slot="form-description" id={id + '-help'}>
          {help}
        </small>
      )}
      {running && <small className="gateway-running">{running}</small>}
      {error && (
        <small data-slot="form-message" id={id + '-error'} className="gateway-error" role="alert">
          {error}
        </small>
      )}
    </label>
  );
}

export function DiscardChanges({
  message,
  onKeep,
  onDiscard,
  discardLabel,
}: {
  message: string;
  onKeep: () => void;
  onDiscard: () => void;
  discardLabel?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const editor = dialog.closest('.settings-content');
    const origin = editor?.querySelector<HTMLElement>('[data-edit-focus]');
    dialog.showModal();
    dialog.querySelector('button')?.focus();
    return () => {
      dialog.close();
      origin?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="settings-discard"
      role="alertdialog"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onKeep();
      }}
    >
      <p role="alert" id={id}>
        {message}
      </p>
      <div>
        <Button onClick={onKeep}>{t('settings:global_defaults_continue')}</Button>
        <Button variant="destructive" onClick={onDiscard}>
          {discardLabel ?? t('settings:global_defaults_discard_confirm')}
        </Button>
      </div>
    </dialog>
  );
}
