import { useEffect, useId, useState, type ReactNode } from 'react';
import { ListChecks, MessageCircleQuestion } from 'lucide-react';
import type { TeamTask } from '../../shared/teams';
import { DecisionBrief } from './DecisionBrief';
import { Button } from '../components/ui/button';
import { formatDate, formatNumber, t } from '../i18n';
import { label, memberName, type TeamBoardProps } from './board';
import { FollowupDialog } from './FollowupDialog';
import { DecisionDialog, type DecisionOutcome } from './DecisionDialog';
import { currentQuestion, byRoot, followups, reviewDate, type Followup } from './followups';
import { History, Source, DecisionNotice } from './TaskDecision';
import './team-board.css';
import './team-followups.css';
export { TaskDecision } from './TaskDecision';

const groups = ['questions', 'checks', 'ready', 'deferred', 'history'] as const;
const decisionGroups = ['questions', 'pendingChanges'] as const;
type Group = (typeof groups)[number] | 'pendingChanges';

type BoardContent = (
  data: ReturnType<typeof followups>,
  answer: (task: TeamTask) => void,
) => ReactNode;

export function TeamFollowups(props: TeamBoardProps & { children: BoardContent }) {
  return <Followups key={props.team.id} {...props} />;
}

export function TeamDecisions(props: TeamBoardProps) {
  return (
    <div className="team-board tf-embedded">
      <div className="tb-highlights">
        <Followups key={props.team.id} {...props} embedded />
      </div>
    </div>
  );
}

function Followups({
  team,
  onCommand,
  onOpenSource,
  onLocateTask,
  embedded,
  children,
}: TeamBoardProps & { embedded?: boolean; children?: BoardContent }) {
  const id = useId();
  const [group, setGroup] = useState<Group>();
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<TeamTask>();
  const [answering, setAnswering] = useState<TeamTask>();
  const [notice, setNotice] = useState<{ taskId: string; outcome: DecisionOutcome }>();
  const [now, setNow] = useState(() => Date.now());
  const data = followups(team, now);
  const urgent = data.checks.filter((row) => row.review || row.due).length;
  const rows = group === 'checks' && all ? data.active : group ? data[group] : [];

  const roots = byRoot(team.tasks, rows);
  const first = data.questions[0]?.task;
  const fullBrief = embedded && first?.waiting?.brief;
  // A recall can arrive while the answer dialog is still open.
  const routed =
    answering &&
    data.active.some(
      (r) => r.task.id === answering.id && (r.pending || r.task.waiting?.kind === 'user'),
    );
  useEffect(() => {
    if (answering && !routed) setAnswering(undefined);
  }, [answering, routed]);

  // A date can pass while the board is open without any snapshot change.
  const hasDeferred = data.rows.some((row) => row.deferred);
  useEffect(() => {
    if (!hasDeferred) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [hasDeferred]);

  function renderEntry({ row, path }: { row: Followup; path: string }) {
    const question =
      row.pending || (!row.internal && row.task.waiting?.kind === 'user')
        ? currentQuestion(row.task)
        : undefined;
    const { task, active, missing } = row;
    const source = (!row.internal && task.waiting?.source) || task.source;
    const role = team.memberRoles?.find((r) => r.threadId === task.assigneeThreadId);
    return (
      <article key={task.id}>
        {path && <div className="tf-path">{path}</div>}
        <div className="tf-line">
          <strong>{task.title}</strong>
          {task.assigneeThreadId && (
            <span>
              {memberName(team, task.assigneeThreadId)}
              {role && row.ownerAvailable && ' · ' + role.role}
            </span>
          )}
        </div>
        {!embedded && <Reasons row={row} />}
        {!row.internal &&
          task.waiting &&
          (task.waiting.brief ? (
            <DecisionBrief brief={task.waiting.brief} question={task.waiting.reason} />
          ) : (
            <p>
              {task.waiting.target && task.waiting.target + ' · '}
              {task.waiting.reason}
            </p>
          ))}
        {(group === 'history' || row.pending) && row.decisions.length ? (
          <History team={team} task={task} decisions={row.decisions} onOpenSource={onOpenSource} />
        ) : null}
        {!embedded &&
          missing.map((edge) => {
            const dependency = data.tasks.get(edge.taskId);
            return (
              <div key={edge.taskId + ':' + edge.milestone} className="tb-links">
                <span>
                  {t('teamFollowups:' + edge.milestone)} · {dependency?.title ?? edge.taskId}
                </span>
                <Source
                  team={team}
                  kind="dependency"
                  source={dependency?.source}
                  onOpenSource={onOpenSource}
                />
              </div>
            );
          })}
        <div className="tb-links">
          {(!embedded || !row.pending) && (
            <Source
              team={team}
              kind={!row.internal && task.waiting?.source ? 'question' : undefined}
              source={source}
              onOpenSource={onOpenSource}
            />
          )}
          {onLocateTask && (
            <button
              type="button"
              onClick={() => {
                setGroup(undefined);
                onLocateTask(task.id);
              }}
            >
              {t('teamFollowups:locate')}
            </button>
          )}
          <div className="tf-actions">
            {/* The leader inbox accepts decisions but cannot update a task. */}
            {!embedded && active && (
              <Button size="sm" variant="secondary" onClick={() => setEditing(task)}>
                {t(row.deferred ? 'teamFollowups:manage' : 'teamFollowups:defer')}
              </Button>
            )}
            {question && (
              <Button variant="secondary" size="sm" onClick={() => setAnswering(task)}>
                {t(question.answer ? 'teamFollowups:change' : 'teamFollowups:answer')}
              </Button>
            )}
          </div>
        </div>
      </article>
    );
  }

  if (!team.tasks.length) return children?.(data, setAnswering) ?? null;
  if (embedded && !first && !data.pendingChanges.length && !notice && !answering) return null;
  return (
    <>
      {children?.(data, setAnswering)}
      {embedded && first && (
        <section className="tb-questions tf-question">
          <h3>
            <MessageCircleQuestion size={16} aria-hidden />
            {t('teamFollowups:questions')}
            <Button size="sm" variant="secondary" onClick={() => setAnswering(first)}>
              {t('teamFollowups:answer')}
            </Button>
          </h3>
          {fullBrief && (
            <>
              <strong>{first.title}</strong>
              <DecisionBrief brief={fullBrief} question={first.waiting!.reason} />
            </>
          )}
          <Source
            team={team}
            source={first.waiting?.source ?? first.source}
            kind={first.waiting?.source ? 'question' : undefined}
            onOpenSource={onOpenSource}
            preview={fullBrief ? undefined : first}
          />
        </section>
      )}
      <div className="tf">
        <div className="tf-filters">
          {(embedded ? decisionGroups : groups).map((key) => {
            const count = data[key].length;
            if (key === 'questions' && count <= 1 && key !== group) return null;
            if (!count && key !== 'checks' && key !== group) return null;
            return (
              <Button
                key={key}
                variant="ghost"
                size="sm"
                aria-expanded={group === key}
                aria-controls={id}
                onClick={() => {
                  setGroup(group === key ? undefined : key);
                  setAll(false);
                  setNotice(undefined);
                }}
              >
                {key === 'checks' && <ListChecks size={16} aria-hidden />}
                {t('teamFollowups:' + key)} {count > 0 && <span>{formatNumber(count)}</span>}
              </Button>
            );
          })}
          {!embedded && urgent > 0 && (
            <span role="status" className="tf-warning">
              {t('teamFollowups:attention', { n: urgent })}
            </span>
          )}
        </div>
        {notice &&
          data.tasks.has(notice.taskId) &&
          (!embedded || data.pendingChanges.some((r) => r.task.id === notice.taskId)) && (
            <DecisionNotice title={data.tasks.get(notice.taskId)!.title} outcome={notice.outcome} />
          )}
        <div id={id} hidden={!group}>
          {group === 'checks' && (
            <Button variant="ghost" size="sm" aria-pressed={all} onClick={() => setAll(!all)}>
              {t(all ? 'teamFollowups:checks' : 'teamFollowups:active')}
            </Button>
          )}
          {group && !rows.length && <p role="status">{t('teamFollowups:none')}</p>}
          {roots.map(({ root, entries }) => {
            const items = entries.map(renderEntry);
            if (roots.length === 1) return items;
            return (
              <details className="tf-root" key={root.id}>
                <summary>
                  {root.title} · {formatNumber(entries.length)}
                </summary>
                {items}
              </details>
            );
          })}
        </div>
        {answering && routed && (
          <DecisionDialog
            team={team}
            task={answering}
            onCommand={onCommand}
            onClose={() => setAnswering(undefined)}
            onRecorded={(outcome) => {
              setNotice({ taskId: answering.id, outcome });
              setGroup(undefined);
              setAnswering(undefined);
            }}
          />
        )}
        {editing && (
          <FollowupDialog
            team={team}
            task={editing}
            onCommand={onCommand}
            onClose={() => setEditing(undefined)}
          />
        )}
      </div>
    </>
  );
}

function Reasons({ row }: { row: Followup }) {
  const { task, review, active, deferred, due } = row;
  const wait = row.internal ? null : task.waiting;
  return (
    <>
      <div className="tf-line">
        <span>{label(wait?.kind ?? task.status)}</span>
        {task.status === 'assigned' && !task.dispatch && (
          <span>{t('teamFollowups:registered')}</span>
        )}
        {task.dispatch && !task.dispatch.accepted && (
          <span>{t('teamFollowups:' + task.dispatch.status)}</span>
        )}
        {row.missingResult && <span>{t('teamFollowups:missingResult')}</span>}
        {row.pending && <span>{t('teamFollowups:pickup')}</span>}
        {!!task.openChildCount && (
          <span>{t('teamFollowups:children', { n: task.openChildCount })}</span>
        )}
        {active && !task.waiting && (
          <span>
            {task.nextStep.trim()
              ? label('nextStep', { step: task.nextStep })
              : t('teamFollowups:missingNext')}
          </span>
        )}
      </div>
      {review && <p className="tf-warning">{t('teamFollowups:review')}</p>}
      {deferred && task.deferredUntil && (
        <p className={due ? 'tf-warning' : undefined}>
          {t(due ? 'teamFollowups:due' : 'teamFollowups:until', {
            date: formatDate(reviewDate(task.deferredUntil), {
              dateStyle: 'medium',
              timeStyle: task.deferredUntil.length > 10 ? 'short' : undefined,
            }),
          })}
        </p>
      )}
    </>
  );
}
