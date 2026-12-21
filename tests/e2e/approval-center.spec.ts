import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import type { ApprovalSnapshot, Operation, ThreadView } from '../../src/shared/types';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  expectThreadReady,
  testOrigin,
} from './helpers';

const button = (page: Page) => page.locator('.approvals-trigger');
const panel = (page: Page) => page.getByRole('dialog', { name: '待审批' });
const cards = (page: Page) => panel(page).locator('.approval-entry');
const draft = (page: Page) => page.getByRole('textbox', { name: '任务内容', exact: true });
const selected = (page: Page) =>
  page.evaluate(() => localStorage.getItem('codex-web.selected:fixture')!);
const resolveUrl = /\/api\/actions\/[^/]+\/resolve$/;
const screenshot = async (page: Page, info: TestInfo, name: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({
    path: info.outputPath(name + '.png'),
    animations: 'disabled',
    mask: [
      page
        .locator('.action-cwd')
        .filter({ hasNotText: /：\/(?:private\/)?tmp\/codex-web-e2e-[\w-]+\/project$/ }),
    ],
    maskColor: '#899199',
  });
};
async function submit(request: APIRequestContext, path: string, data: object = {}) {
  const response = await request.post(path, {
    headers: { Origin: testOrigin },
    data: { clientOperationId: randomUUID(), ...data },
  });
  expect(response.ok()).toBe(true);
  const operation = (await response.json()) as Operation;
  expect(operation.status).toBe('acknowledged');
  return operation.result as { threadId: string; turnId: string };
}
async function start(
  request: APIRequestContext,
  title: string,
  prompt: string,
  scope = 'projects/fixture',
) {
  const { threadId } = await submit(request, '/api/' + scope + '/threads');
  await submit(request, `/api/threads/${threadId}/rename`, { name: title });
  const { turnId } = await submit(request, `/api/threads/${threadId}/turns`, {
    text: prompt + ' [title-fail]',
  });
  return { threadId, turnId };
}
async function readThread(request: APIRequestContext, id: string) {
  return (await (await request.get('/api/threads/' + id)).json()) as ThreadView;
}

test.beforeEach(async ({ page, request }) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await expectThreadReady(page);
  await expect(button(page)).toHaveText('0');
});

test('reviews only native approvals, preserving the coordinator, draft and scroll position', async ({
  page,
  request,
}, info) => {
  await page.setViewportSize({ width: 1360, height: 980 });
  const coordinator = await selected(page);
  await submit(request, `/api/threads/${coordinator}/rename`, { name: '技术经理' });
  await submit(request, `/api/threads/${coordinator}/turns`, {
    text: '核对发布清单 [sticky-prompt] [title-fail]',
  });
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  const views: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/approvals?'))
      views.push(new URL(req.url()).searchParams.get('view')!);
  });
  const upload = await start(request, 'UI 重构', '[elicitation-session]');
  const command = await start(request, '构建检查', '[human-command]');
  const other = await start(request, 'UI 重构', '[elicitation-approval]', 'projects/fixture-other');
  await start(request, '项目偏好', '[questions]');
  await start(request, '版本备注', '[elicitation-form]');
  await expect(button(page)).toHaveText('3');
  expect(views.every((view) => view === 'counts')).toBe(true);
  const counts = await request.get('/api/approvals?scope=fixture');
  expect(counts.headers()['cache-control']).toBe('no-store');
  expect(await counts.json()).toEqual({ current: 2, total: 3, entries: [] });
  const snapshot: ApprovalSnapshot = await (
    await request.get('/api/approvals?scope=fixture&view=current')
  ).json();
  expect(snapshot.entries.map((entry) => entry.threadId)).toEqual([
    upload.threadId,
    command.threadId,
  ]);
  expect(JSON.stringify(snapshot)).not.toContain(other.threadId);
  await draft(page).fill('草稿 · 复核两项结果后再发布');
  const scroll = page.locator('.conversation-scroll');
  await scroll.evaluate((el) => {
    el.scrollTop = 540;
  });
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(540);
  await screenshot(page, info, 'desktop-entry');
  await button(page).press('Enter');
  await expect(cards(page)).toHaveCount(2);
  await expect(cards(page).first()).toContainText('github.com/yuzheng14/covro/pull/496');
  await expect(cards(page).first()).toContainText('允许来源会话「UI 重构」');
  await expect(cards(page).last()).toContainText('printf "你好 Codex"');
  await expect(cards(page).last()).not.toContainText('允许来源会话');
  await screenshot(page, info, 'desktop-current');
  await panel(page)
    .getByRole('button', { name: /^全部项目/ })
    .press('Space');
  await expect(cards(page)).toHaveCount(3);
  await expect(cards(page).last()).toContainText('另一个项目');
  await expect(cards(page).last()).not.toContainText('允许来源会话');
  const decide = async (index: number, name: string, decision: string) => {
    const posted = page.waitForRequest(resolveUrl);
    await cards(page).nth(index).getByRole('button', { name, exact: true }).press('Enter');
    const response = await posted;
    expect(response.url()).toContain('/' + snapshot.entries[index]!.action.actionId + '/');
    expect(response.postDataJSON().resolution).toEqual({ decision });
    await expect(panel(page)).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => !!document.activeElement?.closest('dialog')))
      .toBe(true);
  };
  await decide(1, '拒绝', 'decline');
  await expect(cards(page)).toHaveCount(2);
  await expect(cards(page).locator('.approval-source strong')).toHaveText(['UI 重构', 'UI 重构']);
  await screenshot(page, info, 'desktop-all');
  await panel(page)
    .getByRole('button', { name: /^当前项目/ })
    .click();
  await expect(cards(page)).toHaveCount(1);
  await decide(0, '允许本次', 'accept');
  await expect(panel(page)).toContainText('暂无待审批请求');
  await screenshot(page, info, 'desktop-processed');
  await page.keyboard.press('Escape');
  await expect(button(page)).toBeFocused();
  await expect(button(page)).toHaveText('1');
  expect(await selected(page)).toBe(coordinator);
  await expect(draft(page)).toHaveValue('草稿 · 复核两项结果后再发布');
  expect(await scroll.evaluate((el) => el.scrollTop)).toBe(540);
  expect((await readThread(request, other.threadId)).actions[0]?.status).toBe('pending');
});

test('opening an approval focuses its card and returning preserves the workspace selection', async ({
  page,
  request,
}) => {
  const original = await selected(page);
  await draft(page).fill('[sticky-prompt] 核对发布清单');
  await page.locator('.composer-submit button').click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  const scroll = page.locator('.conversation-scroll');
  // A direct scrollTop write can race the final scroll to the end of the turn.
  await scroll.hover();
  await page.mouse.wheel(0, await scroll.evaluate((el) => 320 - el.scrollTop));
  const latest = page.getByRole('button', { name: '回到最新内容' });
  await expect(latest).toBeVisible();
  await expect(scroll).toHaveJSProperty('scrollTop', 320);
  await draft(page).fill('继续核对检查项');
  await draft(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 5, 'backward'));
  const { threadId } = await start(
    request,
    '构建检查',
    '[human-command]',
    'projects/fixture-other',
  );
  await expect(button(page)).toHaveText('1');
  const action = (await readThread(request, threadId)).actions[0]!;
  await button(page).press('Enter');
  await panel(page)
    .getByRole('button', { name: /^全部项目/ })
    .press('Enter');
  await cards(page).locator('.approval-source').press('Enter');
  const card = page.locator(`.pending-actions [data-attention-id="${action.actionId}"]`);
  await expect(card).toBeFocused();
  await expect(card).toBeInViewport();
  await expect(button(page)).toHaveText('1');
  await page.locator(`[data-thread-id="${original}"]`).press('Enter');
  await expect(draft(page)).toHaveValue('继续核对检查项');
  await expect(draft(page)).toHaveJSProperty('selectionStart', 2);
  await expect(draft(page)).toHaveJSProperty('selectionEnd', 5);
  await expect(draft(page)).toHaveJSProperty('selectionDirection', 'backward');
  await expect(scroll).toHaveJSProperty('scrollTop', 320);
  await latest.press('Enter');
  await expect(scroll).toBeFocused();
  await expect(latest).toHaveCount(0);
});

test('a retired source never focuses a different request in the same session', async ({
  page,
  request,
}) => {
  await start(request, '构建检查', '[human-command]');
  await expect(button(page)).toHaveText('1');
  // The panel still points to an older action while the session already shows another.
  await page.route('**/api/approvals?*view=current', async (route) => {
    const response = await route.fetch();
    const snapshot: ApprovalSnapshot = await response.json();
    snapshot.entries[0]!.action.actionId = 'retired';
    await route.fulfill({ response, json: snapshot });
  });
  await button(page).press('Enter');
  await cards(page).locator('.approval-source').press('Enter');
  await expect(page.locator('.pending-actions .action-card')).toBeVisible();
  await expect(page.locator('.topbar')).toBeFocused();
  await expect(button(page)).toHaveText('1');
});

test('scopes mobile session grants to their named source and keeps unassigned requests separate', async ({
  page,
  request,
}, info) => {
  const a = await start(request, 'UI 重构', '[elicitation-session]');
  const b = await start(request, 'UI 重构', '[elicitation-approval]', 'projects/fixture-other');
  await start(request, '素材核对', '[network]', 'unassigned');
  await expect(button(page)).toHaveText('3');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await button(page).click();
  await expect(cards(page)).toHaveCount(1);
  await screenshot(page, info, 'phone-current');
  const posted = page.waitForRequest(resolveUrl);
  await cards(page).first().getByRole('button', { name: '允许来源会话「UI 重构」' }).click();
  const req = await posted;
  expect(req.postDataJSON().resolution).toEqual({ decision: 'accept', persist: 'session' });
  await expect(cards(page)).toHaveCount(0);
  expect((await readThread(request, a.threadId)).actions[0]?.status).not.toBe('pending');
  expect((await readThread(request, b.threadId)).actions[0]?.status).toBe('pending');
  await panel(page)
    .getByRole('button', { name: /^全部项目/ })
    .click();
  await expect(cards(page)).toHaveCount(2);
  await screenshot(page, info, 'phone-all');
  await cards(page)
    .last()
    .getByRole('button', { name: /打开来源会话/ })
    .click();
  await expect(panel(page)).not.toBeVisible();
  await expect(page.locator('.breadcrumb')).toContainText('未关联项目');
  await expect(page.locator('.pending-actions')).toContainText('example.com');
  await expect(page.locator('.pending-actions .action-card')).toBeFocused();
  await button(page).click();
  await expect(cards(page)).toHaveCount(1);
  await expect(panel(page).getByRole('button', { name: /^未关联项目/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(cards(page).first()).toContainText('允许来源会话「素材核对」');
  await page.setViewportSize({ width: 320, height: 680 });
  await screenshot(page, info, 'phone-unassigned');
  expect(await panel(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('rechecks on reconnect and retires cancelled or restarted approvals without replay', async ({
  page,
  request,
  context,
}, info) => {
  const a = await start(request, '文档审阅', '[network]');
  await expect(button(page)).toHaveText('1');
  await page.reload();
  await expect(button(page)).toHaveText('1');
  await button(page).click();
  await expect(cards(page)).toHaveCount(1);
  const posts: string[] = [];
  page.on('request', (req) => {
    if (resolveUrl.test(req.url())) posts.push(req.url());
  });
  await context.setOffline(true);
  await expect(panel(page)).toContainText('连接中断');
  await expect(cards(page)).toHaveCount(0);
  await screenshot(page, info, 'desktop-disconnected');
  await submit(request, `/api/threads/${a.threadId}/interrupt`, { expectedTurnId: a.turnId });
  await start(request, '回归检查', '[approval]');
  await context.setOffline(false);
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText('回归检查');
  await screenshot(page, info, 'desktop-reconnected');
  await expect(cards(page).getByRole('button', { name: /允许来源会话/ })).toHaveClass(
    /button-secondary/,
  );
  await controlRuntime(request, { restart: true });
  await expect(button(page)).toHaveText('0');
  await expect(cards(page)).toHaveCount(0);
  expect(posts).toHaveLength(0);
});

test('arbitrates a stale panel decision against the native card in another tab', async ({
  page,
  request,
  context,
}) => {
  const { threadId } = await start(request, '并发审批', '[network]');
  await expect(button(page)).toHaveText('1');
  const other = await context.newPage();
  await other.goto('/');
  await other.locator(`[data-thread-id="${threadId}"]`).first().click();
  const original = other
    .locator('.pending-actions')
    .getByRole('button', { name: '拒绝', exact: true });
  await expect(original).toBeEnabled();
  await button(page).click();
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const intercepted = page.waitForRequest(resolveUrl);
  await page.route(resolveUrl, async (route) => {
    await held;
    await route.continue();
  });
  const loser = page.waitForResponse(resolveUrl);
  await cards(page).getByRole('button', { name: '允许本次', exact: true }).click();
  await intercepted;
  await original.click();
  await expect(original).not.toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  release();
  expect((await loser).status()).toBe(409);
  await expect(panel(page)).toContainText('该请求已处理或失效');
  await expect(button(page)).toHaveText('0');
  await expect(button(other)).toHaveText('0');
});

test('blocks a decision with a missing receipt across refresh and reload; does not store details', async ({
  page,
  request,
}, info) => {
  const { threadId, turnId } = await start(request, '截图核对', '[elicitation-session]');
  await expect(button(page)).toHaveText('1');
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page).click();
  let posts = 0;
  await page.route(resolveUrl, async (route) => {
    posts++;
    await route.abort();
  });
  const accept = panel(page).getByRole('button', { name: '允许本次', exact: true });
  await accept.click();
  await expect(panel(page)).toContainText('服务端找不到这次提交记录');
  await expect(accept).toBeDisabled();
  const saved = await page.evaluate(() => localStorage.getItem('codex-web.operations.v1'));
  expect(saved).toContain(threadId);
  expect(saved).not.toMatch(/github.com|cua_repl|persist|resolution/);
  await screenshot(page, info, 'phone-unknown');
  await panel(page).getByRole('button', { name: '刷新状态' }).click();
  await expect(accept).toBeDisabled();
  await panel(page).getByRole('button', { name: '查看处理方式' }).press('Enter');
  const operation = page.locator('.operation-card-focused');
  await expect(operation).toBeFocused();
  await expect(operation).toContainText('截图核对');
  await page.keyboard.press('Escape');
  await expect(button(page)).toBeFocused();
  await button(page).press('Enter');
  await expect(accept).toBeDisabled();
  await page.reload();
  await button(page).click();
  await expect(accept).toBeDisabled();
  expect(posts).toBe(1);
  await submit(request, `/api/threads/${threadId}/interrupt`, { expectedTurnId: turnId });
  await expect(cards(page)).toHaveCount(0);
  await expect(button(page)).toHaveText('0');
  expect(posts).toBe(1);
});

test('drops details on failed or unauthorized reads and retries only the list', async ({
  page,
  request,
}, info) => {
  await start(request, '附件核对', '[elicitation-approval]');
  await expect(button(page)).toHaveText('1');
  await button(page).click();
  await expect(cards(page)).toHaveCount(1);
  const refresh = panel(page).getByRole('button', { name: '刷新状态' });
  const route = '**/api/approvals?*view=current';
  await page.route(route, (r) =>
    r.fulfill({
      status: 503,
      json: { error: { code: 'SERVICE_UNAVAILABLE', message: 'private backend detail' } },
    }),
  );
  await refresh.click();
  await expect(panel(page)).toContainText('暂时无法读取待审批请求');
  await expect(panel(page)).not.toContainText('private backend detail');
  await expect(cards(page)).toHaveCount(0);
  await screenshot(page, info, 'desktop-load-failed');
  await page.unroute(route);
  await refresh.click();
  await expect(cards(page)).toHaveCount(1);
  await page.route(route, (r) =>
    r.fulfill({
      status: 401,
      json: { error: { code: 'AUTH_REQUIRED', message: 'login expired' } },
    }),
  );
  await refresh.click();
  await expect(panel(page)).toHaveCount(0);
  await expect(button(page)).toBeDisabled();
  await expect(page.locator('body')).not.toContainText('github.com/yuzheng14/covro/pull/496');
});

test('confirms cancellation of the named source task and restores focus without replay', async ({
  page,
  request,
}) => {
  const { threadId } = await start(request, '构建检查', '[human-command]');
  await expect(button(page)).toHaveText('1');
  await page.setViewportSize({ width: 320, height: 660 });
  await button(page).click();
  const stop = cards(page).getByRole('button', { name: '取消来源任务' });
  const confirm = page.getByRole('dialog', { name: '取消来源任务' });
  const posts: string[] = [];
  page.on('request', (req) => {
    if (resolveUrl.test(req.url())) posts.push(req.url());
  });
  await stop.click();
  await expect(confirm).toContainText(threadId);
  await expect(confirm.getByRole('button', { name: '关闭' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirm).toHaveCount(0);
  await expect(stop).toBeFocused();
  await stop.click();
  await confirm.getByRole('button', { name: '保留任务' }).click();
  await expect(stop).toBeFocused();
  expect(posts).toHaveLength(0);
  await stop.click();
  const posted = page.waitForRequest(resolveUrl);
  await confirm.getByRole('button', { name: '取消来源任务' }).click();
  expect((await posted).postDataJSON().resolution).toEqual({ decision: 'cancel' });
  await expect(cards(page)).toHaveCount(0);
  await expect(panel(page)).toBeVisible();
  expect(posts).toHaveLength(1);
});

test('retiring the original approval follows its focus only while the user stays on the card', async ({
  page,
  request,
}) => {
  const composer = page.locator('.composer-box textarea');
  for (const focus of ['composer', 'outside', 'card']) {
    const { threadId } = await start(request, '构建检查', '[human-command]');
    await expect(button(page)).toHaveText('1');
    const action = (await readThread(request, threadId)).actions[0]!;
    await button(page).press('Enter');
    await cards(page).locator('.approval-source').press('Enter');
    const card = page.locator(`.pending-actions [data-attention-id="${action.actionId}"]`);
    await expect(card).toBeFocused();
    if (focus === 'composer') await composer.fill('等待审批时继续编辑');
    if (focus === 'outside') await card.blur();
    // Another client handled the request while this tab was reading it.
    await submit(request, `/api/actions/${action.actionId}/resolve`, {
      resolution: { decision: 'decline' },
    });
    await expect(card).toHaveCount(0);
    if (focus === 'composer') await expect(composer).toBeFocused();
    else await expect(page.locator(focus === 'card' ? '.topbar' : 'body')).toBeFocused();
  }
});

test('a slow decision keeps focus on its card until the reader moves away', async ({
  page,
  request,
}) => {
  await start(request, '构建检查', '[human-command]');
  await expect(button(page)).toHaveText('1');
  await button(page).press('Enter');
  await cards(page).locator('.approval-source').press('Enter');
  const card = page.locator('.pending-actions .action-card');
  await expect(card).toBeFocused();
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(resolveUrl, async (route) => {
    await hold;
    await route.continue();
  });
  const decline = card.locator('[data-decision="decline"]');
  try {
    await decline.press('Enter');
    await expect(decline).toBeDisabled();
    await expect(card).toBeFocused();
    await button(page).focus();
  } finally {
    release();
  }
  await expect(card).toHaveCount(0);
  await expect(button(page)).toBeFocused();
});
