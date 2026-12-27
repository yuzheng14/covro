import { expect, test, type Locator } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { confirmCompatibility, controlRuntime, createEmptyThread } from './helpers';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
);

test.use({ hasTouch: true });

test.beforeEach(async ({ page, request }) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const { cwd } = await (await request.get('/api/threads/' + id)).json();
  await writeFile(join(cwd, 'docs/chart.png'), png);
  await writeFile(
    join(cwd, 'docs/实施 方案.md'),
    [
      '# 交付计划',
      '[受限文档](~/.codex/notes/draft.md) · [缺失图片](missing.png)',
      '检查进度。\n\n'.repeat(10),
      '![进度](chart.png)',
      '实施细节。\n\n'.repeat(20),
    ].join('\n\n'),
  );
  await page.locator('.composer-box textarea').fill('[markdown-files] 整理实施方案');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
});

async function checkClose(button: Locator) {
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute('aria-keyshortcuts', 'Escape');
  const { right, top, width } = await button.evaluate((node) => {
    const dialog = node.closest('dialog')!.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    return { right: dialog.right - rect.right, top: rect.top - dialog.top, width: rect.width };
  });
  expect(right).toBeLessThanOrEqual(12);
  expect(top).toBeLessThanOrEqual(16);
  return width;
}

test('Escape returns from an image through a resized reader without opening a path or losing the draft', async ({
  page,
}) => {
  const draft = page.locator('.composer-box textarea');
  await page.locator('.composer-box input[type=file]').setInputFiles({
    name: 'draft.png',
    mimeType: 'image/png',
    buffer: png,
  });
  await draft.fill('补充交付计划并保留图片');
  await draft.evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(2, 6, 'backward'));
  const link = page.getByRole('link', { name: '阅读实施方案' });
  await link.tap();
  await checkClose(page.getByRole('button', { name: '关闭文件预览' }));
  const thumbnail = page.locator('.file-preview button.local-image-open');
  await thumbnail.evaluate((node) => node.scrollIntoView({ block: 'center' }));
  await thumbnail.tap();
  await page.setViewportSize({ width: 390, height: 844 });
  const closeImage = page.getByRole('button', { name: '关闭图片预览' });
  expect(await checkClose(closeImage)).toBe(44);
  await page.keyboard.press('Escape');
  await expect(page.locator('.file-preview:modal')).toBeVisible();
  await expect(thumbnail).toBeFocused();
  await expect(page.locator('.file-path-popover')).toHaveCount(0);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(thumbnail).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
  await expect(draft).toHaveValue('补充交付计划并保留图片');
  await expect(page.locator('.composer-images img')).toHaveCount(1);
  expect(
    await draft.evaluate((input: HTMLTextAreaElement) => [
      input.selectionStart,
      input.selectionEnd,
      input.selectionDirection,
    ]),
  ).toEqual([2, 6, 'backward']);
});

test('a missing image and denied child document keep the same close target on a narrow screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  const link = page.getByRole('link', { name: '阅读实施方案' });
  await link.tap();
  const close = page.getByRole('button', { name: '关闭文件预览' });
  expect(await checkClose(close)).toBe(44);
  const missing = page.getByRole('link', { name: '缺失图片' });
  await missing.tap();
  await expect(page.locator('.image-preview-dialog [role=alert]')).toBeVisible();
  const imageClose = page.getByRole('button', { name: '关闭图片预览' });
  expect(await checkClose(imageClose)).toBe(44);
  await imageClose.tap();
  await expect(missing).toBeFocused();
  await page.getByRole('link', { name: '受限文档' }).tap();
  await expect(page.locator('.file-preview [role=alert]')).toContainText('只能预览授权目录');
  await expect(page.getByRole('button', { name: '返回上一份文档' })).toBeInViewport();
  expect(await checkClose(close)).toBe(44);
  await close.tap();
  await expect(link).toBeFocused();
});
