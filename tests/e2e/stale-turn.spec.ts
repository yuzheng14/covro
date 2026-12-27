import { randomUUID } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';
import type { ThreadView } from '../../src/shared/types';
import { confirmCompatibility, controlRuntime, openModelSettings, testOrigin } from './helpers';

const input = (page: Page) => page.locator('.composer-box textarea');
const send = (page: Page) => page.locator('.composer-submit button');
const failure = (page: Page) => page.locator('.failed-message');
const steer = '**/api/threads/*/steer';
const turns = '**/api/threads/*/turns';
const settings = '**/api/threads/*/live-settings';

async function staleTurn(page: Page) {
  const request = page.request;
  let paused = false;
  await page.routeWebSocket('**/ws?overview=1', (socket) => {
    const server = socket.connectToServer();
    server.onMessage((raw) => {
      if (!paused) socket.send(raw);
    });
  });
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await input(page).fill('[approval] 检查清单');
  await send(page).click();
  await expect(page.locator('.action-card')).toBeVisible();
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const read = async () => (await (await request.get('/api/threads/' + id)).json()) as ThreadView;
  const thread = await read();
  const action = thread.actions.find((a) => a.status === 'pending')!;
  const finish = async () => {
    paused = true;
    const response = await request.post('/api/actions/' + action.actionId + '/resolve', {
      headers: { Origin: testOrigin },
      data: { clientOperationId: randomUUID(), resolution: { decision: action.options[0]!.id } },
    });
    expect(response.ok()).toBeTruthy();
    await expect.poll(async () => (await read()).turns.at(-1)?.status).toBe('completed');
  };
  return {
    finish,
    read,
    resume: () => {
      paused = false;
    },
    turn: thread.turns.at(-1)!.id,
  };
}

async function conflict(page: Page, wakeByAgent = false) {
  const task = await staleTurn(page);
  await task.finish();
  if (wakeByAgent) {
    await controlRuntime(page.request, { wakeByAgent: (await task.read()).id });
    await expect.poll(async () => (await task.read()).turns.at(-1)?.status).toBe('waitingApproval');
  }
  await input(page).fill('核对第一项');
  const rejected = page.waitForResponse(steer);
  await send(page).click();
  const response = await rejected;
  expect(response.status()).toBe(409);
  expect((await response.json()).error.code).toBe('TURN_CONFLICT');
  const original = response.request().postDataJSON();
  expect(original.expectedTurnId).toBe(task.turn);
  expect(
    (await task.read()).pendingMessages?.some((m) => m.id === original.clientOperationId),
  ).toBeFalsy();
  await expect(failure(page)).toContainText('核对第一项');
  await input(page).fill('第二项可先发送');
  return { ...task, original };
}

test('a steer rejected before dispatch refreshes a stale turn without waiting for live events', async ({
  page,
}) => {
  const task = await conflict(page);
  await expect(failure(page)).toContainText('将开始新一轮');
  await expect(failure(page)).not.toContainText('未收到回执');
  await expect(page.locator('.action-card')).toHaveCount(0);
  const edit = failure(page).getByRole('button', { name: '编辑消息' });
  await edit.press('Enter');
  await expect(failure(page).locator('textarea')).toHaveValue(task.original.text);
  await failure(page).locator('textarea').press('Escape');
  await expect(input(page)).toHaveValue('第二项可先发送');
  task.resume();
  const b = page.waitForRequest(turns);
  await send(page).click();
  expect((await b).postDataJSON().text).toBe('第二项可先发送');
  await expect(page.locator('.turn')).toHaveCount(2);
  await expect(page.locator('.turn').nth(1).locator('.turn-heading .status')).toHaveText('已完成');
  const retry = page.waitForRequest(turns);
  await failure(page).locator('.failed-retry').click();
  const body = (await retry).postDataJSON();
  expect(body.clientOperationId).not.toBe(task.original.clientOperationId);
  expect(body.text).toBe(task.original.text);
  expect(body.expectedTurnId).toBeUndefined();
  expect(body.replaceFailedId).toBeUndefined();
  await expect(failure(page)).toHaveCount(0);
  await expect(page.locator('.turn')).toHaveCount(3);
});
test('queued live settings expire with their turn and do not redirect the next draft', async ({
  page,
}) => {
  const task = await staleTurn(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sent: string[] = [];
  await page.route(settings, async (route) => {
    sent.push(route.request().postDataJSON().expectedTurnId);
    await gate;
    await route.continue();
  });
  await input(page).fill('下一轮配置');
  await openModelSettings(page);
  const fast = page.getByRole('button', { name: 'Fast 模式', exact: true, includeHidden: true });
  await fast.click();
  await expect.poll(() => sent.length).toBe(1);
  await fast.click();
  await page.getByRole('button', { name: '关闭模型设置', exact: true }).click();
  await task.finish();
  const response = page.waitForResponse(settings);
  release();
  expect((await response).status()).toBe(409);
  await expect(page.locator('.action-card')).toHaveCount(0);
  await expect(failure(page)).toHaveCount(0);
  await expect(input(page)).toHaveValue('下一轮配置');
  task.resume();
  const b = page.waitForRequest(turns);
  await send(page).click();
  expect((await b).postDataJSON().text).toBe('下一轮配置');
  await expect(page.locator('.turn')).toHaveCount(2);
  expect(sent).toEqual([task.turn]);
});

test('a stale steer never follows an agent-started task without confirmation', async ({ page }) => {
  const task = await conflict(page, true);
  const latest = await task.read();
  const turn = latest.turns.at(-1)!;
  expect(turn.id).not.toBe(task.original.expectedTurnId);
  expect(latest.execution?.turnId).toBe(turn.id);
  expect(turn.items.some((item) => item.sessionMessage?.direction === 'incoming')).toBe(true);
  await expect(failure(page).locator('.failed-retry')).toHaveText('追加到当前任务');
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/steer')) requests.push(r.postDataJSON().text);
  });
  task.resume();
  const b = page.waitForResponse(steer);
  await send(page).click();
  expect((await b).request().postDataJSON().expectedTurnId).toBe(turn.id);
  expect((await b).ok()).toBe(true);
  await failure(page).locator('.failed-retry').press('Enter');
  await expect(failure(page).getByRole('alert')).toContainText('任务已切换');
  expect(requests).toEqual(['第二项可先发送']);
  await failure(page).getByRole('button', { name: '取消' }).press('Escape');
  await failure(page).getByRole('button', { name: '编辑消息' }).click();
  await failure(page).locator('textarea').fill('修订后的第一项');
  await failure(page).getByRole('button', { name: '追加到当前任务' }).click();
  await expect(failure(page).getByRole('alert')).toContainText('任务已切换');
  expect(requests).toHaveLength(1);
  const a = page.waitForResponse(steer);
  await failure(page).getByRole('button', { name: '确认发送' }).click();
  const retry = await a;
  expect(retry.ok()).toBe(true);
  expect(retry.request().postDataJSON()).toMatchObject({
    expectedTurnId: turn.id,
    text: '修订后的第一项',
  });
  expect(retry.request().postDataJSON().clientOperationId).not.toBe(
    task.original.clientOperationId,
  );
  await expect(failure(page)).toHaveCount(0);
  expect(requests).toEqual(['第二项可先发送', '修订后的第一项']);
});

test('the user must approve a different active target again if it changes during confirmation', async ({
  page,
}) => {
  const task = await conflict(page);
  await expect(failure(page)).toContainText('将开始新一轮');
  task.resume();
  await input(page).fill('[approval] B');
  await send(page).click();
  const action = page.locator('.action-card');
  await expect(action).toBeVisible();
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/steer')) posts.push(r.postDataJSON().expectedTurnId);
  });
  await failure(page).locator('.failed-retry').click();
  const confirm = failure(page).getByRole('button', { name: '确认发送' });
  await expect(confirm).toBeVisible();
  await action.getByRole('button', { name: '允许本次', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await expect(failure(page)).toContainText('将开始新一轮');
  await input(page).fill('[approval] C');
  await send(page).click();
  await expect(action).toBeVisible();
  await failure(page).locator('.failed-retry').click();
  await expect(confirm).toBeVisible();
  expect(posts).toHaveLength(0);
  const current = (await task.read()).turns.at(-1)!.id;
  const submitted = page.waitForResponse(steer);
  await confirm.click();
  expect((await submitted).ok()).toBe(true);
  expect(posts).toEqual([current]);
});
