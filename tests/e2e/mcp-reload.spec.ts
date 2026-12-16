import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { McpReloadServerState } from '../../src/shared/mcp-reload';
import { deferred } from '../integration/domain-helpers';
import {
  confirmCompatibility,
  controlRuntime,
  openNavigationDrawer,
  openSidebarSettings,
} from './helpers';
import { mockReloadHistory } from './mcp-reload-fixture';

const endpoint = '**/api/settings/mcp/reload';
const settings = (locale: string): typeof import('../../src/web/i18n/locales/en/settings.json') =>
  JSON.parse(readFileSync(`src/web/i18n/locales/${locale}/settings.json`, 'utf8'));
const zh = settings('zh-Hans');
const states: McpReloadServerState[] = [
  'connected',
  'authenticationRequired',
  'failed',
  'notStarted',
  'starting',
  'cancelled',
  'disabled',
  'unknown',
];
const servers = states.map((status, i) => ({
  status,
  name: [
    'docs',
    'browser',
    'calendar',
    'notes',
    'search',
    'files',
    'tasks',
    'sample-' + 'x'.repeat(57),
  ][i],
}));

test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

async function open(page: Page, selected = true) {
  if (selected) await mockReloadHistory(page);
  await page.goto('/');
  await page.locator('.compatibility-dialog-actions .button-primary').click();
  await expect(page.locator('.compatibility-dialog')).not.toBeVisible();
  if (selected) {
    await openNavigationDrawer(page);
    await page.locator('[data-thread-id="sample-a"]').click();
    await expect(page.getByTestId('workspace-start')).toHaveAttribute('data-thread-ready', 'true');
  }
}

async function reloadPage(page: Page, messages = zh) {
  const dialog = await openSidebarSettings(page, 'service');
  const entry = dialog.getByRole('button', { name: messages.mcp_title, exact: true });
  if (page.viewportSize()!.width < 641) await entry.tap();
  else await entry.press('Enter');
  const panel = dialog.getByRole('region', { name: messages.mcp_title });
  const button = panel.getByRole('button', { name: messages.mcp_action });
  const status = panel.getByRole('status');
  await expect(panel).toContainText(messages.mcp_scope);
  return { dialog, panel, button, status };
}

test('a dismissed compatibility check cannot be skipped through settings', async ({ page }) => {
  let requests = 0;
  await page.route(endpoint, (route) => {
    requests++;
    return route.abort();
  });
  await page.goto('/');
  await page.getByRole('button', { name: '暂不使用', exact: true }).click();
  const { button, status } = await reloadPage(page);
  await expect(button).toBeDisabled();
  await expect(status).toContainText('请先确认当前 Codex 版本的兼容性提示');
  await button.press('Enter');
  expect(requests).toBe(0);
});

test('only explicit requests reload, and a delayed reply stays with the original selection', async ({
  page,
}) => {
  const gate = deferred<void>();
  const calls: unknown[] = [];
  await page.route(endpoint, async (route) => {
    expect(route.request().method()).toBe('POST');
    calls.push(route.request().postDataJSON());
    await gate.promise;
    await route.fulfill({ json: { status: 'reloaded', servers: [servers[0]] } });
  });
  await open(page);
  const input = page.getByRole('textbox', { name: '任务内容', exact: true });
  await input.fill('draft');
  const { button, status } = await reloadPage(page);
  expect(calls).toEqual([]);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button).toBeDisabled();
  await expect(status).toContainText(zh.mcp_pending);
  await page.keyboard.press('Space');
  await page.keyboard.press('Escape');
  await expect(input).toHaveValue('draft');
  await page.locator('[data-thread-id="sample-b"]').click();
  await reloadPage(page);
  await expect(button).toBeDisabled();
  gate.resolve();
  await expect(button).toBeEnabled();
  await expect(status).toBeEmpty();
  expect(calls).toEqual([{ threadId: 'sample-a' }]);
  await button.press('Space');
  await expect(status).toContainText(zh.mcp_reloaded);
  await expect(status).toContainText(zh.mcp_server_connected);
  await expect(status).toContainText(zh.mcp_auth);
  await page.evaluate(() =>
    window.dispatchEvent(new StorageEvent('storage', { key: 'covro.locale', newValue: 'en' })),
  );
  await expect(page.locator('.mcp-reload dd')).toHaveText(settings('en').mcp_server_connected);
  expect(calls).toEqual([{ threadId: 'sample-a' }, { threadId: 'sample-b' }]);
});

test('missing receipts, HTTP errors and reconnects require deliberate recovery without a selection', async ({
  page,
  request,
}) => {
  const outcomes = [
    'missing',
    'forbidden',
    'timeout',
    'failed',
    'unsupported',
    'unverified',
  ] as const;
  let count = 0;
  await page.route(endpoint, async (route) => {
    expect(route.request().postDataJSON()).toEqual({});
    const status = outcomes[count++];
    if (status === 'missing') return route.abort();
    if (status === 'forbidden')
      return route.fulfill({
        status: 403,
        json: { error: { code: 'INVALID_ORIGIN', message: 'private' } },
      });
    return route.fulfill({
      json: {
        status: status === 'unverified' ? 'reloaded' : status,
        servers: [],
        details: 'private',
      },
    });
  });
  await open(page, false);
  const { button, status, panel } = await reloadPage(page);
  for (const [index, outcome] of outcomes.entries()) {
    await button.click();
    await expect(status).toContainText(zh[`mcp_${outcome}`]);
    await expect(panel).not.toContainText('private');
    await expect(panel.locator('dl')).toHaveCount(0);
    await expect(button).toBeEnabled();
    if (!index) {
      await page.context().setOffline(true);
      await expect(button).toBeDisabled();
      await expect(status).toContainText('连接恢复后可操作');
      await page.context().setOffline(false);
      await expect(button).toBeEnabled();
      await controlRuntime(request, { unavailable: true });
      await expect(button).toBeDisabled();
      await expect(status).toContainText('Codex 尚不可用');
      await controlRuntime(request, { unavailable: false });
      await confirmCompatibility(page);
      await expect(button).toBeEnabled();
      await expect(status).toContainText(zh.mcp_missing);
    }
    expect(count).toBe(index + 1);
  }
});

for (const [locale, width, theme, scheme] of [
  ['zh-Hans', 1440, 'light', 'dark'],
  ['en', 320, 'system', 'dark'],
  ['ja', 390, 'system', 'light'],
  ['ko', 320, 'dark', 'light'],
] as const) {
  test.describe(`${locale} ${width}px`, () => {
    test.use({
      hasTouch: width < 641,
      isMobile: width < 641,
      viewport: { width, height: width === 320 ? 568 : 844 },
      colorScheme: scheme,
    });
    test('shows one readable row per server, including long names', async ({ page }) => {
      await page.addInitScript(
        ({ locale, theme }) => {
          localStorage.setItem('covro.locale', locale);
          localStorage.setItem('covro.theme', theme);
        },
        { locale, theme },
      );
      const messages = settings(locale);
      let count = 0;
      await page.route(endpoint, (route) => {
        count++;
        return route.fulfill({ json: { status: 'partial', servers } });
      });
      await open(page);
      const { dialog, button, status } = await reloadPage(page, messages);
      await expect(page.locator('html')).toHaveAttribute(
        'data-theme',
        theme === 'system' ? scheme : theme,
      );
      expect(count).toBe(0);
      if (width < 641) await button.tap();
      else await button.press('Enter');
      await expect(status).toContainText(messages.mcp_partial);
      await expect(status.locator('dd')).toHaveText(
        states.map((state) => messages[`mcp_server_${state}`]),
      );
      await expect(status.locator('dt')).toHaveText(servers.map((server) => server.name!));
      const rows = await status.locator('dl > div').evaluateAll((elements) =>
        elements.map((row) => {
          const name = row.querySelector('dt')!;
          const label = row.querySelector('dd')!;
          const lineHeight = parseFloat(getComputedStyle(name).lineHeight);
          return {
            top: row.getBoundingClientRect().top,
            bottom: row.getBoundingClientRect().bottom,
            width: row.scrollWidth,
            available: row.clientWidth,
            singleLine: Math.max(name.clientHeight, label.clientHeight) <= Math.ceil(lineHeight),
            font: parseFloat(getComputedStyle(name).fontSize),
          };
        }),
      );
      for (const [i, row] of rows.entries()) {
        expect(row.width).toBeLessThanOrEqual(row.available);
        expect(row.font).toBeGreaterThanOrEqual(14);
        if (i > 0) expect(row.top).toBeGreaterThanOrEqual(rows[i - 1]!.bottom);
        if (i < rows.length - 1) expect(row.singleLine).toBe(true);
      }
      expect(
        await dialog
          .locator('.settings-content')
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await dialog.locator('.settings-back').click();
      await expect(dialog.getByRole('button', { name: messages.mcp_title })).toBeVisible();
      expect(count).toBe(1);
    });
  });
}
