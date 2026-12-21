import { randomUUID } from 'node:crypto';
import { devices, expect, test, type APIRequestContext, type Locator } from '@playwright/test';
import type { TeamReceipt, TeamsSnapshot } from '../../src/shared/teams';
import type { Operation, ThreadView } from '../../src/shared/types';
import { controlRuntime, testOrigin } from './helpers';

const headers = { Origin: testOrigin };

async function start(request: APIRequestContext, project: string, name: string, text: string) {
  async function submit(path: string, data = {}) {
    const response = await request.post(path, {
      headers,
      data: { clientOperationId: randomUUID(), ...data },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const operation: Operation = await response.json();
    expect(operation.status).toBe('acknowledged');
    return operation.result as { threadId: string; turnId: string };
  }
  const { threadId } = await submit(`/api/projects/${project}/threads`);
  await submit(`/api/threads/${threadId}/rename`, { name });
  const { turnId } = await submit(`/api/threads/${threadId}/turns`, {
    text: text + ' [title-fail]',
  });
  return { threadId, turnId };
}

async function publish(request: APIRequestContext, leaderThreadId: string) {
  async function post(data: object): Promise<TeamReceipt> {
    const response = await request.post('/api/teams', {
      headers,
      data: { requestKey: randomUUID(), ...data },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  }
  const status: TeamsSnapshot = await (await request.get('/api/teams')).json();
  if (!status.enabled)
    await post({ type: 'setEnabled', enabled: true, expectedVersion: status.version });
  const { teamId } = await post({
    type: 'createTeam',
    name: '发布组',
    leaderThreadId,
    memberThreadIds: [],
  });
  const { taskId } = await post({
    type: 'createTask',
    teamId,
    title: '准备试用版',
    assigneeThreadId: leaderThreadId,
  });
  const task = { type: 'publishResult', teamId, taskId, expectedTaskVersion: 1 };
  await post({ ...task, title: '内部校验', summary: '仅供负责人核对' });
  return post({ ...task, title: '试用说明', summary: '本周先开放桌面版试用。', audience: 'user' });
}

for (const [width, locale, colorScheme, mark] of [
  [1440, 'zh-CN', 'light', '标记为未读'],
  [761, 'en-US', 'dark', 'Mark as unread'],
  [390, 'ja-JP', 'dark', '未読にする'],
  [320, 'ko-KR', 'light', '읽지 않음으로 표시'],
] as const) {
  const mobile = width <= 760;
  test.describe(`workspace round trip at ${width}`, () => {
    test.use({
      locale,
      colorScheme,
      viewport: { width, height: width === 320 ? 680 : 844 },
      hasTouch: mobile,
      isMobile: mobile,
      ...(mobile && { userAgent: devices['Pixel 7'].userAgent }),
      reducedMotion: width === 320 ? 'reduce' : 'no-preference',
    });
    test('marks B, reviews the original request and delivery in C, and resumes A', async ({
      page,
      request,
    }, info) => {
      await controlRuntime(request, { reset: true });
      await page.goto('/');
      await page.locator('.compatibility-dialog-actions button').nth(1).click();
      await expect(page.locator('.compatibility-dialog[open]')).toHaveCount(0);
      const activate = (target: Locator) => (mobile ? target.tap() : target.press('Enter'));
      const input = page.locator('.composer-box textarea');
      const scroll = page.locator('.conversation-scroll');
      const drawer = page.locator('.topbar .mobile-only');
      const link = (id: string) => page.locator(`[data-thread-id="${id}"]`);
      const shot = async (name: string) => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({
          path: info.outputPath(name + '.png'),
          animations: 'disabled',
          mask: [page.locator('.action-cwd')],
          maskColor: '#899199',
        });
      };
      const read = async (id: string): Promise<ThreadView> =>
        (await request.get('/api/threads/' + id)).json();
      const b = await start(request, 'fixture', 'B · 回归用例与兼容性检查', '核对样例');
      await expect.poll(async () => (await read(b.threadId)).turns[0]?.status).toBe('completed');
      const receipt = await request.post(`/api/threads/${b.threadId}/completion-read`, {
        headers,
        data: { turnId: b.turnId },
      });
      expect(receipt.ok()).toBe(true);
      const c = await start(request, 'fixture-other', 'C · 发布准备', '[human-command]');
      const result = await publish(request, c.threadId);
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await input.fill('A · 审阅发布清单 [sticky-prompt] [title-fail]');
      await activate(page.locator('.composer-submit button'));
      await expect(page.getByText('检查项 48', { exact: true })).toBeVisible();
      if (mobile) await expect(input).toHaveAttribute('enterkeyhint', 'enter');
      const a = page.locator('[aria-current="page"][data-thread-id]');
      await expect(a).toHaveCount(1);
      const originalId = (await a.getAttribute('data-thread-id'))!;
      const original = link(originalId);
      const draft = '请保留这段草稿\n核对后继续';
      await input.fill(draft);
      await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 6, 'backward'));
      await scroll.evaluate((el) => (el.scrollTop = 320));
      const checkA = async () => {
        await expect(original).toHaveAttribute('aria-current', 'page');
        await expect(input).toHaveValue(draft);
        await expect(input).toHaveJSProperty('selectionStart', 2);
        await expect(input).toHaveJSProperty('selectionEnd', 6);
        await expect(input).toHaveJSProperty('selectionDirection', 'backward');
        await expect(scroll).toHaveJSProperty('scrollTop', 320);
      };
      const approvals = page.locator('.approvals-trigger');
      await expect(approvals).toHaveText('1');
      const action = (await read(c.threadId)).actions.find((row) => row.status === 'pending')!;
      const decisions: object[] = [];
      const teams: object[] = [];
      page.on('request', (req) => {
        const path = new URL(req.url()).pathname;
        if (req.method() !== 'POST') return;
        if (path.endsWith('/resolve'))
          decisions.push({ path, resolution: req.postDataJSON().resolution });
        if (path === '/api/teams') teams.push(req.postDataJSON());
      });
      await checkA();
      await shot('A-draft');
      if (mobile) await drawer.tap();
      const more = link(b.threadId).locator('..').locator('.thread-details-trigger');
      await activate(more);
      const toggle = page
        .getByRole('button', { name: mark, exact: true })
        .or(page.getByRole('menuitem', { name: mark, exact: true }));
      await expect(toggle).toBeVisible();
      await shot('B-actions');
      await expect(original).toHaveAttribute('aria-current', 'page');
      const marked = page.waitForResponse(`**/api/threads/${b.threadId}/unread`);
      await activate(toggle);
      const response = await marked;
      expect(response.ok()).toBe(true);
      expect((await response.json()).summary.unreadMarkId).toBeTruthy();
      // The inline details stay open after toggling. A menu can dismiss on selection.
      if ((await more.getAttribute('aria-expanded')) === 'true') await more.press('Escape');
      await expect(more).toHaveAttribute('aria-expanded', 'false');
      await expect(more).toBeFocused();
      if (mobile) await page.locator('.sidebar-close').tap();
      await checkA();

      await activate(approvals);
      await activate(page.locator('.approval-filters [aria-pressed="false"]'));
      const source = page.locator('.approval-source');
      await expect(source).toContainText('C · 发布准备');
      await shot('C-approvals');
      await activate(source);
      const card = page.locator(`.pending-actions [data-attention-id="${action.actionId}"]`);
      await expect(card).toBeFocused();
      await expect(card).toBeInViewport();
      expect(decisions).toEqual([]);
      await shot('C-request');
      await activate(card.locator('[data-decision="decline"]'));
      await expect(approvals).toHaveText('0');
      await expect(card).toHaveCount(0);
      await expect(page.locator('.pending-notice')).toHaveCount(0);
      await shot('C-after');
      await expect(page.locator('.topbar')).toBeFocused();

      const entry = page.locator('.leader-entry');
      await activate(entry);
      const inbox = page.locator('.leader-inbox');
      const delivery = inbox.getByRole('button', { name: /试用说明/ });
      await expect(delivery).toBeVisible();
      await expect(inbox).not.toContainText('内部校验');
      expect(teams).toEqual([]);
      await activate(delivery);
      await expect(page.locator('.tb-summary')).toHaveText('本周先开放桌面版试用。');
      await expect(entry.locator('.teams-new')).toHaveCount(0);
      await shot('C-delivery');
      await page.keyboard.press('Escape');
      await expect(delivery).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(entry).toBeFocused();
      if (mobile) await drawer.tap();
      await activate(original);
      await checkA();
      await expect(mobile ? drawer : original).toBeFocused();
      await expect(link(b.threadId).locator('..').locator('[data-status="completed"]')).toHaveCount(
        1,
      );
      await shot('A-return');
      expect(decisions).toEqual([
        { path: `/api/actions/${action.actionId}/resolve`, resolution: { decision: 'decline' } },
      ]);
      expect(teams).toEqual([
        expect.objectContaining({ type: 'markRead', resultId: result.resultId, version: 1 }),
      ]);
      await input.focus();
      await page.keyboard.insertText('补充');
      const followUp = draft.slice(0, 2) + '补充' + draft.slice(6);
      await expect(input).toHaveValue(followUp);
      const submitted = page.waitForRequest('**/api/threads/*/turns');
      await activate(page.locator('.composer-submit button'));
      const sent = await submitted;
      expect(new URL(sent.url()).pathname).toBe(`/api/threads/${originalId}/turns`);
      expect(sent.postDataJSON().text).toBe(followUp);
      await expect(page.locator('.turn')).toHaveCount(2);
    });
  });
}
