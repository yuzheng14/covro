import { devices, expect, test, type Page } from '@playwright/test';
import {
  confirmCompatibility,
  controlRuntime,
  createThreadButton,
  openNavigationDrawer,
  openSidebarSettings,
  saveConversationHistory,
} from './helpers';

const composer = (page: Page) => page.locator('.composer-box textarea');
const shortcuts = (page: Page) => page.getByRole('region', { name: '快捷键', exact: true });
const session = (page: Page) => shortcuts(page).getByRole('button', { name: /^录制「新建会话」/ });
const answer = (page: Page) =>
  shortcuts(page).getByRole('button', { name: /^录制「提交自由回答」/ });

async function open(page: Page, platform = 'MacIntel') {
  await page.addInitScript((platform) => {
    Object.defineProperty(navigator, 'platform', { value: platform });
  }, platform);
  await page.goto('/');
  await confirmCompatibility(page);
  await openNavigationDrawer(page);
  await createThreadButton(page).click();
}

test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

for (const [platform, primary, label] of [
  ['MacIntel', 'Meta', '⌘ + ⌥ + Y'],
  ['Win32', 'Control', 'Ctrl + Alt + Y'],
  ['Linux x86_64', 'Control', 'Ctrl + Alt + Y'],
] as const) {
  test(`${platform} saves custom bindings and only activates them in the right scope`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1360, height: 1050 });
    await open(page, platform);
    const dialog = await openSidebarSettings(page);
    const newSession = primary + '+Alt+Y';
    const send = primary + '+Shift+Enter';
    await session(page).click();
    await page.keyboard.press(newSession);
    await expect(session(page)).toHaveText(label);
    await answer(page).click();
    await page.keyboard.press(send);
    const sendLabel = primary === 'Meta' ? '⌘ + ⇧ + Enter' : 'Ctrl + Shift + Enter';
    await expect(answer(page)).toHaveText(sendLabel);
    await page.mouse.move(0, 0);
    await dialog.screenshot({ path: info.outputPath('settings-' + platform + '.png') });
    await page.reload();
    await expect(createThreadButton(page)).toHaveAttribute('aria-keyshortcuts', newSession);
    await expect(createThreadButton(page)).toHaveAccessibleDescription('新建会话 · ' + label);
    await createThreadButton(page).hover();
    await expect(page.getByRole('tooltip')).toContainText(label);
    await page.mouse.move(0, 0);
    await composer(page).fill('[async-questions] 设计偏好');
    await composer(page).press('Enter');
    const card = page.getByRole('region', { name: 'Codex 的提问' });
    const input = card.getByRole('textbox');
    await input.fill('示例项目');
    await expect(input).toHaveAttribute('aria-keyshortcuts', send);
    await expect(input).toHaveAccessibleDescription(sendLabel + ' 发送 / Enter 换行');
    await expect(card.locator('kbd')).toHaveText(sendLabel);
    const posts: string[] = [];
    page.on('request', (request) => {
      if (request.method() === 'POST' && /\/(threads|turns|steer)$/.test(request.url()))
        posts.push(request.url());
    });
    await input.press(primary + '+Enter');
    await input.dispatchEvent('compositionstart');
    await input.press(send);
    await input.dispatchEvent('compositionend');
    await input.dispatchEvent('keyup', { key: 'Enter' });
    await input.press(newSession);
    await expect(input).toBeFocused();
    await page.getByRole('searchbox').press(newSession);
    await expect(page.getByRole('searchbox')).toBeFocused();
    await composer(page).fill('主消息草稿');
    await composer(page).press(primary + '+Alt+N');
    await expect(composer(page)).toHaveValue('主消息草稿');
    await input.focus();
    await card.screenshot({ path: info.outputPath('answer-' + platform + '.png') });
    expect(posts).toHaveLength(0);
    await input.press(send);
    await expect(card).toContainText('已发送回答');
    await expect(composer(page)).toHaveValue('主消息草稿');
    await composer(page).press(newSession);
    await expect(page.getByTestId('workspace-start')).toBeVisible();
    await expect(composer(page)).toBeFocused();
    expect(posts).toHaveLength(1);
  });
}

test('recording isolates keys, explains conflicts and reservations, and supports keyboard cancellation', async ({
  page,
}, info) => {
  await open(page, 'Win32');
  await saveConversationHistory(page);
  const dialog = await openSidebarSettings(page);
  await answer(page).press('Enter');
  await expect(answer(page)).toHaveAttribute('aria-pressed', 'true');
  await page.mouse.move(0, 0);
  await dialog.screenshot({ path: info.outputPath('recording.png') });
  await page.keyboard.press('Control+Alt+N');
  await expect(shortcuts(page).getByRole('alert')).toContainText('已用于「新建会话」');
  await dialog.screenshot({ path: info.outputPath('conflict.png') });
  for (const key of ['I', 'P', '1', 'N']) {
    await answer(page).dispatchEvent('keydown', {
      key,
      code: key === '1' ? 'Digit1' : 'Key' + key,
      ctrlKey: true,
    });
    await expect(shortcuts(page).getByRole('alert')).toContainText('系统、浏览器');
  }
  await dialog.screenshot({ path: info.outputPath('reserved.png') });
  await page.keyboard.press('Enter');
  await expect(shortcuts(page).getByRole('alert')).toContainText('此组合不可用');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(answer(page)).toHaveText('Ctrl + Enter');
  await expect(answer(page)).toBeFocused();
  await session(page).click();
  const chord = { key: 'm', code: 'KeyM', ctrlKey: true, altKey: true };
  for (const extra of [
    { isComposing: true },
    { repeat: true },
    { keyCode: 229 },
    { modifierAltGraph: true },
  ]) {
    await session(page).dispatchEvent('keydown', { ...chord, ...extra });
    await expect(session(page)).toHaveAttribute('aria-pressed', 'true');
  }
  await session(page).dispatchEvent('compositionstart');
  await session(page).dispatchEvent('keydown', chord);
  await expect(session(page)).toHaveAttribute('aria-pressed', 'true');
  await session(page).dispatchEvent('compositionend');
  await session(page).press('Tab');
  await expect(session(page)).toHaveText('Ctrl + Alt + N');
  await expect(
    shortcuts(page).getByRole('button', { name: '清除「新建会话」快捷键' }),
  ).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(page.locator('.turn')).toHaveCount(1);
});

test('clearing and resetting update the live workspace and never steal a shortcut', async ({
  page,
  context,
}, info) => {
  await open(page);
  await composer(page).fill('[async-questions] 项目偏好');
  await composer(page).press('Enter');
  const card = page.getByRole('region', { name: 'Codex 的提问' });
  const input = card.getByRole('textbox');
  await input.fill('待提交的项目');
  const dialog = await openSidebarSettings(page);
  await shortcuts(page).getByRole('button', { name: '清除「新建会话」快捷键' }).click();
  await shortcuts(page).getByRole('button', { name: '清除「提交自由回答」快捷键' }).click();
  await expect(shortcuts(page).getByText('未绑定')).toHaveCount(2);
  await dialog.screenshot({ path: info.outputPath('cleared.png') });
  await page.keyboard.press('Escape');
  await expect(input).not.toHaveAttribute('aria-keyshortcuts');
  await expect(input).not.toHaveAttribute('aria-describedby');
  await expect(card.locator('kbd')).toHaveCount(0);
  await expect(createThreadButton(page)).not.toHaveAttribute('aria-keyshortcuts');
  await expect(createThreadButton(page)).toHaveAccessibleDescription('新建会话');
  await input.press('Meta+Enter');
  await composer(page).press('Meta+Alt+N');
  await expect(input).toHaveValue('待提交的项目');

  const other = await context.newPage();
  await other.addInitScript(() =>
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }),
  );
  await other.goto('/');
  await openSidebarSettings(other);
  await expect(shortcuts(other).getByText('未绑定')).toHaveCount(2);
  await answer(other).click();
  await other.keyboard.press('Meta+Alt+N');
  await expect(input).toHaveAttribute('aria-keyshortcuts', 'Meta+Alt+N');
  await shortcuts(other).getByRole('button', { name: '恢复「新建会话」默认快捷键' }).click();
  await expect(shortcuts(other).getByRole('alert')).toContainText('已用于「提交自由回答」');
  await expect(session(other)).toHaveText('未绑定');
  await shortcuts(other).getByRole('button', { name: '恢复「提交自由回答」默认快捷键' }).click();
  await expect(input).toHaveAttribute('aria-keyshortcuts', 'Meta+Enter');
  await expect(createThreadButton(page)).not.toHaveAttribute('aria-keyshortcuts');
  await shortcuts(other).getByRole('button', { name: '全部恢复默认' }).click();
  await expect(createThreadButton(page)).toHaveAttribute('aria-keyshortcuts', 'Meta+Alt+N');
  await other.close();
  await input.press('Meta+Enter');
  await expect(card).toContainText('已发送回答');
});

test.describe('phone', () => {
  test.use({
    userAgent: devices['iPhone 13'].userAgent,
    viewport: devices['iPhone 13'].viewport,
    isMobile: true,
    hasTouch: true,
  });
  test('general settings keep button-only answers on mobile', async ({ page }, info) => {
    await open(page, 'iPhone');
    const dialog = await openSidebarSettings(page);
    await expect(shortcuts(page)).toContainText('使用发送按钮');
    await expect(answer(page)).toHaveCount(0);
    await expect(session(page)).toBeInViewport();
    await dialog.screenshot({ path: info.outputPath('mobile.png') });
    await page.setViewportSize({ width: 320, height: 568 });
    await expect(session(page)).toBeInViewport();
    expect(
      await dialog.locator('.settings-content').evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
  });
});

test('narrow desktop keeps both actions usable in all four languages', async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await open(page, 'Win32');
  const dialog = await openSidebarSettings(page);
  const selector = dialog.locator('.language-selector [role="combobox"]');
  for (const [locale, language] of [
    ['zh-Hans', '简体中文'],
    ['en', 'English'],
    ['ja', '日本語'],
    ['ko', '한국어'],
  ] as const) {
    if (locale !== 'zh-Hans') {
      await selector.click();
      await page.getByRole('option', { name: language, exact: true }).click();
    }
    await expect(selector).toHaveAttribute('data-value', locale);
    const rows = dialog.locator('.shortcut-row');
    await expect(rows).toHaveCount(2);
    for (const row of await rows.all()) {
      const size = await row.evaluate((el) => {
        const label = el.querySelector('span')!;
        const range = document.createRange();
        range.selectNodeContents(label);
        return {
          lines: range.getClientRects().length,
          fits: el.scrollWidth <= el.clientWidth,
          buttons: [...el.querySelectorAll('button')].every(
            (btn) => btn.offsetWidth >= 40 && btn.offsetHeight >= 40,
          ),
        };
      });
      expect(size).toEqual({ lines: 1, fits: true, buttons: true });
    }
    await page.mouse.move(0, 0);
    await dialog.screenshot({ path: info.outputPath('narrow-' + locale + '.png') });
  }
});

test('blocked storage and missing popover selectors keep custom shortcuts usable in this tab', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'covro.shortcuts.v1') throw new DOMException('Blocked', 'QuotaExceededError');
      save.call(this, key, value);
    };
    const supports = CSS.supports.bind(CSS);
    CSS.supports = (property: string, value?: string) => {
      if (property.includes(':popover-open')) return false;
      return value === undefined ? supports(property) : supports(property, value);
    };
    const query = Document.prototype.querySelector;
    document.querySelector = function (selector: string) {
      if (selector.includes(':popover-open')) throw new DOMException('Unsupported', 'SyntaxError');
      return query.call(this, selector);
    };
  });
  await open(page);
  await saveConversationHistory(page);
  const dialog = await openSidebarSettings(page);
  await session(page).click();
  await page.keyboard.press('Meta+Alt+Y');
  await expect(shortcuts(page).getByRole('alert')).toContainText('仅在当前页面生效');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await composer(page).press('Meta+Alt+Y');
  await expect(page.getByTestId('workspace-start')).toBeVisible();
  await page.reload();
  await expect(createThreadButton(page)).toHaveAttribute('aria-keyshortcuts', 'Meta+Alt+N');
});
