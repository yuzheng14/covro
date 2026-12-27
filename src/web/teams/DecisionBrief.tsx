import type { TeamDecision } from '../../shared/teams';
import { TaskSection } from './TaskSection';
import { t } from '../i18n';

export function DecisionBrief({
  brief,
  question,
  inTask,
  questionVisible,
}: {
  brief: NonNullable<TeamDecision['brief']>;
  question: string;
  inTask?: boolean;
  questionVisible?: boolean;
}) {
  return (
    <div className="tf-brief">
      <dl>
        <DecisionFields brief={brief} />
      </dl>
      {questionVisible ? null : inTask ? (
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

export function DecisionFields({ brief }: { brief: NonNullable<TeamDecision['brief']> }) {
  return (['context', 'impact', 'recommendation'] as const).map((key) => (
    <div key={key}>
      <dt>{t('teamFollowups:' + key)}</dt>
      <dd>{brief[key]}</dd>
    </div>
  ));
}
