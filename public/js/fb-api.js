// Camada de dados no Firebase (Auth + Firestore), para hospedar o app como site estático (GitHub Pages).
// As regras de negócio continuam em core/service.js: o app mantém uma cópia local dos documentos que o
// usuário pode ler (sincronizada em tempo real) e cada ação grava no Firestore só o que mudou.
import { createService, AppError, DEFAULT_SETTINGS, randomId, validatePassword, tempPassword, MANAGERS_INBOX } from './core/service.js';

const SDK = 'https://www.gstatic.com/firebasejs/10.14.1';
const DAY = 86400000;
const HISTORY_DAYS = 400; // o gestor carrega ~13 meses de solicitações, entregas e contagens

class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

const authMessage = (e) => {
  const c = e?.code || '';
  if (c.includes('too-many-requests')) return new ApiError('Muitas tentativas. Aguarde alguns minutos ou peça ao gestor para redefinir sua senha.', 423);
  if (c.includes('network-request-failed')) return new ApiError('Sem conexão com a internet.', 0);
  if (c.includes('invalid-credential') || c.includes('wrong-password') || c.includes('user-not-found') || c.includes('invalid-email')) return new ApiError('Matrícula ou senha incorretas.', 401);
  if (c.includes('weak-password')) return new ApiError('A senha precisa ter pelo menos 6 caracteres.', 400);
  if (c.includes('requires-recent-login')) return new ApiError('Por segurança, saia e entre de novo antes de trocar a senha.', 401);
  if (c.includes('permission-denied')) return new ApiError('Sem permissão para esta ação.', 403);
  return new ApiError(e?.message || 'Erro inesperado.', e?.status || 400);
};

export async function createFirebaseApi(config) {
  const [{ initializeApp }, A, F] = await Promise.all([
    import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`), import(`${SDK}/firebase-firestore.js`),
  ]);
  const { useEmulator, emailDomain = 'selos-inspecao.app', ...fbConfig } = config;
  const app = initializeApp(fbConfig);
  const auth = A.getAuth(app);
  let db;
  try {
    db = F.initializeFirestore(app, { ignoreUndefinedProperties: true, localCache: F.persistentLocalCache({ tabManager: F.persistentMultipleTabManager() }) });
  } catch { db = F.initializeFirestore(app, { ignoreUndefinedProperties: true }); }
  if (useEmulator) {
    A.connectAuthEmulator(auth, `http://${useEmulator}:9099`, { disableWarnings: true });
    F.connectFirestoreEmulator(db, useEmulator, 8080);
  }
  // segunda instância só para criar contas de colaboradores sem desconectar o gestor
  let second = null;
  function secondaryAuth() {
    if (!second) {
      const a2 = initializeApp(fbConfig, 'cadastro');
      second = A.initializeAuth(a2, { persistence: A.inMemoryPersistence });
      if (useEmulator) A.connectAuthEmulator(second, `http://${useEmulator}:9099`, { disableWarnings: true });
    }
    return second;
  }
  async function createAccount(matricula, password) {
    const email = `${String(matricula).toLowerCase().replace(/[^a-z0-9]/g, '')}.${randomId(3)}@${emailDomain}`;
    const a2 = secondaryAuth();
    try {
      const cred = await A.createUserWithEmailAndPassword(a2, email, password);
      return { uid: cred.user.uid, email };
    } catch (e) { throw authMessage(e); }
    finally { await A.signOut(a2).catch(() => {}); }
  }

  // ---------- cópia local (base = Firestore, overlay = alterações da ação em andamento) ----------
  const base = {};
  let overlay = null; // Map "col/id" -> doc | null (apagado)
  const col = (c) => (base[c] ||= new Map());
  const repo = {
    all(c) {
      const out = new Map(col(c));
      if (overlay) for (const [k, v] of overlay) { const [cc, id] = k.split('/'); if (cc === c) { if (v) out.set(id, v); else out.delete(id); } }
      return [...out.values()].map((d) => structuredClone(d));
    },
    get(c, id) {
      const k = `${c}/${id}`;
      if (overlay && overlay.has(k)) { const v = overlay.get(k); return v ? structuredClone(v) : null; }
      const d = col(c).get(id); return d ? structuredClone(d) : null;
    },
    put(c, doc) { if (!overlay) throw new Error('escrita fora de uma ação'); overlay.set(`${c}/${doc.id}`, structuredClone(doc)); return doc; },
    del(c, id) { if (!overlay) throw new Error('escrita fora de uma ação'); overlay.set(`${c}/${id}`, null); },
  };

  let me = null; // { uid, userId, role, email }
  const currentUser = () => (me ? repo.get('users', me.userId) : null);
  // confirmação de ações destrutivas: confere a senha de login no Firebase Auth
  async function checkPassword(_u, password) {
    const fu = auth.currentUser; if (!fu || !password) return false;
    try { await A.reauthenticateWithCredential(fu, A.EmailAuthProvider.credential(fu.email, password)); return true; }
    catch (e) { const c = e?.code || ''; if (c.includes('too-many-requests') || c.includes('network-request-failed')) throw authMessage(e); return false; }
  }
  const service = createService(repo, { resolveUser: currentUser, hashPasswords: false, checkPassword });

  // ---------- sincronização em tempo real ----------
  let unsubs = [];
  let ready = null;
  const listeners = new Set();
  let changeTimer = null;
  const emitChange = () => { clearTimeout(changeTimer); changeTimer = setTimeout(() => listeners.forEach((f) => { try { f(); } catch {} }), 350); };

  function stopSync() { unsubs.forEach((u) => u()); unsubs = []; for (const k of Object.keys(base)) delete base[k]; ready = null; }
  function startSync() {
    stopSync();
    const since = Date.now() - HISTORY_DAYS * DAY;
    const Q = (c, ...cs) => F.query(F.collection(db, c), ...cs);
    const mine = (c) => Q(c, F.where('userId', '==', me.userId));
    const team = (c) => Q(c, F.where('teamId', '==', me.userId));
    // gestor: tudo · ADM: ele mesmo e o próprio time · inspetor: só o que é dele
    const sources = [['settings', Q('settings')], ['meta', Q('meta')], ['notifications', mine('notifications')]];
    if (me.role === 'manager') {
      sources.push(['users', Q('users')],
        ['requests', Q('requests', F.where('createdAt', '>=', since))],
        ['deliveries', Q('deliveries', F.where('at', '>=', since))],
        ['checks', Q('checks', F.where('at', '>=', since))],
        ['notifications', Q('notifications', F.where('userId', '==', MANAGERS_INBOX))],
        ['audit', Q('audit', F.orderBy('at', 'desc'), F.limit(300))]);
    } else if (me.role === 'admin') {
      sources.push(['users', F.doc(db, 'users', me.userId)], ['users', Q('users', F.where('ownerId', '==', me.userId))],
        ['requests', team('requests')], ['deliveries', team('deliveries')], ['checks', team('checks')]);
    } else {
      sources.push(['users', F.doc(db, 'users', me.userId)], ['requests', mine('requests')], ['deliveries', mine('deliveries')], ['checks', mine('checks')]);
    }
    // espera a resposta do servidor; sem internet, segue com a cópia do aparelho depois de alguns segundos
    ready = Promise.all(sources.map(([c, q]) => new Promise((resolve, reject) => {
      let first = true, timer = null;
      const done = () => { if (first) { first = false; clearTimeout(timer); resolve(); } };
      unsubs.push(F.onSnapshot(q, { includeMetadataChanges: true }, (snap) => {
        let changed = false;
        if (typeof snap.docChanges !== 'function') { // documento único
          const before = JSON.stringify(col(c).get(snap.id) ?? null);
          if (snap.exists()) col(c).set(snap.id, snap.data()); else col(c).delete(snap.id);
          changed = before !== JSON.stringify(col(c).get(snap.id) ?? null);
        } else snap.docChanges().forEach((ch) => { changed = true; if (ch.type === 'removed') col(c).delete(ch.doc.id); else col(c).set(ch.doc.id, ch.doc.data()); });
        if (first) { if (!snap.metadata.fromCache) done(); else if (!timer) timer = setTimeout(done, 5000); }
        else if (changed) emitChange();
      }, (err) => { if (first) { first = false; clearTimeout(timer); if (c === 'notifications' || c === 'audit') resolve(); else reject(err); } }));
    })));
    return ready;
  }

  // ---------- gravação ----------
  const PRIVATE_USER_FIELDS = ['passwordHash', 'failedAttempts', 'lockedUntil'];
  function cleanOverlay() {
    for (const [k, v] of overlay) {
      if (k.startsWith('sessions/')) { overlay.delete(k); continue; }
      if (v && k.startsWith('users/')) PRIVATE_USER_FIELDS.forEach((f) => delete v[f]);
    }
  }
  class Retry extends Error {}
  async function commit(metaBefore) {
    const ops = [...overlay];
    if (!ops.length) return;
    const touchesMeta = ops.some(([k]) => k === 'meta/counter');
    const apply = (w) => ops.forEach(([k, v]) => { const ref = F.doc(db, k); if (v) w.set(ref, v); else w.delete(ref); });
    if (touchesMeta) {
      await F.runTransaction(db, async (tx) => {
        const snap = await tx.get(F.doc(db, 'meta/counter'));
        const server = snap.exists() ? snap.data() : null;
        if (JSON.stringify(server?.n ?? null) !== JSON.stringify(metaBefore?.n ?? null) || (server?.year ?? null) !== (metaBefore?.year ?? null)) {
          if (server) col('meta').set('counter', server); else col('meta').delete('counter');
          throw new Retry();
        }
        apply(tx);
      });
    } else {
      const b = F.writeBatch(db); apply(b); await b.commit();
    }
    for (const [k, v] of ops) { const [c, id] = k.split('/'); if (v) col(c).set(id, v); else col(c).delete(id); }
  }

  // as ações rodam uma de cada vez (a cópia local tem uma única camada de alterações pendentes)
  let queue = Promise.resolve();
  const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };
  async function run(action, payload, after) {
    if (action === 'bootstrap') return service.call(null, action, {});
    return serial(() => runNow(action, payload, after));
  }
  async function runNow(action, payload, after) {
    for (let attempt = 0; attempt < 4; attempt++) {
      overlay = new Map();
      const metaBefore = col('meta').get('counter') || null;
      try {
        const res = await service.call(null, action, structuredClone(payload || {}));
        if (after) await after(res);
        cleanOverlay();
        await commit(metaBefore);
        return res;
      } catch (e) {
        if (e instanceof Retry) continue;
        if (e instanceof AppError || e instanceof ApiError) throw new ApiError(e.message, e.status);
        throw authMessage(e);
      } finally { overlay = null; }
    }
    throw new ApiError('Muitas pessoas pedindo ao mesmo tempo. Tente de novo.', 409);
  }

  // vincula uma conta de login (nova senha) ao cadastro
  async function bindAccount(u, password) {
    const acc = await createAccount(u.matricula, password);
    if (u.authUid && u.authUid !== acc.uid) repo.del('members', u.authUid);
    u.authUid = acc.uid; u.authEmail = acc.email;
    repo.put('members', { id: acc.uid, userId: u.id, role: u.role });
    repo.put('logins', { id: u.matricula, email: acc.email, userId: u.id });
  }
  // matrícula e número do inspetor são únicos no sistema todo, mas o ADM só enxerga o próprio time:
  // a conferência usa os índices logins/{matrícula} e numbers/{número}
  async function checkUnique(p) {
    const matricula = String(p.matricula || '').trim();
    const prev = p.id ? repo.get('users', p.id) : null;
    if (/^[A-Za-z0-9._-]{3,20}$/.test(matricula) && (!prev || prev.matricula !== matricula)) {
      const s = await F.getDoc(F.doc(db, 'logins', matricula)).catch((e) => { throw authMessage(e); });
      if (s.exists() && s.data().userId !== p.id) throw new ApiError('Já existe um cadastro com esta matrícula.', 400);
    }
    const num = String(p.inspectorNumber || '').trim();
    const isReq = me.role === 'admin' || (p.role || 'requester') === 'requester';
    if (isReq && /^\d{1,5}$/.test(num) && (!prev || prev.inspectorNumber !== num)) {
      const s = await F.getDoc(F.doc(db, 'numbers', num)).catch((e) => { throw authMessage(e); });
      if (s.exists() && s.data().userId !== p.id) throw new ApiError(`O número ${num} já pertence a outro inspetor.`, 400);
    }
  }
  function syncNumber(prev, u) {
    const oldN = prev && prev.role === 'requester' ? prev.inspectorNumber : null;
    const newN = u && u.role === 'requester' ? u.inspectorNumber : null;
    if (oldN && oldN !== newN) repo.del('numbers', oldN);
    if (newN && newN !== oldN) repo.put('numbers', { id: newN, userId: u.id });
  }

  const special = {
    async changeOwnPassword({ current, next }) {
      const u = currentUser(); if (!u) throw new ApiError('Sessão expirada. Entre novamente.', 401);
      try { validatePassword(next); } catch (e) { throw new ApiError(e.message, 400); }
      const fu = auth.currentUser;
      if (!u.mustChangePassword) {
        try { await A.reauthenticateWithCredential(fu, A.EmailAuthProvider.credential(fu.email, current || '')); }
        catch (e) { const m = authMessage(e); throw m.status === 401 ? new ApiError('Senha atual incorreta.', 400) : m; }
      }
      try { await A.updatePassword(fu, next); } catch (e) { throw authMessage(e); }
      return serial(async () => {
        overlay = new Map();
        try {
          u.mustChangePassword = false; repo.put('users', u);
          const aid = randomId(8);
          repo.put('audit', { id: aid, at: Date.now(), actorId: u.id, actorName: u.name, action: 'Senha alterada', detail: 'Pelo próprio usuário' });
          cleanOverlay(); await commit(null);
        } catch (e) { throw authMessage(e); } finally { overlay = null; }
        return { user: u };
      });
    },
    saveUser: async (p) => {
      await checkUnique(p);
      const prev = p.id ? repo.get('users', p.id) : null;
      return run('saveUser', p, async (res) => {
        const u = repo.get('users', res.user.id);
        if (!prev || p.password) await bindAccount(u, p.password || res.tempPassword);
        else if (u.authUid && prev.role !== u.role) repo.put('members', { id: u.authUid, userId: u.id, role: u.role });
        if (prev && prev.matricula !== u.matricula) { repo.del('logins', prev.matricula); if (u.authEmail) repo.put('logins', { id: u.matricula, email: u.authEmail, userId: u.id }); }
        syncNumber(prev, u);
        repo.put('users', u);
      });
    },
    resetPassword: (p) => run('resetPassword', p, async (res) => { const u = repo.get('users', p.id); await bindAccount(u, res.tempPassword); repo.put('users', u); }),
    setPassword: (p) => run('setPassword', p, async () => { const u = repo.get('users', p.id); await bindAccount(u, p.password); repo.put('users', u); }),
    deleteUser: (p) => {
      const u = repo.get('users', p.id);
      return run('deleteUser', p, async () => { if (u?.authUid) repo.del('members', u.authUid); if (u?.matricula) repo.del('logins', u.matricula); syncNumber(u, null); });
    },
  };

  async function attach(fu) {
    const snap = await F.getDoc(F.doc(db, 'members', fu.uid));
    if (!snap.exists()) { await A.signOut(auth); throw new ApiError('Acesso desativado. Procure o gestor.', 401); }
    const m = snap.data();
    me = { uid: fu.uid, userId: m.userId, role: m.role, email: fu.email };
    await startSync();
    const u = currentUser();
    if (!u || u.active === false) { stopSync(); me = null; await A.signOut(auth).catch(() => {}); throw new ApiError('Acesso desativado. Procure o gestor.', 401); }
    if (me.role === 'manager') upgradeData().catch(() => {});
  }
  // cadastros feitos antes da hierarquia: cria os índices de matrícula e número usados pelos ADMs
  const SCHEMA = 2;
  async function upgradeData() {
    if ((col('meta').get('schema')?.v || 0) >= SCHEMA) return;
    const b = F.writeBatch(db);
    for (const u of col('users').values()) {
      if (u.matricula && u.authEmail) b.set(F.doc(db, 'logins', u.matricula), { id: u.matricula, email: u.authEmail, userId: u.id });
      if (u.role === 'requester' && u.inspectorNumber) b.set(F.doc(db, 'numbers', String(u.inspectorNumber)), { id: String(u.inspectorNumber), userId: u.id });
    }
    b.set(F.doc(db, 'meta', 'schema'), { id: 'schema', v: SCHEMA });
    await b.commit();
  }

  // sessão salva no aparelho
  const initialUser = await new Promise((resolve) => { const off = A.onAuthStateChanged(auth, (u) => { off(); resolve(u); }); });
  if (initialUser) { try { await attach(initialUser); } catch { me = null; } }

  const api = {
    mode: 'firebase',
    online: true,
    get token() { return me ? me.uid : null; },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    async needsSetup() {
      try { return !(await F.getDoc(F.doc(db, 'config', 'setup'))).exists(); } catch { return false; }
    },
    async setup({ name, matricula, password }) {
      name = String(name || '').trim(); matricula = String(matricula || '').trim();
      if (name.length < 3) throw new ApiError('Informe o nome completo.', 400);
      if (!/^[A-Za-z0-9._-]{3,20}$/.test(matricula)) throw new ApiError('Matrícula deve ter de 3 a 20 letras ou números.', 400);
      try { validatePassword(password); } catch (e) { throw new ApiError(e.message, 400); }
      if (!(await api.needsSetup())) throw new ApiError('O sistema já foi configurado. Entre com sua matrícula.', 409);
      const email = `${matricula.toLowerCase().replace(/[^a-z0-9]/g, '')}.${randomId(3)}@${emailDomain}`;
      let cred;
      try { cred = await A.createUserWithEmailAndPassword(auth, email, password); } catch (e) { throw authMessage(e); }
      const uid = cred.user.uid, id = randomId(10), now = Date.now();
      const b = F.writeBatch(db);
      b.set(F.doc(db, 'config', 'setup'), { by: uid, at: now });
      b.set(F.doc(db, 'members', uid), { id: uid, userId: id, role: 'manager' });
      b.set(F.doc(db, 'logins', matricula), { id: matricula, email, userId: id });
      b.set(F.doc(db, 'meta', 'schema'), { id: 'schema', v: SCHEMA });
      b.set(F.doc(db, 'users', id), { id, name, matricula, role: 'manager', inspectorNumber: null, sector: 'Qualidade', shift: '', active: true, createdAt: now, mustChangePassword: false, authUid: uid, authEmail: email, dailyUseHint: null });
      b.set(F.doc(db, 'settings', 'main'), { id: 'main', ...DEFAULT_SETTINGS });
      const aid = randomId(8);
      b.set(F.doc(db, 'audit', aid), { id: aid, at: now, actorId: id, actorName: name, action: 'Sistema configurado', detail: `Primeiro gestor: ${name} · matrícula ${matricula}` });
      try { await b.commit(); } catch (e) { throw authMessage(e); }
      await attach(cred.user);
      return { ok: true };
    },
    async login(matricula, password) {
      const m = String(matricula || '').trim();
      if (!m || !password) throw new ApiError('Matrícula ou senha incorretas.', 401);
      let email;
      try { const s = await F.getDoc(F.doc(db, 'logins', m)); email = s.exists() ? s.data().email : null; }
      catch (e) { throw authMessage(e); }
      if (!email) throw new ApiError('Matrícula ou senha incorretas.', 401);
      let cred;
      try { cred = await A.signInWithEmailAndPassword(auth, email, password); } catch (e) { throw authMessage(e); }
      await attach(cred.user);
      // registra o último acesso (campo que o próprio usuário pode alterar)
      F.updateDoc(F.doc(db, 'users', me.userId), { lastLoginAt: Date.now() }).catch(() => {});
      return { user: currentUser() };
    },
    async logout() { stopSync(); me = null; await A.signOut(auth).catch(() => {}); },
    async call(action, payload) {
      if (!me && action !== 'login') throw new ApiError('Sessão expirada. Entre novamente.', 401);
      if (ready) await ready;
      if (special[action]) return special[action](payload || {});
      return run(action, payload);
    },
    async resetDemo() {},
  };
  return api;
}

export { tempPassword };
