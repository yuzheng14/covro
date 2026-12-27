import { expect, test, type Page } from '@playwright/test';
import { confirmCompatibility, controlRuntime, createThreadButton } from './helpers';

const input = (page: Page) => page.getByRole('textbox', { name: '任务内容', exact: true });
const send = (page: Page) => page.getByRole('button', { name: '发送任务', exact: true });
const rows = (page: Page, id: string) => page.locator(`[data-thread-id="${id}"]`);
const selected = (page: Page) =>
  page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
async function newThread(page: Page) {
  await createThreadButton(page).click();
  await expect(page.getByTestId('workspace-start')).toHaveAttribute('data-thread-ready', 'false');
}

test.beforeEach(async ({ page, request }) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
});

test('new drafts stay editable, stay out of both tabs and disappear after reload', async ({
  page,
  context,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const welcome = page.getByRole('heading', { name: '开始你的下一项任务', exact: true });
  await expect(welcome).toBeVisible();
  await expect(page.getByTestId('workspace-start')).toHaveAttribute('data-thread-ready', 'false');
  await newThread(page);
  await expect(welcome).toBeVisible();
  await expect(page.locator('.thread-actions')).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: '请选择项目' })).toHaveText('测试项目');
  await expect(page.locator('.topbar h1')).toHaveText('新会话');
  expect(await selected(page)).toBeNull();
  const id = 'uncreated-draft';
  await expect(rows(page, id)).toHaveCount(0);
  await expect(input(page)).toBeEnabled();
  const other = await context.newPage();
  await other.goto('/');
  await expect(rows(other, id)).toHaveCount(0);
  await expect(other.getByTestId('workspace-start')).toHaveAttribute('data-thread-ready', 'false');
  await other.close();
  await page.screenshot({ path: testInfo.outputPath('draft-before-send.png'), fullPage: true });
  await input(page).fill('尚未提交的草稿');
  let resumed = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/resume')) resumed++;
  });
  await page.reload();
  await expect(rows(page, id)).toHaveCount(0);
  await expect(welcome).toBeVisible();
  await expect(page.getByTestId('workspace-start')).toHaveAttribute('data-thread-ready', 'false');
  await expect.poll(() => selected(page)).toBeNull();
  expect(resumed).toBe(0);
  await page.screenshot({
    path: testInfo.outputPath('empty-after-reload-desktop.png'),
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '打开项目与会话' }).click();
  await expect(rows(page, id)).toHaveCount(0);
  await page.screenshot({
    path: testInfo.outputPath('empty-after-reload-mobile.png'),
    fullPage: true,
  });
});

test('the first accepted message enters history and stays usable after reload', async ({
  page,
  context,
}, testInfo) => {
  await newThread(page);
  await expect(input(page)).toBeEnabled();
  const other = await context.newPage();
  await other.goto('/');
  await expect.poll(() => selected(other)).toBeNull();
  await input(page).fill('保存第一条消息');
  await send(page).click();
  await expect.poll(() => selected(page)).toBeTruthy();
  const id = (await selected(page))!;
  await expect(rows(page, id)).toHaveCount(1);
  await expect(other.locator(`[data-thread-id="${id}"]`)).toBeVisible();
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  await other.close();
  await page.reload();
  await expect(page.locator('.user-text')).toHaveText('保存第一条消息');
  await expect.poll(() => selected(page)).toBe(id);
  await input(page).fill('刷新后继续对话');
  await send(page).click();
  await expect(page.locator('.turn')).toHaveCount(2);
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  await page.screenshot({ path: testInfo.outputPath('started-after-reload.png'), fullPage: true });
});

test('a legacy saved ID that Codex no longer knows is discarded without a resume or error', async ({
  page,
}) => {
  const id = await page.evaluate(() => {
    const id = crypto.randomUUID();
    localStorage.setItem('codex-web.selected:fixture', id);
    return id;
  });
  let resumed = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/resume')) resumed++;
  });
  await page.reload();
  await expect.poll(() => selected(page)).toBeNull();
  await expect(rows(page, id)).toHaveCount(0);
  await expect(page.locator('.error-banner.dismissible')).not.toBeVisible();
  expect(resumed).toBe(0);
});

test('a definite first-message rejection stays retryable and leaves no history after reload', async ({
  page,
}) => {
  await newThread(page);
  const text = '[reject-start] 没有被接受的消息';
  const failed = page.locator('.failed-message');
  const attempts: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/turns'))
      attempts.push(request.postDataJSON().clientOperationId);
  });
  await input(page).fill(text);
  await send(page).click();
  await expect(page.locator('.error-banner.dismissible')).toContainText('模拟首条消息被拒绝');
  const id = (await selected(page))!;
  expect(id).toBeTruthy();
  await expect(rows(page, id)).toHaveCount(0);
  await expect(input(page)).toHaveValue('');
  await expect(failed).toContainText(text);
  await page.reload();
  await expect(failed).toContainText(text);
  await expect(failed.getByRole('button', { name: '删除消息' })).toBeEnabled();
  expect(await selected(page)).toBe(id);
  await expect(rows(page, id)).toHaveCount(0);
  await expect(page.locator('.turn')).toHaveCount(0);
  expect(attempts).toHaveLength(1);

  await input(page).fill('先发第二条');
  await expect(send(page)).toBeEnabled();
  await send(page).click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await expect(rows(page, id)).toHaveCount(1);
  await expect(failed).toContainText(text);
  await input(page).fill('下一条草稿');
  await failed.getByRole('button', { name: '编辑消息' }).click();
  await expect(failed.locator('textarea')).toHaveValue(text);
  await failed.locator('textarea').fill('修改后的第一条');
  const edited = page.waitForRequest('**/api/threads/' + id + '/turns');
  await failed.getByRole('button', { name: '发送', exact: true }).click();
  expect((await edited).postDataJSON()).toMatchObject({
    text: '修改后的第一条',
    replaceFailedId: attempts[0],
  });
  await expect(failed).toHaveCount(0);
  await expect(page.locator('.turn .user-text')).toHaveText(['先发第二条', '修改后的第一条']);
  await expect(page.locator('.turn-heading .status')).toHaveText(['已完成', '已完成']);
  await expect(input(page)).toHaveValue('下一条草稿');
  expect(attempts).toHaveLength(3);
  expect(new Set(attempts).size).toBe(3);
});

test('deleting the only rejected first message leaves an empty session out of history', async ({
  page,
}) => {
  await newThread(page);
  await input(page).fill('[reject-start] 删除这一条');
  await send(page).click();
  const failed = page.locator('.failed-message');
  await expect(failed.getByRole('button', { name: '删除消息' })).toBeEnabled();
  const id = (await selected(page))!;
  await input(page).fill('保留草稿');
  await failed.getByRole('button', { name: '删除消息' }).click();
  await failed.getByRole('button', { name: '删除', exact: true }).click();
  await expect(failed).toHaveCount(0);
  await expect(input(page)).toHaveValue('保留草稿');
  await page.reload();
  await expect.poll(() => selected(page)).toBeNull();
  await expect(rows(page, id)).toHaveCount(0);
  await expect(failed).toHaveCount(0);
});

test('refreshing a dispatched first message preserves it before turn creation or acknowledgement', async ({
  page,
}) => {
  await newThread(page);
  await input(page).fill('[delay-start] 发送中刷新');
  await send(page).click();
  await expect.poll(() => selected(page)).toBeTruthy();
  const id = (await selected(page))!;
  await expect(rows(page, id)).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.user-text')).toHaveText('[delay-start] 发送中刷新');
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  await expect.poll(() => selected(page)).toBe(id);
  await expect(page.locator('.turn')).toHaveCount(1);
  await expect(rows(page, id)).toHaveCount(1);
});

test.describe('narrow welcome screen', () => {
  // Opening the menu during a pending viewport resize can immediately close it.
  test.use({ viewport: { width: 320, height: 650 } });

  test('the welcome picker switches draft scopes without starting a session', async ({ page }) => {
    const picker = page.getByRole('combobox', { name: '请选择项目' });
    const submissions: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && /\/(threads|turns)$/.test(request.url()))
        submissions.push(request.url());
    });
    await expect(page.getByTestId('workspace-start')).toHaveAttribute('data-thread-ready', 'false');
    expect(await selected(page)).toBeNull();
    await expect(picker).toBeEnabled();
    await input(page).fill('留在测试项目');
    await picker.focus();
    await expect(picker).toBeFocused();
    await page.keyboard.press('Enter');
    const unavailable = page.getByRole('option', { name: '不可用项目', exact: true });
    await expect(unavailable).toBeDisabled();
    await expect(unavailable).toContainText('项目目录不可用');
    await page.keyboard.press('Escape');
    await expect(picker).toBeFocused();
    await expect(input(page)).toHaveValue('留在测试项目');
    await picker.click();
    await page.getByRole('option', { name: '未关联项目' }).click();
    await expect(page.locator('.breadcrumb')).toContainText('未关联项目');
    await expect(input(page)).toHaveValue('');
    await input(page).fill('独立工作区');
    await picker.click();
    await page.getByRole('option', { name: '测试项目', exact: true }).click();
    await expect(input(page)).toHaveValue('留在测试项目');
    await expect(page.locator('.breadcrumb')).toContainText('测试项目');
    expect(submissions).toHaveLength(0);
  });
});
