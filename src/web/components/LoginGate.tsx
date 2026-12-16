import { useEffect, useState, type ReactNode } from 'react';
import { Fingerprint, Languages } from 'lucide-react';
import { t, useInterfaceLocale } from '../i18n';
import { authPost, loginError, loginStatus } from '../lib/login';
import { watchSession, type SessionEnd } from '../lib/login-session';
import { signInWithPasskey, supportsPasskeys } from '../lib/passkeys';
import { Button } from './ui/button';
import { LanguageSelect } from './LanguageSelect';
import { PasswordField } from './PasswordField';
import './login.css';

type State =
  | { kind: 'checking'; notice?: string }
  | { kind: 'failed'; notice?: string }
  | { kind: 'locked'; notice?: string; passkeys: boolean; rememberDays: number }
  | { kind: 'active'; expiresAt?: number };

function checkAfter(reason: SessionEnd): State {
  return { kind: 'checking', notice: 'auth:' + reason };
}

export function LoginGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ kind: 'checking' });
  useEffect(
    () =>
      watchSession((reason) => {
        setState((current) =>
          reason !== 'expired' || current.kind === 'active' ? checkAfter(reason) : current,
        );
      }),
    [],
  );

  useEffect(() => {
    if (state.kind === 'checking') {
      const controller = new AbortController();
      void loginStatus(controller.signal).then(
        ({ authenticated, expiresAt, passkeys, rememberDays }) => {
          if (controller.signal.aborted) return;
          if (authenticated && (expiresAt === undefined || expiresAt > Date.now())) {
            setState({ kind: 'active', expiresAt });
          } else {
            setState({ kind: 'locked', notice: state.notice, passkeys, rememberDays });
          }
        },
        () => {
          if (!controller.signal.aborted) setState({ ...state, kind: 'failed' });
        },
      );
      return () => controller.abort();
    }
    if (state.kind !== 'active') return;
    // A remembered login can outlast the browser's maximum timer delay.
    let timer: ReturnType<typeof setTimeout>;
    const expire = () => {
      if (state.expiresAt === undefined) return;
      const remaining = state.expiresAt - Date.now();
      if (remaining <= 0) setState(checkAfter('expired'));
      else timer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
    };
    expire();
    const resume = (event: PageTransitionEvent) => {
      if (event.persisted) setState(checkAfter('expired'));
    };
    const controller = new AbortController();
    const recheck = () => {
      if (document.visibilityState !== 'visible') return;
      void loginStatus(controller.signal).then(
        ({ authenticated }) => {
          if (!controller.signal.aborted && !authenticated) setState(checkAfter('expired'));
        },
        () => {
          // A temporary network failure is not proof that an active login was revoked.
        },
      );
    };
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [state]);

  if (state.kind === 'active') return children;
  return <LoginScreen state={state} onCheck={(notice) => setState({ kind: 'checking', notice })} />;
}

function LoginScreen({
  state,
  onCheck,
}: {
  state: Exclude<State, { kind: 'active' }>;
  onCheck: (notice?: string) => void;
}) {
  useInterfaceLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function signIn(data: FormData, passkey = false) {
    if (busy || state.kind !== 'locked') return;
    setBusy(true);
    setError(undefined);
    try {
      const remember = data.has('remember');
      const expectedDays = remember ? state.rememberDays : undefined;
      if (passkey) await signInWithPasskey(remember, expectedDays);
      else await authPost('login', { password: data.get('password'), remember, expectedDays });
      // A successful POST alone does not establish that this browser accepted the cookie.
      onCheck('auth:cookieRequired');
    } catch (failure) {
      const reason = loginError(failure);
      if (reason === 'auth:durationChanged') onCheck(reason);
      else setError(reason);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <section className="login-panel" aria-labelledby="login-heading">
        <h1 id="login-heading">
          <img src="/covro.svg" alt="" width="36" height="36" />
          {t('auth:signInTitle')}
        </h1>
        {state.kind === 'checking' ? (
          <p role="status">{t('common:checking')}</p>
        ) : state.kind === 'failed' ? (
          <>
            <p role="alert">{t('auth:statusFailed')}</p>
            <Button variant="secondary" onClick={() => onCheck(state.notice)}>
              {t('common:reload')}
            </Button>
          </>
        ) : (
          <form
            method="post"
            onSubmit={(event) => {
              event.preventDefault();
              void signIn(new FormData(event.currentTarget));
            }}
          >
            {state.notice && !error && <p role="status">{t(state.notice)}</p>}
            <PasswordField name="password" label={t('auth:password')} disabled={busy} />
            <label className="login-remember">
              <input type="checkbox" name="remember" disabled={busy} />
              {t('auth:remember', { count: state.rememberDays })}
            </label>
            {error && <p role="alert">{t(error)}</p>}
            <Button type="submit" disabled={busy}>
              {busy ? t('common:submitting') : t('auth:signIn')}
            </Button>
            {state.passkeys &&
              (supportsPasskeys() ? (
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={(event) => void signIn(new FormData(event.currentTarget.form!), true)}
                >
                  <Fingerprint size={18} aria-hidden />
                  {t('auth:usePasskey')}
                </Button>
              ) : (
                <p>{t('auth:passkeyUnsupported')}</p>
              ))}
          </form>
        )}
        <div className="login-language">
          <Languages size={16} aria-hidden />
          <LanguageSelect />
        </div>
      </section>
    </main>
  );
}
