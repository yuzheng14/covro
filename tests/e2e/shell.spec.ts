import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import {
  openNavigationDrawer,
  confirmCompatibility,
  controlRuntime,
  projectGroup,
  testOrigin,
} from './helpers';

test.beforeEach(async ({ page, request }) => {
  await controlRuntime(request, { reset: true });
  await page.goto('/');
  await confirmCompatibility(page);
  await page.getByRole('button', { name: '打开 Shell 面板', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Shell 面板' })).toBeVisible();
});

test('streams a command, reports its exit code and reuses history', async ({ page }, info) => {
  const panel = page.getByRole('region', { name: 'Shell 面板' });
  await page.screenshot({ path: info.outputPath('shell-desktop-open.png') });
  await panel
    .getByRole('textbox', { name: 'Shell 命令', exact: true })
    .fill("printf 'Checking project…\\n'; pwd; sleep 3; printf 'All checks complete.\\n'");
  await panel.getByRole('button', { name: '执行命令', exact: true }).click();
  await expect(panel.getByLabel('Shell 输出')).toContainText('Checking project…');
  await expect(panel.getByRole('button', { name: '中断命令', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('shell-desktop-running.png') });
  await expect(panel.locator('.shell-result-status')).toContainText('退出码 0');
  await expect(panel.getByLabel('Shell 输出')).toContainText('All checks complete.');
  await page.screenshot({ path: info.outputPath('shell-desktop-completed.png') });
  await panel.getByRole('button', { name: '复用命令', exact: true }).click();
  await expect(panel.getByRole('textbox', { name: 'Shell 命令', exact: true })).toHaveValue(
    /Checking project/,
  );
  await panel
    .getByRole('textbox', { name: 'Shell 命令', exact: true })
    .fill("printf 'Example failure\\n' >&2; exit 7");
  await panel.getByRole('button', { name: '执行命令', exact: true }).click();
  await expect(panel.getByLabel('Shell 输出')).toContainText('Example failure');
  await expect(panel.locator('.shell-result-status')).toContainText('退出码 7');
  await expect(panel.locator('.shell-stderr')).toContainText('Example failure');
});

test('keeps project ownership through collapse, close, navigation and interruption', async ({
  page,
}) => {
  const panel = page.getByRole('region', { name: 'Shell 面板' });
  await panel
    .getByRole('textbox', { name: 'Shell 命令', exact: true })
    .fill("printf 'original project\\n'; sleep 30");
  await panel.getByRole('button', { name: '执行命令', exact: true }).click();
  await expect(panel.getByLabel('Shell 输出')).toContainText('original project');
  await panel
    .getByRole('textbox', { name: 'Shell 命令', exact: true })
    .fill('echo original-project-draft');
  await panel.getByRole('button', { name: '收起 Shell', exact: true }).click();
  await expect(panel).toContainText('收起不会停止命令');
  await expect(panel.locator('.shell-heading code')).toContainText('original project');
  await expect(panel.locator('.shell-running')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('collapsed.png') });
  await panel.getByRole('button', { name: '关闭 Shell 面板', exact: true }).click();
  await expect(page.getByLabel('运行中的 Shell 命令')).toHaveText('1');
  await projectGroup(page, '另一个项目')
    .getByRole('button', { name: '另一个项目', exact: true })
    .click();
  await page.getByRole('button', { name: '打开 Shell 面板', exact: true }).click();
  await expect(panel.locator('.shell-heading')).toContainText('另一个项目');
  await expect(panel.locator('.shell-location')).toContainText('other-project');
  await expect(panel).toContainText('其他项目仍在执行：测试项目');
  await expect(panel.getByRole('textbox', { name: 'Shell 命令', exact: true })).toHaveValue('');
  await projectGroup(page).getByRole('button', { name: '测试项目', exact: true }).click();
  await expect(panel.getByRole('textbox', { name: 'Shell 命令', exact: true })).toHaveValue(
    'echo original-project-draft',
  );
  await expect(panel.getByLabel('Shell 输出')).toContainText('original project');
  await panel.getByRole('button', { name: '中断命令', exact: true }).click();
  await expect(panel.locator('.shell-result-status')).toContainText('已中断');
});

test('retains output across browser disconnection and reconnects without re-execution', async ({
  page,
  context,
}) => {
  const panel = page.getByRole('region', { name: 'Shell 面板' });
  await panel
    .getByRole('textbox', { name: 'Shell 命令', exact: true })
    .fill("printf 'before disconnect\\n'; sleep 4; printf 'after reconnect\\n'");
  await panel.getByRole('button', { name: '执行命令', exact: true }).click();
  await expect(panel.getByLabel('Shell 输出')).toContainText('before disconnect');
  await context.setOffline(true);
  await expect(panel).toContainText('Shell 连接已断开');
  await expect(panel.getByLabel('Shell 输出')).toContainText('before disconnect');
  await expect(panel.getByRole('button', { name: '中断命令', exact: true })).toBeDisabled();
  await context.setOffline(false);
  await expect(panel).not.toContainText('Shell 连接已断开');
  await expect(panel.getByLabel('Shell 输出')).toContainText('after reconnect');
  await expect(panel.locator('.shell-result-status')).toContainText('退出码 0');
});

test('recovers a lost execution receipt without starting the command twice', async ({
  page,
  request,
}) => {
  const panel = page.getByRole('region', { name: 'Shell 面板' });
  let submissions = 0;
  await page.route('**/api/projects/fixture/shell', async (route) => {
    submissions++;
    await route.fetch();
    await route.abort('failed');
  });
  const command = "printf 'lost receipt recovered\\n'";
  await panel.getByRole('textbox', { name: 'Shell 命令', exact: true }).fill(command);
  await panel.getByRole('button', { name: '执行命令', exact: true }).click();
  await expect(panel.getByLabel('Shell 输出')).toContainText('lost receipt recovered');
  await expect(panel.locator('.shell-result-status')).toContainText('退出码 0');
  await expect(panel.getByRole('status').filter({ hasText: '正在核对命令的提交结果' })).toHaveCount(
    0,
  );
  expect(submissions).toBe(1);
  const snapshot = await (await request.get('/api/shell')).json();
  expect(
    snapshot.commands.filter((entry: { command: string }) => entry.command === command),
  ).toHaveLength(1);
});

test('allows command execution in a narrow viewport without horizontal overflow', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = page.getByRole('region', { name: 'Shell 面板' });
  await panel.getByRole('button', { name: '关闭 Shell 面板', exact: true }).click();
  await openNavigationDrawer(page);
  const entry = page.getByRole('button', { name: '打开 Shell 面板', exact: true });
  await expect(entry).toBeInViewport();
  await entry.click();
  await panel
    .getByRole('textbox', { name: 'Shell 命令', exact: true })
    .fill("printf 'Mobile shell ready\\n'; pwd");
  await panel.getByRole('button', { name: '执行命令', exact: true }).click();
  await expect(panel.getByLabel('Shell 输出')).toContainText('Mobile shell ready');
  await expect(panel.locator('.shell-result-status')).toContainText('退出码 0');
  await expect(panel.getByRole('button', { name: '执行命令', exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.screenshot({ path: info.outputPath('shell-mobile-completed.png') });
});

async function savedSession(request: APIRequestContext, name: string) {
  const post = async (url: string, data = {}) => {
    const response = await request.post(url, {
      headers: { Origin: testOrigin },
      data: { clientOperationId: randomUUID(), ...data },
    });
    const op = await response.json();
    expect(op.status).toBe('acknowledged');
    return op.result;
  };
  const { threadId } = await post('/api/unassigned/threads');
  const path = `/api/threads/${threadId}`;
  await post(`${path}/rename`, { name });
  await post(`${path}/turns`, { text: '检查输出目录 [title-fail]' });
  const read = async () => (await request.get(path)).json();
  await expect.poll(async () => (await read()).turns.at(-1)?.status).toBe('completed');
  const { cwd } = await read();
  return { threadId, path, cwd };
}

test('keeps Shell history, output and drafts separate across a project and two unassigned sessions', async ({
  page,
  request,
}) => {
  const a = await savedSession(request, '检查构建产物');
  const b = await savedSession(request, '检查日志');
  const panel = page.locator('.shell-panel');
  const input = panel.locator('textarea');
  const cwd = panel.locator('.shell-location code');
  const output = panel.locator('.shell-output');
  const project = await cwd.innerText();
  const run = async (dir: string) => {
    await expect(cwd).toHaveText(dir);
    await expect(input).toHaveValue('');
    await expect(output).toHaveCount(0);
    await input.fill('pwd');
    await input.press('Control+Enter');
    await expect(output).toHaveText(dir);
    await expect(panel.locator('.shell-result-status')).toContainText('退出码 0');
  };
  const select = (id: string) => page.locator(`[data-thread-id="${id}"]`).click();
  await run(project);
  await input.fill('echo project');
  await page.getByRole('button', { name: '新建会话（无需项目）', exact: true }).click();
  await expect(panel).toContainText('先发送第一条消息');
  await expect(cwd).toHaveText('—');
  await expect(input).toBeDisabled();
  await expect(panel.locator('button[type="submit"]')).toBeDisabled();
  await select(a.threadId);
  await expect(panel.locator('.shell-project')).toHaveText('检查构建产物');
  await run(a.cwd);
  await input.fill("printf 'only A'; sleep 30");
  await input.press('Meta+Enter');
  await expect(output).toHaveText('only A');
  await input.fill('echo A');
  await select(b.threadId);
  await expect(panel.locator('.shell-background')).toContainText('检查构建产物');
  await run(b.cwd);
  await page.screenshot({ path: test.info().outputPath('shell-session-switch.png') });
  await input.fill('echo B');
  await select(a.threadId);
  await expect(input).toHaveValue('echo A');
  await expect(output).toHaveText('only A');
  await panel.getByRole('button', { name: '中断命令', exact: true }).click();
  await expect(panel.locator('.shell-result-status')).toContainText('已中断');
  await panel.getByRole('combobox').click();
  await expect(page.getByRole('option')).toHaveCount(2);
  await page.screenshot({ path: test.info().outputPath('shell-session-history.png') });
  await page.getByRole('option', { name: /pwd/ }).click();
  await expect(output).toHaveText(a.cwd);
  await select(b.threadId);
  await expect(input).toHaveValue('echo B');
  await expect(output).toHaveText(b.cwd);
  await panel.getByRole('combobox').click();
  await expect(page.getByRole('option')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await projectGroup(page).getByRole('button', { name: '测试项目', exact: true }).click();
  await expect(input).toHaveValue('echo project');
  await expect(output).toHaveText(project);
  await select(a.threadId);
  await expect(output).toHaveText(a.cwd);
});

test('scopes a lost submission and its retry to the original session while another one runs', async ({
  page,
  request,
}) => {
  const a = await savedSession(request, '第一次执行');
  const b = await savedSession(request, '另一个会话');
  const panel = page.locator('.shell-panel');
  const input = panel.locator('textarea');
  const ids: string[] = [];
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**${a.path}/shell`, async (route) => {
    ids.push(route.request().postDataJSON().clientOperationId);
    if (ids.length === 1) {
      await delayed;
      await route.abort('failed');
    } else await route.continue();
  });
  await page.locator(`[data-thread-id="${a.threadId}"]`).click();
  await input.fill("printf 'retry A'; pwd");
  await input.press('Control+Enter');
  const retry = panel.getByRole('button', { name: '核对并重试原提交' });
  await expect.poll(() => ids.length).toBe(1);
  await page.locator(`[data-thread-id="${b.threadId}"]`).click();
  await expect(panel.locator('.shell-location code')).toHaveText(b.cwd);
  await input.fill('pwd');
  await input.press('Control+Enter');
  await expect(panel.locator('.shell-output')).toHaveText(b.cwd);
  const check = page.waitForRequest(`**/api/operations/${ids[0]}`);
  release();
  await check;
  await expect(panel).not.toContainText('retry A');
  await expect(retry).toHaveCount(0);
  await expect(panel.locator('.shell-output')).toHaveText(b.cwd);
  await page.locator(`[data-thread-id="${a.threadId}"]`).click();
  await retry.click();
  await expect(panel.locator('.shell-output')).toHaveText('retry A' + a.cwd);
  await expect(retry).toHaveCount(0);
  expect(ids).toEqual([ids[0], ids[0]]);
});

test('retains received output as unknown after a gateway restart and never replays a session command', async ({
  page,
  request,
}) => {
  const a = await savedSession(request, '重启核对');
  await page.locator(`[data-thread-id="${a.threadId}"]`).click();
  const panel = page.locator('.shell-panel');
  const input = panel.locator('textarea');
  await input.fill("printf 'received'; sleep 30");
  await input.press('Control+Enter');
  await expect(panel.locator('.shell-output')).toHaveText('received');
  const before = await (await request.get('/api/shell')).json();
  const run = before.commands[0];
  await controlRuntime(request, { restart: true });
  await confirmCompatibility(page);
  await expect(panel.locator('.shell-result-status')).toContainText('结果未知');
  await expect(panel.locator('.shell-output')).toHaveText('received');
  await page.screenshot({ path: test.info().outputPath('shell-session-restart.png') });
  const replay = await request.post(a.path + '/shell', {
    headers: { Origin: testOrigin },
    data: { clientOperationId: run.id, command: run.command },
  });
  expect((await replay.json()).result.shellCommand.id).toBe(run.id);
  const after = await (await request.get('/api/shell')).json();
  expect(after.epoch).not.toBe(before.epoch);
  expect(after.commands).toEqual([]);
  await page.reload();
  await page.locator('.shell-entry').click();
  await expect(panel.locator('.shell-location code')).toHaveText(a.cwd);
  await expect(panel.locator('.shell-output')).toHaveCount(0);
  await input.fill('pwd');
  await input.press('Control+Enter');
  await expect(panel.locator('.shell-output')).toHaveText(a.cwd);
});
