import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';
import { listSessions } from '@anthropic-ai/claude-agent-sdk';
import { Hub } from './hub.js';
import { Voice } from './voice.js';
import { imageType } from './files.js';
import { listProjects } from './projects.js';

const run = promisify(execFile);
const REPO = path.resolve(import.meta.dirname, '..');
const PORT = Number(process.env.HARNES_PORT || 4747);
const HOSTS = [`localhost:${PORT}`, `127.0.0.1:${PORT}`];
const FILES = {
  '/': ['public/index.html', 'text/html'],
  '/app.js': ['public/app.js', 'text/javascript'],
  '/style.css': ['public/style.css', 'text/css'],
  '/icon.svg': ['public/icon.svg', 'image/svg+xml'],
  '/geist.woff2': ['public/fuente/Geist-Variable.woff2', 'font/woff2'],
  '/diff.js': ['node_modules/diff2html/bundles/js/diff2html.min.js', 'text/javascript'],
  '/diff.css': ['node_modules/diff2html/bundles/css/diff2html.min.css', 'text/css'],
  '/marked.js': ['node_modules/marked/lib/marked.esm.js', 'text/javascript'],
  '/purify.js': ['node_modules/dompurify/dist/purify.es.mjs', 'text/javascript'],
};

// Esta app puede ejecutar cosas en la Mac: solo escucha local y solo acepta a su propia página.
const okHost = (req) => HOSTS.includes(req.headers.host);
const okOrigin = (req) => HOSTS.some((h) => req.headers.origin === `http://${h}`);

const server = http.createServer((req, res) => {
  if (!okHost(req)) return res.writeHead(403).end();
  const url = new URL(req.url, 'http://x');
  if (req.method === 'POST' && url.pathname === '/subir') {
    if (!okOrigin(req)) return res.writeHead(403).end();
    return hub.files.save(req, url.searchParams.get('nombre') || 'archivo').then(
      (r) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(r)),
      (e) => { if (!res.destroyed) res.writeHead(413, { connection: 'close' }).end(e.message); });
  }
  if (req.method === 'POST' && url.pathname === '/voz') {
    if (!okOrigin(req)) return res.writeHead(403).end();
    const names = [...hub.sessions.values()].map((s) => s.name).concat(listProjects().map((p) => p.name));
    return voice.transcribe(req, names).then(
      (text) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ text })),
      (e) => { if (!res.destroyed) res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' }).end(e.message); });
  }
  if (req.method === 'GET' && url.pathname === '/estado') { // lo lee el menú de la barra
    const list = [...hub.sessions.values()].map((s) => ({ id: s.id, name: s.name, project: s.project, status: s.status }));
    return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(list));
  }
  if (req.method === 'POST' && url.pathname === '/ir') {
    if (req.headers.origin && !okOrigin(req)) return res.writeHead(403).end();
    for (const ws of wss.clients) send(ws, { t: 'opened', id: url.searchParams.get('id') });
    return res.writeHead(204).end();
  }
  if (req.method === 'GET' && url.pathname.startsWith('/adjunto/')) {
    let ref = '';
    try { ref = decodeURIComponent(url.pathname.slice(9)); } catch {}
    const file = hub.files.resolve(ref);
    if (!file || !imageType(file)) return res.writeHead(404).end();
    res.writeHead(200, { 'content-type': imageType(file), 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' });
    return fs.createReadStream(file).pipe(res);
  }
  const f = FILES[url.pathname];
  if (req.method !== 'GET' || !f) return res.writeHead(404).end();
  res.writeHead(200, {
    'content-type': f[1] + '; charset=utf-8', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; connect-src 'self' ws://localhost:* ws://127.0.0.1:*; frame-ancestors 'none'; base-uri 'none'",
  });
  fs.createReadStream(path.join(REPO, f[0])).pipe(res);
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 2e6 });
server.on('upgrade', (req, sock, head) => {
  if (!okHost(req) || !okOrigin(req)) return sock.end('HTTP/1.1 403 Forbidden\r\n\r\n');
  wss.handleUpgrade(req, sock, head, (ws) => wss.emit('connection', ws));
});
const send = (ws, o) => ws.readyState === 1 && ws.send(JSON.stringify(o));
const DATA = process.env.HARNES_DATA || path.join(REPO, 'data');
const voice = new Voice(REPO, DATA);
const hub = new Hub(DATA, (o) => { for (const ws of wss.clients) send(ws, o); });

hub.isLooking = (id) => [...wss.clients].some((ws) => ws.looking === id);
const projectAt = (p) => listProjects().find((x) => x.path === p);

const handlers = {
  async open(ws, { id }) {
    const s = hub.sessions.get(id);
    if (s) { const items = await s.loadItems(); send(ws, { t: 'items', id, items }); }
  },
  send(ws, { id, text = '', files }) {
    const full = hub.files.attach(text.trim(), files);
    if (full) return hub.sessions.get(id)?.send({ text: full, depth: 0 });
  },
  async new(ws, { project, text = '', sid, name, files }) {
    const full = hub.files.attach(text.trim(), files);
    const p = projectAt(project);
    if (!p) throw new Error('Ese proyecto no existe');
    let fork = false;
    if (sid) {
      const dup = [...hub.sessions.values()].find((s) => s.sid === sid);
      if (dup) return send(ws, { t: 'opened', id: dup.id });
      fork = (await liveIds()).has(sid); // abierta en una Terminal: seguimos en una copia para no pisarla
    }
    const s = hub.open({ project: p, name: name || text.trim().split('\n')[0].slice(0, 45), sid, fork });
    if (full) await s.send({ text: full, depth: 0 });
    send(ws, { t: 'opened', id: s.id });
  },
  async past(ws, { project }) {
    if (!projectAt(project)) return;
    const [list, live] = await Promise.all([listSessions({ dir: project, limit: 12 }), liveIds()]);
    send(ws, { t: 'past', project, list: list.map((x) => ({ sid: x.sessionId, title: x.summary, at: x.lastModified, live: live.has(x.sessionId) })) });
  },
  async changes(ws, { id, all }) {
    const s = hub.sessions.get(id);
    if (!s || id === 'jarvis') return;
    const r = !s.trusted ? { error: 'Primero confirmá que confiás en la carpeta.' } : !all && !s.base ? { error: 'Todavía no hay nada para comparar: aparece desde el primer mensaje.' } : await hub.changes.diff(s.cwd, id, all ? null : s.base);
    send(ws, { t: 'changes', id, all: !!all, ...r });
  },
  look(ws, { id }) { ws.looking = id; },
  unblock(ws, { id, ask, decision }) { return hub.sessions.get(id)?.unblock(ask, decision); },
  rules(ws, { id }) {
    const s = hub.sessions.get(id);
    if (!s) return;
    const files = [[path.join(os.homedir(), '.claude/settings.json'), 'Todos los proyectos'], [path.join(s.cwd, '.claude/settings.json'), 'Proyecto'], [path.join(s.cwd, '.claude/settings.local.json'), 'Proyecto (local)']];
    const others = files.flatMap(([f, from]) => {
      try { const p = JSON.parse(fs.readFileSync(f, 'utf8')).permissions || {}; return ['allow', 'ask', 'deny'].flatMap((k) => (p[k] || []).map((rule) => ({ rule, kind: k, from }))); } catch { return []; }
    });
    send(ws, { t: 'rules', id, mine: hub.rulesFor(s.cwd), others });
  },
  async setRules(ws, { id, list }) {
    const s = hub.sessions.get(id);
    if (!s) return;
    const bad = list.find((r) => typeof r !== 'string' || !/^[A-Za-z_][\w-]*(\([\s\S]+\))?$/.test(r));
    if (bad != null) throw new Error('Esa regla no tiene la forma correcta. Ejemplo: Bash(npm run build *)');
    await hub.setRules(s.cwd, list);
    handlers.rules(ws, { id });
  },
  answer(ws, m) { hub.sessions.get(m.id)?.answer(m.ask, m); },
  mode(ws, { id, mode }) { return hub.sessions.get(id)?.setMode(mode); },
  defaultMode(ws, { mode }) { hub.setDefaultMode(mode); },
  interrupt(ws, { id }) { return hub.sessions.get(id)?.interrupt(); },
  trust(ws, { id }) { return hub.trust(id); },
  close(ws, { id }) { hub.close(id); },
};

// Falla cerrado: si no sabemos qué está abierto, mejor no retomar.
async function liveIds() {
  const { stdout } = await run('claude', ['agents', '--json'], { timeout: 10_000 });
  return new Set(JSON.parse(stdout).filter((a) => a.pid).map((a) => a.sessionId));
}

wss.on('connection', (ws) => {
  send(ws, hub.snapshot());
  ws.on('message', async (raw) => {
    try {
      const m = JSON.parse(raw);
      if (Object.hasOwn(handlers, m.t)) await handlers[m.t](ws, m);
    } catch (e) { console.error(e); send(ws, { t: 'error', text: e.message }); }
  });
});

server.on('error', (e) => { console.error(e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => console.log(`Jarvis en http://localhost:${PORT}`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { hub.shutdown(); process.exit(0); });
