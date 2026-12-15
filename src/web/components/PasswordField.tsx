import { useId, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { t } from '../i18n';
import { Button } from './ui/button';

export function PasswordField({
  name,
  label,
  disabled,
  help,
}: {
  name: 'password' | 'currentPassword' | 'newPassword' | 'confirmation';
  label: string;
  disabled: boolean;
  help?: string;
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
          aria-describedby={help ? id + '-help' : undefined}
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
      {help && <small id={id + '-help'}>{help}</small>}
    </div>
  );
}
