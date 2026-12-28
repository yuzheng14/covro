import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { mapItem } from '../../src/codex/mapping';
import { FilePreviewProvider } from '../../src/web/components/FilePreviewProvider';
import { MarkdownContent } from '../../src/web/components/MarkdownContent';
import { UserMessage } from '../../src/web/components/UserMessage';
import { localPreviewPath } from '../../src/web/lib/local-files';

it('routes local audio links and embedded attachments without eagerly mounting a player', () => {
  const html = renderToStaticMarkup(
    createElement(FilePreviewProvider, {
      threadId: 'thread',
      children: createElement(MarkdownContent, {
        text: '[片头](../intro%20music.MP3) ![原稿](mix.opus) [结尾](file:///C:/work/final.m4a) [外部](https://example.com/out.wav) ![站内](/api/one.mp3) [![封面](nested.ogg)](clip.flac)',
        baseFile: 'docs/index.md',
      }),
    }),
  );
  for (const path of [
    'docs/../intro music.MP3',
    'docs/mix.opus',
    'C:/work/final.m4a',
    'docs/clip.flac',
  ]) {
    expect(html).toContain('/api/threads/thread/audio?' + new URLSearchParams({ path }));
  }
  expect(html).toContain('href="https://example.com/out.wav"');
  expect(html).not.toMatch(/<audio|<video|<img|nested\.ogg|one\.mp3/);
});

it('preserves literal local audio attachment paths and the user text, including on Windows', () => {
  const path = 'C:\\work\\take #1%20.WAV';
  const item = mapItem({
    type: 'userMessage',
    id: 'one',
    clientId: null,
    content: [
      { type: 'text', text: 'Play this', text_elements: [] },
      { type: 'localAudio', path },
    ],
  });
  expect(item.text).toBe('Play this');
  expect(item.localAttachmentPaths).toEqual([path]);
  const html = renderToStaticMarkup(
    createElement(FilePreviewProvider, {
      threadId: 'thread',
      children: createElement(UserMessage, { item, turnId: 'turn' }),
    }),
  );
  expect(html).toContain('href="/api/threads/thread/audio?path=C%3A%5Cwork%5Ctake+%231%2520.WAV"');
  expect(html).toContain('>take #1%20.WAV</a>');
});

it.each([
  'https://example.com/a.mp3',
  'file://remote/a.ogg',
  '/api/a.wav',
  '/preview/a.flac',
  '//host/a.m4a',
  'a.mp3.exe',
  '%00.opus',
])('keeps %s outside the local audio reader', (input) => {
  expect(localPreviewPath(input)).toBeUndefined();
});
