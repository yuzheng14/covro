export const MAX_AUDIO_BYTES = 16 * 1024 * 1024; // Combined audio per message
export const MAX_VIDEO_BYTES = 128 * 1024 * 1024; // Per video
export const MAX_MEDIA_ATTACHMENTS = 4;
export const ATTACHMENT_TTL_MS = 24 * 60 * 60 * 1000;

export type AttachmentOwner =
  { threadId: string } | { creationId: string; projectId: string | null };
export interface AttachmentUpload {
  owner: AttachmentOwner;
  name: string;
  size: number;
  contentType: string;
}
export interface MediaAttachment extends Omit<AttachmentUpload, 'owner'> {
  id: string;
  kind: 'audio' | 'video';
}
export interface ReadyAttachment extends MediaAttachment {
  expiresAt: number;
}
