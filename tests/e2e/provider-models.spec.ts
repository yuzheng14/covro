import { expect, test } from '@playwright/test';
import { CODEX_COMPATIBILITY } from '../../src/codex/compatibility';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  openModelSettings,
  openSidebarSettings,
  saveConversationHistory,
} from './helpers';

test.skip(CODEX_COMPATIBILITY.recommended !== '0.178.0', 'Requires the target protocol layer');

test('uses the session provider for model and effort choices, without changing new-session defaults', async ({
  page,
  request,
}) => {
  await controlRuntime(request, {
    reset: true,
    fixtureOptions: {
      modelProvider: 'current',
      configModel: 'current-only',
      threadModelProviders: ['old'],
      modelPageSize: 1,
      providerModels: {
        current: [{ id: 'current-only', efforts: ['low'], tiers: ['fast'] }],
        old: [
          { id: 'old-model', efforts: ['medium'] },
          { id: 'old-alternative', efforts: ['high'] },
        ],
      },
    },
  });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await openModelSettings(page);
  await page.getByRole('combobox', { name: '模型', exact: true }).click();
  await expect(page.getByRole('option', { name: 'old-alternative', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'current-only', exact: true })).toHaveCount(0);
  await page.getByRole('option', { name: 'old-alternative', exact: true }).click();
  await expect(page.locator('.model-default-action')).toContainText(
    '此模型不支持 medium，已改用 high。',
  );
  await page.getByRole('button', { name: '设为新会话默认值' }).click();
  await expect(page.locator('.model-default-action')).toContainText('模型提供方与默认提供方不同');
  await expect(page.locator('.settings-defaults')).toHaveAttribute('data-state', 'threadOnly');
  await page.getByRole('combobox', { name: '推理强度', exact: true }).click();
  await expect(page.getByRole('option', { name: 'high', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'low', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.locator('.settings-speed')).toBeDisabled();
  await createEmptyThread(page);
  await openModelSettings(page);
  await page.getByRole('combobox', { name: '模型', exact: true }).click();
  await expect(page.getByRole('option', { name: 'current-only', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: 'old-alternative', exact: true })).toHaveCount(0);
});

test('keeps a failed provider catalog empty and reports unavailability on a narrow screen', async ({
  page,
  request,
}) => {
  await controlRuntime(request, {
    reset: true,
    fixtureOptions: {
      modelProvider: 'current',
      threadModelProviders: ['old'],
      providerModelFailure: 'old',
    },
  });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const message = '暂时无法读取此会话的模型选项。';
  const status = page.getByRole('status').filter({ hasText: message });
  await expect(status).toBeVisible();
  await expect(page.locator('.settings-model-toggle')).toHaveAccessibleDescription(/暂时无法读取/);
  await openModelSettings(page);
  await expect(page.getByRole('combobox', { name: '模型', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

const shared = 'shared-model';
const full = { id: shared, efforts: ['medium', 'ultra', 'persistent', 'future'] };
const limited = { id: shared, efforts: ['medium', 'ultra'] };
const options = {
  modelProvider: 'primary',
  configModel: shared,
  providerModels: {
    primary: [full, { id: 'other', efforts: ['low', 'medium'] }],
    limited: [limited],
  },
};
const persistent = { name: 'Persistent', exact: true };

test('Persistent stays separate from Ultra, applies next turn and respects the new model default', async ({
  page,
  request,
}) => {
  await controlRuntime(request, { reset: true, fixtureOptions: options });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  const input = page.getByRole('textbox', { name: '任务内容', exact: true });
  const send = page.getByRole('button', { name: '发送任务', exact: true });
  const effort = page.locator('.settings-effort');
  await input.fill('[approval] [title-fail]');
  await send.click();
  await expect(page.locator('.action-card')).toBeVisible();
  await openModelSettings(page);
  await effort.click();
  const option = page.getByRole('option', persistent);
  await expect(option).toHaveAccessibleDescription(/同一项长任务/);
  await expect(option.locator('svg.reasoning-gauge')).not.toHaveAttribute('data-progress', /.+/);
  await expect(option.locator('text')).toHaveCount(0);
  await expect(
    page.getByRole('option', { name: 'ultra', exact: true }).locator('svg.reasoning-gauge'),
  ).toHaveAttribute('data-progress', '1');
  await option.focus();
  await option.press('Enter');
  await expect(effort).toHaveAccessibleDescription(/Persistent.*下轮生效.*medium/);
  await expect(page.locator('.model-scope')).toContainText('仅本会话');
  await page.keyboard.press('Escape');
  await expect(page.locator('.settings-model-toggle')).toHaveAccessibleDescription(
    /Persistent.*长任务/,
  );
  await expect(page.locator('.settings-pending').first()).toContainText(
    '当前 shared-model / medium',
  );
  await page.getByRole('button', { name: '允许本次', exact: true }).click();
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  await page.reload();
  await expect(effort).toHaveAttribute('data-value', 'persistent');
  const sending = page.waitForRequest(
    (req) => req.method() === 'POST' && req.url().endsWith('/turns'),
  );
  await input.fill('继续 [title-fail]');
  await send.click();
  expect((await sending).postDataJSON().settings).toEqual({ reasoningEffort: 'persistent' });
  await expect(page.locator('.settings-pending')).toHaveCount(0);
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  await openModelSettings(page);
  await page.locator('.settings-model').click();
  await page.getByRole('option', { name: 'other', exact: true }).click();
  await expect(effort).toHaveAttribute('data-value', 'medium');
  await expect(page.locator('.model-default-action')).toContainText(
    '此模型不支持 Persistent，已改用 medium',
  );
  await effort.click();
  await expect(option).toHaveCount(0);
});

test('a restored draft cannot submit an effort removed from the same provider catalog', async ({
  page,
  request,
}, info) => {
  await controlRuntime(request, { reset: true, fixtureOptions: options });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await saveConversationHistory(page);
  await openModelSettings(page);
  const effort = page.locator('.settings-effort');
  await effort.click();
  await page.getByRole('option', persistent).click();
  await expect(page.locator('.model-scope')).toContainText('仅本会话');
  await controlRuntime(request, {
    restart: true,
    fixtureOptions: { ...options, providerModels: { primary: [limited] } },
  });
  await page.reload();
  await confirmCompatibility(page);
  await page.setViewportSize({ width: 320, height: 760 });
  await expect(page.locator('.settings-pending')).toContainText('当前模型不支持 Persistent');
  await expect(page.locator('.settings-pending')).not.toContainText('下次任务生效');
  const send = page.getByRole('button', { name: '发送任务', exact: true });
  await page.getByRole('textbox', { name: '任务内容', exact: true }).fill('继续');
  await expect(send).toBeDisabled();
  await page.screenshot({ path: info.outputPath('stale-effort.png') });
  await openModelSettings(page);
  await expect(effort).toHaveAttribute('aria-invalid', 'true');
  await effort.click();
  await expect(page.getByRole('option', persistent)).toHaveCount(0);
  await page.getByRole('option', { name: 'ultra', exact: true }).click();
  await expect(send).toBeEnabled();
  await expect(page.locator('.settings-pending')).toContainText('下次任务生效');
});

test('same model on another provider has no Persistent while AI defaults preserve unknown values and save Persistent', async ({
  page,
  request,
}, info) => {
  await controlRuntime(request, {
    reset: true,
    fixtureOptions: { ...options, threadModelProviders: ['limited'] },
  });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await openModelSettings(page);
  await page.locator('.settings-effort').click();
  await expect(page.getByRole('option', persistent)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await openSidebarSettings(page, 'ai');
  const effort = page.locator('#default-effort');
  await effort.click();
  await page.getByRole('option', { name: 'future', exact: true }).click();
  await expect(effort).toContainText('future');
  await expect(effort.locator('svg text')).toHaveText('?');
  await page.screenshot({ path: info.outputPath('unknown-effort.png') });
  await effort.click();
  await page.getByRole('option', persistent).click();
  await expect(effort).toHaveAccessibleDescription(/Persistent.*长任务/);
  await page.locator('#default-model').click();
  await page.getByRole('option', { name: 'other', exact: true }).click();
  await expect(effort).toContainText('使用模型默认强度');
  await expect(effort).toHaveAccessibleDescription(/不支持原强度/);
  await page.locator('#default-model').click();
  await page.getByRole('option', { name: shared, exact: true }).click();
  await effort.click();
  await page.getByRole('option', persistent).click();
  await page.getByRole('button', { name: '保存默认设置', exact: true }).click();
  await expect(page.locator('.global-defaults-dialog [role="status"]')).toContainText(
    '默认设置已保存',
  );
  expect((await (await request.get('/api/settings/defaults')).json()).settings).toMatchObject({
    model: shared,
    reasoningEffort: 'persistent',
  });
  await page.keyboard.press('Escape');
  await expect(page.locator('.settings-effort')).toHaveAttribute('data-value', 'medium');
  await createEmptyThread(page);
  await expect(page.locator('.settings-effort')).toHaveAttribute('data-value', 'persistent');
});

test('an open AI settings draft is rechecked when the global provider changes on reconnect', async ({
  page,
  request,
}) => {
  await controlRuntime(request, { reset: true, fixtureOptions: options });
  await page.goto('/');
  await confirmCompatibility(page);
  await openSidebarSettings(page, 'ai');
  const effort = page.locator('#default-effort');
  await effort.click();
  await page.getByRole('option', persistent).click();
  await controlRuntime(request, {
    restart: true,
    fixtureOptions: { ...options, modelProvider: 'limited' },
  });
  // A fresh fixture process requires confirmation above the still-open settings dialog.
  await page.getByRole('button', { name: '确认继续', exact: true }).click();
  await expect(effort).toHaveAttribute('aria-invalid', 'true');
  await expect(effort).toContainText('Persistent');
  await expect(page.locator('#default-effort-error')).toBeVisible();
  await expect(page.getByRole('button', { name: '保存默认设置', exact: true })).toBeDisabled();
  await effort.click();
  await expect(page.getByRole('option', persistent)).toHaveCount(0);
  await page.getByRole('option', { name: 'ultra', exact: true }).click();
  await expect(page.locator('#default-effort-error')).toHaveCount(0);
});
