import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  openNavigationDrawer,
  testOrigin,
} from './helpers';

const draft = (page: Page) => page.locator('.composer-box textarea');
const marker = (page: Page) => page.getByRole('heading', { name: '检查项 14', exact: true });
const reader = (page: Page) => page.locator('.conversation-scroll');
const shellOverflow = (page: Page) =>
  page.locator('.app-shell').evaluate((shell) => shell.scrollHeight - shell.clientHeight);
const position = (page: Page) =>
  marker(page).evaluate((heading) => {
    const scroll = heading.closest('.conversation-scroll')!;
    const top = scroll.getBoundingClientRect().top;
    return Math.round(heading.getBoundingClientRect().top - top);
  });

async function expectLatestButton(page: Page) {
  const latest = page.getByRole('button', { name: '回到最新内容', exact: true });
  await expect(latest).toBeInViewport({ ratio: 1 });
  await expect(latest).toHaveText('回到最新内容');
  const button = (await latest.boundingBox())!;
  const box = (await reader(page).boundingBox())!;
  expect(button.width).toBeGreaterThan(button.height * 2);
  expect(button.x + button.width / 2).toBeCloseTo(box.x + box.width / 2, 0);
  expect(box.y + box.height - button.y - button.height).toBeCloseTo(14, 0);
}

async function startReading(page: Page, streaming = false) {
  await page.goto('/');
  await confirmCompatibility(page);
  await openNavigationDrawer(page);
  await createEmptyThread(page);
  await draft(page).fill(
    (streaming ? '[sticky-prompt-stream]' : '[sticky-prompt]') + ' 检查各屏幕上的阅读体验',
  );
  // The status can change before the completion reaches the viewport. Wait for
  // its read receipt before moving the reader, except when testing live output.
  const read =
    !streaming &&
    page.waitForResponse(
      (response) => response.ok() && response.url().endsWith('/completion-read'),
    );
  await page.locator('.composer-submit button').click();
  if (read) {
    await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
    await read;
    await expect(page.locator('.turn-completion')).toBeInViewport();
  }
  await expect(marker(page)).toBeVisible();
  await marker(page).evaluate((heading) => {
    const scroll = heading.closest('.conversation-scroll')!;
    scroll.scrollTop +=
      heading.getBoundingClientRect().top - scroll.getBoundingClientRect().top - 56;
  });
  await expect(page.locator('.back-to-bottom')).toBeVisible();
  await expect(page.locator('.sticky-prompt')).toBeVisible();
}

test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

test('follows a visible paragraph through reflow, streamed output and switching projects', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 887 });
  await startReading(page, true);
  const id = await page.locator('.thread-selected').getAttribute('data-thread-id');
  await draft(page).fill('复核中，继续保留草稿');
  await expectLatestButton(page);
  await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
  const check = async () => {
    await expect.poll(() => shellOverflow(page)).toBe(0);
    await expect.poll(async () => Math.abs((await position(page)) - 56)).toBeLessThanOrEqual(1);
    await expect(marker(page)).toBeInViewport({ ratio: 0.99 });
    await expectLatestButton(page);
  };
  await check();
  for (const width of [390, 320, 761, 1180, 1440]) {
    await page.setViewportSize({ width, height: width === 320 ? 600 : 887 });
    await expect(page.locator('#workspace-navigation')).toHaveAttribute(
      'data-overlay',
      String(width <= 760),
    );
    await check();
    if (width === 320 || width === 1440)
      await page.screenshot({ path: info.outputPath('stream-' + width + '.png') });
  }
  await createEmptyThread(page, '另一个项目');
  await expect(draft(page)).toHaveValue('');
  await page.setViewportSize({ width: 390, height: 887 });
  await openNavigationDrawer(page);
  await page.locator(`[data-thread-id="${id}"]`).click();
  await expect(draft(page)).toHaveValue('复核中，继续保留草稿');
  await check();
  await page.locator('.back-to-bottom').press('Enter');
  await expect(reader(page)).toBeFocused();
  await expect(page.locator('.turn-completion')).toBeInViewport();
});

test('centers the labeled latest button over the reader with or without a pinned prompt', async ({
  page,
}) => {
  await startReading(page);
  await page.setViewportSize({ width: 320, height: 600 });
  const latest = page.locator('.back-to-bottom');
  await page.locator('.sticky-prompt').press('Enter');
  await expect(page.locator('.sticky-prompt')).toHaveCount(0);
  await expectLatestButton(page);
  await latest.press('Enter');
  await expect(latest).toHaveCount(0);
  await reader(page).evaluate((el) => (el.scrollTop -= 48));
  await expectLatestButton(page);
  await expect.poll(() => shellOverflow(page)).toBe(0);
});

test.describe('touch reading', () => {
  test.use({ hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  test('keeps a draft, caret and paragraph while another session needs approval and compaction starts and stops', async ({
    page,
    request,
  }, info) => {
    await startReading(page);
    const id = await page.evaluate(() => localStorage.getItem('codex-web.selected:fixture'));
    await page.setViewportSize({ width: 390, height: 887 });
    const post = async (path: string, data: object = {}) => {
      const response = await request.post('/api/' + path, {
        headers: { Origin: testOrigin },
        data: { clientOperationId: randomUUID(), ...data },
      });
      expect(response.ok()).toBe(true);
      return (await response.json()).result;
    };
    await draft(page).fill('保留这份草稿');
    await draft(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 2));
    await expect.poll(async () => Math.abs((await position(page)) - 56)).toBeLessThanOrEqual(1);
    const geometry = () =>
      page.evaluate(() =>
        [
          '.topbar',
          '.approvals-trigger',
          '.topbar-more',
          '.conversation-scroll',
          '.sidebar',
          '.composer-box',
        ].map((selector) => {
          const { x, y } = document.querySelector(selector)!.getBoundingClientRect();
          return [x, y];
        }),
      );
    const before = await geometry();
    const check = async () => {
      await expect.poll(() => shellOverflow(page)).toBe(0);
      await expect.poll(geometry).toEqual(before);
      await expect.poll(async () => Math.abs((await position(page)) - 56)).toBeLessThanOrEqual(1);
      await expect(draft(page)).toHaveValue('保留这份草稿');
      await expect(draft(page)).toHaveJSProperty('selectionStart', 2);
    };
    const other = await post('projects/fixture/threads');
    await post('threads/' + other.threadId + '/turns', { text: '[approval] 检查文档' });
    const approvals = page.locator('.approvals-trigger');
    await expect(approvals).toHaveText('1');
    await check();
    await approvals.tap();
    await page
      .locator('.approval-entry')
      .getByRole('button', { name: '允许本次', exact: true })
      .tap();
    await expect(approvals).toHaveText('0');
    await page.keyboard.press('Escape');
    await expect(approvals).toBeFocused();
    await check();
    await post('threads/' + id + '/turns', { text: '[context-compact-hold] 继续工作' });
    await expect(page.locator('.topbar .context-compaction-pinned')).toBeInViewport();
    await check();
    await page.screenshot({ path: info.outputPath('reading-compaction-390.png') });
    await page.getByRole('button', { name: '中断', exact: true }).tap();
    await expect(page.locator('.context-compaction-pinned')).toHaveCount(0);
    await check();
  });

  test('quotes only selected reply text into the current draft, without automatically submitting it', async ({
    page,
  }, info) => {
    await startReading(page);
    await page.setViewportSize({ width: 390, height: 887 });
    await draft(page).fill('继续');
    await expect(marker(page)).toBeInViewport();
    const select = () =>
      marker(page).evaluate((heading) => {
        const range = document.createRange();
        range.selectNodeContents(heading);
        const selection = getSelection()!;
        selection.removeAllRanges();
        selection.addRange(range);
      });
    const quote = page.getByRole('button', { name: '引用选区' });
    await select();
    await expect(quote).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(quote).toHaveCount(0);
    await select();
    await expect(quote).toBeInViewport();
    await page.screenshot({ path: info.outputPath('quote-390.png') });
    await quote.tap();
    await expect(draft(page)).toHaveValue('继续\n\n> 检查项 14\n\n');
    await expect(draft(page)).toBeFocused();
    await expect(page.locator('.turn')).toHaveCount(1);
    await page.screenshot({ path: info.outputPath('quoted-390.png') });
  });
});

test('only reveals clipped completion details and restores the reader on collapse', async ({
  page,
}) => {
  await startReading(page);
  await page.setViewportSize({ width: 320, height: 600 });
  await page.locator('.back-to-bottom').click();
  const stats = page.locator('.turn-stats summary');
  const offset = () => stats.evaluate((el) => Math.round(el.getBoundingClientRect().top));
  await expect(stats).toBeInViewport();
  const initial = await offset();
  await stats.press('Enter');
  await expect(page.locator('.turn-stats-body')).toBeInViewport({ ratio: 0.99 });
  await stats.press('Space');
  await expect(stats).toBeFocused();
  await expect.poll(offset).toBe(initial);
});

for (const width of [1280, 390, 320]) {
  test.describe(`reply selection at ${width}px`, () => {
    const touch = width <= 760;
    test.use({
      viewport: { width, height: width === 320 ? 600 : 850 },
      isMobile: touch,
      hasTouch: touch,
      reducedMotion: 'reduce',
    });
    const quote = (page: Page) => page.getByRole('button', { name: '引用选区' });

    test('leaves the link in the next table row clickable without changing the draft', async ({
      page,
      context,
    }, info) => {
      await page.goto('/');
      await confirmCompatibility(page);
      await openNavigationDrawer(page);
      await createEmptyThread(page);
      await draft(page).fill('[markdown] 整理成表格');
      await page.locator('.composer-submit button').click();
      await expect(page.locator('.turn-heading .status')).toHaveText('已完成');
      await draft(page).fill('保留草稿');
      const link = page.getByRole('link', { name: '说明', exact: true });
      await context.route('https://example.com/docs', (route) =>
        route.fulfill({ contentType: 'text/html', body: '<title>Docs</title>' }),
      );
      await page.locator('.markdown-table-scroll').evaluate((el) => {
        el.scrollLeft = el.scrollWidth;
      });
      await expect(link).toBeInViewport({ ratio: 1 });
      const top = await page.getByRole('cell', { name: /工作流程/ }).evaluate((cell) => {
        const text = cell.firstChild!;
        const start = text.textContent!.indexOf('工作流程');
        const selection = getSelection()!;
        selection.setBaseAndExtent(text, start, text, start + 4);
        return selection.getRangeAt(0).getBoundingClientRect().top;
      });
      await expect(quote(page)).toBeInViewport({ ratio: 1 });
      const button = (await quote(page).boundingBox())!;
      expect(button.y + button.height).toBeLessThan(top);
      await page.screenshot({ path: info.outputPath('quote-link-' + width + '.png') });
      const opened = page.waitForEvent('popup');
      if (touch) await link.tap();
      else await link.click();
      const tab = await opened;
      await expect(tab).toHaveTitle('Docs');
      await tab.close();
      await expect(draft(page)).toHaveValue('保留草稿');
      await expect(page.locator('.turn')).toHaveCount(1);
    });

    test('anchors either selection direction above the first line and hides on scroll', async ({
      page,
    }, info) => {
      await startReading(page);
      await draft(page).fill('继续');
      await expect(marker(page)).toBeInViewport({ ratio: 1 });
      const select = (reverse: boolean) =>
        marker(page).evaluate((heading, backwards) => {
          const first = heading.firstChild!;
          const last = heading.nextElementSibling!.firstChild!;
          const selection = getSelection()!;
          if (backwards) selection.setBaseAndExtent(last, 4, first, 0);
          else selection.setBaseAndExtent(first, 0, last, 4);
          return selection.getRangeAt(0).getClientRects()[0]!.top;
        }, reverse);
      await select(true);
      await expect(quote(page)).toBeVisible();
      // Leave only the pinned prompt and a sliver of space above the heading.
      await reader(page).evaluate((el) => (el.scrollTop += 14));
      await expect(quote(page)).toHaveCount(0);
      const top = await select(false);
      await expect(quote(page)).toBeInViewport({ ratio: 1 });
      const button = (await quote(page).boundingBox())!;
      const bounds = (await reader(page).boundingBox())!;
      expect(button.y).toBeGreaterThanOrEqual(bounds.y);
      expect(button.y + button.height).toBeLessThan(top);
      await page.keyboard.press('Escape');
      await expect(quote(page)).toHaveCount(0);
      await select(true);
      await expect(quote(page)).toBeInViewport({ ratio: 1 });
      expect(await quote(page).boundingBox()).toEqual(button);
      await page.screenshot({ path: info.outputPath('quote-top-' + width + '.png') });
      if (touch) await quote(page).tap();
      else await quote(page).click();
      await expect(draft(page)).toHaveValue('继续\n\n> 检查项 14\n> 核对当前\n\n');
      await expect(draft(page)).toBeFocused();
      await expect(page.locator('.turn')).toHaveCount(1);
    });
  });
}
