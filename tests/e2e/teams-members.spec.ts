import { test, expect } from '@playwright/test';
import type { TeamCommand, TeamMember, TeamsSnapshot } from '../../src/shared/teams';
import {
  chooseSelectOption,
  confirmCompatibility,
  controlRuntime,
  trackOperationPosts,
} from './helpers';

test('pick existing sessions across projects, reconcile a lost receipt and reject stale edits', async ({
  page,
  request,
}) => {
  await controlRuntime(request, { reset: true });
  await page.setViewportSize({ width: 320, height: 660 });
  const members: TeamMember[] = ['fixture', 'fixture', 'fixture-other', null].map(
    (projectId, index) => ({
      threadId: 'session-' + index,
      projectId,
      title: index === 3 ? '下一版评估' : '同名会话',
      available: true,
    }),
  );
  const snapshot: TeamsSnapshot = {
    version: 4,
    enabled: true,
    unreadCount: 0,
    waitingCount: 0,
    teams: [],
  };
  const commands: TeamCommand[] = [];
  let release!: () => void;
  const saving = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/teams**', async (route) => {
    const req = route.request();
    if (req.method() === 'GET') {
      const { teams: _teams, ...status } = snapshot;
      return route.fulfill({ json: req.url().endsWith('/status') ? status : snapshot });
    }
    const c = req.postDataJSON() as TeamCommand;
    commands.push(c);
    if (c.type === 'createTeam' && !snapshot.teams.length) {
      snapshot.teams.push({
        id: 'release',
        name: c.name,
        version: 1,
        leaderThreadId: c.leaderThreadId,
        members: members.filter(
          (m) => m.threadId === c.leaderThreadId || c.memberThreadIds.includes(m.threadId),
        ),
        tasks: [],
        results: [],
      });
      snapshot.version++;
      await saving;
      return route.abort();
    }
    if (c.type === 'updateTeam') {
      const team = snapshot.teams[0]!;
      team.leaderThreadId = c.leaderThreadId;
      team.members = team.members.filter(
        (m) => m.threadId === c.leaderThreadId || c.memberThreadIds.includes(m.threadId),
      );
      team.version++;
      snapshot.version++;
    }
    return route.fulfill({
      json: {
        requestKey: c.requestKey,
        type: c.type,
        teamId: 'release',
        version: snapshot.teams[0]?.version,
        replayed: commands.length === 2,
      },
    });
  });
  await page.goto('/');
  await confirmCompatibility(page);
  await page.locator('.teams-entry:visible').click();
  await page.route(
    /\/api\/(?:projects\/fixture(?:-other)?|unassigned)\/threads(?:\?.*)?$/,
    (route) => {
      const url = new URL(route.request().url());
      const projectId = url.pathname.includes('/unassigned/') ? null : url.pathname.split('/')[3];
      const offset = url.searchParams.has('cursor') ? 1 : 0;
      const rows = members.filter((m) => m.projectId === projectId);
      return route.fulfill({
        json: {
          data: rows.slice(offset, offset + 1).map((m) => ({ ...m, id: m.threadId })),
          nextCursor: rows.length > offset + 1 ? 'next' : null,
        },
      });
    },
  );
  const posts = trackOperationPosts(page);
  await page.locator('.teams-create').click();
  const editor = page.locator('.teams-editor');
  const submit = editor.locator('[type="submit"]');
  const project = editor.getByRole('combobox', { name: '添加现有会话' });
  const options = editor.locator('.teams-option');
  await editor.getByRole('textbox').fill('发版团队');
  await expect(submit).toBeDisabled();
  await editor.getByRole('button', { name: '加载更多会话' }).click();
  await expect(options).toHaveCount(2);
  await options.filter({ hasText: 'session-1' }).click();
  await project.focus();
  await page.keyboard.press('Space');
  const menu = editor.getByRole('listbox');
  await expect(menu.getByRole('option')).toHaveCount(3);
  await expect(menu.getByRole('option', { name: '测试项目' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('option', { name: '另一个项目' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(project).toBeFocused();
  await expect(project).toHaveText('另一个项目');
  await options.first().click();
  await chooseSelectOption(page, project, '未关联项目');
  await options.first().click();
  await expect(editor.locator('.teams-member')).toHaveCount(3);
  await submit.click();
  await expect(project).toBeDisabled();
  release();
  await expect(editor.getByRole('alert')).toBeVisible();
  await expect(project).toBeEnabled();
  await submit.click();
  await expect(editor).toHaveCount(0);
  expect(commands[0]).toEqual({
    type: 'createTeam',
    requestKey: expect.any(String),
    name: '发版团队',
    leaderThreadId: 'session-1',
    memberThreadIds: ['session-2', 'session-3'],
  });
  expect(commands[1]).toEqual(commands[0]);
  await page.locator('.teams-manage').click();
  await project.click();
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(project).toBeFocused();
  await expect(menu).toBeHidden();
  const team = snapshot.teams[0]!;
  team.version++;
  team.members[0]!.available = false;
  snapshot.version++;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(editor.getByRole('alert')).toContainText('团队已在别处更改');
  await expect(submit).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.locator('.teams-manage').click();
  await expect(editor.locator('.teams-member').first()).toContainText('会话不可用');
  await expect(submit).toBeDisabled();
  await editor.locator('.teams-member').last().locator('label').click();
  await editor.getByRole('button', { name: '移除「会话不可用」' }).click();
  await submit.click();
  await expect(editor).toHaveCount(0);
  expect(commands[2]).toMatchObject({
    type: 'updateTeam',
    expectedVersion: 2,
    teamId: 'release',
    leaderThreadId: 'session-3',
    memberThreadIds: ['session-2'],
  });
  expect(posts.map((url) => new URL(url).pathname)).toEqual([
    '/api/teams',
    '/api/teams',
    '/api/teams',
  ]);
});
