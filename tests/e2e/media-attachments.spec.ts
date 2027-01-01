import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { confirmCompatibility, controlRuntime, projectGroup } from './helpers';

// One second of mono PCM. No filesystem or external codecs needed.
function audio(name = '录音.wav') {
  const buffer = Buffer.alloc(16044);
  buffer.write('RIFF');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8000, 24);
  buffer.writeUInt32LE(16000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(buffer.length - 44, 40);
  return { name, mimeType: 'audio/wav', buffer };
}
const input = (page: Page) => page.locator('.composer-box textarea');
const send = (page: Page) => page.locator('.composer-submit button');
const file = (page: Page) => page.locator('.composer-box input[type=file]');
const ready = (page: Page) => page.locator('.draft-media[data-state=ready]');
const options = (inputModalities = ['audio', 'text', 'image']) => ({
  modelProvider: 'fixture',
  configModel: 'simulated-model',
  providerModels: {
    fixture: [{ id: 'simulated-model', efforts: ['medium' as const], inputModalities }],
  },
});
async function open(page: Page, modalities?: string[]) {
  await controlRuntime(page.request, { reset: true, fixtureOptions: options(modalities) });
  await page.goto('/');
  await confirmCompatibility(page);
  await expect(page.locator('.connection-badge')).toHaveText('实时连接正常');
}
test('audio-only first message uses its creation owner and replays from authenticated history', async ({
  page,
}) => {
  await open(page);
  const put = page.waitForRequest((r) => r.method() === 'PUT');
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.composer-attach').click();
  await (await chooser).setFiles(audio());
  const upload = await put;
  const metadata = JSON.parse(decodeURIComponent(upload.headers()['x-covro-attachment']!));
  await expect(ready(page)).toContainText('录音.wav');
  await ready(page).locator('.draft-media-preview').click();
  await expect(page.locator('.file-preview-title')).toContainText('草稿 · 0:01');
  await page.screenshot({
    path: test.info().outputPath('draft-playback.png'),
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await expect(ready(page).locator('.draft-media-preview')).toBeFocused();
  await expect(page.locator('.turn')).toHaveCount(0);
  const create = page.waitForRequest('**/api/projects/fixture/threads');
  const outgoing = page.waitForRequest('**/api/threads/*/turns');
  await send(page).click();
  expect(metadata.owner).toEqual({
    projectId: 'fixture',
    creationId: (await create).postDataJSON().clientOperationId,
  });
  expect((await outgoing).postDataJSON()).toMatchObject({
    text: '',
    attachmentIds: [upload.url().split('/').at(-1)],
  });
  await expect(ready(page)).toHaveCount(0);
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await page.reload();
  const media = page.locator('.message-media');
  await expect(media).toHaveText('录音.wav');
  const playback = page.waitForResponse(
    (r) => r.url().includes('/attachments/') && r.status() === 206,
  );
  await media.click();
  await playback;
  await expect(page.locator('.file-preview-title')).toContainText('会话附件 · 0:01');
  await page.screenshot({
    path: test.info().outputPath('history-playback.png'),
    animations: 'disabled',
  });
  const player = page.locator('.media-preview-player audio');
  await player.evaluate(async (el) => (el as HTMLAudioElement).play());
  await expect
    .poll(() => player.evaluate((el) => (el as HTMLAudioElement).currentTime))
    .toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(media).toBeFocused();
});
test('saves original audio from the draft and the scoped history attachment', async ({ page }) => {
  await open(page);
  const original = audio('录音 #1.v2.wav');
  await file(page).setInputFiles(original);
  await expect(ready(page)).toHaveCount(1);
  for (const draft of [true, false]) {
    if (!draft) {
      await send(page).click();
      await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
      await page.reload();
    }
    await page.locator(draft ? '.draft-media-preview' : '.message-media').click();
    await expect(page.locator('.file-preview-title')).toContainText('0:01');
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: '下载原文件' }).click();
    const saved = await pending;
    expect(saved.suggestedFilename()).toBe(original.name);
    expect(await readFile(await saved.path())).toEqual(original.buffer);
    await page.keyboard.press('Escape');
  }
});

test('unavailable history stays private and can be replayed after a retry', async ({ page }) => {
  await open(page);
  await file(page).setInputFiles(audio());
  await expect(ready(page)).toHaveCount(1);
  await send(page).click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await page.reload();
  const pattern = '**/api/threads/*/attachments/*';
  const media = page.locator('.message-media');
  for (const [status, message] of [
    [404, '此附件在当前会话中不可用'],
    [403, '无法访问此音频文件'],
    [503, '服务处理预览请求时出错'],
  ] as const) {
    await page.route(pattern, (route) =>
      route.fulfill({
        status,
        headers: { 'X-Covro-Media-Error': 'AUDIO_OUTSIDE_PROJECT' },
        body: '',
      }),
    );
    await media.click();
    await expect(page.locator('.file-preview-error')).toContainText(message);
    await page.unroute(pattern);
    if (status !== 503) await page.keyboard.press('Escape');
  }
  const playback = page.waitForResponse(
    (r) => r.url().includes('/attachments/') && r.status() === 206,
  );
  await page.getByRole('button', { name: '重新加载' }).click();
  await playback;
  await expect(page.locator('.media-preview-player audio')).toHaveJSProperty('duration', 1);
});
test('drag and drop keeps valid files, reports rejected files, and isolates pending drafts', async ({
  page,
}) => {
  await open(page);
  await input(page).fill('保留文字');
  const dataTransfer = await page.evaluateHandle(
    (bytes) => {
      const data = new DataTransfer();
      data.items.add(new File([Uint8Array.from(bytes)], 'clip.wav', { type: 'audio/wav' }));
      data.items.add(new File(['not an image'], 'notes.txt', { type: 'text/plain' }));
      return data;
    },
    [...audio().buffer],
  );
  await input(page).dispatchEvent('dragover', { dataTransfer });
  await expect(page.locator('.composer-box')).toHaveAttribute('data-dragging', 'true');
  await input(page).dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
  await expect(ready(page)).toContainText('clip.wav');
  await expect(page.locator('.composer-rejected')).toContainText('notes.txt');
  await expect(send(page)).toBeDisabled();
  await page.locator('.composer-rejected button').click();
  await projectGroup(page, '另一个项目')
    .getByRole('button', { name: '另一个项目', exact: true })
    .click();
  await expect(ready(page)).toHaveCount(0);
  await projectGroup(page).getByRole('button', { name: '测试项目', exact: true }).click();
  await expect(input(page)).toHaveValue('保留文字');
  await expect(ready(page)).toHaveCount(1);
  const removed = page.waitForResponse((r) => r.request().method() === 'DELETE');
  await page.getByRole('button', { name: '移除 clip.wav' }).click();
  expect((await removed).status()).toBe(204);
  await expect(ready(page)).toHaveCount(0);
  await expect(input(page)).toBeFocused();
});
test('lost upload receipt is renewed without repeating bytes, cancellation cannot resurrect a chip', async ({
  page,
}) => {
  await open(page);
  let puts = 0;
  await page.route('**/api/attachments/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    puts++;
    if (puts === 1) {
      expect((await route.fetch()).status()).toBe(201);
      await route.abort();
    } else await route.continue();
  });
  await file(page).setInputFiles(audio());
  await expect(page.locator('.media-retry')).toBeVisible();
  await expect(send(page)).toBeDisabled();
  await page.locator('.media-retry').click();
  await expect(ready(page)).toHaveCount(1);
  expect(puts).toBe(1);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/attachments/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    await gate;
    await route.abort();
  });
  await file(page).setInputFiles(audio('cancel.wav'));
  await page.getByRole('button', { name: '取消上传 cancel.wav' }).click();
  release();
  await expect(page.locator('.draft-media')).toHaveCount(1);
  await expect(send(page)).toBeEnabled();
});
test('current provider rules out unsupported media before an empty first turn', async ({
  page,
}) => {
  await open(page, ['text']);
  await file(page).setInputFiles(audio());
  await expect(ready(page)).toHaveCount(1);
  await expect(page.locator('.media-block')).toContainText('当前模型');
  await expect(send(page)).toBeDisabled();
  await input(page).fill('保留这段文字');
  await input(page).press('Enter');
  await expect(page.locator('.turn')).toHaveCount(0);
  await expect(input(page)).toHaveValue('保留这段文字');
  await expect(ready(page)).toHaveCount(1);
});
// Header-only fixture for server container checks. No decoder or tool is invoked.
const video = {
  name: 'test.webm',
  mimeType: 'video/webm',
  buffer: Buffer.from('1a45dfa34282847765626d8685565f5650391f43b675565f', 'hex'),
};

test('an undecodable draft stays local and keeps its upload and text on preview retry', async ({
  page,
}) => {
  await open(page);
  await input(page).fill('保留文字');
  await file(page).setInputFiles(video);
  await expect(ready(page)).toHaveCount(1);
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'HEAD' || request.url().includes('/attachments/'))
      requests.push(request.method());
  });
  await page.locator('.draft-media-preview').click();
  const error = page.locator('.file-preview-error');
  await expect(error).toContainText('浏览器无法播放这个本地文件');
  await error.getByRole('button', { name: '重新加载' }).click();
  await expect(error).toContainText('浏览器无法播放这个本地文件');
  await page.keyboard.press('Escape');
  await expect(input(page)).toHaveValue('保留文字');
  await expect(ready(page)).toHaveCount(1);
  expect(requests).toEqual([]);
});

for (const active of [false, true]) {
  test(`dotted Video Understanding catalog supports ${active ? 'active steer' : 'first video'}`, async ({
    page,
  }) => {
    await controlRuntime(page.request, {
      reset: true,
      fixtureOptions: { ...options(), videoTool: true },
    });
    await page.goto('/');
    await confirmCompatibility(page);
    if (active) {
      await input(page).fill('[approval] 检查导出效果');
      await send(page).click();
      await expect(page.locator('.action-card')).toBeVisible();
    }
    await file(page).setInputFiles(video);
    await expect(ready(page)).toHaveCount(1);
    await input(page).fill('请检查这段录屏的画面和声音');
    const response = page.waitForResponse(
      active ? '**/api/threads/*/steer' : '**/api/threads/*/turns',
    );
    await send(page).click();
    expect((await response).ok()).toBe(true);
    await expect(ready(page)).toHaveCount(0);
    await expect(page.locator('.turn')).toHaveCount(1);
    await expect(page.locator('.message-media')).toHaveText(video.name);
    await expect(page.locator('.user-message[data-submission-state]')).toHaveCount(0);
    await expect(page.locator('.user-message')).not.toContainText(['[Covro video attachment]']);
  });
}
test('mobile: a voice note and a recording stay on one message and replay separately after reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await controlRuntime(page.request, {
    reset: true,
    fixtureOptions: { ...options(), videoTool: true },
  });
  await page.goto('/');
  await confirmCompatibility(page);
  const uploads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'PUT' && request.url().includes('/api/attachments/'))
      uploads.push(request.url().split('/').at(-1)!);
  });
  const chooser = page.waitForEvent('filechooser');
  await page.locator('.composer-attach').click();
  await (
    await chooser
  ).setFiles([
    audio('备注.wav'),
    {
      name: '录屏.webm',
      mimeType: 'video/webm',
      buffer: await readFile('tests/fixtures/video/sample.webm'),
    },
  ]);
  await expect(ready(page)).toHaveCount(2);
  await expect(page.locator('.turn')).toHaveCount(0);
  const caption = '结合语音检查录屏';
  await input(page).fill(caption);
  const turn = page.waitForRequest('**/api/threads/*/turns');
  await send(page).click();
  const request = await turn;
  const ids: string[] = request.postDataJSON().attachmentIds;
  expect(new Set(ids).size).toBe(2);
  expect(new Set(ids)).toEqual(new Set(uploads));
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');

  await page.reload();
  const message = page.locator('.user-message');
  await expect(message).toHaveCount(1);
  await expect(message).toContainText(caption);
  await expect(message).not.toContainText('[Covro video attachment]');
  const chips = message.locator('.message-media');
  await expect(chips).toHaveText(['备注.wav', '录屏.webm']);
  for (const [index, kind] of ['audio', 'video'].entries()) {
    const url = request.url().replace(/\/turns$/, '/attachments/' + ids[index]);
    const partial = page.waitForResponse((r) => r.url() === url && r.status() === 206);
    await chips.nth(index).click();
    await partial;
    const player = page.locator(`.media-preview-player ${kind}`);
    await player.evaluate((el: HTMLMediaElement) => el.play());
    await expect
      .poll(() => player.evaluate((el: HTMLMediaElement) => el.currentTime))
      .toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(player).toHaveCount(0);
    await expect(chips.nth(index)).toBeFocused();
  }
  expect(uploads).toHaveLength(2);
});

test('missing connector rejects the entire message, preserving the ready file on the created thread', async ({
  page,
}) => {
  await open(page);
  await file(page).setInputFiles(video);
  await input(page).fill('检查录屏');
  await expect(ready(page)).toHaveCount(1);
  await send(page).click();
  await expect(
    page
      .locator('.error-banner.dismissible')
      .filter({ hasText: '未能确认本会话可用 Video Understanding' }),
  ).toBeVisible();
  await expect(input(page)).toHaveValue('');
  await expect(page.locator('.failed-message')).toContainText('检查录屏');
  await expect(page.locator('.message-media')).toHaveCount(1);
  await expect(page.locator('.turn')).toHaveCount(0);
});
test('mixed image and audio steer targets the live turn without creating another', async ({
  page,
}) => {
  await open(page);
  await input(page).fill('[approval] check');
  await send(page).click();
  await expect(page.locator('.action-card')).toBeVisible();
  const image = {
    name: 'check.png',
    mimeType: 'image/png',
    buffer: Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      'base64',
    ),
  };
  await file(page).setInputFiles([audio(), image]);
  await expect(ready(page)).toHaveCount(1);
  const steer = page.waitForRequest('**/api/threads/*/steer');
  await send(page).click();
  expect((await steer).postDataJSON()).toMatchObject({
    text: '',
    expectedTurnId: expect.any(String),
    images: [expect.stringMatching(/^data:image/)],
    attachmentIds: [expect.any(String)],
  });
  await expect(ready(page)).toHaveCount(0);
  await expect(page.locator('.message-media')).toHaveCount(1);
  await expect(page.locator('.turn')).toHaveCount(1);
});
test('retrying a missing steer preserves its upload and the next draft', async ({ page }) => {
  await open(page);
  await input(page).fill('整理录音 [context-compact-hold]');
  await send(page).click();
  await expect(page.getByTestId('context-compaction')).toHaveAttribute('data-state', 'inProgress');
  await file(page).setInputFiles(audio());
  await expect(ready(page)).toHaveCount(1);
  const path = '**/api/threads/*/steer';
  await page.route(path, (route) => route.abort('failed'), { times: 1 });
  const original = page.waitForRequest(path);
  await send(page).click();
  const lost = (await original).postDataJSON();
  await input(page).fill('改为只整理开头');
  await expect(ready(page)).toHaveCount(0);
  const next = page.waitForRequest(path);
  await page.locator('.failed-retry').click();
  expect((await next).postDataJSON()).toEqual(lost);
  await expect(input(page)).toHaveValue('改为只整理开头');
  await expect(page.locator('.message-media')).toHaveCount(1);
  await expect(ready(page)).toHaveCount(0);
});

test('unknown send reconciles the original operation without losing subsequent edits or resending', async ({
  page,
}) => {
  await page.routeWebSocket('**/ws?overview=1', (socket) => {
    const server = socket.connectToServer();
    server.onMessage((raw) => {
      const event = JSON.parse(raw.toString());
      if (event.kind === 'operation' && event.payload.kind === 'turn.start') return;
      socket.send(raw);
    });
  });
  await open(page);
  await file(page).setInputFiles(audio());
  await input(page).fill('等回执');
  await expect(ready(page)).toHaveCount(1);
  await page.route('**/api/operations/*', (route) =>
    route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: '稍后核对' } } }),
  );
  let posts = 0;
  await page.route('**/api/threads/*/turns', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts++;
    await route.fetch();
    await route.fulfill({
      status: 409,
      json: { error: { code: 'RESULT_UNKNOWN', message: '待核对' } },
    });
  });
  await send(page).click();
  await expect(page.locator('.message-media')).toHaveCount(1);
  await input(page).fill('下一条');
  await page.unroute('**/api/operations/*');
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  await expect(send(page)).toBeEnabled();
  await expect(ready(page)).toHaveCount(0);
  await expect(input(page)).toHaveValue('下一条');
  expect(posts).toBe(1);
});

test('creation rejected before recording an operation can be retried with the original file', async ({
  page,
}) => {
  await open(page);
  await file(page).setInputFiles(audio());
  await input(page).fill('先保留草稿');
  await expect(ready(page)).toHaveCount(1);
  await page.route('**/api/projects/fixture/threads', (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 400, json: { error: { code: 'BAD_REQUEST', message: 'fixture' } } })
      : route.continue(),
  );
  await send(page).click();
  await expect(page.locator('.failed-message')).toContainText('先保留草稿');
  await page.unroute('**/api/projects/fixture/threads');
  await page.locator('.failed-retry').click();
  await expect(page.locator('.message-media')).toHaveText('录音.wav');
  await expect(ready(page)).toHaveCount(0);
});

test('expired local upload survives reload and can be removed while editing without changing a new draft', async ({
  page,
}) => {
  await open(page);
  await page.route('**/api/attachments/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    const response = await route.fetch();
    await route.fulfill({
      response,
      json: { ...(await response.json()), expiresAt: Date.now() - 1 },
    });
  });
  await input(page).fill('保留文字');
  await file(page).setInputFiles(audio());
  await expect(ready(page)).toHaveCount(1);
  const path = '**/api/threads/*/turns';
  await page.route(path, (route) => route.abort(), { times: 1 });
  await send(page).click();
  const failure = page.locator('.failed-message');
  const expiryNotice = failure.getByText('附件可能已过期。重试时会核对，也可编辑移除。', {
    exact: true,
  });
  await expect(expiryNotice).toBeVisible();
  // Make metadata win the startup race against storage scope confirmation.
  await page.route('**/api/history-cache-context', async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.fulfill({ response });
  });
  await page.reload();
  await expect(expiryNotice).toBeVisible();
  await input(page).fill('草稿 B');
  await failure.getByRole('button', { name: '编辑消息' }).click();
  const attachment = failure.locator('.failed-attachment').filter({ hasText: '录音.wav' });
  await expect(attachment.getByText('待核对', { exact: true })).toBeVisible();
  await expect(expiryNotice).toBeVisible();
  await failure.getByRole('button', { name: '移除 录音.wav' }).click();
  await expect(attachment).toHaveCount(0);
  await expect(expiryNotice).toHaveCount(0);
  await expect(failure.getByRole('textbox', { name: '编辑消息' })).toHaveValue('保留文字');
  const post = page.waitForRequest(path);
  await failure.getByRole('button', { name: '发送', exact: true }).click();
  expect((await post).postDataJSON()).toMatchObject({ text: '保留文字', attachmentIds: [] });
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await expect(input(page)).toHaveValue('草稿 B');
});
