import { useState } from 'react';
import { Clock3 } from 'lucide-react';
import {
  defaultRememberDays,
  maxRememberDays,
  validRememberDays,
} from '../../shared/remember-days';
import { t } from '../i18n';
import { authPost, loginError } from '../lib/login';
import { Button } from './ui/button';

export function RememberDuration({
  days,
  disabled,
  run,
  refresh,
  onSaved,
}: {
  days: number;
  disabled: boolean;
  run: (action: () => Promise<void>) => Promise<void>;
  refresh: () => void;
  onSaved: (days: number) => void;
}) {
  const [draft, setDraft] = useState<{ value: string; previous: number }>();
  const [error, setError] = useState<string>();
  const value = draft?.value ?? String(days);
  const next = Number(value);
  const valid = /^\d+$/.test(value) && validRememberDays(next);
  const stale = error === 'auth:durationChanged' || (draft && draft.previous !== days);
  const update = (text: string) => {
    setDraft(text === String(days) ? undefined : { value: text, previous: days });
    setError(undefined);
  };

  return (
    <section className="settings-section" aria-labelledby="duration-heading">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (disabled || !valid || !draft || stale) return;
          void run(async () => {
            try {
              await authPost('remember-days', { days: next, previous: draft.previous });
              onSaved(next);
              setDraft(undefined);
              setError(undefined);
            } catch (failure) {
              setError(loginError(failure));
            }
          });
        }}
      >
        <div className="security-heading">
          <h4 id="duration-heading">
            <Clock3 size={17} aria-hidden />
            <label htmlFor="remember-days">{t('auth:duration')}</label>
          </h4>
          <div className="security-duration">
            <input
              id="remember-days"
              inputMode="numeric"
              autoComplete="off"
              value={value}
              disabled={disabled || !!stale}
              aria-invalid={!valid}
              aria-describedby="duration-hint"
              onChange={(event) => update(event.target.value)}
            />
            {t('auth:days', { count: valid ? next : 0 })}
          </div>
        </div>
        <p id="duration-hint" role={valid && !error && !stale ? undefined : 'alert'}>
          {stale
            ? t('auth:durationConflict')
            : !valid
              ? t('auth:durationRange', { max: maxRememberDays })
              : t(error ?? 'auth:durationHint')}
        </p>
        {(draft || days !== defaultRememberDays) && (
          <div className="security-actions duration-actions">
            {stale ? (
              <Button
                size="sm"
                variant="secondary"
                disabled={disabled}
                onClick={() => {
                  setDraft(undefined);
                  setError(undefined);
                  refresh();
                }}
              >
                {t('common:reload')}
              </Button>
            ) : draft ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={disabled}
                  onClick={() => update(String(days))}
                >
                  {t('common:cancel')}
                </Button>
                <Button type="submit" size="sm" disabled={!valid || disabled}>
                  {t('auth:saveDuration')}
                </Button>
              </>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                onClick={() => update(String(defaultRememberDays))}
              >
                {t('auth:durationDefault', { days: defaultRememberDays })}
              </Button>
            )}
          </div>
        )}
      </form>
    </section>
  );
}
