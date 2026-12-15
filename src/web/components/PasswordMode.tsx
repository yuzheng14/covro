import { useEffect, useState } from 'react';
import { ArrowUpRight, CheckCircle2, ShieldCheck, ShieldOff } from 'lucide-react';
import type { LoginCheck, LoginSaved } from '../../shared/password-mode';
import { t } from '../i18n';
import { HttpError, request, workspaceReadTimeout } from '../lib/api';
import { loginError, passwordError } from '../lib/login';
import { passwordMode } from '../lib/login-session';
import { supportsPasskeys } from '../lib/passkeys';
import { Button } from './ui/button';
import { PasswordField } from './PasswordField';
import { SecuritySettings } from './SecuritySettings';
import { useSettingsLeaveGuard } from './SettingsSurface';

const path = '/api/settings/password-mode/';
type Result =
  | Exclude<LoginCheck, { state: 'ready' }>
  | (Extract<LoginCheck, { state: 'ready' }> & { proof: string });
type Props = { onClose: () => void; network: () => void };

export function SignInSettings(props: Props) {
  const [disable, setDisable] = useState(false);
  if (passwordMode && !disable)
    return <SecuritySettings onClose={props.onClose} onDisable={() => setDisable(true)} />;
  return <PasswordMode {...props} cancel={passwordMode ? () => setDisable(false) : undefined} />;
}

async function inspect(signal: AbortSignal): Promise<Result> {
  const result = await request<LoginCheck>(path + 'check', {}, signal);
  if (result.state !== 'ready') return result;
  if (!window.isSecureContext) return { state: 'insecure', addresses: [] };
  const { proof } = await request<{ proof: string }>(
    path + 'verify',
    { probe: result.probe },
    signal,
  );
  if (!proof) throw new Error('Missing cookie check');
  return { ...result, proof };
}

function failureKey(error: unknown, submitted = false) {
  if (error instanceof HttpError) {
    switch (error.problem.code) {
      case 'LOGIN_COOKIE_REQUIRED':
        return 'auth:cookieRequired';
      case 'LOGIN_CHECK_EXPIRED':
      case 'CONFIG_CONFLICT':
      case 'RESTART_PENDING':
      case 'AUTH_ALREADY_CONFIGURED':
        return 'auth:checkChanged';
      case 'CONFIG_READ_ONLY':
        return 'auth:readonly';
      case 'INVALID_HOST':
      case 'INVALID_ORIGIN':
      case 'INVALID_CONFIG':
        return 'auth:checkNetwork';
    }
    if (error.status < 500) return loginError(error);
  }
  return submitted ? 'auth:saveUnknown' : 'common:requestFailed';
}

function PasswordMode({ onClose, network, cancel }: Props & { cancel?: () => void }) {
  const [result, setResult] = useState<Result>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useSettingsLeaveGuard(() => {
    if (!busy) onClose();
  });
  const retry = () => {
    setResult(undefined);
    setError(undefined);
    setRevision((n) => n + 1);
  };
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]);
    void inspect(signal).then(
      (next) => {
        if (!controller.signal.aborted) setResult(next);
      },
      (failure) => {
        if (!controller.signal.aborted) setError(failureKey(failure));
      },
    );
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    if (result?.state !== 'waiting') return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await request<LoginCheck>(
          path + 'check',
          {},
          AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]),
        );
        if (controller.signal.aborted) return;
        if (next.state !== 'waiting') {
          retry();
          return;
        }
      } catch {
        /* A temporary disconnect is expected during the restart. */
      }
      if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 2000);
    };
    timer = setTimeout(() => void poll(), 1500);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [result]);

  async function submit(form: HTMLFormElement) {
    if (busy || result?.state !== 'ready') return;
    const { action, proof } = result;
    const data = new FormData(form);
    const password = String(data.get(action === 'initialize' ? 'newPassword' : 'currentPassword'));
    if (action === 'initialize') {
      const issue = passwordError(password, String(data.get('confirmation')));
      if (issue) {
        setError(issue);
        return;
      }
    }
    setBusy(true);
    setError(undefined);
    try {
      const saved = await request<LoginSaved>(path + 'apply', {
        action,
        proof,
        password,
        confirm: true,
      });
      if (saved.state !== 'manual' && saved.state !== 'waiting')
        throw new Error('Unconfirmed change');
      setResult(saved);
    } catch (failure) {
      setResult(undefined);
      setError(failureKey(failure, true));
    } finally {
      form.reset();
      setBusy(false);
    }
  }
  const disable = passwordMode;
  const Icon = disable ? ShieldOff : ShieldCheck;
  const submitted = result?.state === 'manual' || result?.state === 'waiting';
  return (
    <div className="security-settings">
      <section className="settings-section password-mode">
        <div className="security-heading">
          <h4>
            <Icon size={18} aria-hidden />
            {t(disable ? 'auth:disableLogin' : 'auth:enableLogin')}
          </h4>
        </div>
        {result?.state === 'ready' ? (
          <form
            method="post"
            className="security-form"
            onSubmit={(event) => {
              event.preventDefault();
              void submit(event.currentTarget);
            }}
          >
            {disable ? (
              <p className="password-risk">{t('auth:disableWarning')}</p>
            ) : (
              <>
                <p>
                  {t(result.action === 'initialize' ? 'auth:protectWorkspace' : 'auth:resumeLogin')}
                </p>
                <div className="password-check">
                  <CheckCircle2 size={16} aria-hidden />
                  {t('auth:browserChecked')}
                </div>
              </>
            )}
            {result.action === 'initialize' ? (
              <>
                <PasswordField
                  name="newPassword"
                  label={t('auth:newPassword')}
                  help={t('auth:passwordLength')}
                  disabled={busy}
                />
                <PasswordField name="confirmation" label={t('auth:confirmation')} disabled={busy} />
              </>
            ) : (
              <PasswordField
                name="currentPassword"
                label={t('auth:currentPassword')}
                disabled={busy}
              />
            )}
            {error && <p role="alert">{t(error)}</p>}
            {!disable && (
              <p>
                {t(
                  !result.domain
                    ? 'auth:passkeyDomain'
                    : supportsPasskeys()
                      ? 'auth:passkeyLater'
                      : 'auth:passkeyUnsupported',
                )}
              </p>
            )}
            <p>{t(result.automatic ? 'auth:restartNotice' : 'auth:manualNotice')}</p>
            <div className="security-actions">
              {cancel && (
                <Button variant="ghost" disabled={busy} onClick={cancel}>
                  {t('common:cancel')}
                </Button>
              )}
              <Button type="submit" variant={disable ? 'destructive' : 'default'} disabled={busy}>
                {t(busy ? 'auth:savingMode' : disable ? 'auth:confirmDisable' : 'auth:enableLogin')}
              </Button>
            </div>
          </form>
        ) : submitted ? (
          <div className="password-notice" role="status">
            <strong>{t(result.enabled ? 'auth:enablePending' : 'auth:disablePending')}</strong>
            <p>{t(result.state === 'waiting' ? 'auth:waitingRestart' : 'auth:manualRestart')}</p>
          </div>
        ) : (
          <div className="password-notice">
            {error ? (
              <p role="alert">{t(error)}</p>
            ) : !result ? (
              <p role="status">{t('auth:checkingMode')}</p>
            ) : result.state === 'insecure' ? (
              <>
                <p>{t(result.addresses.length ? 'auth:secureLinks' : 'auth:useHttps')}</p>
                {result.addresses.map((address) => (
                  <a key={address} href={address} rel="noreferrer" className="password-address">
                    {address}
                    <ArrowUpRight size={16} aria-hidden />
                  </a>
                ))}
              </>
            ) : result.state === 'origins' ? (
              <>
                <p>{t('auth:configureHttps')}</p>
                {result.addresses.map((address) => (
                  <code key={address}>{address}</code>
                ))}
              </>
            ) : (
              <p>{t('auth:' + result.state)}</p>
            )}
            {(result || error) && (
              <div className="security-actions">
                {cancel && (
                  <Button variant="ghost" onClick={cancel}>
                    {t('common:cancel')}
                  </Button>
                )}
                {(result?.state === 'origins' ||
                  result?.state === 'insecure' ||
                  error === 'auth:checkNetwork') && (
                  <Button variant="secondary" onClick={network}>
                    {t('settings:network_and_access')}
                  </Button>
                )}
                <Button variant="secondary" onClick={retry}>
                  {t('auth:checkAgain')}
                </Button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
