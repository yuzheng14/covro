import { expect, test } from '@playwright/test';
import { confirmCompatibility, controlRuntime, openSidebarSettings } from './helpers';

for (const width of [1360, 390]) {
  test(`preview access on ${width}px preserves settings on cancel and applies them across reloads`, async ({
    page,
    request,
  }, info) => {
    await controlRuntime(request, { reset: true });
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.goto('/');
    await confirmCompatibility(page);
    const settings = await openSidebarSettings(page, 'service');
    await settings.getByRole('button', { name: '文件预览权限' }).click();
    const radio = (name: string) => settings.getByRole('radio', { name, exact: true });
    const save = settings.getByRole('button', { name: '保存权限' });
    const shot = async (state: string) => {
      const path = info.outputPath(`access-${width}-${state}.png`);
      expect(
        await settings
          .locator('.settings-content')
          .evaluate((node) => node.scrollWidth <= node.clientWidth),
      ).toBe(true);
      await page.screenshot({ path, animations: 'disabled' });
      await info.attach(state, { path, contentType: 'image/png' });
    };
    await expect(radio('标准')).toBeChecked();
    await shot('standard');
    await radio('自定义目录').check();
    const add = settings.getByRole('button', { name: '添加目录' });
    await add.click();
    await settings.getByLabel('目录 1', { exact: true }).fill('relative');
    await save.click();
    await expect(settings.getByRole('alert')).toContainText('绝对路径');
    await settings.getByLabel('目录 1', { exact: true }).fill('/Users/demo/Documents');
    await add.click();
    await settings.getByLabel('目录 2', { exact: true }).fill('/Volumes/Studio/Exports');
    await shot('custom');
    const leave = [
      () => settings.locator('.settings-back').click(),
      () => settings.getByRole('button', { name: '关闭', exact: true }).click(),
      () => page.keyboard.press('Escape'),
      ...(width > 640
        ? [() => settings.locator('[data-settings-category="general"]').click()]
        : []),
    ];
    for (const navigate of leave) {
      await navigate();
      const discard = page.getByRole('alertdialog');
      await expect(discard).toContainText('放弃未保存的更改');
      await discard.getByRole('button', { name: '继续编辑' }).click();
      await expect(settings.getByLabel('目录 2', { exact: true })).toHaveValue(
        '/Volumes/Studio/Exports',
      );
    }
    for (const i of [2, 1]) await settings.getByRole('button', { name: `移除目录 ${i}` }).click();
    await save.click();
    await expect(settings.getByText('已保存并生效')).toBeVisible();
    const modal = page.getByRole('dialog', { name: '开启完全访问？' });
    for (const action of ['cancel', 'escape', 'confirm']) {
      await radio('完全访问').check();
      await save.click();
      await expect(modal).toContainText('远程浏览器');
      if (action === 'confirm') {
        await modal.getByRole('button', { name: '确认开启完全访问' }).click();
        await expect(settings.getByText('已保存并生效')).toBeVisible();
      } else {
        if (action === 'escape') await page.keyboard.press('Escape');
        else {
          await shot('risk');
          await modal.getByRole('button', { name: '取消' }).click();
        }
        await expect(radio('自定义目录')).toBeChecked();
        expect(await (await request.get('/api/settings/preview-access')).json()).toMatchObject({
          mode: 'custom',
        });
      }
    }
    await controlRuntime(request, { restart: true });
    await page.reload();
    await confirmCompatibility(page);
    await openSidebarSettings(page, 'service');
    await settings.getByRole('button', { name: '文件预览权限' }).click();
    await expect(radio('完全访问')).toBeChecked();
    await radio('自定义目录').check();
    await add.click();
    await radio('标准').check();
    await save.click();
    await expect(settings.getByText('已保存并生效')).toBeVisible();
    await radio('自定义目录').check();
    await add.click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '放弃更改并关闭' }).click();
    await expect(settings).not.toBeVisible();
  });
}
