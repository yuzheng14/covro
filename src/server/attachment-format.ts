import type { FileHandle } from 'node:fs/promises';
import { extname } from 'node:path';
import { AppError } from '../shared/errors.js';
import { MAX_AUDIO_BYTES, MAX_VIDEO_BYTES, type AttachmentUpload } from '../shared/attachments.js';

const formats = {
  '.wav': ['audio/wav', 'audio/x-wav', 'audio/wave'],
  '.mp3': ['audio/mpeg', 'audio/mp3'],
  '.m4a': ['audio/mp4', 'audio/x-m4a', 'audio/m4a'],
  '.ogg': ['audio/ogg', 'application/ogg'],
  '.mp4': ['video/mp4'],
  '.mov': ['video/quicktime'],
  '.webm': ['video/webm', 'audio/webm'],
};
const unsupported = () =>
  new AppError(
    'ATTACHMENT_UNSUPPORTED',
    'Use WAV, MP3, M4A, OGG, audio WebM, MP4, video WebM or MOV with a matching media type.',
    415,
  );
const invalid = () =>
  new AppError(
    'ATTACHMENT_INVALID',
    'The media container or track does not match this attachment.',
    415,
  );

export function attachmentFormat(input: Pick<AttachmentUpload, 'name' | 'contentType' | 'size'>) {
  const extension = extname(input.name).toLowerCase();
  if (!Object.hasOwn(formats, extension)) throw unsupported();
  const types = formats[extension as keyof typeof formats];
  const mime = input.contentType.split(';')[0]!.trim().toLowerCase();
  const contentType = extension === '.webm' && mime === 'audio/webm' ? mime : types[0]!;
  if (mime && mime !== 'application/octet-stream' && !types.includes(mime)) throw unsupported();
  const kind = contentType.startsWith('audio/') ? ('audio' as const) : ('video' as const);
  if (input.size > (kind === 'audio' ? MAX_AUDIO_BYTES : MAX_VIDEO_BYTES))
    throw new AppError(
      'ATTACHMENT_TOO_LARGE',
      'Audio is limited to 16 MiB per message and video to 128 MiB per file.',
      413,
    );
  return { extension, contentType, kind };
}

async function read(file: FileHandle, offset: number, size: number) {
  const bytes = Buffer.alloc(size);
  const { bytesRead } = await file.read(bytes, 0, size, offset);
  if (bytesRead !== size) throw invalid();
  return bytes;
}

// Walk only container headers. A phone may put moov after a very large mdat.
async function checkMovie(file: FileHandle, size: number, extension: string) {
  let boxes = 0;
  let audio = false,
    video = false,
    payload = false;
  async function scan(start: number, end: number, level = 0) {
    const child = ['moov', 'trak', 'mdia'][level];
    for (let pos = start; pos < end;) {
      if (++boxes > 512 || pos + 8 > end) throw invalid();
      const header = await read(file, pos, 8);
      const type = header.toString('latin1', 4, 8);
      const length = header.readUInt32BE(0);
      const body = pos + (length === 1 ? 16 : 8);
      const next =
        length === 1
          ? pos + Number((await read(file, pos + 8, 8)).readBigUInt64BE())
          : length
            ? pos + length
            : end;
      if (next < body || next > end) throw invalid();
      if (pos === 0) {
        if (type !== 'ftyp' || next < body + 8) throw invalid();
        const brand = (await read(file, body, 4)).toString('latin1');
        if (
          extension === '.mov'
            ? brand !== 'qt  '
            : !/^(isom|iso[2-9]|mp4[12]|avc1|M4A |M4V |dash)$/u.test(brand)
        )
          throw invalid();
      }
      if (type === child) await scan(body, next, level + 1);
      if (level === 0 && type === 'mdat' && next > body) payload = true;
      if (level === 3 && type === 'hdlr' && next >= body + 12) {
        const track = (await read(file, body + 8, 4)).toString('latin1');
        if (track === 'soun') audio = true;
        if (track === 'vide') video = true;
      }
      pos = next;
    }
  }
  await scan(0, size);
  if (!payload || (extension === '.m4a' ? !audio || video : !video)) throw invalid();
}

/** Container/track validation only. No decoder or subprocess runs on an upload. */
export async function validateAttachment(file: FileHandle, input: AttachmentUpload) {
  const { extension, kind } = attachmentFormat(input);
  if (['.mp4', '.mov', '.m4a'].includes(extension)) return checkMovie(file, input.size, extension);
  const head = await read(file, 0, Math.min(input.size, 65536));
  const data = head.toString('latin1');
  if (
    extension === '.wav' &&
    head.length > 44 &&
    data.startsWith('RIFF') &&
    data.startsWith('WAVE', 8) &&
    head.readUInt32LE(4) + 8 === input.size &&
    data.includes('fmt ') &&
    data.includes('data')
  )
    return;
  if (
    extension === '.ogg' &&
    data.startsWith('OggS\x00') &&
    (data.includes('OpusHead') || data.includes('\x01vorbis'))
  )
    return;
  // Match CodecID elements before the first Cluster. Compressed audio can contain arbitrary text.
  const tracks = data.split('\x1f\x43\xb6\x75', 1)[0]!;
  if (
    extension === '.webm' &&
    head.length >= 4 &&
    head.readUInt32BE(0) === 0x1a45dfa3 &&
    tracks.includes('\x42\x82\x84webm') &&
    (kind === 'video'
      ? /\x86\x85V_(VP8|VP9|AV1)/.test(tracks)
      : /\x86(?:\x86A_OPUS|\x88A_VORBIS)/.test(tracks) && !/\x86.V_/.test(tracks))
  )
    return;
  if (extension === '.mp3' && head.length >= 10) {
    const offset = data.startsWith('ID3')
      ? 10 + head.subarray(6, 10).reduce((n, b) => n * 128 + (b & 127), 0)
      : 0;
    if (offset + 4 < input.size) {
      const frame = await read(file, offset, 4);
      if (
        frame[0] === 255 &&
        (frame[1]! & 0xe6) === 0xe2 &&
        (frame[2]! & 12) !== 12 &&
        frame[2]! >> 4 !== 15
      )
        return;
    }
  }
  throw invalid();
}
