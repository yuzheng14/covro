import { isUserWaiting } from '../../shared/teams';
import { useState } from 'react';
import { ArrowUpRight, MessageCircleQuestion, Plus } from 'lucide-react';
import type { Team, TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { canOpen, label, type TeamBoardProps } from './board';
import { taskForest, visibleRows } from './task-tree';
import { useTaskTree, TaskHeading, RootSummary } from './TaskTree';
import { TaskDispatch, useTaskDispatch } from './TaskDispatch';
import { TaskPlan } from './TaskPlan';
import { TaskEditor } from './TaskEditor';
import { Results } from './ResultDetails';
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
  const { expanded, toggle, locate, register } = useTaskTree(team);
  const forest = taskForest(team, tasks);
  const questions = team.tasks.filter((task) => isUserWaiting(task.waiting));
  return (
    <div className="team-board">
      <div className="tb-highlights">
        {/* Replace the question section with TeamFollowups({team,onCommand,onOpenSource,onLocateTask:locate}). */}
        {questions.length > 0 && (
          <section className="tb-questions">
            <h3>
              <MessageCircleQuestion size={16} />
              {label('user')}
            </h3>
            {questions.map((task) => {
              const { source, available, text } = taskLink(team, task);
              return (
                <button
                  key={task.id}
                  type="button"
                  disabled={!available}
                  onClick={() => onOpenSource(source)}
                >
                  <strong>{task.waiting!.reason}</strong>
                  <span>
                    {task.title} · {text} {available && <ArrowUpRight size={14} />}
                  </span>
                </button>
              );
            })}
          </section>
        )}
        <Results
          team={{ ...team, results: team.results.filter((item) => item.audience === 'user') }}
          onCommand={onCommand}
          onOpenSource={onOpenSource}
        />
      </div>
      <div className="tb-bar">
        <h2>{label('tasks')}</h2>
        <Button variant="secondary" onClick={() => setEditor({})}>
          <Plus size={16} />
          {label('create')}
        </Button>
      </div>
      {!team.tasks.length && <p className="tb-empty">{label('empty')}</p>}
      <div className="tb-forest">
        {forest.map((group) => (
          <section
            className="tb-root"
            key={group.root.id}
            data-expanded={(group.rows.length > 1 && expanded.has(group.root.id)) || undefined}
          >
            {visibleRows(group.rows, expanded).map(({ task, depth, children }) => {
              const owner = team.members.find((m) => m.threadId === task.assigneeThreadId);
              const { source, available, text } = taskLink(
                team,
                task,
                task.waiting?.kind === 'user',
              );
              return (
                <article
                  className="tb-task"
                  key={task.id}
                  tabIndex={-1}
                  ref={(el) => register(task.id, el)}
                  aria-label={task.title}
                  data-subtask={depth > 0 || undefined}
                  style={{ marginInlineStart: Math.min(depth, 3) * 14 }}
                >
                  <TaskHeading
                    task={task}
                    team={team}
                    children={children}
                    expanded={expanded.has(task.id)}
                    toggle={() => toggle(task.id)}
                    edit={() => setEditor({ task })}
                  />
                  {depth === 0 && children.length > 0 && (
                    <RootSummary group={group} team={team} locate={locate} />
                  )}
                  {(!children.length || expanded.has(task.id)) && (
                    <>
                      {task.waiting &&
                        (task.waiting.kind === 'other' ||
                          (isUserWaiting(task.waiting) && depth > 0)) && (
                          <div className="tb-block">
                            {task.waiting.kind === 'other' && task.waiting.target + ' · '}
                            {task.waiting.reason}
                          </div>
                        )}
                      {task.deferredUntil && (
                        <div className="tb-block">
                          {label('deferDate', { date: task.deferredUntil })}
                        </div>
                      )}
                      <TaskPlan team={team} task={task} tasks={tasks} locate={locate} />
                      <div className="tb-links">
                        {task.nextStep && <span>{label('nextStep', { step: task.nextStep })}</span>}
                        <TaskDispatch
                          team={team}
                          task={task}
                          attempt={attempts.get(task.id)}
                          send={send}
                          onRefresh={onRefresh}
                        />
                        {owner?.available && owner.threadId !== source.threadId && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenSource({ threadId: owner.threadId, projectId: owner.projectId })
                            }
                          >
                            {label('ownerSession')} <ArrowUpRight size={14} />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={!available}
                          onClick={() => onOpenSource(source)}
                        >
                          {text}
                          {available && <ArrowUpRight size={14} />}
                        </button>
                        {!['done', 'cancelled'].includes(task.status) && (
                          <button
                            type="button"
                            onClick={() => setEditor({ parentTaskId: task.id })}
                          >
                            <Plus size={14} aria-hidden /> {label('addChild')}
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </section>
        ))}
      </div>
      {editor && (
        <TaskEditor
          key={editor.task?.version ?? 'new'}
          team={team}
          task={editor.task}
          parentTaskId={editor.parentTaskId}
          onDispatch={send}
          onParentSaved={locate}
          onCommand={onCommand}
          onClose={() => setEditor(undefined)}
          onReload={(task) => setEditor({ task })}
        />
      )}
    </div>
  );
}
