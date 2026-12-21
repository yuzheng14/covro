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

test('only reports Credits for the selected group and reverts to the limiting percentage on recovery', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await confirmCompatibility(page);
  const empty = { ...weekWindow, usedPercent: 100 };
  const other = { primary: empty, credits: { balance: '999', hasCredits: true } };
  const notify = (limits: object) =>
    controlRuntime(request, { accountUsage: { account, notification: 'limits', limits } });
  const update = (codex: object) => notify({ rateLimitsByLimitId: { model: other, codex } });
  const button = indicator(page);
  await update({ primary: hourWindow, secondary: empty });
  await expect(button).toHaveText('0%');
  await button.hover();
  await expect(tooltip(page)).toContainText('额度已耗尽');
  await expect(tooltip(page)).not.toContainText(/999|Credits/);
  await update({
    primary: hourWindow,
    secondary: empty,
    credits: { balance: '128.5', hasCredits: true },
  });
  await expect(button).toHaveText('128.5 Credits');
  await expect(button.locator('[data-quota-ring=outer] .sidebar-quota-fill')).toHaveCount(0);
  await expect(button.locator('[data-quota-ring=inner] .sidebar-quota-fill')).toHaveCount(1);
  await expect(tooltip(page)).toContainText('Credits 剩余 128.5');
  await expect(button).toHaveAccessibleDescription(
    /外环.*剩余 0%.*内环.*剩余 100%.*Credits 剩余 128.5/,
  );
  await button.locator('.quota-balance').click();
  await expect(
    page.locator('.account-dialog').getByRole('region', { name: 'codex', exact: true }),
  ).toContainText('余额：128.5');
  await page.keyboard.press('Escape');
  await update({
    primary: { ...hourWindow, usedPercent: 64 },
    secondary: weekWindow,
    credits: { balance: '111' },
  });
  await expect(button).toHaveText('36%');
  await expect(button).toHaveAccessibleDescription(/Credits 剩余 111/);
  await navigationToggle(page).click();
  await update({ secondary: empty, credits: { hasCredits: true } });
  await expect(button.locator('[data-quota-ring]')).toHaveCount(1);
  await expect(button.locator('.quota-credits')).toBeHidden();
  await page.locator('.navigation-theme').focus();
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await expect(tooltip(page)).toContainText('Credits 可用');
  await navigationToggle(page).click();
  await expect(button).toHaveText('Credits 可用');
  await notify({
    rateLimitsByLimitId: { alternative: { primary: empty, credits: { unlimited: true } } },
  });
  await expect(button).toHaveText('∞ Credits');
  await expect(button).toHaveAccessibleDescription(/剩余 0%.*Credits · 无限额度/);
  await update({ primary: empty, credits: { hasCredits: false, balance: '0' } });
  await expect(button).toHaveText('0%');
  await expect(button).toHaveAccessibleDescription(/Credits 剩余 0 · 无可用 credits/);
  await update({ primary: empty, credits: {} });
  await expect(button).toHaveAccessibleDescription(/未报告余额/);
  await expect(button).not.toHaveAccessibleDescription(/Credits 剩余 0/);
  await notify({ rateLimitsByLimitId: { first: other, second: other } });
  await expect(button).toHaveText('?');
  await expect(button).not.toHaveAccessibleDescription(/999|Credits/);
});

test('a long balance stays readable in all locales and does not cover the settings or theme controls', async ({
  page,
  request,
}) => {
  const amount = '123456789012345678901234567890123456789.987654321';
  await controlRuntime(request, {
    accountUsage: {
      account,
      limits: {
        rateLimits: { primary: { ...hourWindow, usedPercent: 100 }, credits: { balance: amount } },
      },
    },
  });
  await page.goto('/');
  await confirmCompatibility(page);
  const button = indicator(page);
  for (const [locale, unit] of [
    ['en', 'Credits'],
    ['ja', 'クレジット'],
    ['ko', '크레딧'],
    ['zh-Hans', 'Credits'],
  ] as const) {
    await selectInterfaceLocale(page, locale);
    for (const width of [1080, 320]) {
      await page.setViewportSize({ width, height: 680 });
      await page.emulateMedia({ colorScheme: width === 320 ? 'dark' : 'light' });
      await openNavigationDrawer(page);
      await expect(button).toBeInViewport({ ratio: 1 });
      await expect(button.locator('.quota-credits')).toHaveText(amount + ' ' + unit);
      await button.hover();
      await expect(tooltip(page)).toContainText(amount);
      await expect(tooltip(page)).toContainText(unit);
      await expect(tooltip(page)).toBeInViewport({ ratio: 1 });
      await expect(button).toHaveAccessibleDescription(new RegExp(amount));
      const footer = page.locator('.navigation-preferences');
      expect(
        await footer.evaluate((el) => {
          const [settings, theme, quota] = [...el.querySelectorAll('button')].map((item) =>
            item.getBoundingClientRect(),
          );
          return (
            el.scrollWidth <= el.clientWidth &&
            settings!.right <= theme!.left &&
            theme!.right <= quota!.left &&
            quota!.right <= el.getBoundingClientRect().right + 1
          );
        }),
      ).toBe(true);
    }
  }
  await controlRuntime(request, {
    accountUsage: { account, notification: 'limits', failure: true },
  });
  await expect(button).toHaveText('!');
  await expect(button).not.toHaveAccessibleDescription(new RegExp(amount));
});

test('each ring counts down while focused, then waits for a new snapshot after expiry', async ({
  page,
  request,
}) => {
  const start = Date.parse('2027-01-01T15:59:00Z');
  await page.clock.install({ time: start });
  await controlRuntime(request, {
    accountUsage: {
      account,
      limits: {
        rateLimits: {
          primary: { ...hourWindow, usedPercent: 64, resetsAt: start / 1000 + 105 },
          secondary: { ...weekWindow, usedPercent: 100, resetsAt: start / 1000 + 150 },
          credits: { balance: '128.5' },
        },
      },
    },
  });
  await page.goto('/');
  await confirmCompatibility(page);
  await navigationToggle(page).click();
  await page.locator('.navigation-theme').focus();
  await page.keyboard.press('Tab');
  const button = indicator(page);
  await expect(button).toBeFocused();
  await expect(tooltip(page)).toContainText(
    /外环.*7天.*剩余 0%.*2分钟后重置.*内环.*5小时.*剩余 36%.*1分钟后重置/,
  );
  await page.clock.pauseAt(start + 60_000);
  await expect(tooltip(page)).toContainText(/外环.*1分钟后重置.*内环.*即将重置/);
  await page.clock.fastForward(45_000);
  await expect(tooltip(page)).toContainText(/外环.*即将重置.*内环.*重置时间已过/);
  await expect(button).toHaveAccessibleDescription(/即将重置.*重置时间已过.*Credits 剩余 128.5/);
  await page.clock.fastForward(45_000);
  await expect(tooltip(page)).toContainText(/外环.*重置时间已过.*内环.*重置时间已过/);
  await expect(button).toHaveAttribute('data-exhausted', 'true');
  await expect(button.locator('.sidebar-quota-fill')).toHaveAttribute('stroke-dasharray', '36 100');
  await expect(tooltip(page)).not.toContainText(/已恢复|2027|GMT|-[0-9]/);
});

test('reopening a single ring and restoring the tab refresh elapsed time without a quota read', async ({
  page,
  request,
}) => {
  const start = Date.parse('2026-12-31T23:59:00Z');
  await page.clock.setFixedTime(start);
  await controlRuntime(request, {
    accountUsage: {
      account,
      limits: {
        rateLimits: {
          secondary: { ...weekWindow, usedPercent: 100, resetsAt: start / 1000 + 7200 },
        },
      },
    },
  });
  await page.goto('/');
  await confirmCompatibility(page);
  const button = indicator(page);
  const reads: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).pathname === '/api/account/usage') reads.push(r.url());
  });
  await button.hover();
  await expect(tooltip(page)).toContainText(/7天.*约 2小时后重置/);
  // Move through and out of the hover corridor between the button and hint.
  await page.mouse.move(600, 120, { steps: 8 });
  await expect(tooltip(page)).toHaveCount(0);
  await page.clock.setFixedTime(start + 4_800_000);
  await button.hover();
  await expect(tooltip(page)).toContainText('约 40分钟后重置');
  await page.clock.setFixedTime(start + 7_160_000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(tooltip(page)).toContainText('即将重置');
  await page.clock.setFixedTime(start + 7_200_000);
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await expect(button).toHaveAccessibleDescription(/剩余 0%.*重置时间已过/);
  expect(reads).toEqual([]);
});

test('all four locales expose relative times on narrow screens and precise times in Account', async ({
  page,
  request,
}) => {
  const start = Date.parse('2026-12-31T23:59:27Z');
  await page.clock.setFixedTime(start);
  const shortReset = start / 1000 + 7200;
  const longReset = start / 1000 + 345600;
  await controlRuntime(request, {
    accountUsage: {
      account,
      limits: {
        rateLimits: {
          primary: { ...hourWindow, usedPercent: 64, resetsAt: shortReset },
          secondary: { ...weekWindow, usedPercent: 100, resetsAt: longReset },
          credits: { balance: '128.5' },
        },
      },
    },
  });
  await page.setViewportSize({ width: 320, height: 620 });
  await page.goto('/');
  await confirmCompatibility(page);
  for (const [locale, days, hours] of [
    ['en', 'Resets in about 4 days', 'Resets in about 2 hours'],
    ['ja', '約4 日後にリセット', '約2 時間後にリセット'],
    ['ko', '약 4일 후 초기화', '약 2시간 후 초기화'],
    ['zh-Hans', '约 4天后重置', '约 2小时后重置'],
  ] as const) {
    await selectInterfaceLocale(page, locale);
    const button = indicator(page);
    await page.locator('.navigation-theme').focus();
    await page.keyboard.press('Tab');
    await expect(button).toBeFocused();
    await expect(tooltip(page)).toBeInViewport({ ratio: 1 });
    await expect(tooltip(page)).toContainText(days);
    await expect(tooltip(page)).toContainText(hours);
    await expect(button).toHaveAccessibleDescription(new RegExp(days + '.*' + hours + '.*128'));
    await expect(button).not.toHaveAccessibleDescription(/128\.5.*128\.5/);
    await expect(tooltip(page)).not.toContainText(/2026|2027|\d+:\d+/);
    await page.keyboard.press('Enter');
    const exact = await page.evaluate(
      (times) =>
        times.map((time) =>
          new Intl.DateTimeFormat(document.documentElement.lang, {
            dateStyle: 'medium',
            timeStyle: 'long',
          }).format(time * 1000),
        ),
      [shortReset, longReset],
    );
    const resets = page.locator('.account-dialog .account-reset');
    await expect(resets.first()).toContainText(exact[0]!);
    await expect(resets.last()).toContainText(exact[1]!);
    await page.keyboard.press('Escape');
  }
});
