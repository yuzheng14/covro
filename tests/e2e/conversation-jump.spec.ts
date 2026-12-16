import { test, expect, type Page } from '@playwright/test';
import {
  confirmCompatibility,
  controlRuntime,
  openDiagnostics,
  trackOperationPosts,
} from './helpers';

async function layout(page: Page) {
  return page.evaluate(() => {
    const shell = document.querySelector('.app-shell')!;
    const top = (selector: string) => document.querySelector(selector)!.getBoundingClientRect().top;
    return {
      window: window.scrollY,
      outer: shell.scrollTop,
      excess: shell.scrollHeight - shell.clientHeight,
      header: top('.topbar'),
      sidebar: top('.sidebar'),
      composer: top('.composer-box'),
    };
  });
}

for (const width of [1250, 390, 320]) {
  test(`inspecting a pending message scrolls only the conversation at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 887 });
    await controlRuntime(page.request, { reset: true });
    await page.goto('/');
    await confirmCompatibility(page);
    const input = page.locator('.composer-box textarea');
    const submit = page.locator('.composer-submit button');
    const withChanges = width !== 320;
    if (withChanges) {
      await input.fill('[sticky-prompt] 检查发布前的准备工作');
      await submit.click();
      await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
    }
    // Hold the turn until the steer is intercepted, even on a busy runner.
    await input.fill('[approval] 核对变更和测试结果');
    await submit.click();
    const approval = page.locator('.action-card');
    await expect(approval).toBeVisible();
    await page.route('**/api/threads/*/steer', (route) => route.abort());
    await input.fill('补充手机端的验证结果');
    await submit.click();
    const pending = page.locator('.user-message[data-submission-state=unknown]');
    await expect(pending).toBeVisible();
    if (withChanges) {
      await approval.getByRole('button', { name: '允许本次', exact: true }).click();
      await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
    }
    await input.fill('整理完后继续检查');
    const posts = trackOperationPosts(page);
    const panel = page.locator('.diagnostics-panel');
    const before = await layout(page);
    expect(before.outer).toBe(0);
    expect(before.excess).toBe(0);
    expect(before.header).toBe(0);
    await expect(pending).toHaveAccessibleName(/.+/);
    await expect(page.locator('.turn-diff')).toHaveCount(withChanges ? 1 : 0);
    if (withChanges)
      await page.locator('.conversation-scroll').evaluate((box) => {
        box.scrollTop = 100;
      });
    for (let i = 0; i < 2; i++) {
      if (i === 0) await page.locator('.pending-notice button').first().click();
      else await openDiagnostics(page);
      await expect(panel).toHaveAttribute('aria-busy', 'false');
      await expect(panel).toBeVisible();
      expect(await layout(page)).toEqual(before);
      const inspect = panel.getByRole('button', { name: '查看消息' });
      if (i === 1 && width === 320) {
        // Simulate the target moving out of the rendered history during reconciliation.
        const id = await pending.getAttribute('data-prompt-id');
        await pending.evaluate((row) => row.removeAttribute('data-prompt-id'));
        await inspect.click();
        await expect(panel.locator('.diagnostic-message [role=status]')).toContainText('未找到');
        await expect(inspect).toBeFocused();
        await pending.evaluate((row, id) => row.setAttribute('data-prompt-id', id!), id);
      }
      await inspect.press('Enter');
      await expect(pending).toBeFocused();
      await page.screenshot({
        animations: 'disabled',
        path: info.outputPath('jump-' + width + '-' + i + '.png'),
      });
      expect(
        await pending.evaluate((row) => {
          const box = row.closest('.conversation-scroll')!;
          const sticky = box.parentElement!.querySelector('.sticky-prompt');
          return (
            row.getBoundingClientRect().top >=
            (sticky ?? box).getBoundingClientRect()[sticky ? 'bottom' : 'top']
          );
        }),
      ).toBe(true);
      expect(await layout(page)).toEqual(before);
      await expect(pending).toBeInViewport();
    }
    await openDiagnostics(page);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    expect(await layout(page)).toEqual(before);
    await expect(input).toHaveValue('整理完后继续检查');
    expect(posts).toEqual([]);
  });
}
