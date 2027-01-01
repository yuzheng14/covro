import type { Project } from '../../shared/types';

// Keep the registry order and identity. A matching title alone cannot identify a destination.
export function destinationProjects(projects: Project[], sourceId: string | null, query: string) {
  const origin = projects.find((project) => project.id === sourceId);
  const search = query.trim().toLowerCase();
  return projects.filter(
    (project) =>
      project.id !== sourceId &&
      project.canonicalRoot !== origin?.canonicalRoot &&
      (!search ||
        project.name.toLowerCase().includes(search) ||
        (project.available && project.canonicalRoot.toLowerCase().includes(search))),
  );
}
