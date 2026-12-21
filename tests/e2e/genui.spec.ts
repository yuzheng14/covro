import { expect, test, type Page } from '@playwright/test';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  trackOperationPosts,
} from './helpers';

const id = 'Automation_00000000000000000000000000000001';
const marker = '\uE200genui\uE202{"display_automation":{"automation_id":"' + id + '"}}\uE201';
const unavailable = '自动化任务 · 暂时无法读取详情';
const reply = (page: Page) => page.getByRole('article', { name: 'Codex 的回复' });

test.beforeEach(async ({ page, request, context }) => {
  await controlRuntime(request, { reset: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
});

async function send(page: Page, prompt: string) {
  await page.getByRole('textbox', { name: '任务内容', exact: true }).fill(prompt);
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
}

test('streams one read-only card and restores the original ID through history', async ({
  page,
  request,
}) => {
  const thread = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const attempts: string[] = [];
  // This gateway has no authorized detail endpoint. Even a denied lookup is unnecessary.
  await page.route(/automation/i, (route) => {
    attempts.push(route.request().method());
    return route.fulfill({ status: 403 });
  });
  await send(page, '请帮我查看周报提醒。');
  const output = reply(page);
  const toggle = output.getByRole('button', { name: unavailable });
  await expect(output).toContainText(marker.slice(0, -1));
  await expect(toggle).toHaveCount(0);
  await expect(toggle).toHaveCount(1);
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  await expect(output).toContainText('这是你提到的周报提醒。');
  await expect(output).toContainText('核对任务时，可以复制上方的 ID。');
  await expect(output).not.toContainText(/已启用|创建成功|genui|Automation_/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  const card = output.locator('.automation-card');
  const posts = trackOperationPosts(page);
  await toggle.press('Enter');
  await expect(card.locator('code')).toHaveText(id);
  await page.keyboard.press('Tab');
  const copy = card.getByRole('button', { name: '复制 ID' });
  await expect(copy).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card.getByRole('status')).toHaveText('已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(id);
  await toggle.press('Space');
  await expect(card.locator('code')).toHaveCount(0);
  expect(posts).toEqual([]);

  await createEmptyThread(page);
  await expect(card).toHaveCount(0);
  await page.locator(`[data-thread-id="${thread}"]`).click();
  await expect(toggle).toHaveCount(1);
  await page.reload();
  await expect(toggle).toHaveCount(1);
  await page.getByRole('button', { name: '复制回答', exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(marker);

  // History stays usable when the Codex process itself becomes unavailable.
  await controlRuntime(request, { unavailable: true });
  await page.getByRole('button', { name: '暂不使用', exact: true }).click();
  await toggle.click();
  await expect(card.locator('code')).toHaveText(id);
  expect(attempts).toEqual([]);
});

test.describe('touch', () => {
  test.use({ isMobile: true, hasTouch: true });
  test('preserves examples, separates cards, supports manual copy and leaves visualize intact', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.emulateMedia({ colorScheme: 'dark' });
    const reads: string[] = [];
    page.on('request', (request) => {
      if (/automation|\/images\?/.test(request.url())) reads.push(request.url());
    });
    await send(page, '[genui-examples] ' + marker);
    await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
    await expect(page.locator('.user-text')).toContainText(marker);
    const output = reply(page);
    const cards = output.locator('.automation-card');
    await expect(output.locator('p > code, pre code')).toHaveText([marker, marker]);
    await expect(output).toContainText('{"other":"![x](bad.png)"}');
    await expect(output).toContainText('{invalid: *![x](bad.png)*}');
    await expect(output).toContainText('第一项' + unavailable + '后文。');
    await expect(cards).toHaveCount(2);
    const frame = output.locator('iframe[title="样例图表"]');
    await expect(frame.contentFrame().getByText('样例图表')).toBeVisible();
    await cards.last().getByRole('button', { name: unavailable }).tap();
    await expect(cards.first().locator('code')).toHaveCount(0);
    await expect(cards.last().locator('code')).toHaveText(id.slice(0, -1) + '2');
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
    await cards.last().getByRole('button', { name: '复制 ID' }).tap();
    await expect(cards.last().getByRole('status')).toContainText('复制失败');
    await expect(cards.last().locator('code')).toBeVisible();
    expect(await cards.last().evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.reload();
    await expect(cards).toHaveCount(2);
    await expect(frame.contentFrame().getByText('样例图表')).toBeVisible();
    expect(reads).toEqual([]);
  });
});
