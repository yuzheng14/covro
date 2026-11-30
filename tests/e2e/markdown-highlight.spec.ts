import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ThreadView } from '../../src/shared/types';
import { codeSamples, highlightDocument } from '../fixtures/markdown-highlight';
import {
  chooseSelectOption,
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  openSidebarSettings,
  selectInterfaceLocale,
} from './helpers';

const reply = (page: Page) => page.getByRole('article', { name: 'Codex 的回复' });
const blocks = (container: Locator) => container.locator('.markdown-code-block');
const code = (block: Locator) => block.locator('pre code');
const tokens = (block: Locator) => code(block).locator('span');

async function expectSamples(container: Locator) {
  await expect(blocks(container)).toHaveCount(codeSamples.length);
  for (const [index, { language, source }] of codeSamples.entries()) {
    const block = blocks(container).nth(index);
    if (language && language !== 'constructor') await expect(tokens(block).first()).toBeVisible();
    else await expect(tokens(block)).toHaveCount(0);
    expect(await code(block).textContent()).toBe(source);
  }
}

async function expectCopied(page: Page, block: Locator, source: string) {
  await block.getByRole('button', { name: '复制代码块', exact: true }).click();
  await expect(block.getByRole('status')).toHaveText('已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(source);
}

test.beforeEach(async ({ page, request, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await controlRuntime(request, { reset: true });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
});

async function send(page: Page) {
  await page.getByRole('textbox', { name: '任务内容', exact: true }).fill('[markdown-highlight]');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
}

test('streamed fences retain their source, focus and clipboard text as language and content arrive', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 1120 });
  await send(page);
  const status = page.locator('.turn-heading .status');
  const markdown = reply(page).locator('.markdown');
  const first = blocks(markdown).first();
  const json = blocks(markdown).nth(1);
  await expect(tokens(first).first()).toBeVisible();
  await expect(code(json)).toHaveAttribute('class', 'language-js');
  const scroller = json.locator('pre');
  const original = await scroller.elementHandle();
  await scroller.focus();

  await expect(code(json)).toHaveAttribute('class', 'language-json');
  await expect(code(json)).toContainText('"enabled": tr');
  await expect(tokens(json)).toHaveCount(0);
  await expect(status).toHaveText('执行中');
  await page.screenshot({ path: testInfo.outputPath('streaming.png'), animations: 'disabled' });
  await expectCopied(page, json, '{\n  "enabled": tr\n');
  await scroller.focus();

  // At the end of the current delta the closing line may still acquire more characters.
  await expect(code(json)).toContainText('"retries": 3');
  await expect(tokens(json)).toHaveCount(0);
  await expect(tokens(json).first()).toBeVisible();
  await expect(status).toHaveText('执行中');
  expect(await scroller.evaluate((node, previous) => node === previous, original)).toBe(true);
  await expect(scroller).toBeFocused();
  await expect(status).toHaveText('已完成');
  await expectSamples(markdown);
  for (const [index, { source }] of codeSamples.entries())
    await expectCopied(page, blocks(markdown).nth(index), source);
  await markdown.screenshot({ path: testInfo.outputPath('message-light.png') });

  const keyword = tokens(first)
    .filter({ hasText: /^const$/ })
    .first();
  const color = () => keyword.evaluate((node) => getComputedStyle(node).color);
  const light = await color();
  expect(light).not.toBe(await code(first).evaluate((node) => getComputedStyle(node).color));
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const dark = await color();
  expect(dark).not.toBe(light);
  await markdown.screenshot({ path: testInfo.outputPath('message-dark.png') });

  const settings = await openSidebarSettings(page);
  await chooseSelectOption(page, settings.getByRole('combobox', { name: '外观' }), '浅色');
  await page.keyboard.press('Escape');
  expect(await color()).toBe(light);
  await chooseSelectOption(
    page,
    (await openSidebarSettings(page)).getByRole('combobox', { name: '外观' }),
    '暗色',
  );
  await page.keyboard.press('Escape');
  await page.emulateMedia({ colorScheme: 'light' });
  expect(await color()).toBe(dark);
});

test('Markdown file preview shares highlighting, fallback and exact copy in the four interface languages', async ({
  page,
  request,
}, testInfo) => {
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const thread = (await (await request.get(`/api/threads/${id}`)).json()) as ThreadView;
  await mkdir(join(thread.cwd, 'docs'), { recursive: true });
  const html = 'const markup = "<img src=x onerror=window.highlightInjected=true>";\n';
  const long = 'const value = 1;\n'.repeat(5000) + '  // End of the full source.\n';
  const documentSource =
    highlightDocument +
    `\n\`\`\`js\n${html}\`\`\`\n\n\`\`\`js\n${long}\`\`\`\n\nEnd of document.\n`;
  await writeFile(join(thread.cwd, 'docs/examples.md'), documentSource);
  await page.setViewportSize({ width: 1440, height: 1120 });
  await send(page);
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await expectSamples(reply(page));
  const link = page.getByRole('link', { name: 'Open examples.md' });
  await link.click();
  const preview = page.locator('.file-preview[open]');
  await expect(blocks(preview)).toHaveCount(codeSamples.length + 2);
  for (const [index, { source }] of codeSamples.entries()) {
    const block = blocks(preview).nth(index);
    expect(await code(block).textContent()).toBe(source);
    await expect(tokens(block)).toHaveCount(await tokens(blocks(reply(page)).nth(index)).count());
  }
  await page.screenshot({ path: testInfo.outputPath('preview-desktop-light.png') });
  const markup = blocks(preview).nth(codeSamples.length);
  await expect(tokens(markup).first()).toBeAttached();
  await expect(markup.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => Reflect.get(window, 'highlightInjected'))).toBeUndefined();
  await expectCopied(page, markup, html);
  const oversized = blocks(preview).last();
  await expect(tokens(oversized)).toHaveCount(0);
  expect(await code(oversized).textContent()).toBe(long);
  await expectCopied(page, oversized, long);
  await expect(preview.getByText('End of document.')).toBeAttached();
  await preview.getByRole('button', { name: '复制原文', exact: true }).click();
  await expect(preview.locator('.file-preview-feedback')).toHaveText('已复制 Markdown 原文');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(documentSource);

  const close = () => preview.locator('.file-preview-header button').first().click();
  await close();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  for (const [locale, copyLabel] of [
    ['zh-Hans', '复制代码块'],
    ['en', 'Copy code block'],
    ['ja', 'コードブロックをコピー'],
    ['ko', '코드 블록 복사'],
  ] as const) {
    if (locale !== 'zh-Hans') {
      await selectInterfaceLocale(page, locale);
      const sidebarClose = page.locator('.sidebar-open .brand .mobile-only');
      if (await sidebarClose.isVisible()) await sidebarClose.click();
    }
    await link.click();
    const block = blocks(preview).first();
    await expect(tokens(block).first()).toBeVisible();
    await expect(block.getByRole('button', { name: copyLabel, exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: testInfo.outputPath(`preview-${locale}.png`) });
    await close();
  }
});

test('a failed worker load leaves all code readable and the latest source copyable', async ({
  page,
}) => {
  await page.route('**/assets/markdown-highlight.worker-*.js', (route) => route.abort());
  const failure = page.waitForEvent('requestfailed', {
    predicate: (request) => request.url().includes('/assets/markdown-highlight.worker-'),
  });
  await send(page);
  await failure;
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  const markdown = reply(page).locator('.markdown');
  await expect(blocks(markdown)).toHaveCount(codeSamples.length);
  await expect(markdown.locator('.markdown-code-token')).toHaveCount(0);
  await expectCopied(page, blocks(markdown).nth(1), codeSamples[1].source);
});
