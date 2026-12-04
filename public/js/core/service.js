// Regras de negócio compartilhadas (servidor e modo demonstração).
// O repositório é injetado: { all(col), get(col,id), put(col,doc), del(col,id) } — síncrono.

import { DAY, estimateStock, mergeDeliveries, roundUpTo, consumptionModel, isEmergency, deliveredQty, rollsFor, workDaysBetween, OPEN_STATUSES } from './analytics.js';

export const STATUS = {
  pending: 'Pendente', approved: 'Aprovada', printing: 'Em impressão', ready: 'Pronta p/ retirada',
  delivered: 'Entregue', declined: 'Recusada', cancelled: 'Cancelada',
};
export const REASONS = {
  replenish: 'Reposição (margem de segurança atingida)', new: 'Novo inspetor', damaged: 'Selos danificados ou perdidos',
  line: 'Mudança de linha/posto', volume: 'Aumento de produção / hora extra', audit: 'Auditoria / lote especial',
};
export const ROLES = ['manager', 'admin', 'requester'];
export const ROLE_LABEL = { manager: 'Gestor', admin: 'ADM', requester: 'Inspetor' };
export const SHIFTS = ['1º Turno', '2º Turno', '3º Turno'];
export const MANAGERS_INBOX = 'role:manager';
export const DEFAULT_SETTINGS = {
  // modelo de consumo
  taktPerHour: 240, opTimeSec: 15, rotationHours: 1, postsMin: 1, postsMax: 3, postsAvg: 2, sealsPerProduct: 1,
  inspectorsPlanned: 18, workdaysPerWeek: 5,
  // estoque e pedidos
  safetyType: 'auto', safetyValue: 3, serviceLevel: 95, rollsPerWeek: 4, leadTimeDays: 2, coverageDays: 30, sealsPerCard: 500, maxPerRequest: 30000,
  // bobina e impressão
  sealsPerRoll: 15000, costPerRoll: 85, sealDiameterMm: 25, sealColor: '#1E9A4B', plantName: 'Planta Curitiba',
};

export class AppError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const enc = new TextEncoder();
const b64 = (buf) => { let s = ''; new Uint8Array(buf).forEach((c) => (s += String.fromCharCode(c))); return btoa(s); };
export function randomId(bytes = 12) {
  const a = new Uint8Array(bytes); crypto.getRandomValues(a);
  return Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
}
export async function hashPassword(password, salt = randomId(16), iterations = 120000) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations }, key, 256);
  return `pbkdf2$${iterations}$${salt}$${b64(bits)}`;
}
async function verifyPassword(password, stored) {
  if (!stored) return false;
  const [, it, salt, hash] = stored.split('$');
  return (await hashPassword(password, salt, Number(it))).split('$')[3] === hash;
}
export function tempPassword() {
  const words = ['selo', 'verde', 'linha', 'lote', 'turno', 'posto', 'nivel', 'gota'];
  const a = new Uint32Array(2); crypto.getRandomValues(a);
  return `${words[a[0] % words.length]}${String(1000 + (a[1] % 9000))}`;
}
const fmtN = (n) => Math.round(n).toLocaleString('pt-BR');
const fmtD = (t) => new Date(t).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });

function publicUser(u) {
  if (!u) return null;
  const { passwordHash, failedAttempts, lockedUntil, authUid, authEmail, ...rest } = u;
  return { ...rest, locked: !!(lockedUntil && lockedUntil > Date.now()) };
}
export function validatePassword(p) {
  if (!p || p.length < 6) throw new AppError('A senha precisa ter pelo menos 6 caracteres.');
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) throw new AppError('Use letras e números na senha.');
}

export function createService(repo, { now = () => Date.now(), resolveUser = null, hashPasswords = true, checkPassword = null } = {}) {
  // resolveUser: no modo Firebase o login é feito pelo Firebase Auth e o usuário atual vem daqui
  const mkHash = hashPasswords ? hashPassword : async () => null;
  // marginModel 2: margem automática passou a ser o padrão; configurações salvas antes disso usam a automática até o gestor salvar de novo
  const settings = () => { const raw = repo.get('settings', 'main') || {}; const s = { ...DEFAULT_SETTINGS, ...raw }; if (!raw.marginModel) s.safetyType = 'auto'; return s; };

  function audit(actor, action, detail) {
    repo.put('audit', { id: randomId(8), at: now(), actorId: actor?.id || null, actorName: actor?.name || 'Sistema', action, detail });
  }
  function notify(userId, text, requestId, extra = {}) {
    repo.put('notifications', { id: randomId(8), userId, text, requestId: requestId || null, at: now(), read: false, ...extra });
  }
  // Hierarquia: gestor (tudo) > ADM (só o time que cadastrou) > inspetor (só o que é dele)
  const isStaff = (u) => u.role === 'manager' || u.role === 'admin';
  // avisos para os gestores vão para um destinatário comum; o ADM responsável recebe o dele
  function notifyStaff(actor, target, text, requestId, extra) {
    if (actor.role !== 'manager') notify(MANAGERS_INBOX, text, requestId, extra);
    if (target.ownerRole === 'admin' && target.ownerId && target.ownerId !== actor.id) notify(target.ownerId, text, requestId, extra);
  }
  async function confirmPassword(user, password) {
    const ok = checkPassword ? await checkPassword(user, password || '') : await verifyPassword(password || '', user.passwordHash);
    if (!ok) throw new AppError('Senha incorreta. Digite a senha que você usa para entrar.', 400);
  }
  const deliveriesAll = () => mergeDeliveries(repo.all('requests'), repo.all('deliveries'));
  const estimateFor = (u) => estimateStock(u.id, deliveriesAll(), repo.all('checks'), settings(), now(), u.dailyUseHint || null);

  function nextCode() {
    const year = new Date(now()).getFullYear();
    const meta = repo.get('meta', 'counter') || { id: 'counter', year, n: 0 };
    if (meta.year !== year) { meta.year = year; meta.n = 0; }
    meta.n += 1; repo.put('meta', meta);
    return `SL-${year}-${String(meta.n).padStart(4, '0')}`;
  }

  function auth(token) {
    if (!token) throw new AppError('Sessão expirada. Entre novamente.', 401);
    const s = repo.get('sessions', token);
    if (!s || s.expires < now()) { if (s) repo.del('sessions', token); throw new AppError('Sessão expirada. Entre novamente.', 401); }
    const u = repo.get('users', s.userId);
    if (!u || u.active === false) throw new AppError('Acesso desativado. Procure o gestor.', 401);
    return u;
  }
  const requireManager = (u) => { if (u.role !== 'manager') throw new AppError('Apenas o gestor pode fazer isso.', 403); };
  const requireStaff = (u) => { if (!isStaff(u)) throw new AppError('Apenas gestores e ADMs podem fazer isso.', 403); };
  // pode gerir este colaborador? (gestor: todos; ADM: só quem ele cadastrou)
  const canManage = (actor, target) => !!target && (actor.role === 'manager' || (actor.role === 'admin' && target.id !== actor.id && target.ownerId === actor.id));
  const requireManage = (actor, target) => {
    requireStaff(actor);
    if (!target) throw new AppError('Colaborador não encontrado.', 404);
    if (!canManage(actor, target)) throw new AppError('Este colaborador não faz parte do seu time.', 403);
  };
  // registros (pedidos, entregas, contagens) carregam o time (teamId = responsável pelo inspetor)
  const teamOfRecord = (x) => (x.teamId !== undefined ? x.teamId : (repo.get('users', x.userId)?.ownerId ?? null));
  const canSeeRecord = (actor, x) => actor.role === 'manager' || x.userId === actor.id || (actor.role === 'admin' && teamOfRecord(x) === actor.id);
  const requireRecord = (actor, x) => { requireStaff(actor); if (!(actor.role === 'manager' || teamOfRecord(x) === actor.id)) throw new AppError('Este registro não é do seu time.', 403); };
  function getReq(id) { const r = repo.get('requests', id); if (!r) throw new AppError('Solicitação não encontrada.', 404); return r; }
  function pushHistory(r, user, action, note) {
    (r.history ||= []).push({ at: now(), by: user?.id || null, byName: user?.name || 'Sistema', action, note: note || '' });
  }
  // Entrega gera registro no levantamento do colaborador
  function recordDeliveryFor(r, user) {
    if (repo.all('deliveries').some((d) => d.requestId === r.id)) return;
    repo.put('deliveries', { id: randomId(10), userId: r.userId, userName: r.userName, inspectorNumber: r.inspectorNumber, teamId: teamOfRecord(r), quantity: deliveredQty(r), at: r.deliveredAt || now(), requestId: r.id, requestCode: r.code, note: '', by: user.id, byName: user.name, source: 'request' });
  }

  const actions = {
    async login({ matricula, password, device }) {
      const m = String(matricula || '').trim();
      const u = repo.all('users').find((x) => String(x.matricula) === m);
      if (!u || u.active === false) throw new AppError('Matrícula ou senha incorretas.', 401);
      if (u.lockedUntil && u.lockedUntil > now()) {
        throw new AppError(`Muitas tentativas. Tente de novo em ${Math.ceil((u.lockedUntil - now()) / 60000)} min ou peça ao gestor para redefinir sua senha.`, 423);
      }
      if (!(await verifyPassword(password || '', u.passwordHash))) {
        u.failedAttempts = (u.failedAttempts || 0) + 1;
        if (u.failedAttempts >= 5) { u.lockedUntil = now() + 10 * 60000; u.failedAttempts = 0; audit(u, 'Conta bloqueada', '5 tentativas de senha incorretas'); }
        repo.put('users', u);
        throw new AppError('Matrícula ou senha incorretas.', 401);
      }
      u.failedAttempts = 0; u.lockedUntil = null; u.lastLoginAt = now();
      repo.put('users', u);
      const token = randomId(24);
      repo.put('sessions', { id: token, userId: u.id, created: now(), expires: now() + 90 * DAY, device: String(device || '').slice(0, 120) });
      return { token, user: publicUser(u) };
    },
    async logout(_, __, token) { if (token) repo.del('sessions', token); return { ok: true }; },

    async changeOwnPassword(user, { current, next }) {
      if (!user.mustChangePassword && !(await verifyPassword(current || '', user.passwordHash))) throw new AppError('Senha atual incorreta.');
      validatePassword(next);
      user.passwordHash = await mkHash(next); user.mustChangePassword = false;
      repo.put('users', user);
      audit(user, 'Senha alterada', 'Pelo próprio usuário');
      return { user: publicUser(user) };
    },

    async bootstrap(user) {
      const isM = user.role === 'manager', isA = user.role === 'admin';
      const see = (x) => canSeeRecord(user, x);
      const users = isM ? repo.all('users') : isA ? repo.all('users').filter((u) => u.id === user.id || u.ownerId === user.id) : [user];
      return {
        user: publicUser(user), settings: settings(),
        requests: repo.all('requests').filter(see).sort((a, b) => b.createdAt - a.createdAt),
        checks: repo.all('checks').filter(see),
        deliveries: repo.all('deliveries').filter(see).sort((a, b) => b.at - a.at),
        users: users.map(publicUser),
        notifications: repo.all('notifications').filter((n) => n.userId === user.id || (isM && n.userId === MANAGERS_INBOX)).sort((a, b) => b.at - a.at).slice(0, 80),
        audit: isM ? repo.all('audit').sort((a, b) => b.at - a.at).slice(0, 300) : [],
        serverTime: now(),
      };
    },

    async createRequest(user, p) {
      const s = settings();
      let target = user;
      const onBehalf = p.forUserId && p.forUserId !== user.id;
      if (onBehalf) { target = repo.get('users', p.forUserId); requireManage(user, target); }
      if (!target.inspectorNumber) throw new AppError('Este cadastro não tem número de inspetor. Peça ao gestor para completar.');
      // pedido é feito em cartelas; a quantidade em selos é sempre múltipla da cartela
      const perCard = s.sealsPerCard || 500;
      const cards = p.cards != null ? Math.round(Number(p.cards)) : Math.ceil(Number(p.quantity) / perCard);
      if (!cards || cards < 1) throw new AppError('Informe a quantidade de cartelas.');
      const qty = cards * perCard;
      if (qty > s.maxPerRequest) throw new AppError(`O limite por solicitação é de ${fmtN(Math.floor(s.maxPerRequest / perCard))} cartelas (${fmtN(s.maxPerRequest)} selos).`);
      const emergency = p.urgency === 'emergency' || p.urgency === 'urgent';
      const justification = String(p.justification || '').trim();
      const reason = REASONS[p.reason] ? p.reason : (emergency ? 'damaged' : 'replenish');
      const est = estimateFor(target);
      if (emergency && justification.length < 10) throw new AppError('Descreva a justificativa da solicitação extraordinária (mínimo 10 caracteres).');
      if (!emergency && !onBehalf && !est.canRequest) {
        throw new AppError(`Seu estoque estimado (${fmtN(est.stock)} selos) ainda está acima da margem de segurança (${fmtN(est.reprintPoint)}). Você poderá solicitar a partir de ${fmtD(est.reprintAt)}. Em emergência, use a solicitação extraordinária.`, 409);
      }
      const inFlow = repo.all('requests').find((r) => r.userId === target.id && OPEN_STATUSES.includes(r.status));
      if (!emergency && !onBehalf && inFlow) {
        throw new AppError(`Você já tem a solicitação ${inFlow.code} em andamento. Um novo pedido normal só depois de recebê-la. Em emergência, use a solicitação extraordinária.`, 409);
      }
      const open = repo.all('requests').filter((r) => r.userId === target.id && r.status === 'pending');
      if (open.length >= 2) throw new AppError('Já existem 2 solicitações pendentes para este inspetor. Aguarde a análise do gestor.');
      const r = {
        id: randomId(10), code: nextCode(), userId: target.id, userName: target.name, matricula: target.matricula,
        inspectorNumber: target.inspectorNumber, sector: target.sector || '', shift: target.shift || '', teamId: target.ownerId || null,
        requestedBy: user.id, requestedByName: user.name,
        quantity: qty, cards, approvedQty: null, urgency: emergency ? 'emergency' : 'normal', extraordinary: emergency && !est.canRequest,
        justification: emergency ? justification.slice(0, 600) : '', reason,
        notes: String(p.notes || '').slice(0, 500), neededBy: p.neededBy || null, status: 'pending',
        createdAt: now(), createdBy: user.id,
        estimateAtRequest: { stock: est.stock, rate: Math.round(est.rate), reprintPoint: est.reprintPoint, suggested: est.suggested, depletionAt: est.depletionAt },
        history: [],
      };
      pushHistory(r, user, emergency ? 'Solicitação extraordinária criada' : 'Solicitação criada', onBehalf ? `Criada pelo gestor para ${target.name}` : justification);
      repo.put('requests', r);
      notifyStaff(user, target, `${target.name} (nº ${target.inspectorNumber}) pediu ${fmtN(cards)} cartela${cards === 1 ? '' : 's'} (${fmtN(qty)} selos)${emergency ? ' · EMERGENCIAL' : ''}`, r.id, { kind: emergency ? 'emergency' : 'new' });
      audit(user, emergency ? 'Solicitação emergencial criada' : 'Solicitação criada', `${r.code} · ${fmtN(qty)} selos · nº ${target.inspectorNumber}`);
      return { request: r };
    },

    async cancelRequest(user, { id }) {
      const r = getReq(id);
      if (r.userId !== user.id) requireRecord(user, r);
      if (r.status !== 'pending') throw new AppError('Só é possível cancelar solicitações pendentes.');
      r.status = 'cancelled'; pushHistory(r, user, 'Cancelada'); repo.put('requests', r);
      audit(user, 'Solicitação cancelada', r.code);
      return { request: r };
    },

    async decideRequest(user, { id, decision, quantity, note }) {
      const r = getReq(id);
      requireRecord(user, r);
      if (r.status !== 'pending') throw new AppError('Esta solicitação já foi analisada.');
      const s = settings();
      if (decision === 'approve') {
        const perCard = s.sealsPerCard || 500;
        const q = Math.ceil(Number(quantity || r.quantity) / perCard) * perCard;
        if (!q || q < 1 || q > s.maxPerRequest) throw new AppError('Quantidade aprovada inválida.');
        r.status = 'approved'; r.approvedQty = q; r.decisionNote = String(note || '');
        pushHistory(r, user, 'Aprovada', `${fmtN(q)} selos${q !== r.quantity ? ` (pedido: ${fmtN(r.quantity)})` : ''}${note ? ` · ${note}` : ''}`);
        notify(r.userId, `Solicitação ${r.code} aprovada: ${fmtN(q)} selos${q !== r.quantity ? ` (você pediu ${fmtN(r.quantity)})` : ''}.`, r.id, { kind: 'approved', reason: r.decisionNote, decidedBy: user.name });
      } else if (decision === 'decline') {
        if (!note || note.trim().length < 3) throw new AppError('Informe o motivo da recusa.');
        r.status = 'declined'; r.decisionNote = note.trim();
        pushHistory(r, user, 'Recusada', r.decisionNote);
        notify(r.userId, `Solicitação ${r.code} recusada.`, r.id, { kind: 'declined', reason: r.decisionNote, decidedBy: user.name });
      } else throw new AppError('Decisão inválida.');
      r.decidedAt = now(); r.decidedBy = user.id; r.decidedByName = user.name;
      repo.put('requests', r);
      audit(user, decision === 'approve' ? 'Solicitação aprovada' : 'Solicitação recusada', `${r.code} · ${r.userName}${decision === 'decline' ? ` · ${r.decisionNote}` : ''}`);
      return { request: r };
    },

    async advanceRequest(user, { id, to }) {
      const r = getReq(id);
      requireRecord(user, r);
      const flow = { approved: 'printing', printing: 'ready', ready: 'delivered' };
      if (flow[r.status] !== to) throw new AppError('Etapa inválida para esta solicitação.');
      r.status = to;
      const label = { printing: 'Enviada para impressão', ready: 'Pronta para retirada', delivered: 'Entregue' }[to];
      if (to === 'printing') r.printedAt = now();
      if (to === 'ready') { r.readyAt = now(); notify(r.userId, `Seus selos (${r.code}) estão prontos para retirada.`, r.id, { kind: 'ready' }); }
      if (to === 'delivered') { r.deliveredAt = now(); r.deliveredBy = user.name; recordDeliveryFor(r, user); }
      pushHistory(r, user, label); repo.put('requests', r);
      audit(user, label, r.code);
      return { request: r };
    },

    async confirmReceipt(user, { id }) {
      const r = getReq(id);
      if (r.userId !== user.id) throw new AppError('Sem permissão.', 403);
      if (!['ready', 'delivered'].includes(r.status)) throw new AppError('Os selos ainda não foram liberados.');
      if (r.receivedAt) return { request: r };
      r.receivedAt = now();
      if (r.status !== 'delivered') { r.status = 'delivered'; r.deliveredAt = now(); recordDeliveryFor(r, user); }
      pushHistory(r, user, 'Recebimento confirmado'); repo.put('requests', r);
      return { request: r };
    },

    // Levantamento: o gestor registra entregas feitas ao colaborador (fora ou dentro do fluxo)
    async recordDelivery(user, { userId, quantity, at, note }) {
      const target = repo.get('users', userId);
      requireManage(user, target);
      const q = Math.round(Number(quantity));
      if (!q || q < 1 || q > 1000000) throw new AppError('Informe a quantidade entregue.');
      const t = at ? Number(at) : now();
      if (!(t > 0) || t > now() + 60000) throw new AppError('A data da entrega não pode estar no futuro.');
      const d = { id: randomId(10), userId: target.id, userName: target.name, inspectorNumber: target.inspectorNumber, teamId: target.ownerId || null, quantity: q, at: t, requestId: null, note: String(note || '').slice(0, 200), by: user.id, byName: user.name, source: 'manual' };
      repo.put('deliveries', d);
      audit(user, 'Entrega registrada', `${target.name} · ${fmtN(q)} selos em ${fmtD(t)}`);
      return { delivery: d };
    },
    async deleteDelivery(user, { id }) {
      const d = repo.get('deliveries', id); if (!d) throw new AppError('Registro não encontrado.', 404);
      requireRecord(user, d);
      if (d.requestId) throw new AppError('Entregas geradas por uma solicitação não podem ser apagadas aqui.');
      repo.del('deliveries', id);
      audit(user, 'Entrega removida', `${d.userName} · ${fmtN(d.quantity)} selos`);
      return { ok: true };
    },

    async addStockCheck(user, { count, note, userId }) {
      let target = user;
      if (userId && userId !== user.id) { target = repo.get('users', userId); requireManage(user, target); }
      const n = Math.round(Number(count));
      if (!(n >= 0) || n > 1000000) throw new AppError('Informe uma contagem válida.');
      const c = { id: randomId(8), userId: target.id, teamId: target.ownerId || null, count: n, note: String(note || '').slice(0, 200), at: now(), by: user.id };
      repo.put('checks', c);
      audit(user, 'Contagem de estoque', `${target.name}: ${fmtN(n)} selos`);
      return { check: c };
    },

    async saveUser(user, p) {
      requireStaff(user);
      const name = String(p.name || '').trim();
      const matricula = String(p.matricula || '').trim();
      if (name.length < 3) throw new AppError('Informe o nome completo.');
      if (!/^[A-Za-z0-9._-]{3,20}$/.test(matricula)) throw new AppError('Matrícula deve ter de 3 a 20 letras ou números.');
      let u = p.id ? repo.get('users', p.id) : null;
      if (p.id && !u) throw new AppError('Cadastro não encontrado.', 404);
      if (u && u.id !== user.id) requireManage(user, u);
      // ADM só cadastra inspetores, sempre no próprio time
      let role = ROLES.includes(p.role) ? p.role : 'requester';
      if (user.role === 'admin') role = u && u.id === user.id ? 'admin' : 'requester';
      const num = p.inspectorNumber ? String(p.inspectorNumber).trim() : '';
      if (role === 'requester' && !/^\d{1,5}$/.test(num)) throw new AppError('Número do inspetor deve ter de 1 a 5 dígitos.');
      if (num && !/^\d{1,5}$/.test(num)) throw new AppError('Número do inspetor deve ter de 1 a 5 dígitos.');
      const all = repo.all('users');
      if (all.some((x) => x.matricula === matricula && x.id !== p.id)) throw new AppError('Já existe um cadastro com esta matrícula.');
      if (num && all.some((x) => x.inspectorNumber === num && x.id !== p.id)) throw new AppError(`O número ${num} já pertence a outro inspetor.`);
      if (u && u.id === user.id && role !== user.role) throw new AppError('Você não pode mudar o seu próprio nível de acesso.');
      // responsável (dono do cadastro)
      let owner;
      if (user.role === 'admin') owner = user;
      else if (role === 'requester') {
        const wanted = p.ownerId === undefined ? (u ? u.ownerId : null) : p.ownerId;
        owner = wanted ? repo.get('users', wanted) : null;
        if (wanted && (!owner || !isStaff(owner))) throw new AppError('Responsável inválido.');
        if (!owner) owner = u && u.ownerId === undefined ? null : user;
      } else owner = u ? (repo.get('users', u.ownerId) || user) : user;
      const ownerId = owner ? owner.id : null;
      let temp = null, created = false;
      if (!u) {
        created = true;
        const given = String(p.password || '');
        if (given) validatePassword(given); else temp = tempPassword();
        u = { id: randomId(10), createdAt: now(), createdBy: user.id, mustChangePassword: given ? p.requireChange !== false : true, passwordHash: await mkHash(given || temp) };
      } else if (p.password) {
        validatePassword(p.password);
        u.passwordHash = await mkHash(p.password); u.mustChangePassword = p.requireChange !== false; u.lockedUntil = null; u.failedAttempts = 0;
      }
      const ownerChanged = !created && (u.ownerId || null) !== ownerId;
      Object.assign(u, {
        name, matricula, role, inspectorNumber: num || null, sector: String(p.sector || '').slice(0, 60),
        shift: String(p.shift || '').slice(0, 20), active: p.active !== false,
        ownerId, ownerRole: owner ? owner.role : null, ownerName: owner ? owner.name : null,
        dailyUseHint: p.dailyUseHint ? Number(p.dailyUseHint) : (u.dailyUseHint || null),
      });
      repo.put('users', u);
      // inspetor mudou de responsável: os registros dele vão junto para o novo time
      if (ownerChanged && role === 'requester') {
        ['requests', 'deliveries', 'checks'].forEach((c) => repo.all(c).filter((x) => x.userId === u.id).forEach((x) => { x.teamId = ownerId; repo.put(c, x); }));
      }
      // ADM renomeado: atualiza o nome do responsável no time
      if (!created && role === 'admin') repo.all('users').filter((x) => x.ownerId === u.id && x.ownerName !== name).forEach((x) => { x.ownerName = name; repo.put('users', x); });
      audit(user, created ? 'Cadastro criado' : 'Cadastro atualizado', `${name} · ${ROLE_LABEL[role]} · matrícula ${matricula}${num ? ` · nº ${num}` : ''}${owner && role === 'requester' ? ` · time de ${owner.name}` : ''}${p.password ? ' · senha definida' : ''}`);
      return { user: publicUser(u), tempPassword: temp, ownerChanged };
    },

    async resetPassword(user, { id }) {
      const u = repo.get('users', id); requireManage(user, u);
      const temp = tempPassword();
      u.passwordHash = await mkHash(temp); u.mustChangePassword = true; u.lockedUntil = null; u.failedAttempts = 0;
      repo.put('users', u);
      repo.all('sessions').filter((s) => s.userId === u.id).forEach((s) => repo.del('sessions', s.id));
      audit(user, 'Senha redefinida', `${u.name} · senha provisória gerada`);
      return { tempPassword: temp };
    },

    async setPassword(user, { id, password, requireChange }) {
      const u = repo.get('users', id); requireManage(user, u);
      validatePassword(password);
      u.passwordHash = await mkHash(password); u.mustChangePassword = !!requireChange; u.lockedUntil = null; u.failedAttempts = 0;
      repo.put('users', u);
      repo.all('sessions').filter((s) => s.userId === u.id).forEach((s) => repo.del('sessions', s.id));
      audit(user, 'Senha alterada pelo gestor', u.name);
      return { ok: true };
    },

    async deleteUser(user, { id, password }) {
      if (id === user.id) throw new AppError('Você não pode excluir o próprio cadastro.');
      const u = repo.get('users', id); requireManage(user, u);
      await confirmPassword(user, password);
      repo.del('users', id);
      repo.all('sessions').filter((s) => s.userId === id).forEach((s) => repo.del('sessions', s.id));
      repo.all('requests').filter((r) => r.userId === id && r.status === 'pending').forEach((r) => {
        r.status = 'cancelled'; pushHistory(r, user, 'Cancelada', 'Cadastro do inspetor excluído'); repo.put('requests', r);
      });
      // ADM excluído: o time passa para o gestor que excluiu
      const moved = repo.all('users').filter((x) => x.ownerId === id);
      moved.forEach((x) => {
        Object.assign(x, { ownerId: user.id, ownerRole: user.role, ownerName: user.name }); repo.put('users', x);
        ['requests', 'deliveries', 'checks'].forEach((c) => repo.all(c).filter((r) => r.userId === x.id).forEach((r) => { r.teamId = user.id; repo.put(c, r); }));
      });
      audit(user, 'Cadastro excluído', `${u.name} · ${ROLE_LABEL[u.role] || u.role} · matrícula ${u.matricula}${u.inspectorNumber ? ` · nº ${u.inspectorNumber}` : ''}${moved.length ? ` · ${moved.length} inspetor(es) passaram para ${user.name}` : ''}`);
      return { ok: true, moved: moved.length, deleted: u };
    },

    // Exclusão de registros de teste ou errados, confirmada com a senha de login
    async deleteRecord(user, { kind, id, password }) {
      const map = { request: 'requests', delivery: 'deliveries', check: 'checks' };
      const c = map[kind]; if (!c) throw new AppError('Tipo de registro inválido.');
      const x = repo.get(c, id); if (!x) throw new AppError('Registro não encontrado.', 404);
      requireRecord(user, x);
      await confirmPassword(user, password);
      repo.del(c, id);
      let detail = '';
      if (kind === 'request') {
        repo.all('deliveries').filter((d) => d.requestId === id).forEach((d) => repo.del('deliveries', d.id));
        detail = `${x.code} · ${x.userName} · ${fmtN(x.approvedQty ?? x.quantity)} selos · ${STATUS[x.status] || x.status}`;
      } else if (kind === 'delivery') detail = `Entrega · ${x.userName} · ${fmtN(x.quantity)} selos em ${fmtD(x.at)}${x.requestCode ? ` (${x.requestCode})` : ''}`;
      else detail = `Contagem · ${repo.get('users', x.userId)?.name || ''} · ${fmtN(x.count)} selos em ${fmtD(x.at)}`;
      audit(user, 'Registro excluído', detail);
      return { ok: true };
    },

    async saveSettings(user, p) {
      requireManager(user);
      const cur = settings();
      const num = (k, min, max) => { if (p[k] === undefined || p[k] === '') return cur[k]; const v = Number(p[k]); if (!(v >= min && v <= max)) throw new AppError(`Valor fora do limite em “${k}” (${min} a ${max}).`); return v; };
      const next = {
        id: 'main', marginModel: 2,
        taktPerHour: num('taktPerHour', 1, 5000), opTimeSec: num('opTimeSec', 1, 3600), rotationHours: num('rotationHours', 0.25, 12),
        postsMin: num('postsMin', 0, 3), postsMax: num('postsMax', 1, 3), postsAvg: num('postsAvg', 0, 3), sealsPerProduct: num('sealsPerProduct', 1, 10),
        inspectorsPlanned: num('inspectorsPlanned', 1, 1000), workdaysPerWeek: num('workdaysPerWeek', 1, 7),
        safetyType: ['auto', 'days', 'seals', 'percent'].includes(p.safetyType) ? p.safetyType : cur.safetyType,
        serviceLevel: num('serviceLevel', 50, 99.9), rollsPerWeek: num('rollsPerWeek', 0, 1000),
        safetyValue: num('safetyValue', 0, 1000000), leadTimeDays: num('leadTimeDays', 0, 30), coverageDays: num('coverageDays', 1, 180),
        sealsPerCard: num('sealsPerCard', 1, 100000), maxPerRequest: num('maxPerRequest', 10, 1000000),
        sealsPerRoll: num('sealsPerRoll', 100, 1000000), costPerRoll: num('costPerRoll', 0, 100000), sealDiameterMm: num('sealDiameterMm', 5, 60),
        sealColor: /^#[0-9a-fA-F]{6}$/.test(p.sealColor || '') ? p.sealColor : cur.sealColor,
        plantName: String(p.plantName ?? cur.plantName).slice(0, 60),
      };
      if (next.postsMin > next.postsMax) throw new AppError('O mínimo de postos não pode ser maior que o máximo.');
      if (next.postsAvg < next.postsMin || next.postsAvg > next.postsMax) throw new AppError('A média de postos precisa ficar entre o mínimo e o máximo.');
      repo.put('settings', next);
      audit(user, 'Parâmetros atualizados', `Margem: ${next.safetyValue} (${next.safetyType}) · bobina ${fmtN(next.sealsPerRoll)} · takt ${next.taktPerHour}/h`);
      return { settings: settings() };
    },

    async readNotifications(user) {
      repo.all('notifications').filter((n) => (n.userId === user.id || (user.role === 'manager' && n.userId === MANAGERS_INBOX)) && !n.read).forEach((n) => { n.read = true; repo.put('notifications', n); });
      return { ok: true };
    },

    async exportBackup(user) {
      requireManager(user);
      const data = {};
      ['users', 'requests', 'deliveries', 'checks', 'settings', 'audit', 'meta'].forEach((c) => (data[c] = repo.all(c)));
      audit(user, 'Backup exportado', '');
      return { backup: { version: 2, exportedAt: now(), data } };
    },
  };

  return {
    settings,
    async call(token, action, payload = {}) {
      const fn = actions[action];
      if (!fn) throw new AppError('Ação desconhecida.', 404);
      if (action === 'login') return fn(payload);
      if (action === 'logout') return fn(null, payload, token);
      let user;
      if (resolveUser) {
        user = resolveUser();
        if (!user) throw new AppError('Sessão expirada. Entre novamente.', 401);
        if (user.active === false) throw new AppError('Acesso desativado. Procure o gestor.', 401);
      } else user = auth(token);
      if (user.mustChangePassword && !['changeOwnPassword', 'bootstrap'].includes(action)) throw new AppError('Troque sua senha provisória para continuar.', 403);
      return fn(user, payload);
    },
  };
}

// ---------- Dados iniciais ----------

export async function seedMinimal(repo, initialPassword = 'admin123') {
  if (repo.all('users').length) return false;
  repo.put('settings', { id: 'main', ...DEFAULT_SETTINGS });
  repo.put('users', {
    id: randomId(10), name: 'Gestor da Qualidade', matricula: 'admin', role: 'manager', inspectorNumber: null,
    sector: 'Qualidade', shift: '', active: true, createdAt: Date.now(), mustChangePassword: true,
    passwordHash: await hashPassword(initialPassword),
  });
  return true;
}

function mulberry32(a) {
  return function () { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ~16 semanas de histórico com 18 inspetores, seguindo o modelo de postos (1 a 3 por dia, 1 h cada, 240 selos/h).
export async function seedDemo(repo, nowTs = Date.now()) {
  if (repo.all('users').length) return false;
  const rnd = mulberry32(1919);
  const s = { ...DEFAULT_SETTINGS };
  repo.put('settings', { id: 'main', ...s });
  const model = consumptionModel(s);
  const pw = await hashPassword('selo123');
  const gw = await hashPassword('gestor123');
  const mgrs = [];
  for (const m of [{ name: 'Camila Rocha', matricula: '1001' }, { name: 'Ricardo Menezes', matricula: '1002' }]) {
    const id = randomId(10); mgrs.push({ id, name: m.name });
    repo.put('users', { id, ...m, sector: 'Qualidade', shift: 'ADM', role: 'manager', inspectorNumber: null, active: true, createdAt: nowTs - 200 * DAY, mustChangePassword: false, passwordHash: gw, lastLoginAt: nowTs - 3600000 });
  }
  const people = [
    ['Ana Beatriz Souza', 'Refrigeradores · L1', 'A'], ['Bruno Henrique Lima', 'Refrigeradores · L1', 'B'], ['Carlos Eduardo Pinto', 'Refrigeradores · L2', 'A'],
    ['Daniela Ferreira', 'Lavadoras · L3', 'A'], ['Eduardo Martins', 'Lavadoras · L3', 'C'], ['Fernanda Alves', 'Fogões · L4', 'B'],
    ['Gabriel Oliveira', 'Fogões · L4', 'A'], ['Helena Costa', 'Inspeção Final', 'A'], ['Igor Nascimento', 'Inspeção Final', 'B'],
    ['Juliana Ribeiro', 'Recebimento', 'A'], ['Lucas Cardoso', 'Lavadoras · L3', 'B'], ['Mariana Teixeira', 'Inspeção Final', 'C'],
    ['Natália Gomes', 'Refrigeradores · L2', 'B'], ['Otávio Barbosa', 'Fogões · L4', 'C'], ['Priscila Andrade', 'Refrigeradores · L2', 'C'],
    ['Rafael Moreira', 'Lavadoras · L3', 'A'], ['Sabrina Duarte', 'Inspeção Final', 'B'],
  ];
  const users = [];
  people.forEach(([name, sector, shift], i) => {
    // perfil de postos: alguns inspetores passam por mais postos que outros
    const bias = [-0.6, -0.3, 0, 0, 0.2, 0.4, 0.6][i % 7];
    const u = {
      id: randomId(10), name, matricula: String(2001 + i), role: 'requester', inspectorNumber: String(101 + i * 2),
      sector, shift, active: true, createdAt: nowTs - (180 - i) * DAY, mustChangePassword: false, passwordHash: pw,
      lastLoginAt: nowTs - Math.floor(rnd() * 5) * DAY,
    };
    users.push({ u, bias }); repo.put('users', u);
  });
  // 18º inspetor: recém-cadastrado, primeiro acesso pendente
  repo.put('users', { id: randomId(10), name: 'Paulo Vieira', matricula: '2018', role: 'requester', inspectorNumber: '150', sector: 'Recebimento', shift: 'B', active: true, createdAt: nowTs - 2 * DAY, mustChangePassword: true, passwordHash: await hashPassword('linha4821') });

  const year = new Date(nowTs).getFullYear();
  let counter = 0;
  const reqs = [];
  const deliveries = [];
  const start = nowTs - 112 * DAY;
  const reasonsPool = ['damaged', 'line', 'volume'];
  for (const [idx, { u, bias }] of users.entries()) {
    const roll = s.sealsPerRoll;
    let stock = Math.round(roll * (0.15 + rnd() * 0.8));
    let busyUntil = 0;
    repo.put('checks', { id: randomId(8), userId: u.id, count: stock, note: 'Inventário inicial', at: start, by: mgrs[0].id });
    for (let t = start + DAY; t < nowTs; t += DAY) {
      for (const x of reqs) if (x.r.userId === u.id && x.deliverAt && x.deliverAt > t - DAY && x.deliverAt <= t && x.r.status === 'delivered') stock += x.qty;
      const dow = new Date(t).getDay();
      if (dow === 0 || dow === 6) continue;
      const posts = Math.max(model.postsMin, Math.min(model.postsMax, Math.round(model.postsAvg + bias + (rnd() * 2 - 1))));
      const today = Math.round(posts * model.perPost * (0.9 + rnd() * 0.2));
      stock = Math.max(0, stock - today);
      if (rnd() < 0.035) repo.put('checks', { id: randomId(8), userId: u.id, count: stock, note: 'Contagem no posto', at: t + 15 * 3600000, by: u.id });
      const reprint = model.dailyAvg * (s.leadTimeDays + s.safetyValue);
      const emergencyNow = stock < model.dailyAvg * 0.8 && t > busyUntil;
      if (t > busyUntil && (stock <= reprint || rnd() < 0.004)) {
        const emergency = stock > reprint || emergencyNow && rnd() < 0.5;
        const qty = emergency && stock > reprint ? roundUpTo(model.dailyAvg * (3 + rnd() * 4), s.sealsPerCard) : (rnd() < 0.8 ? roll : roll / 2);
        const created = t + (7 + rnd() * 8) * 3600000;
        const decided = created + (0.3 + rnd() * (emergency ? 3 : 18)) * 3600000;
        const lead = emergency ? 0.6 : 1 + rnd() * 1.5;
        const mgr = mgrs[Math.floor(rnd() * 2)];
        const declined = emergency ? rnd() < 0.25 : rnd() < 0.05;
        counter++;
        const r = {
          id: randomId(10), code: `SL-${year}-${String(counter).padStart(4, '0')}`, userId: u.id, userName: u.name, matricula: u.matricula,
          inspectorNumber: u.inspectorNumber, sector: u.sector, shift: u.shift, requestedBy: u.id, requestedByName: u.name,
          quantity: qty, approvedQty: declined ? null : qty, urgency: emergency ? 'emergency' : 'normal', extraordinary: emergency && stock > reprint,
          justification: emergency ? ['Bobina caiu na área de pintura e ficou inutilizada.', 'Hora extra no sábado, linha com volume dobrado.', 'Rolo colou na umidade do posto 2.', 'Assumi o posto de um colega afastado.'][Math.floor(rnd() * 4)] : '',
          reason: emergency ? reasonsPool[Math.floor(rnd() * 3)] : 'replenish', notes: '', neededBy: null, status: 'pending', createdAt: created, createdBy: u.id,
          history: [{ at: created, by: u.id, byName: u.name, action: emergency ? 'Solicitação extraordinária criada' : 'Solicitação criada', note: '' }], estimateAtRequest: null,
        };
        const deliverAt = decided + lead * DAY;
        if (decided < nowTs) {
          r.decidedAt = decided; r.decidedBy = mgr.id; r.decidedByName = mgr.name;
          if (declined) {
            r.status = 'declined'; r.decisionNote = emergency ? 'Justificativa insuficiente: estoque cobre a semana. Faça a contagem e solicite pelo fluxo normal.' : 'Pedido duplicado com o da semana anterior.';
            r.history.push({ at: decided, by: mgr.id, byName: mgr.name, action: 'Recusada', note: r.decisionNote });
          } else {
            r.status = 'approved'; r.history.push({ at: decided, by: mgr.id, byName: mgr.name, action: 'Aprovada', note: `${qty} selos` });
            const pr = decided + 0.25 * lead * DAY;
            if (pr < nowTs) { r.status = 'printing'; r.printedAt = pr; r.history.push({ at: pr, by: mgr.id, byName: mgr.name, action: 'Enviada para impressão', note: '' }); }
            const rd = decided + 0.8 * lead * DAY;
            if (rd < nowTs) { r.status = 'ready'; r.readyAt = rd; r.history.push({ at: rd, by: mgr.id, byName: mgr.name, action: 'Pronta para retirada', note: '' }); }
            if (deliverAt < nowTs) {
              r.status = 'delivered'; r.deliveredAt = deliverAt; r.receivedAt = deliverAt; r.deliveredBy = mgr.name;
              r.history.push({ at: deliverAt, by: mgr.id, byName: mgr.name, action: 'Entregue', note: '' });
              deliveries.push({ id: randomId(10), userId: u.id, userName: u.name, inspectorNumber: u.inspectorNumber, quantity: qty, at: deliverAt, requestId: r.id, requestCode: r.code, note: '', by: mgr.id, byName: mgr.name, source: 'request' });
            }
          }
        }
        reqs.push({ r, deliverAt: declined ? null : deliverAt, qty });
        busyUntil = declined ? t + DAY : deliverAt;
      }
    }
    // algumas entregas manuais antigas (levantamento feito pelo gestor)
    if (idx % 5 === 0) {
      const at = start + 20 * DAY;
      deliveries.push({ id: randomId(10), userId: u.id, userName: u.name, inspectorNumber: u.inspectorNumber, quantity: 2000, at, requestId: null, note: 'Entrega de balcão (sem solicitação no sistema)', by: mgrs[0].id, byName: mgrs[0].name, source: 'manual' });
      repo.put('checks', { id: randomId(8), userId: u.id, count: 0, note: 'Ajuste após entrega de balcão', at: at - 1, by: mgrs[0].id });
    }
  }
  // pendências recentes para a fila do gestor
  // pendências recentes para a fila do gestor: 2 extraordinárias e 1 registrada pelo gestor em nome do inspetor
  const pend = [
    { i: 6, qty: 3000, reason: 'damaged', just: 'Bobina rasgou na troca do rolo, perdi cerca de 3 mil selos.', h: 3 },
    { i: 10, qty: 2500, reason: 'volume', just: 'Hora extra no sábado com a linha 2 em volume dobrado.', h: 9 },
    { i: 2, qty: s.sealsPerRoll / 2, reason: 'line', just: '', h: 20, byMgr: true },
  ];
  for (const x of pend) {
    const { u } = users[x.i];
    if (reqs.some((y) => y.r.userId === u.id && ['pending', 'approved', 'printing', 'ready'].includes(y.r.status))) continue;
    counter++;
    const created = nowTs - x.h * 3600000;
    const by = x.byMgr ? mgrs[0] : u;
    const em = !x.byMgr;
    reqs.push({ r: {
      id: randomId(10), code: `SL-${year}-${String(counter).padStart(4, '0')}`, userId: u.id, userName: u.name, matricula: u.matricula,
      inspectorNumber: u.inspectorNumber, sector: u.sector, shift: u.shift, requestedBy: by.id, requestedByName: by.name, quantity: x.qty, approvedQty: null,
      urgency: em ? 'emergency' : 'normal', extraordinary: em, justification: x.just,
      reason: x.reason, notes: x.byMgr ? 'Inspetor passa a cobrir também o posto da linha 4.' : '', neededBy: null, status: 'pending', createdAt: created, createdBy: by.id,
      history: [{ at: created, by: by.id, byName: by.name, action: em ? 'Solicitação extraordinária criada' : `Solicitação criada por ${by.name} em nome do inspetor`, note: '' }],
    } });
  }
  {
    const { u } = users[0]; const mgr = mgrs[0];
    counter++;
    const created = nowTs - 4 * DAY - 5 * 3600000, decided = created + 2 * 3600000;
    const note = 'Seu estoque cobre mais de uma semana. Faça a contagem no posto e peça pelo fluxo normal quando atingir a margem.';
    reqs.push({ r: {
      id: randomId(10), code: `SL-${year}-${String(counter).padStart(4, '0')}`, userId: u.id, userName: u.name, matricula: u.matricula,
      inspectorNumber: u.inspectorNumber, sector: u.sector, shift: u.shift, requestedBy: u.id, requestedByName: u.name, quantity: 2500, approvedQty: null,
      urgency: 'emergency', extraordinary: true, justification: 'Vou cobrir o posto 3 na hora extra de sábado.', reason: 'volume', notes: '', neededBy: null,
      status: 'declined', createdAt: created, createdBy: u.id, decidedAt: decided, decidedBy: mgr.id, decidedByName: mgr.name, decisionNote: note,
      history: [{ at: created, by: u.id, byName: u.name, action: 'Solicitação extraordinária criada', note: '' }, { at: decided, by: mgr.id, byName: mgr.name, action: 'Recusada', note }],
    } });
  }
  reqs.forEach(({ r }) => repo.put('requests', r));
  deliveries.forEach((d) => repo.put('deliveries', d));
  repo.put('meta', { id: 'counter', year, n: counter });
  repo.put('audit', { id: randomId(8), at: nowTs - 60000, actorId: null, actorName: 'Sistema', action: 'Base de demonstração criada', detail: `${users.length + 1} inspetores · ${reqs.length} solicitações · ${deliveries.length} entregas` });
  reqs.filter(({ r }) => r.status === 'pending').forEach(({ r }) => mgrs.forEach((m) => repo.put('notifications', { id: randomId(8), userId: m.id, text: `${r.userName} (nº ${r.inspectorNumber}) pediu ${fmtN(r.quantity)} selos${isEmergency(r) ? ' · EMERGENCIAL' : ''}`, requestId: r.id, at: r.createdAt, read: false, kind: isEmergency(r) ? 'emergency' : 'new' })));
  // decisões recentes viram notificações para os inspetores
  reqs.filter(({ r }) => r.decidedAt && r.decidedAt > nowTs - 30 * DAY).forEach(({ r }) => repo.put('notifications', {
    id: randomId(8), userId: r.userId, requestId: r.id, at: r.decidedAt, read: r.decidedAt < nowTs - 5 * DAY, decidedBy: r.decidedByName,
    kind: r.status === 'declined' ? 'declined' : 'approved', reason: r.decisionNote || '',
    text: r.status === 'declined' ? `Solicitação ${r.code} recusada.` : `Solicitação ${r.code} aprovada: ${fmtN(r.approvedQty)} selos.`,
  }));
  // hierarquia da demonstração: um ADM por turno (1º e 2º); o 3º turno fica direto com o gestor
  const pwAdm = await hashPassword('adm123');
  const adms = [{ name: 'Marcos Tavares', matricula: '3001', shift: '1º Turno' }, { name: 'Simone Prado', matricula: '3002', shift: '2º Turno' }].map((a) => {
    const u = { id: randomId(10), ...a, role: 'admin', inspectorNumber: null, sector: 'Qualidade', active: true, createdAt: nowTs - 150 * DAY, mustChangePassword: false, passwordHash: pwAdm, ownerId: mgrs[0].id, ownerRole: 'manager', ownerName: mgrs[0].name, lastLoginAt: nowTs - 7200000 };
    repo.put('users', u); return u;
  });
  const shiftMap = { A: '1º Turno', B: '2º Turno', C: '3º Turno' };
  const byShift = { '1º Turno': adms[0], '2º Turno': adms[1] };
  const gestor = { id: mgrs[0].id, role: 'manager', name: mgrs[0].name };
  const ownerOf = {};
  repo.all('users').forEach((u) => {
    if (u.role === 'manager') { u.shift = ''; repo.put('users', u); return; }
    if (u.role !== 'requester') return;
    u.shift = shiftMap[u.shift] || u.shift;
    const o = byShift[u.shift] || gestor;
    Object.assign(u, { ownerId: o.id, ownerRole: o.role, ownerName: o.name, createdBy: o.id });
    ownerOf[u.id] = o; repo.put('users', u);
  });
  ['requests', 'deliveries', 'checks'].forEach((c) => repo.all(c).forEach((x) => { x.teamId = ownerOf[x.userId]?.id ?? null; if (x.shift) x.shift = shiftMap[x.shift] || x.shift; repo.put(c, x); }));
  // avisos de pedidos pendentes: caixa comum dos gestores + ADM do time
  repo.all('notifications').filter((n) => mgrs.some((m) => m.id === n.userId)).forEach((n) => repo.del('notifications', n.id));
  repo.all('requests').filter((r) => r.status === 'pending').forEach((r) => {
    const n = { text: `${r.userName} (nº ${r.inspectorNumber}) pediu ${fmtN(Math.round(r.quantity / s.sealsPerCard))} cartelas (${fmtN(r.quantity)} selos)${isEmergency(r) ? ' · EMERGENCIAL' : ''}`, requestId: r.id, at: r.createdAt, read: false, kind: isEmergency(r) ? 'emergency' : 'new' };
    repo.put('notifications', { id: randomId(8), userId: MANAGERS_INBOX, ...n });
    const o = ownerOf[r.userId]; if (o && o.role === 'admin') repo.put('notifications', { id: randomId(8), userId: o.id, ...n });
  });
  return true;
}
