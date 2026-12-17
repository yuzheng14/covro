import { expect, test } from '@playwright/test';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  openNavigationDrawer,
} from './helpers';

test('preserves the draft and visible turn when changing project layout or switching sessions', async ({
  page,
  request,
}) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  expect(id).toBeTruthy();
  const composer = page.getByRole('textbox', { name: '任务内容', exact: true });
  await composer.fill('[transport-history] Long documentation review');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.getByText('完整消息的末尾仍然可见。', { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  await composer.fill('Draft for the documentation review');

  const messages = page.locator('.conversation-scroll');
  const visibleTurn = () =>
    messages.evaluate((scroller) => {
      const top = scroller.getBoundingClientRect().top;
      const turn = Array.from(scroller.querySelectorAll<HTMLElement>('[data-turn-id]')).find(
        (entry) => entry.getBoundingClientRect().bottom > top,
      );
      return (
        turn && {
          id: turn.dataset.turnId,
          offset: Math.round(turn.getBoundingClientRect().top - top),
        }
      );
    });
  await messages.evaluate((element) => {
    element.scrollTop = 180;
  });
  await expect.poll(async () => (await visibleTurn())?.offset).toBeLessThan(-20);
  const anchor = await visibleTurn();
  const paragraphOffset = () =>
    messages.evaluate((scroll) => {
      const paragraph = scroll.querySelector('.assistant-message .markdown p')!;
      return paragraph.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    });
  const paragraph = await paragraphOffset();
  await page.locator('.navigation-toggle').click();
  await expect.poll(visibleTurn).toEqual(anchor);
  await page.locator('.navigation-toggle').click();

  await composer.focus();
  await composer.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 6, 'backward'));
  await createEmptyThread(page, '另一个项目');
  await expect(composer).toHaveValue('');
  await page.setViewportSize({ width: 390, height: 844 });
  await openNavigationDrawer(page);
  await page.locator(`[data-thread-id="${id}"]`).click();
  await expect(page.locator('#workspace-navigation')).toHaveAttribute('data-open', 'false');
  await expect(composer).toHaveValue('Draft for the documentation review');
  await expect(composer).toHaveJSProperty('selectionStart', 2);
  await expect(composer).toHaveJSProperty('selectionEnd', 6);
  await expect(composer).toHaveJSProperty('selectionDirection', 'backward');
  // At phone width the prompt wraps. A fixed turn offset would move this paragraph.
  await expect.poll(async () => (await visibleTurn())?.id).toBe(anchor?.id);
  await expect
    .poll(async () => Math.abs((await paragraphOffset()) - paragraph))
    .toBeLessThanOrEqual(1);
});
