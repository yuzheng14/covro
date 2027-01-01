import type { AttachmentOwner } from '../../shared/attachments';
import { UNASSIGNED_SCOPE } from '../../shared/workspace-scope';
import { HttpError } from './api';
import { renewMedia } from './media-attachments';
import type { Outgoing } from './message-outbox';

function owner(entry: Outgoing): AttachmentOwner {
  return entry.threadId
    ? { threadId: entry.threadId }
    : {
        creationId: entry.creationId!,
        projectId: entry.project === UNASSIGNED_SCOPE ? null : entry.project,
      };
}

/** Verify the remaining uploads with the gateway before replacing a local
 * failure. The original message stays editable if verification fails. */
export async function renewRetryMedia(previous: Outgoing, entry: Outgoing) {
  const source = owner(previous);
  const target = owner(entry);
  const signal = AbortSignal.timeout(10_000);
  return Promise.all(
    (entry.attachments ?? []).map(async (file) => {
      const receipt = await renewMedia({ id: file.id, owner: source }, target, signal);
      if (
        receipt.id !== file.id ||
        receipt.kind !== file.kind ||
        receipt.size !== file.size ||
        !Number.isFinite(receipt.expiresAt)
      )
        throw new HttpError(502, { code: 'ATTACHMENT_INTERRUPTED', message: '' });
      return receipt;
    }),
  );
}
