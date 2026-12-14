import { test, expect } from '@playwright/test';

const date = '2026-11-22';
const compounds = [
  { name: 'Composto A', dose: 1, unit: 'mg' },
  { name: 'Composto B', dose: 25, unit: 'mcg' },
];
const original = {
  id: 'a2',
  date,
  time: '18:30',
  cycleId: 'c1d2',
  notes: 'Nota original',
  compounds,
};
const key = 'peptide-manager-v1';
const stored = (page) =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key)).applications, key);
const modal = (page) => page.locator('dialog#appFormDialog');
const openNew = (page) => page.getByRole('button', { name: 'Nova aplicação' }).click();
const row = (page) => page.locator('#applicationList .item').filter({ hasText: 'Nota original' });
const appAction = async (scope, name) => {
  await scope.getByLabel('Ações da aplicação').click();
  await scope.getByRole('button', { name, exact: true }).click();
};
const submit = (page) => modal(page).locator('button[type=submit]').click();
async function seed(page, records = [], cycleOverrides = {}) {
  await page.addInitScript(
    ({ key, records, cycleOverrides }) => {
      if (localStorage.getItem(key)) return;
      const updatedAt = new Date().toISOString();
      localStorage.setItem(
        key,
        JSON.stringify({
          applications: records.map((a) => ({ ...a, updatedAt })),
          cycles: [
            {
              id: 'c1d2',
              name: 'Ciclo teste',
              start: '2026-11-01',
              end: '2026-11-30',
              status: 'active',
              notes: '',
              pauses: [],
              updatedAt,
              ...cycleOverrides,
            },
          ],
          weights: [],
          goal: null,
          trash: [],
          compoundCatalog: [],
          reminders: [],
          deleted: [],
          schemaVersion: 3,
        }),
      );
    },
    { key, records, cycleOverrides },
  );
}

for (const entry of ['Registrar aplicação', 'Nova aplicação']) {
  test(`${entry}: X, fundo, Esc, foco e formulário limpo`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await seed(page);
    await page.goto(entry === 'Nova aplicação' ? '/?tab=aplicacoes' : '/');
    const trigger = page.getByRole('button', { name: entry });
    for (const dismiss of [
      () => modal(page).getByRole('button', { name: 'Fechar' }).click(),
      () => page.mouse.click(5, 5),
      () => page.keyboard.press('Escape'),
    ]) {
      await trigger.click();
      await expect(modal(page)).toHaveCount(1);
      await expect(modal(page).locator('#appDate')).toBeFocused();
      await expect(modal(page).locator('#compoundName0')).toHaveValue('');
      await modal(page).locator('#appNotes').fill('Descartar');
      await dismiss();
      await expect(modal(page)).toHaveCount(0);
      await expect(trigger).toBeFocused();
      expect(await stored(page)).toHaveLength(0);
    }
    await trigger.click();
    await expect(modal(page).locator('#appNotes')).toHaveValue('');
  });
}
test('histórico vazio: Registrar a primeira aplicação abre o popup', async ({ page }) => {
  await seed(page);
  await page.goto('/?tab=aplicacoes');
  await page.getByRole('button', { name: 'Registrar a primeira aplicação' }).click();
  await expect(modal(page)).toBeVisible();
});
test('Editar preenche todos os campos e persiste alteração no mesmo ID', async ({ page }) => {
  await seed(page, [original]);
  await page.goto('/?tab=aplicacoes');
  await appAction(row(page), 'Editar');
  for (const [selector, value] of Object.entries({
    '#appDate': date,
    '#appTime': '18:30',
    '#appCycle': 'c1d2',
    '#appNotes': 'Nota original',
    '#compoundName0': 'Composto A',
    '#compoundDose0': '1',
    '#compoundUnit0': 'mg',
    '#compoundName1': 'Composto B',
    '#compoundDose1': '25',
    '#compoundUnit1': 'mcg',
  })) {
    await expect(modal(page).locator(selector)).toHaveValue(value);
  }
  await modal(page).locator('#appNotes').fill('Nota editada');
  await submit(page);
  await expect(modal(page)).toHaveCount(0);
  await page.reload();
  expect(await stored(page)).toMatchObject([{ ...original, notes: 'Nota editada' }]);
});
test('Voltar durante edição não cria uma segunda aplicação', async ({ page }) => {
  await seed(page, [original]);
  await page.goto('/');
  await page.getByRole('button', { name: 'APLICAÇÕES', exact: true }).click();
  await appAction(row(page), 'Editar');
  await modal(page).locator('#appNotes').fill('Edição com Voltar');
  await page.goBack();
  await expect(page.locator('#app')).toHaveAttribute('data-tab', 'inicio');
  await expect(modal(page)).toHaveCount(0);
  expect(await stored(page)).toMatchObject([original]);
});
for (const action of ['Duplicar', 'Repetir último registro']) {
  test(`${action}: compostos copiados, novo ID e original intacto`, async ({ page }) => {
    const earlier = {
      ...original,
      id: 'a1',
      time: '08:00',
      notes: 'Nota anterior',
      compounds: [{ name: 'Outro', dose: 2, unit: 'mg' }],
    };
    await seed(page, [earlier, original]);
    await page.goto(action === 'Duplicar' ? '/?tab=aplicacoes' : '/');
    const old = await stored(page);
    if (action === 'Duplicar') {
      await appAction(row(page), action);
    } else {
      await page.getByRole('button', { name: action }).click();
    }
    const today = await page.evaluate(() => new Date().toLocaleDateString('en-CA'));
    for (const [selector, value] of Object.entries({
      '#appDate': today,
      '#appTime': '',
      '#appNotes': '',
      '#appCycle': '',
      '#compoundName0': 'Composto A',
      '#compoundDose0': '1',
      '#compoundUnit0': 'mg',
      '#compoundName1': 'Composto B',
      '#compoundDose1': '25',
      '#compoundUnit1': 'mcg',
    })) {
      await expect(modal(page).locator(selector)).toHaveValue(value);
    }
    await modal(page).locator('#appCycle').selectOption('c1d2');
    await submit(page);
    await expect(modal(page)).toHaveCount(0);
    const result = await stored(page);
    expect(result).toHaveLength(3);
    expect(result.filter((a) => ['a1', 'a2'].includes(a.id))).toEqual(old);
    expect(result.find((a) => !['a1', 'a2'].includes(a.id))).toMatchObject({
      date: today,
      cycleId: 'c1d2',
      compounds,
    });
  });
}
for (const view of ['Mês', 'Semana']) {
  test(`Calendário ${view}: seleciona dia e abre cadastro com a data`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-11-22T15:00:00Z'));
    await seed(page, [original]);
    await page.goto('/');
    await page.getByRole('button', { name: view, exact: true }).click();
    for (const day of [date, '2026-11-21']) {
      const dayButton = page.locator(`.calendar-day[data-id="${day}"]`);
      await dayButton.dblclick();
      await expect(dayButton).toHaveAttribute('aria-pressed', 'true');
      await expect(modal(page)).toHaveCount(0);
      await expect(page.locator('.calendar-list')).toContainText(
        day === date ? 'Nota original' : 'Nenhuma aplicação registrada neste dia.',
      );
      const register = page
        .locator('.calendar-list')
        .getByRole('button', { name: 'Nova aplicação' });
      await register.click();
      await expect(modal(page).locator('#appDate')).toHaveValue(day);
      await page.keyboard.press('Escape');
      await expect(register).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dayButton).toBeFocused();
    }
  });
}
test('Falha de persistência mantém rascunho e permite tentar novamente', async ({ page }) => {
  await seed(page);
  await page.goto('/?tab=aplicacoes');
  await openNew(page);
  await modal(page).locator('#appCycle').selectOption('c1d2');
  await modal(page).locator('#compoundName0').fill('Falha teste');
  await modal(page).locator('#compoundDose0').fill('1');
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
  expect(await stored(page)).toHaveLength(0);
  await expect(modal(page).getByRole('alert')).toContainText('Não foi possível salvar a aplicação');
  await expect(modal(page).locator('#compoundName0')).toHaveValue('Falha teste');
  await page.evaluate(() => window.restoreStorageWrite());
  await submit(page);
  await expect(modal(page)).toHaveCount(0);
  expect(await stored(page)).toHaveLength(1);
});

test('histórico combina filtros com busca e limpa todos os campos', async ({ page }) => {
  await seed(page, [
    original,
    { ...original, id: 'a3', date: '2026-11-21', notes: 'Registro anterior' },
    { ...original, id: 'a4', compounds: [{ name: 'Outro', dose: 1, unit: 'mg' }] },
    { ...original, id: 'a5', cycleId: null, notes: 'Sem vínculo' },
  ]);
  await page.goto('/?tab=aplicacoes');
  const list = page.locator('#applicationList');
  await expect(list.locator('.item')).toHaveCount(4);
  await expect(list.locator('.history-day')).toHaveCount(2);
  await page.getByLabel('Ciclo', { exact: true }).selectOption('c1d2');
  await expect(list.locator('.item')).toHaveCount(3);
  await page.getByLabel('Composto', { exact: true }).selectOption({ label: 'Composto B' });
  await expect(list.locator('.item')).toHaveCount(2);
  await page.getByLabel('De', { exact: true }).fill(date);
  await page.getByLabel('Até', { exact: true }).fill(date);
  await expect(list.locator('.item')).toHaveCount(1);
  await expect(list).toContainText('Nota original');
  await expect(list.getByRole('list', { name: 'Filtros ativos' })).toContainText(
    'Composto: composto b',
  );
  await page.getByRole('searchbox').fill('sem correspondência');
  await expect(list).toContainText('Nenhuma aplicação corresponde aos filtros.');
  await page.getByRole('button', { name: 'Limpar filtros' }).click();
  await expect(list.locator('.item')).toHaveCount(4);
  await expect(page.getByRole('searchbox')).toHaveValue('');
  await expect(list.getByRole('list', { name: 'Filtros ativos' })).toHaveCount(0);
  for (const field of ['Ciclo', 'Composto', 'De', 'Até']) {
    await expect(page.getByLabel(field, { exact: true })).toHaveValue('');
  }
});

test('edita e duplica pelo calendário, voltando para hoje ao recarregar', async ({ page }) => {
  const currentDate = '2026-11-23';
  await page.clock.setFixedTime(new Date(currentDate + 'T15:00:00Z'));
  await seed(page, [original]);
  await page.goto('/');
  await page.getByRole('button', { name: 'Mês', exact: true }).click();
  await page.locator(`.calendar-day[data-id="${date}"]`).dblclick();
  const list = page.locator('.calendar-list');
  await appAction(list.locator('.item').first(), 'Editar');
  await modal(page).locator('#appNotes').fill('Editado pelo calendário');
  await submit(page);
  await expect(list).toContainText('Editado pelo calendário');
  await appAction(list.locator('.item').first(), 'Duplicar');
  await expect(modal(page).locator('#compoundName0')).toHaveValue('Composto A');
  await modal(page).locator('#appCycle').selectOption('c1d2');
  await modal(page).locator('[name=date]').fill(date);
  await submit(page);
  await page.reload();
  await expect(page.locator('.calendar-grid')).not.toHaveClass(/calendar-week-grid/);
  await expect(page.locator('.calendar-day.selected')).toHaveAttribute('data-id', currentDate);
  await page.locator(`.calendar-day[data-id="${date}"]`).dblclick();
  await expect(list.locator('.item')).toHaveCount(2);
  expect((await stored(page)).find((entry) => entry.id === original.id).notes).toBe(
    'Editado pelo calendário',
  );
});

test('desfaz a exclusão e restaura o ID original após recarregar', async ({ page }) => {
  await seed(page, [original]);
  await page.goto('/?tab=aplicacoes');
  await appAction(row(page), 'Excluir');
  await page.locator('#confirmYes').click();
  expect(await stored(page)).toHaveLength(0);
  await page.getByRole('button', { name: 'Desfazer' }).click();
  await expect(page.getByText('Registro restaurado.')).toBeVisible();
  await page.reload();
  expect(await stored(page)).toMatchObject([original]);
  const { trash, deleted } = await page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key)),
    key,
  );
  expect(trash).toHaveLength(0);
  expect(deleted).toHaveLength(0);
});

test('abre o histórico do ciclo, exporta somente a lista filtrada e mantém preferências', async ({
  page,
}) => {
  await seed(page, [
    original,
    { ...original, id: 'a3', date: '2026-11-21', notes: 'Anterior no ciclo' },
    { ...original, id: 'a4', cycleId: null, notes: 'Fora do ciclo' },
  ]);
  await page.goto('/?tab=ciclos');
  await expect(page.locator('[data-fact="first-application"] dd')).toHaveText('21/11/2026');
  await expect(page.locator('[data-fact="last-application"] dd')).toHaveText('22/11/2026');
  await page.getByRole('button', { name: 'Aplicações', exact: true }).click();
  await expect(page.getByLabel('Ciclo', { exact: true })).toHaveValue('c1d2');
  const csv = page.getByRole('button', { name: 'Exportar CSV (2)', exact: true });
  const [download] = await Promise.all([page.waitForEvent('download'), csv.click()]);
  const { readFile } = await import('node:fs/promises');
  const content = await readFile(await download.path(), 'utf8');
  expect(content).toContain('Anterior no ciclo');
  expect(content).toContain('Nota original');
  expect(content).not.toContain('Fora do ciclo');
  const history = page.locator('.history-panel');
  await history.locator(':scope > summary').click();
  await expect(history).not.toHaveAttribute('open');
  await page.reload();
  await expect(history).not.toHaveAttribute('open');
  await expect(page.getByLabel('Ciclo', { exact: true })).toHaveValue('c1d2');
  await expect(csv).toBeVisible();
});

test('mostra detalhes da sincronização e permite tentar novamente', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async () => {
    const state = await import('/js/state.js');
    const { syncHeader } = await import('/js/ui.js');
    const { cloudHooks, clearPendingPush, markPendingPush } = await import('/js/sync.js');
    state.updateSupabaseClient({});
    state.updateSupabaseUser({ id: 'test', email: 'test@example.com' });
    state.updateSupabaseLastSync('16:30');
    state.updateSupabaseSyncStatus('Alterações pendentes');
    markPendingPush();
    cloudHooks.pushToCloud = async () => {
      clearPendingPush();
      state.updateSupabaseSyncStatus('Sincronizado');
      state.updateSupabaseLastSync('16:31');
      return true;
    };
    cloudHooks.pullFromCloud = async () => {};
    syncHeader();
  });
  await page.getByRole('button', { name: 'Pendente', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Sincronização' });
  await expect(dialog).toContainText('16:30');
  await expect(dialog).toContainText('1 envio pendente');
  await dialog.getByRole('button', { name: 'Sincronizar agora' }).click();
  await expect(dialog).toContainText('16:31');
  await expect(dialog).toContainText('Nenhum envio pendente');
});

test('remover pausa aberta retoma o ciclo e preserva as aplicações e outras pausas', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-11-22T15:00:00Z'));
  const closedPause = { start: '2026-11-08', end: '2026-11-10' };
  await seed(page, [original], {
    status: 'paused',
    pauses: [closedPause, { start: '2026-11-21', end: null }],
  });
  await page.goto('/?tab=ciclos');
  await expect(page.locator('[data-fact="active-days"] dd')).toHaveText('18');
  await page.getByText('Pausas (2)', { exact: true }).click();
  const openPause = page.locator('[data-action="remove-cycle-pause"][data-id="c1d2:1"]');
  await openPause.click();
  const dialog = page.getByRole('dialog', { name: 'Remover pausa' });
  await expect(dialog).toContainText('21/11/2026 (em andamento)');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(openPause).toBeVisible();
  await openPause.click();
  await dialog.getByRole('button', { name: 'Remover', exact: true }).click();
  await expect(page.locator('[data-fact="active-days"] dd')).toHaveText('20');
  await page.reload();
  await expect(page.locator('.pill.active')).toHaveText('Em andamento');
  const state = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key);
  expect(state.cycles[0]).toMatchObject({
    status: 'active',
    pauses: [closedPause],
    end: '2026-11-30',
  });
  expect(state.applications).toMatchObject([original]);
});

test('remover pausa encerrada recalcula dias de um ciclo finalizado', async ({ page }) => {
  await seed(page, [original], {
    end: date,
    status: 'finished',
    pauses: [{ start: '2026-11-08', end: '2026-11-10' }],
  });
  await page.goto('/?tab=ciclos');
  await page.getByText('Ciclos finalizados (1)', { exact: true }).click();
  await expect(page.locator('[data-fact="active-days"] dd')).toHaveText('20');
  await page.getByText('Pausas (1)', { exact: true }).click();
  await page.getByRole('button', { name: 'Remover pausa', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Remover pausa' });
  await expect(dialog).toContainText('08/11/2026 até 10/11/2026');
  await dialog.getByRole('button', { name: 'Remover', exact: true }).click();
  await expect(page.locator('[data-fact="active-days"] dd')).toHaveText('22');
  const state = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), key);
  expect(state.cycles[0]).toMatchObject({ status: 'finished', pauses: [], end: date });
  expect(state.applications).toMatchObject([original]);
});

test('salva e reutiliza um modelo sem criar aplicação até confirmar', async ({ page }) => {
  await seed(page);
  await page.goto('/?tab=aplicacoes');
  await openNew(page);
  await modal(page).locator('#compoundName0').fill('Composto do modelo');
  await modal(page).locator('#compoundDose0').fill('1');
  await modal(page).locator('#appNotes').fill('Revisar antes de salvar');
  await modal(page).getByRole('button', { name: 'Salvar como modelo' }).click();
  const prompt = page.getByRole('dialog', { name: 'Salvar modelo' });
  await prompt.getByRole('textbox').fill('Meu modelo');
  await prompt.getByRole('button', { name: 'OK' }).click();
  await expect(modal(page).getByRole('button', { name: 'Meu modelo', exact: true })).toBeVisible();
  expect(await stored(page)).toHaveLength(0);
  await page.keyboard.press('Escape');
  await page.reload();
  await openNew(page);
  await modal(page).getByRole('button', { name: 'Meu modelo', exact: true }).click();
  await expect(modal(page).locator('#compoundName0')).toHaveValue('Composto do modelo');
  await expect(modal(page).locator('#appNotes')).toHaveValue('Revisar antes de salvar');
  await expect(modal(page).locator('#appCycle')).toHaveValue('');
  expect(await stored(page)).toHaveLength(0);
});

test('agenda e planejamento não aparecem', async ({ page }) => {
  await seed(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Agenda de hoje' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Planejamento' })).toHaveCount(0);
  await expect(page.locator('[data-action="new-plan"]')).toHaveCount(0);
});

test('rascunho local sobrevive à recarga e pode ser retomado ou descartado', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, []);
  await page.goto('/?tab=aplicacoes');
  await openNew(page);
  const dialog = modal(page);
  await dialog.locator('#appCycle').selectOption('c1d2');
  await dialog.locator('#compoundName0').fill('Composto fictício');
  await dialog.locator('#compoundDose0').fill('1');
  await dialog.locator('#appNotes').fill('Rascunho de teste');
  const close = await dialog.getByRole('button', { name: 'Fechar' }).boundingBox();
  expect(close.width).toBeGreaterThanOrEqual(44);
  expect(close.height).toBeGreaterThanOrEqual(44);

  await page.reload();
  expect(await stored(page)).toHaveLength(0);
  await openNew(page);
  await dialog.getByRole('button', { name: 'Continuar rascunho' }).press('Enter');
  await expect(dialog.locator('#appDate')).toBeFocused();
  await expect(dialog.locator('#appCycle')).toHaveValue('c1d2');
  await expect(dialog.locator('#compoundName0')).toHaveValue('Composto fictício');
  await expect(dialog.locator('#appNotes')).toHaveValue('Rascunho de teste');
  await submit(page);
  expect(await stored(page)).toHaveLength(1);

  await openNew(page);
  await expect(dialog.getByRole('button', { name: 'Continuar rascunho' })).toHaveCount(0);
  await dialog.locator('#appNotes').fill('Descartar este');
  await page.keyboard.press('Escape');
  await openNew(page);
  await dialog.getByRole('button', { name: 'Descartar rascunho' }).click();
  await expect(dialog.locator('#appDate')).toBeFocused();
  await expect(dialog.locator('#appNotes')).toHaveValue('');
  await page.reload();
  await openNew(page);
  await expect(dialog.getByRole('button', { name: 'Continuar rascunho' })).toHaveCount(0);
});

test('atalhos dos relatórios atualizam período e mantêm o foco', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-22T15:00:00Z'));
  await seed(page, [
    original,
    { ...original, id: 'older-report', date: '2026-10-23', notes: 'Fora do período' },
  ]);
  await page.goto('/?tab=relatorios');
  const month = page.getByRole('button', { name: 'Este mês' });
  await month.press('Enter');
  await expect(month).toBeFocused();
  await expect(page.locator('#reportFrom')).toHaveValue('2026-11-01');
  await expect(page.locator('#reportTo')).toHaveValue('2026-11-22');
  const recent = page.getByRole('button', { name: 'Últimos 30 dias' });
  await recent.press('Enter');
  await expect(recent).toBeFocused();
  await expect(page.locator('#reportFrom')).toHaveValue('2026-10-24');
  await expect(page.locator('.report-tables')).not.toContainText('Fora do período');
});

test('menu do registro abre pelo teclado e fecha com Escape', async ({ page }) => {
  await seed(page, [original]);
  await page.goto('/?tab=aplicacoes');
  const record = row(page);
  const menu = record.getByLabel('Ações da aplicação');
  const edit = record.getByRole('button', { name: 'Editar' });
  await expect(edit).toBeHidden();
  await menu.press('Enter');
  await expect(edit).toBeVisible();
  await edit.press('Escape');
  await expect(edit).toBeHidden();
  await expect(menu).toBeFocused();
});
