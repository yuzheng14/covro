/** Capture the real app with explicit sample history. No account or model requests. */
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, expect, type Browser } from '@playwright/test';
import { CODEX_COMPATIBILITY } from '../src/codex/compatibility.js';
import { CodexAdapter } from '../src/codex/adapter.js';
import type { Thread } from '../src/codex/generated/v2/Thread.js';
import { parseConfig } from '../src/server/config.js';
import { startGateway } from '../src/server/main.js';

const assets = resolve(process.env.COVRO_SCREENSHOTS ?? 'docs/assets');
const model = 'gpt-6.3-astra';
const now = Math.floor(Date.now() / 1000);
function conversation(
  cwd: string,
  name: string,
  position: number,
  prompt = name,
  response = name,
): Thread {
  const completedAt = now - (position + 1) * 60;
  const id = randomUUID();
  return {
    id,
    sessionId: id,
    forkedFromId: null,
    parentThreadId: null,
    preview: prompt,
    ephemeral: false,
    section: null,
    sectionEnteredAt: null,
    projectId: null,
    historyMode: 'legacy',
    modelProvider: 'openai',
    model,
    reasoningEffort: 'medium',
    createdAt: completedAt - 540,
    updatedAt: completedAt,
    recencyAt: null,
    status: { type: 'idle' },
    path: null,
    cwd,
    cliVersion: CODEX_COMPATIBILITY.recommended,
    originator: 'codex_web_ui',
    source: 'vscode',
    threadSource: null,
    agentNickname: null,
    agentRole: null,
    gitInfo: null,
    name,
    turns: [
      {
        id: randomUUID(),
        clientTurnId: null,
        rootTurnId: null,
        itemsView: 'full',
        status: 'completed',
        error: null,
        startedAt: completedAt - 8,
        completedAt,
        durationMs: 8000,
        items: [
          {
            id: randomUUID(),
            type: 'userMessage',
            clientId: null,
            content: [{ type: 'text', text: prompt, text_elements: [] }],
          },
          {
            id: randomUUID(),
            type: 'agentMessage',
            moderation: null,
            fileEnvironment: null,
            phase: 'final_answer',
            memoryCitation: null,
            delivery: null,
            questions: null,
            text: response,
          },
        ],
      },
    ],
  };
}

const example = [
  '```ts',
  'await orders.upsert({',
  '  where: { checkoutId },',
  '  create: { checkoutId, items },',
  '  update: {},',
  '})',
  '```',
].join('\n');

const samples = {
  en: {
    projects: [
      {
        id: 'storefront',
        name: 'Storefront',
        sessions: [
          'Duplicate orders',
          'Mobile cart layout',
          'Guest checkout',
          'Order confirmation email',
        ],
      },
      {
        id: 'orbit',
        name: 'Orbit API',
        sessions: ['Retry failed webhooks', 'Invoice exports', 'Cache product images'],
      },
      { id: 'design', name: 'Design system', sessions: ['Button states', 'Dark mode colors'] },
    ],
    prompt: 'Why does a double-click place two orders? Show me a fix and a test plan.',
    response: `## Both requests create an order

The second click reaches the server before the first request finishes. Neither request sees an existing order.

Make \`checkoutId\` unique and let the database handle both requests in one atomic operation.

${example}

A retry now returns the original order. A new checkout still creates its own order.

[Open the test plan](docs/checkout.md)`,
    plan: `# Checkout test plan

Each checkout should create exactly one order, even if the browser retries.

\`\`\`mermaid
flowchart LR
  A[First click] --> C{Same ID}
  B[Retry] --> C
  C --> D[One order]
\`\`\`

## Cases to cover

| Action | Expected result |
| --- | --- |
| Click twice quickly | Both responses contain the same order ID |
| Retry after a timeout | The original order is returned |
| Start a new checkout | A new order is created |

## Run the tests

\`\`\`sh
pnpm test checkout
\`\`\`
`,
  },
  'zh-CN': {
    projects: [
      {
        id: 'storefront',
        name: '在线商城',
        sessions: ['排查重复下单', '调整手机购物车布局', '游客结算流程', '订单确认邮件'],
      },
      {
        id: 'orbit',
        name: '订单服务',
        sessions: ['重试失败的回调', '导出电子发票', '缓存商品图片'],
      },
      { id: 'design', name: '设计系统', sessions: ['按钮交互状态', '深色模式配色'] },
    ],
    prompt: '连点两次下单按钮，为什么会生成两笔订单？给我一个修复方案，再写份测试计划。',
    response: `## 两个请求都创建了订单

第一次下单还没完成，第二个请求就到了。两个请求都查不到已有订单，于是各写入了一条记录。

建议给 \`checkoutId\` 加唯一约束，让数据库在一次操作里完成查找和写入。

${example}

重试时会返回原订单。只有用户重新结算，才会创建新订单。

[查看测试计划](docs/checkout.md)`,
    plan: `# 结算流程测试计划

同一次结算只生成一笔订单，即使浏览器重复发送请求。

\`\`\`mermaid
flowchart LR
  A[首次点击] --> C{同一结算 ID}
  B[再次请求] --> C
  C --> D[一笔订单]
\`\`\`

## 测试场景

| 操作 | 预期结果 |
| --- | --- |
| 快速点击两次下单按钮 | 两次响应中的订单号一致 |
| 请求超时后重试 | 返回第一次创建的订单 |
| 重新发起结算 | 生成新的订单号 |

## 运行测试

\`\`\`sh
pnpm test checkout
\`\`\`
`,
  },
};

async function captureOverview(browser: Browser, suffix: string) {
  const page = await browser.newPage({ viewport: { width: 2104, height: 1100 } });
  await page.setContent(
    await readFile(new URL('./readme-workspace.html', import.meta.url), 'utf8'),
  );
  for (const device of ['desktop', 'mobile']) {
    const png = await readFile(join(assets, `workspace-${device}${suffix}.png`));
    await page.locator('#' + device).evaluate(
      (img: HTMLImageElement, data) => {
        img.src = data;
        return img.decode();
      },
      `data:image/png;base64,${png.toString('base64')}`,
    );
  }
  await page.screenshot({ path: join(assets, `workspace${suffix}.png`), omitBackground: true });
  await page.close();
}

async function capture(browser: Browser, root: string, locale: keyof typeof samples) {
  const sample = samples[locale];
  const projects = sample.projects.map(({ id, name }) => ({ id, name, path: join(root, id) }));
  for (const project of projects) await mkdir(project.path, { recursive: true });
  const threads = sample.projects.flatMap(({ id, sessions }, group) =>
    sessions.map((name, index) =>
      group === 0 && index === 0
        ? conversation(join(root, id), name, index, sample.prompt, sample.response)
        : conversation(join(root, id), name, index),
    ),
  );
  const main = threads[0]!;
  await mkdir(join(main.cwd, 'docs'));
  await writeFile(join(main.cwd, 'docs/checkout.md'), sample.plan);
  const historyPath = join(root, 'history.json');
  await writeFile(historyPath, JSON.stringify({ threads, archived: [] }));

  const probe = createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const address = probe.address();
  if (!address || typeof address === 'string') throw new Error('Expected local port');
  await new Promise<void>((done) => probe.close(() => done()));
  const origin = `http://127.0.0.1:${address.port}`;

  const config = parseConfig(
    { port: address.port, publicOrigin: [origin], dataDir: join(root, 'data'), projects },
    join(root, 'config.json'),
  );
  const options = {
    historyPath,
    models: [model],
    configModel: model,
    accountType: 'chatgpt',
    rateLimitResponses: [
      {
        rateLimits: {
          limitId: 'codex',
          primary: { usedPercent: 25, windowDurationMins: 300, resetsAt: now + 3600 },
          secondary: { usedPercent: 42, windowDurationMins: 10080, resetsAt: now + 86400 },
        },
      },
    ],
  };
  const codex = new CodexAdapter({
    binary: resolve('tests/fixtures/codex.mjs'),
    args: ['--options', JSON.stringify(options)],
  });
  const runtime = await startGateway(config, { codex, staticDir: resolve('dist/web') });
  try {
    const suffix = locale === 'en' ? '' : '.zh-CN';
    for (const mobile of [false, true]) {
      const page = await browser.newPage({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1560, height: 932 },
        colorScheme: mobile ? 'dark' : 'light',
        reducedMotion: 'reduce',
        locale,
        deviceScaleFactor: mobile ? 2 : 1,
        isMobile: mobile,
        hasTouch: mobile,
      });
      await page.goto(origin);
      if (mobile) await page.locator('.topbar .mobile-only').click();
      await page.locator(`[data-thread-id="${main.id}"]`).click({ timeout: 6000 });
      const link = page.getByRole('link', {
        name: locale === 'en' ? 'Open the test plan' : '查看测试计划',
        exact: true,
      });
      await expect(link).toBeVisible();
      if (!mobile) {
        await link.click();
        await page.mouse.move(1, 1);
        const preview = page.getByRole('dialog');
        await expect(preview.locator('table')).toBeVisible();
        await preview
          .locator('.mermaid-block img')
          .evaluate((image: HTMLImageElement) => image.decode(), undefined, { timeout: 7500 });
      }
      await page.evaluate(() => document.fonts.ready);
      await expect(link).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      const name = `workspace-${mobile ? 'mobile' : 'desktop'}${suffix}`;
      await page.screenshot({ path: join(assets, name + '.png'), animations: 'disabled' });
      await page.close();
    }
    await captureOverview(browser, suffix);
  } finally {
    await runtime.close();
  }
}

await mkdir(assets, { recursive: true });
const browser = await chromium.launch();
try {
  // The project registry uses canonical paths, including on macOS where /var is a symlink.
  const root = await mkdtemp(join(await realpath(tmpdir()), 'covro-showcase-'));
  try {
    for (const locale of ['en', 'zh-CN'] as const)
      await capture(browser, join(root, locale), locale);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
} finally {
  await browser.close();
}
