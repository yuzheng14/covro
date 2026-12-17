import { expect, test } from '@playwright/test';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  expectThreadReady,
} from './helpers';

test('prioritizes approvals and keeps unanswered questions accessible across header layouts', async ({
  page,
  request,
}, info) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await expectThreadReady(page);
  const send = async (prompt: string) => {
    await page.getByRole('textbox', { name: '任务内容', exact: true }).fill(prompt);
    await page.getByRole('button', { name: '发送任务', exact: true }).click();
  };
  const header = page.locator('.topbar');
  const answer = header.locator('.status-waitingInput:visible');
  const approve = header.locator('.status-waitingApproval:visible');
  const positions = new Map<number, number[]>();
  const capture = async (state: string) => {
    for (const width of [1360, 761, 390, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 600 : 900 });
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        await expect(approve).toHaveCount(state === 'answer' ? 0 : 1);
        await expect(answer).toHaveCount(state === 'approval' ? 0 : 1);
        if (state !== 'answer') await expect(approve.locator('svg')).toBeVisible();
        if (state !== 'approval') await expect(answer.locator('svg')).toBeVisible();
        if (state === 'both') {
          await expect(header.locator('.status:visible')).toHaveText(['等待审批', '等待回答']);
          expect(await approve.locator('path').getAttribute('d')).not.toEqual(
            await answer.locator('path').getAttribute('d'),
          );
          await expect(approve).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        }
        expect(await header.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        const layout = await header.evaluate((el) => {
          const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect();
          return [
            el.clientHeight,
            box('h1').x,
            box('h1').y,
            box('.approvals-trigger').x,
            box('.topbar-more').x,
            document.querySelector('.conversation-scroll')!.getBoundingClientRect().top,
          ];
        });
        if (!positions.has(width)) positions.set(width, layout);
        expect(layout).toEqual(positions.get(width));
        await expect(page.locator('.composer-box')).toBeInViewport({ ratio: 0.99 });
        await page.screenshot({
          path: info.outputPath(state + '-' + width + '-' + colorScheme + '.png'),
          clip: { x: 0, y: 0, width, height: 240 },
          animations: 'disabled',
        });
      }
    }
  };
  await send('[approval] 检查发布命令');
  await expect(page.locator('.action-card')).toBeVisible();
  await capture('approval');
  await page.getByRole('button', { name: '允许本次', exact: true }).click();
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  await send('[async-questions] 确认项目偏好');
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  await capture('answer');
  await send('[approval] 验证项目设置');
  await expect(page.locator('.action-card')).toBeVisible();
  await capture('both');
  await expect(answer).toHaveAccessibleName('等待回答');
  await page.getByRole('button', { name: '允许本次', exact: true }).click();
  await expect(approve).toHaveCount(0);
  await answer.press('Enter');
  await expect(page.locator('.pending-question-row').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(answer).toBeFocused();
});
