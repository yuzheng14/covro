import { Check, Clock3, ExternalLink } from 'lucide-react';
import type { Team, TeamEvidence, TeamTask } from '../../shared/teams';
import { unmetPrerequisites } from '../../shared/team-plan';
import { label } from './board';
import { evidenceLink, taskCaption } from './task-plan';
import './task-plan.css';

function Evidence({ item }: { item: TeamEvidence }) {
  const url = evidenceLink(item.url);
  if (!url) return <span>{label('linkUnavailable')}</span>;
  return (
    <a href={url.href} title={url.href} target="_blank" rel="noopener noreferrer">
      {url.host + (url.pathname === '/' ? '' : url.pathname)}
      <ExternalLink size={13} aria-hidden />
    </a>
  );
}

export function TaskPlan({
  team,
  task,
  tasks,
  locate,
  blockers = false,
}: {
  blockers?: boolean;
  team: Team;
  task: TeamTask;
  locate: (id: string) => void;
  tasks: Map<string, TeamTask>;
}) {
  const unmet = task.unmetDependencies ?? unmetPrerequisites(tasks, task.dependencies ?? []);
  return (
    <>
      {!blockers && task.deliverable && (
        <div className="tb-detail">
          <span>{label('deliverable')}</span>
          <div>{task.deliverable}</div>
        </div>
      )}
      {task.dependencies?.map(({ taskId, milestone }) => {
        const target = tasks.get(taskId);
        const missing = unmet.some((d) => d.taskId === taskId && d.milestone === milestone);
        if (blockers !== (missing && task.status !== 'done' && task.status !== 'cancelled'))
          return null;
        const proof = target?.evidence?.filter((item) => item.milestone === milestone);
        return (
          <div key={milestone + taskId} className="tb-detail">
            <span>{label('dependencies')}</span>
            <div className="tb-condition">
              {target ? (
                <button className="tb-target" type="button" onClick={() => locate(target.id)}>
                  {taskCaption(team, target)}
                </button>
              ) : (
                label('missingTask')
              )}
              <span className={missing ? 'tb-unmet' : 'tb-met'}>
                {missing ? <Clock3 size={14} aria-hidden /> : <Check size={14} aria-hidden />}
                {label(milestone)} ·{' '}
                {label(
                  missing
                    ? target?.status === 'cancelled'
                      ? 'cancelled'
                      : 'needsReview'
                    : 'verified',
                )}
              </span>
              {!missing && proof?.map((item, i) => <Evidence key={i} item={item} />)}
            </div>
          </div>
        );
      })}
      {!blockers && task.status !== 'done' && <TaskEvidence task={task} />}
    </>
  );
}

export function TaskEvidence({ task }: { task: TeamTask }) {
  return (
    <>
      {task.evidence?.map((item, i) => (
        <div key={i} className="tb-detail">
          <span>{label('evidence')}</span>
          <div className="tb-condition">
            {label(item.milestone)}
            <Evidence item={item} />
            {item.note}
          </div>
        </div>
      ))}
    </>
  );
}
