import { useId, useState } from 'react';
import { t } from '../i18n';
import './session-notifications.css';

export function SessionNotifications({
  muted,
  disabled,
  onChange,
}: {
  muted: boolean;
  disabled: boolean;
  onChange: (enabled: boolean) => Promise<void>;
}) {
  const name = useId();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const save = async (enabled: boolean) => {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      await onChange(enabled);
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <fieldset
      className="session-notifications"
      data-compact-action=""
      disabled={disabled || saving}
      aria-busy={saving}
    >
      <legend>{t('notifications:session_notifications')}</legend>
      <label>
        <input type="radio" name={name} checked={!muted} onChange={() => void save(true)} />
        {t('notifications:normal_notifications')}
      </label>
      <label>
        <input type="radio" name={name} checked={muted} onChange={() => void save(false)} />
        {t('notifications:agent_only')}
      </label>
      {failed && <p role="alert">{t('notifications:session_save_failed')}</p>}
    </fieldset>
  );
}
