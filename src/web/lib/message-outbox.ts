import { z } from 'zod';
import { startTurnSchema, steerSchema, idSchema } from '../../shared/validation';
import type {
  Operation,
  PendingUserMessage,
  Settings,
  TaskMessage,
  ThreadView,
} from '../../shared/types';
import type { MediaAttachment } from '../../shared/attachments';
import { submittedUserMessage } from '../../shared/user-message';
import { parseQuestionReplies } from '../../shared/async-questions';
import { scopeKey } from '../../shared/workspace-scope';
import { messageConfirmed } from './pending-user-messages';

const prefix = 'covro.outbox.v1:';
const lifetime = 7 * 86400_000;
const limit = 32;
const record = z.object({
  id: z.uuid(),
  retryId: z.uuid(),
  project: idSchema,
  creationId: z.uuid().optional(),
  afterTurnId: idSchema.nullable().optional(),
  threadId: idSchema.optional(),
  createdAt: z.number().positive(),
  phase: z.enum(['missing', 'rejected', 'ready', 'gateway']),
  attachments: z
    .array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        kind: z.enum(['audio', 'video']),
        contentType: z.string(),
        size: z.number(),
        expiresAt: z.number().optional(),
      }),
    )
    .optional(),
});

export type MessageBody = TaskMessage & {
  expectedTurnId?: string;
  taskKind?: 'init';
  settings?: Settings;
};
export type Outgoing = z.infer<typeof record> & { body: MessageBody };

function decode(raw: string | null): Outgoing | undefined {
  if (!raw) return;
  try {
    const value = JSON.parse(raw);
    const fields = record.parse(value);
    if (!fields.threadId && (!fields.creationId || value.body.expectedTurnId)) return;
    if (value.body.clientOperationId !== undefined) return;
    const schema = value.body.expectedTurnId ? steerSchema : startTurnSchema;
    // Validate against the gateway contract, but replay the exact, untransformed body.
    schema.parse({ ...value.body, clientOperationId: fields.id });
    if (parseQuestionReplies(value.body.text)) return;
    if (
      JSON.stringify(value.body.attachmentIds ?? []) !==
      JSON.stringify(fields.attachments?.map((a) => a.id) ?? [])
    )
      return;
    return { ...fields, body: value.body };
  } catch {
    return;
  }
}

export function outgoing(
  project: string,
  body: MessageBody,
  attachments?: MediaAttachment[],
  threadId?: string,
  creationId?: string,
): Outgoing {
  return {
    id: crypto.randomUUID(),
    retryId: crypto.randomUUID(),
    project,
    threadId,
    creationId,
    createdAt: Date.now(),
    phase: 'missing',
    body,
    attachments,
  };
}

export function intent(entry: Outgoing) {
  if (!entry.threadId)
    return {
      id: entry.creationId!,
      kind: 'create',
      target: entry.project,
      operation: 'thread.create',
    };
  return entry.body.expectedTurnId
    ? { id: entry.id, kind: 'steer', target: entry.threadId, operation: 'turn.steer' }
    : { id: entry.id, kind: 'send', target: entry.threadId, operation: 'turn.start' };
}

export function matchesReceipt(entry: Outgoing, operation: Operation) {
  const expected = intent(entry);
  if (
    operation?.clientOperationId !== expected.id ||
    operation.kind !== expected.operation ||
    operation.target !== expected.target ||
    !['accepted', 'dispatching', 'acknowledged', 'failed', 'unknown'].includes(operation.status)
  )
    return false;
  if (operation.status !== 'acknowledged') return true;
  const result = operation.result as { threadId?: unknown; turnId?: unknown } | undefined;
  if (!entry.threadId) return idSchema.safeParse(result?.threadId).success;
  return (
    (result?.threadId === undefined || result.threadId === entry.threadId) &&
    (!entry.body.expectedTurnId ||
      result?.turnId === undefined ||
      result.turnId === entry.body.expectedTurnId)
  );
}

export function bubble(entry: Outgoing, posting = false): PendingUserMessage {
  const { id, threadId, project, createdAt, body, attachments } = entry;
  return {
    id,
    threadId: threadId ?? project,
    createdAt,
    kind: body.expectedTurnId ? 'steer' : 'start',
    turnId: body.expectedTurnId,
    item: submittedUserMessage(id, body, attachments),
    status: posting ? 'submitting' : entry.phase === 'gateway' ? 'unknown' : 'failed',
    recovery: 'local',
  };
}

export function nextAttempt(
  entry: Outgoing,
  edited?: { body: MessageBody; attachments?: MediaAttachment[] },
): Outgoing {
  if (!edited && entry.phase !== 'rejected') return { ...entry, phase: 'missing' };
  const next = outgoing(
    entry.project,
    edited?.body ?? entry.body,
    edited ? edited.attachments : entry.attachments,
    entry.threadId,
    entry.creationId,
  );
  // Two tabs retrying one definite rejection share the replacement identity.
  if (!entry.threadId && entry.phase === 'rejected') {
    next.creationId = entry.retryId;
    if (!edited) next.id = entry.id;
  } else if (!edited) next.id = entry.retryId;
  return next;
}

/** Separate keys keep a late update to A from rewriting B or another tab's queue. */
export class MessageOutbox {
  private entries = new Map<string, Outgoing>();
  // A new session can acknowledge the first send before its reader mounts.
  // Hold only that handoff in memory, never restore an image from disk.
  private firstImages?: PendingUserMessage;
  takeFirstImages(thread: ThreadView) {
    const pending = this.firstImages;
    if (!pending || pending.threadId !== thread.id || !messageConfirmed(thread, pending)) return;
    this.firstImages = undefined;
    return pending;
  }
  private volatile = new Set<string>();
  private awaitingScope = new Set<string>();
  private storage?: Storage;
  private get namespace() {
    return prefix + this.scope + ':';
  }
  constructor(
    public scope: string | undefined,
    private changed: () => void,
    private warn: () => void,
    storage?: Storage,
  ) {
    if (scope) this.bind(scope, storage);
  }
  bind(scope: string, storage?: Storage) {
    // Only the first authenticated identity may adopt unscoped in-memory sends.
    // The hook replaces the whole box on sign-out or an identity change.
    if (this.scope && this.scope !== scope) return;
    this.scope = scope;
    if (scope) {
      try {
        this.storage = storage ?? localStorage;
      } catch {
        /* Warn when a message needs saving. */
      }
    }
  }
  all() {
    return [...this.entries.values()];
  }
  get(id: string) {
    return this.entries.get(id);
  }
  operation(id: string) {
    return this.all().find((e) => intent(e).id === id);
  }
  private key(e: Outgoing) {
    return this.namespace + JSON.stringify([e.project, e.threadId ?? null, e.id]);
  }
  /** No POST on startup, storage change or reconnect. */
  load() {
    const storage = this.storage;
    if (!storage) return;
    try {
      const restored = new Map<string, Outgoing>();
      for (let i = storage.length - 1; i >= 0; i--) {
        const key = storage.key(i);
        if (!key?.startsWith(this.namespace)) continue;
        const entry = decode(storage.getItem(key));
        if (
          !entry ||
          this.key(entry) !== key ||
          Date.now() - entry.createdAt >= lifetime ||
          entry.createdAt > Date.now() + 60000
        ) {
          storage.removeItem(key);
          continue;
        }
        if (restored.size < limit) restored.set(entry.id, entry);
      }
      for (const id of this.volatile) {
        const entry = this.entries.get(id);
        if (!entry) continue;
        // Adopt unscoped sends once only. A subsequent storage event must
        // never recreate a record another tab has removed.
        if (this.awaitingScope.delete(id) && !restored.has(id) && restored.size < limit) {
          try {
            storage.setItem(this.key(entry), JSON.stringify(entry));
            this.volatile.delete(id);
          } catch {
            this.warn();
          }
        }
        restored.set(id, entry);
      }
      this.entries = restored;
      this.changed();
    } catch {
      this.warn();
    }
  }
  listen = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith(this.namespace)) this.load();
  };
  current(entry: Outgoing) {
    const current = this.entries.get(entry.id);
    if (
      !current ||
      current.project !== entry.project ||
      current.phase !== entry.phase ||
      current.threadId !== entry.threadId ||
      current.creationId !== entry.creationId ||
      current.retryId !== entry.retryId
    )
      return false;
    if (!this.storage || this.volatile.has(entry.id)) return true;
    try {
      const stored = decode(this.storage.getItem(this.key(entry)));
      return (
        stored?.id === entry.id && stored.phase === entry.phase && stored.retryId === entry.retryId
      );
    } catch {
      this.warn();
      return false;
    }
  }
  put(entry: Outgoing, previous?: Outgoing) {
    if (previous && !this.current(previous)) return false;
    const key = this.key(entry);
    try {
      if (!this.storage || (this.entries.size >= limit && !previous)) throw new Error();
      this.storage.setItem(key, JSON.stringify(entry));
      this.volatile.delete(entry.id);
    } catch {
      this.volatile.add(entry.id);
      if (!this.scope) this.awaitingScope.add(entry.id);
      this.warn();
    }
    if (previous && this.key(previous) !== key) {
      if (previous.id !== entry.id) this.remove(previous.id);
      else {
        try {
          this.storage?.removeItem(this.key(previous));
        } catch {
          this.warn();
        }
      }
    }
    this.entries.set(entry.id, entry);
    this.changed();
    return true;
  }
  remove(id: string) {
    const entry = this.get(id);
    if (!entry) return;
    try {
      this.storage?.removeItem(this.key(entry));
    } catch {
      this.warn();
    }
    this.entries.delete(id);
    this.volatile.delete(id);
    this.awaitingScope.delete(id);
    this.changed();
  }
  observe(thread: ThreadView) {
    for (const e of this.entries.values()) {
      if (e.threadId !== thread.id || scopeKey(thread.projectId) !== e.project) continue;
      if (
        thread.pendingMessages?.some(
          (m) => m.id === e.id && m.threadId === thread.id && m.recovery !== 'local',
        ) ||
        messageConfirmed(thread, bubble(e))
      )
        this.remove(e.id);
    }
  }
  receive(op: Operation) {
    const entry = this.operation(op.clientOperationId);
    if (!entry || !matchesReceipt(entry, op)) return;
    if (op.status === 'acknowledged') {
      if (entry.threadId) this.remove(entry.id);
      else {
        const threadId = (op.result as { threadId?: string } | undefined)?.threadId;
        if (threadId) {
          const bound = { ...entry, threadId, phase: 'ready' as const };
          if (this.put(bound, entry) && entry.body.images?.length) this.firstImages = bubble(bound);
        }
      }
    } else {
      const phase = op.status === 'failed' ? 'rejected' : 'gateway';
      if (phase !== entry.phase && entry.phase !== 'rejected') this.put({ ...entry, phase }, entry);
    }
  }
}
