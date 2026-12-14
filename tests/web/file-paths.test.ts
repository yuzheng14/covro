import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FilePreviewProvider } from '../../src/web/components/FilePreviewProvider';
import { MarkdownContent } from '../../src/web/components/MarkdownContent';
import {
  displayFilePath,
  localLinkPath,
  localPreviewPath,
  relativeToFile,
} from '../../src/web/lib/local-files';
import { localImagePath } from '../../src/web/lib/local-images';

it.each([
  [
    '/Users/demo/Downloads/%E6%9E%84%E5%BB%BA%E4%BA%A7%E7%89%A9%201.zip?raw=1#L1',
    '/Users/demo/Downloads/构建产物 1.zip',
  ],
  [
    'file://localhost/Users/demo/.agents/skills/周报%20助手/SKILL.md:12:3?raw#L4',
    '/Users/demo/.agents/skills/周报 助手/SKILL.md',
  ],
  ['file:///Users/demo/README', '/Users/demo/README'],
  ['file:///C:/Users/demo/output.newtype', 'C:/Users/demo/output.newtype'],
  ['file:///assets/private.zip', '/assets/private.zip'],
  ['/tmp/no-extension', '/tmp/no-extension'],
  ['src/entry.ts:18:4#L18', 'src/entry.ts'],
  ['app.tsx:10', 'app.tsx'],
  ['图%23%3F%2520.png:18', '图#?%20.png'],
  ['./dist/.env', './dist/.env'],
  ['../app/data.v1.unknown', '../app/data.v1.unknown'],
  ['~/Downloads/archive.zip', '~/Downloads/archive.zip'],
])('identifies written paths independently from preview support: %s', (input, expected) => {
  expect(localLinkPath(input)).toBe(expected);
});

it.each([
  [
    '/Users/demo/Movies/示例%2026.220/双平台发布材料/',
    '/Users/demo/Movies/示例 26.220/双平台发布材料/',
  ],
  ['file:///Volumes/Studio%20A/exports/', '/Volumes/Studio A/exports/'],
  ['~/Downloads/package.md/', '~/Downloads/package.md/'],
  ['C:/Users/demo/clip.mp4%2F', 'C:/Users/demo/clip.mp4/'],
])('preserves local directories for copying without opening a viewer: %s', (href, expected) => {
  expect(localLinkPath(href)).toBe(expected);
  expect(localPreviewPath(href)).toBeUndefined();
  expect(localImagePath(href)).toBeUndefined();
});

it.each([
  'https://example.com/a.zip?path=/work/a.md',
  'https://example.com/Users/demo/',
  '//example.com/Users/demo/',
  'file://server/Users/demo/',
  '/api/threads/',
  '/settings/',
  './docs/',
  '../',
  'http://localhost:123/a.zip',
  '//server/share.zip',
  'file://host/path.zip',
  'javascript:alert(0).zip',
  'data:text/plain,a.zip',
  'blob:https://example.com/a.zip',
  '%68ttps%3A%2F%2Fexample.com/a.zip',
  '%2f%2fexample.com/a.zip',
  '/api/threads/t/markdown?path=%2Fwork%2Fdoc.md',
  '/api/downloads/file.zip',
  '/preview/token/path.mp4',
  '/assets/app.js',
  '/covro.svg',
  '/settings',
  '/help/overview',
  'docs/start',
  '?next=/docs/file.zip',
  '#intro',
  '/#notification=id',
  'docs/',
  '/tmp/bad%00.zip',
  '/tmp/%5C.zip',
  '/tmp/%ZZ.zip',
])('does not turn routes, URLs or invalid targets into file actions: %s', (input) => {
  expect(localLinkPath(input)).toBeUndefined();
  expect(localPreviewPath(input)).toBeUndefined();
  expect(localImagePath(input)).toBeUndefined();
});

it('uses only an explicit directory or document and keeps unknown bases visible', () => {
  expect(displayFilePath('docs/文件.txt')).toEqual({ text: 'docs/文件.txt', unresolved: true });
  expect(displayFilePath('./local.zip', 'relative')).toEqual({
    text: './local.zip',
    unresolved: true,
  });
  expect(displayFilePath('~/a.zip', '/project')).toEqual({ text: '~/a.zip', unresolved: true });
  expect(displayFilePath('/tmp/symlink/file.zip', '/other')).toEqual({
    text: '/tmp/symlink/file.zip',
    unresolved: false,
  });
  expect(
    displayFilePath(relativeToFile('../data/./file.zip', 'docs/note.md'), '/project/').text,
  ).toBe('/project/data/file.zip');
  expect(displayFilePath('data/a.zip', 'C:\\workspace').text).toBe('C:\\workspace\\data\\a.zip');
  expect(displayFilePath('docs/one.zip', '/a').text).not.toEqual(
    displayFilePath('docs/one.zip', '/b').text,
  );
});

it('keeps real anchors for supported previews and web links, never for a path-only file', () => {
  const html = renderToStaticMarkup(
    createElement(FilePreviewProvider, {
      threadId: 'thread',
      children: createElement(MarkdownContent, {
        text: '[产物](file:///Users/demo/产物.zip) [其他](result.foo) [文档](guide.md:4?x=2) [站内](/api/export.zip) [外部](https://example.com/result.zip) [危险](javascript:alert%281%29)',
      }),
    }),
  );
  expect(html).toMatch(/<button[^>]*><svg[^>]*aria-hidden="true"[^>]*>.*?<\/svg>产物<\/button>/);
  expect(html).toMatch(/<button[^>]*><svg[^>]*aria-hidden="true"[^>]*>.*?<\/svg>其他<\/button>/);
  expect(html).toContain('href="/api/threads/thread/markdown?path=guide.md"');
  expect(html).toContain('href="/api/export.zip"');
  expect(html).toContain('href="https://example.com/result.zip"');
  expect(html).not.toMatch(/href="(?:javascript:|file:|result.foo)/);
});

it('shortens raw path labels while keeping descriptive links and full destinations', () => {
  const html = renderToStaticMarkup(
    createElement(FilePreviewProvider, {
      threadId: 'thread',
      children: createElement(MarkdownContent, {
        text: '[/work/guide.md](/work/guide.md) [目录](/work/docs/) [Read the guide](/work/guide.md#intro)',
      }),
    }),
  );
  expect(html).toContain('href="/api/threads/thread/markdown?path=%2Fwork%2Fguide.md"');
  expect(html).toContain('>guide.md</a>');
  expect(html).toContain('>Read the guide</a>');
  expect(html).toContain('>目录</button>');
});
