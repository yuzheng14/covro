import { ChevronRight } from 'lucide-react';
import type { TeamMemberRole } from '../../shared/teams';
import { t } from '../i18n';
import './member-role.css';

export function missingRole({ role, responsibility }: TeamMemberRole) {
  return !!responsibility?.trim() && !role.trim();
}

export function MemberRole({
  value,
  previous,
  onChange,
}: {
  value: TeamMemberRole;
  previous?: TeamMemberRole;
  onChange: (value: TeamMemberRole) => void;
}) {
  const invalid = missingRole(value);
  const changed =
    (previous?.role ?? '') !== value.role.trim() ||
    (previous?.responsibility ?? '') !== (value.responsibility?.trim() ?? '');
  function description(entry?: TeamMemberRole) {
    return [entry?.role.trim() || t('instructions:noRole'), entry?.responsibility?.trim()]
      .filter(Boolean)
      .join(' · ');
  }
  return (
    <details className="teams-duty">
      <summary>
        <ChevronRight size={14} aria-hidden />
        <span>{value.role.trim() || t('teamRoles:set')}</span>
        {value.responsibility?.trim() && <small>{value.responsibility}</small>}
      </summary>
      <label className="ui-field">
        {t('teamRoles:role')}
        <input
          className="ui-input"
          maxLength={100}
          aria-invalid={invalid}
          value={value.role}
          onChange={(event) => onChange({ ...value, role: event.target.value })}
        />
      </label>
      <label className="ui-field">
        {t('teamRoles:responsibility')}
        <textarea
          className="ui-input"
          rows={2}
          maxLength={2000}
          value={value.responsibility ?? ''}
          onChange={(event) => onChange({ ...value, responsibility: event.target.value })}
        />
      </label>
      {changed && !invalid && (
        <dl className="ui-card teams-role-changes">
          <dt>{t('instructions:before')}</dt>
          <dd>{description(previous)}</dd>
          <dt>{t('instructions:after')}</dt>
          <dd>{description(value)}</dd>
        </dl>
      )}
    </details>
  );
}
