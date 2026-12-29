import { mockTeamPage } from './team-pages-fixture';
import { expect, test, type Page } from '@playwright/test';
import {
  teamCommandSchema,
  type TeamCommand,
  type TeamDispatch,
  type TeamTask,
} from '../../src/shared/teams';
import { confirmCompatibility, controlRuntime } from './helpers';

const source = { threadId: 'lead', projectId: 'docs' };
const task: TeamTask = {
  id: 'release',
  version: 4,
  title: '发布指南',
  assigneeThreadId: 'author',
  status: 'assigned',
  waiting: null,
  nextStep: '',
  source,
};
const delivery: TeamDispatch = {
  assigneeThreadId: 'author',
  operationId: 'one',
  status: 'delivered',
  accepted: false,
};
test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

async function board(page: Page, initial = [task], lose?: 'createTask' | 'dispatchTask') {
  const commands: TeamCommand[] = [];
  const team = {
    id: 'docs',
    name: '开发者体验',
    leaderThreadId: 'lead',
    version: 1,
    results: [],
    tasks: initial,
    members: [
      { ...source, title: '负责人', available: true },
      { threadId: 'author', projectId: 'api', title: '开发', available: true },
    ],
  };
  const status = { enabled: true, version: 1, waitingCount: 0, unreadCount: 0 };
  let lost = false;
  await page.route('**/api/teams**', (route) => {
    const response = mockTeamPage(route, { ...status, teams: [team] });
    if (response) return response;
    const request = route.request();
    if (request.method() === 'GET')
      return route.fulfill({
        json: request.url().endsWith('/status') ? status : { ...status, teams: [team] },
      });
    const command = teamCommandSchema.parse(request.postDataJSON());
    commands.push(command);
    const receipt = {
      type: command.type,
      requestKey: command.requestKey,
      teamId: team.id,
      taskId: task.id,
      version: task.version,
    };
    if (command.type === 'createTask') {
      team.tasks = [{ ...task, title: command.title }];
      status.version++;
    }
    if (command.type === lose && !lost) {
      lost = true;
      return route.abort();
    }
    if (command.type === 'dispatchTask') {
      const next = { ...task, version: command.expectedVersion + 2, dispatch: delivery };
      team.tasks = [next];
      status.version++;
      return route.fulfill({
        json: { ...receipt, replayed: false, dispatch: delivery, version: next.version },
      });
    }
    return route.fulfill({ json: { ...receipt, replayed: lost } });
  });
  await page.goto('/');
  await confirmCompatibility(page);
  await page.locator('.teams-entry:visible').click();
  await expect(page.locator('.team-board')).toBeVisible();
  return { commands, team, status };
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('lost handoff receipts only trigger reads, and delivery never implies pickup', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { commands, team, status } = await board(page, [task], 'dispatchTask');
  await page.locator('.tb-row').click();
  await button(page, '交办').click();
  expect(commands).toEqual([]);
  await button(page, '确认交办').click();
  const row = page.locator('.tb-task');
  await expect(row).toContainText('未收到回执');
  await expect(button(page, '交办')).toHaveCount(0);
  team.tasks = [{ ...task, version: 5, dispatch: { ...delivery, status: 'unknown' } }];
  status.version++;
  await button(page, '核对送达').click();
  await expect(row).toContainText('送达待核对');
  await expect(button(page, '重新交办')).toHaveCount(0);
  team.tasks = [{ ...task, version: 6, dispatch: delivery }];
  status.version++;
  await page.getByRole('button', { name: /核对/ }).click();
  await expect(row).toContainText('已送达');
  await expect(row).toContainText('待接手');
  await expect(row).not.toContainText('已接手');
  team.tasks = [
    { ...task, version: 7, status: 'in_progress', dispatch: { ...delivery, accepted: true } },
  ];
  status.version++;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(row).toContainText('进行中');
  await expect(row).not.toContainText('已接手');
  await row.locator('.tb-info > button').click();
  await expect(row).toContainText('已接手');
  expect(commands).toEqual([
    {
      type: 'dispatchTask',
      teamId: team.id,
      taskId: task.id,
      requestKey: expect.any(String),
      expectedVersion: 4,
    },
  ]);
});

test('only a confirmed failure can be retried and a stale confirmation never redirects a message', async ({
  page,
}) => {
  const failed = { ...task, dispatch: { ...delivery, status: 'failed' as const } };
  const { commands, team, status } = await board(page, [failed]);
  await page.locator('.tb-row').click();
  await button(page, '重新交办').click();
  team.tasks = [{ ...task, version: 5, assigneeThreadId: 'lead' }];
  status.version++;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(button(page, '确认交办')).toBeDisabled();
  await button(page, '取消').click();
  expect(commands).toHaveLength(0);
  team.tasks = [{ ...failed, version: 6 }];
  status.version++;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await button(page, '重新交办').click();
  await button(page, '确认交办').click();
  await expect(page.locator('.tb-task')).toContainText('已送达');
  expect(commands).toEqual([expect.objectContaining({ type: 'dispatchTask', expectedVersion: 6 })]);
});

test('does not offer dispatch for a deferral, missing evidence, an unavailable owner, or a queued message', async ({
  page,
}) => {
  const { commands } = await board(page, [
    { ...task, title: '暂缓发布', deferredUntil: '2031-01-01' },
    {
      ...task,
      title: '发布指南',
      id: 'proof',
      dependencies: [{ taskId: 'release', milestone: 'merged' }],
    },
    { ...task, title: '准备示例', id: 'unavailable', assigneeThreadId: 'lost' },
    { ...task, title: '检查链接', id: 'queued', dispatch: { ...delivery, status: 'queued' } },
  ]);
  for (const [title, reason] of [
    ['暂缓发布', '解除暂缓'],
    ['发布指南', '前置条件未满足'],
    ['准备示例', '会话不可用'],
    ['检查链接', '已排队'],
  ] as const) {
    await button(page, title).click();
    await expect(button(page, '交办')).toHaveCount(0);
    await expect(page.locator('.tb-current')).toContainText(reason);
    await page.locator('.tb-back').click();
  }
  expect(commands).toEqual([]);
});

test('reuses a lost save key and dispatches only once using the saved id and version', async ({
  page,
}) => {
  const { commands } = await board(page, [], 'createTask');
  await button(page, '登记任务').click();
  const editor = page.locator('.team-board-dialog');
  await editor.getByLabel('任务名称').fill('示例文档');
  const assignee = editor.getByRole('combobox', { name: '负责人' });
  await assignee.click();
  await page.getByRole('option', { name: '开发' }).click();
  const toggle = editor.getByRole('switch', { name: '保存后交办' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await button(page, '保存并交办').click();
  await expect(editor.getByRole('alert')).toBeVisible();
  expect(commands).toHaveLength(1);
  await button(page, '保存并交办').click();
  await expect(page.locator('.tb-task')).toContainText('已送达');
  expect(commands).toHaveLength(3);
  expect(commands[0]).toEqual(commands[1]);
  expect(commands[2]).toMatchObject({ type: 'dispatchTask', taskId: task.id, expectedVersion: 4 });
  expect(commands[2]!.requestKey).not.toBe(commands[0]!.requestKey);
});
