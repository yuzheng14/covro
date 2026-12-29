import { localImageType, SVG_TYPE } from '../shared/images.js';
import type { CodexImageOutput } from '../codex/types.js';
import { generatedImageLocation, generatedImagesUnavailable } from './generated-images.js';
import { AppError } from '../shared/errors.js';
import { readLocalFile, type FileScope } from './local-files.js';

export { temporaryFileRoots as temporaryImageRoots } from './local-files.js';
export type { FileRoot as ImageRoot } from './local-files.js';

export const MAX_LOCAL_IMAGE_BYTES = 20 * 1024 * 1024;

// Check the file signature only. Never parse XML entities or embed SVG markup in the page.
function hasSvgRoot(data: Buffer) {
  const header = data.subarray(0, 64 * 1024).toString('utf8');
  const prolog = /\s*(?:<\?xml\s[^?]*\?>|<!--[\s\S]*?-->|<!DOCTYPE\s+svg\b[^[<>]*>)/y;
  let start = 0;
  while (prolog.test(header)) start = prolog.lastIndex;
  const root = /^\s*<svg(?=\s)[^<>]*>/.exec(header.slice(start))?.[0];
  return !!root && /\sxmlns\s*=\s*(["'])http:\/\/www\.w3\.org\/2000\/svg\1/.test(root);
}

function hasAvifBrand(data: Buffer) {
  // The ftyp box contains a major brand, a minor version, then compatible brands.
  if (data.length < 16 || data.toString('latin1', 4, 8) !== 'ftyp') return false;
  const size = data.readUInt32BE();
  if (size < 16 || size > data.length || size % 4 !== 0) return false;
  for (let offset = 8; offset < Math.min(size, 64 * 1024); offset += 4) {
    if (offset === 12) continue;
    const brand = data.toString('latin1', offset, offset + 4);
    if (brand === 'avif' || brand === 'avis') return true;
  }
  return false;
}

function matchesSignature(data: Buffer, contentType: string): boolean {
  switch (contentType) {
    case SVG_TYPE:
      return hasSvgRoot(data);
    case 'image/avif':
      return hasAvifBrand(data);
    case 'image/bmp': {
      if (data.length < 26 || data.toString('latin1', 0, 2) !== 'BM') return false;
      const pixels = data.readUInt32LE(10);
      return pixels >= 26 && pixels < data.length;
    }
    case 'image/x-icon': {
      if (data.length < 22 || data.readUInt32LE() !== 0x10000) return false;
      const count = data.readUInt16LE(4);
      const length = data.readUInt32LE(14);
      const offset = data.readUInt32LE(18);
      return count > 0 && offset >= 6 + 16 * count && length > 0 && offset + length <= data.length;
    }
    case 'image/png':
      return data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    case 'image/jpeg':
      return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
    case 'image/gif':
      return ['GIF87a', 'GIF89a'].includes(data.subarray(0, 6).toString('latin1'));
    case 'image/webp':
      return (
        data.length >= 12 &&
        data.subarray(0, 4).toString('latin1') === 'RIFF' &&
        data.subarray(8, 12).toString('latin1') === 'WEBP'
      );
    default:
      return false;
  }
}

export async function readLocalImage(
  path: string | undefined,
  scope: FileScope,
  output?: CodexImageOutput,
) {
  let contentType = '';
  let generated = false;
  const { bytes } = await readLocalFile(path, scope, {
    code: 'IMAGE',
    async resolveLocation(path, scope) {
      const location = await generatedImageLocation(path, scope, output);
      generated = location.generated;
      return location;
    },
    label: '图片',
    maxBytes: MAX_LOCAL_IMAGE_BYTES,
    sizeError: '图片超过 20 MiB 预览限制',
    validatePath(candidate) {
      contentType = localImageType(candidate) ?? '';
      if (!contentType)
        throw new AppError(
          'UNSUPPORTED_IMAGE_TYPE',
          '暂不支持这种图片格式，请转为 PNG 或 JPEG 后预览',
          415,
        );
    },
  });
  if (generated && !output?.isCurrent()) throw generatedImagesUnavailable();
  if (!matchesSignature(bytes, contentType))
    throw new AppError('INVALID_IMAGE_CONTENT', '文件内容与图片格式不符', 415);
  return { bytes, contentType };
}
