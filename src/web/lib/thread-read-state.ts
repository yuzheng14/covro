export const COMPLETION_READ_PREFIX = 'codex-web.read-completion:';

export function completionReadKey(threadId: string, turnId: string, unreadMarkId?: string) {
  // Keep pre-upgrade keys for ordinary completions. A later manual mark must
  // never inherit an offline receipt, even if it targets the same turn.
  const key = `${COMPLETION_READ_PREFIX}${encodeURIComponent(threadId)}:${encodeURIComponent(turnId)}`;
  return unreadMarkId ? `${key}:${encodeURIComponent(unreadMarkId)}` : key;
}

/** Per-turn receipts prevent an older tab from overwriting a newer turn's read state. */
export class CompletionReads {
  private readonly memory = new Set<string>();

  constructor(
    private readonly storage = (): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> =>
      localStorage,
  ) {}

  isRead(threadId: string, turnId: string, unreadMarkId?: string): boolean {
    const key = completionReadKey(threadId, turnId, unreadMarkId);
    if (this.memory.has(key)) return true;
    try {
      return this.storage().getItem(key) === '1';
    } catch {
      return false;
    }
  }

  markRead(threadId: string, turnId: string, unreadMarkId?: string): boolean {
    if (this.isRead(threadId, turnId, unreadMarkId)) return false;
    const key = completionReadKey(threadId, turnId, unreadMarkId);
    this.memory.add(key);
    try {
      this.storage().setItem(key, '1');
    } catch {
      // Reading still works for this page when browser storage is unavailable or full.
    }
    return true;
  }

  clear(threadId: string, turnId: string, unreadMarkId?: string): void {
    const key = completionReadKey(threadId, turnId, unreadMarkId);
    this.memory.delete(key);
    try {
      this.storage().removeItem(key);
    } catch {
      // The server acknowledgement is authoritative even if browser storage is unavailable.
    }
  }

  invalidate(key: string | null) {
    if (key === null) this.memory.clear();
    else this.memory.delete(key);
  }
}
