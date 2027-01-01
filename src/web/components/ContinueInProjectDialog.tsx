import { FolderInput, FolderPlus } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { Operation, Project, ThreadSummary } from '../../shared/types';
import { t } from '../i18n';
import { useProjectDialog } from '../hooks/useProjectDialog';
import { destinationProjects } from '../lib/destination-projects';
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
  const dialog = useProjectDialog('input[type="radio"]:enabled');
  const [query, setQuery] = useState('');
  const submitting = useRef(false);
  const [selection, setSelection] = useState<string>();
  const [pending, setPending] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [error, setError] = useState<string>();
  const choices = destinationProjects(projects, source.projectId, query);
  const target = choices.find((project) => project.id === selection);
  const locked = pending || unknown;
  const blocked = locked || !target?.available || Boolean(disabledReason);

  useLayoutEffect(() => {
    const checked = dialog.current?.querySelector<HTMLInputElement>('input:checked');
    checked?.focus({ preventScroll: true });
    checked?.closest('label')?.scrollIntoView({ block: 'nearest' });
  }, [dialog, target?.id]);

  function select(id: string) {
    setSelection(id);
    setError(undefined);
  }

  function search(value: string) {
    setQuery(value);
    setSelection(undefined);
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
                className="ui-button"
                variant="ghost"
                size="sm"
                disabled={locked || Boolean(disabledReason)}
                onClick={() =>
                  onAdd((id) => {
                    setQuery('');
                    select(id);
                  })
                }
              >
                <FolderPlus size={16} aria-hidden />
                {t('common:add_project')}
              </Button>
            </div>
            <input
              type="search"
              className="ui-input continue-search"
              aria-label={t('sidebar:continue_search')}
              placeholder={t('sidebar:continue_search')}
              autoComplete="off"
              value={query}
              disabled={locked}
              onChange={(event) => search(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                if (event.key === 'Escape' && query) {
                  event.preventDefault();
                  event.stopPropagation();
                  search('');
                } else if (event.key === 'Enter' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  dialog.current
                    ?.querySelector<HTMLInputElement>('input[type="radio"]:enabled')
                    ?.focus();
                }
              }}
            />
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
                    <bdi>{project.name}</bdi>
                    {project.available ? (
                      <small dir="ltr">{project.canonicalRoot}</small>
                    ) : (
                      <small>{t('common:project_directory_unavailable')}</small>
                    )}
                  </span>
                </label>
              ))}
              {!choices.length && (
                <p role="status">
                  {t(query.trim() ? 'sidebar:continue_no_match' : 'sidebar:continue_empty')}
                </p>
              )}
            </div>
          </div>
          <p id="continue-warning" className="continue-warning">
            {t('sidebar:continue_context')}
          </p>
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
          <Button className="ui-button" variant="secondary" onClick={onClose}>
            {locked ? t('common:close') : t('common:cancel')}
          </Button>
          {!unknown && (
            <Button
              className="ui-button"
              type="submit"
              aria-describedby="continue-note continue-warning"
              disabled={blocked}
              aria-busy={pending}
            >
              {pending ? t('sidebar:creating') : t('sidebar:continue_create')}
            </Button>
          )}
        </div>
      </form>
    </dialog>
  );
}
