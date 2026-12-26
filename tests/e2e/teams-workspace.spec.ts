import { mockTeamPage } from './team-pages-fixture';
import { expect, test, type Page } from '@playwright/test';
import type { TeamCommand, TeamsSnapshot } from '../../src/shared/teams';
import {
  confirmCompatibility,
  controlRuntime,
  openSidebarSettings,
  projectGroup,
  saveConversationHistory,
  trackOperationPosts,
} from './helpers';

async function mockTeams(page: Page, snapshot: TeamsSnapshot) {
  const commands: TeamCommand[] = [];
  await page.route('**/api/teams**', (route) => {
    const response = mockTeamPage(route, snapshot);
    if (response) return response;
    const { teams: _teams, ...status } = snapshot;
    if (route.request().method() === 'GET')
      return route.fulfill({ json: route.request().url().endsWith('/status') ? status : snapshot });
    const command = route.request().postDataJSON() as TeamCommand;
    commands.push(command);
    if (command.type !== 'setEnabled' || command.expectedVersion !== snapshot.version)
      return route.fulfill({ status: 409, json: {} });
    snapshot.enabled = command.enabled;
    return route.fulfill({
      json: {
        type: command.type,
        requestKey: command.requestKey,
        version: ++snapshot.version,
        replayed: false,
      },
    });
  });
  return commands;
}

test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

test('the experiment starts off, follows the instance and preserves a pending approval and draft', async ({
  page,
}) => {
  const snapshot: TeamsSnapshot = {
    enabled: false,
    version: 0,
    unreadCount: 0,
    waitingCount: 0,
    teams: [],
  };
  const commands = await mockTeams(page, snapshot);
  await page.goto('/');
  await confirmCompatibility(page);
  const entry = page.locator('.teams-entry:visible');
  await expect(entry).toHaveCount(0);
  const input = page.locator('.composer-box textarea');
  await input.fill('[approval] 发版');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.action-card')).toBeVisible();
  await input.fill('留在这里的草稿');
  const posts = trackOperationPosts(page);
  const settings = await openSidebarSettings(page);
  await settings.locator('[data-settings-category="experiments"]').click();
  const toggle = settings.getByRole('switch', { name: 'Teams' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await page.keyboard.press('Escape');
  await entry.click();
  await expect(page.locator('.teams-dialog')).toContainText('还没有团队');
  Object.assign(snapshot, { enabled: false, version: 2 });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.teams-dialog')).toHaveCount(0);
  await expect(entry).toHaveCount(0);
  await expect(page.locator('.topbar')).toBeFocused();
  await expect(input).toHaveValue('留在这里的草稿');
  await expect(page.locator('.action-card')).toBeVisible();
  expect(commands.map((c) => c.type)).toEqual(['setEnabled']);
  expect(posts.map((url) => new URL(url).pathname)).toEqual(['/api/teams']);
});

test('switching teams on a phone keeps the selected team through a refresh', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const longName = 'Covro-' + 'release'.repeat(10);
  const snapshot: TeamsSnapshot = {
    enabled: true,
    version: 1,
    unreadCount: 0,
    waitingCount: 0,
    teams: ['发版团队', longName].map((name, index) => ({
      id: 'team-' + index,
      version: 1,
      name,
      leaderThreadId: 'lead',
      members: [{ threadId: 'lead', title: '负责人', available: true, projectId: 'fixture' }],
      tasks: [],
      results: [],
    })),
  };
  const commands = await mockTeams(page, snapshot);
  await page.goto('/');
  await confirmCompatibility(page);
  await page.locator('.teams-entry:visible').click();
  const dialog = page.locator('.teams-dialog');
  const picker = dialog.getByRole('combobox', { name: '切换团队' });
  await picker.press('Space');
  await expect(dialog.getByRole('option', { name: '发版团队' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('option', { name: longName })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(picker).toBeFocused();
  await expect(dialog.getByRole('heading', { level: 1 })).toHaveText(longName);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  snapshot.teams[1]!.name = '新版评估';
  snapshot.version++;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(picker).toHaveText('新版评估');
  await picker.click();
  await expect(dialog.getByRole('option', { name: '新版评估' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(picker).toBeFocused();
  expect(commands).toEqual([]);
});

test('a result notice leaves the current conversation intact and only an explicit source jump changes project', async ({
  page,
}) => {
  const snapshot: TeamsSnapshot = {
    enabled: true,
    version: 1,
    unreadCount: 0,
    waitingCount: 0,
    teams: [],
  };
  const commands = await mockTeams(page, snapshot);
  await page.goto('/');
  await confirmCompatibility(page);
  await projectGroup(page, '另一个项目')
    .getByRole('button', { name: '新建会话', exact: true })
    .click();
  await saveConversationHistory(page);
  const threadId = (await page.evaluate(() =>
    localStorage.getItem('codex-web.selected:fixture-other'),
  ))!;
  const turnId = (await page.locator('.turn').getAttribute('data-turn-id'))!;
  const itemId = (await page.locator('[data-reply-id]').last().getAttribute('data-reply-id'))!;
  const source = { threadId, projectId: 'fixture-other', turnId, itemId };
  await projectGroup(page).getByRole('button', { name: '新建会话', exact: true }).click();
  const input = page.locator('.composer-box textarea');
  await input.fill('正在编辑');
  const member = { threadId, projectId: 'fixture-other', title: '宣发', available: true };
  snapshot.teams.push({
    id: 'release',
    name: 'Covro 发版团队',
    version: 1,
    leaderThreadId: threadId,
    members: [member],
    tasks: [
      {
        id: 'cover',
        title: '小红书封面',
        status: 'blocked',
        version: 1,
        assigneeThreadId: threadId,
        nextStep: '等用户选图',
        waiting: { kind: 'user', audience: 'user', reason: '选择封面' },
        source,
      },
    ],
    results: [
      {
        title: '发布文案',
        summary: '已交付',
        version: 1,
        audience: 'user',
        readVersion: 0,
        id: 'text',
        taskId: 'cover',
        source,
        history: [],
      },
    ],
  });
  Object.assign(snapshot, { version: 2, unreadCount: 1, waitingCount: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const entry = page.locator('.teams-entry:visible');
  await expect(entry).toContainText('1 份新成果');
  await expect(entry).toContainText('1 项等你');
  await entry.click();
  await expect(page.locator('.teams-dialog h1')).toHaveText('Covro 发版团队');
  await page.locator('.teams-back').click();
  await expect(input).toHaveValue('正在编辑');
  await entry.click();
  const question = page.getByRole('button', { name: /选择封面/ }).first();
  await expect(question).toBeEnabled();
  member.available = false;
  await question.click();
  await expect(page.locator('.teams-alert')).toHaveText('会话不可用');
  await expect(input).toHaveValue('正在编辑');
  member.available = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await question.click();
  await expect(page.locator('.teams-dialog')).toHaveCount(0);
  await expect(page.locator('[data-reply-id]').last()).toBeFocused();
  expect(commands).toEqual([]);
});

test('returning from Teams preserves reading and follows the visible phone entry', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const snapshot = { enabled: true, version: 1, unreadCount: 0, waitingCount: 0, teams: [] };
  await mockTeams(page, snapshot);
  await page.goto('/');
  await confirmCompatibility(page);
  const input = page.locator('.composer-box textarea');
  await input.fill('[sticky-prompt] 长会话阅读位置');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
  await input.fill('尚未发送');
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(1, 3, 'backward'));
  const scroller = page.locator('.conversation-scroll');
  const top = await scroller.evaluate((el) => {
    el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
    return el.scrollTop;
  });
  expect(top).toBeGreaterThan(100);
  const entry = page.locator('.teams-entry:visible');
  await entry.click();
  await page.locator('.teams-back').click();
  await expect(entry).toBeFocused();
  // Counts can change during the visit, replacing or hiding the original trigger.
  for (const unreadCount of [1, 0]) {
    await entry.press('Enter');
    await expect(page.locator('.teams-back')).toBeFocused();
    snapshot.version++;
    snapshot.unreadCount = unreadCount;
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.locator('.teams-strip')).toHaveCount(unreadCount);
    await page.keyboard.press('Escape');
    await expect(entry).toBeFocused();
  }
  await expect(input).toHaveValue('尚未发送');
  await expect(input).toHaveJSProperty('selectionStart', 1);
  await expect(input).toHaveJSProperty('selectionEnd', 3);
  await expect(input).toHaveJSProperty('selectionDirection', 'backward');
  expect(Math.abs((await scroller.evaluate((el) => el.scrollTop)) - top)).toBeLessThan(2);
});

test('a blocker opens the reporting turn even after the member starts a newer one', async ({
  page,
}) => {
  const snapshot: TeamsSnapshot = {
    enabled: true,
    version: 1,
    waitingCount: 1,
    unreadCount: 0,
    teams: [],
  };
  const commands = await mockTeams(page, snapshot);
  await page.goto('/');
  await confirmCompatibility(page);
  await saveConversationHistory(page);
  const threadId = (await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture')))!;
  const turnId = (await page.locator('.turn').getAttribute('data-turn-id'))!;
  await saveConversationHistory(page);
  const member = { threadId, projectId: 'fixture' };
  const source = { ...member, turnId };
  snapshot.teams.push({
    id: 'launch',
    name: '发版团队',
    leaderThreadId: threadId,
    members: [{ ...member, title: '宣发', available: true }],
    version: 1,
    results: [],
    tasks: [
      {
        id: 'cover',
        title: '发布文案',
        status: 'blocked',
        version: 1,
        assigneeThreadId: threadId,
        nextStep: '',
        waiting: { kind: 'user', audience: 'user', reason: '选择封面', source },
        source: member,
      },
    ],
  });
  const entry = page.locator('.teams-entry:visible');
  const report = page.getByRole('button', { name: /选择封面.*查看上报轮次/ });
  await entry.click();
  await report.click();
  await expect(page.locator('.turn').first()).toBeFocused();
  source.turnId = 'no-longer-available';
  snapshot.version++;
  await entry.click();
  await report.click();
  await expect(page.getByText('已打开原会话，未找到原消息。')).toBeVisible();
  await expect(page.locator('.turn')).toHaveCount(2);
  expect(commands).toEqual([]);
});

test('a keyboard return from approvals leaves the phone Teams notice tappable', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 320, height: 600 },
    locale: 'zh-CN',
    hasTouch: true,
  });
  try {
    const page = await context.newPage();
    await mockTeams(page, {
      enabled: true,
      version: 1,
      waitingCount: 1,
      unreadCount: 0,
      teams: [],
    });
    await page.goto('/');
    await confirmCompatibility(page);
    const entry = page.locator('.teams-strip');
    const approvals = page.locator('.approvals-trigger');
    await expect(entry).toBeVisible();
    await approvals.tap();
    await expect(page.getByRole('dialog', { name: '待审批' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(approvals).toBeFocused();
    await expect(page.getByRole('dialog', { name: '待审批' })).toHaveCount(0);
    await page.screenshot({
      path: test.info().outputPath('approval-return.png'),
      animations: 'disabled',
    });
    await expect(page.locator('[data-slot="tooltip-content"]')).toHaveCount(0, { timeout: 1500 });
    await entry.tap({ timeout: 3000 });
    await expect(page.locator('.teams-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(entry).toBeFocused();
    await approvals.focus();
    await approvals.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(approvals).toBeFocused();
    await expect(page.locator('[data-slot="tooltip-content"]')).toBeVisible();
  } finally {
    await context.close();
  }
});
