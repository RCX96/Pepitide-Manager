import { applications, filteredApplications } from './apps.js';
import { backupStatusText, versionHistoryHTML } from './backup.js';
import {
  calendarPage,
  compoundColorVar,
  decorateCalendarCompounds,
  refreshCalendarDayDialog,
  resetCalendarDate,
} from './calendar.js';
import { cycles, renderCycleCard } from './cycles.js';
import { reports } from './reports.js';
import {
  CYCLE_ID_RE,
  applicationFilter,
  applicationHistoryFilters,
  catalogFilter,
  db,
  historyCompound,
  loadError,
  readViewPreference,
  supabaseLastSync,
  supabaseSyncError,
  updateDb,
  supabaseSyncStatus,
  supabaseUser,
  tab,
  unlocked,
  updateEditing,
  updateSuppressHomeCalendar,
  updateTab,
  writeViewPreference,
} from './state.js';
import { cloudSyncPanel, hasPendingPush } from './sync.js';
import {
  $,
  compoundHistory,
  dateFmt,
  esc,
  rememberedCompoundNames,
  save,
  today,
  uid,
  uniqueCompoundNames,
} from './util.js';

export function getSavedTheme() {
  return (
    (typeof localStorage !== 'undefined' && localStorage.getItem('peptide-manager-theme')) || 'auto'
  );
}

export function applyTheme(theme = getSavedTheme()) {
  if (typeof document === 'undefined' || !document.documentElement) {
    return;
  }
  const root = document.documentElement;
  if (theme === 'auto') {
    root.removeAttribute?.('data-theme');
  } else {
    root.setAttribute?.('data-theme', theme);
  }
  const isLight =
    theme === 'light' ||
    (theme === 'auto' &&
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-color-scheme: light)').matches);
  const themeMeta = document.querySelector?.('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute?.('content', isLight ? '#08111f' : '#f4f7fb');
  }
}

export function setTheme(theme) {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('peptide-manager-theme', theme);
  }
  applyTheme(theme);
  render();
}

export function showToast(text, type = 'info', undoTrashId = '') {
  let toast = document.querySelector('.toast');
  if (toast) {
    toast.remove();
  }
  toast = document.createElement('div');
  toast.className = `toast ${type === 'error' ? 'toast-error' : ''}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
  toast.textContent = text;
  if (undoTrashId) {
    toast.insertAdjacentHTML('beforeend', button('Desfazer', 'undo-delete', undoTrashId));
  }
  document.body.appendChild(toast);
  setTimeout(
    () => {
      toast.classList.add('fade-out');
      setTimeout(() => toast.remove(), 300);
    },
    undoTrashId ? 10000 : 4000,
  );
}

export function clearFieldErrors(form) {
  if (!form || !form.querySelectorAll) {
    return;
  }
  form.querySelectorAll('.field-error').forEach((el) => el.remove());
  form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
}

export function setFieldError(form, selector, message) {
  const field = form && form.querySelector ? form.querySelector(selector) : null;
  if (!field) {
    return;
  }
  field.setAttribute('aria-invalid', 'true');
  const error = document.createElement('p');
  error.className = 'field-error';
  error.setAttribute('role', 'alert');
  error.textContent = message;
  field.insertAdjacentElement('afterend', error);
  if (typeof field.focus === 'function') {
    field.focus({ preventScroll: true });
  }
}

export function focusFirstFormField() {
  if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    const reduce =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    try {
      window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    } catch {
      window.scrollTo(0, 0);
    }
  }
  const field = document.querySelector(
    '#appForm input, #appForm select, #appForm textarea, form[data-form="cycle"] input, form[data-form="cycle"] select, form[data-form="cycle"] textarea',
  );
  if (field && typeof field.focus === 'function') {
    field.focus({ preventScroll: true });
  }
}

export function emptyState(text, btnLabel = '', action = '', id = '') {
  return `<div class="empty-state">
    <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10"></circle>
      <line x1="12" y1="8" x2="12" y2="12"></line>
      <line x1="12" y1="16" x2="12.01" y2="16"></line>
    </svg>
    <p>${esc(text)}</p>
    ${btnLabel ? button(btnLabel, action, id, 'primary') : ''}
  </div>`;
}

export function confirmDialog(title, text, confirmLabel = 'Sim, excluir') {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.setAttribute('aria-labelledby', 'actionConfirmTitle');
    dlg.setAttribute('aria-describedby', 'actionConfirmText');
    dlg.innerHTML = `<h2 id="actionConfirmTitle">${esc(title)}</h2><p id="actionConfirmText">${esc(text)}</p><div class="row between"><button type="button" data-cancel>Cancelar</button><button type="button" class="danger" data-ok>${esc(confirmLabel)}</button></div>`;
    document.body.appendChild(dlg);
    dlg.showModal();
    dlg.querySelector('[data-ok]').addEventListener('click', () => {
      dlg.close();
      dlg.remove();
      resolve(true);
    });
    dlg.querySelector('[data-cancel]').addEventListener('click', () => {
      dlg.close();
      dlg.remove();
      resolve(false);
    });
    dlg.addEventListener(
      'close',
      () => {
        dlg.remove();
        resolve(false);
      },
      { once: true },
    );
  });
}

export function promptDialog({ title, text, type = 'text', value = '' } = {}) {
  return new Promise((resolve) => {
    const dlg = document.createElement('dialog');
    dlg.setAttribute('aria-labelledby', 'promptTitle');
    dlg.setAttribute('aria-describedby', 'promptText');
    dlg.innerHTML = `<h2 id="promptTitle">${esc(title)}</h2><p id="promptText">${esc(text)}</p><label class="sr-only" for="promptInput">${esc(title)}</label><input id="promptInput" type="${type === 'password' ? 'password' : 'text'}" value="${esc(value)}" style="width:100%" /><div class="row between"><button type="button" data-cancel>Cancelar</button><button type="button" class="primary" data-ok>OK</button></div>`;
    document.body.appendChild(dlg);
    const input = dlg.querySelector('input');
    dlg.showModal();
    input.focus();
    const finish = (v) => {
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    dlg.querySelector('[data-ok]').addEventListener('click', () => finish(input.value));
    dlg.querySelector('[data-cancel]').addEventListener('click', () => finish(null));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        finish(input.value);
      }
      if (e.key === 'Escape') {
        finish(null);
      }
    });
  });
}

export const button = (label, action, id = '', cls = '', extra = '') =>
  `<button type="button" class="${cls}" data-action="${action}"${id !== '' && id !== null && id !== undefined ? ` data-id="${esc(id)}"` : ''}${extra}>${label}</button>`;

export function recordActions(id) {
  return `<details class="record-actions"><summary aria-label="Ações da aplicação" title="Ações da aplicação">⋯</summary>
    <div class="row record-action-buttons">${button('Editar', 'edit-app', id)}${button('Duplicar', 'copy-app', id)}${button('Excluir', 'delete-app', id, 'danger')}</div>
  </details>`;
}

const homeShortcutChoices = {
  register: 'Registrar aplicação',
  repeat: 'Repetir último registro',
  cycles: 'Meus ciclos',
  applications: 'Histórico de aplicações',
  reports: 'Relatórios',
};

function homeShortcuts() {
  const saved = readViewPreference('home-shortcuts', []);
  return Array.isArray(saved) &&
    saved.length === 2 &&
    saved[0] !== saved[1] &&
    saved.every((key) => Object.hasOwn(homeShortcutChoices, key))
    ? saved
    : ['register', 'repeat'];
}

function homeShortcutsPanel() {
  const choices = homeShortcuts();
  const options = (selected) =>
    Object.entries(homeShortcutChoices)
      .map(
        ([key, label]) =>
          `<option value="${key}" ${selected === key ? 'selected' : ''}>${label}</option>`,
      )
      .join('');
  return `<details class="panel" data-details-key="home-shortcuts-settings">
    <summary>Atalhos do Início</summary>
    <form data-form="home-shortcuts">
      <div class="two">
        <div><label for="homeShortcutFirst">Primeiro atalho</label><select id="homeShortcutFirst" name="first">${options(choices[0])}</select></div>
        <div><label for="homeShortcutSecond">Segundo atalho</label><select id="homeShortcutSecond" name="second">${options(choices[1])}</select></div>
      </div>
      <button type="submit" class="primary">Salvar atalhos</button>
    </form>
  </details>`;
}

export function saveHomeShortcuts(form) {
  const values = new FormData(form);
  const shortcuts = [values.get('first'), values.get('second')];
  if (
    shortcuts[0] === shortcuts[1] ||
    !shortcuts.every((key) => Object.hasOwn(homeShortcutChoices, key))
  ) {
    showToast('Escolha dois atalhos diferentes.', 'error');
    return;
  }
  writeViewPreference('home-shortcuts', shortcuts);
  showToast('Atalhos do Início salvos.');
}

export const navs = [
  [
    'inicio',
    'INÍCIO',
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1V10z"/></svg>',
  ],
  [
    'aplicacoes',
    'APLICAÇÕES',
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>',
  ],
  [
    'ciclos',
    'CICLOS',
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"/></svg>',
  ],
  [
    'relatorios',
    'RELATÓRIOS',
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>',
  ],
  [
    'configuracoes',
    'AJUSTES',
    '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
  ],
];

export function navHTML() {
  return navs
    .map(
      ([id, label, icon]) =>
        `<button type="button" data-action="set-tab" data-id="${esc(id)}">${icon ? `<span class="nav-icon">${icon}</span>` : ''}<span>${label}</span></button>`,
    )
    .join('');
}

export const VALID_TABS = ['inicio', 'aplicacoes', 'ciclos', 'relatorios', 'configuracoes'];

export function setTab(t, pushHistory = true) {
  const next = VALID_TABS.includes(t) ? t : 'inicio';
  $('appFormDialog')?.close();
  $('calendarDayDialog')?.close();
  $('cycleFormDialog')?.close();
  updateTab(next);
  if (next === 'inicio') {
    resetCalendarDate();
  }
  updateEditing(null);
  render();
  syncNav();
  animateRender(true);
  if (
    pushHistory &&
    typeof history !== 'undefined' &&
    history.pushState &&
    typeof location !== 'undefined'
  ) {
    const url = new URL(location.href);
    if (url.searchParams.get('tab') !== next) {
      url.searchParams.set('tab', next);
      history.pushState({ tab: next }, '', url);
    }
  }
}

export function syncNav() {
  const n = $('bottom-nav');
  if (!n || !n.querySelectorAll) {
    return;
  }
  for (const b of n.querySelectorAll('button')) {
    const active = b.getAttribute('data-id') === tab;
    b.classList.toggle('active', active);
    if (active) {
      b.setAttribute('aria-current', 'page');
    } else {
      b.removeAttribute('aria-current');
    }
  }
}

export function syncHeader() {
  const sub = $('headerSubtitle');
  if (sub) {
    const titles = {
      inicio: 'Início',
      aplicacoes: 'Aplicações',
      ciclos: 'Ciclos',
      relatorios: 'Relatórios',
      configuracoes: 'Ajustes',
    };
    sub.textContent = titles[tab] || '';
  }
  const syncDetails = $('syncDetailsContent');
  if (syncDetails) {
    syncDetails.innerHTML = syncDetailsHTML();
  }
  const statusEl = $('headerSyncStatus');
  if (statusEl) {
    if (supabaseUser) {
      const raw = supabaseSyncStatus || 'Sincronizado';
      let state = 'synced';
      let label = 'Sincronizado';
      if (/sincronizando|carregando/i.test(raw)) {
        state = 'syncing';
        label = 'Sincronizando';
      } else if (/erro/i.test(raw)) {
        state = 'error';
        label = 'Erro';
      } else if (hasPendingPush() || /pendente/i.test(raw)) {
        state = 'pending';
        label = 'Pendente';
      } else if (/offline/i.test(raw)) {
        state = 'offline';
        label = 'Offline';
      }
      statusEl.innerHTML = `<button type="button" class="sync-indicator ${state}" data-action="sync-details" aria-haspopup="dialog"><span class="sync-dot"></span><span class="sync-text">${label}</span></button>`;
    } else {
      statusEl.innerHTML = '';
    }
  }
}

export function recordSaveStatusHTML() {
  let label = 'Dados neste aparelho';
  if (supabaseUser && hasPendingPush()) {
    label = 'Aguardando sincronização';
  } else if (
    supabaseUser &&
    supabaseLastSync &&
    !/erro|offline|sincronizando|carregando/i.test(supabaseSyncStatus || '')
  ) {
    label = 'Sincronizado';
  }
  return '<p class="record-save-status muted">' + label + '</p>';
}

export function showRecordSaved() {
  showToast(
    supabaseUser && hasPendingPush()
      ? 'Salvo neste aparelho. Aguardando sincronização.'
      : 'Salvo neste aparelho.',
  );
}

function syncDetailsHTML() {
  return `<p>Última sincronização: ${esc(supabaseLastSync || 'Ainda não realizada')}</p>
    <p role="status">${hasPendingPush() ? '1 envio pendente' : 'Nenhum envio pendente'}${supabaseSyncStatus ? ' • ' + esc(supabaseSyncStatus) : ''}</p>
    ${supabaseSyncError ? `<p>${esc(supabaseSyncError)}</p>` : ''}`;
}

export function showSyncDetails() {
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'syncDetailsTitle');
  dialog.innerHTML = `<h2 id="syncDetailsTitle">Sincronização</h2><div id="syncDetailsContent">${syncDetailsHTML()}</div>
    <div class="row">${button('Sincronizar agora', 'cloud-sync')}<form method="dialog"><button>Fechar</button></form></div>`;
  dialog.addEventListener('close', () => dialog.remove(), { once: true });
  document.body.appendChild(dialog);
  dialog.showModal();
}

export function extraPanels() {
  if (tab === 'aplicacoes') {
    const { cycle, compound, from, to } = applicationHistoryFilters;
    const cycleOptions = db.cycles
      .map(
        ({ id, name }) =>
          `<option value="${esc(id)}" ${id === cycle ? 'selected' : ''}>${esc(name)}</option>`,
      )
      .join('');
    const compoundOptions = uniqueCompoundNames(
      db.applications.flatMap((a) => (a.compounds || []).map((c) => c.name)),
    )
      .map((name) => {
        const key = name.toLocaleLowerCase('pt-BR');
        return `<option value="${esc(key)}" ${key === compound ? 'selected' : ''}>${esc(name)}</option>`;
      })
      .join('');
    const count = filteredApplications().length;
    return `<div id="applicationFilters" class="panel quick-filter"><h2>Buscar aplicações</h2><label class="sr-only" for="applicationSearch">Buscar aplicações</label><input id="applicationSearch" type="search" aria-label="Buscar aplicações" value="${esc(applicationFilter)}" placeholder="Composto, data ou observação" data-filter="apps"><div class="two"><div><label for="applicationCycleFilter">Ciclo</label><select id="applicationCycleFilter" data-app-history-filter="cycle"><option value="">Todos os ciclos</option>${cycleOptions}</select></div><div><label for="applicationCompoundFilter">Composto</label><select id="applicationCompoundFilter" data-app-history-filter="compound"><option value="">Todos os compostos</option>${compoundOptions}</select></div></div><div class="two"><div><label for="applicationFromFilter">De</label><input id="applicationFromFilter" type="date" value="${esc(from)}" data-app-history-filter="from"></div><div><label for="applicationToFilter">Até</label><input id="applicationToFilter" type="date" value="${esc(to)}" data-app-history-filter="to"></div></div><div class="row">${button('Limpar filtros', 'clear-app-filters')}<button type="button" data-action="export-application-history" ${count ? '' : 'disabled'}>Exportar CSV (${count})</button></div></div>`;
  }
  if (tab === 'configuracoes') {
    const names = rememberedCompoundNames().filter(
      (n) =>
        !catalogFilter ||
        n.toLocaleLowerCase('pt-BR').includes(catalogFilter.toLocaleLowerCase('pt-BR')),
    );
    const theme = getSavedTheme();
    return `${homeShortcutsPanel()}<div class="panel"><h2>Aparência</h2><div class="theme-picker row"><button type="button" class="${theme === 'auto' ? 'primary' : ''}" data-action="set-theme" data-id="auto">Automático</button><button type="button" class="${theme === 'dark' ? 'primary' : ''}" data-action="set-theme" data-id="dark">Escuro</button><button type="button" class="${theme === 'light' ? 'primary' : ''}" data-action="set-theme" data-id="light">Claro</button></div></div><div class="panel"><h2>Catálogo de compostos</h2><input id="catalogFilter" type="search" placeholder="Filtrar catálogo" value="${esc(catalogFilter)}" data-filter="catalog"><div class="catalog-list">${names.length ? names.map((name) => `<div class="row between catalog-row"><span>${esc(name)}</span><span class="row catalog-actions"><button type="button" class="icon-btn" data-action="rename-compound" data-id="${esc(name)}" aria-label="Renomear ${esc(name)}" title="Renomear"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button><button type="button" class="icon-btn danger" data-action="remove-compound-name" data-id="${esc(name)}" aria-label="Remover ${esc(name)}" title="Remover"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button></span></div>`).join('') : emptyState('As sugestões aparecem conforme você registra.')}</div></div><div class="panel"><h2>Proteção local</h2>${localStorage.getItem('peptide-manager-lock-v1') ? button('Alterar código local', 'set-lock') + button('Remover código local', 'remove-lock') : button('Criar código local', 'set-lock', '', 'primary')}</div>`;
  }
  return '';
}

export function animateRender(isTabChange = false) {
  if (!isTabChange || tab === 'relatorios') {
    return;
  }
  const app = $('app');
  if (!app || typeof app.querySelectorAll !== 'function') {
    return;
  }
  const nodes = Array.from(app.querySelectorAll('.panel, .metric, .item, .calendar-day')).slice(
    0,
    12,
  );
  nodes.forEach((node, index) => {
    node.classList.add('reveal');
    const show = () => node.classList.add('is-visible');
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(show, Math.min(index * 20, 240)));
    } else {
      show();
    }
  });
}

export function applicationsExtraPanel() {
  const names = rememberedCompoundNames();
  const history = historyCompound ? compoundHistory(historyCompound) : [];
  return `<div class="panel compound-history-panel"><details data-details-key="compound-history" ${historyCompound ? 'open' : ''}><summary>Histórico por composto</summary><label for="historyCompound">Composto</label><select id="historyCompound" aria-label="Filtrar histórico por composto" data-change="history-compound"><option value="">Escolha um composto</option>${names.map((n) => `<option value="${esc(n)}" ${historyCompound === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>${historyCompound ? (history.length ? history.map((a) => `<div class="item"><b>${dateFmt(a.date)} ${esc(a.time || '')}</b><p>${a.compounds.map((c) => `${esc(c.name)} (${esc(c.dose)} ${esc(c.unit)})`).join(' + ')}</p></div>`).join('') : emptyState('Nenhum registro para este composto.')) : emptyState('Escolha um composto para ver o histórico.')}</details></div>`;
}

export function encryptedBackupPanel() {
  return `<div class="panel"><h2>Backup criptografado</h2><div class="row">${button('Exportar criptografado', 'export-encrypted', '', 'primary')}${button('Importar criptografado', 'import-encrypted')}</div></div>`;
}

export function appendRendered(html) {
  const app = $('app');
  if (app && typeof app.insertAdjacentHTML === 'function') {
    app.insertAdjacentHTML('beforeend', html);
  }
}

export function render() {
  const previousFocus = typeof document !== 'undefined' ? document.activeElement : null;
  const focusKey =
    previousFocus && previousFocus !== document.body
      ? previousFocus.getAttribute('data-focus-id') || previousFocus.id || ''
      : '';
  if (!unlocked) {
    $('bottom-nav').innerHTML = '';
    $('app').innerHTML =
      '<div class="panel lock-screen"><h1>Aplicativo protegido</h1><p>Digite seu código local para abrir os registros.</p><input id="unlockCode" type="password" autocomplete="current-password" placeholder="Código local"><button type="button" class="primary" data-action="unlock-app">Desbloquear</button></div>';
    return;
  }
  if (loadError) {
    $('bottom-nav').innerHTML = '';
    $('app').innerHTML =
      '<h1>Recuperação de dados</h1><div class="panel"><p class="warning">' +
      esc(loadError) +
      '</p><p>O aplicativo bloqueou alterações para evitar substituir dados que não conseguiu ler. Não limpe o armazenamento do navegador. Baixe uma cópia bruta antes de restaurar um backup JSON validado.</p><button type="button" data-action="download-raw">Baixar cópia bruta dos dados locais</button><h2>Restaurar backup validado</h2><input type="file" id="restoreFile" accept="application/json,.json"><button type="button" data-action="import-data">Importar arquivo</button></div>' +
      versionHistoryHTML({ recovery: true });
    return;
  }
  $('bottom-nav').innerHTML = navHTML();
  $('app')?.setAttribute?.('data-tab', tab);
  updateSuppressHomeCalendar(tab === 'inicio');
  $('app').innerHTML = {
    inicio: home,
    aplicacoes: applications,
    ciclos: cycles,
    relatorios: reports,
    configuracoes: dataPage,
  }[tab]();
  updateSuppressHomeCalendar(false);
  if (tab === 'inicio') {
    $('app').innerHTML = $('app')
      .innerHTML.replace(/<div class="metric"><span>Peso atual<\/span>[\s\S]*?<\/div>/, '')
      .replace(/<div class="metric"><span>Meta de peso<\/span>[\s\S]*?<\/div>/, '')
      .replace(/<button[^>]*data-id="peso"[^>]*>[^<]*<\/button>/, '');
  }
  if (tab === 'aplicacoes') {
    appendRendered(extraPanels());
  }
  if (tab === 'aplicacoes') {
    $('app').innerHTML = $('app').innerHTML.replace(
      /<label>Local da aplicação<\/label><select name="site">[\s\S]*?<\/select>/,
      '',
    );
    $('app').innerHTML = $('app').innerHTML.replace('Ciclo (opcional)', 'Ciclo obrigatório');
    appendRendered(applicationsExtraPanel());
    const cycleSelect = document.querySelector('select[name="cycleId"]');
    if (cycleSelect) {
      cycleSelect.required = true;
      const emptyCycle = cycleSelect.querySelector('option[value=""]');
      if (emptyCycle) {
        emptyCycle.textContent = 'Selecione um ciclo';
      }
    }
  }
  for (const details of $('app').querySelectorAll?.('details[data-details-key]') || []) {
    details.open = readViewPreference(details.dataset.detailsKey, details.open);
  }
  decorateCalendarCompounds();
  refreshCalendarDayDialog();
  syncHeader();
  syncNav();
  if (focusKey && typeof document !== 'undefined') {
    const target =
      document.getElementById(focusKey) ||
      Array.from(document.querySelectorAll('[data-focus-id]')).find(
        (el) => el.getAttribute('data-focus-id') === focusKey,
      );
    if (target && typeof target.focus === 'function') {
      target.focus({ preventScroll: true });
    }
  }
}

export function confirmDelete(type, id) {
  if (type === 'cycles' && (!id || !CYCLE_ID_RE.test(id))) {
    return;
  }
  const item = db[type]?.find((x) => x.id === id);
  if (!item) {
    return;
  }
  let label = 'o registro';
  if (type === 'applications') {
    label = `a aplicação de ${dateFmt(item.date)}`;
  } else if (type === 'cycles') {
    label = `o ciclo ${item.name || ''}`;
  } else if (type === 'weights') {
    label = `a pesagem de ${dateFmt(item.date)}`;
  }
  $('confirmText').textContent = `Excluir ${label}?`;
  $('confirmYes').onclick = () => {
    if (type === 'cycles' && (!id || !CYCLE_ID_RE.test(id))) {
      return;
    }
    const it = db[type]?.find((x) => x.id === id);
    if (!it) {
      return;
    }
    const before = { ...db };
    const trashId = uid();
    const deletedAt = new Date().toISOString();
    const linkedApplicationIds =
      type === 'cycles' ? db.applications.filter((a) => a.cycleId === id).map((a) => a.id) : [];
    db.trash = [
      ...(db.trash || []),
      {
        trashId,
        type,
        deletedAt,
        item: JSON.parse(JSON.stringify(it)),
        ...(type === 'cycles' ? { linkedApplicationIds } : {}),
      },
    ];
    db.deleted = [...(db.deleted || []), { type, id, deletedAt }];
    if (db.deleted.length > 5000) {
      db.deleted = db.deleted.slice(db.deleted.length - 5000);
    }
    db[type] = db[type].filter((x) => x.id !== id);
    if (type === 'cycles') {
      db.applications = db.applications.map((a) =>
        a.cycleId === id ? { ...a, cycleId: null, updatedAt: deletedAt } : a,
      );
    }
    $('confirmDialog').close();
    if (save()) {
      showToast('Registro excluído.', 'info', trashId);
    } else {
      updateDb(before);
    }
  };
  $('confirmDialog').showModal();
}

export function todayBlock() {
  const now = new Date();
  const rawDateStr = now.toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });
  const todayFormatted = rawDateStr.charAt(0).toUpperCase() + rawDateStr.slice(1);
  const tDate = today();
  const todayApps = db.applications.filter((a) => a.date === tDate);
  const sortedApps = db.applications
    .slice()
    .sort((a, b) => `${b.date}${b.time || ''}`.localeCompare(`${a.date}${a.time || ''}`));
  const lastApp = sortedApps[0];
  const activeCycles = db.cycles.filter((x) => x.status === 'active' && CYCLE_ID_RE.test(x.id));

  let appsStatus = '<p class="muted">Nenhuma aplicação hoje</p>';
  if (todayApps.length) {
    const rows = todayApps
      .slice()
      .sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99'))
      .map((a) => {
        const substances = (a.compounds || [])
          .map(
            (c) =>
              `<span class="today-compound"><i class="cal-dot" style="background:${compoundColorVar(c.name)}"></i>${esc(c.name)} <span class="muted">${esc(c.dose)} ${esc(c.unit)}</span></span>`,
          )
          .join('');
        const cycle = db.cycles.find((c) => c.id === a.cycleId)?.name;
        return `<div class="today-app" data-app-id="${esc(a.id)}">
          <div class="today-app-info">
            <span class="today-time">${esc(a.time || 'Sem horário')}</span>
            <div class="today-app-compounds">${substances}</div>
            ${cycle ? `<p class="muted">${esc(cycle)}${a.notes ? ' • ' + esc(a.notes) : ''}</p>` : a.notes ? `<p class="muted">${esc(a.notes)}</p>` : ''}
          </div>
          ${recordActions(a.id)}
        </div>`;
      })
      .join('');
    appsStatus = `<div class="today-list" aria-label="Aplicações de hoje">${rows}</div>`;
  }

  let lastAppHTML = '';
  if (lastApp) {
    lastAppHTML = `<p class="muted">Último registro: ${dateFmt(lastApp.date)} ${esc(lastApp.time || '')} • ${lastApp.compounds.map((c) => `${esc(c.name)} (${esc(c.dose)} ${esc(c.unit)})`).join(' + ')}</p>`;
  }

  const primaryBtn = activeCycles.length
    ? button('Registrar aplicação', 'new-app', '', 'primary')
    : button('Criar ciclo', 'new-cycle', '', 'primary');
  const shortcuts = {
    register: primaryBtn,
    repeat: lastApp ? button(homeShortcutChoices.repeat, 'quick-register') : '',
    cycles: button(homeShortcutChoices.cycles, 'set-tab', 'ciclos'),
    applications: button(homeShortcutChoices.applications, 'set-tab', 'aplicacoes'),
    reports: button(homeShortcutChoices.reports, 'set-tab', 'relatorios'),
  };
  const selected = homeShortcuts().filter((key) => shortcuts[key]);
  if (selected.length < 2) {
    selected.push(selected.includes('cycles') ? 'applications' : 'cycles');
  }

  return `<div class="panel today-panel">
    <div class="row between">
      <h2>Hoje</h2>
      <span class="muted">${todayFormatted}</span>
    </div>
    <div class="row actions">
      ${selected.map((key) => shortcuts[key]).join('')}
    </div>
    ${appsStatus}
    ${lastAppHTML}
  </div>`;
}

export function home() {
  const active = db.cycles.filter((x) => x.status === 'active' && CYCLE_ID_RE.test(x.id));
  const paused = db.cycles.filter((x) => x.status === 'paused' && CYCLE_ID_RE.test(x.id));

  return `${todayBlock()}
  <div class="grid">
    <div class="metric"><span>Aplicações</span><strong>${db.applications.length}</strong></div>
    <div class="metric highlight"><span>Ciclos em andamento</span><strong>${active.length}</strong></div>
  </div>
  ${calendarPage()}
  <div class="panel">
    <h2>Tempo dos ciclos</h2>
    ${
      active.length || paused.length
        ? `<div class="cycle-card-grid">${[...active, ...paused].map((cycle) => renderCycleCard(cycle, { compact: true })).join('')}</div>`
        : emptyState('Nenhum ciclo em andamento ou pausado.', 'Criar ciclo', 'new-cycle')
    }
  </div>`;
}

export function dataPage() {
  const trash = (Array.isArray(db.trash) ? db.trash : []).filter((t) =>
    ['applications', 'cycles'].includes(t.type),
  );
  const names = { applications: 'Aplicação', cycles: 'Ciclo' };
  return `<h1>Ajustes</h1>${cloudSyncPanel()}${extraPanels()}${encryptedBackupPanel()}${versionHistoryHTML()}<div class="panel"><h2>Backup</h2><p class="muted" id="backupStatus">${backupStatusText()}</p><div class="row">${button('Baixar backup JSON', 'export-data', '', 'primary')}${button('Compartilhar', 'share-backup')}</div></div><div class="panel"><h2>Restaurar backup</h2><input type="file" id="restoreFile" accept="application/json,.json"><div class="actions">${button('Importar arquivo', 'import-data')}</div></div><div class="panel"><h2>Lixeira • ${trash.length} registro(s)</h2>${
    trash.length
      ? trash
          .slice()
          .reverse()
          .map(
            (t) =>
              `<div class="item"><div class="row between"><b>${names[t.type] || 'Registro'}: ${esc(t.item.name || t.item.date || 'Sem nome')}</b><span class="muted">${new Date(t.deletedAt).toLocaleDateString('pt-BR')}</span></div><div class="row">${button('Restaurar', 'restore-trash', t.trashId)}${button('Apagar definitivamente', 'delete-trash', t.trashId, 'danger')}</div></div>`,
          )
          .join('')
      : emptyState('A lixeira está vazia.')
  }</div><div class="panel"><h2>Dados no aparelho</h2><p class="muted">${supabaseUser ? 'Os registros ficam salvos neste navegador e também na sua conta na nuvem.' : 'Os registros ficam salvos neste navegador. Ative a conta na nuvem acima para ter cópia online.'}</p><div class="row">${button('Verificar integridade', 'verify-local')}</div></div>`;
}
