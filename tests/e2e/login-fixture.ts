import { test as base, expect, type Page } from '@playwright/test';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadConfig } from '../../src/server/config';
import { LoginStore } from '../../src/server/login/store';
import { startGateway } from '../../src/server/main';
import { DomainCodex } from '../integration/domain-helpers';

export const password = ' test password 🔐 ';
export const test = base.extend<{ gateway: { origin: string; configPath: string } }>({
  gateway: async ({ page }, use) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.name));
    const root = await mkdtemp(join(tmpdir(), 'covro-login-'));
    let gateway: Awaited<ReturnType<typeof startGateway>> | undefined;
    try {
      const probe = createServer().listen(0, '127.0.0.1');
      await once(probe, 'listening');
      const address = probe.address();
      await new Promise<void>((done) => probe.close(() => done()));
      if (!address || typeof address === 'string') throw new Error('Expected port');
      const origin = 'http://127.0.0.1:' + address.port;
      const configPath = join(root, 'config.json');
      await writeFile(
        configPath,
        JSON.stringify({
          port: address.port,
          publicOrigin: [origin, 'http://localhost:' + address.port],
          dataDir: './data',
          auth: { mode: 'password' },
          codex: { home: join(root, 'codex') },
        }),
      );
      const config = await loadConfig({ configPath, development: false });
      const store = new LoginStore(config.dataDir);
      try {
        await store.setPassword(password, false);
      } finally {
        store.close();
      }
      gateway = await startGateway(config, {
        codex: new DomainCodex(),
        staticDir: resolve('dist/web'),
      });
      await use({ origin, configPath });
      expect(pageErrors).toEqual([]);
    } finally {
      await gateway?.close();
      await rm(root, { recursive: true, force: true });
    }
  },
});

export const loginField = (page: Page) => page.locator('.login-panel input[name="password"]');
export async function signIn(page: Page, value = password) {
  await loginField(page).fill(value);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();
}

export async function capture(page: Page, name: string) {
  const path = test.info().outputPath(name + '.png');
  await page.screenshot({ path, animations: 'disabled' });
  await test.info().attach(name, { path, contentType: 'image/png' });
}
