import { expect, test, type Locator } from '@playwright/test';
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
  const rejected = [
    '$\\frac{1}{$',
    '\\[\\includegraphics{https://example.invalid/external.png}\\]',
    '$总数=\\unknownCommand{x}$',
    '$\\text{μm}+\\unknownCommand{x}$',
    '$总数=1%comment$',
    '$总数=é$',
    '$总数=я$',
    '$总数=😀$',
    '$总数=\\def\\a{x}' + '\\a'.repeat(501) + '$',
  ];
  const source = [
    '价格 $5 和 $10，公式 $a^2$。',
    '$$' + 'x^2+'.repeat(80) + '1$$',
    ...rejected,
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
  await expect(
    preview.locator('.formula-inline, .formula-display').filter({
      hasNot: page.locator('.katex'),
    }),
  ).toHaveText(rejected);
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

for (const width of [390, 1440])
  test(`CJK labels and micro units render in replies and files at ${width}px`, async ({
    page,
    request,
  }) => {
    const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
    const { cwd } = (await (await request.get('/api/threads/' + id)).json()) as ThreadView;
    const inline = '$路程=速度 \\times 时间$';
    const source = [
      inline + '，\\(平均速度=\\frac{总路程}{总时间}\\)。',
      '\\[\n体积速度\\approx线宽\\times层高\\times打印速度\n\\]',
      '$$面积（平方米）=长 \\times 宽$$',
      '\\[合計=たて \\times よこ + 가로 \\times 세로 + ' + '距离+'.repeat(48) + '1\\]',
      '$v=24\\,\\text{千米/小时}$',
      '\\[\n0.0015\\text{ mm}=1.5\\text{ μm}\n\\]',
      '$μ=2\\text{ \u00b5s}$',
      '`' + inline + '`',
      '~~~\n' + inline + '\n~~~',
    ].join('\n\n');
    await writeFile(join(cwd, 'proof.md'), source);
    await page.setViewportSize({ width, height: 844 });
    await page
      .getByRole('textbox', { name: '任务内容', exact: true })
      .fill('请展示推导里的中文公式。');
    await page.getByRole('button', { name: '发送任务', exact: true }).click();
    await expect(page.locator('.turn-heading .status')).toHaveText('已完成');

    async function checkFormulas(container: Locator) {
      await expect(container.locator('.formula-inline .katex-html')).toContainText([
        '路程=速度×时间',
        '平均速度',
        '千米/小时',
        'μ=2 μs',
      ]);
      await expect(container.locator('.formula-inline math mfrac')).toHaveCount(1);
      await expect(container.locator('.katex-display .katex-html')).toContainText([
        '体积速度≈线宽×层高×打印速度',
        '面积（平方米）',
        'たて×よこ+가로×세로',
        '0.0015 mm=1.5 μm',
      ]);
      await expect(container.locator('code')).toHaveText([inline, inline]);
      const region = container.getByRole('region', { name: '数学公式' });
      await expect(region).toHaveAttribute('data-right', 'true');
      await region.press('ArrowRight');
      await expect(region).toHaveAttribute('data-left', 'true');
      expect(
        await container
          .locator('.markdown')
          .evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }

    const reply = page.getByRole('article', { name: 'Codex 的回复' });
    await checkFormulas(reply);
    await reply.screenshot({ path: test.info().outputPath('cjk-reply.png') });
    await page.getByRole('button', { name: '复制回答', exact: true }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      source + '\n\n[阅读推导](proof.md)',
    );

    await reply.getByRole('link', { name: '阅读推导' }).click();
    const preview = page.getByRole('dialog', { name: 'Markdown 文件预览', exact: true });
    await checkFormulas(preview);
    await preview
      .locator('.markdown')
      .screenshot({ path: test.info().outputPath('cjk-preview.png') });
    await preview.getByRole('button', { name: '复制原文', exact: true }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(source);
  });
