import { CYCLE_ID_RE, db } from './state.js';
import {
  button,
  clearFieldErrors,
  confirmDialog,
  emptyState,
  render,
  setFieldError,
  showToast,
  recordSaveStatusHTML,
  showRecordSaved,
} from './ui.js';
import { dateFmt, dayCount, elapsedCycle, esc, save, today, uid } from './util.js';

function pausePeriod(pause) {
  return pause.end
    ? `${dateFmt(pause.start)} até ${dateFmt(pause.end)}`
    : `${dateFmt(pause.start)} (em andamento)`;
}

function cycleFact(label, value, key) {
  return `<div class="cycle-fact" data-fact="${key}"><dt>${label}</dt><dd>${esc(value)}</dd></div>`;
}

export function cycleDetails(x, { compact = false } = {}) {
  const todayDate = today(),
    stop = x.status === 'finished' ? x.end || todayDate : todayDate;
  const total = dayCount(x.start, stop);
  const active = elapsedCycle(x);
  const periods = (x.pauses || [])
    .map(
      (p, index) =>
        `<div class="row between"><span class="muted">⏸ ${pausePeriod(p)}</span>${button('Remover pausa', 'remove-cycle-pause', `${x.id}:${index}`)}</div>`,
    )
    .join('');
  const applicationDates = db.applications
    .filter((a) => a.cycleId === x.id)
    .map((a) => a.date)
    .sort();
  const appCount = applicationDates.length;

  const finished = x.status === 'finished';
  const hasEnd = Boolean(x.end);
  const totalPlanned = hasEnd && !finished ? dayCount(x.start, x.end) : 0;
  const pct = totalPlanned > 0 ? Math.min(100, Math.round((total / totalPlanned) * 100)) : 0;
  const remaining = hasEnd && x.end > todayDate ? dayCount(todayDate, x.end) - 1 : 0;
  const progress =
    totalPlanned > 0
      ? `<div class="cycle-timeline">
      <div class="cycle-timeline-heading"><span>Prazo planejado</span><strong>${pct}%</strong></div>
      <progress class="cycle-progress" value="${pct}" max="100" aria-label="Progresso do ciclo ${esc(x.name)}"></progress>
      <p class="muted">${x.start > todayDate ? 'Aguardando início' : remaining > 0 ? `Falta${remaining === 1 ? '' : 'm'} ${remaining} dia${remaining === 1 ? '' : 's'}` : 'Prazo planejado atingido'}</p>
    </div>`
      : '';

  const stats = [
    cycleFact('Dias ativos', active, 'active-days'),
    cycleFact('Aplicações', appCount, 'applications'),
  ];
  // Sem pausas, dias ativos e corridos representam o mesmo número.
  if (total !== active) {
    stats.splice(1, 0, cycleFact('Dias corridos', total, 'elapsed-days'));
  }
  const dates = [
    cycleFact('Início', dateFmt(x.start), 'start'),
    cycleFact(
      finished ? 'Término' : 'Previsão de término',
      hasEnd ? dateFmt(x.end) : 'Não definido',
      'end',
    ),
  ];

  if (!compact && appCount) {
    const first = applicationDates[0];
    const last = applicationDates.at(-1);
    if (first === last) {
      dates.push(
        cycleFact(
          appCount === 1 ? 'Data da aplicação' : 'Data das aplicações',
          dateFmt(first),
          'application-date',
        ),
      );
    } else {
      dates.push(cycleFact('Primeira aplicação', dateFmt(first), 'first-application'));
      dates.push(cycleFact('Última aplicação', dateFmt(last), 'last-application'));
    }
  }

  return `<dl class="cycle-stats" aria-label="Resumo do ciclo">${stats.join('')}</dl>
  <dl class="cycle-dates" aria-label="Datas do ciclo">${dates.join('')}</dl>
  ${progress}
  ${!compact && periods ? `<details class="cycle-pauses" data-details-key="cycle-pauses-${esc(x.id)}"><summary>Pausas (${(x.pauses || []).length})</summary><div class="cycle-pause-list">${periods}</div></details>` : ''}`;
}

export function renderCycleCard(x, { compact = false } = {}) {
  const statusLabel =
    x.status === 'active' ? 'Em andamento' : x.status === 'paused' ? 'Pausado' : 'Finalizado';
  const notes = String(x.notes || '').trim();
  const actions = compact
    ? `${button('Ver ciclo', 'set-tab', 'ciclos', 'cycle-action-main')}${button(x.status === 'paused' ? 'Retomar ciclo' : 'Pausar ciclo', x.status === 'paused' ? 'resume-cycle' : 'pause-cycle', x.id)}`
    : `${button('Aplicações', 'cycle-history', x.id, 'cycle-action-main')}
      ${button('Editar', 'edit-cycle', x.id)}
      ${button('Imprimir', 'print-cycle', x.id)}
      ${x.status === 'active' ? button('Pausar', 'pause-cycle', x.id) : x.status === 'paused' ? button('Retomar', 'resume-cycle', x.id) : button('Reabrir', 'resume-cycle', x.id)}
      ${x.status !== 'finished' ? button('Finalizar', 'finish-cycle', x.id) : ''}
      ${button('Excluir', 'delete-cycle', x.id, 'danger')}`;
  return `<article class="item cycle-card${compact ? ' cycle-card-compact' : ''}" data-cycle-id="${esc(x.id)}">
    <div class="cycle-card-header">
      <h3>${esc(x.name)}</h3>
      <span class="pill ${x.status}">${statusLabel}</span>
    </div>
    ${cycleDetails(x, { compact })}
    ${!compact && notes ? `<div class="cycle-notes"><span>Observações</span><p>${esc(notes)}</p></div>` : ''}
    <div class="cycle-card-actions">${actions}</div>
  </article>`;
}

export function printCycleSheet(id) {
  const x = db.cycles.find((c) => c.id === id && CYCLE_ID_RE.test(c.id));
  if (!x) {
    return;
  }
  const todayDate = today();
  const stop = x.status === 'finished' ? x.end || todayDate : todayDate;
  const statusLabel =
    x.status === 'active' ? 'Em andamento' : x.status === 'paused' ? 'Pausado' : 'Finalizado';
  const apps = db.applications
    .filter((a) => a.cycleId === id)
    .sort((a, b) => `${a.date}${a.time || ''}`.localeCompare(`${b.date}${b.time || ''}`));
  const totals = new Map();
  for (const a of apps) {
    for (const c of a.compounds || []) {
      const key = `${c.name}|||${c.unit}`;
      const item = totals.get(key) || { name: c.name, unit: c.unit, dose: 0, count: 0 };
      item.dose += Number(c.dose) || 0;
      item.count += 1;
      totals.set(key, item);
    }
  }
  const fmtDose = (value) => Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  const totalsHTML = [...totals.values()]
    .map(
      (t) =>
        `<li>${esc(t.name)}: ${fmtDose(t.dose)} ${esc(t.unit)} em ${t.count} aplicação(ões)</li>`,
    )
    .join('');
  const pauses = (x.pauses || []).map((p) => `<li>${pausePeriod(p)}</li>`).join('');
  const rows = apps
    .map(
      (a) =>
        `<tr><td>${dateFmt(a.date)}</td><td>${esc(a.time || '—')}</td><td>${(a.compounds || []).map((c) => `${esc(c.name)} (${esc(c.dose)} ${esc(c.unit)})`).join('<br>')}</td><td>${esc(a.notes || '')}</td></tr>`,
    )
    .join('');
  document.getElementById('printSheet')?.remove();
  const sheet = document.createElement('div');
  sheet.id = 'printSheet';
  sheet.className = 'print-sheet';
  sheet.innerHTML = `<div class="print-head"><div><h1>Peptide Manager</h1><p>Folha do ciclo</p></div><p class="print-date">Emitido em ${dateFmt(todayDate)}</p></div>
    <section class="print-summary">
      <h2>${esc(x.name)}</h2>
      <p><strong>Situação:</strong> ${statusLabel} &nbsp; <strong>Início:</strong> ${dateFmt(x.start)} &nbsp; <strong>${x.status === 'finished' ? 'Término' : 'Previsão de término'}:</strong> ${x.end ? dateFmt(x.end) : 'Não definido'}</p>
      <p><strong>Dias ativos:</strong> ${elapsedCycle(x)} &nbsp; <strong>Dias corridos:</strong> ${dayCount(x.start, stop)} &nbsp; <strong>Aplicações:</strong> ${apps.length}</p>
      ${x.notes ? `<p><strong>Observações:</strong> ${esc(x.notes)}</p>` : ''}
      ${pauses ? `<p><strong>Pausas:</strong></p><ul>${pauses}</ul>` : ''}
      ${totalsHTML ? `<p><strong>Totais por composto:</strong></p><ul>${totalsHTML}</ul>` : ''}
    </section>
    <section class="print-applications">
      <h2>Aplicações do ciclo</h2>
      ${
        apps.length
          ? `<table><thead><tr><th>Data</th><th>Hora</th><th>Compostos</th><th>Observações</th></tr></thead><tbody>${rows}</tbody></table>`
          : '<p>Nenhuma aplicação registrada neste ciclo.</p>'
      }
    </section>
    <div class="print-foot">Gerado pelo Peptide Manager • registros pessoais de ${esc(x.name)}</div>`;
  document.body.appendChild(sheet);
  document.body.classList.add('printing');
  const cleanup = () => {
    document.body.classList.remove('printing');
    sheet.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
}

export function cycles() {
  const validCycles = db.cycles.filter(
    (x) => x && typeof x.id === 'string' && CYCLE_ID_RE.test(x.id),
  );
  const active = validCycles.filter((x) => x.status === 'active');
  const paused = validCycles.filter((x) => x.status === 'paused');
  const finished = validCycles.filter((x) => x.status === 'finished');

  let listHTML = '';
  if (!validCycles.length) {
    listHTML = emptyState('Nenhum ciclo salvo.');
  } else {
    listHTML = [
      ['Em andamento', active],
      ['Pausados', paused],
    ]
      .filter(([, group]) => group.length)
      .map(
        ([label, group]) =>
          '<section class="cycle-status-group"><h3>' +
          label +
          '</h3><div class="cycle-card-grid">' +
          group.map((cycle) => renderCycleCard(cycle)).join('') +
          '</div></section>',
      )
      .join('');
    if (finished.length) {
      listHTML += `<details class="finished-cycles" data-details-key="finished-cycles">
        <summary>Ciclos finalizados (${finished.length})</summary>
        <div class="cycle-card-grid">${finished.map((cycle) => renderCycleCard(cycle)).join('')}</div>
      </details>`;
    }
  }

  return `<h1>Ciclos salvos</h1>
  ${button('+ Novo ciclo', 'new-cycle', '', 'primary new-cycle-button', ' aria-haspopup="dialog"')}
  ${recordSaveStatusHTML()}
  <div class="panel">
    <h2>Meus ciclos</h2>
    ${listHTML}
  </div>`;
}

export function cycleFormHTML(c = null) {
  return `<div class="panel app-form-panel">
    <h2 id="cycleFormTitle">${c ? 'Editar ciclo' : 'Novo ciclo'}</h2>
    <form data-form="cycle" data-cycle-id="${esc(c?.id || '')}" data-cycle-revision="${esc(c?.updatedAt || '')}">
      <label for="cycleName">Nome</label>
      <input id="cycleName" name="name" required value="${esc(c?.name || '')}" placeholder="Ex.: Ciclo de novembro">
      <div class="two">
        <div><label for="cycleStart">Data de início</label><input id="cycleStart" type="date" name="start" required value="${esc(c?.start || today())}"></div>
        <div><label for="cycleEnd">Data de término (opcional)</label><input id="cycleEnd" type="date" name="end" value="${esc(c?.end || '')}"></div>
      </div>
      <label for="cycleStatus">Situação</label>
      <select id="cycleStatus" name="status">
        <option value="active" ${!c || c.status === 'active' ? 'selected' : ''}>Em andamento</option>
        <option value="paused" ${c?.status === 'paused' ? 'selected' : ''}>Pausado</option>
        <option value="finished" ${c?.status === 'finished' ? 'selected' : ''}>Finalizado</option>
      </select>
      <label for="cycleNotes">Observações</label>
      <textarea id="cycleNotes" name="notes">${esc(c?.notes || '')}</textarea>
      <p data-save-error role="alert" hidden></p>
      <div class="row actions">
        <button type="submit" class="primary">Salvar ciclo</button>
        ${button('Cancelar', 'cancel-cycle')}
      </div>
    </form>
  </div>`;
}

export function openCycleForm(id = null) {
  const cycle = id ? db.cycles.find((x) => x.id === id && CYCLE_ID_RE.test(x.id)) : null;
  if (id && !cycle) {
    return;
  }
  const existing = document.getElementById('cycleFormDialog');
  if (existing?.open) {
    return;
  }
  existing?.remove();
  const opener = document.activeElement;
  const dlg = document.createElement('dialog');
  dlg.id = 'cycleFormDialog';
  dlg.className = 'app-form-dialog cycle-form-dialog';
  dlg.setAttribute('aria-labelledby', 'cycleFormTitle');
  dlg.innerHTML = `<button type="button" class="dialog-close" data-close aria-label="Fechar">×</button>${cycleFormHTML(cycle)}`;
  document.body.appendChild(dlg);
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg || e.target.closest('[data-close]')) {
      dlg.close();
    }
  });
  dlg.addEventListener(
    'close',
    () => {
      dlg.remove();
      if (opener?.isConnected) {
        opener.focus();
      }
    },
    { once: true },
  );
  dlg.showModal();
  dlg.querySelector('#cycleName')?.focus();
}

export async function removeCyclePause(selection) {
  const [id, rawIndex] = selection.split(':');
  if (!CYCLE_ID_RE.test(id) || !/^\d+$/.test(rawIndex)) {
    return;
  }
  const index = Number(rawIndex);
  const cycle = db.cycles.find((item) => item.id === id);
  const pause = cycle?.pauses?.[index];
  if (!pause) {
    return;
  }

  const period = pausePeriod(pause);
  if (!(await confirmDialog('Remover pausa', `Remover a pausa de ${period}?`, 'Remover'))) {
    return;
  }

  if (
    db.cycles.find((item) => item.id === id) !== cycle ||
    cycle.pauses[index] !== pause ||
    pausePeriod(pause) !== period
  ) {
    showToast('A pausa mudou. Confira as datas e tente novamente.');
    return;
  }
  const previousCycles = db.cycles;
  const pauses = cycle.pauses.filter((_, pauseIndex) => pauseIndex !== index);
  const resume = cycle.status === 'paused' && !pause.end && pauses.every((item) => item.end);
  const updated = {
    ...cycle,
    pauses,
    status: resume ? 'active' : cycle.status,
    updatedAt: new Date().toISOString(),
  };
  db.cycles = previousCycles.map((item) => (item === cycle ? updated : item));
  if (!save()) {
    db.cycles = previousCycles;
    return;
  }
  showToast('Pausa removida.');
}

export function changeCycleStatus(id, status) {
  if (!id || !CYCLE_ID_RE.test(id)) {
    return;
  }
  const c = db.cycles.find((x) => x.id === id);
  if (!c || c.status === status) {
    return;
  }
  const now = today();
  c.pauses = Array.isArray(c.pauses) ? c.pauses : [];
  if (c.status === 'paused') {
    const open = c.pauses.findLast((p) => !p.end);
    if (open) {
      open.end = now;
    }
  }
  if (status === 'paused') {
    c.pauses.push({ start: now, end: null });
  }
  if (status === 'finished') {
    c.end = now;
  }
  if (status === 'active' && c.status === 'finished') {
    c.end = '';
  }
  c.status = status;
  c.updatedAt = new Date().toISOString();
  save();
}

export function submitCycle(e) {
  e.preventDefault();
  const form = e.target;
  clearFieldErrors(form);
  const saveError = form.querySelector('[data-save-error]');
  saveError.hidden = true;
  const f = new FormData(form);
  if (!String(f.get('name') || '').trim()) {
    setFieldError(form, '[name="name"]', 'Informe o nome do ciclo.');
    showToast('Informe o nome do ciclo.', 'error');
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(f.get('start')))) {
    setFieldError(form, '[name="start"]', 'Informe uma data de início válida.');
    showToast('Informe uma data de início válida.', 'error');
    return;
  }
  if (f.get('end') && f.get('end') < f.get('start')) {
    setFieldError(form, '[name="end"]', 'A data final deve ser igual ou posterior ao início.');
    showToast('A data final deve ser igual ou posterior ao início.', 'error');
    return;
  }
  const editId = form.dataset.cycleId || null;
  const old = editId ? db.cycles.find((x) => x.id === editId && CYCLE_ID_RE.test(x.id)) : null;
  if (editId && !old) {
    saveError.textContent =
      'Este ciclo não está mais disponível. Feche o formulário e confira seus ciclos.';
    saveError.hidden = false;
    return;
  }
  if (old && (old.updatedAt || '') !== form.dataset.cycleRevision) {
    saveError.textContent =
      'Este ciclo foi atualizado enquanto o formulário estava aberto. Feche e abra a edição novamente.';
    saveError.hidden = false;
    return;
  }
  const cycleId = editId || uid();
  if (!CYCLE_ID_RE.test(cycleId)) {
    showToast('Identificador de ciclo inválido.');
    return;
  }
  const item = {
    id: cycleId,
    name: f.get('name').trim(),
    start: f.get('start'),
    end: f.get('end'),
    status: old?.status || 'active',
    notes: f.get('notes'),
    pauses: (old?.pauses || []).map((pause) => ({ ...pause })),
    updatedAt: new Date().toISOString(),
  };
  if (item.status !== f.get('status')) {
    changeCycleStatusWithoutSave(item, f.get('status'));
  }
  const previousCycles = db.cycles;
  db.cycles = editId
    ? previousCycles.map((x) => (x.id === editId ? item : x))
    : [...previousCycles, item];
  if (!save({ renderPage: false })) {
    db.cycles = previousCycles;
    saveError.textContent = 'Não foi possível salvar o ciclo. Seus dados continuam no formulário.';
    saveError.hidden = false;
    return;
  }
  form.closest('dialog')?.close();
  render();
  showRecordSaved();
  const focusSelector = editId
    ? `.cycle-card[data-cycle-id="${editId}"] [data-action="edit-cycle"]`
    : '.new-cycle-button';
  document.querySelector(focusSelector)?.focus();
}

export function changeCycleStatusWithoutSave(c, status) {
  const now = today();
  if (c.status === 'paused') {
    const open = c.pauses.findLast((p) => !p.end);
    if (open) {
      open.end = now;
    }
  }
  if (status === 'paused') {
    c.pauses.push({ start: now, end: null });
  }
  if (status === 'finished' && !c.end) {
    c.end = now;
  }
  if (status === 'active' && c.status === 'finished') {
    c.end = '';
  }
  c.status = status;
}
