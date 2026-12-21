import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import type { Operation, ThreadSummary, ThreadView } from '../../src/shared/types';
import {
  compatibilityDialog,
  confirmCompatibility,
  controlRuntime,
  openNavigationDrawer,
  testOrigin,
} from './helpers';

const headers = { Origin: testOrigin };
const link = (page: Page, id: string) => page.locator(`[data-thread-id="${id}"]`);
const row = (page: Page, id: string) => link(page, id).locator('..');
const unread = (page: Page, id: string) =>
  row(page, id).locator('.thread-status-indicator[data-status="completed"]');
const latestResult = (page: Page) => page.getByText('模拟任务已完成。', { exact: true }).last();

async function submit(request: APIRequestContext, path: string, data: object = {}) {
  const response = await request.post(path, {
    headers,
    data: { clientOperationId: randomUUID(), ...data },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as Operation;
}

async function create(request: APIRequestContext, title: string, unassigned = false) {
  const operation = await submit(
    request,
    unassigned ? '/api/unassigned/threads' : '/api/projects/fixture/threads',
  );
  const { threadId } = operation.result as { threadId: string };
  await submit(request, `/api/threads/${threadId}/rename`, { name: title });
  const seed = await start(request, threadId, '已有会话历史 [title-fail]');
  await waitCompleted(request, threadId, seed);
  return threadId;
}

async function history(request: APIRequestContext, id: string) {
  const response = await request.get(`/api/threads/${id}`);
  expect(response.ok()).toBe(true);
  return (await response.json()) as ThreadView;
}

async function start(request: APIRequestContext, id: string, text = '检查本轮结果') {
  const operation = await submit(request, `/api/threads/${id}/turns`, { text });
  return (operation.result as { turnId: string }).turnId;
}

async function waitCompleted(request: APIRequestContext, id: string, turnId: string) {
  await expect
    .poll(async () => (await history(request, id)).turns.find((turn) => turn.id === turnId)?.status)
    .toBe('completed');
}

async function approve(request: APIRequestContext, id: string) {
  await expect
    .poll(
      async () =>
        (await history(request, id)).actions.filter((action) => action.status === 'pending').length,
    )
    .toBe(1);
  const action = (await history(request, id)).actions.find((entry) => entry.status === 'pending')!;
  await submit(request, `/api/actions/${action.actionId}/resolve`, {
    resolution: { decision: action.options[0]!.id },
  });
}

async function open(page: Page) {
  await page.goto('/');
  await confirmCompatibility(page);
  await expect(page.locator('.connection-badge')).toHaveText('实时连接正常');
  await page.bringToFront();
}

async function screenshot(page: Page, testInfo: TestInfo, name: string) {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, animations: 'disabled' });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

test('completion stays unread until its latest result is viewed and later turns notify again', async ({
  page,
  request,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page);
  const target = await create(request, '等待阅读的完成结果');
  const current = await create(request, '当前正在查看的会话');
  await link(page, current).click();
  await expect(latestResult(page)).toBeVisible();
  const firstTurn = await start(request, target);
  await waitCompleted(request, target, firstTurn);
  await expect(unread(page, target)).toHaveAccessibleName('已完成 · 未读');
  await row(page, target).locator('.thread-details-trigger').click();
  await page.getByRole('menuitem', { name: '会话详情' }).click();
  await expect(page.locator('.thread-details')).toContainText('阅读状态');
  await expect(page.locator('.thread-details')).toContainText('未读');
  await screenshot(page, testInfo, 'thread-unread-before');

  await page.keyboard.press('Escape');
  await link(page, target).click();
  await expect(latestResult(page)).toBeInViewport();
  await expect(unread(page, target)).toHaveCount(0);
  await row(page, target).locator('.thread-details-trigger').click();
  await page.getByRole('menuitem', { name: '会话详情' }).click();
  await expect(page.locator('.thread-details')).toContainText('已读');
  await screenshot(page, testInfo, 'thread-unread-after');
  await page.keyboard.press('Escape');

  await link(page, current).click();
  await page.reload();
  await expect(link(page, target)).toBeVisible();
  await expect(unread(page, target)).toHaveCount(0);
  await submit(request, `/api/threads/${target}/rename`, { name: '重命名后仍然已读' });
  await expect(link(page, target).locator('.thread-title')).toHaveText('重命名后仍然已读');
  await expect(unread(page, target)).toHaveCount(0);

  const nextTurn = await start(request, target, '重新检查下一轮结果');
  expect(nextTurn).not.toBe(firstTurn);
  await waitCompleted(request, target, nextTurn);
  await expect(unread(page, target)).toHaveAccessibleName('已完成 · 未读');
  const system = await controlRuntime(request, { version: 'fixture-unverified-read' });
  expect(system.compatibilityConfirmation).toBe('required');
  await expect(compatibilityDialog(page)).toBeVisible();
  await expect(unread(page, target)).toHaveAccessibleName('已完成 · 未读');
  await compatibilityDialog(page).getByRole('button', { name: '暂不使用', exact: true }).click();
  await expect(compatibilityDialog(page)).not.toBeVisible();
  await link(page, target).click();
  await expect(latestResult(page)).toBeInViewport();
  await expect(unread(page, target)).toHaveCount(0);
});

test('an unfocused browser receives another browser’s read update without shared storage', async ({
  page,
  request,
  browser,
}, testInfo) => {
  await open(page);
  const target = await create(request, '后台标签中的会话');
  const current = await create(request, '前台正在查看的会话');
  await link(page, current).click();
  const other = await browser.newPage({ locale: 'zh-CN' });
  // Headless Chromium reports every page focused, even after bringToFront. Model the
  // unfocused browser state explicitly while keeping the WebSocket events real.
  await other.addInitScript(() => {
    Object.defineProperty(document, 'hasFocus', { value: () => false });
  });
  await other.goto(testOrigin);
  await expect(other.locator('.connection-badge')).toHaveText('实时连接正常');
  await link(other, target).click();
  const turnId = await start(request, target, '[approval] 等待前台阅读');
  await expect(other.locator('.action-card')).toHaveCount(1);
  await page.bringToFront();
  await expect.poll(() => other.evaluate(() => document.hasFocus())).toBe(false);
  await approve(request, target);
  await waitCompleted(request, target, turnId);
  await expect(other.locator('.turn-heading .status').last()).toHaveText('已完成');
  await expect(unread(page, target)).toHaveAccessibleName('已完成 · 未读');
  await expect(unread(other, target)).toHaveAccessibleName('已完成 · 未读');
  await row(other, target).locator('.thread-details-trigger').click();
  await other.getByRole('menuitem', { name: '会话详情' }).click();
  await expect(other.locator('.thread-details')).toContainText('未读');
  await screenshot(other, testInfo, 'second-browser-before-reading');

  await link(page, target).click();
  await expect(latestResult(page)).toBeInViewport();
  await expect(unread(page, target)).toHaveCount(0);
  await expect.poll(() => other.evaluate(() => document.hasFocus())).toBe(false);
  await expect(unread(other, target)).toHaveCount(0);
  await expect(other.locator('.thread-details')).toContainText('已读');
  await screenshot(other, testInfo, 'second-browser-after-reading');
  await other.reload();
  await expect(link(other, target)).toBeVisible();
  await expect(unread(other, target)).toHaveCount(0);
  await other.close();
});

test('imports a browser’s existing read receipt without opening the conversation', async ({
  page,
  request,
}) => {
  await open(page);
  const threadId = await create(request, '已读记录迁移');
  const turnId = (await history(request, threadId)).turns.at(-1)!.id;
  await page.addInitScript(
    ({ threadId, turnId }) => {
      localStorage.setItem(
        `codex-web.read-completion:${encodeURIComponent(threadId)}:${encodeURIComponent(turnId)}`,
        '1',
      );
    },
    { threadId, turnId },
  );
  await page.route(
    `**/api/threads/${threadId}/completion-read`,
    (route) => route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } }),
    { times: 1 },
  );
  const migration = page.waitForResponse(
    (response) => response.ok() && response.url().endsWith(`/${threadId}/completion-read`),
  );
  await page.reload();
  await migration;
  await expect(link(page, threadId)).toBeVisible();
  await expect(unread(page, threadId)).toHaveCount(0);
  const summary = (await (await request.get('/api/projects/fixture/threads')).json()).data;
  expect(summary).toContainEqual(expect.objectContaining({ id: threadId, lastTurnRead: true }));
});

test.describe('touch reading', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('completion below the visible content remains unread until the latest result is reached', async ({
    page,
    request,
  }, testInfo) => {
    await open(page);
    const id = await create(request, '查看最新结果后清除完成提示');
    await page.getByRole('button', { name: '打开项目与会话' }).tap();
    await link(page, id).tap();
    const turnId = await start(
      request,
      id,
      '[approval]\n' +
        Array.from({ length: 80 }, (_, index) => `检查第 ${index + 1} 条历史记录。`).join('\n'),
    );
    await expect(page.locator('.action-card')).toHaveCount(1);
    const conversation = page.locator('.conversation-scroll');
    await conversation.evaluate((element) => {
      element.scrollTop = 0;
      element.dispatchEvent(new Event('scroll'));
    });
    await expect(page.getByRole('button', { name: '回到最新内容', exact: true })).toBeVisible();
    await approve(request, id);
    await waitCompleted(request, id, turnId);
    await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
    await expect(latestResult(page)).not.toBeInViewport();
    await page.getByRole('button', { name: '打开项目与会话' }).tap();
    await expect(unread(page, id)).toHaveAccessibleName('已完成 · 未读');
    await row(page, id).locator('.thread-details-trigger').tap();
    await page.getByRole('menuitem', { name: '会话详情' }).click();
    await expect(page.locator('.thread-details')).toContainText('未读');
    await screenshot(page, testInfo, 'thread-unread-mobile');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '关闭导航', exact: true }).tap();
    await page.getByRole('button', { name: '回到最新内容', exact: true }).tap();
    // A streamed update after motion starts must not restore a halfway scroll anchor.
    await page.waitForFunction(() => {
      const box = document.querySelector('.conversation-scroll')!;
      return box.scrollTop > 0;
    });
    await submit(request, `/api/threads/${id}/rename`, { name: '滚动中收到会话更新' });
    await expect(latestResult(page)).toBeInViewport();
    // Keep the result unobscured until the asynchronous visibility observer confirms reading.
    await expect(unread(page, id)).toHaveCount(0);
    await page.getByRole('button', { name: '打开项目与会话' }).tap();
    await expect(unread(page, id)).toHaveCount(0);
    await detailsButton(page, id).tap();
    await page.getByRole('menuitem', { name: '会话详情' }).click();
    await expect(page.locator('.thread-details')).toContainText('已读');
    await screenshot(page, testInfo, 'thread-unread-mobile-latest');
  });
});

const detailsButton = (page: Page, id: string) => row(page, id).locator('.thread-details-trigger');
const readToggle = (page: Page, id: string, name: '标记为已读' | '标记为未读') =>
  page.locator(`[data-thread-menu="${id}"]`).getByRole('menuitem', { name, exact: true });

async function summary(request: APIRequestContext, id: string) {
  const response = await request.get('/api/projects/fixture/threads');
  expect(response.ok()).toBe(true);
  return ((await response.json()).data as ThreadSummary[]).find((entry) => entry.id === id)!;
}

async function capture(page: Page, info: TestInfo, name: string) {
  await page.mouse.move(0, 0);
  await page.screenshot({ path: info.outputPath(`manual-${name}.png`), animations: 'disabled' });
}

for (const mobile of [false, true]) {
  const device = mobile ? 'mobile' : 'desktop';
  test.describe(`manual unread on ${device}`, () => {
    test.use(
      mobile
        ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
        : { viewport: { width: 1280, height: 900 } },
    );

    test('preserves the current draft until a deliberate return, including unassigned rows', async ({
      page,
      request,
    }, info) => {
      await open(page);
      const target = await create(request, '整理发布清单');
      const other = await create(request, '核对文档', true);
      const activate = (button: ReturnType<typeof link>) =>
        mobile ? button.tap() : button.click();
      const draft = page.getByRole('textbox', { name: '任务内容', exact: true });
      const text = '稍后核对最后两项';
      await openNavigationDrawer(page);
      await activate(link(page, target));
      await expect(latestResult(page)).toBeInViewport();
      await expect.poll(async () => (await summary(request, target)).lastTurnRead).toBe(true);
      await draft.fill(text);
      await openNavigationDrawer(page);
      await activate(detailsButton(page, target));
      await capture(page, info, `${device}-menu`);
      await activate(readToggle(page, target, '标记为未读'));
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(unread(page, target)).toHaveAccessibleName('已完成 · 未读');
      await capture(page, info, `${device}-marked`);
      if (mobile) await page.getByRole('button', { name: '关闭导航', exact: true }).tap();
      await expect(draft).toHaveValue(text);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await openNavigationDrawer(page);
      const refreshed = page.waitForResponse(
        (response) =>
          response.url().endsWith('/api/projects/fixture/threads') &&
          response.request().method() === 'GET',
      );
      await activate(page.getByRole('button', { name: '刷新会话列表' }));
      await refreshed;
      await expect(unread(page, target)).toHaveCount(1);
      await activate(link(page, other));
      await expect(latestResult(page)).toBeInViewport();
      await expect(unread(page, other)).toHaveCount(0);
      await draft.fill('另一份独立草稿');
      await openNavigationDrawer(page);
      await expect(unread(page, target)).toHaveCount(1);
      await capture(page, info, `${device}-away`);
      await activate(link(page, target));
      await expect(draft).toHaveValue(text);
      await expect(latestResult(page)).toBeInViewport();
      await expect.poll(async () => (await summary(request, target)).unreadMarkId).toBeUndefined();
      await expect(unread(page, target)).toHaveCount(0);
      await capture(page, info, `${device}-returned`);
      await openNavigationDrawer(page);
      await activate(detailsButton(page, other));
      await activate(readToggle(page, other, '标记为未读'));
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(unread(page, other)).toHaveCount(1);
      await expect(link(page, target)).toHaveAttribute('aria-current', 'page');
      await page.locator('.project-list').evaluate((list) => {
        list.scrollTop = list.scrollHeight;
      });
      await capture(page, info, `${device}-unassigned`);
      if (mobile) {
        await page.route(
          `**/api/threads/${other}/completion-read`,
          (route) => route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } }),
          { times: 1 },
        );
        await activate(detailsButton(page, other));
        await activate(readToggle(page, other, '标记为已读'));
        await expect(row(page, other).getByRole('alert')).toBeVisible();
        await expect(unread(page, other)).toHaveCount(1);
        await capture(page, info, 'mobile-failure');
      }
      await activate(detailsButton(page, other));
      await activate(readToggle(page, other, '标记为已读'));
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(unread(page, other)).toHaveCount(0);
      if (mobile) await page.getByRole('button', { name: '关闭导航', exact: true }).tap();
      await expect(draft).toHaveValue(text);
      expect((await history(request, target)).turns).toHaveLength(1);
    });
  });
}

test('manual marks survive stale reads from another device, passive tabs, reload and reconnect', async ({
  page,
  browser,
  context,
  request,
}, info) => {
  await open(page);
  const id = await create(request, '跨设备阅读');
  await link(page, id).click();
  await expect.poll(async () => (await summary(request, id)).lastTurnRead).toBe(true);
  const tab = await context.newPage();
  await tab.goto('/');
  await expect(latestResult(tab)).toBeInViewport();
  const phone = await browser.newPage({
    locale: 'zh-CN',
    isMobile: true,
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  try {
    await phone.goto(testOrigin);
    await openNavigationDrawer(phone);
    await detailsButton(page, id).click();
    await readToggle(page, id, '标记为未读').click();
    await expect(unread(tab, id)).toHaveCount(1);
    await expect(unread(phone, id)).toHaveCount(1);
    const first = await summary(request, id);
    expect(first.unreadMarkId).toBeTruthy();
    // Hold the phone's actual visibility receipt before it reaches the server.
    const url = `**/api/threads/${id}/completion-read`;
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => {
      release = resolve;
    });
    await phone.route(
      url,
      async (route) => {
        await delayed;
        await route.continue();
      },
      { times: 1 },
    );
    const reading = phone.waitForRequest(url);
    const response = phone.waitForResponse(url);
    await link(phone, id).tap();
    expect((await reading).postDataJSON()).toEqual({
      turnId: first.lastTurnId,
      unreadMarkId: first.unreadMarkId,
    });
    // The desktop dismissal commits, but its HTTP response arrives after a newer mark.
    let respond!: () => void;
    const held = new Promise<void>((resolve) => {
      respond = resolve;
    });
    await page.route(
      url,
      async (route) => {
        const result = await route.fetch();
        await held;
        await route.fulfill({ response: result });
      },
      { times: 1 },
    );
    const oldResponse = page.waitForResponse(url);
    await detailsButton(page, id).click();
    await readToggle(page, id, '标记为已读').click();
    await expect(unread(tab, id)).toHaveCount(0);
    await detailsButton(tab, id).click();
    await readToggle(tab, id, '标记为未读').click();
    await expect(unread(page, id)).toHaveCount(1);
    // While the old response is pending both menu entries must guard the newer mark.
    await link(page, id).click({ button: 'right' });
    await expect(readToggle(page, id, '标记为已读')).toBeDisabled();
    respond();
    await oldResponse;
    await expect(readToggle(page, id, '标记为已读')).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(unread(tab, id)).toHaveCount(1);
    const second = await summary(request, id);
    expect(second.unreadMarkId).not.toBe(first.unreadMarkId);
    release();
    expect(await (await response).json()).toMatchObject({
      summary: { unreadMarkId: second.unreadMarkId },
    });
    await tab.evaluate(
      ({ id, turnId }) => {
        localStorage.setItem(
          `codex-web.read-completion:${encodeURIComponent(id)}:${encodeURIComponent(turnId)}`,
          '1',
        );
        window.dispatchEvent(new Event('focus'));
      },
      { id, turnId: first.lastTurnId! },
    );
    await openNavigationDrawer(phone);
    await expect(unread(phone, id)).toHaveCount(1);
    await capture(phone, info, 'phone-delayed');
    await page.reload();
    await expect(latestResult(page)).toBeInViewport();
    await expect(unread(page, id)).toHaveCount(1);
    await context.setOffline(true);
    await expect(page.locator('.connection-badge')).not.toHaveText('实时连接正常');
    await context.setOffline(false);
    await expect(page.locator('.connection-badge')).toHaveText('实时连接正常');
    await expect(unread(page, id)).toHaveCount(1);
    expect((await summary(request, id)).unreadMarkId).toBe(second.unreadMarkId);
    await detailsButton(phone, id).tap();
    await readToggle(phone, id, '标记为已读').tap();
    await expect(unread(page, id)).toHaveCount(0);
    await expect(unread(tab, id)).toHaveCount(0);
    await expect.poll(async () => (await summary(request, id)).lastTurnRead).toBe(true);
  } finally {
    await phone.close();
  }
});

test('manual reminders keep a history anchor and clear only at the last result', async ({
  page,
  request,
}, info) => {
  await open(page);
  const other = await create(request, '查看下一项');
  const id = await create(request, '长会话阅读位置');
  for (const text of ['检查构建结果', '核对发布说明', '确认回归范围']) {
    await waitCompleted(request, id, await start(request, id, text));
  }
  await link(page, id).click();
  await expect(latestResult(page)).toBeInViewport();
  await expect.poll(async () => (await summary(request, id)).lastTurnRead).toBe(true);
  const box = page.locator('.conversation-scroll');
  await box.evaluate((node) => {
    node.scrollTop = 150;
    node.dispatchEvent(new Event('scroll'));
  });
  await expect(latestResult(page)).not.toBeInViewport();
  const position = () => box.evaluate((node) => node.scrollTop);
  const top = await position();
  await detailsButton(page, id).click();
  await readToggle(page, id, '标记为未读').click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  expect(await position()).toBe(top);
  await link(page, other).click();
  await expect(link(page, other)).toHaveAttribute('aria-current', 'page');
  await link(page, id).click();
  await expect.poll(position).toBeCloseTo(top, 0);
  await expect(latestResult(page)).not.toBeInViewport();
  await expect(unread(page, id)).toHaveCount(1);
  await capture(page, info, 'earlier-history');
  await page.getByRole('button', { name: '回到最新内容', exact: true }).click();
  await expect(latestResult(page)).toBeInViewport();
  await expect.poll(async () => (await summary(request, id)).unreadMarkId).toBeUndefined();
  await expect(unread(page, id)).toHaveCount(0);
});

test('manual toggle rolls back on failure, coexists with approval and preserves later results', async ({
  page,
  request,
}, info) => {
  await open(page);
  await page.setViewportSize({ width: 1280, height: 940 });
  const id = await create(request, '检查待审批操作');
  const other = await create(request, '另一项任务');
  await link(page, other).click();
  const turnId = await start(request, id, '[approval] 等待确认');
  await expect(row(page, id).locator('[data-status="waitingApproval"]')).toBeVisible();
  const order = () =>
    page
      .locator('[data-thread-id]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-thread-id')));
  const before = await order();
  await detailsButton(page, id).click();
  await page.route(
    `**/api/threads/${id}/unread`,
    (route) => route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE' } } }),
    { times: 1 },
  );
  await readToggle(page, id, '标记为未读').click();
  await expect(row(page, id).getByRole('alert')).toHaveText('阅读状态保存失败，请重试。');
  await expect(row(page, id).locator('.thread-unread-dot')).toHaveCount(0);
  await capture(page, info, 'failure');
  await detailsButton(page, id).click();
  await readToggle(page, id, '标记为未读').click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(row(page, id).getByRole('alert')).toHaveCount(0);
  await expect(row(page, id).locator('.thread-unread-dot')).toBeVisible();
  await expect(row(page, id).locator('[data-status="waitingApproval"]')).toBeVisible();
  expect(await order()).toEqual(before);
  await capture(page, info, 'approval');
  await detailsButton(page, id).click();
  await readToggle(page, id, '标记为已读').click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await approve(request, id);
  await waitCompleted(request, id, turnId);
  await expect(unread(page, id)).toHaveAccessibleName('已完成 · 未读');
  await detailsButton(page, id).click();
  await readToggle(page, id, '标记为已读').click();
  await expect(unread(page, id)).toHaveCount(0);
  await expect(link(page, other)).toHaveAttribute('aria-current', 'page');
});

test('a cold gateway restores a manual mark before the conversation is opened', async ({
  page,
  request,
}) => {
  await open(page);
  const id = await create(request, '重启后继续阅读');
  await detailsButton(page, id).click();
  await readToggle(page, id, '标记为已读').click();
  await detailsButton(page, id).click();
  await readToggle(page, id, '标记为未读').click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect.poll(async () => (await summary(request, id)).unreadMarkId).toBeTruthy();
  const mark = (await summary(request, id)).unreadMarkId;
  expect(mark).toBeTruthy();
  await controlRuntime(request, { restart: true });
  await page.reload();
  await confirmCompatibility(page);
  expect((await summary(request, id)).unreadMarkId).toBe(mark);
  await detailsButton(page, id).click();
  await readToggle(page, id, '标记为已读').click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect.poll(async () => (await summary(request, id)).lastTurnRead).toBe(true);
});
