import { CYCLE_ID_RE, db, editing, updateEditing } from './state.js';
import {
  button,
  clearFieldErrors,
  confirmDialog,
  emptyState,
  setFieldError,
  showToast,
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
    : `${button('Ver aplicações', 'cycle-history', x.id, 'cycle-action-main')}
      ${button('Editar', 'edit-cycle', x.id)}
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

export function cycles() {
  const c = editing ? db.cycles.find((x) => x.id === editing && CYCLE_ID_RE.test(x.id)) : null;
  const validCycles = db.cycles.filter(
    (x) => x && typeof x.id === 'string' && CYCLE_ID_RE.test(x.id),
  );
  const ongoing = validCycles.filter((x) => x.status !== 'finished');
  const finished = validCycles.filter((x) => x.status === 'finished');

  let listHTML = '';
  if (!validCycles.length) {
    listHTML = emptyState('Nenhum ciclo salvo.', 'Criar o primeiro ciclo', 'set-tab', 'ciclos');
  } else {
    listHTML = ongoing.length
      ? `<div class="cycle-card-grid">${ongoing.map((cycle) => renderCycleCard(cycle)).join('')}</div>`
      : '';
    if (finished.length) {
      listHTML += `<details class="finished-cycles" data-details-key="finished-cycles">
        <summary>Ciclos finalizados (${finished.length})</summary>
        <div class="cycle-card-grid">${finished.map((cycle) => renderCycleCard(cycle)).join('')}</div>
      </details>`;
    }
  }

  return `<h1>Ciclos salvos</h1>
  <div class="panel">
    <h2>${c ? 'Editar ciclo' : 'Novo ciclo'}</h2>
    <form data-form="cycle">
      <label for="cycleName">Nome</label>
      <input id="cycleName" name="name" required value="${esc(c?.name || '')}" placeholder="Ex.: Ciclo de novembro">
      <div class="two">
        <div><label for="cycleStart">Data de início</label><input id="cycleStart" type="date" name="start" required value="${c?.start || today()}"></div>
        <div><label for="cycleEnd">Data de término (opcional)</label><input id="cycleEnd" type="date" name="end" value="${c?.end || ''}"></div>
      </div>
      <label for="cycleStatus">Situação</label>
      <select id="cycleStatus" name="status">
        <option value="active" ${!c || c.status === 'active' ? 'selected' : ''}>Em andamento</option>
        <option value="paused" ${c?.status === 'paused' ? 'selected' : ''}>Pausado</option>
        <option value="finished" ${c?.status === 'finished' ? 'selected' : ''}>Finalizado</option>
      </select>
      <label for="cycleNotes">Observações</label>
      <textarea id="cycleNotes" name="notes">${esc(c?.notes || '')}</textarea>
      <div class="row actions">
        <button type="submit" class="primary">Salvar ciclo</button>
        ${c ? button('Cancelar', 'cancel-cycle') : ''}
      </div>
    </form>
  </div>
  <div class="panel">
    <h2>Meus ciclos</h2>
    ${listHTML}
  </div>`;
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
  const old = editing ? db.cycles.find((x) => x.id === editing && CYCLE_ID_RE.test(x.id)) : null;
  const cycleId = editing || uid();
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
    pauses: old?.pauses || [],
    updatedAt: new Date().toISOString(),
  };
  if (editing) {
    db.cycles = db.cycles.map((x) => (x.id === editing ? item : x));
  } else {
    db.cycles.push(item);
  }
  if (item.status !== f.get('status')) {
    changeCycleStatusWithoutSave(item, f.get('status'));
  }
  updateEditing(null);
  save();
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
