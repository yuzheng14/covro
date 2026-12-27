import type { TeamAcceptance, TeamDecision } from '../../shared/teams';
import { ListChecks, Target } from 'lucide-react';
import { t } from '../i18n';

const fields = ['steps', 'expected'] as const;

export function Verification({ value }: { value: TeamAcceptance }) {
  if (!value) return null;
  return (
    <div className="tf-brief tf-verification">
      <dl>
        {fields.map((key) => (
          <div key={key}>
            <dt>
              {key === 'steps' ? (
                <ListChecks size={16} aria-hidden />
              ) : (
                <Target size={16} aria-hidden />
              )}
              {t('teamFollowups:' + key)}
            </dt>
            <dd>{value[key]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function VerificationFields({
  value,
  onChange,
}: {
  value: NonNullable<TeamAcceptance>;
  onChange: (value: NonNullable<TeamAcceptance>) => void;
}) {
  return fields.map((key) => (
    <label key={key}>
      {t('teamFollowups:' + key)}
      <textarea
        rows={3}
        required
        maxLength={2000}
        value={value[key]}
        onChange={(event) => onChange({ ...value, [key]: event.target.value })}
      />
    </label>
  ));
}

export function responseLabel(question: { acceptance?: TeamAcceptance; answer?: string }) {
  if (question.acceptance)
    return t(question.answer ? 'teamFollowups:changeFeedback' : 'teamFollowups:feedback');
  return t(question.answer ? 'teamFollowups:change' : 'teamFollowups:answer');
}

export function responseText({ outcome, answer }: TeamDecision) {
  if (outcome === 'passed') return t('teamFollowups:passed');
  if (outcome === 'issue') return t('teamFollowups:issue') + ' · ' + answer;
  return answer;
}
