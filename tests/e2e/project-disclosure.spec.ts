import { test, expect, type Page } from '@playwright/test';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseConfig } from '../../src/server/config';
import { startGateway } from '../../src/server/main';
import { DomainCodex } from '../integration/domain-helpers';
import { projectGroup, selectInterfaceLocale } from './helpers';

const first = 'Workspace UI';
const second = 'API service';
const third = 'Release documentation and internationalization workspace';
let root: string;
let origin: string;
let port: number;
let codex: DomainCodex;
let projectPaths: string[];
let gateway: Awaited<ReturnType<typeof startGateway>>;

async function start(dataDir = 'data') {
  const config = parseConfig(
    {
      port,
      publicOrigin: [origin],
      dataDir: join(root, dataDir),
      projects: [first, second, third].map((name, index) => ({
        id: `project-${index}`,
        path: projectPaths[index]!,
        name,
      })),
    },
    join(root, 'config.json'),
  );
  config.demo = true;
  gateway = await startGateway(config, { codex, staticDir: resolve('dist/web') });
}
async function seedSession(project: number, title: string, turns = 1) {
  const path = projectPaths[project]!;
  const { id } = await codex.createThread(path);
  for (let index = 0; index < turns; index++) {
    const turn = await codex.startTurn(id, path, `Review item ${index + 1}\n${title}`);
    codex.complete(id, turn.id);
  }
  await codex.renameThread(id, title);
  return id;
}

const toggle = (page: Page, name: string) =>
  projectGroup(page, name).locator('.project-heading > button[aria-controls][aria-expanded]');
const row = (page: Page, id: string) => page.locator(`[data-thread-id="${id}"]`);

test.beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'covro-project-disclosure-'));
  projectPaths = await Promise.all(
    [first, second, third].map(async (_name, index) => {
      const path = join(root, `project-${index}`);
      await mkdir(path);
      return path;
    }),
  );
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('Expected a local port');
  port = address.port;
  await new Promise<void>((done) => probe.close(() => done()));
  origin = `http://127.0.0.1:${port}`;
  codex = new DomainCodex();
  await start();
});
test.afterEach(async () => {
  await gateway?.close();
  await rm(root, { recursive: true, force: true });
});

test('disclosure keeps the current draft and reading position while hidden lists keep updating', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const current = await seedSession(0, 'Review sidebar interactions', 12);
  const other = await seedSession(1, 'Verify API responses');
  await seedSession(2, 'Update the usage guide');
  await page.goto(origin);
  await row(page, current).click();
  const composer = page.getByRole('textbox', { name: '任务内容', exact: true });
  const conversation = page.locator('.conversation-scroll');
  await expect(page.locator('.turn')).toHaveCount(6);
  await expect(page.locator('.turn').first()).toContainText('Review item 7');
  await page.getByRole('button', { name: '加载更早的消息' }).click();
  await expect(page.locator('.turn')).toHaveCount(12);
  await expect(page.locator('.turn').first()).toContainText(/Review item 1\b/);
  await composer.fill('Keep this follow-up draft');
  const scrollTop = await conversation.evaluate((el) => {
    el.scrollTop = 250;
    return el.scrollTop;
  });
  expect(scrollTop).toBeGreaterThan(0);

  const firstToggle = toggle(page, first);
  await expect(firstToggle).toHaveAccessibleName(`收起「${first}」的会话`);
  const target = page.locator(`[id="${await firstToggle.getAttribute('aria-controls')}"]`);
  await expect(target).toBeVisible();
  await firstToggle.focus();
  await firstToggle.press('Space');
  await expect(firstToggle).toBeFocused();
  await expect(firstToggle).toHaveAccessibleName(`展开「${first}」的会话`);
  await expect(firstToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(target).toHaveAttribute('hidden', '');
  await expect(row(page, current)).toHaveCount(0);
  await expect(row(page, other)).toBeVisible();
  await expect(composer).toHaveValue('Keep this follow-up draft');
  expect(await conversation.evaluate((el) => el.scrollTop)).toBe(scrollTop);
  await firstToggle.press('Shift+Tab');
  await expect(projectGroup(page, first).locator('.project-link')).toBeFocused();

  const otherToggle = toggle(page, second);
  await otherToggle.click();
  await expect(otherToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(firstToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle(page, third)).toHaveAttribute('aria-expanded', 'true');
  await codex.renameThread(other, 'Renamed while collapsed');
  const search = page.getByRole('searchbox');
  await search.fill('Renamed while collapsed');
  await expect(row(page, other)).toContainText('Renamed while collapsed');
  await otherToggle.click();
  await expect(row(page, other)).toHaveCount(0);
  await search.clear();
  await expect(otherToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(firstToggle).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(projectGroup(page, first).locator('.project-activity')).toHaveText('1');
  await expect(row(page, current)).toHaveCount(0);
  const running = codex.threads.get(current)!.turns.at(-1)!;
  expect(running.status).toBe('running');
  codex.complete(current, running.id);
  await expect(page.locator('.user-text').last()).toHaveText('Keep this follow-up draft');
  await expect(projectGroup(page, first).locator('.project-activity')).toHaveCount(0);

  await firstToggle.press('Enter');
  await expect(firstToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(row(page, current)).toHaveAttribute('aria-current', 'page');
  await expect(row(page, current)).toHaveAccessibleName(/已完成/);
  await otherToggle.click();
  await expect(row(page, other)).toContainText('Renamed while collapsed');
});

test('project IDs retain their preferences across project changes, refresh and instance restart', async ({
  page,
}) => {
  await page.goto(origin);
  await expect(projectGroup(page, third)).toBeVisible();
  await toggle(page, first).click();
  await toggle(page, third).click();
  const post = async (path: string, data: object = {}) => {
    const response = await page.request.post(`${origin}/api/projects${path}`, {
      headers: { Origin: origin },
      data,
    });
    expect(response.ok()).toBe(true);
  };
  await post('/reorder', { projectIds: ['project-2', 'project-0', 'project-1'] });
  await expect(page.locator('.project-group[data-project-id]').first()).toHaveAttribute(
    'data-project-id',
    'project-2',
  );
  await post('/project-0/remove');
  await expect(projectGroup(page, first)).toHaveCount(0);
  const addedPath = join(root, 'new-project');
  await mkdir(addedPath);
  await post('', { name: first, path: addedPath });
  await expect(toggle(page, first)).toHaveAttribute('aria-expanded', 'true');
  await post('', { name: 'Renamed workspace', path: projectPaths[0]! });
  await expect(toggle(page, 'Renamed workspace')).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle(page, third)).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: '已归档会话', exact: true }).click();
  await expect(toggle(page, 'Renamed workspace')).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: '会话', exact: true }).click();

  await page.reload();
  await expect(toggle(page, 'Renamed workspace')).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle(page, first)).toHaveAttribute('aria-expanded', 'true');

  await gateway.close();
  await start();
  await page.reload();
  await expect(toggle(page, 'Renamed workspace')).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle(page, third)).toHaveAttribute('aria-expanded', 'false');

  // A second database uses the same browser origin and configured project IDs.
  await gateway.close();
  await start('other-data');
  await page.reload();
  await expect(toggle(page, first)).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle(page, third)).toHaveAttribute('aria-expanded', 'true');
  await gateway.close();
  await start();
  await page.reload();
  await expect(toggle(page, 'Renamed workspace')).toHaveAttribute('aria-expanded', 'false');
});

test.describe('touch disclosure', () => {
  test.use({ viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true });
  test('long names and sticky lists keep their controls usable in four languages and both themes', async ({
    page,
  }) => {
    for (let index = 0; index < 30; index++) {
      await seedSession(0, `Review ${index + 1}`);
    }
    await page.goto(origin);
    await page.getByRole('button', { name: '打开项目与会话' }).tap();
    const list = page.locator('.project-list');
    const firstSection = projectGroup(page, first);
    await expect(firstSection.locator('[data-thread-id]')).toHaveCount(30);
    await list.evaluate((el) => {
      el.scrollTop = 500;
    });
    await toggle(page, first).tap();
    await expect(toggle(page, first)).toBeInViewport();
    await expect(firstSection.locator('[data-thread-id]')).toHaveCount(0);
    const longToggle = toggle(page, third);
    for (const [locale, expandedName, collapsedName] of [
      ['en', `Collapse sessions in ${third}`, `Expand sessions in ${third}`],
      ['ja', `「${third}」のセッションを折りたたむ`, `「${third}」のセッションを展開`],
      ['ko', `「${third}」의 세션 접기`, `「${third}」의 세션 펼치기`],
      ['zh-Hans', `收起「${third}」的会话`, `展开「${third}」的会话`],
    ] as const) {
      await selectInterfaceLocale(page, locale);
      const theme = locale === 'en' || locale === 'ko' ? 'dark' : 'light';
      await page.emulateMedia({ colorScheme: theme });
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(longToggle).toHaveAccessibleName(expandedName);
      const bounds = (await longToggle.boundingBox())!;
      expect(bounds.width).toBeGreaterThanOrEqual(40);
      expect(bounds.height).toBeGreaterThanOrEqual(40);
      expect(
        await projectGroup(page, third)
          .locator('.project-heading')
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      await longToggle.tap();
      await expect(longToggle).toHaveAccessibleName(collapsedName);
      await expect(longToggle).toHaveAttribute('aria-expanded', 'false');
      await longToggle.tap();
      await expect(longToggle).toHaveAttribute('aria-expanded', 'true');
    }
    await firstSection.getByRole('button', { name: `管理项目 ${first}` }).tap();
    const manage = page.getByRole('dialog', { name: '管理项目', exact: true });
    await expect(manage).toBeVisible();
    await manage.getByRole('button', { name: '取消', exact: true }).tap();
    await page.getByRole('button', { name: '打开项目与会话' }).tap();
    await firstSection.getByRole('button', { name: '新建会话', exact: true }).tap();
    await expect(page.getByRole('textbox', { name: '任务内容', exact: true })).toBeEditable();
    await page.getByRole('button', { name: '打开项目与会话' }).tap();
    await expect(toggle(page, first)).toHaveAttribute('aria-expanded', 'false');
    await toggle(page, first).tap();
    await expect(firstSection.locator('[data-thread-id]')).toHaveCount(30);
  });
});
