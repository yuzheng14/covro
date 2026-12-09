import { eq } from 'drizzle-orm';
import { AppError } from '../shared/errors.js';
import type { Project } from '../shared/types.js';
import type { AppDatabase } from './db/index.js';
import { preferences } from './db/schema.js';
import { githubRepositoryUrl, readGithubRepository } from './github-repository.js';
import type { ProjectRegistry } from './projects.js';

type Repository = { canonicalRoot: string; url: string | null };

function cacheKey(projectId: string) {
  return `project.github-repository:${projectId}`;
}

function readUnavailable() {
  return new AppError('GITHUB_REPOSITORY_UNAVAILABLE', 'Could not read the Git remote', 503);
}

export class ProjectGithubRepositories {
  private readonly reads = new Map<string, { root: string; pending: Promise<Repository> }>();
  private closed = false;

  constructor(
    private readonly database: AppDatabase,
    private readonly projects: ProjectRegistry,
  ) {}

  cached(project: Project): string | undefined {
    if (!project.available) return;
    const saved = this.database
      .select({ value: preferences.value })
      .from(preferences)
      .where(eq(preferences.key, cacheKey(project.id)))
      .get()?.value as Partial<Repository> | undefined;
    if (
      saved?.canonicalRoot === project.canonicalRoot &&
      typeof saved.url === 'string' &&
      githubRepositoryUrl(saved.url) === saved.url
    )
      return saved.url;
  }

  refresh(projectId: string): Promise<Repository> {
    if (this.closed) throw readUnavailable();
    const { canonicalRoot } = this.projects.get(projectId);
    const current = this.reads.get(projectId);
    if (current?.root === canonicalRoot) return current.pending;

    const key = cacheKey(projectId);
    const pending = readGithubRepository(canonicalRoot)
      .then((url) => {
        if (this.closed || url === undefined) throw readUnavailable();
        const project = this.projects.get(projectId);
        if (
          project.canonicalRoot !== canonicalRoot ||
          this.reads.get(projectId)?.pending !== pending
        )
          throw new AppError('PROJECT_DIRECTORY_CHANGED', 'The project directory changed', 409);

        const result = { canonicalRoot, url };
        if (url === null) this.database.delete(preferences).where(eq(preferences.key, key)).run();
        else if (this.cached(project) !== url)
          this.database
            .insert(preferences)
            .values({ key, value: result })
            .onConflictDoUpdate({ target: preferences.key, set: { value: result } })
            .run();
        return result;
      })
      .finally(() => {
        if (this.reads.get(projectId)?.pending === pending) this.reads.delete(projectId);
      });
    this.reads.set(projectId, { root: canonicalRoot, pending });
    return pending;
  }

  close() {
    this.closed = true;
  }
}
