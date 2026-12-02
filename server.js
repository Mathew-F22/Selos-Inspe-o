// Servidor do Sistema de Selos de Inspeção — Node.js 22+, sem dependências externas.
// Banco: SQLite embutido (node:sqlite). Serve o app (PWA) e a API em /api/rpc.

import http from 'node:http';
import { readFile, stat, mkdir, readdir, unlink } from 'node:fs/promises';
import os from 'node:os';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createService, seedMinimal, seedDemo, AppError } from './public/js/core/service.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
// No Railway, o volume anexado informa o caminho em RAILWAY_VOLUME_MOUNT_PATH
const DATA_DIR = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.DATA_DIR || path.join(__dirname, 'data');
const PERSISTENT = !!process.env.RAILWAY_VOLUME_MOUNT_PATH || !process.env.RAILWAY_ENVIRONMENT;
const PUBLIC = path.join(__dirname, 'public');
const DEMO = process.argv.includes('--demo') || process.env.SEED_DEMO === '1';

await mkdir(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'selos.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  CREATE TABLE IF NOT EXISTS docs (
    col  TEXT NOT NULL,
    id   TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (col, id)
  );
  CREATE INDEX IF NOT EXISTS docs_col ON docs(col);
`);
const q = {
  all: db.prepare('SELECT data FROM docs WHERE col = ?'),
  get: db.prepare('SELECT data FROM docs WHERE col = ? AND id = ?'),
  put: db.prepare('INSERT INTO docs (col, id, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(col, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'),
  del: db.prepare('DELETE FROM docs WHERE col = ? AND id = ?'),
};
const repo = {
  all: (col) => q.all.all(col).map((r) => JSON.parse(r.data)),
  get: (col, id) => { const r = q.get.get(col, id); return r ? JSON.parse(r.data) : null; },
  put: (col, doc) => { q.put.run(col, doc.id, JSON.stringify(doc), Date.now()); return doc; },
  del: (col, id) => { q.del.run(col, id); },
};

if (DEMO) { if (await seedDemo(repo)) console.log('Base de demonstração criada (gestor 1001/gestor123, inspetor 2001/selo123).'); }
else if (await seedMinimal(repo, process.env.ADMIN_PASSWORD || 'admin123')) console.log(`Primeiro acesso: matrícula "admin", senha ${process.env.ADMIN_PASSWORD ? 'definida em ADMIN_PASSWORD' : '"admin123"'} (troca obrigatória).`);
if (!PERSISTENT) console.warn('ATENÇÃO: nenhum volume anexado no Railway. Os dados serão perdidos a cada nova publicação. Anexe um volume ao serviço.');

const service = createService(repo);

// Limpeza de sessões expiradas a cada hora
setInterval(() => { const now = Date.now(); repo.all('sessions').forEach((s) => s.expires < now && repo.del('sessions', s.id)); }, 3600000).unref();

// Limite simples de requisições de login por IP
const loginHits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const arr = (loginHits.get(ip) || []).filter((t) => now - t < 60000);
  arr.push(now); loginHits.set(ip, arr);
  return arr.length > 20;
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}
function json(res, status, obj) { send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); }

async function readBody(req, limit = 2_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new AppError('Requisição muito grande.', 413)); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/health') return json(res, 200, { ok: true, mode: 'server', persistent: PERSISTENT, time: Date.now() });
    if (url.pathname === '/api/rpc' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
      if (body.action === 'login' && rateLimited(ip)) throw new AppError('Muitas tentativas. Aguarde um minuto.', 429);
      const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || null;
      const result = await service.call(token, body.action, body.payload || {});
      return json(res, 200, result);
    }
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'Rota não encontrada.' });

    // Arquivos estáticos (com fallback para o app)
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    let file = path.normalize(path.join(PUBLIC, rel));
    if (!file.startsWith(PUBLIC)) return send(res, 403, 'Proibido');
    if (!existsSync(file) || (await stat(file)).isDirectory()) file = path.join(PUBLIC, 'index.html');
    const ext = path.extname(file);
    const data = await readFile(file);
    const cache = ext === '.html' || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=3600';
    send(res, 200, data, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': cache });
  } catch (err) {
    const status = err instanceof AppError ? err.status : err instanceof SyntaxError ? 400 : 500;
    if (status === 500) console.error(err);
    json(res, status, { error: status === 500 ? 'Erro interno. Tente novamente.' : err.message });
  }
});

// Backup automático: uma cópia consistente do banco por dia em DATA_DIR/backups (mantém as 30 mais recentes)
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
async function dailyBackup() {
  try {
    await mkdir(BACKUP_DIR, { recursive: true });
    const day = new Date().toISOString().slice(0, 10);
    const file = path.join(BACKUP_DIR, `selos_${day}.db`);
    if (!existsSync(file)) db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
    const old = (await readdir(BACKUP_DIR)).filter((f) => /^selos_\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse().slice(30);
    for (const f of old) await unlink(path.join(BACKUP_DIR, f));
  } catch (err) { console.error('Falha no backup automático:', err.message); }
}
if (!DEMO) { dailyBackup(); setInterval(dailyBackup, 3600000).unref(); }

server.listen(PORT, () => {
  console.log(`Selos de Inspeção rodando em http://localhost:${PORT} (dados em ${DATA_DIR})`);
  const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
  if (ips.length) console.log(`Na rede da empresa: ${ips.map((ip) => `http://${ip}:${PORT}`).join('  ou  ')}`);
});
