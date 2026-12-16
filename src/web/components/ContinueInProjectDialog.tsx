import { FolderInput, FolderPlus } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { Operation, Project, ThreadSummary } from '../../shared/types';
import { t } from '../i18n';
import { HttpError } from '../lib/api';
import { errorMessage } from '../lib/error-message';
import { readableError } from '../lib/utils';
import { Icon } from './Icon';
import { ProjectFormError } from './ProjectFormError';
import { Button } from './ui/button';
import './project-dialog.css';
import './continue-in-project.css';

export function ContinueInProjectDialog({
  source,
  projects,
  disabledReason,
  onAdd,
  onContinue,
  onClose,
}: {
  source: ThreadSummary;
  projects: Project[];
  disabledReason?: string;
  onAdd: (select: (id: string) => void) => void;
  onContinue: (projectId: string) => Promise<Operation | undefined>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [selection, setSelection] = useState<string>();
  const [pending, setPending] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [error, setError] = useState<string>();
  const origin = projects.find((project) => project.id === source.projectId);
  const choices = projects.filter(
    (project) => project.id !== source.projectId && project.canonicalRoot !== origin?.canonicalRoot,
  );
  const target = choices.find((project) => project.id === selection);
  const locked = pending || unknown;
  const blocked = locked || !target?.available || Boolean(disabledReason);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector<HTMLInputElement>('input:enabled')?.focus();
    return () => element.close();
  }, []);

  useLayoutEffect(() => {
    dialog.current
      ?.querySelector('input:checked')
      ?.closest('label')
      ?.scrollIntoView({ block: 'nearest' });
  }, [target?.id]);

  function select(id: string) {
    setSelection(id);
    setError(undefined);
  }

  async function submit() {
    if (blocked || !target || submitting.current) return;
    submitting.current = true;
    setPending(true);
    setError(undefined);
    try {
      const op = await onContinue(target.id);
      if (op?.status === 'acknowledged') onClose();
      else if (op?.status === 'failed' && op.error) setError(errorMessage(op.error));
      else setUnknown(true);
    } catch (problem) {
      if (problem instanceof HttpError && problem.problem.code === 'RESULT_UNKNOWN')
        setUnknown(true);
      else setError(readableError(problem));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="project-dialog project-manager continue-dialog"
      aria-labelledby="continue-heading"
      aria-describedby="continue-note"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="project-dialog-heading">
        <div>
          <FolderInput size={20} aria-hidden />
          <h2 id="continue-heading">{t('sidebar:continue_in_project')}</h2>
        </div>
        <Button variant="ghost" size="icon" aria-label={t('common:close')} onClick={onClose}>
          <Icon name="close" size={17} />
        </Button>
      </div>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="project-dialog-body">
          <div>
            <strong className="continue-title">{source.title}</strong>
            <p id="continue-note">{t('sidebar:continue_history')}</p>
          </div>
          <div>
            <div className="continue-projects-heading">
              <strong id="continue-projects-label">{t('sidebar:continue_target')}</strong>
              <Button
                variant="ghost"
                size="sm"
                disabled={locked || Boolean(disabledReason)}
                onClick={() => onAdd(select)}
              >
                <FolderPlus size={16} aria-hidden />
                {t('common:add_project')}
              </Button>
            </div>
            <div
              className="continue-projects"
              role="radiogroup"
              aria-labelledby="continue-projects-label"
            >
              {choices.map((project) => (
                <label key={project.id}>
                  <input
                    type="radio"
                    name="target"
                    value={project.id}
                    checked={project.id === selection}
                    disabled={locked || !project.available}
                    onChange={() => select(project.id)}
                  />
                  <span>
                    {project.name}
                    <small>
                      {project.available
                        ? project.canonicalRoot
                        : t('common:project_directory_unavailable')}
                    </small>
                  </span>
                </label>
              ))}
              {!choices.some((project) => project.available) && (
                <p>{t('sidebar:continue_empty')}</p>
              )}
            </div>
          </div>
          <p className="continue-warning">{t('sidebar:continue_context')}</p>
          {unknown ? (
            <ProjectFormError
              message={t('sidebar:continue_unknown', {
                project: target?.name ?? t('sidebar:continue_target'),
              })}
            />
          ) : (
            !pending &&
            (error || disabledReason || (selection && !target?.available)) && (
              <ProjectFormError
                message={error ?? disabledReason ?? t('errors:PROJECT_UNAVAILABLE')}
              />
            )
          )}
        </div>
        <div className="project-dialog-actions">
          <Button variant="secondary" onClick={onClose}>
            {locked ? t('common:close') : t('common:cancel')}
          </Button>
          {!unknown && (
            <Button type="submit" disabled={blocked} aria-busy={pending}>
              {pending ? t('sidebar:creating') : t('sidebar:continue_create')}
            </Button>
          )}
        </div>
      </form>
    </dialog>
  );
}
