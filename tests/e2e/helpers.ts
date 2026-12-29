import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type { SystemInfo } from '../../src/shared/types';
// macOS Chromium uses Home to scroll, even when an editor has focus.
export const lineStartKey = process.platform === 'darwin' ? 'Meta+ArrowLeft' : 'Home';
export const testOrigin = `http://127.0.0.1:${process.env.E2E_PORT ?? 8788}`;
/** Watch operation requests while allowing the sidebar to sync completed reads. */
export function trackOperationPosts(page: Page): string[] {
  const posts: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (
      request.method() === 'POST' &&
      new URL(url).pathname !== '/api/teams/page' &&
      !/^\/api\/threads\/[^/]+\/completion-read$/.test(new URL(url).pathname)
    )
      posts.push(url);
  });
  return posts;
}

export const compatibilityDialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Codex 版本兼容性未经验证' });
export const projectGroup = (page: Page, name = '测试项目') =>
  page.getByRole('region', { name, exact: true, includeHidden: true });
export const createThreadButton = (page: Page) =>
  projectGroup(page).getByRole('button', { name: '新建会话', exact: true, includeHidden: true });
export async function openNavigationDrawer(page: Page) {
  const trigger = page.locator('.topbar .mobile-only');
  const navigation = page.locator('#workspace-navigation');
  if (!(await trigger.isVisible()) || (await navigation.getAttribute('data-open')) === 'true')
    return;
  await expect(navigation).toHaveAttribute('data-overlay', 'true');
  await trigger.click();
}
export async function openSidebarSettings(
  page: Page,
  category: 'general' | 'ai' | 'account' | 'security' | 'service' | 'updates' = 'general',
) {
  const dialog = page.locator('.sidebar-settings-dialog[open]');
  if (!(await dialog.isVisible())) {
    await openNavigationDrawer(page);
    await page.locator('.sidebar-settings-trigger').click();
    await expect(dialog).toBeVisible();
  }
  const categoryButton = dialog.locator(`[data-settings-category="${category}"]`);
  // Dynamic categories can arrive with the first system snapshot. Only
  // navigate back on narrow screens that actually display a back button.
  const back = dialog.locator('.settings-back');
  for (let i = 0; i < 2 && !(await categoryButton.isVisible()) && (await back.isVisible()); i++)
    await back.click();
  await categoryButton.click();
  return dialog;
}
export async function chooseSelectOption(page: Page, trigger: Locator, label: string) {
  await trigger.click();
  await page.getByRole('option', { name: label, exact: true }).click();
  await expect(trigger).toContainText(label);
}
export async function selectInterfaceLocale(page: Page, locale: string) {
  const dialog = await openSidebarSettings(page);
  const labels: Record<string, string> = {
    'zh-Hans': '简体中文',
    en: 'English',
    ja: '日本語',
    ko: '한국어',
  };
  await chooseSelectOption(
    page,
    dialog.locator('.language-selector [role="combobox"]'),
    labels[locale]!,
  );
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
}
/** The shared welcome page also appears before creation; wait for the selected thread. */
export async function expectThreadReady(page: Page) {
  await expect(page.getByTestId('workspace-start')).toHaveAttribute('data-thread-ready', 'true');
}
export async function controlRuntime(
  request: APIRequestContext,
  input: {
    reset?: boolean;
    restart?: boolean;
    version?: string;
    unavailable?: boolean;
    external?: 'free' | 'occupied' | 'error';
    releaseThreadId?: string;
    delegate?: { threadId: string; prompt: string };
    wakeByAgent?: string;
    accountUsage?: Record<string, unknown>;
    fixtureOptions?: Pick<
      import('../fixtures/app-server').SimulatorOptions,
      | 'modelProvider'
      | 'providerModels'
      | 'threadModelProviders'
      | 'providerModelFailure'
      | 'modelPageSize'
      | 'videoTool'
      | 'configModel'
      | 'configOverrides'
      | 'requirements'
      | 'guardianApproval'
      | 'ignorePermissions'
      | 'configLayers'
      | 'configOrigins'
      | 'threadSandbox'
      | 'paginated'
      | 'historyPageSize'
      | 'threadPageSize'
      | 'rateLimitHang'
      | 'retryCommandApproval'
    >;
    preview?: { threadId: string; projectId: string };
    stopPreview?: string;
  },
): Promise<SystemInfo & { externalThreadId?: string; delegatedThreadId?: string }> {
  const response = await request.post(
    `http://127.0.0.1:${Number(process.env.E2E_PORT ?? 8788) + 1}/runtime`,
    { data: input },
  );
  expect(response.ok()).toBe(true);
  return (await response.json()) as SystemInfo;
}
export async function confirmCompatibility(page: Page) {
  await expect(compatibilityDialog(page)).toBeVisible();
  await compatibilityDialog(page).getByRole('button', { name: '确认继续', exact: true }).click();
  await expect(compatibilityDialog(page)).not.toBeVisible();
}
/** Tests that navigate through history must first start a real conversation. */
export async function saveConversationHistory(page: Page) {
  const turns = await page.locator('.turn').count();
  await page
    .getByRole('textbox', { name: '任务内容', exact: true })
    .fill('已有会话历史 [title-fail]');
  await page.getByRole('button', { name: '发送任务', exact: true }).click();
  await expect(page.locator('.turn')).toHaveCount(turns + 1);
  await expect(page.locator('.turn-heading .status').last()).toHaveText('已完成');
}

/** Create a genuinely empty native session without fabricating a successful prompt receipt.
 * Notification navigation selects it through the normal app flow and preserves other drafts. */
export async function createEmptyThread(page: Page, projectName = '测试项目') {
  const group = projectGroup(page, projectName);
  await group.getByRole('button', { name: '新建会话', exact: true }).click();
  const projectId = await group.getAttribute('data-project-id');
  expect(projectId).toBeTruthy();
  // Fast is a project-draft proposal, unlike model/effort defaults saved by Codex.
  const fast = await page.locator('.settings-speed').getAttribute('aria-pressed');
  const response = await page.request.post(`/api/projects/${projectId}/threads`, {
    data: {
      clientOperationId: randomUUID(),
      ...(fast === 'true' ? { settings: { serviceTier: 'fast' } } : {}),
    },
    headers: { Origin: testOrigin },
  });
  expect(response.ok()).toBe(true);
  const operation = await response.json();
  expect(operation.status).toBe('acknowledged');
  const destination = { projectId, threadId: operation.result.threadId };
  await page.evaluate((destination) => {
    window.location.hash = `notification=${encodeURIComponent(JSON.stringify(destination))}`;
  }, destination);
  await expectThreadReady(page);
  await expect(page.locator('.composer-resume-status')).toHaveCount(0);
}

export async function openModelSettings(page: Page) {
  const trigger = page.getByRole('button', { name: '模型设置', exact: true });
  const panel = page.getByRole('dialog', { name: '模型设置', exact: true });
  if (!(await panel.isVisible())) await trigger.click();
  await expect(panel).toBeVisible();
}

export async function openDiagnostics(page: Page) {
  await openNavigationDrawer(page);
  await page.locator('.diagnostics-trigger').click();
}
