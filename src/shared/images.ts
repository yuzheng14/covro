export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

// Local previews are decoded by the browser. They are not Codex image inputs.
export const SVG_TYPE = 'image/svg+xml';
const localTypes: Record<string, string | undefined> = {
  '.png': 'image/png',
  '.apng': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.jfif': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': SVG_TYPE,
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
};

export function localImageType(path: string) {
  const dot = path.lastIndexOf('.');
  return dot < 0 ? undefined : localTypes[path.slice(dot).toLowerCase()];
}

/** Accept only inline raster images; never fetch URLs or read server paths. */
export function imageDataBytes(value: string): number | undefined {
  const comma = value.indexOf(',');
  if (!/^data:image\/(png|jpeg|webp|gif);base64$/.test(value.slice(0, comma))) return;
  const data = value.slice(comma + 1);
  if (!data.length || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return;
  return (data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
}
