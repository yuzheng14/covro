import { test, expect } from '@playwright/test';
import type { TeamReceipt, TeamsSnapshot } from '../../src/shared/teams';
import {
  confirmCompatibility,
  controlRuntime,
  projectGroup,
  saveConversationHistory,
} from './helpers';

test('fixture gateway and DB dispatch a recorded task across projects exactly once', async ({
  page,
  request,
}) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await saveConversationHistory(page);
  const lead = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  await projectGroup(page, '另一个项目')
    .getByRole('button', { name: '新建会话', exact: true })
    .click();
  await saveConversationHistory(page);
  const owner = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture-other'));
  expect(lead).toBeTruthy();
  expect(owner).toBeTruthy();
  expect(owner).not.toBe(lead);
  const post = (payload: Record<string, unknown>): Promise<TeamReceipt> =>
    page.evaluate(async (body) => {
      const r = await fetch('/api/teams', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ requestKey: crypto.randomUUID(), ...body }),
      });
      const result = await r.json();
      if (!r.ok) throw new Error('Team command failed ' + r.status + ' ' + result.error?.code);
      return result;
    }, payload);
  const read = (): Promise<TeamsSnapshot> =>
    page.evaluate(async () => (await fetch('/api/teams')).json());
  const status = await page.evaluate(async () => (await fetch('/api/teams/status')).json());
  await post({ type: 'setEnabled', expectedVersion: status.version, enabled: true });
  const { teamId } = await post({
    type: 'createTeam',
    name: '示例协作',
    leaderThreadId: lead,
    memberThreadIds: [owner],
  });
  const parent = await post({ type: 'createTask', teamId, title: '发布', assigneeThreadId: lead });
  const upstream = await post({
    type: 'createTask',
    teamId,
    title: '合并',
    parentTaskId: parent.taskId,
    assigneeThreadId: lead,
  });
  const child = await post({
    type: 'createTask',
    teamId,
    title: '指南',
    parentTaskId: parent.taskId,
    assigneeThreadId: owner,
    deliverable: '双语',
    dependencies: [{ taskId: upstream.taskId, milestone: 'merged' }],
  });
  // Workspace polling stops while disabled. Reload the app to observe a new experiment.
  await page.reload();
  await page.locator('.teams-entry:visible').click();
  await page.getByRole('button', { name: '发布', exact: true }).click();
  await page.getByRole('button', { name: '指南', exact: true }).click();
  const row = page.getByRole('article', { name: '指南' });
  await expect(row).toContainText('缺少依据');
  await expect(row.locator('.tb-send')).toHaveCount(0);
  await row.locator('.tb-target').click();
  await page.getByRole('button', { name: '编辑任务「合并」' }).click();
  const editor = page.locator('.team-board-dialog');
  await editor.getByText('添加依据').click();
  await editor.getByLabel('依据链接').fill('https://example.org/merge/9');
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await page.locator('.tb-back').click();
  await page.getByRole('button', { name: '指南', exact: true }).click();
  await expect(row.locator('.tb-send')).toBeVisible();
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/teams') && r.method() === 'POST') writes.push(r.postDataJSON().type);
  });
  await row.locator('.tb-send').click();
  await page.getByRole('button', { name: '确认交办' }).click();
  await expect(row).toContainText('已送达');
  await expect(row).toContainText('待接手');
  expect(writes).toEqual(['dispatchTask']);
  expect(
    (await read()).teams
      .find((team) => team.id === teamId)
      ?.tasks.find((t) => t.id === child.taskId),
  ).toMatchObject({
    assigneeThreadId: owner,
    status: 'assigned',
    dispatch: { status: 'delivered', accepted: false },
  });
  await expect(row.locator('.tb-send')).toHaveCount(0);
});
