import { expect, test, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  createThreadButton,
} from './helpers';

test.use({ hasTouch: true, isMobile: true });

const viewer = (page: Page) => page.locator('.image-preview-dialog');
const viewport = (page: Page) => viewer(page).locator('.image-preview-viewport');
const zoom = (page: Page) => viewer(page).locator('output');

async function png(page: Page, width: number, height: number) {
  const bytes = await page.evaluate(
    ([w, h]) => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.fillRect(0, 0, w, h);
      return canvas.toDataURL().split(',')[1]!;
    },
    [width, height] as const,
  );
  return Buffer.from(bytes, 'base64');
}

async function doubleTap(page: Page, x: number, y: number) {
  await page.touchscreen.tap(x, y);
  await page.touchscreen.tap(x, y);
}

async function openDocument(page: Page) {
  await controlRuntime(page.request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const { cwd } = await (await page.request.get('/api/threads/' + id)).json();
  const docs = join(cwd, 'docs');
  const generated = join(cwd, '..', 'user/.codex/generated_images');
  await mkdir(generated, { recursive: true });
  await writeFile(join(generated, 'tall.png'), await png(page, 800, 3200));
  await writeFile(join(docs, 'wide.png'), await png(page, 2400, 500));
  await writeFile(join(docs, 'small.png'), await png(page, 64, 48));
  await writeFile(
    join(docs, '实施 方案.md'),
    '[长图](~/.codex/generated_images/tall.png) · [宽图](wide.png) · [小图](small.png)',
  );
  await page.locator('.composer-box textarea').fill('[markdown-files] 请展示图片');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await page.locator('.composer-box textarea').fill('保留草稿');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('link', { name: '阅读实施方案', exact: true }).tap();
}

async function open(page: Page, name: string) {
  const link = page.getByRole('link', { name, exact: true });
  await link.tap();
  await expect(viewport(page)).toHaveCSS('touch-action', 'none');
  await expect(zoom(page)).toHaveText('100%');
  await expect(viewer(page).getByRole('button', { name: '关闭图片预览' })).toBeFocused();
  return link;
}

test('pinch follows the midpoint without zooming the page, then hands off to one finger', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Native multi-touch injection uses CDP');
  await openDocument(page);
  const link = await open(page, '宽图');
  const session = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', ...xs: number[]) =>
    session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: xs.map((x, id) => ({ id, x, y: 400 })),
    });
  const left = () => viewport(page).evaluate((node) => node.scrollLeft);
  await touch('touchStart', 120, 220);
  await touch('touchMove', 90, 290);
  await expect(zoom(page)).toHaveText('200%');
  // Image x=170 at fit is under x=190 now, i.e. scrollLeft = 2 * 170 - 190.
  await expect.poll(left).toBeCloseTo(150, 0);
  await touch('touchMove', 60, 260);
  await expect.poll(left).toBeCloseTo(180, 0);
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [{ id: 1, x: 260, y: 400 }],
  });
  expect(await left()).toBeCloseTo(180, 0);
  await touch('touchMove', 140);
  await expect.poll(left).toBeCloseTo(100, 0);
  await touch('touchCancel');
  expect(await left()).toBeCloseTo(100, 0);
  await touch('touchStart', 120);
  await touch('touchMove', 355);
  await touch('touchEnd');
  await expect.poll(left).toBe(0);
  for (let i = 0; i < 2; i++) {
    await touch('touchStart', 350);
    await touch('touchMove', 40);
    await touch('touchEnd');
  }
  await expect.poll(left).toBe(390);
  await touch('touchStart', 170, 205);
  await touch('touchMove', 60, 340);
  await touch('touchEnd');
  await expect(zoom(page)).toHaveText('400%');
  await expect(viewer(page).getByRole('button', { name: '放大图片' })).toBeDisabled();
  await touch('touchStart', 20, 370);
  await touch('touchMove', 180, 200);
  await touch('touchEnd');
  await expect(zoom(page)).toHaveText('50%');
  await expect(viewer(page).getByRole('button', { name: '缩小图片' })).toBeDisabled();
  expect(await page.evaluate(() => visualViewport!.scale)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(link).toBeFocused();
  await session.detach();
});

test('generated and workspace images reset between opens, preserve the draft and return focus', async ({
  page,
}) => {
  await openDocument(page);
  const tall = await open(page, '长图');
  await expect(viewer(page).locator('img')).toHaveJSProperty('naturalHeight', 3200);
  const box = (await viewport(page).boundingBox())!;
  await doubleTap(page, 195, box.y + box.height - 12);
  await expect(zoom(page)).toHaveText('200%');
  await expect
    .poll(() =>
      viewport(page).evaluate((node) => node.scrollHeight - node.scrollTop - node.clientHeight),
    )
    .toBeCloseTo(12, 0);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect
    .poll(() =>
      viewport(page).evaluate((node) => {
        const rect = node.querySelector('img')!.getBoundingClientRect();
        return node.clientHeight < 390 && Math.abs(rect.height - 2 * node.clientHeight) < 1;
      }),
    )
    .toBe(true);
  await expect(zoom(page)).toHaveText('200%');
  await page.keyboard.press('0');
  await expect(zoom(page)).toHaveText('100%');
  await page.keyboard.press('=');
  await expect(zoom(page)).toHaveText('125%');
  await page.keyboard.press('Escape');
  await expect(tall).toBeFocused();
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page, '小图');
  const img = viewer(page).locator('img');
  await expect(img).toHaveCSS('width', '64px');
  // Get the center once. Re-running actionability checks between taps can
  // exceed the double-tap window on a busy worker.
  const small = (await img.boundingBox())!;
  const tapCenter = () => doubleTap(page, small.x + small.width / 2, small.y + small.height / 2);
  await tapCenter();
  await expect(img).toHaveCSS('width', '128px');
  await tapCenter();
  await expect(img).toHaveCSS('width', '64px');
  await viewer(page).getByRole('button', { name: '关闭图片预览' }).tap();
  await expect(page.getByRole('link', { name: '小图', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.composer-box textarea')).toHaveValue('保留草稿');
});

test('interrupted contacts cannot resume panning or trigger a double tap', async ({ page }) => {
  await openDocument(page);
  await open(page, '宽图');
  const area = viewport(page);
  const contact = (type: string, pointerId: number, clientX: number) =>
    viewer(page)
      .locator('img')
      .dispatchEvent(type, { pointerId, pointerType: 'touch', clientX, clientY: 400 });
  const left = () => area.evaluate((node) => node.scrollLeft);
  await contact('pointerdown', 1, 140);
  await contact('pointerdown', 2, 240);
  await contact('pointermove', 2, 340);
  await expect(zoom(page)).toHaveText('200%');
  await contact('pointercancel', 2, 340);
  const initial = await left();
  await contact('pointermove', 1, 190);
  await contact('pointerup', 1, 190);
  expect(await left()).toBe(initial);
  for (const event of ['lostpointercapture', 'blur', 'visibilitychange', 'pagehide']) {
    await contact('pointerdown', 3, 240);
    if (event === 'lostpointercapture') await contact(event, 3, 240);
    else
      await page.evaluate(
        (type) => (type === 'visibilitychange' ? document : window).dispatchEvent(new Event(type)),
        event,
      );
    await contact('pointermove', 3, 120);
    await contact('pointerup', 3, 120);
    expect(await left()).toBe(initial);
  }
  await page.touchscreen.tap(195, 400);
  await expect(zoom(page)).toHaveText('200%');
  await expect(viewer(page).locator('.image-preview-toolbar')).toHaveCSS('touch-action', 'auto');
});

test('an image-only bubble fits the thumbnail on send and after opening it from history', async ({
  page,
}) => {
  await controlRuntime(page.request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await page.locator('.composer-box input[type=file]').setInputFiles({
    name: 'wide.png',
    mimeType: 'image/png',
    buffer: await png(page, 1280, 180),
  });
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');

  const images = page.locator('.user-message .message-images');
  const thumbnail = images.locator('img');
  const checkFit = async () => {
    await expect(thumbnail).toHaveJSProperty('naturalWidth', 1280);
    await expect(thumbnail).toHaveCSS('width', '260px');
    await expect(images).toHaveCSS('width', '260px');
  };
  await checkFit();
  await page.reload();
  await images.locator('.image-disclosure').tap();
  await checkFit();

  await page.setViewportSize({ width: 320, height: 568 });
  await expect(thumbnail).toBeInViewport({ ratio: 1 });
  expect(await images.evaluate((el) => el.scrollWidth)).toBeLessThan(260);
});

test('draft and historical thumbnails share gestures without sending or leaking attachment bytes', async ({
  page,
}) => {
  await controlRuntime(page.request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createThreadButton(page).click();
  await page.setViewportSize({ width: 320, height: 568 });
  const composer = page.locator('.composer-box textarea');
  const picker = page.locator('.composer-box input[type=file]');
  const file = { name: 'chart.png', mimeType: 'image/png', buffer: await png(page, 960, 760) };
  const reads: string[] = [];
  page.on('request', (request) => {
    if (
      /\/(images|turns|threads)$/.test(new URL(request.url()).pathname) &&
      (request.method() === 'POST' || request.url().includes('/images?'))
    )
      reads.push(request.url());
  });
  await composer.fill('待发送');
  await picker.setInputFiles([
    file,
    { ...file, name: 'broken.png', buffer: Buffer.from('broken') },
  ]);
  const draft = page.locator('.composer-images .attachment-image-open');
  await expect(draft).toHaveCount(2);
  await draft.first().tap();
  await expect(viewport(page)).toHaveCSS('touch-action', 'none');
  await doubleTap(page, 210, 260);
  await expect(zoom(page)).toHaveText('200%');
  await expect(viewer(page).locator('a,code')).toHaveCount(0);
  await viewer(page).locator('.image-preview-heading button').tap();
  await expect(draft.first()).toBeFocused();
  await expect(composer).toHaveValue('待发送');
  await draft.last().press('Enter');
  await expect(viewer(page).getByRole('alert')).toContainText('图片无法解码');
  await expect(viewer(page)).not.toContainText('data:image');
  await expect(viewer(page).locator('a')).toHaveCount(0);
  await expect(viewport(page)).toHaveCSS('touch-action', 'auto');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '移除图片 2' }).click();
  await expect(draft).toHaveCount(1);
  expect(reads).toEqual([]);
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await page.reload();
  const sent = page.locator('.message-images .attachment-image-open');
  await expect(sent).toHaveCount(0);
  await page.locator('.message-images .image-disclosure').tap();
  await expect(sent).toBeVisible();
  await composer.fill('新的草稿');
  await picker.setInputFiles(file);
  await expect(draft).toHaveCount(1);
  await sent.scrollIntoViewIfNeeded();
  const reading = () => page.locator('.conversation-scroll').evaluate((node) => node.scrollTop);
  const top = await reading();
  await sent.tap();
  await expect(viewport(page)).toHaveCSS('touch-action', 'none');
  await expect(zoom(page)).toHaveText('100%');
  await doubleTap(page, 210, 260);
  await expect(zoom(page)).toHaveText('200%');
  await page.keyboard.press('Escape');
  await expect(sent).toBeFocused();
  expect(await reading()).toBeCloseTo(top, 0);
  await expect(composer).toHaveValue('新的草稿');
  await expect(draft).toHaveCount(1);
  expect(reads.filter((path) => path.includes('/images?'))).toEqual([]);
});

test('a path-only attachment is fetched on demand with its literal name and can be retried', async ({
  page,
}) => {
  await controlRuntime(page.request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  const bytes = await png(page, 900, 500);
  const requests: string[] = [];
  await page.route('**/api/threads/*/images?*', (route) => {
    requests.push(new URL(route.request().url()).searchParams.get('path')!);
    return requests.length === 1
      ? route.fulfill({
          status: 404,
          json: { error: { code: 'IMAGE_NOT_FOUND', message: '找不到图片' } },
        })
      : route.fulfill({ contentType: 'image/png', body: bytes });
  });
  await page.locator('.composer-box textarea').fill('[local-attachment] 查看附件');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  const file = page.getByRole('link', { name: '原图 #1%20.png', exact: true });
  await expect(file).toBeVisible();
  expect(requests).toEqual([]);
  await file.press('Enter');
  await viewer(page).getByRole('button', { name: '重试加载图片' }).tap();
  await expect(viewport(page)).toHaveCSS('touch-action', 'none');
  expect(requests).toEqual(Array(2).fill('/Users/demo/Desktop/原图 #1%20.png'));
  const rect = (await viewer(page).locator('img').boundingBox())!;
  await doubleTap(page, rect.x + rect.width / 2, rect.y + rect.height / 2);
  await expect(zoom(page)).toHaveText('200%');
  await page.keyboard.press('Escape');
  await expect(file).toBeFocused();
});

test('closing an edited attachment keeps the failed message in edit mode', async ({ page }) => {
  await controlRuntime(page.request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.composer-box input[type=file]').setInputFiles({
    name: 'detail.png',
    mimeType: 'image/png',
    buffer: await png(page, 840, 920),
  });
  await page.locator('.composer-box textarea').fill('保留附件');
  await page.route('**/api/threads/*/turns', (route) =>
    route.fulfill({
      status: 400,
      json: { error: { code: 'BAD_REQUEST', message: '测试发送失败' } },
    }),
  );
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  const failed = page.locator('.failed-message');
  await expect(failed.getByRole('button', { name: '预览图片：图片 1', exact: true })).toBeVisible();
  await failed.getByRole('button', { name: '编辑消息' }).click();
  const editor = failed.locator('textarea');
  await editor.fill('继续编辑');
  const thumbnail = failed.locator('.attachment-image-open');
  await thumbnail.press('Enter');
  await expect(viewer(page).getByRole('heading')).toHaveText('图片 1');
  await expect(viewport(page)).toHaveCSS('touch-action', 'none');
  await doubleTap(page, 195, 400);
  await expect(zoom(page)).toHaveText('200%');
  await page.keyboard.press('Escape');
  await expect(thumbnail).toBeFocused();
  await expect(editor).toHaveValue('继续编辑');
  await expect(failed.locator('.failed-images img')).toHaveCount(1);
});
