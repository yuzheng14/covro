import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { controlRuntime, testOrigin, trackOperationPosts } from './helpers';

const headers = { Origin: testOrigin };
const prompt = '恢复原会话 [title-fail]';
const destination = (threadId: string) =>
  '/#notification=' + encodeURIComponent(JSON.stringify({ projectId: 'fixture', threadId }));

test.beforeEach(async ({ request }) => {
  const { codexEpoch, codexVersion, verifiedVersion } = await controlRuntime(request, {
    reset: true,
  });
  const response = await request.post('/api/system/compatibility/confirm', {
    headers,
    data: {
      clientOperationId: crypto.randomUUID(),
      codexEpoch,
      codexVersion,
      verifiedVersion,
      confirm: true,
    },
  });
  expect(response.ok()).toBe(true);
});

async function savedThread(request: APIRequestContext, text = prompt): Promise<string> {
  const created = await request.post('/api/projects/fixture/threads', {
    headers,
    data: { clientOperationId: crypto.randomUUID() },
  });
  const {
    result: { threadId },
  } = await created.json();
  const sent = await request.post('/api/threads/' + threadId + '/turns', {
    headers,
    data: { clientOperationId: crypto.randomUUID(), text },
  });
  expect(sent.ok()).toBe(true);
  await expect
    .poll(async () => {
      const response = await request.get('/api/threads/' + threadId);
      return (await response.json()).turns.at(-1)?.status;
    })
    .toBe('completed');
  return threadId;
}

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((release) => {
    resolve = release;
  });
  return { promise, resolve };
}

function trackRecovery(page: Page) {
  const posts = trackOperationPosts(page);
  const documents: string[] = [];
  page.on('request', (request) => {
    if (request.isNavigationRequest()) documents.push(request.url());
  });
  return () => {
    expect(documents).toHaveLength(1);
    expect(posts).toEqual([]);
  };
}

test('bounds initial HTTP loading and coalesces retries without losing the notification target', async ({
  page,
  request,
}) => {
  const id = await savedThread(request);
  const check = trackRecovery(page);
  const old = gate();
  const retry = gate();
  let reads = 0;
  await page.route('**/api/projects', async (route) => {
    if (++reads === 1) {
      await old.promise;
      return route.fulfill({ json: { data: [] } });
    }
    await retry.promise;
    await route.continue();
  });
  await page.goto(destination(id));
  const loading = page.locator('.workspace-loading');
  try {
    await expect(loading).toContainText('加载超时', { timeout: 15_000 });
    await loading.getByRole('button', { name: '重试加载' }).evaluate((button) => {
      for (let i = 0; i < 3; i++) (button as HTMLButtonElement).click();
    });
    await expect(loading).toContainText('正在读取项目');
    await expect.poll(() => reads).toBe(2);
    retry.resolve();
    await expect(page.locator('.user-message')).toContainText(prompt);
    old.resolve();
    await expect(page.locator('.breadcrumb')).toContainText('测试项目');
    await expect(page.locator('.error-banner')).toHaveCount(0);
    expect(reads).toBe(2);
    check();
  } finally {
    old.resolve();
    retry.resolve();
  }
});

test('manual reconnect replaces a hung handshake and joins repeated online and focus events', async ({
  page,
  request,
}) => {
  const id = await savedThread(request);
  const check = trackRecovery(page);
  let sockets = 0;
  const first = gate();
  const replacement = gate();
  await page.routeWebSocket('**/ws?overview=1', async (socket) => {
    if (++sockets === 1) return first.promise;
    await replacement.promise;
    socket.connectToServer();
  });
  try {
    await page.goto(destination(id));
    await expect(page.locator('.history-opening')).toBeVisible();
    await page.locator('.connection-banner button').click();
    await expect(page.locator('.connection-banner')).toContainText('正在重试');
    await page.evaluate(() => {
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('focus'));
    });
    await expect.poll(() => sockets).toBe(2);
    replacement.resolve();
    await expect(page.locator('.user-message')).toContainText(prompt);
    first.resolve();
    await expect(page.locator('.connection-badge')).toHaveText('实时连接正常');
    expect(sockets).toBe(2);
    check();
  } finally {
    first.resolve();
    replacement.resolve();
  }
});

test('a deep link remains retryable offline and after a silent subscription', async ({
  page,
  request,
  context,
}) => {
  const id = await savedThread(request);
  const check = trackRecovery(page);
  let sockets = 0;
  let attempts = 0;
  await page.routeWebSocket('**/ws?overview=1', (socket) => {
    sockets++;
    const server = socket.connectToServer();
    socket.onMessage((data) => {
      const msg = JSON.parse(data.toString());
      if (msg.type === 'subscribe' && msg.threadId === id) {
        attempts++;
        if (attempts === 1) {
          socket.send(
            JSON.stringify({
              type: 'error',
              threadId: id,
              subscriptionId: msg.subscriptionId,
              status: 503,
              error: { code: 'UNAVAILABLE', message: 'temporarily unavailable' },
            }),
          );
          return;
        }
        if (attempts === 2) return;
      }
      server.send(data);
    });
  });
  await page.goto(destination(id));
  const opening = page.locator('.history-opening');
  const retry = opening.getByRole('button', { name: '重试读取' });
  await expect(retry).toBeVisible();
  await context.setOffline(true);
  await expect(page.locator('.connection-banner')).toContainText('当前离线');
  await expect(opening).toHaveAttribute('role', 'status');
  await expect(retry).toHaveCount(0);
  const reconnect = page.locator('.connection-banner button');
  await reconnect.click();
  await expect(reconnect).toBeEnabled();
  expect(sockets).toBe(1);
  await context.setOffline(false);
  await expect.poll(() => attempts).toBe(2);
  await expect(opening).toContainText('加载超时', { timeout: 15_000 });
  await retry.click();
  await expect(page.locator('.user-message')).toContainText(prompt);
  expect(sockets).toBe(3);
  await expect(page.locator('.connection-banner, .error-banner')).toHaveCount(0);
  check();
});

test('rechecks remembered metadata before subscribing and keeps the draft and reading position across reconnect', async ({
  page,
  request,
  context,
}) => {
  const id = await savedThread(request, prompt + '\n' + '检查草稿与滚动位置。'.repeat(550));
  const check = trackRecovery(page);
  await page.addInitScript((threadId) => {
    localStorage.setItem('codex-web.project', 'fixture');
    localStorage.setItem('codex-web.selected:fixture', threadId);
  }, id);
  let metadata = 0;
  let snapshots = 0;
  let subscribed = 0;
  page.on('websocket', (ws) =>
    ws.on('framereceived', ({ payload }) => {
      const msg = JSON.parse(payload.toString());
      if (msg.type === 'subscribed' && msg.threadId === id) subscribed++;
    }),
  );
  await page.route('**/api/threads/*/metadata', (route) =>
    ++metadata === 1 ? route.abort('connectionreset') : route.continue(),
  );
  page.on('request', (request) => {
    if (request.url().endsWith('/snapshot')) snapshots++;
  });
  await page.goto('/');
  await page.locator('.history-opening button').click();
  await expect(page.locator('.user-message')).toContainText(prompt);
  expect(metadata).toBe(2);
  const input = page.locator('.composer-box textarea');
  await input.fill('暂存草稿，不要发送');
  const box = page.locator('.conversation-scroll');
  await box.locator('.user-message-toggle').click();
  await expect
    .poll(() => box.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeGreaterThan(600);
  await box.evaluate((el) => {
    el.dispatchEvent(new WheelEvent('wheel', { deltaY: -1000, bubbles: true }));
    el.scrollTop = 260;
  });
  await expect.poll(() => box.evaluate((el) => el.scrollTop)).toBe(260);
  await context.setOffline(true);
  await expect(page.locator('.connection-banner')).toContainText('当前离线');
  await page.locator('.connection-banner button').click();
  await context.setOffline(false);
  await expect(page.locator('.connection-badge')).toHaveText('实时连接正常');
  await expect.poll(() => subscribed).toBe(2);
  await expect(input).toHaveValue('暂存草稿，不要发送');
  await expect.poll(() => box.evaluate((el) => el.scrollTop)).toBe(260);
  expect(snapshots).toBe(1);
  check();
});

test('reconnect retires pending sidebar and snapshot reads before accepting fresh data', async ({
  page,
  request,
  context,
}) => {
  const id = await savedThread(request);
  const check = trackRecovery(page);
  const release = gate();
  let lists = 0;
  let snapshots = 0;
  const retired: Promise<void>[] = [];
  for (const path of ['/api/projects/fixture/threads', '/api/threads/' + id + '/snapshot']) {
    await page.route('**' + path, async (route) => {
      const count = path.endsWith('/snapshot') ? ++snapshots : ++lists;
      if (count > 1) return route.continue();
      const late = release.promise.then(() =>
        route.fulfill({
          status: 401,
          json: { error: { code: 'AUTH_REQUIRED', message: 'retired' } },
        }),
      );
      retired.push(late);
      await late;
    });
  }
  try {
    await page.goto(destination(id));
    await expect.poll(() => retired.length).toBe(2);
    await context.setOffline(true);
    await expect(page.locator('.connection-banner')).toContainText('当前离线');
    await context.setOffline(false);
    await expect(page.locator('.user-message')).toContainText(prompt);
    await expect(page.locator('[data-thread-id="' + id + '"]').first()).toBeVisible();
    release.resolve();
    await Promise.all(retired);
    await expect(page.locator('.connection-badge')).toHaveText('实时连接正常');
    await expect(page.locator('.error-banner')).toHaveCount(0);
    expect([lists, snapshots]).toEqual([2, 2]);
    check();
  } finally {
    release.resolve();
  }
});

test('a login challenge stops reconnects, fallback reads and focus retries', async ({
  page,
  context,
}) => {
  let sockets = 0;
  let projects = 0;
  await page.routeWebSocket('**/ws?overview=1', (socket) => {
    sockets++;
    socket.connectToServer();
  });
  await page.route('**/api/projects', (route) => {
    projects++;
    return route.fulfill({
      status: 401,
      json: { error: { code: 'AUTH_REQUIRED', message: 'expired' } },
    });
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: '重新打开登录入口' })).toBeVisible();
  await context.setOffline(true);
  await context.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.workspace-loading button, .connection-banner')).toHaveCount(0);
  expect(projects).toBe(1);
  expect(sockets).toBe(1);
});
