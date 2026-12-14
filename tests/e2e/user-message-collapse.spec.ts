import { expect, test, type Page } from '@playwright/test';
import { join } from 'node:path';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  openNavigationDrawer,
} from './helpers';

const shortPrompt = '补充：请先验证空列表。';
const longPrompt = [
  '请检查任务列表的筛选、排序和空状态。',
  '',
  '刷新页面后保留上次选择的筛选条件。切换项目时加载目标项目自己的筛选条件，回到原项目后继续使用原来的设置。请覆盖一次跨项目切换再返回的操作。',
  '',
  '同一优先级的任务应保留创建顺序。关闭筛选后恢复完整列表，已完成的任务仍保留完成标记。列表为空时清楚提示当前状态，保留清除筛选的入口。',
  '',
  '桌面端和手机端应能执行同样的操作。手机端用触控检查筛选菜单的位置和点击范围，桌面端用键盘检查焦点顺序。刷新后再核对结果数量。',
  '',
  '以下是用于核对排序和筛选行为的测试数据：',
  '```ts',
  'const tasks = [',
  ...Array.from(
    { length: 38 },
    (_, index) =>
      `  { id: ${index + 1}, status: '${index % 2 ? 'done' : 'open'}', priority: ${index % 3} },`,
  ),
  '];',
  '```',
  '',
  '最后核对：移动端不出现横向滚动。',
].join('\n');

async function send(page: Page, prompt: string) {
  const turns = page.locator('.turn');
  const previous = await turns.count();
  await page.getByRole('textbox', { name: '任务内容', exact: true }).fill(prompt);
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(turns).toHaveCount(previous + 1);
  await expect(turns.last().locator('.turn-heading .status')).toHaveText('已完成');
}

for (const mobile of [false, true]) {
  const device = mobile ? 'mobile' : 'desktop';
  test.describe(device, () => {
    test.use({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
    });

    test('previews long prompts and keeps the reader near the message when toggled', async ({
      page,
      request,
    }) => {
      await controlRuntime(request, { reset: true });
      await page.goto('/');
      await confirmCompatibility(page);
      await openNavigationDrawer(page);
      await createEmptyThread(page);
      await send(page, longPrompt);
      await send(page, shortPrompt);

      const scroller = page.locator('.conversation-scroll');
      const messages = page.getByRole('article', { name: '你的消息', exact: true });
      await expect(messages).toHaveCount(2);
      const long = messages.first();
      const short = messages.last();
      const preview = long.locator('.user-message-preview');
      const disclosure = long.locator('.user-message-toggle');
      const screenshots = process.env.E2E_MESSAGE_SCREENSHOTS;
      const capture = async (state: string) => {
        if (screenshots)
          await page.screenshot({ path: join(screenshots, `${device}-${state}.png`) });
      };
      const scrollTop = () => scroller.evaluate((box) => box.scrollTop);
      const geometry = () =>
        preview.evaluate((element) => ({
          height: element.clientHeight,
          fullHeight: element.scrollHeight,
          viewport: visualViewport?.height ?? innerHeight,
          hasHorizontalOverflow: document.documentElement.scrollWidth > innerWidth,
        }));

      await scroller.evaluate((box) => (box.scrollTop = 0));
      await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
      await expect(disclosure).toHaveAccessibleName('展开全部');
      await disclosure.evaluate((button) => button.scrollIntoView({ block: 'nearest' }));
      await expect(disclosure).toBeInViewport({ ratio: 0.98 });
      await expect(long.locator('.user-text')).toHaveJSProperty('textContent', longPrompt);
      const collapsed = await geometry();
      expect(collapsed.height).toBeGreaterThan(collapsed.viewport * 0.45);
      expect(collapsed.height).toBeLessThanOrEqual(collapsed.viewport * 0.5);
      expect(collapsed.fullHeight).toBeGreaterThan(collapsed.viewport);
      expect(collapsed.hasHorizontalOverflow).toBe(false);
      await capture('collapsed');

      const before = await scrollTop();
      if (mobile) await disclosure.tap();
      else await disclosure.press('Enter');
      await expect(disclosure).toHaveAccessibleName('收起');
      await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
      await expect(disclosure).toBeInViewport({ ratio: 0.98 });
      expect(await scrollTop()).toBe(before);
      const expanded = await geometry();
      expect(expanded.height).toBe(collapsed.fullHeight);
      expect(expanded.hasHorizontalOverflow).toBe(false);
      if (!mobile) await expect(disclosure).toBeFocused();

      // Collapse while reading below the preview and keep the same control in view.
      await scroller.evaluate((box, offset) => (box.scrollTop = offset), collapsed.fullHeight / 2);
      await expect(page.locator('.sticky-prompt')).toBeVisible();
      await capture('expanded');
      if (mobile) await disclosure.tap();
      else await disclosure.press('Space');
      await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
      await expect(disclosure).toBeInViewport({ ratio: 0.98 });
      expect((await geometry()).height).toBe(collapsed.height);
      await expect(preview).toBeInViewport({ ratio: 0.9 });
      await capture('returned');
      if (!mobile) await expect(disclosure).toBeFocused();

      await expect(short).toHaveText(shortPrompt);
      await expect(short.getByRole('button')).toHaveCount(0);
      await short.scrollIntoViewIfNeeded();
      await capture('short');

      await disclosure.click();
      await expect(disclosure).toHaveAttribute('aria-expanded', 'true');
      await page.reload();
      await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
      await expect(short).toHaveText(shortPrompt);
    });
  });
}

test('re-measures the same unbroken paragraph when it wraps at a narrower width', async ({
  page,
  request,
}) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  // The paragraph must fit half a desktop viewport but overflow after wrapping on mobile.
  await send(page, '检查筛选结果是否在刷新后保持一致。'.repeat(24));

  const message = page.getByRole('article', { name: '你的消息', exact: true });
  await expect(message.getByRole('button')).toHaveCount(0);
  const height = page.viewportSize()!.height;
  await page.setViewportSize({ width: 390, height });
  await expect(message.getByRole('button', { name: '展开全部' })).toBeVisible();
  await page.setViewportSize({ width: 1280, height });
  await expect(message.getByRole('button')).toHaveCount(0);
});
