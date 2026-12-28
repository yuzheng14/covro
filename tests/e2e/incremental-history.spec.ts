import { expect, test } from '@playwright/test';
import { confirmCompatibility, controlRuntime } from './helpers';
import type { ServerMessage } from '../../src/shared/types';

test('long history stays complete across live updates, reconnect, reload, and approval', async ({
  page,
  request,
  context,
}) => {
  test.setTimeout(90_000);
  await controlRuntime(request, { reset: true });
  const updates: ServerMessage[] = [];
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      const message = JSON.parse(payload.toString()) as ServerMessage;
      if (message.type === 'event' && message.kind === 'threadPatch') updates.push(message);
    }),
  );
  await page.goto('/');
  await confirmCompatibility(page);
  await page
    .getByRole('textbox', { name: '任务内容', exact: true })
    .fill('[transport-history] 验证完整历史');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  const ending = page.getByText('完整消息的末尾仍然可见。', { exact: true });
  await expect(ending).toBeVisible({ timeout: 30_000 });
  // Earlier files share the fixture database; its first row need not be this conversation.
  const selected = page.locator('[data-thread-id][aria-current="page"]');
  await expect(selected).toHaveCount(1);
  const id = await selected.getAttribute('data-thread-id');
  expect(id).toBeTruthy();
  const snapshot = await request.get(`/api/threads/${id}/snapshot`);
  expect(snapshot.ok()).toBe(true);
  expect((await snapshot.body()).length).toBeLessThan(128 * 1024);
  const details = page.getByRole('button', { name: '加载本轮完整内容' });
  await expect(details).toHaveCount(0);
  updates.length = 0;
  await page
    .getByRole('textbox', { name: '任务内容', exact: true })
    .fill('[approval] 继续验证实时控制');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.action-card')).toBeVisible();
  expect(updates.length).toBeGreaterThan(0);
  expect(
    Math.max(...updates.map((message) => Buffer.byteLength(JSON.stringify(message)))),
  ).toBeLessThan(16 * 1024);
  await expect(ending).toHaveCount(1);
  await expect(page.locator('.conversation-content')).not.toContainText('内容已截断');
  await context.setOffline(true);
  await expect(page.locator('.connection-badge')).toHaveText('连接已断开');
  await context.setOffline(false);
  await expect(page.locator('.connection-badge')).toHaveText('实时连接正常');
  await expect(page.locator('.action-card')).toBeVisible();
  await page.locator('.action-options button').first().click();
  await expect(page.getByText('模拟任务已完成。', { exact: true })).toBeVisible();
  await page.reload();
  await expect(ending).toHaveCount(1);
  await expect(page.getByText('模拟任务已完成。', { exact: true })).toBeVisible();
  await expect(page.locator('.conversation-content')).not.toContainText('内容已截断');
  await expect(details).toHaveCount(0);
  const restored = page.waitForResponse((response) => response.url().includes('/items/'));
  await page.locator('details.activity-group').first().locator('summary').first().click();
  const command = page.locator('details.activity').first();
  await command.locator('summary').first().click();
  expect((await (await restored).body()).length).toBeLessThan(16 * 1024);
  await expect(command.locator('.tool-output')).toContainText('完整工具输出的末尾。');
  await ending.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('long-history.png') });
});

for (const width of [1280, 390]) {
  test(`keeps the visible conversation when sending a large image at ${width}px`, async ({
    page,
    request,
    context,
  }, testInfo) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    await controlRuntime(request, { reset: true });
    await page.goto('/');
    await confirmCompatibility(page);
    const send = async (text: string) => {
      await page.locator('.composer-box textarea').fill(text);
      await page.getByRole('button', { name: '发送任务', exact: true }).click();
    };
    const turns = page.locator('.conversation-content .turn');
    for (const text of ['整理项目进展', '列出本周完成的任务', '再对比一下两个版本']) {
      await send(text);
      await expect(turns.last()).toContainText(text);
      await expect(turns.last().locator('.turn-heading .status')).toHaveText('已完成');
    }
    // Generate a real PNG that is larger than the recent history budget when encoded.
    const png = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 960;
      canvas.height = 540;
      const ctx = canvas.getContext('2d')!;
      const fill = ctx.createLinearGradient(0, 0, 960, 540);
      fill.addColorStop(0, '#152b44');
      fill.addColorStop(1, '#23796d');
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, 960, 540);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 42px sans-serif';
      ctx.fillText('Weekly report', 70, 100);
      for (let i = 0; i < 7; i++) {
        const h = [84, 156, 110, 170, 232, 202, 290][i]!;
        ctx.fillStyle = i === 6 ? '#ffda86' : '#90edcc';
        ctx.fillRect(70 + i * 120, 462 - h, 78, h);
      }
      return canvas.toDataURL().split(',')[1]!;
    });
    expect(png.length).toBeGreaterThan(128 * 1024);
    const history: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/history?')) history.push(req.url());
    });
    const attach = () =>
      page.locator('.composer-box input[type=file]').setInputFiles({
        name: 'report.png',
        mimeType: 'image/png',
        buffer: Buffer.from(png, 'base64'),
      });
    await attach();
    await send('请看这张图，哪些天的任务完成量最高？');
    await expect(turns.last()).toContainText('哪些天的任务完成量最高');
    await expect(turns.last().locator('.turn-heading .status')).toHaveText('已完成');
    await page.screenshot({ path: testInfo.outputPath('sent.png') });
    await expect(turns).toHaveCount(4);
    await expect(turns.first()).toContainText('整理项目进展');
    await expect(turns.last().locator('.user-message img')).toHaveJSProperty('naturalWidth', 960);
    await expect(page.locator('.turn-details')).toHaveCount(0);
    await expect(page.locator('.history-pagination')).toHaveCount(0);
    await context.setOffline(true);
    await expect(page.locator('.connection-badge')).toHaveText('连接已断开');
    await context.setOffline(false);
    await expect(page.locator('.connection-badge')).toHaveText('实时连接正常');
    await expect(turns).toHaveCount(4);
    await expect(turns.last().locator('.user-message img')).toHaveJSProperty('naturalWidth', 960);
    await send('把结论整理成一句话');
    await expect(turns.last()).toContainText('把结论整理成一句话');
    await expect(turns.last().locator('.turn-heading .status')).toHaveText('已完成');
    await expect(turns).toHaveCount(5);
    await expect(turns.nth(3).locator('.user-message img')).toHaveCount(1);
    await expect(page.locator('.turn-details')).toHaveCount(0);
    await attach();
    await send('也请标出最低点');
    await expect(turns.last()).toContainText('也请标出最低点');
    await expect(turns.last().locator('.turn-heading .status')).toHaveText('已完成');
    await expect(turns).toHaveCount(6);
    await expect(turns.locator('.user-message img')).toHaveCount(2);
    await expect(page.locator('.turn-details')).toHaveCount(0);
    expect(history).toEqual([]);
    await page.reload();
    await expect(turns).toHaveCount(6);
    const chips = turns.locator('.user-message .image-disclosure');
    await expect(chips).toHaveCount(2);
    const loaded = page.waitForResponse((response) => response.url().endsWith('?image=0'));
    await chips.last().click();
    const image = await (await loaded).json();
    expect(Object.keys(image).sort()).toEqual(['id', 'images', 'type']);
    expect(image.images).toHaveLength(1);
    await expect(turns.last().locator('.user-message img')).toHaveJSProperty('naturalWidth', 960);
    await expect(chips).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('individual-image.png') });
  });
}
