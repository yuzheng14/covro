import { randomUUID } from 'node:crypto';
import { expect, test, type Page, type APIRequestContext } from '@playwright/test';
import type { TeamReceipt } from '../../src/shared/teams';
import { confirmCompatibility, controlRuntime, saveConversationHistory } from './helpers';

async function setup(page: Page, request: APIRequestContext) {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await saveConversationHistory(page);
  const leaderThreadId = await page.evaluate(() =>
    localStorage.getItem('codex-web.selected:fixture'),
  );
  async function post(data: Record<string, unknown>): Promise<TeamReceipt> {
    const res = await request.post('/api/teams', {
      headers: { Origin: new URL(page.url()).origin },
      data: { ...data, requestKey: randomUUID() },
    });
    expect(res.status(), await res.text()).toBe(200);
    return res.json();
  }
  const status = await (await request.get('/api/teams/status')).json();
  if (!status.enabled)
    await post({ type: 'setEnabled', enabled: true, expectedVersion: status.version });
  return { leaderThreadId, post };
}

test('a late blocker is reachable without loading its siblings and a failed continuation keeps the branch', async ({
  page,
  request,
}) => {
  const { leaderThreadId, post } = await setup(page, request);
  const { teamId } = await post({
    type: 'createTeam',
    leaderThreadId,
    memberThreadIds: [],
    name: '柏林发布',
  });
  const create = { type: 'createTask', teamId, assigneeThreadId: leaderThreadId };
  const { taskId: parentTaskId } = await post({ ...create, title: '桌面发布' });
  for (let n = 1; n <= 21; n++) await post({ ...create, title: '子任务 ' + n, parentTaskId });
  const { taskId } = await post({ ...create, title: '终检', parentTaskId });
  await post({
    type: 'updateTask',
    teamId,
    taskId,
    expectedVersion: 1,
    status: 'blocked',
    waiting: { kind: 'other', target: '审核', reason: '等待公测' },
  });
  const pages: string[] = [];
  const writes: string[] = [];
  let snapshots = 0;
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    if (path === '/api/teams/page') pages.push(req.postDataJSON().kind);
    if (path === '/api/teams' && req.method() === 'GET') snapshots++;
    if (path === '/api/teams' && req.method() === 'POST') writes.push(req.postDataJSON().type);
  });
  await page.reload();
  await page.locator('.teams-entry:not(.leader-entry):visible').click();
  await expect(page.locator('.tv-blocker')).toContainText('等待公测');
  expect(pages).toEqual([]);
  await page.locator('.tv-blocker .tv-locate').press('Enter');
  const target = page.locator('.tv-task').filter({ hasText: '终检' });
  await expect(target).toBeFocused();
  expect(pages).toContain('path');
  expect(pages).not.toContain('detail');
  await target.press('Enter');
  await expect(page.locator('.tb-current')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(target).toBeFocused();
  let fail = true;
  await page.route('**/api/teams/page', (route) => {
    if (fail && route.request().postDataJSON().branches?.[0]?.cursor) {
      fail = false;
      return route.fulfill({
        status: 503,
        json: { error: { code: 'UNAVAILABLE', message: 'retry' } },
      });
    }
    return route.continue();
  });
  const more = page.locator('.tv-tree .tv-page button');
  await more.press('Enter');
  await expect(page.locator('.tv-tree [role=alert]')).toBeVisible();
  await expect(more).toBeFocused();
  await more.press('Enter');
  await expect(page.locator('.tv-task').filter({ hasText: '子任务 21' })).toBeFocused();
  await expect(target).toHaveCount(1);
  await expect(page.locator('.tv-task')).toHaveCount(23);
  await page.getByRole('button', { name: '总览', exact: true }).click();
  await page.locator('.tv-blocker button').first().press('Enter');
  await expect(page.locator('.tb-current')).toBeFocused();
  await page.keyboard.press('Escape');
  const pin = page.locator('.tb-row').filter({ hasText: '终检' });
  await expect(pin).toBeFocused();
  await page.locator('.tb-forest .tv-page button').press('Enter');
  await expect(page.locator('.tb-row')).toHaveCount(22);
  await expect(pin).toHaveCount(1);
  expect(writes).toEqual([]);
  expect(snapshots).toBe(0);
});

test('the leader can page decisions and revisions without requesting private notes or full teams', async ({
  page,
  request,
}) => {
  const { leaderThreadId, post } = await setup(page, request);
  const { teamId } = await post({
    type: 'createTeam',
    leaderThreadId,
    memberThreadIds: [],
    name: '发行简报',
    memberRoles: [
      { threadId: leaderThreadId, role: '发布经理', responsibility: '仅限内部的职责说明' },
    ],
  });
  let taskId: string | undefined;
  for (let n = 1; n <= 21; n++) {
    ({ taskId } = await post({
      type: 'createTask',
      teamId,
      title: '开放地区 ' + n,
      assigneeThreadId: leaderThreadId,
    }));
    await post({
      type: 'updateTask',
      teamId,
      taskId,
      expectedVersion: 1,
      status: 'blocked',
      waiting: { kind: 'user', audience: 'user', reason: '开放第 ' + n + ' 个地区吗？' },
    });
  }
  let resultId: string | undefined;
  for (let version = 1; version <= 12; version++) {
    ({ resultId } = await post({
      type: 'publishResult',
      teamId,
      taskId,
      expectedTaskVersion: 2,
      title: '发行说明',
      summary: '发布文档 ' + version,
      audience: 'user',
      ...(resultId ? { resultId, expectedVersion: version - 1 } : {}),
    }));
  }
  const reads: { kind: string; leaderThreadId: string }[] = [];
  const writes: string[] = [];
  const briefs: Promise<string>[] = [];
  page.on('response', (res) => {
    if (
      new URL(res.url()).pathname === '/api/teams/page' &&
      res.request().postDataJSON().kind === 'brief'
    )
      briefs.push(res.text());
  });
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    if (path === '/api/teams/page') reads.push(req.postDataJSON());
    if (path === '/api/teams')
      writes.push(req.method() === 'POST' ? req.postDataJSON().type : 'snapshot');
  });
  await page.reload();
  await page.locator('.leader-entry').click();
  const panel = page.locator('.leader-inbox');
  const list = panel
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: '发行简报' }) });
  const more = panel.locator(':scope > .tv-page button');
  await expect(panel.getByText('发行说明')).toHaveCount(0);
  await expect(more).toContainText('20 / 22');
  await more.press('Enter');
  await expect(list.getByText('发行说明')).toBeVisible();
  await list.locator('.tf-filters button').first().click();
  await expect(list.locator('.tf-root')).toHaveCount(21);
  for (const n of [1, 21]) {
    const row = list.locator('.tf-root').filter({ hasText: '开放第 ' + n + ' 个地区吗？' });
    await row.locator('summary').click();
    await expect(row.locator('.tf-line')).toContainText('发布经理');
  }
  expect(writes).toEqual([]);
  expect(reads.map((r) => r.kind)).toEqual(['brief', 'brief']);
  for (const body of await Promise.all(briefs)) {
    expect(body).not.toContain('仅限内部的职责说明');
    expect(body).not.toContain('发布文档');
    expect(body).toContain('发布经理');
  }
  await list.getByText('发行说明').click();
  await expect(page.locator('.tb-summary')).toHaveText('发布文档 12');
  await expect(page.locator('.tb-revision [role=status]')).toBeVisible();
  expect(reads.some((r) => r.kind === 'history')).toBe(false);
  await page.getByRole('button', { name: '历史版本' }).click();
  await page.locator('.tb-version .tv-page button').press('Enter');
  await page.locator('.tb-version [role=combobox]').click();
  await expect(page.getByRole('option')).toHaveCount(12);
  await page.getByRole('option').last().click();
  await expect(page.locator('.tb-summary')).toHaveText('发布文档 1');
  expect(reads.filter((r) => r.kind === 'history')).toHaveLength(2);
  expect(reads.every((r) => r.leaderThreadId === leaderThreadId)).toBe(true);
  expect(writes).toEqual(['markRead']);
});

test('one task placeholder and retry cover failing reads without reloading successful data', async ({
  page,
  request,
}) => {
  const { leaderThreadId, post } = await setup(page, request);
  const { teamId } = await post({
    type: 'createTeam',
    leaderThreadId,
    memberThreadIds: [],
    name: '发布',
  });
  await post({ type: 'createTask', teamId, assigneeThreadId: leaderThreadId, title: '发布说明' });
  await page.reload();
  await page.locator('.teams-entry:not(.leader-entry):visible').click();
  const counts = { path: 0, detail: 0, results: 0 };
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/teams/page', async (route) => {
    const kind: string = route.request().postDataJSON().kind;
    if (kind === 'results') counts.results++;
    if (kind === 'path' || kind === 'detail') {
      const attempt = ++counts[kind];
      await pending;
      if (attempt === 1 || (kind === 'detail' && attempt === 2))
        return route.fulfill({ status: 503, json: {} });
    }
    await route.continue();
  });
  const row = page.locator('.tb-row').filter({ hasText: '发布说明' });
  await row.press('Enter');
  const board = page.locator('.team-board');
  const retry = board.getByRole('button', { name: '重试', exact: true });
  await expect.poll(() => ({ ...counts })).toEqual({ path: 1, detail: 1, results: 1 });
  await expect(board.getByRole('status')).toHaveText('正在加载任务详情');
  await expect(board.locator('.tb-back')).toBeFocused();
  release();
  await expect(board.getByRole('alert')).toHaveText('无法加载任务详情');
  await expect(retry).toHaveCount(1);
  await retry.press('Enter');
  await expect.poll(() => counts.detail).toBe(2);
  await expect(retry).toBeVisible();
  await expect(board.locator('.tb-back')).toBeFocused();
  await retry.press('Enter');
  await expect(board.locator('.tb-current')).toBeFocused();
  await expect(board.getByRole('alert')).toHaveCount(0);
  expect(counts).toEqual({ path: 2, detail: 3, results: 1 });
});

test('a refreshed list does not announce success over a failed task', async ({ page, request }) => {
  const { leaderThreadId, post } = await setup(page, request);
  const { teamId } = await post({
    type: 'createTeam',
    leaderThreadId,
    memberThreadIds: [],
    name: '更新',
  });
  await post({ type: 'createTask', teamId, assigneeThreadId: leaderThreadId, title: '更新清单' });
  await page.reload();
  await page.locator('.teams-entry:not(.leader-entry):visible').click();
  let reads = 0;
  await page.route('**/api/teams/page', (route) => {
    if (route.request().postDataJSON().kind !== 'detail') return route.continue();
    if (++reads === 1)
      return route.fulfill({
        status: 409,
        json: { error: { code: 'TEAM_VERSION_CONFLICT', message: 'refresh' } },
      });
    return route.fulfill({ status: 503, json: {} });
  });
  const row = page.locator('.tb-row').filter({ hasText: '更新清单' });
  await row.click();
  await expect.poll(() => reads).toBeGreaterThan(1);
  await expect(page.getByRole('alert')).toHaveText('无法加载任务详情');
  const notice = page.getByText('团队数据有变化，已刷新列表。');
  await expect(notice).toHaveCount(0);
  await page.locator('.tb-back').click();
  await expect(row).toBeVisible();
  await expect(notice).toBeVisible();
});
