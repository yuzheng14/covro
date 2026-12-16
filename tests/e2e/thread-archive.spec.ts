import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { ServerMessage, ThreadSummaryPage, ThreadView } from '../../src/shared/types';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  projectGroup,
  testOrigin,
  expectThreadReady,
  openNavigationDrawer,
  trackOperationPosts,
} from './helpers';

const selectedId = (page: Page) =>
  page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
const row = (page: Page, id: string) =>
  page.locator('.thread-row').filter({ has: page.locator(`[data-thread-id="${id}"]`) });
async function archive(page: Page, id: string, restore = false) {
  const trigger = row(page, id).locator('.thread-details-trigger');
  if ((await trigger.getAttribute('aria-expanded')) === 'false') await trigger.click();
  await row(page, id)
    .getByRole('button', { name: restore ? '取消归档' : '归档会话', exact: true })
    .click();
}
async function create(page: Page, text: string) {
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await expectThreadReady(page);
  const id = (await selectedId(page))!;
  await page.getByRole('textbox', { name: '任务内容', exact: true }).fill(text);
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  return id;
}
async function expectEmpty(page: Page) {
  await expect(page.getByRole('heading', { name: '开始你的下一项任务' })).toBeVisible();
  await expect(page.locator('.thread-link[aria-current="page"]')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: '会话', exact: true, includeHidden: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  // React commits the empty view before its storage effect; other tabs also converge asynchronously.
  await expect.poll(() => selectedId(page)).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem('codex-web.project'))).toBe('fixture');
}
async function openArchived(page: Page, id: string) {
  await page.getByRole('button', { name: '已归档会话', exact: true }).click();
  await row(page, id).locator('.thread-link').click();
  await expect(page.locator('.archive-notice')).toBeVisible();
}
async function seedThread(request: APIRequestContext, project = 'fixture') {
  const response = await request.post(`/api/projects/${project}/threads`, {
    headers: { Origin: testOrigin },
    data: { clientOperationId: randomUUID() },
  });
  expect(response.ok()).toBe(true);
  const id = ((await response.json()).result as { threadId: string }).threadId;
  const started = await request.post(`/api/threads/${id}/turns`, {
    headers: { Origin: testOrigin },
    data: { clientOperationId: randomUUID(), text: '已有会话历史 [title-fail]' },
  });
  expect(started.ok()).toBe(true);
  const turnId = ((await started.json()).result as { turnId: string }).turnId;
  await expect
    .poll(
      async () => {
        const detail = await request.get(`/api/threads/${id}`);
        expect(detail.ok()).toBe(true);
        return ((await detail.json()) as ThreadView).turns.find((turn) => turn.id === turnId)
          ?.status;
      },
      { message: `Seeded history turn ${turnId} in thread ${id} must complete` },
    )
    .toBe('completed');
  return id;
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

test('marks waiting schedules and enables archive only after the final stop', async ({
  page,
  browser,
  request,
}, info) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const id = await create(page, '定时巡检演示 [title-fail]');
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  const post = (path: string, data: object) =>
    request.post(`/api/threads/${id}/${path}`, {
      headers: { Origin: testOrigin },
      data: { clientOperationId: randomUUID(), ...data },
    });
  expect((await post('rename', { name: '发布巡检' })).ok()).toBe(true);
  const sidebarRow = row(page, id);
  await sidebarRow.locator('.thread-details-trigger').click();
  const action = sidebarRow.getByRole('button', { name: '归档会话', exact: true });
  const clock = sidebarRow.getByRole('img', { name: '有活跃的定时任务' });
  const tooltip = page.getByRole('tooltip');
  await expect(sidebarRow.locator('.thread-title')).toHaveText('发布巡检');
  await expect(action).toBeEnabled();
  await action.hover();
  await expect(tooltip).toHaveText('归档会话');
  await page.screenshot({ path: info.outputPath('01-before-scheduling.png') });

  // Use the slash entry twice, then stop the schedules from the session dialog.
  const composer = page.getByRole('textbox', { name: '任务内容' });
  const manager = page.getByRole('dialog', { name: '会话循环', exact: true });
  for (const task of ['检查构建状态', '检查发布状态']) {
    await composer.fill(`/loop 1h ${task}`);
    await composer.press('Enter');
    await expect(manager.locator('.session-loop-row').filter({ hasText: task })).toContainText(
      '下次',
    );
    await manager.getByRole('button', { name: '关闭', exact: true }).click();
  }
  await expect(clock).toHaveCount(1);
  await clock.hover();
  await expect(tooltip).toContainText('有活跃的定时任务');
  await expect(action).toBeDisabled();
  await action.hover();
  await expect(tooltip).toHaveText('请先停止定时任务');
  await page.screenshot({ path: info.outputPath('02-archive-blocked-zh-Hans.png') });
  const blocked = await post('archive', { archived: true });
  expect(blocked.status()).toBe(409);
  expect(await blocked.json()).toMatchObject({ error: { code: 'THREAD_ACTIVE_LOOPS' } });

  // Locales share the same live state. Exercise desktop and drawer layouts in both themes.
  const peer = await browser.newPage();
  try {
    for (const [locale, label, archiveLabel, reason, narrow, dark] of [
      [
        'en',
        'Active scheduled tasks',
        'Archive session',
        'Stop the scheduled tasks first',
        false,
        true,
      ],
      [
        'ja',
        '稼働中のスケジュール済みタスクがあります',
        'セッションをアーカイブ',
        '先にスケジュール済みタスクを停止してください',
        true,
        true,
      ],
      [
        'ko',
        '활성화된 예약 작업이 있음',
        '세션 보관',
        '예약된 작업을 먼저 중지하세요',
        true,
        false,
      ],
    ] as const) {
      await peer.setViewportSize(
        narrow ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      );
      await peer.goto(testOrigin);
      await peer.evaluate(
        ({ language, theme }) => {
          localStorage.setItem('covro.locale', language);
          localStorage.setItem('covro.theme', theme);
        },
        { language: locale, theme: dark ? 'dark' : 'light' },
      );
      await peer.reload();
      await expect(peer.locator('html')).toHaveAttribute('lang', locale);
      await expect(peer.locator('html')).toHaveAttribute('data-theme', dark ? 'dark' : 'light');
      await openNavigationDrawer(peer);
      await expect(row(peer, id).getByRole('img', { name: label })).toBeVisible();
      await row(peer, id).locator('.thread-details-trigger').click();
      const peerArchive = row(peer, id).getByRole('button', { name: archiveLabel, exact: true });
      await expect(peerArchive).toBeDisabled();
      await peerArchive.hover();
      await expect(peer.getByRole('tooltip')).toHaveText(reason);
      await peer.screenshot({ path: info.outputPath(`03-archive-blocked-${locale}.png`) });
    }
    await peer.evaluate(() => localStorage.setItem('covro.locale', 'zh-Hans'));
    await peer.setViewportSize({ width: 1440, height: 900 });
    await peer.reload();
    await expect(row(peer, id).getByRole('img', { name: '有活跃的定时任务' })).toBeVisible();

    await composer.fill('/loop');
    await composer.press('Enter');
    const first = manager.locator('.session-loop-row').filter({ hasText: '检查构建状态' });
    await first.getByRole('button', { name: '暂停', exact: true }).click();
    await expect(first).toContainText('已暂停');
    await manager.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(clock).toBeVisible();
    await expect(action).toBeDisabled();
    expect((await post('archive', { archived: true })).status()).toBe(409);

    // Leave the conversation unloaded on both devices before restarting the isolated gateway.
    await projectGroup(page).getByRole('button', { name: '测试项目', exact: true }).click();
    await controlRuntime(request, { restart: true });
    await expect(row(peer, id).getByRole('img', { name: '有活跃的定时任务' })).toBeVisible();
    await page.reload();
    await confirmCompatibility(page);
    await page.getByRole('button', { name: '后台任务', exact: true }).click();
    const tasks = page.getByRole('dialog', { name: '后台任务', exact: true });
    await tasks.getByRole('button', { name: '循环任务', exact: true }).click();
    const remaining = tasks.locator('.session-loop-row').filter({ hasText: '检查发布状态' });
    await expect(remaining).toContainText('下次');
    await expect(
      tasks.locator('.session-loop-row').filter({ hasText: '检查构建状态' }),
    ).toContainText('已暂停');
    await page.screenshot({ path: info.outputPath('04-one-paused-one-scheduled.png') });
    await remaining.getByRole('button', { name: '取消循环', exact: true }).click();
    await expect(remaining).toContainText('已取消');
    await expect(row(peer, id).getByRole('img', { name: '有活跃的定时任务' })).toHaveCount(0);
    await tasks.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(clock).toHaveCount(0);
    await sidebarRow.locator('.thread-details-trigger').click();
    await expect(action).toBeEnabled();
    await action.hover();
    await expect(tooltip).toHaveText('归档会话');
    await page.screenshot({ path: info.outputPath('05-archive-enabled.png') });

    await action.click();
    await expect(sidebarRow).toHaveCount(0);
    await page.reload();
    await openArchived(page, id);
    await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
    await expect(clock).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('06-archived-after-stop.png') });
  } finally {
    await peer.close();
  }
});

test('leaves the archived conversation without creating a new one, then explicitly restores its history', async ({
  page,
  request,
}) => {
  const id = await create(page, '请保存这段会话历史，稍后继续。');
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await expect(row(page, id)).toContainText('Codex 配置继承与运行设置');
  await page.getByRole('textbox', { name: '任务内容' }).fill('取消归档后保留的草稿');
  await row(page, id).locator('.thread-details-trigger').click();
  const action = row(page, id).getByRole('button', { name: '归档会话', exact: true });
  const hint = page.getByRole('tooltip').filter({ hasText: /^归档会话$/ });
  await expect(hint).toHaveCount(0);
  await expect(hint).toBeHidden();
  await action.hover();
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText('归档会话');
  const actionBox = (await action.boundingBox())!;
  const hintBox = (await page.locator('[data-slot="tooltip-content"]').boundingBox())!;
  // Keep the hint above Archive so the next row remains actionable.
  const gap = actionBox.y - (hintBox.y + hintBox.height);
  expect(gap).toBeGreaterThanOrEqual(0);
  expect(gap).toBeLessThanOrEqual(16);
  expect(Math.abs(hintBox.x + hintBox.width - actionBox.x - actionBox.width)).toBeLessThan(1);
  await row(page, id).locator('.thread-continue').click({ trial: true });
  await page.mouse.move(0, 0, { steps: 5 });
  await expect(hint).toBeHidden();
  await action.hover();
  await expect(hint).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(hint).toBeHidden();
  await action.focus();
  await action.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(hint).toBeVisible();
  await expect(hint).toHaveText('归档会话');
  await page.screenshot({
    path: test.info().outputPath('archive-icon.png'),
    fullPage: true,
    animations: 'disabled',
  });
  const listReads: string[] = [];
  let creates = 0;
  page.on('request', (request) => {
    if (/\/api\/projects\/[^/]+\/threads(?:\?|$)/.test(request.url())) {
      if (request.method() === 'GET') listReads.push(request.url());
      else if (request.method() === 'POST') creates++;
    }
  });
  await row(page, id).getByRole('button', { name: '归档会话', exact: true }).click();
  await expectEmpty(page);
  await expect(row(page, id)).toHaveCount(0);
  await expect(page.locator('.mutation-notice')).toHaveCount(0);
  const active = (await (await request.get('/api/projects/fixture/threads')).json()).data as {
    id: string;
  }[];
  expect(active.map((thread) => thread.id)).not.toContain(id);
  expect(listReads).toEqual([]);
  expect(creates).toBe(0);
  await page.screenshot({
    path: test.info().outputPath('archived.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await openArchived(page, id);
  await page.locator('.archive-notice').getByRole('button', { name: '取消归档' }).click();
  await expect(page.getByRole('textbox', { name: '任务内容' })).toHaveValue('取消归档后保留的草稿');
  await archive(page, id);
  await expectEmpty(page);
  await page.reload();
  await expectEmpty(page);
  await projectGroup(page, '另一个项目').locator('.project-link').click();
  await projectGroup(page).locator('.project-link').click();
  await expectEmpty(page);
  await openArchived(page, id);
  await page.reload();
  await expect(page.locator('.archive-notice')).toBeVisible();
  expect(await selectedId(page)).toBe(id);
  await expect(page.locator('.conversation-content')).toContainText(
    '请保存这段会话历史，稍后继续。',
  );
  await page.getByRole('button', { name: '会话', exact: true }).click();
  await expect(row(page, id)).toHaveCount(0);
  await page.getByRole('button', { name: '已归档会话', exact: true }).click();
  await row(page, id).locator('.thread-link').click();
  const restored = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/threads/${id}/archive`) &&
      response.request().postDataJSON()?.archived === false &&
      response.ok(),
  );
  await page.locator('.archive-notice').getByRole('button', { name: '取消归档' }).click();
  await restored;
  await expect(page.getByRole('button', { name: '会话', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('textbox', { name: '任务内容' }).fill('继续原来的对话');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn')).toHaveCount(2);
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  const thread = await (await request.get(`/api/threads/${id}`)).json();
  expect(thread.archived).toBe(false);
  expect(thread.turns).toHaveLength(2);
  expect(await selectedId(page)).toBe(id);
  await page.screenshot({
    path: test.info().outputPath('restored.png'),
    fullPage: true,
    animations: 'disabled',
  });
});

test('disables archive for running approvals and synchronizes completed archive changes across tabs', async ({
  page,
  context,
}) => {
  // Reproduce a client that unsubscribed before receiving its archive detail.
  // The overview still delivers both lifecycle changes while that detail is absent.
  let replayArchiveDetails = false;
  await page.routeWebSocket('**/ws?overview=1', (socket) => {
    const server = socket.connectToServer();
    server.onMessage((raw) => {
      const message = JSON.parse(raw.toString()) as ServerMessage;
      if (
        message.type === 'event' &&
        message.kind === 'threadPatch' &&
        !replayArchiveDetails &&
        (message.payload as import('../../src/shared/thread-patch').ThreadPatch).thread.archived
      )
        return;
      socket.send(raw);
    });
  });
  const id = await create(page, '[approval] 等待批准后才能归档');
  await expect(page.locator('.action-card')).toBeVisible();
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.locator('.action-card')).toBeVisible();
  await row(page, id).locator('.thread-details-trigger').click();
  const action = row(page, id).getByRole('button', { name: '归档会话', exact: true });
  await expect(action).toBeDisabled();
  await action.focus();
  await action.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(
    page.getByRole('tooltip').filter({ hasText: '任务结束并处理完待办后可归档' }),
  ).toHaveText('任务结束并处理完待办后可归档');
  await page.screenshot({
    path: test.info().outputPath('archive-active.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('tooltip').filter({ hasText: '任务结束并处理完待办后可归档' }),
  ).toBeHidden();
  await page.locator('.action-card').getByRole('button', { name: '允许本次', exact: true }).click();
  await expect(other.locator('.turn-heading .status')).toHaveText('已完成');
  await archive(page, id);
  for (const tab of [page, other]) await expectEmpty(tab);
  await openArchived(other, id);
  await other.locator('.archive-notice').getByRole('button', { name: '取消归档' }).click();
  await expect(page.locator('.archive-notice')).toHaveCount(0);
  replayArchiveDetails = true;
  await row(page, id).locator('.thread-link').click();
  await page.getByRole('textbox', { name: '任务内容' }).fill('恢复后继续');
  await expect(page.getByRole('button', { name: '发送任务', exact: true })).toBeEnabled();
});

test('a passive unarchive removes the archived visit without reopening its writer', async ({
  page,
  request,
}) => {
  const id = await create(page, '浏览归档历史');
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await archive(page, id);
  await openArchived(page, id);
  const writes = trackOperationPosts(page);
  const restored = await request.post(`/api/threads/${id}/archive`, {
    headers: { Origin: testOrigin },
    data: { clientOperationId: randomUUID(), archived: false },
  });
  expect(restored.ok()).toBe(true);
  await expect(page.locator('.archive-notice')).toHaveCount(0);
  await expect(row(page, id)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '已归档会话', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(writes).toEqual([]);
  await page.getByRole('button', { name: '会话', exact: true }).click();
  await row(page, id).locator('.thread-link').click();
  await expect(page.locator('.conversation-content')).toContainText('浏览归档历史');
  await page.getByRole('textbox', { name: '任务内容', exact: true }).fill('用户主动接续');
  await expect(page.getByRole('button', { name: '发送任务', exact: true })).toBeEnabled();
  expect(writes.map((url) => new URL(url).pathname)).toEqual([`/api/threads/${id}/resume`]);
});

test('failed archive and restore writes keep the saved state and show an actionable error', async ({
  page,
}) => {
  const id = await create(page, '归档失败时保留历史');
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  const path = `**/api/threads/${id}/archive`;
  const reject = () =>
    page.route(path, (route) =>
      route.fulfill({
        status: 400,
        json: { error: { code: 'CODEX_REQUEST_FAILED', message: 'Codex 无法归档此会话，请重试' } },
      }),
    );
  await reject();
  await archive(page, id);
  await expect(page.locator('.error-banner.dismissible')).toContainText('Codex 无法归档此会话');
  await expect(row(page, id)).toBeVisible();
  await expect(row(page, id).locator('.thread-link')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.archive-notice')).toHaveCount(0);
  await page.unroute(path);
  // The row disappears optimistically. Wait for the actual write before querying archives.
  const committed = page.waitForResponse(
    (response) => response.url().endsWith(`/api/threads/${id}/archive`) && response.ok(),
  );
  await archive(page, id);
  await committed;
  await expectEmpty(page);
  await openArchived(page, id);
  await reject();
  await page.locator('.archive-notice').getByRole('button', { name: '取消归档' }).click();
  await expect(page.locator('.error-banner.dismissible')).toContainText('Codex 无法归档此会话');
  await expect(page.locator('.archive-notice')).toBeVisible();
  await expect(row(page, id)).toBeVisible();
});

test('recovers a committed archive after losing its HTTP receipt, without resending', async ({
  page,
}) => {
  const id = await create(page, '丢失回执时核对保存状态');
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  let writes = 0;
  await page.route(`**/api/threads/${id}/archive`, async (route) => {
    writes++;
    await route.fetch();
    await route.abort('failed');
  });
  await archive(page, id);
  await expectEmpty(page);
  await page.reload();
  await expectEmpty(page);
  expect(writes).toBe(1);
});

test('archiving another conversation preserves the current draft, loaded pages and sidebar position', async ({
  page,
  request,
}) => {
  const current = await create(page, '继续阅读的会话');
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  const ids: string[] = [];
  // The fixture serializes fragmented RPC output. Bound setup concurrency so its
  // queue cannot consume the completion deadline before the archive assertions.
  for (let batch = 0; batch < 6; batch++)
    ids.push(...(await Promise.all(Array.from({ length: 3 }, () => seedThread(request)))));
  const target = ids[8]!;
  // The fixture has a single upstream page. Split real records to exercise browser pagination.
  const snapshot = (await (
    await request.get('/api/projects/fixture/threads')
  ).json()) as ThreadSummaryPage;
  await page.route('**/api/projects/fixture/threads?*', async (route) => {
    if (new URL(route.request().url()).searchParams.get('cursor') !== 'archive-test-page-2')
      return route.continue();
    await route.fulfill({ json: { ...snapshot, data: snapshot.data.slice(10), nextCursor: null } });
  });
  await page.route('**/api/projects/fixture/threads', (route) =>
    route.fulfill({
      json: { ...snapshot, data: snapshot.data.slice(0, 10), nextCursor: 'archive-test-page-2' },
    }),
  );
  await page.getByRole('button', { name: '刷新会话列表' }).click();
  // A first-page refresh must preserve the rows already delivered through realtime.
  await expect(
    page.locator([current, ...ids].map((id) => `[data-thread-id="${id}"]`).join(',')),
  ).toHaveCount(19);
  await projectGroup(page).getByRole('button', { name: '加载更多会话' }).click();
  await expect(projectGroup(page).getByText('已加载全部会话', { exact: true })).toBeAttached();
  await expect(
    page.locator([current, ...ids].map((id) => `[data-thread-id="${id}"]`).join(',')),
  ).toHaveCount(19);
  // Visit the target first so reopening archived history also exercises an older detail cache.
  await row(page, target).locator('.thread-link').click();
  await expect(page.locator('.user-text')).toHaveText('已有会话历史 [title-fail]');
  await row(page, current).locator('.thread-link').click();
  await expect(page.locator('.conversation-content')).toContainText('继续阅读的会话');
  await page.getByRole('textbox', { name: '任务内容' }).fill('当前会话的未发送草稿');
  await row(page, target).scrollIntoViewIfNeeded();
  const navigation = page.getByRole('navigation', { name: '会话历史' });
  const before = await navigation.evaluate((element) => element.scrollTop);
  expect(before).toBeGreaterThan(0);
  const reads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'GET' && /\/api\/projects\/[^/]+\/threads/.test(request.url()))
      reads.push(request.url());
  });
  await archive(page, target);
  await expect(row(page, target)).toHaveCount(0);
  await expect(
    page.locator([current, ...ids].map((id) => `[data-thread-id="${id}"]`).join(',')),
  ).toHaveCount(18);
  await expect(row(page, current).locator('.thread-link')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('textbox', { name: '任务内容' })).toHaveValue('当前会话的未发送草稿');
  expect(await selectedId(page)).toBe(current);
  expect(reads).toEqual([]);
  expect(
    Math.abs((await navigation.evaluate((element) => element.scrollTop)) - before),
  ).toBeLessThan(60);
  await page.screenshot({
    path: test.info().outputPath('archive-other.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await page.unroute('**/api/projects/fixture/threads');
  await page.unroute('**/api/projects/fixture/threads?*');
  await openArchived(page, target);
  await expect(row(page, target).locator('.thread-link')).toHaveAttribute('aria-current', 'page');
});

for (const destination of ['thread', 'project'] as const) {
  test(`late archive events and receipts preserve a newly selected ${destination}`, async ({
    page,
    request,
  }) => {
    const target = await create(page, '归档中切换到其他工作');
    await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
    const project = destination === 'project' ? 'fixture-other' : 'fixture';
    const other = await seedThread(request, project);
    const dispatch = deferred();
    const receipt = deferred();
    const committed = deferred();
    await page.route(`**/api/threads/${target}/archive`, async (route) => {
      await dispatch.promise;
      const response = await route.fetch();
      committed.resolve();
      await receipt.promise;
      await route.fulfill({ response });
    });
    await archive(page, target);
    await expect(row(page, target)).toHaveCount(0);
    await expect(page.locator('.mutation-notice')).toContainText('正在归档会话');
    await row(page, other).locator('.thread-link').click();
    await expect(page.locator('.user-text')).toHaveText('已有会话历史 [title-fail]');
    await page.getByRole('textbox', { name: '任务内容' }).fill('新选择的会话草稿');
    const reads: string[] = [];
    page.on('request', (request) => {
      if (
        request.method() === 'GET' &&
        /\/api\/(?:projects\/[^/]+\/threads|threads\/)/.test(request.url())
      )
        reads.push(request.url());
    });
    dispatch.resolve();
    await committed.promise;
    await expect(row(page, target)).toHaveCount(0);
    await expect(row(page, other).locator('.thread-link')).toHaveAttribute('aria-current', 'page');
    const response = page.waitForResponse(`**/api/threads/${target}/archive`);
    receipt.resolve();
    await response;
    await expect(page.getByRole('textbox', { name: '任务内容' })).toHaveValue('新选择的会话草稿');
    await expect(row(page, other).locator('.thread-link')).toHaveAttribute('aria-current', 'page');
    expect(reads).toEqual([]);
    if (destination === 'project') {
      // The late summary must also forget the archived selection in its original project.
      await projectGroup(page).locator('.project-link').click();
      await expectEmpty(page);
    }
    await page.reload();
    if (destination === 'project') await expectEmpty(page);
    else
      await expect(row(page, other).locator('.thread-link')).toHaveAttribute(
        'aria-current',
        'page',
      );
  });
}

test('archiving the current conversation on a narrow screen keeps navigation ready for other work', async ({
  page,
}) => {
  const id = await create(page, '窄屏归档后继续下一项工作');
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '打开项目与会话' }).click();
  await archive(page, id);
  await expect(row(page, id)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '会话', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await projectGroup(page).locator('.project-link').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: test.info().outputPath('archive-mobile-navigation.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await page.getByRole('button', { name: '关闭导航', exact: true }).click();
  await expectEmpty(page);
  await page.screenshot({
    path: test.info().outputPath('archive-mobile-empty.png'),
    fullPage: true,
    animations: 'disabled',
  });
  await page.reload();
  await expectEmpty(page);
});

test('archived unmanaged history is viewable on mobile without automatically resuming it', async ({
  page,
  request,
}) => {
  const { externalThreadId: id } = await controlRuntime(request, { external: 'free' });
  await page.goto('/');
  await confirmCompatibility(page);
  const result = await request.post(`/api/threads/${id}/archive`, {
    headers: { Origin: testOrigin },
    data: { archived: true, clientOperationId: randomUUID() },
  });
  expect(result.ok()).toBe(true);
  let resumes = 0;
  page.on('request', (request) => {
    if (request.url().endsWith('/resume')) resumes++;
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: '打开项目与会话' }).click();
  await page.getByRole('button', { name: '已归档会话', exact: true }).click();
  await row(page, id!).locator('.thread-link').click();
  await expect(page.locator('.archive-notice')).toBeVisible();
  await expect(page.locator('.conversation-content')).toContainText('已保存的会话历史');
  await expect(page.getByText('正在恢复会话…', { exact: true })).toHaveCount(0);
  await page.screenshot({
    path: test.info().outputPath('archived-mobile.png'),
    fullPage: true,
    animations: 'disabled',
  });
  expect(resumes).toBe(0);
});
