import { useEffect, useState } from 'react';
import { ArrowUpRight, CheckCircle2, ShieldCheck, ShieldOff } from 'lucide-react';
import type { LoginChange, LoginCheck, LoginSaved } from '../../shared/password-mode';
import { t } from '../i18n';
import { HttpError, request, workspaceReadTimeout } from '../lib/api';
import { loginError } from '../lib/login';
import { passwordMode } from '../lib/login-session';
import { supportsPasskeys } from '../lib/passkeys';
import { Button } from './ui/button';
import { PasswordForm } from './PasswordForm';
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
  const [check, setCheck] = useState<'initial' | LoginChange | undefined>('initial');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useSettingsLeaveGuard(() => {
    if (!busy) onClose();
  });
  const retry = () => {
    setResult(undefined);
    setError(undefined);
    setCheck('initial');
  };
  useEffect(() => {
    if (!check) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]);
    void inspect(signal).then(
      (next) => {
        if (controller.signal.aborted) return;
        setCheck(undefined);
        if (check !== 'initial' && next.state === 'ready' && next.action !== check) {
          setResult(undefined);
          setError('auth:checkChanged');
        } else setResult(next);
      },
      (failure) => {
        if (controller.signal.aborted) return;
        setCheck(undefined);
        setResult(undefined);
        setError(failureKey(failure));
      },
    );
    return () => controller.abort();
  }, [check]);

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

  async function submit(data: FormData, report: (key: string) => void) {
    if (busy || check || result?.state !== 'ready') return;
    const { action, proof } = result;
    const password = data.get(action === 'initialize' ? 'newPassword' : 'currentPassword');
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
      const key = failureKey(failure, true);
      const fieldError = action === 'initialize' ? 'auth:passwordLength' : 'auth:incorrectPassword';
      if (key === fieldError) {
        // The server consumed the proof. Allow edits while checking again, but
        // never replay the password or reuse it for a different action.
        report(key);
        setCheck(action);
      } else {
        setResult(undefined);
        setError(key);
      }
    } finally {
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
          <PasswordForm
            action={result.action}
            disabled={busy}
            onSave={submit}
            intro={
              disable ? (
                <p className="password-risk">{t('auth:disableWarning')}</p>
              ) : (
                <>
                  <p>
                    {t(
                      result.action === 'initialize' ? 'auth:protectWorkspace' : 'auth:resumeLogin',
                    )}
                  </p>
                  <div className="password-check">
                    {!check && <CheckCircle2 size={16} aria-hidden />}
                    {t(check ? 'auth:checkingMode' : 'auth:browserChecked')}
                  </div>
                </>
              )
            }
          >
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
              <Button
                type="submit"
                variant={disable ? 'destructive' : 'default'}
                disabled={busy || !!check}
              >
                {t(busy ? 'auth:savingMode' : disable ? 'auth:confirmDisable' : 'auth:enableLogin')}
              </Button>
            </div>
          </PasswordForm>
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
