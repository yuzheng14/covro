import type {
  TeamBranch,
  TeamNodePage,
  TeamPageData,
  TeamPageRequests,
  TeamPageKind,
  TeamPage,
} from '../../shared/team-pages';
import { HttpError } from '../lib/api';
type Read = <K extends TeamPageKind>(
  kind: K,
  query: TeamPageRequests[K],
) => Promise<TeamPageData[K]>;
export type PageQuery = Omit<TeamPageRequests, 'children' | 'brief'> & { branch: TeamBranch };
type Value = Omit<TeamPageData, 'children' | 'brief'> & { branch: TeamNodePage };
export type PageState<T> = { data?: T; loading?: boolean; failed?: boolean; missing?: boolean };

export class Resource<T> {
  private listeners = new Set<() => void>();
  private state: PageState<T>;
  constructor(
    private fetch: (cursor?: string) => Promise<T>,
    initial?: T,
  ) {
    this.state = { data: initial };
  }
  get = () => this.state;
  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => this.listeners.delete(notify);
  };
  private publish(state: PageState<T>) {
    this.state = state;
    this.listeners.forEach((fn) => fn());
  }
  load = async () => {
    const { data, loading } = this.state;
    if (loading) return;
    const prev = data as TeamPage<unknown> | undefined;
    if (data && !prev?.nextCursor) return;
    this.publish({ data, loading: true });
    try {
      const next = await this.fetch(prev?.nextCursor);
      if (prev?.nextCursor) {
        const page = next as TeamPage<unknown>;
        this.publish({ data: { ...next, items: [...prev.items, ...page.items] } });
      } else this.publish({ data: next });
    } catch (error) {
      this.publish({
        data,
        failed: true,
        missing: error instanceof HttpError && error.status === 404,
      });
    }
  };
}

// One cache per team, authorization scope, local calendar day and server version.
// Mounting sibling branches together (including Expand all) issues a bounded batch.
export class TeamReader {
  currentTask?: string;
  paged = false;
  // Refresh an already open detail before publishing the next version. This
  // preserves native disclosures, decision drafts and stale dispatch guards.
  async resume(previous?: TeamReader) {
    const taskId = previous?.currentTask;
    if (!taskId) return;
    await Promise.all([
      this.resource('path', { taskId }).load(),
      this.resource('detail', { taskId }).load(),
      this.resource('results', { taskId, filter: 'all' }).load(),
    ]);
  }
  private resources = new Map<string, unknown>();
  private queue: {
    branch: TeamBranch;
    resolve: (page: TeamNodePage) => void;
    reject: (error: unknown) => void;
  }[] = [];
  constructor(
    private read: Read,
    private roots?: TeamNodePage,
    readonly leaderThreadId?: string,
  ) {}
  private children(branch: TeamBranch) {
    return new Promise<TeamNodePage>((resolve, reject) => {
      if (!this.queue.length) queueMicrotask(() => void this.flush());
      this.queue.push({ branch, resolve, reject });
    });
  }
  private async flush() {
    const pending = this.queue;
    this.queue = [];
    while (pending.length) {
      const batch = pending.splice(0, 20);
      try {
        const { pages } = await this.read('children', {
          branches: batch.map((item) => item.branch),
        });
        if (pages.length !== batch.length) throw new Error('Incomplete branch batch');
        batch.forEach(({ resolve }, i) => resolve(pages[i]!));
      } catch (error) {
        batch.forEach(({ reject }) => reject(error));
      }
    }
  }
  resource<K extends keyof PageQuery>(kind: K, query: PageQuery[K]): Resource<Value[K]> {
    const key = JSON.stringify([kind, query]);
    if (!this.resources.has(key)) {
      const initial =
        kind === 'branch' && 'filter' in query && query.filter === 'overview'
          ? this.roots
          : undefined;
      this.resources.set(
        key,
        new Resource(async (cursor) => {
          if (cursor) this.paged = true;
          const args = { ...query, cursor };
          if (kind === 'branch') return this.children(args as TeamBranch);
          const k = kind as Exclude<K, 'branch'>;
          return this.read(k, args as TeamPageRequests[typeof k]);
        }, initial),
      );
    }
    return this.resources.get(key) as Resource<Value[K]>;
  }
}
