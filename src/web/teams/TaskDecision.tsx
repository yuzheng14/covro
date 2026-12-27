import { useRef, useState } from 'react';
import {
  ArrowUpRight,
  ChevronDown,
  CircleCheck,
  Clock3,
  MessageCircleQuestion,
} from 'lucide-react';
import {
  isUserWaiting,
  type Team,
  type TeamDecision,
  type TeamSource,
  type TeamTask,
} from '../../shared/teams';
import { Verification, VerificationFields, responseLabel, responseText } from './Acceptance';
import { BoardDialog } from './BoardDialog';
import { TaskSection } from './TaskSection';
import { DecisionBrief } from './DecisionBrief';
import { Button } from '../components/ui/button';
import { t, formatList } from '../i18n';
import { canOpen, label, memberName, type TeamBoardProps } from './board';
import { currentQuestion } from './followups';
import { DecisionDialog, type DecisionOutcome } from './DecisionDialog';

export function DecisionNotice({ title, outcome }: { title: string; outcome: DecisionOutcome }) {
  return (
    <p
      role="status"
      className={
        ['checkDelivery', 'failed', 'unknown'].includes(outcome) ? 'tf-warning' : undefined
      }
    >
      {title} ·{' '}
      {outcome === 'saved' || outcome === 'checkDelivery' ? (
        t('teamFollowups:' + outcome)
      ) : (
        <>
          {t('teamFollowups:recorded')} · {t('teamFollowups:' + outcome)}
        </>
      )}
    </p>
  );
}

export function Source({
  team,
  source,
  kind,
  preview,
  hideTitle,
  onOpenSource,
}: {
  team: Team;
  source?: TeamSource;
  kind?: 'dependency' | 'question';
  preview?: TeamTask;
  hideTitle?: boolean;
  onOpenSource: TeamBoardProps['onOpenSource'];
}) {
  const available = source && canOpen(team, source);
  let text = label('source');
  if (!available) text = label('sourceUnavailable');
  else if (kind === 'dependency') text = t('teamFollowups:upstream');
  else if (kind === 'question' && source.itemId) text = label('question');
  else if (kind === 'question' && source.turnId) text = label('reportedTurn');
  return (
    <button type="button" disabled={!available} onClick={() => source && onOpenSource(source)}>
      {preview && (
        <>
          <strong>{preview.waiting?.reason}</strong>
          {preview.waiting?.brief && <small>{preview.waiting.brief.recommendation}</small>}
        </>
      )}
      <span>
        {preview && !hideTitle && preview.title + ' · '}
        {text} {available && <ArrowUpRight size={14} aria-hidden />}
      </span>
    </button>
  );
}

export function FeedbackHandler({
  team,
  task,
  decision,
}: {
  team: Team;
  task: TeamTask;
  decision: TeamDecision;
}) {
  const owner = decision.handlerThreadId;
  if (!owner) return null;
  const pending =
    task.decisionPending &&
    owner === task.assigneeThreadId &&
    task.decisions?.at(-1)?.version === decision.version;
  const name = memberName(team, owner);
  const Icon = decision.acceptedVersion ? CircleCheck : Clock3;
  return (
    <p className="tf-handler" data-accepted={decision.acceptedVersion || undefined}>
      <Icon size={15} aria-hidden />
      {decision.acceptedVersion
        ? t('teamFollowups:pickedUp', { name })
        : t(pending ? 'teamFollowups:awaitingHandler' : 'teamFollowups:unsigned', { name })}
    </p>
  );
}

export function History({
  team,
  task,
  decisions,
  inTask,
  onOpenSource,
}: Pick<TeamBoardProps, 'team' | 'onOpenSource'> & {
  task: TeamTask;
  decisions: TeamDecision[];
  inTask?: boolean;
}) {
  const [latest, ...previous] = decisions.toReversed();
  function record(decision: TeamDecision) {
    const receipt = !!decision.handlerThreadId || !!decision.requestVersion;
    const details = (
      <div>
        <span>
          {decision.requestVersion
            ? t('teamFollowups:responseVersions', {
                request: decision.requestVersion,
                answer: decision.version,
              })
            : 'v' + decision.version}
          {!decision.brief && (!receipt || decision.acceptance) && ' · ' + decision.question}
        </span>
        {decision.brief && (
          <DecisionBrief inTask={inTask} brief={decision.brief} question={decision.question} />
        )}
        <Verification value={decision.acceptance} />
        {decision.options?.length ? (
          <p>{t('teamFollowups:choices', { options: formatList(decision.options) })}</p>
        ) : null}
        {decision.acceptedVersion && decision.handlerThreadId && (
          <span>
            {t('teamFollowups:signedBy', {
              name: memberName(team, decision.handlerThreadId),
              version: decision.acceptedVersion,
            })}
          </span>
        )}
        {decision.reason && <p>{t('teamFollowups:because', { reason: decision.reason })}</p>}
        <div className="tb-links">
          <Source
            team={team}
            source={decision.source ?? task.source}
            kind={decision.source ? 'question' : undefined}
            onOpenSource={onOpenSource}
          />
        </div>
      </div>
    );
    return (
      <div className={receipt ? 'tf-record tf-receipt' : 'tf-record'} key={decision.version}>
        {!receipt && details}
        {receipt && !decision.acceptance && <span>{decision.question}</span>}
        <p>
          {decision.answeredBy && (
            <b>
              {decision.answeredBy.kind === 'user'
                ? t('teamFollowups:byUser')
                : t('teamFollowups:byLeader', {
                    name: memberName(team, decision.answeredBy.threadId),
                  })}{' '}
              ·{' '}
            </b>
          )}
          {responseText(decision)}
        </p>
        <FeedbackHandler team={team} task={task} decision={decision} />
        {receipt && (
          <details>
            <summary>
              {t('teams:briefDetails')}
              <ChevronDown size={14} aria-hidden />
            </summary>
            {details}
          </details>
        )}
      </div>
    );
  }
  return (
    <>
      {record(latest!)}
      {previous.length > 0 &&
        (inTask ? (
          <TaskSection className="td-past" title={t('teamFollowups:past', { n: previous.length })}>
            {previous.map(record)}
          </TaskSection>
        ) : (
          <details>
            <summary>{t('teamFollowups:past', { n: previous.length })}</summary>
            {previous.map(record)}
          </details>
        ))}
    </>
  );
}

// Internal and legacy questions are intentionally available only in task details.
export function TaskDecision({
  team,
  task,
  onCommand,
  onOpenSource,
  onOutcome,
}: TeamBoardProps & { task: TeamTask; onOutcome: (outcome?: DecisionOutcome) => void }) {
  const [editing, setEditing] = useState<TeamTask>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<number>();
  const [review, setReview] = useState<{ version: number; steps: string; expected: string }>();
  const attempt = useRef<{ body: string; key: string }>(undefined);
  const waiting = task.waiting?.kind === 'user' ? task.waiting : null;
  const visible = isUserWaiting(waiting);
  const question = currentQuestion(task);
  if (!waiting && !task.decisions?.length && !editing) return null;
  async function route() {
    if (busy || !waiting) return;
    if (review && review.version !== task.version) return;
    const body = JSON.stringify([task.version, review]);
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    setBusy(true);
    setFailed(undefined);
    onOutcome();
    try {
      await onCommand({
        type: 'setWaitingAudience',
        teamId: team.id,
        taskId: task.id,
        expectedVersion: task.version,
        audience: visible ? 'leader' : 'user',
        ...(review && {
          requestType: 'acceptance',
          acceptance: { steps: review.steps.trim(), expected: review.expected.trim() },
        }),
        requestKey: attempt.current.key,
      });
      setReview(undefined);
    } catch {
      setFailed(task.version);
    } finally {
      setBusy(false);
    }
  }
  const context = waiting && (
    <>
      {waiting.brief && (
        <DecisionBrief inTask brief={waiting.brief} question={waiting.reason} questionVisible />
      )}
      <div className="tb-links">
        <Source
          team={team}
          source={waiting.source ?? task.source}
          kind={waiting.source ? 'question' : undefined}
          onOpenSource={onOpenSource}
        />
        <Button
          className="td-route"
          disabled={busy}
          variant="ghost"
          size="sm"
          onClick={() => void route()}
        >
          {t(visible ? 'teamFollowups:recall' : 'teamFollowups:route')}
        </Button>
        {!visible && (
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => setReview({ version: task.version, steps: '', expected: '' })}
          >
            {t('teamFollowups:routeAcceptance')}
          </Button>
        )}
      </div>
    </>
  );
  const history = !!task.decisions?.length && (
    <History
      team={team}
      task={task}
      inTask
      decisions={task.decisions}
      onOpenSource={onOpenSource}
    />
  );
  return (
    <section className={visible ? 'tf-task-decision td-action' : 'tf-task-decision'}>
      <h3>
        {visible && <MessageCircleQuestion size={16} aria-hidden />}
        {waiting
          ? t(
              !visible
                ? 'teamFollowups:internal'
                : waiting.acceptance
                  ? 'teamFollowups:acceptance'
                  : 'teamFollowups:decision',
            )
          : t(
              task.decisions?.at(-1)?.acceptance
                ? 'teamFollowups:feedbackHistory'
                : task.decisionPending
                  ? 'teamFollowups:pickup'
                  : 'teamFollowups:history',
            )}
      </h3>
      {waiting && <p className="td-question">{waiting.reason}</p>}
      {visible && <Verification value={waiting?.acceptance} />}
      {!visible && context}
      {!waiting && history}
      <div className="td-response">
        {visible && (
          <TaskSection
            className="td-background"
            title={waiting?.acceptance ? t('teams:briefDetails') : label('decisionDetails')}
          >
            {context}
          </TaskSection>
        )}
        {question && (
          <Button className="td-answer" disabled={busy} size="sm" onClick={() => setEditing(task)}>
            {responseLabel(question)}
          </Button>
        )}
      </div>
      {review && (
        <BoardDialog
          title={t('teamFollowups:routeAcceptance')}
          onClose={() => setReview(undefined)}
          busy={busy}
        >
          <form
            className="tf-decision"
            onSubmit={(event) => {
              event.preventDefault();
              void route();
            }}
          >
            <fieldset disabled={busy || task.version !== review.version}>
              <strong>{waiting?.reason}</strong>
              <VerificationFields
                value={{ steps: review.steps, expected: review.expected }}
                onChange={(value) => setReview({ ...review, ...value })}
              />
              {(failed === task.version || task.version !== review.version) && (
                <p role="alert">{label(task.version !== review.version ? 'stale' : 'failed')}</p>
              )}
            </fieldset>
            <div className="tb-actions">
              <Button
                type="submit"
                disabled={
                  busy ||
                  task.version !== review.version ||
                  !review.steps.trim() ||
                  !review.expected.trim()
                }
              >
                {t('teamFollowups:routeAcceptance')}
              </Button>
            </div>
          </form>
        </BoardDialog>
      )}
      {!review && failed === task.version && <p role="alert">{label('failed')}</p>}
      {waiting && history && (
        <TaskSection className="td-past" title={t('teamFollowups:history')}>
          {history}
        </TaskSection>
      )}
      {editing && (
        <DecisionDialog
          team={team}
          task={editing}
          onCommand={onCommand}
          onClose={() => setEditing(undefined)}
          onRecorded={(value) => {
            setEditing(undefined);
            onOutcome(value);
          }}
        />
      )}
    </section>
  );
}
