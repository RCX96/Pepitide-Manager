import { db } from './state.js';
import { button, confirmDialog } from './ui.js';
import { esc, save, strictDate, uid } from './util.js';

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

export function planApplication(date, existing = null) {
  if (!strictDate(date)) {
    return;
  }
  const templates = personalEntries('template');
  const options = templates
    .map(
      (entry) =>
        `<option value="${esc(entry.id)}" ${existing?.templateId === entry.id ? 'selected' : ''}>${esc(entry.title)}</option>`,
    )
    .join('');
  personalDialog(
    existing ? 'Remarcar compromisso' : 'Planejar aplicação',
    `<label for="planTitle">Nome do compromisso</label><input id="planTitle" name="title" required maxlength="120" value="${esc(existing?.title || '')}">
    <label for="planDate">Data do compromisso</label><input type="date" id="planDate" name="date" required value="${esc(date)}">
    <label for="planTemplate">Modelo (opcional)</label><select id="planTemplate" name="templateId"><option value="">Sem modelo</option>${options}</select>`,
    (data) => {
      const date = data.get('date');
      const title = String(data.get('title') || '').trim();
      if (!title || !strictDate(date)) {
        return 'Informe o nome e uma data válida.';
      }
      if (existing && !personalEntries('plan').includes(existing)) {
        return 'O compromisso mudou. Feche e tente novamente.';
      }
      const templateId = data.get('templateId');
      if (templateId && !personalEntries('template').some((entry) => entry.id === templateId)) {
        return 'O modelo selecionado foi removido. Feche e tente novamente.';
      }
      return storePersonalEntry({
        id: existing?.id || uid(),
        kind: 'plan',
        title,
        date,
        templateId,
        status: existing?.status || 'planned',
      })
        ? ''
        : 'Não foi possível salvar o compromisso. Tente novamente.';
    },
  );
}

export function reschedulePlan(id) {
  const plan = personalEntries('plan').find((entry) => entry.id === id);
  if (plan?.status === 'planned') {
    planApplication(plan.date, plan);
  }
}

export function setPlanStatus(id, status) {
  const plan = personalEntries('plan').find((entry) => entry.id === id);
  if (plan && plan.status !== 'recorded') {
    storePersonalEntry({ ...plan, status });
  }
}

function planActions(plan) {
  return (
    button('Registrar', 'record-plan', plan.id) +
    button('Marcar como pulado', 'skip-plan', plan.id) +
    button('Remarcar', 'reschedule-plan', plan.id)
  );
}

export function todayAgendaHTML(date) {
  const plans = personalEntries('plan').filter(
    (entry) => entry.date === date && entry.status === 'planned',
  );
  return `<section aria-labelledby="todayAgendaTitle"><h3 id="todayAgendaTitle">Agenda de hoje</h3>
    ${plans.length ? plans.map((plan) => `<div class="item"><strong>${esc(plan.title)}</strong><div class="row">${planActions(plan)}</div></div>`).join('') : '<p class="muted">Nenhum compromisso pendente para hoje.</p>'}
  </section>`;
}

export function plannedApplicationsHTML(date) {
  const labels = { planned: 'Planejado', skipped: 'Pulado', recorded: 'Registrado' };
  const plans = personalEntries('plan').filter((entry) => entry.date === date);
  const templates = personalEntries('template');
  return `<section><h3>Planejamento</h3>
    ${button('+ Planejar aplicação', 'new-plan', date)}
    ${plans
      .map((plan) => {
        const template = templates.find((entry) => entry.id === plan.templateId);
        return `<div class="item"><div class="row between"><strong>${esc(plan.title)}</strong><span class="pill">${labels[plan.status]}</span></div>
        ${plan.templateId ? `<p class="muted">Modelo: ${esc(template?.title || 'Removido')}</p>` : ''}
        <div class="row">${plan.status === 'planned' ? planActions(plan) : ''}
        ${plan.status === 'skipped' ? button('Voltar a planejar', 'reopen-plan', plan.id) : ''}
        ${button('Excluir do planejamento', 'delete-personal', plan.id)}</div></div>`;
      })
      .join('')}
  </section>`;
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
