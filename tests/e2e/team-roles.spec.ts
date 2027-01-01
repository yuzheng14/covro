import { mockTeamPage } from './team-pages-fixture';
import { test, expect } from '@playwright/test';
import { teamCommandSchema, type TeamCommand, type TeamsSnapshot } from '../../src/shared/teams';
import { confirmCompatibility, controlRuntime } from './helpers';

test('roles follow sessions, independently of leadership, and can be removed', async ({
  page,
  request,
}) => {
  await controlRuntime(request, { reset: true });
  await page.setViewportSize({ width: 360, height: 640 });
  const members = ['one', 'two'].map((threadId) => ({
    threadId,
    projectId: 'fixture',
    title: '设计',
    available: true,
  }));
  const snapshot: TeamsSnapshot = {
    version: 1,
    enabled: true,
    unreadCount: 0,
    waitingCount: 0,
    teams: [],
  };
  const commands: TeamCommand[] = [];
  await page.route('**/api/teams**', (route) => {
    const response = mockTeamPage(route, snapshot);
    if (response) return response;
    const req = route.request();
    if (req.method() === 'GET') return route.fulfill({ json: snapshot });
    const command = teamCommandSchema.parse(req.postDataJSON());
    commands.push(command);
    if (command.type !== 'createTeam' && command.type !== 'updateTeam') return route.abort();
    snapshot.teams = [
      {
        id: 'design',
        name: command.name,
        version: ++snapshot.version,
        leaderThreadId: command.leaderThreadId,
        members,
        memberRoles: command.memberRoles,
        autoReview: command.autoReview,
        tasks: [],
        results: [],
      },
    ];
    return route.fulfill({
      json: {
        type: command.type,
        requestKey: command.requestKey,
        teamId: 'design',
        version: snapshot.version,
        replayed: false,
      },
    });
  });
  await page.goto('/');
  await confirmCompatibility(page);
  await page.locator('.teams-entry:visible').click();
  await page.route(/\/api\/projects\/fixture\/threads(\?.*)?$/, (route) =>
    route.fulfill({
      json: { data: members.map((m) => ({ ...m, id: m.threadId })), nextCursor: null },
    }),
  );
  await page.locator('.teams-create').click();
  const editor = page.locator('.teams-editor');
  const modes = editor.getByRole('radiogroup', { name: '自动查收' });
  const autoReview = modes.getByRole('radio', { name: '开启' });
  await expect(autoReview).not.toBeChecked();
  await expect(modes).toHaveAccessibleDescription(/唤醒.*消耗额度/);
  await autoReview.check();
  await editor.getByRole('textbox', { name: '团队名称' }).fill('设计组');
  await editor.locator('.teams-option').first().click();
  await editor.locator('.teams-option').last().click();
  const roles = editor.locator('.teams-duty');
  await roles.first().locator('summary').click();
  await roles.first().getByLabel('职责').fill('  交付封面  ');
  const save = editor.locator('button[type=submit]');
  await expect(save).toBeDisabled();
  await expect(editor.getByRole('alert')).toContainText('请填写岗位');
  await roles.first().getByLabel('岗位').fill('  美术  ');
  await roles.last().locator('summary').click();
  await roles.last().getByLabel('岗位').fill('排版');
  await editor.locator('.teams-role').last().click();
  await save.click();
  await expect(editor).toHaveCount(0);
  expect(commands[0]).toMatchObject({
    type: 'createTeam',
    autoReview: true,
    leaderThreadId: 'two',
    residentThreadIds: [],
    memberRoles: [
      { threadId: 'one', role: '美术', responsibility: '交付封面' },
      { threadId: 'two', role: '排版' },
    ],
  });
  await page.locator('.teams-manage').click();
  await expect(autoReview).toBeChecked();
  await modes.getByRole('radio', { name: '关闭' }).check();
  await expect(roles.first().locator('summary')).toContainText('交付封面');
  await editor.getByRole('button', { name: '移除「设计」' }).first().click();
  await editor.locator('.teams-option').first().click();
  await expect(roles.last().locator('summary')).toContainText('设置岗位');
  await roles.first().locator('summary').click();
  await roles.first().getByLabel('岗位').clear();
  await save.click();
  await expect(editor).toHaveCount(0);
  expect(commands[1]).toMatchObject({
    type: 'updateTeam',
    expectedVersion: 2,
    autoReview: false,
    memberRoles: [],
    residentThreadIds: [],
  });
});
