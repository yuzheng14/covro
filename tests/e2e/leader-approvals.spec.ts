import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import type { ApprovalSnapshot, Operation } from '../../src/shared/types';
import type { TeamReceipt, TeamsSnapshot } from '../../src/shared/teams';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  testOrigin,
  trackOperationPosts,
} from './helpers';

async function submit(request: APIRequestContext, path: string, data: object = {}) {
  const res = await request.post('/api/' + path, {
    headers: { Origin: testOrigin },
    data: { clientOperationId: randomUUID(), ...data },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
  const op = (await res.json()) as Operation;
  expect(op.status).toBe('acknowledged');
  return op.result as { threadId: string; turnId: string };
}
async function team(request: APIRequestContext, data: object): Promise<TeamReceipt> {
  const res = await request.post('/api/teams', {
    headers: { Origin: testOrigin },
    data: { requestKey: randomUUID(), ...data },
  });
  expect(res.ok(), await res.text()).toBeTruthy();
  return res.json();
}
async function start(
  request: APIRequestContext,
  name: string,
  prompt: string,
  project = 'fixture',
) {
  const { threadId } = await submit(request, 'projects/' + project + '/threads');
  await submit(request, 'threads/' + threadId + '/rename', { name });
  const { turnId } = await submit(request, 'threads/' + threadId + '/turns', {
    text: prompt + ' [title-fail]',
  });
  return { threadId, turnId };
}
async function setup(page: Page, request: APIRequestContext, retry = false) {
  await controlRuntime(request, { reset: true, fixtureOptions: { retryCommandApproval: retry } });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  const leaderThreadId = await page.evaluate(() =>
    localStorage.getItem('codex-web.selected:fixture')!,
  );
  await submit(request, 'threads/' + leaderThreadId + '/rename', { name: 'Release' });
  await submit(request, 'threads/' + leaderThreadId + '/turns', {
    text: 'Release notes [sticky-prompt] [title-fail]',
  });
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  const { threadId, turnId } = await start(
    request,
    'Reviews',
    retry ? '[approval]' : '[paired-approvals]',
    'fixture-other',
  );
  const temporary = await start(request, 'Reviews', '[file-approval]');
  await team(request, { type: 'setEnabled', enabled: true, expectedVersion: 0 });
  const { teamId } = await team(request, {
    type: 'createTeam',
    name: 'Release',
    leaderThreadId,
    memberThreadIds: [threadId],
  });
  for (const title of ['Prepare notes', 'Compare builds', 'Reviews']) {
    await team(request, {
      type: 'createTask',
      teamId,
      title,
      assigneeThreadId: title === 'Reviews' ? leaderThreadId : threadId,
    });
  }
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.approvals-trigger')).toHaveText(retry ? '2' : '3');
  await expect(page.locator('.leader-entry')).toBeVisible();
  return { leaderThreadId, threadId, turnId, temporary, teamId };
}

test('pins a single RPC across projects without guessing a task or exposing a temporary executor', async ({
  page,
  request,
}) => {
  const { leaderThreadId, threadId, turnId, temporary } = await setup(page, request);
  const brief: TeamsSnapshot = await (
    await request.get('/api/teams?leaderThreadId=' + leaderThreadId)
  ).json();
  expect(brief.teams[0]!.tasks).toHaveLength(0);
  const teams: TeamsSnapshot = await (await request.get('/api/teams')).json();
  const snapshot: ApprovalSnapshot = await (
    await request.get('/api/approvals?scope=fixture&view=all')
  ).json();
  const actions = snapshot.entries.filter((e) => e.threadId === threadId).map((e) => e.action);
  const roster = teams.teams[0]!;
  expect(roster.tasks.filter((t) => t.assigneeThreadId === threadId)).toHaveLength(2);
  expect(roster.tasks.every((t) => !t.dispatch)).toBeTruthy();
  expect(actions).toHaveLength(2);
  expect(actions.every((a) => a.turnId === turnId)).toBeTruthy();
  expect(actions[0]!.rpcId).not.toBe(actions[1]!.rpcId);
  expect(actions[0]!.actionId).not.toBe(actions[1]!.actionId);
  expect(roster.members.some((m) => m.threadId === temporary.threadId)).toBeFalsy();
  expect(snapshot.entries.every((e) => e.title === 'Reviews')).toBeTruthy();
  const input = page.locator('.composer-box textarea');
  await input.fill('Check both results');
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 7, 'backward'));
  const scroll = page.locator('.conversation-scroll');
  await scroll.evaluate((el) => (el.scrollTop = 320));
  const posts = trackOperationPosts(page);
  const entry = page.locator('.leader-entry');
  await entry.press('Enter');
  const rows = page.locator('.leader-approval');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('另一个项目 / Reviews');
  await expect(rows.first()).toHaveAccessibleName(/查看审批/);
  await expect(page.locator('.leader-inbox')).not.toHaveText(
    /example.com|printf|Prepare notes|Compare builds|文件变更|暂时没有/,
  );
  const panel = page.locator('.approvals-dialog');
  for (const action of actions) {
    const row = rows.filter({ hasText: action.actionId.slice(-8) });
    const targeted = page.waitForResponse((r) => r.url().endsWith('actionId=' + action.actionId));
    await row.press('Enter');
    const body: ApprovalSnapshot = await (await targeted).json();
    expect(body.entries.map((e) => e.action.actionId)).toEqual([action.actionId]);
    await expect(panel.locator('.approval-entry')).toHaveCount(1);
    await expect(panel).toContainText('另一个项目');
    await expect(panel.locator('.approval-source code')).toHaveText(
      '#' + action.actionId.slice(-8),
    );
    await expect(panel).toContainText(action.kind === 'command' ? 'printf' : 'example.com');
    await expect(panel.getByRole('button', { name: '关闭' })).toBeFocused();
    if (action.kind === 'command') await page.keyboard.press('Escape');
    else await panel.getByRole('button', { name: '团队简报' }).press('Enter');
    await expect(row).toBeFocused();
  }
  await page.keyboard.press('Escape');
  await expect(entry).toBeFocused();
  await expect(input).toHaveValue('Check both results');
  await expect(input).toHaveJSProperty('selectionStart', 2);
  await expect(input).toHaveJSProperty('selectionEnd', 7);
  await expect(input).toHaveJSProperty('selectionDirection', 'backward');
  await expect(scroll).toHaveJSProperty('scrollTop', 320);
  expect(posts).toEqual([]);
});

test('a second browser handles the request and a same-item retry never replaces it', async ({
  page,
  request,
  context,
}) => {
  const { threadId } = await setup(page, request, true);
  const other = await context.newPage();
  await other.goto('/');
  await other.locator('.approvals-trigger').click();
  await other.locator('.approval-filters .button').nth(1).click();
  const card = other.locator('.approval-entry').filter({ hasText: 'printf' });
  await expect(card).toHaveCount(1);
  const posts = trackOperationPosts(page);
  await page.locator('.leader-entry').click();
  const row = page.locator('.leader-approval');
  const old = await row.locator('code').innerText();
  await row.press('Enter');
  const panel = page.locator('.approvals-dialog');
  await expect(panel).toContainText('printf');
  const decision = other.waitForRequest(/\/resolve$/);
  await card.getByRole('button', { name: '允许本次', exact: true }).click();
  const id = (await decision).url().split('/').at(-2)!;
  expect(id.endsWith(old)).toBe(true);
  await expect(panel).toContainText('该请求已处理或失效');
  await expect(panel.locator('.approval-entry')).toHaveCount(0);
  await panel.getByRole('button', { name: '刷新状态' }).click();
  await expect(panel.locator('.approval-entry')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.team-board-dialog .tb-bar button')).toBeFocused();
  await expect(row.locator('code')).not.toHaveText(old);
  await row.click();
  await expect(panel).toContainText('printf');
  await expect(panel.locator('.approval-source')).toHaveAttribute('title', threadId);
  expect(posts).toEqual([]);
  await other.close();
});

test('revalidates membership, leader and feature state without resolving anything', async ({
  page,
  request,
}) => {
  const { teamId, leaderThreadId, threadId } = await setup(page, request);
  const posts = trackOperationPosts(page);
  const entry = page.locator('.leader-entry');
  await entry.click();
  const row = page.locator('.leader-approval').first();
  await expect(row).toBeVisible();
  const update = {
    type: 'updateTeam',
    name: 'Release',
    teamId,
    leaderThreadId,
    memberThreadIds: [threadId],
  };
  await team(request, { ...update, expectedVersion: 1, memberThreadIds: [] });
  await row.click();
  await expect(row).toHaveCount(0);
  await expect(page.locator('.approvals-dialog')).toHaveCount(0);
  await team(request, { ...update, expectedVersion: 2 });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await row.click();
  await expect(page.locator('.approval-entry')).toBeVisible();
  await team(request, {
    ...update,
    expectedVersion: 3,
    leaderThreadId: threadId,
    memberThreadIds: [leaderThreadId],
  });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.approvals-dialog, .leader-inbox, .leader-entry')).toHaveCount(0);
  await team(request, { ...update, expectedVersion: 4 });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await entry.click();
  await row.click();
  await expect(page.locator('.approval-entry')).toBeVisible();
  const { version } = await (await request.get('/api/teams/status')).json();
  await team(request, { type: 'setEnabled', enabled: false, expectedVersion: version });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.approvals-dialog, .leader-inbox, .leader-entry')).toHaveCount(0);
  expect(posts).toEqual([]);
});

test('withdrawal while disconnected and changing project cannot revive a pinned request', async ({
  page,
  request,
  context,
}) => {
  const { threadId, turnId, leaderThreadId } = await setup(page, request, true);
  const posts = trackOperationPosts(page);
  const entry = page.locator('.leader-entry');
  await entry.click();
  await page.locator('.leader-approval').click();
  await expect(page.locator('.approval-entry')).toBeVisible();
  await context.setOffline(true);
  await expect(page.locator('.approvals-dialog, .leader-inbox')).toHaveCount(0);
  await submit(request, 'threads/' + threadId + '/interrupt', { expectedTurnId: turnId });
  await context.setOffline(false);
  await expect(page.locator('.approvals-trigger')).toHaveText('1');
  await entry.click();
  await expect(page.locator('.leader-inbox')).toContainText('暂时没有');
  await submit(request, 'threads/' + threadId + '/turns', { text: '[network]' });
  await expect(page.locator('.leader-approval')).toHaveCount(1);
  await page.locator('.leader-approval').click();
  await expect(page.locator('.approval-entry')).toContainText('example.com');
  await page.locator('.approval-source').click();
  await expect(page.locator('.approvals-dialog, .leader-inbox')).toHaveCount(0);
  await expect(page.locator('.pending-actions .action-card')).toBeFocused();
  await page.locator('[data-thread-id="' + leaderThreadId + '"]').press('Enter');
  await expect(entry).toBeVisible();
  await expect(page.locator('.approvals-dialog')).toHaveCount(0);
  expect(posts).toEqual([]);
});

async function previewTask(page: Page, request: APIRequestContext, nextStep: string) {
  const { teamId, leaderThreadId, threadId } = await setup(page, request);
  const { threadId: assigneeThreadId } = await submit(request, 'projects/fixture/threads');
  await submit(request, 'threads/' + assigneeThreadId + '/rename', { name: 'Preview' });
  await team(request, {
    type: 'updateTeam',
    name: 'Release',
    teamId,
    leaderThreadId,
    memberThreadIds: [threadId, assigneeThreadId],
    expectedVersion: 1,
  });
  const { taskId } = await team(request, {
    type: 'createTask',
    teamId,
    title: 'Preview checks',
    nextStep,
    assigneeThreadId,
  });
  return { teamId, taskId };
}

test('a member question returns to the same briefing row without sending or losing the leader draft', async ({
  page,
  request,
}) => {
  const { teamId, taskId } = await previewTask(page, request, '[questions]');
  const receipt = await team(request, { type: 'dispatchTask', teamId, taskId, expectedVersion: 1 });
  expect(receipt.dispatch?.status).toBe('delivered');
  const input = page.locator('.composer-box textarea');
  await input.fill('Draft for Release');
  const posts = trackOperationPosts(page);
  await page.locator('.leader-entry').press('Enter');
  const row = page.locator('.leader-question');
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAccessibleName(/Preview checks.*查看原问题/);
  await row.press('Enter');
  await expect(page.locator('.pending-actions [data-attention-kind="action"]')).toBeFocused();
  await page.locator('.leader-return').press('Enter');
  await expect(row).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(input).toHaveValue('Draft for Release');
  expect(posts).toEqual([]);
});

test('a delivered dispatch supplies same-turn context and only the native center can decline', async ({
  page,
  request,
}) => {
  const { teamId, taskId } = await previewTask(page, request, '[network]');
  await team(request, {
    type: 'publishResult',
    teamId,
    taskId,
    expectedTaskVersion: 1,
    title: 'Preview link',
    summary: 'Ready',
    audience: 'user',
  });
  const receipt = await team(request, { type: 'dispatchTask', teamId, taskId, expectedVersion: 1 });
  expect(receipt.dispatch?.status).toBe('delivered');
  const posts = trackOperationPosts(page);
  await page.locator('.leader-entry').click();
  const row = page.locator('.leader-approval').filter({ hasText: 'Preview checks' });
  await expect(row).toContainText('同轮交办');
  await row.press('Enter');
  const panel = page.locator('.approvals-dialog');
  await expect(panel.locator('.approval-entry')).toContainText('example.com');
  expect(posts).toEqual([]);
  await panel.getByRole('button', { name: '拒绝', exact: true }).press('Enter');
  await expect(panel).toContainText('该请求已处理或失效');
  await page.keyboard.press('Escape');
  await expect(row).toHaveCount(0);
  await expect(page.locator('.team-board-dialog .tb-bar button')).toBeFocused();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatch(/\/api\/actions\/[^/]+\/resolve$/);
});

test.describe('touch return', () => {
  test.use({ hasTouch: true });
  test('the narrow approval center returns to the tapped member without moving the reader', async ({
    page,
    request,
  }) => {
    await setup(page, request);
    await page.setViewportSize({ width: 320, height: 680 });
    await page.emulateMedia({ colorScheme: 'dark' });
    const scroll = page.locator('.conversation-scroll');
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await scroll.evaluate((el) => (el.scrollTop = 320));
    await expect(page.locator('.sticky-prompt')).toBeVisible();
    const posts = trackOperationPosts(page);
    const entry = page.locator('.leader-entry');
    await entry.tap();
    const row = page.locator('.leader-approval').filter({ hasText: '网络访问' });
    await row.tap();
    const panel = page.locator('.approvals-dialog');
    await expect(panel).toContainText('example.com');
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await panel.getByRole('button', { name: '团队简报' }).tap();
    await expect(row).toBeFocused();
    await page.locator('.team-board-dialog .tb-bar button').tap();
    await expect(entry).toBeFocused();
    await expect(scroll).toHaveJSProperty('scrollTop', 320);
    expect(posts).toEqual([]);
  });
});

test('briefing expands only routed questions and returns to the exact reporting item', async ({
  page,
  request,
}) => {
  const { teamId, leaderThreadId, threadId } = await setup(page, request);
  const reply = page.locator('[data-reply-id]').last();
  const source = {
    threadId: leaderThreadId,
    projectId: 'fixture',
    turnId: await page.locator('.turn').getAttribute('data-turn-id'),
    itemId: await reply.getAttribute('data-reply-id'),
  };
  for (const waiting of [
    { kind: 'other', target: 'QA', reason: '请审批并回答进度？' },
    { kind: 'user', audience: 'leader', reason: '内部提问' },
    { kind: 'user', audience: 'user', reason: '选择发布日', source },
    { kind: 'user', audience: 'user', reason: '选择渠道', source },
  ]) {
    const { taskId } = await team(request, {
      type: 'createTask',
      teamId,
      title: '发布准备',
      assigneeThreadId: threadId,
    });
    await team(request, {
      type: 'updateTask',
      teamId,
      taskId,
      status: 'blocked',
      expectedVersion: 1,
      waiting,
    });
  }
  await page.setViewportSize({ width: 320, height: 680 });
  const writes: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/api\/(teams$|actions\/)/.test(req.url()))
      writes.push(req.url());
  });
  await page.locator('.leader-entry').click();
  const panel = page.locator('.leader-inbox');
  await panel.getByRole('button', { name: /^等你处理\s*2$/ }).click();
  const rows = panel.locator('.tf-root');
  await expect(rows).toHaveCount(2);
  await expect(panel).not.toContainText(/请审批并回答进度|内部提问/);
  await expect(panel.getByRole('button', { name: '回答', exact: true })).toHaveCount(0);
  const channel = rows.filter({ hasText: '选择渠道' });
  await expect(channel.locator('summary')).toContainText('待决定');
  await expect(channel.locator('summary')).toContainText('Release · 发布准备');
  await channel.locator('summary').press('Enter');
  await expect(channel.locator('.tf-line')).toContainText('Reviews');
  const answer = channel.getByRole('button', { name: '回答', exact: true });
  await answer.press('Enter');
  await expect(page.getByRole('dialog', { name: '回答' })).toContainText('选择渠道');
  await page.keyboard.press('Escape');
  await expect(answer).toBeFocused();
  await channel.getByRole('button', { name: '查看原问题' }).press('Enter');
  await expect(panel).toHaveCount(0);
  await expect(reply).toBeFocused();
  expect(writes).toEqual([]);
});
