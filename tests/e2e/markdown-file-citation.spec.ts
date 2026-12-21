import { expect, test, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { confirmCompatibility, controlRuntime, createEmptyThread } from './helpers';

const pdf = '/example/output/pdf/演示文件-50mm.pdf';
const guide = 'docs/说明 #1%20.md';
const reply = (page: Page) => page.getByRole('article', { name: 'Codex 的回复' });

test.beforeEach(async ({ page, request, context }) => {
  await controlRuntime(request, { reset: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
});

async function send(page: Page, prompt: string) {
  const reads: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (/\/(markdown|json|text|images|video|audio)$/.test(url.pathname))
      reads.push(url.searchParams.get('path')!);
  });
  await page.getByRole('textbox', { name: '任务内容', exact: true }).fill(prompt);
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  return reads;
}

test('streams and restores literal citations alongside the equivalent Markdown link', async ({
  page,
  request,
}) => {
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const { cwd } = await (await request.get('/api/threads/' + id)).json();
  await writeFile(join(cwd, guide), '# 交付说明');
  const reads = await send(page, '请整理这次交付的图纸和说明。');
  const output = reply(page);
  const files = output.locator('.file-path');
  await expect(output).toContainText(':codex-file-citation{path=');
  await expect(files).toHaveCount(0);
  const names = ['演示文件-50mm.pdf', '说明 #1%20.md', '图表.png', '演示文件-50mm.pdf'];
  await expect(files).toHaveText(names);
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await expect(output).toContainText('请对照 说明 #1%20.md 和 图表.png。');
  await expect(output.locator('.file-path > :is(button,a) > .lucide-file')).toHaveCount(4);
  const paths = output.getByRole('button', { name: names[0], exact: true });
  await expect(paths).toHaveCount(2);
  for (const button of await paths.all()) {
    await button.press('Enter');
    await expect(output.locator('.file-path-value')).toHaveText(pdf);
    await page.keyboard.press('Tab');
    const copy = output.getByRole('button', { name: '复制路径' });
    await expect(copy).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(copy.locator('.lucide-check')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(pdf);
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
  }
  await createEmptyThread(page);
  await expect(files).toHaveCount(0);
  await page.locator(`[data-thread-id="${id}"]`).click();
  await expect(files).toHaveText(names);
  await page.reload();
  await expect(files).toHaveText(names);
  expect(reads).toEqual([]);
  await output.getByRole('link', { name: '说明 #1%20.md' }).click();
  await expect(page.getByRole('heading', { name: '交付说明' })).toBeVisible();
  expect(reads).toEqual([guide]);
  await page.keyboard.press('Escape');
  const image = page.waitForRequest((r) => r.url().includes('/images?'));
  await output.getByRole('link', { name: '图表.png' }).click();
  expect(new URL((await image).url()).searchParams.get('path')).toBe('/example/图表.png');
});

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('keeps examples inert, paths copyable and restricted or missing previews scoped', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.emulateMedia({ colorScheme: 'dark' });
    const example = ':codex-file-citation{path="example.pdf"}';
    const reads = await send(page, '[citation-examples] ' + example);
    await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
    await expect(page.locator('.user-text')).toContainText(example);
    const output = reply(page);
    await expect(output.locator('p > code, pre code')).toHaveText([example, example]);
    await expect(output).toContainText(':codex-file-citation{path="https://example.org/a.md"}');
    await expect(output).toContainText('后文 missing.md');
    await expect(output.locator('a')).toHaveCount(2);
    const long = 'result'.repeat(12) + '.zip';
    await output.getByRole('button', { name: long }).tap();
    const popup = output.locator('.file-path-popover');
    await expect(popup).toBeInViewport({ ratio: 1 });
    await popup.getByRole('button', { name: '复制路径' }).tap();
    await expect(popup.locator('.lucide-check')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
      '/example/' + 'archive/'.repeat(24) + long,
    );
    expect(await output.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.locator('.turn-heading').tap();
    await output.getByRole('button', { name: '查看路径：受限.md' }).tap();
    await expect(popup).toContainText('/example/受限.md');
    expect(reads).toEqual([]);
    await page.locator('.turn-heading').tap();
    for (const [name, status] of [
      ['受限.md', 403],
      ['missing.md', 404],
    ] as const) {
      const response = page.waitForResponse((r) => r.url().includes('/markdown?'));
      await output.getByRole('link', { name }).tap();
      expect((await response).status()).toBe(status);
      const reader = page.getByRole('dialog', { name: 'Markdown 文件预览' });
      await expect(reader.getByRole('alert')).toBeVisible();
      await expect(reader.locator('.file-preview-path')).toContainText(name);
      await page.keyboard.press('Escape');
    }
  });
});
