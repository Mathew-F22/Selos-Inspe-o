// Camada de dados: usa o servidor quando disponível; caso contrário, modo demonstração local.
import { createService, seedDemo } from './core/service.js';
import { firebaseConfig } from './firebase-config.js';

const TOKEN_KEY = 'selos.token';
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};

class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

function localRepo() {
  const KEY = 'selos.demo.db.v3';
  let mem = {};
  try { mem = JSON.parse(store.get(KEY) || '{}'); } catch { mem = {}; }
  let timer = null;
  const persist = () => { clearTimeout(timer); timer = setTimeout(() => store.set(KEY, JSON.stringify(mem)), 50); };
  const col = (c) => (mem[c] ||= {});
  return {
    all: (c) => Object.values(col(c)).map((d) => structuredClone(d)),
    get: (c, id) => (col(c)[id] ? structuredClone(col(c)[id]) : null),
    put: (c, doc) => { col(c)[doc.id] = structuredClone(doc); persist(); return doc; },
    del: (c, id) => { delete col(c)[id]; persist(); },
    reset: () => { mem = {}; store.set(KEY, null); },
  };
}

export async function createApi() {
  // Com o Firebase configurado (site estático no GitHub Pages), os dados ficam no Firestore.
  if (firebaseConfig && firebaseConfig.apiKey) {
    const { createFirebaseApi } = await import('./fb-api.js');
    return createFirebaseApi(firebaseConfig);
  }
  // Modo demonstração só quando a página está num host estático (sem servidor).
  // Se o servidor não responder por falha de rede, continua em modo servidor (nunca grava dados locais por engano).
  let mode = 'demo';
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), attempt ? 6000 : 3000);
      const r = await fetch('api/health', { signal: ctrl.signal, cache: 'no-store' });
      clearTimeout(t);
      if (r.ok && (r.headers.get('content-type') || '').includes('json')) { const j = await r.json(); if (j.mode === 'server') mode = 'server'; }
      break;
    } catch {
      if (attempt === 1 && store.get(TOKEN_KEY)) mode = 'server';
    }
  }

  let token = store.get(TOKEN_KEY);
  let local = null, repo = null;
  if (mode === 'demo') {
    repo = localRepo();
    await seedDemo(repo);
    local = createService(repo);
  }

  async function call(action, payload) {
    if (mode === 'server') {
      let res;
      try {
        res = await fetch('api/rpc', {
          method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ action, payload }),
        });
      } catch { throw new ApiError('Sem conexão com o servidor. Verifique a internet.', 0); }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new ApiError(data.error || 'Erro inesperado.', res.status);
      return data;
    }
    try { return await local.call(token, action, structuredClone(payload || {})); }
    catch (e) { throw new ApiError(e.message, e.status || 400); }
  }

  return {
    mode,
    online: mode === 'server',
    get token() { return token; },
    async login(matricula, password) {
      const r = await call('login', { matricula, password, device: navigator.userAgent });
      token = r.token; store.set(TOKEN_KEY, token); return r;
    },
    async logout() { try { await call('logout'); } catch {} token = null; store.set(TOKEN_KEY, null); },
    call,
    async resetDemo() { if (repo) { repo.reset(); await seedDemo(repo); token = null; store.set(TOKEN_KEY, null); } },
  };
}
