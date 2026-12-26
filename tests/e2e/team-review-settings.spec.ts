import { test, expect } from '@playwright/test';
import type { TeamReceipt } from '../../src/shared/teams';
import { confirmCompatibility, controlRuntime, saveConversationHistory } from './helpers';

test('keeps ready notices opt-in, saves a pause and reads only the requested activity', async ({
  page,
  request,
}) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await saveConversationHistory(page);
  const leader = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  expect(leader).toBeTruthy();
  const post = (command: Record<string, unknown>): Promise<TeamReceipt> =>
    page.evaluate(async (data) => {
      const response = await fetch('/api/teams', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...data, requestKey: crypto.randomUUID() }),
      });
      if (!response.ok) throw new Error('Teams write failed ' + response.status);
      return response.json();
    }, command);
  const status = await page.evaluate(async () => (await fetch('/api/teams/status')).json());
  await post({ type: 'setEnabled', enabled: true, expectedVersion: status.version });
  const { teamId } = await post({
    type: 'createTeam',
    name: 'Checks',
    memberThreadIds: [],
    leaderThreadId: leader,
    autoReview: true,
  });
  const { taskId } = await post({
    type: 'createTask',
    title: 'Build',
    teamId,
    assigneeThreadId: leader,
  });
  await post({
    type: 'createTask',
    title: 'Verification',
    teamId,
    assigneeThreadId: leader,
    dependencies: [{ taskId, milestone: 'merged' }],
  });
  await page.setViewportSize({ width: 320, height: 680 });
  await page.reload();
  let history = 0;
  page.on('request', (req) => {
    if (req.url().includes('/reviews?history=1')) history++;
  });
  await page.getByRole('button', { name: 'Teams', exact: true }).click();
  const manage = page.locator('.teams-manage');
  await manage.click();
  const editor = page.locator('.teams-editor');
  const settings = editor.locator('.review-settings');
  const ready = settings.getByRole('switch', { name: /前置条件/ });
  const pause = settings.getByRole('radio', { name: '暂停' });
  const enabled = settings.getByRole('radio', { name: '开启' });
  const limit = settings.getByRole('spinbutton');
  await expect(ready).not.toBeChecked();
  await ready.press('Space');
  await expect(enabled).toBeChecked();
  await enabled.press('ArrowRight');
  await expect(pause).toBeChecked();
  await limit.fill('2');
  await editor.locator('button[type=submit]').click();
  await expect(editor).toHaveCount(0);
  await post({
    type: 'updateTask',
    teamId,
    taskId,
    expectedVersion: 1,
    evidence: [{ milestone: 'merged', url: 'https://example.org/build' }],
  });
  await page.reload();
  await page.getByRole('button', { name: 'Teams', exact: true }).click();
  await manage.click();
  await expect(pause).toBeChecked();
  await expect(ready).toBeChecked();
  await expect(limit).toHaveValue('2');
  await expect(settings.getByRole('status')).toContainText('今日剩余 2 次');
  expect(history).toBe(0);
  await settings.locator('summary').press('Enter');
  await expect(settings.getByRole('listitem')).toContainText('Verification');
  await expect(settings.getByRole('listitem')).toContainText('已跳过 · 已暂停');
  expect(history).toBe(1);
  expect(
    await editor.locator('.teams-fields').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await pause.press('ArrowLeft');
  await expect(enabled).toBeChecked();
  await expect(ready).toBeChecked();
  await expect(limit).toHaveValue('2');
  await editor.locator('button[type=submit]').click();
  await expect(editor).toHaveCount(0);
  await manage.click();
  await expect(enabled).toBeChecked();
  await expect(ready).toBeChecked();
  await expect(limit).toHaveValue('2');
  await page.keyboard.press('Escape');
  await expect(editor).toHaveCount(0);
});
