import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const key = 'peptide-manager-v1';
const updatedAt = '2026-11-22T15:00:00.000Z';
const entries = [
  {
    id: 't1',
    kind: 'template',
    title: 'Modelo fictício',
    time: '',
    notes: '',
    compounds: [{ name: 'A', dose: 1, unit: 'mg' }],
    updatedAt,
  },
  {
    id: 'p1',
    kind: 'plan',
    title: 'Compromisso fictício',
    date: '2026-11-22',
    templateId: 't1',
    status: 'planned',
    updatedAt,
  },
  { id: 'd1', kind: 'diary', date: '2026-11-22', notes: 'Anotação fictícia', updatedAt },
];

for (const [timezoneId, expected] of [
  ['America/Sao_Paulo', '2026-11-30'],
  ['Asia/Tokyo', '2026-12-01'],
]) {
  test(`calendário respeita a data local em ${timezoneId}`, async ({ browser }) => {
    const context = await browser.newContext({ timezoneId });
    try {
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date('2026-12-01T01:00:00Z'));
      await page.goto('http://127.0.0.1:4173/');
      await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-id', expected);
      await page.getByRole('button', { name: 'Mês', exact: true }).click();
      await page.locator('.calendar-day:not(.selected)').first().click();
      await page.reload();
      await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-id', expected);
      await expect(page.locator('.calendar-grid')).not.toHaveClass(/calendar-week-grid/);
    } finally {
      await context.close();
    }
  });
}

test('backup real restaura itens pessoais e rejeita alteração de checksum', async ({ page }) => {
  await page.addInitScript(
    ({ key, entries }) => {
      if (!localStorage.getItem(key))
        localStorage.setItem(
          key,
          JSON.stringify({ applications: [], cycles: [], weights: [], personalEntries: entries }),
        );
    },
    { key, entries },
  );
  await page.goto('/?tab=configuracoes');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar backup JSON' }).click();
  const download = await downloaded;
  const payload = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(payload.data.personalEntries).toEqual(entries);
  await page.evaluate((key) => {
    const db = JSON.parse(localStorage.getItem(key));
    db.personalEntries = [];
    localStorage.setItem(key, JSON.stringify(db));
  }, key);
  await page.reload();
  const upload = async (data) => {
    await page.locator('#restoreFile').setInputFiles({
      name: 'teste.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)),
    });
    await page.getByRole('button', { name: 'Importar arquivo' }).click();
  };
  const tampered = structuredClone(payload);
  tampered.data.personalEntries[2].notes = 'Alteração inválida';
  await upload(tampered);
  await expect(page.getByText(/Falha no checksum/)).toBeVisible();
  expect(
    await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).personalEntries, key),
  ).toEqual([]);
  await upload(payload);
  await page.getByRole('button', { name: 'Sim, excluir' }).click();
  await expect(page.getByText(/Backup restaurado e validado/)).toBeVisible();
  await expect
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)).personalEntries, key))
    .toEqual(entries);
  await page.reload();
  expect(
    await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).personalEntries, key),
  ).toEqual(entries);
});

test('um compromisso inconsistente com aplicação existente não duplica o ID', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-22T15:00:00Z'));
  await page.addInitScript(
    ({ key, updatedAt }) => {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(
        key,
        JSON.stringify({
          applications: [
            {
              id: 'p1',
              date: '2026-11-22',
              cycleId: 'c1',
              time: '',
              notes: 'Original',
              compounds: [{ name: 'A', dose: 1, unit: 'mg' }],
              updatedAt,
            },
          ],
          cycles: [
            {
              id: 'c1',
              name: 'Ciclo fictício',
              start: '2026-11-01',
              status: 'active',
              pauses: [],
              updatedAt,
            },
          ],
          weights: [],
          personalEntries: [
            {
              id: 'p1',
              kind: 'plan',
              title: 'Compromisso inconsistente',
              date: '2026-11-22',
              status: 'planned',
              updatedAt,
            },
          ],
        }),
      );
    },
    { key, updatedAt },
  );
  await page.goto('/');
  await page
    .getByRole('region', { name: 'Agenda de hoje' })
    .getByRole('button', { name: 'Registrar' })
    .click();
  const form = page.locator('#appFormDialog');
  await form.locator('#appCycle').selectOption('c1');
  await form.locator('#compoundName0').fill('A');
  await form.locator('#compoundDose0').fill('1');
  await form.locator('button[type=submit]').click();
  await expect(form.locator('[data-save-error]')).toBeVisible();
  const records = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)).applications,
    key,
  );
  expect(records).toHaveLength(1);
  expect(records[0]).toMatchObject({ id: 'p1', notes: 'Original' });
});
