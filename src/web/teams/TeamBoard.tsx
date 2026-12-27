import { useState } from 'react';
import { ArrowLeft, Plus, ListTree } from 'lucide-react';
import type { TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { label, type TeamBoardProps } from './board';
import { taskForest } from './task-tree';
import { useTaskTree, TaskRow, RootSummary } from './TaskTree';
import { useTaskDispatch } from './TaskDispatch';
import { TeamFollowups } from './TeamFollowups';
import { TaskEditor } from './TaskEditor';
import { boardView, overviewGroups } from './board-view';
import { Overview, FullTree } from './BoardViews';
import { TaskDetail } from './TaskDetail';
import './team-board.css';

export type { TeamBoardProps } from './board';

export function TeamBoard(props: TeamBoardProps) {
  return <Board key={props.team.id} {...props} />;
}

function Board({ team, onCommand, onOpenSource, onRefresh }: TeamBoardProps) {
  const { attempts, send } = useTaskDispatch(team, onCommand);
  const [editor, setEditor] = useState<{ task?: TeamTask; parentTaskId?: string }>();
  const tasks = new Map(team.tasks.map((task) => [task.id, task]));

  const forest = taskForest(team, tasks);
  const nav = useTaskTree(team, forest);
  const { current, parent, visible, group, locate, register, back } = nav;
  const task = current?.task;
  const branch = !!current?.children.length;
  const home = !task;
  const [showClosed, setShowClosed] = useState(false);
  // Keep the last opened delivery mounted for native dialog focus restoration,
  // but only for this visit to the overview.
  const [recent, setRecent] = useState<string>();
  if (recent && (!home || nav.tree)) setRecent(undefined);
  return (
    <div
      className="team-board tb-browser"
      onKeyDown={(event) => {
        if (
          task &&
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          !event.nativeEvent.isComposing &&
          (event.target as HTMLElement).closest('dialog') === event.currentTarget.closest('dialog')
        ) {
          event.preventDefault();
          event.stopPropagation();
          back();
        }
      }}
    >
      {home && (
        <TeamFollowups
          team={team}
          onCommand={onCommand}
          onOpenSource={onOpenSource}
          onLocateTask={locate}
        >
          {(data, answer) => {
            const view = boardView(forest, data);
            const { groups, count, expanded } = overviewGroups(view, showClosed, recent);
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
                      aria-expanded={expanded}
                      onClick={() => {
                        if (expanded) setRecent(undefined);
                        setShowClosed(!expanded);
                      }}
                    >
                      {label(expanded ? 'hideClosed' : 'showClosed')}
                      <span>{count}</span>
                    </Button>
                  )}
                </div>
                {!team.tasks.length && <p className="tb-empty">{label('empty')}</p>}
                {nav.tree && forest.length ? (
                  <FullTree forest={forest} view={view} nav={nav} />
                ) : (
                  <Overview
                    team={team}
                    onCommand={onCommand}
                    onOpenSource={onOpenSource}
                    view={{ ...view, groups }}
                    recent={recent}
                    onRead={setRecent}
                    answer={answer}
                    nav={nav}
                  />
                )}
              </>
            );
          }}
        </TeamFollowups>
      )}
      {task && (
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
          {group && branch && <RootSummary group={group} team={team} locate={locate} />}
        </article>
      )}
      {!home && !!visible.length && (
        <div className="tb-forest">
          {visible.map((row) => (
            <TaskRow key={row.task.id} row={row} locate={locate} register={register} />
          ))}
        </div>
      )}
      {editor && (
        <TaskEditor
          key={editor.task?.version ?? 'new'}
          team={team}
          task={editor.task}
          parentTaskId={editor.parentTaskId}
          onDispatch={send}
          onLocateTask={locate}
          onCommand={onCommand}
          onClose={() => setEditor(undefined)}
          onReload={(task) => setEditor({ task })}
        />
      )}
    </div>
  );
}
