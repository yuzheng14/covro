import { isUserWaiting } from '../../shared/teams';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronRight, Files, MessageCircleQuestion, X } from 'lucide-react';
import type { Team, TeamTask } from '../../shared/teams';
import { taskPath } from '../../shared/team-plan';
import { label, memberName } from './board';
import { taskLevel, type Category, type TaskGroup } from './task-tree';
import './task-tree.css';

function savedLocation(key: string, team: Team) {
  // Opening Teams from a new question or delivery must show the inbox first.
  if (
    team.tasks.some((t) => isUserWaiting(t.waiting)) ||
    team.results.some((r) => r.audience === 'user' && r.version > r.readVersion)
  )
    return;
  try {
    return sessionStorage.getItem(key) ?? undefined;
  } catch {
    return;
  }
}

export function useTaskTree(team: Team, forest: TaskGroup[]) {
  const key = 'covro:team-location:' + team.id;
  // A return selects the parent but focuses the child we just left.
  const [location, navigate] = useState(() => {
    const id = savedLocation(key, team);
    return { id, focusId: id };
  });
  const [tree, setTree] = useState(false);
  const [collapsed, setCollapsed] = useState(
    () =>
      new Set(
        forest
          .filter((g) => g.root.status === 'done' || g.root.status === 'cancelled')
          .map((g) => g.root.id),
      ),
  );
  const [exceptions, setExceptions] = useState<Set<string>>();
  const [origin, setOrigin] = useState<{ id: string; top: number }>();
  const switchButton = useRef<HTMLButtonElement>(null);
  const level = taskLevel(forest, location.id);
  const current = level.current?.task.id;
  const elements = useRef(new Map<string, HTMLElement>());
  function register(id: string, element: HTMLElement | null) {
    if (element) elements.current.set(id, element);
    else elements.current.delete(id);
  }
  useLayoutEffect(() => {
    try {
      if (current) sessionStorage.setItem(key, current);
      else sessionStorage.removeItem(key);
    } catch {
      // Storage can be disabled in a private tab.
    }
    // Forget a vanished selection, even if a later snapshot reuses the ID.
    if (location.id && !current) {
      navigate({ id: undefined, focusId: undefined });
      switchButton.current?.focus();
      return;
    }
    const { focusId } = location;
    if (!focusId) return;
    const el = elements.current.get(focusId);
    // A resolved exception may no longer have a row in the filtered tree.
    if (!el) {
      switchButton.current?.focus();
      return;
    }
    if (!current && origin?.id === focusId) {
      const dialog = el.closest('dialog');
      if (dialog) dialog.scrollTop += el.getBoundingClientRect().top - origin.top;
    }
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: current === focusId ? 'start' : 'nearest' });
  }, [current, key, location, origin]);
  function showTree(id?: string) {
    setTree(true);
    if (!id) return;
    setOrigin(undefined);
    setExceptions(undefined);
    const next = new Set(collapsed);
    for (const item of taskPath(team.tasks, id)) next.delete(item.id);
    setCollapsed(next);
    navigate({ id: undefined, focusId: id });
  }
  function locate(id: string) {
    if (!current) {
      const el = elements.current.get(id);
      setOrigin(el ? { id, top: el.getBoundingClientRect().top } : undefined);
    }
    navigate({ id, focusId: id });
  }
  const fromTree = tree && (current === origin?.id || !level.parent);
  function back(home = false) {
    if (fromTree || (tree && home)) {
      const id = origin?.id ?? current;
      // A task can be reparented while its detail is open.
      const reveal = (closed: Set<string>) => {
        const next = new Set(closed);
        if (id) for (const item of taskPath(team.tasks, id).slice(0, -1)) next.delete(item.id);
        return next;
      };
      if (exceptions) setExceptions(reveal(exceptions));
      else setCollapsed(reveal(collapsed));
      navigate({ id: undefined, focusId: id });
      return;
    }
    const focusId = home
      ? forest.find((g) => g.rows.some((r) => r.task.id === current))?.root.id
      : current;
    navigate({ id: home ? undefined : level.parent?.id, focusId });
  }
  return {
    ...level,
    locate,
    register,
    back,
    tree,
    showTree,
    showOverview: () => setTree(false),
    onlyIssues: !!exceptions,
    filter: () => setExceptions(exceptions ? undefined : new Set()),
    collapsed: exceptions ?? collapsed,
    collapse: (value: Set<string>) => (exceptions ? setExceptions(value) : setCollapsed(value)),
    fromTree,
    switchButton,
  };
}

export function TaskState({ task }: { task: TeamTask }) {
  return (
    <span className="tb-state" data-state={task.status}>
      {task.status === 'done' && <Check size={15} aria-hidden />}
      {label(
        task.waiting?.kind === 'user' && !isUserWaiting(task.waiting)
          ? 'awaitLeader'
          : (task.waiting?.kind ?? task.status),
      )}
    </span>
  );
}

export function TaskRow({
  row,
  locate,
  register,
  progress,
  deferred,
  children: signals,
}: {
  progress?: string;
  deferred?: boolean;
  children?: ReactNode;
  row: TaskGroup['rows'][number];
  locate: (id: string) => void;
  register: (id: string, el: HTMLElement | null) => void;
}) {
  const { task, depth, children } = row;
  const description = useId();
  const finished = task.status === 'done' || task.status === 'cancelled';
  const summary =
    !depth &&
    !finished &&
    !(task.waiting?.kind === 'user' && !isUserWaiting(task.waiting)) &&
    task.nextStep.trim();
  return (
    <article className="tb-task" aria-label={task.title} data-finished={finished || undefined}>
      <button
        type="button"
        className="tb-row"
        aria-label={task.title}
        aria-describedby={description}
        ref={(el) => register(task.id, el)}
        onClick={() => locate(task.id)}
      >
        {!!depth && task.status === 'done' && <Check size={17} aria-hidden />}
        <span className="tb-row-content">
          <span className="tb-heading">
            <strong>{task.title}</strong>
            <span id={description} className="tb-row-meta">
              {!!depth && task.status === 'done' ? (
                <span className="sr-only">{label('done')}</span>
              ) : deferred ? (
                <span className="tb-state">{label('deferDate', { date: task.deferredUntil })}</span>
              ) : (
                <TaskState task={task} />
              )}
              {progress && <span className="tb-count">{progress}</span>}
              {!!depth && !!children.length && (
                <span className="tb-count">{label('childCount', { total: children.length })}</span>
              )}
            </span>
          </span>
          {summary && <span className="tb-note">{summary}</span>}
        </span>
        <ChevronRight size={17} aria-hidden />
      </button>
      {signals}
    </article>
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
    if (!count) return null;
    return (
      <button
        type="button"
        key={key}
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
      <div className="tb-buckets">
        {done > 0 && (
          <button
            type="button"
            aria-pressed={selected === 'done'}
            onClick={() => setFilter(selected === 'done' ? undefined : 'done')}
          >
            {label('progress', { done, total })}
          </button>
        )}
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
