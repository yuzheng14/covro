import { expect, test, type Locator, type Page } from '@playwright/test';
import { copyFile, mkdir, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { confirmCompatibility, controlRuntime, createEmptyThread, projectGroup } from './helpers';

const dialog = (page: Page) => page.getByRole('dialog', { name: '音频预览', exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });
const audio = (page: Page) => dialog(page).locator('audio[controls][preload="metadata"]');
const close = (page: Page) => dialog(page).getByRole('button', { name: '关闭文件预览' });
const sample = (name: string) => join('tests/fixtures/audio', name);
const evidence = process.env.COVRO_AUDIO_SCREENSHOTS;

test.beforeAll(async () => {
  if (evidence) await mkdir(evidence, { recursive: true });
});

async function screenshot(page: Page, name: string) {
  if (!evidence) return;
  await page.screenshot({ path: join(evidence, name + '.png'), animations: 'disabled' });
}

// Sparse stereo PCM keeps even an hour-long seek test independent of codecs and downloads.
async function writeWav(path: string, seconds: number) {
  const bytes = seconds * 48000 * 4;
  const header = Buffer.from(
    '524946460000000057415645666d7420100000000100020080bb000000ee0200040010006461746100000000',
    'hex',
  );
  header.writeUInt32LE(bytes + 36, 4);
  header.writeUInt32LE(bytes, 40);
  // A short quiet 750 Hz tone followed by sparse silence for the long fixture.
  const pcm = Buffer.alloc(Math.min(seconds, 12) * 48000 * 4);
  for (let i = 0; i < pcm.length; i += 4) {
    const sample = Math.round(600 * Math.sin((2 * Math.PI * 750 * (i / 4)) / 48000));
    pcm.writeInt16LE(sample, i);
    pcm.writeInt16LE(sample, i + 2);
  }
  await writeFile(path, Buffer.concat([header, pcm]));
  await truncate(path, 44 + bytes);
}

async function loaded(page: Page) {
  await expect(audio(page)).toBeVisible();
  await expect
    .poll(() => audio(page).evaluate((el: HTMLAudioElement) => el.readyState))
    .toBeGreaterThan(0);
  await expect(audio(page)).toHaveJSProperty('paused', true);
}

async function expectReleased(player: Awaited<ReturnType<Locator['elementHandle']>>) {
  await expect
    .poll(() =>
      player!.evaluate((el: HTMLAudioElement) => ({
        paused: el.paused,
        src: el.getAttribute('src'),
        buffered: el.buffered.length,
        network: el.networkState,
        readyState: el.readyState,
      })),
    )
    .toEqual({ paused: true, src: null, buffered: 0, network: 0, readyState: 0 });
  await player!.dispose();
}

async function prepare(page: Page) {
  await controlRuntime(page.request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const { cwd } = await (await page.request.get(`/api/threads/${id}`)).json();
  const dir = join(cwd, 'audio');
  await mkdir(dir, { recursive: true });
  await copyFile(sample('sample.mp3'), join(dir, '片头 配音.MP3'));
  await writeWav(join(dir, '录音 #1%20.wav'), 12);
  await writeWav(join(dir, 'sample.wav'), 12);
  for (const file of [
    'sample.m4a',
    'sample.ogg',
    'sample.opus',
    'sample.flac',
    'unsupported.m4a',
  ]) {
    await copyFile(sample(file), join(dir, file));
  }
  await writeFile(join(dir, 'script.txt'), '欢迎收听');
  await writeFile(
    join(dir, 'cover.png'),
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    ),
  );
  await writeFile(
    join(dir, 'index.md'),
    '[相对路径](sample.wav) · [文件链接](' +
      pathToFileURL(join(dir, '片头 配音.MP3')).href +
      ')\n\n' +
      '[缺失录音](missing.mp3) · [受限录音](restricted.wav) · [损坏录音](broken.ogg) · [不支持的编码](unsupported.m4a)',
  );
  await rm(join(dir, 'missing.mp3'), { force: true });
  await rm(join(dir, 'restricted.wav'), { force: true });
  await symlink(process.execPath, join(dir, 'restricted.wav'));
  await writeFile(join(dir, 'broken.ogg'), 'not audio');
  const reads: string[] = [];
  page.on('request', (request) => {
    if (/\/(audio|images)\?/.test(request.url())) reads.push(request.method());
  });
  await page
    .getByRole('textbox', { name: '任务内容', exact: true })
    .fill('请整理这段录音和片头配音。');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await expect(link(page, '录音 #1%20.wav')).toBeVisible();
  await expect(page.locator('.user-message')).not.toContainText('[localAudio]');
  expect(reads).toEqual([]);
  return { dir, id, reads };
}

for (const mobile of [false, true]) {
  test.describe(mobile ? 'mobile' : 'desktop', () => {
    test.use({ isMobile: mobile, hasTouch: mobile });
    test('plays, pauses and scrubs links and local attachments', async ({ page }) => {
      const { reads } = await prepare(page);
      await page.setViewportSize(
        mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      );
      for (const [label, name, type] of [
        ['片头配音', '片头 配音.MP3', 'audio/mpeg'],
        ['录音 #1%20.wav', '录音 #1%20.wav', 'audio/wav'],
        ['录音原稿', 'sample.wav', 'audio/wav'],
      ] as const) {
        const response = page.waitForResponse(
          (r) => r.url().includes('/audio?') && r.status() === 206,
        );
        if (mobile) await link(page, label).tap();
        else await link(page, label).click();
        expect((await response).headers()['content-type']).toBe(type);
        await loaded(page);
        await expect(dialog(page).getByRole('heading')).toHaveText(name);
        expect(await dialog(page).evaluate((el) => el.matches(':modal'))).toBe(mobile);
        const player = audio(page);
        const duration = await player.evaluate((el: HTMLAudioElement) => el.duration);
        expect(duration).toBeCloseTo(12, 0);
        await expect(dialog(page).locator('.file-preview-title')).toContainText('0:12');
        const bounds = (await player.boundingBox())!;
        const toggle = () =>
          mobile
            ? player.tap({ position: { x: 24, y: 27 } })
            : player.click({ position: { x: 24, y: 27 } });
        await toggle();
        const time = () => player.evaluate((el: HTMLAudioElement) => el.currentTime);
        await expect.poll(time).toBeGreaterThan(0.1);
        await toggle();
        await expect(player).toHaveJSProperty('paused', true);
        // Chromium exposes these native controls inside a closed shadow root.
        const start = bounds.x + 140;
        const end = bounds.x + bounds.width - 125;
        const y = bounds.y + 27;
        if (mobile) {
          const session = await page.context().newCDPSession(page);
          await session.send('Input.dispatchTouchEvent', {
            type: 'touchStart',
            touchPoints: [{ x: start, y }],
          });
          for (let i = 1; i <= 6; i++)
            await session.send('Input.dispatchTouchEvent', {
              type: 'touchMove',
              touchPoints: [{ x: start + ((end - start) * i) / 6, y }],
            });
          await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await session.detach();
        } else {
          await page.mouse.move(start, y);
          await page.mouse.down();
          await page.mouse.move(end, y, { steps: 6 });
          await page.mouse.up();
        }
        await expect.poll(time).toBeGreaterThan(4);
        await expect(player).toHaveJSProperty('seeking', false);
        const seeked = await time();
        await toggle();
        await expect(player).toHaveJSProperty('paused', false);
        await expect.poll(time).toBeGreaterThan(seeked);
        if (label === '片头配音') await screenshot(page, mobile ? 'mobile-mp3' : 'desktop-mp3');
        if (label === '录音 #1%20.wav')
          await screenshot(page, mobile ? 'mobile-attachment' : 'desktop-attachment');
        const handle = await player.elementHandle();
        await close(page).click();
        await expectReleased(handle);
        await expect(dialog(page)).toHaveCount(0);
      }
      expect(reads).not.toContain('HEAD');
    });
  });
}

async function play(page: Page, label: string) {
  await link(page, label).click();
  await loaded(page);
  const player = audio(page);
  await player.click({ position: { x: 24, y: 27 } });
  await expect
    .poll(() => player.evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeGreaterThan(0.1);
  return player.elementHandle();
}

test('checks native decoders with real audio tracks', async ({ page, browser }) => {
  await prepare(page);
  const results = [];
  for (const [label, mime] of [
    ['片头配音', 'audio/mpeg'],
    ['录音原稿', 'audio/wav; codecs="1"'],
    ['M4A', 'audio/mp4; codecs="mp4a.40.2"'],
    ['Ogg', 'audio/ogg; codecs="vorbis"'],
    ['Opus', 'audio/ogg; codecs="opus"'],
    ['FLAC', 'audio/flac'],
  ] as const) {
    const capability = await page.evaluate(
      (type) => document.createElement('audio').canPlayType(type),
      mime,
    );
    await link(page, label).click();
    if (!capability && label === 'M4A') {
      await expect(dialog(page).getByRole('alert')).toContainText('浏览器不支持此格式或编码');
      results.push({ label, mime, capability, outcome: 'unsupported' });
      await screenshot(page, 'desktop-aac-unsupported');
    } else {
      await loaded(page);
      const player = audio(page);
      await player.click({ position: { x: 24, y: 27 } });
      await expect
        .poll(() => player.evaluate((el: HTMLAudioElement) => el.currentTime))
        .toBeGreaterThan(0.15);
      const timing = await player.evaluate((el: HTMLAudioElement) => ({
        duration: el.duration,
        currentTime: el.currentTime,
      }));
      expect(timing.duration).toBeCloseTo(12, 0);
      results.push({ label, mime, capability, ...timing, outcome: 'playing' });
    }
    await close(page).click();
  }
  if (evidence)
    await writeFile(
      join(evidence, 'codecs.json'),
      JSON.stringify({ chromium: browser.version(), results }, null, 2),
    );
});

test('seeks beyond the buffer of an hour-long PCM recording', async ({ page }) => {
  const { dir } = await prepare(page);
  await writeWav(join(dir, 'long.wav'), 3600);
  await link(page, '完整录音').click();
  await loaded(page);
  const player = audio(page);
  const before = await player.evaluate((el: HTMLAudioElement) => ({
    duration: el.duration,
    buffered: Array.from(
      { length: el.buffered.length },
      (_, i) => [el.buffered.start(i), el.buffered.end(i)] as const,
    ),
  }));
  expect(before.duration).toBeCloseTo(3600, 0);
  await expect(dialog(page).locator('.file-preview-title')).toContainText('1:00:00');
  const target = 2880;
  expect(before.buffered.some(([start, end]) => target >= start && target <= end)).toBe(false);
  const request = page.waitForResponse(
    (r) =>
      r.url().includes('/audio?') &&
      r.status() === 206 &&
      Number(/^bytes (\d+)-/.exec(r.headers()['content-range'] ?? '')?.[1]) > 500_000_000,
  );
  await player.evaluate((el: HTMLAudioElement, target) => (el.currentTime = target), target);
  const response = await request;
  await expect(player).toHaveJSProperty('seeking', false);
  await expect(player).toHaveJSProperty('currentTime', target);
  await player.click({ position: { x: 24, y: 27 } });
  await expect
    .poll(() => player.evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeGreaterThan(target);
  if (evidence)
    await writeFile(
      join(evidence, 'range.json'),
      JSON.stringify(
        {
          before,
          target,
          status: response.status(),
          range: response.request().headers().range,
          contentRange: response.headers()['content-range'],
        },
        null,
        2,
      ),
    );
  await screenshot(page, 'desktop-long');
  const handle = await player.elementHandle();
  await close(page).click();
  await expectReleased(handle);
});

test('releases playback across file, image, session and project changes', async ({ page }) => {
  const { id } = await prepare(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(link(page, '外部音频')).toHaveAttribute('href', 'https://example.com/sample.mp3');
  await link(page, '分轨说明').click();
  const first = await play(page, '相对路径');
  const second = await play(page, '片头配音');
  await expectReleased(first);
  await link(page, '台词').click();
  await expectReleased(second);
  await expect(page.getByRole('dialog', { name: 'TXT 文件预览' })).toContainText('欢迎收听');
  await link(page, '分轨说明').click();
  const third = await play(page, '文件链接');
  await link(page, '封面').click();
  await expectReleased(third);
  const image = page.getByRole('dialog', { name: '图片预览' });
  await expect(image.locator('img')).toBeVisible();
  await image.getByRole('button', { name: '关闭图片预览' }).click();
  const fourth = await play(page, '片头配音');
  await createEmptyThread(page);
  await expectReleased(fourth);
  await page.evaluate((threadId) => {
    window.location.hash =
      'notification=' + encodeURIComponent(JSON.stringify({ projectId: 'fixture', threadId }));
  }, id);
  const fifth = await play(page, '录音原稿');
  await projectGroup(page, '另一个项目').locator('.project-link').click();
  await expectReleased(fifth);
  await expect(dialog(page)).toHaveCount(0);
});

test('recovers after a network error and releases both audio and video on replacement', async ({
  page,
}) => {
  const { dir } = await prepare(page);
  await copyFile('tests/fixtures/video/sample.mp4', join(dir, 'demo.mp4'));
  await page.setViewportSize({ width: 1440, height: 900 });
  const route = '**/audio?**';
  await page.route(route, (request) => request.abort());
  await link(page, '片头配音').click();
  await expect(dialog(page).getByRole('alert')).toContainText('音频加载失败，请重试');
  await page.unroute(route);
  await dialog(page).getByRole('button', { name: '重新加载' }).click();
  await loaded(page);
  const original = await audio(page).elementHandle();
  await original!.evaluate((el: HTMLMediaElement) => el.play());
  await link(page, '配乐视频').click();
  await expectReleased(original);
  const video = page.getByRole('dialog', { name: '视频预览' }).locator('video');
  await video.evaluate((el: HTMLMediaElement) => el.play());
  const previous = await video.elementHandle();
  await link(page, '录音原稿').click();
  await loaded(page);
  await expectReleased(previous);
});

test('distinguishes missing, denied, damaged and unsupported files and retries after recovery', async ({
  page,
}) => {
  const { dir } = await prepare(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [label, status, message, name] of [
    ['缺失录音', 404, '音频文件不存在或已被删除', 'missing'],
    ['受限录音', 403, '此目录不在当前会话的预览范围内', 'access'],
    ['损坏录音', 200, '音频文件可能已损坏', 'damaged'],
    ['不支持的编码', 200, '浏览器不支持此格式或编码', 'unsupported'],
  ] as const) {
    await link(page, '分轨说明').click();
    const head = page.waitForResponse(
      (r) => r.url().includes('/audio?') && r.request().method() === 'HEAD',
    );
    await link(page, label).click();
    await expect(dialog(page).getByRole('alert')).toContainText(message);
    expect((await head).status()).toBe(status);
    await screenshot(page, 'mobile-' + name);
    if (status === 404) {
      await copyFile(sample('sample.mp3'), join(dir, 'missing.mp3'));
      await dialog(page).getByRole('button', { name: '重新加载' }).click();
      await loaded(page);
    }
    await close(page).click();
  }
});
