import { History } from 'lucide-react';
import type { TeamNode } from '../../shared/team-pages';
import { formatDate } from '../i18n';
import { label } from './board';
import { PageEnd, usePage } from './pages';
import { TaskSection } from './TaskSection';
import { TaskProgress } from './TaskProgress';
import './progress-log.css';

export function ProgressLog({ node }: { node: TeamNode }) {
  const { task } = node;
  if (
    !node.hasProgress ||
    node.counts.issues ||
    task.deferredUntil ||
    task.status === 'done' ||
    task.status === 'cancelled'
  )
    return null;
  return (
    <TaskSection className="tb-progress-log" title={label('progressLog')} icon={History}>
      <Entries task={task} />
    </TaskSection>
  );
}

// TaskSection mounts the list only on demand. Updates never send result receipts.
function Entries({ task }: Pick<TeamNode, 'task'>) {
  const rootTaskId = task.id;
  const page = usePage('progress', { rootTaskId, limit: 10 });
  const latest = page.data?.items[0];
  const repeatsSummary = latest?.taskId === rootTaskId && latest.note === task.nextStep;
  return (
    <>
      <ol data-repeats-summary={repeatsSummary || undefined}>
        {page.data?.items.map((entry) => {
          const date = new Date(entry.recordedAt);
          return (
            <li key={entry.taskId + ':' + entry.version}>
              <div>
                <time dateTime={date.toISOString()}>
                  {formatDate(date, {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </time>
                {entry.taskId !== rootTaskId && <strong>{entry.title}</strong>}
              </div>
              <TaskProgress text={entry.note} />
            </li>
          );
        })}
      </ol>
      <PageEnd page={page} />
    </>
  );
}
