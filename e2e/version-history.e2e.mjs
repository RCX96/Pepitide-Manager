import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const key = 'peptide-manager-v1';

async function createPlan(page, title) {
  await page.getByRole('button', { name: 'Planejar aplicação' }).click();
  const dialog = page.getByRole('dialog', { name: 'Planejar aplicação' });
  await dialog.getByLabel('Nome do compromisso').fill(title);
  await dialog.getByRole('button', { name: 'OK' }).click();
}

test('versões locais opcionais preservam três estados anteriores e permitem download', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-22T15:00:00Z'));
  await page.goto('/?tab=configuracoes');
  await page.getByRole('button', { name: 'Ativar versões locais' }).click();
  await page.getByRole('button', { name: 'INÍCIO', exact: true }).click();
  for (let index = 1; index <= 4; index++) {
    await createPlan(page, 'Compromisso fictício ' + index);
  }
  await page.getByRole('button', { name: 'AJUSTES', exact: true }).click();
  await expect(page.getByRole('button', { name: /Baixar versão anterior/ })).toHaveCount(3);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar versão anterior 1', exact: true }).click();
  const download = await downloadPromise;
  const payload = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(payload.data.personalEntries).toHaveLength(3);
  expect(payload.integrity.dataHash).toMatch(/^[a-f0-9]{64}$/);
  await page.reload();
  await expect(page.getByRole('button', { name: /Baixar versão anterior/ })).toHaveCount(3);
  await page.getByRole('button', { name: 'Desativar versões locais' }).click();
  await page.getByRole('button', { name: 'Desativar e apagar versões' }).click();
  await expect(page.getByRole('button', { name: /Baixar versão anterior/ })).toHaveCount(0);
  expect(
    await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).personalEntries.length, key),
  ).toBe(4);
});

test('dados corrompidos não são sobrescritos e versões anteriores continuam disponíveis para download', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-22T15:00:00Z'));
  await page.goto('/?tab=configuracoes');
  await page.getByRole('button', { name: 'Ativar versões locais' }).click();
  await page.getByRole('button', { name: 'INÍCIO', exact: true }).click();
  await createPlan(page, 'Compromisso fictício');
  await createPlan(page, 'Compromisso posterior');
  await page.evaluate((key) => localStorage.setItem(key, '{inválido'), key);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Recuperação de dados' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Baixar versão anterior 1' })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), key)).toBe('{inválido');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar versão anterior 1' }).click();
  const download = await downloaded;
  await page.locator('#restoreFile').setInputFiles(await download.path());
  await page.getByRole('button', { name: 'Importar arquivo' }).click();
  await page.getByRole('button', { name: 'Sim, excluir' }).click();
  await expect(page.getByRole('heading', { name: 'Recuperação de dados' })).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        (key) => JSON.parse(localStorage.getItem(key)).personalEntries[0]?.title,
        key,
      ),
    )
    .toBe('Compromisso fictício');
  expect(await page.evaluate((key) => localStorage.getItem(key + '-pre-restore'), key)).toBe(
    '{inválido',
  );
});

test('servidor de homologação não expõe arquivos internos do repositório', async ({ request }) => {
  expect((await request.get('/index.html')).status()).toBe(200);
  for (const route of [
    '/.git/config',
    '/package.json',
    '/.npm-cache/',
    '/js/%5C..%5C.git%5Cconfig',
  ]) {
    expect((await request.get(route)).status(), route).toBe(404);
  }
});
