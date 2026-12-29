import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { EffectiveInstructions } from '../../src/shared/instructions';
import {
  confirmCompatibility,
  controlRuntime,
  projectGroup,
  saveConversationHistory,
  testOrigin,
} from './helpers';

test('rules, reassignment and exit only change the matching team layers', async ({
  page,
  request,
}) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await saveConversationHistory(page);
  const leaderThreadId = await page.evaluate(() =>
    localStorage.getItem('codex-web.selected:fixture'),
  );
  await projectGroup(page).getByRole('button', { name: '新建会话', exact: true }).click();
  await saveConversationHistory(page);
  const member = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  expect(member).not.toBe(leaderThreadId);
  const instructions = '/api/threads/' + member + '/instructions';
  const layers = async () =>
    ((await (await request.get(instructions + '/effective')).json()) as EffectiveInstructions)
      .layers;
  const headers = { Origin: testOrigin };
  const receipt = await request.post(instructions, {
    headers,
    data: { expectedVersion: 0, content: '个人约定', enabled: true },
  });
  expect(receipt.ok()).toBeTruthy();
  async function command(data: object) {
    const response = await request.post('/api/teams', {
      headers,
      data: { ...data, requestKey: randomUUID() },
    });
    expect(response.ok(), await response.text()).toBeTruthy();
    return response.json();
  }
  await command({ type: 'setEnabled', enabled: true, expectedVersion: 0 });
  const { teamId } = await command({
    type: 'createTeam',
    name: '版本验收',
    leaderThreadId,
    memberThreadIds: [],
  });
  await page.reload();
  await page.locator('.teams-entry:not(.leader-entry):visible').first().click();
  const manage = page.locator('.teams-manage');
  await manage.click();
  const editor = page.locator('.teams-editor');
  await editor.locator('.teams-option:enabled').click();
  const duty = editor.locator('.teams-duty').last();
  await duty.locator('summary').click();
  await duty.getByLabel('岗位').fill('测试');
  await duty.getByLabel('职责').fill('手机验收');
  const save = editor.locator('button[type=submit]');
  await save.click();
  await expect(editor).toHaveCount(0);
  const original = await layers();
  const before = original.find((l) => l.scope === 'team' && l.teamId === teamId);
  expect(before?.isDefault).toBe(true);
  expect(original).toContainEqual(
    expect.objectContaining({ scope: 'role', role: '测试', content: '手机验收' }),
  );
  await manage.click();
  await editor.getByRole('button', { name: '协作规则' }).click();
  const rules = editor.locator('.instruction-editor');
  await expect(rules.getByRole('textbox')).toHaveValue(before!.content);
  await rules.getByRole('textbox').fill('先核对接口，再联调。');
  const saveRules = rules.getByRole('button', { name: '保存', exact: true });
  await saveRules.click();
  await expect(rules).toContainText('已保存 · v1');
  await page.keyboard.press('Escape');
  await duty.locator('summary').click();
  await duty.getByLabel('岗位').fill('设计');
  await duty.getByLabel('职责').fill('桌面验收');
  await expect(duty.locator('dd')).toHaveText(['测试 · 手机验收', '设计 · 桌面验收']);
  await save.click();
  await expect(editor).toHaveCount(0);
  const changed = await layers();
  expect(changed).toContainEqual(
    expect.objectContaining({ scope: 'team', teamId, content: '先核对接口，再联调。' }),
  );
  expect(changed).toContainEqual(
    expect.objectContaining({ scope: 'role', teamId, role: '设计', content: '桌面验收' }),
  );
  await manage.click();
  await editor.getByRole('button', { name: '协作规则' }).click();
  await rules.getByRole('button', { name: '恢复默认' }).click();
  await saveRules.click();
  await expect(rules).toContainText('已保存 · v2');
  expect(await layers()).toContainEqual(
    expect.objectContaining({ scope: 'team', teamId, isDefault: true, content: before!.content }),
  );
  await page.keyboard.press('Escape');
  await editor.getByRole('button', { name: /移除/ }).last().click();
  await save.click();
  await expect(editor).toHaveCount(0);
  const after = await layers();
  expect(after).toEqual(original.filter((layer) => layer.teamId !== teamId));
  expect(after).toContainEqual(
    expect.objectContaining({ scope: 'session', content: '个人约定', version: 1 }),
  );
});
