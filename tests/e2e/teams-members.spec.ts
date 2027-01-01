import { mockTeamPage } from './team-pages-fixture';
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
    const response = mockTeamPage(route, snapshot);
    if (response) return response;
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
    residentThreadIds: [],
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
    residentThreadIds: [],
  });
  expect(posts.map((url) => new URL(url).pathname)).toEqual([
    '/api/teams',
    '/api/teams',
    '/api/teams',
  ]);
});

test('long session and member lists scroll without moving or covering the editor actions', async ({
  page,
  request,
}) => {
  await controlRuntime(request, { reset: true });
  const rows = Array.from({ length: 13 }, (_, i) => ({
    threadId: 'session-' + i,
    projectId: 'fixture-other',
    title: '会话 ' + i + ' · 核对版本说明和跨平台发布流程',
    available: true,
  }));
  const team = {
    id: 'release',
    name: '发版团队',
    version: 1,
    leaderThreadId: rows[0]!.threadId,
    members: rows.slice(0, 11),
    tasks: [],
    results: [],
  };
  const status = { version: 1, enabled: true, unreadCount: 0, waitingCount: 0 };
  const commands: TeamCommand[] = [];
  await page.route('**/api/teams**', (route) => {
    const response = mockTeamPage(route, { ...status, teams: [team] });
    if (response) return response;
    if (route.request().method() === 'GET') {
      return route.fulfill({
        json: route.request().url().endsWith('/status') ? status : { ...status, teams: [team] },
      });
    }
    const command = route.request().postDataJSON() as TeamCommand;
    commands.push(command);
    return route.fulfill({
      json: { type: command.type, requestKey: command.requestKey, teamId: team.id, version: 2 },
    });
  });
  await page.goto('/');
  await confirmCompatibility(page);
  await page.locator('.teams-entry:visible').click();
  await page.route('**/api/projects/fixture-other/threads*', (route) => {
    const next = new URL(route.request().url()).searchParams.has('cursor');
    const members = next ? rows.slice(12) : rows.slice(0, 12);
    return route.fulfill({
      json: {
        data: members.map((m) => ({ ...m, id: m.threadId })),
        nextCursor: next ? null : 'more',
      },
    });
  });
  await page.locator('.teams-manage').click();
  const editor = page.locator('.teams-editor');
  await chooseSelectOption(page, editor.getByRole('combobox'), '另一个项目');
  const options = editor.locator('.teams-option');
  const roster = editor.locator('.teams-member');
  await expect(options).toHaveCount(12);
  const footer = editor.locator('footer');
  for (const [width, height] of [
    [1280, 810],
    [960, 420],
    [320, 568],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await editor.getByRole('textbox').scrollIntoViewIfNeeded();
    // Only the fields may overflow. Scrolling the dialog itself would move the actions.
    expect(await editor.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
    const bottom = await footer.evaluate((el) => el.getBoundingClientRect().bottom);
    for (const row of [options.last(), roster.last()]) {
      await row.scrollIntoViewIfNeeded();
      await expect(row).toBeInViewport({ ratio: 0.99 });
      await expect(footer).toBeInViewport({ ratio: 0.99 });
      expect(await footer.evaluate((el) => el.getBoundingClientRect().bottom)).toBeCloseTo(
        bottom,
        0,
      );
    }
  }
  await editor.getByRole('button', { name: '加载更多会话' }).click();
  await expect(options).toHaveCount(13);
  await options.last().click();
  await expect(roster).toHaveCount(12);
  await roster.first().getByRole('radio').focus();
  await page.keyboard.press('ArrowUp');
  await expect(roster.last().getByRole('radio')).toBeChecked();
  await editor.getByRole('button', { name: '保存' }).click();
  await expect(editor).toHaveCount(0);
  expect(commands).toMatchObject([
    {
      type: 'updateTeam',
      leaderThreadId: 'session-12',
      memberThreadIds: team.members.map((m) => m.threadId),
      residentThreadIds: [],
    },
  ]);
});
