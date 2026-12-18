import { ChevronRight } from 'lucide-react';
import type { TeamMemberRole } from '../../shared/teams';
import { t } from '../i18n';
import './member-role.css';

export function missingRole({ role, responsibility }: TeamMemberRole) {
  return !!responsibility?.trim() && !role.trim();
}

export function MemberRole({
  value,
  onChange,
}: {
  value: TeamMemberRole;
  onChange: (value: TeamMemberRole) => void;
}) {
  const invalid = missingRole(value);
  return (
    <details className="teams-duty">
      <summary>
        <ChevronRight size={14} aria-hidden />
        <span>{value.role.trim() || t('teamRoles:set')}</span>
        {value.responsibility?.trim() && <small>{value.responsibility}</small>}
      </summary>
      <label>
        {t('teamRoles:role')}
        <input
          maxLength={100}
          aria-invalid={invalid}
          value={value.role}
          onChange={(event) => onChange({ ...value, role: event.target.value })}
        />
      </label>
      <label>
        {t('teamRoles:responsibility')}
        <textarea
          rows={2}
          maxLength={2000}
          value={value.responsibility ?? ''}
          onChange={(event) => onChange({ ...value, responsibility: event.target.value })}
        />
      </label>
    </details>
  );
}
