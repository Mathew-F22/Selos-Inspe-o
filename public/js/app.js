import { createApi } from './api.js';
import { STATUS, REASONS, ROLE_LABEL, SHIFTS } from './core/service.js';
import {
  estimateStock, demandProjection, managerKpis, requestAnomaly, deliveredQty, weeklyDemand, DAY, mergeDeliveries,
  rollsFor, rollsCeil, isEmergency, consumptionModel, safetyLabel, weeklyShare, workflowRolls, scenario, OPEN_STATUSES, distributeRolls,
} from './core/analytics.js';
import { esc, $, $$, fmt, icon, initials, sealSVG, toast, openWindow, confirmWindow, closeAllWindows, copyText, weeklyChart, stockChart, bindChart, gauge, sparkline } from './ui.js';

const app = $('#app');
const S = { api: null, data: null, route: '', filters: { status: 'all', q: '', period: '90', emerg: 'all' }, inspView: 'list', prodSel: new Set(), approveSel: new Set(), calc: null, delivPeriod: '90' };
// Hierarquia: gestor (vê e gere tudo) > ADM (só o time que cadastrou) > inspetor
const isManager = () => S.data?.user.role === 'manager';
const isAdmin = () => S.data?.user.role === 'admin';
const isStaff = () => isManager() || isAdmin();
const roleLabel = (r) => ROLE_LABEL[r] || r;
const shiftLabel = (x) => ({ A: '1º Turno', B: '2º Turno', C: '3º Turno', ADM: '' }[x] ?? x ?? '');
const admins = () => S.data.users.filter((u) => u.role === 'admin');
const teamName = (u) => { const o = u.ownerId && S.data.users.find((x) => x.id === u.ownerId); return o ? `${o.role === 'admin' ? 'ADM' : 'Gestor'} · ${o.name}` : (u.ownerName || 'Gestor (direto)'); };
const settings = () => S.data.settings;
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

// Unidades: o pedido é feito em cartelas; a impressão consome bobinas.
const perCard = () => settings().sealsPerCard || 500;
const cardsOf = (q) => (q || 0) / perCard();
const fmtCards = (q) => { const c = Math.round(cardsOf(q) * 10) / 10; return `${fmt.n1(c)} cartela${c === 1 ? '' : 's'}`; };
const fmtRolls = (q) => { const r = rollsFor(q, settings().sealsPerRoll); return `${fmt.n1(r)} bobina${r >= 2 ? 's' : ''}`; };
const cardsForRoll = () => settings().sealsPerRoll / perCard();

function applyTheme(t) { if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme; }
applyTheme(lsGet('selos.theme'));

let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; });
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

async function boot() {
  S.api = await createApi();
  if (/^(localhost|127\.)/.test(location.hostname)) window.__selos = S; // testes locais
  if (S.api.online && 'serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (S.api.mode === 'firebase') {
    S.needsSetup = !S.api.token && await S.api.needsSetup();
    // atualizações em tempo real (novos pedidos, decisões do gestor)
    S.api.onChange(() => { if (S.data && !document.querySelector('.scrim')) refresh().then(renderSoft).catch(() => {}); });
  }
  if (S.api.token) { try { await refresh(); } catch { await S.api.logout(); } }
  render();
  window.addEventListener('hashchange', render);
  if (S.api.mode === 'server') {
    setInterval(() => S.data && document.visibilityState === 'visible' && !document.querySelector('.scrim') && refresh().then(renderSoft).catch(() => {}), 30000);
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && S.data && !document.querySelector('.scrim') && refresh().then(renderSoft).catch(() => {}));
  }
}

async function refresh() {
  S.data = await S.api.call('bootstrap');
  S.data.allDeliveries = mergeDeliveries(S.data.requests, S.data.deliveries || []);
  S.cache = new Map();
  return S.data;
}
async function act(action, payload, okMsg) {
  try {
    const r = await S.api.call(action, payload);
    await refresh();
    if (okMsg) toast(okMsg);
    renderSoft();
    return r;
  } catch (e) {
    if (e.status === 401) { await S.api.logout(); S.data = null; closeAllWindows(); render(); }
    toast(e.message, 'err');
    throw e;
  }
}

// ---------- Rotas ----------
const REQ_ROUTES = [
  { id: 'inicio', label: 'Início', icon: 'home' },
  { id: 'solicitar', label: 'Solicitar', icon: 'plusCircle' },
  { id: 'pedidos', label: 'Pedidos', icon: 'list' },
  { id: 'avisos', label: 'Avisos', icon: 'bell', badge: () => S.data.notifications.filter((n) => !n.read).length },
  { id: 'calculadora', label: 'Calculadora', icon: 'counter' },
  { id: 'perfil', label: 'Perfil', icon: 'person' },
];
const MGR_ROUTES = [
  { id: 'painel', label: 'Painel', icon: 'chart', section: 'Visão geral' },
  { id: 'aprovacoes', label: 'Aprovações', icon: 'inbox', badge: () => S.data.requests.filter((r) => r.status === 'pending').length },
  { id: 'producao', label: 'Produção', icon: 'printer', badge: () => S.data.requests.filter((r) => r.status === 'approved').length, quiet: true },
  { id: 'historico', label: 'Histórico', icon: 'list' },
  { id: 'entregas', label: 'Entregas', icon: 'box', section: 'Colaboradores', desktopLabel: 'Levantamento de entregas' },
  { id: 'inspetores', label: 'Inspetores', icon: 'people' },
  { id: 'adms', label: 'ADMs', icon: 'key', managerOnly: true },
  { id: 'calculadora', label: 'Calculadora', icon: 'counter', section: 'Planejamento' },
  { id: 'configuracoes', label: 'Parâmetros', icon: 'gear', managerOnly: true },
  { id: 'auditoria', label: 'Auditoria', icon: 'shield', managerOnly: true },
  { id: 'perfil', label: 'Perfil', icon: 'person', mobileOnly: true },
];
const routes = () => (isStaff() ? MGR_ROUTES.filter((r) => !r.managerOnly || isManager()) : REQ_ROUTES);
const currentRoute = () => { const h = location.hash.replace('#', ''); return routes().find((x) => x.id === h)?.id || routes()[0].id; };
const go = (id) => { if (location.hash === `#${id}`) render(); else location.hash = id; };

function render() {
  closeAllWindows();
  if (!S.data) return S.needsSetup ? renderSetup() : renderLogin();
  if (S.data.user.mustChangePassword) return renderForcePassword();
  S.route = currentRoute();
  renderShell();
}
function renderSoft() { if (!S.data || S.data.user.mustChangePassword) return render(); S.route = currentRoute(); const y = window.scrollY; renderShell(); window.scrollTo(0, y); }

function renderShell() {
  const u = S.data.user;
  const unread = S.data.notifications.filter((n) => !n.read).length;
  const rs = routes();
  const navItems = rs.filter((r) => !r.mobileOnly).map((r) => {
    const b = r.badge?.() || 0;
    return `${r.section ? `<div class="nav-section">${r.section}</div>` : ''}<a class="nav-item" href="#${r.id}" ${S.route === r.id ? 'aria-current="page"' : ''}>${icon(r.icon)}<span>${r.desktopLabel || r.label}</span>${b ? `<span class="badge" ${r.quiet ? 'style="background:var(--tint)"' : ''}>${b}</span>` : ''}</a>`;
  }).join('');
  const mobileTabs = isStaff() ? rs.filter((r) => ['painel', 'aprovacoes', 'entregas', 'inspetores', 'perfil'].includes(r.id)) : rs.filter((r) => r.id !== 'calculadora');
  const view = VIEWS[S.route]();
  app.innerHTML = `
  <div class="shell">
    <aside class="sidebar">
      <div class="brand">${sealSVG('QC', 34, settings().sealColor, { label: '' })}<div class="brand-name">Selos de Inspeção<small>Electrolux Group · ${esc(settings().plantName)}</small></div></div>
      ${navItems}
      <div class="spacer"></div>
      ${S.api.mode === 'demo' ? `<div class="notice info small" style="margin:0 4px 8px">${icon('info')}<span>Modo demonstração: os dados ficam só neste navegador.</span></div>` : ''}
      <button class="me-chip" data-go="perfil"><div class="avatar">${esc(initials(u.name))}</div><div class="who"><b>${esc(u.name)}</b><span>${isStaff() ? roleLabel(u.role) : `Inspetor nº ${esc(u.inspectorNumber || '—')}`}</span></div></button>
    </aside>
    <main class="main">
      <div class="topbar" id="topbar">
        <div class="small-title">${esc(view.title)}</div>
        <div class="actions">
          ${view.actions || ''}
          <button class="btn btn-icon ${unread ? 'notif-dot' : ''}" data-action="notifications" aria-label="Notificações${unread ? ` (${unread} novas)` : ''}">${icon('bell')}</button>
        </div>
      </div>
      <div class="page" id="page">
        <div><h1 class="large-title">${esc(view.title)}</h1>${view.sub ? `<p class="page-sub">${view.sub}</p>` : ''}</div>
        ${view.html}
      </div>
    </main>
    <nav class="tabbar" aria-label="Navegação">
      ${mobileTabs.map((r) => { const b = r.badge?.() || 0; return `<a class="tab" href="#${r.id}" ${S.route === r.id ? 'aria-current="page"' : ''}>${icon(r.icon)}<span>${r.label}</span>${b && !r.quiet ? `<span class="badge">${b}</span>` : ''}</a>`; }).join('')}
    </nav>
  </div>`;
  const tb = $('#topbar');
  const onScroll = () => tb.classList.toggle('scrolled', window.scrollY > 40);
  window.onscroll = onScroll; onScroll();
  view.mount?.($('#page'));
}

document.addEventListener('click', async (e) => {
  const goEl = e.target.closest('[data-go]');
  if (goEl) { e.preventDefault(); go(goEl.dataset.go); return; }
  const a = e.target.closest('[data-action]');
  if (!a) return;
  const fn = ACTIONS[a.dataset.action];
  if (fn) { e.preventDefault(); fn(a.dataset, a); }
});

// ---------- Login ----------
function sealCloud() {
  const nums = ['117', '104', '142', '125', '101', '131', '110'];
  const pos = [[150, 40, 150], [20, 190, 120], [190, 230, 170], [60, 380, 110], [250, 420, 130], [10, 30, 90], [300, 110, 90]];
  return `<svg class="seal-cloud" width="440" height="560" viewBox="0 0 440 560" aria-hidden="true">${pos.map(([x, y, s], i) => `<g transform="translate(${x} ${y})" opacity="${0.55 + (i % 3) * 0.15}">${sealSVG(nums[i], s, '#1E9A4B')}</g>`).join('')}</svg>`;
}
function renderLogin() {
  const demo = S.api.mode === 'demo';
  app.innerHTML = `
  <div class="login">
    <section class="login-hero">
      <div class="wordmark">${sealSVG('QC', 30, '#1E9A4B', { label: '' })} Electrolux Group</div>
      ${sealCloud()}
      <div style="position:relative; display:grid; gap:14px">
        <h1>Selos de inspeção, sem papel e sem espera.</h1>
        <p>Peça suas cartelas pelo celular, acompanhe a aprovação e saiba quando o seu estoque vai acabar antes que ele acabe.</p>
      </div>
      <div class="foot">Qualidade · For better living</div>
    </section>
    <section class="login-pane">
      <form class="login-card" id="login-form" autocomplete="on">
        <div><h2>Entrar</h2><div class="sub">Use a matrícula e a senha que o gestor cadastrou para você.</div></div>
        <div class="field"><label for="lg-m">Matrícula</label><input class="input" id="lg-m" name="username" autocomplete="username" autocapitalize="none" required value="${esc(lsGet('selos.lastMatricula') || '')}"></div>
        <div class="field"><label for="lg-p">Senha</label><input class="input" id="lg-p" name="password" type="password" autocomplete="current-password" required></div>
        <div class="error-text" id="lg-err" role="alert"></div>
        <button class="btn btn-primary btn-block" id="lg-btn" type="submit" style="min-height:50px">Entrar</button>
        <div class="hint">Esqueceu a senha? Peça ao gestor da Qualidade para redefinir. Nenhum e-mail é necessário.</div>
        ${demo ? `<div class="demo-box"><b style="color:var(--fg)">Demonstração</b>Toque em um perfil para entrar com dados de exemplo.
          <div class="row"><button type="button" class="btn btn-tint btn-sm" data-demo="1001|gestor123">Gestor · 1001</button><button type="button" class="btn btn-tint btn-sm" data-demo="3001|adm123">ADM · 3001</button><button type="button" class="btn btn-tint btn-sm" data-demo="2015|selo123">Inspetora na margem · 2015</button><button type="button" class="btn btn-tint btn-sm" data-demo="2001|selo123">Inspetora com estoque · 2001</button><button type="button" class="btn btn-tint btn-sm" data-demo="2018|linha4821">Primeiro acesso · 2018</button></div></div>` : ''}
      </form>
    </section>
  </div>`;
  const form = $('#login-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const m = $('#lg-m').value.trim(), p = $('#lg-p').value;
    const btn = $('#lg-btn'); btn.disabled = true; btn.textContent = 'Entrando…'; $('#lg-err').textContent = '';
    try { await S.api.login(m, p); lsSet('selos.lastMatricula', m); await refresh(); location.hash = ''; render(); }
    catch (err) { $('#lg-err').textContent = err.message; btn.disabled = false; btn.textContent = 'Entrar'; }
  });
  $$('[data-demo]').forEach((b) => b.addEventListener('click', () => { const [m, p] = b.dataset.demo.split('|'); $('#lg-m').value = m; $('#lg-p').value = p; form.requestSubmit(); }));
}

function renderSetup() {
  app.innerHTML = `<div class="login"><section class="login-hero"><div class="wordmark">${sealSVG('QC', 30, '#1E9A4B', { label: '' })} Electrolux Group</div>${sealCloud()}
    <div style="position:relative;display:grid;gap:14px"><h1>Vamos configurar o sistema.</h1><p>Crie o primeiro gestor. Depois, dentro do app, você cadastra os outros gestores e os inspetores com matrícula e senha.</p></div><div class="foot">Primeiro acesso</div></section>
    <section class="login-pane"><form class="login-card" id="su-form">
      <div><h2>Criar gestor</h2><div class="sub">Esta tela aparece só uma vez.</div></div>
      <div class="field"><label for="su-n">Nome completo</label><input class="input" id="su-n" autocomplete="name" required></div>
      <div class="field"><label for="su-m">Matrícula</label><input class="input" id="su-m" autocomplete="username" autocapitalize="none" required></div>
      <div class="field"><label for="su-p">Senha</label><input class="input" id="su-p" type="password" autocomplete="new-password" required minlength="6"><span class="hint">Pelo menos 6 caracteres, com letras e números.</span></div>
      <div class="field"><label for="su-p2">Repita a senha</label><input class="input" id="su-p2" type="password" autocomplete="new-password" required></div>
      <div class="error-text" id="su-err" role="alert"></div>
      <button class="btn btn-primary btn-block" id="su-btn" style="min-height:50px">Criar e entrar</button>
    </form></section></div>`;
  $('#su-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('#su-p').value !== $('#su-p2').value) { $('#su-err').textContent = 'As senhas não são iguais.'; return; }
    const btn = $('#su-btn'); btn.disabled = true; btn.textContent = 'Criando…'; $('#su-err').textContent = '';
    try { await S.api.setup({ name: $('#su-n').value, matricula: $('#su-m').value, password: $('#su-p').value }); S.needsSetup = false; lsSet('selos.lastMatricula', $('#su-m').value.trim()); await refresh(); location.hash = ''; render(); toast('Sistema configurado'); }
    catch (err) { $('#su-err').textContent = err.message; btn.disabled = false; btn.textContent = 'Criar e entrar'; if (err.status === 409) { S.needsSetup = false; render(); } }
  });
}

function renderForcePassword() {
  const u = S.data.user;
  app.innerHTML = `<div class="login"><section class="login-hero"><div class="wordmark">${sealSVG(u.inspectorNumber || 'QC', 30, settings().sealColor, { label: '' })} Electrolux Group</div>
    <div style="display:grid;gap:14px"><h1>Bem-vindo, ${esc(u.name.split(' ')[0])}.</h1><p>Antes de começar, crie uma senha só sua. A senha provisória deixa de funcionar assim que você salvar.</p></div><div class="foot">Primeiro acesso</div></section>
    <section class="login-pane"><form class="login-card" id="fp-form">
      <div class="flex">${sealSVG(u.inspectorNumber || '—', 64, settings().sealColor)}<div><h2>Criar senha</h2><div class="sub">Matrícula ${esc(u.matricula)}${u.inspectorNumber ? ` · inspetor nº ${esc(u.inspectorNumber)}` : ''}</div></div></div>
      <div class="field"><label for="fp-1">Nova senha</label><input class="input" id="fp-1" type="password" autocomplete="new-password" required minlength="6"><span class="hint">Pelo menos 6 caracteres, com letras e números.</span></div>
      <div class="field"><label for="fp-2">Repita a nova senha</label><input class="input" id="fp-2" type="password" autocomplete="new-password" required></div>
      <div class="error-text" id="fp-err" role="alert"></div>
      <button class="btn btn-primary btn-block" style="min-height:50px">Salvar e continuar</button>
      <button type="button" class="btn btn-plain" id="fp-out">Sair</button>
    </form></section></div>`;
  $('#fp-out').onclick = async () => { await S.api.logout(); S.data = null; render(); };
  $('#fp-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if ($('#fp-1').value !== $('#fp-2').value) { $('#fp-err').textContent = 'As senhas não são iguais.'; return; }
    try { await S.api.call('changeOwnPassword', { next: $('#fp-1').value }); await refresh(); toast('Senha criada'); render(); }
    catch (err) { $('#fp-err').textContent = err.message; }
  });
}

// ---------- Componentes ----------
const pill = (status) => `<span class="pill ${status}">${STATUS[status]}</span>`;
const levelPill = (lvl) => `<span class="pill level-${lvl}">${{ ok: 'Acima da margem', warning: 'Na margem: pode pedir', critical: 'Crítico' }[lvl]}</span>`;
const emergPill = (r) => (isEmergency(r) ? `<span class="pill urgent">${icon('bolt')}Emergencial</span>` : '');
const miniSeal = (n) => `<div class="mini-seal" style="background:${settings().sealColor};box-shadow:inset 0 0 0 2px rgba(255,255,255,.55), inset 0 0 0 3.5px ${settings().sealColor}">${esc(n || '—')}</div>`;
const FLOW = ['pending', 'approved', 'printing', 'ready', 'delivered'];
function flowBar(r) {
  if (r.status === 'declined' || r.status === 'cancelled') return `<div class="flow declined"><div class="on"><i></i>Enviada</div><div class="on"><i></i>${STATUS[r.status]}</div><div><i></i></div><div><i></i></div><div><i></i></div></div>`;
  const idx = FLOW.indexOf(r.status);
  return `<div class="flow">${['Enviada', 'Aprovada', 'Impressão', 'Pronta', 'Entregue'].map((l, i) => `<div class="${i <= idx ? 'on' : ''}"><i></i>${l}</div>`).join('')}</div>`;
}
function requestRow(r, { showUser = false } = {}) {
  const q = deliveredQty(r);
  return `<button class="row indent" data-action="openRequest" data-id="${r.id}">
    ${miniSeal(r.inspectorNumber)}
    <div class="grow"><div class="t1">${showUser ? esc(r.userName) : fmtCards(q)}</div>
    <div class="t2">${esc(r.code)} · ${showUser ? `${fmtCards(q)} · ` : ''}${fmt.n(q)} selos · ${fmt.dt(r.createdAt)}</div></div>
    <div class="end">${pill(r.status)}${emergPill(r)}</div>${icon('chevron', 'chev')}
  </button>`;
}
function stockFor(userId) {
  if (S.cache?.has(userId)) return S.cache.get(userId);
  const u = S.data.users.find((x) => x.id === userId);
  const e = estimateStock(userId, S.data.allDeliveries, S.data.checks, settings(), Date.now(), u?.dailyUseHint || null);
  S.cache?.set(userId, e);
  return e;
}
const empty = (ic, title, text) => `<div class="empty">${icon(ic)}<b>${title}</b><span>${text}</span></div>`;
const dateLong = (t) => (t ? new Date(t).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }).replace(/\./g, '') : '—');
function notifCard(n) {
  const k = n.kind || 'info';
  const pillHtml = { approved: '<span class="pill delivered">Aprovado</span>', declined: '<span class="pill declined">Recusado</span>', ready: '<span class="pill ready">Pronto</span>', emergency: '<span class="pill urgent">Emergencial</span>', new: '<span class="pill pending">Nova solicitação</span>' }[k] || '';
  return `<button class="row" data-action="openRequest" data-id="${n.requestId || ''}" style="align-items:flex-start">
    ${n.read ? '<span style="width:8px;flex:none"></span>' : '<span style="width:8px;height:8px;margin-top:7px;border-radius:50%;background:var(--tint);flex:none"></span>'}
    <div class="grow" style="display:grid;gap:4px"><div class="flex" style="gap:8px">${pillHtml}<span class="t2">${fmt.dt(n.at)}${n.decidedBy ? ` · ${esc(n.decidedBy)}` : ''}</span></div>
      <div class="t1" style="white-space:normal;font-weight:${n.read ? 500 : 650}">${esc(n.text)}</div>
      ${n.reason ? `<div class="small" style="color:var(--fg-2);white-space:normal"><b>${k === 'declined' ? 'Motivo' : 'Recado'}:</b> ${esc(n.reason)}</div>` : ''}</div></button>`;
}
// Campo de quantidade em cartelas (stepper) com atalhos
function cardStepper(id, cards, chips) {
  return `<div class="stepper"><button type="button" data-cstep="-1" data-for="${id}" aria-label="Menos uma cartela">−</button><input id="${id}" inputmode="numeric" value="${cards}"><button type="button" data-cstep="1" data-for="${id}" aria-label="Mais uma cartela">+</button></div>
    <div class="chip-row" style="margin-top:6px">${chips.map(([label, c]) => `<button type="button" class="chip" data-cset="${c}" data-for="${id}">${label}</button>`).join('')}</div>`;
}
function bindCardStepper(root, onChange) {
  root.addEventListener('click', (e) => {
    const st = e.target.closest('[data-cstep]'); const cs = e.target.closest('[data-cset]');
    const b = st || cs; if (!b) return;
    const inp = $(`#${b.dataset.for}`, root);
    inp.value = st ? Math.max(1, (Math.round(Number(inp.value)) || 0) + Number(st.dataset.cstep)) : cs.dataset.cset;
    onChange();
  });
  root.addEventListener('input', (e) => { if (e.target.closest('.stepper')) onChange(); });
}
const standardChips = (suggestedSeals) => {
  const r = cardsForRoll();
  return [[`Sugestão · ${fmt.n(cardsOf(suggestedSeals))}`, cardsOf(suggestedSeals)], [`${fmt.n(r / 2)} (½ bobina)`, r / 2], [`${fmt.n(r)} (1 bobina)`, r]];
};

// ---------- Views ----------
const VIEWS = {
  // ======== Requerente ========
  inicio() {
    const u = S.data.user;
    const est = stockFor(u.id);
    const s = settings();
    const gmax = Math.max(s.sealsPerRoll, est.stock);
    const open = S.data.requests.filter((r) => OPEN_STATUSES.includes(r.status));
    const chart = stockChart(est.curve, est.reprintPoint, [], 'reimpressão', est.depletionAt);
    const lastDecisions = S.data.notifications.filter((n) => n.kind === 'approved' || n.kind === 'declined').slice(0, 3);
    const inFlow = open[0];
    const msg = inFlow
      ? `Sua solicitação <b>${esc(inFlow.code)}</b> (${fmtCards(inFlow.approvedQty ?? inFlow.quantity)}) está em andamento: ${esc(STATUS[inFlow.status] || inFlow.status).toLowerCase()}. Um novo pedido normal só depois de recebê-la.`
      : est.canRequest
      ? (est.level === 'critical' ? `Seu estoque não cobre o prazo de entrega (${s.leadTimeDays} dias úteis). Solicite agora.` : 'Você atingiu a margem de segurança. Já pode solicitar a reimpressão.')
      : `Você poderá solicitar a partir de <b>${dateLong(est.reprintAt)}</b>, quando o estoque chegar à margem de segurança.`;
    const installCard = !isStandalone() && S.api.online ? `<div class="install-banner">${icon('phone')}<div style="flex:1"><b>Instale o app no celular</b><p>Acesso com um toque, direto da tela inicial.</p></div><button class="btn btn-sm" data-action="install">Instalar</button></div>` : '';
    return {
      title: `Olá, ${u.name.split(' ')[0]}`,
      sub: `Inspetor nº ${esc(u.inspectorNumber || '—')} · ${esc(u.sector || '')}${shiftLabel(u.shift) ? ` · ${esc(shiftLabel(u.shift))}` : ''}`,
      html: `
      ${installCard}
      <div class="grid grid-2">
        <section class="card span-2">
          <div class="hero-stock">
            <div class="gauge">${gauge(est.stock, gmax, est.level)}<div class="center"><b>${fmt.n(est.stock)}</b><span>selos agora · ≈ ${fmtCards(est.stock)}</span></div></div>
            <div class="stack">
              <div class="flex">${levelPill(est.level)}<span class="pill neutral">Confiança ${est.confidence}</span></div>
              <div class="grid grid-3" style="gap:10px">
                <div class="kpi"><span class="k-label">Reimpressão</span><span class="k-value" style="font-size:22px">${est.canRequest ? 'Agora' : fmt.date(est.reprintAt)}</span><span class="k-foot">margem ${fmt.n(est.reprintPoint)} selos</span></div>
                <div class="kpi"><span class="k-label">Acaba em</span><span class="k-value" style="font-size:22px">${est.depletionAt ? fmt.date(est.depletionAt) : '—'}</span><span class="k-foot">${isFinite(est.daysLeftWork) ? `${fmt.n1(est.daysLeftWork)} dias úteis` : ''}</span></div>
                <div class="kpi"><span class="k-label">Consumo</span><span class="k-value" style="font-size:22px">${fmt.n(est.rate)}</span><span class="k-foot">selos/dia útil</span></div>
              </div>
              <p style="margin:0;color:var(--fg-2)">${msg}</p>
              <div class="flex">
                ${est.canRequest && !inFlow ? `<button class="btn btn-primary" data-go="solicitar">${icon('plus')}Solicitar ${fmtCards(est.suggested)}</button>` : `<button class="btn btn-danger" data-action="extraordinary">${icon('bolt')}Solicitação extraordinária</button>`}
                <button class="btn" data-action="stockCheck">${icon('counter')}Informar contagem</button>
              </div>
            </div>
          </div>
        </section>
        <section class="card span-2">
          <div class="card-head"><h3>Projeção do estoque</h3><div class="right legend"><span><i style="background:var(--seal)"></i>selos estimados</span><span><i style="background:var(--warn)"></i>margem de reimpressão</span></div></div>
          ${chart.html}
        </section>
        <section class="card">
          <div class="card-head"><h3>Avisos do gestor</h3><button class="btn btn-plain btn-sm right" data-go="avisos">Ver todos</button></div>
          ${lastDecisions.length ? `<div class="list" style="box-shadow:none;margin:0 -16px">${lastDecisions.map(notifCard).join('')}</div>` : empty('bell', 'Sem avisos', 'Aprovações e recusas aparecem aqui, com o motivo.')}
        </section>
        <section class="card">
          <div class="card-head"><h3>Em andamento</h3></div>
          ${open.length ? open.map((r) => `<button class="row" style="padding:12px 0" data-action="openRequest" data-id="${r.id}"><div class="grow stack" style="gap:8px"><div class="flex between"><b>${esc(r.code)} · ${fmtCards(deliveredQty(r))}</b><span class="flex">${emergPill(r)}${pill(r.status)}</span></div>${flowBar(r)}</div></button>`).join('')
            : empty('checkCircle', 'Nenhum pedido aberto', 'Quando você solicitar, o andamento aparece aqui.')}
        </section>
        <section class="card span-2">
          <div class="card-head"><h3>Como calculamos</h3></div>
          <dl class="kv small">
            <dt>Última contagem</dt><dd>${est.lastCount ? `${fmt.n(est.lastCount.n)} em ${fmt.date(est.lastCount.t)}` : 'nenhuma'}</dd>
            <dt>Última entrega</dt><dd>${est.lastDelivery ? `${fmtCards(est.lastDelivery.q)} em ${fmt.date(est.lastDelivery.t)}` : 'nenhuma'}</dd>
            <dt>Consumo teórico</dt><dd>${fmt.n1(consumptionModel(s).postsAvg)} postos/dia × ${s.rotationHours} h × ${fmt.n(consumptionModel(s).productsPerHour)} produtos/h = ${fmt.n(est.prior)}/dia</dd>
            <dt>Consumo usado no cálculo</dt><dd>${fmt.n(est.rate)}/dia útil (${est.observations} medições)</dd>
            <dt>Margem de segurança</dt><dd>${fmt.n(est.safety)} selos (${esc(safetyLabel(s))})</dd>
            <dt>Ponto de reimpressão</dt><dd>${fmt.n(est.reprintPoint)} = consumo × ${s.leadTimeDays} dias de prazo + margem</dd>
            <dt>Sugestão de pedido</dt><dd>${fmtCards(est.suggested)} · ${fmt.n(est.suggested)} selos</dd>
          </dl>
        </section>
      </div>`,
      mount(root) { bindChart(root, chart); },
    };
  },

  solicitar() {
    const u = S.data.user;
    const est = stockFor(u.id);
    const s = settings();
    const inFlow = S.data.requests.find((r) => r.userId === u.id && OPEN_STATUSES.includes(r.status));
    const forceEmerg = !est.canRequest || !!inFlow;
    const draft = S.draft || { cards: cardsOf(est.suggested), reason: forceEmerg ? 'damaged' : 'replenish', urgency: forceEmerg ? 'emergency' : 'normal', notes: '', neededBy: '', justification: '' };
    if (forceEmerg) draft.urgency = 'emergency';
    S.draft = draft;
    const em = draft.urgency === 'emergency';
    return {
      title: em ? 'Solicitação extraordinária' : 'Nova solicitação',
      sub: forceEmerg ? '' : `Pedido em cartelas de ${fmt.n(perCard())} selos. A sugestão já considera seu consumo, o prazo de entrega e a margem de segurança.`,
      html: `
      ${inFlow ? `<div class="notice warn">${icon('alert')}<span>Sua solicitação <b>${esc(inFlow.code)}</b> já está em andamento (${esc(STATUS[inFlow.status] || inFlow.status).toLowerCase()}). Pelo fluxo normal, um novo pedido só depois de recebê-la. Se é uma emergência, faça uma solicitação extraordinária com a justificativa: o gestor vai analisar.</span></div>` : forceEmerg ? `<div class="notice warn">${icon('alert')}<span>Seu estoque estimado (<b>${fmt.n(est.stock)}</b> selos) ainda está acima da margem de segurança (<b>${fmt.n(est.reprintPoint)}</b>). Pelo fluxo normal você poderá solicitar a partir de <b>${dateLong(est.reprintAt)}</b>. Se é uma emergência, faça uma solicitação extraordinária com a justificativa: o gestor vai analisar.</span></div>` : ''}
      <div class="grid grid-2">
        <form class="card stack" id="req-form" style="gap:18px">
          <div class="field"><span class="label">Tipo de solicitação</span><div class="segmented">
            <button type="button" data-urg="normal" aria-pressed="${!em}" ${forceEmerg ? 'disabled title="Disponível quando atingir a margem"' : ''}>Normal</button>
            <button type="button" data-urg="emergency" aria-pressed="${em}">Extraordinária (emergência)</button></div></div>
          ${em ? `<div class="field"><label for="rq-just">Justificativa da emergência <span style="color:var(--bad)">*</span></label><textarea class="input" id="rq-just" maxlength="600" placeholder="Ex.: a cartela molhou no posto 2 e perdi parte dos selos">${esc(draft.justification)}</textarea><span class="hint">Obrigatória. O gestor lê antes de aprovar.</span></div>` : ''}
          <div class="field"><label for="rq-c">Quantidade de cartelas</label>${cardStepper('rq-c', draft.cards, standardChips(est.suggested))}<div class="hint" id="rq-calc"></div></div>
          <div class="field"><span class="label">Motivo</span><div class="chip-row">${Object.entries(REASONS).map(([k, v]) => `<button type="button" class="chip" data-reason="${k}" aria-pressed="${draft.reason === k}">${v}</button>`).join('')}</div></div>
          <div class="field"><label for="rq-need">Preciso até (opcional)</label><input class="input" type="date" id="rq-need" value="${esc(draft.neededBy)}" min="${new Date().toISOString().slice(0, 10)}"></div>
          <div class="field"><label for="rq-notes">Observações (opcional)</label><textarea class="input" id="rq-notes" maxlength="500">${esc(draft.notes)}</textarea></div>
          <div class="error-text" id="rq-err" role="alert"></div>
          <button class="btn ${em ? 'btn-danger-solid' : 'btn-primary'} btn-block" style="min-height:50px">${em ? 'Enviar solicitação extraordinária' : 'Enviar para aprovação'}</button>
          <p class="hint" style="margin:0">Ficam registrados a data e a hora do envio, seu nome e se o pedido é emergencial.</p>
        </form>
        <div class="stack" style="align-content:start">
          <section class="card" style="text-align:center">
            <div class="seal-preview">${sealSVG(u.inspectorNumber, 150, s.sealColor)}</div>
            <div class="muted small">Seu selo · Ø ${s.sealDiameterMm} mm · cartela de ${fmt.n(perCard())}</div>
          </section>
          <section class="card"><div class="card-head"><h3>Resumo</h3></div><dl class="kv" id="rq-sum"></dl></section>
        </div>
      </div>`,
      mount(root) {
        const c = $('#rq-c', root);
        const update = () => {
          const cards = Math.max(0, Math.round(Number(c.value) || 0));
          draft.cards = cards;
          const v = cards * perCard();
          const after = Math.max(0, est.stock - est.rate * s.leadTimeDays) + v;
          $('#rq-calc', root).textContent = `${fmt.n(v)} selos · ${fmtRolls(v)} · cobre ≈ ${fmt.n(est.rate ? v / est.rate : 0)} dias úteis`;
          $('#rq-sum', root).innerHTML = `<dt>Estoque estimado agora</dt><dd>${fmt.n(est.stock)} selos</dd><dt>Margem de reimpressão</dt><dd>${fmt.n(est.reprintPoint)}</dd><dt>Pedido</dt><dd>${cards} cartelas · ${fmt.n(v)} selos</dd><dt>Depois da entrega</dt><dd>≈ ${fmt.n(after)} selos</dd><dt>Cobertura total</dt><dd>≈ ${fmt.n(est.rate ? after / est.rate : 0)} dias úteis</dd>${v > est.suggested * 1.8 ? `<dt></dt><dd><span class="pill level-warning">Bem acima da sugestão</span></dd>` : ''}`;
        };
        bindCardStepper(root, update);
        root.addEventListener('click', (e) => {
          const rs = e.target.closest('[data-reason]'); if (rs) { draft.reason = rs.dataset.reason; $$('[data-reason]', root).forEach((b) => b.setAttribute('aria-pressed', b === rs)); }
          const ug = e.target.closest('[data-urg]'); if (ug && !ug.disabled) { draft.urgency = ug.dataset.urg; renderSoft(); }
        });
        $('#rq-notes', root).addEventListener('input', (e) => (draft.notes = e.target.value));
        $('#rq-just', root)?.addEventListener('input', (e) => (draft.justification = e.target.value));
        $('#rq-need', root).addEventListener('input', (e) => (draft.neededBy = e.target.value));
        $('#req-form', root).addEventListener('submit', async (e) => {
          e.preventDefault();
          try {
            const r = await S.api.call('createRequest', { cards: draft.cards, reason: draft.reason, urgency: draft.urgency, justification: draft.justification, notes: draft.notes, neededBy: draft.neededBy || null });
            await refresh(); S.draft = null;
            toast(`${r.request.code} enviada às ${new Date(r.request.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`);
            go('pedidos');
          } catch (err) { $('#rq-err', root).textContent = err.message; }
        });
        update();
      },
    };
  },

  pedidos() {
    const list = S.data.requests;
    const f = S.filters.status;
    const groups = { all: () => true, open: (r) => OPEN_STATUSES.includes(r.status), done: (r) => r.status === 'delivered', other: (r) => ['declined', 'cancelled'].includes(r.status) };
    const shown = list.filter(groups[f] || groups.all);
    const mine = S.data.allDeliveries.filter((d) => d.userId === S.data.user.id).sort((a, b) => b.at - a.at);
    const total = mine.reduce((s, d) => s + d.quantity, 0);
    return {
      title: 'Meus pedidos',
      sub: `${list.length} solicitações · ${fmtCards(total)} recebidas no total`,
      actions: `<button class="btn btn-primary btn-sm" data-go="solicitar">${icon('plus')}Nova</button>`,
      html: `
      <div class="segmented" role="group" aria-label="Filtro">${[['all', 'Todos'], ['open', 'Em aberto'], ['done', 'Entregues'], ['other', 'Recusados']].map(([k, l]) => `<button data-action="filterStatus" data-v="${k}" aria-pressed="${f === k}">${l}</button>`).join('')}</div>
      <div class="list">${shown.length ? shown.map((r) => requestRow(r)).join('') : empty('inbox', 'Nada por aqui', 'Suas solicitações aparecem nesta lista.')}</div>
      ${mine.length ? `<div class="list-head">Cartelas que recebi</div><div class="list">${mine.slice(0, 12).map((d) => `<div class="row"><div class="grow"><div class="t1">${fmtCards(d.quantity)}</div><div class="t2">${fmt.dt(d.at)}${d.requestCode ? ` · ${esc(d.requestCode)}` : ' · entrega registrada pelo gestor'}${d.note ? ` · ${esc(d.note)}` : ''}</div></div><span class="small muted">${fmt.n(d.quantity)} selos</span></div>`).join('')}</div>` : ''}`,
    };
  },

  avisos() {
    const ns = S.data.notifications;
    const unread = ns.filter((n) => !n.read).length;
    return {
      title: 'Avisos',
      sub: 'Decisões do gestor sobre as suas solicitações, com o motivo.',
      actions: unread ? `<button class="btn btn-sm" data-action="markRead">${icon('check')}Marcar como lidos</button>` : '',
      html: `<div class="list">${ns.length ? ns.map(notifCard).join('') : empty('bell', 'Sem avisos', 'Quando o gestor aprovar ou recusar um pedido, o aviso aparece aqui.')}</div>`,
    };
  },

  perfil() {
    const u = S.data.user;
    const theme = lsGet('selos.theme') || 'system';
    return {
      title: 'Perfil',
      html: `
      <section class="card flex" style="gap:16px">
        <div class="avatar lg">${esc(initials(u.name))}</div>
        <div style="flex:1;min-width:0"><h2 style="font-size:22px">${esc(u.name)}</h2><div class="muted">Matrícula ${esc(u.matricula)} · ${roleLabel(u.role)}${u.inspectorNumber ? ` · inspetor nº ${esc(u.inspectorNumber)}` : ''}</div></div>
        ${u.inspectorNumber ? sealSVG(u.inspectorNumber, 72, settings().sealColor) : ''}
      </section>
      <div class="list-head">Conta</div>
      <div class="list">
        <button class="row" data-action="changeMyPassword">${icon('key', 'chev')}<div class="grow"><div class="t1">Alterar senha</div></div>${icon('chevron', 'chev')}</button>
        <button class="row" data-go="calculadora">${icon('counter', 'chev')}<div class="grow"><div class="t1">Calculadora de selos, cartelas e bobinas</div></div>${icon('chevron', 'chev')}</button>
        ${!isStandalone() ? `<button class="row" data-action="install">${icon('phone', 'chev')}<div class="grow"><div class="t1">Instalar no celular</div><div class="t2">Adicionar à tela inicial</div></div>${icon('chevron', 'chev')}</button>` : ''}
        <div class="row">${icon('moon', 'chev')}<div class="grow"><div class="t1">Aparência</div></div><div class="segmented">${[['system', 'Auto'], ['light', 'Claro'], ['dark', 'Escuro']].map(([k, l]) => `<button data-action="theme" data-v="${k}" aria-pressed="${theme === k}">${l}</button>`).join('')}</div></div>
      </div>
      <div class="list-head">Sessão</div>
      <div class="list">
        <div class="row"><div class="grow"><div class="t2">Último acesso</div><div class="t1">${fmt.dt(u.lastLoginAt)}</div></div></div>
        <button class="row" data-action="logout" style="color:var(--bad)">${icon('logout', 'chev')}<div class="grow"><div class="t1">Sair deste aparelho</div></div></button>
      </div>
      ${S.api.mode === 'demo' ? `<div class="list"><button class="row" data-action="resetDemo">${icon('refresh', 'chev')}<div class="grow"><div class="t1">Restaurar dados de demonstração</div><div class="t2">Apaga as alterações feitas neste navegador</div></div></button></div>` : ''}`,
    };
  },

  // ======== Calculadora ========
  calculadora() {
    const s = settings();
    const v = S.calc || (S.calc = {
      inspectors: s.inspectorsPlanned, taktPerHour: s.taktPerHour, opTimeSec: s.opTimeSec, rotationHours: s.rotationHours,
      postsMin: s.postsMin, postsMax: s.postsMax, postsAvg: s.postsAvg, sealsPerProduct: s.sealsPerProduct, workdaysPerWeek: s.workdaysPerWeek,
      sealsPerRoll: s.sealsPerRoll, sealsPerCard: perCard(), periodDays: 22, safetyType: s.safetyType, safetyValue: s.safetyValue, serviceLevel: s.serviceLevel, rollsPerWeek: s.rollsPerWeek, leadTimeDays: s.leadTimeDays,
      currentStock: isStaff() ? s.sealsPerRoll : stockFor(S.data.user.id).stock, costPerRoll: s.costPerRoll,
    });
    const field = (k, label, hint = '') => `<div class="field"><label for="c-${k}">${label}</label><input class="input" id="c-${k}" data-k="${k}" inputmode="decimal" value="${esc(v[k])}">${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
    return {
      title: 'Calculadora',
      sub: 'Teste as variáveis da linha e veja quantos selos, cartelas e bobinas cada cenário precisa. Nada aqui altera os parâmetros do sistema.',
      actions: `<button class="btn btn-sm" data-action="calcReset">${icon('refresh')}Usar parâmetros atuais</button>`,
      html: `
      <div class="grid grid-3" style="align-items:start">
        <form class="card stack" onsubmit="return false">
          <div class="card-head" style="margin:0"><h3>Linha e postos</h3></div>
          ${field('inspectors', 'Inspetores')}
          <div class="grid grid-2" style="gap:12px">${field('taktPerHour', 'Takt (produtos/h)')}${field('opTimeSec', 'Tempo de operação (s)')}</div>
          ${field('rotationHours', 'Rodízio (horas em cada posto)')}
          <div class="field"><span class="label">Postos com selo por dia (por inspetor)</span>
            <div class="grid grid-3" style="gap:8px">${['postsMin', 'postsAvg', 'postsMax'].map((k, i) => `<div class="field"><label for="c-${k}" class="hint">${['mínimo', 'média', 'máximo'][i]}</label><input class="input" id="c-${k}" data-k="${k}" inputmode="decimal" value="${esc(v[k])}"></div>`).join('')}</div>
            <span class="hint">No máximo 3 postos por dia.</span></div>
          <div class="grid grid-2" style="gap:12px">${field('sealsPerProduct', 'Selos por produto')}${field('workdaysPerWeek', 'Dias úteis/semana')}</div>
          <div class="card-head" style="margin:6px 0 0"><h3>Período e materiais</h3></div>
          <div class="grid grid-2" style="gap:12px">${field('periodDays', 'Período (dias úteis)')}${field('sealsPerCard', 'Selos por cartela')}</div>
          <div class="grid grid-2" style="gap:12px">${field('sealsPerRoll', 'Selos por bobina')}${field('costPerRoll', 'Custo por bobina (R$)')}</div>
          ${field('leadTimeDays', 'Prazo de entrega (dias úteis)')}
          <div class="field"><span class="label">Margem de segurança</span><div class="segmented">${[['auto', 'Auto'], ['days', 'Dias'], ['seals', 'Selos'], ['percent', '% bobina']].map(([k, l]) => `<button type="button" data-st="${k}" aria-pressed="${v.safetyType === k}">${l}</button>`).join('')}</div></div>
          <div class="grid grid-2" style="gap:12px">${field('safetyValue', 'Valor da margem', 'Dias, selos ou % (tipos manuais).')}${field('serviceLevel', 'Nível de serviço (%)', 'Usado na margem automática.')}</div>
          ${field('rollsPerWeek', 'Bobinas recebidas por semana', 'Limita o ponto de reimpressão à cota semanal de cada inspetor (0 = sem limite).')}
          ${field('currentStock', 'Estoque atual de um inspetor (selos)', 'Para calcular a data de reimpressão e de fim.')}
        </form>
        <div class="span-2 stack" id="calc-out"></div>
      </div>
      ${isStaff() ? `<section class="card stack" id="dist">
        <div class="card-head" style="margin:0"><h3>Distribuir bobinas</h3><span class="sub">Informe quantas bobinas você tem e veja quantos selos cada inspetor recebe</span></div>
        <div class="grid grid-4" style="gap:12px;align-items:end">
          <div class="field"><label for="d-rolls">Bobinas disponíveis</label><input class="input" id="d-rolls" data-d="rolls" inputmode="decimal" value="${esc(S.dist?.rolls ?? 1)}"></div>
          <div class="field"><label for="d-method">Como dividir</label><select class="input" id="d-method" data-d="method">${[['consumption', 'Por consumo'], ['equal', 'Partes iguais'], ['need', 'Menor estoque primeiro']].map(([k, l]) => `<option value="${k}" ${(S.dist?.method || 'consumption') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          ${isManager() ? `<div class="field"><label for="d-team">Time</label><select class="input" id="d-team" data-d="team"><option value="all">Todos os inspetores</option>${[...admins().map((a) => [a.id, `ADM · ${a.name}`]), ['direct', 'Direto com o gestor']].map(([id, l]) => `<option value="${id}" ${(S.dist?.team || 'all') === id ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>` : '<div></div>'}
          <button class="btn" id="d-copy" type="button">${icon('copy')}Copiar divisão</button>
        </div>
        <div id="dist-out"></div>
      </section>` : ''}`,
      mount(root) {
        const out = $('#calc-out', root);
        const inp = (k, label, hint = '') => `<div class="field"><label for="cr-${k}">${label}</label><input class="input" id="cr-${k}" data-k="${k}" inputmode="decimal" value="${esc(v[k])}">${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
        out.innerHTML = `<div class="stack" id="calc-a"></div>
            <section class="card stack">
              <div class="card-head" style="margin:0"><h3>Reimpressão de um inspetor</h3><span class="sub" id="calc-stock-sub"></span></div>
              <div id="calc-r"></div>
              <div class="field"><span class="label">Ajustar margem de segurança</span><div class="segmented">${[['auto', 'Automática'], ['days', 'Dias'], ['seals', 'Selos'], ['percent', '% bobina']].map(([k, l]) => `<button type="button" data-st="${k}" aria-pressed="${v.safetyType === k}">${l}</button>`).join('')}</div></div>
              <div class="grid grid-4" style="gap:12px">${inp('serviceLevel', 'Nível de serviço (%)', 'Margem automática.')}${inp('safetyValue', 'Valor manual', 'Dias, selos ou %.')}${inp('rollsPerWeek', 'Bobinas por semana')}${inp('leadTimeDays', 'Prazo (dias úteis)')}</div>
              ${isManager() ? `<div class="flex" style="justify-content:flex-end;gap:8px;flex-wrap:wrap"><span class="hint" style="flex:1;min-width:200px">Estes valores valem só para esta simulação. Para aplicar a todos os inspetores, salve nos parâmetros.</span><button type="button" class="btn btn-primary btn-sm" id="calc-save-safety">Salvar margem nos parâmetros</button></div>` : ''}
            </section>
            <div id="calc-c"></div>`;
        const draw = () => {
          const r = scenario(v);
          const pc = Math.max(1, Number(v.sealsPerCard) || 1);
          const wd = (d) => Date.now() + d * (7 / (Number(v.workdaysPerWeek) || 5)) * DAY;
          const scen = [1, 2, 3].map((p) => ({ label: `${p} posto${p > 1 ? 's' : ''}/dia`, ...scenario({ ...v, postsMin: p, postsMax: p, postsAvg: p }) }));
          $('#calc-a', out).innerHTML = `
            <div class="grid grid-4" style="gap:12px">
              <div class="card kpi"><span class="k-label">Selos/dia por inspetor</span><span class="k-value">${fmt.n(r.m.dailyAvg)}</span><span class="k-foot">${fmt.n(r.m.dailyMin)} a ${fmt.n(r.m.dailyMax)} · ${fmt.n1(r.m.dailyAvg / pc)} cartelas</span></div>
              <div class="card kpi"><span class="k-label">Cartelas no período</span><span class="k-value">${fmt.n(Math.ceil(r.period.avg / pc))}</span><span class="k-foot">${fmt.n(r.period.avg)} selos · equipe</span></div>
              <div class="card kpi"><span class="k-label">Bobinas no período</span><span class="k-value">${r.rollsCeil.avg}</span><span class="k-foot">${fmt.n1(r.rolls.avg)} exatas · ${r.days} dias úteis</span></div>
              <div class="card kpi"><span class="k-label">Custo estimado</span><span class="k-value" style="font-size:24px">${fmt.money(r.cost)}</span><span class="k-foot">${r.rollsWithSafety} bobinas com margem</span></div>
            </div>
            <section class="card">
              <div class="card-head"><h3>Como chegamos nesses números</h3></div>
              <dl class="kv small">
                <dt>Produtos por hora em cada posto</dt><dd>mín(${fmt.n(v.taktPerHour)} takt, 3600 ÷ ${v.opTimeSec} s = ${fmt.n(3600 / Math.max(1, v.opTimeSec))}) = <b>${fmt.n(r.m.productsPerHour)}</b>${r.m.bottleneck === 'operação' ? ' (limitado pela operação)' : ''}</dd>
                <dt>Selos por posto (rodízio de ${v.rotationHours} h)</dt><dd>${fmt.n(r.m.productsPerHour)} × ${v.rotationHours} h × ${v.sealsPerProduct} = <b>${fmt.n(r.m.perPost)}</b></dd>
                <dt>Selos por inspetor por dia</dt><dd>${fmt.n1(r.m.postsAvg)} postos × ${fmt.n(r.m.perPost)} = <b>${fmt.n(r.m.dailyAvg)}</b> (desvio ± ${fmt.n(r.m.dailySd)})</dd>
                <dt>Equipe no período</dt><dd>${fmt.n(r.m.dailyAvg)} × ${r.inspectors} inspetores × ${r.days} dias = <b>${fmt.n(r.period.avg)}</b> selos</dd>
                <dt>Cartelas</dt><dd>${fmt.n(r.period.avg)} ÷ ${fmt.n(pc)} = <b>${fmt.n(Math.ceil(r.period.avg / pc))}</b> · ${fmt.n(r.perRoll / pc)} cartelas por bobina</dd>
                <dt>Bobinas</dt><dd>${fmt.n(r.period.avg)} ÷ ${fmt.n(r.perRoll)} = ${fmt.n1(r.rolls.avg)} → <b>${r.rollsCeil.avg}</b></dd>
                <dt>Uma bobina dura (por inspetor)</dt><dd>${fmt.n1(r.rollDaysPerInspector.fast)} a ${fmt.n1(r.rollDaysPerInspector.slow)} dias úteis (média ${fmt.n1(r.rollDaysPerInspector.avg)})</dd>
              </dl>
            </section>`;
          $('#calc-stock-sub', out).textContent = `estoque de ${fmt.n(v.currentStock)} selos`;
          $('#calc-r', out).innerHTML = `<div class="grid grid-3" style="gap:10px">
                <div class="kpi"><span class="k-label">Margem de segurança</span><span class="k-value" style="font-size:22px">${fmt.n(r.safetyPer)}</span><span class="k-foot">${esc(safetyLabel(v))}${isFinite(r.share) ? ` · cota semanal ${fmt.n(r.share)}` : ''}</span></div>
                <div class="kpi"><span class="k-label">Ponto de reimpressão</span><span class="k-value" style="font-size:22px">${fmt.n(r.reprintPoint)}</span><span class="k-foot">${dateLong(wd(r.daysToReprint))} · em ${fmt.n1(r.daysToReprint)} dias úteis</span></div>
                <div class="kpi"><span class="k-label">Selos acabam</span><span class="k-value" style="font-size:22px">${fmt.date(wd(r.daysToEnd))}</span><span class="k-foot">em ${fmt.n1(r.daysToEnd)} dias úteis</span></div>
              </div>`;
          $('#calc-c', out).innerHTML = `<div class="table-wrap"><table class="data"><thead><tr><th>Cenário</th><th class="r">Selos/insp./dia</th><th class="r">Equipe/dia</th><th class="r">Cartelas no período</th><th class="r">Bobinas</th><th class="r">Bobina dura</th><th class="r">Custo</th></tr></thead><tbody>
              ${[...scen, { label: 'Seu cenário (média)', ...r, current: true }].map((x) => `<tr style="cursor:default;${x.current ? 'font-weight:650' : ''}"><td>${x.label}</td><td class="r">${fmt.n(x.m.dailyAvg)}</td><td class="r">${fmt.n(x.daily.avg)}</td><td class="r">${fmt.n(Math.ceil(x.period.avg / pc))}</td><td class="r">${x.rollsCeil.avg} <span class="muted">(${fmt.n1(x.rolls.avg)})</span></td><td class="r">${fmt.n1(x.rollDaysPerInspector.avg)} d</td><td class="r">${fmt.money(x.cost)}</td></tr>`).join('')}
            </tbody></table></div>`;
        };
        root.addEventListener('input', (e) => { const k = e.target.dataset?.k; if (!k) return; v[k] = Number(String(e.target.value).replace(',', '.')) || 0; $$(`[data-k="${k}"]`, root).forEach((x) => { if (x !== e.target) x.value = e.target.value; }); draw(); });
        root.addEventListener('click', (e) => { const b = e.target.closest('[data-st]'); if (b) { v.safetyType = b.dataset.st; $$('[data-st]', root).forEach((x) => x.setAttribute('aria-pressed', x.dataset.st === b.dataset.st)); draw(); } });
        $('#calc-save-safety', root)?.addEventListener('click', async () => { try { await act('saveSettings', { safetyType: v.safetyType, safetyValue: Number(v.safetyValue) || 0, serviceLevel: Number(v.serviceLevel) || 95, rollsPerWeek: Number(v.rollsPerWeek) || 0, leadTimeDays: Number(v.leadTimeDays) || 0 }, 'Margem de segurança salva nos parâmetros'); } catch {} });
        draw();
        const dOut = $('#dist-out', root);
        if (dOut) {
          const d = S.dist || (S.dist = { rolls: 1, method: 'consumption', team: 'all' });
          const managerIds = new Set(S.data.users.filter((x) => x.role === 'manager').map((x) => x.id));
          let last = null;
          const drawDist = () => {
            const s2 = settings();
            const people = S.data.users.filter((u) => u.role === 'requester' && u.active !== false)
              .filter((u) => d.team === 'all' || (d.team === 'direct' ? (!u.ownerId || managerIds.has(u.ownerId)) : u.ownerId === d.team))
              .map((u) => { const e = stockFor(u.id); return { id: u.id, name: u.name, num: u.inspectorNumber, team: teamName(u), rate: e.rate, stock: e.stock }; })
              .sort((a, b) => Number(a.num) - Number(b.num) || a.name.localeCompare(b.name));
            const r = distributeRolls(Number(String(d.rolls).replace(',', '.')) || 0, people, { method: d.method, sealsPerRoll: s2.sealsPerRoll, sealsPerCard: perCard() });
            last = r;
            const cov = (x) => (Number.isFinite(x) ? `${fmt.n1(x)} d` : '—');
            dOut.innerHTML = !people.length ? empty('people', 'Nenhum inspetor neste time', 'Cadastre inspetores para dividir as bobinas.') : `
              <div class="grid grid-4" style="gap:12px;margin-bottom:12px">
                <div class="kpi"><span class="k-label">Total</span><span class="k-value" style="font-size:22px">${fmt.n(r.totalSeals)}</span><span class="k-foot">selos · ${fmt.n(r.totalCards)} cartelas</span></div>
                <div class="kpi"><span class="k-label">Inspetores</span><span class="k-value" style="font-size:22px">${people.length}</span><span class="k-foot">ativos ${isManager() && d.team !== 'all' ? 'no time' : ''}</span></div>
                <div class="kpi"><span class="k-label">Média por inspetor</span><span class="k-value" style="font-size:22px">${fmt.n(r.perInspectorAvg)}</span><span class="k-foot">${fmt.n1(r.perInspectorAvg / perCard())} cartelas</span></div>
                <div class="kpi"><span class="k-label">Sobra</span><span class="k-value" style="font-size:22px">${fmt.n(r.leftover)}</span><span class="k-foot">selos que não fecham uma cartela</span></div>
              </div>
              <div class="table-wrap"><table class="data"><thead><tr><th>Nº</th><th>Inspetor</th>${isManager() ? '<th>Time</th>' : ''}<th class="r">Consumo/dia</th><th class="r">Estoque hoje</th><th class="r">Recebe</th><th class="r">Cobertura</th></tr></thead><tbody>
                ${r.rows.map((x) => `<tr style="cursor:default"><td>${esc(x.num || '—')}</td><td>${esc(x.name)}</td>${isManager() ? `<td class="muted">${esc(x.team)}</td>` : ''}<td class="r">${fmt.n(x.rate)}</td><td class="r">${fmt.n(x.stock)}</td><td class="r"><b>${fmt.n(x.cards)} cartela${x.cards === 1 ? '' : 's'}</b><br><span class="muted">${fmt.n(x.seals)} selos</span></td><td class="r">${cov(x.coverBefore)} → <b>${cov(x.coverAfter)}</b></td></tr>`).join('')}
                <tr class="dist-total" style="cursor:default"><td></td><td><b>Total</b></td>${isManager() ? '<td></td>' : ''}<td class="r">${fmt.n(people.reduce((a, x) => a + x.rate, 0))}</td><td class="r">${fmt.n(people.reduce((a, x) => a + x.stock, 0))}</td><td class="r"><b>${fmt.n(r.used / perCard())} cartelas</b><br><span class="muted">${fmt.n(r.used)} selos</span></td><td></td></tr>
              </tbody></table></div>
              <p class="hint" style="margin:8px 0 0">${{ consumption: 'Cada inspetor recebe na proporção do quanto usa por dia.', equal: 'Todos recebem a mesma quantidade de cartelas.', need: 'As cartelas vão primeiro para quem tem menos dias de selo. No fim, todos ficam com a cobertura mais parecida possível.' }[d.method]} Cobertura = dias úteis que o estoque dura.</p>`;
          };
          root.addEventListener('input', (e) => { const k = e.target.dataset?.d; if (!k) return; d[k] = e.target.value; drawDist(); });
          root.addEventListener('change', (e) => { const k = e.target.dataset?.d; if (!k) return; d[k] = e.target.value; drawDist(); });
          $('#d-copy', root).onclick = () => {
            if (!last) return;
            const lines = [`Divisão de ${d.rolls} bobina(s): ${fmt.n(last.totalSeals)} selos`, ...last.rows.map((x) => `${x.num || '—'} · ${x.name}: ${x.cards} cartelas (${fmt.n(x.seals)} selos)`), `Sobra: ${fmt.n(last.leftover)} selos`];
            copyText(lines.join('\n')).then((ok) => toast(ok ? 'Divisão copiada' : 'Não foi possível copiar'));
          };
          drawDist();
        }
      },
    };
  },

  // ======== Gestor ========
  painel() {
    const reqs = S.data.requests;
    const s = settings();
    const k = managerKpis(reqs);
    const inspectors = S.data.users.filter((u) => u.role === 'requester' && u.active !== false);
    const ests = inspectors.map((u) => ({ u, e: stockFor(u.id) }));
    const consumptionWeek = ests.reduce((a, x) => a + x.e.rate, 0) * s.workdaysPerWeek;
    const proj = demandProjection(reqs, s, Date.now(), consumptionWeek);
    const chart = weeklyChart(proj.series, proj.nextWeeks, proj.currentProjected);
    const next = proj.nextWeeks[0];
    const wf = workflowRolls(reqs, s);
    const hasOpen = new Set(reqs.filter((r) => OPEN_STATUSES.includes(r.status)).map((r) => r.userId));
    const risks = ests.filter((x) => x.e.canRequest && !hasOpen.has(x.u.id)).sort((a, b) => a.e.daysLeftWork - b.e.daysLeftWork);
    const upcoming = ests.filter((x) => !x.e.canRequest && x.e.reprintAt && x.e.reprintAt < Date.now() + 14 * DAY).sort((a, b) => a.e.reprintAt - b.e.reprintAt);
    const totalStock = ests.reduce((a, x) => a + x.e.stock, 0);
    const month4 = proj.nextWeeks.reduce((a, n) => a + n.qty, 0);
    const deliveredMonth = S.data.allDeliveries.filter((d) => d.at >= k.monthStart).reduce((a, d) => a + d.quantity, 0);
    return {
      title: 'Painel',
      sub: `${esc(s.plantName)} · ${inspectors.length} ${inspectors.length === 1 ? "inspetor ativo" : "inspetores ativos"} · atualizado ${fmt.rel(S.data.serverTime)}`,
      actions: `<button class="btn btn-primary btn-sm" data-go="aprovacoes">${icon('inbox')}Aprovar (${k.pendingCount})</button>`,
      html: `
      <div class="grid grid-4">
        <button class="card kpi" style="text-align:left;border:0;cursor:pointer" data-go="aprovacoes"><span class="k-label">Aguardando aprovação</span><span class="k-value">${k.pendingCount}</span><span class="k-foot">${fmtCards(k.pendingQty)}${k.emergencyPending ? ` · <b style="color:var(--bad)">${k.emergencyPending} emergencia${k.emergencyPending > 1 ? 'is' : 'l'}</b>` : ''}</span></button>
        <button class="card kpi" style="text-align:left;border:0;cursor:pointer" data-go="producao"><span class="k-label">Bobinas no workflow</span><span class="k-value">${fmt.n1(wf.rollsCommitted)}</span><span class="k-foot">${fmt.n1(wf.rollsPending)} pendentes · ${fmt.n1(wf.rollsToPrint)} a imprimir</span></button>
        <button class="card kpi" style="text-align:left;border:0;cursor:pointer" data-go="entregas"><span class="k-label">Entregue no mês</span><span class="k-value">${fmt.n(cardsOf(deliveredMonth))}<small>cartelas</small></span><span class="k-foot">${fmt.n(deliveredMonth)} selos · ${fmtRolls(deliveredMonth)}</span></button>
        <div class="card kpi"><span class="k-label">Tempo até decisão</span><span class="k-value">${fmt.hours(k.avgDecisionH)}</span><span class="k-foot">${fmt.pct(k.approvalRate)} aprovadas · ${fmt.pct(k.emergencyShare)} emergenciais</span></div>
      </div>
      <div class="grid grid-3">
        <section class="card span-2">
          <div class="card-head"><div><h3>Selos solicitados por semana</h3><div class="sub">12 semanas + previsão de 4 (Holt combinado ao consumo dos inspetores, faixa de 80%)</div></div>
            <div class="right legend"><span><i style="background:var(--brand-ink)"></i>solicitado</span><span><i style="background:var(--tint-soft);border:1.5px dashed var(--tint)"></i>previsão</span></div></div>
          ${chart.html}
        </section>
        <section class="card stack" style="align-content:start">
          <div class="card-head" style="margin:0"><h3>Bobinas necessárias</h3></div>
          <div class="kpi"><span class="k-value">${wf.rollsToBuy}<small>bobinas</small></span><span class="k-foot">para atender as solicitações pendentes e aprovadas</span></div>
          <dl class="kv small">
            <dt>Pendentes</dt><dd>${fmtCards(wf.pending)} · ${fmt.n1(wf.rollsPending)} bob.</dd>
            <dt>Aprovadas a imprimir</dt><dd>${fmtCards(wf.approved)} · ${fmt.n1(wf.rollsToPrint)} bob.</dd>
            <dt>Em impressão / prontas</dt><dd>${fmtCards(wf.printing + wf.ready)}</dd>
            <dt>Próxima semana (prev.)</dt><dd>${fmt.n(next.qty)} selos · ${fmt.n1(next.rolls)} bob.</dd>
            <dt>Próximas 4 semanas</dt><dd>${fmt.n(month4)} · <b>${rollsCeil(month4, s.sealsPerRoll)} bob.</b></dd>
            <dt>Consumo da equipe</dt><dd>${fmt.n(consumptionWeek)}/sem · ${fmt.n1(rollsFor(consumptionWeek, s.sealsPerRoll))} bob.</dd>
            <dt>Estoque com os inspetores</dt><dd>≈ ${fmt.n(totalStock)} selos</dd>
          </dl>
          <button class="btn btn-tint btn-sm" data-go="calculadora">${icon('counter')}Simular cenários</button>
        </section>
      </div>
      <div class="grid grid-2">
        <section>
          <div class="list-head">Na margem e sem pedido aberto</div>
          <div class="list">${risks.length ? risks.slice(0, 7).map(({ u, e }) => `<button class="row indent" data-action="openInspector" data-id="${u.id}">${miniSeal(u.inspectorNumber)}<div class="grow"><div class="t1">${esc(u.name)}</div><div class="t2">≈ ${fmt.n(e.stock)} selos · acaba ${e.depletionAt ? fmt.date(e.depletionAt) : '—'}</div></div><div class="end">${levelPill(e.level)}</div>${icon('chevron', 'chev')}</button>`).join('')
            : empty('checkCircle', 'Ninguém em risco', 'Quem atingiu a margem já tem pedido em andamento.')}</div>
        </section>
        <section>
          <div class="list-head">Reimpressões previstas (14 dias)</div>
          <div class="list">${upcoming.length ? upcoming.slice(0, 7).map(({ u, e }) => `<button class="row indent" data-action="openInspector" data-id="${u.id}">${miniSeal(u.inspectorNumber)}<div class="grow"><div class="t1">${esc(u.name)}</div><div class="t2">≈ ${fmt.n(e.stock)} selos · margem ${fmt.n(e.reprintPoint)}</div></div><div class="end"><b class="small">${dateLong(e.reprintAt)}</b><span class="small muted">acaba ${fmt.date(e.depletionAt)}</span></div>${icon('chevron', 'chev')}</button>`).join('')
            : empty('clock', 'Nenhuma reimpressão próxima', '')}</div>
        </section>
      </div>
      <section><div class="list-head">Últimas solicitações</div><div class="list">${reqs.slice(0, 6).map((r) => requestRow(r, { showUser: true })).join('')}</div></section>`,
      mount(root) { bindChart(root, chart); },
    };
  },

  aprovacoes() {
    const pend = S.data.requests.filter((r) => r.status === 'pending').sort((a, b) => isEmergency(b) - isEmergency(a) || a.createdAt - b.createdAt);
    S.approveSel = new Set([...S.approveSel].filter((id) => pend.some((r) => r.id === id)));
    const cards = pend.map((r) => {
      const e = stockFor(r.userId);
      const an = requestAnomaly(r, S.data.requests);
      const cover = e.rate > 0 ? (e.stock + r.quantity) / e.rate : 0;
      return `<article class="card stack" style="gap:14px;${isEmergency(r) ? 'box-shadow:inset 3px 0 0 var(--bad), var(--shadow-1)' : ''}">
        <div class="flex" style="align-items:flex-start">
          <label class="flex" style="gap:10px;cursor:pointer"><input type="checkbox" data-sel="${r.id}" ${S.approveSel.has(r.id) ? 'checked' : ''} style="width:20px;height:20px" aria-label="Selecionar ${esc(r.code)}">${miniSeal(r.inspectorNumber)}</label>
          <div style="flex:1;min-width:0"><div style="font-weight:650">${esc(r.userName)}</div><div class="small muted">${esc(r.code)} · ${esc(r.sector)}${shiftLabel(r.shift) ? ` · ${esc(shiftLabel(r.shift))}` : ''}</div>
            <div class="small" style="margin-top:2px">${fmt.dt(r.createdAt)} · solicitado por ${esc(r.requestedByName || r.userName)}</div></div>
          <div class="flex">${emergPill(r)}${!isEmergency(r) ? '<span class="pill neutral">Normal</span>' : ''}${an?.flag ? `<span class="pill level-warning">${icon('alert')}Acima do padrão</span>` : ''}</div>
        </div>
        ${isEmergency(r) && r.justification ? `<div class="notice bad">${icon('bolt')}<span><b>Justificativa${r.extraordinary ? ' (fora da margem)' : ''}:</b> ${esc(r.justification)}</span></div>` : ''}
        <div class="grid grid-4" style="gap:10px">
          <div class="kpi"><span class="k-label">Pedido</span><span class="k-value" style="font-size:24px">${fmt.n(cardsOf(r.quantity))}<small>cartelas</small></span><span class="k-foot">${fmt.n(r.quantity)} selos</span></div>
          <div class="kpi"><span class="k-label">Estoque est.</span><span class="k-value" style="font-size:24px">${fmt.n(e.stock)}</span><span class="k-foot">margem ${fmt.n(e.reprintPoint)}</span></div>
          <div class="kpi"><span class="k-label">Sugerido</span><span class="k-value" style="font-size:24px">${fmt.n(cardsOf(e.suggested))}<small>cartelas</small></span><span class="k-foot">${fmt.n(e.rate)} selos/dia</span></div>
          <div class="kpi"><span class="k-label">Cobertura</span><span class="k-value" style="font-size:24px">${fmt.n(cover)}<small>d</small></span><span class="k-foot">acaba ${e.depletionAt ? fmt.date(e.depletionAt) : '—'}</span></div>
        </div>
        ${r.notes ? `<div class="notice info">${icon('info')}<span>“${esc(r.notes)}”</span></div>` : ''}
        <div class="small muted">Motivo: ${esc(REASONS[r.reason] || r.reason)}${r.neededBy ? ` · precisa até ${fmt.dateY(new Date(r.neededBy + 'T12:00').getTime())}` : ''}</div>
        <div class="flex" style="justify-content:flex-end">
          <button class="btn btn-danger btn-sm" data-action="decline" data-id="${r.id}">${icon('x')}Recusar</button>
          <button class="btn btn-tint btn-sm" data-action="approveAdjust" data-id="${r.id}">${icon('edit')}Ajustar</button>
          <button class="btn btn-ok btn-sm" data-action="approve" data-id="${r.id}">${icon('check')}Aprovar ${fmtCards(r.quantity)}</button>
        </div>
      </article>`;
    }).join('');
    return {
      title: 'Aprovações',
      sub: pend.length ? `${pend.length} solicitações aguardando decisão. Emergenciais primeiro, depois as mais antigas.` : 'Fila vazia.',
      actions: pend.length ? `<button class="btn btn-ok btn-sm" data-action="approveSelected" ${S.approveSel.size ? '' : 'disabled'} id="ap-sel">${icon('check')}Aprovar selecionadas${S.approveSel.size ? ` (${S.approveSel.size})` : ''}</button>` : '',
      html: pend.length ? `<div class="flex"><button class="btn btn-sm" data-action="selectSafe">Selecionar normais sem alerta</button><span class="hint">Emergenciais e pedidos “acima do padrão” (mais de 2 desvios acima da média do inspetor) ficam fora da seleção automática.</span></div><div class="grid" style="gap:14px">${cards}</div>`
        : `<div class="card">${empty('checkCircle', 'Tudo em dia', 'Novas solicitações aparecem aqui e no sino de notificações.')}</div>`,
      mount(root) {
        root.addEventListener('change', (e) => {
          const c = e.target.closest('[data-sel]'); if (!c) return;
          c.checked ? S.approveSel.add(c.dataset.sel) : S.approveSel.delete(c.dataset.sel);
          const b = $('#ap-sel'); if (b) { b.disabled = !S.approveSel.size; b.innerHTML = `${icon('check')}Aprovar selecionadas${S.approveSel.size ? ` (${S.approveSel.size})` : ''}`; }
        });
      },
    };
  },

  producao() {
    const s = settings();
    const cols = [['approved', 'Aprovadas · imprimir'], ['printing', 'Em impressão'], ['ready', 'Prontas para retirada']];
    const by = (st) => S.data.requests.filter((r) => r.status === st).sort((a, b) => isEmergency(b) - isEmergency(a) || a.decidedAt - b.decidedAt);
    const approved = by('approved');
    S.prodSel = new Set([...S.prodSel].filter((id) => id === '__none__' || approved.some((r) => r.id === id)));
    if (!S.prodSel.size) approved.forEach((r) => S.prodSel.add(r.id));
    const sel = approved.filter((r) => S.prodSel.has(r.id));
    const selQty = sel.reduce((a, r) => a + deliveredQty(r), 0);
    const col = (st, label) => {
      const items = by(st);
      const next = { approved: ['printing', 'Impressa'], printing: ['ready', 'Pronta'], ready: ['delivered', 'Entregar'] }[st];
      return `<section><div class="list-head flex between"><span>${label}</span><span class="badge" style="background:var(--tint)">${items.length}</span></div>
        <div class="list">${items.length ? items.map((r) => `<div class="row indent">
          ${st === 'approved' ? `<input type="checkbox" data-psel="${r.id}" ${S.prodSel.has(r.id) ? 'checked' : ''} style="width:20px;height:20px;flex:none" aria-label="Incluir ${esc(r.code)} na impressão">` : ''}
          ${miniSeal(r.inspectorNumber)}<button class="grow" style="border:0;background:none;text-align:left;padding:0;cursor:pointer;min-width:0;color:inherit" data-action="openRequest" data-id="${r.id}"><div class="t1">${esc(r.userName)} ${isEmergency(r) ? `<span style="color:var(--bad)">${icon('bolt', 'chev')}</span>` : ''}</div><div class="t2">${fmtCards(deliveredQty(r))} · ${fmt.n1(rollsFor(deliveredQty(r), s.sealsPerRoll))} bob. · ${esc(r.code)}</div></button>
          <button class="btn btn-tint btn-sm" data-action="advance" data-id="${r.id}" data-to="${next[0]}">${next[1]}</button></div>`).join('') : `<div class="empty small" style="padding:22px">Nada nesta etapa</div>`}</div></section>`;
    };
    return {
      title: 'Produção',
      sub: `Ordem de impressão das cartelas aprovadas e acompanhamento até a entrega. Bobina de ${fmt.n(s.sealsPerRoll)} selos = ${fmt.n(cardsForRoll())} cartelas.`,
      actions: approved.length ? `<button class="btn btn-primary btn-sm" data-action="printOrder">${icon('printer')}Ordem de impressão</button>` : '',
      html: `
      ${approved.length ? `<div class="card flex between"><div><b>${sel.length} de ${approved.length} solicitações selecionadas</b><div class="muted small">${fmtCards(selQty)} · ${fmt.n(selQty)} selos · ${fmt.n1(rollsFor(selQty, s.sealsPerRoll))} bobinas</div></div><button class="btn btn-primary" data-action="printOrder">${icon('printer')}Gerar ordem de impressão</button></div>` : ''}
      <div class="grid grid-3">${cols.map(([st, l]) => col(st, l)).join('')}</div>`,
      mount(root) {
        root.addEventListener('change', (e) => { const c = e.target.closest('[data-psel]'); if (!c) return; S.prodSel.delete('__none__'); c.checked ? S.prodSel.add(c.dataset.psel) : S.prodSel.delete(c.dataset.psel); if (!S.prodSel.size) S.prodSel.add('__none__'); renderSoft(); });
      },
    };
  },

  historico() {
    const f = S.filters;
    const s = settings();
    const since = f.period === 'all' ? 0 : Date.now() - Number(f.period) * DAY;
    const q = f.q.trim().toLowerCase();
    const rows = S.data.requests.filter((r) => (f.status === 'all' || r.status === f.status) && (f.emerg === 'all' || (f.emerg === 'yes') === isEmergency(r)) && r.createdAt >= since && (!q || `${r.code} ${r.userName} ${r.inspectorNumber} ${r.matricula} ${r.sector} ${r.requestedByName || ''}`.toLowerCase().includes(q)));
    const valid = rows.filter((r) => !['declined', 'cancelled'].includes(r.status));
    const tot = valid.reduce((a, r) => a + deliveredQty(r), 0);
    const bySector = {};
    valid.forEach((r) => { bySector[r.sector] = (bySector[r.sector] || 0) + deliveredQty(r); });
    const sectors = Object.entries(bySector).sort((a, b) => b[1] - a[1]);
    const maxSec = Math.max(1, ...sectors.map((x) => x[1]));
    return {
      title: 'Histórico',
      sub: `${rows.length} solicitações · ${fmtCards(tot)} · ${fmt.n1(rollsFor(tot, s.sealsPerRoll))} bobinas · ${rows.filter(isEmergency).length} emergenciais`,
      actions: `<button class="btn btn-sm" data-action="exportCsv">${icon('download')}CSV</button>`,
      html: `
      <div class="toolbar">
        <div class="search">${icon('search')}<input class="input" id="h-q" placeholder="Buscar por nome, nº, código, setor ou solicitante" value="${esc(f.q)}"></div>
        <select class="input" id="h-st" style="width:auto;min-height:40px"><option value="all">Todos os status</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <select class="input" id="h-em" style="width:auto;min-height:40px"><option value="all">Normais e emergenciais</option><option value="yes" ${f.emerg === 'yes' ? 'selected' : ''}>Só emergenciais</option><option value="no" ${f.emerg === 'no' ? 'selected' : ''}>Só normais</option></select>
        <div class="segmented">${[['30', '30 d'], ['90', '90 d'], ['365', '1 ano'], ['all', 'Tudo']].map(([k, l]) => `<button data-action="period" data-v="${k}" aria-pressed="${f.period === k}">${l}</button>`).join('')}</div>
      </div>
      <section class="card">
        <div class="card-head"><h3>Cartelas por setor</h3><span class="sub">no período filtrado</span></div>
        <div class="stack" style="gap:8px">${sectors.map(([sec, v]) => `<div style="display:grid;grid-template-columns:minmax(110px,180px) 1fr auto;gap:12px;align-items:center" class="small"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(sec)}</span><div style="height:10px;border-radius:5px;background:color-mix(in srgb,var(--fg) 6%,transparent)"><div style="height:100%;width:${(v / maxSec) * 100}%;background:var(--brand-ink);border-radius:5px"></div></div><b class="num">${fmt.n(cardsOf(v))}</b></div>`).join('') || '<span class="muted small">Sem dados</span>'}</div>
      </section>
      <div class="table-wrap"><table class="data"><thead><tr><th>Data e hora</th><th>Código</th><th>Solicitante</th><th>Inspetor</th><th>Nº</th><th class="r">Cartelas</th><th class="r">Selos</th><th class="r">Bobinas</th><th>Emergencial</th><th>Status</th><th>Decisão</th></tr></thead>
        <tbody>${rows.slice(0, 500).map((r) => `<tr data-action="openRequest" data-id="${r.id}"><td>${fmt.dt(r.createdAt)}</td><td>${esc(r.code)}</td><td>${esc(r.requestedByName || r.userName)}</td><td>${esc(r.userName)}</td><td>${esc(r.inspectorNumber)}</td><td class="r">${fmt.n1(cardsOf(deliveredQty(r)))}</td><td class="r">${fmt.n(deliveredQty(r))}</td><td class="r">${fmt.n1(rollsFor(deliveredQty(r), s.sealsPerRoll))}</td><td>${isEmergency(r) ? '<span class="pill urgent">Sim</span>' : '<span class="muted">Não</span>'}</td><td>${pill(r.status)}</td><td>${r.decidedAt ? `${esc(r.decidedByName || '')} · ${fmt.hours((r.decidedAt - r.createdAt) / 3600000)}` : '—'}</td></tr>`).join('')}</tbody></table>
        ${rows.length ? '' : empty('search', 'Nenhum resultado', 'Ajuste a busca ou o período.')}</div>`,
      mount(root) {
        let t; $('#h-q', root).addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { f.q = e.target.value; renderSoft(); const i = $('#h-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); });
        $('#h-st', root).addEventListener('change', (e) => { f.status = e.target.value; renderSoft(); });
        $('#h-em', root).addEventListener('change', (e) => { f.emerg = e.target.value; renderSoft(); });
      },
    };
  },

  entregas() {
    const s = settings();
    const p = S.delivPeriod;
    const since = p === 'all' ? 0 : Date.now() - Number(p) * DAY;
    const inspectors = S.data.users.filter((u) => u.role === 'requester').sort((a, b) => (Number(a.inspectorNumber) || 0) - (Number(b.inspectorNumber) || 0));
    const ds = S.data.allDeliveries.filter((d) => d.at >= since);
    const rows = inspectors.map((u) => {
      const mine = ds.filter((d) => d.userId === u.id).sort((a, b) => b.at - a.at);
      return { u, total: mine.reduce((a, d) => a + d.quantity, 0), n: mine.length, last: mine[0], e: stockFor(u.id) };
    });
    const grand = rows.reduce((a, r) => a + r.total, 0);
    const recent = S.data.allDeliveries.slice().sort((a, b) => b.at - a.at).slice(0, 25);
    return {
      title: 'Levantamento de entregas',
      sub: `Quantidade entregue a cada colaborador. ${fmtCards(grand)} (${fmt.n(grand)} selos · ${fmtRolls(grand)}) no período.`,
      actions: `<button class="btn btn-primary btn-sm" data-action="newDelivery">${icon('plus')}Registrar entrega</button>`,
      html: `
      <div class="toolbar"><div class="segmented">${[['30', '30 d'], ['90', '90 d'], ['365', '1 ano'], ['all', 'Tudo']].map(([k, l]) => `<button data-action="delivPeriod" data-v="${k}" aria-pressed="${p === k}">${l}</button>`).join('')}</div>
        <span class="hint">Entregas pelo fluxo de solicitação entram sozinhas. Use “Registrar entrega” para entregas feitas fora do sistema.</span></div>
      <div class="table-wrap"><table class="data"><thead><tr><th>Nº</th><th>Colaborador</th><th class="r">Cartelas</th><th class="r">Selos</th><th class="r">Entregas</th><th>Última entrega</th><th class="r">Estoque est.</th><th>Reimpressão</th><th>Acaba</th><th></th></tr></thead><tbody>
        ${rows.map(({ u, total, n, last, e }) => `<tr data-action="openInspector" data-id="${u.id}"><td>${miniSeal(u.inspectorNumber)}</td><td><b>${esc(u.name)}</b><div class="small muted">mat. ${esc(u.matricula)}</div></td><td class="r">${fmt.n1(cardsOf(total))}</td><td class="r">${fmt.n(total)}</td><td class="r">${n}</td><td>${last ? `${fmt.dt(last.at)}<div class="small muted">${fmtCards(last.quantity)}</div>` : '—'}</td><td class="r">${fmt.n(e.stock)}</td><td>${e.canRequest ? '<span class="pill level-warning">Agora</span>' : fmt.date(e.reprintAt)}</td><td>${e.depletionAt ? fmt.date(e.depletionAt) : '—'}</td>
          <td><button class="btn btn-tint btn-sm" data-action="newDelivery" data-uid="${u.id}">${icon('plus')}Entrega</button></td></tr>`).join('')}
      </tbody></table></div>
      <div class="list-head">Últimos registros</div>
      <div class="list">${recent.map((d) => { const u = S.data.users.find((x) => x.id === d.userId); return `<div class="row indent">${miniSeal(d.inspectorNumber || u?.inspectorNumber)}<div class="grow"><div class="t1">${esc(d.userName || u?.name || '—')} · ${fmtCards(d.quantity)}</div><div class="t2">${fmt.dt(d.at)} · ${fmt.n(d.quantity)} selos · ${d.requestId ? `pelo fluxo${d.requestCode ? ` (${esc(d.requestCode)})` : ''}` : `registro manual${d.byName ? ` de ${esc(d.byName)}` : ''}`}${d.note ? ` · ${esc(d.note)}` : ''}</div></div>${!String(d.id).startsWith('r-') ? `<button class="btn btn-icon btn-sm" data-action="deleteRecord" data-kind="delivery" data-id="${d.id}" aria-label="Excluir registro" title="Excluir registro">${icon('trash')}</button>` : ''}</div>`; }).join('') || empty('box', 'Nenhuma entrega', '')}</div>`,
    };
  },

  inspetores() {
    const s = settings();
    const all = S.data.users.filter((u) => u.role === 'requester');
    const byNum = (a, b) => (Number(a.inspectorNumber) || 0) - (Number(b.inspectorNumber) || 0);
    const q = (S.filters.uq || '').toLowerCase();
    const team = isManager() ? (S.filters.team || 'all') : 'all';
    const inTeam = (u) => team === 'all' || (team === 'direct' ? !admins().some((a) => a.id === u.ownerId) : u.ownerId === team);
    const shown = all.filter(inTeam).filter((u) => !q || `${u.name} ${u.matricula} ${u.inspectorNumber} ${u.sector} ${shiftLabel(u.shift)}`.toLowerCase().includes(q)).sort(byNum);
    const weeks = (uid) => weeklyDemand(S.data.requests.filter((r) => r.userId === uid), 8).map((w) => w.qty);
    const used = new Set(all.map((u) => u.inspectorNumber).filter(Boolean).map(Number));
    const minN = Math.min(100, ...[...used]);
    const maxN = Math.max(minN + 40, ...used) + 4;
    const nextFree = (() => { for (let n = minN || 1; n < 99999; n++) if (!used.has(n)) return n; return ''; })();
    const row = (u) => { const e = stockFor(u.id); const color = e.level === 'critical' ? 'var(--bad)' : e.level === 'warning' ? 'var(--warn)' : 'var(--seal)'; return `<tr data-action="openInspector" data-id="${u.id}">
        <td>${miniSeal(u.inspectorNumber)}</td>
        <td><b>${esc(u.name)}</b>${u.active === false ? ' <span class="pill cancelled">Inativo</span>' : ''}${u.locked ? ' <span class="pill declined">Bloqueado</span>' : ''}${u.mustChangePassword ? ' <span class="pill pending">Senha provisória</span>' : ''}</td>
        <td>${esc(u.matricula)}</td><td>${esc(u.sector || '—')}${shiftLabel(u.shift) ? ` · ${esc(shiftLabel(u.shift))}` : ''}</td>
        <td class="r"><div class="flex" style="justify-content:flex-end;flex-wrap:nowrap"><span>${fmt.n(e.stock)}</span><div class="meter"><i style="width:${Math.min(100, (e.stock / s.sealsPerRoll) * 100)}%;background:${color}"></i></div></div></td>
        <td>${e.canRequest ? '<b>Agora</b>' : fmt.date(e.reprintAt)}</td><td>${e.depletionAt ? fmt.date(e.depletionAt) : '—'}</td>
        <td>${sparkline(weeks(u.id))}</td>
        <td>${levelPill(e.level)}</td><td>${fmt.rel(u.lastLoginAt)}</td></tr>`; };
    const head = `<thead><tr><th>Nº</th><th>Nome</th><th>Matrícula</th><th>Setor · turno</th><th class="r">Estoque est.</th><th>Reimpressão</th><th>Acaba</th><th>8 semanas</th><th>Situação</th><th>Último acesso</th></tr></thead>`;
    // gestor: um bloco por responsável (cada ADM e o gestor direto)
    let body;
    if (isManager() && team === 'all') {
      const groups = [...admins().map((a) => ({ key: a.id, title: `Time de ${a.name}`, sub: `ADM · matrícula ${a.matricula}${shiftLabel(a.shift) ? ` · ${shiftLabel(a.shift)}` : ''}`, list: shown.filter((u) => u.ownerId === a.id) })),
        { key: 'direct', title: 'Direto com o gestor', sub: 'Inspetores sem ADM responsável', list: shown.filter((u) => !admins().some((a) => a.id === u.ownerId)) }].filter((g) => g.list.length);
      body = groups.map((g) => `<tbody><tr class="group-row"><td colspan="10"><div class="flex between"><span><b>${esc(g.title)}</b> <span class="muted small">· ${esc(g.sub)} · ${g.list.length} inspetor${g.list.length === 1 ? '' : 'es'}</span></span>${g.key !== 'direct' ? `<button class="btn btn-sm btn-plain" data-action="openAdmin" data-id="${g.key}">Ver ADM</button>` : ''}</div></td></tr>${g.list.map(row).join('')}</tbody>`).join('');
    } else body = `<tbody>${shown.map(row).join('')}</tbody>`;
    const table = `<div class="table-wrap"><table class="data">${head}${body}</table></div>${shown.length ? '' : empty('people', 'Nenhum inspetor aqui', isAdmin() ? 'Cadastre o primeiro inspetor do seu time.' : 'Ajuste a busca ou o filtro de time.')}`;
    const numbers = `<section class="card"><div class="card-head"><h3>Mapa de números</h3><span class="sub">${used.size} em uso${isAdmin() ? ' no seu time' : ''} · próximo livre: <b>${nextFree}</b></span></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(64px,1fr));gap:12px">${Array.from({ length: maxN - minN + 1 }, (_, i) => minN + i).map((n) => { const u = all.find((x) => Number(x.inspectorNumber) === n); return u ? `<button style="border:0;background:none;cursor:pointer;display:grid;justify-items:center;gap:4px;padding:0;opacity:${u.active === false ? 0.4 : 1};color:var(--fg)" data-action="openInspector" data-id="${u.id}" title="${esc(u.name)}">${sealSVG(n, 56, s.sealColor, { label: '' })}<span class="small" style="max-width:64px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(u.name.split(' ')[0])}</span></button>` : `<button style="border:0;background:none;cursor:pointer;display:grid;justify-items:center;gap:4px;padding:0" data-action="newUser" data-num="${n}" title="Livre — cadastrar"><div style="width:56px;height:56px;border-radius:50%;border:2px dashed var(--sep-strong);display:grid;place-items:center;color:var(--fg-3);font-weight:700;font-size:13px">${n}</div><span class="small muted">livre</span></button>`; }).join('')}</div>
      ${isAdmin() ? '<p class="hint" style="margin:12px 0 0">O mapa mostra só o seu time. Se um número já for de outro time, o sistema avisa ao salvar.</p>' : ''}</section>`;
    const teamSel = isManager() ? `<select class="input" id="u-team" style="width:auto;min-width:200px"><option value="all">Todos os times</option>${admins().map((a) => `<option value="${a.id}" ${team === a.id ? 'selected' : ''}>Time de ${esc(a.name)}</option>`).join('')}<option value="direct" ${team === 'direct' ? 'selected' : ''}>Direto com o gestor</option></select>` : '';
    return {
      title: isAdmin() ? 'Meu time' : 'Inspetores',
      sub: isAdmin() ? `${all.length} inspetor${all.length === 1 ? '' : 'es'} cadastrados por você` : `${all.length} inspetores (planejado: ${s.inspectorsPlanned}) · ${admins().length} ADM${admins().length === 1 ? '' : 's'}`,
      actions: `<button class="btn btn-primary btn-sm" data-action="newUser" data-num="${nextFree}">${icon('plus')}Novo inspetor</button>`,
      html: `<div class="toolbar"><div class="search">${icon('search')}<input class="input" id="u-q" placeholder="Buscar por nome, matrícula, número, setor ou turno" value="${esc(S.filters.uq || '')}"></div>${teamSel}
        <div class="segmented"><button data-action="inspView" data-v="list" aria-pressed="${S.inspView === 'list'}">Lista</button><button data-action="inspView" data-v="numbers" aria-pressed="${S.inspView === 'numbers'}">Números</button></div></div>
        ${S.inspView === 'list' ? table : numbers}`,
      mount(root) {
        let t; $('#u-q', root)?.addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { S.filters.uq = e.target.value; renderSoft(); const x = $('#u-q'); x.focus(); x.setSelectionRange(x.value.length, x.value.length); }, 250); });
        $('#u-team', root)?.addEventListener('change', (e) => { S.filters.team = e.target.value; renderSoft(); });
      },
    };
  },

  // ======== Aba de ADMs (só gestor) ========
  adms() {
    const s = settings();
    const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
    const insp = S.data.users.filter((u) => u.role === 'requester');
    const mgrs = S.data.users.filter((u) => u.role === 'manager');
    const block = (a) => {
      const team = insp.filter((u) => u.ownerId === a.id).sort((x, y) => (Number(x.inspectorNumber) || 0) - (Number(y.inspectorNumber) || 0));
      const ids = new Set(team.map((u) => u.id));
      const pend = S.data.requests.filter((r) => ids.has(r.userId) && r.status === 'pending').length;
      const month = S.data.allDeliveries.filter((d) => ids.has(d.userId) && d.at >= monthStart.getTime()).reduce((x, d) => x + d.quantity, 0);
      const ests = team.map((u) => ({ u, e: stockFor(u.id) }));
      const crit = ests.filter((x) => x.e.level === 'critical').length;
      return `<section class="card" style="padding:0;overflow:hidden">
        <div class="flex between" style="padding:18px 20px;gap:14px;flex-wrap:wrap;border-bottom:1px solid var(--sep)">
          <div class="flex" style="gap:14px"><div class="avatar">${esc(initials(a.name))}</div><div><div style="font-weight:650;font-size:17px">${esc(a.name)}${a.active === false ? ' <span class="pill cancelled">Inativo</span>' : ''}${a.mustChangePassword ? ' <span class="pill pending">Senha provisória</span>' : ''}</div><div class="small muted">ADM · matrícula ${esc(a.matricula)}${shiftLabel(a.shift) ? ` · ${esc(shiftLabel(a.shift))}` : ''} · último acesso ${fmt.rel(a.lastLoginAt)}</div></div></div>
          <div class="chip-row" style="margin:0"><button class="btn btn-sm btn-tint" data-action="newUser" data-owner="${a.id}">${icon('plus')}Inspetor no time</button><button class="btn btn-sm" data-action="openInspector" data-id="${a.id}">${icon('edit')}Gerir ADM</button></div>
        </div>
        <div class="grid grid-4" style="gap:0;border-bottom:1px solid var(--sep)">
          <div class="kpi" style="padding:14px 20px"><span class="k-label">Inspetores</span><span class="k-value" style="font-size:22px">${team.length}</span></div>
          <div class="kpi" style="padding:14px 20px"><span class="k-label">Aguardando aprovação</span><span class="k-value" style="font-size:22px">${pend}</span></div>
          <div class="kpi" style="padding:14px 20px"><span class="k-label">Entregue no mês</span><span class="k-value" style="font-size:22px">${fmt.n(cardsOf(month))}<small>cartelas</small></span></div>
          <div class="kpi" style="padding:14px 20px"><span class="k-label">Críticos</span><span class="k-value" style="font-size:22px;${crit ? 'color:var(--bad)' : ''}">${crit}</span></div>
        </div>
        ${team.length ? `<div class="list" style="box-shadow:none;border-radius:0">${ests.map(({ u, e }) => `<button class="row indent" data-action="openInspector" data-id="${u.id}">${miniSeal(u.inspectorNumber)}<div class="grow"><div class="t1">${esc(u.name)}</div><div class="t2">mat. ${esc(u.matricula)} · ${esc(u.sector || '—')}${shiftLabel(u.shift) ? ` · ${esc(shiftLabel(u.shift))}` : ''} · ≈ ${fmt.n(e.stock)} selos</div></div><div class="end">${levelPill(e.level)}</div>${icon('chevron', 'chev')}</button>`).join('')}</div>` : `<div class="muted small" style="padding:16px 20px">Nenhum inspetor cadastrado por este ADM.</div>`}
      </section>`;
    };
    const direct = insp.filter((u) => !admins().some((a) => a.id === u.ownerId));
    return {
      title: 'ADMs',
      sub: `${admins().length} ADM${admins().length === 1 ? '' : 's'} · cada ADM vê e gere só os inspetores que cadastrou · você vê todos`,
      actions: `<button class="btn btn-primary btn-sm" data-action="newAdmin">${icon('plus')}Novo ADM</button>`,
      html: `
        ${admins().length ? admins().map(block).join('') : `<section class="card">${empty('key', 'Nenhum ADM ainda', 'Crie um ADM para cada responsável de turno. Ele cadastra e gere o próprio time de inspeção.')}</section>`}
        <div class="list-head">Direto com o gestor · ${direct.length}</div>
        <div class="list">${direct.map((u) => `<button class="row indent" data-action="openInspector" data-id="${u.id}">${miniSeal(u.inspectorNumber)}<div class="grow"><div class="t1">${esc(u.name)}</div><div class="t2">mat. ${esc(u.matricula)} · ${esc(u.sector || '—')}${shiftLabel(u.shift) ? ` · ${esc(shiftLabel(u.shift))}` : ''}</div></div>${icon('chevron', 'chev')}</button>`).join('') || `<div class="row"><div class="grow t2">Nenhum inspetor sem ADM.</div></div>`}</div>
        <div class="list-head">Gestores · ${mgrs.length}</div>
        <div class="list">${mgrs.map((u) => `<button class="row indent" data-action="openInspector" data-id="${u.id}"><div class="avatar">${esc(initials(u.name))}</div><div class="grow"><div class="t1">${esc(u.name)}${u.id === S.data.user.id ? ' <span class="muted small">(você)</span>' : ''}</div><div class="t2">Gestor · matrícula ${esc(u.matricula)} · último acesso ${fmt.rel(u.lastLoginAt)}</div></div>${icon('chevron', 'chev')}</button>`).join('')}</div>
        <div class="list"><button class="row" data-action="newManager">${icon('plus', 'chev')}<div class="grow"><div class="t1">Novo gestor</div><div class="t2">Acesso total, igual ao seu</div></div></button></div>`,
    };
  },

  configuracoes() {
    const s = settings();
    const m = consumptionModel(s);
    const f = (id, label, val, hint = '', attrs = 'inputmode="decimal"') => `<div class="field"><label for="st-${id}">${label}</label><input class="input" id="st-${id}" name="${id}" value="${esc(val)}" ${attrs}>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
    return {
      title: 'Parâmetros',
      sub: 'Valores usados nos cálculos de consumo, margem de segurança, reimpressão, cartelas e bobinas.',
      html: `
      <form id="st-form" class="grid grid-2">
        <section class="card stack">
          <div class="card-head"><h3>Linha e consumo</h3></div>
          <div class="grid grid-2" style="gap:12px">${f('taktPerHour', 'Takt da linha (produtos/h)', s.taktPerHour)}${f('opTimeSec', 'Tempo de operação (s)', s.opTimeSec)}</div>
          <div class="grid grid-2" style="gap:12px">${f('rotationHours', 'Rodízio (h em cada posto)', s.rotationHours)}${f('sealsPerProduct', 'Selos por produto', s.sealsPerProduct)}</div>
          <div class="grid grid-3" style="gap:12px">${f('postsMin', 'Postos/dia mín.', s.postsMin)}${f('postsAvg', 'Média', s.postsAvg)}${f('postsMax', 'Máx. (até 3)', s.postsMax)}</div>
          <div class="grid grid-2" style="gap:12px">${f('inspectorsPlanned', 'Inspetores (planejado)', s.inspectorsPlanned)}${f('workdaysPerWeek', 'Dias úteis por semana', s.workdaysPerWeek)}</div>
          <div class="notice info">${icon('info')}<span>Consumo teórico por inspetor: <b>${fmt.n(m.dailyAvg)}</b> selos/dia (${fmt.n(m.dailyMin)} a ${fmt.n(m.dailyMax)}). O sistema começa por esse valor e ajusta com as contagens e entregas de cada pessoa, sem passar do máximo.</span></div>
        </section>
        <section class="card stack">
          <div class="card-head"><h3>Margem de segurança e pedidos</h3></div>
          <div class="field"><span class="label">Tipo de margem</span><div class="segmented">${[['auto', 'Automática'], ['days', 'Dias'], ['seals', 'Selos'], ['percent', '% bobina']].map(([k, l]) => `<button type="button" data-st="${k}" aria-pressed="${s.safetyType === k}">${l}</button>`).join('')}</div><input type="hidden" name="safetyType" id="st-safetyType" value="${esc(s.safetyType)}"></div>
          <div class="grid grid-2" style="gap:12px">${f('serviceLevel', 'Nível de serviço (%)', s.serviceLevel, 'Margem automática = z(nível) × variação diária do consumo × √prazo.')}${f('rollsPerWeek', 'Bobinas recebidas por semana', s.rollsPerWeek, `Cota semanal ≈ ${fmt.n(Math.round(weeklyShare(s)))} selos por inspetor; o ponto de reimpressão automático não passa dela.`)}</div>
          ${f('safetyValue', 'Valor da margem manual', s.safetyValue, 'Usado nos tipos Dias, Selos e % da bobina. O inspetor só pode pedir pelo fluxo normal quando o estoque estimado chegar a: consumo × prazo + margem.')}
          <div class="grid grid-2" style="gap:12px">${f('leadTimeDays', 'Prazo de entrega (dias úteis)', s.leadTimeDays)}${f('coverageDays', 'Cobertura de cada pedido (dias)', s.coverageDays)}</div>
          <div class="grid grid-2" style="gap:12px">${f('sealsPerCard', 'Selos por cartela', perCard(), 'Os pedidos são feitos em cartelas.')}${f('maxPerRequest', 'Máximo por solicitação (selos)', s.maxPerRequest)}</div>
        </section>
        <section class="card stack">
          <div class="card-head"><h3>Bobina e selo</h3></div>
          <div class="grid grid-2" style="gap:12px">${f('sealsPerRoll', 'Selos por bobina', s.sealsPerRoll, `= ${fmt.n(cardsForRoll())} cartelas`)}${f('costPerRoll', 'Custo por bobina (R$)', s.costPerRoll)}</div>
          <div class="flex" style="gap:18px"><div id="st-prev">${sealSVG('117', 96, s.sealColor)}</div><div class="field" style="flex:1"><label for="st-sealColor">Cor do selo</label><input class="input" type="color" id="st-sealColor" name="sealColor" value="${esc(s.sealColor)}" style="height:46px;padding:4px"></div></div>
          <div class="grid grid-2" style="gap:12px">${f('sealDiameterMm', 'Diâmetro (mm)', s.sealDiameterMm)}${f('plantName', 'Nome da unidade', s.plantName, '', '')}</div>
        </section>
        <section class="card stack" style="align-content:start">
          <div class="card-head"><h3>Backup</h3></div>
          <p class="muted small" style="margin:0">Exporta cadastros, solicitações, entregas, contagens e auditoria em JSON.</p>
          <button type="button" class="btn" data-action="backup">${icon('download')}Exportar backup</button>
        </section>
        <div class="span-2 flex" style="justify-content:flex-end"><button class="btn btn-primary">Salvar parâmetros</button></div>
      </form>`,
      mount(root) {
        $('#st-sealColor', root).addEventListener('input', (e) => { $('#st-prev', root).innerHTML = sealSVG('117', 96, e.target.value); });
        root.addEventListener('click', (e) => { const b = e.target.closest('[data-st]'); if (b) { $('#st-safetyType', root).value = b.dataset.st; $$('[data-st]', root).forEach((x) => x.setAttribute('aria-pressed', x === b)); } });
        $('#st-form', root).addEventListener('submit', async (e) => {
          e.preventDefault();
          const data = Object.fromEntries(new FormData(e.target).entries());
          for (const k of Object.keys(data)) if (!['sealColor', 'plantName', 'safetyType'].includes(k)) data[k] = Number(String(data[k]).replace(',', '.'));
          try { await act('saveSettings', data, 'Parâmetros salvos'); S.calc = null; } catch {}
        });
      },
    };
  },

  auditoria() {
    const items = S.data.audit;
    return {
      title: 'Auditoria',
      sub: 'Registro de todas as ações sensíveis: decisões, entregas, cadastros, senhas e parâmetros.',
      html: `<div class="list">${items.length ? items.map((a) => `<div class="row"><div class="grow"><div class="t1">${esc(a.action)}</div><div class="t2">${esc(a.detail || '')}</div></div><div class="end"><span class="small">${esc(a.actorName)}</span><span class="small muted">${fmt.dt(a.at)}</span></div></div>`).join('') : empty('shield', 'Sem registros', '')}</div>`,
    };
  },
};

// ---------- Ações ----------
const ACTIONS = {
  filterStatus: (d) => { S.filters.status = d.v; renderSoft(); },
  period: (d) => { S.filters.period = d.v; renderSoft(); },
  delivPeriod: (d) => { S.delivPeriod = d.v; renderSoft(); },
  inspView: (d) => { S.inspView = d.v; renderSoft(); },
  theme: (d) => { lsSet('selos.theme', d.v); applyTheme(d.v); renderSoft(); },
  calcReset: () => { S.calc = null; renderSoft(); },
  extraordinary: () => { S.draft = null; go('solicitar'); },
  async markRead() { await act('readNotifications', {}, 'Avisos marcados como lidos').catch(() => {}); },
  async logout() { await S.api.logout(); S.data = null; location.hash = ''; render(); },
  async resetDemo() {
    if (!(await confirmWindow({ title: 'Restaurar demonstração', message: 'Todos os dados de exemplo voltam ao estado inicial e você sai da conta.', confirmLabel: 'Restaurar', danger: true }))) return;
    await S.api.resetDemo(); S.data = null; render(); toast('Demonstração restaurada');
  },
  async install() {
    if (installEvt) { installEvt.prompt(); const r = await installEvt.userChoice; if (r.outcome === 'accepted') toast('App instalado'); installEvt = null; return; }
    openWindow({
      title: 'Instalar no celular',
      body: isIOS() ? `<ol class="stack" style="padding-left:18px;margin:0"><li>Abra este endereço no <b>Safari</b>.</li><li>Toque em ${icon('share', 'chev')} <b>Compartilhar</b>.</li><li>Escolha <b>Adicionar à Tela de Início</b>.</li></ol>`
        : `<ol class="stack" style="padding-left:18px;margin:0"><li>Abra este endereço no <b>Chrome</b>.</li><li>Toque no menu <b>⋮</b>.</li><li>Escolha <b>Instalar app</b> ou <b>Adicionar à tela inicial</b>.</li></ol>`,
      foot: '<button class="btn btn-primary" data-close>Entendi</button>',
    });
  },

  notifications() {
    const ns = S.data.notifications;
    openWindow({
      title: 'Notificações',
      body: ns.length ? `<div class="list" style="box-shadow:none;margin:-8px">${ns.map(notifCard).join('')}</div>` : empty('bell', 'Sem notificações', 'Avisos de aprovação, recusa e entrega aparecem aqui.'),
      onClose: () => { if (ns.some((n) => !n.read)) act('readNotifications', {}).catch(() => {}); },
    });
  },

  stockCheck(d) {
    const uid = d.uid || S.data.user.id;
    const u = S.data.users.find((x) => x.id === uid) || S.data.user;
    const e = stockFor(uid);
    const pc = perCard();
    openWindow({
      title: 'Informar contagem',
      body: `<p class="muted" style="margin:0">Conte o que ${uid === S.data.user.id ? 'você tem' : `${esc(u.name)} tem`} agora. O sistema recalibra o consumo a partir desse número.</p>
        <div class="grid grid-2" style="gap:12px">
          <div class="field"><label for="sc-c">Cartelas fechadas</label><input class="input" id="sc-c" inputmode="numeric" value="${Math.floor(e.stock / pc)}"><span class="hint">${fmt.n(pc)} selos cada</span></div>
          <div class="field"><label for="sc-a">Selos avulsos</label><input class="input" id="sc-a" inputmode="numeric" value="${e.stock % pc}"><span class="hint">da cartela aberta</span></div>
        </div>
        <div class="notice info">${icon('counter')}<span>Total: <b id="sc-t"></b> selos · estimativa atual ${fmt.n(e.stock)}</span></div>
        <div class="field"><label for="sc-note">Observação (opcional)</label><input class="input" id="sc-note" maxlength="200"></div>`,
      foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" id="sc-ok">Salvar contagem</button>`,
      onMount(win, close) {
        const total = () => (Math.round(Number($('#sc-c', win).value)) || 0) * pc + (Math.round(Number($('#sc-a', win).value)) || 0);
        const upd = () => { $('#sc-t', win).textContent = fmt.n(total()); };
        win.addEventListener('input', upd); upd();
        $('#sc-ok', win).onclick = async () => { try { await act('addStockCheck', { count: total(), note: $('#sc-note', win).value, userId: uid }, 'Contagem registrada'); close(); } catch {} };
      },
    });
  },

  newDelivery(d) {
    const s = settings();
    const inspectors = S.data.users.filter((u) => u.role === 'requester').sort((a, b) => (Number(a.inspectorNumber) || 0) - (Number(b.inspectorNumber) || 0));
    const nowLocal = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    openWindow({
      title: 'Registrar entrega',
      body: `<div class="field"><label for="dv-u">Colaborador</label><select class="input" id="dv-u">${inspectors.map((u) => `<option value="${u.id}" ${d.uid === u.id ? 'selected' : ''}>${esc(u.inspectorNumber)} · ${esc(u.name)}</option>`).join('')}</select></div>
        <div class="field"><label for="dv-c">Cartelas entregues</label>${cardStepper('dv-c', cardsForRoll(), [[`${fmt.n(cardsForRoll() / 2)} (½ bobina)`, cardsForRoll() / 2], [`${fmt.n(cardsForRoll())} (1 bobina)`, cardsForRoll()]])}<span class="hint" id="dv-h"></span></div>
        <div class="field"><label for="dv-at">Data e hora da entrega</label><input class="input" type="datetime-local" id="dv-at" value="${nowLocal}" max="${nowLocal}"></div>
        <div class="field"><label for="dv-n">Observação (opcional)</label><input class="input" id="dv-n" maxlength="200" placeholder="Ex.: entrega de balcão no 2º Turno"></div>
        <div class="notice info">${icon('info')}<span>Use para entregas feitas fora do fluxo. Entregas de solicitações são registradas sozinhas ao marcar “Entregue”.</span></div><div class="error-text" id="dv-e"></div>`,
      foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" id="dv-ok">Registrar entrega</button>`,
      onMount(win, close) {
        const c = $('#dv-c', win);
        const upd = () => { $('#dv-h', win).textContent = `${fmt.n((Number(c.value) || 0) * perCard())} selos · ${fmtRolls((Number(c.value) || 0) * perCard())}`; };
        bindCardStepper(win, upd); upd();
        $('#dv-ok', win).onclick = async () => {
          try {
            const at = new Date($('#dv-at', win).value).getTime();
            await S.api.call('recordDelivery', { userId: $('#dv-u', win).value, quantity: Math.round(Number(c.value)) * perCard(), at, note: $('#dv-n', win).value });
            await refresh(); close(); renderSoft(); toast('Entrega registrada');
          } catch (e) { $('#dv-e', win).textContent = e.message; }
        };
      },
    });
  },
  async deleteDelivery(d) {
    if (!(await confirmWindow({ title: 'Apagar registro de entrega', message: 'O estoque estimado do colaborador será recalculado sem esta entrega.', confirmLabel: 'Apagar', danger: true }))) return;
    await act('deleteDelivery', { id: d.id }, 'Registro apagado').catch(() => {});
  },

  changeMyPassword() {
    openWindow({
      title: 'Alterar senha',
      body: `<div class="field"><label for="cp-c">Senha atual</label><input class="input" id="cp-c" type="password" autocomplete="current-password"></div>
        <div class="field"><label for="cp-n">Nova senha</label><input class="input" id="cp-n" type="password" autocomplete="new-password"><span class="hint">Pelo menos 6 caracteres, com letras e números.</span></div>
        <div class="field"><label for="cp-r">Repita a nova senha</label><input class="input" id="cp-r" type="password" autocomplete="new-password"></div><div class="error-text" id="cp-e"></div>`,
      foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" id="cp-ok">Salvar</button>`,
      onMount(win, close) {
        $('#cp-ok', win).onclick = async () => {
          if ($('#cp-n', win).value !== $('#cp-r', win).value) { $('#cp-e', win).textContent = 'As senhas não são iguais.'; return; }
          try { await S.api.call('changeOwnPassword', { current: $('#cp-c', win).value, next: $('#cp-n', win).value }); toast('Senha alterada'); close(); }
          catch (e) { $('#cp-e', win).textContent = e.message; }
        };
      },
    });
  },

  openRequest(d) {
    const r = S.data.requests.find((x) => x.id === d.id);
    if (!r) return;
    const s = settings();
    const mine = r.userId === S.data.user.id;
    const m = isStaff();
    let foot = '<button class="btn" data-close>Fechar</button>';
    if (r.status === 'pending' && (mine || m)) foot = `<button class="btn btn-danger" data-act="cancel">Cancelar pedido</button>` + (m ? `<button class="btn btn-danger" data-act="decline">Recusar</button><button class="btn btn-ok" data-act="approve">Aprovar</button>` : foot);
    if (m && ['approved', 'printing', 'ready'].includes(r.status)) foot = `<button class="btn" data-close>Fechar</button><button class="btn btn-primary" data-act="advance">${{ approved: 'Marcar impressa', printing: 'Marcar pronta', ready: 'Marcar entregue' }[r.status]}</button>`;
    if (mine && r.status === 'ready') foot = `<button class="btn" data-close>Fechar</button><button class="btn btn-ok" data-act="receive">${icon('check')}Confirmar recebimento</button>`;
    const q = deliveredQty(r);
    if (m) foot = `<button class="btn btn-plain" data-act="delrec" style="color:var(--bad);margin-right:auto">${icon('trash')}Excluir registro</button>` + foot;
    openWindow({
      title: `Solicitação ${r.code}`,
      body: `
        <div class="flex" style="gap:16px">${sealSVG(r.inspectorNumber, 76, s.sealColor)}<div style="flex:1;min-width:0"><h2 style="font-size:24px">${fmtCards(q)}</h2><div class="muted">${fmt.n(q)} selos · ${esc(r.userName)} · nº ${esc(r.inspectorNumber)}</div><div class="flex" style="margin-top:6px">${pill(r.status)}${isEmergency(r) ? emergPill(r) : '<span class="pill neutral">Normal</span>'}</div></div></div>
        ${flowBar(r)}
        ${r.status === 'declined' ? `<div class="notice bad">${icon('xCircle')}<span><b>Recusada por ${esc(r.decidedByName || 'gestor')}:</b> ${esc(r.decisionNote)}</span></div>` : ''}
        ${r.status !== 'declined' && r.decisionNote ? `<div class="notice ok">${icon('checkCircle')}<span><b>Recado do gestor:</b> ${esc(r.decisionNote)}</span></div>` : ''}
        ${isEmergency(r) && r.justification ? `<div class="notice warn">${icon('bolt')}<span><b>Justificativa da emergência:</b> ${esc(r.justification)}</span></div>` : ''}
        ${r.status === 'ready' && mine ? `<div class="notice ok">${icon('box')}<span>Suas cartelas estão prontas. Retire com a Qualidade e confirme o recebimento aqui.</span></div>` : ''}
        <dl class="kv">
          <dt>Solicitado em</dt><dd>${new Date(r.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'medium' })}</dd>
          <dt>Solicitante</dt><dd>${esc(r.requestedByName || r.userName)}</dd>
          <dt>Emergencial</dt><dd>${isEmergency(r) ? `Sim${r.extraordinary ? ' · extraordinária (fora da margem)' : ''}` : 'Não'}</dd>
          <dt>Quantidade</dt><dd>${fmtCards(r.quantity)}${r.approvedQty && r.approvedQty !== r.quantity ? ` → aprovado ${fmtCards(r.approvedQty)}` : ''}</dd>
          <dt>Bobinas</dt><dd>${fmt.n1(rollsFor(q, s.sealsPerRoll))}</dd>
          <dt>Motivo</dt><dd>${esc(REASONS[r.reason] || r.reason)}</dd>
          ${r.neededBy ? `<dt>Precisa até</dt><dd>${fmt.dateY(new Date(r.neededBy + 'T12:00').getTime())}</dd>` : ''}
          ${r.estimateAtRequest ? `<dt>Estoque no pedido</dt><dd>${fmt.n(r.estimateAtRequest.stock)} (margem ${fmt.n(r.estimateAtRequest.reprintPoint || 0)})</dd>` : ''}
          ${r.decidedAt ? `<dt>Decisão</dt><dd>${fmt.dt(r.decidedAt)} · ${esc(r.decidedByName || '')}</dd>` : ''}
          ${r.deliveredAt ? `<dt>Entregue em</dt><dd>${fmt.dt(r.deliveredAt)}</dd>` : ''}
          ${r.notes ? `<dt>Observações</dt><dd>${esc(r.notes)}</dd>` : ''}
        </dl>
        <div><div class="label" style="margin-bottom:10px">Linha do tempo</div><div class="timeline">${(r.history || []).map((h) => `<div class="tl-item done"><div class="tl-dot"></div><div><div class="tl-t">${esc(h.action)}</div><div class="tl-s">${fmt.dt(h.at)} · ${esc(h.byName)}${h.note ? ` · ${esc(h.note)}` : ''}</div></div></div>`).join('')}</div></div>`,
      foot,
      onMount(win, close) {
        win.addEventListener('click', async (e) => {
          const b = e.target.closest('[data-act]'); if (!b) return;
          try {
            const a = b.dataset.act;
            if (a === 'cancel') { if (await confirmWindow({ title: 'Cancelar pedido', message: `Cancelar ${esc(r.code)}?`, confirmLabel: 'Cancelar pedido', danger: true })) { await act('cancelRequest', { id: r.id }, 'Pedido cancelado'); close(); } }
            if (a === 'approve') { close(); ACTIONS.approveAdjust({ id: r.id }); }
            if (a === 'decline') { close(); ACTIONS.decline({ id: r.id }); }
            if (a === 'advance') { await act('advanceRequest', { id: r.id, to: { approved: 'printing', printing: 'ready', ready: 'delivered' }[r.status] }, 'Etapa atualizada'); close(); }
            if (a === 'receive') { await act('confirmReceipt', { id: r.id }, 'Recebimento confirmado'); close(); }
            if (a === 'delrec') { close(); ACTIONS.deleteRecord({ kind: 'request', id: r.id }); }
          } catch {}
        });
      },
    });
  },

  async approve(d) { await act('decideRequest', { id: d.id, decision: 'approve' }, 'Solicitação aprovada').catch(() => {}); },
  approveAdjust(d) {
    const r = S.data.requests.find((x) => x.id === d.id); const e = stockFor(r.userId);
    openWindow({
      title: `Aprovar ${r.code}`,
      body: `<div class="flex">${miniSeal(r.inspectorNumber)}<div><b>${esc(r.userName)}</b><div class="small muted">Pediu ${fmtCards(r.quantity)} · sugestão do sistema ${fmtCards(e.suggested)}</div></div></div>
        <div class="field"><label for="ap-c">Cartelas aprovadas</label>${cardStepper('ap-c', cardsOf(r.quantity), [[`Pedido · ${fmt.n(cardsOf(r.quantity))}`, cardsOf(r.quantity)], [`Sugestão · ${fmt.n(cardsOf(e.suggested))}`, cardsOf(e.suggested)], [`1 bobina · ${fmt.n(cardsForRoll())}`, cardsForRoll()]])}<span class="hint" id="ap-h"></span></div>
        <div class="field"><label for="ap-n">Recado para o inspetor (opcional)</label><input class="input" id="ap-n" maxlength="200"></div>`,
      foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-ok" id="ap-ok">${icon('check')}Aprovar</button>`,
      onMount(win, close) {
        const c = $('#ap-c', win);
        const seals = () => (Math.round(Number(c.value)) || 0) * perCard();
        const upd = () => { $('#ap-h', win).textContent = `${fmt.n(seals())} selos · ${fmtRolls(seals())} · cobre ≈ ${fmt.n(e.rate ? (e.stock + seals()) / e.rate : 0)} dias úteis`; };
        bindCardStepper(win, upd); upd();
        $('#ap-ok', win).onclick = async () => { try { await act('decideRequest', { id: r.id, decision: 'approve', quantity: seals(), note: $('#ap-n', win).value }, 'Solicitação aprovada'); close(); } catch {} };
      },
    });
  },
  decline(d) {
    const r = S.data.requests.find((x) => x.id === d.id);
    const quick = ['Estoque ainda acima da margem de segurança', 'Justificativa insuficiente para pedido extraordinário', 'Quantidade acima do consumo do posto', 'Pedido duplicado', 'Faça a contagem do estoque e solicite de novo'];
    openWindow({
      title: `Recusar ${r.code}`,
      body: `<p style="margin:0">${esc(r.userName)} vai ver o motivo na área de avisos do app.</p><div class="chip-row">${quick.map((q) => `<button type="button" class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
        <div class="field"><label for="dc-n">Motivo da recusa</label><textarea class="input" id="dc-n" maxlength="300"></textarea></div><div class="error-text" id="dc-e"></div>`,
      foot: `<button class="btn" data-close>Voltar</button><button class="btn btn-danger-solid" id="dc-ok">Recusar solicitação</button>`,
      onMount(win, close) {
        win.addEventListener('click', (ev) => { const c = ev.target.closest('[data-q]'); if (c) $('#dc-n', win).value = c.dataset.q; });
        $('#dc-ok', win).onclick = async () => { try { await S.api.call('decideRequest', { id: r.id, decision: 'decline', note: $('#dc-n', win).value }); await refresh(); toast('Solicitação recusada'); close(); renderSoft(); } catch (e) { $('#dc-e', win).textContent = e.message; } };
      },
    });
  },
  selectSafe() {
    S.data.requests.filter((r) => r.status === 'pending' && !isEmergency(r)).forEach((r) => { if (!requestAnomaly(r, S.data.requests)?.flag) S.approveSel.add(r.id); });
    renderSoft();
  },
  async approveSelected() {
    const ids = [...S.approveSel];
    if (!(await confirmWindow({ title: 'Aprovar em lote', message: `Aprovar ${ids.length} solicitações com a quantidade pedida?`, confirmLabel: `Aprovar ${ids.length}` }))) return;
    let ok = 0;
    for (const id of ids) { try { await S.api.call('decideRequest', { id, decision: 'approve' }); ok++; } catch {} }
    S.approveSel.clear(); await refresh(); renderSoft(); toast(`${ok} solicitações aprovadas`);
  },
  async advance(d) { await act('advanceRequest', { id: d.id, to: d.to }, d.to === 'delivered' ? 'Entregue e registrado no levantamento' : 'Etapa atualizada').catch(() => {}); },

  printOrder() {
    const s = settings();
    const sel = S.data.requests.filter((r) => r.status === 'approved' && S.prodSel.has(r.id));
    if (!sel.length) { toast('Selecione ao menos uma solicitação.', 'info'); return; }
    const total = sel.reduce((a, r) => a + deliveredQty(r), 0);
    const canPrint = S.api.online;
    const rowsHtml = sel.map((r) => `<tr style="cursor:default"><td>${miniSeal(r.inspectorNumber)}</td><td><b>${esc(r.userName)}</b><div class="small muted">${esc(r.code)}${isEmergency(r) ? ' · emergencial' : ''}</div></td><td class="r">${fmt.n1(cardsOf(deliveredQty(r)))}</td><td class="r">${fmt.n(deliveredQty(r))}</td><td class="r">${fmt.n1(rollsFor(deliveredQty(r), s.sealsPerRoll))}</td></tr>`).join('');
    openWindow({
      title: `Ordem de impressão · ${sel.length} inspetores`, wide: true,
      body: `<div class="grid grid-3" style="gap:10px"><div class="kpi"><span class="k-label">Cartelas</span><span class="k-value" style="font-size:24px">${fmt.n(cardsOf(total))}</span><span class="k-foot">${fmt.n(total)} selos</span></div><div class="kpi"><span class="k-label">Bobinas</span><span class="k-value" style="font-size:24px">${fmt.n1(rollsFor(total, s.sealsPerRoll))}</span><span class="k-foot">${rollsCeil(total, s.sealsPerRoll)} inteiras</span></div><div class="kpi"><span class="k-label">Material</span><span class="k-value" style="font-size:24px">${fmt.money(rollsCeil(total, s.sealsPerRoll) * s.costPerRoll)}</span></div></div>
        <div class="notice info">${icon('info')}<span>Cada cartela leva o número de um único inspetor. Bobina de ${fmt.n(s.sealsPerRoll)} selos = ${fmt.n(cardsForRoll())} cartelas de ${fmt.n(perCard())}.${canPrint ? '' : ' Na demonstração a impressão fica desativada.'}</span></div>
        <div class="table-wrap" style="box-shadow:none;border:1px solid var(--sep)"><table class="data"><thead><tr><th>Nº</th><th>Inspetor</th><th class="r">Cartelas</th><th class="r">Selos</th><th class="r">Bobinas</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>
        <div class="flex" style="justify-content:center;gap:16px">${sel.slice(0, 6).map((r) => sealSVG(r.inspectorNumber, 72, s.sealColor)).join('')}</div>`,
      foot: `<button class="btn" data-close>Fechar</button>${canPrint ? `<button class="btn" id="pr-go">${icon('printer')}Imprimir ordem</button>` : ''}<button class="btn btn-primary" id="pr-mark">Enviar para impressão</button>`,
      onMount(win, close) {
        $('#pr-go', win)?.addEventListener('click', () => {
          $('#print-root').innerHTML = `<div class="print-page"><div class="ph"><span>Ordem de impressão de selos · ${esc(s.plantName)}</span><span>${new Date().toLocaleString('pt-BR')}</span></div>
            <table style="width:100%;border-collapse:collapse;font:10pt Arial"><tr><th align="left">Nº</th><th align="left">Inspetor</th><th align="left">Código</th><th align="right">Cartelas</th><th align="right">Selos</th></tr>${sel.map((r) => `<tr><td>${esc(r.inspectorNumber)}</td><td>${esc(r.userName)}</td><td>${esc(r.code)}</td><td align="right">${fmt.n1(cardsOf(deliveredQty(r)))}</td><td align="right">${fmt.n(deliveredQty(r))}</td></tr>`).join('')}<tr><td colspan="3"><b>Total · ${fmt.n1(rollsFor(total, s.sealsPerRoll))} bobinas</b></td><td align="right"><b>${fmt.n(cardsOf(total))}</b></td><td align="right"><b>${fmt.n(total)}</b></td></tr></table></div>`;
          window.print();
        });
        $('#pr-mark', win).onclick = async () => {
          for (const r of sel) { try { await S.api.call('advanceRequest', { id: r.id, to: 'printing' }); } catch {} }
          S.prodSel.clear(); await refresh(); close(); renderSoft(); toast(`${sel.length} solicitações em impressão`);
        };
      },
    });
  },

  exportCsv() {
    const f = S.filters;
    const s = settings();
    const since = f.period === 'all' ? 0 : Date.now() - Number(f.period) * DAY;
    const rows = S.data.requests.filter((r) => (f.status === 'all' || r.status === f.status) && r.createdAt >= since);
    const head = ['codigo', 'data_hora_solicitacao', 'solicitante', 'inspetor', 'numero', 'matricula', 'setor', 'turno', 'cartelas', 'selos', 'selos_aprovados', 'bobinas', 'emergencial', 'justificativa', 'status', 'motivo', 'decidida_em', 'decidida_por', 'motivo_decisao', 'entregue_em'];
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = [head.join(';'), ...rows.map((r) => [r.code, new Date(r.createdAt).toLocaleString('pt-BR'), r.requestedByName || r.userName, r.userName, r.inspectorNumber, r.matricula, r.sector, shiftLabel(r.shift), cardsOf(r.quantity), r.quantity, r.approvedQty ?? '', rollsFor(deliveredQty(r), s.sealsPerRoll).toFixed(2).replace('.', ','), isEmergency(r) ? 'sim' : 'não', r.justification || '', STATUS[r.status], REASONS[r.reason] || '', fmt.dt(r.decidedAt), r.decidedByName || '', r.decisionNote || '', fmt.dt(r.deliveredAt)].map(q).join(';'))].join('\n');
    downloadOrCopy(`selos-historico-${new Date().toISOString().slice(0, 10)}.csv`, '﻿' + csv, 'text/csv');
  },
  async backup() {
    try { const r = await S.api.call('exportBackup'); downloadOrCopy(`selos-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(r.backup, null, 1), 'application/json'); } catch (e) { toast(e.message, 'err'); }
  },

  newUser(d) { userForm(null, d.num, { ownerId: d.owner }); },
  newAdmin() { userForm({ role: 'admin', active: true }, null); },
  newManager() { userForm({ role: 'manager', active: true }, null); },
  openAdmin(d) { ACTIONS.openInspector(d); },
  async deleteRecord(d) {
    const labels = { request: 'solicitação', delivery: 'entrega', check: 'contagem' };
    passwordAction({
      title: `Excluir ${labels[d.kind]}`,
      message: `Use para apagar registros de teste ou lançados por engano. ${d.kind === 'request' ? 'A entrega ligada a esta solicitação também sai do levantamento. ' : ''}O estoque estimado é recalculado e a exclusão fica na auditoria.`,
      confirmLabel: 'Excluir registro',
      run: (password) => S.api.call('deleteRecord', { kind: d.kind, id: d.id, password }),
      done: 'Registro excluído',
    });
  },
  openInspector(d) {
    const u = S.data.users.find((x) => x.id === d.id); if (!u) return;
    const s = settings();
    const e = u.role === 'requester' ? stockFor(u.id) : null;
    const reqs = S.data.requests.filter((r) => r.userId === u.id);
    const ds = S.data.allDeliveries.filter((x) => x.userId === u.id).sort((a, b) => b.at - a.at);
    const chart = e ? stockChart(e.curve, e.reprintPoint, [], 'reimpressão', e.depletionAt) : null;
    const total = ds.reduce((a, x) => a + x.quantity, 0);
    const cks = S.data.checks.filter((c) => c.userId === u.id).sort((a, b) => b.at - a.at);
    const team = S.data.users.filter((x) => x.ownerId === u.id && x.role === 'requester');
    openWindow({
      title: u.name, wide: true,
      body: `
        <div class="flex" style="gap:18px">${u.inspectorNumber ? sealSVG(u.inspectorNumber, 84, s.sealColor) : `<div class="avatar lg">${esc(initials(u.name))}</div>`}
          <div style="flex:1;min-width:0"><h2 style="font-size:22px">${esc(u.name)}</h2><div class="muted">Matrícula ${esc(u.matricula)} · ${roleLabel(u.role)} · ${esc(u.sector || '—')}${shiftLabel(u.shift) ? ` · ${esc(shiftLabel(u.shift))}` : ''}${u.role === 'requester' && isManager() ? ` · ${esc(teamName(u))}` : ''}</div>
          <div class="flex" style="margin-top:6px">${e ? levelPill(e.level) : ''}${u.active === false ? '<span class="pill cancelled">Inativo</span>' : '<span class="pill delivered">Ativo</span>'}${u.locked ? '<span class="pill declined">Bloqueado por tentativas</span>' : ''}${u.mustChangePassword ? '<span class="pill pending">Senha provisória</span>' : ''}</div></div></div>
        ${e ? `<div class="grid grid-4" style="gap:10px">
          <div class="kpi"><span class="k-label">Estoque agora</span><span class="k-value" style="font-size:24px">${fmt.n(e.stock)}</span><span class="k-foot">${fmt.n(e.rate)} selos/dia útil</span></div>
          <div class="kpi"><span class="k-label">Reimpressão</span><span class="k-value" style="font-size:24px">${e.canRequest ? 'Agora' : fmt.date(e.reprintAt)}</span><span class="k-foot">margem ${fmt.n(e.reprintPoint)}</span></div>
          <div class="kpi"><span class="k-label">Acaba em</span><span class="k-value" style="font-size:24px">${e.depletionAt ? fmt.date(e.depletionAt) : '—'}</span><span class="k-foot">${fmt.n1(e.daysLeftWork)} dias úteis</span></div>
          <div class="kpi"><span class="k-label">Total entregue</span><span class="k-value" style="font-size:24px">${fmt.n(cardsOf(total))}<small>cartelas</small></span><span class="k-foot">${ds.length} entregas</span></div></div>
          ${chart.html}` : ''}
        <div class="list-head" style="padding:0">Ações do cadastro</div>
        <div class="chip-row">
          <button class="btn btn-sm" data-u="edit">${icon('edit')}Editar</button>
          <button class="btn btn-sm" data-u="reset">${icon('key')}Redefinir senha</button>
          <button class="btn btn-sm" data-u="setpw">${icon('key')}Definir senha</button>
          ${e ? `<button class="btn btn-sm" data-u="deliv">${icon('box')}Registrar entrega</button><button class="btn btn-sm" data-u="count">${icon('counter')}Registrar contagem</button><button class="btn btn-sm" data-u="req">${icon('plus')}Pedido em nome</button>` : ''}
          ${u.role === 'admin' && isManager() ? `<button class="btn btn-sm btn-tint" data-u="newinsp">${icon('plus')}Inspetor no time</button>` : ''}
          ${u.id !== S.data.user.id ? `<button class="btn btn-sm" data-u="toggle">${u.active === false ? 'Reativar' : 'Desativar'}</button><button class="btn btn-sm btn-danger" data-u="delete">${icon('trash')}Excluir</button>` : ''}
        </div>
        ${ds.length ? `<div class="list-head" style="padding:0">Levantamento de entregas</div><div class="list" style="box-shadow:none;border:1px solid var(--sep)">${ds.slice(0, 8).map((x) => `<div class="row"><div class="grow"><div class="t1">${fmtCards(x.quantity)}</div><div class="t2">${fmt.dt(x.at)} · ${fmt.n(x.quantity)} selos · ${x.requestId ? 'pelo fluxo' : 'registro manual'}${x.note ? ` · ${esc(x.note)}` : ''}</div></div>${!String(x.id).startsWith('r-') ? `<button class="btn btn-icon btn-sm" data-u="deldeliv" data-id="${x.id}" aria-label="Excluir entrega" title="Excluir registro">${icon('trash')}</button>` : ''}</div>`).join('')}</div>` : ''}
        ${cks.length ? `<div class="list-head" style="padding:0">Contagens de estoque</div><div class="list" style="box-shadow:none;border:1px solid var(--sep)">${cks.slice(0, 6).map((c) => `<div class="row"><div class="grow"><div class="t1">${fmt.n(c.count)} selos</div><div class="t2">${fmt.dt(c.at)}${c.note ? ` · ${esc(c.note)}` : ''}</div></div><button class="btn btn-icon btn-sm" data-u="delcheck" data-id="${c.id}" aria-label="Excluir contagem" title="Excluir registro">${icon('trash')}</button></div>`).join('')}</div>` : ''}
        ${u.role === 'admin' && team.length ? `<div class="list-head" style="padding:0">Time de inspeção (${team.length})</div><div class="list" style="box-shadow:none;border:1px solid var(--sep)">${team.map((x) => `<button class="row indent" data-u="goto" data-id="${x.id}">${miniSeal(x.inspectorNumber)}<div class="grow"><div class="t1">${esc(x.name)}</div><div class="t2">mat. ${esc(x.matricula)}${shiftLabel(x.shift) ? ` · ${esc(shiftLabel(x.shift))}` : ''}</div></div>${icon('chevron', 'chev')}</button>`).join('')}</div>` : ''}
        ${reqs.length ? `<div class="list-head" style="padding:0">Solicitações (${reqs.length})</div><div class="list" style="box-shadow:none;border:1px solid var(--sep)">${reqs.slice(0, 8).map((r) => requestRow(r)).join('')}</div>` : ''}`,
      onMount(win, close) {
        if (chart) bindChart(win, chart);
        win.addEventListener('click', async (ev) => {
          const b = ev.target.closest('[data-u]'); if (!b) return;
          const a = b.dataset.u;
          if (a === 'edit') { close(); userForm(u); }
          if (a === 'count') { close(); ACTIONS.stockCheck({ uid: u.id }); }
          if (a === 'deliv') { close(); ACTIONS.newDelivery({ uid: u.id }); }
          if (a === 'req') { close(); requestOnBehalf(u); }
          if (a === 'newinsp') { close(); userForm(null, null, { ownerId: u.id }); }
          if (a === 'goto') { close(); ACTIONS.openInspector({ id: b.dataset.id }); }
          if (a === 'deldeliv') { close(); ACTIONS.deleteRecord({ kind: 'delivery', id: b.dataset.id }); }
          if (a === 'delcheck') { close(); ACTIONS.deleteRecord({ kind: 'check', id: b.dataset.id }); }
          if (a === 'reset') {
            if (!(await confirmWindow({ title: 'Redefinir senha', message: `Gerar uma senha provisória para ${esc(u.name)}? A senha atual para de funcionar e o inspetor sai de todos os aparelhos.`, confirmLabel: 'Gerar senha' }))) return;
            try { const r = await act('resetPassword', { id: u.id }); close(); showTempPassword(u, r.tempPassword); } catch {}
          }
          if (a === 'setpw') { close(); setPasswordForm(u); }
          if (a === 'toggle') { try { await act('saveUser', { ...u, active: u.active === false }, u.active === false ? 'Cadastro reativado' : 'Cadastro desativado'); close(); } catch {} }
          if (a === 'delete') {
            close();
            passwordAction({
              title: `Excluir ${roleLabel(u.role)}`,
              message: `O acesso de <b>${esc(u.name)}</b> será removido e pedidos pendentes serão cancelados. O histórico de solicitações e entregas continua disponível.${u.role === 'admin' && team.length ? ` Os ${team.length} inspetores do time passam para você.` : ''}`,
              confirmLabel: 'Excluir cadastro',
              run: (password) => S.api.call('deleteUser', { id: u.id, password }),
              done: 'Cadastro excluído',
            });
          }
        });
      },
    });
  },
};

function downloadOrCopy(name, content, type) {
  if (S.api.online) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Arquivo baixado');
  } else {
    openWindow({ title: name, wide: true, body: `<p class="muted" style="margin:0">Na demonstração o download fica desativado. Copie o conteúdo abaixo.</p><textarea class="input" style="min-height:300px;font-family:var(--mono);font-size:12px" readonly id="dl-t">${esc(content)}</textarea>`, foot: `<button class="btn" data-close>Fechar</button><button class="btn btn-primary" id="dl-c">${icon('copy')}Copiar</button>`, onMount(win) { $('#dl-c', win).onclick = () => { copyText(content).then((ok) => { if (!ok) $('#dl-t', win).select(); }); }; } });
  }
}

function showTempPassword(u, pw) {
  openWindow({
    title: 'Senha provisória',
    body: `<p style="margin:0">Entregue esta senha para <b>${esc(u.name)}</b> pessoalmente. No primeiro login o sistema pede uma senha nova.</p>
      <div class="secret">${esc(pw)}</div><dl class="kv"><dt>Matrícula</dt><dd>${esc(u.matricula)}</dd>${u.inspectorNumber ? `<dt>Número</dt><dd>${esc(u.inspectorNumber)}</dd>` : ''}</dl>`,
    foot: `<button class="btn" id="tp-c">${icon('copy')}Copiar</button><button class="btn btn-primary" data-close>Pronto</button>`,
    onMount(win) { $('#tp-c', win).onclick = () => copyText(`Matrícula: ${u.matricula}\nSenha provisória: ${pw}`); },
  });
}

function setPasswordForm(u) {
  openWindow({
    title: `Definir senha · ${u.name}`,
    body: `<div class="field"><label for="sp-p">Nova senha</label><input class="input" id="sp-p" type="text" autocomplete="off"><span class="hint">Pelo menos 6 caracteres, com letras e números.</span></div>
      <label class="flex between" style="cursor:pointer"><span>Pedir troca no próximo acesso</span><span class="switch"><input type="checkbox" id="sp-r" checked><span></span></span></label><div class="error-text" id="sp-e"></div>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" id="sp-ok">Salvar senha</button>`,
    onMount(win, close) {
      $('#sp-ok', win).onclick = async () => { try { await S.api.call('setPassword', { id: u.id, password: $('#sp-p', win).value, requireChange: $('#sp-r', win).checked }); await refresh(); toast('Senha alterada'); close(); renderSoft(); } catch (e) { $('#sp-e', win).textContent = e.message; } };
    },
  });
}

// Confirmação de ações destrutivas com a senha de login de quem está usando o app
function passwordAction({ title, message, confirmLabel, run, done }) {
  openWindow({
    title,
    body: `<div class="notice warn">${icon('alert')}<span>${message}</span></div>
      <div class="field"><label for="pa-p">Sua senha de login</label><input class="input" id="pa-p" type="password" autocomplete="current-password" required><span class="hint">Para confirmar, digite a senha que você usa para entrar no app.</span></div>
      <div class="error-text" id="pa-e" role="alert"></div>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-danger-solid" id="pa-ok">${icon('trash')}${esc(confirmLabel)}</button>`,
    onMount(win, close) {
      const inp = $('#pa-p', win); setTimeout(() => inp.focus(), 50);
      const go = async () => {
        const btn = $('#pa-ok', win);
        if (!inp.value) { $('#pa-e', win).textContent = 'Digite sua senha.'; return; }
        btn.disabled = true; $('#pa-e', win).textContent = '';
        try { await run(inp.value); await refresh(); close(); renderSoft(); toast(done); }
        catch (e) { $('#pa-e', win).textContent = e.message; btn.disabled = false; inp.select(); }
      };
      $('#pa-ok', win).onclick = go;
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    },
  });
}

function userForm(u, num, opts = {}) {
  const isNew = !u || !u.id;
  u = u || { role: 'requester', inspectorNumber: num ? String(num) : '', active: true };
  if (isNew && num && !u.inspectorNumber) u.inspectorNumber = String(num);
  if (isNew && opts.ownerId) u.ownerId = opts.ownerId;
  const self = u.id === S.data.user.id;
  // gestor escolhe o nível de acesso; ADM só cadastra inspetores no próprio time
  const roles = isManager() && !self ? [['requester', 'Inspetor'], ['admin', 'ADM'], ['manager', 'Gestor']] : [];
  const owners = isManager() ? [...S.data.users.filter((x) => x.role === 'manager').map((x) => [x.id, `Gestor · ${x.name} (direto)`]), ...admins().map((x) => [x.id, `ADM · ${x.name}`])] : [];
  const ownerVal = u.ownerId || S.data.user.id;
  const shiftVal = shiftLabel(u.shift);
  const shiftOpts = ['', ...SHIFTS, ...(shiftVal && !SHIFTS.includes(shiftVal) ? [shiftVal] : [])];
  const titleNew = { requester: 'Novo inspetor', admin: 'Novo ADM', manager: 'Novo gestor' }[u.role] || 'Novo cadastro';
  openWindow({
    title: isNew ? titleNew : `Editar · ${u.name}`,
    body: `
      ${roles.length ? `<div class="segmented">${roles.map(([k, l]) => `<button type="button" data-r="${k}" aria-pressed="${u.role === k}">${l}</button>`).join('')}</div>` : ''}
      <div class="hint" id="uf-rh"></div>
      <div class="grid grid-2" style="gap:12px">
        <div class="field" id="uf-numf"><label for="uf-num">Número do inspetor</label><input class="input" id="uf-num" inputmode="numeric" value="${esc(u.inspectorNumber || '')}"><span class="hint">Aparece no centro do selo.</span></div>
        <div class="field"><label for="uf-mat">Matrícula (login)</label><input class="input" id="uf-mat" value="${esc(u.matricula || '')}" autocapitalize="none" autocomplete="off"></div>
      </div>
      <div class="field"><label for="uf-name">Nome completo</label><input class="input" id="uf-name" value="${esc(u.name || '')}" autocomplete="off"></div>
      <div class="grid grid-2" style="gap:12px">
        <div class="field"><label for="uf-sec">Setor / linha</label><input class="input" id="uf-sec" value="${esc(u.sector || '')}" list="uf-secs"><datalist id="uf-secs">${[...new Set(S.data.users.map((x) => x.sector).filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div>
        <div class="field"><label for="uf-shift">Turno</label><select class="input" id="uf-shift">${shiftOpts.map((t) => `<option value="${esc(t)}" ${shiftVal === t ? 'selected' : ''}>${t ? esc(t) : 'Sem turno'}</option>`).join('')}</select></div>
      </div>
      ${owners.length ? `<div class="field" id="uf-ownf"><label for="uf-own">Responsável (time)</label><select class="input" id="uf-own">${owners.map(([id, l]) => `<option value="${id}" ${ownerVal === id ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select><span class="hint">O ADM responsável vê e gere este inspetor. Você continua vendo todos.</span></div>` : ''}
      ${isAdmin() && isNew ? `<div class="notice info small">${icon('info')}<span>O inspetor entra no seu time. Só você e o gestor conseguem ver e gerir este cadastro.</span></div>` : ''}
      <div class="field"><label for="uf-pw">${isNew ? 'Senha' : 'Nova senha (opcional)'}</label><input class="input" id="uf-pw" type="text" autocomplete="off" placeholder="${isNew ? 'Deixe em branco para gerar uma provisória' : 'Deixe em branco para manter a atual'}"><span class="hint">Pelo menos 6 caracteres, com letras e números. Nenhum e-mail é necessário.</span></div>
      <label class="flex between" style="cursor:pointer"><span>Pedir troca de senha no primeiro acesso</span><span class="switch"><input type="checkbox" id="uf-rc" checked><span></span></span></label>
      <div class="field" id="uf-prev" style="justify-items:center"></div>
      <div class="error-text" id="uf-e"></div>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" id="uf-ok">${isNew ? 'Cadastrar' : 'Salvar'}</button>`,
    onMount(win, close) {
      let role = u.role || 'requester';
      const hints = { requester: 'Inspetor: pede selos pelo app e acompanha o próprio estoque.', admin: 'ADM: cadastra e gere apenas os inspetores que ele mesmo adicionar. Não cria outros ADMs.', manager: 'Gestor: acesso total, vê todos os ADMs e times.' };
      const sync = () => {
        $('#uf-rh', win).textContent = isManager() ? hints[role] : '';
        $('#uf-numf', win).style.display = role === 'requester' ? '' : 'none';
        const of = $('#uf-ownf', win); if (of) of.style.display = role === 'requester' ? '' : 'none';
        $('#uf-prev', win).innerHTML = role === 'requester' ? sealSVG($('#uf-num', win).value || '—', 90, settings().sealColor) : '';
      };
      $('#uf-num', win).addEventListener('input', sync); sync();
      win.addEventListener('click', (ev) => { const b = ev.target.closest('[data-r]'); if (b) { role = b.dataset.r; $$('[data-r]', win).forEach((x) => x.setAttribute('aria-pressed', x === b)); sync(); } });
      $('#uf-ok', win).onclick = async () => {
        const btn = $('#uf-ok', win); btn.disabled = true;
        try {
          const pw = $('#uf-pw', win).value;
          const payload = { id: u.id, name: $('#uf-name', win).value, matricula: $('#uf-mat', win).value, inspectorNumber: role === 'requester' ? $('#uf-num', win).value : '', sector: $('#uf-sec', win).value, shift: $('#uf-shift', win).value, role, active: u.active !== false, password: pw || undefined, requireChange: $('#uf-rc', win).checked };
          if (isManager() && role === 'requester' && $('#uf-own', win)) payload.ownerId = $('#uf-own', win).value;
          const r = await S.api.call('saveUser', payload);
          await refresh(); close(); renderSoft();
          if (r.tempPassword) showTempPassword(r.user, r.tempPassword); else toast(isNew ? 'Cadastro criado com a senha definida' : 'Cadastro atualizado');
        } catch (e) { $('#uf-e', win).textContent = e.message; btn.disabled = false; }
      };
    },
  });
}

function requestOnBehalf(u) {
  const e = stockFor(u.id);
  openWindow({
    title: `Pedido para ${u.name}`,
    body: `<div class="field"><label for="ob-c">Cartelas</label>${cardStepper('ob-c', cardsOf(e.suggested), standardChips(e.suggested))}<span class="hint">O gestor pode pedir fora da margem de segurança.</span></div>
      <div class="field"><label for="ob-r">Motivo</label><select class="input" id="ob-r">${Object.entries(REASONS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
      <label class="flex between"><span>Emergencial</span><span class="switch"><input type="checkbox" id="ob-em"><span></span></span></label>
      <div class="field"><label for="ob-j">Justificativa (se emergencial)</label><input class="input" id="ob-j" maxlength="300"></div>
      <label class="flex between"><span>Já aprovar</span><span class="switch"><input type="checkbox" id="ob-a" checked><span></span></span></label><div class="error-text" id="ob-e"></div>`,
    foot: `<button class="btn" data-close>Cancelar</button><button class="btn btn-primary" id="ob-ok">Criar pedido</button>`,
    onMount(win, close) {
      bindCardStepper(win, () => {});
      $('#ob-ok', win).onclick = async () => {
        try {
          const r = await S.api.call('createRequest', { forUserId: u.id, cards: Number($('#ob-c', win).value), reason: $('#ob-r', win).value, urgency: $('#ob-em', win).checked ? 'emergency' : 'normal', justification: $('#ob-j', win).value });
          if ($('#ob-a', win).checked) await S.api.call('decideRequest', { id: r.request.id, decision: 'approve' });
          await refresh(); close(); renderSoft(); toast('Pedido criado');
        } catch (err) { $('#ob-e', win).textContent = err.message; }
      };
    },
  });
}

boot().catch((e) => { console.error(e); app.innerHTML = `<div class="boot"><div class="empty">${icon('alert')}<b>Não foi possível iniciar</b><span>${esc(e.message)}</span></div></div>`; });
