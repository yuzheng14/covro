import { toUSVString } from 'node:util';
import { createHash } from 'node:crypto';
import type { FileHandle } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, resolve } from 'node:path';
import type { Logger } from '../logging/logger.js';
import { logContext } from '../logging/context.js';
import { Readable } from 'node:stream';
import { AppError } from '../shared/errors.js';
import { audioContentType, videoContentType } from '../shared/file-preview.js';
import { openLocalFile, type FileScope } from './local-files.js';

export async function openLocalMedia(
  path: string | undefined,
  scope: FileScope,
  kind: 'audio' | 'video',
) {
  const audio = kind === 'audio';
  const contentType = audio ? audioContentType : videoContentType;
  const opened = await openLocalFile(path, scope, {
    code: audio ? 'AUDIO' : 'VIDEO',
    label: audio ? '音频' : '视频',
    validatePath(candidate) {
      if (contentType(candidate)) return;
      throw audio
        ? new AppError('UNSUPPORTED_AUDIO_TYPE', '不支持此音频文件类型', 415)
        : new AppError('UNSUPPORTED_VIDEO_TYPE', '仅支持 MP4 和 WebM 视频文件', 415);
    },
  });
  return describeFile(opened, contentType(opened.candidate)!);
}

/** A direct download uses only regular file roots, never a format-specific preview grant. */
export async function openLocalDownload(path: string | undefined, scope: FileScope) {
  const opened = await openLocalFile(path, scope, {
    code: 'DOWNLOAD',
    label: '下载',
    async resolveLocation(path, scope) {
      return { path: path.startsWith('~/') ? resolve(homedir(), path.slice(2)) : path, scope };
    },
    validatePath(candidate) {
      // Windows alternate data streams and device names are not ordinary files.
      if (
        process.platform === 'win32' &&
        (candidate.slice(2).includes(':') ||
          /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(basename(candidate)))
      )
        throw new AppError('INVALID_DOWNLOAD_PATH', '下载路径无效', 400);
    },
  });
  return describeFile(opened, 'application/octet-stream');
}

function describeFile(
  { file, before, candidate, path: canonical }: Awaited<ReturnType<typeof openLocalFile>>,
  contentType: string,
) {
  const { dev, ino, size, mtimeMs, ctimeMs } = before;
  return {
    file,
    size,
    contentType,
    name: basename(candidate),
    identity: JSON.stringify([candidate, canonical, dev, ino, size, mtimeMs, ctimeMs]),
  };
}

// Remember a bounded set of fingerprints from a player request or a download HEAD,
// never bytes or grants. Reopen under the current policy before every comparison.
export class FileViews {
  private readonly views = new Map<string, string>();

  async check(
    media: ReturnType<typeof describeFile>,
    threadId: string,
    view: string | undefined,
    download: boolean,
  ) {
    if (view && /^[a-f0-9]{32}$/.test(view)) {
      const current = createHash('sha256')
        .update(JSON.stringify([threadId, media.identity]))
        .digest('hex');
      const previous = this.views.get(view);
      if (!previous && !download) {
        if (this.views.size >= 1024) this.views.delete(this.views.keys().next().value!);
        this.views.set(view, current);
        return;
      }
      if (previous === current) return;
    } else if (!download) return;
    await media.file.close();
    throw new AppError(
      media.contentType === 'application/octet-stream'
        ? 'DOWNLOAD_CHANGED'
        : media.contentType.startsWith('audio/')
          ? 'AUDIO_CHANGED'
          : 'VIDEO_CHANGED',
      '文件已更改，请重新打开预览。',
      409,
    );
  }
}

function disposition(name: string) {
  const encoded = encodeURIComponent(toUSVString(name)).replace(
    /['()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  const fallback = name.replace(/[^a-zA-Z0-9_. -]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function byteRange(header: string | null, size: number) {
  // Ignore unknown units and multipart requests. Native players use single byte ranges.
  if (!header || !/^bytes=/i.test(header) || header.includes(',')) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2]) || size === 0) return null;
  const [, first, last] = match;
  if (!first) {
    const suffix = Number(last);
    return suffix > 0 ? { start: Math.max(0, size - suffix), end: size - 1 } : null;
  }
  const start = Number(first);
  const end = last ? Math.min(Number(last), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

export async function streamFile(
  {
    file,
    size,
    contentType,
    name,
  }: { file: FileHandle; size: number; contentType: string; name: string },
  request: Request,
  download?: { logger: Logger },
) {
  const headers = {
    'Accept-Ranges': download ? 'none' : 'bytes',
    'Content-Type': download ? 'application/octet-stream' : contentType,
    ...(download && { 'Content-Disposition': disposition(name) }),
    'Content-Security-Policy': "default-src 'none'; sandbox",
  };
  // No validator is issued, so an If-Range precondition never matches.
  const head = request.method === 'HEAD';
  const range = byteRange(
    head || download || request.headers.has('If-Range') ? null : request.headers.get('Range'),
    size,
  );
  if (range === null) {
    await file.close();
    return {
      body: null,
      status: 416 as const,
      headers: { ...headers, 'Content-Range': `bytes */${size}` },
    };
  }
  const response = {
    status: range ? (206 as const) : (200 as const),
    headers: {
      ...headers,
      'Content-Length': String(range ? range.end - range.start + 1 : size),
      ...(range && { 'Content-Range': `bytes ${range.start}-${range.end}/${size}` }),
    },
  };
  if (head || size === 0) {
    await file.close();
    return { ...response, body: null };
  }
  // Use the authorized descriptor. EOF, stream cancellation and client abort all close it.
  const stream = file.createReadStream({
    ...(range ?? { start: 0, end: size - 1 }),
    signal: request.signal,
  });
  if (download) {
    const log = download.logger.child({ ...logContext(), component: 'preview' });
    stream.once('close', () => {
      if (stream.bytesRead !== size || stream.errored)
        log.warn('preview.download_interrupted', {
          outcome: request.signal.aborted ? 'aborted' : 'incomplete',
          outputBytes: stream.bytesRead,
        });
    });
  }
  const body = Readable.toWeb(stream, { strategy: { highWaterMark: 1 } });
  return { ...response, body: body as ReadableStream<Uint8Array> };
}
