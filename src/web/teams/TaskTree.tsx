import { isUserWaiting } from '../../shared/teams';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronRight, Files, MessageCircleQuestion, X } from 'lucide-react';
import type { Team, TeamTask } from '../../shared/teams';

import { label, memberName } from './board';
import type { Category } from './task-tree';
import './task-tree.css';

import type { TeamCounts, TeamNode } from '../../shared/team-pages';
import { PageEnd, usePage } from './pages';
type Expansion = { all: boolean; exceptions: Set<string> };
const expansion = (all = false): Expansion => ({ all, exceptions: new Set() });

export function useTaskTree(team: Team, counts: TeamCounts) {
  const key = 'covro:team-location:' + team.id;
  const [location, navigate] = useState(() => {
    let id: string | undefined;
    try {
      if (!counts.questions && !counts.unread) id = sessionStorage.getItem(key) ?? undefined;
    } catch {
      /* private browsing */
    }
    return { id, focusId: id };
  });
  const [tree, setTree] = useState(false);
  const [pathId, setPathId] = useState<string>();
  const [regular, setRegular] = useState(() => expansion());
  const [issues, setIssues] = useState<Expansion>();
  const [origin, setOrigin] = useState<{ id: string; top: number }>();
  const switchButton = useRef<HTMLButtonElement>(null);
  const { id } = location;
  const path = usePage('path', { taskId: id ?? pathId ?? '' }, !!id || !!pathId);
  // Back can target a child reached through a highlight, outside the
  // parent's first page. Reuse its path only within this reader version.
  const previous = usePage('path', { taskId: location.focusId ?? '' }, false);
  const child = previous.data?.nodes.at(-1);
  const nodes = path.data?.nodes ?? [];
  const current = id ? nodes.at(-1) : undefined;
  const parent = current && nodes.at(-2)?.task;
  const elements = useRef(new Map<string, HTMLElement>());
  const pending = useRef(location.focusId);
  function register(id: string, element: HTMLElement | null) {
    if (!element) {
      elements.current.delete(id);
      return;
    }
    elements.current.set(id, element);
    if (id !== pending.current) return;
    pending.current = undefined;
    const dialog = element.closest('dialog');
    if (!current && origin?.id === id && dialog)
      dialog.scrollTop += element.getBoundingClientRect().top - origin.top;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: current?.task.id === id ? 'start' : 'nearest' });
  }
  useLayoutEffect(() => {
    try {
      if (id) sessionStorage.setItem(key, id);
      else sessionStorage.removeItem(key);
    } catch {
      /* private browsing */
    }
    if (id && (path.missing || (path.data && !current))) {
      setPathId(undefined);
      move(undefined);
      return;
    }
    if (!id && location.focusId && elements.current.has(location.focusId))
      register(location.focusId, elements.current.get(location.focusId)!);
  }, [location, key, path.missing, path.data]);
  function move(id?: string, focusId = id) {
    pending.current = focusId;
    navigate({ id, focusId });
  }
  function showTree(target?: string) {
    setTree(true);
    if (!target) return;
    setPathId(target);
    setOrigin(undefined);
    setIssues(undefined);

    move(undefined, target);
  }
  function locate(target: string) {
    if (!id) {
      const el = elements.current.get(target);
      setOrigin(el ? { id: target, top: el.getBoundingClientRect().top } : undefined);
    }
    move(target);
  }
  const fromTree = tree && (id === origin?.id || !parent);
  function back(home = false) {
    if (tree && (fromTree || home)) {
      const target = origin?.id ?? id;
      setPathId(target);
      move(undefined, target);
    } else move(home ? undefined : parent?.id, home ? nodes[0]?.task.id : id);
  }
  useLayoutEffect(() => {
    if (!tree || id || !pathId || !path.data) return;
    const ancestors = path.data.nodes.slice(0, -1);
    function reveal(prev: Expansion) {
      const exceptions = new Set(prev.exceptions);
      for (const { task } of ancestors) {
        if (prev.all) exceptions.delete(task.id);
        else exceptions.add(task.id);
      }
      return { ...prev, exceptions };
    }
    setRegular(reveal);
    setIssues((prev) => prev && reveal(prev));
  }, [tree, id, pathId, path.data]);
  const state = issues ?? regular;
  const change = issues ? setIssues : setRegular;
  function expanded(node: TeamNode) {
    return state.all !== state.exceptions.has(node.task.id);
  }
  function toggle(id: string) {
    const exceptions = new Set(state.exceptions);
    if (!exceptions.delete(id)) exceptions.add(id);
    change({ ...state, exceptions });
  }
  return {
    id,
    current,
    returnChild: id && child?.task.parentTaskId === id ? child : undefined,
    parent,
    counts,
    nodes,
    path,
    tree,
    register,
    back,
    fromTree,
    showTree,
    locate,
    showOverview: () => {
      setTree(false);
      setPathId(undefined);
    },
    switchButton,
    onlyIssues: !!issues,
    filter: () => setIssues(issues ? undefined : expansion(true)),
    expanded,
    toggle,
    expandAll: !state.all || !!state.exceptions.size,
    setAll: (all: boolean) => {
      setPathId(undefined);
      change(expansion(all));
    },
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
  highlighted,
  children: signals,
}: {
  progress?: string;
  highlighted?: boolean;
  deferred?: boolean;
  children?: ReactNode;
  row: { task: TeamTask; depth: number; childCount: number };
  locate: (id: string) => void;
  register: (id: string, el: HTMLElement | null) => void;
}) {
  const { task, depth, childCount } = row;
  const description = useId();
  const finished = task.status === 'done' || task.status === 'cancelled';
  const summary =
    !depth &&
    !finished &&
    !highlighted &&
    !(task.waiting?.kind === 'user' && !isUserWaiting(task.waiting)) &&
    task.nextStep.trim();
  return (
    <article
      className={depth ? 'tb-task' : 'tb-task ui-card'}
      aria-label={task.title}
      data-finished={finished || undefined}
    >
      <button
        type="button"
        className={depth ? 'tb-row' : 'tb-row ui-row'}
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
              {highlighted ? (
                <span className="sr-only">
                  <TaskState task={task} />
                </span>
              ) : !!depth && task.status === 'done' ? (
                <span className="sr-only">{label('done')}</span>
              ) : deferred ? (
                <span className="tb-state">{label('deferDate', { date: task.deferredUntil })}</span>
              ) : (
                <TaskState task={task} />
              )}
              {progress && <span className="tb-count">{progress}</span>}
              {!!depth && !!childCount && (
                <span className="tb-count">{label('childCount', { total: childCount })}</span>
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
  group: TeamNode;
  team: Team;
  locate: (id: string) => void;
}) {
  const [filter, setFilter] = useState<Category>();
  const { counts } = group;
  const { total, done } = counts;
  const deliveries = counts.deliveries;
  const selected = filter;
  const rootTaskId = group.task.id;
  const tasks = usePage(
    'flat',
    { filter: filter && filter !== 'deliveries' ? filter : 'all', rootTaskId },
    !!filter && filter !== 'deliveries',
  );
  const results = usePage('results', { filter: 'all', rootTaskId }, filter === 'deliveries');
  const rows =
    filter === 'deliveries'
      ? results.data?.items.map((result) => ({
          task: {
            id: result.taskId,
            title: result.path?.at(-1)?.title ?? result.title,
          } as TeamTask,
          result,
          path: result.path,
        }))
      : tasks.data?.items.map((row) => ({ ...row, result: undefined }));
  function metric(key: Category) {
    const count = key === 'deliveries' ? deliveries : counts[key];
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
        {!!counts.unassigned && metric('unassigned')}
        {!!counts.cancelled && metric('cancelled')}
        {!!counts.questions && metric('questions')}
        {!!deliveries && metric('deliveries')}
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
          {rows?.map(({ task, result, path }) => (
            <button
              type="button"
              key={result?.id ?? task.id}
              onClick={() => {
                setFilter(undefined);
                locate(task.id);
              }}
            >
              <span>
                {(path ?? [])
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
          <PageEnd page={selected === 'deliveries' ? results : tasks} />
        </div>
      )}
    </div>
  );
}
