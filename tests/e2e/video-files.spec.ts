import { expect, test, type Locator, type Page } from '@playwright/test';
import { copyFile, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ThreadView } from '../../src/shared/types';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  projectGroup,
  testOrigin,
} from './helpers';

const preview = (page: Page) => page.getByRole('dialog', { name: '视频预览', exact: true });
const clip = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const close = (page: Page) => preview(page).getByRole('button', { name: '关闭文件预览' });
const fixture = (extension: string) => `tests/fixtures/video/sample.${extension}`;
const largeFixture = process.env.COVRO_VIDEO_LARGE_FIXTURE;

async function screenshot(page: Page, name: string) {
  const dir = process.env.COVRO_VIDEO_SCREENSHOTS;
  if (dir) {
    await mkdir(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`), animations: 'disabled' });
  }
}

async function loaded(video: Locator) {
  await expect(video).toBeVisible();
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState))
    .toBeGreaterThan(1);
}

async function playOrPause(video: Locator) {
  const { height } = (await video.boundingBox())!;
  // Click the native control in Chromium's media controls, inside its closed shadow root.
  await video.click({ position: { x: 24, y: height - 49 } });
}

async function expectReleased(player: Awaited<ReturnType<Locator['elementHandle']>>) {
  await expect
    .poll(() =>
      player!.evaluate((el: HTMLVideoElement) => ({
        paused: el.paused,
        src: el.getAttribute('src'),
      })),
    )
    .toEqual({ paused: true, src: null });
  await player!.dispose();
}

test.beforeEach(async ({ page, request }) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const thread = (await (await request.get(`/api/threads/${id}`)).json()) as ThreadView;
  const dir = join(thread.cwd, 'video');
  await mkdir(dir, { recursive: true });
  await copyFile(fixture('mp4'), join(dir, '演示 录屏.MP4'));
  await copyFile(fixture('webm'), join(dir, 'demo.webm'));
  await copyFile('tests/fixtures/video/unsupported.mp4', join(dir, 'unsupported.mp4'));
  await writeFile(join(dir, 'index.md'), '[打开 WebM](demo.webm)');
  await rm(join(dir, 'missing.mp4'), { force: true });
  await rm(join(dir, 'restricted.webm'), { force: true });
  // This symlink resolves outside the workspace and all server temp roots.
  await symlink(process.execPath, join(dir, 'restricted.webm'));
  if (largeFixture) await copyFile(largeFixture, join(dir, 'large.mp4'));
  await page
    .getByRole('textbox', { name: '任务内容', exact: true })
    .fill('[video-files] 请提供这次演示的录屏。');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
});

test('an access change releases buffered video and forces a fresh request', async ({
  page,
  request,
}) => {
  const api = '/api/settings/preview-access';
  const original = await (await request.get(api)).json();
  const headers = { Origin: testOrigin };
  try {
    await clip(page, 'WebM 录屏').click();
    const video = preview(page).locator('video');
    await loaded(video);
    const first = await video.elementHandle();
    const src = await video.evaluate((el: HTMLVideoElement) => el.currentSrc);
    expect(new URL(src).searchParams.get('rev')).toContain(original.revision);
    await video.evaluate((el: HTMLVideoElement) => el.play());
    const fresh = page.waitForResponse(
      (r) => r.url().includes('/video?') && r.url() !== src && r.status() === 206,
    );
    const saved = await request.post(api, {
      headers,
      data: { ...original, mode: 'custom', directories: [] },
    });
    expect(saved.ok()).toBe(true);
    await fresh;
    await expectReleased(first);
    await loaded(video);
    await expect(video).toHaveJSProperty('paused', true);
  } finally {
    const latest = await (await request.get(api)).json();
    if (latest.revision !== original.revision) {
      await request.post(api, { headers, data: { ...original, revision: latest.revision } });
    }
  }
});

for (const [width, height] of [
  [1600, 1000],
  [390, 844],
] as const) {
  test(`${width}px: plays and seeks through MP4 and WebM with native controls`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const narrow = width === 390;
    for (const kind of ['MP4', 'WebM']) {
      const link = clip(page, `${kind} 录屏`);
      const media = page.waitForResponse((r) => r.url().includes('/video?') && r.status() === 206);
      await link.click();
      const response = await media;
      expect((await response.allHeaders())['content-type']).toBe(`video/${kind.toLowerCase()}`);
      expect((await response.allHeaders())['cache-control']).toBe('private, no-store');
      const video = preview(page).locator('video[controls][playsinline]');
      await loaded(video);
      await expect(preview(page).locator('.file-preview-title')).toContainText('0:08');
      await expect(video).toHaveJSProperty('paused', true);
      expect(await preview(page).evaluate((node) => node.matches(':modal'))).toBe(narrow);
      const panel = (await preview(page).boundingBox())!;
      if (narrow) expect(panel.width).toBe(width);
      else {
        const conversation = (await page.locator('.main-panel').boundingBox())!;
        expect(conversation.x + conversation.width).toBeLessThanOrEqual(panel.x + 1);
      }
      await playOrPause(video);
      await expect(video).toHaveJSProperty('paused', false);
      await expect
        .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime))
        .toBeGreaterThan(0.1);
      await playOrPause(video);
      await expect(video).toHaveJSProperty('paused', true);
      const bounds = (await video.boundingBox())!;
      const trackY = bounds.y + bounds.height - 23;
      await page.mouse.move(bounds.x + 24, trackY);
      await page.mouse.down();
      await page.mouse.move(bounds.x + bounds.width * 0.67, trackY, { steps: 6 });
      await page.mouse.up();
      await expect
        .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime))
        .toBeGreaterThan(4);
      await expect(video).toHaveJSProperty('seeking', false);
      await video.evaluate((el: HTMLVideoElement) => (el.volume = 0.35));
      await expect(video).toHaveJSProperty('volume', 0.35);
      if ((narrow && kind === 'WebM') || (!narrow && kind === 'MP4'))
        await screenshot(page, narrow ? 'mobile-webm' : 'desktop-mp4');
      const original = await video.elementHandle();
      await close(page).click();
      await expect(preview(page)).toHaveCount(0);
      await expectReleased(original);
      await expect(link).toBeFocused();
    }
  });
}

test('replaces and releases playback on file, session and project changes', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await expect(clip(page, '外部视频')).toHaveAttribute('href', 'https://example.com/demo.mp4');
  await clip(page, '播放说明').click();
  await page.getByRole('link', { name: '打开 WebM' }).click();
  const video = preview(page).locator('video');
  await loaded(video);
  await playOrPause(video);
  const first = await video.elementHandle();
  await clip(page, 'MP4 录屏').click();
  await loaded(video);
  await expectReleased(first);

  await playOrPause(video);
  const second = await video.elementHandle();
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  await createEmptyThread(page);
  await expect(preview(page)).toHaveCount(0);
  await expectReleased(second);
  await page.evaluate((threadId) => {
    const destination = { projectId: 'fixture', threadId };
    window.location.hash = `notification=${encodeURIComponent(JSON.stringify(destination))}`;
  }, id);
  await clip(page, 'MP4 录屏').click();
  await loaded(video);
  await playOrPause(video);
  const third = await video.elementHandle();
  await projectGroup(page, '另一个项目').locator('.project-link').click();
  await expect(preview(page)).toHaveCount(0);
  await expectReleased(third);
});

test('distinguishes missing files, access and unsupported playback, and can retry', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [link, message, name] of [
    ['缺失文件', '视频文件不存在或已被删除', 'missing'],
    ['受限文件', '其他会话的专属目录', 'restricted'],
    ['不支持的编码', '浏览器不支持此视频的格式或编码', 'unsupported'],
  ] as const) {
    await clip(page, link).click();
    await expect(preview(page).getByRole('alert')).toContainText(message);
    await screenshot(page, `mobile-${name}`);
    if (name !== 'missing') {
      await close(page).click();
      continue;
    }
    const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
    const thread = (await (await page.request.get(`/api/threads/${id}`)).json()) as ThreadView;
    await copyFile(fixture('mp4'), join(thread.cwd, 'video/missing.mp4'));
    await preview(page).getByRole('button', { name: '重新加载' }).click();
    await loaded(preview(page).locator('video'));
    await close(page).click();
  }
});

if (largeFixture)
  test('seeks beyond the buffer of a large video with a new HTTP range', async ({ page }) => {
    await clip(page, '长视频').click();
    const video = preview(page).locator('video');
    await loaded(video);
    const seekTo = await video.evaluate((el: HTMLVideoElement) => {
      const target = el.duration * 0.8;
      for (let i = 0; i < el.buffered.length; i++)
        if (target >= el.buffered.start(i) && target <= el.buffered.end(i))
          throw new Error('The seek target must be outside the media buffer');
      return target;
    });
    const range = page.waitForResponse(async (r) => {
      if (!r.url().includes('/video?') || r.status() !== 206) return false;
      const contentRange = (await r.allHeaders())['content-range'];
      return Number(/^bytes (\d+)-/.exec(contentRange ?? '')?.[1]) > 1024 * 1024;
    });
    await video.evaluate((el: HTMLVideoElement, target) => (el.currentTime = target), seekTo);
    await range;
    await expect(video).toHaveJSProperty('seeking', false);
    // Chromium rounds media timestamps to microseconds, including fractional durations.
    expect(await video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeCloseTo(seekTo, 5);
    await close(page).click();
  });

test('shows specific read, login, change and server errors with a safe legacy fallback', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  for (const [status, reason, message] of [
    [403, 'VIDEO_UNREADABLE', '请检查运行 Covro 的账号是否有读取权限'],
    [403, '', '无法访问此视频文件'],
    [403, 'AUDIO_UNREADABLE', '无法访问此视频文件'],
    [403, 'PRIVATE_DETAIL', '无法访问此视频文件'],
    [401, '', '登录已失效'],
    [409, 'PREVIEW_ACCESS_CHANGED', '文件或预览权限已更改'],
    [409, 'VIDEO_CHANGED', '文件或预览权限已更改'],
    [503, '', '服务处理预览请求时出错'],
  ] as const) {
    await page.route('**/video?**', (route) =>
      route.fulfill({
        status,
        headers:
          reason && route.request().method() === 'HEAD' ? { 'X-Covro-Media-Error': reason } : {},
        body: '',
      }),
    );
    await clip(page, 'MP4 录屏').click();
    await expect(preview(page).getByRole('alert')).toContainText(message);
    if (reason === 'VIDEO_UNREADABLE') await screenshot(page, 'desktop-unreadable');
    await close(page).click();
    await page.unroute('**/video?**');
  }
});

test('reports a login redirect without following the probe and retries the player', async ({
  page,
}) => {
  const requests: string[] = [];
  await page.route('**/sign-in', (route) => {
    requests.push('sign-in');
    return route.fulfill({ status: 200, body: '' });
  });
  await page.route('**/video?**', (route) => {
    const method = route.request().method();
    requests.push(method);
    return route.fulfill(
      method === 'HEAD'
        ? { status: 302, headers: { Location: '/sign-in' } }
        : { status: 403, body: '' },
    );
  });
  await clip(page, 'WebM 录屏').click();
  await expect(preview(page).getByRole('alert')).toContainText('登录已失效');
  expect(requests).toEqual(['GET', 'HEAD']);
  await page.unroute('**/video?**');
  await preview(page).getByRole('button', { name: '重新加载' }).click();
  await loaded(preview(page).locator('video'));
});
