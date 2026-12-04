// Motor de cálculo: consumo por postos/rodízio, estoque estimado, margem de segurança,
// data de reimpressão, data de fim, bobinas e previsão semanal.
// Módulo puro (sem DOM), usado pelo navegador e pelo servidor.

export const DAY = 86400000;
export const OPEN_STATUSES = ['pending', 'approved', 'printing', 'ready'];

export function startOfWeek(ts) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // segunda = início
  return d.getTime();
}

// Dias úteis decorridos (fração), considerando a jornada semanal configurada.
export function workDaysBetween(a, b, workdaysPerWeek = 5) {
  return Math.max(0, (b - a) / DAY) * (workdaysPerWeek / 7);
}
// Converte dias úteis em milissegundos de calendário
export const workDaysToMs = (wd, workdaysPerWeek = 5) => wd * (7 / workdaysPerWeek) * DAY;

/** Soma dias úteis a partir de "from" no calendário (pula sábado se a semana tem 5 dias, e domingo). */
export function addWorkDays(from, wd, workdaysPerWeek = 5) {
  if (!isFinite(wd)) return null;
  const isWork = (t) => { const g = new Date(t).getDay(); return g !== 0 && (workdaysPerWeek >= 6 || g !== 6); };
  let t = from, left = Math.max(0, wd);
  while (!isWork(t)) t += DAY;
  while (left >= 1) { t += DAY; if (isWork(t)) left -= 1; }
  t += left * DAY;
  while (!isWork(t)) t += DAY;
  return t;
}

export const rollsFor = (qty, perRoll) => (qty || 0) / Math.max(1, perRoll);
export const rollsCeil = (qty, perRoll) => Math.ceil(rollsFor(qty, perRoll) - 1e-9);
export const roundUpTo = (v, step) => Math.ceil(Math.max(0, v) / Math.max(1, step)) * Math.max(1, step);

export function deliveredQty(r) { return r.approvedQty ?? r.quantity; }
export function deliveryTime(r) { return r.deliveredAt || r.receivedAt || null; }
export const isEmergency = (r) => r.urgency === 'emergency' || r.urgency === 'urgent';

/**
 * Modelo de consumo da linha:
 *  produtos/h por posto = min(takt, 3600 / tempo de operação)
 *  selos/dia do inspetor = postos no dia × horas por posto (rodízio) × produtos/h × selos por produto
 *  Postos por dia variam de min a max (distribuição uniforme discreta) → média e desvio.
 */
export function consumptionModel(s) {
  const perHourTakt = Number(s.taktPerHour) || 240;
  const perHourOp = 3600 / Math.max(1, Number(s.opTimeSec) || 15);
  const productsPerHour = Math.min(perHourTakt, perHourOp);
  const perPost = productsPerHour * (Number(s.rotationHours) || 1) * (Number(s.sealsPerProduct) || 1);
  const pMin = Math.max(0, Math.round(s.postsMin ?? 1));
  const pMax = Math.max(pMin, Math.min(3, Math.round(s.postsMax ?? 3)));
  const n = pMax - pMin + 1;
  const pAvg = s.postsAvg != null && s.postsAvg !== '' ? Math.min(pMax, Math.max(pMin, Number(s.postsAvg))) : (pMin + pMax) / 2;
  const pSd = Math.sqrt((n * n - 1) / 12);
  return {
    productsPerHour, perPost, postsMin: pMin, postsMax: pMax, postsAvg: pAvg,
    dailyMin: perPost * pMin, dailyMax: perPost * pMax, dailyAvg: perPost * pAvg, dailySd: perPost * pSd,
    bottleneck: perHourOp < perHourTakt ? 'operação' : 'takt',
  };
}

// z da normal padrão para o nível de serviço (% de vezes em que o estoque não acaba antes da entrega)
const Z_TABLE = [[50, 0], [60, 0.253], [70, 0.524], [75, 0.674], [80, 0.842], [85, 1.036], [90, 1.282], [95, 1.645], [97.5, 1.96], [98, 2.054], [99, 2.326], [99.5, 2.576], [99.9, 3.09]];
export function zFor(level) {
  const l = Math.min(99.9, Math.max(50, Number(level) || 95));
  for (let i = 1; i < Z_TABLE.length; i++) {
    const [x1, z1] = Z_TABLE[i - 1], [x2, z2] = Z_TABLE[i];
    if (l <= x2) return z1 + (z2 - z1) * (l - x1) / (x2 - x1);
  }
  return 3.09;
}
// Cota semanal por inspetor: bobinas recebidas por semana × selos por bobina ÷ inspetores
export function weeklyShare(s) {
  const rolls = Number(s.rollsPerWeek);
  if (!(rolls > 0)) return Infinity;
  const people = Math.max(1, Number(s.inspectors ?? s.inspectorsPlanned) || 1);
  return rolls * (Number(s.sealsPerRoll) || 15000) / people;
}

// Margem de segurança em selos, conforme o tipo definido pelo gestor.
// 'auto': estoque de segurança estatístico = z(nível de serviço) × desvio diário × √prazo,
// limitado para que o ponto de reimpressão nunca passe da cota semanal de cada inspetor.
export function safetySeals(s, rate, sigma = null) {
  const v = Number(s.safetyValue) || 0;
  if (s.safetyType === 'auto') {
    const lead = Math.max(1, Number(s.leadTimeDays) || 0);
    const sd = sigma ?? consumptionModel(s).dailySd;
    const raw = zFor(s.serviceLevel ?? 95) * sd * Math.sqrt(lead);
    const room = weeklyShare(s) - rate * (Number(s.leadTimeDays) || 0);
    return Math.max(0, Math.min(raw, room));
  }
  if (s.safetyType === 'seals') return v;
  if (s.safetyType === 'percent') return (v / 100) * (s.sealsPerRoll || 15000);
  return v * rate; // 'days': dias úteis de consumo
}
export function safetyLabel(s) {
  const v = Number(s.safetyValue) || 0;
  if (s.safetyType === 'auto') return `automática · nível de serviço ${String(s.serviceLevel ?? 95).replace('.', ',')}%`;
  if (s.safetyType === 'seals') return `${v.toLocaleString('pt-BR')} selos`;
  if (s.safetyType === 'percent') return `${v}% da bobina`;
  return `${v} dia${v === 1 ? '' : 's'} útei${v === 1 ? 'l' : 's'} de consumo`;
}

// Junta o levantamento de entregas (registros do gestor) com pedidos entregues sem registro
export function mergeDeliveries(requests, deliveries = []) {
  const withRec = new Set(deliveries.filter((d) => d.requestId).map((d) => d.requestId));
  const fromReq = requests
    .filter((r) => r.status === 'delivered' && deliveryTime(r) && !withRec.has(r.id))
    .map((r) => ({ id: `r-${r.id}`, userId: r.userId, quantity: deliveredQty(r), at: deliveryTime(r), requestId: r.id, source: 'request' }));
  return [...deliveries, ...fromReq];
}

/**
 * Estoque estimado de um inspetor.
 *  - Taxa de consumo: média exponencial das taxas observadas (balanço entre contagens e intervalo
 *    entre entregas), encolhida (shrinkage) para a taxa teórica do modelo de postos.
 *  - Estoque = última contagem (ou 0) + entregas posteriores − taxa × dias úteis.
 *  - Ponto de reimpressão = taxa × prazo de entrega + margem de segurança.
 *  - Pode solicitar quando estoque ≤ ponto de reimpressão.
 */
export function estimateStock(userId, allDeliveries, checks, s, now = Date.now(), userHint = null) {
  const wpw = s.workdaysPerWeek || 5;
  const model = consumptionModel(s);
  const prior = userHint || model.dailyAvg;
  const lead = s.leadTimeDays ?? 2;
  const cover = s.coverageDays || 30;
  const step = s.sealsPerCard || s.requestStep || 500; // sugestão em cartelas inteiras

  const deliveries = allDeliveries.filter((d) => d.userId === userId && d.at <= now).map((d) => ({ t: d.at, q: d.quantity })).sort((a, b) => a.t - b.t);
  const counts = checks.filter((c) => c.userId === userId && c.at <= now).map((c) => ({ t: c.at, n: c.count })).sort((a, b) => a.t - b.t);

  const obs = [];
  for (let i = 1; i < counts.length; i++) {
    const a = counts[i - 1], b = counts[i];
    const inflow = deliveries.filter((d) => d.t > a.t && d.t <= b.t).reduce((x, d) => x + d.q, 0);
    const days = workDaysBetween(a.t, b.t, wpw);
    if (days >= 1) obs.push({ rate: Math.min(model.dailyMax, Math.max(0, (a.n + inflow - b.n) / days)), t: b.t, w: 1.5 });
  }
  for (let i = 1; i < deliveries.length; i++) {
    const a = deliveries[i - 1], b = deliveries[i];
    const days = workDaysBetween(a.t, b.t, wpw);
    if (days >= 2) obs.push({ rate: Math.min(model.dailyMax, a.q / days), t: b.t, w: 0.7 });
  }
  obs.sort((a, b) => a.t - b.t);
  let ewma = null, ewvar = 0;
  for (const o of obs) {
    if (ewma === null) { ewma = o.rate; continue; }
    const a = Math.min(0.9, 0.35 * o.w);
    const diff = o.rate - ewma;
    ewma += a * diff;
    ewvar = (1 - a) * (ewvar + a * diff * diff);
  }
  const n = obs.length, k = 3;
  // nunca acima do limite físico (máximo de postos por dia × produção por posto)
  const rate = Math.min(model.dailyMax || Infinity, n ? (n * ewma + k * prior) / (n + k) : prior);
  const sigma = n >= 3 ? Math.max(Math.sqrt(ewvar), model.dailySd * 0.5) : model.dailySd;
  const confidence = n >= 5 ? 'alta' : n >= 2 ? 'média' : 'baixa';

  const lastCount = counts[counts.length - 1];
  let stock, cursor;
  if (lastCount) { stock = lastCount.n; cursor = lastCount.t; } else { stock = 0; cursor = deliveries.length ? deliveries[0].t : now; }
  for (const d of deliveries) {
    if (lastCount && d.t <= lastCount.t) continue;
    stock = Math.max(0, stock - rate * workDaysBetween(cursor, d.t, wpw)) + d.q;
    cursor = d.t;
  }
  stock = Math.max(0, stock - rate * workDaysBetween(cursor, now, wpw));

  const safety = safetySeals(s, rate, sigma);
  const reprintPoint = rate * lead + safety;
  const daysLeftWork = rate > 0 ? stock / rate : Infinity;
  const depletionAt = isFinite(daysLeftWork) ? addWorkDays(now, daysLeftWork, wpw) : null;
  const canRequest = stock <= reprintPoint;
  const reprintAt = rate > 0 ? (canRequest ? now : addWorkDays(now, (stock - reprintPoint) / rate, wpw)) : null;
  const suggested = Math.max(step, roundUpTo(rate * (lead + cover) + safety - stock, step));

  let level = 'ok';
  if (stock <= rate * lead) level = 'critical';
  else if (stock <= reprintPoint) level = 'warning';

  const curve = [];
  const horizon = Math.min(90, Math.max(30, Math.ceil(daysLeftWork * 7 / wpw) + 6));
  const isWorkDay = (t) => { const g = new Date(t).getDay(); return g !== 0 && (wpw >= 6 || g !== 6); };
  let usedWd = 0;
  for (let d = 0; d <= horizon; d++) {
    const t = now + d * DAY;
    if (d > 0 && isWorkDay(t - DAY)) usedWd += 1; // consumo só nos dias úteis; fim de semana fica plano
    curve.push({ t, v: Math.max(0, stock - rate * usedWd) });
  }

  return {
    stock: Math.round(stock), rate, sigma, safety: Math.round(safety), reprintPoint: Math.round(reprintPoint),
    daysLeftWork, daysLeft: daysLeftWork * 7 / wpw, depletionAt, reprintAt, canRequest, suggested, level, confidence,
    observations: n, curve, lastCount, deliveries: deliveries.length, lastDelivery: deliveries[deliveries.length - 1] || null, prior,
  };
}

// Série semanal de selos solicitados (sem recusados/cancelados)
export function weeklyDemand(requests, weeks = 12, now = Date.now()) {
  const end = startOfWeek(now);
  const buckets = [];
  for (let i = weeks - 1; i >= 0; i--) buckets.push({ start: end - i * 7 * DAY, qty: 0, count: 0, emergency: 0 });
  for (const r of requests) {
    if (r.status === 'declined' || r.status === 'cancelled') continue;
    const b = buckets.find((x) => x.start === startOfWeek(r.createdAt));
    if (!b) continue;
    b.qty += deliveredQty(r); b.count += 1; if (isEmergency(r)) b.emergency += 1;
  }
  return buckets;
}

// Holt (nível + tendência) com intervalo de 80%
export function holtForecast(values, horizon = 4, alpha = 0.3, beta = 0.15) {
  if (values.length < 3) {
    const avg = values.reduce((s, v) => s + v, 0) / Math.max(1, values.length);
    return { forecast: Array(horizon).fill(avg), lower: Array(horizon).fill(avg * 0.7), upper: Array(horizon).fill(avg * 1.3), sigma: avg * 0.3, trend: 0 };
  }
  let level = values[0];
  let trend = (values[Math.min(3, values.length - 1)] - values[0]) / Math.min(3, values.length - 1);
  const errors = [];
  for (let i = 1; i < values.length; i++) {
    errors.push(values[i] - (level + trend));
    const prev = level;
    level = alpha * values[i] + (1 - alpha) * (level + trend);
    trend = beta * (level - prev) + (1 - beta) * trend;
  }
  const sigma = Math.sqrt(errors.reduce((s, e) => s + e * e, 0) / errors.length);
  const forecast = [], lower = [], upper = [];
  for (let h = 1; h <= horizon; h++) {
    const f = Math.max(0, level + h * trend);
    const band = 1.2816 * sigma * Math.sqrt(1 + (h - 1) * alpha * alpha);
    forecast.push(f); lower.push(Math.max(0, f - band)); upper.push(f + band);
  }
  return { forecast, lower, upper, sigma, trend, level };
}

// Previsão: Holt (pedidos) combinado 50/50 com o consumo somado dos inspetores
export function demandProjection(requests, s, now = Date.now(), baseline = null) {
  const series = weeklyDemand(requests, 12, now);
  const values = series.map((b) => b.qty);
  const current = values[values.length - 1];
  const f = holtForecast(values.slice(0, -1), 5);
  const w = baseline ? 0.5 : 0;
  const perRoll = s.sealsPerRoll || 15000;
  const nextWeeks = f.forecast.slice(1).map((h, i) => {
    const v = (1 - w) * h + w * (baseline || 0);
    const half = (f.upper[i + 1] - f.forecast[i + 1]) * (baseline ? 0.7 : 1);
    return { start: series[series.length - 1].start + (i + 1) * 7 * DAY, qty: Math.round(v), lower: Math.round(Math.max(0, v - half)), upper: Math.round(v + half), rolls: rollsFor(v, perRoll) };
  });
  return { series, nextWeeks, currentProjected: Math.max(current, Math.round((1 - w) * f.forecast[0] + w * (baseline || 0))), trendPerWeek: f.trend || 0, baseline };
}

// Bobinas pelo workflow: o que está em cada etapa
export function workflowRolls(requests, s) {
  const perRoll = s.sealsPerRoll || 15000;
  const sum = (st) => requests.filter((r) => st.includes(r.status)).reduce((a, r) => a + deliveredQty(r), 0);
  const pending = sum(['pending']), approved = sum(['approved']), printing = sum(['printing']), ready = sum(['ready']);
  const toPrint = approved; // aprovadas ainda não impressas
  return {
    pending, approved, printing, ready, toPrint,
    rollsPending: rollsFor(pending, perRoll), rollsToPrint: rollsFor(toPrint, perRoll),
    rollsCommitted: rollsFor(pending + approved, perRoll),
    rollsToBuy: rollsCeil(pending + approved, perRoll),
  };
}

export function managerKpis(requests, now = Date.now()) {
  const pending = requests.filter((r) => r.status === 'pending');
  const month = new Date(now); month.setDate(1); month.setHours(0, 0, 0, 0);
  const decided = requests.filter((r) => r.decidedAt && r.createdAt > now - 60 * DAY);
  const avgDecisionH = decided.length ? decided.reduce((s, r) => s + (r.decidedAt - r.createdAt), 0) / decided.length / 3600000 : 0;
  const approvalRate = decided.length ? decided.filter((r) => r.status !== 'declined').length / decided.length : 0;
  const inProduction = requests.filter((r) => ['approved', 'printing', 'ready'].includes(r.status));
  const delivered = requests.filter((r) => r.status === 'delivered' && r.deliveredAt && r.createdAt > now - 60 * DAY);
  const recent = requests.filter((r) => r.createdAt > now - 30 * DAY && !['cancelled'].includes(r.status));
  return {
    pendingCount: pending.length, pendingQty: pending.reduce((s, r) => s + r.quantity, 0),
    emergencyPending: pending.filter(isEmergency).length,
    avgDecisionH, approvalRate,
    avgCycleD: delivered.length ? delivered.reduce((s, r) => s + (r.deliveredAt - r.createdAt), 0) / delivered.length / DAY : 0,
    productionCount: inProduction.length, productionQty: inProduction.reduce((s, r) => s + deliveredQty(r), 0),
    emergencyShare: recent.length ? recent.filter(isEmergency).length / recent.length : 0,
    monthStart: month.getTime(),
  };
}

// Pedido muito acima do histórico do inspetor (z-score)
export function requestAnomaly(req, requests) {
  const hist = requests.filter((r) => r.userId === req.userId && r.id !== req.id && !['declined', 'cancelled'].includes(r.status)).map((r) => r.quantity);
  if (hist.length < 3) return null;
  const mean = hist.reduce((s, v) => s + v, 0) / hist.length;
  const sd = Math.sqrt(hist.reduce((s, v) => s + (v - mean) ** 2, 0) / hist.length) || mean * 0.2 || 1;
  return { mean: Math.round(mean), z: (req.quantity - mean) / sd, flag: (req.quantity - mean) / sd > 2 };
}

// Calculadora de cenários
export function scenario(v) {
  const m = consumptionModel(v);
  const inspectors = Number(v.inspectors) || 0;
  const wpw = Number(v.workdaysPerWeek) || 5;
  const perRoll = Number(v.sealsPerRoll) || 15000;
  const days = Number(v.periodDays) || 30; // dias úteis do período
  const daily = { min: m.dailyMin * inspectors, avg: m.dailyAvg * inspectors, max: m.dailyMax * inspectors };
  const period = { min: daily.min * days, avg: daily.avg * days, max: daily.max * days };
  const safetyPer = safetySeals(v, m.dailyAvg, m.dailySd);
  const lead = Number(v.leadTimeDays) || 0;
  const reprintPoint = m.dailyAvg * lead + safetyPer;
  const stock = Number(v.currentStock) || 0;
  const daysToReprint = m.dailyAvg > 0 ? Math.max(0, (stock - reprintPoint) / m.dailyAvg) : Infinity;
  const daysToEnd = m.dailyAvg > 0 ? stock / m.dailyAvg : Infinity;
  return {
    m, inspectors, daily, period, perRoll, days, wpw,
    rolls: { min: period.min / perRoll, avg: period.avg / perRoll, max: period.max / perRoll },
    rollsCeil: { min: Math.ceil(period.min / perRoll), avg: Math.ceil(period.avg / perRoll), max: Math.ceil(period.max / perRoll) },
    rollDaysPerInspector: { fast: perRoll / Math.max(1, m.dailyMax), avg: perRoll / Math.max(1, m.dailyAvg), slow: perRoll / Math.max(1, m.dailyMin || m.perPost) },
    weekly: daily.avg * wpw, safetyPer, reprintPoint, daysToReprint, daysToEnd, share: weeklyShare(v),
    rollsWithSafety: Math.ceil((period.avg + safetyPer * inspectors) / perRoll),
    cost: Math.ceil(period.avg / perRoll) * (Number(v.costPerRoll) || 0),
  };
}

/**
 * Divide as bobinas disponíveis entre os inspetores, em cartelas inteiras.
 *  - 'consumption': proporcional ao consumo de cada um (quem usa mais recebe mais)
 *  - 'equal': partes iguais
 *  - 'need': nivela a cobertura — prioriza quem tem menos dias de estoque até todos ficarem iguais
 * people: [{ id, rate (selos/dia útil), stock }]
 */
export function distributeRolls(rolls, people, { method = 'consumption', sealsPerRoll = 15000, sealsPerCard = 500 } = {}) {
  const card = Math.max(1, sealsPerCard);
  const totalSeals = Math.max(0, Math.round(rolls * sealsPerRoll));
  const totalCards = Math.floor(totalSeals / card);
  const n = people.length;
  const cards = new Array(n).fill(0);
  if (n && totalCards) {
    if (method === 'need') {
      // entrega cartela a cartela para quem estiver com menos dias de cobertura
      const cover = (i) => (people[i].stock + cards[i] * card) / Math.max(1, people[i].rate);
      for (let k = 0; k < totalCards; k++) {
        let best = 0; for (let i = 1; i < n; i++) if (cover(i) < cover(best)) best = i;
        cards[best]++;
      }
    } else {
      const w = people.map((p) => (method === 'equal' ? 1 : Math.max(1, p.rate)));
      const sw = w.reduce((a, b) => a + b, 0);
      const exact = w.map((x) => (totalCards * x) / sw);
      exact.forEach((x, i) => (cards[i] = Math.floor(x)));
      let left = totalCards - cards.reduce((a, b) => a + b, 0);
      const order = exact.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0]);
      for (let k = 0; left > 0; k++, left--) cards[order[k % n][1]]++;
    }
  }
  const rows = people.map((p, i) => {
    const seals = cards[i] * card;
    return { ...p, cards: cards[i], seals, coverBefore: p.rate > 0 ? p.stock / p.rate : Infinity, coverAfter: p.rate > 0 ? (p.stock + seals) / p.rate : Infinity };
  });
  const used = cards.reduce((a, b) => a + b, 0) * card;
  return { rows, totalSeals, totalCards, used, leftover: totalSeals - used, perInspectorAvg: n ? used / n : 0 };
}
