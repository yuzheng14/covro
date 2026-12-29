import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { Operation, RunStatus, ThreadSummary, ThreadView } from '../../src/shared/types';
import { confirmCompatibility, controlRuntime, projectGroup, testOrigin } from './helpers';

const headers = { Origin: testOrigin };
const longTitle =
  '完整会话标题：检查来自 Web UI 的会话来源、键盘访问与触屏详情，确保省略的内容仍可阅读';
const link = (page: Page, id: string) => page.locator(`[data-thread-id="${id}"]`);
const threadRow = (page: Page, id: string) => link(page, id).locator('..');

async function submit(request: APIRequestContext, path: string, data: object = {}) {
  const response = await request.post(path, {
    headers,
    data: { clientOperationId: randomUUID(), ...data },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()) as Operation;
}

async function create(request: APIRequestContext, title: string, project = 'fixture') {
  const operation = await submit(request, `/api/projects/${project}/threads`);
  const { threadId } = operation.result as { threadId: string };
  await submit(request, `/api/threads/${threadId}/rename`, { name: title });
  await submit(request, `/api/threads/${threadId}/turns`, { text: '已有会话历史 [title-fail]' });
  await expect
    .poll(async () => {
      const response = await request.get(`/api/threads/${threadId}`);
      return ((await response.json()) as ThreadView).turns.at(-1)?.status;
    })
    .toBe('completed');
  return threadId;
}

async function open(page: Page) {
  await page.goto('/');
  await confirmCompatibility(page);
  await expect(page.locator('.connection-badge')).toHaveText('实时连接正常');
}

test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

test('compact rows retain keyboard-accessible full titles and creation details', async ({
  page,
  request,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  test.setTimeout(90_000);
  await open(page);
  const ids: string[] = [];
  // Bound setup load on the deliberately fragmented RPC transport while retaining all 35 rows.
  for (let offset = 0; offset < 34; offset += 4) {
    ids.push(
      ...(await Promise.all(
        Array.from({ length: Math.min(4, 34 - offset) }, (_, index) =>
          create(request, `会话 ${offset + index + 1}：检查项目配置与运行结果`),
        ),
      )),
    );
  }
  const id = await create(request, longTitle);
  ids.push(id);
  await page.getByRole('button', { name: '刷新会话列表' }).click();
  await expect(page.locator(ids.map((id) => `[data-thread-id="${id}"]`).join(','))).toHaveCount(35);
  await page.locator('.project-list').evaluate((element) => {
    element.scrollTop = 0;
  });

  const metrics = await page.locator('.project-list').evaluate((element) => {
    const viewport = element.getBoundingClientRect();
    const rows = [...element.querySelectorAll('[data-thread-id]')].map((row) =>
      row.getBoundingClientRect(),
    );
    return {
      visibleRows: rows.filter((row) => row.top >= viewport.top && row.bottom <= viewport.bottom)
        .length,
      maximumHeight: Math.max(...rows.map((row) => row.height)),
    };
  });
  // At the same 1280×900 viewport the former three-line rows fit only four conversations.
  expect(metrics.visibleRows).toBeGreaterThanOrEqual(9);
  expect(metrics.maximumHeight).toBeLessThanOrEqual(40);
  const rowBounds = await link(page, id).boundingBox();
  expect(rowBounds).not.toBeNull();
  for (const button of await threadRow(page, id).locator('.thread-row-actions button').all()) {
    const bounds = await button.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.y).toBeGreaterThanOrEqual(rowBounds!.y);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(rowBounds!.y + rowBounds!.height);
  }
  await expect(link(page, id).locator('.thread-progress')).toHaveCount(0);
  const title = link(page, id).locator('.thread-title');
  expect(await title.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await expect(title).toHaveCSS('text-overflow', 'ellipsis');
  const compact = testInfo.outputPath('sidebar-compact-desktop.png');
  await page.screenshot({ path: compact, animations: 'disabled' });
  await testInfo.attach('sidebar-compact-desktop', { path: compact, contentType: 'image/png' });
  await testInfo.attach('sidebar-density', {
    body: JSON.stringify(metrics),
    contentType: 'application/json',
  });

  const list = page.locator('.project-list');
  const rows = page.locator('.thread-row');
  for (const [edge, row] of [
    ['first', rows.first()],
    ['last', rows.last()],
  ] as const) {
    await row.evaluate((node) => node.scrollIntoView({ block: 'nearest' }));
    const before = await list.evaluate((node) => [node.scrollTop, node.scrollHeight]);
    const height = (await row.boundingBox())!.height;
    for (const entry of ['context', 'button']) {
      if (entry === 'context') await row.locator('.thread-link').click({ button: 'right' });
      else await row.locator('.thread-details-trigger').click();
      await expect(page.getByRole('menu')).toBeInViewport({ ratio: 1 });
      await expect(row).toHaveJSProperty('offsetHeight', height);
      await page.screenshot({
        path: testInfo.outputPath(`${entry}-${edge}.png`),
        animations: 'disabled',
      });
      expect(await list.evaluate((node) => [node.scrollTop, node.scrollHeight])).toEqual(before);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(
        row.locator(entry === 'context' ? '.thread-link' : '.thread-details-trigger'),
      ).toBeFocused();
      expect(await list.evaluate((node) => [node.scrollTop, node.scrollHeight])).toEqual(before);
    }
  }
  await list.evaluate((node) => {
    node.scrollTop = 0;
  });
  const detailsButton = page.getByRole('button', { name: `会话操作：${longTitle}`, exact: true });
  // Radix restores focus after unmount. A user scrolling meanwhile must keep that position.
  await detailsButton.click();
  await list.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  const scrolled = await list.evaluate((node) => node.scrollTop);
  expect(scrolled).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(detailsButton).toBeFocused();
  await expect(list).toHaveJSProperty('scrollTop', scrolled);
  await list.evaluate((node) => {
    node.scrollTop = 0;
  });
  await detailsButton.press('Enter');
  await expect(detailsButton).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('menuitem', { name: '会话详情' }).press('Enter');
  const details = page.getByTestId('thread-details');
  await expect(details.getByRole('button', { name: '关闭' })).toBeFocused();
  await expect(details).toBeVisible();
  await expect(details).toContainText(longTitle);
  await expect(details).toContainText('Web');
  await expect(details).toContainText('由 Covro（本网页）创建。');
  await expect(details).toContainText('已完成');
  await expect(link(page, id)).not.toHaveAttribute('aria-current', 'page');
  const expanded = testInfo.outputPath('sidebar-details-keyboard.png');
  await page.screenshot({ path: expanded, animations: 'disabled' });
  await testInfo.attach('sidebar-details-keyboard', { path: expanded, contentType: 'image/png' });
  await page.keyboard.press('Escape');
  await expect(detailsButton).toBeFocused();
  await expect(detailsButton).toHaveAttribute('aria-expanded', 'false');
  await expect(details).not.toBeVisible();

  await page.route('**/api/projects/fixture/threads*', async (route) => {
    const response = await route.fetch();
    const result = await response.json();
    await route.fulfill({
      response,
      json: {
        ...result,
        data: result.data.map((thread: ThreadSummary) =>
          thread.id === id ? { ...thread, originator: null, source: 'vscode' } : thread,
        ),
      },
    });
  });
  await page.getByRole('button', { name: '刷新会话列表' }).click();
  await detailsButton.click();
  await page.getByRole('menuitem', { name: '会话详情' }).click();
  await expect(details).toContainText('交互客户端');
  await expect(details).toContainText('无法确认具体创建客户端');
  await page.keyboard.press('Escape');
  await expect(detailsButton).toBeFocused();
  await expect(details).not.toBeVisible();
});

test('all execution states remain single-line with accessible icons and pending details', async ({
  page,
  request,
  context,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page);
  const states: {
    status: RunStatus;
    label: string;
    lastTurnStatus?: RunStatus;
    pending?: number;
    pendingQuestions?: number;
  }[] = [
    { status: 'running', label: '执行中' },
    { status: 'waitingApproval', label: '等待审批', pending: 2 },
    { status: 'waitingInput', label: '等待回答', pending: 1 },
    { status: 'waitingInput', label: '等待回答', pending: 1, pendingQuestions: 2 },
    { status: 'waitingInput', label: '等待回答', pendingQuestions: 2 },
    { status: 'idle', lastTurnStatus: 'failed', label: '失败' },
    { status: 'idle', lastTurnStatus: 'interrupted', label: '已中断' },
    { status: 'unknown', label: '状态待核对' },
    { status: 'idle', lastTurnStatus: 'completed', label: '已完成' },
    { status: 'idle', label: '就绪' },
  ];
  const ids = await Promise.all(
    states.map((state, index) => create(request, `${index + 1} · ${state.label}的会话`)),
  );
  // Keep real gateway identities and navigation while covering all persisted summary states.
  await page.route('**/api/projects/fixture/threads*', async (route) => {
    const response = await route.fetch();
    const result = await response.json();
    await route.fulfill({
      response,
      json: {
        ...result,
        data: result.data.map((thread: ThreadSummary) => {
          const state = states[ids.indexOf(thread.id)];
          return state
            ? {
                ...thread,
                status: state.status,
                lastTurnStatus: state.lastTurnStatus,
                lastTurnId: state.lastTurnStatus ? `fixture-turn-${thread.id}` : undefined,
                pendingActionCount: state.pending ?? 0,
                pendingQuestionCount: state.pendingQuestions ?? 0,
              }
            : thread;
        }),
      },
    });
  });
  await page.getByRole('button', { name: '刷新会话列表' }).click();
  for (const [index, state] of states.entries()) {
    const row = threadRow(page, ids[index]!);
    const threadLink = link(page, ids[index]!);
    const indicator = row.locator('.thread-status-indicator');
    const detailsButton = row.locator('.thread-details-trigger');
    await expect(threadLink.locator('.thread-progress')).toHaveCount(0);
    await expect(threadLink.locator('.sr-only')).toContainText(state.label);
    const showIcon = state.status !== 'idle' || Boolean(state.lastTurnStatus);
    const restingIcon = showIcon ? await indicator.boundingBox() : null;
    await threadLink.hover();
    const rowBounds = await threadLink.boundingBox();
    expect(rowBounds).not.toBeNull();
    expect(rowBounds!.height).toBeLessThanOrEqual(40);
    if (!showIcon) {
      await expect(indicator).toHaveCount(0);
      continue;
    }
    await expect(indicator).toBeVisible();
    await expect(indicator).toHaveAttribute('role', 'img');
    await expect(indicator).toHaveAttribute('data-status', state.lastTurnStatus ?? state.status);
    await expect(indicator).toHaveAccessibleName(new RegExp(state.label));
    if (state.lastTurnStatus === 'completed')
      await expect(indicator).toHaveAccessibleName('已完成 · 未读');
    expect(await indicator.evaluate((element) => element.tagName)).toBe('SPAN');
    expect(
      await indicator.evaluate((element) => element.parentElement?.firstElementChild === element),
    ).toBe(true);
    await expect(row.locator('.thread-row-actions > .thread-status-indicator')).toHaveCount(1);

    await expect(detailsButton).toHaveCSS('opacity', '1');
    const iconBounds = await indicator.boundingBox();
    const detailsBounds = await detailsButton.boundingBox();
    expect(iconBounds).not.toBeNull();
    expect(detailsBounds).not.toBeNull();
    // Revealing the actions must not move the status out from under the pointer.
    expect(iconBounds!.x).toBe(restingIcon!.x);
    expect(iconBounds!.y).toBeGreaterThanOrEqual(rowBounds!.y);
    expect(iconBounds!.y + iconBounds!.height).toBeLessThanOrEqual(
      rowBounds!.y + rowBounds!.height,
    );
    expect(iconBounds!.x + iconBounds!.width).toBeLessThanOrEqual(detailsBounds!.x);

    const glyph = indicator.locator('.thread-status-glyph');
    await expect(glyph).toHaveCount(1);
    if (state.status === 'running') await expect(glyph).toHaveClass(/thread-status-spinning/);
    else await expect(glyph).not.toHaveClass(/thread-status-spinning/);

    const pendingCount = (state.pending ?? 0) + (state.pendingQuestions ?? 0);
    if (pendingCount) {
      const combinedLabel = `${pendingCount} 项待处理`;
      await expect(indicator).toHaveAccessibleName(new RegExp(combinedLabel));
      await expect(threadLink.locator('.sr-only')).toContainText(combinedLabel);
      await expect(indicator.locator('.thread-status-notification')).toHaveCount(1);
    }
    if (state.pending) {
      const pendingLabel = `${state.pending} 项待处理`;
      await detailsButton.click();
      await page.getByRole('menuitem', { name: '会话详情' }).click();
      await expect(page.getByTestId('thread-details')).toContainText(state.label);
      await expect(page.getByTestId('thread-details')).toContainText(pendingLabel);
      await page.keyboard.press('Escape');
    }
  }
  const runningGlyph = threadRow(page, ids[0]!).locator('.thread-status-glyph');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(runningGlyph).toHaveCSS('animation-name', 'thread-status-spin');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(runningGlyph).toHaveCSS('animation-name', 'none');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(runningGlyph).toHaveCSS('animation-name', 'thread-status-spin');
  await link(page, ids[0]!).scrollIntoViewIfNeeded();
  const statesScreenshot = testInfo.outputPath('sidebar-critical-states.png');
  await page.screenshot({ path: statesScreenshot, animations: 'disabled' });
  await testInfo.attach('sidebar-critical-states', {
    path: statesScreenshot,
    contentType: 'image/png',
  });
  await context.setOffline(true);
  await expect(page.locator('.connection-badge')).toHaveText('连接已断开');
  for (const id of ids.slice(0, 3)) {
    await expect(threadRow(page, id).locator('.thread-status-indicator')).toHaveAccessibleName(
      /上次已知：/,
    );
    await expect(link(page, id).locator('.sr-only')).toContainText('上次已知：');
  }
  const stoppedSpinner = threadRow(page, ids[0]!).locator('.thread-status-glyph');
  await expect(stoppedSpinner).not.toHaveClass(/thread-status-spinning/);
  await expect(stoppedSpinner).toHaveCSS('animation-name', 'none');
  const target = link(page, ids[0]!);
  for (const entry of ['context', 'button']) {
    if (entry === 'context') await target.click({ button: 'right' });
    else await threadRow(page, ids[0]!).locator('.thread-details-trigger').click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem')).toHaveCount(7);
    for (const name of ['标记为未读', '置顶', 'Fork 会话', '在其他项目继续', '归档会话']) {
      await expect(menu.getByRole('menuitem', { name, exact: true })).toBeDisabled();
    }
    for (const name of ['复制 Thread ID', '会话详情']) {
      await expect(menu.getByRole('menuitem', { name, exact: true })).toBeEnabled();
    }
    await page.screenshot({
      path: testInfo.outputPath('offline-' + entry + '.png'),
      animations: 'disabled',
    });
    await page.keyboard.press('Escape');
    if (entry === 'context') await expect(target).toBeFocused();
  }
});

test.describe('touch navigation', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('touch details, search, switching and loading another page stay usable', async ({
    page,
    request,
  }, testInfo) => {
    await open(page);
    const first = await create(request, longTitle);
    const second = await create(request, '第二页：继续核对创建来源');
    let pageReads = 0;
    await page.route('**/api/projects/fixture/threads*', async (route) => {
      pageReads++;
      const response = await route.fetch();
      const result = await response.json();
      const more = new URL(route.request().url()).searchParams.has('cursor');
      await route.fulfill({
        response,
        json: {
          ...result,
          data: result.data
            .filter((thread: ThreadSummary) => thread.id === (more ? second : first))
            .map((thread: ThreadSummary) =>
              thread.id === first
                ? { ...thread, status: 'waitingApproval', pendingActionCount: 2 }
                : thread,
            ),
          nextCursor: more ? null : 'sidebar-second-page',
        },
      });
    });
    await page.getByRole('button', { name: '打开项目与会话' }).tap();
    await page.getByRole('button', { name: '刷新会话列表' }).tap();
    await expect(link(page, first)).toBeVisible();
    // A partial refresh preserves the already loaded second row.
    await expect(link(page, second)).toBeVisible();
    await expect(threadRow(page, first).locator('.thread-status-indicator')).toHaveAccessibleName(
      '等待审批 · 2 项待处理',
    );
    const detailsButton = page.getByRole('button', { name: `会话操作：${longTitle}`, exact: true });
    await detailsButton.tap();
    await expect(page.getByRole('menuitem', { name: '归档会话' })).toBeDisabled();
    await page.screenshot({ path: testInfo.outputPath('touch-menu.png'), animations: 'disabled' });
    await page.getByRole('menuitem', { name: '会话详情' }).tap();
    await expect(page.getByTestId('thread-details')).toContainText(longTitle);
    await expect(page.getByTestId('thread-details')).toContainText('等待审批');
    await expect(page.getByTestId('thread-details')).toContainText('2 项待处理');
    await expect(detailsButton).toHaveAttribute('aria-expanded', 'false');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(
      await threadRow(page, first).evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    const screenshot = testInfo.outputPath('sidebar-details-touch.png');
    await page.screenshot({ path: screenshot, animations: 'disabled' });
    await testInfo.attach('sidebar-details-touch', { path: screenshot, contentType: 'image/png' });
    await page.getByTestId('thread-details').getByRole('button', { name: '关闭' }).tap();
    await expect(detailsButton).toBeFocused();
    await projectGroup(page).getByRole('button', { name: '加载更多会话', exact: true }).tap();
    await expect(projectGroup(page).getByText('已加载全部会话', { exact: true })).toBeVisible();
    await expect(link(page, second)).toBeVisible();
    const search = page.getByRole('searchbox', { name: '搜索项目与已加载会话' });
    await search.fill('第二页');
    await expect(link(page, first)).toHaveCount(0);
    await expect(link(page, second)).toBeVisible();
    await link(page, second).tap();
    await expect(page.locator('.sidebar')).not.toHaveClass(/sidebar-open/);
    await expect(page.locator('.topbar h1')).toHaveText('第二页：继续核对创建来源');
    await page.getByRole('button', { name: '打开项目与会话' }).tap();
    await search.fill('');
    const before = pageReads;
    await projectGroup(page, '另一个项目')
      .getByRole('button', { name: '另一个项目', exact: true })
      .tap();
    await expect(page.locator('.sidebar')).not.toHaveClass(/sidebar-open/);
    await page.getByRole('button', { name: '打开项目与会话' }).tap();
    await projectGroup(page)
      .getByRole('button', { name: /^测试项目(?:\s|$)/ })
      .tap();
    await expect(page.locator('.sidebar')).not.toHaveClass(/sidebar-open/);
    await page.getByRole('button', { name: '打开项目与会话' }).tap();
    await expect(link(page, first)).toBeVisible();
    await expect(link(page, second)).toBeVisible();
    await expect(
      projectGroup(page).getByRole('button', { name: '加载更多会话', exact: true }),
    ).toHaveCount(0);
    expect(pageReads).toBe(before);
  });
});

for (const entry of ['context', 'button'] as const) {
  test(`session menu via ${entry} keeps the row and draft stable through a live reorder`, async ({
    page,
    request,
  }, info) => {
    await open(page);
    const target = await create(request, longTitle);
    const current = await create(request, '核对发布说明');
    await link(page, current).click();
    const draft = page.getByRole('textbox', { name: '任务内容', exact: true });
    await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
    await submit(request, `/api/threads/${current}/turns`, {
      text: '核对项目文档。\n'.repeat(80),
    });
    await expect(page.locator('.turn-heading .status')).toHaveText(['已完成', '已完成']);
    await draft.fill('核对发布说明的草稿');
    await draft.evaluate((node: HTMLTextAreaElement) => node.setSelectionRange(2, 6, 'backward'));
    const messages = page.locator('.conversation-scroll');
    const scrollTop = await messages.evaluate((node) => {
      node.scrollTop = 90;
      return node.scrollTop;
    });
    expect(scrollTop).toBeGreaterThan(0);
    const row = threadRow(page, target);
    const trigger = row.locator('.thread-details-trigger');
    const menu = page.getByRole('menu');
    const before = await row.boundingBox();
    const mark = menu.getByRole('menuitem', { name: '标记为已读' });
    const writes: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST' && r.url().includes(`/api/threads/${target}/`))
        writes.push(new URL(r.url()).pathname);
    });
    if (entry === 'context') {
      await link(page, target).click({ button: 'right', position: { x: 42, y: 14 } });
    } else {
      await trigger.click();
    }
    await expect(row).toHaveJSProperty('offsetHeight', before!.height);
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('menuitem')).toHaveText([
      '标记为已读',
      '置顶',
      'Fork 会话',
      '在其他项目继续',
      '复制 Thread ID',
      '会话详情',
      '归档会话',
    ]);
    await expect(row.getByRole('menu')).toHaveCount(0);
    const box = (await menu.boundingBox())!;
    const anchor = (await trigger.boundingBox())!;
    if (entry === 'context') {
      expect(Math.abs(box.x - before!.x - 42)).toBeLessThan(12);
      expect(Math.abs(box.y - before!.y - 14)).toBeLessThan(12);
    } else {
      expect(Math.abs(box.y - anchor.y - anchor.height)).toBeLessThan(12);
    }
    expect(writes).toEqual([]);
    await expect(link(page, current)).toHaveAttribute('aria-current', 'page');
    await page.screenshot({ path: info.outputPath(entry + '.png'), animations: 'disabled' });
    const incoming = await create(request, '刚刚更新的会话');
    await expect(link(page, incoming)).toBeVisible();
    await expect.poll(async () => (await row.boundingBox())!.y).not.toBe(before!.y);
    await submit(request, `/api/threads/${target}/rename`, { name: '复查发布计划' });
    await expect(link(page, target)).toContainText('复查发布计划');
    await expect(row).toHaveJSProperty('offsetHeight', before!.height);
    await mark.click();
    await expect(menu).toHaveCount(0);
    await expect(row.locator('.thread-status-indicator')).toHaveCount(0);
    await expect(
      threadRow(page, incoming).locator('.thread-status-indicator'),
    ).toHaveAccessibleName('已完成 · 未读');
    expect(writes).toEqual([`/api/threads/${target}/completion-read`]);
    await expect(link(page, current)).toHaveAttribute('aria-current', 'page');
    await expect(draft).toHaveValue('核对发布说明的草稿');
    await expect(draft).toHaveJSProperty('selectionStart', 2);
    await expect(draft).toHaveJSProperty('selectionEnd', 6);
    await expect(draft).toHaveJSProperty('selectionDirection', 'backward');
    await expect(messages).toHaveJSProperty('scrollTop', scrollTop);
  });
}

test('switching triggers changes the single menu target and preserves focus through dialogs', async ({
  page,
  request,
}) => {
  await open(page);
  const bottom = await create(request, '整理资料');
  const b = await create(request, '查看历史');
  const a = await create(request, '核对目录');
  const trigger = threadRow(page, b).locator('.thread-details-trigger');
  const menu = page.getByRole('menu');
  await link(page, bottom).click({ button: 'right' });
  await expect(menu).toHaveAttribute('data-thread-menu', bottom);
  await trigger.click();
  await expect(menu).toHaveAttribute('data-thread-menu', b);
  await link(page, a).click({ button: 'right' });
  await expect(menu).toHaveAttribute('data-thread-menu', a);
  await page.getByRole('menuitem', { name: '在其他项目继续' }).click();
  const dialog = page.locator('.continue-dialog');
  await expect(dialog.getByRole('radio').first()).toBeFocused();
  await expect(dialog.locator('.continue-title')).toHaveText('核对目录');
  await page.keyboard.press('Escape');
  await expect(link(page, a)).toBeFocused();
  await trigger.click();
  await expect(menu).toBeVisible();
  await trigger.click();
  await expect(menu).toHaveCount(0);
  await trigger.press('Space');
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.getByRole('searchbox').click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('searchbox')).toBeFocused();

  // A remote archive removes the keyed row and its portal, even if a neighbor takes its place.
  await trigger.click();
  await expect(menu).toHaveAttribute('data-thread-menu', b);
  await submit(request, `/api/threads/${b}/archive`, { archived: true });
  await expect(link(page, b)).toHaveCount(0);
  await expect(menu).toHaveCount(0);
  await expect(threadRow(page, bottom).locator('.thread-status-indicator')).toHaveAccessibleName(
    '已完成 · 未读',
  );
});

test.describe('long lists on touch screens', () => {
  test.use({
    viewport: { width: 320, height: 640 },
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
  });
  test('the first and last menus leave list height and scroll position unchanged', async ({
    page,
    request,
  }, info) => {
    await open(page);
    for (let n = 0; n < 4; n++)
      await Promise.all(
        Array.from({ length: 4 }, (_, i) => create(request, `整理项目计划 ${n * 4 + i + 1}`)),
      );
    await page.getByRole('button', { name: '打开项目与会话' }).tap();
    const rows = page.locator('.thread-row');
    await expect(rows).toHaveCount(16);
    const drawer = page.locator('#workspace-navigation');
    const list = page.locator('.project-list');
    const metrics = () =>
      list.evaluate((node) => ({
        scrollTop: node.scrollTop,
        scrollHeight: node.scrollHeight,
        shellScrollTop: node.closest('.app-shell')!.scrollTop,
      }));
    for (const [edge, row] of [
      ['first', rows.first()],
      ['last', rows.last()],
    ] as const) {
      // The button enters the viewport before the drawer settles. A tap retry can
      // otherwise scroll both the list and the shell before dispatching touch input.
      await expect(drawer).toBeInViewport({ ratio: 1 });
      await row.evaluate((node) => node.scrollIntoView({ block: 'nearest' }));
      const trigger = row.locator('.thread-details-trigger');
      await expect(trigger).toBeInViewport({ ratio: 1 });
      await trigger.tap({ trial: true, scroll: 'none' });
      const before = await metrics();
      const height = (await row.boundingBox())!.height;
      await trigger.tap({ scroll: 'none' });
      const menu = page.getByRole('menu');
      await expect(menu).toBeInViewport({ ratio: 1 });
      await expect(row).toHaveJSProperty('offsetHeight', height);
      expect(await metrics()).toEqual(before);
      await page.screenshot({ path: info.outputPath(edge + '-320.png'), animations: 'disabled' });
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
      await expect(page.locator('.sidebar')).toBeInViewport();
      await expect(row).toHaveJSProperty('offsetHeight', height);
      expect(await metrics()).toEqual(before);
    }
  });
});

for (const width of [1440, 390, 320]) {
  test.describe('session identity at ' + width, () => {
    test.use({ viewport: { width, height: 820 }, hasTouch: width < 760 });
    test('keeps a pin, unread status, search match and same-name menu target independent', async ({
      page,
    }) => {
      const title = '复核移动端项目'.repeat(8) + 'Edge 输入框';
      const id = 'thread-1234';
      await page.route('**/api/projects/*/threads*', (route) => {
        const projectId = new URL(route.request().url()).pathname.split('/')[3];
        const primary = projectId === 'fixture';
        const data =
          projectId === 'fixture-other' || primary
            ? [
                {
                  id: primary ? id : 'thread-5678',
                  projectId,
                  title,
                  source: 'appServer',
                  status: primary ? 'running' : 'idle',
                  pinnedAt: primary ? 123 : undefined,
                  unreadMarkId: primary ? 'reminder' : undefined,
                  pendingQuestionCount: primary ? 1 : 0,
                  pendingActionCount: 0,
                  managed: true,
                },
              ]
            : [];
        return route.fulfill({
          json: {
            data: primary
              ? [...data, { ...data[0], id: 'thread-9012', pinnedAt: undefined }]
              : data,
            nextCursor: null,
            cursor: { serverEpoch: 'thread-identity', seq: 1 },
          },
        });
      });
      await open(page);
      if (width < 760) await page.getByRole('button', { name: '打开项目与会话' }).tap();
      await page.getByRole('searchbox').fill('edge');
      const row = threadRow(page, id);
      await expect(row.getByRole('img', { name: '已置顶' })).toBeVisible();
      await expect(row.locator('.thread-unread-dot')).toBeVisible();
      await expect(row.locator('[data-status=running]')).toBeVisible();
      await expect(row.locator('[data-status=waitingInput]')).toHaveCount(1);
      const matches = page.locator('.thread-link:visible');
      await expect(matches).toHaveCount(3);
      for (const match of await matches.all()) {
        await expect(match.locator('.thread-title')).toHaveText(title);
        await expect(match).not.toContainText(/1234|5678|9012/);
        await expect(match).not.toHaveAccessibleName(/1234|5678|9012/);
      }
      await expect(page.locator('.thread-pin')).toHaveCount(1);
      const hit = row.locator('mark');
      await expect(hit).toHaveText('Edge');
      await expect(hit).toBeInViewport({ ratio: 1 });
      expect(await row.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      const trigger = row.locator('.thread-details-trigger');
      const geometry = () =>
        row.evaluate((el) => [
          el.getBoundingClientRect().top,
          el.clientHeight,
          el.closest('nav')!.scrollTop,
        ]);
      const initial = await geometry();
      if (width < 760) await trigger.tap();
      else await trigger.press('Enter');
      await expect(page.getByRole('menu')).toHaveAttribute('data-thread-menu', id);
      expect(await geometry()).toEqual(initial);
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
      expect(await geometry()).toEqual(initial);
      await expect(link(page, id)).not.toHaveAttribute('aria-current', 'page');
      if (width < 760) {
        await page.keyboard.press('Escape');
        await expect(page.locator('#workspace-navigation')).toHaveAttribute('data-open', 'false');
      }
    });
  });
}
