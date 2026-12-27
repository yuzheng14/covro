import { useEffect, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, Send } from 'lucide-react';
import type { TeamDispatch, TeamTask } from '../../shared/teams';
import { Verification, responseLabel } from './Acceptance';
import { DecisionBrief } from './DecisionBrief';
import { Button } from '../components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { t } from '../i18n';
import { BoardDialog } from './BoardDialog';
import { label, memberName, type TeamBoardProps } from './board';
import { currentQuestion } from './followups';
import { unmetPrerequisites } from '../../shared/team-plan';

export type DecisionOutcome = 'saved' | 'checkDelivery' | TeamDispatch['status'];

export function DecisionDialog({
  team,
  task,
  onCommand,
  onClose,
  onRecorded,
}: Pick<TeamBoardProps, 'team' | 'onCommand'> & {
  task: TeamTask;
  onClose: () => void;
  onRecorded: (outcome: DecisionOutcome) => void;
}) {
  const question = currentQuestion(task)!;
  const [outcome, setOutcome] = useState(question.outcome);
  const [draft, setAnswer] = useState(question.outcome === 'passed' ? '' : question.answer);
  const answer = outcome === 'passed' ? 'passed' : draft;
  const [reason, setReason] = useState(question.reason);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const attempt = useRef<{ body: string; key: string }>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const tasks = new Map(team.tasks.map((t) => [t.id, t]));
  const current = tasks.get(task.id);
  const stale = current?.version !== task.version;
  const disabled =
    busy ||
    stale ||
    (!!question.acceptance && !outcome) ||
    !answer.trim() ||
    (outcome === question.outcome &&
      answer.trim() === question.answer &&
      reason.trim() === question.reason);
  const canSend =
    current &&
    team.members.some((m) => m.available && m.threadId === current.assigneeThreadId) &&
    !(current.unmetDependencies ?? unmetPrerequisites(tasks, current.dependencies ?? [])).length;
  const options = [...new Set(question.options)];
  function edit(value: string) {
    setAnswer(value);
    setFailed(false);
  }
  async function save(send: boolean) {
    if (disabled || (send && !canSend)) return;
    const change = {
      type: 'decideTask' as const,
      teamId: team.id,
      taskId: task.id,
      expectedVersion: task.version,
      answer: answer.trim(),
      ...(outcome && { outcome }),
      ...(reason.trim() && { reason: reason.trim() }),
    };
    const body = JSON.stringify(change);
    if (attempt.current?.body !== body) attempt.current = { body, key: crypto.randomUUID() };
    setFailed(false);
    setBusy(true);
    try {
      const receipt = await onCommand({ ...change, requestKey: attempt.current.key });
      if (!mounted.current) return;
      if (
        receipt.type !== 'decideTask' ||
        receipt.requestKey !== attempt.current.key ||
        receipt.taskId !== task.id ||
        receipt.teamId !== team.id ||
        !(receipt.version > task.version)
      ) {
        setFailed(true);
        return;
      }
      if (!send) return onRecorded('saved');
      // A lost answer receipt must not start a session. A lost delivery receipt
      // must not invite the user to save a second answer or submit a second message.
      try {
        const requestKey = crypto.randomUUID();
        const result = await onCommand({
          type: 'dispatchTask',
          teamId: team.id,
          taskId: task.id,
          expectedVersion: receipt.version,
          requestKey,
        });
        if (!mounted.current) return;
        const valid =
          result.type === 'dispatchTask' &&
          result.teamId === team.id &&
          result.taskId === task.id &&
          result.requestKey === requestKey &&
          result.dispatch?.assigneeThreadId === task.assigneeThreadId &&
          (result.dispatch.decisionVersion === undefined ||
            result.dispatch.decisionVersion === receipt.version);
        onRecorded(valid ? result.dispatch!.status : 'checkDelivery');
      } catch {
        onRecorded('checkDelivery');
      }
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <BoardDialog title={responseLabel(question)} onClose={onClose} busy={busy}>
      <div className="tf-decision">
        <fieldset disabled={busy || stale}>
          <div className="tf-prompt">
            <p>{task.title}</p>
            {question.brief ? (
              <DecisionBrief question={question.text} brief={question.brief} />
            ) : (
              <strong>{question.text}</strong>
            )}
          </div>
          {options.length > 0 && (
            <Select
              value={options.includes(answer) ? answer : ''}
              onValueChange={edit}
              disabled={busy || stale}
            >
              <SelectTrigger aria-label={t('teamFollowups:options')}>
                <SelectValue placeholder={t('teamFollowups:options')} />
              </SelectTrigger>
              <SelectContent align="start">
                {options.map((option) => (
                  <SelectItem key={option} value={option}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {question.acceptance ? (
            <>
              <Verification value={question.acceptance} />
              <div className="tf-verdict">
                {(['passed', 'issue'] as const).map((value) => (
                  <Button
                    key={value}
                    type="button"
                    variant="ghost"
                    data-outcome={value}
                    aria-pressed={outcome === value}
                    onClick={() => {
                      setOutcome(value);
                      setFailed(false);
                    }}
                  >
                    {value === 'passed' ? (
                      <CircleCheck size={17} aria-hidden />
                    ) : (
                      <CircleAlert size={17} aria-hidden />
                    )}
                    {t('teamFollowups:' + value)}
                  </Button>
                ))}
              </div>
              {outcome === 'issue' && (
                <label>
                  {t('teamFollowups:describe')}
                  <textarea
                    required
                    rows={3}
                    maxLength={2000}
                    value={draft}
                    onChange={(event) => edit(event.target.value)}
                  />
                </label>
              )}
            </>
          ) : (
            <>
              <label>
                {t('teamFollowups:answer')}
                <textarea
                  required
                  rows={3}
                  maxLength={2000}
                  value={answer}
                  onChange={(event) => edit(event.target.value)}
                />
              </label>
              <label>
                {t('teamFollowups:reason')}
                <textarea
                  rows={2}
                  maxLength={2000}
                  value={reason}
                  onChange={(event) => {
                    setReason(event.target.value);
                    setFailed(false);
                  }}
                />
              </label>
            </>
          )}
          {task.deferredUntil && <p>{t('teamFollowups:endsDeferral')}</p>}
          {stale || failed ? (
            <div role="alert">{label(stale ? 'stale' : 'failed')}</div>
          ) : (
            <p>
              {canSend
                ? t('teamFollowups:target', { name: memberName(team, task.assigneeThreadId) })
                : t('teamFollowups:blocked')}
            </p>
          )}
        </fieldset>
        <div className="tb-actions">
          <Button
            variant={canSend ? 'secondary' : 'default'}
            disabled={disabled}
            onClick={() => void save(false)}
          >
            {t('teamFollowups:record')}
          </Button>
          <Button
            variant={canSend ? 'default' : 'secondary'}
            disabled={disabled || !canSend}
            onClick={() => void save(true)}
          >
            <Send size={15} aria-hidden /> {t('teamFollowups:send')}
          </Button>
        </div>
      </div>
    </BoardDialog>
  );
}
