import { db, readViewPreference, suppressHomeCalendar, writeViewPreference } from './state.js';
import { recordActions, render } from './ui.js';
import { $, dateFmt, esc, strictDate, today, uniqueCompoundNames } from './util.js';

/** Hash estável nome → índice 0-7 → variável CSS --c1..--c8 */
export function compoundColorVar(name) {
  let h = 0;
  const s = String(name).toLocaleLowerCase('pt-BR');
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  }
  return `var(--c${(Math.abs(h) % 8) + 1})`;
}

/** Renderiza pontos coloridos (mobile ≤480px) ou pílulas texto (>480px)
 *  num contêiner já inserido no DOM. */
export function renderCompoundMarkers(container, names, isMobile) {
  if (isMobile) {
    const show = names.length > 3 ? names.slice(0, 2) : names.slice(0, 3);
    const extra = names.length - show.length;
    const dots = show
      .map(
        (n) =>
          `<span class="cal-dot" style="background:${compoundColorVar(n)}" title="${esc(n)}"></span>`,
      )
      .join('');
    const extraSpan = extra > 0 ? `<span class="cal-dot-extra">+${extra}</span>` : '';
    container.innerHTML = `<span class="cal-dots">${dots}${extraSpan}</span>`;
  } else {
    container.innerHTML = names
      .map((n) => `<span style="background:${compoundColorVar(n)}">${esc(n)}</span>`)
      .join('');
  }
}

export function compoundsOnDate(date) {
  return uniqueCompoundNames(
    db.applications
      .filter((a) => a.date === date)
      .flatMap((a) => (a.compounds || []).map((c) => c.name)),
  );
}

export function decorateCalendarCompounds() {
  const app = $('app');
  if (!app || typeof app.querySelectorAll !== 'function') {
    return;
  }
  const isMobile = window.matchMedia?.('(max-width: 480px)').matches;
  app.querySelectorAll('.calendar-day').forEach((day) => {
    const date = day.getAttribute('data-id');
    const summary = day.querySelector('.calendar-count');
    if (!date || !summary) {
      return;
    }
    const names = compoundsOnDate(date);
    if (names.length) {
      if (isMobile) {
        const show = names.length > 3 ? names.slice(0, 2) : names.slice(0, 3);
        const extra = names.length - show.length;
        const dots = show
          .map(
            (n) =>
              `<span class="cal-dot" style="background:${compoundColorVar(n)}" title="${esc(n)}"></span>`,
          )
          .join('');
        const extraSpan = extra > 0 ? `<span class="cal-dot-extra">+${extra}</span>` : '';
        summary.innerHTML = `<span class="cal-dots">${dots}${extraSpan}</span>`;
      } else {
        summary.innerHTML = names
          .map(
            (name) =>
              `<span class="calendar-compound" style="background:${compoundColorVar(name)}">${esc(name)}</span>`,
          )
          .join('');
      }
    } else {
      summary.innerHTML = '';
    }
  });

  // legenda dos compostos visíveis no período
  const calPanel = app.querySelector('.panel');
  if (calPanel) {
    const visibleDates = [...app.querySelectorAll('.calendar-day[data-id]')].map((d) =>
      d.getAttribute('data-id'),
    );
    const seenNames = new Map();
    for (const date of visibleDates) {
      for (const name of compoundsOnDate(date)) {
        if (!seenNames.has(name)) {
          seenNames.set(name, compoundColorVar(name));
        }
      }
    }
    const existing = calPanel.querySelector('.cal-legend');
    if (existing) {
      existing.remove();
    }
    if (seenNames.size) {
      const legendHTML = `<div class="cal-legend">${[...seenNames.entries()]
        .map(
          ([name, color]) =>
            `<span class="cal-legend-item"><span class="cal-legend-dot" style="background:${color}"></span>${esc(name)}</span>`,
        )
        .join('')}</div>`;
      calPanel.insertAdjacentHTML('beforeend', legendHTML);
    }
  }

  const selected = app.querySelector('.calendar-day.selected');
  const grid = selected?.closest('.calendar-grid');
  if (selected && grid && window.matchMedia?.('(max-width: 700px)').matches) {
    grid.scrollLeft = Math.max(
      0,
      selected.offsetLeft - (grid.clientWidth - selected.offsetWidth) / 2,
    );
  }
}

export let calendarView = readViewPreference('calendar', {}).view === 'month' ? 'month' : 'week',
  calendarSelected = today(),
  calendarFocus = calendarSelected.slice(0, 7);

export function calUTC(s) {
  return new Date(s + 'T12:00:00Z');
}

export function calISO(d) {
  return d.toISOString().slice(0, 10);
}

export function calMove(n) {
  const [y, m] = calendarFocus.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1, 12));
  calendarFocus = calISO(d).slice(0, 7);
  if (calendarView === 'week') {
    const selected = calUTC(calendarSelected);
    selected.setUTCDate(selected.getUTCDate() + 7 * n);
    calendarSelected = calISO(selected);
    calendarFocus = calendarSelected.slice(0, 7);
  }
  render();
}

export function calSetView(v) {
  if (v === 'month' && calendarView !== 'month') {
    calendarFocus = calendarSelected.slice(0, 7);
  }
  calendarView = v;
  writeViewPreference('calendar', { view: calendarView });
  render();
}

export function calSelect(s, { keepMonth = false } = {}) {
  calendarSelected = s;
  if (!keepMonth) {
    calendarFocus = s.slice(0, 7);
  }
  for (const day of document.querySelectorAll?.('.calendar-day[data-id]') || []) {
    const selected = day.dataset.id === s;
    day.classList.toggle('selected', selected);
    day.setAttribute('aria-pressed', String(selected));
  }
}

let lastCalendarClick;

export function activateCalendarDay(trigger, detail) {
  const date = trigger.dataset.id;
  if (!strictDate(date)) {
    return;
  }
  calSelect(date, { keepMonth: calendarView === 'month' });
  const now = performance.now();
  const repeated = lastCalendarClick?.trigger === trigger && now - lastCalendarClick.at <= 450;
  if (detail === 0 || detail === 2 || repeated) {
    lastCalendarClick = null;
    openCalendarDay(date);
  } else {
    lastCalendarClick = { trigger, at: now };
  }
}

export function resetCalendarDate() {
  calendarSelected = today();
  calendarFocus = calendarSelected.slice(0, 7);
}

export function calToday() {
  resetCalendarDate();
  render();
}

function calendarApplicationLabel(app) {
  const names = (app.compounds || [])
    .map((compound) => String(compound.name || '').trim())
    .filter(Boolean);
  return { time: app.time || '', names: names.join(' + ') || 'Registro sem composto' };
}

function calendarDesktopEntries(records, view) {
  if (!records.length) {
    return '';
  }
  const limit = view === 'week' ? 5 : 3;
  const entries = records
    .slice(0, limit)
    .map((app) => {
      const { time, names } = calendarApplicationLabel(app);
      return `<span class="calendar-entry" title="${esc(time ? `${time} — ${names}` : names)}"><span class="calendar-entry-time">${time ? esc(time) : 'Sem horário'}</span><span class="calendar-entry-name">${esc(names)}</span></span>`;
    })
    .join('');
  const more = records.length - limit;
  return `<span class="calendar-desktop-entries" aria-hidden="true"><span class="calendar-entry-count">${records.length} ${records.length === 1 ? 'registro' : 'registros'}</span>${entries}${more > 0 ? `<span class="calendar-entry-more">+${more} ${more === 1 ? 'aplicação' : 'aplicações'}</span>` : ''}</span>`;
}

function calendarMobileEntry(records) {
  if (calendarView !== 'week' || !records.length) {
    return '';
  }
  const first = records[0];
  const name = first.compounds[0]?.name || 'Registro';
  const remaining = records.length - 1;
  return `<span class="calendar-mobile-entry" aria-hidden="true"><span class="calendar-mobile-time">${esc(first.time || '—')}</span><span class="calendar-mobile-name">${esc(name)}</span>${remaining ? `<span class="calendar-mobile-more">+${remaining}</span>` : ''}</span>`;
}

function calendarDayHTML(date, records) {
  const adjacent = calendarView === 'month' && !date.startsWith(calendarFocus + '-');
  const sorted = records
    .slice()
    .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
  const labels = sorted.map((app) => {
    const { time, names } = calendarApplicationLabel(app);
    return `${time || 'Sem horário'}: ${names}`;
  });
  const ariaLabel = `${dateFmt(date)}: ${records.length} aplicação(ões)${labels.length ? `. ${labels.join('; ')}` : ''}`;
  return `<button type="button" class="calendar-day ${date === calendarSelected ? 'selected' : ''} ${date === today() ? 'today' : ''}${adjacent ? ' adjacent-month' : ''}" data-action="cal-select" data-id="${esc(date)}" aria-pressed="${date === calendarSelected}" aria-label="${esc(ariaLabel)}"><span class="calendar-day-number">${Number(date.slice(-2))}</span>${records.length ? `<span class="calendar-count">${records.length} aplicação${records.length === 1 ? '' : 'ões'}</span>${calendarMobileEntry(sorted)}${calendarDesktopEntries(sorted, calendarView)}` : ''}</button>`;
}

export function calendarPage() {
  const [year, month] = calendarFocus.split('-').map(Number),
    start = new Date(Date.UTC(year, month - 1, 1, 12)),
    monthTitle = start.toLocaleDateString('pt-BR', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    });
  let days = [];
  if (calendarView === 'month') {
    const first = (start.getUTCDay() + 6) % 7;
    const length = new Date(Date.UTC(year, month, 0, 12)).getUTCDate();
    const total = Math.ceil((first + length) / 7) * 7;
    for (let i = 0; i < total; i++) {
      days.push(calISO(new Date(Date.UTC(year, month - 1, 1 - first + i, 12))));
    }
  } else {
    const anchor = calUTC(calendarSelected),
      weekday = (anchor.getUTCDay() + 6) % 7;
    anchor.setUTCDate(anchor.getUTCDate() - weekday);
    for (let i = 0; i < 7; i++) {
      const d = new Date(anchor);
      d.setUTCDate(d.getUTCDate() + i);
      days.push(calISO(d));
    }
  }
  const byDate = new Map();
  for (const a of db.applications) {
    if (!byDate.has(a.date)) {
      byDate.set(a.date, []);
    }
    byDate.get(a.date).push(a);
  }
  const heading =
    calendarView === 'month' ? monthTitle : `Semana de ${dateFmt(days[0])} a ${dateFmt(days[6])}`;
  const calendarClass =
    calendarView === 'week' ? 'calendar-grid calendar-week-grid' : 'calendar-grid';
  return `<h1>Calendário de aplicações</h1><div class="panel calendar-panel"><div class="calendar-tools"><div class="row"><button type="button" data-action="cal-prev" aria-label="Período anterior">‹</button><button type="button" data-action="cal-today">Hoje</button><button type="button" data-action="cal-next" aria-label="Próximo período">›</button></div><div class="row"><button type="button" class="${calendarView === 'month' ? 'primary' : ''}" data-action="cal-view" data-id="month">Mês</button><button type="button" class="${calendarView === 'week' ? 'primary' : ''}" data-action="cal-view" data-id="week">Semana</button></div></div><h2>${esc(heading)}</h2><div class="${calendarClass}">${['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'].map((w) => `<div class="calendar-weekday">${w}</div>`).join('')}${days.map((s) => calendarDayHTML(s, byDate.get(s) || [])).join('')}</div></div>`;
}

function calendarDayDetails(date) {
  const chosen = db.applications
    .filter((a) => a.date === date)
    .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'));
  return `<div class="panel app-form-panel calendar-list"><h2 id="calendarDayTitle" tabindex="-1">Aplicações de ${dateFmt(date)} <span class="pill">${chosen.length}</span></h2><button type="button" class="primary" data-action="quick-register-date" data-id="${esc(date)}">+ Nova aplicação</button>${chosen.length ? chosen.map((a) => `<div class="item"><div class="row between"><b>${esc(a.time || 'Horário não informado')}</b>${recordActions(a.id)}</div><p>${a.compounds.map((c) => `${esc(c.name)} (${esc(c.dose)} ${esc(c.unit)})`).join(' + ')}</p><p class="muted">${esc(db.cycles.find((c) => c.id === a.cycleId)?.name || 'Sem ciclo')}${a.notes ? ' • ' + esc(a.notes) : ''}</p></div>`).join('') : '<p class="empty">Nenhuma aplicação registrada neste dia.</p>'}</div>`;
}

function openCalendarDay(date) {
  const previous = $('calendarDayDialog');
  if (previous?.open) {
    return;
  }
  previous?.remove();
  const dialog = document.createElement('dialog');
  dialog.id = 'calendarDayDialog';
  dialog.className = 'app-form-dialog calendar-day-dialog';
  dialog.dataset.date = date;
  dialog.setAttribute('aria-labelledby', 'calendarDayTitle');
  const details = calendarDayDetails(date);
  dialog.dataset.details = details;
  dialog.innerHTML =
    '<button type="button" class="dialog-close" data-close aria-label="Fechar aplicações do dia">×</button>' +
    details;
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog || event.target.closest('[data-close]')) {
      dialog.close();
    }
  });
  dialog.addEventListener(
    'close',
    () => {
      if (!dialog.isConnected) {
        return;
      }
      dialog.remove();
      const focused = document.activeElement;
      if (!focused || focused === document.body || dialog.contains(focused)) {
        document.querySelector(`.calendar-day[data-id="${date}"]`)?.focus({ preventScroll: true });
      }
    },
    { once: true },
  );
  document.body.appendChild(dialog);
  dialog.showModal();
  $('calendarDayTitle')?.focus({ preventScroll: true });
}

export function refreshCalendarDayDialog() {
  const dialog = $('calendarDayDialog');
  if (!dialog?.open || $('appFormDialog')?.open) {
    return;
  }
  const next = calendarDayDetails(dialog.dataset.date);
  if (next !== dialog.dataset.details) {
    dialog.dataset.details = next;
    dialog.querySelector('.calendar-list').outerHTML = next;
    $('calendarDayTitle')?.focus({ preventScroll: true });
  }
}

export function homeCalendar() {
  if (suppressHomeCalendar) {
    return '';
  }
  const [y, m] = today().split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1, 12));
  const length = new Date(Date.UTC(y, m, 0, 12)).getUTCDate();
  const first = (start.getUTCDay() + 6) % 7;
  const weekdays = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
  const weekdayHTML = weekdays.map((w) => `<div class="calendar-weekday">${w}</div>`).join('');
  const byDate = {};
  for (const a of db.applications) {
    if (!byDate[a.date]) {
      byDate[a.date] = [];
    }
    byDate[a.date].push(a);
  }
  let cells = '';
  for (let i = 0; i < first; i += 1) {
    cells += '<div class="calendar-empty"></div>';
  }
  for (let d = 1; d <= length; d += 1) {
    const date = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const apps = byDate[date] || [];
    const seen = new Set();
    const names = [];
    for (const a of apps) {
      for (const c of a.compounds || []) {
        const key = String(c.name).trim();
        if (key && !seen.has(key.toLocaleLowerCase('pt-BR'))) {
          seen.add(key.toLocaleLowerCase('pt-BR'));
          names.push(key);
        }
      }
    }
    const number = String(d).padStart(2, '0');
    const isMobile = window.matchMedia?.('(max-width: 480px)').matches;
    let compounds = '';
    if (names.length) {
      if (isMobile) {
        const show = names.length > 3 ? names.slice(0, 2) : names.slice(0, 3);
        const extra = names.length - show.length;
        const dots = show
          .map(
            (n) =>
              `<span class="cal-dot" style="background:${compoundColorVar(n)}" title="${esc(n)}"></span>`,
          )
          .join('');
        const extraSpan = extra > 0 ? `<span class="cal-dot-extra">+${extra}</span>` : '';
        compounds = `<span class="cal-dots">${dots}${extraSpan}</span>`;
      } else {
        compounds = `<span class="cal-compounds">${names
          .map((n) => `<span style="background:${compoundColorVar(n)}">${esc(n)}</span>`)
          .join('')}</span>`;
      }
    }
    cells += `
      <button class="cal-cell" data-action="quick-register-date" data-id="${date}" aria-label="${names.length ? `${dateFmt(date)}: ${names.join(', ')}` : `Registrar aplicação em ${dateFmt(date)}`} ">
        <span class="cal-day-number">${number}</span>
        ${compounds}
      </button>`;
  }
  const monthTitle = start.toLocaleDateString('pt-BR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return `
    <div class="panel">
      <h2>Calendário de aplicações</h2>
      <p class="calendar-month-title">${monthTitle}</p>
      <p class="muted">Registros do mês. Clique em um dia para cadastrar aplicação na data indicada.</p>
      <div class="calendar-grid">${weekdayHTML}</div>
      <div class="calendar-grid calendar-date-grid">${cells}</div>
    </div>`;
}
