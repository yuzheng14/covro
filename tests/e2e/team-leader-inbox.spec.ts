import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { TeamReceipt, TeamsSnapshot } from '../../src/shared/teams';
import { confirmCompatibility, controlRuntime, saveConversationHistory } from './helpers';

for (const width of [1280, 390, 320])
  test(
    'a leader reads reviewed work and answers without leaving the conversation at ' + width,
    async ({ page, request }) => {
      await controlRuntime(request, { reset: true });
      await page.goto('/');
      await confirmCompatibility(page);
      await saveConversationHistory(page);
      const leaderThreadId = await page.evaluate(() =>
        localStorage.getItem('codex-web.selected:fixture'),
      );
      expect(leaderThreadId).toBeTruthy();
      const get = async (): Promise<TeamsSnapshot> => (await request.get('/api/teams')).json();
      async function post(data: Record<string, unknown>): Promise<TeamReceipt> {
        const res = await request.post('/api/teams', {
          headers: { Origin: new URL(page.url()).origin },
          data: { ...data, requestKey: randomUUID() },
        });
        expect(res.status(), await res.text()).toBe(200);
        return res.json();
      }
      const prev = await get();
      if (!prev.enabled)
        await post({ type: 'setEnabled', enabled: true, expectedVersion: prev.version });
      const { teamId } = await post({
        type: 'createTeam',
        name: '版本发布',
        leaderThreadId,
        memberThreadIds: [],
      });
      const { taskId } = await post({
        type: 'createTask',
        teamId,
        title: '确定发布渠道',
        assigneeThreadId: leaderThreadId,
      });
      const task = { teamId, taskId };
      const brief = {
        context: '新版本已经可以试用。要先开放给谁？',
        impact: '正式发布后，所有用户都能收到更新。',
        recommendation: '建议先给开发版用户试用一天。',
      };
      await post({
        type: 'updateTask',
        ...task,
        status: 'blocked',
        expectedVersion: 1,
        waiting: {
          kind: 'user',
          audience: 'leader',
          reason: '选择发布渠道',
          options: ['先发开发版', '直接发正式版'],
        },
      });
      await post({
        type: 'setWaitingAudience',
        ...task,
        brief,
        expectedVersion: 2,
        audience: 'user',
      });
      await post({
        type: 'publishResult',
        ...task,
        title: '内部检查',
        summary: '只供负责人核对',
        expectedTaskVersion: 3,
      });
      await post({
        type: 'publishResult',
        ...task,
        title: '试用文案',
        summary: '打开设置里的实验性功能，开启 Teams。',
        expectedTaskVersion: 3,
        audience: 'user',
      });
      await page.setViewportSize({ width, height: width === 320 ? 650 : 842 });
      const input = page.locator('.composer-box textarea');
      await input.fill('保留这份草稿');
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      const entry = page.locator('.leader-entry');
      await expect(entry).toContainText('1 项等你');
      await expect(entry).toContainText('1 份新成果');
      const posts: string[] = [];
      page.on('request', (req) => {
        if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/teams')
          posts.push(req.postDataJSON().type);
      });
      await entry.click();
      const panel = page.locator('.leader-inbox');
      await expect(panel).toContainText('试用文案');
      await expect(panel).not.toContainText('内部检查');
      await expect(page.locator('.teams-dialog')).toHaveCount(0);
      const question = panel.locator('.tf-question');
      await expect(question.getByText('选择发布渠道', { exact: true })).toBeVisible();
      const answer = question.getByRole('button', { name: '回答', exact: true });
      await expect(answer).toHaveAccessibleDescription('选择发布渠道');
      const details = question.locator('summary');
      await expect(details).toContainText('确定发布渠道');
      await expect(question.getByText(brief.context)).toBeHidden();
      await details.press('Enter');
      await expect(question.locator('dd')).toHaveText(Object.values(brief));
      await expect(question.getByRole('button', { name: '回原会话' })).toBeVisible();
      await expect(panel.getByRole('heading', { name: '查看成果' })).toBeVisible();
      await expect(entry).toContainText('1 份新成果');
      expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      expect(posts).toEqual([]);
      await panel.getByRole('button', { name: /试用文案/ }).click();
      await expect(
        page.getByText('打开设置里的实验性功能，开启 Teams。', { exact: true }).last(),
      ).toBeVisible();
      await expect.poll(() => posts).toEqual(['markRead']);
      await page.keyboard.press('Escape');
      await expect(entry).not.toContainText('新成果');
      await panel.getByRole('button', { name: '回答', exact: true }).click();
      const decision = page.locator('.team-board-dialog').last();
      await expect(decision).toContainText(brief.context);
      await expect(decision).toContainText(brief.impact);
      await expect(decision).toContainText(brief.recommendation);
      await decision.getByRole('textbox', { name: '回答', exact: true }).fill('先发开发版');
      await decision.getByRole('button', { name: '仅记录', exact: true }).click();
      await expect(entry).not.toContainText('等你');
      await expect(panel).toBeVisible();
      expect(posts).toEqual(['markRead', 'decideTask']);
      const saved = (await get()).teams.find((t) => t.id === teamId)!.tasks[0]!;
      expect(saved.decisions?.at(-1)).toMatchObject({
        brief,
        answeredBy: { kind: 'user' },
        answer: '先发开发版',
      });
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);
      await expect(input).toHaveValue('保留这份草稿');
    },
  );
