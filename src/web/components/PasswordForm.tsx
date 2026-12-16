import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { LoginChange } from '../../shared/password-mode';
import { t } from '../i18n';
import { passwordError } from '../lib/login';
import { PasswordField } from './PasswordField';

function fieldFor(key: string) {
  switch (key) {
    case 'auth:currentPasswordRequired':
    case 'auth:incorrectPassword':
      return 'currentPassword';
    case 'auth:passwordLength':
      return 'newPassword';
    case 'auth:mismatch':
      return 'confirmation';
  }
}

export function PasswordForm({
  action,
  disabled,
  onSave,
  intro,
  children,
}: {
  action: LoginChange | 'change';
  disabled: boolean;
  onSave: (data: FormData, report: (key: string) => void) => void;
  intro?: ReactNode;
  children: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  const composing = useRef(false);
  const pendingFocus = useRef(false);
  const [issue, setIssue] = useState<{ key: string }>();
  const field = issue && fieldFor(issue.key);
  const message = issue && t(issue.key);
  const current = action !== 'initialize';
  const next = action === 'initialize' || action === 'change';

  // Wait for React to attach the description and re-enable the rejected field.
  useLayoutEffect(() => {
    if (!pendingFocus.current || disabled) return;
    pendingFocus.current = false;
    form.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus();
    form.current?.querySelector('[role="alert"]')?.scrollIntoView({ block: 'nearest' });
  }, [issue, disabled]);

  function report(key: string) {
    pendingFocus.current = true;
    setIssue({ key });
  }

  function edit(target: EventTarget) {
    if (!issue || composing.current || !(target instanceof HTMLInputElement)) return;
    if (field === target.name || (field === 'confirmation' && target.name === 'newPassword'))
      setIssue(undefined);
  }

  return (
    <form
      ref={form}
      method="post"
      className="security-form"
      noValidate
      onCompositionStart={() => {
        composing.current = true;
      }}
      onCompositionEnd={(event) => {
        composing.current = false;
        edit(event.target);
      }}
      onInput={(event) => edit(event.target)}
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || composing.current) return;
        // Password managers can populate the inputs without dispatching input events.
        const data = new FormData(event.currentTarget);
        if (current && !data.get('currentPassword')) return report('auth:currentPasswordRequired');
        if (next) {
          const key = passwordError(
            String(data.get('newPassword') ?? ''),
            String(data.get('confirmation') ?? ''),
          );
          if (key) return report(key);
        }
        setIssue(undefined);
        onSave(data, report);
      }}
    >
      {intro}
      {current && (
        <PasswordField
          name="currentPassword"
          label={t('auth:currentPassword')}
          error={field === 'currentPassword' ? message : undefined}
          disabled={disabled}
        />
      )}
      {next && (
        <>
          <PasswordField
            name="newPassword"
            label={t('auth:newPassword')}
            help={t('auth:passwordLength')}
            error={field === 'newPassword' ? message : undefined}
            disabled={disabled}
          />
          <PasswordField
            name="confirmation"
            label={t('auth:confirmation')}
            error={field === 'confirmation' ? message : undefined}
            disabled={disabled}
          />
        </>
      )}
      {children}
      {message && !field && <p role="alert">{message}</p>}
    </form>
  );
}
