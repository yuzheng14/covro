import { CODEX_COMPATIBILITY } from '../../src/codex/compatibility.js';
import { assessCodexCompatibility } from '../../src/shared/codex-compatibility.js';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReleaseChannel, UpdateRun, UpdateStatus } from '../../src/shared/updates';
import {
  chooseSelectOption,
  confirmCompatibility,
  controlRuntime,
  openNavigationDrawer,
  openSidebarSettings,
  selectInterfaceLocale,
} from './helpers';
const currentVersion = (
  JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
    version: string;
  }
).version;
const [major, minor] = currentVersion.split('.').map(Number);
const nextVersion = `${major}.${minor! + 1}.0`;
const developmentVersion = `${nextVersion}-dev.123`;

async function screenshot(page: Page, name: string) {
  if (!process.env.COVRO_SCREENSHOTS) return;
  await mkdir(process.env.COVRO_SCREENSHOTS, { recursive: true });
  await page.screenshot({ path: join(process.env.COVRO_SCREENSHOTS, name), fullPage: true });
}
async function updatesFixture(page: Page | BrowserContext, githubMethod = 'direct') {
  const state: UpdateStatus = {
    version: currentVersion,
    source: 'npm',
    codex: assessCodexCompatibility(CODEX_COMPATIBILITY, CODEX_COMPATIBILITY.recommended),
    supported: true,
    commit: '2a7c9d1e5432',
    settings: { channel: 'stable', automatic: false },
  };
  let candidateMetadata: unknown = CODEX_COMPATIBILITY;
  let restartVersion: string | null | undefined;
  let candidateRelease: { version: string; channel: ReleaseChannel } | undefined;
  let checkGate: Promise<void> | undefined;
  let checkError: string | undefined;
  const requests: { path: string; body: Record<string, unknown> }[] = [];
  let reload = false;
  let disconnected = false;
  await page.route('**/api/updates**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const body =
      request.method() === 'POST' ? (request.postDataJSON() as Record<string, unknown>) : {};
    requests.push({ path, body });
    if (path === '/api/updates' && disconnected) {
      await route.abort('connectionreset');
      return;
    }
    if (path.endsWith('/github-query') || path.endsWith('/github-query/probe')) {
      if (request.method() === 'POST') githubMethod = String(body.method);
      await route.fulfill({ json: { method: githubMethod } });
      return;
    }
    if (path.endsWith('/release-notes')) {
      const version = new URL(request.url()).searchParams.get('version');
      await route.fulfill({
        json: {
          version,
          method: githubMethod,
          state: 'missing',
          url: `https://github.com/yuzheng14/covro/releases/tag/v${version}`,
        },
      });
      return;
    }
    if (path.endsWith('/check')) {
      await checkGate;
      const channel = (body.channel as ReleaseChannel | undefined) ?? state.settings.channel;
      state.checkError = checkError;
      state.available = checkError
        ? undefined
        : {
            version: channel === 'dev' ? developmentVersion : nextVersion,
            channel,
            ...candidateRelease,
            requestedChannel: channel,
            downgrade: false,
            commit: '8fb09cabcdef',
            codex: assessCodexCompatibility(
              candidateMetadata,
              restartVersion === undefined ? state.codex.version : restartVersion,
            ),
            codexTarget: state.available?.codexTarget,
            codexError: state.available?.codexError,
          };
    }
    if (path.endsWith('/settings')) state.settings = body as unknown as UpdateStatus['settings'];
    if (path.endsWith('/run'))
      state.run = {
        id: String(body.clientOperationId),
        from: currentVersion,
        target: state.available!.version,
        channel: body.channel as ReleaseChannel,
        sourceChannel: state.available!.channel,
        phase: 'waiting',
        message: '等待执行中的任务、审批或输入结束',
        startedAt: Date.now(),
        updatedAt: Date.now(),
      };
    const result =
      reload && request.method() === 'GET' ? { ...state, version: nextVersion } : state;
    reload = false;
    await route.fulfill({ json: result });
  });
  return {
    state,
    requests,
    setRestart: (version: string | null) => {
      restartVersion = version;
    },
    setCandidate: (metadata: unknown) => {
      candidateMetadata = metadata;
    },
    setRelease: (release: typeof candidateRelease) => {
      candidateRelease = release;
    },
    setCheck: (gate?: Promise<void>, error?: string) => {
      checkGate = gate;
      checkError = error;
    },
    setCodex: (version: string | null) => {
      state.codex = assessCodexCompatibility(CODEX_COMPATIBILITY, version);
      if (state.available)
        state.available.codex = assessCodexCompatibility(candidateMetadata, version);
    },
    setDisconnected: (value: boolean) => {
      disconnected = value;
    },
    triggerReload: () => {
      reload = true;
    },
  };
}

const failedRun: UpdateRun = {
  id: 'failed-upgrade',
  from: currentVersion,
  target: nextVersion,
  channel: 'stable',
  sourceChannel: 'stable',
  phase: 'failed',
  message: 'npm install failed\n  stderr:\n\tregistry token: [REDACTED]\n',
  startedAt: 1,
  updatedAt: 2,
};

async function openUpdateFailure(page: Page, mobile = false) {
  await page.goto('/');
  await confirmCompatibility(page);
  if (mobile) await openNavigationDrawer(page);
  await page.getByRole('button', { name: 'Covro 更新', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await dialog.getByText('技术详情', { exact: true }).click();
  return dialog.locator('.copyable-technical-details');
}

test('shows the last rollback before a different candidate and separates the reported version', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 844 });
  const fixture = await updatesFixture(page);
  fixture.state.run = {
    ...failedRun,
    from: '0.24.0',
    target: '0.25.0',
    phase: 'rolledBack',
  };
  await page.goto('/');
  await confirmCompatibility(page);
  const dialog = await openSidebarSettings(page, 'updates');
  const result = dialog.locator('.update-last');
  await expect(result).toBeInViewport({ ratio: 1 });
  await expect(result.getByRole('status')).toContainText('0.24.0 → 0.25.0 · 已恢复上一版本');
  await expect(result).toContainText('服务最近报告的版本为 Covro ' + currentVersion);
  const check = dialog.getByRole('button', { name: '检查更新', exact: true });
  await check.press('Enter');
  await expect(dialog.locator('.update-available')).toContainText(nextVersion);
  await expect(result).toBeInViewport({ ratio: 1 });
  await expect(result).not.toContainText(nextVersion);
  await expect(result.locator('summary')).toBeInViewport();
  fixture.state.run = { ...failedRun, message: 'Recovery incomplete' };
  fixture.state.version = 'unknown';
  await check.press('Enter');
  await expect(result).toHaveAttribute('data-phase', 'failed');
  await expect(result.getByRole('status')).toContainText(nextVersion + ' · 升级失败');
  await expect(result).toContainText('未识别');
  await expect(result).not.toContainText('已恢复上一版本');
  await result.locator('summary').press('Enter');
  await expect(result.locator('pre')).toContainText('Recovery incomplete');
  expect(fixture.requests.filter((r) => /\/(run|settings|cancel)$/.test(r.path))).toHaveLength(0);
});

test('copies exactly the displayed upgrade diagnostics and pastes them into the composer', async ({
  page,
  context,
}) => {
  const fixture = await updatesFixture(page);
  const runtime = {
    node: '/example/bin/node',
    nodeVersion: '24.19.0',
    root: '/example/covro',
    entry: '/example/covro/bin/covro.mjs',
  };
  const target = { ...runtime, npmConfig: { userconfig: 'must-not-copy' } };
  fixture.state.run = { ...failedRun, runtime: { from: runtime, target } };
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const details = await openUpdateFailure(page);
  const text = (await details.locator('pre').textContent())!;
  const button = details.getByRole('button', { name: '复制详情', exact: true });
  await button.press('Enter');
  await expect(details.getByRole('status')).toHaveText('已复制');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(text);
  expect(copied).toContain(
    `Update ID: failed-upgrade\nPhase: failed\nCovro: ${currentVersion} → ${nextVersion}\nSource channel: stable\n\nError:\n${failedRun.message}`,
  );
  expect(copied).toContain(
    `Runtime:\n${JSON.stringify({ from: runtime, target: runtime }, null, 2)}`,
  );
  expect(copied).not.toMatch(/npmConfig|must-not-copy/);
  await page.getByRole('dialog').press('Escape');
  const composer = page.getByRole('textbox', { name: '任务内容', exact: true });
  await composer.press('ControlOrMeta+v');
  await expect(composer).toHaveValue(text);
});

test.describe('touch copying', () => {
  test.use({ viewport: { width: 320, height: 844 }, hasTouch: true, isMobile: true });

  test('reports unavailable and denied clipboard writes, then copies on retry', async ({
    page,
    context,
  }) => {
    const fixture = await updatesFixture(page);
    fixture.state.run = { ...failedRun, phase: 'rolledBack' };
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const details = await openUpdateFailure(page, true);
    const button = details.getByRole('button', { name: '复制详情', exact: true });
    const feedback = details.getByRole('status');
    for (const denied of [false, true]) {
      await page.evaluate((denied) => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: denied
            ? {
                writeText: async () => {
                  throw new DOMException('Fixture denial', 'NotAllowedError');
                },
              }
            : undefined,
        });
      }, denied);
      await button.tap();
      await expect(feedback).toHaveText('复制失败。请选中详情并手动复制。');
      await expect(details.locator('pre')).toBeVisible();
      await expect(details.locator('pre')).toHaveCSS('user-select', 'text');
    }
    await page.evaluate(() => Reflect.deleteProperty(navigator, 'clipboard'));
    await button.tap();
    await expect(feedback).toHaveText('已复制');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toBe(await details.locator('pre').textContent());
    expect(copied).toContain('Phase: rolledBack');
    expect(copied.endsWith(failedRun.message)).toBe(true);
  });
});

test('late clipboard results stay with their original error and repeated clicks share one write', async ({
  page,
}) => {
  const fixture = await updatesFixture(page);
  fixture.state.run = failedRun;
  const details = await openUpdateFailure(page);
  await page.evaluate(() => {
    const writes: Array<() => void> = [];
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => new Promise<void>((resolve) => writes.push(resolve)) },
    });
    Object.defineProperty(window, 'diagnosticFixtureWrites', { value: writes });
  });
  const button = details.getByRole('button', { name: '复制详情', exact: true });
  await button.dblclick();
  const count = () =>
    page.evaluate(
      () => (Reflect.get(window, 'diagnosticFixtureWrites') as Array<() => void>).length,
    );
  expect(await count()).toBe(1);

  fixture.state.run = { ...failedRun, id: 'next-error', message: 'The next update failed.' };
  await page.getByRole('button', { name: '检查更新', exact: true }).click();
  await expect(details).not.toHaveAttribute('open');
  await details.getByText('技术详情', { exact: true }).click();
  await expect(details.locator('pre')).toContainText('The next update failed.');
  await button.click();
  expect(await count()).toBe(2);
  const finish = (index: number) =>
    page.evaluate((index) => {
      (Reflect.get(window, 'diagnosticFixtureWrites') as Array<() => void>)[index]!();
    }, index);
  await finish(0);
  await expect(details.getByRole('status')).toBeEmpty();
  await page.getByRole('dialog').press('Escape');
  await finish(1);
  await page.getByRole('button', { name: 'Covro 更新', exact: true }).click();
  await expect(details.getByRole('status')).toHaveText('已复制');
});

for (const channel of ['beta', 'dev'] as const) {
  for (const viewport of [
    { name: 'desktop', width: 1440, height: 1100 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    test(`${viewport.name}: ${channel} displays and installs a stable candidate while keeping its subscription`, async ({
      page,
    }) => {
      const fixture = await updatesFixture(page);
      fixture.state.settings.channel = channel;
      fixture.state.settings.automatic = true;
      fixture.setRelease({ version: nextVersion, channel: 'stable' });
      await page.setViewportSize(viewport);
      await page.goto('/');
      await confirmCompatibility(page);
      if (viewport.name === 'mobile') await openNavigationDrawer(page);
      await page.getByRole('button', { name: 'Covro 更新', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: '设置', exact: true });
      const selector = dialog.getByRole('combobox', { name: '版本渠道' });
      await expect(selector).toHaveText(channel === 'beta' ? '预览版' : '开发版');
      await dialog.getByRole('button', { name: '检查更新', exact: true }).click();
      await expect(dialog.locator('.update-available')).toContainText(nextVersion);
      await expect(dialog.locator('.update-available')).toContainText('稳定版');
      await expect(dialog.locator('.update-source')).toContainText('latest');
      await expect(dialog).toContainText(channel === 'dev' ? '不接收预览版' : '保留预览版订阅');
      await screenshot(page, `issue-207-${channel}-${viewport.name}.png`);
      // Stable candidates retain the same Codex gates as channel-specific candidates.
      fixture.setCandidate({ recommended: '99.0.0', verified: ['99.0.0'], unsupported: [] });
      await dialog.getByRole('button', { name: '检查更新', exact: true }).click();
      await expect(dialog).toContainText('该候选不符合自动升级条件');
      const upgrade = dialog.getByRole('button', { name: '升级并重启', exact: true });
      await expect(upgrade).toBeDisabled();
      await dialog.getByRole('checkbox', { name: '允许尝试未验证的 Codex 组合' }).check();
      await upgrade.click();
      await expect(dialog).toContainText('等待任务空闲');
      await expect(selector).toHaveText(channel === 'beta' ? '预览版' : '开发版');
      await expect(dialog.locator('.update-progress')).toContainText('稳定版');
      const runs = fixture.requests.filter((request) => request.path.endsWith('/run'));
      expect(runs).toHaveLength(1);
      expect(runs[0]!.body.channel).toBe(channel);
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
    });
  }
}
test.beforeEach(async ({ request }) => {
  await controlRuntime(request, { reset: true });
});

for (const viewport of [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(`${viewport.name}: channel, automatic updates and persistent waiting/rollback results`, async ({
    page,
  }) => {
    const fixture = await updatesFixture(page);
    await page.setViewportSize(viewport);
    await page.goto('/');
    await confirmCompatibility(page);
    if (viewport.name === 'mobile') await openNavigationDrawer(page);
    await page.getByRole('button', { name: 'Covro 更新', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '设置', exact: true });
    await expect(dialog).toBeVisible();
    const channel = dialog.getByRole('combobox', { name: '版本渠道' });
    await channel.click();
    await expect(page.getByRole('option', { name: '稳定版', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await screenshot(page, `select-updates-${viewport.name}-menu.png`);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeVisible();
    await expect(channel).toBeFocused();
    await chooseSelectOption(page, channel, '开发版');
    await expect(dialog).toContainText(developmentVersion);
    await dialog.getByRole('switch', { name: '空闲时自动升级' }).click();
    await expect(dialog.getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await screenshot(page, `update-${viewport.name}-available.png`);
    await dialog.getByRole('button', { name: '升级并重启', exact: true }).click();
    await expect(dialog).toContainText('等待任务空闲');
    expect(fixture.requests.filter((request) => request.path.endsWith('/run'))).toHaveLength(1);
    await dialog.locator('.update-progress').scrollIntoViewIfNeeded();
    await screenshot(page, `update-${viewport.name}-waiting.png`);
    fixture.state.run = {
      ...fixture.state.run!,
      phase: 'rolledBack',
      message: '新版启动验证失败，已恢复上一版本，配置和操作记录保持完整',
    };
    await expect(dialog).toContainText('已恢复上一版本', { timeout: 10_000 });
    await dialog.locator('.update-progress').scrollIntoViewIfNeeded();
    await screenshot(page, `update-${viewport.name}-rollback.png`);
    expect(fixture.requests.filter((request) => request.path.endsWith('/run'))).toHaveLength(1);
    if (viewport.name === 'mobile')
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
  });
}

for (const viewport of [
  { name: 'desktop', width: 1440, height: 1000 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(`${viewport.name}: both settings entrances share the pending check and its release notes`, async ({
    page,
  }) => {
    const fixture = await updatesFixture(page);
    let completeCheck!: () => void;
    fixture.setCheck(new Promise<void>((resolve) => (completeCheck = resolve)));
    await page.setViewportSize(viewport);
    await page.goto('/');
    await confirmCompatibility(page);
    const dialog = await openSidebarSettings(page, 'updates');
    const section = dialog.getByRole('region', { name: '更新', exact: true });
    const shortcut = page.getByRole('button', { name: 'Covro 更新', exact: true });
    await expect(dialog.getByRole('heading', { name: '更新', exact: true })).toBeVisible();
    await expect(page.locator('dialog[open]')).toHaveCount(1);
    await screenshot(page, `settings-394-${viewport.name}-regular-entry.png`);
    await section.getByRole('button', { name: '检查更新', exact: true }).click();
    await expect(section.getByRole('button', { name: '正在检查更新…' })).toBeDisabled();
    await openSidebarSettings(page, 'service');
    await expect(section).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await shortcut.click();
    await expect(section.getByRole('button', { name: '正在检查更新…' })).toBeDisabled();
    completeCheck();
    await section.locator('.update-notes summary').click();
    await expect(section.getByRole('region', { name: '发布说明', exact: true })).toContainText(
      '未找到此版本对应的 GitHub Release',
    );
    await page.keyboard.press('Escape');
    if (viewport.name === 'mobile') await openNavigationDrawer(page);
    await expect(shortcut).toHaveAttribute('data-update-available', 'true');
    await screenshot(page, `settings-394-${viewport.name}-brand-entry.png`);
    await shortcut.click();
    await expect(section.locator('.update-available')).toContainText(nextVersion);
    await expect
      .poll(() => fixture.requests.filter(({ path }) => path.endsWith('/check')).length)
      .toBe(1);
    expect(fixture.requests.filter(({ path }) => path.endsWith('/release-notes'))).toHaveLength(1);
    expect(fixture.requests.filter(({ path }) => path.endsWith('/settings'))).toHaveLength(0);
    await screenshot(page, `settings-394-${viewport.name}-shortcut.png`);

    await page.keyboard.press('Escape');
    await expect(shortcut).toBeFocused();
    if (viewport.name === 'desktop') {
      await page.locator('.navigation-toggle').click();
      await expect(shortcut).toHaveClass(/navigation-update/);
      await expect(shortcut).toHaveAttribute('data-update-available', 'true');
      await screenshot(page, 'settings-394-desktop-collapsed-entry.png');
      await shortcut.click();
      await expect(section.locator('.update-available')).toContainText(nextVersion);
      await expect(page.locator('#workspace-navigation')).toHaveAttribute('data-expanded', 'false');
      await screenshot(page, 'settings-394-desktop-collapsed-shortcut.png');
      expect(fixture.requests.filter(({ path }) => path.endsWith('/release-notes'))).toHaveLength(
        1,
      );
    } else {
      await expect(page.locator('#workspace-navigation')).toHaveAttribute('data-open', 'true');
    }
  });
}

test('observes the same upgrade across tabs, while hidden and after an interrupted connection', async ({
  page,
  context,
}) => {
  const fixture = await updatesFixture(context);
  await page.goto('/');
  await confirmCompatibility(page);
  const dialog = await openSidebarSettings(page, 'updates');
  await dialog.getByRole('button', { name: '检查更新', exact: true }).click();
  await dialog.getByRole('button', { name: '升级并重启', exact: true }).click();
  const progress = dialog.locator('.update-progress');
  await expect(progress).toHaveAttribute('data-phase', 'waiting');

  const other = await context.newPage();
  await other.goto('/');
  const shortcut = other.getByRole('button', { name: 'Covro 更新', exact: true });
  await expect(shortcut).toHaveAttribute('data-update-available', 'true');
  await shortcut.hover();
  await expect(other.getByRole('tooltip')).toContainText('更新中');
  await shortcut.click();
  const otherDialog = other.locator('.sidebar-settings-dialog[open]');
  await expect(otherDialog.locator('.update-progress')).toHaveAttribute('data-phase', 'waiting');

  await page.bringToFront();
  await openSidebarSettings(page, 'general');
  fixture.setDisconnected(true);
  fixture.state.run = { ...fixture.state.run!, phase: 'installing', updatedAt: Date.now() };
  await openSidebarSettings(page, 'updates');
  await expect(dialog.getByRole('alert')).toContainText('连接暂时中断');
  fixture.setDisconnected(false);
  await expect(progress).toHaveAttribute('data-phase', 'installing');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await screenshot(page, 'settings-394-installing.png');

  await openSidebarSettings(page, 'service');
  fixture.state.run = {
    ...fixture.state.run!,
    phase: 'failed',
    updatedAt: Date.now(),
    message: 'Fixture: candidate installation failed.',
  };
  await expect(otherDialog.locator('.update-progress')).toHaveAttribute('data-phase', 'failed');
  await openSidebarSettings(page, 'updates');
  await expect(progress).toHaveAttribute('data-phase', 'failed');
  await progress.getByText('技术详情', { exact: true }).click();
  await expect(progress.getByRole('button', { name: '复制详情' })).toBeVisible();
  await screenshot(page, 'settings-394-failure.png');
  expect(fixture.requests.filter(({ path }) => path.endsWith('/run'))).toHaveLength(1);
});

test('the automatic-update switch keeps the saved value through a rejection and reconciles a lost reply', async ({
  page,
}) => {
  const fixture = await updatesFixture(page);
  let rejectSave!: () => void;
  const saving = new Promise<void>((resolve) => {
    rejectSave = resolve;
  });
  let writes = 0;
  await page.route('**/api/updates/settings', async (route) => {
    writes++;
    if (writes === 1) {
      await saving;
      await route.fulfill({
        status: 409,
        json: {
          error: { code: 'UPDATE_PLAN_FIXED', message: '升级事务已开始，请等待完成后更改设置' },
        },
      });
      return;
    }
    fixture.state.settings = route.request().postDataJSON();
    await route.abort('connectionreset');
  });

  await page.goto('/');
  await confirmCompatibility(page);
  const open = page.getByRole('button', { name: 'Covro 更新', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  const automatic = dialog.getByRole('switch', { name: '空闲时自动升级', exact: true });
  await expect(automatic).toBeEnabled();
  await dialog.getByRole('combobox', { name: '版本渠道' }).focus();
  await page.keyboard.press('Tab');
  await expect(automatic).toBeFocused();
  await page.keyboard.press('Space');
  await expect(dialog.getByText('正在保存…', { exact: true })).toBeVisible();
  await expect(automatic).toBeDisabled();
  await expect(automatic).not.toBeChecked();
  await page.keyboard.press('Space');
  await expect(automatic).toBeFocused();
  expect(writes).toBe(1);

  rejectSave();
  await expect(dialog.getByRole('alert')).toContainText('请求失败（UPDATE_PLAN_FIXED）');
  await expect(automatic).toBeEnabled();
  await expect(automatic).not.toBeChecked();
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(automatic).toBeChecked();

  await page.keyboard.press('Escape');
  await open.click();
  await expect(automatic).toBeChecked();
  expect(writes).toBe(2);
});

test('new server version reloads the UI once and restores the tab draft and pasted image without submitting it', async ({
  page,
}) => {
  const fixture = await updatesFixture(page);
  let submissions = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/(turns|steer)$/.test(new URL(request.url()).pathname))
      submissions++;
  });
  await page.goto('/');
  await confirmCompatibility(page);
  const input = page.locator('.composer-box textarea');
  await expect(input).toBeEnabled();
  await input.fill('升级后继续处理这份草稿，保留图片。');
  await input.evaluate((element) => {
    const bytes = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
      ),
      (value) => value.charCodeAt(0),
    );
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'draft.png', { type: 'image/png' }));
    element.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  });
  await expect(page.locator('.composer-images img')).toHaveCount(1);
  const loaded = page.waitForEvent('load');
  fixture.triggerReload();
  await loaded;
  await expect(input).toHaveValue('升级后继续处理这份草稿，保留图片。');
  await expect(page.locator('.composer-images img')).toHaveCount(1);
  expect(submissions).toBe(0);
});

for (const viewport of [
  { name: 'desktop', width: 1440, height: 1100 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(`${viewport.name}: compatibility blocks unknown/unsupported candidates and requires a fresh exact confirmation`, async ({
    page,
  }) => {
    const fixture = await updatesFixture(page);
    fixture.state.settings.automatic = true;
    await page.setViewportSize(viewport);
    await page.goto('/');
    await confirmCompatibility(page);
    if (viewport.name === 'mobile') await openNavigationDrawer(page);
    await page.getByRole('button', { name: 'Covro 更新', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '设置', exact: true });
    const currentCodex = dialog.getByRole('region', { name: '正在运行的 Codex', exact: true });
    await expect(currentCodex).toContainText(CODEX_COMPATIBILITY.recommended);
    await expect(currentCodex).toContainText('已验证');
    fixture.setCandidate(undefined);
    await dialog.getByRole('button', { name: '检查更新', exact: true }).click();
    const candidate = dialog.getByRole('region', { name: '目标版本兼容性', exact: true });
    const upgrade = dialog.getByRole('button', { name: '升级并重启', exact: true });
    await expect(candidate).toContainText('无法确认 Codex 版本或兼容声明');
    await expect(upgrade).toBeDisabled();
    await screenshot(page, `codex-${viewport.name}-missing-metadata.png`);
    const unsupported = {
      recommended: '99.0.0',
      verified: ['99.0.0'],
      unsupported: [
        { version: CODEX_COMPATIBILITY.recommended, reason: '示例：该组合明确不受支持' },
      ],
    };
    fixture.setCandidate(unsupported);
    await dialog.getByRole('button', { name: '检查更新', exact: true }).click();
    await expect(candidate).toContainText('明确不支持');
    await expect(upgrade).toBeDisabled();
    await expect(dialog.getByRole('checkbox', { name: '允许尝试未验证的 Codex 组合' })).toHaveCount(
      0,
    );
    await candidate.scrollIntoViewIfNeeded();
    await screenshot(page, `codex-${viewport.name}-unsupported.png`);
    const unverified = { ...unsupported, unsupported: [] };
    fixture.setCandidate(unverified);
    await dialog.getByRole('button', { name: '检查更新', exact: true }).click();
    await expect(candidate).toContainText('尚未验证');
    const consent = dialog.getByRole('checkbox', { name: '允许尝试未验证的 Codex 组合' });
    await expect(upgrade).toBeDisabled();
    await consent.check();
    await expect(upgrade).toBeEnabled();
    fixture.setCodex('0.162.1');
    await expect(candidate).toContainText('0.162.1', { timeout: 10_000 });
    await expect(consent).not.toBeChecked();
    await expect(upgrade).toBeDisabled();
    fixture.setCodex('0.163.0');
    await dialog.getByRole('button', { name: '检查更新', exact: true }).click();
    await expect(candidate).toContainText('Codex 0.163.0');
    await expect(consent).not.toBeChecked();
    await consent.check();
    await expect(upgrade).toBeEnabled();
    await screenshot(page, `codex-${viewport.name}-confirmed.png`);
    expect(fixture.requests.filter((request) => request.path.endsWith('/run'))).toHaveLength(0);
    await upgrade.click();
    await expect(dialog).toContainText('等待任务空闲');
    const runs = fixture.requests.filter((request) => request.path.endsWith('/run'));
    expect(runs).toHaveLength(1);
    expect(runs[0]!.body.codexConfirmation).toEqual({ version: '0.163.0', target: nextVersion });
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
  });
}

test('unknown configured Codex blocks managed upgrades even when the candidate declares compatible versions', async ({
  page,
}) => {
  const fixture = await updatesFixture(page);
  fixture.setCodex(null);
  await page.goto('/');
  await confirmCompatibility(page);
  await page.getByRole('button', { name: 'Covro 更新', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await dialog.getByRole('button', { name: '检查更新', exact: true }).click();
  await expect(dialog.getByRole('region', { name: '目标版本兼容性', exact: true })).toContainText(
    '无法确认 Codex 版本或兼容声明',
  );
  await expect(dialog.getByRole('button', { name: '升级并重启', exact: true })).toBeDisabled();
  await screenshot(page, 'codex-desktop-unknown-runtime.png');
  expect(fixture.requests.filter((request) => request.path.endsWith('/run'))).toHaveLength(0);
});

async function serveReleaseNotes(page: Page, method = 'direct') {
  const requested: string[] = [];
  await page.route('**/api/updates/release-notes?**', async (route) => {
    const version = new URL(route.request().url()).searchParams.get('version')!;
    requested.push(version);
    await route.fulfill({
      json: {
        version,
        method,
        state: 'available',
        body: `## ${method} · ${version}`,
        url: `https://github.com/yuzheng14/covro/releases/tag/v${version}`,
      },
    });
  });
  return requested;
}

async function expectRelease(dialog: Locator, label: string, version: string, method = 'direct') {
  const notes = dialog.locator('.update-notes');
  await expect(notes.locator('summary')).toContainText(`${label} ${version}`);
  await expect(notes.getByRole('heading')).toHaveText(`${method} · ${version}`);
  await expect(notes.getByRole('link', { name: '在 GitHub 查看' })).toHaveAttribute(
    'href',
    `https://github.com/yuzheng14/covro/releases/tag/v${version}`,
  );
}

for (const method of ['direct', 'cli']) {
  test(`${method}: release notes after restart follow the installed version, then the checked candidate`, async ({
    page,
  }) => {
    const fixture = await updatesFixture(page, method);
    fixture.state.settings.automatic = true;
    fixture.state.run = {
      ...failedRun,
      id: 'completed',
      from: '0.1.0',
      target: currentVersion,
      phase: 'succeeded',
      committed: true,
      automatic: { revision: 'fixture' },
      message: 'Updated',
    };
    const requested = await serveReleaseNotes(page, method);
    await page.goto('/');
    await confirmCompatibility(page);
    const dialog = await openSidebarSettings(page, 'updates');
    const notes = dialog.locator('.update-notes');
    const summary = notes.locator('summary');
    await expect(summary).toContainText('已安装 ' + currentVersion);
    await expect(dialog.getByRole('combobox', { name: 'GitHub 查询方式' })).toBeVisible();
    await expect(notes.getByRole('combobox', { includeHidden: true })).toHaveCount(0);
    if (method === 'cli')
      await expect(dialog.locator('.update-github-probe')).toContainText('已通过认证');
    expect(requested).toEqual([]);
    await summary.click();
    await expectRelease(dialog, '已安装', currentVersion, method);
    await expect(dialog.locator('.update-actions, .update-available')).toHaveCount(0);
    expect(requested).toEqual([currentVersion]);
    expect(fixture.requests.some((r) => r.path.endsWith('/check'))).toBe(false);

    const check = dialog.getByRole('button', { name: '检查更新', exact: true });
    fixture.setRelease({ version: currentVersion, channel: 'stable' });
    await check.click();
    await expectRelease(dialog, '渠道最新', currentVersion, method);
    await expect(dialog.locator('.update-actions')).toHaveCount(0);
    fixture.setRelease({ version: nextVersion, channel: 'stable' });
    await check.click();
    await expectRelease(dialog, '渠道最新', nextVersion, method);
    await expect(dialog.getByRole('button', { name: '升级并重启', exact: true })).toBeEnabled();
    expect(fixture.requests.filter((r) => /\/(run|settings|cancel)$/.test(r.path))).toHaveLength(0);
  });
}

test('manual plan notes ignore another channel and fall back to the installation after cancellation', async ({
  page,
}) => {
  const fixture = await updatesFixture(page);
  fixture.state.available = {
    version: developmentVersion,
    requestedChannel: 'dev',
    channel: 'dev',
    downgrade: false,
    codex: fixture.state.codex,
  };
  fixture.state.run = { ...failedRun, phase: 'waiting', message: 'Waiting' };
  const requested = await serveReleaseNotes(page);
  await page.clock.install();
  await page.goto('/');
  await confirmCompatibility(page);
  const dialog = await openSidebarSettings(page, 'updates');
  await dialog.locator('.update-notes summary').click();
  await expectRelease(dialog, '当前计划', nextVersion);
  fixture.state.run = { ...fixture.state.run, phase: 'cancelled' };
  await page.clock.fastForward(5000);
  await expectRelease(dialog, '已安装', currentVersion);
  expect(requested).toEqual([nextVersion, currentVersion]);
  await expect(dialog.locator('.update-actions, .update-available')).toHaveCount(0);
});

test('an unknown version skips tag lookup while CLI authentication and release retries stay independent', async ({
  page,
}) => {
  const fixture = await updatesFixture(page, 'cli');
  fixture.state.version = 'unknown';
  let probes = 0;
  await page.route('**/api/updates/github-query/probe', async (route) => {
    probes++;
    await route.fulfill({
      json: { method: 'cli', reason: probes === 1 ? 'cliNotLoggedIn' : undefined },
    });
  });
  const queries: URLSearchParams[] = [];
  await page.route('**/api/updates/release-notes?**', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    queries.push(query);
    await route.fulfill({
      json: {
        method: 'cli',
        version: currentVersion,
        url: `https://github.com/yuzheng14/covro/releases/tag/v${currentVersion}`,
        ...(query.get('refresh') === '1'
          ? { state: 'available', body: 'Recovered' }
          : { state: 'error', reason: 'unavailable' }),
      },
    });
  });
  await page.clock.install();
  await page.goto('/');
  await confirmCompatibility(page);
  const dialog = await openSidebarSettings(page, 'updates');
  const probe = dialog.locator('.update-github-probe');
  const notes = dialog.locator('.update-notes');
  await notes.locator('summary').click();
  await expect(notes).toContainText('无法识别 Covro 版本');
  await expect(notes.getByRole('link')).toHaveCount(0);
  await expect(probe).toContainText('未登录');
  await probe.getByRole('button', { name: '重试' }).click();
  await expect(probe).toContainText('已通过认证');
  expect(queries).toHaveLength(0);
  fixture.state.version = currentVersion;
  await page.clock.fastForward(5000);
  await expect(notes).toContainText('GitHub CLI 查询失败');
  await notes.getByRole('button', { name: '重试' }).click();
  await expect(notes).toContainText('Recovered');
  expect(queries.map((query) => query.toString())).toEqual([
    `version=${currentVersion}`,
    `version=${currentVersion}&refresh=1`,
  ]);
  expect(probes).toBe(2);
});

async function openReleaseNotes(page: Page, mobile = false) {
  await page.goto('/');
  await confirmCompatibility(page);
  if (mobile) await openNavigationDrawer(page);
  await page.getByRole('button', { name: 'Covro 更新', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '设置', exact: true });
  await dialog.getByRole('button', { name: '检查更新', exact: true }).click();
  await dialog.locator('.update-notes summary').click();
  return dialog;
}

test('switches GitHub query methods without letting late release notes replace the current result', async ({
  page,
}) => {
  const fixture = await updatesFixture(page);
  const queries: string[] = [];
  let method = 'direct';
  let writes = 0;
  let finishSave!: () => void;
  const saving = new Promise<void>((resolve) => (finishSave = resolve));
  let releasePrevious!: () => void;
  const previous = new Promise<void>((resolve) => {
    releasePrevious = resolve;
  });
  await page.route('**/api/updates/github-query', async (route) => {
    if (route.request().method() === 'POST') {
      writes++;
      await saving;
      method = route.request().postDataJSON().method;
      if (writes === 2) {
        await route.abort('connectionreset');
        return;
      }
    }
    await route.fulfill({ json: { method } });
  });
  await page.route('**/api/updates/release-notes?**', async (route) => {
    const source = method;
    const version = new URL(route.request().url()).searchParams.get('version')!;
    queries.push(source);
    if (queries.length === 1) await previous;
    await route
      .fulfill({
        json: {
          method: source,
          version,
          url: `https://github.com/yuzheng14/covro/releases/tag/v${version}`,
          ...(source === 'cli'
            ? { state: 'available', body: '## Notes from GitHub CLI' }
            : { state: 'error', reason: 'rateLimited' }),
        },
      })
      .catch(() => {});
  });
  const dialog = await openReleaseNotes(page);
  const select = dialog.getByRole('combobox', { name: 'GitHub 查询方式' });
  const notes = dialog.getByRole('region', { name: '发布说明', exact: true });
  await expect(select).toHaveText('直接查询');
  await expect.poll(() => queries).toEqual(['direct']);
  await select.click();
  await page.getByRole('option', { name: 'GitHub CLI', exact: true }).click();
  await expect(select).toBeDisabled();
  await openSidebarSettings(page, 'service');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Covro 更新', exact: true }).click();
  await expect(select).toBeDisabled();
  expect(writes).toBe(1);
  finishSave();
  await expect(notes).toContainText('Notes from GitHub CLI');
  await notes.scrollIntoViewIfNeeded();
  await screenshot(page, 'settings-394-github-cli.png');
  releasePrevious();
  await select.click();
  await page.getByRole('option', { name: '直接查询', exact: true }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(select).toContainText('直接查询');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(notes).toContainText('GitHub 请求已被限流');
  expect(queries).toEqual(['direct', 'cli', 'direct']);
  expect(writes).toBe(2);
  await dialog.getByRole('button', { name: '升级并重启', exact: true }).click();
  expect(fixture.requests.filter((request) => request.path.endsWith('/run'))).toHaveLength(1);
});

for (const viewport of [
  { name: 'desktop', width: 1440, height: 1100 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(`${viewport.name}: long release notes render Markdown safely in the settings scroll area`, async ({
    page,
  }) => {
    await updatesFixture(page);
    await page.setViewportSize(viewport);
    await page.route('**/api/updates/release-notes?**', async (route) => {
      const version = new URL(route.request().url()).searchParams.get('version');
      await route.fulfill({
        json: {
          version,
          method: 'direct',
          state: 'available',
          url: `https://github.com/yuzheng14/covro/releases/tag/v${version}`,
          body:
            '## New features\n\n- **Read release notes** before updating.\n- Keep notes matched to the selected version.\n\n[Read the guide](docs/releases.md) · [Issue #225](https://github.com/yuzheng14/covro/issues/225)\n\n### Fixes\n\n' +
            Array.from(
              { length: 20 },
              (_, i) => `- Improvement ${i + 1}: ${'Long release description. '.repeat(8)}`,
            ).join('\n') +
            '\n\n| Area | Change |\n| --- | --- |\n| Updates | Version-specific notes |\n\n```sh\ncovro update\n```\n\n<script>window.releaseUnsafe = true</script>\n\n[Unsafe](javascript:alert%281%29)',
        },
      });
    });
    const dialog = await openReleaseNotes(page, viewport.name === 'mobile');
    const notes = dialog.getByRole('region', { name: '发布说明', exact: true });
    const content = notes.getByRole('region', { name: '发布说明正文', exact: true });
    await expect(content.getByRole('heading', { name: 'New features', exact: true })).toBeVisible();
    await expect(content.locator('strong')).toContainText('Read release notes');
    await expect(notes.getByRole('link', { name: '在 GitHub 查看' })).toHaveAttribute(
      'href',
      `https://github.com/yuzheng14/covro/releases/tag/v${nextVersion}`,
    );
    await expect(content.getByRole('link', { name: 'Read the guide' })).toHaveAttribute(
      'href',
      `https://github.com/yuzheng14/covro/blob/v${nextVersion}/docs/releases.md`,
    );
    await expect(content.locator('script')).toHaveCount(0);
    await expect(content.getByRole('link', { name: 'Unsafe', exact: true })).toHaveAttribute(
      'href',
      '',
    );
    await expect(content.getByRole('table')).toBeAttached();
    expect(
      await content.evaluate((element) => {
        const scroller = element.closest('.settings-content')!;
        return (
          scroller.scrollHeight > scroller.clientHeight &&
          element.scrollHeight <= element.clientHeight + 1
        );
      }),
    ).toBe(true);
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await notes.scrollIntoViewIfNeeded();
    await screenshot(page, `release-notes-${viewport.name}.png`);
    await expect(dialog.getByRole('button', { name: '升级并重启', exact: true })).toBeEnabled();
  });
}

test('release-note failures and empty releases can retry without blocking an upgrade', async ({
  page,
}) => {
  const fixture = await updatesFixture(page);
  let state: 'missing' | 'empty' | 'rateLimited' | 'network' | 'available' = 'missing';
  const queries: URLSearchParams[] = [];
  await page.route('**/api/updates/release-notes?**', async (route) => {
    const query = new URL(route.request().url()).searchParams;
    queries.push(query);
    if (state === 'network') {
      await route.abort('failed');
      return;
    }
    await route.fulfill({
      json: {
        version: query.get('version'),
        method: 'direct',
        url: `https://github.com/yuzheng14/covro/releases/tag/v${nextVersion}`,
        ...(state === 'rateLimited'
          ? { state: 'error', reason: 'rateLimited' }
          : { state, body: '## Recovered release notes' }),
      },
    });
  });
  const dialog = await openReleaseNotes(page);
  const notes = dialog.getByRole('region', { name: '发布说明', exact: true });
  const upgrade = dialog.getByRole('button', { name: '升级并重启', exact: true });
  for (const [next, text] of [
    ['empty', '未找到此版本对应的 GitHub Release'],
    ['rateLimited', '尚未填写说明'],
    ['network', '已被限流'],
    ['available', '加载失败'],
  ] as const) {
    await expect(notes).toContainText(text);
    await expect(upgrade).toBeEnabled();
    await notes.scrollIntoViewIfNeeded();
    await screenshot(page, `release-notes-${state}.png`);
    state = next;
    await notes.getByRole('button', { name: '重试', exact: true }).click();
  }
  await expect(
    notes.getByRole('heading', { name: 'Recovered release notes', exact: true }),
  ).toBeVisible();
  expect(queries).toHaveLength(5);
  expect(queries.slice(1).every((query) => query.get('refresh') === '1')).toBe(true);
  await upgrade.click();
  expect(fixture.requests.filter((request) => request.path.endsWith('/run'))).toHaveLength(1);
});

test('channel and same-channel target changes discard late release-note responses', async ({
  page,
}) => {
  const fixture = await updatesFixture(page);
  let releaseOld: (() => void) | undefined;
  const oldResponse = new Promise<void>((resolve) => {
    releaseOld = resolve;
  });
  const requested: string[] = [];
  await page.route('**/api/updates/release-notes?**', async (route) => {
    const version = new URL(route.request().url()).searchParams.get('version')!;
    requested.push(version);
    if (version === nextVersion) await oldResponse;
    await route
      .fulfill({
        json: {
          version,
          method: 'direct',
          state: 'available',
          url: `https://github.com/yuzheng14/covro/releases/tag/v${version}`,
          body: `## Notes for ${version}`,
        },
      })
      .catch(() => {});
  });
  const dialog = await openReleaseNotes(page);
  const notes = dialog.getByRole('region', { name: '发布说明', exact: true });
  await expect(notes).toContainText('正在加载发布说明');
  await expect(dialog.getByRole('button', { name: '升级并重启', exact: true })).toBeEnabled();
  await notes.scrollIntoViewIfNeeded();
  await screenshot(page, 'release-notes-loading.png');
  await chooseSelectOption(page, dialog.getByRole('combobox', { name: '版本渠道' }), '开发版');
  await expect(
    notes.getByRole('heading', { name: `Notes for ${developmentVersion}`, exact: true }),
  ).toBeVisible();
  releaseOld!();
  const changed = `${nextVersion}-dev.124`;
  fixture.state.available = { ...fixture.state.available!, version: changed };
  await expect(
    notes.getByRole('heading', { name: `Notes for ${changed}`, exact: true }),
  ).toBeVisible({ timeout: 10_000 });
  await expect(
    notes.getByRole('heading', { name: `Notes for ${nextVersion}`, exact: true }),
  ).toHaveCount(0);
  await expect(notes.getByRole('link', { name: '在 GitHub 查看' })).toHaveAttribute(
    'href',
    `https://github.com/yuzheng14/covro/releases/tag/v${changed}`,
  );
  expect(requested).toEqual([nextVersion, developmentVersion, changed]);
  await screenshot(page, 'release-notes-changed-target.png');
});

for (const locale of ['zh-Hans', 'en', 'ja', 'ko']) {
  for (const viewport of [
    { name: 'desktop', width: 1440, height: 1100 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    test(`${viewport.name}: ${locale} same-version Node migration, actual source and diagnostics`, async ({
      page,
    }) => {
      const strings = JSON.parse(
        readFileSync(
          new URL(`../../src/web/i18n/locales/${locale}/updates.json`, import.meta.url),
          'utf8',
        ),
      ) as Record<string, string>;
      const common = JSON.parse(
        readFileSync(
          new URL(`../../src/web/i18n/locales/${locale}/common.json`, import.meta.url),
          'utf8',
        ),
      ) as Record<string, string>;
      const fixture = await updatesFixture(page);
      fixture.setRelease({ version: currentVersion, channel: 'stable' });
      const current = {
        node: '/opt/node-a/bin/node',
        nodeVersion: '24.19.0',
        root: '/opt/node-a/lib/node_modules/@covro/covro',
        entry: '/opt/node-a/lib/node_modules/@covro/covro/bin/covro.mjs',
      };
      const target = {
        node: '/opt/node-b/bin/node',
        nodeVersion: '24.22.1',
        root: '/opt/node-b/lib/node_modules/@covro/covro',
        entry: '/opt/node-b/lib/node_modules/@covro/covro/bin/covro.mjs',
      };
      fixture.state.runtime = { current, target, migration: true };
      await page.setViewportSize(viewport);
      await page.goto('/');
      await confirmCompatibility(page);
      await selectInterfaceLocale(page, locale);
      await page.getByRole('button', { name: common.covro_updates, exact: true }).click();
      const dialog = page.locator('.sidebar-settings-dialog[open] .update-settings');
      await dialog.getByRole('button', { name: strings.check_for_updates, exact: true }).click();
      const migrate = dialog.getByRole('button', {
        name: strings.migrate_and_restart,
        exact: true,
      });
      await expect(migrate).toBeEnabled();
      await dialog.getByText(strings.installation_source!, { exact: true }).click();
      await expect(dialog.locator('.update-runtime')).toContainText(target.entry);
      await screenshot(page, `node-${locale}-${viewport.name}-migration.png`);
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
      await migrate.scrollIntoViewIfNeeded();
      await screenshot(page, `node-${locale}-${viewport.name}-action.png`);
      await migrate.click();
      expect(fixture.requests.filter((request) => request.path.endsWith('/run'))).toHaveLength(1);
      fixture.state.run = {
        ...fixture.state.run!,
        phase: 'succeeded',
        committed: true,
        runtime: { from: current, target, actual: target },
      };
      fixture.state.runtime = { current: target, migration: false };
      await expect(dialog.locator('.update-progress')).toContainText(strings.update_successful!, {
        timeout: 10_000,
      });
      await expect(dialog.locator('.update-runtime')).toContainText('24.22.1');
      await dialog.locator('.update-progress').scrollIntoViewIfNeeded();
      await screenshot(page, `node-${locale}-${viewport.name}-succeeded.png`);
      fixture.state.runtime.error =
        '目标 npm 的全局 Covro 入口缺失；请在目标终端执行 npm install -g @covro/covro。';
      await expect(dialog.getByRole('alert')).toContainText(strings.runtime_unavailable!, {
        timeout: 10_000,
      });
      await expect(
        dialog.getByRole('button', { name: strings.use_this_channel, exact: true }),
      ).toHaveCount(0);
      await expect(dialog.locator('.update-actions')).toHaveCount(0);
      await dialog.locator('.update-runtime').scrollIntoViewIfNeeded();
      await screenshot(page, `node-${locale}-${viewport.name}-diagnostic.png`);
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
    });
  }
}

for (const locale of ['zh-Hans', 'en', 'ja', 'ko']) {
  for (const viewport of [
    { name: 'desktop', width: 1440, height: 1200 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    for (const theme of ['light', 'dark'] as const) {
      test(`${viewport.name}: ${locale} ${theme} refreshes a waiting automatic target and keeps a frozen transaction consistent`, async ({
        page,
      }) => {
        const strings = JSON.parse(
          readFileSync(
            new URL(`../../src/web/i18n/locales/${locale}/updates.json`, import.meta.url),
            'utf8',
          ),
        ) as Record<string, string>;
        const common = JSON.parse(
          readFileSync(
            new URL(`../../src/web/i18n/locales/${locale}/common.json`, import.meta.url),
            'utf8',
          ),
        ) as Record<string, string>;
        const f = await updatesFixture(page);
        f.state.settings = { channel: 'dev', automatic: true };
        f.state.codex = assessCodexCompatibility(
          { recommended: '0.166.0', verified: ['0.166.0'], unsupported: [] },
          '0.166.0',
        );
        const candidate = (n: number) => ({
          version: `${nextVersion}-dev.${n}`,
          requestedChannel: 'dev' as const,
          channel: 'dev' as const,
          commit: String(n).repeat(40),
          downgrade: false,
          codex: assessCodexCompatibility(
            CODEX_COMPATIBILITY,
            CODEX_COMPATIBILITY.recommended,
            'restart',
          ),
        });
        f.state.available = candidate(3);
        f.state.run = {
          id: crypto.randomUUID(),
          from: currentVersion,
          target: f.state.available.version,
          channel: 'dev',
          sourceChannel: 'dev',
          automatic: { revision: 'fixture' },
          candidate: f.state.available,
          phase: 'waiting',
          message: 'Waiting for a task',
          startedAt: Date.now(),
          updatedAt: Date.now(),
        };
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme });
        await page.clock.install();
        await page.goto('/');
        await confirmCompatibility(page);
        await selectInterfaceLocale(page, locale);
        await page.getByRole('button', { name: common.covro_updates, exact: true }).click();
        const dialog = page.locator('.sidebar-settings-dialog[open] .update-settings');
        await expect(dialog.locator('.update-progress')).toContainText(candidate(3).version);
        await expect(
          dialog.getByRole('region', { name: strings.current_codex, exact: true }),
        ).toContainText('0.166.0');
        await expect(
          dialog.getByRole('region', { name: strings.target_version_compatibility, exact: true }),
        ).toContainText(CODEX_COMPATIBILITY.recommended);
        await expect(dialog.getByRole('switch')).toBeEnabled();
        await expect(
          dialog.getByRole('button', { name: strings.cancel_pending_update, exact: true }),
        ).toBeEnabled();
        await screenshot(page, `325-${locale}-${viewport.name}-${theme}-before.png`);
        const check = dialog.getByRole('button', { name: strings.check_for_updates, exact: true });
        let finishCheck!: () => void;
        f.setRelease({ version: candidate(4).version, channel: 'dev' });
        f.setCheck(
          new Promise<void>((resolve) => {
            finishCheck = resolve;
          }),
        );
        await expect(check).toBeEnabled();
        await check.click();
        const checking = dialog.getByRole('button', {
          name: strings.checking_for_updates,
          exact: true,
        });
        await expect(checking).toBeDisabled();
        await expect(dialog.getByRole('switch')).toBeEnabled();
        await screenshot(page, `390-${locale}-${viewport.name}-${theme}-checking.png`);
        finishCheck();
        await expect(dialog.locator('.update-available')).toContainText(candidate(4).version);
        await expect(dialog.locator('.update-progress')).toContainText(candidate(3).version);
        await screenshot(page, `390-${locale}-${viewport.name}-${theme}-available.png`);
        expect(f.requests.filter((r) => r.path.endsWith('/check'))).toEqual([
          { path: '/api/updates/check', body: {} },
        ]);

        f.setRelease({ version: currentVersion, channel: 'stable' });
        await check.click();
        await expect(dialog.locator('.update-available')).toContainText(
          strings.this_channel_is_already_at_the_current_version!,
        );
        await expect(dialog.locator('.update-progress')).toContainText(candidate(3).version);
        await dialog.locator('.update-available').scrollIntoViewIfNeeded();
        await screenshot(page, `390-${locale}-${viewport.name}-${theme}-current.png`);

        f.setCheck(undefined, 'npm dev returned 503');
        await check.click();
        const failure = dialog.getByRole('alert').filter({ hasText: strings.checkFailed });
        await expect(failure).toBeVisible();
        await expect(check).toBeEnabled();
        await failure.scrollIntoViewIfNeeded();
        await screenshot(page, `390-${locale}-${viewport.name}-${theme}-failed.png`);
        f.setCheck();
        f.setRelease({ version: candidate(4).version, channel: 'dev' });
        await check.click();
        await expect(failure).toHaveCount(0);
        await expect(dialog.locator('.update-available')).toContainText(candidate(4).version);
        f.state.run = {
          ...f.state.run!,
          target: candidate(4).version,
          candidate: candidate(4),
          commit: candidate(4).commit,
        };
        await page.clock.fastForward(5000);
        await expect(dialog.locator('.update-progress')).toContainText(candidate(4).version);
        await expect(dialog.locator('.update-available')).toContainText(candidate(4).version);
        await expect(dialog.locator('.update-notes summary')).toContainText(candidate(4).version);
        await expect(dialog.locator('.update-codex').last()).toHaveAttribute(
          'data-state',
          'verified',
        );
        await dialog.locator('.update-progress').scrollIntoViewIfNeeded();
        await screenshot(page, `325-${locale}-${viewport.name}-${theme}-refreshed.png`);
        f.state.run = { ...f.state.run!, phase: 'installing', transactionStartedAt: Date.now() };
        f.state.available = {
          ...candidate(5),
          codex: assessCodexCompatibility(CODEX_COMPATIBILITY, '0.168.0', 'restart'),
        };
        await page.clock.fastForward(5000);
        await expect(dialog.locator('.update-available')).toContainText(candidate(4).version);
        await expect(dialog.locator('.update-notes summary')).toContainText(candidate(4).version);
        await expect(
          dialog.getByRole('region', { name: strings.target_version_compatibility, exact: true }),
        ).toContainText(CODEX_COMPATIBILITY.recommended);
        await expect(dialog.getByRole('switch')).toBeDisabled();
        await expect(check).toBeDisabled();
        await dialog.locator('.update-progress').scrollIntoViewIfNeeded();
        await screenshot(page, `390-${locale}-${viewport.name}-${theme}-installing.png`);
        f.state.run = { ...f.state.run!, phase: 'succeeded', committed: true };
        f.state.available = candidate(4);
        await page.clock.fastForward(5000);
        await expect(dialog.locator('.update-progress')).toContainText(strings.update_successful!);
        await screenshot(page, `325-${locale}-${viewport.name}-${theme}-succeeded.png`);
        expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
        expect(f.requests.filter((r) => r.path.endsWith('/run'))).toHaveLength(0);
      });
    }
  }
}

for (const locale of ['zh-Hans', 'en', 'ja', 'ko']) {
  for (const theme of ['light', 'dark'] as const) {
    for (const viewport of [
      { name: 'desktop', width: 1440, height: 1200 },
      { name: 'mobile', width: 390, height: 844 },
    ]) {
      test(`restart Codex: ${locale} ${theme} ${viewport.name} keeps the running version separate and blocks unknown launch sources`, async ({
        page,
      }) => {
        const strings = JSON.parse(
          readFileSync(
            new URL(`../../src/web/i18n/locales/${locale}/updates.json`, import.meta.url),
            'utf8',
          ),
        ) as Record<string, string>;
        const common = JSON.parse(
          readFileSync(
            new URL(`../../src/web/i18n/locales/${locale}/common.json`, import.meta.url),
            'utf8',
          ),
        ) as Record<string, string>;
        const fixture = await updatesFixture(page);
        fixture.state.codex = assessCodexCompatibility(
          { recommended: '0.166.0', verified: ['0.166.0'], unsupported: [] },
          '0.166.0',
        );
        fixture.state.settings.automatic = true;
        fixture.setRestart(CODEX_COMPATIBILITY.recommended);
        // An equal-version Node migration lets the fixture render activation without a synthetic frontend reload.
        fixture.setRelease({ version: currentVersion, channel: 'stable' });
        const current = {
          node: '/opt/node-a/bin/node',
          nodeVersion: '24.19.0',
          root: '/opt/node-a/lib/node_modules/@covro/covro',
          entry: '/opt/node-a/lib/node_modules/@covro/covro/bin/covro.mjs',
        };
        const target = {
          node: '/opt/node-b/bin/node',
          nodeVersion: '24.22.1',
          root: '/opt/node-b/lib/node_modules/@covro/covro',
          entry: '/opt/node-b/lib/node_modules/@covro/covro/bin/covro.mjs',
        };
        fixture.state.runtime = { current, target, migration: true };
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize(viewport);
        await page.goto('/');
        await confirmCompatibility(page);
        await selectInterfaceLocale(page, locale);
        await page.getByRole('button', { name: common.covro_updates, exact: true }).click();
        const dialog = page.locator('.sidebar-settings-dialog[open] .update-settings');
        await dialog.getByRole('button', { name: strings.check_for_updates, exact: true }).click();
        const running = dialog.getByRole('region', { name: strings.current_codex, exact: true });
        const candidate = dialog.getByRole('region', {
          name: strings.target_version_compatibility,
          exact: true,
        });
        await expect(running).toContainText('0.166.0');
        await expect(candidate).toContainText(CODEX_COMPATIBILITY.recommended);
        await expect(candidate).toContainText(strings.after_restart!);
        const migrate = dialog.getByRole('button', {
          name: strings.migrate_and_restart,
          exact: true,
        });
        await expect(migrate).toBeEnabled();
        await expect(dialog.locator('.update-codex-consent')).toHaveCount(0);
        await running.scrollIntoViewIfNeeded();
        await screenshot(page, `335-${locale}-${theme}-${viewport.name}-running.png`);
        await candidate.scrollIntoViewIfNeeded();
        await screenshot(page, `335-${locale}-${theme}-${viewport.name}-target.png`);
        expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
          true,
        );
        await migrate.click();
        expect(fixture.requests.filter((request) => request.path.endsWith('/run'))).toHaveLength(1);
        fixture.state.codex = assessCodexCompatibility(
          CODEX_COMPATIBILITY,
          CODEX_COMPATIBILITY.recommended,
        );
        fixture.state.runtime = { current: target, migration: false };
        fixture.state.run = { ...fixture.state.run!, phase: 'succeeded', committed: true };
        await expect(running).toContainText(CODEX_COMPATIBILITY.recommended, { timeout: 10_000 });
        await expect(dialog.locator('.update-progress')).toContainText(strings.update_successful!);
        await running.scrollIntoViewIfNeeded();
        await screenshot(page, `335-${locale}-${theme}-${viewport.name}-restarted.png`);
        await dialog.locator('.update-progress').scrollIntoViewIfNeeded();
        await screenshot(page, `335-${locale}-${theme}-${viewport.name}-succeeded.png`);
        fixture.state.runtime = { current: target, target: current, migration: true };
        fixture.setRestart(null);
        fixture.state.available!.codexError = 'isolated probe failure';
        await dialog.getByRole('button', { name: strings.check_for_updates, exact: true }).click();
        await expect(candidate).toContainText(strings.restart_unavailable!);
        await expect(
          dialog.getByRole('button', { name: strings.migrate_and_restart, exact: true }),
        ).toBeDisabled();
        await candidate.scrollIntoViewIfNeeded();
        await screenshot(page, `335-${locale}-${theme}-${viewport.name}-unknown.png`);
      });
    }
  }
}

test('leaving Updates clears both consents while preserving the candidate', async ({ page }) => {
  const fixture = await updatesFixture(page);
  fixture.state.available = {
    version: '0.1.0',
    requestedChannel: 'stable',
    channel: 'stable',
    downgrade: true,
    codex: assessCodexCompatibility(CODEX_COMPATIBILITY, '0.100.0'),
  };
  await page.goto('/');
  await confirmCompatibility(page);
  const dialog = await openSidebarSettings(page, 'updates');
  const boxes = dialog.getByRole('checkbox');
  await expect(boxes).toHaveCount(2);
  for (const box of await boxes.all()) await box.check();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Covro 更新', exact: true }).click();
  await expect(boxes).toHaveCount(2);
  for (const box of await boxes.all()) await expect(box).not.toBeChecked();
  expect(fixture.requests.filter((r) => r.path.endsWith('/run'))).toHaveLength(0);
});

for (const width of [320, 390, 640, 641, 1440]) {
  test(`update decision stays in view at ${width}px`, async ({ page }) => {
    const f = await updatesFixture(page);
    f.state.settings = { channel: 'dev', automatic: true };
    f.setRestart('0.177.4');
    f.setCandidate({ recommended: '0.177.4', verified: ['0.177.4'], unsupported: [] });
    f.setCodex('0.177.1');
    await page.setViewportSize({ width, height: width === 320 ? 568 : width === 1440 ? 900 : 844 });
    await page.goto('/');
    await confirmCompatibility(page);
    const d = await openSidebarSettings(page, 'updates');
    const check = d.getByRole('button', { name: '检查更新', exact: true });
    await expect(check).toBeInViewport({ ratio: 1 });
    await check.click();
    const action = d.getByRole('button', { name: '升级并重启', exact: true });
    await expect(action).toBeEnabled();
    await expect(action).toBeInViewport({ ratio: 1 });
    await expect(d.locator('.update-available')).toContainText('0.177.4');
    await expect(d.locator('.update-notes')).not.toHaveAttribute('open');
    if (process.env.COVRO_SCREENSHOTS)
      await d.screenshot({ path: join(process.env.COVRO_SCREENSHOTS, `updates-${width}.png`) });
    f.setRestart('0.177.1');
    await page.emulateMedia({ colorScheme: 'dark' });
    await check.click();
    await expect(d.locator('.update-warning')).toBeInViewport();
    await expect(action).toBeDisabled();
    await expect(d.getByRole('switch')).toBeChecked();
    expect(
      await d.locator('.settings-content').evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    if (process.env.COVRO_SCREENSHOTS)
      await d.screenshot({ path: join(process.env.COVRO_SCREENSHOTS, `risk-${width}.png`) });
  });
}

test('changing an unlocked plan requires a separate subscription save', async ({ page }) => {
  const f = await updatesFixture(page);
  f.state.settings.automatic = true;
  f.state.run = {
    ...failedRun,
    phase: 'waiting',
    automatic: { revision: '1' },
    message: 'waiting',
  };
  await page.goto('/');
  await confirmCompatibility(page);
  const d = await openSidebarSettings(page, 'updates');
  await chooseSelectOption(page, d.getByRole('combobox', { name: '版本渠道' }), '开发版');
  const writes = () => f.requests.filter((r) => r.path.endsWith('/settings'));
  expect(writes()).toHaveLength(0);
  await d.getByRole('button', { name: '保存订阅并重新检查' }).click();
  await expect.poll(() => f.requests.filter((r) => r.path.endsWith('/check'))).toHaveLength(1);
  expect(writes().map((r) => r.body)).toEqual([{ channel: 'dev', automatic: true }]);
  expect(f.requests.filter((r) => r.path.endsWith('/run'))).toHaveLength(0);
});

const developmentRelease = (n: number, cli: string) => ({
  version: `${nextVersion}-dev.${n}`,
  requestedChannel: 'dev' as const,
  channel: 'dev' as const,
  commit: String(n).repeat(40),
  downgrade: false,
  codex: assessCodexCompatibility(
    { recommended: cli, verified: [cli], unsupported: [] },
    '0.177.1',
    'restart',
  ),
});

for (const width of [320, 390]) {
  test(`a past failure keeps the unverified action visible and the automatic target distinct at ${width}px`, async ({
    page,
  }) => {
    const f = await updatesFixture(page);
    f.state.settings = { channel: 'dev', automatic: true };
    const automatic = developmentRelease(2, '0.177.1');
    const manual = developmentRelease(3, '0.177.3');
    f.state.available = manual;
    f.state.checkedAt = Date.now();
    f.state.automaticTarget = automatic;
    f.state.codex = automatic.codex;
    f.state.run = { ...failedRun, from: '0.25.0', target: '0.25.1' };
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' });
    await page.goto('/');
    await confirmCompatibility(page);
    const dialog = await openSidebarSettings(page, 'updates');
    const history = dialog.locator('.update-last');
    await expect(history).toContainText('0.25.0 → 0.25.1 · 升级失败');
    await expect(history).toBeInViewport({ ratio: 1 });
    await expect(history.locator('details')).not.toHaveAttribute('open');
    const target = dialog.locator('.update-available');
    await expect(target).toContainText(manual.version);
    await expect(target).toHaveAttribute('data-state', 'unverified');
    await expect(target).toBeInViewport({ ratio: 1 });
    await expect(dialog.locator('.update-warning')).toBeInViewport({ ratio: 1 });
    await expect(dialog.locator('.update-codex-consent')).toBeInViewport({ ratio: 1 });
    const install = dialog.getByRole('button', { name: '升级并重启', exact: true });
    await expect(install).toBeDisabled();
    await expect(install).toBeInViewport({ ratio: 1 });
    const content = dialog.locator('.settings-content');
    expect(
      await content.evaluate((el) => el.scrollTop === 0 && el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    const subscription = dialog.locator('#update-automatic-description');
    await subscription.scrollIntoViewIfNeeded();
    await expect(subscription).toContainText('自动升级目标 · ' + automatic.version);
    await expect(subscription).not.toContainText(manual.version);
    await expect(subscription).toBeInViewport({ ratio: 1 });
    expect(f.requests.some((r) => r.path.endsWith('/run'))).toBe(false);
  });
}

for (const width of [1440, 390]) {
  test(`compatible automatic target and manual latest at ${width}px`, async ({ page }) => {
    const f = await updatesFixture(page);
    const requested = await serveReleaseNotes(page);
    f.state.settings = { channel: 'dev', automatic: true };
    const target = developmentRelease(2, '0.177.1');
    const latest = developmentRelease(3, '0.177.3');
    f.state.available = latest;
    f.state.checkedAt = Date.now();
    f.state.automaticTarget = target;
    f.state.codex = target.codex;
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 });
    await page.emulateMedia({ colorScheme: width === 390 ? 'dark' : 'light' });
    await page.clock.install();
    await page.goto('/');
    await confirmCompatibility(page);
    const d = await openSidebarSettings(page, 'updates');
    const capture = async (state: string) => {
      expect(
        await d.locator('.settings-content').evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      if (process.env.COVRO_SCREENSHOTS)
        await d.screenshot({
          path: join(process.env.COVRO_SCREENSHOTS, `490-${state}-${width}.png`),
        });
    };
    const install = d.getByRole('button', { name: '升级并重启', exact: true });
    await expect(install).toBeDisabled();
    await d.locator('.update-notes summary').click();
    await expectRelease(d, '渠道最新', latest.version);
    const automatic = d.locator('#update-automatic-description');
    const card = d.locator('.update-versions .update-codex').last();
    await expect(card).toContainText('渠道最新');
    await expect(card).toContainText(latest.version);
    await expect(card).toHaveAttribute('data-state', 'unverified');
    await expect(d.locator('.update-warning')).toContainText('0.177.3');
    await expect(d.locator('.update-codex-consent')).toContainText(latest.version);
    await expect(automatic).toContainText(target.version);
    await expect(automatic).toContainText('Codex 0.177.1 已验证');
    await expect(automatic).toBeInViewport({ ratio: 1 });
    await capture('manual');
    await d.getByRole('checkbox').check();
    await expect(install).toBeEnabled();
    f.state.run = {
      id: crypto.randomUUID(),
      from: currentVersion,
      target: target.version,
      channel: 'dev',
      sourceChannel: 'dev',
      automatic: { revision: 'fixture' },
      candidate: target,
      phase: 'waiting',
      message: 'Waiting for a task',
      startedAt: Date.now(),
      updatedAt: Date.now(),
    };
    await page.clock.fastForward(5000);
    await expectRelease(d, '自动升级目标', target.version);
    await expect(card).toContainText('自动升级目标');
    await expect(card).toHaveAttribute('data-state', 'verified');
    await expect(d.locator('.update-available')).toContainText(
      '渠道最新 · ' + latest.version + ' · 尚未验证',
    );
    await expect(d.getByRole('checkbox')).toHaveCount(0);
    await capture('waiting');
    f.state.run = { ...f.state.run!, phase: 'failed', message: 'Update interrupted' };
    await page.clock.fastForward(5000);
    await expect(install).toBeDisabled();
    await expect(automatic).toContainText('已尝试 ' + target.version);
    await expectRelease(d, '渠道最新', latest.version);
    expect(requested).toEqual([latest.version, target.version, latest.version]);
    f.state.automaticTarget = undefined;
    f.state.automaticError = 'Registry unavailable';
    await page.clock.fastForward(5000);
    await expect(automatic).toContainText('无法确认自动升级目标');
    await expect(card).toContainText(latest.version);
    await capture('failure');
    f.state.automaticError = undefined;
    await page.clock.fastForward(5000);
    await expect(automatic).toContainText('不符合自动升级条件');
    expect(f.requests.filter((r) => r.path.endsWith('/run'))).toHaveLength(0);
  });
}
