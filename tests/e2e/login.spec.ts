import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { openSidebarSettings } from './helpers';
import { capture, loginField, password, signIn, test } from './login-fixture';

const mobile = { width: 390, height: 844 };

test('waits for authentication before loading workspace data, handles bad credentials and preserves the URL', async ({
  page,
  gateway,
}) => {
  const requests: string[] = [];
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    if (path.startsWith('/api/') && !path.startsWith('/api/auth/')) requests.push(path);
  });
  page.on('websocket', () => requests.push('socket'));
  const url = gateway.origin + '/?from=link#return';
  await page.goto(url);
  const field = loginField(page);
  await expect(field).toHaveAttribute('autocomplete', 'current-password');
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  await capture(page, 'login-desktop');
  await field.fill('incorrect');
  await field.press('Enter');
  await expect(page.getByRole('alert')).toContainText('密码不正确');
  expect(requests).toEqual([]);
  await page.getByRole('checkbox').check();
  await signIn(page);
  await expect(page).toHaveURL(url);
  expect(
    (await page.context().cookies()).some(
      (c) => c.httpOnly && c.expires > Date.now() / 1000 + 29 * 86400,
    ),
  ).toBe(true);
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(
    password,
  );
  await openSidebarSettings(page, 'service');
  await page.getByRole('button', { name: '网络与访问', exact: true }).click();
  const mode = page.getByRole('combobox', { name: '认证模式' });
  await expect(mode).toBeDisabled();
  await expect(mode).toContainText('密码');
  await capture(page, 'gateway-password');
  await page.getByRole('button', { name: '高级限制', exact: true }).click();
  await page.getByLabel('请求超时（毫秒）', { exact: true }).fill('18000');
  await page.getByRole('button', { name: '检查更改' }).click();
  await page.getByRole('button', { name: '确认保存' }).click();
  await expect(page.getByText('已保存，待重启生效', { exact: true })).toBeVisible();
  expect(JSON.parse(await readFile(gateway.configPath, 'utf8')).auth).toEqual({ mode: 'password' });
});

test('revokes one device, all other devices and this device, including other tabs', async ({
  browser,
  page,
  gateway,
}) => {
  const phone = await browser.newPage({
    locale: 'zh-CN',
    userAgent: 'iPhone Safari/604',
    viewport: mobile,
  });
  const laptop = await browser.newPage({ locale: 'zh-CN', userAgent: 'Windows Firefox/133' });
  try {
    for (const client of [page, phone, laptop]) {
      await client.goto(gateway.origin);
      await signIn(client);
    }
    const tab = await page.context().newPage();
    await tab.goto(gateway.origin);
    await expect(tab.locator('.app-shell')).toBeVisible();
    await page.bringToFront();
    const dialog = await openSidebarSettings(page, 'security');
    const rows = dialog.locator('.security-row');
    await expect(rows).toHaveCount(3);
    await capture(page, 'security-desktop');
    await rows.filter({ hasText: 'iPhone' }).getByRole('button', { name: '退出登录' }).click();
    await dialog.getByRole('button', { name: '确认退出' }).click();
    await expect(loginField(phone)).toBeVisible();
    await expect(phone.locator('.app-shell')).toHaveCount(0);
    await capture(phone, 'expired-mobile');
    await expect(rows).toHaveCount(2);
    await dialog.getByRole('button', { name: '退出其他所有设备' }).click();
    await dialog.getByRole('button', { name: '确认退出' }).click();
    await expect(loginField(laptop)).toBeVisible();
    await expect(rows).toHaveCount(1);
    await dialog.getByRole('button', { name: '退出本设备' }).click();
    await expect(loginField(page)).toBeVisible();
    await expect(loginField(tab)).toBeVisible();
  } finally {
    await phone.close();
    await laptop.close();
  }
});

test('changes a password on a narrow screen, rejects mismatches and signs out everywhere', async ({
  page,
  browser,
  gateway,
}) => {
  await page.setViewportSize(mobile);
  await page.goto(gateway.origin);
  await expect(loginField(page)).toBeVisible();
  await capture(page, 'login-mobile');
  await signIn(page);
  const desktop = await browser.newPage({ locale: 'zh-CN', userAgent: 'Windows Firefox/133' });
  try {
    await desktop.goto(gateway.origin);
    await signIn(desktop);
    await page.bringToFront();
    const dialog = await openSidebarSettings(page, 'security');
    await expect(dialog.locator('.security-row')).toHaveCount(2);
    await capture(page, 'security-mobile');
    const change = dialog.getByRole('button', { name: '修改密码' });
    await change.click();
    const current = dialog.getByLabel('当前密码', { exact: true });
    await expect(current).toBeVisible();
    await capture(page, 'password-mobile');
    const next = '🔐'.repeat(15);
    await current.fill('incorrect');
    await dialog.getByLabel('新密码', { exact: true }).fill(next);
    const confirmation = dialog.getByLabel('确认新密码', { exact: true });
    await confirmation.fill('different');
    await change.click();
    await expect(dialog.getByRole('alert')).toContainText('不一致');
    await confirmation.fill(next);
    await change.click();
    await expect(dialog.getByRole('alert')).toContainText('密码不正确');
    await current.fill(password);
    await change.click();
    await expect(loginField(page)).toBeVisible();
    await expect(loginField(desktop)).toBeVisible();
    await signIn(page, next);
  } finally {
    await desktop.close();
  }
});

test('fails closed when the status check fails or cookies are blocked', async ({
  page,
  gateway,
}) => {
  await page.route('**/api/auth/status', (route) => route.abort(), { times: 1 });
  await page.goto(gateway.origin);
  await expect(page.getByRole('alert')).toContainText('无法检查登录状态');
  await page.getByRole('button', { name: '重新加载' }).click();
  await page.route('**/api/auth/login', async (route) => {
    const response = await route.fetch();
    // route.fetch() shares cookies with the browser context. Drop the cookie in both places.
    await page.context().clearCookies();
    await route.fulfill({ status: response.status(), json: await response.json() });
  });
  await loginField(page).fill(password);
  await loginField(page).press('Enter');
  await expect(page.getByRole('status')).toContainText('Cookie');
  await expect(page.locator('.app-shell')).toHaveCount(0);
});

test('a rejected write locks the page without replaying it after login', async ({
  page,
  gateway,
}) => {
  let writes = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/api/auth/password')) writes++;
  });
  await page.goto(gateway.origin);
  await signIn(page);
  const dialog = await openSidebarSettings(page, 'security');
  await expect(dialog.locator('.security-row')).toHaveCount(1);
  const change = dialog.getByRole('button', { name: '修改密码' });
  await change.click();
  await dialog.getByLabel('当前密码', { exact: true }).fill(password);
  for (const name of ['新密码', '确认新密码'])
    await dialog.getByLabel(name, { exact: true }).fill('unused password value');
  await page.context().clearCookies();
  await change.click();
  await expect(loginField(page)).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await signIn(page);
  await openSidebarSettings(page, 'security');
  await expect(dialog.locator('.security-row')).toHaveCount(2);
  expect(writes).toBe(1);
});

test('locks an open settings form at the absolute session deadline without waiting for the gateway', async ({
  page,
  gateway,
}) => {
  await page.clock.install({ time: new Date() });
  await page.goto(gateway.origin);
  await signIn(page);
  const dialog = await openSidebarSettings(page, 'security');
  await expect(dialog.getByText('本设备', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '修改密码' }).click();
  await dialog.getByLabel('当前密码', { exact: true }).fill('unsent dummy value');
  await page.clock.fastForward(86_405_000);
  await expect(loginField(page)).toBeVisible();
  await expect(loginField(page)).toHaveValue('');
  await expect(page.locator('.app-shell')).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText('登录已失效');
});
test('keeps notification destination until authenticated workspace can read it', async ({
  page,
  gateway,
}) => {
  const origin = gateway.origin;
  await page.goto(origin);
  await signIn(page);
  await expect(page.locator('.connection-banner')).toHaveCount(0);
  const response = await page.request.post(origin + '/api/unassigned/threads', {
    headers: { Origin: origin },
    data: { clientOperationId: randomUUID() },
  });
  expect(response.ok()).toBe(true);
  const data = await response.json();
  const destination = { threadId: data.result.threadId, projectId: '@unassigned' };
  // Same-document hash navigation can arrive while the previous WebSocket is still open.
  await page.context().clearCookies();
  const url = origin + '/#notification=' + encodeURIComponent(JSON.stringify(destination));
  await page.goto(url);
  await expect(loginField(page)).toBeVisible();
  await expect(page).toHaveURL(url);
  await signIn(page);
  await expect(page).toHaveURL(origin + '/');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('codex-web.selected:@unassigned')))
    .toBe(destination.threadId);
});

test('resumes the exact Agent notice after login without putting the text in the URL', async ({
  page,
  gateway,
}) => {
  const origin = gateway.origin;
  await page.goto(origin);
  await signIn(page);
  const result = await page.request.post(origin + '/api/unassigned/threads', {
    headers: { Origin: origin },
    data: { clientOperationId: randomUUID() },
  });
  expect(result.ok()).toBe(true);
  const { threadId } = (await result.json()).result;
  // Keep the actual password gate and native subscription cursor. Only supply the tool items.
  await page.route('**/api/threads/' + threadId + '/snapshot', async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const snapshot = await response.json();
    snapshot.data.turns = [
      {
        threadId,
        id: 'progress',
        status: 'completed',
        items: [1, 2].map((n) => ({
          type: 'mcpToolCall',
          id: 'call-' + n,
          agentNotification: { id: 'notice-' + n, title: '预览已就绪', message: '检查完成' },
        })),
      },
    ];
    await route.fulfill({ response, json: snapshot });
  });
  await page.context().clearCookies();
  const destination = {
    threadId,
    projectId: '@unassigned',
    target: { kind: 'agent', id: 'notice-2', turnId: 'progress', itemId: 'call-2' },
  };
  const url = origin + '/#notification=' + encodeURIComponent(JSON.stringify(destination));
  await page.goto(url);
  await expect(loginField(page)).toBeVisible();
  await expect(page).toHaveURL(url);
  await expect(page.locator('body')).not.toContainText('检查完成');
  await signIn(page);
  await expect(page.locator('[data-notification-id=notice-2]')).toBeFocused();
  await expect(page).toHaveURL(origin + '/');
});
