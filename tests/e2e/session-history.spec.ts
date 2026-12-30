import { readingTurn } from '../../src/server/recent-history';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page, type WebSocketRoute, type TestInfo } from '@playwright/test';
import { confirmCompatibility, controlRuntime, openNavigationDrawer } from './helpers';
import type { ItemView, SubscribeMessage, ThreadView } from '../../src/shared/types';
import { diffPreviewChanges } from '../fixtures/diff-preview';

async function recordMetrics(testInfo: TestInfo, name: string, value: unknown) {
  const path = testInfo.outputPath(name);
  await writeFile(path, JSON.stringify(value, null, 2));
  await testInfo.attach(name, { path, contentType: 'application/json' });
}

export const historyPage = (
  start: number,
  end: number,
  olderCursor: string | null,
  id = 'history-one',
): ThreadView => ({
  id,
  projectId: 'fixture',
  cwd: '/test',
  source: 'appServer',
  title: '长会话 · 分片加载验证',
  managed: true,
  status: 'completed',
  historyVisible: true,
  actions: [],
  history: { olderCursor },
  turns: Array.from({ length: end - start }, (_, index) => {
    const n = start + index;
    return {
      id: `${id}-${n}`,
      threadId: id,
      status: 'completed',
      items: [
        {
          id: `user-${n}`,
          type: 'userMessage',
          text: `任务 ${n}：优化会话加载，保持阅读位置稳定。`,
        },
        {
          id: `agent-${n}`,
          type: 'agentMessage',
          text: `回复 ${n}\n\n${'这是一段用于验证滚动、历史加载与实时同步的会话内容。'.repeat(8)}`,
        },
      ],
    };
  }),
});
const historySnapshot = (data: ThreadView, seq = 1) => ({
  data,
  cursor: { serverEpoch: 'history-stream', seq },
});

export async function mockHistory(page: Page, full = false, confirm = true) {
  let socketClient: WebSocketRoute;
  const subscriptions = new Map<string, number | undefined>();
  let sequence = 1;
  let initialRequests = 0;
  await page.routeWebSocket('**/ws?overview=1', (socket) => {
    socketClient = socket;
    const server = socket.connectToServer();
    socket.onMessage((raw) => {
      const input = JSON.parse(raw.toString()) as
        | SubscribeMessage
        | {
            type: 'unsubscribe';
            threadId?: string;
          };
      if (input.type !== 'subscribe' || !input.threadId.startsWith('history-')) {
        server.send(raw);
        return;
      }
      subscriptions.set(input.threadId, input.subscriptionId);
      socket.send(
        JSON.stringify({
          type: input.after ? 'subscribed' : 'resync',
          threadId: input.threadId,
          subscriptionId: input.subscriptionId,
          cursor: input.after ?? historySnapshot(historyPage(0, 0, null)).cursor,
          ...(input.after ? { threadSeq: input.after.seq } : {}),
        }),
      );
    });
  });
  await page.route('**/api/projects/fixture/threads*', (route) =>
    route.fulfill({
      json: {
        data: ['history-one', 'history-two'].map((id) => ({
          ...historyPage(24, 36, '24', id),
          pendingActionCount: 0,
        })),
        nextCursor: null,
        cursor: { serverEpoch: 'history-test', seq: 1 },
      },
    }),
  );
  await page.route('**/api/threads/*/metadata', (route) =>
    route.fulfill({
      json: historyPage(
        24,
        36,
        '24',
        route.request().url().includes('history-two') ? 'history-two' : 'history-one',
      ),
    }),
  );
  await page.route('**/api/threads/history-*/snapshot', (route) => {
    initialRequests++;
    return route.fulfill({
      json: historySnapshot(
        historyPage(
          full ? 0 : 24,
          full ? 125 : 36,
          full ? null : '24',
          route.request().url().includes('history-two') ? 'history-two' : 'history-one',
        ),
        sequence,
      ),
    });
  });
  await page.goto('/');
  if (confirm) await confirmCompatibility(page);
  if ((page.viewportSize()?.width ?? 1000) <= 760)
    await page.getByRole('button', { name: '打开项目与会话' }).click();
  const started = Date.now();
  await page.locator('[data-thread-id="history-one"]').click();
  await expect(page.locator('.turn')).toHaveCount(full ? 125 : 12);
  return {
    visibleMs: Date.now() - started,
    initialRequests,
    update: (thread: ThreadView) =>
      socketClient.send(
        JSON.stringify({
          type: 'snapshot',
          threadId: thread.id,
          subscriptionId: subscriptions.get(thread.id),
          ...historySnapshot(thread, ++sequence),
        }),
      ),
  };
}

test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

async function mockImageHistory(page: Page) {
  // Restoring a reading position can trigger an older-page prefetch. The
  // synthetic threads don't exist in the gateway, where a 404 revokes access.
  await page.route('**/api/threads/history-*/history?*', (route) => {
    const url = new URL(route.request().url());
    const id = url.pathname.split('/')[3]!;
    const end = Number(url.searchParams.get('cursor'));
    const start = Math.max(0, end - 12);
    return route.fulfill({ json: historyPage(start, end, start ? String(start) : null, id) });
  });
  return mockHistory(page);
}

async function selectHistory(page: Page, id: string) {
  await openNavigationDrawer(page);
  await page.locator(`[data-thread-id="${id}"]`).click();
  await expect(page.locator(`[data-turn-id="${id}-35"]`)).toBeVisible();
}

for (const width of [390, 1440])
  test(
    'shows full text and only requests the clicked image at ' + width + 'px',
    async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      const live = await mockImageHistory(page);
      const view = historyPage(35, 36, '35');
      Object.assign(view.turns[0]!.items[0]!, {
        imageCount: 2,
        deferredImages: 2,
        text: '请比较这两张图的区别。',
      });
      view.turns[0]!.items[1]!.text = '第一张展示整体布局，第二张展示局部细节。';
      const reads: string[] = [];
      await page.route('**/api/threads/*/turns/*/items/*', (route) => {
        reads.push(route.request().url());
        if (reads.length === 1)
          return route.fulfill({
            status: 503,
            json: { error: { code: 'UNAVAILABLE', message: 'unavailable' } },
          });
        return route.fulfill({
          json: {
            id: 'user-35',
            type: 'userMessage',
            images: [
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2NkYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg==',
            ],
          },
        });
      });
      live.update(view);
      await expect(page.getByText('第一张展示整体布局，第二张展示局部细节。')).toBeVisible();
      const images = page.locator('.message-images');
      await expect(images.locator('button')).toHaveCount(2);
      await expect(page.locator('.turn-details')).toHaveCount(0);
      expect(reads).toEqual([]);
      await page.screenshot({ path: testInfo.outputPath('lazy-images.png') });
      await images.getByRole('button', { name: '图片 2' }).click();
      await images.getByRole('button', { name: /重试/ }).click();
      await expect(images.locator('img')).toHaveJSProperty('naturalWidth', 1);
      expect(reads.map((url) => new URL(url).search)).toEqual(['?image=1', '?image=1']);
      await expect(images.getByRole('button', { name: '图片 1' })).toBeVisible();

      await selectHistory(page, 'history-two');
      await selectHistory(page, 'history-one');
      await expect(images.locator('img')).toHaveJSProperty('naturalWidth', 1);
      await expect(images.getByRole('button', { name: '图片 1' })).toBeVisible();
      expect(reads).toHaveLength(2);
    },
  );

test('on return external images display directly and only previously opened local images reappear', async ({
  page,
}) => {
  const live = await mockImageHistory(page);
  const pixel = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2NkYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg==',
    'base64',
  );
  const reads: string[] = [];
  await page.route('https://images.example.test/**', (route) =>
    route.fulfill({ contentType: 'image/png', body: pixel }),
  );
  await page.route('**/api/threads/*/images?*', (route) => {
    reads.push(route.request().url());
    return route.fulfill({ contentType: 'image/png', body: pixel });
  });
  const update = (id: string) => {
    const view = historyPage(35, 36, '35', id);
    view.turns[0]!.items[1]!.text = [
      '![CDL](https://images.example.test/cdl)',
      '[![BDL](https://images.example.test/bdl)](https://example.test/docs)',
      '![本地图](./one.png)',
      '[![第二张](./two.png)](https://example.test/docs)',
      `![同源](${new URL(page.url()).origin}/chart.png)`,
    ].join('\n\n');
    live.update(view);
  };
  const chips = page.locator('.conversation-content .image-disclosure');
  const checkExternal = async () => {
    for (const name of ['CDL', 'BDL']) {
      await expect(page.getByRole('img', { name, exact: true })).toHaveJSProperty(
        'naturalWidth',
        1,
      );
    }
  };
  update('history-one');
  await checkExternal();
  await expect(chips).toHaveText(['本地图', '第二张', '同源']);
  expect(reads).toEqual([]);
  await chips.first().click();
  const opened = page.getByRole('img', { name: '本地图', exact: true });
  await expect(opened).toHaveJSProperty('naturalWidth', 1);
  await selectHistory(page, 'history-two');
  update('history-two');
  await expect(chips).toHaveText(['本地图', '第二张', '同源']);
  await selectHistory(page, 'history-one');
  await checkExternal();
  await expect(chips).toHaveText(['第二张', '同源']);
  await expect(opened).toHaveJSProperty('naturalWidth', 1);
  expect(reads).toHaveLength(1);
});

test('prefetches one page at a time, preserves the visible turn and stops at the end', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockHistory(page);
  const requests: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/threads/*/history?*', async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor')!;
    requests.push(cursor);
    if (cursor === '24') await gate;
    const older = cursor === '24' ? historyPage(12, 24, '12') : historyPage(0, 12, null);
    if (cursor === '24') {
      older.turns[0]!.items[0]!.text += '\n' + '一条分页加载的长消息。\n'.repeat(60);
    }
    await route.fulfill({ json: older });
  });
  await page.screenshot({ path: testInfo.outputPath('initial-page.png') });
  await page.locator('.conversation-scroll').evaluate((box) => {
    box.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -1000 }));
    box.scrollTop = 0;
  });
  await expect(page.locator('.history-pagination')).toHaveAttribute('aria-busy', 'true');
  const anchor = page.locator('[data-turn-id="history-one-24"]');
  const before = await anchor.evaluate((element) => element.getBoundingClientRect().top);
  await page.screenshot({ path: testInfo.outputPath('loading-page.png') });
  expect(requests).toEqual(['24']);
  release();
  await expect(page.locator('.turn')).toHaveCount(24);
  await expect(page.getByRole('button', { name: '展开全部', exact: true })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect(
    Math.abs((await anchor.evaluate((element) => element.getBoundingClientRect().top)) - before),
  ).toBeLessThan(3);
  await page.locator('.conversation-scroll').evaluate((box) => {
    box.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -1000 }));
    box.scrollTop = 0;
  });
  await expect(page.locator('.turn')).toHaveCount(36);
  await expect(page.locator('.history-pagination')).toHaveCount(0);
  await page.locator('.conversation-scroll').evaluate((box) => {
    box.scrollTop = box.scrollHeight;
  });
  await page.locator('.conversation-scroll').evaluate((box) => {
    box.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -1000 }));
    box.scrollTop = 0;
  });
  expect(requests).toEqual(['24', '12']);
  await page.screenshot({ path: testInfo.outputPath('history-complete.png') });
});

test('retries a failed page and ignores a late response after switching sessions', async ({
  page,
}, testInfo) => {
  await mockHistory(page);
  let fail = true;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/threads/*/history?*', async (route) => {
    if (fail)
      return route.fulfill({
        status: 503,
        json: {
          error: { code: 'UNAVAILABLE', message: '历史消息暂时无法读取，已加载内容仍可阅读。' },
        },
      });
    await gate;
    await route.fulfill({ json: historyPage(12, 24, '12') }).catch(() => {});
  });
  await page.locator('.conversation-scroll').evaluate((box) => {
    box.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -1000 }));
    box.scrollTop = 0;
  });
  await expect(page.locator('.history-pagination span')).toHaveText('服务暂时不可用，请稍后重试。');
  await expect(page.getByRole('button', { name: '重试加载', exact: true })).toBeVisible();
  await expect(page.locator('.turn')).toHaveCount(12);
  await page.screenshot({ path: testInfo.outputPath('history-error.png') });
  fail = false;
  await page.getByRole('button', { name: '重试加载', exact: true }).click();
  await page.locator('[data-thread-id="history-two"]').click();
  await expect(page.locator('[data-turn-id="history-two-35"]')).toBeVisible();
  release();
  await expect(page.locator('.turn')).toHaveCount(12);
  await expect(page.locator('[data-turn-id^="history-one-"]')).toHaveCount(0);
});

test('reloads older turn and tool diffs from their source page without scanning history', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await mockHistory(page);
  const requests: string[] = [];
  await page.route('**/api/threads/*/history?*', (route) => {
    requests.push(new URL(route.request().url()).searchParams.get('cursor')!);
    const older = historyPage(12, 24, '12');
    const turn = older.turns.at(-1)!;
    const change = diffPreviewChanges('inline')[0]!;
    // The second read corrects the snapshot, proving the preview consults the server.
    const diff = change.diff.replace('"dark"', requests.length > 1 ? '"updated"' : '"dark"');
    turn.diff = diff;
    turn.items.push({
      id: 'historical-file-change',
      type: 'fileChange',
      status: 'completed',
      changes: [{ path: change.path, kind: 'update', diff }],
    });
    return route.fulfill({ json: older });
  });
  await page.locator('.conversation-scroll').evaluate((box) => {
    box.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -1000 }));
    box.scrollTop = 0;
  });
  await expect(page.locator('.turn')).toHaveCount(24);
  const turn = page.locator('[data-turn-id="history-one-23"]');
  const preview = page.getByRole('dialog', { name: '代码变更预览', exact: true });
  await turn.getByRole('button', { name: /本轮变更预览/ }).click();
  await expect(preview.locator('.diff-added .diff-inline-change').first()).toHaveText('updated');
  await page.screenshot({ path: join(tmpdir(), 'covro-diff-history-page.png') });
  await page.keyboard.press('Escape');
  await turn.locator('details.activity-group > summary').click();
  await turn.locator('details.activity > summary').click();
  await turn.getByRole('button', { name: /src\/preview.ts.*查看变更/ }).click();
  await expect(preview).toContainText('此工具的文件变更');
  await expect(preview.locator('.diff-added .diff-inline-change').first()).toHaveText('updated');
  expect(requests).toEqual(['24', '24', '24']);
});

async function expectCacheSaved(page: Page, minimum = 1) {
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open('covro-conversation-history');
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        if (!db.objectStoreNames.contains('metadata')) {
          db.close();
          return 0;
        }
        const count = await new Promise<number>((resolve) => {
          const req = db.transaction('metadata').objectStore('metadata').count();
          req.onsuccess = () => resolve(req.result);
        });
        db.close();
        return count;
      }),
    )
    .toBeGreaterThanOrEqual(minimum);
}

test('reopens and reloads from a cached page while reconciling server corrections', async ({
  page,
}, testInfo) => {
  await mockHistory(page);
  await expectCacheSaved(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let initialRequests = 0;
  await page.route('**/api/threads/history-one/snapshot', async (route) => {
    initialRequests++;
    await gate;
    const next = historyPage(24, 37, '24');
    next.turns[11]!.items[1]!.text = '另一台设备已更新这条回复。';
    await route.fulfill({ json: historySnapshot(next) });
  });
  const start = Date.now();
  await page.reload();
  await expect(page.locator('.history-cache-notice')).toContainText('显示本机缓存');
  await expect(page.locator('.turn')).toHaveCount(12);
  await expect(page.getByRole('button', { name: '发送任务', exact: true })).toBeDisabled();
  const cacheVisibleMs = Date.now() - start;
  await page.screenshot({ path: testInfo.outputPath('cached-syncing.png') });
  release();
  await expect(page.locator('.history-cache-notice')).toHaveCount(0);
  await expect(page.locator('.turn')).toHaveCount(13);
  await expect(page.getByText('另一台设备已更新这条回复。', { exact: true })).toBeVisible();
  expect(await page.locator('[data-turn-id="history-one-35"]').count()).toBe(1);
  expect(initialRequests).toBe(1);
  await recordMetrics(testInfo, 'cache-timing.json', {
    cacheVisibleMs,
    synchronizedMs: Date.now() - start,
    initialRequests,
  });
});

test('keeps cached reading available on network failure and drops it after access is revoked', async ({
  page,
}, testInfo) => {
  await mockHistory(page);
  await expectCacheSaved(page);
  await page.route('**/api/threads/history-one/snapshot', (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: 'UNAVAILABLE', message: '服务暂时不可达' } },
    }),
  );
  await page.reload();
  await expect(page.locator('.history-cache-notice')).toContainText('同步失败');
  await expect(page.locator('.turn')).toHaveCount(12);
  await page.screenshot({ path: testInfo.outputPath('cached-offline.png') });
  await page.route('**/api/threads/history-one/snapshot', (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: 'THREAD_NOT_FOUND', message: '会话已删除' } },
    }),
  );
  await page.getByRole('button', { name: '重新同步', exact: true }).click();
  await expect(page.locator('.history-cache-notice')).toHaveCount(0);
  await expect(page.locator('.turn')).toHaveCount(0);
});

test('treats corrupt cache as a miss and falls back when IndexedDB is unavailable', async ({
  page,
}) => {
  await mockHistory(page);
  await expectCacheSaved(page);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open('covro-conversation-history');
      req.onsuccess = () => resolve(req.result);
    });
    const tx = db.transaction('pages', 'readwrite');
    const cursor = tx.objectStore('pages').openCursor();
    cursor.onsuccess = () => {
      const entry = cursor.result;
      if (entry) {
        entry.update({ json: '{broken', digest: 'bad' });
        entry.continue();
      }
    };
    await new Promise<void>((resolve) => {
      tx.oncomplete = () => resolve();
    });
    db.close();
  });
  await page.reload();
  await expect(page.locator('.turn')).toHaveCount(12);
  await expect(page.locator('.history-cache-notice')).toHaveCount(0);
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw new Error('Storage disabled');
      },
    });
  });
  await page.reload();
  await expect(page.locator('.turn')).toHaveCount(12);
});

test('keeps a live response while an older page is loading and fits a mobile viewport', async ({
  page,
}, testInfo) => {
  const fixture = await mockHistory(page);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/api/threads/*/history?*', async (route) => {
    await gate;
    await route.fulfill({ json: historyPage(12, 24, '12') });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.conversation-scroll').evaluate((box) => {
    box.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -1000 }));
    box.scrollTop = 0;
  });
  await expect(page.locator('.history-pagination')).toHaveAttribute('aria-busy', 'true');
  const live = historyPage(24, 37, '24');
  live.status = 'running';
  live.turns.at(-1)!.status = 'running';
  live.turns.at(-1)!.items[1]!.text = '实时输出在历史加载期间持续更新。';
  fixture.update(live);
  await expect(page.locator('.turn')).toHaveCount(13);
  release();
  await expect(page.locator('.turn')).toHaveCount(25);
  await expect(page.getByText('实时输出在历史加载期间持续更新。', { exact: true })).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('history-mobile.png') });
});

test('records first-content latency and initial payload for full versus paged history', async ({
  page,
  context,
}, testInfo) => {
  const full = await mockHistory(page, true);
  const other = await context.newPage();
  await other.addInitScript(() => {
    localStorage.removeItem('codex-web.selected:fixture');
  });
  const paged = await mockHistory(other, false, false);
  await recordMetrics(testInfo, 'first-content-comparison.json', {
    fixture:
      '125 turns, production UI, HTTP/WS history routes controlled by Playwright; local rendering only',
    full: {
      visibleMs: full.visibleMs,
      requests: full.initialRequests,
      turns: 125,
      bytes: Buffer.byteLength(JSON.stringify(historyPage(0, 125, null))),
    },
    paged: {
      visibleMs: paged.visibleMs,
      requests: paged.initialRequests,
      turns: 12,
      bytes: Buffer.byteLength(JSON.stringify(historyPage(24, 36, '24'))),
    },
  });
});

test('reads further cached history without network requests after failure, then reconciles all opened pages', async ({
  page,
}, testInfo) => {
  await mockHistory(page);
  let unavailable = false;
  const requests: string[] = [];
  await page.route('**/api/threads/*/history?*', (route) => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor')!;
    requests.push(cursor);
    return unavailable
      ? route.fulfill({
          status: 503,
          json: { error: { code: 'UNAVAILABLE', message: '历史同步暂时不可用' } },
        })
      : route.fulfill({
          json: cursor === '24' ? historyPage(12, 24, '12') : historyPage(0, 12, null),
        });
  });
  const toTop = () =>
    page.locator('.conversation-scroll').evaluate((box) => {
      box.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -1000 }));
      box.scrollTop = 0;
    });
  await toTop();
  await expect(page.locator('.turn')).toHaveCount(24);
  await toTop();
  await expect(page.locator('.turn')).toHaveCount(36);
  await expectCacheSaved(page, 3);
  unavailable = true;
  await page.route('**/api/threads/history-one/snapshot', (route) =>
    unavailable
      ? route.fulfill({
          status: 503,
          json: { error: { code: 'UNAVAILABLE', message: '服务暂时不可达' } },
        })
      : route.fulfill({ json: historySnapshot(historyPage(24, 36, '24')) }),
  );
  await page.reload();
  await expect(page.locator('.history-cache-notice')).toContainText('同步失败');
  await toTop();
  await expect(page.getByRole('button', { name: '继续读取本机历史', exact: true })).toBeVisible();
  await expect(page.locator('.turn')).toHaveCount(24);
  await toTop();
  await page.screenshot({ path: testInfo.outputPath('cached-history-offline.png') });
  const before = requests.length;
  await page.getByRole('button', { name: '继续读取本机历史', exact: true }).click();
  await expect(page.locator('.turn')).toHaveCount(36);
  expect(requests.length).toBe(before);
  unavailable = false;
  await page.getByRole('button', { name: '重新同步', exact: true }).click();
  await expect(page.locator('.history-cache-notice')).toHaveCount(0);
  await expect(page.locator('.turn')).toHaveCount(36);
  expect(requests.slice(before)).toEqual(['24', '12']);
});

test('Agent headers keep peer identity and delivery visible with a long opening prompt', async ({
  page,
}, info) => {
  const stream = await mockHistory(page);
  const peer = '71f2a216-9b86-4519-bf2d-25c80b35f8fa';
  const title = '\n  核对下一版发布说明  \n' + '检查变更范围、升级路径与移动端布局。'.repeat(18);
  await page.route('**/api/threads/' + peer + '/metadata', (route) =>
    route.fulfill({ json: { id: peer, title } }),
  );
  await page.route('**/api/threads/peer-out/metadata', (route) =>
    route.fulfill({ json: { id: 'peer-out', title: '/workspace/' + 'release'.repeat(55) } }),
  );
  const view = historyPage(24, 36, '24');
  const cards = view.turns.at(-1)!;
  cards.items = (['incoming', 'outgoing'] as const).map((direction) => ({
    id: direction,
    type: 'userMessage',
    text: direction === 'incoming' ? '检查完毕，桌面和手机均已通过。' : '谢谢，请保留回归截图。',
    sessionMessage: {
      direction,
      kind: 'agent',
      status: 'delivered',
      sourceThreadId: direction === 'incoming' ? peer : view.id,
      targetThreadId: direction === 'incoming' ? view.id : 'peer-out',
    },
  }));
  cards.items.splice(
    1,
    0,
    { id: 'tool', type: 'commandExecution', command: 'node --test', status: 'completed' },
    { id: 'reply', type: 'agentMessage', text: '桌面和手机均可继续编辑。' },
  );
  const older = historyPage(12, 24, null);
  older.turns[0]!.items = cards.items.map((item) => ({ ...item, id: 'old-' + item.id }));
  await page.route('**/api/threads/*/history?*', (route) => route.fulfill({ json: older }));
  stream.update(view);
  const incoming = page.locator('.session-message[data-direction=incoming]').last();
  const outgoing = page.locator('.session-message[data-direction=outgoing]').last();
  await expect(incoming).toContainText('核对下一版发布说明');
  await expect(outgoing).toContainText('/workspace/');
  await expect(incoming).toBeHidden();
  const counts = page.locator('.activity-group-messages');
  await expect(counts).toHaveText(['Agent 消息 · 收到 1', 'Agent 消息 · 发出 1']);
  await expect(page.locator('.activity-group > summary').first()).toHaveAccessibleName(
    /Agent 消息 · 收到 1/,
  );
  for (const group of await page.locator('.activity-group:has(.session-message)').all())
    await group.locator(':scope > summary').click();
  await expect(incoming.locator('.lucide-move-down-left')).toBeVisible();
  await expect(outgoing.locator('.lucide-move-up-right')).toBeVisible();
  await expect(
    page.locator(
      '.activity-group:has(.session-message) + .assistant-message + .activity-group:has(.session-message)',
    ),
  ).toHaveCount(1);
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await incoming.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('agent-' + width + '.png') });
    await expect(incoming).toHaveAccessibleName(/核对下一版发布说明$/);
    await expect(incoming).not.toContainText('检查变更范围');
    await expect(incoming).not.toContainText(peer);
    await expect(incoming).toContainText('桌面和手机均已通过');
    await expect(outgoing.locator('.session-message-status')).toHaveText('已送达');
    await expect(outgoing).not.toContainText('请保留回归截图');
    const [left, right] = await page.locator('.session-message summary').evaluateAll((headers) =>
      headers.map((header) => ({
        x: header.getBoundingClientRect().left,
        height: header.clientHeight,
        overflow: header.scrollWidth - header.clientWidth,
      })),
    );
    expect(right!.x).toBeCloseTo(left!.x, 0);
    for (const row of [left!, right!]) {
      expect(row.height).toBeLessThanOrEqual(width === 1280 ? 40 : 48);
      expect(row.overflow).toBe(0);
    }
  }
  const toggle = incoming.locator('summary');
  await expect(toggle).toHaveAccessibleName(/展开 来自其他 Agent · 核对下一版发布说明/);
  await expect(outgoing.locator('summary')).toHaveAccessibleName(/发给其他 Agent/);
  await toggle.press('Enter');
  await expect(incoming.locator('code')).toHaveText(peer);
  await expect(incoming.locator('.session-message-status')).toBeVisible();
  await toggle.press('Space');
  await expect(toggle).toBeFocused();
  await expect(incoming.locator('code')).toHaveCount(0);
  await page.locator('.conversation-scroll').evaluate((e) => {
    e.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: -800 }));
    e.scrollTop = 0;
  });
  await expect(page.locator('.session-message[data-direction=incoming]')).toHaveCount(2);
  await expect(counts).toHaveText([
    'Agent 消息 · 收到 1',
    'Agent 消息 · 发出 1',
    'Agent 消息 · 收到 1',
    'Agent 消息 · 发出 1',
  ]);
  await expect(page.locator('.session-message').first()).toBeHidden();
  await page.locator('.activity-group:has(.session-message) > summary').first().click();
  await expect(page.locator('.session-message').first()).toHaveAccessibleName(
    /核对下一版发布说明$/,
  );
  await expect(page.locator('.session-message details[open]')).toHaveCount(0);
  await expect(page.locator('.session-message')).toHaveCount(4);
});

test('Agent details preserve the original text, focus and reading position across delivery updates', async ({
  page,
}) => {
  const stream = await mockHistory(page);
  const view = historyPage(24, 36, null);
  const turn = view.turns[7]!;
  const text = '  测试记录\n\n  ' + '/workspace/' + 'long-path/'.repeat(380) + '  \n';
  const message: ItemView = {
    id: 'first',
    type: 'userMessage',
    text,
    sessionMessage: {
      direction: 'outgoing',
      kind: 'agent',
      status: 'pending',
      sourceThreadId: view.id,
      targetThreadId: 'test-peer-123abc',
    },
  };
  turn.items = [message];
  await page.route('**/api/threads/history-one/snapshot', (route) =>
    route.fulfill({ json: historySnapshot(view) }),
  );
  stream.update(view);
  const cards = page.locator('.session-message');
  const first = cards.first();
  const header = first.locator('summary');
  await expect(header).toContainText('123abc');
  const counts = page.locator('.activity-group-messages');
  await expect(counts).toHaveCount(0);
  await expect(first.locator('.user-text')).toHaveCount(0);
  await page.locator('.activity-group:has(.session-message) > summary').first().click();
  await header.scrollIntoViewIfNeeded();
  await header.press('Enter');
  const body = first.locator('.user-text');
  expect(await body.textContent()).toBe(text);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (value: string) => Reflect.set(window, 'copied', value) },
    });
  });
  await first.getByRole('button', { name: '复制原文' }).click();
  await expect(first.getByRole('status')).toHaveText('已复制');
  expect(await page.evaluate(() => Reflect.get(window, 'copied'))).toBe(text);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined });
  });
  await first.getByRole('button').click();
  await expect(first.getByRole('status')).toContainText('复制失败');
  expect(
    await body.evaluate((element) => {
      window.getSelection()!.selectAllChildren(element);
      // Chromium omits a trailing newline when serializing the rendered selection.
      return window.getSelection()!.getRangeAt(0).toString();
    }),
  ).toBe(text);
  await header.focus();
  const scroll = page.locator('.conversation-scroll');
  await scroll.evaluate(
    (box) =>
      new Promise<void>((resolve) => {
        box.addEventListener('scroll', () => resolve(), { once: true });
        box.scrollTop += 650;
      }),
  );
  await expect(header).toBeInViewport();
  const position = await body.evaluate((element) => element.getBoundingClientRect().top);
  message.sessionMessage!.status = 'queued';
  view.turns.at(-1)!.items.push({
    id: 'second',
    type: 'userMessage',
    text: '新的投递',
    sessionMessage: {
      kind: 'agent',
      direction: 'incoming',
      status: 'delivered',
      sourceThreadId: 'other-peer',
      targetThreadId: view.id,
    },
  });
  stream.update(view);
  await expect(cards).toHaveCount(2);
  await expect(header).toContainText('已排队');
  await expect(counts).toHaveText(['Agent 消息 · 收到 1']);
  await expect(header).toBeFocused();
  await expect(body).toBeVisible();
  expect(
    Math.abs((await body.evaluate((e) => e.getBoundingClientRect().top)) - position),
  ).toBeLessThan(2);
  await header.press('Space');
  await expect(body).toHaveCount(0);
  await expect(header).toBeInViewport();
  await expect(header).toBeFocused();
  message.sessionMessage!.status = 'unknown';
  stream.update(view);
  await expect(header).toContainText('投递结果待核对');
  await expect(cards.locator('details[open]')).toHaveCount(0);
  await page.reload();
  await expect(cards).toHaveCount(2);
  await expect(header).toContainText('投递结果待核对');
  await expect(cards.locator('details[open]')).toHaveCount(0);
  await expect(counts).toHaveText(['Agent 消息 · 收到 1']);
  message.sessionMessage!.status = 'delivered';
  stream.update(view);
  await expect(counts).toHaveText(['Agent 消息 · 发出 1', 'Agent 消息 · 收到 1']);
  await page.reload();
  await expect(cards).toHaveCount(2);
  await expect(header).toContainText('已送达');
  await expect(counts).toHaveText(['Agent 消息 · 发出 1', 'Agent 消息 · 收到 1']);
  await expect(cards.locator('details[open]')).toHaveCount(0);
});

test.describe('Agent delivery on narrow touch screens', () => {
  test.use({ hasTouch: true });

  test('Agent direction, peer and exceptions remain distinct in all four locales', async ({
    page,
  }) => {
    const stream = await mockHistory(page);
    const view = historyPage(24, 36, null);
    const sameName = ['peer-123abc', 'peer-456def'];
    for (const id of sameName) {
      await page.route('**/api/threads/' + id + '/metadata', (route) =>
        route.fulfill({ json: { id, title: '测试验收' } }),
      );
    }
    const turn = view.turns.at(-1)!;
    turn.items = (['pending', 'queued', 'delivered', 'failed', 'unknown'] as const).flatMap(
      (status) =>
        (['incoming', 'outgoing'] as const).map((direction) => ({
          id: direction + status,
          type: 'userMessage',
          text: '/workspace/' + 'release'.repeat(350),
          sessionMessage: {
            direction,
            status,
            kind: 'agent' as const,
            sourceThreadId: direction === 'incoming' ? sameName[0]! : view.id,
            targetThreadId: direction === 'outgoing' ? sameName[1]! : view.id,
          },
        })),
    );
    stream.update(view);
    await page.setViewportSize({ width: 320, height: 900 });
    const cards = page.locator('.session-message');
    await expect(cards).toHaveCount(10);
    const summary = page.locator('.activity-group:has(.session-message) > summary').first();
    await expect(summary).toHaveAccessibleName(/Agent 消息 · 发出 1 · 收到 1/);
    await summary.tap();
    await expect(cards.locator('strong')).toHaveText(Array(10).fill('测试验收'));
    for (const [locale, expected] of [
      ['en', 'Agent messages · 1 sent · 1 received'],
      ['ja', 'エージェント間のメッセージ · 送信 1 件 · 受信 1 件'],
      ['ko', '에이전트 메시지 · 보냄 1건 · 받음 1건'],
      ['zh-Hans', 'Agent 消息 · 发出 1 · 收到 1'],
    ] as const) {
      await page.evaluate(
        (newValue) => dispatchEvent(new StorageEvent('storage', { key: 'covro.locale', newValue })),
        locale,
      );
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      const messages = summary.locator('.activity-group-messages');
      await expect(messages).toHaveText(expected);
      expect(await summary.evaluate((row) => row.scrollWidth <= row.clientWidth)).toBe(true);
      for (const colorScheme of ['dark', 'light'] as const) {
        await page.emulateMedia({ colorScheme });
        await expect(page.locator('html')).toHaveAttribute('data-theme', colorScheme);
        await expect(cards.locator('.session-message-status:visible')).toHaveCount(9);
        await expect(cards.locator('.session-message-status svg:visible')).toHaveCount(4);
        expect(
          await cards.locator('summary').evaluateAll((headers) =>
            headers.every((header) => {
              const title = header.querySelector('strong')!;
              return (
                header.clientHeight <= 48 &&
                header.scrollWidth <= header.clientWidth &&
                title.scrollWidth <= title.clientWidth
              );
            }),
          ),
        ).toBe(true);
      }
    }
    for (const [i, id] of sameName.entries()) {
      const card = cards.nth(8 + i);
      await card.locator('summary').tap();
      await expect(card.locator('code')).toHaveText(id);
      expect(await card.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
      await card.locator('summary').tap();
      await expect(card.locator('code')).toHaveCount(0);
    }
  });
});

test('keeps tall tables readable during fast scrolling in both directions without paging', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1024, height: 810 });
  const live = await mockHistory(page);
  const view = historyPage(0, 1, null);
  view.turns[0]!.items[1]!.text = [
    '| 部件 | 设计方法 | 命令 |',
    '| --- | --- | --- |',
    ...Array.from(
      { length: 350 },
      (_, i) => '| 外壳 ' + (i + 1) + ' | 先观察整体轮廓，再检查边缘过渡 | Fillet、Chamfer |',
    ),
  ].join('\n');
  live.update(view);
  const table = page.locator('.markdown-table-scroll');
  await expect(table.locator('tbody tr')).toHaveCount(350);
  const frames = await page.locator('.conversation-scroll').evaluate(async (box) => {
    const rect = box.getBoundingClientRect();
    const samples = [];
    for (const fraction of [0.12, 0.85, 0.2, 0.7, 0.32, 0.9, 0.45]) {
      box.scrollTop = (box.scrollHeight - box.clientHeight) * fraction;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      samples.push(
        [0.25, 0.5, 0.9].map(
          (y) =>
            !!document
              .elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height * y)
              ?.closest('tr'),
        ),
      );
    }
    return samples;
  });
  expect(frames.flat().every(Boolean)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('table-fast-scroll.png') });
  await expect(table).toHaveCSS('mask-image', 'none');
});

test('switching back keeps verified pages and every turn received off screen', async ({
  page,
}, testInfo) => {
  const live = await mockHistory(page);
  const reads: string[] = [];
  await page.route('**/api/threads/*/history?*', (route) => {
    reads.push(new URL(route.request().url()).searchParams.get('cursor')!);
    return route.fulfill({ json: historyPage(12, 24, null) });
  });
  await page.locator('.history-pagination button').click();
  await expect(page.locator('.turn')).toHaveCount(24);
  await page.locator('[data-turn-id="history-one-16"]').scrollIntoViewIfNeeded();
  await expect(page.locator('.back-to-bottom')).toBeVisible();
  await page.locator('[data-thread-id="history-two"]').click();
  await expect(page.locator('[data-turn-id="history-two-35"]')).toBeVisible();
  for (let i = 1; i <= 14; i++) live.update(historyPage(24 + i, 36 + i, String(24 + i)));
  await page.locator('[data-thread-id="history-one"]').click();
  await expect(page.locator('[data-turn-id="history-one-49"]')).toHaveCount(1);
  await page.screenshot({ path: testInfo.outputPath('history-return.png') });
  await expect(page.locator('[data-turn-id="history-one-16"]')).toBeInViewport();
  await expect(page.locator('.turn')).toHaveCount(38);
  expect(reads).toEqual(['24']);
  await page.locator('.back-to-bottom').click();
  await expect(page.locator('[data-turn-id="history-one-49"]')).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('history-latest.png') });
});

for (const width of [390, 1280]) {
  test(`shows only observed subagent outcomes within expanded work at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    const stream = await mockHistory(page);
    const view = historyPage(35, 36, null);
    const turn = view.turns[0]!;
    const event = (id: string, kind: string, agentPath: string, time: number): ItemView => ({
      id,
      type: 'subAgentActivity',
      details: {
        id,
        type: 'subAgentActivity',
        agentThreadId: agentPath,
        agentPath,
        kind,
        ...(kind === 'started' ? { startedAtMs: time } : { completedAtMs: time }),
      },
    });
    turn.items = [
      { type: 'userMessage', id: 'request', text: '检查构建和测试结果。' },
      event('start', 'started', '构建', 1000),
      { type: 'agentMessage', id: 'reply', text: '已启动构建，正在检查测试结果。' },
      event('end', 'completed', '构建', 4000),
      event('started-only', 'started', '文档', 4300),
      {
        type: 'collabAgentToolCall',
        id: 'wait',
        status: 'completed',
        details: {
          id: 'wait',
          type: 'collabAgentToolCall',
          senderThreadId: view.id,
          receiverThreadIds: ['测试'],
          status: 'completed',
          tool: 'wait',
          agentsStates: { 测试: { status: 'errored', message: '缺少测试文件。' } },
        },
      },
      { type: 'agentMessage', id: 'final', text: '构建完成，测试需要补齐文件。' },
    ];
    // Replay the same compact form sent by the gateway, not a full tool payload.
    stream.update({ ...view, turns: [readingTurn(turn)] });
    await expect(page.getByText('构建完成，测试需要补齐文件。')).toBeVisible();
    const groups = page.locator('.activity-group');
    const rows = page.locator('.native-agent-rows li');
    await expect(rows).toHaveCount(3);
    await expect(groups.last().locator(':scope > summary')).not.toContainText('失败');
    await expect(rows.first()).toBeHidden();
    await expect(groups.first().locator('.native-agent-rows')).toHaveCount(0);
    await groups.last().locator(':scope > summary').click();
    await expect(rows.first()).toBeVisible();
    expect(
      await rows.evaluateAll((nodes) => nodes.every((n) => n.scrollWidth <= n.clientWidth)),
    ).toBe(true);
    await expect(rows.first()).toContainText('已完成');
    await expect(rows.first()).toContainText('3');
    await expect(rows.nth(1)).toContainText('已启动');
    await expect(rows.last()).toContainText('失败');
    await expect(rows.last()).toContainText('缺少测试文件。');
    await expect(page.locator('.native-agent-rows a')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('expanded.png'), animations: 'disabled' });
    await groups.last().locator(':scope > summary').click();
    await expect(rows.last()).toBeHidden();
    await page.screenshot({ path: info.outputPath('collapsed.png'), animations: 'disabled' });
    // A corrected snapshot with no native evidence must remove stale rows.
    stream.update({
      ...view,
      turns: [
        readingTurn({
          ...turn,
          items: turn.items.map((item) => ({ ...item, details: undefined })),
        }),
      ],
    });
    await expect(rows).toHaveCount(0);
  });
}

test('keeps collaboration and failed attempts inside one disclosure, with the conclusion outside', async ({
  page,
}) => {
  const stream = await mockHistory(page);
  const view = historyPage(24, 36, null);
  const turn = view.turns.at(-1)!;
  turn.items = [
    {
      id: 'out',
      type: 'userMessage',
      text: 'Check the phone layout',
      sessionMessage: {
        direction: 'outgoing',
        kind: 'agent',
        status: 'delivered',
        sourceThreadId: view.id,
        targetThreadId: 'history-two',
      },
    },
    ...Array.from({ length: 40 }, (_, i) => ({
      id: 'activity-' + i,
      type: 'commandExecution',
      command: 'pnpm check',
      status: 'failed',
      error: '设备未连接',
    })),
    { id: 'comment', type: 'agentMessage', text: '先连接设备，再继续检查。' },
  ];
  stream.update(view);
  const group = page.locator('.activity-group:has(.session-message)');
  await expect(group).toHaveCount(1);
  await expect(group.locator(':scope > summary')).toContainText('41 项活动');
  await expect(group.locator(':scope > summary')).not.toContainText(/失败|等待回答|设备未连接/);
  await expect(page.locator('.session-message')).toBeHidden();
  await expect(page.getByText('先连接设备，再继续检查。')).toBeVisible();
  await group.locator(':scope > summary').click();
  const card = page.locator('.session-message');
  const link = card.getByRole('link');
  await expect(card.locator('summary')).toContainText('已送达');
  await expect(card).not.toContainText('已完成');
  await expect(link).toHaveAccessibleName(/长会话/);
  await expect(group.locator('.activity-failed').first()).toBeVisible();
  await expect(card.locator('details[open]')).toHaveCount(0);
  await link.press('Enter');
  await expect(page.locator('[data-thread-id="history-two"]')).toHaveAttribute(
    'aria-current',
    'page',
  );
});
