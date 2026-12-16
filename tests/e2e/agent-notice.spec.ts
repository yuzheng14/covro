import { test, expect } from '@playwright/test';
import { trackOperationPosts } from './helpers';
import {
  noticeThreadId as threadId,
  noticeFixture as fixture,
  focusedNotice,
  noticeLink as link,
  title,
} from './agent-notice-fixture';

for (const width of [1250, 390, 320]) {
  test('opens the second of two identical notices at ' + width, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 887 });
    const f = await fixture(page, 'fixture-other');
    const posts = trackOperationPosts(page);
    f.notify(2);
    const banner = page.locator('.agent-notification-content');
    await expect(banner).toBeVisible();
    await page.screenshot({ path: info.outputPath('banner-' + width + '.png') });
    await banner.press('Enter');
    const card = await focusedNotice(page);
    await expect(page.locator('details.activity-group[open]')).toHaveCount(0);
    await expect(
      page.locator('.conversation-scroll').getByText(title, { exact: true }),
    ).toHaveCount(2);
    await page.screenshot({ path: info.outputPath('notice-' + width + '.png') });
    const input = page.locator('.composer-box textarea');
    await input.fill('保留当前草稿');
    await page.goto(link('fixture-other'));
    await focusedNotice(page);
    const before = await card.evaluate((el) => el.getBoundingClientRect().top);
    f.stream();
    await expect(page.locator('.conversation-scroll')).toContainText('后续更新');
    await expect(card).toBeFocused();
    await expect(page.locator('.back-to-bottom')).toBeVisible();
    await expect
      .poll(() => card.evaluate((el) => el.getBoundingClientRect().top))
      .toBeCloseTo(before, 0);
    await expect(input).toHaveValue('保留当前草稿');
    await page.reload();
    await expect(card).toBeVisible();
    await expect(page.locator('.agent-notification')).toHaveCount(0);
    expect(posts).toEqual([]);
  });
}

test('retries a failed page and locates a notice in an unassigned session after reload', async ({
  page,
}, info) => {
  const f = await fixture(page, null, true);
  f.fail(503);
  await page.goto(link(null));
  const problem = page.locator('.notice-location');
  await expect(problem).toBeFocused();
  await expect(problem).toContainText('加载失败');
  await page.screenshot({ path: info.outputPath('failed-page.png') });
  f.fail(0);
  await problem.getByRole('button', { name: '重试' }).click();
  await focusedNotice(page);
  expect(f.reads).toEqual(['8', '8', '1']);
  await page.screenshot({ path: info.outputPath('unassigned-page.png') });
  await page.reload();
  await expect(page.locator('[data-turn-id=later-8]')).toBeVisible();
  await page.goto(link(null));
  await focusedNotice(page);
  expect(f.reads).toEqual(['8', '8', '1', '8', '1']);
});

test('never guesses by text or reveals content on an unavailable link', async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 887 });
  const f = await fixture(page, 'fixture-other');
  await page.goto(link('fixture-other', 'no-such-notice'));
  const problem = page.locator('.notice-location');
  await expect(problem).toContainText('未找到');
  await expect(problem).toBeFocused();
  await page.screenshot({ path: info.outputPath('missing.png') });
  await problem.getByRole('button', { name: '关闭' }).click();
  await expect(page.locator('.topbar')).toBeFocused();
  f.notify(1);
  await expect(page.locator('.agent-notification-body')).toBeVisible();
  await page.route('**/api/threads/' + threadId + '/snapshot', (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: 'THREAD_NOT_FOUND', message: 'restricted' } },
    }),
  );
  await page.goto(link('fixture-other'));
  await expect(problem).toContainText('无法访问');
  await expect(page.locator('body')).not.toContainText(title);
  await page.screenshot({ path: info.outputPath('denied.png') });
  await page.goto(link('deleted-project'));
  await expect(problem).toContainText('无法访问');
  await expect(page.locator('body')).not.toContainText(title);
});

test('waits for the accepted item and ignores a same-text call that arrives first', async ({
  page,
}) => {
  const f = await fixture(page, 'fixture-other');
  const pending = f.latest.turns[0]!.items.find((item) => item.id === 'call-2')!;
  const notice = pending.agentNotification;
  delete pending.agentNotification;
  f.notify(2);
  await page.locator('.agent-notification-content').click();
  await expect(page.locator('[data-notification-id=notice-1]')).toBeVisible();
  await expect(page.locator('[data-notification-id=notice-1]')).not.toBeFocused();
  await expect(page).toHaveURL(/#notification=/);
  pending.agentNotification = notice;
  f.stream();
  await focusedNotice(page);
});

test('retains an in-flight destination through a reload and hides history on lost access', async ({
  page,
}) => {
  const f = await fixture(page, 'fixture-other', true);
  let unblock!: () => void;
  const gate = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const request = page.waitForRequest('**/api/threads/*/history?*');
  await page.route(
    '**/api/threads/*/history?*',
    async (route) => {
      await gate;
      await route.fallback();
    },
    { times: 1 },
  );
  await page.goto(link('fixture-other'));
  await request;
  await expect(page).toHaveURL(/#notification=/);
  await page.reload();
  unblock();
  await focusedNotice(page);
  f.notify(1);
  await expect(page.locator('.agent-notification-content')).toBeVisible();
  await page.route('**/api/threads/*/snapshot', (route) =>
    route.fulfill({
      status: 403,
      json: { error: { code: 'AUTH_REQUIRED', message: 'Restricted' } },
    }),
  );
  await page.goto(link('fixture-other'));
  await expect(page.getByRole('alert').filter({ hasText: '登录已过期' })).toBeVisible();
  await expect(page.locator('body')).not.toContainText(title);
});

test('returns to the original draft and reading position after a cross-project notice', async ({
  page,
}) => {
  const f = await fixture(page, 'fixture-other', true);
  const input = page.locator('.composer-box textarea');
  await input.fill('[sticky-prompt] 核对项目进展');
  await page.locator('.composer-submit button').click();
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  const original = await page
    .locator('[data-thread-id][aria-current="page"]')
    .getAttribute('data-thread-id');
  await input.fill('写到一半的草稿');
  const box = page.locator('.conversation-scroll');
  await box.evaluate((element) => {
    element.scrollTop = 800;
  });
  await expect(page.locator('.back-to-bottom')).toBeVisible();
  const top = () =>
    page
      .locator('[data-turn-id]')
      .first()
      .evaluate((element) => element.getBoundingClientRect().top);
  const before = await top();
  f.notify(2);
  await page.locator('.agent-notification-body').click();
  await focusedNotice(page);
  await page.locator('[data-thread-id="' + original + '"]').click();
  await expect(input).toHaveValue('写到一半的草稿');
  await expect.poll(top).toBeCloseTo(before, 0);
});

test('revoking the older page hides the cached notice and announces the failure', async ({
  page,
}) => {
  const f = await fixture(page, null, true);
  await page.goto(link(null));
  await focusedNotice(page);
  f.fail(403);
  await page.reload();
  await expect(page.locator('[data-turn-id=later-8]')).toBeVisible();
  await page.goto(link(null));
  await expect(page.locator('.notice-location')).toContainText('无法访问');
  await expect(page.locator('body')).not.toContainText(title);
});
