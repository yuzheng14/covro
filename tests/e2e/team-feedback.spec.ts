import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import type { TeamReceipt, TeamsSnapshot } from '../../src/shared/teams';
import { confirmCompatibility, controlRuntime, saveConversationHistory } from './helpers';

async function setup(page: Page) {
  await controlRuntime(page.request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await saveConversationHistory(page);
  const leaderThreadId = await page.evaluate(() =>
    localStorage.getItem('codex-web.selected:fixture'),
  );
  const rename = await page.request.post('/api/threads/' + leaderThreadId + '/rename', {
    headers: { Origin: new URL(page.url()).origin },
    data: { clientOperationId: randomUUID(), name: '移动端验证' },
  });
  expect(rename.ok()).toBe(true);
  const read = async (): Promise<TeamsSnapshot> => (await page.request.get('/api/teams')).json();
  async function post(data: Record<string, unknown>): Promise<TeamReceipt> {
    const response = await page.request.post('/api/teams', {
      headers: { Origin: new URL(page.url()).origin },
      data: { requestKey: randomUUID(), ...data },
    });
    expect(response.status(), await response.text()).toBe(200);
    return response.json();
  }
  const before = await read();
  if (!before.enabled)
    await post({ type: 'setEnabled', enabled: true, expectedVersion: before.version });
  const { teamId } = await post({
    type: 'createTeam',
    name: '移动端体验',
    leaderThreadId,
    memberThreadIds: [],
  });
  const create = async (title: string) => {
    const { taskId } = await post({
      type: 'createTask',
      teamId,
      title,
      assigneeThreadId: leaderThreadId,
    });
    return { teamId, taskId };
  };
  return { read, post, create, teamId };
}

async function capture(page: Page, name: string) {
  expect(
    await page
      .locator('dialog[open]')
      .last()
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  if (process.env.TEAM_SCREENSHOTS)
    await page.screenshot({
      animations: 'disabled',
      path: process.env.TEAM_SCREENSHOTS + '/' + name + '.png',
    });
}

test('keeps the #648 device check separate from a decision across phone and desktop', async ({
  page,
}) => {
  const { read, post, create, teamId } = await setup(page);
  const check = await create('#648 · Android Edge 键盘');
  const choice = await create('发布计划');
  await post({
    type: 'updateTask',
    ...check,
    expectedVersion: 1,
    status: 'blocked',
    waiting: { kind: 'user', audience: 'leader', reason: '复测键盘收起后的输入框位置' },
  });
  await post({
    type: 'setWaitingAudience',
    ...check,
    expectedVersion: 2,
    audience: 'user',
    requestType: 'acceptance',
    acceptance: {
      steps: '在 Android Edge 用中文输入，旋转屏幕，收起键盘并切换底栏。',
      expected: '输入框贴合底栏，文字完整可见。',
    },
  });
  await post({
    type: 'updateTask',
    ...choice,
    expectedVersion: 1,
    status: 'blocked',
    waiting: {
      kind: 'user',
      audience: 'user',
      requestType: 'decision',
      reason: '选择首批试用渠道',
      options: ['开发版', '正式版'],
    },
  });
  await page.reload();
  const entry = page.locator('.leader-entry');
  await expect(entry).toContainText('2 项等你');
  await entry.click();
  const panel = page.locator('.leader-inbox');
  await panel.locator('.tf-filters button').first().click();
  await expect(panel.locator('.brief-summary:visible')).toHaveCount(2);
  await expect(panel.locator('.brief-summary:visible').first()).toContainText('待验收');
  await expect(panel.locator('.brief-summary:visible').last()).toContainText('待决定');
  await panel.locator('.brief-summary:visible').first().press('Enter');
  await capture(page, '01-requests-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await panel.getByRole('button', { name: '提交反馈' }).click();
  const dialog = panel.locator('dialog').last();
  const save = dialog.getByRole('button', { name: '仅记录' });
  await expect(save).toBeDisabled();
  await dialog.getByText('验收通过').click();
  await expect(save).toBeEnabled();
  await dialog.getByText('发现异常').click();
  await expect(save).toBeDisabled();
  await dialog.getByLabel('异常现象').fill('横屏收起键盘后，底栏遮住了最后一行。');
  await expect(dialog.locator('[aria-pressed=true]')).toHaveText('发现异常');
  const sheet = await dialog.boundingBox();
  expect(sheet!.y).toBeGreaterThan(32);
  expect(sheet!.y + sheet!.height).toBeCloseTo(844, 0);
  await capture(page, '01-feedback-phone');
  await page.setViewportSize({ width: 320, height: 680 });
  await capture(page, '01-feedback-320');
  await save.click();
  await expect(entry).toContainText('1 项等你');
  await panel.getByRole('button', { name: '回答', exact: true }).click();
  await dialog.getByRole('combobox').click();
  await page.getByRole('option', { name: '开发版' }).click();
  await save.click();
  await expect(entry).not.toContainText('等你');
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.reload();
  await entry.click();
  await expect(panel.getByRole('button', { name: '提交反馈' })).toHaveCount(0);
  await panel.getByRole('button', { name: /反馈待接手/ }).click();
  await expect(panel.locator('.tf-handler')).toHaveCount(2);
  await expect(panel.locator('.tf-handler').first()).toBeVisible();
  await expect(panel.locator('.tf-handler').first()).toContainText('待接手');
  await expect(panel).toContainText('请求 v3 · 答复 v4');
  const versions = panel.getByText('请求 v3 · 答复 v4', { exact: false }).first();
  await expect(versions).toBeHidden();
  await capture(page, '02-handler-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, '02-handler-phone');
  await panel.locator('.tf-receipt details summary').first().click();
  await expect(versions).toBeVisible();
  const tasks = (await read()).teams.find((t) => t.id === teamId)!.tasks;
  expect(tasks.map((t) => t.decisions)).toMatchObject([
    [{ outcome: 'issue', answer: '横屏收起键盘后，底栏遮住了最后一行。' }],
    [{ answer: '开发版' }],
  ]);
});

test('opens the selected delivery in the task and briefing after later revisions and a report', async ({
  page,
}) => {
  const { post, read, create, teamId } = await setup(page);
  const task = await create('移动端键盘修订说明');
  const draft = {
    type: 'publishResult',
    ...task,
    expectedTaskVersion: 1,
    audience: 'user',
    title: '操作说明 · 草案',
    summary: '草案内容',
  };
  const { resultId } = await post(draft);
  const summary = '用中文输入并旋转屏幕，收起键盘后，最后一行仍完整可见。';
  await post({ ...draft, resultId, expectedVersion: 1, title: '操作说明 · 修订版', summary });
  await post({
    ...draft,
    resultId,
    expectedVersion: 2,
    title: '操作说明 · 补充材料',
    summary: '其他设备的测试步骤。',
  });
  await page.reload();
  await page.locator('.teams-entry:not(.leader-entry):visible').click();
  await page.locator('.tb-row').filter({ hasText: '移动端键盘修订说明' }).click();
  const detail = page.locator('.tb-current');
  await expect(detail.locator('.td-final')).toHaveCount(0);
  await detail.getByRole('button', { name: /操作说明 · 补充材料/ }).click();
  const dialog = page.locator('.team-board-dialog').last();
  await expect(dialog.locator('.tb-copy')).toContainText('已读');
  await dialog.getByRole('button', { name: '历史版本' }).click();
  await dialog.getByRole('combobox').click();
  await page.getByRole('option', { name: '第 2 版' }).click();
  await expect(dialog.locator('.tb-summary')).toHaveText(summary);
  await capture(page, '03-select-desktop');
  await dialog.getByRole('button', { name: '设为最终成果' }).click();
  await expect(dialog.locator('.tb-final')).toHaveText('最终成果 · v2');
  await page.keyboard.press('Escape');
  await expect(detail.locator('.td-final')).toContainText('操作说明 · 修订版');
  await expect(detail.getByRole('button', { name: /操作说明 · 补充材料/ })).toBeFocused();
  await post({ type: 'updateTask', ...task, expectedVersion: 2, status: 'done' });
  await post({
    ...draft,
    expectedTaskVersion: 3,
    title: '测试报告',
    summary: '已记录两组尺寸的验证结果。',
  });
  await page.reload();
  await page.locator('.teams-entry:not(.leader-entry):visible').click();
  await detail.locator('.tb-back').click();
  await page.locator('.tv-closed').click();
  await expect(page.locator('.tv-delivery')).toContainText('操作说明 · 修订版');
  await page.locator('.tb-row').filter({ hasText: '移动端键盘修订说明' }).click();
  await expect(detail.locator('.td-final')).toContainText('最终成果 · v2');
  await expect(detail.locator('.forYou')).toContainText('测试报告');
  await expect(detail.locator('.forYou')).toContainText('操作说明 · 补充材料');
  await capture(page, '03-final-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, '03-final-phone');
  await detail.locator('.td-final button').press('Enter');
  await expect(dialog.locator('.tb-summary')).toHaveText(summary);
  await capture(page, '03-revision-phone');
  await page.keyboard.press('Escape');
  await expect(detail.locator('.td-final button')).toBeFocused();
  await page.reload();
  await page.locator('.leader-entry').click();
  await page
    .locator('.leader-inbox')
    .getByRole('button', { name: /最终成果 · v2/ })
    .click();
  await expect(dialog.locator('.tb-summary')).toHaveText(summary);
  await expect(dialog.getByRole('button', { name: '取消指定' })).toHaveCount(0);
  const team = (await read()).teams.find((t) => t.id === teamId)!;
  expect(team.tasks[0]).toMatchObject({ status: 'done', finalResult: { resultId, version: 2 } });
  expect(team.results.find((r) => r.title === '测试报告')!.readVersion).toBe(0);
});

test.describe('touch verification', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 320, height: 680 } });
  test('routes an internal question to verification and keeps localized forms usable', async ({
    page,
  }) => {
    const { post, create, read, teamId } = await setup(page);
    const task = await create('Edge · #648');
    await post({
      ...task,
      type: 'updateTask',
      status: 'blocked',
      expectedVersion: 1,
      waiting: { kind: 'user', audience: 'leader', reason: '复测键盘收起后的输入框位置' },
    });
    await page.reload();
    await page.locator('.teams-entry:not(.leader-entry):visible').tap();
    await page.locator('.tb-row').filter({ hasText: 'Edge · #648' }).tap();
    await page.locator('.handoffs > button').tap();
    await page.getByRole('button', { name: '交给用户验收' }).tap();
    const route = page.locator('.team-board-dialog').last();
    await route.getByLabel('测试步骤').fill('输入中文并收起键盘。');
    const send = route.getByRole('button', { name: '交给用户验收' });
    await expect(send).toBeDisabled();
    await route.getByLabel('预期现象').fill('最后一行保持可见。');
    await expect(send).toBeEnabled();
    await expect(send).toHaveCSS('color', 'rgb(255, 255, 255)');
    await capture(page, '01-route-320');
    await send.tap();
    await expect(page.locator('.td-action')).toContainText('待验收');
    for (const [locale, feedback] of [
      ['en', 'Give feedback'],
      ['ja', '結果を報告'],
      ['ko', '결과 제출'],
    ] as const) {
      await page.evaluate((value) => {
        localStorage.setItem('covro.locale', value);
        localStorage.setItem('covro.theme', 'dark');
      }, locale);
      await page.reload();
      await page.locator('.leader-entry').tap();
      await page.getByRole('button', { name: feedback }).tap();
      await expect(page.locator('.tf-verdict button')).toHaveCount(2);
      await capture(page, '01-check-' + locale + '-320');
    }
    await page.locator('.tf-verdict button').first().tap();
    await page.locator('.tf-decision .tb-actions button').first().tap();
    await expect(page.locator('.tf-decision')).toHaveCount(0);
    const result = (await read()).teams.find((team) => team.id === teamId)!.tasks[0]!;
    expect(result).toMatchObject({
      status: 'assigned',
      decisionPending: true,
      decisions: [{ outcome: 'passed' }],
    });
  });
});

test('shows only the latest public snapshot and closes finished work without read receipts', async ({
  page,
}) => {
  const { post, read, create, teamId } = await setup(page);
  let requests = 0;
  page.on('request', (req) => {
    if (
      req.method() === 'POST' &&
      req.url().endsWith('/api/teams/page') &&
      req.postDataJSON()?.kind === 'progress'
    )
      requests++;
  });
  const finished = await create('0.34.0 · 移动端预览');
  const live = await create('0.35.0 · 团队工作台');
  const review = await create('发布计划');
  for (const task of [finished, live]) {
    for (const [index, nextStep] of [
      '完成 25% · 整理交互流程',
      '完成 50% · 接通数据，正在验证手机布局',
    ].entries()) {
      await post({
        type: 'updateTask',
        ...task,
        expectedVersion: index + 1,
        status: 'in_progress',
        nextStep,
      });
      await post({
        type: 'publishResult',
        ...task,
        expectedTaskVersion: index + 2,
        audience: 'user',
        title: index ? '手机布局预览' : '第一版草图',
        summary: nextStep,
      });
    }
  }
  await post({ type: 'updateTask', ...finished, expectedVersion: 3, status: 'done' });
  await post({
    type: 'updateTask',
    ...review,
    expectedVersion: 1,
    status: 'blocked',
    waiting: {
      kind: 'user',
      audience: 'user',
      reason: '本周先发布预览版吗？',
      options: ['先发预览版', '等正式版'],
    },
  });
  await page.reload();
  await page.locator('.teams-entry:not(.leader-entry):visible').click();
  const overview = page.locator('.tv-overview');
  await expect(overview).toContainText('团队工作台');
  await capture(page, 'snapshot-desktop');
  await page.setViewportSize({ width: 390, height: 844 });
  await capture(page, 'snapshot-phone');
  await expect(overview).not.toContainText('0.34.0');
  await expect(overview).not.toContainText('第一版草图');
  await expect(overview).toContainText('手机布局预览');
  await expect(overview).toContainText('本周先发布预览版吗');
  const log = overview.getByRole('button', { name: '进度日志' });
  await expect(log).toHaveCount(1);
  expect(requests).toBe(0);
  await log.press('Enter');
  const entries = overview.locator('.tb-progress-log li .tb-next');
  await expect(entries).toHaveText([
    '完成 50% · 接通数据，正在验证手机布局',
    '完成 25% · 整理交互流程',
  ]);
  expect(requests).toBe(1);
  const summary = overview.locator('.tb-note').filter({ hasText: '完成 50%' });
  await expect(summary).toBeHidden();
  await capture(page, 'progress-phone');
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await overview.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 720 });
  await capture(page, 'progress-desktop');
  await log.press('Enter');
  await expect(entries).toHaveCount(0);
  await expect(summary).toBeVisible();
  await page.locator('.tv-closed').click();
  await expect(overview).toContainText('0.34.0');
  await expect(log).toHaveCount(1);
  const data = (await read()).teams.find((t) => t.id === teamId)!;
  expect(data.results.map((row) => row.readVersion)).toEqual([0, 0, 0, 0]);
});

test('shows progress without a result, then prioritizes a blocker over the log', async ({
  page,
}) => {
  const { post, create, read } = await setup(page);
  const task = await create('无障碍检查');
  const update = { type: 'updateTask', ...task };
  await post({ ...update, expectedVersion: 1, status: 'in_progress', nextStep: '已检查键盘导航' });
  await post({
    ...update,
    expectedVersion: 2,
    status: 'in_progress',
    nextStep: '已完成键盘导航，正在核对深色模式',
  });
  async function openBoard() {
    await page.reload();
    await page.locator('.teams-entry:not(.leader-entry):visible').click();
    await expect(page.locator('.tv-overview')).toContainText('无障碍检查');
  }
  await openBoard();
  const log = page.getByRole('button', { name: '进度日志' });
  const overview = page.locator('.tv-overview');
  await expect(overview).toContainText('正在核对深色模式');
  await expect(overview).not.toContainText('已检查键盘导航');
  await expect(overview.locator('.tv-delivery')).toHaveCount(0);
  await log.click();
  await expect(overview.locator('.tb-progress-log li')).toHaveCount(2);
  await overview.getByRole('button', { name: '无障碍检查', exact: true }).click();
  await log.click();
  await expect(page.locator('.tb-progress-log li')).toHaveCount(2);
  expect((await read()).unreadCount).toBe(0);
  await page.locator('.team-board').press('Escape');
  await expect(overview).toBeVisible();
  await post({
    ...update,
    expectedVersion: 3,
    status: 'blocked',
    waiting: { kind: 'other', target: '设计', reason: '等待配色确认' },
  });
  await openBoard();
  await expect(overview).toContainText('等待配色确认');
  await expect(log).toHaveCount(0);
  await expect(overview).not.toContainText('正在核对深色模式');
});
