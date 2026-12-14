import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const key = 'peptide-manager-v1';

async function createCycle(page, title) {
  await page.getByRole('button', { name: 'CICLOS', exact: true }).click();
  await page.locator('[data-action="new-cycle"]').click();
  const dialog = page.locator('#cycleFormDialog');
  await dialog.locator('#cycleName').fill(title);
  await dialog.locator('button[type="submit"]').click();
}

test('versões locais opcionais preservam três estados anteriores e permitem download', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-22T15:00:00Z'));
  await page.goto('/?tab=configuracoes');
  await page.getByRole('button', { name: 'Ativar versões locais' }).click();
  await page.getByRole('button', { name: 'INÍCIO', exact: true }).click();
  for (let index = 1; index <= 4; index++) {
    await createCycle(page, 'Compromisso fictício ' + index);
  }
  await page.getByRole('button', { name: 'AJUSTES', exact: true }).click();
  await expect(page.getByRole('button', { name: /Baixar versão anterior/ })).toHaveCount(3);
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Baixar versão anterior 1', exact: true }).click();
  const download = await downloadPromise;
  const payload = JSON.parse(await readFile(await download.path(), 'utf8'));
  expect(payload.data.cycles).toHaveLength(3);
  expect(payload.integrity.dataHash).toMatch(/^[a-f0-9]{64}$/);
  await page.reload();
  await expect(page.getByRole('button', { name: /Baixar versão anterior/ })).toHaveCount(3);
  await page.getByRole('button', { name: 'Desativar versões locais' }).click();
  await page.getByRole('button', { name: 'Desativar e apagar versões' }).click();
  await expect(page.getByRole('button', { name: /Baixar versão anterior/ })).toHaveCount(0);
  expect(
    await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).cycles.length, key),
  ).toBe(4);
});

test('dados corrompidos não são sobrescritos e versões anteriores continuam disponíveis para download', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-22T15:00:00Z'));
  await page.goto('/?tab=configuracoes');
  await page.getByRole('button', { name: 'Ativar versões locais' }).click();
  await page.getByRole('button', { name: 'INÍCIO', exact: true }).click();
  await createCycle(page, 'Compromisso fictício');
  await createCycle(page, 'Compromisso posterior');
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
    .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)).cycles[0]?.name, key))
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

test('restaura backup criptografado em outro perfil e rejeita senha incorreta', async ({
  page,
  browser,
}) => {
  const fictionalCycle = 'Ciclo fictício para recuperar';
  const backupPassword = 'senha-ficticia-de-backup';
  await page.goto('/');
  await createCycle(page, fictionalCycle);
  await page.getByRole('button', { name: 'AJUSTES', exact: true }).click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar criptografado' }).click();
  await page.locator('#promptInput').fill(backupPassword);
  await page.getByRole('button', { name: 'OK', exact: true }).click();
  const download = await downloaded;
  const file = await download.path();
  const raw = await readFile(file, 'utf8');
  expect(JSON.parse(raw)).toMatchObject({ encrypted: true, algorithm: 'AES-256-GCM' });
  expect(raw).not.toContain(fictionalCycle);

  const other = await browser.newContext();
  try {
    const restored = await other.newPage();
    await restored.goto(new URL('/?tab=configuracoes', page.url()).href);
    await restored.locator('#restoreFile').setInputFiles(file);
    await restored.getByRole('button', { name: 'Importar criptografado' }).click();
    await restored.locator('#promptInput').fill('senha-incorreta');
    await restored.getByRole('button', { name: 'OK', exact: true }).click();
    await expect(
      restored.getByText('Não foi possível abrir o backup criptografado.', { exact: false }),
    ).toBeVisible();
    expect(await restored.evaluate((key) => localStorage.getItem(key), key)).not.toContain(
      fictionalCycle,
    );
    await restored.getByRole('button', { name: 'Importar criptografado' }).click();
    await restored.locator('#promptInput').fill(backupPassword);
    await restored.getByRole('button', { name: 'OK', exact: true }).click();
    await restored.getByRole('button', { name: 'Sim, excluir' }).click();
    await expect(restored.getByText('Backup criptografado restaurado.')).toBeVisible();
    await restored.reload();
    await restored.getByRole('button', { name: 'CICLOS', exact: true }).click();
    await expect(restored.getByRole('heading', { name: fictionalCycle })).toBeVisible();
  } finally {
    await other.close();
  }
});
