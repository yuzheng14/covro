import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  openNavigationDrawer,
  openSidebarSettings,
  saveConversationHistory,
  testOrigin,
} from './helpers';

const drawer = (page: Page) => page.locator('#workspace-navigation');
const drawerTrigger = (page: Page) => page.locator('.topbar .mobile-only');
const navigation = (page: Page) => page.locator('.navigation-actions');
const more = (page: Page) => page.locator('.topbar-more');
const toolbar = (page: Page) => page.locator('.topbar-tools[popover]');
const diagnostics = (page: Page) => page.getByRole('region', { name: '状态诊断详情' });
const draft = (page: Page) => page.getByRole('textbox', { name: '任务内容', exact: true });

test.beforeEach(async ({ page, request }) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
});

test('desktop rail stays reachable when projects collapse and the drawer restores focus', async ({
  page,
}) => {
  const toggle = page.locator('.navigation-toggle');
  await draft(page).fill('Draft retained while navigating');
  await toggle.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.sidebar')).not.toBeVisible();
  await expect(navigation(page).getByRole('button', { name: '后台任务' })).toBeVisible();
  await expect(page.locator('.navigation-update')).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(drawer(page)).toHaveAttribute('inert', '');
  await drawerTrigger(page).press('Enter');
  await expect(drawer(page)).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('.sidebar-close')).toBeFocused();
  await expect(page.locator('main')).toHaveAttribute('inert', '');
  await page.keyboard.press('Escape');
  await expect(drawerTrigger(page)).toBeFocused();

  await openNavigationDrawer(page);
  const task = navigation(page).getByRole('button', { name: '后台任务', exact: true });
  await task.press('Enter');
  await expect(page.getByRole('dialog', { name: '后台任务', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(task).toBeFocused();
  await expect(drawer(page)).toHaveAttribute('data-open', 'true');
  await page.keyboard.press('Escape');
  await expect(drawerTrigger(page)).toBeFocused();

  await openNavigationDrawer(page);
  await page.getByRole('button', { name: '打开 Shell 面板', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Shell 面板', exact: true })).toBeVisible();
  await expect(page.locator('.shell-header')).toBeFocused();
  await expect(drawer(page)).toHaveAttribute('data-open', 'false');
  await page.getByRole('button', { name: '关闭 Shell 面板', exact: true }).click();
  await expect(drawerTrigger(page)).toBeFocused();
  await expect(draft(page)).toHaveValue('Draft retained while navigating');

  await openNavigationDrawer(page);
  await page.locator('.diagnostics-trigger').click();
  await expect(diagnostics(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(diagnostics(page)).not.toBeVisible();
  await expect(drawerTrigger(page)).toBeFocused();

  await openNavigationDrawer(page);
  await page.setViewportSize({ width: 761, height: 844 });
  await expect(drawer(page)).toHaveAttribute('data-open', 'false');
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.press('Enter');
  await expect(page.locator('.sidebar')).toBeVisible();
  await expect(draft(page)).toHaveValue('Draft retained while navigating');
});

test('the mobile drawer follows app and system appearance without losing keyboard focus', async ({
  page,
  context,
}) => {
  const peer = await context.newPage();
  await peer.goto('/');
  const settings = await openSidebarSettings(peer);
  const appearance = settings.getByRole('radiogroup', { name: '外观', exact: true });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 390, height: 844 });
  await openNavigationDrawer(page);
  const task = navigation(page).getByRole('button', { name: '后台任务', exact: true });
  await task.focus();
  const light = await drawer(page).evaluate((element) => getComputedStyle(element).backgroundColor);
  await appearance.getByRole('radio', { name: '暗色', exact: true }).check();
  await expect(task).toBeFocused();
  await expect(drawer(page)).not.toHaveCSS('background-color', light);
  await page.emulateMedia({ colorScheme: 'dark' });
  await appearance.getByRole('radio', { name: '浅色', exact: true }).check();
  await expect(drawer(page)).toHaveCSS('background-color', light);
  await appearance.getByRole('radio', { name: '跟随系统', exact: true }).check();
  await expect(drawer(page)).not.toHaveCSS('background-color', light);
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(drawer(page)).toHaveCSS('background-color', light);
  await page.keyboard.press('Escape');
  await expect(drawerTrigger(page)).toBeFocused();
});

test('session tools fit continuous middle widths with long titles in all four languages', async ({
  page,
}) => {
  await saveConversationHistory(page);
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const title = 'Accessibility and internationalization review for the workspace activity feed';
  const rename = await page.request.post(`/api/threads/${id}/rename`, {
    headers: { Origin: testOrigin },
    data: { clientOperationId: randomUUID(), name: title },
  });
  expect(rename.ok()).toBe(true);

  const header = page.locator('.topbar');
  const widths = [320, 390, 760, 761, 762, 780, 816, 852, 888, 924, 960, 964, 965, 966, 1040];
  for (const locale of ['en', 'ja', 'ko', 'zh-Hans']) {
    await page.evaluate((locale) => localStorage.setItem('covro.locale', locale), locale);
    await page.reload();
    await expect(header.locator('h1')).toHaveText(title);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      await expect
        .poll(() =>
          header.evaluate((element) => {
            const bounds = element.getBoundingClientRect();
            const title = element.querySelector('.topbar-title')!.getBoundingClientRect();
            const status = element.querySelector('.topbar-status')!.getBoundingClientRect();
            return (
              title.right <= status.left &&
              status.right <= bounds.right &&
              element.scrollWidth === element.clientWidth &&
              document.documentElement.scrollWidth === innerWidth &&
              title.top < status.bottom &&
              status.top < title.bottom
            );
          }),
        )
        .toBe(true);
    }
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  const preview = header.getByRole('button', { name: '开发预览', exact: true });
  await preview.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(more(page)).toBeFocused();
  const height = (await header.boundingBox())!.height;
  await more(page).press('Enter');
  await page.keyboard.press('Tab');
  await expect(preview).toBeFocused();
  await expect((await header.boundingBox())!.height).toBe(height);
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(preview).toBeFocused();
  await expect(toolbar(page)).not.toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  const titleControl = header.getByRole('button', { name: '重命名会话' });
  await titleControl.click();
  await expect(header.getByRole('textbox', { name: '会话名称' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(titleControl).toBeFocused();
});

test('pending approvals and unresolved operations stay visible through disconnect', async ({
  page,
  request,
  context,
}) => {
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const response = await request.post(`/api/threads/${id}/turns`, {
    headers: { Origin: testOrigin },
    data: { clientOperationId: randomUUID(), text: '[approval] Check the release' },
  });
  expect(response.ok()).toBe(true);
  await expect(page.locator('.action-card')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 650 });
  await expect(page.locator('.topbar-attention .status-waitingApproval')).toBeVisible();
  await page.evaluate((id) => {
    const records = Array.from({ length: 12 }, () => ({
      clientOperationId: crypto.randomUUID(),
      kind: 'steer',
      target: id,
      createdAt: Date.now(),
    }));
    localStorage.setItem('codex-web.operations.v1', JSON.stringify(records));
  }, id);
  await page.reload();
  await expect(drawerTrigger(page).locator('.navigation-signal')).toBeVisible();
  await expect(page.locator('.topbar-attention .status-waitingApproval')).toBeVisible();
  await context.setOffline(true);
  await expect(page.locator('.connection-banner')).toBeVisible();
  await expect(page.locator('.topbar-attention .status-waitingApproval')).toBeVisible();
  await openNavigationDrawer(page);
  const alert = page.getByRole('button', { name: /^状态诊断（1[2-9]）$/ });
  await expect(alert).toBeVisible();
  await alert.click();
  await expect(diagnostics(page)).toBeFocused();
  expect(await diagnostics(page).locator('.operation-card').count()).toBeGreaterThanOrEqual(12);
  const { x, y, width, height } = (await diagnostics(page).boundingBox())!;
  expect(x).toBeGreaterThanOrEqual(0);
  expect(x + width).toBeLessThanOrEqual(320);
  expect(y + height).toBeLessThanOrEqual(650);
  await page.keyboard.press('Escape');
  await expect(drawerTrigger(page)).toBeFocused();
  await context.setOffline(false);
  await expect(page.locator('.connection-banner')).not.toBeVisible();
});

test.describe('touch viewports', () => {
  test.use({ hasTouch: true, isMobile: true });

  test('keeps the drawer and conversation tools usable in phone landscape', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(more(page)).toBeVisible();
    await drawerTrigger(page).tap();
    await expect(drawer(page)).toHaveAttribute('data-open', 'true');
    await expect(navigation(page)).toBeVisible();
    await page.locator('.sidebar-close').tap();
    await expect(drawer(page)).toHaveAttribute('data-open', 'false');
    await more(page).tap();
    await expect(toolbar(page)).toBeVisible();
    const box = (await toolbar(page).boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(390);
  });
});

test('the header keeps global approvals, directory and copy feedback reachable at all widths', async ({
  page,
}) => {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const header = page.locator('.topbar');
  const approvals = header.locator('.approvals-trigger');
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  for (const width of [1440, 761, 760, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(approvals).toBeInViewport();
    await expect(approvals).toHaveAccessibleName('待审批（全部项目 0）');
    await expect(more(page)).toBeInViewport();
    await more(page).press('Enter');
    const directory = toolbar(page).locator('.workspace-directory');
    await directory.locator('summary').press('Enter');
    await expect(directory.locator('code')).toContainText('codex-web-e2e-');
    await directory.locator('summary').press('Enter');
    await expect(toolbar(page).locator('.thread-id-value code')).toHaveText(id!);
    const copy = toolbar(page).getByRole('button', { name: '复制 Thread ID' });
    await copy.press('Enter');
    await expect(toolbar(page).locator('.thread-id-copied')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(id);
    expect(await toolbar(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(more(page)).toBeFocused();
  }
});
