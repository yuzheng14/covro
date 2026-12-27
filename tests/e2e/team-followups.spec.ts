import { mockTeamPage } from './team-pages-fixture';
import { expect, test, type Page } from '@playwright/test';
import {
  teamCommandSchema,
  type TeamCommand,
  type TeamReceipt,
  type TeamTask,
  type TeamsSnapshot,
} from '../../src/shared/teams';
import {
  confirmCompatibility,
  controlRuntime,
  projectGroup,
  saveConversationHistory,
} from './helpers';

const source = { threadId: 'lead', projectId: 'fixture' };
const task: TeamTask = {
  id: 'notes',
  title: '发布说明',
  status: 'assigned',
  version: 2,
  assigneeThreadId: 'lead',
  source,
  waiting: null,
  nextStep: '核对文案',
};

async function open(
  page: Page,
  tasks: TeamTask[],
  onCommand: (command: TeamCommand) => void | 'lost',
) {
  const snapshot: TeamsSnapshot = {
    enabled: true,
    waitingCount: 0,
    unreadCount: 0,
    version: 1,
    teams: [
      {
        id: 'team',
        name: '发版团队',
        leaderThreadId: 'lead',
        version: 1,
        members: [{ ...source, title: '协调', available: true }],
        tasks,
        results: [],
      },
    ],
  };
  const commands: TeamCommand[] = [];
  await page.route('**/api/teams**', (route) => {
    const response = mockTeamPage(route, snapshot);
    if (response) return response;
    if (route.request().method() === 'GET') return route.fulfill({ json: snapshot });
    const command = teamCommandSchema.parse(route.request().postDataJSON());
    commands.push(command);
    if (onCommand(command) === 'lost') return route.abort();
    snapshot.version++;
    return route.fulfill({
      json: {
        requestKey: command.requestKey,
        type: command.type,
        dispatch: command.type === 'dispatchTask' ? tasks[0]!.dispatch : undefined,
        teamId: 'team',
        taskId: tasks[0]!.id,
        version: tasks[0]!.version,
        replayed: false,
      },
    });
  });
  await page.goto('/');
  await confirmCompatibility(page);
  await page.locator('.teams-entry:visible').click();
  return {
    commands,
    snapshot,
    bar: page.locator('.tf'),
    dialog: page.locator('.tf .team-board-dialog'),
    refresh: async () => {
      snapshot.version++;
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    },
  };
}

test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

test('defer and explicitly resume without changing status or starting the session', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 630 });
  const item = { ...task };
  const { bar, commands, dialog, refresh } = await open(page, [item], (c) => {
    if (c.type !== 'updateTask') throw new Error('unexpected command');
    item.deferredUntil = c.deferredUntil ?? undefined;
    item.version++;
  });
  await bar.getByRole('button', { name: /可接手/ }).click();
  await bar.getByRole('button', { name: '暂缓', exact: true }).click();
  const submit = dialog.locator('button[type=submit]');
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('复核日期').fill('2001-01-01');
  await expect(submit).toBeDisabled();
  await dialog.getByLabel('复核日期').fill('2099-08-04');
  await submit.click();
  await bar.getByRole('button', { name: /已暂缓/ }).click();
  await expect(bar).toContainText('2099');
  await expect(bar.getByRole('button', { name: /可接手/ })).toHaveCount(0);
  item.deferredUntil = '2020-04-02';
  item.version++;
  await refresh();
  await bar.getByRole('button', { name: /检查遗漏/ }).click();
  await expect(bar).toContainText('已到复核时间');
  await bar.getByRole('button', { name: '复核暂缓' }).click();
  await dialog.getByRole('button', { name: '解除暂缓' }).click();
  await expect(bar.getByRole('button', { name: /可接手/ })).toBeVisible();
  expect(commands).toEqual(
    [2, 4].map((expectedVersion, i) => ({
      type: 'updateTask',
      teamId: 'team',
      taskId: 'notes',
      requestKey: expect.any(String),
      expectedVersion,
      deferredUntil: i ? null : '2099-08-04',
    })),
  );
});

test('lost evidence exposes both sources and prevents stale deferral', async ({ page }) => {
  const downstream: TeamTask = {
    ...task,
    status: 'in_progress',
    dependencies: [{ taskId: 'upstream', milestone: 'published' }],
  };
  const upstream: TeamTask = {
    ...task,
    status: 'in_progress',
    id: 'upstream',
    title: '上线',
    source: { ...source, projectId: null },
    evidence: [{ milestone: 'published', url: 'https://example.org' }],
  };
  const { bar, refresh, commands, dialog } = await open(page, [downstream, upstream], () => {});
  await bar.getByRole('button', { name: /检查遗漏/ }).click();
  await expect(bar.getByRole('article')).toHaveCount(0);
  upstream.evidence = [];
  await refresh();
  await expect(bar).toContainText('请复核下游工作');
  await expect(bar.getByRole('button', { name: '来源不可用' })).toBeDisabled();
  await expect(bar.getByRole('button', { name: '回原会话' })).toBeEnabled();
  await bar.getByRole('button', { name: '暂缓', exact: true }).click();
  await dialog.getByLabel('复核日期').fill('2099-08-04');
  downstream.version++;
  await refresh();
  await expect(dialog.getByRole('alert')).toContainText('任务已有更新');
  await expect(dialog.locator('[type=submit]')).toBeDisabled();
  expect(commands).toEqual([]);
});

function blocked(): TeamTask {
  return {
    ...task,
    status: 'blocked',
    waiting: {
      kind: 'user',
      audience: 'user',
      reason: '使用哪版封面？',
      options: ['浅色', '深色'],
      source: { ...source, turnId: 'report', itemId: 'question' },
    },
  };
}
function record(item: TeamTask, command: TeamCommand) {
  if (command.type !== 'decideTask') throw new Error('unexpected command');
  const waiting = item.waiting;
  const last = item.decisions?.at(-1);
  item.version += 2;
  item.decisions = [
    ...(item.decisions ?? []),
    {
      version: item.version,
      audience: waiting?.audience ?? last?.audience,
      brief: waiting ? waiting.brief : last?.brief,
      answeredBy: { kind: 'user' },
      question: waiting?.reason ?? last!.question,
      source: waiting?.source ?? last?.source,
      options: waiting?.options ?? last?.options,
      answer: command.answer,
      reason: command.reason,
    },
  ];
  item.status = 'assigned';
  item.decisionPending = true;
  item.waiting = null;
}
test('only an explicit send follows a recorded answer, corrections keep both versions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const item = blocked();
  const { commands, dialog, bar, refresh } = await open(page, [item], (command) => {
    if (command.type === 'dispatchTask') {
      item.dispatch = {
        status: 'delivered',
        operationId: 'sent',
        assigneeThreadId: 'lead',
        accepted: false,
      };
    } else record(item, command);
  });
  await page.locator('.tf-question').getByRole('button', { name: '回答' }).click();
  const save = dialog.getByRole('button', { name: '仅记录' });
  const send = dialog.getByRole('button', { name: '记录并发送' });
  await expect(save).toBeDisabled();
  await dialog.getByRole('combobox').click();
  await page.getByRole('option', { name: '深色' }).click();
  await expect(dialog.getByRole('textbox', { name: '回答' })).toHaveValue('深色');
  await dialog.getByRole('textbox', { name: '理由' }).fill('  和夜间模式一致  ');
  await save.click();
  await expect(bar).toContainText('未发送消息');
  await bar.getByRole('button', { name: /决定记录/ }).click();
  await expect(bar).toContainText('决定待负责人确认');
  expect(commands).toEqual([
    {
      type: 'decideTask',
      taskId: 'notes',
      teamId: 'team',
      expectedVersion: 2,
      answer: '深色',
      reason: '和夜间模式一致',
      requestKey: expect.any(String),
    },
  ]);
  await bar.getByRole('button', { name: '改主意' }).click();
  await expect(send).toBeDisabled();
  await dialog.getByRole('textbox', { name: '回答' }).fill('  浅色，换成蓝色标题  ');
  await dialog.getByRole('textbox', { name: '理由' }).clear();
  await send.click();
  await expect(bar).toContainText('已送达');
  expect(commands.map((c) => c.type)).toEqual(['decideTask', 'decideTask', 'dispatchTask']);
  expect(commands[1]).toMatchObject({ answer: '浅色，换成蓝色标题', expectedVersion: 4 });
  expect(commands[1]).not.toHaveProperty('reason');
  expect(commands[2]).toMatchObject({ taskId: 'notes', teamId: 'team', expectedVersion: 6 });
  expect(new Set(commands.map((c) => c.requestKey)).size).toBe(3);
  await bar.getByRole('button', { name: /决定记录/ }).click();
  await expect(bar).toContainText('决定待负责人确认');
  await bar.getByText(/历史决定/).click();
  await expect(bar.locator('.tf-record')).toHaveCount(2);
  await expect(bar.getByRole('button', { name: '查看原问题' })).toHaveCount(2);
  await expect(bar.locator('.tf-record').last()).toContainText('和夜间模式一致');
  item.decisionPending = false;
  item.status = 'in_progress';
  item.version++;
  item.dispatch!.accepted = true;
  await refresh();
  await expect(bar.getByRole('button', { name: '改主意' })).toHaveCount(0);
});

test('a lost answer receipt never triggers dispatch, and uncertain dispatch cannot resubmit', async ({
  page,
}) => {
  const item = blocked();
  let lost = true;
  const { commands, dialog, bar } = await open(page, [item], (command) => {
    if (lost || command.type === 'dispatchTask') {
      lost = false;
      return 'lost';
    }
    record(item, command);
  });
  await page.locator('.tf-question').getByRole('button', { name: '回答' }).click();
  await dialog.getByRole('textbox', { name: '回答' }).fill('深色');
  const send = dialog.getByRole('button', { name: '记录并发送' });
  await send.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  expect(commands.map((c) => c.type)).toEqual(['decideTask']);
  await send.click();
  await expect(dialog).toHaveCount(0);
  await expect(bar).toContainText('避免重复发送');
  expect(commands[0]).toEqual(commands[1]);
  expect(commands.map((c) => c.type)).toEqual(['decideTask', 'decideTask', 'dispatchTask']);
});

test('gaps prevent sending, and a replacement question invalidates an open answer', async ({
  page,
}) => {
  const item = blocked();
  item.unmetDependencies = [{ taskId: 'other', milestone: 'merged' }];
  const { commands, dialog, refresh } = await open(page, [item], () => {});
  await page.locator('.tf-question').getByRole('button', { name: '回答' }).click();
  await dialog.getByRole('textbox', { name: '回答' }).fill('深色');
  await expect(dialog.getByRole('button', { name: '记录并发送' })).toBeDisabled();
  const save = dialog.getByRole('button', { name: '仅记录' });
  await expect(save).toBeEnabled();
  item.version++;
  item.waiting!.reason = '是否增加插图？';
  await refresh();
  await expect(dialog.getByRole('alert')).toContainText('任务已有更新');
  await expect(save).toBeDisabled();
  expect(commands).toEqual([]);
});

test('shows each question once under its own root and retains the grouped decision filter', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const root = { ...task, status: 'in_progress' as const, id: 'root', title: '0.32' };
  const issue = { ...root, parentTaskId: 'root', id: 'issue', title: '#628 Teams' };
  const other = { ...root, id: 'other', title: '0.33' };
  const { bar, commands } = await open(
    page,
    [
      root,
      issue,
      { ...blocked(), parentTaskId: 'issue' },
      other,
      {
        ...blocked(),
        id: 'docs',
        title: '文档',
        parentTaskId: 'other',
        waiting: { kind: 'user', audience: 'user', reason: '翻译成哪些语言？' },
      },
    ],
    () => {},
  );
  await expect(page.locator('.tf-question')).toHaveCount(2);
  await expect(page.getByRole('article', { name: '0.32' }).locator('.tf-question')).toContainText(
    '使用哪版封面',
  );
  await expect(page.getByRole('article', { name: '0.33' }).locator('.tf-question')).toContainText(
    '翻译成哪些语言？',
  );
  await expect(bar.getByRole('article')).toHaveCount(0);
  await bar.getByRole('button', { name: /等你处理/ }).click();
  await expect(bar.locator('.tf-root')).toHaveCount(2);
  await expect(bar.locator('.tf-root[open]')).toHaveCount(0);
  await bar.locator('summary').filter({ hasText: '0.32' }).click();
  await expect(bar.locator('.tf-path:visible')).toHaveText('0.32 › #628 Teams');
  await expect(bar.getByText('翻译成哪些语言？')).toBeHidden();
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await bar.getByRole('button', { name: '定位任务' }).click();
  await expect(page.locator('.tb-task:focus')).toContainText('发布说明');
  expect(commands).toEqual([]);
});

test('unrouted questions stay in task details until explicitly forwarded, and can be recalled', async ({
  page,
}) => {
  const item = blocked();
  delete item.waiting!.audience;
  const { bar, commands } = await open(page, [item], (command) => {
    if (command.type !== 'setWaitingAudience') throw new Error('unexpected command');
    item.waiting!.audience = command.audience;
    item.version++;
  });
  const first = page.locator('.tf-question');
  await expect(bar).toBeVisible();
  await expect(first).toHaveCount(0);
  await expect(page.locator('.team-board')).not.toContainText('使用哪版封面');
  await bar.getByRole('button', { name: /检查遗漏/ }).click();
  await expect(bar).not.toContainText('使用哪版封面');
  await page.locator('.tb-row').click();
  const details = page.locator('.tf-task-decision');
  await expect(page.locator('.handoffs > button')).toHaveAttribute('aria-expanded', 'false');
  await expect(details.getByText('使用哪版封面？')).toBeHidden();
  await page.locator('.handoffs > button').click();
  await expect(details.getByRole('button', { name: '查看原问题' })).toBeVisible();
  await details.getByRole('button', { name: '交给用户决定' }).click();
  await expect(details.getByRole('button', { name: '收回给负责人' })).toBeHidden();
  await details.getByText('决策详情').click();
  await expect(details.getByRole('button', { name: '收回给负责人' })).toBeVisible();
  await page.locator('.tb-back').click();
  await expect(first).toContainText('使用哪版封面');
  await page.locator('.tb-row').click();
  await expect(details.locator('.td-background > button')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await details.getByText('决策详情').click();
  await details.getByRole('button', { name: '收回给负责人' }).click();
  await expect(page.locator('.handoffs > button')).toHaveAttribute('aria-expanded', 'false');
  await page.locator('.handoffs > button').click();
  await expect(details.getByRole('button', { name: '交给用户决定' })).toBeVisible();
  await page.locator('.tb-back').click();
  await expect(first).toHaveCount(0);
  await expect(bar).not.toContainText('使用哪版封面');
  expect(commands).toEqual(
    ['user', 'leader'].map((audience, i) => ({
      type: 'setWaitingAudience',
      taskId: 'notes',
      teamId: 'team',
      expectedVersion: 2 + i,
      audience,
      requestKey: expect.any(String),
    })),
  );
});

test('a user can answer an internal question from details without exposing it on the board', async ({
  page,
}) => {
  const item = blocked();
  item.waiting!.audience = 'leader';
  const { bar, commands } = await open(page, [item], (c) => record(item, c));
  await page.locator('.tb-row').click();
  const details = page.locator('.tf-task-decision');
  await expect(page.locator('.handoffs > button')).toHaveAttribute('aria-expanded', 'false');
  await expect(details.getByText('使用哪版封面？')).toBeHidden();
  await page.locator('.handoffs > button').click();
  await details.getByRole('button', { name: '回答' }).click();
  await details.getByRole('textbox', { name: '回答' }).fill('仅内部答复');
  await details.getByRole('button', { name: '仅记录' }).click();
  await expect(details.locator('.tf-record')).toContainText('仅内部答复');
  await page.locator('.tb-back').click();
  await expect(bar.getByRole('button', { name: /决定记录/ })).toHaveCount(0);
  await bar.getByRole('button', { name: /可接手/ }).click();
  await expect(bar).not.toContainText('仅内部答复');
  await expect(bar.getByRole('button', { name: '改主意' })).toHaveCount(0);
  expect(commands.map((c) => c.type)).toEqual(['decideTask']);
});

test('recall removes a question from an open user dialog without writing', async ({ page }) => {
  const item = blocked();
  const { commands, dialog, refresh } = await open(page, [item], () => {});
  await page.locator('.tf-question').getByRole('button', { name: '回答' }).click();
  await dialog.getByRole('textbox', { name: '回答' }).fill('草稿');
  item.version++;
  item.waiting!.audience = 'leader';
  await refresh();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.tf-question')).toHaveCount(0);
  expect(commands).toEqual([]);
});

test('the leader brief stays readable in task details, answers and corrections on mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const item = blocked();
  const brief = {
    context: '封面已完成两版。\n图示见原问题。',
    impact: '影响首页和手机端的可读性。'.repeat(6),
    recommendation: '保留深色，标题改为白色。',
  };
  item.waiting!.brief = brief;
  const { dialog, bar, commands } = await open(page, [item], (c) => record(item, c));
  await page.locator('.tb-row').click();
  const details = page.locator('.tf-task-decision');
  await expect(details.locator('.td-background > button')).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(details.getByText('使用哪版封面？')).toBeVisible();
  await expect(details.getByRole('button', { name: '回答' })).toBeVisible();
  await details.getByText('决策详情').click();
  await expect(details.locator('dd')).toHaveText(Object.values(brief));
  const positions = await details
    .locator('dt')
    .evaluateAll((labels) => labels.map((label) => label.getBoundingClientRect().top));
  expect(positions[1]!).toBeGreaterThan(positions[0]!);
  expect(positions[2]!).toBeGreaterThan(positions[1]!);
  await expect(details.getByText('使用哪版封面？')).toHaveCount(1);
  await page.locator('.tb-back').click();
  await page.locator('.tf-question').getByRole('button', { name: '回答' }).click();
  await expect(dialog.locator('dd')).toHaveText(Object.values(brief));
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const target = await dialog.getByText(/发送结论可能启动/).boundingBox();
  const actions = await dialog.locator('.tb-actions').boundingBox();
  expect(actions!.y).toBeGreaterThanOrEqual(target!.y + target!.height - 1);
  await dialog.getByRole('textbox', { name: '回答' }).fill('同意');
  await dialog.getByRole('button', { name: '仅记录' }).click();
  await bar.getByRole('button', { name: /决定记录/ }).click();
  await expect(bar.locator('.tf-record dd')).toHaveText(Object.values(brief));
  await bar.getByRole('button', { name: '改主意' }).click();
  await expect(dialog.locator('dd')).toHaveText(Object.values(brief));
  expect(commands).toEqual([expect.objectContaining({ type: 'decideTask', answer: '同意' })]);
  expect(commands[0]).not.toHaveProperty('brief');
});

test('keeps user answers, audience and handoff state across reloads with a fixture gateway', async ({
  page,
}) => {
  await page.goto('/');
  await confirmCompatibility(page);
  await saveConversationHistory(page);
  const leader = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  await projectGroup(page, '另一个项目')
    .getByRole('button', { name: '新建会话', exact: true })
    .click();
  await saveConversationHistory(page);
  const assignee = await page.evaluate(() =>
    localStorage.getItem('codex-web.selected:fixture-other'),
  );
  const seed = (data: Record<string, unknown>): Promise<TeamReceipt> =>
    page.evaluate(async (payload) => {
      const r = await fetch('/api/teams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, requestKey: crypto.randomUUID() }),
      });
      const receipt = await r.json();
      if (!r.ok) throw new Error(receipt.error?.code || 'Seed failed');
      return receipt;
    }, data);
  const status = await page.evaluate(async () => (await fetch('/api/teams/status')).json());
  await seed({ type: 'setEnabled', enabled: true, expectedVersion: status.version });
  const { teamId } = await seed({
    type: 'createTeam',
    name: '示例发行组',
    leaderThreadId: leader,
    memberThreadIds: [assignee],
  });
  const { taskId, version } = await seed({
    type: 'createTask',
    teamId,
    title: '绘制封面',
    assigneeThreadId: assignee,
  });
  await seed({
    type: 'updateTask',
    teamId,
    taskId,
    expectedVersion: version,
    status: 'blocked',
    waiting: { kind: 'user', audience: 'leader', reason: '封面底色？', options: ['蓝色', '绿色'] },
  });
  const read = async () => {
    const snapshot: TeamsSnapshot = await page.evaluate(async () =>
      (await fetch('/api/teams')).json(),
    );
    return snapshot.teams.find((t) => t.id === teamId)!;
  };
  async function reopen() {
    await page.reload();
    await page.locator('.teams-entry:visible').click();
    await expect(page.locator('.teams-dialog h1')).toHaveText('示例发行组');
  }
  await reopen();
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api/teams') && r.method() === 'POST') writes.push(r.postDataJSON().type);
  });
  await page.locator('.teams-manage').click();
  const editor = page.locator('.teams-editor');
  const role = editor.locator('.teams-duty').last();
  await role.locator('summary').click();
  await role.getByLabel('岗位').fill('设计');
  await role.getByLabel('职责').fill('检查色彩对比度');
  await editor.locator('button[type=submit]').click();
  await expect(editor).toHaveCount(0);
  expect((await read()).memberRoles).toEqual([
    { threadId: assignee, role: '设计', responsibility: '检查色彩对比度' },
  ]);
  const preview = page.locator('.tf-question');
  await expect(preview).toHaveCount(0);
  await page.locator('.tb-row').click();
  const inbox = page.locator('.ti-inbox');
  await expect(inbox.locator(':scope > button')).toHaveAttribute('aria-expanded', 'false');
  await inbox.locator(':scope > button').click();
  await expect(inbox).toContainText('待负责人查收');
  await expect(inbox).toContainText('封面底色？');
  expect(writes).toEqual(['updateTeam']);
  const detail = page.locator('.tf-task-decision');
  await detail.getByRole('button', { name: '交给用户决定' }).click();
  await detail.getByText('决策详情').click();
  await expect(detail.getByRole('button', { name: '收回给负责人' })).toBeVisible();
  await page.locator('.tb-back').click();
  await expect(preview).toContainText('封面底色');
  const bar = page.locator('.tf');
  const dialog = bar.locator('dialog');
  await bar.getByRole('button', { name: /检查遗漏/ }).click();
  await bar.getByRole('button', { name: '暂缓', exact: true }).click();
  await dialog.getByLabel('复核日期').fill('2099-07-09');
  await dialog.locator('[type=submit]').click();
  await expect(preview).toHaveCount(0);
  expect((await read()).tasks[0]?.deferredUntil).toBe('2099-07-09');
  await reopen();
  await bar.getByRole('button', { name: /已暂缓/ }).click();
  await bar.getByRole('button', { name: '复核暂缓' }).click();
  await dialog.getByRole('button', { name: '解除暂缓' }).click();
  await preview.getByRole('button', { name: '回答' }).click();
  await dialog.getByRole('textbox', { name: '回答' }).fill('蓝色');
  await dialog.getByRole('button', { name: '仅记录' }).click();
  await expect(bar).toContainText('未发送消息');
  await reopen();
  await bar.getByRole('button', { name: /决定记录/ }).click();
  await bar.getByRole('button', { name: '改主意' }).click();
  await dialog.getByRole('textbox', { name: '回答' }).fill('绿色');
  await dialog.getByRole('button', { name: '记录并发送' }).click();
  await expect(bar).toContainText('已送达');
  const latest = (await read()).tasks[0]!;
  expect(latest).toMatchObject({
    status: 'assigned',
    waiting: null,
    decisionPending: true,
    dispatch: { status: 'delivered', accepted: false },
  });
  expect(latest.decisions?.map(({ answer, audience }) => [answer, audience])).toEqual([
    ['蓝色', 'user'],
    ['绿色', 'user'],
  ]);
  await page.locator('.tb-row').click();
  await inbox.locator(':scope > button').click();
  await expect(inbox).toContainText('决定待接手');
  await inbox.locator('.ti-history > button').click();
  await expect(inbox.locator('li')).toHaveCount(3);
  await expect(inbox.locator('li').last()).toContainText('绿色');
  expect(writes).toEqual([
    'updateTeam',
    'setWaitingAudience',
    'updateTask',
    'updateTask',
    'decideTask',
    'decideTask',
    'dispatchTask',
  ]);
});

test('keeps a delivered reply pending until its handler explicitly accepts that version', async ({
  page,
}) => {
  const item: TeamTask = {
    ...task,
    title: '#648 · Android Edge 键盘',
    version: 6,
    decisionPending: true,
    decisions: [
      {
        version: 4,
        requestVersion: 3,
        handlerThreadId: 'lead',
        audience: 'user',
        question: '复测输入框位置',
        answer: '横屏时遮挡最后一行',
        requestType: 'acceptance',
        acceptance: { steps: '横屏收起键盘', expected: '输入框完整可见' },
        outcome: 'issue',
        answeredBy: { kind: 'user' },
      },
    ],
    dispatch: {
      operationId: 'sent',
      decisionVersion: 4,
      assigneeThreadId: 'lead',
      accepted: false,
      status: 'delivered',
    },
  };
  const { refresh, commands } = await open(page, [item], () => {});
  await page.locator('.tb-row').click();
  const summary = page.locator('.tb-current > .tf-handler');
  await expect(summary).toContainText('协调 · 待接手');
  await expect(page.locator('.tb-current')).toContainText('已送达');
  item.version++;
  item.dispatch!.accepted = true;
  item.decisions![0]!.acceptedVersion = item.version;
  item.decisionPending = false;
  item.status = 'in_progress';
  await refresh();
  await expect(summary).toHaveText('协调 · 已接手');
  await page.locator('.handoffs > button').click();
  await expect(page.locator('.tf-record')).toContainText('请求 v3 · 答复 v4');
  await expect(page.getByRole('button', { name: '修改反馈' })).toHaveCount(0);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    if (process.env.TEAM_SCREENSHOTS)
      await page.screenshot({
        animations: 'disabled',
        path: process.env.TEAM_SCREENSHOTS + '/02-accepted-' + width + '.png',
      });
  }
  item.version++;
  item.assigneeThreadId = 'other';
  delete item.dispatch;
  await refresh();
  await expect(summary).toHaveCount(0);
  await expect(page.locator('.tf-record')).toContainText('协调 · 已接手（v7）');
  expect(commands).toEqual([]);
});
