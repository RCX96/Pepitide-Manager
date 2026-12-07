import { test, expect } from '@playwright/test';
import { join } from 'node:path';

const labels = ['INÍCIO', 'APLICAÇÕES', 'CICLOS', 'RELATÓRIOS', 'AJUSTES'];
const cases = [
  { width: 320, height: 720, theme: 'light' },
  { width: 390, height: 844, theme: 'light' },
  { width: 390, height: 844, theme: 'dark' },
  { width: 1280, height: 900, theme: 'light' },
  { width: 1280, height: 900, theme: 'dark' },
];

for (const { width, height, theme } of cases) {
  test(`menu compacto ${width}px em tema ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: theme });
    await page.addInitScript(
      (theme) => localStorage.setItem('peptide-manager-theme', theme),
      theme,
    );
    await page.goto('/');
    const nav = page.locator('#bottom-nav');
    await expect(nav.getByRole('button')).toHaveCount(5);
    await page.evaluate(() => document.fonts.ready);
    await expect(nav.locator('[aria-current="page"]')).toHaveText('INÍCIO');
    const dimensions = await nav.evaluate((node) => {
      const bounds = node.getBoundingClientRect();
      const css = getComputedStyle(node);
      const buttons = [...node.querySelectorAll('button')].map((button) => {
        const box = button.getBoundingClientRect();
        const text = button.lastElementChild.getBoundingClientRect();
        const active = button.getAttribute('aria-current') === 'page';
        const indicator = getComputedStyle(button, '::after');
        return {
          width: box.width,
          height: box.height,
          labelFits: text.left >= box.left - 1 && text.right <= box.right + 1,
          active,
          indicatorHeight: indicator.height,
        };
      });
      return { x: bounds.x, bottom: bounds.bottom, direction: css.flexDirection, buttons };
    });
    expect(dimensions.direction).toBe(width >= 1000 ? 'column' : 'row');
    expect(dimensions.bottom).toBeLessThanOrEqual(height + 1);
    for (const button of dimensions.buttons) {
      expect(button.width).toBeGreaterThanOrEqual(44);
      expect(button.height).toBeGreaterThanOrEqual(44);
      expect(button.labelFits).toBe(true);
      if (button.active) expect(button.indicatorHeight).toBe('2px');
    }
    if (process.env.MENU_PREVIEW_DIR && width !== 320) {
      await page.screenshot({
        path: join(process.env.MENU_PREVIEW_DIR, `menu-${width}-${theme}.png`),
      });
    }
    for (const label of labels) {
      await nav.getByRole('button', { name: label, exact: true }).click();
      await expect(nav.locator('[aria-current="page"]')).toHaveText(label);
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1);
    }
    await nav.getByRole('button', { name: 'AJUSTES' }).focus();
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(nav.getByRole('button', { name: 'AJUSTES' })).toBeFocused();
  });
}
