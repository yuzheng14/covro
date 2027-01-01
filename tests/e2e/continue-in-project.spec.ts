import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Operation, ServerMessage, ThreadView } from '../../src/shared/types';
import { confirmCompatibility, controlRuntime, openNavigationDrawer, testOrigin } from './helpers';

const form = (page: Page) => page.locator('.continue-dialog');
const submit = (page: Page) => form(page).locator('button[type=submit]');
const input = (page: Page) => page.getByRole('textbox', { name: '任务内容', exact: true });
const selected = (page: Page) => page.locator('.thread-selected');
const selectedRow = (page: Page) => page.locator('.thread-row').filter({ has: selected(page) });
const read = async (page: Page, id: string) =>
  (await (await page.request.get('/api/threads/' + id)).json()) as ThreadView;
const shot = async (page: Page, name: string) => {
  await page.mouse.move(0, 0);
  await page.screenshot({ path: test.info().outputPath(name + '.png'), animations: 'disabled' });
};
async function send(page: Page, text: string) {
  const count = await page.locator('.turn').count();
  await input(page).fill(text);
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn')).toHaveCount(count + 1);
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
}
async function start(page: Page, unassigned = false) {
  await page.goto('/');
  await confirmCompatibility(page);
  if (unassigned)
    await page.getByRole('button', { name: '新建会话（无需项目）', exact: true }).click();
  await send(page, '整理项目讨论');
  await expect(page.locator('.thread-title-trigger')).toContainText('Codex 配置继承与运行设置');
  await input(page).fill('保留这段草稿');
  return (await selected(page).getAttribute('data-thread-id'))!;
}
async function open(page: Page) {
  const row = selectedRow(page);
  const trigger = row.locator('.thread-details-trigger');
  await trigger.press('Enter');
  await page.getByRole('menuitem', { name: '在其他项目继续' }).press('Enter');
  await expect(form(page)).toBeVisible();
  await expect(submit(page)).toBeDisabled();
  await expect(form(page).locator('input[value="fixture-unavailable"]')).toBeDisabled();
  return trigger;
}
const routePattern = '**/api/threads/*/continue-in-project';
test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

test('adds a project from Unassigned, confirms a new session and returns to the draft', async ({
  page,
}) => {
  const id = await start(page, true);
  const source = await read(page, id);
  expect(source.projectId).toBeNull();
  const writes: unknown[] = [];
  await page.route(routePattern, (route) => {
    writes.push(route.request().postDataJSON());
    return route.continue();
  });
  const trigger = await open(page);
  await expect(form(page).getByRole('radio').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await open(page);
  await expect(form(page)).toContainText('原会话和文件留在原处');
  await expect(form(page)).toContainText('指令、附件内容和链接');
  const path = await mkdtemp(join(tmpdir(), 'discussion-'));
  try {
    await form(page).getByRole('button', { name: '添加项目' }).click();
    const add = page.getByRole('dialog', { name: '添加服务器项目' });
    await add.getByRole('textbox', { name: '服务器目录', exact: true }).fill(path);
    await add.getByRole('textbox', { name: '项目名称（可选）' }).fill('讨论方案');
    await add.getByRole('button', { name: '添加项目', exact: true }).click();
    const target = form(page).getByRole('radio', { name: /讨论方案/ });
    await expect(target).toBeChecked();
    await expect(form(page).locator('label:has(input:checked)')).toBeInViewport({ ratio: 0.99 });
    const dest = await target.getAttribute('value');
    expect(writes).toHaveLength(0);
    await shot(page, 'registered');
    await submit(page).press('Enter');
    await expect(page.locator('.breadcrumb')).toContainText('讨论方案');
    await expect(page.getByRole('button', { name: '返回原会话', exact: true })).toBeVisible();
    await expect(input(page)).toHaveValue('');
    const copy = (await selected(page).getAttribute('data-thread-id'))!;
    expect(copy).not.toBe(id);
    expect(writes).toEqual([{ clientOperationId: expect.any(String), targetProjectId: dest }]);
    expect(await read(page, copy)).toMatchObject({
      cwd: await realpath(path),
      title: source.title,
      forkedFromId: id,
      projectId: dest,
    });
    await send(page, '只在新项目继续');
    await shot(page, 'continued');
    await page.getByRole('button', { name: '返回原会话', exact: true }).click();
    await expect(input(page)).toHaveValue('保留这段草稿');
    await expect(page.locator('.turn')).toHaveCount(1);
    expect((await read(page, id)).projectId).toBeNull();
    await page.locator(`[data-thread-id="${copy}"]`).click();
    await expect(page.locator('.turn')).toHaveCount(2);
    await page.reload();
    await expect(page.locator('.turn')).toHaveCount(2);
    await expect(page.locator('.breadcrumb')).toContainText('讨论方案');
    expect(writes).toHaveLength(1);
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});

test('rejects a stale destination and keeps the current conversation and draft', async ({
  page,
  request,
}) => {
  const id = await start(page);
  await open(page);
  await expect(form(page).locator('input[value=fixture]')).toHaveCount(0);
  await page.keyboard.press('Space');
  await expect(submit(page)).toBeEnabled();
  await page.route(routePattern, (route) =>
    route.fulfill({
      status: 409,
      json: { error: { code: 'PROJECT_UNAVAILABLE', message: 'unavailable' } },
    }),
  );
  await submit(page).click();
  await expect(form(page).getByRole('alert')).toBeVisible();
  await shot(page, 'rejected');
  expect(
    (
      await request.post('/api/projects/fixture-other/remove', {
        headers: { origin: testOrigin },
        data: {},
      })
    ).ok(),
  ).toBe(true);
  await expect(form(page).locator('input[value=fixture-other]')).toHaveCount(0);
  await expect(submit(page)).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(input(page)).toHaveValue('保留这段草稿');
  await expect(selected(page)).toHaveAttribute('data-thread-id', id);
});

test('lost HTTP and live receipts recover in the target project without another POST', async ({
  page,
}) => {
  let posts = 0;
  let withheldId: string | undefined;
  await page.routeWebSocket('**/ws?overview=1', (socket) => {
    const server = socket.connectToServer();
    server.onMessage((raw) => {
      const event = JSON.parse(raw.toString()) as ServerMessage;
      if (
        event.type === 'event' &&
        event.kind === 'operation' &&
        (event.payload as Operation).kind === 'thread.continue'
      )
        return;
      socket.send(raw);
    });
  });
  const source = await start(page);
  await page.route('**/api/operations/*', (route) =>
    withheldId && route.request().url().endsWith(withheldId)
      ? route.fulfill({
          status: 503,
          json: { error: { code: 'UNAVAILABLE', message: 'unavailable' } },
        })
      : route.continue(),
  );
  await page.route(routePattern, async (route) => {
    posts++;
    withheldId = route.request().postDataJSON().clientOperationId;
    await route.fetch();
    await route.abort('failed');
  });
  await open(page);
  await page.keyboard.press('Space');
  await submit(page).click();
  await expect(form(page).getByRole('alert')).toContainText('勿重复提交');
  await expect(submit(page)).toHaveCount(0);
  await shot(page, 'lost');
  await page.keyboard.press('Escape');
  await selectedRow(page).locator('.thread-details-trigger').click();
  await expect(page.locator('.thread-continue')).toBeDisabled();
  await expect(selected(page)).toHaveAttribute('data-thread-id', source);
  await page.locator('.diagnostics-trigger').click();
  await expect(page.getByRole('article', { name: /在其他项目继续/ })).toContainText(
    '测试项目 → 另一个项目',
  );
  await shot(page, 'diagnostics');
  withheldId = undefined;
  await page.reload();
  await expect(page.locator('.breadcrumb')).toContainText('另一个项目');
  await expect(page.locator('.turn')).toHaveCount(1);
  expect(
    (await read(page, (await selected(page).getAttribute('data-thread-id'))!)).forkedFromId,
  ).toBe(source);
  expect(posts).toBe(1);
});

test.describe('touch', () => {
  test.use({ hasTouch: true });
  for (const [width, lang, theme, label] of [
    [320, 'ja', 'light', '別のプロジェクトで続ける'],
    [320, 'ko', 'dark', '다른 프로젝트에서 계속'],
    [390, 'en', 'dark', 'Continue in another project'],
    [390, 'zh-Hans', 'light', '在其他项目继续'],
  ] as const) {
    test(`${lang} selects the target by touch at ${width}px`, async ({ page }) => {
      const id = await start(page);
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: theme });
      await page.evaluate((lang) => localStorage.setItem('covro.locale', lang), lang);
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await openNavigationDrawer(page);
      await selectedRow(page).locator('.thread-details-trigger').tap();
      const trigger = page.getByRole('menuitem', { name: label });
      expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await shot(page, `menu-${width}-${lang}`);
      await trigger.tap();
      await expect(form(page)).toHaveAccessibleName(label);
      await expect(submit(page)).toBeDisabled();
      await form(page)
        .getByRole('radio', { name: /另一个项目/ })
        .tap();
      expect(
        await form(page).evaluate(
          (d) => d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().right <= innerWidth,
        ),
      ).toBe(true);
      await shot(page, `confirm-${width}-${lang}`);
      await submit(page).tap();
      await expect(page.locator('.sidebar')).not.toBeInViewport();
      await expect(page.locator('.breadcrumb')).toContainText('另一个项目');
      await expect(page.locator('.turn')).toHaveCount(1);
      await expect(selected(page)).not.toHaveAttribute('data-thread-id', id);
      if (lang === 'zh-Hans') await shot(page, 'mobile-result');
    });
  }
});

test('a delayed result cannot replace a newer selection or be submitted twice', async ({
  page,
}) => {
  await start(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let posts = 0;
  await page.route(routePattern, async (route) => {
    posts++;
    await gate;
    await route.continue();
  });
  await open(page);
  await page.keyboard.press('Space');
  await submit(page).press('Enter');
  await expect(submit(page)).toBeDisabled();
  await shot(page, 'pending');
  await page.keyboard.press('Escape');
  await selectedRow(page).locator('.thread-details-trigger').click();
  await expect(page.locator('.thread-continue')).toBeDisabled();
  await expect(page.locator('.thread-continue')).toHaveAttribute('aria-busy', 'true');
  await expect(page.getByRole('menuitem', { name: 'Fork 会话' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '新建会话（无需项目）', exact: true }).click();
  await input(page).fill('新位置的输入');
  release();
  await expect(page.locator('[data-project-id=fixture-other] .thread-link')).toHaveCount(1);
  await expect(page.locator('.breadcrumb')).toContainText('未关联项目');
  await expect(input(page)).toHaveValue('新位置的输入');
  expect(posts).toBe(1);
});

test('search never submits a hidden destination and Escape returns to the source', async ({
  page,
}) => {
  await start(page);
  const trigger = await open(page);
  const search = form(page).getByRole('searchbox');
  await page.keyboard.press('Space');
  await expect(submit(page)).toBeEnabled();
  await search.fill('no-such-available-project');
  await expect(form(page).getByRole('status')).toHaveText('没有匹配的项目');
  await expect(submit(page)).toBeDisabled();
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await search.fill('另一个项目');
  await search.press('Enter');
  await expect(form(page).getByRole('radio', { name: /另一个项目/ })).toBeFocused();
  await expect(submit(page)).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(input(page)).toHaveValue('保留这段草稿');
});
