import { useId } from 'react';
import { ChevronDown, MessageCircleQuestion } from 'lucide-react';
import type { TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { t } from '../i18n';
import { canOpen, label, memberName, type TeamBoardProps } from './board';
import { DecisionFields } from './DecisionBrief';
import { Source } from './TaskDecision';

export function BriefQuestion({
  team,
  task,
  onOpenSource,
  onAnswer,
  featured,
  path,
}: Pick<TeamBoardProps, 'team' | 'onOpenSource'> & {
  task: TeamTask;
  onAnswer: (task: TeamTask) => void;
  featured?: boolean;
  path?: string;
}) {
  const id = useId();
  const waiting = task.waiting!;
  const source = waiting.source ?? task.source;
  const owner = task.assigneeThreadId;
  const role = team.memberRoles?.find((r) => r.threadId === owner);
  const question = (
    <strong id={id} dir="auto">
      {waiting.reason}
    </strong>
  );
  const answer = (
    <Button size="sm" aria-haspopup="dialog" aria-describedby={id} onClick={() => onAnswer(task)}>
      {t('teamFollowups:answer')}
    </Button>
  );
  const details = (
    <>
      <summary className="brief-summary">
        <span>
          {!featured && question}
          <span className="brief-source">
            {canOpen(team, source) ? (
              <bdi>{memberName(team, source.threadId)}</bdi>
            ) : (
              label('sourceUnavailable')
            )}
            {' · '}
            <bdi>
              {path && path + ' › '}
              {task.title}
            </bdi>
          </span>
        </span>
        <span>
          {t('teams:briefDetails')} <ChevronDown size={15} aria-hidden />
        </span>
      </summary>
      <div className="tf-line brief-actions">
        {owner && (
          <span>
            {label('ownerSession')} · {memberName(team, owner)}
            {role &&
              team.members.some((m) => m.threadId === owner && m.available) &&
              ' · ' + role.role}
          </span>
        )}
        <div className="tb-links">
          <Source
            team={team}
            source={source}
            kind={waiting.source ? 'question' : undefined}
            onOpenSource={onOpenSource}
          />
        </div>
        {!featured && answer}
      </div>
      {waiting.brief && (
        <div className="tf-brief">
          <dl>
            <DecisionFields brief={waiting.brief} />
          </dl>
        </div>
      )}
    </>
  );
  if (!featured) return <details className="tf-root">{details}</details>;
  return (
    <div className="brief-question">
      <div className="brief-heading">
        <h3>
          <MessageCircleQuestion size={16} aria-hidden />
          {t('teamFollowups:questions')}
        </h3>
        {answer}
      </div>
      {question}
      <details>{details}</details>
    </div>
  );
}
