import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { ThreadView } from '../../src/shared/types';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  expectThreadReady,
  testOrigin,
} from './helpers';

const panel = (page: Page) => page.locator('.approval-list');
const button = (page: Page) => page.locator('.approvals-trigger');
const selected = (page: Page) =>
  page.evaluate(() => localStorage.getItem('codex-web.selected:fixture')!);
async function post(request: APIRequestContext, thread: string, path: string, body: object) {
  const response = await request.post('/api/threads/' + thread + '/' + path, {
    headers: { Origin: testOrigin },
    data: { clientOperationId: randomUUID(), ...body },
  });
  expect(response.ok()).toBe(true);
  return (await response.json()).result;
}
async function read(request: APIRequestContext, id: string): Promise<ThreadView> {
  return (await request.get('/api/threads/' + id)).json();
}
async function open(page: Page) {
  await button(page).click();
  await expect(page.locator('.approval-filters [aria-pressed]')).toHaveCount(2);
}
async function shot(page: Page, name: string) {
  await expect
    .poll(() =>
      page
        .locator('.approvals-dialog, .approval-list')
        .evaluateAll((nodes) => nodes.every((n) => n.scrollWidth <= n.clientWidth + 1)),
    )
    .toBe(true);
  await page.screenshot({ path: test.info().outputPath(name + '.png'), animations: 'disabled' });
}
async function delegate(page: Page, request: APIRequestContext, prompt: string) {
  const source = await selected(page);
  await post(request, source, 'rename', { name: '发布协调' });
  const active = await post(request, source, 'turns', {
    text: '安排分阶段检查 [async-questions-running] [title-fail]',
  });
  const { delegatedThreadId: target } = await controlRuntime(request, {
    delegate: { threadId: source, prompt: prompt + ' [title-fail]' },
  });
  if (!target) throw new Error('Missing fixture receipt');
  await post(request, target, 'rename', { name: '本地验证' });
  await post(request, source, 'interrupt', { expectedTurnId: active.turnId });
  await expect
    .poll(async () => (await read(request, source)).turns.at(-1)?.status)
    .toBe('interrupted');
  return { source, target };
}

test.beforeEach(async ({ page, request }) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await expectThreadReady(page);
});

test('answers a paused phase from the parent, preserving the parent draft, focus and reading position', async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 1360, height: 980 });
  const { source, target } = await delegate(page, request, '[async-questions-phase]');
  await post(request, source, 'turns', { text: '等待本地验证 [sticky-prompt] [title-fail]' });
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  const draft = page.getByRole('textbox', { name: '任务内容', exact: true });
  await draft.fill('检查完成后整理报告');
  const scroll = page.locator('.conversation-scroll');
  await scroll.evaluate((el) => {
    el.scrollTop = 320;
  });
  await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(320);
  await expect(button(page)).toHaveAccessibleName('待处理（全部项目 1）');
  await expect(button(page).locator('.lucide-inbox')).toBeVisible();
  await shot(page, 'desktop-inbox');
  await open(page);
  await expect(page.getByRole('dialog', { name: '待处理', exact: true })).toBeVisible();
  await expect(panel(page)).toContainText('继续第二阶段');
  await expect(panel(page).getByRole('button', { name: '发送回答' })).toBeDisabled();
  await panel(page).getByRole('radio', { name: '继续本地验证' }).check();
  await shot(page, 'desktop-phase');
  await panel(page).getByRole('button', { name: '发送回答' }).click();
  await expect(panel(page)).toContainText('已提交到原会话');
  await expect(panel(page).locator('.async-question-card')).toHaveCount(0);
  await shot(page, 'desktop-submitted');
  await page.keyboard.press('Escape');
  await expect(button(page)).toBeFocused();
  await expect(button(page)).toHaveText('0');
  expect(await selected(page)).toBe(source);
  await expect(draft).toHaveValue('检查完成后整理报告');
  expect(await scroll.evaluate((el) => el.scrollTop)).toBe(320);
  const history = await read(request, target);
  expect(history.turns).toHaveLength(2);
  expect(
    history.turns[1]?.items.find((item) => item.questionReplies)?.questionReplies,
  ).toMatchObject([{ answer: '继续本地验证' }]);
});

test('answers the blocking request and reconciles a dropped HTTP receipt without sending again', async ({
  page,
  request,
}) => {
  const { target } = await delegate(page, request, '[questions-choice]');
  await expect(button(page)).toHaveText('1');
  let posts = 0;
  await page.route('**/delegations*', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts++;
    await route.fetch();
    await route.abort();
  });
  await open(page);
  const filters = page.locator('.approval-filters [aria-pressed]');
  await expect(filters.first()).toContainText('当前项目1');
  await filters.last().click();
  await expect(filters.last()).toContainText('全部项目1');
  await expect(button(page)).toHaveText('1');
  await expect(panel(page).locator('.approval-entry')).toHaveCount(1);
  await panel(page).getByText('拒绝', { exact: true }).click();
  await shot(page, 'desktop-question');
  await panel(page).getByRole('button', { name: '发送回答' }).click();
  await expect(panel(page)).toContainText('已提交到原会话');
  expect(posts).toBe(1);
  expect((await read(request, target)).actions[0]?.questionAnswers).toEqual({
    confirmation: ['拒绝'],
  });
});

test('allows a human-only command once and rejects the stale view in another tab', async ({
  page,
  context,
  request,
}) => {
  const { target } = await delegate(page, request, '[human-command]');
  await open(page);
  const second = await context.newPage();
  await second.goto('/');
  await expect(second.locator('main h1')).toContainText('发布协调');
  await open(second);
  const allow = (tab: Page) => panel(tab).getByRole('button', { name: '允许本次', exact: true });
  await expect(allow(second)).toBeEnabled();
  await expect(panel(page)).not.toContainText('本会话允许');
  await expect(panel(page).locator('.action-card')).toHaveCount(1);
  await page.locator('.approval-filters [aria-pressed]').last().click();
  await expect(page.locator('.approval-filters [aria-pressed]').last()).toContainText('全部项目1');
  await expect(panel(page).locator('.action-card')).toHaveCount(1);
  await shot(page, 'desktop-allow');
  // Miss the live invalidation in the other tab. The gateway must still reject
  // its original form even though the normal live list drops it immediately.
  const stale = await request.get('/api/approvals?scope=fixture&view=current');
  await second.route('**/api/approvals?*view=current', (route) =>
    route.fulfill({ response: stale }),
  );
  await allow(page).click();
  await expect(panel(page)).toContainText('已提交到原会话');
  const rejected = second.waitForResponse(
    (response) => response.url().endsWith('/delegations') && response.request().method() === 'POST',
  );
  await allow(second).click();
  expect((await rejected).status()).toBe(409);
  await second.unroute('**/api/approvals?*view=current');
  await expect(panel(second)).toContainText('该请求已处理或失效');
  await expect(allow(second)).toHaveCount(0);
  await expect
    .poll(async () => (await read(request, target)).turns.at(-1)?.status)
    .toBe('completed');
  await second.close();
});

test('declines the original command on a phone', async ({ page, request }) => {
  const { target } = await delegate(page, request, '[human-command]');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(page);
  await expect(panel(page)).toContainText('printf');
  await shot(page, 'phone-command');
  await panel(page).getByRole('button', { name: '拒绝', exact: true }).click();
  await expect(panel(page)).toContainText('已提交到原会话');
  await expect(panel(page).locator('.action-card')).toHaveCount(0);
  await shot(page, 'phone-declined');
  await expect
    .poll(async () => (await read(request, target)).turns.at(-1)?.status)
    .toBe('interrupted');
});

test('authorizes the exact native denial once and keeps execution stopped', async ({
  page,
  request,
}) => {
  const { target } = await delegate(page, request, '[auto-review-denied]');
  await expect
    .poll(async () => (await read(request, target)).turns.at(-1)?.status)
    .toBe('interrupted');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button(page)).toHaveText('1');
  await open(page);
  await expect(panel(page)).toContainText('review-attachments');
  await shot(page, 'phone-retry');
  await panel(page).getByRole('button', { name: '授权重试一次' }).click();
  await expect(panel(page)).toContainText('已授权单次重试，未启动操作');
  await expect(panel(page).locator('.guardian-denial')).toHaveCount(0);
  expect((await read(request, target)).turns).toHaveLength(1);
  expect(
    (await read(request, target)).turns[0]?.items.some((i) => i.autoReview?.status === 'denied'),
  ).toBe(true);
});

test('keeps a source link when the request cannot be verified', async ({ page, request }) => {
  const { target } = await delegate(page, request, '[elicitation-malformed]');
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await expect(panel(page)).toContainText('无法核实');
  await expect(panel(page).locator('.action-card')).toHaveCount(0);
  await shot(page, 'phone-unverified');
  await panel(page).locator('.approval-source').click();
  await expect.poll(() => selected(page)).toBe(target);
});

test('rechecks instead of replaying a missing receipt after a reload and reconnect', async ({
  page,
  context,
  request,
}) => {
  const { target, source } = await delegate(page, request, '[human-command]');
  const turn = (await read(request, target)).turns.at(-1)!;
  let posts = 0;
  await page.route('**/delegations*', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    posts++;
    await route.abort();
  });
  await open(page);
  const accept = panel(page).getByRole('button', { name: '允许本次', exact: true });
  await accept.click();
  await expect(panel(page)).toContainText('提交结果待核对');
  await expect(accept).toBeDisabled();
  const saved = await page.evaluate(
    (id) => sessionStorage.getItem('covro.delegation.' + id),
    source,
  );
  expect(saved).toContain('action.resolve');
  expect(saved).not.toMatch(/printf|accept|decision|resolution/);
  await page.reload();
  await expect(page.locator('main h1')).toContainText('发布协调');
  await open(page);
  await expect(accept).toBeDisabled();
  await context.setOffline(true);
  await expect(page.locator('.approvals-dialog')).toContainText('连接中断');
  await expect(accept).toHaveCount(0);
  await post(request, target, 'interrupt', { expectedTurnId: turn.id });
  await context.setOffline(false);
  await expect(panel(page).locator('.approval-source')).toBeVisible();
  await expect(accept).toHaveCount(0);
  expect(posts).toBe(1);
});

test('keeps the delegated question readable in all interface languages on mobile', async ({
  page,
  request,
}) => {
  await delegate(page, request, '[async-questions-phase]');
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [locale, label] of [
    ['zh-Hans', '全部项目'],
    ['en', 'All projects'],
    ['ja', 'すべてのプロジェクト'],
    ['ko', '모든 프로젝트'],
  ] as const) {
    await page.evaluate((value) => localStorage.setItem('covro.locale', value), locale);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page.locator('main h1')).toContainText('发布协调');
    await open(page);
    await expect(page.locator('.approval-filters [aria-pressed]').last()).toContainText(
      label + '1',
    );
    await expect(panel(page)).toContainText('继续第二阶段');
    await expect(panel(page)).not.toContainText('approvals:');
    await shot(page, 'phone-phase-' + locale);
  }
});

test('shows a single selected request and switches between same-name delegates', async ({
  page,
  request,
}) => {
  const first = await delegate(page, request, '[async-questions-phase]');
  const second = await delegate(page, request, '[human-command]');
  await expect(button(page)).toHaveText('2');
  await open(page);
  const filters = page.locator('.approval-filters [aria-pressed]');
  await expect(filters.first()).toContainText('当前项目2');
  await expect(panel(page).locator('.approval-entry')).toHaveCount(2);
  await expect(panel(page).locator('.delegation-select')).toContainText(first.target.slice(-8));
  await expect(panel(page)).toContainText('printf');
  await panel(page).locator('.delegation-select').click();
  await expect(panel(page)).toContainText('继续第二阶段');
  await expect(panel(page)).not.toContainText('printf');
  await expect(panel(page).locator('.delegation-select')).toContainText(second.target.slice(-8));
  await shot(page, 'desktop-multiple');
});

test('shows extra requests only in the owning project or all projects', async ({
  page,
  request,
}) => {
  await delegate(page, request, '[async-questions-phase]');
  await page.route('**/delegations*', async (route) => {
    const response = await route.fetch();
    const inbox = await response.json();
    inbox.sessions[0].projectId = inbox.selected.projectId = 'fixture-other';
    await route.fulfill({ json: inbox });
  });
  await open(page);
  const filters = page.locator('.approval-filters [aria-pressed]');
  await expect(filters.last()).toContainText('全部项目1');
  await expect(filters.first()).toContainText('当前项目0');
  await expect(panel(page)).not.toContainText('继续第二阶段');
  await filters.last().click();
  await expect(panel(page)).toContainText('另一个项目');
  await expect(panel(page)).toContainText('继续第二阶段');
  await filters.first().click();
  await expect(panel(page)).not.toContainText('继续第二阶段');
});
