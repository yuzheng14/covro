import { useState } from 'react';
import { ArrowUpRight, ChevronRight, MessageCircleQuestion, Plus } from 'lucide-react';
import type { Team, TeamTask } from '../../shared/teams';
import { Button } from '../components/ui/button';
import { canOpen, label, memberName, type TeamBoardProps } from './board';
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

function Board({ team, onCommand, onOpenSource }: TeamBoardProps) {
  const [editor, setEditor] = useState<TeamTask | 'new'>();
  const questions = team.tasks.filter((task) => task.waiting?.kind === 'user');
  return (
    <div className="team-board">
      <div className="tb-highlights">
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
        <Results team={team} onCommand={onCommand} onOpenSource={onOpenSource} />
      </div>
      <div className="tb-bar">
        <h2>{label('tasks')}</h2>
        <Button variant="secondary" onClick={() => setEditor('new')}>
          <Plus size={16} />
          {label('create')}
        </Button>
      </div>
      {!team.tasks.length && <p className="tb-empty">{label('empty')}</p>}
      {team.tasks.map((task) => {
        const owner = team.members.find((m) => m.threadId === task.assigneeThreadId);
        const { source, available, text } = taskLink(team, task, task.waiting?.kind === 'user');
        return (
          <article className="tb-task" key={task.id}>
            <button
              className="tb-edit"
              type="button"
              onClick={() => setEditor(task)}
              aria-label={label('editTask', { title: task.title })}
            >
              <span className="tb-line">
                <strong>{task.title}</strong>
                <span className="tb-state" data-state={task.status}>
                  {label(task.waiting?.kind ?? task.status)}
                </span>
                {task.assigneeThreadId && (
                  <span className="tb-owner">{memberName(team, task.assigneeThreadId)}</span>
                )}
              </span>
              {task.waiting?.kind === 'other' && (
                <span className="tb-block">
                  {task.waiting.target} · {task.waiting.reason}
                </span>
              )}
              <ChevronRight size={16} />
            </button>
            <div className="tb-links">
              {task.nextStep && <span>{label('nextStep', { step: task.nextStep })}</span>}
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
              <button type="button" disabled={!available} onClick={() => onOpenSource(source)}>
                {text}
                {available && <ArrowUpRight size={14} />}
              </button>
            </div>
          </article>
        );
      })}
      {editor && (
        <TaskEditor
          key={editor === 'new' ? 'new' : editor.version}
          team={team}
          task={editor === 'new' ? undefined : editor}
          onCommand={onCommand}
          onClose={() => setEditor(undefined)}
          onReload={setEditor}
        />
      )}
    </div>
  );
}
