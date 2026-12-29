import { useId } from 'react';
import { ChevronDown, ClipboardCheck, MessageCircleQuestion } from 'lucide-react';
import type { TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { t } from '../i18n';
import { canOpen, label, memberName, type TeamBoardProps } from './board';
import { Verification, responseLabel } from './Acceptance';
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
  const Icon = waiting.acceptance ? ClipboardCheck : MessageCircleQuestion;
  const kind = (
    <span className="brief-kind" data-type={waiting.acceptance ? 'acceptance' : 'decision'}>
      <Icon size={15} aria-hidden />
      {t(waiting.acceptance ? 'teamFollowups:acceptance' : 'teamFollowups:decision')}
    </span>
  );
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
      {responseLabel(waiting)}
    </Button>
  );
  const details = (
    <>
      <summary className="brief-summary">
        <span className="brief-copy">
          {!featured && (
            <>
              {kind}
              {question}
            </>
          )}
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
        <span className="brief-toggle">
          <span className="sr-only">{t('teams:briefDetails')}</span>
          <ChevronDown size={17} aria-hidden />
        </span>
      </summary>
      {!featured && <Verification value={waiting.acceptance} />}
      {waiting.brief && (
        <div className="tf-brief">
          <dl>
            <DecisionFields brief={waiting.brief} />
          </dl>
        </div>
      )}
      <div className="tf-line brief-actions">
        {owner && (owner !== source?.threadId || role) && (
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
    </>
  );
  if (!featured) return <details className="tf-root brief-request">{details}</details>;
  return (
    <div className="brief-question">
      <div className="brief-heading">
        <h3>{kind}</h3>
        {answer}
      </div>
      {question}
      <Verification value={waiting.acceptance} />
      <details>{details}</details>
    </div>
  );
}
