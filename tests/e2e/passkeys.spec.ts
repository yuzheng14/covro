import { expect } from '@playwright/test';
import { openSidebarSettings } from './helpers';
import { capture, loginField, password, signIn, test } from './login-fixture';

test('registers two authenticators, signs in with a discoverable credential and removes both keys', async ({
  page,
  gateway,
}) => {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const authenticator = () =>
    cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'internal',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
  const first = await authenticator();
  await page.goto(gateway.origin.replace('127.0.0.1', 'localhost'));
  const login = page.getByRole('button', { name: '使用通行密钥登录' });
  await expect(loginField(page)).toBeVisible();
  await expect(login).toHaveCount(0);
  await signIn(page);
  const settings = await openSidebarSettings(page, 'security');
  const keys = settings.locator('.passkey-row');
  const add = settings.getByRole('button', { name: '添加通行密钥' });
  const create = settings.getByRole('button', { name: '创建通行密钥' });
  const name = settings.getByLabel('通行密钥名称');
  await add.click();
  await name.fill('随身密钥');
  await create.click();
  await expect(keys).toHaveCount(1);
  await expect(keys).toContainText('localhost');
  await cdp.send('WebAuthn.removeVirtualAuthenticator', first);
  await authenticator();
  await add.click();
  await name.fill('工作电脑');
  await capture(page, 'passkey-register');
  await create.click();
  await expect(keys).toHaveCount(2);
  await capture(page, 'passkeys-desktop');
  const duration = settings.locator('#remember-days');
  await duration.fill('14');
  await settings.getByRole('button', { name: '保存', exact: true }).click();
  await expect(duration).toBeEnabled();
  await expect(settings.getByRole('button', { name: '保存', exact: true })).toHaveCount(0);

  await settings.getByRole('button', { name: '退出本设备' }).click();
  await expect(login).toBeVisible();
  await capture(page, 'passkey-login-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('checkbox')).toHaveAccessibleName('在此设备上保持登录 14 天');
  await capture(page, 'passkey-login-mobile');
  await page.getByRole('checkbox').check();
  await login.click();
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.locator('.connection-banner')).toHaveCount(0);
  const expires = (await page.context().cookies()).find((c) => c.httpOnly)!.expires;
  expect(expires - Date.now() / 1000).toBeGreaterThan(14 * 86400 - 10);
  expect(expires - Date.now() / 1000).toBeLessThanOrEqual(14 * 86400);
  await openSidebarSettings(page, 'security');
  await settings.getByRole('button', { name: '退出本设备' }).click();
  await expect(page.getByRole('checkbox')).not.toBeChecked();
  await login.click();
  await expect(page.locator('.app-shell')).toBeVisible();
  expect((await page.context().cookies()).find((c) => c.httpOnly)?.expires).toBe(-1);
  await openSidebarSettings(page, 'security');
  await expect(keys.filter({ hasText: '工作电脑' })).toContainText('上次使用');
  await capture(page, 'passkeys-mobile');

  // Emulate verification expiring between opening the confirmation and submitting it.
  await page.route(
    '**/api/auth/passkeys/remove',
    (route) =>
      route.fulfill({
        status: 403,
        json: { error: { code: 'REAUTH_REQUIRED', message: 'Verify again' } },
      }),
    { times: 1 },
  );
  await keys.filter({ hasText: '随身密钥' }).getByRole('button', { name: '移除' }).click();
  const remove = settings.getByRole('button', { name: '确认移除' });
  await remove.click();
  const verify = settings.getByLabel('请输入密码以验证身份');
  await expect(verify).toBeVisible();
  await capture(page, 'passkey-reauth-mobile');
  await verify.fill('incorrect');
  await remove.click();
  await expect(settings.getByRole('alert')).toContainText('密码不正确');
  await verify.fill(password);
  await remove.click();
  await expect(keys).toHaveCount(1);
  await expect(keys).toContainText('工作电脑');

  await page.clock.setFixedTime(new Date(Date.now() + 301000));
  await keys.getByRole('button', { name: '移除' }).click();
  await expect(verify).toBeVisible();
  await verify.fill(password);
  await remove.click();
  await expect(keys).toHaveCount(0);
  await settings.getByRole('button', { name: '退出本设备' }).click();
  await expect(loginField(page)).toBeVisible();
  await expect(login).toHaveCount(0);
});

test('IP access explains the domain requirement and leaves password access available', async ({
  page,
  gateway,
}) => {
  await page.goto(gateway.origin);
  await signIn(page);
  const settings = await openSidebarSettings(page, 'security');
  await expect(settings.getByText(/不支持 IP 地址/)).toBeVisible();
  await expect(settings.getByRole('button', { name: '添加通行密钥' })).toHaveCount(0);
  await expect(settings.getByRole('button', { name: '修改密码' })).toBeEnabled();
  await capture(page, 'passkey-ip');
});

test('a canceled prompt leaves passwords usable, even on a browser without WebAuthn JSON support', async ({
  page,
  gateway,
}) => {
  const origin = gateway.origin.replace('127.0.0.1', 'localhost');
  await page.goto(origin);
  await signIn(page);
  const settings = await openSidebarSettings(page, 'security');
  const add = settings.getByRole('button', { name: '添加通行密钥' });
  await add.click();
  await page.evaluate(() => {
    navigator.credentials.create = async () => {
      throw new DOMException('Canceled', 'NotAllowedError');
    };
  });
  await settings.getByLabel('通行密钥名称').fill('测试密钥');
  await settings.getByRole('button', { name: '创建通行密钥' }).click();
  await expect(settings.getByRole('alert')).toContainText('已取消或超时');
  await settings.getByRole('button', { name: '取消' }).click();
  await page.addInitScript(() =>
    Object.defineProperty(window, 'PublicKeyCredential', { value: undefined }),
  );
  await page.reload();
  await openSidebarSettings(page, 'security');
  await expect(settings.getByText(/当前浏览器无法在此使用通行密钥/)).toBeVisible();
  await expect(add).toHaveCount(0);
  await settings.getByRole('button', { name: '退出本设备' }).click();
  await signIn(page);
});

test('switches all four sign-in languages on a small screen and carries the selection into security', async ({
  page,
  gateway,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(gateway.origin.replace('127.0.0.1', 'localhost'));
  await expect(loginField(page)).toBeVisible();
  const language = page.getByRole('combobox');
  for (const [label, title] of [
    ['日本語', 'Covro にログイン'],
    ['한국어', 'Covro 로그인'],
    ['简体中文', '登录 Covro'],
    ['English', 'Sign in to Covro'],
  ] as const) {
    await language.click();
    await page.getByRole('option', { name: label }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await capture(page, 'login-en-dark-mobile');
  await loginField(page).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(page.locator('.connection-banner')).toHaveCount(0);
  const dialog = await openSidebarSettings(page, 'security');
  await expect(dialog.getByRole('button', { name: 'Add passkey' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Sign out here' })).toBeVisible();
  await capture(page, 'security-en-dark-mobile');
});
