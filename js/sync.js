import { preservePreviousVersion, validateBackup } from './backup.js';
import {
  KEY,
  SUPABASE_KEY,
  SUPABASE_URL,
  blank,
  db,
  loadError,
  supabaseClient,
  supabaseLastSync,
  supabaseSyncError,
  supabaseSyncStatus,
  supabaseUser,
  syncTimer,
  tab,
  updateDb,
  updateSupabaseClient,
  updateSupabaseLastSync,
  updateSupabaseSyncError,
  updateSupabaseSyncStatus,
  updateSupabaseUser,
  updateSyncTimer,
} from './state.js';
import { button, confirmDialog, promptDialog, render, showToast } from './ui.js';
import { esc, uniqueCompoundNames } from './util.js';

export function getSupabaseConfig() {
  const url =
    (typeof localStorage !== 'undefined' && localStorage.getItem('peptide-supabase-url')) ||
    SUPABASE_URL;
  const key =
    (typeof localStorage !== 'undefined' && localStorage.getItem('peptide-supabase-key')) ||
    SUPABASE_KEY;
  return { url, key };
}

let recoveryPending = false;

export function initSupabase() {
  const { url, key } = getSupabaseConfig();
  if (!url || !key) {
    updateSupabaseClient(null);
    return null;
  }
  const createFn =
    (typeof window !== 'undefined' && window.supabase && window.supabase.createClient) ||
    (typeof supabase !== 'undefined' && supabase.createClient);
  if (!createFn) {
    return null;
  }
  try {
    if (!supabaseClient) {
      updateSupabaseClient(
        createFn(url, key, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
          },
        }),
      );
      supabaseClient.auth
        .getSession()
        .then(({ data }) => {
          if (data?.session?.user) {
            updateSupabaseUser(data.session.user);
            updateSupabaseSyncStatus('Conectado');
            if (!recoveryPending) {
              syncWithCloud();
            }
          }
        })
        .catch(() => {});
      supabaseClient.auth.onAuthStateChange((event, session) => {
        updateSupabaseUser(session?.user || null);
        if (session?.user && event === 'PASSWORD_RECOVERY') {
          recoveryPending = true;
          setTimeout(showPasswordRecovery, 0);
        }
        if (session?.user && event === 'SIGNED_IN' && !recoveryPending) {
          pullFromCloud({ replaceLocal: true });
        }
        if (tab === 'configuracoes') {
          render();
        }
      });
    }
    return supabaseClient;
  } catch (err) {
    console.error('Falha ao inicializar Supabase:', err);
    return null;
  }
}

export const PENDING_KEY = 'peptide-supabase-pending';

export const cloudHooks = {};

export function markPendingPush() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PENDING_KEY, '1');
    }
  } catch {
    /* armazenamento indisponível */
  }
}

export function clearPendingPush() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(PENDING_KEY);
    }
  } catch {
    /* armazenamento indisponível */
  }
}

export function hasPendingPush() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(PENDING_KEY) === '1';
  } catch {
    return false;
  }
}

export function mergeDb(local, cloud) {
  local = local || blank();
  cloud = cloud || blank();
  const result = { ...blank(), ...local };
  const deletedMap = new Map();
  for (const t of [...(local.deleted || []), ...(cloud.deleted || [])]) {
    const key = t.type + ':' + t.id;
    const existing = deletedMap.get(key);
    if (!existing || (t.deletedAt || '') > (existing.deletedAt || '')) {
      deletedMap.set(key, t);
    }
  }
  result.deleted = Array.from(deletedMap.values());
  if (result.deleted.length > 5000) {
    result.deleted = result.deleted.slice(result.deleted.length - 5000);
  }
  const tombstoneTime = (type, id) => {
    const t = result.deleted.find((x) => x.type === type && x.id === id);
    return t ? t.deletedAt || '' : '';
  };
  const isDeleted = (type, id, updatedAt) => {
    const t = tombstoneTime(type, id);
    if (!t) {
      return false;
    }
    return t > (updatedAt || '');
  };

  const types = ['applications', 'cycles', 'weights', 'personalEntries'];
  for (const type of types) {
    const localArr = Array.isArray(local[type]) ? local[type] : [];
    const cloudArr = Array.isArray(cloud[type]) ? cloud[type] : [];
    const byId = new Map();
    for (const r of [...localArr, ...cloudArr]) {
      const id = r.id;
      const existing = byId.get(id);
      const rTime = r.updatedAt || '';
      if (!existing) {
        byId.set(id, r);
      } else {
        const eTime = existing.updatedAt || '';
        if (rTime > eTime) {
          byId.set(id, r);
        }
      }
    }
    const merged = [];
    for (const [id, r] of byId) {
      if (isDeleted(type, id, r.updatedAt)) {
        continue;
      }
      merged.push(r);
    }
    result[type] = merged;
  }

  // A conversão usa o mesmo ID no planejamento e na aplicação. Uma edição
  // concorrente do planejamento não pode reabrir um registro já realizado.
  const recordedIds = new Set(result.applications.map((entry) => entry.id));
  result.personalEntries = result.personalEntries.map((entry) =>
    entry.kind === 'plan' && recordedIds.has(entry.id) && entry.status !== 'recorded'
      ? { ...entry, status: 'recorded' }
      : entry,
  );

  const trashMap = new Map();
  for (const t of [...(local.trash || []), ...(cloud.trash || [])]) {
    if (!trashMap.has(t.trashId)) {
      trashMap.set(t.trashId, t);
    }
  }
  result.trash = Array.from(trashMap.values()).filter(
    (entry) =>
      !result[entry.type]?.some(
        (record) => record.id === entry.item.id && (record.updatedAt || '') > entry.deletedAt,
      ),
  );

  result.compoundCatalog = uniqueCompoundNames([
    ...(local.compoundCatalog || []),
    ...(cloud.compoundCatalog || []),
  ]);

  const remMap = new Map();
  for (const r of [...(local.reminders || []), ...(cloud.reminders || [])]) {
    if (!remMap.has(r.id)) {
      remMap.set(r.id, r);
    }
  }
  result.reminders = Array.from(remMap.values());

  if (local.goal !== null && local.goal !== undefined) {
    result.goal = local.goal;
  } else if (cloud.goal !== null && cloud.goal !== undefined) {
    result.goal = cloud.goal;
  } else {
    result.goal = null;
  }

  return result;
}

export function scheduleCloudSync() {
  if (loadError) {
    return;
  }
  if (!supabaseClient || !supabaseUser) {
    return;
  }
  markPendingPush();
  if (syncTimer) {
    clearTimeout(syncTimer);
  }
  updateSyncTimer(setTimeout(pushToCloud, 800));
}

export async function syncWithCloud() {
  if (loadError || recoveryPending) {
    return;
  }
  if (!supabaseClient || !supabaseUser) {
    return;
  }
  if (hasPendingPush()) {
    const ok = await (cloudHooks.pushToCloud || pushToCloud)();
    if (!ok) {
      updateSupabaseSyncStatus('Alterações pendentes');
      updateSupabaseSyncError(
        'Há alterações locais ainda não enviadas. Elas foram mantidas neste aparelho.',
      );
      if (tab === 'configuracoes') {
        render();
      }
      return;
    }
  }
  await (cloudHooks.pullFromCloud || pullFromCloud)({ replaceLocal: true });
}

export function setupCloudResumeSync() {
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        syncWithCloud();
      }
    });
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => syncWithCloud());
  }
}

export async function pushToCloud() {
  if (loadError) {
    return false;
  }
  if (!supabaseClient || !supabaseUser) {
    return false;
  }
  try {
    updateSupabaseSyncStatus('Sincronizando...');
    updateSupabaseSyncError('');
    if (tab === 'configuracoes') {
      render();
    }
    const client = supabaseClient;
    const userId = supabaseUser.id;
    const localRaw = JSON.stringify(db);
    const localSnapshot = JSON.parse(localRaw);
    // Leia e mescle antes de gravar; uma alteração concorrente não deve ser sobrescrita.
    const { data: previous, error: readError } = await client
      .from('user_data')
      .select('data, updated_at')
      .eq('user_id', userId)
      .maybeSingle();
    if (readError) {
      throw readError;
    }
    if (previous && !previous.data) {
      throw Error('Registro remoto inválido.');
    }
    if (previous) {
      validateBackup(previous.data);
    }
    const data = previous ? mergeDb(localSnapshot, previous.data) : localSnapshot;
    validateBackup(data);
    if (supabaseUser?.id !== userId || supabaseClient !== client) {
      return false;
    }
    const nextAt = new Date(
      Math.max(Date.now(), (Date.parse(previous?.updated_at) || 0) + 1),
    ).toISOString();
    const payload = { user_id: userId, data, updated_at: nextAt };
    let error;
    if (previous) {
      let request = client.from('user_data').update(payload).eq('user_id', userId);
      request =
        previous.updated_at === null || previous.updated_at === undefined
          ? request.is('updated_at', null)
          : request.eq('updated_at', previous.updated_at);
      const result = await request.select('user_id');
      error = result.error;
      if (!error && result.data?.length !== 1) {
        markPendingPush();
        updateSupabaseSyncStatus('Alterações pendentes');
        updateSupabaseSyncError('Outro dispositivo salvou primeiro. Tente sincronizar novamente.');
        return false;
      }
    } else {
      ({ error } = await client.from('user_data').insert(payload));
    }
    if (error) {
      updateSupabaseSyncStatus('Erro ao sincronizar');
      updateSupabaseSyncError(
        error.code === '42P01' || error.code === 'PGRST205'
          ? 'A tabela user_data ainda não existe neste projeto Supabase.'
          : error.message,
      );
      console.warn('Erro ao salvar no Supabase:', error.message);
      return false;
    } else {
      if (supabaseUser?.id !== userId || supabaseClient !== client) {
        return false;
      }
      if (JSON.stringify(db) !== localRaw) {
        markPendingPush();
        updateSupabaseSyncStatus('Alterações pendentes');
        return false;
      }
      const nextRaw = JSON.stringify(data);
      preservePreviousVersion(nextRaw);
      localStorage.setItem(KEY, nextRaw);
      updateDb(data);
      updateSupabaseSyncStatus('Sincronizado');
      markCloudSynced();
      clearPendingPush();
      return true;
    }
  } catch {
    updateSupabaseSyncStatus('Offline');
    return false;
  } finally {
    if (tab === 'configuracoes') {
      render();
    }
  }
}

export function markCloudSynced() {
  updateSupabaseLastSync(
    new Date().toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  );
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('peptide-supabase-last-sync', supabaseLastSync);
  }
}

export function localRecordCount() {
  return ['applications', 'cycles', 'weights', 'personalEntries', 'reminders'].reduce(
    (sum, key) => sum + (db[key]?.length || 0),
    0,
  );
}

export async function pullFromCloud({ replaceLocal = false } = {}) {
  if (loadError) {
    return;
  }
  if (!supabaseClient || !supabaseUser) {
    return;
  }
  try {
    const client = supabaseClient;
    const userId = supabaseUser.id;
    updateSupabaseSyncStatus('Carregando dados...');
    updateSupabaseSyncError('');
    if (tab === 'configuracoes') {
      render();
    }
    const { data, error } = await client
      .from('user_data')
      .select('data, updated_at')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      updateSupabaseSyncStatus('Erro ao carregar');
      updateSupabaseSyncError(
        error.code === '42P01' || error.code === 'PGRST205'
          ? 'A tabela user_data ainda não existe neste projeto Supabase.'
          : error.message,
      );
      console.warn('Erro ao ler do Supabase:', error.message);
      return;
    }

    if (supabaseClient !== client || supabaseUser?.id !== userId) {
      return;
    }
    const cloudDb = data?.data;
    if (cloudDb && typeof cloudDb === 'object' && Array.isArray(cloudDb.applications)) {
      // Valida os dados da nuvem antes de aplicar.
      let valid = false;
      try {
        validateBackup({ ...blank(), ...cloudDb });
        valid = true;
      } catch {
        valid = false;
      }
      if (!valid) {
        updateSupabaseSyncStatus('Erro ao carregar');
        updateSupabaseSyncError('Os dados da nuvem não passaram na verificação.');
        if (tab === 'configuracoes') {
          render();
        }
        return;
      }
      // Baixa da nuvem quando este aparelho ainda não tem registros ou quando o
      // chamador pede a substituição (entrar na conta, voltar ao app, sincronizar agora).
      if (replaceLocal || localRecordCount() === 0) {
        try {
          const prior = localStorage.getItem(KEY);
          if (prior !== null) {
            localStorage.setItem(KEY + '-pre-cloud-pull', prior);
          }
        } catch {
          /* ignora */
        }
        const merged = mergeDb(db, cloudDb);
        // valida resultado
        try {
          validateBackup(merged);
        } catch {
          updateSupabaseSyncStatus('Erro ao carregar');
          updateSupabaseSyncError('Os dados da nuvem não passaram na verificação.');
          if (tab === 'configuracoes') {
            render();
          }
          return;
        }
        const nextRaw = JSON.stringify(merged);
        preservePreviousVersion(nextRaw);
        localStorage.setItem(KEY, nextRaw);
        updateDb(merged);
        // envia resultado mesclado se diferir da nuvem
        try {
          if (JSON.stringify(merged) !== JSON.stringify(cloudDb)) {
            markPendingPush();
            if (!(await pushToCloud())) {
              return;
            }
          } else {
            clearPendingPush();
          }
        } catch {
          /* ignora */
        }
        render();
      }
    } else if (localRecordCount() > 0) {
      await pushToCloud();
      return;
    }
    updateSupabaseSyncStatus('Sincronizado');
    markCloudSynced();
  } catch {
    updateSupabaseSyncStatus('Offline');
  }
  if (tab === 'configuracoes') {
    render();
  }
}

export async function handleSupabaseAuth(mode, email, password) {
  if (!supabaseClient) {
    initSupabase();
  }
  if (!supabaseClient) {
    showToast(
      'Não foi possível iniciar a conexão com a nuvem. Verifique a internet e tente de novo.',
    );
    return;
  }
  if (!email || !password) {
    showToast('Preencha e-mail e senha.');
    return;
  }
  if (password.length < 6) {
    showToast('A senha precisa ter pelo menos 6 caracteres.');
    return;
  }
  try {
    updateSupabaseSyncStatus(mode === 'signup' ? 'Criando conta...' : 'Entrando...');
    updateSupabaseSyncError('');
    render();
    if (mode === 'signup') {
      const { data, error } = await supabaseClient.auth.signUp({ email, password });
      if (error) {
        updateSupabaseSyncStatus('');
        updateSupabaseSyncError(error.message);
        showToast('Erro ao criar conta: ' + error.message);
        render();
        return;
      }
      if (data?.session?.user) {
        updateSupabaseUser(data.session.user);
        updateSupabaseSyncStatus('Sincronizado');
        await pullFromCloud();
        await pushToCloud();
      } else {
        showToast(
          'Conta criada. Confirme o e-mail enviado pelo Supabase e depois toque em "Já tenho conta".',
        );
      }
    } else if (mode === 'signin') {
      const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (error) {
        updateSupabaseSyncStatus('');
        updateSupabaseSyncError(error.message);
        showToast('Falha ao entrar: ' + error.message);
        render();
        return;
      }
      updateSupabaseUser(data?.user || supabaseUser);
      await pullFromCloud({ replaceLocal: true });
    }
    render();
  } catch (e) {
    updateSupabaseSyncStatus('');
    updateSupabaseSyncError(e.message);
    showToast('Erro de conexão: ' + e.message);
    render();
  }
}

export async function handleSupabaseSignOut() {
  if (supabaseClient) {
    await supabaseClient.auth.signOut();
    updateSupabaseUser(null);
    updateSupabaseSyncStatus('');
    updateSupabaseSyncError('');
    render();
  }
}

function showPasswordRecovery() {
  if (document.getElementById('cloudRecoveryDialog')) {
    return;
  }
  const dialog = document.createElement('dialog');
  dialog.id = 'cloudRecoveryDialog';
  dialog.setAttribute('aria-labelledby', 'cloudRecoveryTitle');
  dialog.innerHTML =
    '<h2 id="cloudRecoveryTitle">Definir nova senha</h2>' +
    '<form><label for="cloudNewPassword">Nova senha (mínimo 6 caracteres)</label>' +
    '<input id="cloudNewPassword" type="password" minlength="6" required autocomplete="new-password">' +
    '<p role="alert" hidden></p><button class="primary" type="submit">Salvar nova senha</button></form>';
  const form = dialog.querySelector('form');
  const password = dialog.querySelector('input');
  const submit = dialog.querySelector('button');
  const alert = dialog.querySelector('[role="alert"]');
  dialog.addEventListener('cancel', (event) => event.preventDefault());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    alert.hidden = true;
    try {
      const { error } = await supabaseClient.auth.updateUser({ password: password.value });
      if (error) {
        throw error;
      }
      recoveryPending = false;
      dialog.close();
      dialog.remove();
      showToast('Senha da nuvem atualizada.');
      void syncWithCloud();
    } catch {
      alert.textContent =
        'Não foi possível atualizar a senha. Tente novamente ou solicite um novo link.';
      alert.hidden = false;
    } finally {
      password.value = '';
      submit.disabled = false;
    }
  });
  document.body.append(dialog);
  dialog.showModal();
}

export async function handlePasswordReset() {
  const email = await promptDialog({
    title: 'Recuperar senha',
    text: 'Digite o e-mail da sua conta:',
    value: document.getElementById('cloudEmail')?.value || '',
  });
  if (!email?.trim()) {
    return;
  }
  try {
    const client = supabaseClient || initSupabase();
    if (!client) {
      showToast('Não foi possível conectar à nuvem. Tente novamente.', 'error');
      return;
    }
    const redirectTo = new URL('../', import.meta.url).href;
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo });
    if (error) {
      showToast('Erro: ' + error.message, 'error');
      return;
    }
    showToast('Se o e-mail estiver cadastrado, você receberá um link de recuperação.');
  } catch (e) {
    showToast('Erro: ' + e.message, 'error');
  }
}

export async function deleteCloudData() {
  if (!supabaseUser) {
    return;
  }
  const ok = await confirmDialog(
    'Excluir dados da nuvem',
    'Isto apaga a cópia na nuvem. Os dados deste aparelho permanecem. Continuar?',
  );
  if (!ok) {
    return;
  }
  try {
    const { error } = await supabaseClient
      .from('user_data')
      .delete()
      .eq('user_id', supabaseUser.id);
    if (error) {
      showToast('Erro ao excluir: ' + error.message, 'error');
      return;
    }
    clearPendingPush();
    showToast('Dados da nuvem excluídos.');
  } catch (e) {
    showToast('Erro: ' + e.message, 'error');
  }
}

export function cloudSyncPanel() {
  if (!supabaseUser) {
    return `<div class="panel"><h2>Sincronização na nuvem</h2><p class="muted">Crie sua conta uma vez. Depois disso, cada registro sobe sozinho para a nuvem e abre no celular e no computador.</p><label for="cloudEmail">E-mail</label><input type="email" id="cloudEmail" placeholder="seu@email.com" autocomplete="email"><label for="cloudPassword">Senha (mínimo 6 caracteres)</label><input type="password" id="cloudPassword" placeholder="Sua senha" autocomplete="current-password"><div class="row actions">${button('Criar conta', 'cloud-signup', '', 'primary')}${button('Já tenho conta', 'cloud-login')}${button('Esqueci minha senha', 'cloud-reset-password')}</div><p class="muted">Primeiro acesso? Use <strong>Criar conta</strong>. Depois, use <strong>Já tenho conta</strong> com o mesmo e-mail e senha.</p>${
      supabaseSyncError
        ? `<p class="muted"><strong>Último erro:</strong> ${esc(supabaseSyncError)}</p>`
        : ''
    }</div>`;
  }
  return `<div class="panel"><h2>Sincronização na nuvem</h2><p><strong>Conta:</strong> ${esc(supabaseUser.email)}</p><p class="muted">Status: <span class="pill">${esc(supabaseSyncStatus || 'Sincronizado')}</span> ${supabaseLastSync ? '• ' + esc(supabaseLastSync) : ''}</p>${
    supabaseSyncError
      ? `<p class="muted"><strong>Último erro:</strong> ${esc(supabaseSyncError)}</p>`
      : ''
  }<div class="row actions">${button('Sincronizar agora', 'cloud-sync', '', 'primary')}${button('Sair da conta', 'cloud-logout')}${button('Esqueci minha senha', 'cloud-reset-password')}${button('Excluir meus dados da nuvem', 'cloud-delete-data', '', 'danger')}</div></div>`;
}
