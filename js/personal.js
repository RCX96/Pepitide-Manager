import { db } from './state.js';
import { button, confirmDialog, showToast } from './ui.js';
import { $, dateFmt, esc, save, strictDate, today, uid } from './util.js';

export function personalEntries(kind) {
  return (db.personalEntries || []).filter((entry) => entry.kind === kind);
}

export function storePersonalEntry(entry) {
  const previous = db.personalEntries || [];
  const updated = { ...entry, updatedAt: new Date().toISOString() };
  db.personalEntries = [...previous.filter((item) => item.id !== entry.id), updated];
  if (!save()) {
    db.personalEntries = previous;
    return false;
  }
  return true;
}

function personalDialog(title, fields, submit) {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `<h2>${esc(title)}</h2><form>${fields}
    <p role="alert" hidden></p>
    <div class="row between"><button type="button" data-cancel>Cancelar</button>
    <button type="submit" class="primary">OK</button></div></form>`;
  dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  dialog.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    const error = submit(new FormData(event.target));
    if (!error) {
      dialog.close();
      return;
    }
    const alert = dialog.querySelector('[role="alert"]');
    alert.textContent = error;
    alert.hidden = false;
  });
  document.body.appendChild(dialog);
  dialog.showModal();
}

const diaryFilters = { query: '', from: '', to: '' };

function diaryEntriesHTML() {
  const { query, from, to } = diaryFilters;
  const term = query.trim().toLocaleLowerCase('pt-BR');
  const entries = personalEntries('diary')
    .filter(
      (entry) =>
        (!from || entry.date >= from) &&
        (!to || entry.date <= to) &&
        entry.notes.toLocaleLowerCase('pt-BR').includes(term),
    )
    .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt));
  if (!entries.length) {
    return `<p class="muted">${term || from || to ? 'Nenhuma anotação corresponde aos filtros.' : 'Nenhuma anotação no diário.'}</p>`;
  }
  return entries
    .map(
      (entry) => `<article class="item"><b>${dateFmt(entry.date)}</b>
    <p>${esc(entry.notes).replaceAll('\n', '<br>')}</p>
    <div class="row">${button('Editar anotação', 'edit-diary', entry.id)}${button('Excluir anotação', 'delete-personal', entry.id)}</div>
    </article>`,
    )
    .join('');
}

export function setDiaryFilter(field, value) {
  diaryFilters[field] = value;
  $('diaryEntries').innerHTML = diaryEntriesHTML();
}

function diaryFields(date, notes, prefix) {
  return `<label for="${prefix}Date">Data do diário</label><input id="${prefix}Date" name="date" type="date" required value="${esc(date)}">
    <label for="${prefix}Notes">Observações ou sintomas</label><textarea id="${prefix}Notes" name="notes" required maxlength="5000">${esc(notes)}</textarea>`;
}

export function diaryHTML() {
  return `<section class="panel" aria-labelledby="diaryTitle"><h2 id="diaryTitle">Diário</h2>
    <form data-form="diary">${diaryFields(today(), '', 'diary')}
      <button class="primary" type="submit">Salvar no diário</button></form>
    <label for="diarySearch">Buscar no diário</label><input id="diarySearch" type="search" data-diary-filter="query" value="${esc(diaryFilters.query)}">
    <div class="two"><div><label for="diaryFrom">Diário de</label><input id="diaryFrom" type="date" data-diary-filter="from" value="${esc(diaryFilters.from)}"></div>
    <div><label for="diaryTo">Diário até</label><input id="diaryTo" type="date" data-diary-filter="to" value="${esc(diaryFilters.to)}"></div></div>
    <div id="diaryEntries">${diaryEntriesHTML()}</div>
  </section>`;
}

function saveDiary(data, existing) {
  const date = data.get('date');
  const notes = String(data.get('notes') || '').trim();
  if (!strictDate(date) || !notes) {
    return 'Informe uma data e escreva uma anotação.';
  }
  if (existing && !personalEntries('diary').includes(existing)) {
    return 'A anotação mudou. Feche e tente novamente.';
  }
  return storePersonalEntry({ id: existing?.id || uid(), kind: 'diary', date, notes })
    ? ''
    : 'Não foi possível salvar a anotação. Tente novamente.';
}

export function submitDiary(form) {
  const error = saveDiary(new FormData(form));
  if (error) {
    showToast(error, 'error');
  }
}

export function editDiary(id) {
  const entry = personalEntries('diary').find((item) => item.id === id);
  if (entry) {
    personalDialog('Editar anotação', diaryFields(entry.date, entry.notes, 'editDiary'), (data) =>
      saveDiary(data, entry),
    );
  }
}

export async function deletePersonalEntry(id) {
  const entry = (db.personalEntries || []).find((item) => item.id === id);
  if (!entry || !(await confirmDialog('Excluir item', 'Confirma a exclusão deste item?'))) {
    return;
  }
  const previous = db.personalEntries;
  if (!previous.includes(entry)) {
    return;
  }
  const deleted = db.deleted;
  db.personalEntries = previous.filter((item) => item !== entry);
  db.deleted = [
    ...(deleted || []),
    {
      type: 'personalEntries',
      id,
      deletedAt: new Date(Math.max(Date.now(), Date.parse(entry.updatedAt) + 1)).toISOString(),
    },
  ];
  if (!save()) {
    db.personalEntries = previous;
    db.deleted = deleted;
    return false;
  }
  return true;
}
