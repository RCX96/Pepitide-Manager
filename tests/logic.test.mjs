import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const htmlPath = fileURLToPath(new URL('../index.html', import.meta.url));
const jsDir = fileURLToPath(new URL('../js/', import.meta.url));
const html = readFileSync(htmlPath, 'utf8');

// O app é dividido em módulos ES em js/. Cada teste carrega os módulos em um
// contexto vm isolado, com o mínimo de DOM/armazenamento, via um módulo-ponte
// que expõe as funções e getters vivos para o estado mutável.
const MODULES = [
  'state',
  'lock',
  'util',
  'ui',
  'calendar',
  'apps',
  'cycles',
  'sync',
  'backup',
  'reports',
  'main',
];
const STATE_LETTERS = [
  'db',
  'loadError',
  'tab',
  'editing',
  'appDraft',
  'compounds',
  'applicationFilter',
  'catalogFilter',
  'suppressHomeCalendar',
  'supabaseClient',
  'supabaseUser',
  'supabaseSyncStatus',
  'supabaseSyncError',
  'supabaseLastSync',
  'syncTimer',
  'unlocked',
  'historyCompound',
  'reportFrom',
  'reportTo',
  'reportCycle',
];
const bridgeSource = `
${MODULES.map((m) => `import * as ${m} from './${m}.js';`).join(String.fromCharCode(10))}
import './main.js';
const api = {};
for (const m of [${MODULES.join(', ')}]) {
  for (const k of Object.keys(m)) {
    if (typeof m[k] === 'function') api[k] = m[k];
  }
}
for (const n of ${JSON.stringify(STATE_LETTERS)}) {
  Object.defineProperty(api, n, { get: () => state[n], configurable: true });
}
api.cloudHooks = sync.cloudHooks;
globalThis.__app = api;
`;

async function loadApp(initialData = null, viewPreferences = {}) {
  const elements = new Map();
  const makeElement = () => ({
    innerHTML: '',
    textContent: '',
    remove() {},
    showModal() {},
    close() {},
  });
  const store = new Map(
    Object.entries(viewPreferences).map(([key, value]) => [
      'peptide-view-' + key,
      JSON.stringify(value),
    ]),
  );
  if (initialData) store.set('peptide-manager-v1', JSON.stringify(initialData));
  const sandbox = {
    localStorage: {
      getItem: (k) => store.get(k) || null,
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k),
    },
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, makeElement());
        return elements.get(id);
      },
      createElement: () => ({
        ...makeElement(),
        setAttribute() {},
        addEventListener() {},
        querySelector: () => null,
        style: {},
      }),
      body: { appendChild() {} },
    },
    navigator: {},
    window: { addEventListener() {} },
    crypto: webcrypto,
    URL,
    Blob,
    File,
    TextEncoder,
    console,
    setTimeout,
    clearTimeout,
    location: { protocol: 'https:', hostname: 'localhost' },
  };
  sandbox.globalThis = sandbox;
  const ctx = vm.createContext(sandbox);
  const moduleCache = new Map();
  const linker = (specifier) => {
    const file = path.join(jsDir, specifier.replace(/^\.\//, ''));
    if (!moduleCache.has(file)) {
      moduleCache.set(
        file,
        new vm.SourceTextModule(readFileSync(file, 'utf8'), {
          identifier: specifier,
          context: ctx,
        }),
      );
    }
    return moduleCache.get(file);
  };
  const bridge = new vm.SourceTextModule(bridgeSource, {
    identifier: 'bridge',
    context: ctx,
  });
  await bridge.link(linker);
  await bridge.evaluate();
  const api = sandbox.__app;
  api._getStored = () => {
    const raw = store.get('peptide-manager-v1');
    return raw ? JSON.parse(raw) : null;
  };
  return api;
}

const app = await loadApp();

test('dayCount conta os dias de forma inclusiva', async () => {
  assert.equal(app.dayCount('2026-11-01', '2026-11-03'), 3);
  assert.equal(app.dayCount('2026-11-03', '2026-11-03'), 1);
});

test('dayCount devolve zero para intervalo invertido ou datas ausentes', async () => {
  assert.equal(app.dayCount('2026-11-03', '2026-11-01'), 0);
  assert.equal(app.dayCount('', '2026-11-01'), 0);
});

test('elapsedCycle desconta pausas sem contar o dia da retomada', async () => {
  const cycle = {
    status: 'finished',
    start: '2026-11-01',
    end: '2026-11-10',
    pauses: [{ start: '2026-11-05', end: '2026-11-06' }],
  };
  assert.equal(app.dayCount(cycle.start, cycle.end), 10);
  assert.equal(app.elapsedCycle(cycle), 9);
});

test('elapsedCycle não fica negativo', async () => {
  const cycle = {
    status: 'finished',
    start: '2026-11-10',
    end: '2026-11-11',
    pauses: [{ start: '2026-11-01', end: '2026-11-20' }],
  };
  assert.equal(app.elapsedCycle(cycle), 0);
});

test('strictDate só aceita datas ISO reais', async () => {
  assert.equal(app.strictDate('2026-02-28'), true);
  assert.equal(app.strictDate('2026-02-30'), false);
  assert.equal(app.strictDate('2026-2-3'), false);
  assert.equal(app.strictDate('ontem'), false);
});

test('validateBackup aceita a estrutura mínima', async () => {
  assert.equal(app.validateBackup({ applications: [], cycles: [], weights: [] }), true);
});

test('validateBackup recusa estrutura incompleta', async () => {
  assert.throws(() => app.validateBackup({}), /Estrutura do backup inválida/);
  assert.throws(() => app.validateBackup(null), /Estrutura do backup inválida/);
});

test('validateBackup recusa identificadores duplicados', async () => {
  const weight = { id: 'a', date: '2026-11-01', value: 80 };
  assert.throws(
    () => app.validateBackup({ applications: [], cycles: [], weights: [weight, { ...weight }] }),
    /Registro inválido em weights/,
  );
});

test('validateBackup recusa aplicação sem compostos válidos', async () => {
  const base = { applications: [], cycles: [], weights: [] };
  assert.throws(
    () =>
      app.validateBackup({
        ...base,
        applications: [{ id: 'x', date: '2026-11-01', compounds: [] }],
      }),
    /Compostos inválidos/,
  );
  assert.throws(
    () =>
      app.validateBackup({
        ...base,
        applications: [
          { id: 'x', date: '2026-11-01', compounds: [{ name: 'A', dose: 0, unit: 'mg' }] },
        ],
      }),
    /Compostos inválidos/,
  );
});

test('validateBackup recusa peso fora da faixa', async () => {
  assert.throws(
    () =>
      app.validateBackup({
        applications: [],
        cycles: [],
        weights: [{ id: 'w1', date: '2026-11-01', value: 501 }],
      }),
    /Pesagem inválida/,
  );
});

test('validateBackup recusa meta inválida', async () => {
  assert.throws(
    () => app.validateBackup({ applications: [], cycles: [], weights: [], goal: 0 }),
    /Meta inválida/,
  );
});

test('validateBackup recusa lixeira com tipo desconhecido', async () => {
  assert.throws(
    () =>
      app.validateBackup({
        applications: [],
        cycles: [],
        weights: [],
        trash: [{ trashId: 't1', type: 'outro', item: { id: 'x' } }],
      }),
    /Lixeira inválida/,
  );
});

test('csvCell neutraliza fórmulas e escapa aspas', async () => {
  assert.equal(app.csvCell('=1+1').startsWith('"\'='), true);
  assert.equal(app.csvCell('@cmd').startsWith('"\'@'), true);
  assert.equal(app.csvCell('texto "com aspas"'), '"texto ""com aspas"""');
  assert.equal(app.csvCell('-1'), '"-1"');
});

test('validateBackup recusa ciclo com identificador malicioso (XSS)', async () => {
  assert.throws(
    () =>
      app.validateBackup({
        applications: [],
        cycles: [
          {
            id: '<img onerror=alert(1)>',
            name: 'Ciclo Malicioso',
            status: 'active',
            start: '2026-11-01',
          },
        ],
        weights: [],
      }),
    /Ciclo inválido/,
  );
  assert.throws(
    () =>
      app.validateBackup({
        applications: [],
        cycles: [
          {
            id: '\'" onmouseover=alert(1)',
            name: 'Ciclo Malicioso 2',
            status: 'active',
            start: '2026-11-01',
          },
        ],
        weights: [],
      }),
    /Ciclo inválido/,
  );
});

test('validateBackup aceita ciclo com identificador válido (hex / uuid)', async () => {
  assert.equal(
    app.validateBackup({
      applications: [],
      cycles: [
        {
          id: 'c6fa1ff3-7e3e-4e11-a78d-7373796835b5',
          name: 'Ciclo Válido',
          status: 'active',
          start: '2026-11-01',
        },
      ],
      weights: [],
    }),
    true,
  );
});

test('validateBackup recusa aplicação vinculada a cycleId inválido', async () => {
  assert.throws(
    () =>
      app.validateBackup({
        applications: [
          {
            id: 'app1',
            date: '2026-11-01',
            cycleId: '<script>alert(1)</script>',
            compounds: [{ name: 'A', dose: 1, unit: 'mg' }],
          },
        ],
        cycles: [],
        weights: [],
      }),
    /Ciclo inválido em aplicação/,
  );
});

test('validateBackup aceita e valida o catálogo de compostos', async () => {
  assert.equal(
    app.validateBackup({
      applications: [],
      cycles: [],
      weights: [],
      compoundCatalog: ['Semaglutida'],
    }),
    true,
  );
  assert.throws(
    () => app.validateBackup({ applications: [], cycles: [], weights: [], compoundCatalog: [''] }),
    /Catálogo de compostos inválido/,
  );
});

test('validateBackup aceita lembretes e recusa repetição inválida', async () => {
  const base = { applications: [], cycles: [], weights: [] };
  assert.equal(
    app.validateBackup({
      ...base,
      reminders: [
        {
          id: 'r1',
          compoundName: 'Semaglutida',
          date: '2026-11-13',
          repeat: 'weekly',
          active: true,
        },
      ],
    }),
    true,
  );
  assert.throws(
    () =>
      app.validateBackup({
        ...base,
        reminders: [{ id: 'r1', compoundName: 'A', date: '2026-11-13', repeat: 'monthly' }],
      }),
    /Lembrete inválido/,
  );
});

test('aplicação pode ser duplicada para uma nova data sem alterar o original', async () => {
  const testApp = await loadApp();
  testApp.db.applications = [
    {
      id: 'app-1',
      date: '2026-11-01',
      time: '08:00',
      site: 'Abdômen',
      cycleId: null,
      notes: 'Registro recorrente',
      compounds: [{ name: 'Semaglutida', dose: 1, unit: 'mg' }],
    },
  ];
  testApp.copyApp('app-1');
  const form = testApp.appFormHTML();
  const rendered = testApp.applications();
  assert.equal(testApp.db.applications.length, 1);
  assert.equal(form.includes('Nova (cópia)'), true);
  assert.equal(form.includes('value="Semaglutida"'), true);
  assert.equal(rendered.includes('data-action="copy-app"'), true);
  assert.equal(rendered.includes('<form'), false);
});

test('index.html não contém handlers onclick inline', async () => {
  assert.equal(/\sonclick=/i.test(html), false);
});

test('menu não exibe a seção Dados', async () => {
  assert.equal(/data-id="dados"/i.test(html), false);
});

test('menu é renderizado em MAIÚSCULAS e sem ícones', async () => {
  const rendered = (await loadApp()).navHTML();
  for (const label of ['INÍCIO', 'APLICAÇÕES', 'CICLOS', 'RELATÓRIOS', 'AJUSTES']) {
    assert.equal(rendered.includes(`>${label}<`), true, label);
  }
  assert.equal(/[⌂♢◷▤⚙]/.test(rendered), false);
});

test('manifest tem ícone maskable próprio e atalhos válidos', async () => {
  const manifest = JSON.parse(
    readFileSync(fileURLToPath(new URL('../manifest.webmanifest', import.meta.url)), 'utf8'),
  );
  assert.equal(
    manifest.icons.some((i) => i.purpose === 'maskable'),
    true,
  );
  for (const s of manifest.shortcuts) {
    assert.match(s.url, /^\.\/\?tab=(inicio|aplicacoes|ciclos|relatorios|configuracoes)$/);
  }
});

test('menu não exibe uma página separada de calendário', async () => {
  assert.equal(/data-id="calendario"/i.test(html), false);
});

test('calendário de aplicações renderiza a grade reutilizável', async () => {
  const testApp = await loadApp();
  const rendered = testApp.calendarPage();
  assert.equal(rendered.includes('Calendário de aplicações'), true);
  assert.equal(rendered.includes('calendar-grid'), true);
});

test('renderização de ciclos utiliza data-action e data-id sem onclick inline', async () => {
  const testApp = await loadApp();
  testApp.db.cycles = [
    {
      id: 'abc-123',
      name: 'Ciclo Teste <script>',
      start: '2026-11-01',
      status: 'active',
      notes: 'Nota <teste>',
      pauses: [],
    },
  ];
  const rendered = testApp.cycles();
  assert.equal(rendered.includes('onclick='), false);
  assert.equal(rendered.includes('data-action="edit-cycle"'), true);
  assert.equal(rendered.includes('data-id="abc-123"'), true);
  assert.equal(rendered.includes('data-action="delete-cycle"'), true);
  assert.equal(rendered.includes('Ciclo Teste &lt;script&gt;'), true);
  assert.equal(rendered.includes('<script>'), false);
});

test('a página de ciclos não exibe o formulário até solicitar um novo ciclo', async () => {
  const testApp = await loadApp();
  const rendered = testApp.cycles();
  assert.match(rendered, /data-action="new-cycle"/);
  assert.doesNotMatch(rendered, /data-form="cycle"/);
  const form = testApp.cycleFormHTML({
    id: 'abc-123',
    name: 'Ciclo <teste>',
    notes: 'Nota <teste>',
  });
  assert.match(form, /data-cycle-id="abc-123"/);
  assert.match(form, /Ciclo &lt;teste&gt;/);
  assert.doesNotMatch(form, /<teste>/);
});

test('handleAction gerencia eventos via delegação de data-action e data-id', async () => {
  const testApp = await loadApp();
  testApp.db.cycles = [
    {
      id: 'cafe01',
      name: 'Ciclo Ativo',
      start: '2026-11-01',
      status: 'active',
      notes: '',
      pauses: [],
    },
  ];
  const pauseBtn = {
    getAttribute(attr) {
      if (attr === 'data-action') return 'pause-cycle';
      if (attr === 'data-id') return 'cafe01';
      return null;
    },
    closest(selector) {
      if (selector === 'button[data-action]') return this;
      return null;
    },
  };
  testApp.handleAction({ target: pauseBtn });
  assert.equal(testApp.db.cycles[0].status, 'paused');

  const resumeBtn = {
    getAttribute(attr) {
      if (attr === 'data-action') return 'resume-cycle';
      if (attr === 'data-id') return 'cafe01';
      return null;
    },
    closest(selector) {
      if (selector === 'button[data-action]') return this;
      return null;
    },
  };
  testApp.handleAction({ target: resumeBtn });
  assert.equal(testApp.db.cycles[0].status, 'active');

  const evilBtn = {
    getAttribute(attr) {
      if (attr === 'data-action') return 'pause-cycle';
      if (attr === 'data-id') return '<script>alert(1)</script>';
      return null;
    },
    closest(selector) {
      if (selector === 'button[data-action]') return this;
      return null;
    },
  };
  testApp.handleAction({ target: evilBtn });
  assert.equal(testApp.db.cycles[0].status, 'active');
});

test('uniqueCompoundNames remove duplicados e trata maiúsculas/minúsculas como iguais', async () => {
  const names = ['Semaglutida', ' semaglutida ', 'Semaglutida', 'Liraglutida', 'liraglutida'];
  assert.deepStrictEqual(Array.from(app.uniqueCompoundNames(names)), [
    'Semaglutida',
    'Liraglutida',
  ]);
});

test('uniqueCompoundNames ignora espaços extras e mantém a primeira ocorrência', async () => {
  assert.deepStrictEqual(Array.from(app.uniqueCompoundNames(['A', ' a ', 'A'])), ['A']);
  assert.deepStrictEqual(Array.from(app.uniqueCompoundNames([' X ', 'x', 'Y '])), ['X', 'Y']);
});

test('reminderMatchesDate considera daily e weekly', async () => {
  const weekly = { active: true, date: '2026-11-01', repeat: 'weekly' };
  assert.equal(app.reminderMatchesDate(weekly, '2026-11-01'), true);
  assert.equal(app.reminderMatchesDate(weekly, '2026-11-08'), true);
  assert.equal(app.reminderMatchesDate(weekly, '2026-11-02'), false);

  const daily = { active: true, date: '2026-11-05', repeat: 'daily' };
  assert.equal(app.reminderMatchesDate(daily, '2026-11-07'), true);
  assert.equal(app.reminderMatchesDate(daily, '2026-11-04'), false);
});

test('compoundHistory ordena por data decrescente e filtra pelo composto', async () => {
  app.db.applications = [
    { date: '2026-11-02', compounds: [{ name: 'Semaglutida', dose: 1, unit: 'mg' }] },
    { date: '2026-11-05', compounds: [{ name: 'Semaglutida', dose: 1.5, unit: 'mg' }] },
    { date: '2026-11-03', compounds: [{ name: 'Liraglutida', dose: 0.5, unit: 'mg' }] },
  ];
  const history = app.compoundHistory('semaglutida');
  assert.equal(history.length, 2);
  assert.equal(history[0].date, '2026-11-05');
  assert.equal(history[1].date, '2026-11-02');
});

test('lastCompoundEntry retorna a última entrada de um composto', async () => {
  app.db.applications = [
    { date: '2026-11-01', compounds: [{ name: 'Semaglutida', dose: 1, unit: 'mg' }] },
    { date: '2026-11-03', compounds: [{ name: 'Semaglutida', dose: 1.5, unit: 'mg' }] },
  ];
  assert.equal(app.lastCompoundEntry('Semaglutida').dose, 1.5);
});

test('calendário seleciona hoje na abertura e ao voltar ao Início', async () => {
  const previousDate = '2000-01-15';
  const app = await loadApp(null, {
    calendar: { view: 'month', focus: '2000-01', selected: previousDate },
  });
  const currentDate = app.today();
  const selectedDate = () =>
    app
      .calendarPage()
      .match(/class="calendar-day selected[^"]*" data-action="cal-select" data-id="([^"]+)"/)?.[1];

  assert.equal(selectedDate(), currentDate);
  assert.match(app.calendarPage(), /class="primary" data-action="cal-view" data-id="month"/);
  app.calSelect(previousDate);
  assert.equal(selectedDate(), previousDate);
  app.setTab('ciclos', false);
  app.setTab('inicio', false);
  assert.equal(selectedDate(), currentDate);
});

test('homeCalendar mostra os compostos de cada dia e gera acesso rápido por data', async () => {
  const month = app.today().slice(0, 7);
  const firstDay = month + '-01';
  const secondDay = month + '-02';
  app.db.applications = [
    {
      date: firstDay,
      time: '08:00',
      site: 'Abdômen',
      compounds: [{ name: 'Semaglutida', dose: 1, unit: 'mg' }],
    },
    {
      date: firstDay,
      time: '09:00',
      site: 'Coxa',
      compounds: [{ name: 'Liraglutida', dose: 0.5, unit: 'mg' }],
    },
    {
      date: secondDay,
      time: '08:30',
      site: 'Braço',
      compounds: [{ name: 'Semaglutida', dose: 1, unit: 'mg' }],
    },
  ];
  const html = app.homeCalendar();
  assert.match(html, /data-action="quick-register-date"/);
  const firstCell = html.split('data-id="' + firstDay + '"')[1]?.split('</button>')[0];
  const secondCell = html.split('data-id="' + secondDay + '"')[1]?.split('</button>')[0];
  assert.match(firstCell, /Semaglutida/);
  assert.match(firstCell, /Liraglutida/);
  assert.match(secondCell, /Semaglutida/);
});

test('compoundsOnDate lista os compostos aplicados no dia sem duplicar nomes', async () => {
  const testApp = await loadApp();
  testApp.db.applications = [
    { date: '2026-11-14', compounds: [{ name: 'Semaglutida' }, { name: 'semaglutida' }] },
    { date: '2026-11-14', compounds: [{ name: 'BPC-157' }] },
  ];
  assert.deepEqual(Array.from(testApp.compoundsOnDate('2026-11-14')), ['Semaglutida', 'BPC-157']);
});

test('relatórios não exibem recursos de peso', async () => {
  const testApp = await loadApp();
  const rendered = testApp.reports();
  assert.equal(rendered.includes('Pesagens'), false);
  assert.equal(rendered.includes('Evolução de peso'), false);
  assert.equal(rendered.includes('CSV peso'), false);
});

// A sincronização usa uma marca local para saber se há alteração ainda não enviada.
test('salvar marca alteração pendente e o envio concluído limpa a marca', async () => {
  const testApp = await loadApp();
  testApp.updateSupabaseClient({});
  testApp.updateSupabaseUser({ id: 'u1' });
  assert.equal(testApp.hasPendingPush(), false);
  testApp.scheduleCloudSync();
  assert.equal(testApp.hasPendingPush(), true);
  testApp.clearPendingPush();
  assert.equal(testApp.hasPendingPush(), false);
});

test('syncWithCloud envia a alteração pendente e depois se alinha com a nuvem', async () => {
  const testApp = await loadApp();
  testApp.calls = [];
  testApp.updateSupabaseClient({});
  testApp.updateSupabaseUser({ id: 'u1' });
  testApp.cloudHooks.pushToCloud = async () => {
    testApp.calls.push('push');
    return true;
  };
  testApp.cloudHooks.pullFromCloud = async (opts) => {
    testApp.calls.push('pull:' + JSON.stringify(opts || {}));
  };
  testApp.markPendingPush();
  await testApp.syncWithCloud();
  assert.deepEqual(Array.from(testApp.calls), ['push', 'pull:{"replaceLocal":true}']);
});

test('syncWithCloud baixa a nuvem quando não há nada pendente', async () => {
  const testApp = await loadApp();
  testApp.calls = [];
  testApp.updateSupabaseClient({});
  testApp.updateSupabaseUser({ id: 'u1' });
  testApp.cloudHooks.pushToCloud = async () => {
    testApp.calls.push('push');
    return true;
  };
  testApp.cloudHooks.pullFromCloud = async (opts) => {
    testApp.calls.push('pull:' + JSON.stringify(opts || {}));
  };
  testApp.clearPendingPush();
  await testApp.syncWithCloud();
  assert.deepEqual(Array.from(testApp.calls), ['pull:{"replaceLocal":true}']);
});

test('syncWithCloud não faz nada sem conta conectada', async () => {
  const testApp = await loadApp();
  testApp.calls = [];
  testApp.cloudHooks.pushToCloud = async () => {
    testApp.calls.push('push');
    return true;
  };
  testApp.cloudHooks.pullFromCloud = async () => {
    testApp.calls.push('pull');
  };
  await testApp.syncWithCloud();
  assert.deepEqual(Array.from(testApp.calls), []);
});

test('runMigrations preenche updatedAt, deleted e schemaVersion', async () => {
  const result = app.runMigrations({
    applications: [
      { id: 'a1', date: '2026-11-01', compounds: [{ name: 'A', dose: 1, unit: 'mg' }] },
    ],
    cycles: [],
    weights: [],
  });
  assert.equal(result.schemaVersion, 3);
  assert.equal(Array.isArray(result.deleted), true);
  assert.equal(typeof result.applications[0].updatedAt, 'string');
});

test('runMigrations preserva schemaVersion já atual', async () => {
  const result = app.runMigrations({
    applications: [],
    cycles: [],
    weights: [],
    schemaVersion: 3,
    deleted: [],
  });
  assert.equal(result.schemaVersion, 3);
});

test('validateBackup recusa backup de versão futura', async () => {
  assert.throws(
    () =>
      app.validateBackup({
        applications: [],
        cycles: [],
        weights: [],
        schemaVersion: 99,
      }),
    /versão mais nova/,
  );
});

test('mergeDb mantém o registro com updatedAt mais recente', async () => {
  const local = {
    applications: [
      {
        id: 'a1',
        date: '2026-11-01',
        updatedAt: '2026-11-01T10:00:00Z',
        compounds: [{ name: 'A', dose: 1, unit: 'mg' }],
      },
    ],
    cycles: [],
    weights: [],
  };
  const cloud = {
    applications: [
      {
        id: 'a1',
        date: '2026-11-01',
        updatedAt: '2026-11-02T10:00:00Z',
        compounds: [{ name: 'B', dose: 1, unit: 'mg' }],
      },
    ],
    cycles: [],
    weights: [],
  };
  const merged = app.mergeDb(local, cloud);
  assert.equal(merged.applications.length, 1);
  assert.equal(merged.applications[0].compounds[0].name, 'B');
});

test('mergeDb remove registro com tombstone mais recente', async () => {
  const local = {
    applications: [
      {
        id: 'a1',
        date: '2026-11-01',
        updatedAt: '2026-11-01T10:00:00Z',
        compounds: [{ name: 'A', dose: 1, unit: 'mg' }],
      },
    ],
    cycles: [],
    weights: [],
    deleted: [{ type: 'applications', id: 'a1', deletedAt: '2026-11-02T10:00:00Z' }],
  };
  const merged = app.mergeDb(local, { applications: [], cycles: [], weights: [] });
  assert.equal(merged.applications.length, 0);
});

test('mergeDb não devolve à lixeira um registro restaurado', () => {
  const item = {
    id: 'a1',
    date: '2026-11-01',
    updatedAt: '2026-11-01T10:00:00.000Z',
    compounds: [{ name: 'A', dose: 1, unit: 'mg' }],
  };
  const deletedAt = '2026-11-02T10:00:00.000Z';
  const restored = { ...item, updatedAt: '2026-11-02T10:00:00.001Z' };
  const merged = app.mergeDb(
    { applications: [restored] },
    {
      applications: [],
      deleted: [{ type: 'applications', id: item.id, deletedAt }],
      trash: [{ trashId: 't1', type: 'applications', item, deletedAt }],
    },
  );
  assert.equal(merged.applications[0].id, item.id);
  assert.equal(merged.trash.length, 0);
});

test('backup inclui modelos, planejamento e registros antigos do diário com integridade', async () => {
  const entries = [
    {
      id: 't1',
      kind: 'template',
      title: 'Modelo fictício',
      time: '',
      notes: '',
      compounds: [{ name: 'A', dose: 1, unit: 'mg' }],
    },
    {
      id: 'p1',
      kind: 'plan',
      title: 'Compromisso fictício',
      date: '2026-11-22',
      templateId: 't1',
      status: 'planned',
    },
    { id: 'd1', kind: 'diary', date: '2026-11-22', notes: 'Anotação fictícia' },
  ].map((entry) => ({ ...entry, updatedAt: '2026-11-22T15:00:00.000Z' }));
  const instance = await loadApp({ ...app.blank(), personalEntries: entries });
  const { blob } = await instance.makeBackupFile();
  const payload = JSON.parse(await blob.text());
  assert.deepEqual(payload.data.personalEntries, entries);
  assert.equal(await instance.sha256Text(JSON.stringify(payload.data)), payload.integrity.dataHash);
  assert.doesNotThrow(() => instance.validateBackup(payload.data));
  assert.throws(() =>
    instance.validateBackup({ ...payload.data, personalEntries: [entries[0], entries[0]] }),
  );
});

test('sincronização de itens pessoais preserva edição e exclusão', () => {
  const initial = {
    id: 'd1',
    kind: 'diary',
    date: '2026-11-22',
    notes: 'Antiga',
    updatedAt: '2026-11-22T15:00:00.000Z',
  };
  const newer = { ...initial, notes: 'Nova', updatedAt: '2026-11-22T16:00:00.000Z' };
  const deleted = { type: 'personalEntries', id: 'd1', deletedAt: '2026-11-22T17:00:00.000Z' };
  assert.equal(
    app.mergeDb({ personalEntries: [initial] }, { personalEntries: [newer] }).personalEntries[0]
      .notes,
    'Nova',
  );
  assert.equal(
    app.mergeDb({ personalEntries: [newer] }, { deleted: [deleted] }).personalEntries.length,
    0,
  );
});

test('sincronização não reabre planejamento que já possui aplicação registrada', () => {
  const plan = {
    id: 'p1',
    kind: 'plan',
    title: 'Compromisso fictício',
    date: '2026-11-22',
    status: 'recorded',
    updatedAt: '2026-11-22T15:00:00.000Z',
  };
  const application = {
    id: 'p1',
    date: plan.date,
    updatedAt: plan.updatedAt,
    compounds: [{ name: 'A', dose: 1, unit: 'mg' }],
  };
  const stale = {
    ...plan,
    status: 'planned',
    date: '2026-11-23',
    updatedAt: '2026-11-22T16:00:00.000Z',
  };
  const merged = app.mergeDb(
    { applications: [application], personalEntries: [plan] },
    { personalEntries: [stale] },
  );
  assert.equal(merged.applications.length, 1);
  assert.equal(merged.personalEntries[0].status, 'recorded');
});

function mockCloud(initial, { conflict = false, duringWrite = () => {} } = {}) {
  let remote = structuredClone(initial);
  return {
    get remote() {
      return remote;
    },
    from(table) {
      assert.equal(table, 'user_data');
      let payload;
      let revision;
      const builder = {
        eq(field, value) {
          if (field === 'updated_at') revision = value;
          return this;
        },
        is(field, value) {
          if (field === 'updated_at') revision = value;
          return this;
        },
        update(next) {
          payload = structuredClone(next);
          return this;
        },
        select() {
          if (!payload) return this;
          duringWrite();
          if (conflict || revision !== remote.updated_at)
            return Promise.resolve({ data: [], error: null });
          remote = payload;
          return Promise.resolve({ data: [{ user_id: remote.user_id }], error: null });
        },
        async maybeSingle() {
          return { data: structuredClone(remote), error: null };
        },
        async insert(next) {
          remote = structuredClone(next);
          return { error: null };
        },
      };
      return builder;
    },
  };
}

const note = (id, notes) => ({
  id,
  kind: 'diary',
  date: '2026-11-22',
  notes,
  updatedAt: '2026-11-22T15:00:00.000Z',
});

test('envio mescla registros pessoais remotos sem apagar os registros locais', async () => {
  const local = { ...app.blank(), personalEntries: [note('a', 'Local')] };
  const testApp = await loadApp(local);
  const client = mockCloud({
    data: { ...app.blank(), personalEntries: [note('b', 'Remoto')] },
    updated_at: '2026-11-22T16:00:00.000Z',
  });
  testApp.updateSupabaseClient(client);
  testApp.updateSupabaseUser({ id: 'u1' });
  testApp.markPendingPush();
  assert.equal(await testApp.pushToCloud(), true);
  assert.equal(client.remote.data.personalEntries.length, 2);
  assert.equal(testApp._getStored().personalEntries.length, 2);
  assert.equal(testApp.hasPendingPush(), false);
});

test('envio concorrente rejeita sobrescrita e mantém alteração pendente', async () => {
  const local = { ...app.blank(), personalEntries: [note('a', 'Local')] };
  const testApp = await loadApp(local);
  const client = mockCloud(
    {
      data: { ...app.blank(), personalEntries: [note('b', 'Remoto')] },
      updated_at: '2026-11-22T16:00:00.000Z',
    },
    { conflict: true },
  );
  testApp.updateSupabaseClient(client);
  testApp.updateSupabaseUser({ id: 'u1' });
  testApp.markPendingPush();
  assert.equal(await testApp.pushToCloud(), false);
  assert.equal(testApp.hasPendingPush(), true);
  assert.equal(client.remote.data.personalEntries.length, 1);
  assert.equal(testApp._getStored().personalEntries[0].id, 'a');
});

test('edição local durante envio não é substituída nem perde marca pendente', async () => {
  const local = { ...app.blank(), personalEntries: [note('a', 'Local')] };
  const testApp = await loadApp(local);
  const edited = { ...local, personalEntries: [note('a', 'Editada durante envio')] };
  const client = mockCloud(
    { data: app.blank(), updated_at: '2026-11-22T16:00:00.000Z' },
    { duringWrite: () => testApp.updateDb(edited) },
  );
  testApp.updateSupabaseClient(client);
  testApp.updateSupabaseUser({ id: 'u1' });
  testApp.markPendingPush();
  assert.equal(await testApp.pushToCloud(), false);
  assert.equal(testApp.hasPendingPush(), true);
  assert.equal(testApp.db.personalEntries[0].notes, 'Editada durante envio');
});

test('dois aparelhos recuperam alterações offline sem restaurar registro excluído', async () => {
  const original = note('original', 'Registro antigo');
  const deleted = {
    type: 'personalEntries',
    id: original.id,
    deletedAt: '2026-11-22T17:00:00.000Z',
  };
  const base = { ...app.blank(), personalEntries: [original] };
  const localA = {
    ...base,
    personalEntries: [note('a', 'Incluído no aparelho A')],
    deleted: [deleted],
  };
  const localB = { ...base, personalEntries: [original, note('b', 'Incluído no aparelho B')] };
  const a = await loadApp(localA);
  const b = await loadApp(localB);
  const cloud = mockCloud({ user_id: 'fake', data: base, updated_at: '2026-11-22T16:00:00.000Z' });
  let online = false;
  const clientA = {
    from(table) {
      if (!online) {
        throw Error('Sem conexão (simulada)');
      }
      return cloud.from(table);
    },
  };

  for (const [device, client] of [
    [a, clientA],
    [b, cloud],
  ]) {
    device.updateSupabaseClient(client);
    device.updateSupabaseUser({ id: 'fake' });
    device.markPendingPush();
  }

  assert.equal(await a.pushToCloud(), false);
  assert.ok(a.hasPendingPush());
  assert.deepEqual(a._getStored(), JSON.parse(JSON.stringify(localA)));

  online = true;
  const attempts = await Promise.all([a.pushToCloud(), b.pushToCloud()]);
  assert.equal(attempts.filter(Boolean).length, 1);
  const pending = attempts[0] ? b : a;
  assert.ok(pending.hasPendingPush());

  await pending.syncWithCloud();
  await (attempts[0] ? a : b).syncWithCloud();
  for (const db of [a._getStored(), b._getStored(), cloud.remote.data]) {
    assert.deepEqual(Array.from(db.personalEntries, ({ id }) => id).sort(), ['a', 'b']);
    assert.ok(db.deleted.some(({ id }) => id === original.id));
  }
  assert.equal(a.hasPendingPush(), false);
  assert.equal(b.hasPendingPush(), false);
});
