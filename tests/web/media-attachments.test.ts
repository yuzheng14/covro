import { expect, it } from 'vitest';
import { MAX_AUDIO_BYTES, MAX_VIDEO_BYTES } from '../../src/shared/attachments';
import {
  mediaBlock,
  mediaKind,
  mediaLimit,
  type DraftMedia,
} from '../../src/web/lib/media-attachments';
import type { RuntimeSettings } from '../../src/shared/types';

function media(kind: DraftMedia['kind'], size = 1): DraftMedia {
  return {
    kind,
    file: { size } as File,
    progress: 0,
    state: 'uploading',
    owner: { threadId: 't' },
    id: 'id',
  };
}
it('keeps audio limits cumulative, video limits per file and count independent of images', () => {
  expect(
    mediaLimit([
      media('audio', MAX_AUDIO_BYTES),
      media('video', MAX_VIDEO_BYTES),
      media('video', MAX_VIDEO_BYTES),
    ]),
  ).toBeUndefined();
  expect(mediaLimit([media('audio', MAX_AUDIO_BYTES), media('audio')])).toBeTruthy();
  expect(mediaLimit([media('video', MAX_VIDEO_BYTES + 1)])).toBeTruthy();
  expect(mediaLimit([media('video', 0)])).toBeTruthy();
  expect(mediaLimit(Array(5).fill(media('audio')))).toBeTruthy();
});
it('distinguishes audio WebM from video without claiming support for arbitrary formats', () => {
  expect(mediaKind(new File([], 'audio.webm', { type: 'audio/webm;codecs=opus' }))).toBe('audio');
  expect(mediaKind(new File([], 'clip.WEBM'))).toBe('video');
  expect(mediaKind(new File([], 'clip.MOV'))).toBe('video');
  expect(mediaKind(new File([], 'clip.flac', { type: 'audio/flac' }))).toBeUndefined();
});
it('only blocks a reported incompatible selection and leaves connector checks to the server', () => {
  const runtime = {
    reasoningEffort: null,
    model: 'active',
    modelCatalog: {
      provider: 'example',
      models: [
        {
          id: 'active',
          name: 'Audio',
          description: '',
          reasoningEfforts: [],
          inputModalities: ['audio'],
        },
        {
          id: 'next',
          name: 'Text',
          description: '',
          reasoningEfforts: [],
          inputModalities: ['text'],
        },
        {
          id: 'other',
          name: 'Both',
          description: '',
          reasoningEfforts: [],
          inputModalities: ['image', 'audio'],
        },
      ],
    },
  } satisfies RuntimeSettings;
  expect(mediaBlock([media('audio')], runtime)).toBeUndefined();
  expect(mediaBlock([media('audio')], runtime, 'next')).toBe('errors:AUDIO_INPUT_UNAVAILABLE');
  expect(mediaBlock([media('video')], runtime)).toBe('errors:VIDEO_INPUT_UNAVAILABLE');
  expect(mediaBlock([media('video')], runtime, 'other')).toBeUndefined();
  expect(mediaBlock([media('video')], undefined)).toBeUndefined();
  expect(mediaBlock([], runtime, 'next')).toBeUndefined();
});
