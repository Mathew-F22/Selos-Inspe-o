// Utilitários de interface: escape, formatação, ícones, janelas, toasts, selo e gráficos SVG.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const nf = new Intl.NumberFormat('pt-BR');
const nf1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const cf = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const fmt = {
  n: (v) => nf.format(Math.round(v || 0)),
  n1: (v) => nf1.format(v || 0),
  pct: (v) => `${Math.round((v || 0) * 100)}%`,
  money: (v) => cf.format(v || 0),
  date: (t) => (t ? new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '') : '—'),
  dateY: (t) => (t ? new Date(t).toLocaleDateString('pt-BR') : '—'),
  dt: (t) => (t ? new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—'),
  weekday: (t) => new Date(t).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }).replace(/\./g, ''),
  rel(t) {
    if (!t) return '—';
    const d = (Date.now() - t) / 1000;
    if (d < 60) return 'agora';
    if (d < 3600) return `há ${Math.floor(d / 60)} min`;
    if (d < 86400) return `há ${Math.floor(d / 3600)} h`;
    if (d < 86400 * 7) return `há ${Math.floor(d / 86400)} d`;
    return fmt.date(t);
  },
  hours(h) { if (h < 1) return `${Math.round(h * 60)} min`; if (h < 48) return `${nf1.format(h)} h`; return `${nf1.format(h / 24)} d`; },
};
export const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();

// Ícones em traço (estilo SF Symbols)
const P = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20h5v-6h4v6h5V9.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  plusCircle: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  people: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c1-3.5 3.5-5.5 6.5-5.5s5.5 2 6.5 5.5"/><circle cx="17" cy="9" r="2.8"/><path d="M16 14.6c2.6.2 4.4 1.9 5.3 4.6"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  inbox: '<path d="M3 13l3-8h12l3 8v6H3z"/><path d="M3 13h5l1.5 2.5h5L16 13h5"/>',
  printer: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  bell: '<path d="M18 16V11a6 6 0 1 0-12 0v5l-2 2h16z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 3 3 5-6"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  xCircle: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  back: '<path d="m15 5-7 7 7 7"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  alert: '<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3M15 8l2 2"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>',
  logout: '<path d="M15 4h4v16h-4"/><path d="M10 8l-4 4 4 4M6 12h10"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
  box: '<path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z"/><path d="M3 7.5 12 12l9-4.5M12 12v9"/>',
  bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  grid: '<rect x="4" y="4" width="6" height="6" rx="3"/><rect x="14" y="4" width="6" height="6" rx="3"/><rect x="4" y="14" width="6" height="6" rx="3"/><rect x="14" y="14" width="6" height="6" rx="3"/>',
  counter: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M8 9v6M12 9v6M16 9v6"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  share: '<path d="M12 3v12M8 7l4-4 4 4"/><path d="M5 12v8h14v-8"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  trend: '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
};
export function icon(name, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
}

// Selo verde com número do inspetor (SVG vetorial, usado em telas e na folha de impressão)
let sealSeq = 0;
export function sealSVG(number, size = 120, color = '#1E9A4B', { label = 'INSPECIONADO' } = {}) {
  const id = `arc${++sealSeq}`;
  const num = String(number ?? '—');
  const fs = num.length <= 2 ? 40 : num.length === 3 ? 34 : num.length === 4 ? 27 : 22;
  return `<svg width="${size}" height="${size}" viewBox="0 0 100 100" role="img" aria-label="Selo do inspetor ${esc(num)}">
    <defs><path id="${id}" d="M 18 50 A 32 32 0 0 1 82 50"/></defs>
    <circle cx="50" cy="50" r="49" fill="${color}"/>
    <circle cx="50" cy="50" r="44" fill="none" stroke="#fff" stroke-width="1.6" opacity=".9"/>
    <circle cx="50" cy="50" r="40.5" fill="none" stroke="#fff" stroke-width=".6" opacity=".7"/>
    <text font-family="Inter, -apple-system, Arial, sans-serif" font-size="7.4" font-weight="700" letter-spacing="1.3" fill="#fff"><textPath href="#${id}" startOffset="50%" text-anchor="middle">${esc(label)}</textPath></text>
    <text x="50" y="${50 + fs * 0.36}" text-anchor="middle" font-family="Inter, -apple-system, Arial, sans-serif" font-size="${fs}" font-weight="800" fill="#fff" letter-spacing="-1">${esc(num)}</text>
    <text x="50" y="82" text-anchor="middle" font-family="Inter, -apple-system, Arial, sans-serif" font-size="6.2" font-weight="700" letter-spacing="1.6" fill="#fff" opacity=".9">Q · C</text>
  </svg>`;
}

// ---------- Toasts ----------
export function toast(text, kind = 'ok') {
  let host = $('.toasts');
  if (!host) { host = document.createElement('div'); host.className = 'toasts'; host.setAttribute('role', 'status'); document.body.appendChild(host); }
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `${icon(kind === 'err' ? 'xCircle' : kind === 'info' ? 'info' : 'checkCircle')}<span>${esc(text)}</span>`;
  host.appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .3s, transform .3s'; el.style.opacity = '0'; el.style.transform = 'translateY(-8px)'; setTimeout(() => el.remove(), 320); }, kind === 'err' ? 4200 : 2800);
}

// ---------- Janelas (macOS no desktop, sheet no iPhone) ----------
const stack = [];
export function openWindow({ title, body, foot = '', wide = false, onMount, onClose }) {
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  scrim.innerHTML = `<div class="window ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="titlebar">
      <div class="lights"><button class="l-close" data-close aria-label="Fechar">${icon('x')}</button><button class="l-min" data-close aria-label="Minimizar" tabindex="-1">${icon('back')}</button><button class="l-max" tabindex="-1" aria-hidden="true">${icon('plus')}</button></div>
      <div><div class="grabber"></div><div class="wtitle">${esc(title)}</div></div>
      <button class="btn btn-icon btn-sm sheet-close" data-close aria-label="Fechar">${icon('x')}</button>
    </div>
    <div class="window-body">${body}</div>
    ${foot ? `<div class="window-foot">${foot}</div>` : ''}
  </div>`;
  const win = scrim.firstElementChild;
  const close = () => { if (!scrim.isConnected) return; scrim.remove(); stack.splice(stack.indexOf(close), 1); onClose?.(); };
  scrim.addEventListener('click', (e) => { if (e.target === scrim || e.target.closest('[data-close]')) close(); });
  // Arrastar para baixo fecha o sheet no celular
  let y0 = null;
  win.querySelector('.titlebar').addEventListener('touchstart', (e) => { y0 = e.touches[0].clientY; }, { passive: true });
  win.querySelector('.titlebar').addEventListener('touchmove', (e) => { if (y0 == null) return; const dy = Math.max(0, e.touches[0].clientY - y0); win.style.transform = `translateY(${dy}px)`; }, { passive: true });
  win.querySelector('.titlebar').addEventListener('touchend', (e) => { const dy = e.changedTouches[0].clientY - (y0 ?? 0); y0 = null; if (dy > 110) close(); else win.style.transform = ''; });
  document.body.appendChild(scrim);
  stack.push(close);
  const first = win.querySelector('.window-body input, .window-body select, .window-body textarea');
  if (first && window.matchMedia('(min-width: 641px)').matches) setTimeout(() => first.focus(), 60);
  onMount?.(win, close);
  return { win, close };
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && stack.length) stack[stack.length - 1](); });
export function closeAllWindows() { [...stack].reverse().forEach((c) => c()); }

export function confirmWindow({ title, message, confirmLabel = 'Confirmar', danger = false, typeToConfirm = null }) {
  return new Promise((resolve) => {
    let done = false;
    const { close } = openWindow({
      title,
      body: `<p style="margin:0">${message}</p>${typeToConfirm ? `<div class="field"><label for="ttc">Digite <b>${esc(typeToConfirm)}</b> para confirmar</label><input id="ttc" class="input" autocomplete="off"></div>` : ''}`,
      foot: `<button class="btn" data-close>Cancelar</button><button class="btn ${danger ? 'btn-danger-solid' : 'btn-primary'}" id="cw-ok" ${typeToConfirm ? 'disabled' : ''}>${esc(confirmLabel)}</button>`,
      onMount(win, close) {
        const ok = win.querySelector('#cw-ok');
        if (typeToConfirm) win.querySelector('#ttc').addEventListener('input', (e) => { ok.disabled = e.target.value.trim() !== typeToConfirm; });
        ok.addEventListener('click', () => { done = true; close(); resolve(true); });
      },
      onClose() { if (!done) resolve(false); },
    });
  });
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copiado'); return true; }
  catch { toast('Selecione e copie o texto manualmente.', 'info'); return false; }
}

// ---------- Gráficos ----------
function niceMax(v) {
  if (v <= 0) return 10;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const m = v / p;
  const n = m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10;
  return n * p;
}

// Barras semanais (histórico) + barras tracejadas de previsão com faixa de 80%
export const chartWidth = () => (window.innerWidth < 640 ? 400 : 720);
export function weeklyChart(series, nextWeeks, currentProjected) {
  const W = chartWidth(), H = W < 500 ? 250 : 260, padL = 44, padR = 8, padT = 16, padB = 30;
  const all = series.length + nextWeeks.length;
  const max = niceMax(Math.max(...series.map((s) => s.qty), ...nextWeeks.map((n) => n.upper), currentProjected || 0, 1));
  const iw = W - padL - padR, ih = H - padT - padB;
  const bw = iw / all;
  const y = (v) => padT + ih - (v / max) * ih;
  let g = '';
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i, yy = y(v);
    g += `<line class="grid-line" x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}"/><text x="${padL - 8}" y="${yy + 4}" text-anchor="end">${fmt.n(v)}</text>`;
  }
  let bars = '', hits = '';
  const tips = [];
  series.forEach((s, i) => {
    const x = padL + i * bw + bw * 0.18, w = bw * 0.64;
    const cur = i === series.length - 1;
    const h = Math.max(0, padT + ih - y(s.qty));
    bars += `<path class="bar ${cur ? 'current' : ''}" d="${roundedTop(x, y(s.qty), w, h, Math.min(4, w / 2))}"/>`;
    if (cur && currentProjected > s.qty) bars += `<rect x="${x}" y="${y(currentProjected)}" width="${w}" height="${y(s.qty) - y(currentProjected)}" fill="none" stroke="var(--fg-3)" stroke-dasharray="3 3" rx="3"/>`;
    tips.push({ x: x + w / 2, y: y(Math.max(s.qty, cur ? currentProjected : 0)), html: `<span class="muted">Semana de ${fmt.date(s.start)}${cur ? ' (em curso)' : ''}</span><b>${fmt.n(s.qty)} selos</b><span class="muted">${s.count} solicitações${cur ? ` · ritmo p/ ${fmt.n(currentProjected)}` : ''}</span>` });
  });
  // faixa de previsão
  const xs = nextWeeks.map((_, j) => padL + (series.length + j) * bw + bw / 2);
  if (nextWeeks.length) {
    const top = nextWeeks.map((n, j) => `${xs[j]},${y(n.upper)}`).join(' ');
    const bot = nextWeeks.map((n, j) => `${xs[j]},${y(n.lower)}`).reverse().join(' ');
    bars += `<polygon class="band" points="${top} ${bot}"/>`;
  }
  nextWeeks.forEach((n, j) => {
    const x = padL + (series.length + j) * bw + bw * 0.22, w = bw * 0.56;
    const h = Math.max(0, padT + ih - y(n.qty));
    bars += `<path class="bar fc" d="${roundedTop(x, y(n.qty), w, h, Math.min(4, w / 2))}"/>`;
    tips.push({ x: x + w / 2, y: y(n.upper), html: `<span class="muted">Previsão · semana de ${fmt.date(n.start)}</span><b>${fmt.n(n.qty)} selos</b><span class="muted">faixa ${fmt.n(n.lower)}–${fmt.n(n.upper)} · ${fmt.n1(n.rolls)} bobinas</span>` });
  });
  const sepX = padL + series.length * bw;
  bars += `<line x1="${sepX}" x2="${sepX}" y1="${padT}" y2="${padT + ih}" stroke="var(--sep-strong)" stroke-dasharray="2 3"/><text class="label" x="${sepX + 6}" y="${padT + 10}">previsão</text>`;
  let xl = '';
  [...series.map((s) => s.start), ...nextWeeks.map((n) => n.start)].forEach((t, i) => {
    if (all > 10 && i % (W < 500 ? 3 : 2) !== 0) return;
    xl += `<text x="${padL + i * bw + bw / 2}" y="${H - 8}" text-anchor="middle">${fmt.date(t)}</text>`;
  });
  tips.forEach((t, i) => { hits += `<rect class="hit" data-tip="${i}" x="${padL + i * bw}" y="${padT}" width="${bw}" height="${ih}"/>`; });
  return {
    html: `<div class="chart" data-chart><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Selos solicitados por semana e previsão para as próximas semanas"><g class="axis">${g}${xl}</g>${bars}${hits}</svg></div>`,
    tips, W,
  };
}

function roundedTop(x, y, w, h, r) {
  if (h <= 0) return '';
  r = Math.min(r, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

// Curva de projeção de estoque do inspetor
export function stockChart(curve, reorderPoint, history = [], reprintLabel = 'reimpressão', depletionAt = null) {
  const W = chartWidth() === 400 ? 400 : 640, H = W === 400 ? 230 : 220, padL = 40, padR = 12, padT = 14, padB = 28;
  const pts = [...history, ...curve];
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const max = niceMax(Math.max(...pts.map((p) => p.v), reorderPoint * 1.3, 10));
  const iw = W - padL - padR, ih = H - padT - padB;
  const x = (t) => padL + ((t - t0) / Math.max(1, t1 - t0)) * iw;
  const y = (v) => padT + ih - (v / max) * ih;
  let g = '';
  for (let i = 0; i <= 4; i++) { const v = (max / 4) * i; g += `<line class="grid-line" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/><text x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${fmt.n(v)}</text>`; }
  const line = curve.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(curve[curve.length - 1].t)},${y(0)} L${x(curve[0].t)},${y(0)} Z`;
  const hist = history.length ? history.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ') : '';
  const zero = depletionAt && depletionAt <= curve[curve.length - 1].t ? { t: depletionAt, v: 0 } : curve.find((p) => p.v <= 0);
  let xl = '';
  const ticks = W < 500 ? 3 : 5;
  for (let i = 0; i <= ticks; i++) { const t = t0 + ((t1 - t0) / ticks) * i; xl += `<text x="${x(t)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === ticks ? 'end' : 'middle'}">${fmt.date(t)}</text>`; }
  const tips = curve.filter((_, i) => i % 1 === 0).map((p) => ({ x: x(p.t), y: y(p.v), html: `<span class="muted">${fmt.weekday(p.t)}</span><b>≈ ${fmt.n(p.v)} selos</b>` }));
  const step = iw / Math.max(1, tips.length);
  const hits = tips.map((t, i) => `<rect class="hit" data-tip="${i}" x="${t.x - step / 2}" y="${padT}" width="${step}" height="${ih}"/>`).join('');
  return {
    html: `<div class="chart" data-chart><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Projeção de estoque de selos para os próximos 30 dias">
      <g class="axis">${g}${xl}</g>
      <path class="area" d="${area}"/>
      ${hist ? `<path d="${hist}" fill="none" stroke="var(--fg-3)" stroke-width="2" stroke-dasharray="3 3"/>` : ''}
      <path class="stroke-seal" d="${line}"/>
      <line class="rop" x1="${padL}" x2="${W - padR}" y1="${y(reorderPoint)}" y2="${y(reorderPoint)}"/>
      <text class="label" x="${W - padR}" y="${y(reorderPoint) - 6}" text-anchor="end">${reprintLabel} · ${fmt.n(reorderPoint)}</text>
      <circle cx="${x(curve[0].t)}" cy="${y(curve[0].v)}" r="5" fill="var(--seal)" stroke="var(--surface)" stroke-width="2"/>
      ${zero ? `<circle cx="${x(zero.t)}" cy="${y(0)}" r="4.5" fill="var(--bad)" stroke="var(--surface)" stroke-width="2"/><text class="label" x="${Math.min(x(zero.t), W - 60)}" y="${y(0) - 16}" text-anchor="middle">esgota ${fmt.date(zero.t)}</text>` : ''}
      ${hits}
    </svg></div>`,
    tips, W,
  };
}

// Liga tooltips por cima de um gráfico renderizado
export function bindChart(container, chart) {
  const host = container.querySelector('[data-chart]');
  if (!host) return;
  const svg = host.querySelector('svg');
  let tip = null;
  const show = (i) => {
    const t = chart.tips[i]; if (!t) return;
    const scale = svg.getBoundingClientRect().width / chart.W;
    if (!tip) { tip = document.createElement('div'); tip.className = 'tooltip'; host.appendChild(tip); }
    tip.innerHTML = t.html;
    const left = Math.min(Math.max(t.x * scale, 70), svg.getBoundingClientRect().width - 70);
    tip.style.left = `${left}px`; tip.style.top = `${Math.max(t.y * scale, 40)}px`;
  };
  svg.addEventListener('pointermove', (e) => { const r = e.target.closest('.hit'); if (r) show(+r.dataset.tip); });
  svg.addEventListener('pointerleave', () => { tip?.remove(); tip = null; });
}

export function gauge(value, max, level) {
  const r = 84, c = 2 * Math.PI * r;
  const frac = Math.max(0, Math.min(1, value / Math.max(1, max)));
  const color = level === 'critical' ? 'var(--bad)' : level === 'warning' ? 'var(--warn)' : 'var(--seal)';
  return `<svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="${r}" fill="none" stroke="color-mix(in srgb, var(--fg) 8%, transparent)" stroke-width="14"/>
    <circle cx="100" cy="100" r="${r}" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round" stroke-dasharray="${c * frac} ${c}" style="transition: stroke-dasharray .8s var(--ease)"/></svg>`;
}

export function sparkline(values, w = 90, h = 26) {
  if (!values.length) return '';
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * (w - 4) + 2},${h - 3 - (v / max) * (h - 6)}`).join(' ');
  const last = pts.split(' ').pop().split(',');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="var(--tint)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${last[0]}" cy="${last[1]}" r="2.6" fill="var(--tint)"/></svg>`;
}
