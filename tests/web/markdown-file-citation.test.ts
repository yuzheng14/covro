import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { FilePreviewProvider } from '../../src/web/components/FilePreviewProvider';
import { ImagePreviewProvider } from '../../src/web/components/ImagePreview';
import { MarkdownContent } from '../../src/web/components/MarkdownContent';
import { parseFileCitation } from '../../src/web/lib/markdown-file-citation';

const citation = (path: string) =>
  ':codex-file-citation{path=' + JSON.stringify(path) + ' purpose="output"}';

function render(text: string, assistantMessage = true, threadId: string | undefined = 'demo') {
  return renderToStaticMarkup(
    createElement(FilePreviewProvider, {
      threadId,
      children: createElement(ImagePreviewProvider, {
        threadId,
        children: createElement(MarkdownContent, { text, assistantMessage }),
      }),
    }),
  );
}

it('keeps filenames literal and attaches only the existing thread-scoped preview targets', () => {
  const path = '/example/中文 #1%20?**草稿**.md';
  const html = render(
    '前文' + citation(path) + '，' + citation('图.png') + '。\n\n' + citation('交付.pdf'),
  );
  expect(parseFileCitation(citation(path))).toBe(path);
  expect(html).toContain('<p>前文<span class="file-path">');
  expect(html).toContain('href="/api/threads/demo/markdown?' + new URLSearchParams({ path }) + '"');
  expect(html).toContain('</svg>中文 #1%20?**草稿**.md</a>');
  expect(html).toContain('，<span class="file-path">');
  expect(html).toContain('/images?path=' + encodeURIComponent('图.png'));
  expect(html).toContain('</span>。</p>');
  expect(html).toContain('</svg>交付.pdf</button>');
  expect(html).not.toMatch(/<img|<strong|<iframe|href="[^"]*pdf/);
  for (const [name, route] of [
    ['a.json', 'json'],
    ['a.txt', 'text'],
    ['a.mp4', 'video'],
    ['a.mp3', 'audio'],
  ]) {
    expect(render(citation(name!))).toContain('/api/threads/demo/' + route + '?path=' + name);
  }
  expect(render(citation(path), true, '')).not.toContain('href');
});

it('supports quoted names and output in either position without requiring a purpose', () => {
  expect(parseFileCitation(':codex-file-citation{ path = "a.pdf" }')).toBe('a.pdf');
  expect(parseFileCitation(':codex-file-citation{purpose="output" path="a.pdf"}')).toBe('a.pdf');
  for (const path of ['C:\\docs\\文档.pdf', '工作区/图📎 "终稿".pdf', 'docs/a%2Fb.txt'])
    expect(parseFileCitation(citation(path))).toBe(path);
});

it.each([
  '',
  ' ',
  ' a.md',
  'foo/',
  '..',
  '/a/..',
  '//host/file',
  '\\\\host\\foo',
  'https://example.org/file.md',
  'javascript:alert(0)',
  'data:text/plain,foo',
  'file:///tmp/file',
  'a\u0000b',
  'a\nb',
  'a\u007fb',
  '\ud800.png',
  'a'.repeat(4097),
])('rejects unsafe or invalid paths %#', (path) => {
  expect(parseFileCitation(citation(path))).toBeUndefined();
  expect(render(citation(path))).not.toMatch(/class="file-path"|href=|<img/);
});

it.each([
  'path="a.md" path="b.md"',
  'path="a.md" purpose="other"',
  'purpose="output" path="a.md" purpose="output"',
  'path="a.md" onClick="go()"',
  'purpose="output"',
  'path=123',
  'path="bad\\x"',
  'path="https://example.org/a.md"',
])('leaves unsupported attributes as text and resumes on the same line %#', (attributes) => {
  const html = render(':codex-file-citation{' + attributes + '} **后文** ' + citation('next.pdf'));
  expect(html).toContain(':codex-file-citation');
  expect(html).toContain('<strong>后文</strong>');
  expect(html.match(/class="file-path"/g)).toHaveLength(1);
  expect(html).not.toContain('href');
});

it('protects literal examples, escapes, other authors, link labels and code blocks', () => {
  const marker = citation('example.md');
  const examples = [
    '`' + marker + '`',
    '```text\n' + marker + '\n```',
    '    ' + marker,
    '\\' + marker,
    '[' + marker + '](https://example.org)',
  ];
  for (const example of examples) {
    const html = render(example);
    expect(html).toContain(':codex-file-citation');
    expect(html).not.toContain('class="file-path"');
  }
  expect(render(marker, false)).not.toContain('class="file-path"');
});

it('keeps split and incomplete markers inert even when the filename resembles an image embed', () => {
  const marker = citation('docs/![image](hidden.png).pdf');
  for (let i = 1; i < marker.length; i++) {
    const partial = render(marker.slice(0, i) + '\n\n**next**');
    expect(partial).not.toMatch(/class="file-path"|local-image-|<img/);
    expect(partial).toContain('<strong>next</strong>');
  }
  expect(render(marker)).toContain('</svg>![image](hidden.png).pdf</button>');
  const html = render(marker.slice(0, -1) + ' ' + citation('next.pdf'));
  expect(html).toContain('next.pdf</button>');
  expect(html).not.toContain('local-image-');
});
