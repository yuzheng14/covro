import { expect, test, type Page } from '@playwright/test';
import {
  confirmCompatibility,
  controlRuntime,
  openNavigationDrawer,
  openSidebarSettings,
  selectInterfaceLocale,
} from './helpers';

const account = {
  account: { type: 'chatgpt', email: null, planType: 'pro' },
  requiresOpenaiAuth: true,
};
const hourWindow = { usedPercent: 0, windowDurationMins: 300 };
const weekWindow = { usedPercent: 4, windowDurationMins: 10080 };
const limits = {
  rateLimits: { limitId: 'codex' },
  rateLimitsByLimitId: {
    codex: { primary: hourWindow, secondary: weekWindow },
    model: { primary: { ...weekWindow, usedPercent: 20 } },
  },
};
const indicator = (page: Page) => page.locator('.sidebar-quota');
const tooltip = (page: Page) => page.locator('.sidebar-quota-tooltip');
const navigationToggle = (page: Page) => page.locator('.navigation-toggle');

test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true, accountUsage: { account, limits } });
});

test('matches account progress in both desktop states as quota windows change', async ({
  page,
  request,
}) => {
  let browserReads = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/account/usage') browserReads++;
  });

  await page.goto('/');
  await confirmCompatibility(page);
  const rings = indicator(page).locator('[data-quota-ring]');
  for (const expanded of [true, false]) {
    await expect(navigationToggle(page)).toHaveAttribute('aria-expanded', String(expanded));
    await expect(indicator(page)).toBeInViewport({ ratio: 1 });
    if (expanded) await expect(indicator(page)).toHaveText('96%');
    await expect(rings).toHaveCount(2);
    await expect(rings.first().locator('.sidebar-quota-fill')).toHaveAttribute(
      'stroke-dasharray',
      '96 100',
    );
    await expect(rings.last().locator('.sidebar-quota-fill')).not.toHaveAttribute(
      'stroke-dasharray',
      /.+/,
    );
    await indicator(page).hover();
    await expect(tooltip(page)).toContainText(/外环.*7.*剩余 96%/);
    await expect(tooltip(page)).toContainText(/内环.*5.*剩余 100%/);
    await expect(tooltip(page)).not.toContainText('80%');
    if (expanded) await navigationToggle(page).click();
  }
  expect(browserReads).toBe(0);

  const settings = await openSidebarSettings(page, 'account');
  const progress = settings
    .getByRole('region', { name: 'codex', exact: true })
    .getByRole('progressbar');
  await expect(progress.first()).toHaveAttribute('value', '100');
  await expect(progress.last()).toHaveAttribute('value', '96');
  await page.keyboard.press('Escape');

  // Use the same plan and put the weekly quota in primary to verify selection by payload.
  await controlRuntime(request, {
    accountUsage: {
      account,
      notification: 'limits',
      limits: { rateLimits: { limitId: 'codex', primary: { ...weekWindow, usedPercent: 100 } } },
    },
  });
  const themeButton = page.locator('.navigation-theme');
  for (const expanded of [false, true]) {
    await expect(navigationToggle(page)).toHaveAttribute('aria-expanded', String(expanded));
    await expect(rings).toHaveCount(1);
    await expect(rings.locator('.sidebar-quota-fill')).toHaveCount(0);
    await expect(rings.locator('.sidebar-quota-track')).not.toHaveAttribute(
      'stroke-dasharray',
      /.+/,
    );
    await page.mouse.move(600, 120);
    await themeButton.focus();
    await page.keyboard.press('Tab');
    await expect(indicator(page)).toBeFocused();
    await expect(indicator(page)).toHaveCSS('outline-style', 'solid');
    await expect(tooltip(page)).toContainText(/7.*剩余 0%/);
    await expect(indicator(page)).toHaveAccessibleDescription(/7.*剩余 0%/);
    await expect(indicator(page)).not.toHaveAccessibleDescription(/剩余 0%.*剩余 0%/);
    await page.keyboard.press('Escape');
    await expect(tooltip(page)).not.toBeVisible();
    if (!expanded) await navigationToggle(page).click();
  }
  await openSidebarSettings(page, 'account');
  await expect(progress).toHaveAttribute('value', '0');
});

test('keeps unknown ranges, an unlimited spend cap, and lookup failure distinct', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await confirmCompatibility(page);
  await navigationToggle(page).click();
  await expect(indicator(page).locator('[data-quota-ring]')).toHaveCount(2);
  await indicator(page).hover();

  await controlRuntime(request, {
    accountUsage: {
      account,
      notification: 'limits',
      limits: {
        rateLimits: { primary: { ...weekWindow, usedPercent: null }, secondary: hourWindow },
      },
    },
  });
  await expect(tooltip(page)).toContainText(/外环.*7.*未报告使用比例/);
  await expect(tooltip(page)).toContainText(/内环.*5.*剩余 100%/);
  await expect(
    indicator(page).locator('[data-quota-ring="outer"] .sidebar-quota-track'),
  ).toHaveAttribute('stroke-dasharray', '1 2');
  await expect(tooltip(page)).not.toContainText(/剩余 0%/);

  const unlimited = {
    rateLimits: {
      individualLimit: {
        unit: 'usd',
        used: '12.3456789',
        limit: 'unlimited',
        remainingPercent: 100,
      },
    },
  };
  await controlRuntime(request, {
    accountUsage: { account, notification: 'limits', limits: unlimited },
  });
  await expect(indicator(page)).toContainText('∞');
  await expect(indicator(page).locator('[data-quota-ring]')).toHaveCount(0);
  await expect(tooltip(page)).toContainText('无限额度');
  await expect(tooltip(page)).toContainText('12.3456789 USD');
  await expect(tooltip(page)).not.toContainText('%');

  await controlRuntime(request, {
    accountUsage: { account, notification: 'limits', failure: true },
  });
  await expect(indicator(page)).toContainText('!');
  await expect(tooltip(page)).toContainText('刷新失败');
  await expect(tooltip(page)).not.toContainText(/USD|%/);
  await indicator(page).click();
  await expect(page.locator('.account-dialog [role=status]')).toContainText('刷新失败');
});

test('drops the previous quota on account, provider, and runtime changes', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await confirmCompatibility(page);
  await navigationToggle(page).click();
  await expect(indicator(page).locator('[data-quota-ring]')).toHaveCount(2);
  await indicator(page).hover();

  const changedAccount = { ...account, userId: 'fixture-next-account' };
  await controlRuntime(request, {
    accountUsage: {
      account: changedAccount,
      limits: { rateLimits: { secondary: { ...weekWindow, usedPercent: 36 } } },
      delayMs: 750,
    },
  });
  await expect(indicator(page)).toContainText('…');
  await expect(tooltip(page)).toContainText('正在读取账户额度');
  await expect(tooltip(page)).not.toContainText('%');
  await expect(tooltip(page)).toContainText('剩余 64%');

  await controlRuntime(request, {
    accountUsage: { account: { ...account, account: { type: 'apiKey' } } },
  });
  await expect(tooltip(page)).toContainText('不提供额度信息');
  await expect(indicator(page).locator('[data-quota-ring]')).toHaveCount(0);
  await controlRuntime(request, {
    restart: true,
    accountUsage: { account, limits: { rateLimits: { secondary: weekWindow } }, delayMs: 750 },
  });
  await confirmCompatibility(page);
  await expect(indicator(page).locator('[data-quota-ring]')).toHaveCount(1);
  await indicator(page).hover();
  await expect(tooltip(page)).toContainText('剩余 96%');
});

test('keeps settings available in the wide and mobile navigation and localizes the rail', async ({
  page,
}) => {
  await page.goto('/');
  await confirmCompatibility(page);
  for (const [locale, remainder] of [
    ['en', '96% remaining'],
    ['ja', '残り 96%'],
    ['ko', '96% 남음'],
    ['zh-Hans', '剩余 96%'],
  ] as const) {
    await selectInterfaceLocale(page, locale);
    await indicator(page).hover();
    await expect(tooltip(page)).toContainText(remainder);
  }
  await navigationToggle(page).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await openNavigationDrawer(page);
  await expect(indicator(page)).toHaveText('96%');
  await expect(indicator(page)).toHaveAccessibleDescription(/codex.*剩余 96%.*未报告重置时间/);
  await expect(page.locator('.sidebar-settings-trigger')).toBeVisible();
  await indicator(page).locator('.quota-remaining').click();
  await expect(page.locator('.account-dialog')).toContainText('剩余 96%');
});

test('a hover that opens between press and release does not consume the first click', async ({
  page,
}) => {
  await page.goto('/');
  await confirmCompatibility(page);
  const button = indicator(page);
  // Reproduce the ordering on a busy renderer without a timing-dependent sleep.
  await button.evaluate((node) => {
    const pointer = { pointerType: 'mouse', bubbles: true, cancelable: true };
    node.dispatchEvent(new PointerEvent('pointermove', pointer));
    node.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, buttons: 1 }));
  });
  await expect(tooltip(page)).toContainText('剩余 96%');
  await button.dispatchEvent('pointerup', { pointerType: 'mouse' });
  await button.dispatchEvent('click', { detail: 1 });
  await expect(page.locator('.account-dialog')).toBeVisible();
  await expect(tooltip(page)).toHaveCount(0);
});

test.describe('touch quota details', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('one tap opens Account with no pinned hint and returns to the drawer', async ({ page }) => {
    await page.goto('/');
    await confirmCompatibility(page);
    await openNavigationDrawer(page);
    await indicator(page).tap();
    await expect(page.locator('.account-dialog')).toContainText('剩余 96%');
    await expect(tooltip(page)).toHaveCount(0);
    await page.locator('.settings-heading button').tap();
    await expect(indicator(page)).toBeFocused();
    await expect(tooltip(page)).toHaveCount(0);
    await expect(page.locator('.sidebar-settings-trigger')).toBeVisible();
  });
});

test('waits for a fresh account snapshot after the overview connection reconnects', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await confirmCompatibility(page);
  await navigationToggle(page).click();
  const rings = indicator(page).locator('[data-quota-ring]');
  await expect(rings).toHaveCount(2);

  await context.setOffline(true);
  await expect(rings).toHaveCount(0);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/system', async (route) => {
    await held;
    await route.continue();
  });
  try {
    const reading = page.waitForRequest('**/api/system');
    await context.setOffline(false);
    await reading;
    await expect(rings).toHaveCount(0);
  } finally {
    release();
  }
  await expect(rings).toHaveCount(2);
});

test('the empty ring and percentage open Account regardless of the last category and preserve the conversation', async ({
  page,
  request,
}) => {
  await controlRuntime(request, {
    accountUsage: {
      account,
      limits: { rateLimits: { primary: { ...weekWindow, usedPercent: 100 } } },
    },
  });
  await page.goto('/');
  await confirmCompatibility(page);
  const composer = page.locator('.composer-box textarea');
  await composer.fill('[sticky-prompt] Read this conversation');
  await page.locator('.composer-submit button').click();
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  await composer.fill('Unsent follow-up');
  const scroll = page.locator('.conversation-scroll');
  await scroll.evaluate((el) => {
    el.scrollTop = 100;
  });
  await expect(scroll).toHaveJSProperty('scrollTop', 100);
  const thread = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  expect(thread).toBeTruthy();
  await openSidebarSettings(page, 'ai');
  await page.keyboard.press('Escape');

  const button = indicator(page);
  await expect(button).toHaveAccessibleName('账户额度');
  await expect(button).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(button).toHaveAccessibleDescription(/7.*剩余 0%/);
  const reads: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/account/usage') reads.push(r.url());
  });
  for (const target of ['.quota-remaining', 'svg', 'Enter', 'Space']) {
    if (target === 'svg') await navigationToggle(page).click();
    if (target === 'Enter' || target === 'Space') {
      await page.mouse.move(600, 120);
      await page.locator('.navigation-theme').focus();
      await page.keyboard.press('Tab');
      await expect(button).toBeFocused();
      await expect(tooltip(page)).toContainText('剩余 0%');
      await page.keyboard.press(target);
    } else {
      await button.hover();
      await expect(tooltip(page)).toBeVisible();
      await button.locator(target).click();
    }
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await expect(page.locator('[data-settings-category=account]')).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(page.locator('.account-dialog')).toContainText('额度已耗尽');
    await expect(tooltip(page)).toHaveCount(0);
    await expect(page.locator('.settings-content')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(button).toBeFocused();
    await expect(tooltip(page)).toHaveCount(0);
    await expect(composer).toHaveValue('Unsent follow-up');
    await expect(scroll).toHaveJSProperty('scrollTop', 100);
    expect(await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'))).toBe(
      thread,
    );
  }
  expect(reads).toHaveLength(4);
});
