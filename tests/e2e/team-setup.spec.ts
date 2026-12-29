import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { Team, TeamCommand, TeamTask } from '../../src/shared/teams';
import {
  confirmCompatibility,
  controlRuntime,
  saveConversationHistory,
  testOrigin,
} from './helpers';

test.beforeEach(async ({ page, request }) => {
  await controlRuntime(request, { reset: true });
  const enabled = await request.post('/api/teams', {
    headers: { Origin: testOrigin },
    data: {
      type: 'setEnabled',
      enabled: true,
      expectedVersion: 0,
      requestKey: randomUUID(),
    },
  });
  expect(enabled.ok()).toBeTruthy();
  await page.goto('/');
  await confirmCompatibility(page);
  await saveConversationHistory(page);
});

async function progress(page: Page) {
  await page.locator('.topbar-more').click();
  await page.getByRole('button', { name: '组队进度' }).click();
  return page.getByRole('dialog', { name: '组队进度' });
}

test('grant and revoke one named team without starting a turn or replacing the conversation', async ({
  page,
  request,
}) => {
  const threadId = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const read = async () => (await request.get('/api/teams/setup?threadId=' + threadId)).json();
  const draft = page.getByRole('textbox', { name: '任务内容', exact: true });
  await draft.fill('保留这条草稿');
  const setup = await progress(page);
  const grant = setup.getByRole('button', { name: '授权一次' });
  await expect(grant).toBeDisabled();
  await setup.getByLabel('团队名称').fill('  验收  ');
  await grant.click();
  await expect(setup).toContainText('已授权 · 验收');
  expect(await read()).toMatchObject({
    authorization: { name: '验收', projectId: 'fixture' },
    teams: [],
  });
  await page.keyboard.press('Escape');
  await expect(draft).toHaveValue('保留这条草稿');
  await progress(page);
  await setup.getByRole('button', { name: '撤销授权' }).click();
  await expect(grant).toBeVisible();
  expect(await read()).toMatchObject({ authorization: null, teams: [] });
  await page.keyboard.press('Escape');
  await expect(page.locator('.turn')).toHaveCount(1);
});

function roster(leaderThreadId: string): Team {
  const ids = [leaderThreadId, 'ui', 'api', 'check', 'docs'];
  const source = { threadId: leaderThreadId, projectId: 'fixture' };
  function assignment(id: string, title: string, status: TeamTask['status']): TeamTask {
    return {
      id,
      title,
      status,
      version: 3,
      assigneeThreadId: id,
      nextStep: '',
      waiting: null,
      source,
      dispatch: {
        assigneeThreadId: id,
        operationId: 'op-' + id,
        status: id === 'check' ? 'unknown' : 'failed',
        accepted: false,
      },
    };
  }
  return {
    id: 'release',
    version: 7,
    name: '发布验收',
    leaderThreadId,
    members: ids.map((threadId, i) => ({
      threadId,
      projectId: 'fixture',
      title: ['协调', '界面', '接口', '验收', '文档'][i]!,
      available: true,
      readiness:
        threadId === 'docs'
          ? { state: 'missing_role' }
          : { state: 'ready', revision: 'a'.repeat(64), status: 'pending' },
    })),
    memberRoles: [
      { threadId: 'ui', role: '前端', responsibility: '核对手机布局' },
      { threadId: 'docs', role: '文档' },
    ],
    tasks: [
      assignment('ui', '移动端布局', 'assigned'),
      assignment('check', '回归检查', 'assigned'),
      assignment('docs', '使用手册', 'assigned'),
      {
        ...assignment('api', '接口约定', 'blocked'),
        dispatch: undefined,
        waiting: { kind: 'other', target: '评审', reason: '等待接口字段确认' },
      },
      {
        ...assignment('worker', '准备测试', 'in_progress'),
        assigneeThreadId: 'api',
        dispatch: undefined,
      },
      {
        ...assignment('second', '拉取构建', 'in_progress'),
        assigneeThreadId: leaderThreadId,
        dispatch: undefined,
      },
    ],
    results: ['user', 'leader'].map((audience, i) => ({
      id: audience,
      title: i ? '内部消息' : '验收记录',
      version: 1,
      taskId: 'api',
      readVersion: 0,
      source,
      history: [],
      summary: '交付说明',
      audience: i ? 'leader' : 'user',
    })),
  };
}

for (const width of [1360, 390]) {
  test(`only retry the failed, ready assignee while other work continues at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
    const team = roster(id!);
    team.members[0]!.readiness!.status = 'verified';
    delete team.members[2]!.readiness!.status;
    const commands: TeamCommand[] = [];
    await page.route('**/api/teams/setup?*', (route) =>
      route.fulfill({ json: { enabled: true, authorization: null, teams: [team] } }),
    );
    await page.route('**/api/teams', (route) => {
      commands.push(route.request().postDataJSON());
      const task = team.tasks[0]!;
      task.dispatch = { ...task.dispatch!, status: 'unknown', operationId: 'new' };
      task.version++;
      return route.abort();
    });
    const setup = await progress(page);
    await expect(setup).toContainText('4 / 5 人就绪');
    const authorize = setup.getByRole('button', { name: '授权组队' });
    const name = setup.getByLabel('团队名称');
    await expect(authorize).toHaveAttribute('aria-expanded', 'false');
    await expect(name).toBeHidden();
    await authorize.press('Enter');
    await expect(setup.getByText('10 分钟内有效')).toBeVisible();
    await name.fill('版本验收');
    const geometry = await name.evaluate((el) => {
      const field = el.getBoundingClientRect();
      const panel = el.closest('.setup-authorization')!;
      const box = panel.getBoundingClientRect();
      return [
        field.left - box.left,
        box.right - field.right,
        parseFloat(getComputedStyle(panel).borderRadius) -
          parseFloat(getComputedStyle(el).borderRadius),
      ];
    });
    expect(geometry[0]).toBe(geometry[1]);
    expect(geometry[2]).toBe(geometry[0]);
    await authorize.click();
    await expect(name).toBeHidden();
    await authorize.click();
    await expect(name).toHaveValue('版本验收');
    await authorize.click();

    await expect(setup).toContainText('缺少岗位或职责');
    await expect(setup).toContainText('2 项执行中');
    await expect(setup).toContainText('等待接口字段确认');
    await expect(setup).not.toContainText('内部消息');
    const member = setup.getByRole('article').filter({ hasText: '核对手机布局' });
    const status = member.locator('summary');
    await expect(setup.locator('article summary')).toHaveText([
      '指令 · 已核对',
      '指令 · 待加载',
      '指令 · 暂时无法核对当前版本',
      '指令 · 待加载',
    ]);
    await expect(member.locator('code')).toBeHidden();
    await status.click();
    await expect(member.locator('code')).toBeVisible();
    await expect(member.locator('code')).toHaveText('a'.repeat(64));
    await status.click();
    await expect(member.locator('code')).toBeHidden();
    await expect(setup.getByText('交付说明')).toBeHidden();
    await setup.getByText('验收记录').click();
    await expect(setup.getByText('交付说明')).toBeVisible();
    const issues = setup.getByRole('button', { name: /项待处理/ });
    await issues.click();
    await expect(setup.getByText('准备测试')).toBeHidden();
    await expect(setup.getByText('移动端布局')).toBeVisible();
    await issues.click();
    await expect(setup.getByText('准备测试')).toBeVisible();
    const retry = setup.getByRole('button', { name: '重新交办' });
    await expect(retry).toHaveCount(1);
    await retry.click();
    team.members[1]!.readiness!.revision = 'b'.repeat(64);
    await expect(page.getByRole('button', { name: '确认交办' })).toBeDisabled({ timeout: 8500 });
    expect(commands).toEqual([]);
    await page.keyboard.press('Escape');
    await retry.click();
    await expect(page.getByRole('dialog', { name: '重新交办' })).toContainText('移动端布局');
    await page.getByRole('button', { name: '确认交办' }).click();
    await expect(member).toContainText('送达待核对');
    await member.getByRole('button', { name: '核对送达' }).click();
    await expect(retry).toHaveCount(0);
    expect(commands).toEqual([
      {
        type: 'dispatchTask',
        requestKey: expect.any(String),
        teamId: 'release',
        taskId: 'ui',
        expectedVersion: 3,
        instructionRevision: 'b'.repeat(64),
      },
    ]);
    expect(
      await setup.locator('.team-setup').evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
  });
}
