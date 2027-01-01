import { expect, it } from 'vitest';
import { uploadDeadline } from '../../src/web/lib/failed-uploads';

const video = {
  id: 'a',
  kind: 'video',
  size: 42,
  contentType: 'video/webm',
  name: 'clip.webm',
} as const;
const other = { ...video, id: 'b' };
it('only checks retained local attachments, even with identical file names', () => {
  const local = [
    { ...video, expiresAt: 10 },
    { ...other, expiresAt: 20 },
  ];
  expect(uploadDeadline(local, [other, video])).toBe(10);
  expect(uploadDeadline(local, [other])).toBe(20);
  expect(uploadDeadline(local, [])).toBe(Infinity);
  expect(uploadDeadline(undefined, [video])).toBe(Infinity);
  expect(uploadDeadline([other], [other])).toBe(Infinity);
});
