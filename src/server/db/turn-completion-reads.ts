import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { AppDatabase } from './index.js';
import { threadUnreadMarks, turnCompletionReads } from './schema.js';

export class TurnCompletionReads {
  constructor(private readonly database: AppDatabase) {}

  has(threadId: string, turnId: string): boolean {
    return (
      this.database
        .select({ turnId: turnCompletionReads.turnId })
        .from(turnCompletionReads)
        .where(
          and(eq(turnCompletionReads.threadId, threadId), eq(turnCompletionReads.turnId, turnId)),
        )
        .get() !== undefined
    );
  }

  unreadMarkId(threadId: string) {
    return this.database
      .select({ markId: threadUnreadMarks.markId })
      .from(threadUnreadMarks)
      .where(eq(threadUnreadMarks.threadId, threadId))
      .get()?.markId;
  }

  markUnread(threadId: string, completedTurnId?: string) {
    const mark = { markId: randomUUID(), completedTurnId: completedTurnId ?? null };
    this.database
      .insert(threadUnreadMarks)
      .values({ threadId, ...mark })
      .onConflictDoUpdate({ target: threadUnreadMarks.threadId, set: mark })
      .run();
  }

  /** Compare and consume a mark in the same transaction as the per-turn receipt. */
  record(threadId: string, turnId: string | null, unreadMarkId?: string) {
    return this.database.transaction((tx) => {
      const mark = tx
        .select()
        .from(threadUnreadMarks)
        .where(eq(threadUnreadMarks.threadId, threadId))
        .get();
      if (mark?.markId !== unreadMarkId) return false;
      if (mark) tx.delete(threadUnreadMarks).where(eq(threadUnreadMarks.threadId, threadId)).run();
      // A manual dismissal from a metadata-only row may only acknowledge the
      // completion captured on marking, never a later, unseen result.
      const completion = turnId ?? mark?.completedTurnId;
      if (!completion) return Boolean(mark);
      const inserted = tx
        .insert(turnCompletionReads)
        .values({ threadId, turnId: completion })
        .onConflictDoNothing()
        .run().changes;
      return Boolean(mark || inserted);
    });
  }
}
