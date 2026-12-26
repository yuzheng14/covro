import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { encodeQuestionReplies, parseQuestionReplies } from '../../src/shared/async-questions';
import type { ThreadView } from '../../src/shared/types';
import {
  confirmCompatibility,
  controlRuntime,
  createEmptyThread,
  expectThreadReady,
  selectInterfaceLocale,
  testOrigin,
} from './helpers';

const card = (page: Page) => page.locator('.async-question-card');
const composer = (page: Page) => page.locator('.composer-box textarea');
const failed = (page: Page) => page.locator('.user-message[data-submission-state="failed"]');
const again = (page: Page) => failed(page).getByRole('button', { name: '重新回答' });
const send = (page: Page) => card(page).getByRole('button', { name: '发送回答', exact: true });
const steer = '**/api/threads/*/steer';
const turns = '**/api/threads/*/turns';
const verify = '**/questions/location?*';
const answer = '星河计划\n第二期';

test.beforeEach(async ({ page, request }) => {
  await controlRuntime(request, { reset: true });
  await page.addInitScript(() => {
    let text = '';
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value: string) => {
          text = value;
        },
        readText: async () => text,
      },
    });
  });
  await page.goto('/');
  await confirmCompatibility(page);
  await createEmptyThread(page);
  await expectThreadReady(page);
});

async function open(page: Page, prompt = '[async-questions-running] 确认项目偏好') {
  await composer(page).fill(prompt);
  await page.locator('.composer-submit button').click();
  await card(page).getByRole('radio', { name: '浅色' }).check();
  await card(page).getByRole('textbox').fill(answer);
  return (await page.locator('.thread-selected').getAttribute('data-thread-id'))!;
}

async function conflict(page: Page) {
  await page.route(
    steer,
    async (route) => {
      const data = route.request().postDataJSON();
      const response = await route.fetch({ postData: { ...data, expectedTurnId: randomUUID() } });
      expect(response.status()).toBe(409);
      expect((await response.json()).error.code).toBe('TURN_CONFLICT');
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await send(page).click();
  await expect(again(page)).toBeVisible();
  await expect(page.locator('.pending-notice')).toHaveCount(0);
  await expect(failed(page).getByRole('button', { name: '编辑消息' })).toHaveCount(0);
}

async function positionAtLatest(page: Page) {
  // Resizing can restore the previous reading anchor after the first scroll.
  // Wait for the new layout to stay at the end before recording the bubble.
  await expect
    .poll(() =>
      page.locator('.conversation-scroll').evaluate(async (box) => {
        box.scrollTop = box.scrollHeight;
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        return box.scrollHeight - box.clientHeight - box.scrollTop;
      }),
    )
    .toBeLessThanOrEqual(1);
  await expect(page.locator('.back-to-bottom')).toBeHidden();
}

async function capture(page: Page, info: import('@playwright/test').TestInfo, name: string) {
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 940 : 844 });
    if (name === 'review') {
      await expect
        .poll(() =>
          card(page).evaluate(async (el) => {
            const box = el.closest('.conversation-scroll')!;
            const offset = () => el.getBoundingClientRect().top - box.getBoundingClientRect().top;
            box.scrollTop += offset() - 45;
            await new Promise(requestAnimationFrame);
            return offset();
          }),
        )
        .toBeGreaterThan(40);
    } else {
      await positionAtLatest(page);
      await again(page).click({ trial: true });
    }
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      .toBe(true);
    await page.screenshot({
      path: info.outputPath(name + '-' + width + '.png'),
      animations: 'disabled',
    });
  }
}

test('reopens a rejected steer after reload, with one explicit keyboard submission', async ({
  page,
  request,
}, info) => {
  const id = await open(page);
  await conflict(page);
  const snapshot = (await (await request.get('/api/threads/' + id)).json()) as ThreadView;
  expect(snapshot.pendingMessages ?? []).toHaveLength(0);
  expect(snapshot.questionTracking).toEqual({});
  await capture(page, info, 'after');
  await page.reload();
  await expect(again(page)).toBeEnabled();
  await composer(page).fill('我的下一条草稿');
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/(turns|steer|resume|resolve)$/.test(r.url()))
      posts.push(r.url());
  });
  await failed(page).getByRole('button', { name: '复制回答' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('浅色\n\n' + answer);
  await again(page).press('Enter');
  await expect(card(page).locator('.async-question-title').first()).toBeFocused();
  await expect(card(page).getByRole('radio', { name: '浅色' })).toBeChecked();
  await expect(card(page).getByRole('textbox')).toHaveValue(answer);
  expect(posts).toEqual([]);
  await capture(page, info, 'review');
  const outgoing = page.waitForRequest(steer);
  await card(page).getByRole('textbox').press('ControlOrMeta+Enter');
  const input = (await outgoing).postDataJSON();
  expect(input.expectedTurnId).toBe(snapshot.turns.at(-1)?.id);
  expect(input.replaceFailedId).toBeUndefined();
  expect(parseQuestionReplies(input.text)?.map((r) => r.answer)).toEqual(['浅色', answer]);
  await expect(card(page)).toContainText('已发送回答');
  await expect(composer(page)).toHaveValue('我的下一条草稿');
  await expect(failed(page)).toHaveCount(0);
  expect(posts).toHaveLength(1);
});

test('masks rejected answers during a restart and until the original scope returns', async ({
  page,
  request,
}) => {
  const id = await open(page);
  await conflict(page);
  const errors: Error[] = [];
  page.on('pageerror', (error) => errors.push(error));
  const posts: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && /\/(turns|steer)$/.test(r.url())) posts.push(r.url());
  });

  // Keep the thread visible while the restarted gateway confirms storage ownership.
  const context = '**/api/history-cache-context';
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(context, async (route) => {
    await gate;
    await route.fulfill({ json: { scope: 'another-user' } });
  });
  try {
    await controlRuntime(request, { restart: true });
    await confirmCompatibility(page);
    await expect(page.locator('.thread-selected')).toHaveAttribute('data-thread-id', id);
    await expect(failed(page)).toHaveCount(0);
  } finally {
    release();
  }

  await Promise.all([page.waitForResponse(context), page.reload()]);
  await expect(card(page)).toBeVisible();
  await expect(page.locator('.thread-selected')).toHaveAttribute('data-thread-id', id);
  await expect(failed(page)).toHaveCount(0);
  await expect(card(page).getByRole('textbox')).toHaveValue('');
  await page.unroute(context);
  await page.reload();
  await expect(failed(page)).toContainText('星河计划');
  expect(errors).toEqual([]);
  expect(posts).toEqual([]);
});

test('a server-persisted start rejection only reopens the question form', async ({
  page,
  request,
}) => {
  const id = await open(page, '[async-questions] 请确认');
  await card(page)
    .getByRole('textbox')
    .fill('[reject-start] ' + answer);
  await send(page).click();
  await expect(again(page)).toBeVisible();
  const snapshot = (await (await request.get('/api/threads/' + id)).json()) as ThreadView;
  expect(snapshot.pendingMessages).toMatchObject([{ status: 'failed', kind: 'start' }]);
  expect(snapshot.pendingMessages![0]!.recovery).toBeUndefined();
  await page.reload();
  await again(page).click();
  await expect(card(page).getByRole('textbox')).toHaveValue('[reject-start] ' + answer);
  await card(page).getByRole('textbox').fill(answer);
  const outgoing = page.waitForRequest(turns);
  await send(page).click();
  const input = (await outgoing).postDataJSON();
  expect(input.replaceFailedId).toBeUndefined();
  expect(parseQuestionReplies(input.text)?.at(-1)?.answer).toBe(answer);
  await expect(card(page)).toContainText('已发送回答');
  await expect(again(page)).toHaveCount(0);
  await expect(failed(page)).toContainText('原题已回答、已跳过或已失效');
});

for (const wake of [false, true])
  test(
    'rejects the actual completed turn without redirecting the reply, agent wake ' + wake,
    async ({ page, request }, info) => {
      await page.setViewportSize({ width: 1280, height: 1440 });
      const id = await open(page);
      const read = async () =>
        (await (await request.get('/api/threads/' + id)).json()) as ThreadView;
      const first = (await read()).turns.at(-1)!.id;
      const posts: string[] = [];
      page.on('request', (r) => {
        if (r.method() === 'POST' && /\/(turns|steer|resolve|resume)$/.test(r.url()))
          posts.push(r.url());
      });
      // Hold a real steer in flight. The fixture finishes the original turn on a second client's follow-up.
      await page.route(
        steer,
        async (route) => {
          expect(route.request().postDataJSON().expectedTurnId).toBe(first);
          const result = await request.post('/api/threads/' + id + '/steer', {
            headers: { Origin: testOrigin },
            data: { clientOperationId: randomUUID(), text: '先完成这一步', expectedTurnId: first },
          });
          expect(result.ok()).toBeTruthy();
          await expect.poll(async () => (await read()).turns.at(-1)?.status).toBe('completed');
          if (wake) {
            await controlRuntime(request, { wakeByAgent: id });
            await expect
              .poll(async () => (await read()).turns.at(-1)?.status)
              .toBe('waitingApproval');
          }
          await route.continue();
        },
        { times: 1 },
      );
      const rejected = page.waitForResponse(steer);
      await send(page).click();
      const response = await rejected;
      expect(response.status()).toBe(409);
      expect((await response.json()).error.code).toBe('TURN_CONFLICT');
      const current = await read();
      expect(
        current.pendingMessages?.some(
          (m) => m.id === response.request().postDataJSON().clientOperationId,
        ),
      ).toBeFalsy();
      await again(page).click();
      await expect(card(page)).toContainText(
        wake ? '任务已变更，发送后将追加到当前任务' : '原任务已结束，发送后将开始新一轮',
      );
      await expect(card(page).getByRole('textbox')).toHaveValue(answer);
      await card(page).getByRole('textbox').press('ControlOrMeta+Enter');
      await expect(
        card(page).getByRole('button', { name: wake ? '追加到当前任务' : '回答并开始新一轮' }),
      ).toBeEnabled();
      expect(posts).toHaveLength(1);
      await page.locator('.conversation-scroll').evaluate((el) => {
        el.scrollTop = 0;
      });
      await card(page).screenshot({
        path: info.outputPath(wake ? 'different-task.png' : 'ended.png'),
      });
      if (wake) {
        // The approval is unrelated. Neither reopening nor the turn transition may answer it.
        expect(current.actions.some((a) => a.status === 'pending')).toBe(true);
        const action = current.actions.find((a) => a.status === 'pending')!;
        await request.post('/api/actions/' + action.actionId + '/resolve', {
          headers: { Origin: testOrigin },
          data: {
            clientOperationId: randomUUID(),
            resolution: { decision: action.options[0]!.id },
          },
        });
        await expect(card(page)).toContainText('任务已变更，请点击「重新回答」核对原题');
        await expect(send(page)).toBeDisabled();
        expect(posts).toHaveLength(1);
      }
      await composer(page).fill('单独的新消息');
      await expect(page.locator('.composer-submit button')).toBeEnabled();
      const next = page.waitForRequest(turns);
      await page.locator('.composer-submit button').click();
      expect((await next).postDataJSON().text).toBe('单独的新消息');
      await expect(failed(page)).toContainText('浅色');
    },
  );

test('preserves a newer draft and does not replay even on double click or verification failure', async ({
  page,
}) => {
  await open(page);
  await conflict(page);
  await card(page).getByRole('textbox').fill('编辑后的草稿');
  let reads = 0;
  await page.route(verify, async (route) => {
    reads++;
    await route.abort();
  });
  await again(page).evaluate((btn: HTMLButtonElement) => {
    btn.click();
    btn.click();
  });
  await expect(failed(page)).toContainText('暂时无法核对原题');
  expect(reads).toBe(1);
  await page.unroute(verify);
  await again(page).click();
  await expect(card(page)).toContainText('已保留你在原题中修改的草稿');
  await expect(card(page).getByRole('textbox')).toHaveValue('编辑后的草稿');
});

test('a late rejection cannot downgrade an accepted answer', async ({ page }, info) => {
  await open(page, '[async-questions-running] [hold-steers] 等待回执');
  let posts = 0;
  await page.route(steer, async (route) => {
    posts++;
    await route.fetch();
    await expect(page.locator('.answer-actions')).toContainText('已受理');
    await route.fulfill({
      status: 409,
      json: { error: { code: 'TURN_CONFLICT', message: 'late rejection' } },
    });
  });
  await send(page).click();
  await expect(card(page)).toContainText('回答回执待确认');
  await expect(send(page)).toBeDisabled();
  await page.reload();
  await expect(page.locator('.answer-actions')).toContainText('已受理');
  await page
    .locator('.user-message')
    .last()
    .screenshot({ path: info.outputPath('accepted.png') });
  await expect(again(page)).toHaveCount(0);
  await expect(send(page)).toBeDisabled();
  expect(posts).toBe(1);
});

for (const path of [steer, turns])
  test(
    'a missing receipt stays copyable across reload without replay via ' + path,
    async ({ page }, info) => {
      await open(
        page,
        path === steer ? '[async-questions-running] 偏好' : '[async-questions] 偏好',
      );
      let posts = 0;
      await page.route(path, (route) => {
        posts++;
        return route.abort();
      });
      await send(page).click();
      await expect(page.locator('.answer-actions')).toContainText('回答回执待确认');
      await page.evaluate(() => localStorage.removeItem('codex-web.operations.v1'));
      await page.reload();
      await expect(page.locator('.answer-actions')).toContainText('回答回执待确认');
      await expect(again(page)).toHaveCount(0);
      await expect(send(page)).toBeDisabled();
      await expect(
        page.locator('.pending-notice').getByRole('button', { name: '核对提交' }),
      ).toBeEnabled();
      const notice = page.locator('.pending-notice');
      await expect(notice).toContainText('服务端找不到这次提交记录');
      await page.setViewportSize({ width: path === steer ? 1280 : 390, height: 940 });
      await positionAtLatest(page);
      await page.screenshot({
        path: info.outputPath(path === steer ? 'unknown.png' : 'unknown-start.png'),
        animations: 'disabled',
      });
      await page.locator('.answer-actions .reply-copy-button').click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('浅色\n\n' + answer);
      expect(
        await page.evaluate(() => JSON.stringify([localStorage, sessionStorage])),
      ).not.toContain('send_user_message_question_reply');
      await expect(composer(page)).toHaveValue('');
      const missing = page.waitForResponse(
        (r) => r.url().includes('/api/operations/') && r.status() === 404,
      );
      await notice.getByRole('button', { name: '核对提交' }).click();
      await missing;
      await expect(page.getByRole('region', { name: '状态诊断详情' })).toContainText(
        '服务端找不到这次提交记录',
      );
      await expect(again(page)).toHaveCount(0);
      await expect(send(page)).toBeDisabled();
      expect(posts).toBe(1);
    },
  );

for (const disposition of ['answer', 'skip', 'interrupt'])
  test(
    'other client ' + disposition + ' prevents stale answer recovery',
    async ({ page, request }, info) => {
      const id = await open(page);
      await conflict(page);
      const snapshot = (await (await request.get('/api/threads/' + id)).json()) as ThreadView;
      const turn = snapshot.turns.at(-1)!;
      const question = turn.items.find((item) => item.questions?.length)!;
      const questionId = JSON.stringify(['request_user_input_async', question.id, 1]);
      const url =
        disposition === 'skip'
          ? 'questions/dismiss'
          : disposition === 'interrupt'
            ? 'interrupt'
            : 'steer';
      const response = await request.post('/api/threads/' + id + '/' + url, {
        headers: { Origin: testOrigin },
        data: {
          clientOperationId: randomUUID(),
          ...(disposition === 'skip'
            ? { questionIds: [questionId] }
            : {
                expectedTurnId: turn.id,
                ...(disposition === 'answer'
                  ? {
                      text: encodeQuestionReplies([
                        {
                          questionItemId: questionId,
                          question: question.questions![1]!.title,
                          answer: '另一台设备',
                        },
                      ]),
                    }
                  : {}),
              }),
        },
      });
      expect(response.ok()).toBeTruthy();
      await expect(again(page)).toHaveCount(0);
      await expect(failed(page)).toContainText('原题已回答、已跳过或已失效');
      await failed(page).screenshot({ path: info.outputPath(disposition + '.png') });
      await failed(page).getByRole('button', { name: '复制回答' }).click();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('浅色\n\n' + answer);
    },
  );

for (const [locale, label] of [
  ['en', 'Answer again'],
  ['ja', '再回答'],
  ['ko', '다시 답변'],
  ['zh-Hans', '重新回答'],
] as const)
  test('custom answer on a narrow screen ' + locale, async ({ page }, info) => {
    await open(page);
    await card(page).getByRole('radio', { name: '自由回答' }).check();
    await card(page).getByRole('textbox').first().fill('浅色');
    await conflict(page);
    if (locale !== 'zh-Hans') await selectInterfaceLocale(page, locale);
    await page.reload();
    await page.setViewportSize({ width: 320, height: 844 });
    await page.locator('.conversation-scroll').evaluate((el) => (el.scrollTop = el.scrollHeight));
    const action = failed(page).getByRole('button', { name: label });
    await action.focus();
    await failed(page).screenshot({ path: info.outputPath(locale + '-320.png') });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await action.press('Space');
    await expect(card(page).getByRole('radio').last()).toBeChecked();
    await expect(card(page).getByRole('textbox').first()).toHaveValue('浅色');
    await expect(card(page).getByRole('textbox').last()).toHaveValue(answer);
  });

test('a temporary 404 does not authorize a replay and a late receipt keeps the next draft', async ({
  page,
  request,
}) => {
  const id = await open(page);
  const attempts: string[] = [];
  await page.route(steer, (route) => {
    attempts.push(route.request().postDataJSON().clientOperationId);
    return route.abort();
  });
  const original = page.waitForRequest(steer);
  await composer(page).fill('下一条尚未发送的消息');
  await send(page).click();
  const body = (await original).postDataJSON();
  const notice = page.locator('.pending-notice');
  await expect(notice).toContainText('服务端找不到这次提交记录');
  await expect(notice.getByRole('button', { name: '核对提交' })).toBeEnabled();
  await expect(send(page)).toBeDisabled();
  await expect(again(page)).toHaveCount(0);
  // Release the delayed request from the test transport, retaining its original identity.
  const response = await request.post('/api/threads/' + id + '/steer', {
    headers: { Origin: testOrigin },
    data: body,
  });
  expect(response.ok()).toBeTruthy();
  await expect(card(page)).toContainText('已发送回答');
  await expect(notice).toHaveCount(0);
  await expect(composer(page)).toHaveValue('下一条尚未发送的消息');
  await expect(page.locator('.composer-submit button')).toBeEnabled();
  expect(attempts).toEqual([body.clientOperationId]);
  await expect(page.locator('[data-prompt-id="' + body.clientOperationId + '"]')).toHaveCount(1);
});

test('leaving the session invalidates an in-flight check', async ({ page }) => {
  await open(page);
  await conflict(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let ready!: () => void;
  const waiting = new Promise<void>((resolve) => {
    ready = resolve;
  });
  await page.route(verify, async (route) => {
    const response = await route.fetch();
    ready();
    await held;
    await route.fulfill({ response });
  });
  await again(page).click();
  await waiting;
  await createEmptyThread(page);
  await expectThreadReady(page);
  await composer(page).fill('另一个会话');
  release();
  await expect(card(page)).toHaveCount(0);
  await expect(failed(page)).toHaveCount(0);
  await expect(composer(page)).toHaveValue('另一个会话');
});

test('storage quota errors leave the rejected answer recoverable in memory', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('covro.answer-drafts.'))
        throw new DOMException('quota', 'QuotaExceededError');
      set.call(this, key, value);
    };
  });
  await conflict(page);
  await expect(page.getByText(/浏览器无法保存消息/)).toBeVisible();
  await again(page).click();
  await expect(card(page).getByRole('textbox')).toHaveValue(answer);
  await expect(card(page).locator('.async-question-title').first()).toBeFocused();
});
