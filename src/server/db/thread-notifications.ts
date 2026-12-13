import { eq, like } from 'drizzle-orm';
import type { AppDatabase } from './index.js';
import { preferences } from './schema.js';

const prefix = 'thread.notifications.muted:';

/** The instance owns the database. Keep just the exceptions off the streaming read path. */
export class ThreadNotifications {
  private readonly muted = new Set<string>();

  constructor(private readonly database: AppDatabase) {
    for (const { key } of database
      .select({ key: preferences.key })
      .from(preferences)
      .where(like(preferences.key, prefix + '%'))
      .all())
      this.muted.add(key.slice(prefix.length));
  }

  isMuted(threadId: string) {
    return this.muted.has(threadId);
  }

  setMuted(threadId: string, muted: boolean) {
    if (this.isMuted(threadId) === muted) return false;
    const key = prefix + threadId;
    if (muted) {
      this.database.insert(preferences).values({ key, value: true }).run();
      this.muted.add(threadId);
    } else {
      this.database.delete(preferences).where(eq(preferences.key, key)).run();
      this.muted.delete(threadId);
    }
    return true;
  }
}
