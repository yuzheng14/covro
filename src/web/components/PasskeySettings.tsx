import { useEffect, useRef, useState } from 'react';
import { Fingerprint } from 'lucide-react';
import { t } from '../i18n';
import { HttpError } from '../lib/api';
import { authPost, loginError, type PasskeyInfo, type SecurityInfo } from '../lib/login';
import { registerPasskey, supportsPasskeys } from '../lib/passkeys';
import { formatTime } from '../lib/utils';
import { PasswordField } from './PasswordField';
import { Button } from './ui/button';

// Removing a key at the end of a long list opens confirmation above that list.
function revealForm(form: HTMLFormElement | null) {
  form?.scrollIntoView({ block: 'nearest' });
}

export function PasskeySettings({
  security,
  disabled,
  run,
  refresh,
}: {
  security: SecurityInfo;
  disabled: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  refresh: () => void;
}) {
  const [action, setAction] = useState<'add' | PasskeyInfo>();
  const [verify, setVerify] = useState(false);
  const [problem, setProblem] = useState<string>();
  const attempt = useRef<AbortController>(undefined);
  useEffect(() => () => attempt.current?.abort(), []);
  const available = security.passkeySupported && supportsPasskeys();

  function start(next: 'add' | PasskeyInfo) {
    setProblem(undefined);
    setVerify(security.verifiedUntil <= Date.now());
    setAction(next);
  }

  function submit(data: FormData) {
    if (disabled || !action) return;
    const name = String(data.get('name') ?? '').trim();
    if (action === 'add' && !name) {
      setProblem('auth:passkeyNameRequired');
      return;
    }
    const controller = new AbortController();
    attempt.current = controller;
    setProblem(undefined);
    void run(async () => {
      try {
        if (verify) {
          await authPost('reauth', { password: data.get('password') });
          controller.signal.throwIfAborted();
          setVerify(false);
        }
        if (action === 'add') await registerPasskey(name, controller.signal);
        else await authPost('passkeys/remove', { id: action.id });
        setAction(undefined);
        refresh();
      } catch (failure) {
        // Verification can expire while a form or the browser's prompt is open.
        if (failure instanceof HttpError && failure.problem.code === 'REAUTH_REQUIRED')
          setVerify(true);
        else setProblem(loginError(failure));
      }
    });
  }

  return (
    <section className="settings-section" aria-labelledby="passkeys-heading">
      <div className="security-heading">
        <h4 id="passkeys-heading">
          <Fingerprint size={18} aria-hidden />
          {t('auth:passkeys')}
        </h4>
        {available && !action && (
          <Button variant="secondary" size="sm" disabled={disabled} onClick={() => start('add')}>
            {t('auth:addPasskey')}
          </Button>
        )}
      </div>
      {!available && (
        <p>{t(security.passkeySupported ? 'auth:passkeyUnsupported' : 'auth:passkeyDomain')}</p>
      )}
      {action && (
        <form
          className="security-form"
          ref={revealForm}
          method="post"
          onSubmit={(event) => {
            event.preventDefault();
            submit(new FormData(event.currentTarget));
          }}
        >
          {action === 'add' ? (
            <label className="project-field">
              {t('auth:passkeyName')}
              <input
                name="name"
                autoComplete="off"
                required
                maxLength={60}
                disabled={disabled}
                autoFocus
              />
            </label>
          ) : (
            <p>{t('auth:removePasskeyPrompt', { name: action.name, domain: action.rpId })}</p>
          )}
          {verify && (
            <PasswordField name="password" label={t('auth:verifyPassword')} disabled={disabled} />
          )}
          {problem && <p role="alert">{t(problem)}</p>}
          <div className="security-actions">
            <Button variant="secondary" disabled={disabled} onClick={() => setAction(undefined)}>
              {t('common:cancel')}
            </Button>
            <Button
              type="submit"
              variant={action === 'add' ? 'default' : 'destructive'}
              disabled={disabled}
            >
              {t(action === 'add' ? 'auth:createPasskey' : 'auth:confirmRemove')}
            </Button>
          </div>
        </form>
      )}
      {security.passkeys.map((key) => (
        <div className="security-row passkey-row" key={key.id}>
          <div>
            <strong>{key.name}</strong>
            <p>
              <span>{key.rpId}</span>
              <span>{t('auth:created', { time: formatTime(key.createdAt) })}</span>
              {key.lastUsedAt && (
                <span>{t('auth:lastUsed', { time: formatTime(key.lastUsedAt) })}</span>
              )}
            </p>
          </div>
          {!action && (
            <Button variant="ghost" size="sm" disabled={disabled} onClick={() => start(key)}>
              {t('auth:removePasskey')}
            </Button>
          )}
        </div>
      ))}
    </section>
  );
}
