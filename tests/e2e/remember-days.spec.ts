import { expect } from '@playwright/test';
import { openSidebarSettings } from './helpers';
import { capture, loginField, password, signIn, test } from './login-fixture';

test('edits the remembered duration, rejects stale sign-ins and restores the default', async ({
  page,
  browser,
  gateway,
}) => {
  const other = await browser.newPage({
    locale: 'zh-CN',
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
  });
  try {
    await other.goto(gateway.origin);
    const option = other.getByRole('checkbox');
    await expect(option).toHaveAccessibleName('在此设备上保持登录 30 天');
    await option.check();
    await page.goto(gateway.origin);
    await signIn(page);
    const dialog = await openSidebarSettings(page, 'security');
    const days = dialog.getByLabel('保持登录时长', { exact: true }).and(page.locator('input'));
    const save = dialog.getByRole('button', { name: '保存', exact: true });
    await expect(days).toHaveValue('30');
    await capture(page, 'duration-default');
    for (const value of ['', '0', '3.5', '366', '1e2']) {
      await days.fill(value);
      await expect(days).toHaveAttribute('aria-invalid', 'true');
      await expect(save).toBeDisabled();
    }
    await days.fill('7');
    await expect(save).toBeEnabled();
    await capture(page, 'duration-edit');
    await save.click();
    await expect(save).toHaveCount(0);
    await expect(days).toHaveValue('7');
    expect((await page.context().cookies()).find((c) => c.httpOnly)?.expires).toBe(-1);
    await loginField(other).fill(password);
    await loginField(other).press('Enter');
    await expect(other.getByRole('status')).toContainText('时长已更改');
    await expect(option).toHaveAccessibleName('在此设备上保持登录 7 天');
    await expect(option).not.toBeChecked();
    await capture(other, 'duration-changed');
    await option.check();
    await signIn(other);
    const expiry = async () => (await other.context().cookies()).find((c) => c.httpOnly)!.expires;
    const expiresAt = await expiry();
    expect(expiresAt - Date.now() / 1000).toBeGreaterThan(7 * 86400 - 10);
    expect(expiresAt - Date.now() / 1000).toBeLessThanOrEqual(7 * 86400);
    const security = await openSidebarSettings(other, 'security');
    const input = security.locator('#remember-days');
    await expect(input).toHaveValue('7');
    await capture(other, 'duration-mobile');
    await input.fill('0');
    await capture(other, 'duration-invalid');
    await input.fill('90');
    await dialog.getByRole('button', { name: '恢复 30 天' }).click();
    await save.click();
    await expect(save).toHaveCount(0);
    await security.getByRole('button', { name: '保存', exact: true }).click();
    await expect(security.getByRole('alert')).toContainText('其他设备已更改');
    await security
      .getByRole('region', { name: '保持登录时长' })
      .getByRole('button', { name: '重新加载' })
      .click();
    await expect(input).toHaveValue('30');
    expect(await expiry()).toEqual(expiresAt);
  } finally {
    await other.close();
  }
});

test('keeps duration controls within a narrow screen in all four languages', async ({
  page,
  gateway,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto(gateway.origin);
  await signIn(page);
  for (const lang of ['en', 'ja', 'ko', 'zh-Hans']) {
    await page.evaluate((locale) => localStorage.setItem('covro.locale', locale), lang);
    await page.reload();
    const dialog = await openSidebarSettings(page, 'security');
    const field = dialog.locator('#remember-days');
    await field.fill('1');
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    if (lang === 'en') await expect(dialog.locator('.security-duration')).toHaveText('day');
    await field.fill('365');
    await field.scrollIntoViewIfNeeded();
    expect(
      await dialog
        .locator('.security-settings')
        .evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    await capture(page, 'duration-narrow-' + lang);
  }
});
