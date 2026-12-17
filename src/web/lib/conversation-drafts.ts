import type { Operation, Settings } from '../../shared/types';

// Draft ownership is initialized while mounting the workspace, before the
// operator can open the HTTPS address suggestions on a plain HTTP origin.
function draftId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

export interface SentDraft {
  key: string;
  recovery?: { id: string; source: 'server' | 'local' };
  text: string;
  images?: string[];
  attachments?: import('../../shared/attachments').MediaAttachment[];
  skills?: import('../../shared/skills').SkillReference[];
  files?: import('../../shared/file-references').FileReference[];
}

export type DraftSubmission =
  | { kind: 'create'; key: string; projectId: string; settings: Settings; creationId?: string }
  | ({ kind: 'send' } & SentDraft);

/** In-memory draft ownership follows creation receipts; prompts never enter operation storage. */
export class ConversationDrafts {
  private keys = new Map<string, string>();
  private submissions = new Map<string, DraftSubmission>();
  snapshotKeys() {
    return Object.fromEntries(this.keys);
  }
  restoreKeys(keys: Record<string, string>) {
    for (const [key, value] of Object.entries(keys))
      if (!this.keys.has(key)) this.keys.set(key, value);
  }

  creationId(key: string) {
    const scope = `creation:${key}`;
    const id = this.keys.get(scope) ?? draftId();
    this.keys.set(scope, id);
    return id;
  }

  key(projectId: string, threadId?: string) {
    const scope = threadId ?? `project:${projectId}`;
    return this.keys.get(scope) ?? scope;
  }

  track(id: string, submission: DraftSubmission) {
    this.submissions.set(id, submission);
  }

  discard(id: string) {
    const submission = this.submissions.get(id);
    if (submission?.kind === 'create') this.keys.delete(`creation:${submission.key}`);
    this.submissions.delete(id);
  }

  apply(operation: Operation) {
    const submission = this.submissions.get(operation.clientOperationId);
    if (!submission) return;
    if (operation.status === 'failed') {
      this.discard(operation.clientOperationId);
    }
    if (operation.status !== 'acknowledged') return;
    this.discard(operation.clientOperationId);
    if (submission.kind === 'send') return { sent: submission };
    const id = (operation.result as { threadId?: string } | undefined)?.threadId;
    if (!id) return;
    this.keys.set(id, submission.key);
    this.keys.set(`project:${submission.projectId}`, `draft:${draftId()}`);
    return { created: { id, projectId: submission.projectId, settings: submission.settings } };
  }
}
