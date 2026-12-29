import { expect, test, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import {
  confirmCompatibility,
  controlRuntime,
  openNavigationDrawer,
  projectGroup,
  testOrigin,
} from './helpers';

const link = (page: Page, id: string) => projectGroup(page).locator(`[data-thread-id="${id}"]`);
const actions = (page: Page, id: string) =>
  link(page, id).locator('..').locator('.thread-details-trigger');
const item = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true });
const pin = (page: Page, id: string) => link(page, id).getByRole('img', { name: '已置顶' });
const first = (page: Page) => projectGroup(page).locator('.thread-link').first();
const more = (page: Page) =>
  projectGroup(page).getByRole('button', { name: '加载更多会话', exact: true });

async function expectPinInGutter(page: Page, pinned: string, regular: string) {
  const start = (id: string) => link(page, id).locator('.thread-link-content').boundingBox();
  const title = await start(pinned);
  const icon = await pin(page, pinned).boundingBox();
  expect(title!.x).toBeCloseTo((await start(regular))!.x, 0);
  expect(icon!.x).toBeGreaterThan((await link(page, pinned).boundingBox())!.x);
  expect(icon!.x + icon!.width).toBeLessThan(title!.x);
}

test('pins an older page from the original menu and synchronizes a fresh phone without changing selection', async ({
  page,
  request,
  browser,
}, info) => {
  test.setTimeout(60_000);
  await controlRuntime(request, { reset: true, fixtureOptions: { threadPageSize: 1 } });
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/');
  await confirmCompatibility(page);
  await page.goto('about:blank');
  const submit = async (path: string, data: object = {}) => {
    const response = await request.post(path, {
      headers: { Origin: testOrigin },
      data: { clientOperationId: randomUUID(), ...data },
    });
    expect(response.ok()).toBe(true);
    const operation = await response.json();
    expect(operation.status).toBe('acknowledged');
    return operation.result as { threadId: string };
  };
  const tail = (await controlRuntime(request, { external: 'free' })).externalThreadId!;
  const old = (await controlRuntime(request, { external: 'free' })).externalThreadId!;
  const { threadId: current } = await submit('/api/projects/fixture/threads');
  await submit(`/api/threads/${current}/rename`, { name: '核对发布说明' });
  await submit(`/api/threads/${current}/turns`, { text: '核对变更清单' });
  await expect
    .poll(async () => {
      const history = await request.get(`/api/threads/${current}`);
      return (await history.json()).turns.at(-1)?.status;
    })
    .toBe('completed');
  await page.goto('/');
  await expect(first(page)).toHaveAttribute('data-thread-id', current);
  await expect(link(page, old)).toHaveCount(0);
  await link(page, current).click();
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  const draft = page.getByRole('textbox', { name: '任务内容', exact: true });
  await draft.fill('继续检查移动端');
  await more(page).click();
  await expect(link(page, old)).toBeVisible();
  await expect(link(page, tail)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('desktop-before.png'), animations: 'disabled' });
  await link(page, old).click({ button: 'right' });
  await expect(item(page, '置顶')).toBeEnabled();
  await page.screenshot({ path: info.outputPath('desktop-pin-menu.png'), animations: 'disabled' });
  await item(page, '置顶').click();
  await expect(pin(page, old)).toBeVisible();
  await expect(first(page)).toHaveAttribute('data-thread-id', old);
  await expectPinInGutter(page, old, current);
  await page.screenshot({ path: info.outputPath('desktop-gutter.png'), animations: 'disabled' });
  await expect(link(page, current)).toHaveAttribute('aria-current', 'page');
  await expect(draft).toHaveValue('继续检查移动端');
  const search = page.locator('#project-search');
  await search.fill('发布说明');
  await expect(link(page, old)).toHaveCount(0);
  await expect(link(page, current)).toBeVisible();
  await search.clear();

  const phone = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    await phone.goto(testOrigin);
    await openNavigationDrawer(phone);
    await expect(pin(phone, old)).toBeVisible();
    await expect(first(phone)).toHaveAttribute('data-thread-id', old);
    await expect(link(phone, tail)).toHaveCount(0);
    await more(phone).tap();
    await expect(projectGroup(phone).getByText('已加载全部会话', { exact: true })).toBeVisible();
    await expect(projectGroup(phone).locator('.thread-link')).toHaveCount(3);
    for (const id of [old, current, tail]) await expect(link(phone, id)).toHaveCount(1);
    await expectPinInGutter(phone, old, current);
    await phone.screenshot({ path: info.outputPath('phone-gutter.png'), animations: 'disabled' });
    await actions(phone, old).tap();
    await expect(item(phone, '取消置顶')).toBeVisible();
    await phone.screenshot({
      path: info.outputPath('phone-unpin-menu.png'),
      animations: 'disabled',
    });
    await item(phone, '取消置顶').tap();
    await expect(pin(page, old)).toHaveCount(0);
    await expect(first(page)).toHaveAttribute('data-thread-id', current);
    await actions(phone, old).tap();
    await item(phone, '置顶').tap();
    await expect(pin(page, old)).toBeVisible();
    await actions(page, current).press('Enter');
    await expect(item(page, '标记为未读')).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(item(page, '置顶')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(pin(phone, current)).toBeVisible();
    await expect(first(phone)).toHaveAttribute('data-thread-id', current);
    const name = '发布协调 · 桌面与手机会话列表检查';
    await submit(`/api/threads/${current}/rename`, { name });
    await expect(page.locator('.topbar h1')).toHaveText(name);
    await expect(link(phone, current)).toContainText(name);
    await expect(pin(phone, current)).toBeVisible();
    await expect(draft).toHaveValue('继续检查移动端');
    await actions(page, old).click();
    await item(page, '标记为未读').click();
    await expect(link(phone, old).locator('..').locator('.thread-status-dot')).toBeVisible();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: info.outputPath('desktop-pinned.png'), animations: 'disabled' });
    await phone.reload();
    await openNavigationDrawer(phone);
    await expect(pin(phone, old)).toBeVisible();
    await expect(pin(phone, current)).toBeVisible();
    await more(phone).tap();
    await expect(projectGroup(phone).getByText('已加载全部会话', { exact: true })).toBeVisible();
    await expect(projectGroup(phone).locator('.thread-link')).toHaveCount(3);
    await phone.screenshot({ path: info.outputPath('phone-pinned.png'), animations: 'disabled' });
    for (const [locale, label] of [
      ['en', 'Unpin'],
      ['ja', 'ピン留めを解除'],
      ['ko', '고정 해제'],
    ] as const) {
      await phone.setViewportSize({ width: 320, height: 680 });
      await phone.evaluate((language) => {
        localStorage.setItem('covro.locale', language);
        localStorage.setItem('covro.theme', 'dark');
      }, locale);
      await phone.reload();
      await openNavigationDrawer(phone);
      await actions(phone, current).tap();
      await expect(item(phone, label)).toBeInViewport();
      expect(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await phone.screenshot({
        path: info.outputPath('phone-320-' + locale + '.png'),
        animations: 'disabled',
      });
      await phone.keyboard.press('Escape');
    }
    await actions(page, current).press('Enter');
    await item(page, '取消置顶').press('Enter');
    await expect(first(phone)).toHaveAttribute('data-thread-id', old);
    await submit(`/api/threads/${old}/archive`, { archived: true });
    await expect(link(phone, old)).toHaveCount(0);
    await expect(link(page, old)).toHaveCount(0);
    await expect(draft).toHaveValue('继续检查移动端');
  } finally {
    await phone.close();
  }
});

test('pins unassigned sessions in their own group and syncs the phone menu without changing the selection', async ({
  page,
  request,
  browser,
}, info) => {
  await controlRuntime(request, { reset: true });
  await page.setViewportSize({ width: 1200, height: 820 });
  await page.goto('/');
  await confirmCompatibility(page);
  await page.evaluate(() => localStorage.setItem('covro.theme', 'dark'));
  await page.goto('about:blank');
  const save = async (name: string) => {
    const post = async (path: string, data: object = {}) => {
      const response = await request.post(path, {
        headers: { Origin: testOrigin },
        data: { clientOperationId: randomUUID(), ...data },
      });
      const operation = await response.json();
      expect(operation.status).toBe('acknowledged');
      return operation.result as { threadId: string };
    };
    const { threadId } = await post('/api/unassigned/threads');
    const path = '/api/threads/' + threadId;
    await post(path + '/rename', { name });
    await post(path + '/turns', { text: '整理本周计划' });
    await expect
      .poll(async () => (await (await request.get(path)).json()).turns.at(-1)?.status)
      .toBe('completed');
    return threadId;
  };
  const older = await save('日常协调');
  const current = await save('周末安排');
  const group = (target: Page) => projectGroup(target, '未关联项目');
  const row = (target: Page, id: string) => group(target).locator(`[data-thread-id="${id}"]`);
  const trigger = (target: Page) =>
    row(target, older).locator('..').locator('.thread-details-trigger');
  const icon = (target: Page) => row(target, older).getByRole('img', { name: '已置顶' });
  await page.goto('/');
  await expect(group(page).locator('.thread-link').first()).toHaveAttribute(
    'data-thread-id',
    current,
  );
  await row(page, current).click();
  await trigger(page).click();
  await expect(item(page, '复制 Thread ID')).toBeVisible();
  await page.screenshot({ path: info.outputPath('menu.png'), animations: 'disabled' });
  await item(page, '置顶').click();
  await expect(icon(page)).toBeVisible();
  await expect(row(page, current)).toHaveAttribute('aria-current', 'page');
  await expect(group(page).locator('.thread-link').first()).toHaveAttribute(
    'data-thread-id',
    older,
  );
  await page.screenshot({ path: info.outputPath('pinned.png'), animations: 'disabled' });
  const phone = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    await phone.goto(testOrigin);
    await openNavigationDrawer(phone);
    await expect(icon(phone)).toBeVisible();
    await trigger(phone).tap();
    await expect(item(phone, '取消置顶')).toBeInViewport();
    await phone.screenshot({ path: info.outputPath('unpin.png'), animations: 'disabled' });
    await item(phone, '取消置顶').tap();
    await expect(icon(page)).toHaveCount(0);
    await expect(group(page).locator('.thread-link').first()).toHaveAttribute(
      'data-thread-id',
      current,
    );
    await expect(row(page, current)).toHaveAttribute('aria-current', 'page');
  } finally {
    await phone.close();
  }
});
