import { test, expect } from '@playwright/test';
import { confirmCompatibility, controlRuntime, openDiagnostics } from './helpers';

for (const width of [1280, 390, 320]) {
  test(`interrupted steers remain independent at ${width}px`, async ({ page, context }, info) => {
    await page.setViewportSize({ width, height: 844 });
    await controlRuntime(page.request, { reset: true });
    await page.goto('/');
    await confirmCompatibility(page);
    const input = page.locator('.composer-box textarea');
    const send = page.locator('.composer-submit button');
    await input.fill('[approval] [hold-steers] 检查变更');
    await send.click();
    await expect(page.locator('.action-card')).toBeVisible();
    for (const text of ['检查发布说明', '补充手机截图']) {
      await input.fill(text);
      const reply = page.waitForResponse('**/api/threads/*/steer');
      await send.click();
      expect((await reply).ok()).toBe(true);
      await expect(input).toHaveValue('');
    }
    await page.getByRole('button', { name: '中断', exact: true }).click();
    const pending = page.locator('.user-message[data-submission-state=unknown]');
    await expect(pending).toHaveCount(2);
    await input.fill('继续');
    await send.click();
    await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
    await input.fill('保留这份草稿');
    await pending.last().scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('interrupted-' + width + '.png') });
    await expect(pending.first()).toContainText('执行已中断');
    await openDiagnostics(page);
    const diagnostics = page.locator('.diagnostics-panel');
    await expect(diagnostics.locator('.diagnostic-message')).toHaveCount(2);
    await page.screenshot({ path: info.outputPath('diagnose-' + width + '.png') });
    await diagnostics.getByRole('button', { name: '查看消息' }).last().click();
    await expect(pending.last()).toBeFocused();
    const other = await context.newPage();
    await other.goto('/');
    const remote = other.locator('.user-message[data-submission-state=unknown]');
    await expect(remote).toHaveCount(2);
    const button = (name: string) => pending.first().getByRole('button', { name, exact: true });
    await button('移除提示').click();
    await button('移除').click();
    await expect(remote).toHaveCount(1);
    await expect(pending.first()).toContainText('补充手机截图');
    await button('重新发送').click();
    await expect(pending.getByRole('alert')).toContainText('重复');
    await button('取消').click();
    await button('编辑消息').click();
    await pending.locator('textarea').fill('仅补充手机端截图');
    await button('发送').click();
    await expect(pending.getByRole('alert')).toContainText('重复');
    await page.screenshot({ path: info.outputPath('confirm-' + width + '.png') });
    const post = page.waitForRequest('**/api/threads/*/turns');
    await button('确认发送').click();
    expect((await post).postDataJSON().replaceInterrupted.confirmDuplicate).toBe(true);
    await expect(remote).toHaveCount(0);
    await expect(pending).toHaveCount(0);
    await expect(input).toHaveValue('保留这份草稿');
    await other.reload();
    await expect(
      other.locator('.user-message').filter({ hasText: '仅补充手机端截图' }),
    ).toHaveCount(1);
    await expect(remote).toHaveCount(0);
  });
}
