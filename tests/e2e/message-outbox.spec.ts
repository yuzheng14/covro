import { expect, test, type Page } from '@playwright/test';
import {
  confirmCompatibility,
  controlRuntime,
  saveConversationHistory,
  openNavigationDrawer,
  testOrigin,
  selectInterfaceLocale,
} from './helpers';
const input = (page: Page) => page.locator('.composer-box textarea');
const send = (page: Page) => page.locator('.composer-submit button');
const failed = (page: Page) => page.locator('.failed-message');
const turns = '**/api/threads/*/turns';
const steer = '**/api/threads/*/steer';
const creation = '**/api/projects/fixture/threads';
const stored = (page: Page) =>
  page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('covro.outbox.v1:')));
const message = '同步验收进度';
async function start(page: Page, first = false) {
  await controlRuntime(page.request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  if (!first) await saveConversationHistory(page);
}
async function lose(page: Page, path = turns, text = message) {
  await page.route(path, (route) => route.abort('failed'), { times: 1 });
  const post = page.waitForRequest(path);
  await input(page).fill(text);
  await send(page).click();
  const request = await post;
  await expect(failed(page)).toContainText('未收到');
  await expect(input(page)).toHaveValue('');
  return request;
}
async function complete(page: Page, count: number) {
  await expect(page.locator('.turn')).toHaveCount(count);
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
}
test('same text after a missing POST stays distinct through navigation, reconnect, refresh and retry', async ({
  page,
  context,
}) => {
  await start(page);
  const a = await lose(page);
  const original = a.postDataJSON();
  const thread = new URL(a.url()).pathname.split('/')[3]!;
  await context.setOffline(true);
  await expect(page.locator('.connection-badge')).toHaveText('连接已断开');
  await expect(failed(page)).toBeVisible();
  await context.setOffline(false);
  await expect(page.locator('.connection-badge')).toHaveText('实时连接正常');
  const b = page.waitForRequest(turns);
  await input(page).fill(message);
  await send(page).click();
  expect((await b).postDataJSON().clientOperationId).not.toBe(original.clientOperationId);
  await complete(page, 2);
  const rows = page.locator('.conversation-content .user-message').filter({ hasText: message });
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAttribute('data-prompt-id', original.clientOperationId);
  await openNavigationDrawer(page);
  await page
    .locator('[data-project-id="fixture"]')
    .getByRole('button', { name: '新建会话', exact: true })
    .click();
  await expect(failed(page)).toHaveCount(0);
  await page.locator('[data-thread-id="' + thread + '"]').click();
  await expect(failed(page)).toBeVisible();
  const posted: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url() === a.url()) posted.push(request.url());
  });
  await page.reload();
  await expect(failed(page)).toContainText(message);
  await input(page).fill(message);
  expect(posted).toEqual([]);
  const retry = page.waitForRequest(turns);
  await failed(page).locator('.failed-retry').click();
  expect((await retry).postDataJSON()).toEqual(original);
  await complete(page, 3);
  await expect(rows).toHaveCount(2);
  await expect(failed(page)).toHaveCount(0);
  await expect(input(page)).toHaveValue(message);
  expect(posted).toHaveLength(1);
  expect(await stored(page)).toEqual([]);
});
test('two tabs retry the same missing request concurrently and the gateway dispatches only once', async ({
  context,
  page,
}) => {
  await start(page);
  const original = (await lose(page)).postDataJSON();
  const other = await context.newPage();
  await other.goto('/');
  const posts: unknown[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  for (const tab of [page, other]) {
    await expect(failed(tab).locator('.failed-retry')).toBeEnabled();
    await tab.route(turns, async (route) => {
      posts.push(route.request().postDataJSON());
      if (posts.length === 2) release();
      await gate;
      await route.continue();
    });
  }
  await Promise.all([page, other].map((tab) => failed(tab).locator('.failed-retry').click()));
  await complete(page, 2);
  await complete(other, 2);
  expect(posts).toEqual([original, original]);
  for (const tab of [page, other]) {
    await expect(failed(tab)).toHaveCount(0);
    await expect(tab.locator('.user-message').filter({ hasText: message })).toHaveCount(1);
  }
});
test('a real accepted request with both receipts withheld is replayed by ID and only runs once', async ({
  page,
}) => {
  let hide = false;
  await page.routeWebSocket('**/ws?overview=1', (socket) => {
    const server = socket.connectToServer();
    server.onMessage((raw) => {
      if (!hide) socket.send(raw);
    });
  });
  await start(page);
  await page.route('**/api/operations/*', (route) => route.abort());
  await page.route(
    turns,
    async (route) => {
      hide = true;
      const response = await route.fetch();
      expect(response.ok()).toBeTruthy();
      await route.abort();
    },
    { times: 1 },
  );
  const initial = page.waitForRequest(turns);
  await input(page).fill(message);
  await send(page).click();
  const original = (await initial).postDataJSON();
  await expect(failed(page)).toContainText('未收到');
  await input(page).fill('下一条');
  await page.unroute('**/api/operations/*');
  hide = false;
  const response = page.waitForResponse(turns);
  await failed(page).locator('.failed-retry').click();
  expect((await response).request().postDataJSON()).toEqual(original);
  await complete(page, 2);
  await expect(input(page)).toHaveValue('下一条');
  await expect(page.locator('.user-message').filter({ hasText: message })).toHaveCount(1);
  expect(await stored(page)).toEqual([]);
});
test('live evidence before HTTP failure cannot resurrect a bubble or erase the next draft', async ({
  page,
}) => {
  await start(page);
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route(
    turns,
    async (route) => {
      await route.fetch();
      await gate;
      await route.abort();
    },
    { times: 1 },
  );
  await input(page).fill(message);
  await send(page).click();
  await input(page).fill(message);
  await complete(page, 2);
  release();
  await expect(send(page)).toBeEnabled();
  await expect(input(page)).toHaveValue(message);
  await expect(failed(page)).toHaveCount(0);
  expect(await stored(page)).toEqual([]);
});
test('editing a missing steer after the original turn ends starts a fresh turn and keeps the draft', async ({
  page,
}) => {
  await start(page, true);
  await input(page).fill('[approval] 测试追加');
  await send(page).click();
  await expect(page.locator('.action-card')).toBeVisible();
  const original = (await lose(page, steer)).postDataJSON();
  await input(page).fill('草稿');
  await page.locator('.action-card').getByRole('button', { name: '允许本次', exact: true }).click();
  await complete(page, 1);
  const edit = failed(page).getByRole('button', { name: '编辑消息' });
  await edit.press('Enter');
  await expect(failed(page)).toContainText('不会撤回');
  await expect(failed(page)).toContainText('将开始新一轮');
  const editor = failed(page).locator('textarea');
  await editor.fill('取消修改');
  await editor.press('Escape');
  await expect(edit).toBeFocused();
  await edit.click();
  await expect(editor).toHaveValue(message);
  await editor.fill('另发修改后的消息');
  const post = page.waitForRequest(turns);
  await failed(page).getByRole('button', { name: '发送', exact: true }).click();
  const body = (await post).postDataJSON();
  expect(body.text).toBe('另发修改后的消息');
  expect(body.clientOperationId).not.toBe(original.clientOperationId);
  expect(body.expectedTurnId).toBeUndefined();
  await complete(page, 2);
  await expect(input(page)).toHaveValue('草稿');
});
test('local removal never posts and a late original receipt leaves a second missing message alone', async ({
  page,
  request,
}) => {
  await start(page);
  const a = await lose(page);
  await page.route(turns, (route) => route.abort(), { times: 1 });
  await input(page).fill('另一个未送达的请求');
  await send(page).click();
  await expect(failed(page)).toHaveCount(2);
  await input(page).fill('保留草稿');
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && !r.url().endsWith('completion-read')) posts.push(r.url());
  });
  const remove = failed(page).first().getByRole('button', { name: '移除', exact: true });
  await remove.click();
  await remove.click();
  await expect(failed(page)).toHaveCount(1);
  expect(
    (await request.post(a.url(), { headers: { Origin: testOrigin }, data: a.postDataJSON() })).ok(),
  ).toBe(true);
  await complete(page, 2);
  await expect(failed(page)).toContainText('另一个未送达的请求');
  await expect(input(page)).toHaveValue('保留草稿');
  expect(posts).toEqual([]);
  expect(await stored(page)).toHaveLength(1);
});
test('a missing creation can be retried after reload without changing identity', async ({
  page,
}) => {
  await start(page, true);
  const first = await lose(page, creation);
  await page.reload();
  await expect(failed(page)).toContainText(message);
  const retry = page.waitForRequest(creation);
  await failed(page).locator('.failed-retry').click();
  expect((await retry).postDataJSON()).toEqual(first.postDataJSON());
  await complete(page, 1);
  expect(await stored(page)).toEqual([]);
});
test('storage quota failure warns and keeps the unsent request actionable in memory', async ({
  page,
}) => {
  await start(page);
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('covro.outbox.')) throw new DOMException('full', 'QuotaExceededError');
      set.call(this, key, value);
    };
  });
  const first = await lose(page);
  await expect(page.getByText(/浏览器无法保存消息/)).toBeVisible();
  const retry = page.waitForRequest(turns);
  await failed(page).locator('.failed-retry').click();
  expect((await retry).postDataJSON()).toEqual(first.postDataJSON());
  await complete(page, 2);
});
for (const locale of ['en', 'ja', 'ko', 'zh-Hans']) {
  test('localized narrow recovery ' + locale, async ({ page }) => {
    await start(page);
    await lose(page);
    await page.setViewportSize({ width: 320, height: 700 });
    if (locale !== 'zh-Hans') {
      await selectInterfaceLocale(page, locale);
      await page.keyboard.press('Escape');
      await expect(page.locator('#workspace-navigation')).not.toBeInViewport();
    }
    await expect(failed(page)).toBeVisible();
    await expect(failed(page)).not.toContainText('conversation:');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    await failed(page).locator('.button-icon').first().press('Enter');
    await expect(failed(page).locator('textarea')).toBeFocused();
    await failed(page).locator('textarea').press('Escape');
    await expect(failed(page).locator('.failed-retry')).toBeEnabled();
  });
}

test('a gateway failure returned as HTTP 202 is actionable and uses a fresh operation on retry', async ({
  page,
}) => {
  await start(page);
  const a = await lose(page);
  const original = a.postDataJSON();
  await page.route(
    turns,
    (route) =>
      route.fulfill({
        status: 202,
        json: {
          clientOperationId: original.clientOperationId,
          kind: 'turn.start',
          target: new URL(a.url()).pathname.split('/')[3],
          status: 'failed',
          createdAt: Date.now(),
          updatedAt: Date.now(),
        },
      }),
    { times: 1 },
  );
  const response = page.waitForResponse(turns);
  await failed(page).locator('.failed-retry').click();
  expect((await response).status()).toBe(202);
  await expect(failed(page)).toContainText('发送失败');
  await expect(failed(page)).not.toContainText('未收到回执');
  const retry = page.waitForRequest(turns);
  await failed(page).locator('.failed-retry').click();
  expect((await retry).postDataJSON().clientOperationId).not.toBe(original.clientOperationId);
  await complete(page, 2);
});
test('a lost steer after a turn switch retries only its original request, then can be added to the current task', async ({
  page,
}) => {
  await start(page, true);
  await input(page).fill('[approval] 原任务');
  await send(page).click();
  await expect(page.locator('.action-card')).toBeVisible();
  const original = (await lose(page, steer)).postDataJSON();
  await page.locator('.action-card').getByRole('button', { name: '允许本次', exact: true }).click();
  await complete(page, 1);
  await input(page).fill('[approval] 新任务');
  await send(page).click();
  await expect(page.locator('.action-card')).toBeVisible();
  const retry = page.waitForRequest(steer);
  await failed(page).locator('.failed-retry').click();
  expect((await retry).postDataJSON()).toEqual(original);
  await expect(failed(page)).not.toContainText('未收到回执');
  await failed(page).locator('.failed-retry').click();
  await expect(failed(page).getByRole('alert')).toContainText('任务已切换');
  const fresh = page.waitForRequest(steer);
  await failed(page).getByRole('button', { name: '确认发送' }).click();
  const changed = (await fresh).postDataJSON();
  expect(changed.clientOperationId).not.toBe(original.clientOperationId);
  expect(changed.expectedTurnId).not.toBe(original.expectedTurnId);
  await expect(failed(page)).toHaveCount(0);
});
test('offline reload keeps the original record until an authenticated instance is available again', async ({
  page,
  context,
}) => {
  await start(page);
  const first = await lose(page);
  const posts: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && req.url() === first.url()) posts.push(req.url());
  });
  await context.setOffline(true);
  await page.reload().catch(() => undefined);
  await context.setOffline(false);
  await page.goto('/');
  await expect(failed(page)).toContainText(message);
  await input(page).fill('网络恢复后继续');
  await expect(send(page)).toBeEnabled();
  expect(posts).toEqual([]);
});
