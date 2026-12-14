import type { Project } from '../../shared/types';
import { UNASSIGNED_SCOPE } from '../../shared/workspace-scope';
import { t } from '../i18n';
import { Button } from './ui/button';
import { Icon } from './Icon';
import { ProjectFolder } from './ProjectFolder';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';

interface Props {
  projects: Project[];
  project?: Project;
  draft: boolean;
  disabled: boolean;
  onSelect: (scope: string) => void;
  threadReady: boolean;
  needsProject: boolean;
  canAddProject: boolean;
  onAddProject: () => void;
}

export function WorkspaceStart({
  projects,
  project,
  draft,
  disabled,
  onSelect,
  threadReady,
  needsProject,
  canAddProject,
  onAddProject,
}: Props) {
  const chooseProject = draft && projects.length > 0;
  return (
    <div
      className="workspace-stage empty-state"
      data-testid="workspace-start"
      data-thread-ready={threadReady}
    >
      <span className="workspace-folder">
        <ProjectFolder projectId={project?.id} size={50} />
      </span>
      <h2>{t('conversation:start_with_an_idea')}</h2>
      {!project && <p>{t('conversation:start_without_project')}</p>}
      {needsProject && (
        <Button variant="ghost" onClick={onAddProject} disabled={!canAddProject}>
          <Icon name="plus" size={16} />
          {t('common:add_project')}
        </Button>
      )}
      {chooseProject && (
        <Select
          value={project?.id ?? UNASSIGNED_SCOPE}
          disabled={disabled}
          onValueChange={onSelect}
        >
          <SelectTrigger
            className="workspace-scope"
            aria-description={project?.rootPath}
            aria-label={t('shell:select_a_project')}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="workspace-scope-menu" align="center">
            {projects.map((entry) => (
              <SelectItem
                value={entry.id}
                key={entry.id}
                disabled={!entry.available}
                description={
                  entry.available ? entry.rootPath : t('common:project_directory_unavailable')
                }
              >
                {entry.name}
              </SelectItem>
            ))}
            <SelectItem value={UNASSIGNED_SCOPE}>{t('common:unassigned')}</SelectItem>
          </SelectContent>
        </Select>
      )}
    </div>
  );
}
