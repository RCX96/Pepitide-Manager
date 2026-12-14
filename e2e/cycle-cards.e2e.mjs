import { test, expect } from '@playwright/test';
import { join } from 'node:path';

const key = 'peptide-manager-v1';
const updatedAt = '2026-12-09T12:00:00.000Z';
const cycles = [
  {
    id: 'c1d2',
    name: 'Ciclo exemplo',
    start: '2026-12-01',
    end: '2026-12-31',
    status: 'active',
    pauses: [],
    notes: 'Observação fictícia do ciclo.',
    updatedAt,
  },
  {
    id: 'c2d3',
    name: 'Ciclo de acompanhamento',
    start: '2026-12-03',
    end: '',
    status: 'paused',
    pauses: [{ start: '2026-12-07', end: null }],
    notes: '',
    updatedAt,
  },
];
const applications = ['a1', 'a2'].map((id, index) => ({
  id,
  date: '2026-12-04',
  time: index ? '16:00' : '08:00',
  cycleId: 'c1d2',
  notes: '',
  compounds: [{ name: 'Composto fictício', dose: 1, unit: 'mg' }],
  updatedAt,
}));

async function seed(page, theme) {
  await page.clock.setFixedTime(new Date('2026-12-09T15:00:00Z'));
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.addInitScript(
    ({ key, cycles, applications, theme }) => {
      localStorage.setItem('peptide-manager-theme', theme);
      if (!localStorage.getItem(key))
        localStorage.setItem(key, JSON.stringify({ cycles, applications, weights: [] }));
    },
    { key, cycles, applications, theme },
  );
}

function card(page, id) {
  return page.locator(`.cycle-card[data-cycle-id="${id}"]`);
}

async function verifySummary(page) {
  const active = card(page, 'c1d2');
  const paused = card(page, 'c2d3');
  await expect(active.locator('.pill')).toHaveText('Em andamento');
  await expect(active.locator('[data-fact="active-days"] dd')).toHaveText('9');
  await expect(active.locator('[data-fact="elapsed-days"]')).toHaveCount(0);
  await expect(active.locator('[data-fact="applications"] dd')).toHaveText('2');
  await expect(active.locator('[data-fact="end"] dd')).toHaveText('31/12/2026');
  await expect(active.getByRole('progressbar')).toHaveAttribute('value', '29');
  await expect(active.locator('.cycle-timeline')).toContainText('Faltam 22 dias');
  await expect(paused.locator('.pill')).toHaveText('Pausado');
  await expect(paused.locator('[data-fact="active-days"] dd')).toHaveText('4');
  await expect(paused.locator('[data-fact="elapsed-days"] dd')).toHaveText('7');
  await expect(paused.locator('[data-fact="applications"] dd')).toHaveText('0');
  await expect(paused.locator('[data-fact="end"] dd')).toHaveText('Não definido');
  await expect(paused.getByRole('progressbar')).toHaveCount(0);
}

for (const config of [
  { width: 1440, height: 1000, theme: 'dark' },
  { width: 1440, height: 1000, theme: 'light' },
  { width: 390, height: 844, theme: 'light' },
  { width: 320, height: 720, theme: 'dark' },
]) {
  test(`ciclos em blocos sem repetições (${config.width}px, ${config.theme})`, async ({ page }) => {
    await page.setViewportSize({ width: config.width, height: config.height });
    await seed(page, config.theme);
    await page.goto('/');
    await verifySummary(page);
    const grid = page.locator('.cycle-card-grid');
    await expect(grid).toBeVisible();
    const boxes = await grid.locator('.cycle-card').evaluateAll((nodes) =>
      nodes.map((node) => {
        const box = node.getBoundingClientRect();
        return { x: box.x, y: box.y, overflow: node.scrollWidth > node.clientWidth + 1 };
      }),
    );
    expect(boxes).toHaveLength(2);
    expect(boxes.every((box) => !box.overflow)).toBe(true);
    if (config.width >= 1000) expect(boxes[0].y).toBe(boxes[1].y);
    else expect(boxes[1].y).toBeGreaterThan(boxes[0].y);
    if (process.env.CYCLE_PREVIEW_DIR && config.width !== 320) {
      await page.evaluate(() => document.fonts.ready);
      await grid.screenshot({
        path: join(
          process.env.CYCLE_PREVIEW_DIR,
          `ciclos-inicio-${config.width}-${config.theme}.png`,
        ),
        animations: 'disabled',
      });
    }
    await card(page, 'c1d2').getByRole('button', { name: 'Ver ciclo', exact: true }).click();
    await verifySummary(page);
    const active = card(page, 'c1d2');
    await expect(active.locator('xpath=../..')).toContainText('Em andamento');
    await expect(
      card(page, 'c2d3').locator('xpath=../..').getByRole('heading', { name: 'Pausados' }),
    ).toBeVisible();
    await expect(active.locator('[data-fact="application-date"] dd')).toHaveText('04/12/2026');
    await expect(
      active.locator('[data-fact="first-application"], [data-fact="last-application"]'),
    ).toHaveCount(0);
    await expect(active.locator('.cycle-notes')).toContainText('Observação fictícia do ciclo.');
    await expect(card(page, 'c2d3').locator('.cycle-notes')).toHaveCount(0);
    await expect(card(page, 'c2d3').getByText('Pausas (1)', { exact: true })).toBeVisible();
    await expect(active.getByRole('button', { name: 'Aplicações' })).toBeVisible();
    await expect(active.getByRole('button', { name: 'Editar' })).toBeVisible();
    await expect(active.getByRole('button', { name: 'Pausar' })).toBeVisible();
    await expect(active.getByRole('button', { name: 'Finalizar' })).toBeVisible();
    await expect(active.getByRole('button', { name: 'Excluir' })).toBeVisible();
    if (process.env.CYCLE_PREVIEW_DIR && config.width !== 320) {
      await page
        .locator('.cycle-status-group')
        .first()
        .screenshot({
          path: join(
            process.env.CYCLE_PREVIEW_DIR,
            `ciclos-detalhes-${config.width}-${config.theme}.png`,
          ),
          animations: 'disabled',
        });
    }
  });
}
