import { test, expect } from '@playwright/test';
import { join } from 'node:path';

const key = 'peptide-manager-v1';
const modal = (page) => page.locator('dialog#cycleFormDialog');
const trigger = (page) => page.getByRole('button', { name: '+ Novo ciclo', exact: true });
const submit = (page) =>
  modal(page).getByRole('button', { name: 'Salvar ciclo', exact: true }).click();
const stored = (page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) || '{}').cycles || [], key);

const original = {
  id: 'c1d2',
  name: 'Ciclo exemplo',
  start: '2026-12-01',
  end: '2026-12-31',
  status: 'active',
  notes: 'Observação original',
  pauses: [{ start: '2026-12-03', end: '2026-12-04' }],
  updatedAt: '2026-12-09T12:00:00.000Z',
};

async function seed(page) {
  await page.clock.setFixedTime(new Date('2026-12-09T15:00:00Z'));
  await page.addInitScript(
    ({ key, original }) => {
      if (!localStorage.getItem(key))
        localStorage.setItem(
          key,
          JSON.stringify({ cycles: [original], applications: [], weights: [] }),
        );
    },
    { key, original },
  );
}

for (const { width, height, theme } of [
  { width: 1280, height: 800, theme: 'dark' },
  { width: 390, height: 844, theme: 'light' },
]) {
  test(`novo ciclo fica oculto até clicar (${width}px, ${theme})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await seed(page);
    await page.goto('/?tab=ciclos');
    await expect(trigger(page)).toHaveCount(1);
    await expect(page.locator('[data-form="cycle"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Meus ciclos' })).toBeVisible();
    if (process.env.CYCLE_POPUP_PREVIEW_DIR) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: join(process.env.CYCLE_POPUP_PREVIEW_DIR, `novo-ciclo-pagina-${width}.png`),
        animations: 'disabled',
      });
    }
    const dismissals = [
      () => modal(page).getByRole('button', { name: 'Fechar' }).click(),
      () => modal(page).getByRole('button', { name: 'Cancelar' }).click(),
      () => page.keyboard.press('Escape'),
      ...(width > 700 ? [() => page.mouse.click(5, 5)] : []),
    ];
    for (const dismiss of dismissals) {
      await trigger(page).click();
      await expect(modal(page)).toBeVisible();
      if (width <= 700) {
        const bounds = await modal(page).boundingBox();
        expect(bounds.x).toBe(0);
        expect(bounds.width).toBe(width);
        expect(bounds.y + bounds.height).toBe(height);
      }
      await expect(modal(page).locator('#cycleName')).toBeFocused();
      await expect(modal(page).locator('#cycleName')).toHaveValue('');
      await expect(modal(page).locator('#cycleStart')).toHaveValue('2026-12-09');
      await modal(page).locator('#cycleName').fill('Rascunho não salvo');
      await dismiss();
      await expect(modal(page)).toHaveCount(0);
      await expect(trigger(page)).toBeFocused();
      expect(await stored(page)).toMatchObject([original]);
    }
    await trigger(page).click();
    if (process.env.CYCLE_POPUP_PREVIEW_DIR) {
      await page.screenshot({
        path: join(process.env.CYCLE_POPUP_PREVIEW_DIR, `novo-ciclo-popup-${width}.png`),
        animations: 'disabled',
      });
    }
    await expect(modal(page).locator('#cycleNotes')).toHaveValue('');
    await modal(page).locator('#cycleName').fill('Novo ciclo fictício');
    await modal(page).locator('#cycleEnd').fill('2026-12-08');
    await submit(page);
    await expect(modal(page).locator('#cycleEnd')).toHaveAttribute('aria-invalid', 'true');
    expect(await stored(page)).toHaveLength(1);
    await modal(page).locator('#cycleEnd').fill('2026-12-30');
    await submit(page);
    await expect(modal(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Novo ciclo fictício' })).toBeVisible();
    await expect(trigger(page)).toBeFocused();
    expect(await stored(page)).toHaveLength(2);
  });
}

test('editar ciclo abre os campos preenchidos e preserva o ID e as pausas', async ({ page }) => {
  await seed(page);
  await page.goto('/?tab=ciclos');
  const edit = page
    .locator('[data-cycle-id="c1d2"]')
    .getByRole('button', { name: 'Editar', exact: true });
  await edit.click();
  await expect(modal(page).getByRole('heading', { name: 'Editar ciclo' })).toBeVisible();
  for (const [selector, value] of Object.entries({
    '#cycleName': original.name,
    '#cycleStart': original.start,
    '#cycleEnd': original.end,
    '#cycleStatus': original.status,
    '#cycleNotes': original.notes,
  })) {
    await expect(modal(page).locator(selector)).toHaveValue(value);
  }
  await modal(page).locator('#cycleNotes').fill('Alteração descartada');
  await modal(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(modal(page)).toHaveCount(0);
  expect(await stored(page)).toMatchObject([original]);
  await edit.click();
  await modal(page).locator('#cycleName').fill('Ciclo editado');
  await submit(page);
  await expect(modal(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Ciclo editado' })).toBeVisible();
  expect(await stored(page)).toMatchObject([
    { ...original, name: 'Ciclo editado', updatedAt: '2026-12-09T15:00:00.000Z' },
  ]);
  await expect(page.locator('[data-form="cycle"]')).toHaveCount(0);
});

test('Criar ciclo no Início abre diretamente o popup; Voltar não salva rascunho', async ({
  page,
}) => {
  await page.goto('/');
  await page
    .locator('.today-panel')
    .getByRole('button', { name: 'Criar ciclo', exact: true })
    .click();
  await expect(page).toHaveURL(/tab=ciclos/);
  await expect(modal(page)).toBeVisible();
  await modal(page).locator('#cycleName').fill('Rascunho');
  await page.goBack();
  await expect(page.locator('#app')).toHaveAttribute('data-tab', 'inicio');
  await expect(modal(page)).toHaveCount(0);
  expect(await stored(page)).toHaveLength(0);
  await page.getByRole('button', { name: 'CICLOS', exact: true }).click();
  await expect(trigger(page)).toHaveCount(1);
  await expect(page.locator('#app button')).toHaveCount(1);
  await expect(page.locator('[data-form="cycle"]')).toHaveCount(0);
});

test('falha de gravação mantém ciclo no popup e permite tentar novamente', async ({ page }) => {
  await seed(page);
  await page.goto('/?tab=ciclos');
  await page
    .locator('[data-cycle-id="c1d2"]')
    .getByRole('button', { name: 'Editar', exact: true })
    .click();
  await modal(page).locator('#cycleName').fill('Alterado após falha');
  await modal(page).locator('#cycleStatus').selectOption('paused');
  await page.evaluate((key) => {
    const write = Storage.prototype.setItem;
    window.restoreStorageWrite = () => {
      Storage.prototype.setItem = write;
    };
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException('Falha simulada', 'QuotaExceededError');
      return write.call(this, name, value);
    };
  }, key);
  await submit(page);
  await expect(modal(page).locator('[data-save-error]')).toContainText(
    'Não foi possível salvar o ciclo',
  );
  await expect(modal(page).locator('#cycleName')).toHaveValue('Alterado após falha');
  expect(await stored(page)).toMatchObject([original]);
  await page.evaluate(async () => {
    const { db } = await import('/js/state.js');
    if (db.cycles[0].pauses.length !== 1 || db.cycles[0].status !== 'active')
      throw new Error('Rollback incompleto');
    window.restoreStorageWrite();
  });
  await submit(page);
  await expect(modal(page)).toHaveCount(0);
  expect(await stored(page)).toMatchObject([
    {
      ...original,
      name: 'Alterado após falha',
      status: 'paused',
      pauses: [...original.pauses, { start: '2026-12-09', end: null }],
      updatedAt: '2026-12-09T15:00:00.000Z',
    },
  ]);
});

test('edição obsoleta não substitui alterações de ciclo recebidas enquanto o popup está aberto', async ({
  page,
}) => {
  await seed(page);
  await page.goto('/?tab=ciclos');
  await page
    .locator('[data-cycle-id="c1d2"]')
    .getByRole('button', { name: 'Editar', exact: true })
    .click();
  await modal(page).locator('#cycleName').fill('Rascunho antigo');
  await page.evaluate(async () => {
    const { db } = await import('/js/state.js');
    const { save } = await import('/js/util.js');
    db.cycles = db.cycles.map((cycle) => ({
      ...cycle,
      name: 'Ciclo sincronizado',
      updatedAt: '2026-12-09T14:00:00.000Z',
    }));
    save();
  });
  await submit(page);
  await expect(modal(page).locator('[data-save-error]')).toContainText('Este ciclo foi atualizado');
  await expect(modal(page).locator('#cycleName')).toHaveValue('Rascunho antigo');
  expect(await stored(page)).toMatchObject([
    { ...original, name: 'Ciclo sincronizado', updatedAt: '2026-12-09T14:00:00.000Z' },
  ]);
  await modal(page).getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.getByRole('heading', { name: 'Ciclo sincronizado' })).toBeVisible();
});
