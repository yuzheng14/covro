import { useState } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import type { SessionLoopTask } from '../../shared/session-loop';
import type { RunLoopOperation } from '../hooks/useSessionLoops';
import type { BackgroundTaskState } from '../hooks/useBackgroundTasks';
import { cloneProgress, cloneRunning, cloneProgressLabel } from '../lib/project-clone-labels';
import { Button } from './ui/button';
import { Icon } from './Icon';
import { ControlHint } from './ControlHint';
import { CommandDialog } from './CommandDialog';
import { LoopTasks } from './LoopTasks';
import './background-tasks.css';

export function BackgroundTasks({
  tasks,
  onDetails,
  runLoop,
  loopControlsDisabled,
  onOpenLoopThread,
}: {
  tasks: BackgroundTaskState;
  onDetails: (id: string) => void;
  runLoop: RunLoopOperation;
  loopControlsDisabled: (id: string) => boolean;
  onOpenLoopThread: (task: SessionLoopTask) => void;
}) {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<'clones' | 'loops'>('clones');
  const running = tasks.jobs.filter(cloneRunning).length;
  const details = (id: string) => {
    setOpen(false);
    tasks.dismiss();
    onDetails(id);
  };
  return (
    <>
      <ControlHint asChild content={t('sidebar:background_tasks')} side="right" suppressed={open}>
        <Button
          className="navigation-action"
          variant="ghost"
          size="icon"
          aria-label={t('sidebar:background_tasks')}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            tasks.refresh();
            setSection('clones');
            setOpen(true);
          }}
        >
          <Icon name={running ? 'loader' : 'archive'} size={18} />
          <span className="navigation-label">{t('sidebar:tasks')}</span>
          {running > 0 && <span className="navigation-count">{running}</span>}
        </Button>
      </ControlHint>
      <CommandDialog
        portal
        open={open}
        className="background-tasks-dialog"
        title={t('sidebar:background_tasks')}
        onClose={() => setOpen(false)}
      >
        <div className="background-task-sections" role="group" aria-label={t('sidebar:tasks')}>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={section === 'clones'}
            onClick={() => setSection('clones')}
          >
            {t('sidebar:clone_tasks')}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={section === 'loops'}
            onClick={() => setSection('loops')}
          >
            {t('sidebar:loop_tasks')}
          </Button>
        </div>
        {open && section === 'loops' ? (
          <LoopTasks
            run={runLoop}
            controlsDisabled={loopControlsDisabled}
            onOpenThread={(task) => {
              setOpen(false);
              onOpenLoopThread(task);
            }}
          />
        ) : (
          <>
            {tasks.error && (
              <div role="alert" className="task-error">
                {t('sidebar:tasks_connection_lost')}
                <Button variant="ghost" size="sm" onClick={tasks.refresh}>
                  {t('errors:refresh_status')}
                </Button>
              </div>
            )}
            {!tasks.error && !tasks.jobs.length && (
              <p className="subtle">{t('sidebar:tasks_empty')}</p>
            )}
            <ul className="background-task-list">
              {tasks.jobs.map((job) => (
                <li key={job.id} data-state={job.status}>
                  <button className="background-task-row" onClick={() => details(job.id)}>
                    <Icon
                      name={
                        cloneRunning(job)
                          ? 'loader'
                          : job.status === 'completed'
                            ? 'check'
                            : 'alert'
                      }
                      size={18}
                    />
                    <span>
                      <strong>{job.name || job.path.split(/[/\\]/).filter(Boolean).at(-1)}</strong>
                      <span>{cloneProgressLabel(job)}</span>
                      <code>{job.path}</code>
                    </span>
                    <Icon name="chevron" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </CommandDialog>
      {tasks.notice &&
        createPortal(
          <div className="background-task-notice" role="status" aria-live="polite">
            <span>
              {tasks.notice.name || t('sidebar:import_clone')} · {cloneProgress(tasks.notice)}
            </span>
            <Button variant="ghost" size="sm" onClick={() => details(tasks.notice!.id)}>
              {t('sidebar:tasks_view')}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('common:close')}
              onClick={tasks.dismiss}
            >
              <Icon name="close" size={14} />
            </Button>
          </div>,
          document.body,
        )}
    </>
  );
}
