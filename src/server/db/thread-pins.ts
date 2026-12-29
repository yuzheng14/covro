import { eq } from 'drizzle-orm';
import type { AppDatabase } from './index.js';
import { preferences } from './schema.js';

const keyFor = (projectId: string) => 'thread.pins:' + projectId;

/** The gateway is the sole preference writer. Load only the requested project's pins. */
export class ThreadPins {
  private readonly projects = new Map<string, Map<string, number>>();

  constructor(private readonly database: AppDatabase) {}

  forProject(projectId: string): ReadonlyMap<string, number> {
    const cached = this.projects.get(projectId);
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
    this.projects.set(projectId, pins);
    return pins;
  }

  set(projectId: string, threadId: string, pinned: boolean) {
    const current = this.forProject(projectId);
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
    this.projects.set(projectId, next);
    return true;
  }
}
