import type { ComponentProps } from 'react';
import { ArrowUpRight, Pencil, Plus } from 'lucide-react';
import type { Team, TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { canOpen, label, memberName, type TeamBoardProps } from './board';
import { TaskState } from './TaskTree';
import { TaskDispatch } from './TaskDispatch';
import { TaskDecision } from './TaskDecision';
import { TaskPlan } from './TaskPlan';
import { TaskInbox } from './TaskInbox';
import { TaskSection } from './TaskSection';
import { TaskProgress } from './TaskProgress';
import './task-detail.css';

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

type TaskDetailProps = TeamBoardProps &
  ComponentProps<typeof TaskDispatch> & {
    tasks: Map<string, TeamTask>;
    branch: boolean;
    locate: (id: string) => void;
    onEdit: () => void;
    onAddChild: () => void;
  };

export function TaskDetail({
  team,
  task,
  tasks,
  branch,
  locate,
  onCommand,
  onOpenSource,
  onRefresh,
  attempt,
  send,
  onEdit,
  onAddChild,
}: TaskDetailProps) {
  const owner = team.members.find((m) => m.threadId === task.assigneeThreadId);
  const link = taskLink(team, task, task.waiting?.kind === 'user');
  const active = task.status !== 'done' && task.status !== 'cancelled';
  const addChild = active && (
    <Button
      variant="ghost"
      size={branch ? 'icon' : 'sm'}
      aria-label={label('addChild')}
      onClick={onAddChild}
    >
      <Plus size={16} aria-hidden />
      {!branch && label('addChild')}
    </Button>
  );
  return (
    <>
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
            onClick={onEdit}
          >
            <Pencil size={16} aria-hidden />
          </Button>
        </div>
      </div>
      {task.nextStep && <TaskProgress text={task.nextStep} />}
      {task.waiting?.kind === 'other' && (
        <div className="tb-block">
          {task.waiting.target} · {task.waiting.reason}
        </div>
      )}
      {task.deferredUntil && (
        <div className="tb-block">{label('deferDate', { date: task.deferredUntil })}</div>
      )}
      <div className="tb-links">
        <TaskDispatch team={team} task={task} attempt={attempt} send={send} onRefresh={onRefresh} />
      </div>
      <TaskDecision team={team} task={task} onCommand={onCommand} onOpenSource={onOpenSource} />
      <TaskInbox team={team} task={task} onCommand={onCommand} onOpenSource={onOpenSource} />
      <TaskSection
        className="tb-info"
        title={label('taskDetails')}
        defaultOpen={
          !branch && !task.inbox?.length && !team.results.some((row) => row.taskId === task.id)
        }
      >
        <div className="tb-detail">
          <span>{label('assignee')}</span>
          <div>{memberName(team, task.assigneeThreadId)}</div>
        </div>
        <TaskPlan team={team} task={task} tasks={tasks} locate={locate} />
        <div className="tb-links">
          {owner?.available && owner.threadId !== link.source.threadId && (
            <button
              type="button"
              onClick={() => onOpenSource({ threadId: owner.threadId, projectId: owner.projectId })}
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
      </TaskSection>
    </>
  );
}
