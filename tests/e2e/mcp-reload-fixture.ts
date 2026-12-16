import type { Page } from '@playwright/test';
import type { ThreadView } from '../../src/shared/types';

// Read-only browser samples. A selection must not require a running Codex session.
export async function mockReloadHistory(page: Page) {
  const cursor = { serverEpoch: 'sample', seq: 1 };
  const views: ThreadView[] = ['sample-a', 'sample-b'].map((id) => ({
    id,
    projectId: 'fixture',
    title: id,
    cwd: '/sample',
    source: 'appServer',
    managed: true,
    status: 'completed',
    turns: [],
    actions: [],
    historyVisible: true,
  }));
  await page.route('**/api/projects/fixture/threads*', (route) =>
    route.fulfill({
      json: {
        data: views.map((view) => ({ ...view, pendingActionCount: 0 })),
        nextCursor: null,
        cursor,
      },
    }),
  );
  for (const data of views)
    await page.route(`**/api/threads/${data.id}/snapshot`, (route) =>
      route.fulfill({ json: { data, cursor } }),
    );
  await page.routeWebSocket('**/ws?overview=1', (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((raw) => {
      const { type, threadId, subscriptionId, after } = JSON.parse(raw.toString());
      if (!views.some((view) => view.id === threadId)) return server.send(raw);
      if (type === 'subscribe')
        socket.send(
          JSON.stringify({
            type: after ? 'subscribed' : 'resync',
            threadId,
            subscriptionId,
            cursor,
            threadSeq: cursor.seq,
          }),
        );
    });
  });
}
