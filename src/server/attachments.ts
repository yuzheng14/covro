import {
  constants,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import type { ThreadView } from '../shared/types.js';
import { containsPath } from './projects.js';
import { errorFields } from '../logging/fields.js';
import type { Logger } from '../logging/logger.js';
import {
  ATTACHMENT_TTL_MS,
  MAX_AUDIO_BYTES,
  MAX_MEDIA_ATTACHMENTS,
  type AttachmentOwner,
  type AttachmentUpload,
  type MediaAttachment,
} from '../shared/attachments.js';
import { AppError } from '../shared/errors.js';
import { UNASSIGNED_SCOPE } from '../shared/workspace-scope.js';
import { idSchema } from '../shared/validation.js';
import { attachmentFormat, validateAttachment } from './attachment-format.js';
import type { OperationStore } from './db/operations.js';

export const attachmentId = z.uuid().transform((id) => id.toLowerCase());
export const attachmentOwner = z.union([
  z.strictObject({ threadId: idSchema }),
  z.strictObject({ creationId: z.uuid(), projectId: idSchema.nullable() }),
]);
const fields = {
  name: z
    .string()
    .min(1)
    .max(255)
    .refine(
      (name) =>
        !/[\\/]/u.test(name) &&
        !Array.from(name).some((ch) => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127),
    ),
  size: z.number().int().positive(),
  contentType: z.string().max(128),
};
const uploadSchema = z.strictObject({ ...fields, owner: attachmentOwner });
const manifest = z.strictObject({
  owner: attachmentOwner,
  expiresAt: z.number().int().positive(),
  fileIdentity: z.string(),
  attachment: z.strictObject({ ...fields, id: attachmentId, kind: z.enum(['audio', 'video']) }),
  claim: z
    .strictObject({
      operationId: z.uuid(),
      threadId: idSchema,
      index: z.number().int().nonnegative().lt(MAX_MEDIA_ATTACHMENTS),
    })
    .optional(),
});
type RecordEntry = z.infer<typeof manifest>;
const unavailable = () =>
  new AppError('ATTACHMENT_NOT_FOUND', 'Attachment not found in this draft or session.', 404);
const conflict = () =>
  new AppError(
    'ATTACHMENT_IN_USE',
    'Check the existing upload or submission before retrying.',
    409,
  );
const expired = () =>
  new AppError('ATTACHMENT_EXPIRED', 'Upload expired. Select the file again.', 410);
const invalidSize = () =>
  new AppError('ATTACHMENT_SIZE_MISMATCH', 'Incomplete or mismatched upload.', 400);
const storageError = () =>
  new AppError('ATTACHMENT_STORAGE', 'Attachment storage is unavailable.', 503);

function identity(info: { dev: number; ino: number; mtimeMs: number }) {
  return [info.dev, info.ino, info.mtimeMs].join(':');
}

export function uploadHeader(header?: string) {
  try {
    return uploadSchema.parse(JSON.parse(decodeURIComponent(header ?? '')));
  } catch {
    throw new AppError('ATTACHMENT_METADATA', 'Invalid attachment metadata.', 400);
  }
}

/** The instance lock guarantees one writer. Only small manifests are cached, never media bytes. */
export class AttachmentStore {
  private readonly records = new Map<string, RecordEntry>();
  private readonly byOperation = new Map<string, RecordEntry[]>();
  // Acknowledged history is immutable and must never make each new upload query all prior turns.
  private readonly expirable = new Set<string>();
  private readonly writing = new Map<string, number>();
  private readonly timer: ReturnType<typeof setInterval>;
  readonly root: string;

  constructor(
    directory: string,
    private readonly store: OperationStore,
    private readonly authorize: (owner: AttachmentOwner) => void,
    private readonly logger: Logger,
  ) {
    this.root = join(realpathSync(directory), 'media-attachments-v1');
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    this.checkRoot();
    for (const dir of readdirSync(this.root, { withFileTypes: true })) {
      if (!dir.isDirectory() || !attachmentId.safeParse(dir.name).success) continue;
      const folder = join(this.root, dir.name);
      try {
        const path = join(folder, 'record.json');
        const info = lstatSync(path);
        if (!info.isFile() || info.size > 16384) throw storageError();
        const entry = manifest.parse(JSON.parse(readFileSync(path, 'utf8')));
        if (
          entry.attachment.id !== dir.name ||
          attachmentFormat(entry.attachment).kind !== entry.attachment.kind
        )
          throw storageError();
        this.index(entry);
      } catch (error) {
        // A missing manifest at startup means the previous process stopped mid-upload.
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          this.cleanup(folder);
        } else this.logger.warn('attachment.restore_failed', errorFields(error));
      }
    }
    this.sweep();
    this.timer = setInterval(
      () => {
        try {
          this.sweep();
        } catch (error) {
          this.logger.warn('attachment.sweep_failed', errorFields(error));
        }
      },
      60 * 60 * 1000,
    );
    this.timer.unref();
  }

  close() {
    clearInterval(this.timer);
  }

  private checkRoot() {
    if (realpathSync(this.root) !== this.root) throw storageError();
  }
  private folder(id: string) {
    this.checkRoot();
    const dir = join(this.root, attachmentId.parse(id));
    if (realpathSync(dir) !== dir) throw storageError();
    return dir;
  }
  private path(attachment: MediaAttachment) {
    return join(this.folder(attachment.id), 'media' + attachmentFormat(attachment).extension);
  }

  private index(entry: RecordEntry) {
    const id = entry.attachment.id;
    const old = this.records.get(id)?.claim;
    if (old) this.byOperation.delete(old.operationId);
    this.records.set(id, entry);
    this.expirable.add(id);
    if (entry.claim) {
      const { operationId, index } = entry.claim;
      const links = this.byOperation.get(operationId) ?? [];
      links[index] = entry;
      this.byOperation.set(operationId, links);
    }
  }

  private save(entry: RecordEntry) {
    const folder = this.folder(entry.attachment.id);
    const staging = join(folder, 'record.tmp');
    rmSync(staging, { force: true });
    writeFileSync(staging, JSON.stringify(entry), { flag: 'wx', mode: 0o600, flush: true });
    renameSync(staging, join(folder, 'record.json'));
    this.index(entry);
    return { ...entry.attachment, expiresAt: entry.expiresAt };
  }

  private cleanup(folder: string) {
    try {
      this.checkRoot();
      if (realpathSync(folder) !== folder) throw storageError();
      // Never recursively delete an unrelated directory, even after an interrupted upload.
      for (const name of readdirSync(folder)) {
        if (/^(record\.(json|tmp)|media\.(wav|mp3|m4a|ogg|webm|mov|mp4))$/.test(name))
          rmSync(join(folder, name), { force: true });
      }
      rmdirSync(folder);
      return true;
    } catch (error) {
      this.logger.warn('attachment.cleanup_failed', errorFields(error));
      return false;
    }
  }

  /** Preserve dispatching, unknown and acknowledged claims across restart. */
  private pinned(entry: RecordEntry) {
    if (!entry.claim) return false;
    const state = this.store.get(entry.claim.operationId)?.state;
    if (state === 'acknowledged') this.expirable.delete(entry.attachment.id);
    return state !== 'failed';
  }

  sweep(now = Date.now()) {
    let count = 0;
    for (const id of this.expirable) {
      const entry = this.records.get(id)!;
      if (entry.expiresAt <= now && !this.pinned(entry) && this.cleanup(join(this.root, id))) {
        if (entry.claim) this.byOperation.delete(entry.claim.operationId);
        this.expirable.delete(id);
        this.records.delete(id);
        count++;
      }
    }
    if (count) this.logger.info('attachment.expired', { count });
  }

  private belongs(entry: RecordEntry, owner: AttachmentOwner) {
    if (isDeepStrictEqual(owner, entry.owner)) return true;
    if (!('threadId' in owner) || !('creationId' in entry.owner)) return false;
    const op = this.store.get(entry.owner.creationId);
    return (
      op?.kind === 'thread.create' &&
      op.target === (entry.owner.projectId ?? UNASSIGNED_SCOPE) &&
      op.state === 'acknowledged' &&
      (op.result as { threadId?: unknown } | null)?.threadId === owner.threadId
    );
  }

  private draft(id: string, owner: AttachmentOwner) {
    this.authorize(owner);
    const entry = this.records.get(id);
    if (!entry || !this.belongs(entry, owner)) throw unavailable();
    if (this.pinned(entry)) throw conflict();
    if (entry.expiresAt <= Date.now()) throw expired();
    return entry;
  }

  renew(id: string, owner: AttachmentOwner, creationId?: string) {
    const entry = this.draft(id, owner);
    if (creationId) {
      if (!('creationId' in owner)) throw conflict();
      const previous = this.store.get(owner.creationId);
      if (
        previous?.kind !== 'thread.create' ||
        previous.target !== (owner.projectId ?? UNASSIGNED_SCOPE) ||
        previous.state !== 'failed' ||
        this.store.get(creationId)
      )
        throw conflict();
      owner = { ...owner, creationId };
    }
    const result = this.save({
      attachment: entry.attachment,
      fileIdentity: entry.fileIdentity,
      owner,
      expiresAt: Date.now() + ATTACHMENT_TTL_MS,
    });
    this.logger.info('attachment.renewed', {
      reason: creationId ? 'creation_retry' : 'keep_alive',
    });
    return result;
  }

  remove(id: string, owner: AttachmentOwner) {
    const entry = this.draft(id, owner);
    if (entry.claim) this.byOperation.delete(entry.claim.operationId);
    if (!this.cleanup(join(this.root, id))) throw storageError();
    this.records.delete(id);
    this.expirable.delete(id);
    this.logger.info('attachment.removed');
  }

  private checkedPath(entry: RecordEntry) {
    try {
      const path = this.path(entry.attachment);
      const info = lstatSync(path);
      if (
        info.isFile() &&
        info.nlink === 1 &&
        info.size === entry.attachment.size &&
        identity(info) === entry.fileIdentity
      )
        return path;
    } catch {
      /* Hide private host paths from API errors. */
    }
    throw unavailable();
  }

  /** Save claims before the RPC. Operation recovery releases only definite failures. */
  claim(threadId: string, operationId: string, ids: string[]) {
    if (ids.length > MAX_MEDIA_ATTACHMENTS || new Set(ids).size !== ids.length) throw conflict();
    const entries = ids.map((id) => this.draft(id, { threadId }));
    const items = entries.map((entry) => entry.attachment);
    if (
      items.reduce((size, item) => size + (item.kind === 'audio' ? item.size : 0), 0) >
      MAX_AUDIO_BYTES
    )
      throw new AppError('ATTACHMENT_TOO_LARGE', 'Audio is limited to 16 MiB per message.', 413);
    const media = entries.map((entry) => ({
      path: this.checkedPath(entry),
      kind: entry.attachment.kind,
    }));
    try {
      entries.forEach((entry, index) =>
        this.save({ ...entry, owner: { threadId }, claim: { threadId, operationId, index } }),
      );
    } catch (error) {
      this.logger.warn('attachment.claim_failed', { ...errorFields(error), threadId, operationId });
      throw storageError();
    }
    this.logger.info('attachment.claimed', { threadId, operationId, count: items.length });
    return { items, media };
  }

  async open(threadId: string, id: string) {
    this.authorize({ threadId });
    const entry = this.records.get(id);
    if (!entry?.claim || entry.claim.threadId !== threadId || !this.belongs(entry, { threadId }))
      throw unavailable();
    const op = this.store.get(entry.claim.operationId);
    if (
      op?.target !== threadId ||
      !['turn.start', 'turn.steer'].includes(op.kind) ||
      !['dispatching', 'acknowledged', 'unknown'].includes(op.state)
    )
      throw unavailable();
    const path = this.checkedPath(entry);
    const file = await open(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    ).catch(() => {
      throw unavailable();
    });
    try {
      const info = await file.stat();
      if (
        !info.isFile() ||
        info.nlink !== 1 ||
        identity(info) !== entry.fileIdentity ||
        this.checkedPath(entry) !== path
      )
        throw unavailable();
      this.authorize({ threadId });
      return {
        file,
        size: info.size,
        contentType: entry.attachment.contentType,
        name: entry.attachment.name,
      };
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  /** Match the native submission ID, never text similarity or an arbitrary local path. */
  present(thread: ThreadView) {
    for (const turn of thread.turns)
      for (const item of turn.items) {
        if (item.type !== 'userMessage') continue;
        if (item.localAttachmentPaths) {
          const other = item.localAttachmentPaths.filter((path) => !containsPath(this.root, path));
          if (other.length) item.localAttachmentPaths = other;
          else delete item.localAttachmentPaths;
        }
        const entries = item.clientId ? this.byOperation.get(item.clientId) : undefined;
        // A fork can copy the same client ID, but never the original session's file grant.
        if (entries) {
          const attachments = entries
            .filter((entry) => entry.claim?.threadId === thread.id)
            .map((entry) => entry.attachment);
          if (attachments.length) item.attachments = attachments;
          else delete item.attachments;
        }
      }
  }

  async upload(id: string, input: AttachmentUpload, request: Request) {
    const { owner, name, size } = input;
    this.authorize(owner);
    const { kind, contentType } = attachmentFormat(input);
    if (
      !request.body ||
      (request.headers.has('Content-Length') &&
        Number(request.headers.get('Content-Length')) !== size)
    )
      throw invalidSize();
    if (this.records.has(id) || this.writing.has(id)) throw conflict();
    // Reserve declared sizes before the first await. Bound idle drafts and concurrent writers.
    let reserved = size;
    for (const bytes of this.writing.values()) reserved += bytes;
    let drafts = 0;
    for (const key of this.expirable) {
      const entry = this.records.get(key)!;
      if (!this.pinned(entry)) {
        drafts++;
        reserved += entry.attachment.size;
      }
    }
    if (this.writing.size >= 8 || drafts + this.writing.size >= 512 || reserved > 2 * 1024 ** 3)
      throw new AppError(
        'ATTACHMENT_QUOTA',
        'Too many pending uploads. Remove unused attachments or retry later.',
        429,
      );
    this.checkRoot();
    const folder = join(this.root, attachmentId.parse(id));
    mkdirSync(folder, { mode: 0o700 });
    this.writing.set(id, size);
    const attachment = { id, kind, contentType, name, size };
    try {
      let fileIdentity: string;
      const file = await open(this.path(attachment), 'wx+', 0o600);
      try {
        let received = 0;
        const reader = request.body.getReader();
        const cancel = () => void reader.cancel().catch(() => {});
        request.signal.addEventListener('abort', cancel, { once: true });
        try {
          for (;;) {
            request.signal.throwIfAborted();
            const { done, value } = await reader.read();
            if (done) break;
            received += value.byteLength;
            if (received > size) throw invalidSize();
            await file.writeFile(value);
          }
        } finally {
          request.signal.removeEventListener('abort', cancel);
          reader.releaseLock();
        }
        if (received !== size) throw invalidSize();
        await validateAttachment(file, input);
        await file.sync();
        fileIdentity = identity(await file.stat());
      } finally {
        await file.close();
      }
      request.signal.throwIfAborted();
      this.authorize(owner);
      const ready = this.save({
        owner,
        attachment,
        fileIdentity,
        expiresAt: Date.now() + ATTACHMENT_TTL_MS,
      });
      this.logger.info('attachment.ready', { kind, receivedBytes: size, state: 'ready' });
      return ready;
    } catch (error) {
      this.cleanup(folder);
      if (request.signal.aborted)
        throw new AppError('ATTACHMENT_CANCELLED', 'Upload cancelled.', 499);
      if (error instanceof AppError) throw error;
      this.logger.warn('attachment.write_failed', errorFields(error));
      throw storageError();
    } finally {
      this.writing.delete(id);
    }
  }
}
