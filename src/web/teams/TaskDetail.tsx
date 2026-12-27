import type { ComponentProps } from 'react';
import { ArrowUpRight, ChevronRight, Pencil, Plus } from 'lucide-react';
import type { Team, TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { canOpen, label, memberName, type TeamBoardProps } from './board';
import { TaskState } from './TaskTree';
import { TaskDispatch } from './TaskDispatch';
import { TaskDecision } from './TaskDecision';
import { TaskPlan } from './TaskPlan';
import { TaskInbox } from './TaskInbox';
import { ResultList } from './ResultDetails';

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

function TaskResults({ task, ...props }: TeamBoardProps & { task: TeamTask }) {
  const results = props.team.results.filter((row) => row.taskId === task.id);
  return (['forYou', 'handoffs'] as const).map((section) => {
    const rows = results.filter((row) => (row.audience === 'user') === (section === 'forYou'));
    if (!rows.length) return null;
    return (
      <ResultList {...props} key={section} rows={rows} section={section}>
        {(open) => (
          <details className="tb-handoffs" data-section={section}>
            <summary>{label(section, { count: rows.length })}</summary>
            {rows.map((row) => (
              <button type="button" key={row.id} onClick={() => open(row)}>
                <strong>
                  {row.title}{' '}
                  {section !== 'handoffs' && row.version > row.readVersion && (
                    <span>{label('new')}</span>
                  )}{' '}
                  <ChevronRight size={15} />
                </strong>
              </button>
            ))}
          </details>
        )}
      </ResultList>
    );
  });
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
        <TaskDispatch team={team} task={task} attempt={attempt} send={send} onRefresh={onRefresh} />
      </div>
      <TaskInbox team={team} task={task} onOpenSource={onOpenSource} />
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
      </details>
    </>
  );
}
