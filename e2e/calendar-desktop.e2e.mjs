import { test, expect } from '@playwright/test';
import { join } from 'node:path';

const key = 'peptide-manager-v1';
const date = '2026-12-07';
const compound = (name) => ({ name, dose: 1, unit: 'mg' });
const application = (id, date, time, names) => ({
  id,
  date,
  time,
  cycleId: 'c1d2',
  notes: '',
  compounds: names.map(compound),
  updatedAt: '2026-12-07T12:00:00.000Z',
});
const records = [
  application('a3', date, '18:00', ['Composto A']),
  application('a1', date, '08:30', ['Composto A', 'Composto B']),
  application('a2', date, '12:15', ['Composto C']),
  application('a4', date, '', ['Composto D']),
  application('b1', '2026-12-09', '09:00', ['Composto de nome mais longo para teste']),
  application('c1', '2026-12-11', '16:00', ['Composto B']),
];
async function seed(page, theme) {
  await page.clock.setFixedTime(new Date('2026-12-07T15:00:00Z'));
  await page.addInitScript(
    ({ key, records, theme }) => {
      localStorage.setItem('peptide-manager-theme', theme);
      if (localStorage.getItem(key)) return;
      localStorage.setItem(
        key,
        JSON.stringify({
          applications: records,
          cycles: [
            {
              id: 'c1d2',
              name: 'Ciclo fictício',
              start: '2026-12-01',
              status: 'active',
              pauses: [],
              updatedAt: '2026-12-07T12:00:00.000Z',
            },
          ],
          weights: [],
        }),
      );
    },
    { key, records, theme },
  );
}

for (const theme of ['light', 'dark']) {
  test(`calendário desktop mostra registros e horários, tema ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await seed(page, theme);
    await page.goto('/');
    const day = page.locator(`.calendar-day[data-id="${date}"]`);
    await expect(day.locator('.calendar-entry-count')).toHaveText('4 registros');
    await expect(day.locator('.calendar-entry-time')).toHaveText([
      '08:30',
      '12:15',
      '18:00',
      'Sem horário',
    ]);
    await expect(day.locator('.calendar-entry-name')).toHaveText([
      'Composto A + Composto B',
      'Composto C',
      'Composto A',
      'Composto D',
    ]);
    await expect(day.locator('.calendar-count')).toBeHidden();
    await expect(page.locator('.cal-legend')).toBeHidden();
    await expect(day).toHaveAttribute(
      'aria-label',
      /4 aplicação\(ões\).*08:30: Composto A \+ Composto B/,
    );
    const longName = page.locator('.calendar-day[data-id="2026-12-09"] .calendar-entry-name');
    await expect(longName).toBeVisible();
    expect(await longName.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    if (process.env.CALENDAR_PREVIEW_DIR) {
      await page.evaluate(() => document.fonts.ready);
      await page.locator('.calendar-panel').screenshot({
        path: join(process.env.CALENDAR_PREVIEW_DIR, `calendario-desktop-semana-${theme}.png`),
        animations: 'disabled',
      });
    }
    await page.getByRole('button', { name: 'Mês', exact: true }).click();
    await expect(day.locator('.calendar-entry')).toHaveCount(3);
    await expect(day.locator('.calendar-entry-more')).toHaveText('+1 aplicação');
    if (process.env.CALENDAR_PREVIEW_DIR) {
      await page.locator('.calendar-panel').screenshot({
        path: join(process.env.CALENDAR_PREVIEW_DIR, `calendario-desktop-mes-${theme}.png`),
        animations: 'disabled',
      });
    }
    const otherDay = page.locator('.calendar-day[data-id="2026-12-09"]');
    await otherDay.click();
    await expect(otherDay).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#calendarDayDialog')).toHaveCount(0);
    await day.dblclick();
    await expect(page.locator('#calendarDayTitle')).toBeFocused();
    await expect(page.locator('.calendar-list .item')).toHaveCount(4);
    await expect(page.locator('.calendar-list')).toContainText('Composto D');
    await page.keyboard.press('Escape');
    await expect(day).toBeFocused();
    await page.locator('.calendar-day[data-id="2026-12-09"]').press('Enter');
    await expect(page.locator('.calendar-list')).toContainText(
      'Composto de nome mais longo para teste',
    );
  });
}

test.describe('calendário por toque', () => {
  test.use({ hasTouch: true, isMobile: true });
  test('calendário mobile continua compacto, sem cartões de desktop', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seed(page, 'dark');
    await page.goto('/');
    const day = page.locator(`.calendar-day[data-id="${date}"]`);
    await expect(day.locator('.calendar-desktop-entries')).toBeHidden();
    await expect(day.locator('.calendar-mobile-entry')).toBeVisible();
    await expect(day.locator('.calendar-mobile-time')).toHaveText('08:30');
    await expect(day.locator('.calendar-mobile-name')).toHaveText('Composto A');
    await expect(day.locator('.calendar-mobile-more')).toHaveText('+3');
    await page.getByRole('button', { name: 'Mês', exact: true }).click();
    await expect(day.locator('.calendar-mobile-entry')).toHaveCount(0);
    await expect(day.locator('.calendar-count .cal-dots')).toBeVisible();
    await expect(page.locator('.cal-legend')).toBeVisible();
    await day.tap();
    await expect(page.locator('#calendarDayDialog')).toHaveCount(0);
    await day.tap();
    await expect(page.locator('.calendar-list .item')).toHaveCount(4);
  });
});

test('visão mensal preenche as bordas com datas reais sem trocar de mês ao selecionar', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-17T15:00:00Z'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Mês', exact: true }).click();
  const grid = page.locator('.calendar-grid');
  const days = grid.locator('.calendar-day');
  await expect(days).toHaveCount(35);
  const previous = days.first();
  await expect(previous).toHaveAttribute('data-id', '2026-11-30');
  await expect(previous).toHaveClass(/adjacent-month/);
  await expect(days.last()).toHaveAttribute('data-id', '2027-01-03');
  await previous.dblclick();
  await expect(page.getByRole('dialog', { name: /Aplicações de 30\/11\/2026/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(previous).toBeFocused();
  await expect(previous).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.calendar-panel h2')).toContainText('dezembro');
  await page.getByRole('button', { name: 'Próximo período' }).click();
  await expect(page.locator('.calendar-panel h2')).toContainText('janeiro');
});
