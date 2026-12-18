import { isUserWaiting } from '../../shared/teams';
import { useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Files, MessageCircleQuestion, Pencil, X } from 'lucide-react';
import type { Team, TeamTask } from '../../shared/teams';
import { taskPath } from '../../shared/team-plan';
import { label, memberName } from './board';
import { type Category, type TaskGroup } from './task-tree';
import './task-tree.css';

function savedBranches(key: string): Set<string> {
  try {
    const ids: unknown = JSON.parse(sessionStorage.getItem(key) ?? '[]');
    if (Array.isArray(ids)) return new Set(ids.filter((id) => typeof id === 'string'));
  } catch {
    /* Storage can be disabled in a private tab. */
  }
  return new Set();
}

export function useTaskTree(team: Team) {
  const key = 'covro:team-branches:' + team.id;
  const [expanded, setExpanded] = useState(() => savedBranches(key));
  const refs = useRef(new Map<string, HTMLElement>());
  const destination = useRef<string>(undefined);
  useLayoutEffect(() => {
    // Store only expanded IDs in this tab. Polls can replace every row object.
    try {
      sessionStorage.setItem(key, JSON.stringify([...expanded]));
    } catch {
      /* In-memory expansion still works. */
    }
    const id = destination.current;
    if (!id) return;
    const element = refs.current.get(id);
    if (!element) return;
    destination.current = undefined;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'center' });
  }, [expanded, key, team.tasks]);
  function toggle(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  function locate(id: string) {
    destination.current = id;
    const path = taskPath(team.tasks, id).map((task) => task.id);
    setExpanded((current) => new Set([...current, ...path]));
  }
  function register(id: string, el: HTMLElement | null) {
    if (el) refs.current.set(id, el);
    else refs.current.delete(id);
  }
  return { expanded, toggle, locate, register };
}

export function TaskHeading({
  task,
  team,
  children,
  expanded,
  toggle,
  edit,
}: {
  task: TeamTask;
  team: Team;
  children: TeamTask[];
  expanded: boolean;
  toggle: () => void;
  edit: () => void;
}) {
  const branch = !!children.length;
  const Icon = expanded ? ChevronDown : ChevronRight;
  const name = label('editTask', { title: task.title });
  return (
    <div className="tb-heading">
      <button
        type="button"
        className={branch ? 'tb-toggle' : 'tb-edit'}
        aria-label={branch ? task.title : name}
        aria-expanded={branch ? expanded : undefined}
        onClick={branch ? toggle : edit}
      >
        <span className="tb-line">
          {branch && <Icon size={17} aria-hidden />}
          <strong>{task.title}</strong>
          <span className="tb-state" data-state={task.status}>
            {label(
              task.waiting?.kind === 'user' && !isUserWaiting(task.waiting)
                ? 'awaitLeader'
                : (task.waiting?.kind ?? task.status),
            )}
          </span>
          {task.assigneeThreadId && (
            <span className="tb-owner">{memberName(team, task.assigneeThreadId)}</span>
          )}
          {branch && task.parentTaskId && (
            <span className="tb-count">
              {label('childCount', {
                closed: children.filter((item) => ['done', 'cancelled'].includes(item.status))
                  .length,
                total: children.length,
              })}
            </span>
          )}
        </span>
        {!branch && <Pencil size={15} aria-hidden />}
      </button>
      {branch && (
        <button className="tb-edit tb-pencil" type="button" aria-label={name} onClick={edit}>
          <Pencil size={15} aria-hidden />
        </button>
      )}
    </div>
  );
}

export function RootSummary({
  group,
  team,
  locate,
}: {
  group: TaskGroup;
  team: Team;
  locate: (id: string) => void;
}) {
  const [filter, setFilter] = useState<Category>();
  const { groups, total } = group;
  const done = groups.done.length;
  const selected = filter && groups[filter].length ? filter : undefined;
  function metric(key: Category) {
    const count = groups[key].length;
    return (
      <button
        type="button"
        key={key}
        disabled={!count}
        aria-pressed={key === selected}
        data-kind={key}
        onClick={() => setFilter(selected === key ? undefined : key)}
      >
        {key === 'questions' && <MessageCircleQuestion size={15} aria-hidden />}
        {key === 'deliveries' && <Files size={15} aria-hidden />}
        <span>{label(key === 'waiting' ? 'waitingTasks' : key)}</span> <b>{count}</b>
      </button>
    );
  }
  return (
    <div className="tb-metrics">
      <div className="tb-progress">
        <progress max={total || 1} value={done} aria-label={label('done')} />
        <button
          type="button"
          disabled={!done}
          aria-pressed={selected === 'done'}
          onClick={() => setFilter(selected === 'done' ? undefined : 'done')}
        >
          {label('progress', { done, total })}
        </button>
      </div>
      <div className="tb-buckets">
        {metric('in_progress')}
        {metric('assigned')}
        {metric('waiting')}
        {metric('blocked')}
      </div>
      <div className="tb-signals">
        {!!groups.unassigned.length && metric('unassigned')}
        {!!groups.cancelled.length && metric('cancelled')}
        {!!groups.questions.length && metric('questions')}
        {!!groups.deliveries.length && metric('deliveries')}
      </div>
      {selected && (
        <div className="tb-matches">
          <div className="tb-bar">
            {label(selected === 'waiting' ? 'waitingTasks' : selected)}
            <button
              type="button"
              aria-label={label('resetFilter')}
              onClick={() => setFilter(undefined)}
            >
              <X size={16} />
            </button>
          </div>
          {groups[selected].map(({ task, result }) => (
            <button
              type="button"
              key={result?.id ?? task.id}
              onClick={() => {
                setFilter(undefined);
                locate(task.id);
              }}
            >
              <span>
                {taskPath(team.tasks, task.id)
                  .slice(1)
                  .map((item) => item.title)
                  .join(' / ') || task.title}
              </span>
              <b>
                {result?.title ??
                  (task.waiting?.kind === 'user' && !isUserWaiting(task.waiting)
                    ? label('awaitLeader')
                    : task.waiting?.reason) ??
                  (task.deferredUntil
                    ? label('deferDate', { date: task.deferredUntil })
                    : selected === 'waiting'
                      ? label('dependencies')
                      : memberName(team, task.assigneeThreadId))}
              </b>
              <ChevronRight size={14} aria-hidden />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
