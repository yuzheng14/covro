import { expect, type Locator, type Page } from '@playwright/test';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadConfig } from '../../src/server/config';
import { startGateway } from '../../src/server/main';
import { DomainCodex } from '../integration/domain-helpers';
import { openSidebarSettings } from './helpers';
import { loginField, password, signIn, test as loginTest } from './login-fixture';

const test = loginTest.extend<{ localOrigin: string }>({
  localOrigin: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.name));
    const probe = createServer().listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const address = probe.address();
    await new Promise<void>((done) => probe.close(() => done()));
    if (!address || typeof address === 'string') throw new Error('Expected port');
    const origin = 'http://127.0.0.1:' + address.port;
    const root = await mkdtemp(join(tmpdir(), 'covro-password-fields-'));
    let runtime: Awaited<ReturnType<typeof startGateway>> | undefined;
    try {
      const configPath = join(root, 'config.json');
      await writeFile(
        configPath,
        JSON.stringify({
          port: address.port,
          publicOrigin: [origin],
          dataDir: './data',
          codex: { home: join(root, 'codex') },
        }),
      );
      runtime = await startGateway(await loadConfig({ configPath, development: false }), {
        codex: new DomainCodex(),
        staticDir: resolve('dist/web'),
      });
      await use(origin);
      expect(errors).toEqual([]);
    } finally {
      await runtime?.close();
      await rm(root, { recursive: true, force: true });
    }
  },
});

const lengthHint = '请输入 15 至 256 个字符。';
const mismatch = '两次输入的新密码不一致。';
const minimum = ' ' + '🔐'.repeat(14);
const maximum = '🔐'.repeat(256);

async function openForm(page: Page, origin: string, change = false) {
  await page.goto(origin);
  if (change) await signIn(page);
  const dialog = await openSidebarSettings(page, 'security');
  if (change) await dialog.getByRole('button', { name: '修改密码' }).click();
  const form = dialog.locator('form.security-form');
  const next = form.getByLabel('新密码', { exact: true });
  const confirm = form.getByLabel('确认新密码', { exact: true });
  const current = form.getByLabel('当前密码', { exact: true });
  const submit = form.locator('button[type="submit"]');
  await expect(next).toHaveAccessibleDescription(lengthHint);
  await expect(next).toHaveAttribute('autocomplete', 'new-password');
  await expect(confirm).toHaveAttribute('autocomplete', 'new-password');
  await expect(form.getByRole('alert')).toHaveCount(0);
  return { form, next, confirm, current, submit };
}

const silentlyFill = (field: Locator, value: string) =>
  field.evaluate((node: HTMLInputElement, text) => {
    node.value = text;
  }, value);

async function expectIssue(form: Locator, field: Locator, message: string) {
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription(message);
  await expect(form.locator('[aria-invalid=true]')).toHaveCount(1);
  await expect(form.getByRole('alert')).toHaveText(message);
  await expect(form.getByRole('alert')).toBeInViewport();
  await expect(form.getByText(lengthHint, { exact: true })).toHaveCount(1);
}

test('initial setup reuses the length hint, checks Unicode boundaries and renews a consumed proof', async ({
  page,
  localOrigin,
}) => {
  const { form, next, confirm, submit } = await openForm(page, localOrigin);
  const hint = await next.getAttribute('aria-describedby');
  const proofs: string[] = [];
  await page.route('**/api/settings/password-mode/apply', async (route) => {
    const data = route.request().postDataJSON();
    proofs.push(data.proof);
    expect(data).not.toHaveProperty('confirmation');
    if (proofs.length > 1) return route.continue();
    expect(data.password).toBe(minimum);
    // Make the real gateway reject a locally valid submission, consuming the proof.
    await route.continue({ postData: JSON.stringify({ ...data, password: 'short' }) });
  });
  for (const value of ['🔐'.repeat(14), maximum + 'x']) {
    await next.fill(value);
    await confirm.fill(value);
    await submit.click();
    await expectIssue(form, next, lengthHint);
    await expect(next).toHaveAttribute('aria-describedby', hint!);
  }
  await next.fill(minimum);
  await expect(form.getByRole('alert')).toHaveCount(0);
  await submit.click();
  await expectIssue(form, confirm, mismatch);
  expect(proofs).toHaveLength(0);
  let resume!: () => void;
  const pending = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route('**/api/settings/password-mode/verify', async (route) => {
    await pending;
    await route.continue();
  });
  await confirm.fill(minimum);
  await confirm.press('Enter');
  await expectIssue(form, next, lengthHint);
  await expect(submit).toBeDisabled();
  await expect(confirm).toHaveValue(minimum);
  expect(proofs).toHaveLength(1);
  await next.fill(maximum);
  await confirm.fill(maximum);
  resume();
  await expect(submit).toBeEnabled();
  await expect(confirm).toBeFocused();
  await submit.click();
  await expect(page.getByText(/重启后需要登录/)).toBeVisible();
  expect(proofs).toHaveLength(2);
  expect(proofs[1]).not.toBe(proofs[0]);
});

test('does not carry a rejected password across a change of setup action', async ({
  page,
  localOrigin,
}) => {
  const { form, next, confirm, submit } = await openForm(page, localOrigin);
  await page.route('**/api/settings/password-mode/apply', (route) =>
    route.fulfill({
      status: 400,
      json: { error: { code: 'WEAK_PASSWORD', message: 'untrusted' } },
    }),
  );
  await page.route('**/api/settings/password-mode/check', async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), action: 'enable' } });
  });
  await next.fill(minimum);
  await confirm.fill(minimum);
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('请重新检查');
  await expect(form).toHaveCount(0);
});

test('changing a password focuses the first invalid field, including server errors, on a phone', async ({
  page,
  gateway,
}) => {
  await page.setViewportSize({ width: 320, height: 560 });
  const { form, next, confirm, current, submit } = await openForm(page, gateway.origin, true);
  await expect(current).toHaveAttribute('autocomplete', 'current-password');
  await next.fill('🔐'.repeat(14));
  await confirm.fill('🔐'.repeat(14));
  await submit.click();
  await expectIssue(form, current, '请输入当前密码。');
  await current.fill('incorrect');
  await submit.click();
  await expectIssue(form, next, lengthHint);
  await next.fill(minimum);
  await submit.click();
  await expectIssue(form, confirm, mismatch);
  await next.fill(maximum);
  await expect(form.getByRole('alert')).toHaveCount(0);
  await confirm.fill(maximum);
  await submit.click();
  await expectIssue(form, current, '密码不正确，请重试。');
  await expect(next).toHaveValue(maximum);
  await silentlyFill(current, password);
  await page.route(
    '**/api/auth/password',
    (route) =>
      route.fulfill({
        status: 400,
        json: { error: { code: 'WEAK_PASSWORD', message: 'untrusted' } },
      }),
    { times: 1 },
  );
  await submit.click();
  await expectIssue(form, next, lengthHint);
  await next.fill(minimum);
  await confirm.fill(minimum);
  await submit.click();
  await expect(loginField(page)).toBeVisible();
  await signIn(page, minimum);
});

test('reads silent password-manager fills at submission and defers validation during composition', async ({
  page,
  localOrigin,
}) => {
  const { form, next, confirm, submit } = await openForm(page, localOrigin);
  await silentlyFill(next, minimum);
  await silentlyFill(confirm, 'different');
  await submit.click();
  await expectIssue(form, confirm, mismatch);
  await confirm.dispatchEvent('compositionstart');
  await confirm.fill(minimum);
  await confirm.press('Enter');
  await expectIssue(form, confirm, mismatch);
  await confirm.dispatchEvent('compositionend');
  await expect(form.getByRole('alert')).toHaveCount(0);
  await silentlyFill(next, maximum);
  await silentlyFill(confirm, maximum);
  const saved = page.waitForRequest('**/api/settings/password-mode/apply');
  await submit.click();
  expect((await saved).postDataJSON().password).toBe(maximum);
  await expect(page.getByText(/重启后需要登录/)).toBeVisible();
});

test('keeps general failures at form level and discards feedback when canceling', async ({
  page,
  gateway,
}) => {
  await page.setViewportSize({ width: 320, height: 510 });
  const { form, current, next, confirm, submit } = await openForm(page, gateway.origin, true);
  await current.fill(password);
  await next.fill(minimum);
  await confirm.fill(minimum);
  await page.route('**/api/auth/password', (route) => route.abort(), { times: 1 });
  await submit.click();
  await expect(form.getByRole('alert')).toContainText('请求失败');
  await expect(form.getByRole('alert')).toBeInViewport();
  await expect(form.locator('[aria-invalid=true]')).toHaveCount(0);
  await expect(next).toHaveValue(minimum);
  await page.route(
    '**/api/auth/password',
    (route) =>
      route.fulfill({
        status: 429,
        json: { error: { code: 'AUTH_RATE_LIMITED', message: 'untrusted' } },
      }),
    { times: 1 },
  );
  await submit.click();
  await expect(form.getByRole('alert')).toContainText('尝试次数过多');
  await expect(form.locator('[aria-invalid=true]')).toHaveCount(0);
  await confirm.fill('different');
  await submit.click();
  await expectIssue(form, confirm, mismatch);
  await form.getByRole('button', { name: '取消' }).click();
  await page.getByRole('button', { name: '修改密码' }).click();
  await expect(next).toHaveValue('');
  await expect(form.getByRole('alert')).toHaveCount(0);
});
