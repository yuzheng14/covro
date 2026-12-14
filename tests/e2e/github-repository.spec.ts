import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { startGateway } from '../../src/server/main';
import { parseConfig, type AppConfig } from '../../src/server/config';
import { deferred, DomainCodex, threadView } from '../integration/domain-helpers';
import { git, githubCheckout } from '../helpers/github-repository';
import type { Project } from '../../src/shared/types';

let directory: string;
let origin: string;
let runtime: Awaited<ReturnType<typeof startGateway>>;
let config: AppConfig;
let codex: DomainCodex;
const group = (page: Page, name: string) => page.getByRole('region', { name, exact: true });
const repositoryLink = (page: Page, name: string) =>
  group(page, name).locator('.project-heading a.project-github-link');
const projectLookup = '**/api/projects/covro/github-repository';
const covroUrl = 'https://github.com/yuzheng14/covro';

async function start() {
  runtime = await startGateway(config, { codex, staticDir: resolve('dist/web') });
}

function screenshot(page: Page, info: TestInfo, name: string) {
  return page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
}

test.beforeEach(async () => {
  directory = mkdtempSync(join(tmpdir(), 'covro-github-browser-'));
  const checkout = githubCheckout(
    join(directory, 'checkout'),
    'git@github.com:yuzheng14/covro.git',
  );
  const nested = join(checkout, 'src');
  mkdirSync(nested);
  const other = githubCheckout(
    join(directory, 'other'),
    'https://github.com/example/documentation.git',
  );
  const worktree = join(directory, 'worktree');
  git(other, 'worktree', 'add', '-qb', 'linked', worktree);
  const plain = join(directory, 'plain');
  mkdirSync(plain);
  const ambiguous = githubCheckout(join(directory, 'ambiguous'));
  git(ambiguous, 'remote', 'rename', 'origin', 'fork');
  git(ambiguous, 'remote', 'add', 'upstream', 'git@github.com:another/project.git');
  const conversationDirectory = githubCheckout(
    join(nested, 'conversation'),
    'git@github.com:example/conversation.git',
  );
  codex = new DomainCodex();
  const thread = threadView('nested-conversation', conversationDirectory);
  thread.title = '会话子目录';
  thread.hasMessages = true;
  codex.threads.set(thread.id, thread);
  const second = threadView('project-conversation', nested);
  second.title = '项目会话';
  second.hasMessages = true;
  codex.threads.set(second.id, second);
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('Expected local port');
  await new Promise<void>((done) => probe.close(() => done()));
  origin = `http://127.0.0.1:${address.port}`;
  config = parseConfig(
    {
      port: address.port,
      publicOrigin: [origin],
      dataDir: join(directory, 'data'),
      codex: { home: join(directory, 'codex-home') },
      projects: [
        { id: 'covro', name: 'Covro', path: nested },
        { id: 'docs', name: 'Documentation', path: worktree },
        { id: 'plain', name: '普通目录', path: plain },
        { id: 'ambiguous', name: '多仓库目录', path: ambiguous },
      ],
    },
    join(directory, 'config.json'),
  );
  config.demo = true;
  await start();
});

test.afterEach(async () => {
  await runtime?.close();
  rmSync(directory, { recursive: true, force: true });
});

test('project headings share a repository across sessions and keep independent keyboard controls', async ({
  page,
  context,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const reads: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/github-repository')) reads.push(path);
  });
  const noRemote = page.waitForResponse('**/api/projects/plain/github-repository');
  const ambiguous = page.waitForResponse('**/api/projects/ambiguous/github-repository');
  await page.goto(origin);
  const link = repositoryLink(page, 'Covro');
  await expect(link).toHaveAttribute('href', covroUrl);
  await expect(repositoryLink(page, 'Documentation')).toHaveAttribute(
    'href',
    'https://github.com/example/documentation',
  );
  await Promise.all([noRemote, ambiguous]);
  await expect(repositoryLink(page, '普通目录')).toHaveCount(0);
  await expect(repositoryLink(page, '多仓库目录')).toHaveCount(0);
  const header = page.locator('.topbar');
  await page.locator('[data-thread-id="nested-conversation"]').click();
  await expect(header.getByRole('heading', { name: '会话子目录' })).toBeVisible();
  await expect(header.getByRole('link', { name: '打开 GitHub 仓库' })).toHaveCount(0);
  await expect(link).toHaveAttribute('href', covroUrl);
  await screenshot(page, info, 'after-desktop');
  await page.locator('[data-thread-id="project-conversation"]').click();
  await expect(header.getByRole('heading', { name: '项目会话' })).toBeVisible();
  await expect(link).toHaveAttribute('href', covroUrl);
  expect(reads.filter((path) => path.includes('/covro/') || path.includes('/threads/'))).toEqual([
    '/api/projects/covro/github-repository',
  ]);

  const project = group(page, 'Covro');
  const disclosure = project.locator('.project-disclosure');
  await disclosure.focus();
  await page.keyboard.press('Space');
  await expect(disclosure).toBeFocused();
  await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  await expect(header.getByRole('heading', { name: '项目会话' })).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await expect(project.locator('.project-link')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(disclosure).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  await screenshot(page, info, 'collapsed-desktop');

  // Verify the destination and new tab without depending on external GitHub availability.
  await context.route('https://github.com/**', (route) =>
    route.fulfill({ body: 'Repository page' }),
  );
  const newTab = page.waitForEvent('popup');
  await page.keyboard.press('Enter');
  const popup = await newTab;
  await expect(popup).toHaveURL(covroUrl);
  await popup.close();
  await expect(disclosure).toHaveAttribute('aria-expanded', 'false');
  await expect(project.getByRole('button', { name: '新建会话', exact: true })).toBeEnabled();
  await project.getByRole('button', { name: '管理项目 Covro' }).click();
  const manage = page.getByRole('dialog', { name: '管理项目', exact: true });
  await expect(manage.getByRole('link', { name: '打开 GitHub 仓库' })).toHaveAttribute(
    'href',
    covroUrl,
  );
  await page.keyboard.press('Escape');
  await expect(project.locator('.project-manage')).toBeFocused();
});

test.describe('touch navigation', () => {
  test.use({ viewport: { width: 320, height: 660 }, hasTouch: true, colorScheme: 'dark' });
  test('fits the collapsed project action and accessible name in all four locales', async ({
    page,
  }, info) => {
    await page.goto(origin);
    const locales = [
      ['zh-Hans', '打开 GitHub 仓库'],
      ['en', 'Open GitHub repository'],
      ['ja', 'GitHub リポジトリを開く'],
      ['ko', 'GitHub 저장소 열기'],
    ] as const;
    for (const [locale, label] of locales) {
      await page.evaluate((locale) => localStorage.setItem('covro.locale', locale), locale);
      await page.reload();
      const trigger = page.locator('[aria-controls="workspace-navigation"]');
      await trigger.click();
      const disclosure = group(page, 'Covro').locator('.project-disclosure');
      if ((await disclosure.getAttribute('aria-expanded')) === 'true') await disclosure.tap();
      const link = repositoryLink(page, 'Covro');
      await expect(link).toHaveAccessibleName(label);
      await expect(link).toBeInViewport();
      await expect(link).toHaveAttribute('href', covroUrl);
      const bounds = (await link.boundingBox())!;
      expect(bounds.width).toBeCloseTo(44, 2);
      expect(bounds.height).toBeCloseTo(44, 2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
      await screenshot(page, info, 'mobile-dark-' + locale);
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    }
  });
});

async function recheckOnFocus(page: Page, status: number) {
  const response = page.waitForResponse(projectLookup);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  expect((await response).status()).toBe(status);
}

test('shows persisted links before Git responds, retains them on failure and clears confirmed removals', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(origin);
  const link = repositoryLink(page, 'Covro');
  await expect(link).toHaveAttribute('href', covroUrl);
  await page.locator('[data-thread-id="nested-conversation"]').click();
  await expect(page.locator('.topbar h1')).toHaveText('会话子目录');

  const checkout = join(directory, 'checkout');
  const updated = 'https://github.com/example/review-workspace';
  git(checkout, 'remote', 'set-url', 'origin', updated + '.git');
  await runtime.close();
  await start();

  const gate = deferred<void>();
  const reached = deferred<void>();
  await page.route(
    projectLookup,
    async (route) => {
      reached.resolve();
      await gate.promise;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await page.reload();
    await reached.promise;
    await expect(page.locator('.topbar h1')).toHaveText('会话子目录');
    await expect(link).toHaveAttribute('href', covroUrl);
    await screenshot(page, info, 'cached-before-recheck');
  } finally {
    gate.resolve();
  }
  await expect(link).toHaveAttribute('href', updated);
  await screenshot(page, info, 'remote-updated');

  const gitConfig = join(checkout, '.git', 'config');
  const originalConfig = readFileSync(gitConfig);
  writeFileSync(gitConfig, '[invalid');
  await recheckOnFocus(page, 503);
  await expect(link).toHaveAttribute('href', updated);
  await screenshot(page, info, 'transient-error-keeps-link');
  writeFileSync(gitConfig, originalConfig);

  git(checkout, 'remote', 'set-url', 'origin', 'https://example.test/another/repo.git');
  await recheckOnFocus(page, 200);
  await expect(link).toHaveCount(0);
  git(checkout, 'remote', 'set-url', 'origin', updated);
  await recheckOnFocus(page, 200);
  await expect(link).toHaveAttribute('href', updated);
  git(checkout, 'remote', 'remove', 'origin');
  await recheckOnFocus(page, 200);
  await expect(link).toHaveCount(0);
  await screenshot(page, info, 'remote-removed');
  await page.reload();
  await expect(group(page, 'Covro')).toBeVisible();
  const projects = await page.request.get(origin + '/api/projects');
  const { data } = (await projects.json()) as { data: Project[] };
  expect(data.find(({ id }) => id === 'covro')?.githubRepositoryUrl).toBeUndefined();
  await expect(link).toHaveCount(0);
});

test('ignores an old directory response when the project snapshot changes', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(origin);
  const link = repositoryLink(page, 'Covro');
  await expect(link).toHaveAttribute('href', covroUrl);

  const holdOld = deferred<void>();
  const oldRead = deferred<void>();
  const holdNew = deferred<void>();
  const newRead = deferred<void>();
  const newRoot = realpathSync(join(directory, 'worktree'));
  let changed = false;
  await page.route(projectLookup, async (route) => {
    if (!changed) {
      const response = await route.fetch();
      oldRead.resolve();
      await holdOld.promise;
      await route.fulfill({ response }).catch(() => {});
    } else {
      // Use the live Git response for the replacement directory.
      const response = await route.fetch({ url: origin + '/api/projects/docs/github-repository' });
      newRead.resolve();
      await holdNew.promise;
      await route.fulfill({ response });
    }
  });
  try {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await oldRead.promise;
    changed = true;
    // The registry currently fixes a registered ID to its directory. Simulate a
    // changed snapshot here to exercise the UI guard without relaxing that rule.
    await page.route('**/api/projects', async (route) => {
      const response = await route.fetch();
      const { data } = (await response.json()) as { data: Project[] };
      const project = data.find(({ id }) => id === 'covro')!;
      project.rootPath = newRoot;
      project.canonicalRoot = newRoot;
      delete project.githubRepositoryUrl;
      await route.fulfill({ response, json: { data } });
    });
    await page.getByRole('button', { name: '刷新会话列表', exact: true }).click();
    await newRead.promise;
    await expect(link).toHaveCount(0);
    holdOld.resolve();
    holdNew.resolve();
    await expect(link).toHaveAttribute('href', 'https://github.com/example/documentation');
    await screenshot(page, info, 'directory-replacement');
  } finally {
    holdOld.resolve();
    holdNew.resolve();
    await page.unrouteAll({ behavior: 'wait' });
  }
});

test('checks an added project and a cloned project as soon as they appear', async ({ page }) => {
  await page.goto(origin);
  const added = githubCheckout(join(directory, 'added'), 'git@github.com:example/added.git');
  const add = () => page.getByRole('button', { name: '添加项目', exact: true }).first().click();
  await add();
  const dialog = page.getByRole('dialog', { name: '添加服务器项目', exact: true });
  await dialog.getByRole('textbox', { name: '服务器目录', exact: true }).fill(added);
  await dialog
    .getByRole('textbox', { name: '项目名称（可选）', exact: true })
    .fill('Added project');
  await dialog.getByRole('button', { name: '添加项目', exact: true }).click();
  await expect(repositoryLink(page, 'Added project')).toHaveAttribute(
    'href',
    'https://github.com/example/added',
  );

  // Real Git transport redirected to a local checkout inside this test process only.
  const cloneUrl = 'https://github.com/example/cloned';
  const transport = {
    GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: `url.file://${added}.insteadOf`,
    GIT_CONFIG_VALUE_0: cloneUrl,
    GIT_CONFIG_KEY_1: 'protocol.file.allow',
    GIT_CONFIG_VALUE_1: 'always',
  };
  const previous = Object.keys(transport).map((key) => [key, process.env[key]] as const);
  Object.assign(process.env, transport);
  try {
    await add();
    await dialog.getByRole('button', { name: '克隆 Git 仓库', exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Git 仓库地址', exact: true }).fill(cloneUrl);
    await dialog
      .getByRole('textbox', { name: '服务器目标目录', exact: true })
      .fill(join(directory, 'cloned'));
    await dialog
      .getByRole('textbox', { name: '项目名称（可选）', exact: true })
      .fill('Cloned project');
    await dialog.getByRole('button', { name: '克隆并添加项目', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('克隆完成，项目已添加');
    await dialog.getByRole('button', { name: '打开项目', exact: true }).click();
    await expect(repositoryLink(page, 'Cloned project')).toHaveAttribute('href', cloneUrl);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
