// El centro: guarda las sesiones, le da a cada una sus herramientas y lleva los mensajes entre ellas.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { Session, MODES } from './session.js';
import { wrapPeer } from './transcript.js';
import { config } from './config.js';
import { Changes } from './changes.js';
import { Files } from './files.js';
import { ROOT, listProjects, findProject, isTrusted, label } from './projects.js';
import { JARVIS_PROMPT, WORKER_PROMPT } from './prompts.js';

const SWIFTBAR = fs.existsSync('/Applications/SwiftBar.app');
const YO = config.nombre;
const REPO = path.resolve(import.meta.dirname, '..');
const MAX_DEPTH = 8; // tope de mensajes encadenados entre agentes sin que intervenga la persona
const MAX_OPEN = 15; // a partir de acá los agentes no abren más; la persona sí puede
const RANK = { plan: 0, default: 1, acceptEdits: 2, auto: 3 };
const txt = (s) => ({ content: [{ type: 'text', text: s }] });
const bad = (s) => ({ ...txt(s), isError: true });

function run(cmd, args) {
  const p = spawn(cmd, args, { stdio: 'ignore' });
  p.on('error', (e) => console.error(cmd, e.message));
  return p;
}

export class Hub {
  constructor(dataDir, emit) {
    this.file = path.join(dataDir, 'estado.json');
    this.emit = emit;
    fs.mkdirSync(dataDir, { recursive: true });
    this.files = new Files(dataDir);
    this.changes = new Changes(dataDir);
    let st = {};
    if (fs.existsSync(this.file)) st = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    this.trusted = st.trusted || [];
    this.feed = st.feed || [];
    this.rules = st.rules || {}; // carpeta -> permisos habilitados desde la app
    this.isLooking = () => false;
    this.defaultMode = st.defaultMode || 'auto';
    this.sessions = new Map((st.sessions || []).map((d) => [d.id, new Session(d, this)]));
    if (!this.sessions.has('jarvis')) {
      this.sessions.set('jarvis', new Session({ id: 'jarvis', name: 'Jarvis', project: 'Principal', cwd: REPO }, this));
    }
  }

  save() {
    clearTimeout(this.saving);
    this.saving = setTimeout(() => this.saveNow(), 200);
  }
  saveNow() {
    clearTimeout(this.saving);
    const { trusted, feed, defaultMode, rules } = this;
    fs.writeFileSync(this.file + '.tmp', JSON.stringify({ trusted, feed, defaultMode, rules, sessions: [...this.sessions.values()] }, null, 1), { mode: 0o600 });
    fs.renameSync(this.file + '.tmp', this.file);
  }

  // ---- avisos a la pantalla
  metaChanged(s) { this.keepAwake(); if (this.sessions.has(s.id)) this.emit({ t: 'meta', s: s.meta() }); this.save(); }
  itemChanged(s, i) { this.emit({ t: 'item', id: s.id, i, item: s.items[i] }); }
  delta(s, text) { this.emit({ t: 'delta', id: s.id, text }); }
  snapshot() {
    return {
      t: 'state', sessions: [...this.sessions.values()].map((s) => s.meta()), feed: this.feed, defaultMode: this.defaultMode, marca: config.marca,
      projects: listProjects().map((p) => ({ ...p, trusted: isTrusted(p.path, this.trusted) })),
    };
  }

  // ---- avisos de la Mac: salen del motor, así llegan aunque la ventana esté cerrada
  notify(s, body, sound = 'Glass') {
    if (process.env.HARNES_QUIET || this.isLooking(s.id)) return;
    const title = s.id === 'jarvis' ? 'Jarvis' : `${s.name} · ${s.project}`;
    body = body.replace(/[*`#]/g, '').replace(/\s+/g, ' ').slice(0, 160);
    if (SWIFTBAR) { // sus avisos se pueden tocar para ir a la sesión
      const q = Object.entries({ plugin: 'jarvis', title, body, href: `jarvis://ir/${s.id}` });
      run('/usr/bin/open', ['-g', 'swiftbar://notify?' + q.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')]);
    } else run('/usr/bin/osascript', ['-e', 'on run a\ndisplay notification (item 2 of a) with title (item 1 of a)\nend run', title, body]);
    run('/usr/bin/afplay', [`/System/Library/Sounds/${sound}.aiff`]);
  }
  announce(s, turn, ok, text) {
    if (s.blocked.length) return this.notify(s, `Necesita que habilites: ${s.blocked.at(-1).summary}`, 'Ping');
    if (!ok) return this.notify(s, 'Falló: ' + text, 'Basso');
    if (s.queue.length || s.waitingOn.length || (s.id === 'jarvis' && turn?.from)) return; // sigue, o ya avisó la sesión
    this.notify(s, 'Terminó: ' + text);
  }
  // La Mac no se duerme mientras alguna sesión trabaja (la pantalla sí puede apagarse).
  keepAwake() {
    const busy = [...this.sessions.values()].some((s) => s.status === 'trabajando');
    if (busy && !this.caf) this.caf = run('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)]);
    if (!busy && this.caf) { this.caf.kill(); this.caf = null; }
  }

  // ---- permisos habilitados desde la app, por proyecto
  rulesFor(cwd) { return this.rules[cwd] || []; }
  async setRules(cwd, list) {
    this.rules[cwd] = [...new Set(list)];
    this.save();
    for (const s of this.sessions.values()) if (s.cwd === cwd && s.q) await s.q.applyFlagSettings({ permissions: { allow: this.rules[cwd] } });
  }
  addRule(cwd, rule) { return this.setRules(cwd, [...this.rulesFor(cwd), rule]); }

  // ---- sesiones
  open({ project, name, mode, sid, fork, by }) {
    const s = new Session({
      name: this.freeName(name || project.name), project: project.name, cwd: project.path, sid, fork, by,
      mode: mode || this.defaultMode, trusted: isTrusted(project.path, this.trusted),
    }, this);
    this.sessions.set(s.id, s);
    s.changed();
    if (!s.trusted) this.notify(s, 'Confirmá si confiás en la carpeta para arrancar', 'Ping');
    return s;
  }
  // Una sesión no puede abrir otra con más permisos que los suyos.
  childMode(s) {
    return s.id !== 'jarvis' && RANK[s.mode] < RANK[this.defaultMode] ? s.mode : this.defaultMode;
  }
  freeName(base) {
    base = base.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Sesión';
    const used = new Set([...this.sessions.values()].map((s) => s.name));
    let n = base;
    for (let i = 2; used.has(n); i++) n = `${base} ${i}`;
    return n;
  }
  async trust(id) {
    const s = this.sessions.get(id);
    if (!s) return;
    if (!this.trusted.includes(s.cwd)) this.trusted.push(s.cwd);
    for (const x of this.sessions.values()) if (x.cwd === s.cwd) { x.trusted = true; await x.ensureBase(); x.pump(); }
  }
  close(id) {
    const s = this.sessions.get(id);
    if (!s || id === 'jarvis') return;
    const waiting = [s.current, ...s.queue, ...s.owed].filter((t) => t?.reply);
    s.sleep();
    this.sessions.delete(id);
    this.changes.forget(id);
    this.emit({ t: 'gone', id });
    for (const t of waiting) this.reply(s, t, false, `${YO} cerró la sesión antes de que terminara.`);
    this.save();
  }
  setDefaultMode(m) { if (MODES.includes(m)) { this.defaultMode = m; this.save(); this.emit({ t: 'defaultMode', mode: m }); } }

  find(ref) {
    const r = String(ref).trim().toLowerCase();
    const all = [...this.sessions.values()];
    return all.find((s) => s.id === r || s.name.toLowerCase() === r);
  }

  // ---- mensajes entre agentes
  deliver(from, to, kind, text, { depth, reply }) {
    const m = { at: Date.now(), from: from.name, fromId: from.id, to: to.name, toId: to.id, kind, text: text.slice(0, 1500) };
    this.feed.push(m);
    this.feed = this.feed.slice(-200);
    this.emit({ t: 'feed', m });
    if (reply) from.waitingOn.push(to.id);
    to.send({ text: wrapPeer(from.name, kind, text), from: from.id, depth, reply: reply ? from.id : null });
  }
  reply(s, turn, ok, text) {
    const to = this.sessions.get(turn.reply);
    if (!to) return;
    const w = to.waitingOn.indexOf(s.id);
    if (w >= 0) to.waitingOn.splice(w, 1);
    const body = (ok ? '' : 'NO TERMINÓ: ') + (text || '(sin texto)').slice(0, 8000);
    this.deliver(s, to, 'respuesta', body, { depth: turn.depth + 1, reply: false });
  }
  // Al terminar un pedido de otro agente, la respuesta final vuelve sola a quien lo pidió.
  // Si la sesión quedó esperando a una tercera, contesta recién cuando esa le responde.
  turnDone(s, turn, ok, text) {
    if (turn?.reply) s.owed.push(turn);
    const now = s.owed.filter((t) => !ok || !s.waitingOn.length || this.waitsFor(s, t.reply));
    s.owed = s.owed.filter((t) => !now.includes(t));
    for (const t of now) this.reply(s, { ...t, depth: Math.max(t.depth, turn?.depth ?? 0) }, ok, text);
    this.save();
  }
  // ¿s está esperando (directa o indirectamente) a la sesión id? Si es así no puede hacerla esperar: se trabarían las dos.
  waitsFor(s, id, visited = new Set()) {
    if (!s || visited.has(s.id)) return false;
    visited.add(s.id);
    return s.waitingOn.some((x) => x === id || this.waitsFor(this.sessions.get(x), id, visited));
  }

  toolsFor(s) {
    const depth = () => (s.current?.depth ?? 0) + 1;
    const tooDeep = () => depth() > MAX_DEPTH && bad(`Ya hay demasiados mensajes encadenados entre agentes. Resumile a ${YO} dónde quedó y esperá que él siga.`);
    const tools = [
      tool('listar_sesiones', 'Sesiones abiertas en Jarvis: nombre, proyecto y estado.', {}, async () =>
        txt([...this.sessions.values()].map((x) => `- ${x.name} · ${x.project} · ${x.status}${x === s ? ' (sos vos)' : ''}`).join('\n')),
      { annotations: { readOnlyHint: true } }),
      tool('enviar_mensaje', 'Le manda un pedido o pregunta a otra sesión. No esperes: su respuesta te llega sola como mensaje nuevo cuando termina.',
        { sesion: z.string().describe('Nombre exacto de la sesión'), mensaje: z.string() }, async ({ sesion, mensaje }) => {
          const to = this.find(sesion);
          if (!to) return bad(`No hay una sesión "${sesion}". Usá listar_sesiones.`);
          if (to === s) return bad('Esa sesión sos vos.');
          const deep = tooDeep();
          if (deep) return deep;
          this.deliver(s, to, 'pedido', mensaje, { depth: depth(), reply: true });
          return txt(`Enviado a ${to.name} (${to.status}). La respuesta te llega sola; terminá tu turno.`);
        }),
    ];
    tools.push(
      tool('listar_proyectos', 'Todos los proyectos.', {}, async () =>
        txt(listProjects().map(label).join('\n')), { annotations: { readOnlyHint: true } }),
      tool('abrir_sesion', 'Abre una sesión nueva de Claude Code en un proyecto y le da la tarea. Su respuesta te llega sola cuando termina.',
        { proyecto: z.string(), nombre: z.string().describe('Título corto de la tarea'), tarea: z.string().describe('Instrucciones completas: la sesión no ve esta charla') },
        async ({ proyecto, nombre, tarea }) => {
          const { project, candidates } = findProject(proyecto);
          if (!project) return bad(candidates.length ? 'Hay varios: ' + candidates.map(label).join(', ') : 'No encontré ese proyecto. Usá listar_proyectos.');
          const deep = tooDeep();
          if (deep) return deep;
          if (this.sessions.size > MAX_OPEN) return bad(`Ya hay muchas sesiones abiertas. Usá una existente o pedile a ${YO} que cierre alguna.`);
          const n = this.open({ project, name: nombre, mode: this.childMode(s), by: s.name });
          this.deliver(s, n, 'pedido', tarea, { depth: depth(), reply: true });
          return txt(`Abierta "${n.name}" en ${project.name}.` + (n.trusted ? '' : ` Todavía no arranca: ${YO} tiene que confirmar en pantalla que confía en esa carpeta.`));
        }),
      tool('leer_sesion', 'Lee lo último que pasó en una sesión.', { sesion: z.string(), ultimos: z.number().int().min(1).max(40).default(10) },
        async ({ sesion, ultimos }) => {
          const x = this.find(sesion);
          if (!x) return bad(`No hay una sesión "${sesion}".`);
          const items = (await x.loadItems()).slice(-ultimos);
          return txt(`Estado: ${x.status}\n` + items.map((i) => `[${i.k}] ${(i.k === 'tool' ? `${i.name}: ${i.summary}` : i.text).slice(0, 1500)}`).join('\n'));
        }, { annotations: { readOnlyHint: true } }),
    );
    return tools;
  }

  optionsFor(s) {
    const tools = this.toolsFor(s);
    const base = {
      mcpServers: { harnes: createSdkMcpServer({ name: 'harnes', tools, alwaysLoad: true }) },
      allowedTools: tools.map((t) => `mcp__harnes__${t.name}`),
      additionalDirectories: [this.files.dir],
    };
    if (s.id !== 'jarvis') return { ...base, systemPrompt: { type: 'preset', preset: 'claude_code', append: WORKER_PROMPT(s) } };
    return {
      ...base,
      systemPrompt: JARVIS_PROMPT,
      model: config.modelo,
      tools: ['Read', 'Glob', 'Grep', 'AskUserQuestion'], // Jarvis mira y delega; no edita ni ejecuta
      disallowedTools: ['Read(**/.env*)', 'Read(~/.config/cuentas/**)'],
      additionalDirectories: [ROOT, this.files.dir],
      strictMcpConfig: true,
    };
  }

  shutdown() {
    this.saveNow();
    for (const s of this.sessions.values()) if (s.q) { this.sessions.delete(s.id); s.sleep(); }
    clearTimeout(this.saving);
  }
}
