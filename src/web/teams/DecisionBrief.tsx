import type { TeamDecision } from '../../shared/teams';
import { TaskSection } from './TaskSection';
import { t } from '../i18n';

export function DecisionBrief({
  brief,
  question,
  inTask,
}: {
  brief: NonNullable<TeamDecision['brief']>;
  question: string;
  inTask?: boolean;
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
      {inTask ? (
        <TaskSection className="td-original" title={t('teamFollowups:original')}>
          <p>{question}</p>
        </TaskSection>
      ) : (
        <details>
          <summary>{t('teamFollowups:original')}</summary>
          <p>{question}</p>
        </details>
      )}
    </div>
  );
}
