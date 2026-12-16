import { expect, test, type Page } from '@playwright/test';
import type { Operation, SteerInput } from '../../src/shared/types';
import {
  confirmCompatibility,
  controlRuntime,
  openDiagnostics,
  openNavigationDrawer,
  testOrigin,
  trackOperationPosts,
} from './helpers';

const input = (page: Page) => page.locator('.composer-box textarea');
const send = (page: Page) => page.locator('.composer-submit button');
const check = (page: Page) =>
  page.locator('.pending-notice').getByRole('button', { name: '核对提交' });
const panel = (page: Page) => page.locator('.diagnostics-panel');
const card = (page: Page) => panel(page).getByRole('article', { name: /^追加消息 ·/ });
const clear = (page: Page) => card(page).getByRole('button', { name: '解除本页限制…' });
const dialog = (page: Page) => page.getByRole('dialog', { name: '解除本页限制' });
const pending = (page: Page) => page.locator('.user-message[data-submission-state=unknown]');
const draft = '补充手机端的验证步骤';
const steer = '**/api/threads/*/steer';

async function start(page: Page) {
  await controlRuntime(page.request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await input(page).fill('整理发布清单 [approval] [title-fail]');
  const response = page.waitForResponse('**/api/threads/*/turns');
  await send(page).click();
  const original = (await (await response).json()) as Operation;
  await expect(page.locator('.action-card')).toBeVisible();
  await expect(input(page)).toHaveValue('');
  return { original, posts: trackOperationPosts(page) };
}

async function loseSteer(page: Page) {
  await page.route(steer, (route) => route.abort('failed'), { times: 1 });
  const request = page.waitForRequest(steer);
  await input(page).fill(draft);
  await send(page).click();
  const data = (await request).postDataJSON() as SteerInput;
  await expect(pending(page)).toHaveAttribute('data-prompt-id', data.clientOperationId);
  await expect(page.locator('.pending-notice')).toContainText('服务端找不到这次提交记录');
  await expect(send(page)).toBeDisabled();
  return data;
}

async function pasteImage(page: Page, name: string) {
  await input(page).evaluate((element, name) => {
    const bytes = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      ),
      (c) => c.charCodeAt(0),
    );
    const data = new DataTransfer();
    data.items.add(new File([bytes], name, { type: 'image/png' }));
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, name);
  await expect(page.locator('.composer-image-name').filter({ hasText: name })).toBeVisible();
}

for (const width of [1250, 390]) {
  test(`missing steer clears only its own bubble while the turn is active at ${width}px`, async ({
    page,
    context,
    request,
  }) => {
    await page.setViewportSize({ width, height: 887 });
    const { original, posts } = await start(page);
    await pasteImage(page, 'original.png');
    const lost = await loseSteer(page);
    const edited = width === 390;
    if (edited) {
      await input(page).fill('换成新的要求');
      await pasteImage(page, 'next.png');
      await openNavigationDrawer(page);
      await page
        .locator('[data-project-id="fixture"]')
        .getByRole('button', { name: '新建会话', exact: true })
        .click();
      await expect(input(page)).toHaveValue('');
      await input(page).fill('另一个会话的草稿');
      await context.setOffline(true);
      await expect(page.locator('.connection-badge')).toHaveText('连接已断开');
      await context.setOffline(false);
      await expect(page.locator('.connection-badge')).toHaveText('实时连接正常');
      await openNavigationDrawer(page);
      await page.locator(`[data-thread-id="${original.target}"]`).click();
      await expect(pending(page)).toHaveCount(1);
    }
    await check(page).click();
    await expect(card(page)).toContainText('服务端找不到这次提交记录');
    await expect(panel(page).getByRole('article', { name: /^发送消息 ·/ })).toContainText(
      '仍在运行',
    );
    await clear(page).click();
    await expect(dialog(page)).toContainText('再次发送可能重复执行');
    await dialog(page).getByRole('button', { name: '取消' }).click();
    await expect(send(page)).toBeDisabled();
    await clear(page).click();
    await dialog(page)
      .getByRole('button', { name: '解除本页限制', exact: true })
      .evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
    await expect(panel(page).locator('.diagnostic-message')).toHaveCount(0);
    await expect(card(page)).toHaveCount(0);
    await panel(page).getByRole('button', { name: '关闭', exact: true }).click();
    await expect(pending(page)).toHaveCount(0);
    await expect(input(page)).toHaveValue(edited ? '换成新的要求' : draft);
    await expect(page.locator('.composer-image-name')).toHaveText(
      edited ? ['original.png', 'next.png'] : ['original.png'],
    );
    await expect(send(page)).toBeEnabled();
    expect(posts).toEqual([expect.stringContaining('/steer')]);
    expect((await request.get('/api/operations/' + lost.clientOperationId)).status()).toBe(404);
    await input(page).fill('只发送下一条');
    const following = page.waitForRequest(steer);
    await send(page).click();
    const next = (await following).postDataJSON() as SteerInput;
    expect(next.clientOperationId).not.toBe(lost.clientOperationId);
    expect(next.expectedTurnId).toBe(lost.expectedTurnId);
    expect(next.images).toHaveLength(edited ? 2 : 1);
    await expect(page.locator('.user-message').filter({ hasText: '只发送下一条' })).toHaveCount(1);
    await expect(page.locator('.action-card')).toHaveCount(1);
    expect(posts).toHaveLength(2);
  });
}

test('a stalled receipt times out and can be checked again while the parent read is still pending', async ({
  page,
}) => {
  const { original, posts } = await start(page);
  const lost = await loseSteer(page);
  const path = '**/api/operations/' + lost.clientOperationId;
  let reads = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const parent = page.waitForRequest('**/api/operations/' + original.clientOperationId);
  await page.route('**/api/operations/' + original.clientOperationId, async (route) => {
    await gate;
    await route.continue();
  });
  let networkFailure = false;
  await page.route(path, async (route) => {
    if (networkFailure) return route.abort('failed');
    reads++;
    await gate;
    await route.continue();
  });
  try {
    await check(page).click();
    await expect(card(page).getByRole('button', { name: '正在核对…' })).toBeDisabled();
    await expect(clear(page)).toBeDisabled();
    await panel(page).getByRole('button', { name: '刷新状态' }).click();
    await parent;
    await expect(card(page)).toContainText('核对超时');
    expect(reads).toBe(1);
    await expect(clear(page)).toHaveCount(0);
    networkFailure = true;
    const retry = card(page).getByRole('button', { name: '重新检查' });
    await retry.click();
    await expect(card(page)).toContainText('暂时无法查询');
    await page.unroute(path);
    await expect(clear(page)).toHaveCount(0);
    await retry.click();
    await expect(clear(page)).toBeEnabled();
    await expect(panel(page).getByRole('button', { name: '正在核对…' }).first()).toBeDisabled();
    await clear(page).click();
    await dialog(page).getByRole('button', { name: '解除本页限制', exact: true }).click();
    await expect(send(page)).toBeEnabled();
    expect(posts).toHaveLength(1);
  } finally {
    release();
  }
});

test('an in-flight steer never offers local removal and a lost response is recovered by ID', async ({
  page,
}) => {
  await page.routeWebSocket('**/ws?overview=1', (socket) => {
    const server = socket.connectToServer();
    server.onMessage((raw) => {
      const event = JSON.parse(raw.toString());
      if (event.kind === 'operation' && event.payload.kind === 'turn.steer') return;
      socket.send(raw);
    });
  });
  const { posts } = await start(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(steer, async (route) => {
    await gate;
    await route.fetch();
    await route.abort('failed');
  });
  const request = page.waitForRequest(steer);
  await input(page).fill(draft);
  await send(page).click();
  const id = (await request).postDataJSON().clientOperationId;
  const path = '**/api/operations/' + id;
  let reads = 0;
  await page.route(path, (route) => {
    reads++;
    return route.continue();
  });
  await openDiagnostics(page);
  const refresh = panel(page).getByRole('button', { name: '刷新状态' });
  await refresh.click();
  await expect(refresh).toBeEnabled();
  await expect(clear(page)).toHaveCount(0);
  expect(reads).toBe(0);
  await input(page).fill('新的草稿');
  const receipt = page.waitForResponse(path);
  release();
  expect((await receipt).ok()).toBe(true);
  await expect(card(page)).toHaveCount(0);
  await expect(input(page)).toHaveValue('新的草稿');
  await expect(send(page)).toBeEnabled();
  await expect(page.locator('.user-message').filter({ hasText: draft })).toHaveCount(1);
  await expect(pending(page)).toHaveCount(0);
  expect(posts).toHaveLength(1);
});

for (const cleared of [false, true]) {
  test(`late steer delivery ${cleared ? 'after local removal' : 'during confirmation'} preserves new input and appears once`, async ({
    page,
    request,
  }) => {
    const { original, posts } = await start(page);
    const lost = await loseSteer(page);
    await input(page).fill('后来编辑的内容');
    await pasteImage(page, 'later.png');
    await check(page).click();
    await clear(page).click();
    if (cleared)
      await dialog(page).getByRole('button', { name: '解除本页限制', exact: true }).click();
    else await expect(dialog(page)).toBeVisible();
    // Deliver the original intercepted request at the gateway, outside the browser.
    const delivered = await request.post(`/api/threads/${original.target}/steer`, {
      headers: { Origin: testOrigin },
      data: lost,
    });
    expect(delivered.ok()).toBe(true);
    await expect(dialog(page)).toHaveCount(0);
    await expect(card(page)).toHaveCount(0);
    await expect(send(page)).toBeEnabled();
    await expect(pending(page)).toHaveCount(0);
    await expect(input(page)).toHaveValue('后来编辑的内容');
    await expect(page.locator('.composer-image-name')).toHaveText('later.png');
    const message = page.locator('.user-message').filter({ hasText: draft });
    await expect(message).toHaveCount(1);
    await page.reload();
    await expect(message).toHaveCount(1);
    await expect(page.locator('.pending-notice')).toHaveCount(0);
    expect(posts).toHaveLength(1);
  });
}
