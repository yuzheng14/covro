import type { ShellTarget } from '../../shared/shell';
import type { Project, ThreadView } from '../../shared/types';
import { UNASSIGNED_SCOPE } from '../../shared/workspace-scope';
import { t } from '../i18n';

export type ShellContext = { name: string } & (
  | { target: ShellTarget; cwd: string; unavailable?: never }
  | { target?: never; cwd?: never; unavailable: string }
);

// Use the live selection, never the history cache or an unbound draft directory.
export function shellContext(
  workspace: {
    projectId: string;
    selectedId?: string;
    thread?: ThreadView;
    threadReadFailure?: { id: string };
  },
  project?: Project,
): ShellContext {
  if (workspace.projectId !== UNASSIGNED_SCOPE) {
    if (!project || project.id !== workspace.projectId)
      return { name: t('shell:select_a_project'), unavailable: t('shell:select_a_project') };
    if (!project.available || !project.canonicalRoot)
      return { name: project.name, unavailable: t('errors:PROJECT_UNAVAILABLE') };
    return { name: project.name, target: { projectId: project.id }, cwd: project.canonicalRoot };
  }
  const { thread, selectedId, threadReadFailure } = workspace;
  const name = t('common:unassigned');
  if (!selectedId) return { name, unavailable: t('shell:session_required') };
  if (threadReadFailure?.id === selectedId)
    return { name, unavailable: t('errors:WORKSPACE_UNAVAILABLE') };
  if (!thread || thread.id !== selectedId)
    return { name, unavailable: t('common:loading_session') };
  if (thread.projectId !== null || !thread.cwd?.trim())
    return { name, unavailable: t('errors:WORKSPACE_UNAVAILABLE') };
  return {
    name: thread.title || name,
    target: { projectId: null, threadId: selectedId },
    cwd: thread.cwd,
  };
}
