import { expect, test, type Page, type Locator } from '@playwright/test';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  expectThreadReady,
} from './helpers';

const title = '实施 方案.md';
const nested = '检查 #1.v2.md';
const generated = '生成图.png';
const photo = '发布 原图.v2.png';
const diagram = '尺寸图.svg';
const audio = '录音 #1.v2.mp3';
const video = '演示 录屏.v2.mp4';
const text = '清单.txt';
const json = '清单.json';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
);
const original =
  '\uFEFF# 初稿\r\n\r\n[下一页](检查%20%231.v2.md)\r\n\r\n' + '正文\r\n\r\n'.repeat(60);
const child =
  '# 终稿\n\n[生成图.png](~/.codex/generated_images/生成图.png)\n\n' +
  [photo, diagram, audio, video, text, json]
    .map((name) => `[${name}](${encodeURIComponent(name)})`)
    .join('\n\n');
const button = (panel: Locator) => panel.getByRole('button', { name: '下载原文件', exact: true });
const preview = (page: Page) => page.locator('.file-preview');

async function open(page: Page) {
  await controlRuntime(page.request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await expectThreadReady(page);
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const { cwd } = await (await page.request.get('/api/threads/' + id)).json();
  const dir = join(cwd, 'docs');
  await mkdir(dir, { recursive: true });
  const files: Record<string, Buffer> = {
    [title]: Buffer.from(original),
    [nested]: Buffer.from(child),
    [photo]: png,
    [diagram]: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><title>尺寸</title></svg>'),
    [audio]: await readFile('tests/fixtures/audio/sample.mp3'),
    [video]: await readFile('tests/fixtures/video/sample.mp4'),
    [text]: Buffer.from('原始\t内容\r\n'),
    [json]: Buffer.from('\uFEFF{ "a":    1 }\n'),
  };
  for (const [name, bytes] of Object.entries(files)) await writeFile(join(dir, name), bytes);
  const output = join(cwd, '..', 'user', '.codex', 'generated_images');
  await mkdir(output, { recursive: true });
  files[generated] = png;
  await writeFile(join(output, generated), png);
  const draft = page.locator('.composer-box textarea');
  await draft.fill('[markdown-files] 阅读初稿');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await draft.fill('继续核对原文件');
  await page.getByRole('link', { name: '阅读实施方案' }).click();
  await expect(preview(page).locator('.markdown h1')).toHaveText('初稿');
  return { dir, files, draft };
}

async function save(page: Page, panel: Locator, name: string, bytes: Buffer) {
  const pending = page.waitForEvent('download', { timeout: 6000 });
  await button(panel).press('Enter');
  const result = await pending;
  expect(result.suggestedFilename()).toBe(name);
  expect(await result.failure()).toBeNull();
  expect((await readFile(await result.path())).equals(bytes)).toBe(true);
  await expect(panel).toBeVisible();
  await expect(panel.locator('.preview-download-error')).toHaveCount(0);
}

test('downloads linked originals from the path without opening another reader', async ({
  page,
}) => {
  const { files } = await open(page);
  const panel = preview(page);
  const popup = page.getByRole('group', { name: '文件路径', exact: true });
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/') && /preview|image|file|media/.test(r.url()))
      requests.push(r.url());
  });
  const next = panel.getByRole('link', { name: '下一页' });
  await next.hover();
  await expect(button(popup)).toBeVisible();
  const copy = (await popup.getByRole('button', { name: '复制路径' }).boundingBox())!;
  const download = (await button(popup).boundingBox())!;
  expect(download.x + download.width - copy.x).toBeLessThanOrEqual(52);
  for (const box of [copy, download]) {
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);
  }
  expect(requests).toEqual([]);
  await save(page, popup, nested, files[nested]!);
  await expect(panel.locator('.markdown h1')).toHaveText('初稿');
  await page.keyboard.press('Escape');
  await next.click();
  await expect(panel.locator('.markdown h1')).toHaveText('终稿');
  await page.setViewportSize({ width: 320, height: 790 });
  for (const name of [photo, diagram, generated, audio, video, text, json]) {
    const link = panel.getByRole('link', { name, exact: true });
    await link.hover();
    await expect(button(popup)).toBeVisible();
    const a = (await popup.getByRole('button', { name: '复制路径' }).boundingBox())!;
    const b = (await button(popup).boundingBox())!;
    await expect(popup.getByText('复制路径', { exact: true })).toBeVisible();
    await expect(popup.getByText('下载', { exact: true })).toBeVisible();
    const path = (await popup.locator('.file-path-value').boundingBox())!;
    expect(path.x).toBeCloseTo(a.x);
    expect(path.width).toBeCloseTo(a.width + b.width);
    expect(a.y).toBeGreaterThanOrEqual(path.y + path.height);
    expect(a.width).toBeCloseTo(b.width);
    expect(Math.min(a.width, a.height, b.width, b.height)).toBeGreaterThanOrEqual(44);
    expect(b.y).toBe(a.y);
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);
    expect(await popup.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await save(page, popup, name, files[name]!);
    await page.keyboard.press('Escape');
    await expect(panel.locator('.markdown h1')).toHaveText('终稿');
  }
});

for (const width of [1440, 390]) {
  test(`saves the active original from nested previews at ${width}px`, async ({ page }) => {
    const { files, draft } = await open(page);
    await page.setViewportSize({ width, height: 844 });
    const panel = preview(page);
    const requests: string[] = [];
    page.on('request', (r) => {
      if (r.url().includes('download=1')) requests.push(r.method());
    });
    const body = panel.locator('.file-preview-scroll');
    await body.evaluate((el) => (el.scrollTop = 237));
    await save(page, panel, title, files[title]!);
    expect(await body.evaluate((el) => el.scrollTop)).toBe(237);
    await panel.getByRole('link', { name: '下一页' }).click();
    await expect(panel.locator('.markdown h1')).toHaveText('终稿');
    await save(page, panel, nested, files[nested]!);
    for (const name of [photo, generated, text, json, audio, video]) {
      await panel.getByRole('link', { name, exact: true }).click();
      const active = name.endsWith('.png') ? page.locator('.image-preview-dialog') : panel;
      if (name === audio || name === video) {
        await expect(panel.locator('.file-preview-title')).toContainText('0:');
        expect(requests).toEqual([]);
      }
      await save(page, active, name, files[name]!);
      if (name === audio || name === video) expect(requests.splice(0)).toEqual(['HEAD', 'GET']);
      await active
        .locator(name.endsWith('.png') ? '.preview-dismiss' : '.preview-previous')
        .click();
      await expect(panel.locator('.markdown h1')).toHaveText('终稿');
    }
    await panel.locator('.preview-previous').click();
    await expect(panel.locator('.markdown h1')).toHaveText('初稿');
    await panel.locator('.preview-dismiss').click();
    await expect(draft).toHaveValue('继续核对原文件');
    await expect(page.locator('.turn')).toHaveCount(1);
  });
}

test('a failed text preview can still save the original bytes', async ({ page }) => {
  const { dir } = await open(page);
  const bytes = Buffer.from([255, 254, 65, 0, 66, 0]);
  await writeFile(join(dir, text), bytes);
  const panel = preview(page);
  await panel.getByRole('link', { name: '下一页' }).click();
  await panel.getByRole('link', { name: text }).click();
  await expect(panel.locator('.file-preview-error')).toContainText('UTF-8');
  await save(page, panel, text, bytes);
  await expect(panel.locator('.file-preview-error')).toBeVisible();
  const shots = process.env.COVRO_PATH_SCREENSHOTS;
  if (shots) await panel.screenshot({ path: join(shots, 'text-error.png') });
});

test('does not save stale, denied or interrupted reads and retries without losing the draft', async ({
  page,
}) => {
  const { files, dir, draft } = await open(page);
  const downloads: string[] = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  const panel = preview(page);
  const error = panel.locator('.preview-download-error');
  await writeFile(join(dir, title), 'changed');
  await button(panel).click();
  await expect(error).toContainText('已更改');
  await rename(join(dir, title), join(dir, 'moved.md'));
  await button(panel).click();
  await expect(error).toContainText('不存在');
  await writeFile(join(dir, title), original);
  await page.route('**/markdown?**', (r) => r.abort(), { times: 1 });
  await button(panel).click();
  await expect(error).toContainText('网络');
  await expect(panel.locator('.markdown h1')).toHaveText('初稿');
  expect(downloads).toEqual([]);
  await save(page, panel, title, files[title]!);
  await panel.getByRole('link', { name: '下一页' }).click();
  await panel.getByRole('link', { name: photo }).click();
  const image = page.locator('.image-preview-dialog');
  await writeFile(join(dir, photo), Buffer.concat([png, Buffer.from('changed')]));
  await button(image).click();
  await expect(image.getByRole('alert')).toContainText('已更改');
  await image.locator('.preview-dismiss').click();
  await panel.getByRole('link', { name: video }).click();
  await expect(panel.locator('.file-preview-title')).toContainText('0:');
  await page.route('**/*download=1', (r) =>
    r.request().method() === 'HEAD'
      ? r.continue()
      : r.fulfill({ status: 403, json: { error: 'denied' } }),
  );
  await button(panel).click();
  await expect(error).toContainText('下载失败');
  expect(downloads).toEqual([title]);
  await page.unroute('**/*download=1');
  await save(page, panel, video, files[video]!);
  await panel.locator('.preview-dismiss').click();
  await expect(draft).toHaveValue('继续核对原文件');
});

test('rechecks the exact image slot in history and keeps the original draft name', async ({
  page,
}) => {
  await controlRuntime(page.request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  const file = { name: photo, mimeType: 'image/png', buffer: png };
  await page.locator('.composer-box input[type=file]').setInputFiles(file);
  await page.locator('.composer-images .attachment-image-open').click();
  const image = page.locator('.image-preview-dialog');
  await save(page, image, photo, png);
  await image.locator('.preview-dismiss').click();
  await page.locator('.composer-box textarea').fill('图片核对');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await page.reload();
  await page.locator('.message-images .image-disclosure').click();
  await page.locator('.message-images .attachment-image-open').click();
  await page.route(
    '**/items/*?image=0',
    (r) => r.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'denied' } } }),
    { times: 1 },
  );
  await button(image).click();
  await expect(image.getByRole('alert')).toContainText('无权访问');
  await save(page, image, 'image-1.png', png);
});

test('switching conversations aborts a pending read before handing it to the browser', async ({
  page,
}) => {
  await open(page);
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const downloads: string[] = [];
  page.on('download', (d) => downloads.push(d.suggestedFilename()));
  await page.route('**/markdown?**', async (r) => {
    const response = await r.fetch();
    await pending;
    await r.fulfill({ response }).catch(() => {});
  });
  const read = page.waitForRequest('**/markdown?**');
  await button(preview(page)).click();
  const request = await read;
  const cancelled = page.waitForEvent('requestfailed', (req) => req === request);
  await createEmptyThread(page);
  await expect(preview(page)).toHaveCount(0);
  release();
  await cancelled;
  expect(downloads).toEqual([]);
});
