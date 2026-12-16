import { expect, test } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ThreadView } from '../../src/shared/types';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  expectThreadReady,
} from './helpers';

test.beforeEach(async ({ page, request, context }) => {
  await controlRuntime(request, { reset: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await expectThreadReady(page);
});

test('split TeX delimiters and commands render in the reply, reload and copy as Markdown', async ({
  page,
  request,
}) => {
  await page
    .getByRole('textbox', { name: '任务内容', exact: true })
    .fill('[markdown-math] 举一个光滑函数的例子');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  const reply = page.getByRole('article', { name: 'Codex 的回复' });
  await expect(reply.locator('li .katex')).toHaveCount(3);
  const piecewise = reply.locator('.formula-display').first();
  await expect(piecewise.locator('math mtr')).toHaveCount(2);
  await expect(piecewise.locator('.katex-html')).toContainText('≤');
  await expect(reply.locator('.formula-inline .katex')).toHaveCount(5);
  await expect(reply.locator('.katex-display')).toHaveCount(2);
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const thread = (await (await request.get('/api/threads/' + id)).json()) as ThreadView;
  const original = thread.turns[0]!.items.find((item) => item.type === 'agentMessage')!.text!;
  expect(original).toContain('x\\leq 0\\\\\n');
  await page.reload();
  await expect(reply.locator('.katex')).toHaveCount(7);
  await expect(piecewise.locator('math mtr')).toHaveCount(2);
  await page.getByRole('button', { name: '复制回答', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(original);
});

test('document math scrolls locally, preserves bad or untrusted input and never loads external content', async ({
  page,
  request,
}) => {
  const attempts: string[] = [];
  await page.route('https://example.invalid/**', (route) => {
    attempts.push(route.request().url());
    return route.abort();
  });
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const { cwd } = (await (await request.get('/api/threads/' + id)).json()) as ThreadView;
  const bad = '$\\frac{1}{$';
  const external = '\\[\\includegraphics{https://example.invalid/external.png}\\]';
  const source = [
    '价格 $5 和 $10，公式 $a^2$。',
    '$$' + 'x^2+'.repeat(80) + '1$$',
    bad,
    external,
    '\\(x + y',
    '**后续段落**',
  ].join('\n\n');
  await writeFile(join(cwd, 'proof.md'), source);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.getByRole('textbox', { name: '任务内容', exact: true }).fill('[markdown-math] 说明');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await page.getByRole('link', { name: '阅读推导' }).click();
  const preview = page.getByRole('dialog', { name: 'Markdown 文件预览', exact: true });
  const region = preview.getByRole('region', { name: '数学公式' }).first();
  await expect(region.locator('.katex-display')).toBeVisible();
  await expect(preview.locator('.katex')).toHaveCount(2);
  await expect(preview).toContainText('价格 $5 和 $10');
  await expect(preview).toContainText(bad);
  await expect(preview).toContainText(external);
  await expect(preview).toContainText('\\(x + y');
  await expect(preview.locator('strong')).toHaveText('后续段落');
  await expect(preview.locator('img')).toHaveCount(0);
  expect(attempts).toEqual([]);
  await expect(region).toHaveAttribute('data-right', 'true');
  await region.press('ArrowRight');
  await expect(region).toHaveAttribute('data-left', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  expect(
    await preview.locator('.markdown').evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await preview.getByRole('button', { name: '复制原文', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(source);
});
