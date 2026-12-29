import { test, expect, type Page } from '@playwright/test';
import {
  confirmCompatibility,
  controlRuntime,
  openSidebarSettings,
  saveConversationHistory,
  testOrigin,
} from './helpers';

async function open(page: Page, scope: 'instance' | 'session') {
  if (scope === 'instance') {
    const dialog = await openSidebarSettings(page, 'ai');
    await expect(dialog.getByRole('button', { name: '全局指令', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: '实例通用指令' }).click();
  } else {
    await page.locator('.topbar-more').click();
    await page.getByRole('button', { name: '本会话指令' }).click();
  }
  const editor = page.locator('.instruction-editor');
  await expect(editor.getByRole('textbox')).toBeVisible();
  expect(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  return editor;
}

for (const width of [1360, 390]) {
  test(`scoped edits survive restart and concurrent saves preserve drafts at ${width}px`, async ({
    page,
    request,
  }) => {
    await controlRuntime(request, { reset: true });
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/');
    await confirmCompatibility(page);
    await saveConversationHistory(page);
    const threadId = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
    expect(threadId).toBeTruthy();
    const paths = {
      instance: '/api/instructions/instance',
      session: `/api/threads/${threadId}/instructions`,
    };
    for (const scope of ['session', 'instance'] as const) {
      const editor = await open(page, scope);
      await editor.getByRole('textbox').fill('Saved ' + scope);
      const save = editor.getByRole('button', { name: '保存', exact: true });
      await save.click();
      await expect(editor).toContainText('已保存 · v1');
      await editor.getByRole('switch').click();
      await save.click();
      await expect(editor).toContainText('已保存 · v2');
      await page.keyboard.press('Escape');
    }
    await controlRuntime(request, { restart: true });
    await page.reload();
    await confirmCompatibility(page);
    for (const scope of ['session', 'instance'] as const) {
      const editor = await open(page, scope);
      await expect(editor.getByRole('textbox')).toHaveValue('Saved ' + scope);
      await expect(editor.getByRole('switch')).not.toBeChecked();
      const save = editor.getByRole('button', { name: '保存', exact: true });
      await editor.getByRole('textbox').fill('Local draft');
      const other = await request.post(paths[scope], {
        headers: { Origin: testOrigin },
        data: { expectedVersion: 2, content: 'Other edit', enabled: true },
      });
      expect(other.ok()).toBe(true);
      await save.click();
      await expect(editor.getByRole('alert')).toContainText('草稿已保留');
      await expect(editor.getByRole('textbox')).toHaveValue('Local draft');
      await expect(save).toBeDisabled();
      if (scope === 'session') {
        const session = editor.locator('.instruction-layer').filter({ hasText: '本会话指令' });
        await session.locator('summary').click();
        await expect(session.locator('.instruction-detail')).toContainText('v3');
        await expect(editor).not.toContainText('已在别处更改');
      }
      await editor.getByRole('button', { name: '重新加载' }).click();
      await page.getByRole('button', { name: '放弃修改' }).click();
      await expect(editor.getByRole('textbox')).toHaveValue('Other edit');
      await expect(editor.getByRole('switch')).toBeChecked();
      await editor.getByRole('button', { name: '清空' }).click();
      await save.click();
      await expect(editor).toContainText('已保存 · v4');
      expect(await (await request.get(paths[scope])).json()).toMatchObject({
        content: '',
        version: 4,
        enabled: true,
      });
      await page.keyboard.press('Escape');
    }
  });
}

test('show the current effective layers and never infer verification from a successful save', async ({
  page,
  request,
}) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await saveConversationHistory(page);
  let status = 'pending';
  await page.route('**/instructions/effective', async (route) => {
    const response = await route.fetch();
    const snapshot = await response.json();
    await route.fulfill({ json: { ...snapshot, status } });
  });
  const editor = await open(page, 'session');
  const layers = editor.locator('.instruction-layers');
  await editor.getByRole('textbox').fill('Only here');
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).toContainText('已保存 · v1');
  await expect(layers).toContainText('待加载');
  await expect(
    layers.locator('.instruction-layer summary').filter({ hasText: /v[0-9]/ }),
  ).toHaveCount(0);
  await layers.getByText('本会话指令', { exact: true }).click();
  await expect(layers.locator('.instruction-detail:visible')).toContainText('v1');
  await expect(layers.getByText('Only here')).toBeVisible();
  status = 'verified';
  await layers.locator('button[aria-label]').last().click();
  await expect(layers).toContainText('已核对');
  status = 'unavailable';
  await layers.locator('button[aria-label]').last().click();
  await expect(layers.locator('.instruction-verification')).toHaveText('未核对');
  const revision = layers.locator('.instruction-revision');
  await expect(revision).toBeHidden();
  const header = layers.locator('.instruction-heading');
  const [statusY, refreshY] = await header
    .locator('button')
    .evaluateAll((nodes) => nodes.map((n) => n.getBoundingClientRect().top + n.clientHeight / 2));
  expect(Math.abs(statusY! - refreshY!)).toBeLessThan(2);
  await layers.locator('.instruction-verification').click();
  await expect(revision).toContainText('MCP 不可用 · 未核对');
  await expect(revision.locator('code')).toBeVisible();
  await expect(layers).not.toContainText('已核对');
});
