import { expect, test } from '@playwright/test';
import { openSidebarSettings } from './helpers';

test('appearance follows the system and preserves explicit choices', async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const compatibility = page.locator('.compatibility-dialog[open]');
  if (await compatibility.isVisible()) {
    await page.locator('.compatibility-dialog-actions button').last().click();
  }
  let settings = await openSidebarSettings(page);
  await settings.getByRole('radio', { name: '浅色', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  settings = await openSidebarSettings(page);
  await settings.getByRole('radio', { name: '暗色', exact: true }).check();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(settings).toHaveCSS('background-color', 'rgb(28, 32, 31)');
  await expect(settings).toHaveCSS('color', 'rgb(237, 242, 239)');
  await page.screenshot({ path: info.outputPath('theme-dark.png'), fullPage: true });
  await settings.getByRole('radio', { name: '跟随系统', exact: true }).check();
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.screenshot({ path: info.outputPath('theme-light.png'), fullPage: true });
});
