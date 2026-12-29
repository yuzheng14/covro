import { mockTeamPage } from './team-pages-fixture';
import { expect, test, type Page } from '@playwright/test';
import {
  teamCommandSchema,
  type Team,
  type TeamCommand,
  type TeamTask,
} from '../../src/shared/teams';
import { confirmCompatibility, controlRuntime } from './helpers';

const source = { threadId: 'editor', projectId: 'docs' };
const root: TeamTask = {
  id: 'guide',
  title: '发布指南',
  status: 'assigned',
  assigneeThreadId: 'editor',
  source,
  waiting: null,
  nextStep: '',
  version: 3,
};
const upstream: TeamTask = {
  ...root,
  id: 'api',
  title: '接口',
  parentTaskId: root.id,
  assigneeThreadId: 'author',
  status: 'done',
  evidence: [{ milestone: 'merged', url: 'https://example.org/pr', note: '检查已通过' }],
};
const downstream: TeamTask = {
  ...root,
  id: 'book',
  title: '使用手册',
  parentTaskId: root.id,
  deliverable: '中英双语',
  dependencies: [{ taskId: 'api', milestone: 'merged' }],
};
const team: Team = {
  id: 'release',
  name: '发版',
  version: 1,
  leaderThreadId: 'editor',
  members: [
    { ...source, title: '编辑', available: true },
    { threadId: 'author', projectId: 'app', title: '开发', available: true },
  ],
  results: [],
  tasks: [upstream, downstream, { ...root, openChildCount: 1 }],
};

test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

async function openBoard(page: Page, tasks = team.tasks) {
  const commands: TeamCommand[] = [];
  const snapshot = {
    enabled: true,
    version: 1,
    waitingCount: 0,
    unreadCount: 0,
    teams: [{ ...team, tasks }],
  };
  await page.route('**/api/teams**', (route) => {
    const response = mockTeamPage(route, snapshot);
    if (response) return response;
    const { teams: _teams, ...status } = snapshot;
    const req = route.request();
    if (req.method() === 'GET')
      return route.fulfill({ json: req.url().endsWith('/status') ? status : snapshot });
    const command = teamCommandSchema.parse(req.postDataJSON());
    commands.push(command);
    return route.fulfill({
      json: {
        type: command.type,
        teamId: team.id,
        taskId: 'saved',
        requestKey: command.requestKey,
        version: 4,
        replayed: false,
      },
    });
  });
  await page.goto('/');
  await confirmCompatibility(page);
  await page.locator('.teams-entry:visible').click();
  await expect(page.locator('.team-board')).toBeVisible();
  return { commands, snapshot };
}

test('shows a planned release as not started and keeps assignment separate from exceptions', async ({
  page,
}) => {
  const planned: TeamTask = {
    ...root,
    title: '0.36.0',
    status: 'unassigned',
    assigneeThreadId: null,
    nextStep: '先验证指令持久化，再接通组队和任务分工。',
  };
  const groups = ['Teams', 'Workspace', 'UI 重构'].map((title, i) => ({
    ...planned,
    id: 'area-' + i,
    title,
    parentTaskId: planned.id,
  }));
  const items = Array.from({ length: 17 }, (_, i) => ({
    ...planned,
    id: 'item-' + i,
    title: '计划项 ' + (i + 1),
    parentTaskId: groups[i % groups.length]!.id,
    nextStep: '',
  }));
  const { commands } = await openBoard(page, [planned, ...groups, ...items]);
  const row = page.getByRole('article', { name: planned.title });
  await expect(row).toBeVisible();
  await expect(row.locator('.tb-state')).toHaveText('未开始');
  await expect(row).toContainText(planned.nextStep);
  await expect(row).not.toContainText(/等待中|更多异常|未分配/);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('任务树').click();
  await button('只看异常').click();
  await expect(page.getByText('当前没有异常任务')).toBeVisible();
  await button('总览').click();
  await button(planned.title).click();
  await expect(page.locator('.td-title .tb-state')).toHaveText('未开始');
  await button('任务信息').click();
  await expect(page.locator('.tb-info')).toContainText('未分配');
  expect(commands).toEqual([]);
});

test('records a cross-project prerequisite on a child, checking for mixed cycles and duplicate edges', async ({
  page,
}) => {
  const { commands } = await openBoard(page);
  await page.getByRole('button', { name: '发布指南', exact: true }).click();
  const rows = page.locator('.tb-task');
  await expect(rows.locator('strong')).toHaveText(['发布指南', '接口', '使用手册']);
  await expect(rows.first()).toContainText('已完成 1 / 2');
  await page.getByRole('button', { name: '使用手册', exact: true }).click();
  const manual = rows.last();
  await manual.locator('.tb-info > button').click();
  await expect(manual).toContainText('中英双语');
  await expect(manual).toContainText('接口 · 开发 · app');
  await expect(manual.getByRole('link')).toHaveAttribute('rel', 'noopener noreferrer');
  await page.locator('.tb-back').click();
  await rows.first().getByRole('button', { name: '添加子任务' }).click();
  const dialog = page.locator('.team-board-dialog');
  const save = dialog.getByRole('button', { name: '登记任务' });
  await expect(dialog.getByRole('combobox', { name: '父任务' })).toContainText('发布指南');
  await dialog.getByLabel('任务名称').fill('演示');
  await dialog.getByLabel('交付要求').fill('附截图');
  await dialog.getByText('添加前置条件').click();
  const picker = dialog.getByRole('combobox', { name: '前置任务' });
  await picker.click();
  await page.getByRole('option', { name: /发布指南/ }).click();
  await expect(dialog.getByRole('alert')).toContainText('相互等待');
  await expect(save).toBeDisabled();
  await picker.click();
  await page.getByRole('option', { name: /接口/ }).click();
  await dialog.getByText('添加前置条件').click();
  await picker.last().click();
  await page.getByRole('option', { name: /接口/ }).click();
  await expect(dialog.getByRole('alert')).toContainText('重复');
  await dialog.getByRole('button', { name: '移除前置条件' }).last().click();
  await dialog.getByRole('combobox', { name: '里程碑' }).click();
  await page.getByRole('option', { name: '发布', exact: true }).click();
  await save.click();
  await expect(dialog).toHaveCount(0);
  expect(commands).toEqual([
    expect.objectContaining({
      type: 'createTask',
      title: '演示',
      deliverable: '附截图',
      parentTaskId: 'guide',
      dependencies: [{ taskId: 'api', milestone: 'published' }],
    }),
  ]);
});

test('withdraws evidence without starting or interrupting downstream work on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { commands, snapshot } = await openBoard(page);
  await page.getByRole('button', { name: '发布指南', exact: true }).click();
  await page.getByRole('button', { name: '接口', exact: true }).click();
  await page.getByRole('button', { name: '编辑任务「接口」' }).click();
  const dialog = page.locator('.team-board-dialog');
  await dialog.getByRole('button', { name: '移除依据' }).click();
  await expect(dialog).toContainText('下游任务');
  await dialog.getByText('添加依据').click();
  const url = dialog.getByLabel('依据链接');
  await url.fill('https://name:pwd@example.org');
  await expect(dialog.getByRole('alert')).toContainText('凭证');
  await url.fill('https://example.org/release');
  await dialog.getByLabel('备注（选填）').fill('版本 1');
  await dialog.getByRole('combobox', { name: '里程碑' }).click();
  await page.getByRole('option', { name: '发布', exact: true }).click();
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(commands).toEqual([
    expect.objectContaining({
      type: 'updateTask',
      taskId: 'api',
      expectedVersion: 3,
      evidence: [{ milestone: 'published', url: 'https://example.org/release', note: '版本 1' }],
    }),
  ]);
  snapshot.teams[0]!.tasks = [
    root,
    { ...upstream, evidence: [] },
    { ...downstream, status: 'in_progress' },
  ];
  snapshot.version++;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.locator('.tb-back').click();
  await page.getByRole('button', { name: '使用手册', exact: true }).click();
  await expect(page.locator('.tb-task').last()).toContainText('缺少依据');
  await expect(page.locator('.tb-task').last()).toContainText('进行中');
  expect(commands).toHaveLength(1);
});

test('edits choices on a user blocker without submitting a decision', async ({ page }) => {
  const { commands } = await openBoard(page, [
    {
      ...root,
      status: 'blocked',
      waiting: {
        kind: 'user',
        audience: 'user',
        reason: '选哪个版本？',
        options: ['旧版'],
        source,
      },
    },
  ]);
  await page.locator('.tb-row').click();
  await page.locator('.tb-edit').click();
  const dialog = page.locator('.team-board-dialog');
  await dialog.getByLabel('选项 1').fill('正式版');
  await dialog.getByText('添加选项').click();
  await dialog.getByLabel('选项 2').fill('预览版');
  await dialog.getByRole('button', { name: '保存', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(commands).toEqual([
    expect.objectContaining({
      type: 'updateTask',
      waiting: {
        kind: 'user',
        audience: 'user',
        reason: '选哪个版本？',
        options: ['正式版', '预览版'],
        source,
      },
    }),
  ]);
});

test('shows one level at a time, restores focus and locates cross-root matches', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 650 });
  const { commands, snapshot } = await openBoard(page, [
    { ...root, title: '0.31.0' },
    { ...root, id: 'form', title: '表单', parentTaskId: root.id },
    { ...upstream, title: '选择框', parentTaskId: 'form' },
    { ...root, id: 'new', title: '0.32.0' },
    { ...downstream, parentTaskId: 'new' },
    {
      ...root,
      id: 'scope',
      title: '文档范围',
      parentTaskId: 'new',
      status: 'blocked',
      waiting: { kind: 'user', audience: 'user', reason: '需要翻译吗？' },
    },
  ]);
  const titles = page.locator('.tb-heading strong');
  const toggle = async (name: string) => page.getByRole('button', { name, exact: true }).click();
  await expect(titles).toHaveText(['0.32.0', '0.31.0']);
  await toggle('0.31.0');
  await expect(titles).toHaveText(['0.31.0', '表单']);
  await toggle('表单');
  await expect(titles).toHaveText(['表单', '选择框']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '表单', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '0.31.0', exact: true })).toBeFocused();
  await toggle('0.32.0');
  await expect(titles).toHaveText(['0.32.0', '使用手册', '文档范围']);
  await toggle('使用手册');
  await page.locator('.tb-info > button').click();
  await page.locator('.tb-target').click();
  await expect(page.getByRole('article', { name: '选择框' })).toBeFocused();
  await expect(titles).toHaveCount(1);
  snapshot.teams[0]!.tasks = snapshot.teams[0]!.tasks.map((item) =>
    item.id === 'api' ? { ...item, title: '选择框测试' } : item,
  );
  snapshot.version++;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('article', { name: '选择框测试' })).toBeVisible();
  await toggle('任务');
  await expect(page.getByRole('button', { name: '0.31.0', exact: true })).toBeFocused();
  await toggle('0.32.0');
  await page.locator('[data-kind="questions"]').click();
  const match = page.locator('.tb-matches>button');
  await expect(match).toContainText('需要翻译吗？');
  await toggle('返回概览');
  await expect(match).toHaveCount(0);
  await page.locator('[data-kind="blocked"]').last().click();
  await match.click();
  await expect(page.getByRole('article', { name: '文档范围' })).toBeFocused();
  await page.locator('.teams-back').click();
  await page.locator('.teams-entry:visible').click();
  // Reopening with an outstanding user question prioritizes the inbox.
  await expect(titles).toHaveText(['0.32.0', '0.31.0']);
  await expect(page.locator('.tf-question')).toBeVisible();
  expect(
    await page.locator('.teams-dialog').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBe(0);
  expect(commands).toEqual([]);
});

test('a quiet phone overview keeps proof in details and restores the last level', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 650 });
  const longTitle = '使用手册' + 'Documentation'.repeat(6);
  const { commands } = await openBoard(page, [
    { ...root, status: 'in_progress', nextStep: '核对发布说明', evidence: upstream.evidence },
    upstream,
    { ...downstream, title: longTitle, status: 'done', evidence: upstream.evidence },
    { ...upstream, id: 'past', title: '旧版本', parentTaskId: undefined, nextStep: '已发布' },
  ]);
  const rows = page.locator('.tb-row');
  const past = page.getByRole('button', { name: '旧版本', exact: true });
  const show = page.getByRole('button', { name: '已结束任务 1', expanded: false });
  const hide = page.getByRole('button', { name: '已结束任务 1', expanded: true });
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('核对发布说明');
  await expect(show).toHaveAttribute('aria-expanded', 'false');
  await show.press('Space');
  await expect(hide).toBeFocused();
  await expect(hide).toHaveAttribute('aria-expanded', 'true');
  await expect(rows).toHaveCount(2);
  await expect(past).not.toContainText('已发布');
  await past.press('Enter');
  await expect(page.locator('.tb-current')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(past).toBeFocused();
  await hide.press('Enter');
  await expect(show).toBeFocused();
  await expect(past).toHaveCount(0);
  await page.getByRole('button', { name: '任务树' }).press('Enter');
  await page.getByRole('button', { name: '全部展开' }).click();
  await expect(page.locator('.tv-task')).toHaveCount(4);
  await expect(show).toHaveCount(0);
  await page.getByRole('button', { name: '总览' }).press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(page.locator('.tb-metrics, .tb-info, .tf-filters .button span')).toHaveCount(0);
  await rows.first().click();
  await expect(page.locator('.tb-metrics button')).toHaveCount(1);
  await expect(page.locator('.tb-info a')).toBeHidden();
  await page.locator('.tb-info > button').click();
  await expect(page.locator('.tb-info a')).toBeVisible();
  await expect(
    page.locator('.teams-dialog').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).resolves.toBe(0);
  await rows.last().click();
  await page.locator('.tb-info > button').click();
  await expect(page.locator('.tb-info')).toContainText('中英双语');
  await page.locator('.teams-back').click();
  await page.locator('.teams-entry:visible').click();
  await expect(page.getByRole('article', { name: longTitle })).toBeFocused();
  await page.locator('.tb-back').click();
  await expect(rows.last()).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.tb-info a')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(rows.first()).toBeFocused();
  expect(commands).toEqual([]);
});

test('locating a question on the current root returns focus to its details', async ({ page }) => {
  const { commands } = await openBoard(page, [
    {
      ...root,
      status: 'blocked',
      waiting: { kind: 'user', audience: 'user', reason: '需要翻译吗？' },
    },
    upstream,
  ]);
  await expect(page.locator('.tv-overview .tf-question')).toBeVisible();
  await page.locator('.tb-row').click();
  await page.locator('[data-kind="questions"]').click();
  await page.locator('.tb-matches > button').click();
  await expect(page.getByRole('article', { name: root.title })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('.tb-row')).toBeFocused();
  expect(commands).toEqual([]);
});

test('can file an existing task under a parent without changing its assignee', async ({ page }) => {
  const { commands } = await openBoard(page, [
    root,
    { ...downstream, parentTaskId: undefined, dependencies: [] },
  ]);
  await page.getByRole('button', { name: '使用手册', exact: true }).click();
  await page.getByRole('button', { name: '编辑任务「使用手册」' }).click();
  await page.getByRole('combobox', { name: '父任务' }).click();
  await page.getByRole('option', { name: /发布指南/ }).click();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.locator('.team-board-dialog')).toHaveCount(0);
  expect(commands).toEqual([
    {
      type: 'updateTask',
      teamId: team.id,
      taskId: downstream.id,
      expectedVersion: 3,
      parentTaskId: root.id,
      requestKey: expect.any(String),
    },
  ]);
});

test('a legacy question stays with the leader when its options change', async ({ page }) => {
  const { commands } = await openBoard(page, [
    root,
    {
      ...downstream,
      dependencies: [],
      status: 'blocked',
      waiting: { kind: 'user', reason: '仅供内部评审' },
    },
  ]);
  await expect(page.locator('.team-board')).not.toContainText('仅供内部评审');
  await page.locator('.tb-row').click();
  await expect(page.locator('.tb-signals [data-kind=questions]')).toHaveCount(0);
  await page.locator('.tb-buckets [data-kind=waiting]').click();
  await expect(page.locator('.tb-matches')).toContainText('等团队负责人');
  await expect(page.locator('.tb-matches')).not.toContainText('仅供内部评审');
  await page.locator('.tb-matches>button').click();
  await page.getByRole('button', { name: '编辑任务「使用手册」' }).click();
  const editor = page.locator('.team-board-dialog');
  await editor.getByText('添加选项').click();
  await editor.getByLabel('选项 1').fill('本周');
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  await expect(editor).toHaveCount(0);
  expect(commands).toEqual([
    expect.objectContaining({
      type: 'updateTask',
      waiting: { kind: 'user', reason: '仅供内部评审', audience: 'leader', options: ['本周'] },
    }),
  ]);
});

test('locates a deep user delivery without exposing internal revisions or marking it read', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 650 });
  const tasks = Array.from({ length: 14 }, (_, i) => ({
    ...root,
    id: String(i),
    title: i === 13 ? '验收清单' : '需求 ' + i,
    parentTaskId: i ? String(i - 1) : undefined,
  }));
  const { commands, snapshot } = await openBoard(page, tasks);
  const result = {
    id: 'ready',
    taskId: '13',
    title: '发布清单',
    summary: '完成',
    version: 2,
    readVersion: 0,
    source,
    history: [],
  };
  snapshot.teams[0]!.results = [
    { ...result, audience: 'user' },
    { ...result, id: 'internal', audience: 'leader', title: '交接草案' },
    { ...result, id: 'legacy', title: '历史记录' },
  ];
  snapshot.version++;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.tv-overview .tb-results')).toBeVisible();
  await page.locator('.tb-row').click();
  const count = page.locator('.tb-signals [data-kind="deliveries"]');
  await expect(count).toContainText('1');
  await count.click();
  const matches = page.locator('.tb-matches>button');
  await expect(matches).toHaveCount(1);
  await expect(matches).toContainText('发布清单');
  await expect(matches).toContainText('需求 12 / 验收清单');
  await matches.click();
  await expect(page.getByRole('article', { name: '验收清单' })).toBeFocused();
  await expect(page.locator('.tb-task')).toHaveCount(1);
  await expect(page.locator('.tb-back')).toContainText('需求 12');
  expect(
    await page.locator('.teams-dialog').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBe(0);
  await page.locator('.teams-back').click();
  await page.locator('.teams-entry:visible').click();
  await expect(page.locator('.tb-results')).toContainText('发布清单');
  await expect(page.locator('.tb-row')).toHaveCount(1);
  expect(
    await page.locator('.teams-dialog').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBe(0);
  expect(commands).toEqual([]);
});

test('a narrow tree keeps the entire path and returns to the selected row without writes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const tasks: TeamTask[] = Array.from({ length: 15 }, (_, i) => ({
    ...root,
    id: String(i),
    parentTaskId: i ? String(i - 1) : undefined,
    title: i === 13 ? 'veryLongParent'.repeat(16) : '环节 ' + i,
    status: 'in_progress',
    nextStep: '复核',
  }));
  const gate: TeamTask = {
    ...root,
    id: 'gate',
    parentTaskId: '14',
    title: '定稿',
    status: 'blocked',
    waiting: { kind: 'user', audience: 'leader', reason: '需要翻译吗？' },
  };
  const sibling = { ...root, id: 'sibling', parentTaskId: '0', title: '插图' };
  const { snapshot, commands } = await openBoard(page, [...tasks, gate, sibling]);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const rows = page.locator('.tv-task');
  const item = rows.filter({ hasText: '定稿' });
  const change = async () => {
    snapshot.version++;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  };
  await expect(page.locator('.team-board')).not.toContainText('需要翻译吗？');
  await button('任务树').click();
  await button('全部展开').click();
  await button('全部收起').click();
  await expect(rows).toHaveCount(1);
  await button('全部展开').click();
  await expect(rows).toHaveCount(17);
  await button('收起「环节 1」').click();
  await expect(rows).toHaveCount(3);
  await button('只看异常').click();
  await expect(rows).toHaveCount(16);
  await expect(item).toContainText('等团队负责人');
  await expect(item.locator('.tv-path')).toBeVisible();
  await expect(page.locator('.tv-tree')).not.toContainText('需要翻译吗？');
  await button('只看异常').click();
  await expect(rows).toHaveCount(3);
  await button('总览').click();
  gate.waiting!.audience = 'user';
  gate.version++;
  await change();
  await expect(page.locator('.tf-question')).toContainText('需要翻译吗？');
  await button('在树中定位「定稿」').press('Enter');
  await expect(item).toBeFocused();
  await expect(item).toBeInViewport();
  const top = (await item.boundingBox())!.y;
  await item.press('Enter');
  await expect(page.locator('.tb-current')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(item).toBeFocused();
  expect(Math.abs((await item.boundingBox())!.y - top)).toBeLessThan(3);
  expect(
    await page.locator('.teams-dialog').evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBe(0);
  await button('只看异常').click();
  await item.click();
  gate.parentTaskId = '0';
  gate.waiting = null;
  gate.status = 'in_progress';
  gate.version++;
  await change();
  await expect(page.locator('.tf-task-decision')).toHaveCount(0);
  await page.locator('.tb-back').click();
  await expect(page.locator('.tv-tree')).toHaveCount(0);
  await button('只看异常').click();
  await expect(item).toHaveCount(1);
  await item.click();
  snapshot.teams[0]!.tasks = tasks;
  await change();
  await expect(page.locator('.tb-current')).toHaveCount(0);
  await expect(rows).toHaveCount(15);
  expect(commands).toEqual([]);
});

test('other waits fold alongside the current result, while tree navigation never opens or reads them', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const items: TeamTask[] = [
    { ...root, status: 'in_progress', nextStep: '确认出版时间' },
    upstream,
    {
      ...downstream,
      dependencies: [],
      status: 'blocked',
      waiting: { kind: 'user', reason: '仅供内部评审' },
    },
    {
      ...root,
      id: 'external',
      title: '设备',
      parentTaskId: root.id,
      status: 'blocked',
      waiting: { kind: 'other', target: '测试组', reason: '暂缺样机' },
    },
  ];
  const { snapshot, commands } = await openBoard(page, items);
  const result = {
    id: 'fresh',
    taskId: upstream.id,
    title: '封面设计',
    summary: '定稿',
    version: 1,
    readVersion: 0,
    source,
    history: [],
    audience: 'user' as const,
  };
  snapshot.teams[0]!.results = [
    result,
    { ...result, id: 'seen', title: '已读文档', readVersion: 1 },
    { ...result, id: 'private', title: '内部笔记', audience: 'leader' },
  ];
  snapshot.version++;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('封面设计')).toBeInViewport();
  await expect(page.getByText('已读文档')).toBeHidden();
  await expect(page.locator('.team-board')).not.toContainText('内部笔记');
  await expect(page.locator('.tv-blocker:visible')).toContainText('暂缺样机');
  const issues = page.getByRole('button', { name: '更多异常 1', exact: true });
  await expect(page.getByText('已读成果')).toHaveCount(0);
  await expect(issues).toHaveAttribute('aria-expanded', 'false');
  await issues.press('Enter');
  await expect(issues).toBeFocused();
  await expect(issues).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.tv-blocker:visible')).toHaveCount(2);
  await expect(page.locator('.tv-overview')).not.toContainText('仅供内部评审');
  await issues.press('Space');
  await expect(issues).toBeFocused();
  await expect(page.locator('.tv-blocker:visible')).toHaveCount(1);
  await expect(page.getByText('已读文档')).toBeHidden();
  await page.locator('.tv-delivery .tv-locate').click();
  await expect(page.locator('.tv-task:focus')).toContainText('接口');
  await page.getByRole('button', { name: '只看异常' }).click();
  await expect(page.locator('.tv-task')).toHaveCount(3);
  await page.getByRole('button', { name: '总览' }).click();
  await page.locator('.tv-delivery:visible .tv-locate').click();
  await expect(page.locator('.tv-task:focus')).toContainText('接口');
  await expect(page.getByRole('button', { name: '只看异常' })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  expect(commands).toEqual([]);
});
