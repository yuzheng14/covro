import { ResultHost } from './ResultDetails';
import { useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, CircleAlert, ListTree, Plus, RotateCw } from 'lucide-react';
import type { TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { label, type TeamBoardProps } from './board';
import { PageEnd, resultCard, usePage } from './pages';
import type { TeamNode, TeamOverview } from '../../shared/team-pages';
import { useTaskTree, TaskRow, RootSummary } from './TaskTree';
import { useTaskDispatch } from './TaskDispatch';
import { TeamFollowups } from './TeamFollowups';
import { TaskEditor } from './TaskEditor';

import { Overview, FullTree, Attention } from './BoardViews';
import { TaskDetail } from './TaskDetail';
import './team-board.css';

export type { TeamBoardProps } from './board';

type Props = TeamBoardProps & { overview: TeamOverview; refreshed?: boolean };
export function TeamBoard(props: Props) {
  return <Board key={props.team.id} {...props} />;
}

function Board({ team: header, onCommand, onOpenSource, onRefresh, overview, refreshed }: Props) {
  const [editor, setEditor] = useState<{ task?: TeamTask; parentTaskId?: string }>();
  const { counts } = overview;
  const nav = useTaskTree(header, counts);
  const { id, current, parent, register, locate, back } = nav;
  const home = !id;
  const taskId = id ?? '';
  const detail = usePage('detail', { taskId }, !!id);
  const task = detail.data?.task;
  const branch = !!current?.childCount;
  const results = usePage('results', { taskId, filter: 'all' }, !!id);
  const pendingBack = useRef<HTMLButtonElement>(null);
  const taskReadFailed = !detail.loading && !nav.path.loading && (detail.failed || nav.path.failed);
  const choices = usePage('flat', { filter: 'all', limit: 50 }, !!editor);
  const children = usePage(
    'branch',
    { parentTaskId: id, filter: 'open' },
    branch && current!.childCount > current!.closedChildCount,
  );
  const [history, setHistory] = useState(new Set<string>());
  const closed = usePage(
    'branch',
    { parentTaskId: id, filter: 'closed' },
    branch && history.has(taskId),
  );
  function retryTask() {
    // Keep focus in the task while the retry button is replaced by the placeholder.
    pendingBack.current?.focus({ preventScroll: true });
    for (const page of [detail, nav.path, results]) {
      if (page.failed) void page.load();
    }
  }
  function childRows(items: TeamNode[] = [], ended = false) {
    const pin = nav.returnChild;
    const rows =
      pin && pin.closed === ended && !items.some((item) => item.task.id === pin.task.id)
        ? [...items, pin]
        : items;
    return rows.map((row) => (
      <TaskRow key={row.task.id} row={{ ...row, depth: 1 }} locate={locate} register={register} />
    ));
  }
  const tasks = new Map(
    [
      ...(choices.data?.items.map((n) => n.task) ?? []),
      ...nav.nodes.map((n) => n.task),
      ...(detail.data?.dependencies ?? []),
      ...(task ? [task] : []),
    ].map((item) => [item.id, item]),
  );
  const team = {
    ...header,
    tasks: home && !editor ? [] : [...tasks.values()],
    results: results.data?.items.map(resultCard) ?? [],
  };
  const { attempts, send } = useTaskDispatch(team, onCommand);
  const [showClosed, setShowClosed] = useState(false);
  const count = counts.closedRoots;
  return (
    <ResultHost team={team} onOpenSource={onOpenSource} onCommand={onCommand}>
      <div
        className="team-board tb-browser"
        onKeyDown={(event) => {
          if (
            id &&
            event.key === 'Escape' &&
            !event.defaultPrevented &&
            !event.nativeEvent.isComposing &&
            (event.target as HTMLElement).closest('dialog') ===
              event.currentTarget.closest('dialog')
          ) {
            event.preventDefault();
            event.stopPropagation();
            back();
          }
        }}
      >
        {home && refreshed && <p role="status">{label('pagesUpdated')}</p>}
        {!home && (!task || !current) && (
          <div className="td-pending">
            <div className="tb-bar tb-nav">
              <Button
                ref={pendingBack}
                variant="ghost"
                autoFocus
                className="tb-back"
                onClick={() => back(true)}
              >
                <ArrowLeft size={16} aria-hidden />
                {label(nav.tree ? 'tree' : 'tasks')}
              </Button>
            </div>
            {taskReadFailed ? (
              <div className="td-read-error">
                <span role="alert">
                  <CircleAlert size={18} aria-hidden />
                  {label('taskReadFailed')}
                </span>
                <Button variant="secondary" onClick={retryTask}>
                  <RotateCw size={15} aria-hidden />
                  {label('retry')}
                </Button>
              </div>
            ) : (
              <div role="status">
                <span className="sr-only">{label('taskLoading')}</span>
                <div className="td-placeholder" aria-hidden>
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            )}
          </div>
        )}
        {home && (
          <TeamFollowups
            counts={counts}
            team={team}
            onCommand={onCommand}
            onOpenSource={onOpenSource}
            onLocateTask={locate}
          >
            {(answer) => {
              return (
                <>
                  <div className="tb-bar">
                    <div className="tv-switch" role="group" aria-label={label('tasks')}>
                      <button
                        type="button"
                        ref={!nav.tree ? nav.switchButton : undefined}
                        aria-pressed={!nav.tree}
                        onClick={nav.showOverview}
                      >
                        {label('overview')}
                      </button>
                      <button
                        type="button"
                        ref={nav.tree ? nav.switchButton : undefined}
                        aria-pressed={nav.tree}
                        onClick={() => nav.showTree()}
                      >
                        {label('tree')}
                      </button>
                    </div>
                    <Button variant="ghost" onClick={() => setEditor({})}>
                      <Plus size={16} />
                      {label('create')}
                    </Button>
                    {!nav.tree && count > 0 && (
                      <Button
                        variant="ghost"
                        className="tv-closed"
                        aria-expanded={showClosed}
                        onClick={() => setShowClosed(!showClosed)}
                      >
                        {label('closedTasks')}
                        <span>{count}</span> <ChevronDown size={15} aria-hidden />
                      </Button>
                    )}
                  </div>
                  {!counts.all ? (
                    <p className="tb-empty">{label('empty')}</p>
                  ) : nav.tree ? (
                    <FullTree nav={nav} />
                  ) : (
                    <>
                      {overview.roots.nextCursor && counts.issues > 0 && (
                        <Attention counts={counts} nav={nav} />
                      )}
                      {!counts.openRoots && !showClosed && (
                        <p role="status" className="tb-empty">
                          {label('allClosed')}
                        </p>
                      )}
                      <Overview
                        team={team}
                        onCommand={onCommand}
                        onOpenSource={onOpenSource}
                        showClosed={showClosed}
                        answer={answer}
                        nav={nav}
                      />
                    </>
                  )}
                </>
              );
            }}
          </TeamFollowups>
        )}
        {task && current && (
          <article
            key={task.id}
            className="tb-task tb-current"
            tabIndex={-1}
            ref={(el) => register(task.id, el)}
            aria-label={task.title}
          >
            <div className="tb-bar tb-nav">
              <Button className="tb-back" variant="ghost" onClick={() => back()}>
                <ArrowLeft size={16} aria-hidden />
                <span>{nav.fromTree ? label('tree') : (parent?.title ?? label('tasks'))}</span>
              </Button>
              {parent && (
                <Button
                  variant="ghost"
                  onClick={() => (nav.fromTree ? locate(parent.id) : back(true))}
                >
                  <ListTree size={16} aria-hidden />
                  {nav.fromTree ? label('parentTask') : label(nav.tree ? 'tree' : 'tasks')}
                </Button>
              )}
            </div>
            <TaskDetail
              team={team}
              task={task}
              tasks={tasks}
              node={current}
              resultsComplete={!!results.data && !results.data.nextCursor}
              branch={branch}
              locate={locate}
              onCommand={onCommand}
              onOpenSource={onOpenSource}
              onRefresh={onRefresh}
              attempt={attempts.get(task.id)}
              send={send}
              onEdit={() => setEditor({ task })}
              onAddChild={() => setEditor({ parentTaskId: task.id })}
            />
            <PageEnd page={results} />
            {!parent && branch && task.status !== 'done' && (
              <RootSummary group={current} team={team} locate={locate} />
            )}
          </article>
        )}

        {task && current && branch && (
          <div className="tb-forest">
            {children.data && childRows(children.data.items)}
            <PageEnd page={children} title={task.title} />
            {current.closedChildCount > 0 && (
              <Button
                variant="ghost"
                className="tv-closed"
                aria-expanded={closed.enabled}
                onClick={() => {
                  const next = new Set(history);
                  if (!next.delete(task.id)) next.add(task.id);
                  setHistory(next);
                }}
              >
                {label('closedTasks')}
                <span>{current.closedChildCount}</span> <ChevronDown size={15} aria-hidden />
              </Button>
            )}
            {closed.enabled && closed.data && childRows(closed.data.items, true)}
            <PageEnd page={closed} title={task.title} />
          </div>
        )}
        {editor && (
          <TaskEditor
            key={editor.task?.version ?? 'new'}
            team={team}
            task={editor.task}
            parentTaskId={editor.parentTaskId}
            moreTasks={<PageEnd page={choices} />}
            onDispatch={send}
            onLocateTask={locate}
            onCommand={onCommand}
            onClose={() => setEditor(undefined)}
            onReload={(task) => setEditor({ task })}
          />
        )}
      </div>
    </ResultHost>
  );
}
