import { expect, type Page, type WebSocketRoute } from '@playwright/test';
import type { AgentNotification, SubscribeMessage, ThreadView } from '../../src/shared/types';
import { confirmCompatibility, controlRuntime } from './helpers';
import { notificationURL } from '../../src/web/lib/notification-navigation';
import { scopeKey } from '../../src/shared/workspace-scope';

export const noticeThreadId = 'notice-source';
const threadId = noticeThreadId;
export const title = '预览已就绪';
const message = '桌面和手机布局已通过检查。\n可以开始下一轮评审。';
const second = 'notice-2';
const target = { kind: 'agent', id: second, turnId: 'progress', itemId: 'call-2' } as const;
export function noticeLink(projectId: string | null, id = second) {
  return notificationURL({ threadId, projectId: scopeKey(projectId), target: { ...target, id } });
}
function source(projectId: string | null): ThreadView {
  const call = (n: number) => ({
    id: 'call-' + n,
    type: 'mcpToolCall',
    status: 'completed',
    agentNotification: { id: 'notice-' + n, title, message },
    details: { server: 'covro', tool: 'notify_user', arguments: { title, message } },
  });
  const command = (id: string) => ({
    id,
    type: 'commandExecution',
    command: 'pnpm test',
    status: 'completed',
  });
  return {
    id: threadId,
    projectId,
    cwd: '/fixture',
    source: 'appServer',
    title: '发布检查',
    managed: true,
    status: 'completed',
    historyVisible: true,
    actions: [],
    turns: [
      {
        id: 'progress',
        threadId,
        status: 'completed',
        items: [
          { id: 'ask', type: 'userMessage', text: '检查桌面和手机上的预览，完成后通知我。' },
          command('desktop'),
          call(1),
          command('phone'),
          call(2),
          command('review'),
          { id: 'answer', type: 'agentMessage', text: '两次检查均已完成，可以继续评审。' },
        ],
      },
    ],
  };
}

export async function noticeFixture(page: Page, projectId: string | null, paginated = false) {
  await controlRuntime(page.request, { reset: true });
  const original = source(projectId);
  const later = (start: number): ThreadView => ({
    ...original,
    historyMode: 'paginated',
    history: { olderCursor: String(start) },
    turns: Array.from({ length: 7 }, (_, index) => ({
      threadId,
      id: 'later-' + (start + index),
      status: 'completed',
      items: [
        {
          id: 'reply-' + (start + index),
          type: 'agentMessage',
          text: '已核对发布清单。'.repeat(30),
        },
      ],
    })),
  });
  const latest = paginated ? later(8) : original;
  let client: WebSocketRoute;
  let subscriptionId: number | undefined;
  let seq = 1;
  const cursor = () => ({ serverEpoch: 'notice-test', seq });
  await page.routeWebSocket('**/ws?overview=1', (socket) => {
    client = socket;
    const server = socket.connectToServer();
    socket.onMessage((raw) => {
      const input = JSON.parse(raw.toString()) as SubscribeMessage;
      if (input.type !== 'subscribe' || input.threadId !== threadId) {
        server.send(raw);
        return;
      }
      subscriptionId = input.subscriptionId;
      socket.send(
        JSON.stringify({
          type: input.after ? 'subscribed' : 'resync',
          threadId,
          subscriptionId,
          cursor: input.after ?? cursor(),
          threadSeq: input.after?.seq,
        }),
      );
    });
  });
  const reads: string[] = [];
  let failure = 0;
  await page.route('**/api/threads/' + threadId + '/metadata', (route) =>
    route.fulfill({ json: latest }),
  );
  await page.route('**/api/threads/' + threadId + '/snapshot', (route) =>
    route.fulfill({ json: { data: latest, cursor: cursor() } }),
  );
  await page.route('**/api/threads/' + threadId + '/history?*', (route) => {
    const before = new URL(route.request().url()).searchParams.get('cursor')!;
    reads.push(before);
    if (failure)
      return route.fulfill({
        status: failure,
        json: { error: { code: 'READ_FAILED', message: 'Unavailable' } },
      });
    return route.fulfill({ json: before === '8' ? later(1) : original });
  });
  await page.goto('/');
  await confirmCompatibility(page);
  await expect(page.locator('.connection-badge')).toHaveText('实时连接正常');
  return {
    latest,
    reads,
    fail: (status: number) => {
      failure = status;
    },
    notify: (n: number) => {
      const payload: AgentNotification = {
        id: 'notice-' + n,
        threadId,
        turnId: 'progress',
        itemId: 'call-' + n,
        projectId,
        projectName: projectId ? '另一个项目' : null,
        threadTitle: original.title,
        title,
        message,
      };
      client.send(
        JSON.stringify({
          type: 'event',
          kind: 'agentNotification',
          threadId,
          payload,
          cursor: cursor(),
        }),
      );
    },
    stream: () => {
      latest.turns
        .at(-1)!
        .items.push({ id: 'more', type: 'agentMessage', text: '后续更新。'.repeat(200) });
      seq++;
      client.send(
        JSON.stringify({
          type: 'snapshot',
          threadId,
          subscriptionId,
          data: latest,
          cursor: cursor(),
        }),
      );
    },
  };
}

export async function focusedNotice(page: Page) {
  const card = page.locator('[data-notification-id="notice-2"]');
  await expect(card).toBeFocused();
  await expect(card).toBeInViewport();
  await expect(page.locator('.conversation-scroll [data-notification-id]')).toHaveCount(2);
  await expect(page.locator('.conversation-scroll')).toContainText(message);
  expect(
    await page.evaluate(() => {
      const box = document.querySelector('.conversation-scroll')!;
      const row = document.activeElement!.getBoundingClientRect();
      const edge =
        document.querySelector('.sticky-prompt')?.getBoundingClientRect().bottom ??
        box.getBoundingClientRect().top;
      return {
        top: row.top >= edge,
        outer: document.querySelector('.app-shell')!.scrollTop,
        header: document.querySelector('.topbar')!.getBoundingClientRect().top,
        width: document.documentElement.scrollWidth <= innerWidth,
      };
    }),
  ).toEqual({ top: true, outer: 0, header: 0, width: true });
  await expect.poll(() => new URL(page.url()).hash).toBe('');
  return card;
}
