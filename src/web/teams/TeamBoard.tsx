import { useState } from 'react';
import { ArrowUpRight, ArrowLeft, Pencil, Plus, ListTree } from 'lucide-react';
import type { Team, TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { canOpen, label, memberName, type TeamBoardProps } from './board';
import { taskForest } from './task-tree';
import { useTaskTree, TaskRow, TaskState, RootSummary } from './TaskTree';
import { TaskDispatch, useTaskDispatch } from './TaskDispatch';
import { TeamFollowups, TaskDecision } from './TeamFollowups';
import { TaskPlan } from './TaskPlan';
import { TaskEditor } from './TaskEditor';
import { Results, TaskResults } from './ResultDetails';
import './team-board.css';

export type { TeamBoardProps } from './board';

export function TeamBoard(props: TeamBoardProps) {
  return <Board key={props.team.id} {...props} />;
}

function taskLink(team: Team, task: TeamTask, original = false) {
  const report = original ? undefined : task.waiting?.source;
  const source = report ?? task.source;
  const available = canOpen(team, source);
  let text = label('source');
  if (!available) text = label('sourceUnavailable');
  else if (report?.itemId) text = label('question');
  else if (report?.turnId) text = label('reportedTurn');
  return { source, available, text };
}

function Board({ team, onCommand, onOpenSource, onRefresh }: TeamBoardProps) {
  const { attempts, send } = useTaskDispatch(team, onCommand);
  const [editor, setEditor] = useState<{ task?: TeamTask; parentTaskId?: string }>();
  const tasks = new Map(team.tasks.map((task) => [task.id, task]));

  const forest = taskForest(team, tasks);
  const { current, parent, visible, group, locate, register, back } = useTaskTree(team, forest);
  const task = current?.task;
  const branch = !!current?.children.length;
  const owner = team.members.find((m) => m.threadId === task?.assigneeThreadId);
  const link = task && taskLink(team, task, task.waiting?.kind === 'user');
  const active = task && task.status !== 'done' && task.status !== 'cancelled';
  const addChild = active && (
    <Button
      variant="ghost"
      size={branch ? 'icon' : 'sm'}
      aria-label={label('addChild')}
      onClick={() => setEditor({ parentTaskId: task.id })}
    >
      <Plus size={16} aria-hidden />
      {!branch && label('addChild')}
    </Button>
  );
  const home = !task;
  const priority = forest.some(({ groups }) => groups.questions.length || groups.deliveries.length);
  const highlights = home && (
    <div key="followups" className="tb-highlights">
      <TeamFollowups
        team={team}
        onCommand={onCommand}
        onOpenSource={onOpenSource}
        onLocateTask={locate}
      />
      <Results team={team} onCommand={onCommand} onOpenSource={onOpenSource} />
    </div>
  );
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
      {priority && highlights}
      {home && (
        <>
          <div className="tb-bar">
            <h2>{label('tasks')}</h2>
            <Button variant="ghost" onClick={() => setEditor({})}>
              <Plus size={16} />
              {label('create')}
            </Button>
          </div>
          {!team.tasks.length && <p className="tb-empty">{label('empty')}</p>}
        </>
      )}
      {task && link && (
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
              <span>{parent?.title ?? label('tasks')}</span>
            </Button>
            {parent && (
              <Button variant="ghost" onClick={() => back(true)}>
                <ListTree size={16} aria-hidden />
                {label('tasks')}
              </Button>
            )}
          </div>
          <div className="tb-bar">
            <h2 className="tb-heading">
              <strong>{task.title}</strong>
              <TaskState task={task} />
            </h2>
            <div className="tb-tools">
              {branch && addChild}
              <Button
                variant="ghost"
                className="tb-edit"
                size="icon"
                aria-label={label('editTask', { title: task.title })}
                onClick={() => setEditor({ task })}
              >
                <Pencil size={16} aria-hidden />
              </Button>
            </div>
          </div>
          {(!branch || active) && task.nextStep && <p className="tb-next">{task.nextStep}</p>}
          {task.waiting?.kind === 'other' && (
            <div className="tb-block">
              {task.waiting.target} · {task.waiting.reason}
            </div>
          )}
          {task.deferredUntil && (
            <div className="tb-block">{label('deferDate', { date: task.deferredUntil })}</div>
          )}
          <div className="tb-links">
            <TaskDispatch
              team={team}
              task={task}
              attempt={attempts.get(task.id)}
              send={send}
              onRefresh={onRefresh}
            />
          </div>
          <TaskDecision team={team} task={task} onCommand={onCommand} onOpenSource={onOpenSource} />
          <TaskResults team={team} task={task} onCommand={onCommand} onOpenSource={onOpenSource} />
          <details className="tb-info" open={!branch}>
            <summary>{label('taskDetails')}</summary>
            {branch && !active && task.nextStep && <p className="tb-next">{task.nextStep}</p>}
            <div className="tb-detail">
              <span>{label('assignee')}</span>
              <div>{memberName(team, task.assigneeThreadId)}</div>
            </div>
            <TaskPlan team={team} task={task} tasks={tasks} locate={locate} />
            <div className="tb-links">
              {owner?.available && owner.threadId !== link.source.threadId && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenSource({ threadId: owner.threadId, projectId: owner.projectId })
                  }
                >
                  {label('ownerSession')} <ArrowUpRight size={14} aria-hidden />
                </button>
              )}
              <button
                type="button"
                disabled={!link.available}
                onClick={() => onOpenSource(link.source)}
              >
                {link.text} <ArrowUpRight size={14} aria-hidden />
              </button>
              {!branch && addChild}
            </div>
          </details>
          {group && branch && <RootSummary group={group} team={team} locate={locate} />}
        </article>
      )}
      {!!visible.length && (
        <div className="tb-forest" data-home={home || undefined}>
          {visible.map((row) => (
            <TaskRow key={row.task.id} row={row} locate={locate} register={register} />
          ))}
        </div>
      )}
      {!priority && highlights}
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
