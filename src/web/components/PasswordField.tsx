import { useId, useState } from 'react';
import { CircleAlert, Eye, EyeOff } from 'lucide-react';
import { t } from '../i18n';
import { Button } from './ui/button';

export function PasswordField({
  name,
  label,
  disabled,
  help,
  error,
}: {
  name: 'password' | 'currentPassword' | 'newPassword' | 'confirmation';
  label: string;
  disabled: boolean;
  help?: string;
  error?: string;
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const Toggle = visible ? EyeOff : Eye;
  return (
    <div className="project-field password-field">
      <label htmlFor={id}>{label}</label>
      <div>
        <input
          id={id}
          name={name}
          type={visible ? 'text' : 'password'}
          autoComplete={
            name === 'newPassword' || name === 'confirmation' ? 'new-password' : 'current-password'
          }
          autoCapitalize="none"
          spellCheck={false}
          required
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || help ? id + '-help' : undefined}
        />
        <Button
          variant="ghost"
          size="icon"
          aria-label={t(visible ? 'auth:hidePassword' : 'auth:showPassword')}
          aria-controls={id}
          disabled={disabled}
          onClick={() => setVisible(!visible)}
        >
          <Toggle size={17} aria-hidden />
        </Button>
      </div>
      {(error || help) && (
        <small id={id + '-help'} role={error ? 'alert' : undefined}>
          {error && <CircleAlert size={14} aria-hidden />}
          {error ?? help}
        </small>
      )}
    </div>
  );
}
