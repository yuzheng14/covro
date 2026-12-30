import type { TextFile } from '../../shared/types';
import { imageDataBytes, localImageType } from '../../shared/images';
import { filePreviewFormat } from '../../shared/file-preview';
import { api, HttpError } from './api';
import { fetchLocalImage, localImageUrl } from './local-images';
import { checkSessionResponse } from './login-session';

export type ImageAttachment = {
  name?: string;
  history?: { turnId: string; itemId: string; index: number };
};
export type DownloadSource =
  | { kind: 'path'; threadId: string; path: string }
  | { kind: 'document'; threadId: string; path: string; file: TextFile }
  | { kind: 'image'; threadId: string; path: string; src: string; etag: string }
  | ({ kind: 'attachment'; threadId?: string; dataUrl: string } & ImageAttachment)
  | { kind: 'media'; url: string; name: string };

export function pathDownload(
  threadId: string | undefined,
  path: string,
): DownloadSource | undefined {
  if (!threadId || !path || /[\\/]$/.test(path)) return;
  return { kind: 'path', threadId, path };
}

export function mediaView() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

function save(url: string, name: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name.split(/[\\/]/).at(-1)!;
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
}

function saveBlob(blob: Blob, name: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  try {
    save(url, name);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

function failure(status: number) {
  if (status === 401) return 'media_error_auth';
  if (status === 400 || status === 403 || status === 404 || status === 415)
    return 'download_unavailable';
  if ([409, 413].includes(status)) return 'media_error_changed';
  return 'download_failed';
}

async function probe(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    method: 'HEAD',
    mode: 'same-origin',
    redirect: 'manual',
    cache: 'no-store',
    signal,
  });
  if (response.type === 'opaqueredirect')
    throw new HttpError(401, { code: 'AUTH_REQUIRED', message: '' });
  checkSessionResponse(response.status);
  return response;
}

// Only a successful attachment response initiates a native download. Don't set an
// anchor's download attribute on an HTTP URL: an intervening error or login page
// must never be saved as the file or navigate away from the conversation.
function stream(url: string, signal: AbortSignal, failed: () => void) {
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.sandbox.add('allow-downloads', 'allow-same-origin');
  frame.referrerPolicy = 'no-referrer';
  frame.src = url;
  frame.onload = frame.onerror = () => {
    // An attachment does not commit a document in the frame.
    frame.remove();
    if (!signal.aborted) failed();
  };
  document.body.append(frame);
  signal.addEventListener('abort', () => frame.remove(), { once: true });
}

function startTransfer(url: string, response: Response, signal: AbortSignal, failed: () => void) {
  if (!response.ok) return failure(response.status);
  if (
    response.headers.get('content-type') !== 'application/octet-stream' ||
    !response.headers.get('content-disposition')?.startsWith('attachment;')
  )
    return 'download_failed';
  signal.throwIfAborted();
  stream(url, signal, failed);
}

export async function downloadOriginal(
  source: DownloadSource,
  signal: AbortSignal,
  failed: () => void,
) {
  // A link has no open reader. Resolve the current file only on explicit click.
  if (source.kind === 'path') {
    const { threadId, path } = source;
    const query = new URLSearchParams({ path, view: mediaView() });
    const url = `/api/threads/${encodeURIComponent(threadId)}/download?${query}`;
    const response = await probe(url, signal);
    if (response.status !== 403 && response.status !== 404)
      return startTransfer(url, response, signal, failed);

    // Generated images and Skill documents may have narrower, preview-only grants
    // outside ordinary roots. Only the existing format-specific readers can use them.
    if (localImageType(path) && /(^|[\\/])generated_images[\\/]/i.test(path)) {
      const image = await fetchLocalImage(threadId, path, signal);
      return saveBlob(image.slice(0, image.size, 'application/octet-stream'), path, signal);
    }
    if (filePreviewFormat(path) !== 'markdown' || !/(^|[\\/])skills[\\/]/i.test(path))
      return failure(response.status);
  }
  switch (source.kind) {
    case 'path':
    case 'document': {
      const file = await api.previewFile(source.threadId, source.path, signal);
      if (
        source.kind === 'document' &&
        (file.path !== source.file.path || file.content !== source.file.content)
      )
        return 'media_error_changed';
      // Readers require lossless UTF-8 and retain the BOM and line endings.
      return saveBlob(
        new Blob([file.content], { type: 'application/octet-stream' }),
        source.path,
        signal,
      );
    }
    case 'image': {
      // The gateway checks scope, size and signature before hashing the original bytes.
      const response = await probe(localImageUrl(source.threadId, source.path), signal);
      if (!response.ok) return failure(response.status);
      if (response.headers.get('etag') !== source.etag) return 'media_error_changed';
      signal.throwIfAborted();
      save(source.src, source.path);
      break;
    }
    case 'attachment': {
      const { threadId, history, dataUrl } = source;
      if (!imageDataBytes(dataUrl)) return 'download_unavailable';
      if (history) {
        if (!threadId) return 'download_unavailable';
        const item = await api.threadItem(
          threadId,
          history.turnId,
          history.itemId,
          signal,
          history.index,
        );
        if (
          item.id !== history.itemId ||
          item.type !== 'userMessage' ||
          item.images?.[0] !== dataUrl
        )
          return 'media_error_changed';
      }
      signal.throwIfAborted();
      const extension = dataUrl.slice('data:image/'.length, dataUrl.indexOf(';'));
      save(dataUrl, source.name || `image-${(history?.index ?? 0) + 1}.${extension}`);
      break;
    }
    case 'media': {
      if (source.url.startsWith('blob:')) {
        save(source.url, source.name);
        return;
      }
      const url = new URL(source.url, location.origin);
      if (url.origin !== location.origin) return 'download_unavailable';
      url.searchParams.set('download', '1');
      const response = await probe(url.href, signal);
      return startTransfer(url.href, response, signal, failed);
    }
  }
}

export function downloadFailure(error: unknown) {
  return failure(error instanceof HttpError ? error.status : 0);
}
