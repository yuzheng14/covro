import { checkSessionResponse } from './login-session';
import {
  MAX_AUDIO_BYTES,
  MAX_MEDIA_ATTACHMENTS,
  MAX_VIDEO_BYTES,
  type AttachmentOwner,
  type MediaAttachment,
  type ReadyAttachment,
} from '../../shared/attachments';
import type { RuntimeSettings } from '../../shared/types';
import { IMAGE_TYPES } from '../../shared/images';
import { HttpError, request } from './api';
import { message } from '../i18n';

export const attachmentAccept = [
  ...IMAGE_TYPES,
  'audio/*',
  'video/*',
  '.wav',
  '.mp3',
  '.m4a',
  '.ogg',
  '.webm',
  '.mp4',
  '.mov',
].join(',');

export interface DraftMedia {
  id: string;
  file: File;
  owner: AttachmentOwner;
  kind: MediaAttachment['kind'];
  state: 'uploading' | 'checking' | 'ready' | 'failed';
  progress: number;
  receipt?: ReadyAttachment;
  error?: string;
}

export function mediaKind(file: File): DraftMedia['kind'] | undefined {
  if (/\.(wav|mp3|m4a|ogg)$/i.test(file.name)) return 'audio';
  if (/\.webm$/i.test(file.name)) return file.type.startsWith('audio/') ? 'audio' : 'video';
  if (/\.(mp4|mov)$/i.test(file.name)) return 'video';
}

export function mediaLimit(files: Pick<DraftMedia, 'kind' | 'file'>[]) {
  if (files.length > MAX_MEDIA_ATTACHMENTS)
    return message('composer:media_count', { v0: MAX_MEDIA_ATTACHMENTS });
  if (files.some(({ file }) => !file.size)) return message('composer:media_empty');
  if (
    files.some(({ file, kind }) => kind === 'video' && file.size > MAX_VIDEO_BYTES) ||
    files.reduce((total, { file, kind }) => total + (kind === 'audio' ? file.size : 0), 0) >
      MAX_AUDIO_BYTES
  )
    return message('errors:ATTACHMENT_TOO_LARGE');
}

// Only a provider-scoped catalog can rule out a selection. The server always verifies
// the actual model and tools at dispatch, including when the browser lacks a catalog.
export function mediaBlock(media: DraftMedia[], runtime?: RuntimeSettings, selected?: string) {
  if (!media.length) return;
  const catalog = runtime?.modelCatalog;
  if (!catalog || catalog.unavailable) return;
  const model = catalog.models.find((entry) => entry.id === (selected ?? runtime?.model));
  if (!model?.inputModalities) return;
  if (!model.inputModalities.includes('audio')) return 'errors:AUDIO_INPUT_UNAVAILABLE';
  if (media.some((entry) => entry.kind === 'video') && !model.inputModalities.includes('image'))
    return 'errors:VIDEO_INPUT_UNAVAILABLE';
}

const uploadPath = (id: string) => '/api/attachments/' + encodeURIComponent(id);

export function uploadMedia(
  item: DraftMedia,
  signal: AbortSignal,
  progress: (percent: number) => void,
) {
  const { file, id, owner } = item;
  // XHR reports bytes written. A completed transfer still needs a verified server receipt.
  return new Promise<ReadyAttachment>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadPath(id));
    xhr.responseType = 'json';
    xhr.timeout = 10 * 60_000;
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader(
      'X-Covro-Attachment',
      encodeURIComponent(
        JSON.stringify({
          owner,
          name: file.name,
          size: file.size,
          contentType: file.type,
        }),
      ),
    );
    const abort = () => xhr.abort();
    signal.addEventListener('abort', abort, { once: true });
    xhr.onloadend = () => signal.removeEventListener('abort', abort);
    xhr.upload.onprogress = (event) =>
      progress(Math.min(100, Math.floor((event.loaded / file.size) * 100)));
    xhr.onload = () => {
      checkSessionResponse(xhr.status);
      const data = xhr.response;
      if (
        xhr.status === 201 &&
        data?.id === id &&
        data.size === file.size &&
        data.kind === item.kind &&
        Number.isFinite(data.expiresAt)
      ) {
        resolve(data);
      } else if (xhr.status >= 400 && data?.error?.code && typeof data.error.message === 'string') {
        reject(new HttpError(xhr.status, data.error));
      } else {
        reject(
          new HttpError(xhr.status, {
            code: xhr.status === 413 ? 'ATTACHMENT_TOO_LARGE' : 'ATTACHMENT_INTERRUPTED',
            message: '',
          }),
        );
      }
    };
    xhr.onerror = xhr.ontimeout = xhr.onabort = () => reject(new Error('Upload interrupted'));
    xhr.send(file);
  });
}

export async function renewMedia(
  item: Pick<DraftMedia, 'id' | 'owner'>,
  owner: AttachmentOwner,
  signal: AbortSignal,
) {
  const path = uploadPath(item.id) + '/renew';
  const previous = item.owner;
  if (
    'creationId' in previous &&
    'creationId' in owner &&
    previous.creationId !== owner.creationId
  ) {
    // If a rebind response was lost, the new owner may already have the file.
    try {
      return await request<ReadyAttachment>(
        path,
        { owner: previous, creationId: owner.creationId },
        signal,
      );
    } catch (error) {
      if (!(error instanceof HttpError && error.problem.code === 'ATTACHMENT_NOT_FOUND'))
        throw error;
    }
  }
  return request<ReadyAttachment>(path, { owner }, signal);
}

export async function discardMedia(id: string, owner: AttachmentOwner) {
  const response = await fetch(uploadPath(id), {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ owner }),
    signal: AbortSignal.timeout(15_000),
  });
  checkSessionResponse(response.status);
  return response.ok || response.status === 404 || response.status === 410;
}
