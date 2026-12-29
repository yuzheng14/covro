import { expect, test } from '@playwright/test';
import { build } from 'vite';
import { LOCALE_STORAGE_KEY, supportedLocales } from '../../src/web/i18n/locales';

let script: string;
let styles: string;
test.beforeAll(async () => {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      rolldownOptions: { input: 'tests/e2e/ui-controls-page.tsx' },
    },
  });
  if (!('output' in result)) throw new Error('Missing control fixture bundle');
  for (const file of result.output) {
    if (file.type === 'chunk' && file.isEntry) script = file.code;
    if (file.type === 'asset' && file.fileName.endsWith('.css')) styles = String(file.source);
  }
});

for (const width of [1280, 320]) {
  test(`shared controls preserve keyboard navigation, targets and action position at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.route('**/control-fixture', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><main style="max-width:540px;margin:auto;padding:16px"></main>',
      }),
    );
    const input = page.getByRole('textbox').first();
    const trigger = page.getByRole('combobox');
    const save = page.locator('.button-primary');
    for (const locale of supportedLocales) {
      await page.goto('/control-fixture');
      await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
        LOCALE_STORAGE_KEY,
        locale,
      ] as const);
      await page.addStyleTag({ content: styles });
      await page.addScriptTag({ type: 'module', content: script });
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.getByRole('alert')).toHaveCount(1);
      await page.keyboard.press('Tab');
      await expect(page.locator('.button-icon')).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(input).toBeFocused();
      await expect(input).toHaveCSS('outline-style', 'solid');
      await expect(input).toHaveCSS('font-size', width === 320 ? '16px' : '14px');
      await input.hover();
      await expect(input).toHaveCSS(
        'border-color',
        await page.getByRole('alert').evaluate((el) => getComputedStyle(el).color),
      );
      await expect(input).toHaveAccessibleDescription(await page.getByRole('alert').innerText());
      await expect(page.locator('.button-secondary')).toBeDisabled();

      for (const theme of ['light', 'dark']) {
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        await expect(page.locator('html')).toHaveCSS('color-scheme', theme);
        await trigger.press('Enter');
        const options = page.getByRole('option');
        await expect(options.last()).toBeDisabled();
        const menu = page.getByRole('listbox');
        await expect(menu).toBeVisible();
        const box = (await menu.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width);
        const overflow = await page
          .locator('main, .ui-row, .select-item, .ui-actions')
          .evaluateAll((elements) => elements.some((el) => el.scrollWidth > el.clientWidth));
        expect(overflow).toBe(false);
        if (width === 320) {
          const targets = await page
            .locator('.ui-button, .ui-input, .select-item')
            .evaluateAll((elements) =>
              elements.map((el) => {
                const rect = el.getBoundingClientRect();
                return Math.min(rect.width, rect.height);
              }),
            );
          expect(Math.min(...targets)).toBeGreaterThanOrEqual(44);
        }
        const longLabel = await options.nth(1).innerText();
        await page.keyboard.press('End');
        await expect(options.nth(1)).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(trigger).toBeFocused();
        await expect(trigger).toHaveText(longLabel);
        await expect(menu).toBeHidden();
      }
      await page.keyboard.press('Tab');
      await expect(save).toBeFocused();
      const original = await save.boundingBox();
      await save.evaluate((el: HTMLButtonElement) => {
        el.disabled = true;
        el.setAttribute('aria-busy', 'true');
      });
      await expect(save).toBeDisabled();
      expect(await save.boundingBox()).toEqual(original);
      expect(await save.evaluate((el) => getComputedStyle(el, '::after').animationName)).toBe(
        'ui-progress',
      );
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expect(save).toHaveCSS('transition-duration', '0s');
      expect(await save.evaluate((el) => getComputedStyle(el, '::after').animationName)).toBe(
        'none',
      );
      await page.emulateMedia({ reducedMotion: 'no-preference' });
    }
  });
}
