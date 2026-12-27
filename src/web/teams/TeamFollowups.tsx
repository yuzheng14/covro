import { PageEnd, usePage } from './pages';
import type { TeamCounts } from '../../shared/team-pages';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { ChevronDown, ListChecks } from 'lucide-react';
import type { TeamTask } from '../../shared/teams';
import { responseLabel } from './Acceptance';
import { BriefQuestion } from './BriefQuestion';
import { DecisionBrief } from './DecisionBrief';
import { Button } from '../components/ui/button';
import { formatDate, formatNumber, t } from '../i18n';
import { label, memberName, type TeamBoardProps } from './board';
import { FollowupDialog } from './FollowupDialog';
import { DecisionDialog, type DecisionOutcome } from './DecisionDialog';
import { currentQuestion, followups, reviewDate, type Followup } from './followups';
import { History, Source, DecisionNotice } from './TaskDecision';
import './team-board.css';
import './team-followups.css';
import './brief.css';
export { TaskDecision } from './TaskDecision';

const groups = ['questions', 'checks', 'ready', 'deferred', 'history'] as const;
const decisionGroups = ['questions', 'pendingChanges'] as const;
type Group = (typeof groups)[number] | 'pendingChanges';

type BoardContent = (answer: (task: TeamTask) => void) => ReactNode;

export function TeamFollowups(
  props: TeamBoardProps & { children: BoardContent; counts: TeamCounts },
) {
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
  team: header,
  counts,
  onCommand,
  onOpenSource,
  onLocateTask,
  embedded,
  children,
}: TeamBoardProps & { embedded?: boolean; children?: BoardContent; counts?: TeamCounts }) {
  const id = useId();
  const [group, setGroup] = useState<Group>();
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState<TeamTask>();
  const [answering, setAnswering] = useState<TeamTask>();
  const [notice, setNotice] = useState<{
    taskId: string;
    title: string;
    outcome: DecisionOutcome;
  }>();
  const [now, setNow] = useState(() => Date.now());

  const filter = group === 'checks' && all ? 'active' : group;
  const page = usePage('flat', { filter: filter ?? 'all' }, !!group && !embedded);
  const changed = answering ?? editing;
  const current = usePage('detail', { taskId: changed?.id ?? '' }, !!changed && !embedded);
  const entries = page.enabled ? (page.data?.items ?? []) : [];
  const tasks = new Map(
    [
      ...header.tasks,
      ...entries.map((n) => n.task),
      ...(current.data ? [current.data.task] : []),
    ].map((task) => [task.id, task]),
  );
  const team = { ...header, tasks: [...tasks.values()] };
  const data = followups(team, now);
  const urgent = counts?.urgent ?? data.checks.filter((row) => row.review || row.due).length;
  const byId = new Map(data.rows.map((row) => [row.task.id, row]));
  const rows =
    embedded && group
      ? data[group]
      : entries.map((item) => ({
          ...byId.get(item.task.id)!,
          missingResult: item.missingResult,
          review: item.review,
          due: item.due,
        }));
  const roots = new Map<
    string,
    { root: { id: string; title: string }; entries: { row: Followup; path: string }[] }
  >();
  for (const [i, row] of rows.entries()) {
    const path = entries[i]?.path ?? [row.task];
    const root = path[0] ?? row.task;
    const section = roots.get(root.id) ?? { root, entries: [] };
    section.entries.push({
      row,
      path: path
        .slice(0, -1)
        .map((t) => t.title)
        .join(' › '),
    });
    roots.set(root.id, section);
  }
  const first = data.questions[0]?.task;
  const fullBrief = embedded && first?.waiting?.brief;
  const routed =
    answering &&
    ((current.enabled && !current.data) ||
      data.active.some(
        (r) => r.task.id === answering.id && (r.pending || r.task.waiting?.kind === 'user'),
      ));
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

  const listingQuestions = embedded && group === 'questions';
  function renderEntry({ row, path }: { row: Followup; path: string }) {
    if (listingQuestions) {
      return (
        <BriefQuestion
          key={row.task.id}
          team={team}
          task={row.task}
          path={path}
          onOpenSource={onOpenSource}
          onAnswer={setAnswering}
        />
      );
    }
    const question =
      row.pending || (!row.internal && row.task.waiting?.kind === 'user')
        ? currentQuestion(row.task)
        : undefined;
    const { task, active, missing } = row;
    const change = question && (
      <Button variant="secondary" size="sm" onClick={() => setAnswering(task)}>
        {responseLabel(question)}
      </Button>
    );
    const source = (!row.internal && task.waiting?.source) || task.source;
    const role = team.memberRoles?.find((r) => r.threadId === task.assigneeThreadId);
    return (
      <article key={task.id}>
        {path && <div className="tf-path">{path}</div>}
        <div className="tf-line">
          <strong>{task.title}</strong>
          {task.assigneeThreadId &&
            !(embedded && row.decisions.at(-1)?.handlerThreadId && !role) && (
              <span>
                {memberName(team, task.assigneeThreadId)}
                {role && row.ownerAvailable && ' · ' + role.role}
              </span>
            )}
          {embedded && change}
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
            const title = entries.find((n) => n.task.id === task.id)?.missingTitle;
            return (
              <div key={edge.taskId + ':' + edge.milestone} className="tb-links">
                <span>
                  {t('teamFollowups:' + edge.milestone)} ·{' '}
                  {dependency?.title ?? title ?? edge.taskId}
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
            {!embedded && change}
          </div>
        </div>
      </article>
    );
  }

  const teamTitle = embedded && <h3>{team.name}</h3>;
  if (!team.tasks.length && !counts?.all)
    return embedded ? teamTitle : (children?.(setAnswering) ?? null);
  if (embedded && !first && !data.pendingChanges.length && !notice && !answering) return teamTitle;
  return (
    <>
      {children?.(setAnswering)}
      <div className="tf">
        <div className="tf-filters">
          {teamTitle}
          {(embedded ? decisionGroups : groups).map((key) => {
            const count = counts?.[key] ?? data[key].length;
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
                {!embedded && key === 'questions'
                  ? label('user')
                  : t(
                      key === 'pendingChanges' &&
                        data.pendingChanges.some((row) => row.decisions.at(-1)?.acceptance)
                        ? 'teamFollowups:pendingFeedback'
                        : key === 'questions' && embedded
                          ? 'teamFollowups:requests'
                          : 'teamFollowups:' + key,
                    )}{' '}
                {count > 0 && <span>{formatNumber(count)}</span>}
                {embedded && <ChevronDown size={14} aria-hidden />}
              </Button>
            );
          })}
          {!embedded && urgent > 0 && (
            <span role="status" className="tf-warning">
              {t('teamFollowups:attention', { n: urgent })}
            </span>
          )}
        </div>
        {embedded && first && (
          <section
            className="tb-questions tf-question"
            key={first.id}
            hidden={listingQuestions}
            aria-label={
              first.waiting?.acceptance
                ? t('teamFollowups:acceptance')
                : fullBrief
                  ? t('teams:decisionBrief')
                  : t('teamFollowups:questions')
            }
          >
            <BriefQuestion
              team={team}
              task={first}
              onOpenSource={onOpenSource}
              onAnswer={setAnswering}
              featured
            />
          </section>
        )}
        {notice && (!embedded || data.pendingChanges.some((r) => r.task.id === notice.taskId)) && (
          <DecisionNotice title={notice.title} outcome={notice.outcome} />
        )}
        <div id={id} hidden={!group}>
          {group === 'checks' && (
            <Button variant="ghost" size="sm" aria-pressed={all} onClick={() => setAll(!all)}>
              {t(all ? 'teamFollowups:checks' : 'teamFollowups:active')}
            </Button>
          )}
          {group && (embedded || page.data) && !rows.length && (
            <p role="status">{t('teamFollowups:none')}</p>
          )}
          {[...roots.values()].map(({ root, entries }) => {
            const items = entries.map(renderEntry);
            if (embedded || roots.size === 1) return items;
            return (
              (listingQuestions && items) || (
                <details className="tf-root" key={root.id}>
                  <summary>
                    {root.title} · {formatNumber(entries.length)}
                  </summary>
                  {items}
                </details>
              )
            );
          })}
          <PageEnd page={page} />
        </div>
        {answering && routed && (
          <DecisionDialog
            team={team}
            task={answering}
            onCommand={onCommand}
            onClose={() => setAnswering(undefined)}
            onRecorded={(outcome) => {
              setNotice({ taskId: answering.id, title: answering.title, outcome });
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
        <span>
          {wait?.kind === 'user'
            ? t(wait.acceptance ? 'teamFollowups:acceptance' : 'teamFollowups:decision')
            : label(wait?.kind ?? task.status)}
        </span>
        {task.status === 'assigned' && !task.dispatch && (
          <span>{t('teamFollowups:registered')}</span>
        )}
        {task.dispatch && !task.dispatch.accepted && (
          <span>{t('teamFollowups:' + task.dispatch.status)}</span>
        )}
        {row.missingResult && <span>{t('teamFollowups:missingResult')}</span>}
        {row.pending && !row.decisions.at(-1)?.handlerThreadId && (
          <span>{t('teamFollowups:pickup')}</span>
        )}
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
