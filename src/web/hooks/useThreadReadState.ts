import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { completedTurnId } from '../../shared/thread-summary';
import type { ThreadSummary } from '../../shared/types';
import { HttpError } from '../lib/api';
import type { ProjectThreads } from '../lib/project-threads';
import {
  COMPLETION_READ_PREFIX,
  completionReadKey,
  CompletionReads,
} from '../lib/thread-read-state';

interface Receipt {
  threadId: string;
  turnId: string;
  unreadMarkId?: string;
  retryAt?: number;
}

export function useThreadReadState(
  projects: Record<string, ProjectThreads>,
  connected: boolean,
  sendRead: (threadId: string, receipt: Pick<Receipt, 'turnId' | 'unreadMarkId'>) => Promise<void>,
  entryMarkId?: string,
) {
  const [reads] = useState(() => new CompletionReads());
  const [revision, refresh] = useReducer((version: number) => version + 1, 0);
  const pending = useRef(new Map<string, Receipt>());
  const uploading = useRef(false);

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== null && !event.key.startsWith(COMPLETION_READ_PREFIX)) return;
      reads.invalidate(event.key);
      refresh();
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [reads]);

  useEffect(() => {
    if (!connected || uploading.current) return;
    const queue = pending.current;
    // The same keys carry receipts left by older versions and reads made while offline.
    for (const { data } of Object.values(projects)) {
      for (const thread of data) {
        const turnId = completedTurnId(thread);
        const { unreadMarkId } = thread;
        if (turnId && reads.isRead(thread.id, turnId, unreadMarkId)) {
          const key = completionReadKey(thread.id, turnId, unreadMarkId);
          if (thread.lastTurnRead) {
            queue.delete(key);
            reads.clear(thread.id, turnId, unreadMarkId);
          } else if (thread.lastTurnRead === false && !queue.has(key)) {
            queue.set(key, { threadId: thread.id, turnId, unreadMarkId });
          }
        }
      }
    }
    const now = Date.now();
    const next = [...queue].find(([, receipt]) => (receipt.retryAt ?? 0) <= now);
    if (!next) {
      if (!queue.size) return;
      const retryAt = Math.min(...[...queue.values()].map((receipt) => receipt.retryAt!));
      const timer = window.setTimeout(refresh, retryAt - now);
      return () => window.clearTimeout(timer);
    }
    const [key, receipt] = next;
    const { threadId, turnId, unreadMarkId } = receipt;
    uploading.current = true;
    const settle = () => {
      queue.delete(key);
      reads.clear(threadId, turnId, unreadMarkId);
    };
    void sendRead(threadId, { turnId, unreadMarkId })
      .then(settle)
      .catch((problem: unknown) => {
        if (problem instanceof HttpError && [400, 404].includes(problem.status)) {
          settle();
          return;
        }
        receipt.retryAt = Date.now() + 4_000;
      })
      .finally(() => {
        uploading.current = false;
        refresh();
      });
  }, [connected, projects, reads, revision, sendRead]);

  const markCompletedRead = useCallback(
    (threadId: string, turnId: string) => {
      reads.markRead(threadId, turnId, entryMarkId);
      pending.current.set(completionReadKey(threadId, turnId, entryMarkId), {
        threadId,
        turnId,
        unreadMarkId: entryMarkId,
      });
      refresh();
    },
    [reads, entryMarkId],
  );
  const isUnread = (thread: ThreadSummary) => {
    const turnId = completedTurnId(thread);
    if (!turnId) return Boolean(thread.unreadMarkId);
    return !thread.lastTurnRead && !reads.isRead(thread.id, turnId, thread.unreadMarkId);
  };
  return { isUnread, markCompletedRead };
}
