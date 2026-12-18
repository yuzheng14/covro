import { expect, test, type Page } from '@playwright/test';
import {
  confirmCompatibility,
  controlRuntime,
  openSidebarSettings,
  selectInterfaceLocale,
} from './helpers';

const account = {
  account: { type: 'chatgpt', email: 'not-shown@example.test', planType: 'plus' },
  requiresOpenaiAuth: true,
};
const resetsAt = Math.floor(Date.now() / 1000) + 3600;
const limits = {
  ordinaryUsageAllowed: true,
  accountId: 'private-id',
  rateLimits: { limitId: 'codex' },
  rateLimitsByLimitId: {
    codex: {
      limitName: 'Codex',
      planType: 'plus',
      primary: { usedPercent: 0, windowDurationMins: 300, resetsAt },
      secondary: { usedPercent: 4, windowDurationMins: 10080, resetsAt: resetsAt + 86400 },
    },
    model: {
      limitName: 'Model quota',
      normalModelSlug: 'reported-model',
      primary: { usedPercent: 100, resetsAt: Math.floor(Date.now() / 1000) - 60 },
      credits: { unlimited: true },
    },
  },
};
async function openUsage(page: Page) {
  await openSidebarSettings(page, 'account');
  const dialog = page.locator('.account-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}
test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true, accountUsage: { account, limits } });
});

test('shows remaining quota and matching progress per window, including after refresh or reset expiry', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await confirmCompatibility(page);
  const dialog = await openUsage(page);
  const codex = dialog.getByRole('region', { name: 'Codex', exact: true });
  const model = dialog.getByRole('region', { name: 'Model quota', exact: true });
  await expect(codex.getByRole('progressbar')).toHaveCount(2);
  await expect(model.getByRole('progressbar')).toHaveCount(1);
  for (const [group, name, percent] of [
    [codex, /主窗口/, 100],
    [codex, /次窗口/, 96],
    [model, /主窗口/, 0],
  ] as const) {
    const label = `剩余 ${percent}%`;
    const bar = group.getByRole('progressbar', { name });
    await expect(group.getByText(label, { exact: true })).toBeVisible();
    await expect(bar).toHaveJSProperty('position', percent / 100);
    await expect(bar).toHaveAttribute('aria-valuetext', label);
  }
  const exactTimes = await page.evaluate(
    (times) =>
      times.map((time) =>
        new Intl.DateTimeFormat(document.documentElement.lang, {
          dateStyle: 'medium',
          timeStyle: 'long',
        }).format(time * 1000),
      ),
    [resetsAt, resetsAt + 86400],
  );
  await expect(codex.locator('.account-reset')).toHaveText(
    exactTimes.map((time) => '重置时间：' + time),
  );
  await expect(model).toContainText('无限额度');
  await expect(dialog).toContainText('额度已耗尽');
  await expect(dialog).toContainText('重置时间已过，请刷新确认当前额度');
  await expect(dialog).toContainText('数据时间：');
  await expect(dialog).not.toContainText('not-shown@example.test');
  await expect(dialog).not.toContainText('private-id');
  const read = await request.get('/api/account/usage');
  expect(read.headers()['cache-control']).toBe('no-store');
  expect(JSON.stringify(await read.json())).not.toMatch(/private-id|not-shown/);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: test.info().outputPath('account-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('account-narrow.png'), fullPage: true });
  await controlRuntime(request, {
    accountUsage: {
      account,
      notification: 'limits',
      limits: {
        ...limits,
        rateLimitsByLimitId: {
          ...limits.rateLimitsByLimitId,
          codex: { limitName: 'Codex', primary: { usedPercent: 37 } },
        },
      },
    },
  });
  await expect(codex).toContainText('剩余 63%');
  await expect(codex.getByRole('progressbar')).toHaveCount(1);
  await expect(codex.getByRole('progressbar')).toHaveJSProperty('position', 0.63);
  await expect(dialog).toContainText('未报告重置时间');
  await expect(dialog.getByRole('region', { name: 'Model quota', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
});

test('preserves timestamp on quota failure, hides sensitive diagnostics and clears on account switch', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await confirmCompatibility(page);
  const dialog = await openUsage(page);
  await expect(dialog).toContainText('剩余 96%');
  await controlRuntime(request, {
    accountUsage: { account, notification: 'limits', failure: true },
  });
  await expect(dialog).toContainText('刷新失败');
  await expect(dialog).toContainText('剩余 96%');
  await expect(dialog).not.toContainText('Private upstream');
  await page.screenshot({
    path: test.info().outputPath('account-refresh-failed.png'),
    fullPage: true,
  });
  await controlRuntime(request, {
    accountUsage: {
      account: {
        account: { type: 'chatgpt', email: null, planType: 'pro' },
        requiresOpenaiAuth: true,
      },
      limits: { rateLimits: { limitName: 'New account' } },
    },
  });
  await expect(dialog).toContainText('New account');
  await expect(dialog.getByRole('progressbar')).toHaveCount(0);
  await expect(dialog).not.toContainText('Model quota');
  await controlRuntime(request, { unavailable: true });
  await expect(dialog).toContainText('Codex 已离线');
  await expect(dialog).not.toContainText('New account');
  await expect(dialog.getByRole('button', { name: '刷新', exact: true })).toBeDisabled();
  await controlRuntime(request, { unavailable: false });
  await expect(dialog).toContainText('New account');
});

test('shows spend currency and keeps the unlimited bucket free of placeholder percentages', async ({
  page,
  request,
}, testInfo) => {
  await controlRuntime(request, {
    accountUsage: {
      account,
      limits: {
        rateLimitsByLimitId: {
          capped: {
            limitName: 'Gateway spend',
            individualLimit: {
              unit: 'usd',
              used: '12.3456789',
              limit: '20.00',
              remainingPercent: 38,
            },
          },
          uncapped: {
            limitName: 'Gateway spend (uncapped)',
            individualLimit: {
              unit: 'usd',
              used: '5.00',
              limit: 'unlimited',
              remainingPercent: 100,
            },
            spendControlReached: false,
          },
          unreported: {
            limitName: 'Gateway spend (percentage unavailable)',
            individualLimit: { used: '4', limit: '100' },
          },
        },
      },
    },
  });
  await page.goto('/');
  await confirmCompatibility(page);
  const dialog = await openUsage(page);
  const capped = dialog.getByRole('region', { name: 'Gateway spend', exact: true });
  const uncapped = dialog.getByRole('region', { name: 'Gateway spend (uncapped)', exact: true });
  const unreported = dialog.getByRole('region', { name: 'Gateway spend (percentage unavailable)' });
  await expect(capped).toContainText('12.3456789 USD');
  await expect(capped).toContainText('20.00 USD');
  await expect(capped).toContainText('38%');
  await expect(uncapped).toContainText('5.00 USD');
  await expect(uncapped).toContainText('无限额度');
  await expect(uncapped).not.toContainText(/100%|unlimited|未达到支出限制/);
  await expect(unreported).toContainText('4 Credits');
  await expect(unreported).toContainText('100 Credits');
  await expect(unreported).not.toContainText('%');
  await expect(dialog.getByRole('progressbar')).toHaveCount(0);
  await dialog.screenshot({
    path: testInfo.outputPath('spend-limits.png'),
    animations: 'disabled',
  });
});

test('withholds quota bars while the first read is pending or when it fails', async ({
  page,
  request,
}) => {
  await controlRuntime(request, {
    reset: true,
    accountUsage: { account, limits },
    fixtureOptions: { rateLimitHang: true },
  });
  await page.goto('/');
  await confirmCompatibility(page);
  const dialog = await openUsage(page);
  await expect(dialog.getByRole('status')).toContainText('正在读取账户额度');
  await expect(dialog.getByRole('progressbar')).toHaveCount(0);

  await controlRuntime(request, { reset: true, accountUsage: { account, failure: true } });
  await expect(dialog.getByRole('status')).toContainText('刷新失败');
  await expect(dialog.getByRole('progressbar')).toHaveCount(0);
});

test('handles signed-out, unsupported, empty, missing fields and zero credits', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await confirmCompatibility(page);
  const dialog = await openUsage(page);
  for (const [value, message] of [
    [{ account: { account: null, requiresOpenaiAuth: true } }, 'Codex 尚未登录。'],
    [
      { account: { account: { type: 'apiKey' }, requiresOpenaiAuth: true } },
      '此账户或 Codex 实例不提供额度信息。',
    ],
    [{ account, limits: {} }, '未报告额度窗口。'],
    [
      {
        account,
        limits: {
          rateLimits: {
            primary: {},
            secondary: { usedPercent: -1 },
            credits: { balance: '0', hasCredits: false, unlimited: false },
          },
        },
      },
      '无可用 credits',
    ],
  ] as const) {
    await controlRuntime(request, { accountUsage: value });
    await expect(dialog).toContainText(message);
    await expect(dialog.getByRole('progressbar')).toHaveCount(0);
  }
  await expect(dialog.getByText('未报告使用比例', { exact: true })).toHaveCount(2);
  await expect(dialog).toContainText('未报告重置时间');
  await expect(dialog).toContainText('余额：0');
  await controlRuntime(request, { reset: true, accountUsage: { account, unsupported: true } });
  await expect(dialog).toContainText('此账户或 Codex 实例不提供额度信息。');
});

for (const [locale, title, remaining] of [
  ['en', 'Account usage', '96% remaining'],
  ['ja', 'アカウント使用量', '残り 96%'],
  ['ko', '계정 사용량', '96% 남음'],
  ['zh-Hans', '账户额度', '剩余 96%'],
])
  test(`${locale}: keyboard navigation and narrow layout`, async ({ page }) => {
    await page.goto('/');
    await confirmCompatibility(page);
    await selectInterfaceLocale(page, locale!);
    await page.setViewportSize({ width: 390, height: 844 });
    await openSidebarSettings(page, 'account');
    await expect(page.locator('.account-dialog')).toHaveAccessibleName(title!);
    const dialog = page.locator('.account-dialog');
    await expect(dialog.getByText(remaining!, { exact: true })).toBeVisible();
    await expect(dialog).not.toContainText('account:');
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    // Visible cached quota can precede the opening refresh. Test keyboard traversal
    // once both controls are available, rather than racing the disabled refresh button.
    await expect(dialog.locator('.account-refresh button')).toBeEnabled();
    await page.keyboard.press('Tab');
    await expect(page.locator('.settings-back')).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
  });
