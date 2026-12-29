import { eq } from 'drizzle-orm';
import type { AppDatabase } from './index.js';
import { scopeKey } from '../../shared/workspace-scope.js';
import { preferences } from './schema.js';

const keyFor = (projectId: string | null) => 'thread.pins:' + scopeKey(projectId);

/** The gateway is the sole preference writer. Each group has its own pin order. */
export class ThreadPins {
  private readonly groups = new Map<string | null, Map<string, number>>();

  constructor(private readonly database: AppDatabase) {}

  forGroup(projectId: string | null): ReadonlyMap<string, number> {
    const cached = this.groups.get(projectId);
    if (cached) return cached;
    const saved = this.database
      .select()
      .from(preferences)
      .where(eq(preferences.key, keyFor(projectId)))
      .get()?.value;
    const pins = new Map<string, number>();
    if (Array.isArray(saved))
      for (const entry of saved)
        if (Array.isArray(entry) && typeof entry[0] === 'string' && Number.isSafeInteger(entry[1]))
          pins.set(entry[0], entry[1]);
    this.groups.set(projectId, pins);
    return pins;
  }

  set(projectId: string | null, threadId: string, pinned: boolean) {
    const current = this.forGroup(projectId);
    if (current.has(threadId) === pinned) return false;
    const next = new Map(current);
    if (pinned) {
      // Keep ordering stable for two clicks in the same millisecond or a clock correction.
      let at = Date.now();
      for (const previous of current.values()) at = Math.max(at, previous + 1);
      next.set(threadId, at);
    } else next.delete(threadId);
    const key = keyFor(projectId);
    const value = [...next];
    if (next.size)
      this.database
        .insert(preferences)
        .values({ key, value })
        .onConflictDoUpdate({ target: preferences.key, set: { value } })
        .run();
    else this.database.delete(preferences).where(eq(preferences.key, key)).run();
    this.groups.set(projectId, next);
    return true;
  }
}
