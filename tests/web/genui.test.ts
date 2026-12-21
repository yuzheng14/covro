import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MarkdownContent } from '../../src/web/components/MarkdownContent';
import { parseAutomationReference } from '../../src/web/lib/genui';

const wrap = (json: string) => '\uE200genui\uE202' + json + '\uE201';
const id = 'Automation_00000000000000000000000000000001';
const marker = wrap(JSON.stringify({ display_automation: { automation_id: id } }));
const render = (text: string, assistantMessage = true) =>
  renderToStaticMarkup(createElement(MarkdownContent, { text, assistantMessage }));
const card = 'class="automation-card"';

it('renders once on completion, preserves neighboring prose and multiple markers', () => {
  for (let end = 1; end < marker.length; end++) {
    const part = marker.slice(0, end);
    expect(parseAutomationReference(part)).toBeUndefined();
    expect(render(part)).not.toContain(card);
  }
  expect(parseAutomationReference(marker)).toBe(id);
  expect(
    parseAutomationReference(wrap('  {"display_automation": {"automation_id":"demo-1"}}  ')),
  ).toBe('demo-1');
  const html = render('**Before**\n\n' + marker + '\n\n第二项' + marker + '。');
  expect(html.split(card)).toHaveLength(3);
  expect(html).toContain('<strong>Before</strong>');
  expect(html).toContain('第二项<span');
  expect(html).toContain('</span>。</p>');
  expect(html).not.toContain(id);
  expect(html).not.toContain('genui');
});

it('uses only the identifier, even if the model suggests a status, schedule or action', () => {
  const injected = wrap(
    JSON.stringify({
      display_automation: {
        automation_id: id,
        name: 'untrusted',
        status: 'enabled',
        schedule: 'weekly',
        url: 'https://example.org',
        action: 'run',
        html: '![image](preview.png)',
      },
    }),
  );
  expect(parseAutomationReference(injected)).toBe(id);
  expect(render(injected)).toBe(render(marker));
  expect(render(injected)).not.toMatch(/href=|<img|<iframe|<script|untrusted|enabled|weekly/);
});

it.each([
  '',
  'null',
  '[]',
  '{}',
  '{oops}',
  '{"display_automation":',
  '{"display_automation":null}',
  '{"other":{"automation_id":"a"}}',
  '{"display_automation":{"automation_id":"a"},"unknown":true}',
  '{"display_automation":[]}',
  '{"display_automation":{"automation_id":17}}',
  '{"display_automation":{"automation_id":""}}',
  '{"display_automation":{"automation_id":" A "}}',
  '{"display_automation":{"automation_id":"https://example.org"}}',
  '{"display_automation":{"automation_id":"![x](preview.png)"}}',
  '{"display_automation":{"automation_id":"a\\nb"}}',
  '{"display_automation":{"automation_id":"' + 'x'.repeat(257) + '"}}',
  '{"display_automation":{"automation_id":"a","extra":"' + 'x'.repeat(4096) + '"}}',
])('keeps malformed or unknown payloads inert and resumes at the next marker %#', (json) => {
  const source = wrap(json);
  expect(parseAutomationReference(source)).toBeUndefined();
  const html = render(source + ' **next** ' + marker);
  expect(html).toContain('genui');
  expect(html).toContain('<strong>next</strong>');
  expect(html.split(card)).toHaveLength(2);
  expect(html).not.toMatch(/href=|<img|<iframe|local-image-/);
});

it('protects examples, partial JSON and adjacent file references', () => {
  for (const source of [
    '`' + marker + '`',
    '~~~text\n' + marker + '\n~~~',
    '    ' + marker,
    '[' + marker + '](https://example.org)',
  ]) {
    expect(render(source)).toContain('genui');
    expect(render(source)).not.toContain(card);
  }
  expect(render(marker, false)).not.toContain(card);
  const incomplete = '\uE200genui\uE202{"other":"![image](hidden.png)"';
  const html = render(incomplete + marker + ':codex-file-citation{path="guide.pdf"}');
  expect(html).toContain('![image](hidden.png)');
  expect(html).not.toMatch(/local-image-|<img/);
  expect(html).toContain(card);
  expect(html).toContain('guide.pdf</button>');
});

it('ends a partial marker before subsequent Markdown and keeps JSON payloads literal', () => {
  const broken = '\uE200genui\uE202{"display_automation":';
  const html = render(broken + ' `' + marker + '` **next** :codex-file-citation{path="x.pdf"}');
  expect(html).toContain('<code>');
  expect(html).not.toContain(card);
  expect(html).toContain('<strong>next</strong>');
  expect(html).toContain('x.pdf</button>');
  const nested = wrap(
    JSON.stringify({ other: [':codex-file-citation{path="x.pdf"}', '![x](a.png)'] }),
  );
  expect(render(nested)).not.toMatch(/class="file-path"|local-image-|href=/);
});

it('never interprets markup or nested file actions even inside invalid delimited JSON', () => {
  const broken = wrap('{bad: *![sample](preview.png)* :codex-file-citation{path="demo.md"}}');
  for (let end = 1; end < broken.length; end++) {
    expect(render(broken.slice(0, end))).not.toMatch(/local-image-|href=|<img/);
  }
  const html = render(broken + ' **next**');
  expect(html).toContain('![sample](preview.png)');
  expect(html).toContain(':codex-file-citation');
  expect(html).not.toMatch(/class="file-path"|local-image-|href=|<img/);
  expect(html).toContain('<strong>next</strong>');
});
