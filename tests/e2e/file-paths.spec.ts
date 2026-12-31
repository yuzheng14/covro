import { expect, test, type Page } from '@playwright/test';
import { basename, join } from 'node:path';
import { mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { confirmCompatibility, controlRuntime, createEmptyThread } from './helpers';

const zip = '/Users/demo/Downloads/构建产物 1.zip';
const directory = '/Users/demo/Movies/示例 26.220/双平台发布材料/';
const skill = '/Users/demo/.agents/skills/周报 助手/SKILL.md';
const panel = (page: Page) => page.getByRole('group', { name: '文件路径', exact: true });
const copy = (page: Page) => panel(page).getByRole('button', { name: '复制路径' });
const archive = (page: Page) => page.getByRole('button', { name: '构建产物 1.zip', exact: true });
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true });

async function expectLeadingCopy(page: Page) {
  const button = copy(page);
  await expect(button.locator('.file-path-action-label')).toBeHidden();
  await expect(button.locator('.lucide-copy')).toBeVisible();
  const icon = (await button.boundingBox())!;
  const value = (await panel(page).locator('.file-path-value').boundingBox())!;
  expect(icon.x + icon.width).toBeLessThanOrEqual(value.x);
  const download = panel(page).getByRole('button', { name: '下载原文件' });
  if (await download.count()) {
    const second = (await download.boundingBox())!;
    expect(second.y).toBeCloseTo(icon.y);
    expect(icon.y + icon.height / 2).toBeCloseTo(value.y + value.height / 2);
    expect(icon.x + icon.width).toBeLessThanOrEqual(second.x);
    expect(second.x + second.width).toBeLessThanOrEqual(value.x);
  } else {
    expect(icon.y).toBeLessThanOrEqual(value.y);
    expect(icon.y + icon.height).toBeGreaterThan(value.y);
  }
}

async function send(page: Page, prompt = '请列出本次构建产物和相关文档。') {
  await page.getByRole('textbox', { name: '任务内容', exact: true }).fill(prompt);
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
}

async function screenshot(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const dir = process.env.COVRO_PATH_SCREENSHOTS;
  if (dir) await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' });
}

function trackReads(page: Page) {
  const requests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (
      request.isNavigationRequest() ||
      /\/(markdown|json|text|images|video|audio|download)$/.test(url.pathname)
    )
      requests.push(url.searchParams.get('path') ?? url.pathname);
  });
  return requests;
}

test.beforeEach(async ({ page, context, request }) => {
  await controlRuntime(request, { reset: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const { cwd } = await (await request.get('/api/threads/' + id)).json();
  await writeFile(join(cwd, 'file-paths.md'), '# 使用说明');
});

test('partial path selection works across wraps and inside an existing selection', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  const reads = trackReads(page);
  await send(page);
  await page.getByRole('button', { name: '桌面支架-样件.3mf' }).hover();
  const value = panel(page).locator('.file-path-value');
  await expect(value).toBeVisible();
  // Measure glyphs only. The mouse, not a scripted range, must make the selection.
  const point = (part: string, end = false) =>
    value.evaluate(
      (el, { part, end }) => {
        const node = Array.from(el.childNodes).find((n) => n.textContent?.includes(part))!;
        const offset = node.textContent!.indexOf(part) + (end ? part.length - 1 : 0);
        const range = document.createRange();
        range.setStart(node, offset);
        range.setEnd(node, offset + 1);
        const rect = range.getBoundingClientRect();
        return { x: end ? rect.right - 1 : rect.left + 1, y: rect.top + rect.height / 2 };
      },
      { part, end },
    );
  const drag = async (
    from: { x: number; y: number },
    to: { x: number; y: number },
    hold = false,
  ) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    // Hold the second press past the native text-drag threshold on macOS.
    if (hold) await page.waitForTimeout(420);
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.up();
  };
  const start = await point('accessories');
  const finish = await point('桌面支架', true);
  expect(finish.y).toBeGreaterThan(start.y);
  await drag(start, finish);
  await screenshot(page, '10-path-wrap');
  const selection = () => page.evaluate(() => getSelection()?.toString());
  expect(await selection()).toBe('accessories/production/v2/output/桌面支架');
  await drag(await point('架', true), await point('桌'), true);
  await screenshot(page, '11-path-part');
  expect(await selection()).toBe('桌面支架');
  await expect(page.locator('.quote-selection')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+c');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('桌面支架');
  await copy(page).click();
  await expect(copy(page).locator('.lucide-check')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await value.textContent());
  expect(reads).toEqual([]);
});

test('a directory link copies its trailing slash without loading or navigating', async ({
  page,
  context,
}) => {
  const reads = trackReads(page);
  await send(page);
  const folder = page.getByText('打开双平台发布材料', { exact: true });
  await folder.hover();
  await expect(panel(page).locator('.file-path-value')).toHaveText(directory);
  await expect(panel(page).getByRole('button', { name: '下载原文件' })).toHaveCount(0);
  await expectLeadingCopy(page);
  await screenshot(page, '07-directory-hover');
  await copy(page).click();
  await expect(copy(page).locator('.lucide-check')).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(directory);
  await screenshot(page, '08-directory-copied');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await folder.click();
  await expect(panel(page)).toContainText(directory);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.file-path-toggle').first()).toBeVisible();
  await expect
    .poll(async () => {
      const trigger = (await folder.boundingBox())!;
      const popup = (await panel(page).boundingBox())!;
      return Math.abs(trigger.y - (popup.y + popup.height));
    })
    .toBeLessThan(16);
  expect(context.pages()).toHaveLength(1);
  expect(reads).toEqual([]);
});

test('hover, keyboard, distinct ZIPs, external links and permission errors', async ({
  page,
  context,
}) => {
  const reads = trackReads(page);
  await send(page);
  await archive(page).first().hover();
  await expect(panel(page)).toContainText(zip);
  await expect(panel(page).getByRole('button', { name: '下载原文件' })).toBeVisible();
  await copy(page).hover();
  await expectLeadingCopy(page);
  const bounds = (await panel(page).boundingBox())!;
  expect(bounds.height).toBeLessThanOrEqual(48);
  await screenshot(page, '02-desktop-zip');
  await copy(page).click();
  await expect(copy(page).locator('.lucide-check')).toBeVisible();
  await expect(panel(page).getByRole('status')).toHaveText('已复制');
  expect(await panel(page).boundingBox()).toEqual(bounds);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(zip);
  await screenshot(page, '02-desktop-zip-copied');
  await expectLeadingCopy(page);
  expect(await panel(page).boundingBox()).toEqual(bounds);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await archive(page).last().click();
  await expect(panel(page)).toContainText('/Users/demo/Archive/构建产物 1.zip');
  await page.keyboard.press('Escape');
  await link(page, 'SKILL.md').focus();
  await expect(panel(page)).toContainText(skill);
  await page.keyboard.press('Tab');
  await expect(copy(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(panel(page)).toContainText('已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(skill);
  await screenshot(page, '03-desktop-skill-copied');
  await page.keyboard.press('Escape');
  await expect(link(page, 'SKILL.md')).toBeFocused();
  await expect(panel(page)).toHaveCount(0);
  expect(context.pages()).toHaveLength(1);
  expect(reads).toEqual([]);

  await page.keyboard.press('Enter');
  const reader = page.getByRole('dialog', { name: 'Markdown 文件预览' });
  await expect(reader.getByRole('alert')).toContainText('只能预览');
  await expect(reader.locator('.file-preview-path')).toHaveText(skill);
  expect(reads).toEqual([skill]);
  await page.emulateMedia({ colorScheme: 'dark' });
  await reader.getByText('技术详情').click();
  await reader.locator('.file-preview-path button').hover();
  await expect(panel(page)).toContainText(skill);
  await screenshot(page, '04-desktop-denied-dark');
  await copy(page).click();
  await expect(panel(page)).toContainText('已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(skill);
  await page.keyboard.press('Escape');
  await expect(reader).toBeVisible();
  await page.keyboard.press('Escape');

  await expect(link(page, '服务状态')).toHaveAttribute('href', '/api/health');
  const site = context.waitForEvent('page');
  await link(page, '服务状态').click();
  const status = await site;
  await expect(status).toHaveURL(new URL('/api/health', page.url()).href);
  await status.close();
  const external = link(page, '下载公开版本');
  await external.hover();
  await expect(panel(page)).toHaveCount(0);
  await expect(external).toHaveAttribute('target', '_blank');
  await expect(external).toHaveAttribute('rel', 'noopener noreferrer');
  const url = 'https://example.com/releases/latest.zip';
  await expect(external).toHaveAttribute('href', url);
  // Intercept the new tab's actual navigation without contacting an external service.
  await context.route(url, (route) => route.fulfill({ contentType: 'text/plain', body: 'OK' }));
  const popup = context.waitForEvent('page');
  await external.click();
  await expect(await popup).toHaveURL(url);
});

test('copy uses the visible cwd and alias spelling, including links inside a readable preview', async ({
  page,
  request,
}) => {
  const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
  const { cwd } = await (await request.get('/api/threads/' + id)).json();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const alias = await mkdtemp(join(cwd, 'alias-'));
  await writeFile(
    join(cwd, 'docs/secret.md'),
    '# 可读文档\n\n[附件](附件.zip) ![嵌入的压缩包](archive.zip) [原图](chart.png:3) [视频](clip.mp4) [配置](config.json) [文本](data.txt) [用户目录](~/file.zip)',
  );
  await symlink(join(cwd, 'docs/secret.md'), join(alias, 'guide.md'));
  await writeFile(join(cwd, 'file-paths.md'), '[指南](' + basename(alias) + '/guide.md)');
  const reads = trackReads(page);
  await send(page);
  await page.getByRole('button', { name: '配置清单' }).hover();
  await copy(page).click();
  await expect(panel(page)).toContainText('已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    join(cwd, 'docs/配置.unknown'),
  );
  expect(reads).toEqual([]);
  await link(page, '使用说明').click();
  // Desktop preview reflows the message under the pointer. It must not open another path.
  await expect(panel(page)).toHaveCount(0);
  await link(page, '指南').click();
  expect(errors).toEqual([]);
  await expect(page.getByRole('heading', { name: '可读文档' })).toBeVisible();
  await expect(page.locator('.file-preview-path')).not.toContainText('secret.md');
  expect(reads).toHaveLength(2);
  await screenshot(page, '10-follow-preview');
  await page.getByRole('button', { name: '嵌入的压缩包' }).hover();
  await expect(panel(page)).toContainText(join(alias, 'archive.zip'));
  await page.keyboard.press('Escape');
  for (const [label, file] of [
    ['原图', 'chart.png'],
    ['视频', 'clip.mp4'],
    ['配置', 'config.json'],
    ['文本', 'data.txt'],
  ] as const) {
    await link(page, label).hover();
    await expect(panel(page)).toContainText(join(alias, file));
    await page.keyboard.press('Escape');
  }
  await page.getByRole('button', { name: '用户目录', exact: true }).hover();
  await expect(panel(page)).toContainText('基准未知');
  await copy(page).click();
  await expect(panel(page)).toContainText('已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('~/file.zip');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '附件', exact: true }).hover();
  await expect(panel(page)).toContainText(join(alias, '附件.zip'));
  expect(reads).toHaveLength(2);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '可读文档' })).toBeVisible();
});

test('a local attachment is already a filesystem path, not a URL', async ({ page }) => {
  const reads = trackReads(page);
  await send(page, '[local-attachment] 查看附件');
  await page.getByText('原图 #1%20.png', { exact: true }).hover();
  await copy(page).click();
  await expect(panel(page)).toContainText('已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    '/Users/demo/Desktop/原图 #1%20.png',
  );
  expect(reads).toEqual([]);
});

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('uses full-width paths above labeled actions even on a wide touch screen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await send(page);
    await page.getByRole('button', { name: '查看路径：SKILL.md' }).tap();
    const download = panel(page).getByRole('button', { name: '下载原文件' });
    await expect(download.getByText('下载', { exact: true })).toBeVisible();
    await expect(copy(page).getByText('复制路径')).toBeVisible();
    const path = (await panel(page).locator('.file-path-value').boundingBox())!;
    const first = (await copy(page).boundingBox())!;
    const last = (await download.boundingBox())!;
    expect(first.y).toBeGreaterThanOrEqual(path.y + path.height);
    expect(first.y).toBe(last.y);
    expect(first.width + last.width).toBeCloseTo(path.width);
    expect(Math.min(first.height, last.height)).toBeGreaterThanOrEqual(44);
  });

  test('paths before preview, long filenames and manual selection after clipboard denial', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const reads = trackReads(page);
    await send(page);
    await page.getByRole('button', { name: '打开双平台发布材料' }).tap();
    await expect(panel(page)).toBeInViewport({ ratio: 1 });
    await copy(page).tap();
    await expect(copy(page).locator('.lucide-check')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(directory);
    await screenshot(page, '09-directory-mobile');
    await page.locator('.turn-heading').tap();
    await page.getByRole('button', { name: '查看路径：SKILL.md' }).tap();
    await expect(panel(page)).toContainText(skill);
    await copy(page).tap();
    await expect(panel(page)).toContainText('已复制');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(skill);
    await screenshot(page, '05-mobile-skill');
    await page.locator('.turn-heading').tap();
    await expect(panel(page)).toHaveCount(0);
    await archive(page).first().tap();
    await expect(panel(page)).toContainText(zip);
    await page.locator('.turn-heading').tap();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.setViewportSize({ width: 320, height: 740 });
    await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { value: undefined }));
    await page.getByRole('button', { name: '归档索引' }).tap();
    await expect(panel(page)).toBeInViewport({ ratio: 1 });
    const download = panel(page).getByRole('button', { name: '下载原文件' });
    await expect(download).toBeVisible();
    await expect(copy(page).getByText('复制路径')).toBeVisible();
    const pathBox = (await panel(page).locator('.file-path-value').boundingBox())!;
    const copyBox = (await copy(page).boundingBox())!;
    expect(copyBox.y).toBeGreaterThanOrEqual(pathBox.y + pathBox.height);
    expect(copyBox.width + (await download.boundingBox())!.width).toBeCloseTo(pathBox.width);
    expect(copyBox.height).toBeGreaterThanOrEqual(44);
    await screenshot(page, '06-mobile-long-dark');
    await copy(page).tap();
    await expect(panel(page)).toContainText('复制失败');
    const value = panel(page).locator('.file-path-value');
    const path = await value.textContent();
    expect(path).toMatch(/^\/Users\/demo\/Archive\/.+index.bundle$/);
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(path);
    expect(await value.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await screenshot(page, '06-mobile-manual-dark');
    expect(reads).toEqual([]);
  });
});

test('older webviews without Popover support can still copy, select, dismiss and preview', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.evaluate(() => {
    for (const key of ['showPopover', 'hidePopover'])
      Object.defineProperty(HTMLElement.prototype, key, { value: undefined });
  });
  await send(page);
  await archive(page).first().hover();
  await expect(panel(page)).toBeInViewport();
  await copy(page).click();
  await expect(panel(page)).toContainText('已复制');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(zip);
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  await page.evaluate(() =>
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('denied')) },
    }),
  );
  await link(page, 'SKILL.md').hover();
  await copy(page).click();
  await expect(panel(page)).toContainText('复制失败');
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(skill);
  await page.locator('.turn-heading').click();
  await expect(panel(page)).toHaveCount(0);
  await link(page, '使用说明').click();
  await expect(page.getByRole('dialog', { name: 'Markdown 文件预览' })).toContainText('使用说明');
  await expect(panel(page)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('Escape dismisses the selector, model menu and file reader in order without losing the draft', async ({
  page,
}) => {
  await send(page);
  const draft = page.getByRole('textbox', { name: '任务内容', exact: true });
  await draft.fill('继续核对说明');
  const source = link(page, '使用说明');
  await source.press('Enter');
  const reader = page.getByRole('dialog', { name: 'Markdown 文件预览' });
  await expect(reader.getByRole('heading', { name: '使用说明' })).toBeVisible();
  const trigger = page.getByRole('button', { name: '模型设置', exact: true });
  await trigger.press('Enter');
  const menu = page.getByRole('dialog', { name: '模型设置' });
  const model = menu.getByRole('combobox', { name: '模型', exact: true });
  await model.press('Enter');
  await expect(page.getByRole('listbox')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(model).toBeFocused();
  await expect(menu).toBeVisible();
  await expect(reader).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(reader).toBeVisible();

  // A composing editor can share the desktop with a path shown on hover.
  await draft.focus();
  await reader.locator('.file-preview-path button').hover();
  await expect(panel(page)).toBeVisible();
  await draft.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(panel(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  await draft.dispatchEvent('keydown', { key: 'Escape', isComposing: true });
  await expect(reader).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(reader).toBeHidden();
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue('继续核对说明');
});

test('a missing file keeps the path and copy action available without saving an error page', async ({
  page,
}) => {
  await send(page);
  const saved: string[] = [];
  page.on('download', (item) => saved.push(item.suggestedFilename()));
  await archive(page).first().hover();
  await panel(page).getByRole('button', { name: '下载原文件' }).click();
  await expect(panel(page).getByRole('alert')).toContainText('不存在');
  await screenshot(page, 'download-denied');
  await copy(page).click();
  await expect(panel(page).getByRole('status')).toHaveText('已复制');
  expect(saved).toEqual([]);
});

for (const width of [1440, 390]) {
  test.describe('file downloads at ' + width, () => {
    test.use({ hasTouch: width === 390 });
    test('downloads binary and extensionless paths only on demand', async ({ page, request }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: width === 390 ? 'light' : 'dark' });
      const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
      const { cwd } = await (await request.get('/api/threads/' + id)).json();
      const model = '桌面支架 #1.v2.3mf';
      const bytes = Buffer.from([80, 75, 3, 4, 0, 255, 10, 13, 128]);
      await writeFile(join(cwd, 'docs', model), bytes);
      await writeFile(join(cwd, 'docs', 'LICENSE'), '');
      await send(page);
      const downloads: string[] = [];
      page.on('request', (r) => {
        if (new URL(r.url()).pathname.endsWith('/download')) downloads.push(r.method());
      });
      for (const [label, name] of [
        [model, model],
        ['说明附件', 'LICENSE'],
      ] as const) {
        const trigger = page.getByRole('button', { name: label, exact: true });
        if (width === 390) await trigger.tap();
        else await trigger.hover();
        await expect(panel(page)).toContainText(name);
        expect(downloads).toEqual([]);
        if (name === model) await screenshot(page, 'download-' + width);
        const button = panel(page).getByRole('button', { name: '下载原文件' });
        const pending = page.waitForEvent('download', { timeout: 6000 });
        if (width === 390) await button.tap();
        else await button.press('Enter');
        const saved = await pending;
        expect(saved.suggestedFilename()).toBe(name);
        expect(await readFile(await saved.path())).toEqual(
          name === model ? bytes : Buffer.alloc(0),
        );
        expect(downloads.splice(0)).toEqual(['HEAD', 'GET']);
        await expect(panel(page).getByRole('alert')).toHaveCount(0);
        await page.keyboard.press('Escape');
      }
    });
  });
}
