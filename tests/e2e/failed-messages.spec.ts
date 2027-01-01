import { test, expect, type Page } from '@playwright/test';
import {
  confirmCompatibility,
  controlRuntime,
  lineStartKey,
  saveConversationHistory,
} from './helpers';

const composer = (page: Page) => page.locator('.composer-box textarea');
const send = (page: Page) => page.locator('.composer-submit button');
const failed = (page: Page) => page.locator('.user-message[data-submission-state=failed]');
const button = (page: Page, name: string) =>
  failed(page).getByRole('button', { name, exact: true });
const options = {
  modelProvider: 'fixture',
  configModel: 'simulated-model',
  providerModels: {
    fixture: [
      {
        id: 'simulated-model',
        efforts: ['medium' as const],
        inputModalities: ['text', 'audio', 'image'],
      },
    ],
  },
};
const text = '这段视频里能看到哪些变化？';
async function rejectVideo(page: Page, active = false) {
  await controlRuntime(page.request, { reset: true, fixtureOptions: options });
  await page.goto('/');
  await confirmCompatibility(page);
  if (active) {
    await composer(page).fill('[approval] 检查录屏');
    await send(page).click();
    await expect(page.locator('.action-card')).toBeVisible();
  } else await saveConversationHistory(page);
  await page.locator('.composer-box input[type=file]').setInputFiles({
    name: '演示.webm',
    mimeType: 'video/webm',
    buffer: Buffer.from('1a45dfa34282847765626d8685565f5650391f43b675565f', 'hex'),
  });
  await expect(page.locator('.draft-media[data-state=ready]')).toHaveCount(1);
  await composer(page).fill(text);
  const request = page.waitForRequest(active ? '**/api/threads/*/steer' : '**/api/threads/*/turns');
  await send(page).click();
  await expect(button(page, '重试')).toBeVisible();
  await expect(failed(page)).toContainText(text);
  return (await request).postDataJSON();
}

test('failed video survives a gateway restart and retries with the original upload once', async ({
  page,
}) => {
  const original = await rejectVideo(page);
  await controlRuntime(page.request, {
    restart: true,
    fixtureOptions: { ...options, videoTool: true },
  });
  await page.reload();
  await confirmCompatibility(page);
  await expect(button(page, '重试')).toBeEnabled();
  await composer(page).fill('新的草稿');
  let puts = 0;
  page.on('request', (r) => {
    if (r.method() === 'PUT') puts++;
  });
  const retry = page.waitForRequest('**/api/threads/*/turns');
  await button(page, '重试').click();
  const next = (await retry).postDataJSON();
  expect(next).toMatchObject({
    text,
    attachmentIds: original.attachmentIds,
    replaceFailedId: original.clientOperationId,
  });
  expect(next.clientOperationId).not.toBe(original.clientOperationId);
  await expect(failed(page)).toHaveCount(0);
  await expect(page.locator('.message-media:enabled')).toHaveCount(1);
  await expect(composer(page)).toHaveValue('新的草稿');
  await page.reload();
  await expect(page.locator('.message-media')).toHaveCount(1);
  await expect(failed(page)).toHaveCount(0);
  expect(puts).toBe(0);
});

test('phone: edit a rejected steer, cancel, remove the video and send into the same turn', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const original = await rejectVideo(page, true);
  await button(page, '编辑消息').click();
  const editor = failed(page).locator('textarea');
  await expect(editor).toHaveValue(text);
  await editor.fill('取消编辑');
  await editor.press('Escape');
  await expect(failed(page)).toContainText(text);
  await button(page, '编辑消息').click();
  await button(page, '移除 演示.webm').click();
  await editor.fill('仅发送修改后的文本');
  const posted = page.waitForRequest('**/api/threads/*/steer');
  await button(page, '发送').click();
  expect((await posted).postDataJSON()).toMatchObject({
    text: '仅发送修改后的文本',
    expectedTurnId: original.expectedTurnId,
    replaceFailedId: original.clientOperationId,
    attachmentIds: [],
  });
  await expect(failed(page)).toHaveCount(0);
  await expect(page.locator('.user-message').last()).toContainText('仅发送修改后的文本');
  await expect(page.locator('.turn')).toHaveCount(1);
  await expect(page.locator('.draft-media')).toHaveCount(0);
});
test('retrying another rejection replaces the bubble and confirmed deletion syncs across tabs', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const first = await rejectVideo(page);
  const post = page.waitForRequest('**/api/threads/*/turns');
  await button(page, '重试').click();
  const next = (await post).postDataJSON();
  expect(next.replaceFailedId).toBe(first.clientOperationId);
  await expect(failed(page)).toHaveAttribute('data-prompt-id', next.clientOperationId);
  const other = await context.newPage();
  await other.goto('/');
  await expect(button(other, '删除消息')).toBeVisible();
  await button(other, '删除消息').click();
  await button(other, '取消').click();
  await expect(failed(page)).toHaveCount(1);
  await button(other, '删除消息').click();
  await button(other, '删除').click();
  await expect(failed(other)).toHaveCount(0);
  await expect(failed(page)).toHaveCount(0);
  await expect(composer(page)).toHaveValue('');
  await page.reload();
  await expect(page.locator('.turn')).toHaveCount(1);
  await expect(failed(page)).toHaveCount(0);
});

test('a local rejection followed by server rejection keeps one message with revalidated file references', async ({
  page,
}) => {
  await controlRuntime(page.request, { reset: true, fixtureOptions: options });
  await page.goto('/');
  await confirmCompatibility(page);
  await saveConversationHistory(page);
  await composer(page).fill('@same');
  await page.locator('.file-reference-menu').getByRole('option', { name: 'a/same.ts' }).click();
  await page.locator('.composer-box input[type=file]').setInputFiles({
    name: 'demo.webm',
    mimeType: 'video/webm',
    buffer: Buffer.from('1a45dfa34282847765626d8685565f5650391f43b675565f', 'hex'),
  });
  await expect(page.locator('.draft-media[data-state=ready]')).toHaveCount(1);
  const path = '**/api/threads/*/turns';
  await page.route(
    path,
    (route) =>
      route.fulfill({
        status: 404,
        json: { error: { code: 'FILE_REFERENCE_NOT_FOUND', message: 'File was moved or deleted' } },
      }),
    { times: 1 },
  );
  const initial = page.waitForRequest(path);
  await send(page).click();
  const original = (await initial).postDataJSON();
  expect(original.files).toHaveLength(1);
  const retry = page.waitForRequest(path);
  await button(page, '重试').click();
  const second = (await retry).postDataJSON();
  expect(second.files).toEqual(original.files);
  await expect(failed(page)).toHaveAttribute('data-prompt-id', second.clientOperationId);
  await page.reload();
  await button(page, '编辑消息').click();
  const editor = failed(page).locator('textarea');
  await expect(editor).toHaveValue(original.text);
  await editor.press(lineStartKey);
  await page.keyboard.insertText('Read ');
  await expect(editor).toHaveValue('Read ' + original.text);
  await button(page, '移除 demo.webm').click();
  const updated = page.waitForRequest(path);
  await button(page, '发送').click();
  const result = (await updated).postDataJSON();
  expect(result.files).toEqual([
    { ...original.files[0], start: original.files[0].start + 5, end: original.files[0].end + 5 },
  ]);
  await expect(failed(page)).toHaveCount(0);
  await expect(page.locator('.user-message').last()).toContainText('Read a/same.ts');
});

test('editing a failed message does not submit on Enter or dismiss during composition', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await rejectVideo(page);
  await composer(page).fill('另一条未发的草稿');
  const edit = button(page, '编辑消息');
  expect((await edit.boundingBox())?.width).toBeGreaterThanOrEqual(44);
  await edit.click();
  const editor = failed(page).locator('textarea');
  await editor.fill('输入法');
  await editor.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(editor).toBeFocused();
  await editor.press('End');
  await editor.press('Enter');
  await expect(editor).toHaveValue('输入法\n');
  await editor.press('Escape');
  await expect(edit).toBeFocused();
  await expect(composer(page)).toHaveValue('另一条未发的草稿');
});
