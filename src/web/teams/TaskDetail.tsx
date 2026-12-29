import { useState, type ComponentProps } from 'react';
import { ArrowUpRight, Info, Pencil, Plus } from 'lucide-react';
import type { TeamNode } from '../../shared/team-pages';
import { isUserWaiting, type Team, type TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { canOpen, label, memberName, type TeamBoardProps } from './board';
import { TaskState } from './TaskTree';
import { TaskDispatch } from './TaskDispatch';
import { TaskDecision, DecisionNotice, FeedbackHandler } from './TaskDecision';
import type { DecisionOutcome } from './DecisionDialog';
import { TaskEvidence, TaskPlan } from './TaskPlan';
import { TaskInbox } from './TaskInbox';
import { TaskSection } from './TaskSection';
import { ProgressLog } from './ProgressLog';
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
    resultsComplete: boolean;
    node: TeamNode;
    locate: (id: string) => void;
    onEdit: () => void;
    onAddChild: () => void;
  };

export function TaskDetail({
  team,
  task,
  tasks,
  branch,
  resultsComplete,
  node,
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
  const decision = isUserWaiting(task.waiting);
  const feedback = task.decisions?.at(-1);
  const [outcome, setOutcome] = useState<DecisionOutcome>();
  const showProgress = active && (task.waiting?.kind !== 'user' || decision);
  const discussion = (task.waiting?.kind === 'user' || !!task.decisions?.length) && (
    <TaskDecision
      team={team}
      task={task}
      onCommand={onCommand}
      onOpenSource={onOpenSource}
      onOutcome={setOutcome}
    />
  );
  const dispatch = (
    <TaskDispatch team={team} task={task} attempt={attempt} send={send} onRefresh={onRefresh} />
  );
  const showDispatch =
    active &&
    (task.status === 'assigned' ||
      !!attempt?.sending ||
      (task.dispatch && task.dispatch.status !== 'delivered'));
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
      <div className="tb-bar td-title">
        <h2 className="tb-heading">
          <strong>{task.title}</strong>
          {!decision && <TaskState task={task} />}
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
      {active && task.waiting?.kind === 'other' && (
        <div className="tb-block">
          <strong>{task.waiting.target}</strong> · {task.waiting.reason}
        </div>
      )}
      {active && task.deferredUntil && (
        <div className="tb-block">{label('deferDate', { date: task.deferredUntil })}</div>
      )}
      {decision && discussion}
      {!decision &&
        active &&
        feedback?.audience === 'user' &&
        feedback.handlerThreadId === task.assigneeThreadId &&
        (task.decisionPending || (task.status === 'in_progress' && feedback.acceptedVersion)) && (
          <FeedbackHandler team={team} task={task} decision={feedback} />
        )}
      {active && !!task.dependencies?.length && (
        <TaskPlan blockers team={team} task={task} tasks={tasks} locate={locate} />
      )}
      {active && outcome && <DecisionNotice title={task.title} outcome={outcome} />}
      {showProgress && task.nextStep && <TaskProgress text={task.nextStep} />}
      <ProgressLog node={node} />
      {showDispatch && <div className="tb-links">{dispatch}</div>}
      {task.status === 'done' && <TaskEvidence task={task} />}
      <TaskInbox
        team={team}
        task={task}
        resultsComplete={resultsComplete}
        onCommand={onCommand}
        onOpenSource={onOpenSource}
      >
        {!decision && discussion}
      </TaskInbox>
      <TaskSection className="tb-info" title={label('taskInfo')} icon={Info}>
        {!showProgress && task.nextStep && (
          <div className="tb-detail">
            <span>{label('lastProgress')}</span>
            <div>
              <TaskProgress text={task.nextStep} />
            </div>
          </div>
        )}
        {!showDispatch && task.dispatch && <div className="tb-links">{dispatch}</div>}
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
