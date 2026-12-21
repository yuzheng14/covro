import type { TeamDecision } from '../../shared/teams';
import { t } from '../i18n';

export function DecisionBrief({
  brief,
  question,
}: {
  brief: NonNullable<TeamDecision['brief']>;
  question: string;
}) {
  return (
    <div className="tf-brief">
      <dl>
        {(['context', 'impact', 'recommendation'] as const).map((key) => (
          <div key={key}>
            <dt>{t('teamFollowups:' + key)}</dt>
            <dd>{brief[key]}</dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>{t('teamFollowups:original')}</summary>
        <p>{question}</p>
      </details>
    </div>
  );
}
