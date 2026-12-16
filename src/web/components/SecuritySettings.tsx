import { useEffect, useState } from 'react';
import { KeyRound, MonitorSmartphone, RefreshCw } from 'lucide-react';
import { t } from '../i18n';
import { request, workspaceReadTimeout } from '../lib/api';
import { authPost, loginError, passwordError, type SecurityInfo } from '../lib/login';
import { endSession } from '../lib/login-session';
import { formatTime } from '../lib/utils';
import { Button } from './ui/button';
import { RememberDuration } from './RememberDuration';
import { PasskeySettings } from './PasskeySettings';
import { PasswordField } from './PasswordField';
import { useSettingsLeaveGuard } from './SettingsSurface';

export function SecuritySettings({
  onClose,
  onDisable,
}: {
  onClose: () => void;
  onDisable: () => void;
}) {
  const [security, setSecurity] = useState<SecurityInfo>();
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();
  const [confirm, setConfirm] = useState<'others' | { id: string }>();
  const disabled = busy || loading;
  useSettingsLeaveGuard(() => {
    if (!busy) onClose();
  });

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(undefined);
    setConfirm(undefined);
    void request<SecurityInfo>(
      '/api/auth/security',
      undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(workspaceReadTimeout)]),
    ).then(
      (next) => {
        if (controller.signal.aborted) return;
        setSecurity(next);
        setLoading(false);
      },
      () => {
        if (controller.signal.aborted) return;
        setSecurity(undefined);
        setError('common:requestFailed');
        setLoading(false);
      },
    );
    return () => controller.abort();
  }, [revision]);

  const refresh = () => setRevision((current) => current + 1);
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (failure) {
      setError(loginError(failure));
    } finally {
      setBusy(false);
    }
  }
  function changePassword(data: FormData) {
    const currentPassword = String(data.get('currentPassword'));
    const newPassword = String(data.get('newPassword'));
    const problem = passwordError(newPassword, String(data.get('confirmation')));
    if (problem) {
      setError(problem);
      return;
    }
    void run(async () => {
      await authPost('password', { currentPassword, newPassword });
      endSession('passwordChanged');
    });
  }

  function revoke(target: 'others' | { id: string }) {
    const all = target === 'others';
    const confirming = all
      ? confirm === 'others'
      : confirm && confirm !== 'others' && confirm.id === target.id;
    const label = t(all ? 'auth:signOutOthers' : 'auth:signOut');
    if (!confirming)
      return (
        <Button variant="ghost" size="sm" disabled={disabled} onClick={() => setConfirm(target)}>
          {label}
        </Button>
      );
    return (
      <div className="security-actions">
        <Button
          variant="secondary"
          size="sm"
          disabled={disabled}
          onClick={() => setConfirm(undefined)}
        >
          {t('common:cancel')}
        </Button>
        <Button
          variant="destructive"
          size="sm"
          disabled={disabled}
          onClick={() =>
            void run(async () => {
              if (all) await authPost('revoke-others', {});
              else await authPost('revoke', target);
              refresh();
            })
          }
        >
          {t('auth:confirmSignOut')}
        </Button>
      </div>
    );
  }

  const devices = security?.sessions
    .slice()
    .sort(
      (a, b) =>
        Number(b.id === security.currentId) - Number(a.id === security.currentId) ||
        b.lastSeenAt - a.lastSeenAt,
    );
  const logout = (
    <Button
      variant="secondary"
      size="sm"
      disabled={busy}
      onClick={() =>
        void run(async () => {
          await authPost('logout', {});
          endSession('signedOut');
        })
      }
    >
      {t('auth:signOutHere')}
    </Button>
  );
  return (
    <div className="security-settings">
      <section className="settings-section" aria-labelledby="password-heading">
        <div className="security-heading">
          <h4 id="password-heading">
            <KeyRound size={17} aria-hidden />
            {t('auth:password')}
          </h4>
          {!editing && (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => {
                setConfirm(undefined);
                setError(undefined);
                setEditing(true);
              }}
            >
              {t('auth:changePassword')}
            </Button>
          )}
        </div>
        {editing && (
          <form
            className="security-form"
            method="post"
            onSubmit={(event) => {
              event.preventDefault();
              changePassword(new FormData(event.currentTarget));
            }}
          >
            <PasswordField
              name="currentPassword"
              label={t('auth:currentPassword')}
              disabled={busy}
            />
            <PasswordField
              name="newPassword"
              label={t('auth:newPassword')}
              help={t('auth:passwordLength')}
              disabled={busy}
            />
            <PasswordField name="confirmation" label={t('auth:confirmation')} disabled={busy} />
            <p>{t('auth:signOutWarning')}</p>
            <div className="security-actions">
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setEditing(false);
                  setError(undefined);
                }}
              >
                {t('common:cancel')}
              </Button>
              <Button type="submit" disabled={busy}>
                {t('auth:changePassword')}
              </Button>
            </div>
          </form>
        )}
      </section>
      {error && <p role="alert">{t(error)}</p>}
      {security && !editing && (
        <PasskeySettings security={security} disabled={disabled} run={run} refresh={refresh} />
      )}
      {security && !editing && (
        <RememberDuration
          days={security.rememberDays}
          disabled={disabled}
          run={run}
          refresh={refresh}
          onSaved={(rememberDays) => setSecurity({ ...security, rememberDays })}
        />
      )}
      <section className="settings-section" aria-labelledby="devices-heading">
        <div className="security-heading">
          <h4 id="devices-heading">
            <MonitorSmartphone size={17} aria-hidden />
            {t('auth:devices')}
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('common:reload')}
              disabled={disabled}
              onClick={refresh}
            >
              <RefreshCw size={14} aria-hidden />
            </Button>
          </h4>
          {devices && devices.length > 1 && revoke('others')}
        </div>
        {loading && <p role="status">{t('common:loading_2')}</p>}
        {!devices && !loading && logout}
        {devices?.map((session) => {
          const current = session.id === security?.currentId;
          return (
            <div className="security-row" key={session.id}>
              <div>
                <strong>{session.device}</strong>
                {current && <span className="security-current">{t('auth:thisDevice')}</span>}
                <p>
                  {!current && (
                    <span>{t('auth:lastActive', { time: formatTime(session.lastSeenAt) })}</span>
                  )}
                  <span>{t('auth:expires', { time: formatTime(session.expiresAt) })}</span>
                </p>
              </div>
              {current ? logout : revoke({ id: session.id })}
            </div>
          );
        })}
      </section>
      {!editing && security && (
        <section className="settings-section">
          <Button variant="secondary" size="sm" disabled={disabled} onClick={onDisable}>
            {t('auth:disableLogin')}
          </Button>
        </section>
      )}
    </div>
  );
}
