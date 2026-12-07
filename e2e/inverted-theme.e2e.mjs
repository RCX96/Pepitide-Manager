import { test, expect } from '@playwright/test';
import { join } from 'node:path';

const configurations = {
  light: {
    canvas: 'rgb(8, 17, 31)',
    title: 'rgb(232, 240, 255)',
    card: 'rgb(255, 255, 255)',
    cardTitle: 'rgb(11, 26, 46)',
    meta: '#08111f',
  },
  dark: {
    canvas: 'rgb(244, 247, 251)',
    title: 'rgb(11, 26, 46)',
    card: 'rgb(15, 29, 50)',
    cardTitle: 'rgb(255, 255, 255)',
    meta: '#f4f7fb',
  },
};
const tabs = ['INÍCIO', 'APLICAÇÕES', 'CICLOS', 'RELATÓRIOS', 'AJUSTES'];

async function verifyCanvas(page, theme) {
  const expected = configurations[theme];
  await expect(page.locator('body')).toHaveCSS('background-color', expected.canvas);
  await expect(page.locator('html')).toHaveCSS('background-color', expected.canvas);
  await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', expected.meta);
  await expect(page.locator('#app > h1').first()).toHaveCSS('color', expected.title);
  await expect(page.locator('#bottom-nav')).toHaveCSS('background-color', expected.card);
  const cardHeading = page.locator('#app .panel h2').first();
  if (await cardHeading.count()) await expect(cardHeading).toHaveCSS('color', expected.cardTitle);
  await expect(page.locator('#app .panel').first()).toHaveCSS(
    'color',
    theme === 'light' ? 'rgb(11, 26, 46)' : 'rgb(232, 240, 255)',
  );
}

for (const theme of ['light', 'dark']) {
  for (const [width, height] of [
    [390, 844],
    [1280, 900],
  ]) {
    test(`fundo invertido em todas as abas, ${theme}, ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript(
        (theme) => localStorage.setItem('peptide-manager-theme', theme),
        theme,
      );
      await page.goto('/');
      for (const [index, label] of tabs.entries()) {
        await page.locator('#bottom-nav').getByRole('button', { name: label, exact: true }).click();
        await verifyCanvas(page, theme);
        if (process.env.THEME_PREVIEW_DIR && index === 0) {
          await page.evaluate(() => document.fonts.ready);
          await page.screenshot({
            animations: 'disabled',
            path: join(process.env.THEME_PREVIEW_DIR, `fundo-invertido-${theme}-${width}.png`),
          });
        }
      }
    });
  }
  test(`tema automático respeita o fundo invertido ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('peptide-manager-theme', 'auto'));
    await page.goto('/');
    await verifyCanvas(page, theme);
  });
}

test('alternar temas em Ajustes mantém fundos e preferência após recarregar', async ({ page }) => {
  await page.goto('/?tab=configuracoes');
  await page.getByRole('button', { name: 'Claro', exact: true }).click();
  await verifyCanvas(page, 'light');
  await page.getByRole('button', { name: 'Escuro', exact: true }).click();
  await verifyCanvas(page, 'dark');
  await page.reload();
  await verifyCanvas(page, 'dark');
});
