import { useId, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  ChevronRight,
  CirclePause,
  Files,
  ListTree,
  MessageCircleQuestion,
  SlidersHorizontal,
} from 'lucide-react';
import type { TeamTask, TeamResult } from '../../shared/teams';
import { t } from '../i18n';
import { Button } from '../components/ui/button';
import { label, memberName, type TeamBoardProps } from './board';
import { type BoardView, treeRows, type Issue } from './board-view';
import type { TaskGroup } from './task-tree';
import { TaskRow, TaskState, type useTaskTree } from './TaskTree';
import { Source } from './TaskDecision';
import { Results } from './ResultDetails';
import './board-views.css';

type Navigation = ReturnType<typeof useTaskTree>;

function Locate({ task, nav }: { task: TeamTask; nav: Navigation }) {
  const name = label('locateTree', { title: task.title });
  return (
    <button
      type="button"
      className="tv-locate"
      title={name}
      aria-label={name}
      onClick={() => nav.showTree(task.id)}
    >
      <ListTree size={17} aria-hidden />
    </button>
  );
}

function issueText(task: TeamTask, reason: Issue, view: BoardView) {
  const edge = view.missing.get(task.id);
  if ((reason === 'dependencies' || reason === 'needsReview') && edge) {
    const title = view.tasks.get(edge.taskId)?.title;
    return [title, t('teamFollowups:' + edge.milestone)].filter(Boolean).join(' · ');
  }
  if (reason === 'blocked' && task.waiting?.kind === 'other')
    return [task.waiting.target, task.waiting.reason].join(' · ');
  return label(reason);
}

function useOverviewSection(key: 'moreIssues' | 'readResults', rows: ReactNode[]) {
  const id = useId();
  const [expanded, setExpanded] = useState(false);
  // A later batch starts closed, without resetting the other section or its focus.
  if (expanded && !rows.length) setExpanded(false);
  return { key, rows, id, expanded, toggle: () => setExpanded(!expanded) };
}

function OverviewExtras({ issues, read }: { issues: ReactNode[]; read: ReactNode[] }) {
  const sections = [
    useOverviewSection('moreIssues', issues),
    useOverviewSection('readResults', read),
  ].filter(({ rows }) => rows.length);
  if (!sections.length) return null;
  return (
    <div className="tv-seen">
      {sections.map(({ key, id, expanded, rows, toggle }) => (
        <button
          key={key}
          type="button"
          data-issues={key === 'moreIssues' || undefined}
          aria-expanded={expanded}
          aria-controls={id}
          onClick={toggle}
        >
          {label(key)}
          <span>{rows.length}</span>
          <ChevronDown size={14} aria-hidden />
        </button>
      ))}
      {sections.map(({ key, id, expanded, rows }) => (
        <div key={key} id={id} hidden={!expanded}>
          {rows}
        </div>
      ))}
    </div>
  );
}

export function Overview({
  recent,
  onRead,
  nav,
  view,
  answer,
  ...props
}: TeamBoardProps & {
  nav: Navigation;
  view: BoardView;
  recent?: string;
  onRead: (id: string) => void;
  answer: (task: TeamTask) => void;
}) {
  const { team, onOpenSource } = props;
  const detached = team.results.filter((r) => r.audience === 'user' && !view.tasks.has(r.taskId));
  if (!view.groups.length && !detached.length)
    return team.tasks.length ? (
      <p role="status" className="tb-empty">
        {label('allClosed')}
      </p>
    ) : null;
  return (
    <Results {...props}>
      {(open) => {
        function delivery(row: TeamResult, task?: TeamTask) {
          const unread = row.version > row.readVersion;
          return (
            <div className="tv-line tv-delivery" key={row.id}>
              <div className="tb-results">
                <button
                  type="button"
                  onClick={() => {
                    if (unread) onRead(row.id);
                    open(row);
                  }}
                >
                  <span className="tv-kind">
                    <Files size={16} aria-hidden />
                    {label(unread ? 'newResults' : 'forYou')}
                  </span>
                  <span className="tv-copy">
                    <strong>{row.title}</strong>
                    <small>{row.summary.trim().split('\n', 1)[0]}</small>
                  </span>
                  <ChevronRight size={16} aria-hidden />
                </button>
              </div>
              {task && <Locate task={task} nav={nav} />}
            </div>
          );
        }
        function blocker({ task, reason }: { task: TeamTask; reason: Issue }) {
          const internal = reason === 'awaitLeader';
          const id = internal ? team.leaderThreadId : task.assigneeThreadId;
          const owner = memberName(team, id);
          const tracking = team.members.some((m) => m.threadId === id && m.available)
            ? label('tracking', { name: owner })
            : owner;
          return (
            <div className="tv-line tv-blocker" key={task.id}>
              <button type="button" onClick={() => nav.locate(task.id)}>
                <span className="tv-kind">
                  <CirclePause size={16} aria-hidden />
                  {label(reason === 'blocked' ? 'blocked' : 'waitingTasks')}
                </span>
                <span className="tv-copy">
                  <strong>{issueText(task, reason, view)}</strong>
                  <small>
                    {task.title}
                    {reason !== 'unassigned' && reason !== 'unavailable' && ' · ' + tracking}
                  </small>
                </span>
                <ChevronRight size={16} aria-hidden />
              </button>
              <Locate task={task} nav={nav} />
            </div>
          );
        }
        return (
          <div className="tb-forest tv-overview" data-home>
            {view.groups
              .toSorted((a, b) => a.priority - b.priority)
              .map(({ group, questions, blockers, fresh, seen: read }) => {
                const visible = [...fresh, ...read.filter((row) => row.id === recent)];
                const seen = read.filter((row) => row.id !== recent);
                const done = group.groups.done.length;
                const progress =
                  group.rows.length > 1 &&
                  done &&
                  group.root.status !== 'done' &&
                  group.root.status !== 'cancelled'
                    ? label('leafProgress', { done, total: group.total })
                    : undefined;
                return (
                  <TaskRow
                    key={group.root.id}
                    row={group.rows[0]!}
                    locate={nav.locate}
                    register={nav.register}
                    progress={progress}
                    deferred={!!group.root.deferredUntil && !view.issues.has(group.root.id)}
                  >
                    {questions.map((task) => (
                      <section className="tv-line tb-questions tf-question" key={task.id}>
                        <span className="tv-kind">
                          <MessageCircleQuestion size={16} aria-hidden />
                          {label('questions')}
                        </span>
                        <div className="tv-copy">
                          <Source
                            team={team}
                            source={task.waiting?.source ?? task.source}
                            kind={task.waiting?.source ? 'question' : undefined}
                            onOpenSource={onOpenSource}
                            preview={task}
                          />
                        </div>
                        <Button variant="secondary" size="sm" onClick={() => answer(task)}>
                          {t('teamFollowups:answer')}
                        </Button>
                        <Locate task={task} nav={nav} />
                      </section>
                    ))}
                    {blockers.slice(0, 1).map(blocker)}
                    {visible.map((row) => delivery(row, view.tasks.get(row.taskId)))}
                    <OverviewExtras
                      issues={blockers.slice(1).map(blocker)}
                      read={seen.map((row) => delivery(row, view.tasks.get(row.taskId)))}
                    />
                  </TaskRow>
                );
              })}
            {detached.map((row) => delivery(row))}
          </div>
        );
      }}
    </Results>
  );
}

export function FullTree({
  nav,
  view,
  forest,
}: {
  nav: Navigation;
  view: BoardView;
  forest: TaskGroup[];
}) {
  const { onlyIssues, collapsed, collapse } = nav;
  const filter = onlyIssues ? view.counts : undefined;
  const rows = treeRows(forest, collapsed, filter);
  const branches = rows.filter((row) => row.branch);
  const expand = branches.some((row) => collapsed.has(row.task.id));
  function toggle(id: string) {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    collapse(next);
  }
  return (
    <>
      <div className="tv-tools">
        <button type="button" onClick={nav.filter} aria-pressed={onlyIssues}>
          <SlidersHorizontal size={15} aria-hidden />
          {label('onlyIssues')}
        </button>
        {!!branches.length && (
          <button
            type="button"
            onClick={() =>
              collapse(expand ? new Set() : new Set(branches.map((row) => row.task.id)))
            }
          >
            {label(expand ? 'expandAll' : 'collapseAll')}
          </button>
        )}
      </div>
      {!rows.length ? (
        <p role="status" className="tb-empty">
          {label('noIssues')}
        </p>
      ) : (
        <div className="tb-forest tv-tree">
          {rows.map(({ task, depth, branch, parent }) => {
            const closed = collapsed.has(task.id);
            const Arrow = closed ? ChevronRight : ChevronDown;
            const reason = view.issues.get(task.id);
            const descendants = (view.counts.get(task.id) ?? 0) - Number(!!reason);
            const special =
              reason && !['blocked', 'questions', 'awaitLeader', 'unassigned'].includes(reason);
            return (
              <div
                className="tv-node"
                key={task.id}
                data-branch={branch || undefined}
                data-root={!depth || undefined}
                style={{ '--depth': depth } as React.CSSProperties}
              >
                {branch && (
                  <button
                    type="button"
                    className="tv-toggle"
                    aria-expanded={!closed}
                    aria-label={label(closed ? 'expand' : 'collapse', { title: task.title })}
                    onClick={() => toggle(task.id)}
                  >
                    <Arrow size={16} aria-hidden />
                  </button>
                )}
                <button
                  className="tv-task"
                  type="button"
                  ref={(el) => nav.register(task.id, el)}
                  onClick={() => nav.locate(task.id)}
                >
                  <span>
                    {depth >= 3 && (
                      <small className="tv-path" data-deep={depth >= 6 || undefined}>
                        … / {parent?.title}
                      </small>
                    )}
                    {task.title}
                  </span>
                  <span className="tv-status">
                    {closed && branch && descendants > 0 && (
                      <small>{label('issueCount', { count: descendants })}</small>
                    )}
                    {view.unread.has(task.id) && (
                      <small className="tv-new">{label('newResults')}</small>
                    )}
                    {special && <small>{issueText(task, reason, view)}</small>}
                    {task.deferredUntil && !reason ? (
                      <small>{label('deferDate', { date: task.deferredUntil })}</small>
                    ) : (
                      <TaskState task={task} />
                    )}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
