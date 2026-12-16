import { chooseSelectOption, openSidebarSettings } from './helpers';
import { test, expect, type Page, type TestInfo, type Locator } from '@playwright/test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { loadConfig } from '../../src/server/config';
import { startGateway } from '../../src/server/main';
import { DomainCodex } from '../integration/domain-helpers';

let root: string, path: string, origin: string;
let runtime: Awaited<ReturnType<typeof startGateway>>;
const settings = (page: Page) => page.getByRole('region', { name: '服务配置', exact: true });
async function start() {
  runtime = await startGateway(await loadConfig({ configPath: path, development: false }), {
    codex: new DomainCodex(),
    staticDir: resolve('dist/web'),
  });
}
test.beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'covro-settings-browser-'));
  path = join(root, 'config.json');
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('Expected port');
  await new Promise<void>((done) => probe.close(() => done()));
  origin = `http://127.0.0.1:${address.port}`;
  await writeFile(
    path,
    JSON.stringify({ port: address.port, publicOrigin: [origin], dataDir: './data' }),
  );
  await start();
});
test.afterEach(async () => {
  await runtime?.close();
  await rm(root, { recursive: true, force: true });
});
async function tab(page: Page, name: string) {
  await settings(page).getByRole('button', { name, exact: true }).click();
}
async function open(page: Page) {
  await page.goto(origin);
  if (page.viewportSize()!.width <= 760)
    await page.getByRole('button', { name: '打开项目与会话' }).click();
  await openSidebarSettings(page, 'service');
  await page.getByRole('button', { name: '网络与访问', exact: true }).click();
  await expect(settings(page).getByLabel('监听地址', { exact: true })).toBeVisible();
}
async function capture(page: Page, info: TestInfo, name: string, target?: Locator) {
  const path = info.outputPath(`${name}.png`);
  if (target) await target.screenshot({ path, animations: 'disabled' });
  else await page.screenshot({ path, fullPage: true, animations: 'disabled' });
  await info.attach(name, { path, contentType: 'image/png' });
}

test('edit, review, save and restart distinguish file settings from running values', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await open(page);
  await capture(page, info, 'gateway-settings-desktop');
  const dialog = settings(page);
  await tab(page, '高级限制');
  await dialog.getByLabel('请求超时（毫秒）', { exact: true }).fill('18000');
  await dialog.getByRole('button', { name: '检查更改' }).click();
  await expect(dialog.getByRole('region', { name: '保存配置预览' })).toContainText('18000');
  expect(JSON.parse(await readFile(path, 'utf8')).codex).toBeUndefined();
  await capture(page, info, 'gateway-settings-review');
  await dialog.getByRole('button', { name: '确认保存' }).click();
  await expect(dialog.getByText('已保存，待重启生效', { exact: true })).toBeVisible();
  await expect(dialog.getByText('当前运行：30000', { exact: true })).toBeVisible();
  expect(JSON.parse(await readFile(path, 'utf8')).codex.requestTimeoutMs).toBe(18000);
  await dialog.evaluate((node) => {
    node.scrollTop = 0;
  });
  await capture(page, info, 'gateway-settings-saved');
  await runtime.close();
  await start();
  await page.reload();
  await openSidebarSettings(page, 'service');
  await page.getByRole('button', { name: '网络与访问', exact: true }).click();
  await tab(page, '高级限制');
  await expect(settings(page).locator('.gateway-status[data-pending=true]')).toHaveCount(0);
  await expect(settings(page).getByLabel('请求超时（毫秒）', { exact: true })).toHaveValue('18000');
});

test('import and save reviews separate restored running values from pending changes', async ({
  page,
}) => {
  const original = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({ ...original, codex: { requestTimeoutMs: 18000 } }));
  await open(page);
  const dialog = settings(page);
  await dialog.getByLabel('选择配置文件').setInputFiles({
    name: 'restore.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...original, codex: { binary: 'other-codex' } })),
  });
  const review = dialog.locator('.gateway-review');
  for (const action of ['应用到表单', '确认保存']) {
    const section = review.locator('section').filter({ hasText: '恢复当前运行值' });
    await expect(section).toContainText('已保存：18000');
    await expect(section).toContainText('更改为：30000');
    const restart = review.locator('section').filter({ hasText: '重启后生效' });
    await expect(restart).toContainText('other-codex');
    await expect(restart).not.toContainText('请求超时');
    await review.getByRole('button', { name: action }).click();
    if (action === '应用到表单') await dialog.getByRole('button', { name: '检查更改' }).click();
  }
  await dialog.getByText('待重启的更改').click();
  const pending = dialog.locator('.gateway-status');
  await expect(pending).toContainText('other-codex');
  await expect(pending).not.toContainText('请求超时');
});

test('mobile import previews JSON, preserves local data, and exports saved values', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const dialog = settings(page);
  const before = await readFile(path, 'utf8');
  await dialog
    .getByLabel('选择配置文件', { exact: true })
    .setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{bad') });
  await expect(dialog.getByRole('alert')).toContainText('无法解析 JSON');
  await dialog.getByLabel('选择配置文件', { exact: true }).setInputFiles({
    name: 'invalid.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ unknown: true })),
  });
  await expect(dialog.getByRole('alert')).toContainText('Unrecognized');
  const imported = {
    ...JSON.parse(before),
    dataDir: '/other/data',
    projects: [{ id: 'foreign', name: 'Other machine', path: '/other/project' }],
    codex: { binary: '/usr/local/bin/codex', requestTimeoutMs: 15000 },
  };
  await dialog.getByLabel('选择配置文件', { exact: true }).setInputFiles({
    name: 'config.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(imported)),
  });
  await expect(dialog.getByRole('region', { name: '导入配置预览' })).toContainText(
    /已忽略导入文件中的.*dataDir.*projects/,
  );
  expect(await readFile(path, 'utf8')).toBe(before);
  await capture(page, info, 'gateway-settings-import-mobile');
  await dialog.getByRole('button', { name: '应用到表单' }).click();
  await tab(page, '路径');
  await expect(dialog.getByLabel('Codex 可执行文件', { exact: true })).toHaveValue(
    '/usr/local/bin/codex',
  );
  const download = page.waitForEvent('download');
  await dialog.locator('.gateway-file-tools summary').click();
  await dialog.getByRole('button', { name: '导出已保存配置' }).click();
  const exported = await download;
  expect(exported.suggestedFilename()).toBe('codex-web-config.json');
  expect(JSON.parse(await readFile((await exported.path())!, 'utf8')).codex.binary).toBe('codex');
  await dialog.getByRole('button', { name: '检查更改' }).click();
  await dialog.getByRole('button', { name: '确认保存' }).click();
  await expect(dialog.getByText('已保存，待重启生效', { exact: true })).toBeVisible();
  expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
    dataDir: './data',
    projects: [],
    codex: { binary: '/usr/local/bin/codex', requestTimeoutMs: 15000 },
  });
  await dialog.evaluate((node) => {
    node.scrollTop = 0;
  });
  await capture(page, info, 'gateway-settings-mobile');
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
});

test('validation, stale writes and close confirmation preserve user edits', async ({
  page,
  context,
}, info) => {
  await page.goto(origin);
  const surface = await openSidebarSettings(page, 'updates');
  const header = surface.locator('.settings-heading');
  const headerTop = (await header.boundingBox())!.y;
  await surface.getByRole('button', { name: '路径设置', exact: true }).click();
  const dialog = settings(page);
  const paths = dialog.getByRole('region', { name: '路径设置', exact: true });
  await expect(paths.getByLabel('Codex 可执行文件', { exact: true })).toBeFocused();
  expect((await header.boundingBox())?.y).toBe(headerTop);
  await expect(page.locator('dialog[open]')).toHaveCount(1);
  await expect(paths.getByLabel('Codex 可执行文件', { exact: true })).toHaveValue('codex');
  await capture(page, info, 'settings-394-paths');
  const workDir = (target: Page) => settings(target).locator('#gateway-workDir');
  const saved = join(root, 'workspace');
  const draft = join(root, 'draft');
  await mkdir(saved);
  await mkdir(draft);
  await tab(page, '网络与访问');
  await dialog.getByLabel('允许访问地址', { exact: true }).fill('https://example.test/path');
  await dialog.getByRole('button', { name: '检查更改' }).click();
  await expect(dialog.getByRole('alert')).toContainText('publicOrigin');
  await dialog.getByLabel('允许访问地址', { exact: true }).fill(origin);
  const other = await context.newPage();
  await open(other);
  await tab(other, '路径');
  await workDir(other).fill(saved);
  await settings(other).getByRole('button', { name: '检查更改' }).click();
  await settings(other).getByRole('button', { name: '确认保存' }).click();
  await expect(
    settings(other).getByText('已保存配置与当前运行配置一致', { exact: true }),
  ).toBeVisible();
  await page.bringToFront();
  await tab(page, '路径');
  await workDir(page).fill(draft);
  await dialog.getByRole('button', { name: '检查更改' }).click();
  await dialog.getByRole('button', { name: '确认保存' }).click();
  await expect(dialog.getByRole('alert')).toContainText('已被其他页面或程序修改');
  await dialog.getByRole('button', { name: '丢弃编辑并重新读取' }).click();
  await expect(workDir(page)).toHaveValue(saved);
  await workDir(page).fill(draft);
  await surface.locator('[data-settings-category="updates"]').click();
  await expect(dialog.getByRole('alertdialog', { name: '放弃未保存的更改？' })).toBeVisible();
  await dialog.getByRole('button', { name: '继续编辑' }).click();
  await expect(workDir(page)).toHaveValue(draft);
  await surface.locator('[data-settings-category="updates"]').click();
  await dialog.getByRole('button', { name: '放弃更改并关闭' }).click();
  await expect(dialog).not.toBeVisible();
  await expect(surface.getByRole('region', { name: '更新', exact: true })).toBeVisible();
  expect(JSON.parse(await readFile(path, 'utf8')).workDir).toBe(saved);
});

test('Access fields and advanced limits validate together without changing the active listener', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  const loginRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/auth/')) loginRequests.push(request.url());
  });
  await open(page);
  expect(loginRequests).toEqual([]);
  await expect(page.locator('[data-settings-category="security"]')).toBeVisible();
  const dialog = settings(page);
  const mode = dialog.getByRole('combobox', { name: '认证模式', exact: true });
  await mode.click();
  await expect(page.getByRole('option', { name: 'Cloudflare Access', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: '密码', exact: true })).toHaveCount(0);
  await capture(page, info, 'select-gateway-mode-menu');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(mode).toBeFocused();
  await chooseSelectOption(page, mode, 'Cloudflare Access');
  await dialog.getByLabel('监听地址', { exact: true }).fill('0.0.0.0');
  await dialog
    .getByLabel('Access 团队地址', { exact: true })
    .fill('https://team.cloudflareaccess.com');
  await dialog.getByLabel('Access 应用 AUD', { exact: true }).fill('example-application-aud');
  await dialog.getByLabel('允许访问地址', { exact: true }).fill('https://covro.example.test');
  await dialog.evaluate((node) => {
    node.scrollTop = 0;
  });
  await capture(page, info, 'gateway-settings-access');
  await tab(page, '高级限制');
  await dialog.getByLabel('Codex 单行消息上限（MiB）', { exact: true }).fill('32');
  await dialog.getByLabel('开发环境来源', { exact: true }).fill('https://foreign.test');
  await dialog.getByRole('button', { name: '检查更改' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Development origins must be loopback');
  await dialog.getByLabel('开发环境来源', { exact: true }).fill('http://localhost:5173');
  await dialog.getByRole('button', { name: '检查更改' }).click();
  await expect(dialog.getByRole('region', { name: '保存配置预览' })).toContainText(
    '更改为：32 MiB',
  );
  await dialog.getByRole('button', { name: '确认保存' }).click();
  await expect(dialog.getByText('已保存，待重启生效', { exact: true })).toBeVisible();
  expect((await page.request.get(`${origin}/api/system`)).ok()).toBe(true);
  expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
    auth: { mode: 'cloudflare-access' },
    codex: { maxLineBytes: 33554432 },
  });
});

test('MiB defaults, decimal edits, review and saved byte values stay consistent', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await open(page);
  const dialog = settings(page);
  await expect(dialog.getByRole('button', { name: '检查更改' })).toBeDisabled();
  await tab(page, '高级限制');
  const inputs = [
    ['Codex 单行消息上限（MiB）', '64', '32'],
    ['事件缓冲上限（MiB）', '16', '1.5'],
    ['WebSocket 缓冲上限（MiB）', '4', '0.25'],
    ['单项内容上限（MiB）', '2', '1.00000095367431640625'],
  ];
  for (const [label, initial] of inputs)
    await expect(dialog.getByLabel(label!, { exact: true })).toHaveValue(initial!);
  await dialog.locator('#gateway-maxLineBytes').scrollIntoViewIfNeeded();
  await capture(page, info, 'gateway-mib-defaults', dialog.locator('.gateway-section'));
  for (const [label, , value] of inputs)
    await dialog.getByLabel(label!, { exact: true }).fill(value!);
  const validation = page.waitForRequest(
    (request) => request.method() === 'POST' && request.url().endsWith('/api/config/import'),
  );
  await dialog.getByRole('button', { name: '检查更改' }).click();
  const payload = (await validation).postDataJSON().config;
  expect(payload.codex.maxLineBytes).toBe(33554432);
  expect(payload.limits).toEqual({ eventBytes: 1572864, wsBytes: 262144, itemBytes: 1048577 });
  const review = dialog.getByRole('region', { name: '保存配置预览' });
  for (const [label, initial, value] of inputs) {
    const change = review.locator('.gateway-changes > div').filter({ hasText: label });
    await expect(change).toContainText(`已保存：${initial} MiB`);
    await expect(change).toContainText(`更改为：${value} MiB`);
  }
  await capture(page, info, 'gateway-mib-review', review);
  await dialog.getByRole('button', { name: '确认保存' }).click();
  await expect(dialog.getByText('已保存，待重启生效', { exact: true })).toBeVisible();
  expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
    codex: { maxLineBytes: 33554432 },
    limits: { eventBytes: 1572864, wsBytes: 262144, itemBytes: 1048577 },
  });
  await tab(page, '高级限制');
  await expect(dialog.getByText('当前运行：64 MiB', { exact: true })).toBeVisible();
  await expect(dialog.getByText('当前运行：16 MiB', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await dialog.locator('#gateway-itemBytes').scrollIntoViewIfNeeded();
  await capture(page, info, 'gateway-mib-mobile');
  expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
});

test('legacy non-MiB byte limits survive opening, unrelated saves, import and export', async ({
  page,
}) => {
  await runtime.close();
  const source = JSON.parse(await readFile(path, 'utf8'));
  const codex = { maxLineBytes: 67108865 };
  const limits = { eventBytes: 16777215, wsBytes: 4194305, itemBytes: 1025 };
  await writeFile(path, JSON.stringify({ ...source, codex, limits }));
  await start();
  await open(page);
  const dialog = settings(page);
  await expect(dialog.getByRole('button', { name: '检查更改' })).toBeDisabled();
  await page.locator('.settings-heading button').click();
  await expect(dialog).not.toBeVisible();
  await open(page);
  await tab(page, '高级限制');
  await dialog.getByLabel('请求超时（毫秒）', { exact: true }).fill('18000');
  await dialog.getByRole('button', { name: '检查更改' }).click();
  await expect(dialog.locator('.gateway-changes > div')).toHaveCount(1);
  await expect(dialog.locator('.gateway-changes')).not.toContainText('MiB');
  await dialog.getByRole('button', { name: '确认保存' }).click();
  await expect(dialog.getByText('已保存，待重启生效', { exact: true })).toBeVisible();
  expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ codex, limits });
  await dialog.getByLabel('选择配置文件', { exact: true }).setInputFiles({
    name: 'legacy.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ ...source, codex, limits })),
  });
  await expect(dialog.getByRole('region', { name: '导入配置预览' })).toBeVisible();
  await dialog.getByRole('button', { name: '应用到表单' }).click();
  await tab(page, '高级限制');
  await expect(dialog.locator('#gateway-maxLineBytes')).toHaveValue('64.00000095367431640625');
  await expect(dialog.locator('#gateway-itemBytes')).toHaveValue('0.00097751617431640625');
  await dialog.getByRole('button', { name: '检查更改' }).click();
  await expect(dialog.locator('.gateway-changes > div')).toHaveCount(1);
  await dialog.getByRole('button', { name: '确认保存' }).click();
  await expect(dialog.getByText('已保存配置与当前运行配置一致', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await dialog.locator('.gateway-file-tools summary').click();
  await dialog.getByRole('button', { name: '导出已保存配置' }).click();
  const exported = await download;
  expect(JSON.parse(await readFile((await exported.path())!, 'utf8'))).toMatchObject({
    codex,
    limits,
  });
});

test('MiB validation names the field and units, blocks invalid requests and focuses hidden fields', async ({
  page,
}, info) => {
  await open(page);
  const dialog = settings(page);
  const before = await readFile(path, 'utf8');
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().includes('/api/config'))
      requests.push(request.url());
  });
  await tab(page, '高级限制');
  const input = dialog.getByLabel('Codex 单行消息上限（MiB）', { exact: true });
  for (const [value, message] of [
    ['', '请输入 MiB'],
    ['abc', '有效的 MiB'],
    ['0', '最小 1 KiB'],
    ['257', '256 MiB'],
    ['0.1', '整数字节'],
    ['64.00000000000000001', '不会自动舍入'],
  ]) {
    await input.fill(value!);
    await tab(page, '网络与访问');
    await dialog.getByRole('button', { name: '检查更改' }).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog.getByRole('alert')).toBeInViewport();
    await expect(dialog.getByRole('alert')).toContainText('Codex 单行消息上限（MiB）');
    await expect(dialog.getByRole('alert')).toContainText(message!);
  }
  await capture(page, info, 'gateway-mib-validation');
  expect(requests).toEqual([]);
  expect(await readFile(path, 'utf8')).toBe(before);
  await input.fill('1.5');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: '检查更改' }).click();
  await expect(dialog.getByRole('region', { name: '保存配置预览' })).toContainText(
    '更改为：1.5 MiB',
  );
});

for (const edge of ['minimum', 'maximum'] as const) {
  test(`all four MiB ${edge} values save as the original byte boundaries`, async ({ page }) => {
    await open(page);
    const dialog = settings(page);
    await tab(page, '高级限制');
    const maxima = { maxLineBytes: 256, eventBytes: 64, wsBytes: 16, itemBytes: 8 };
    for (const [key, max] of Object.entries(maxima))
      await dialog.locator(`#gateway-${key}`).fill(String(edge === 'minimum' ? 1 / 1024 : max));
    await dialog.getByRole('button', { name: '检查更改' }).click();
    await expect(dialog.getByRole('region', { name: '保存配置预览' })).toBeVisible();
    await dialog.getByRole('button', { name: '确认保存' }).click();
    await expect(dialog.getByText('已保存，待重启生效', { exact: true })).toBeVisible();
    const saved = JSON.parse(await readFile(path, 'utf8'));
    for (const [key, max] of Object.entries(maxima))
      expect((key === 'maxLineBytes' ? saved.codex : saved.limits)[key]).toBe(
        edge === 'minimum' ? 1024 : max * 1024 * 1024,
      );
  });
}

for (const width of [390, 1440]) {
  test(`one draft reviews immediate and restart changes before writing once at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const original = await readFile(path, 'utf8');
    const port = JSON.parse(original).port === 9021 ? '9022' : '9021';
    let writes = 0;
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url() === origin + '/api/config') writes++;
    });
    await page.goto(origin);
    const d = await openSidebarSettings(page, 'service');
    const region = settings(page);
    const shot = async (name: string) => {
      const directory = process.env.COVRO_SCREENSHOTS;
      if (directory)
        await d.screenshot({
          path: join(directory, name + '-' + width + '.png'),
          animations: 'disabled',
          mask: [d.locator('.gateway-file code:visible')],
          maskColor: '#d7dfdc',
        });
    };
    await shot('service');
    await d.getByRole('button', { name: '网络与访问', exact: true }).click();
    await expect(region.locator('#gateway-port')).toBeVisible();
    await shot('network');
    await region.locator('#gateway-port').fill(port);
    await tab(page, '路径');
    await region.locator('#gateway-workDir').fill('/tmp');
    const check = region.getByRole('button', { name: '检查更改' });
    await check.click();
    const review = region.getByRole('region', { name: '保存配置预览' });
    await expect(review.locator('h3')).toBeFocused();
    await expect(review.getByRole('heading', { name: '保存后立即生效' })).toBeVisible();
    await expect(review.getByRole('heading', { name: '重启后生效' })).toBeVisible();
    await expect(review).toContainText(port);
    await expect(review).toContainText('/tmp');
    expect(await region.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    expect(await readFile(path, 'utf8')).toBe(original);
    await shot('review');
    await review.getByRole('button', { name: '返回编辑' }).click();
    await expect(region.locator('#gateway-workDir')).toHaveValue('/tmp');
    await tab(page, '网络与访问');
    await expect(region.locator('#gateway-port')).toHaveValue(port);
    expect(writes).toBe(0);
    await check.click();
    await review.getByRole('button', { name: '确认保存' }).click();
    await expect(region.getByText('已保存，待重启生效', { exact: true })).toBeVisible();
    expect(writes).toBe(1);
    const current = await (await page.request.get(origin + '/api/config')).json();
    expect(current.saved).toMatchObject({ workDir: '/tmp', port: Number(port) });
    expect(current.running).toMatchObject({ workDir: '/tmp', port: JSON.parse(original).port });
  });
}
test('path shortcut focuses the executable and returns to updates', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(origin);
  const dialog = await openSidebarSettings(page, 'updates');
  const shortcut = dialog.getByRole('button', { name: '路径设置', exact: true });
  await shortcut.click();
  const binary = dialog.locator('#gateway-binary');
  await expect(binary).toBeFocused();
  await binary.fill('/usr/local/bin/codex');
  await dialog.getByRole('button', { name: '检查更改' }).click();
  const review = dialog.getByRole('region', { name: '保存配置预览' });
  await expect(review.getByRole('heading', { name: '重启后生效' })).toBeVisible();
  await expect(review).not.toContainText('保存后立即生效');
  await expect(review).not.toContainText('访问入口可能改变');
  await review.getByRole('button', { name: '返回编辑' }).click();
  await dialog.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(binary).toHaveValue('codex');
  await dialog.locator('.settings-back').click();
  await expect(shortcut).toBeVisible();
});

test('reload keeps imported edits, takes unrelated file changes and requires fresh review', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') });
  await open(page);
  const region = settings(page);
  const base = JSON.parse(await readFile(path, 'utf8'));
  const draft = {
    ...base,
    dataDir: './ignored',
    codex: { requestTimeoutMs: 18000 },
    workDir: root,
  };
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url() === origin + '/api/config')
      writes.push(r.postDataJSON().revision);
  });
  await region.getByLabel('选择配置文件').setInputFiles({
    name: 'import.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(draft)),
  });
  const preview = region.getByRole('region', { name: '导入配置预览' });
  await expect(preview).toContainText('dataDir');
  await expect(preview).toContainText('保存后立即生效');
  await expect(preview).toContainText('重启后生效');
  await preview.getByRole('button', { name: '应用到表单' }).click();
  const check = region.getByRole('button', { name: '检查更改' });
  const save = region.getByRole('button', { name: '确认保存' });
  await check.click();
  await expect(save).toBeEnabled();
  const external = { ...base, codex: { binary: 'other-codex', requestTimeoutMs: 22000 } };
  await writeFile(path, JSON.stringify(external));
  await save.click();
  await expect(region.getByRole('alert')).toBeFocused();
  await expect(save).toBeDisabled();
  const keep = region.getByRole('button', { name: '保留草稿并重新读取' });
  await page.route('**/api/config', (route) => route.abort(), { times: 1 });
  await keep.click();
  await expect(region.getByRole('alert')).toBeFocused();
  await expect(save).toBeDisabled();
  await expect(region.locator('.gateway-review')).toContainText('18000');
  // Restoring focus must not depend on another animation frame after the button disappears.
  await page.clock.pauseAt(new Date('2026-01-01T00:01:00Z'));
  await keep.press('Enter');
  await expect(region.locator('.gateway-notice')).toBeFocused();
  await page.clock.resume();
  await expect(save).toHaveCount(0);
  await tab(page, '路径');
  await expect(region.locator('#gateway-binary')).toHaveValue('other-codex');
  await expect(region.locator('#gateway-workDir')).toHaveValue(root);
  await check.click();
  const review = region.locator('.gateway-review');
  await expect(review.locator('h3')).toBeFocused();
  await expect(review.locator('.gateway-changes')).toHaveCount(2);
  await expect(review).toContainText('已保存：22000');
  await expect(review).toContainText('更改为：18000');
  await expect(review.locator('.gateway-changes > div')).toHaveCount(2);
  expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(external);
  expect(writes).toHaveLength(1);
  await save.click();
  await expect(region.getByText('已保存，待重启生效')).toBeVisible();
  expect(writes).toHaveLength(2);
  expect(writes[0]).not.toBe(writes[1]);
  expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({
    dataDir: './data',
    workDir: root,
    codex: { binary: 'other-codex', requestTimeoutMs: 18000 },
  });
});

test('a lost save response requires readback before another write', async ({ page }) => {
  await open(page);
  const region = settings(page);
  await region.locator('#gateway-port').fill('9123');
  await region.getByRole('button', { name: '检查更改' }).click();
  let writes = 0;
  await page.route('**/api/config', async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    writes++;
    await route.fetch();
    await route.abort('failed');
  });
  const confirm = region.getByRole('button', { name: '确认保存' });
  await confirm.click();
  await expect(region.getByRole('alert')).toContainText('保存结果尚未确认');
  await expect(confirm).toBeDisabled();
  await region.getByRole('button', { name: '保留草稿并重新读取' }).click();
  await expect(region.locator('.gateway-notice')).toContainText('无需再次保存');
  await expect(region.locator('#gateway-port')).toHaveValue('9123');
  await expect(region.getByRole('button', { name: '检查更改' })).toBeDisabled();
  expect(writes).toBe(1);
});

test('guides insecure entry to configured HTTPS links, never puts a password into HTTP', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => Object.defineProperty(crypto, 'randomUUID', { value: undefined }));
  const links = ['https://workspace.example.org', 'https://studio.example.ts.net:8787'];
  await page.route('**/api/settings/password-mode/check', (route) =>
    route.fulfill({ json: { state: 'insecure', addresses: links } }),
  );
  await page.goto(origin);
  await expect(page.locator('.topbar .mobile-only')).toBeVisible();
  const dialog = await openSidebarSettings(page, 'security');
  await expect(dialog.getByText(/请用下面已配置的安全地址/)).toBeVisible();
  for (const url of links)
    await expect(dialog.getByRole('link', { name: url })).toHaveAttribute('href', url);
  await expect(dialog.locator('input[type=password]')).toHaveCount(0);
  await capture(page, info, 'secure-addresses');
  await dialog.getByRole('button', { name: '网络与访问', exact: true }).click();
  await expect(settings(page).getByLabel('允许访问地址', { exact: true })).toBeVisible();
});

test('separates stale non-loopback entries from the current secure address', async ({
  page,
}, info) => {
  await runtime.close();
  const config = JSON.parse(await readFile(path, 'utf8'));
  config.publicOrigin.push('http://lan.example.org:8787');
  await writeFile(path, JSON.stringify(config));
  await start();
  await page.goto(origin);
  const dialog = await openSidebarSettings(page, 'security');
  await expect(dialog.getByText('http://lan.example.org:8787')).toBeVisible();
  await expect(dialog.getByText(/当前连接安全/)).toBeVisible();
  await expect(dialog.locator('input[type=password]')).toHaveCount(0);
  await capture(page, info, 'stale-address');
});

test('cookie loss blocks entry and a lost save response is reconciled without resending credentials', async ({
  page,
}, info) => {
  let submits = 0;
  await page.route(
    '**/api/settings/password-mode/verify',
    async (route) => {
      await page.context().clearCookies();
      await route.continue();
    },
    { times: 1 },
  );
  await page.goto(origin);
  const dialog = await openSidebarSettings(page, 'security');
  await expect(dialog.getByText(/无法保持登录/)).toBeVisible();
  await expect(dialog.locator('input[type=password]')).toHaveCount(0);
  await capture(page, info, 'cookie-failed');
  const retry = dialog.getByRole('button', { name: '重新检查' });
  await retry.click();
  const value = 'isolated browser password';
  await dialog.getByLabel('新密码', { exact: true }).fill(value);
  await dialog.getByLabel('确认新密码', { exact: true }).fill(value);
  await page.route('**/api/settings/password-mode/apply', async (route) => {
    submits++;
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    await route.abort();
  });
  await dialog.getByRole('button', { name: '开启密码登录' }).click();
  await expect(dialog.getByText(/暂时无法确认是否已保存/)).toBeVisible();
  await retry.click();
  await expect(dialog.getByText(/重启后需要登录/)).toBeVisible();
  expect(submits).toEqual(1);
  expect(JSON.parse(await readFile(path, 'utf8')).auth.mode).toEqual('password');
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain(
    value,
  );
});
