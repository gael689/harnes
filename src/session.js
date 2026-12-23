// Una sesión de Claude Code manejada desde la app.
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { query, getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { config } from './config.js';
import { apply, userItem } from './transcript.js';

const CLAUDE = process.env.HARNES_CLAUDE || path.join(os.homedir(), '.local/bin/claude');
const IDLE_MS = 15 * 60_000;
export const MODES = ['default', 'acceptEdits', 'plan', 'auto'];

// Salvo que se pida, sin claves de API (usa el login de Claude Code), y sin rastros de otra sesión que nos haya lanzado.
function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_PROJECT_DIR|CLAUDE_EFFORT)/.test(k)) delete env[k];
    if (!config.usarApiKey && /^ANTHROPIC_(API_KEY|AUTH_TOKEN|BASE_URL)/.test(k)) delete env[k];
  }
  return { ...env, HARNES: '1' }; // el hook claude-estado lo usa para no avisar dos veces
}

export class Session {
  constructor(data, hub) {
    this.id = data.id || randomUUID().slice(0, 8);
    this.name = data.name;
    this.cwd = data.cwd;
    this.project = data.project;
    this.sid = data.sid || null; // id de la conversación en Claude Code
    this.fork = data.fork || false; // la próxima vez, seguir en una copia
    this.mode = MODES.includes(data.mode) ? data.mode : 'default';
    this.doneAt = data.doneAt || 0;
    this.createdAt = data.createdAt || Date.now();
    this.trusted = data.trusted ?? true;
    this.base = data.base || null; // foto del código al arrancar
    this.by = data.by || null; // nombre de la sesión que la abrió
    this.queue = data.queue || [];
    this.hub = hub;
    this.items = null;
    this.pending = new Map();
    this.blocked = []; // acciones que frenó el modo automático
    this.inputs = new Map();
    this.waitingOn = []; // sesiones a las que les pidió algo y todavía no contestaron
    this.owed = []; // pedidos que tiene que contestar cuando le respondan a ella
    this.tasks = new Set();
    this.current = null;
    this.busy = false;
    this.error = null;
    this.q = null;
  }

  toJSON() {
    const { id, name, cwd, project, sid, fork, mode, doneAt, createdAt, trusted, queue, by, base } = this;
    return { id, name, cwd, project, sid, fork, mode, doneAt, createdAt, trusted, queue, by, base };
  }

  get status() {
    if (!this.trusted) return 'confianza';
    if (this.pending.size) return 'espera';
    if (this.current || this.busy) return 'trabajando';
    if (this.blocked.length) return 'espera';
    if (this.error) return 'error';
    return 'listo';
  }

  meta() {
    return {
      id: this.id, name: this.name, project: this.project, cwd: this.cwd, status: this.status, mode: this.mode,
      doneAt: this.doneAt, error: this.error, awake: !!this.q, queued: this.queue.length, main: this.id === 'jarvis', by: this.by,
      blocked: this.blocked, pending: [...this.pending.values()].map((p) => p.view),
    };
  }

  changed() { this.hub.metaChanged(this); }

  async loadItems() {
    if (this.items) return this.items;
    this.loading ??= (async () => {
      const items = [];
      if (this.sid) {
        try {
          for (const m of await getSessionMessages(this.sid, { dir: this.cwd })) apply(items, m);
        } catch (e) { items.push({ k: 'note', text: 'No pude leer el historial: ' + e.message }); }
      }
      this.items = items;
    })();
    await this.loading;
    return this.items;
  }

  add(item) {
    this.items.push(item);
    this.hub.itemChanged(this, this.items.length - 1);
  }

  // turn: { text, from?, depth, reply? }  (reply = id de la sesión que espera la respuesta)
  async send(turn) {
    await this.loadItems();
    await this.ensureBase();
    if (!turn.from) this.blocked = [];
    this.queue.push(turn);
    this.pump();
  }

  // Antes del primer mensaje, para poder mostrar después qué cambió. Nunca en carpetas sin confirmar.
  async ensureBase() {
    if (this.base || !this.trusted || this.id === 'jarvis') return;
    this.basing ??= this.hub.changes.snapshot(this.cwd, this.id).then((b) => { this.base = b; }, (e) => console.error('foto', this.project, e.message)).finally(() => { this.basing = null; });
    await this.basing;
  }

  pump() {
    clearTimeout(this.idle);
    if (this.trusted && !this.current && !this.busy && this.queue.length) {
      this.current = this.queue.shift();
      this.error = null;
      this.lastText = '';
      this.add(userItem(this.current.text));
      if (!this.q) this.start();
      this.input.push({ type: 'user', message: { role: 'user', content: this.current.text }, parent_tool_use_id: null });
    } else if (this.q && !this.current && !this.busy) {
      this.idle = setTimeout(() => {
        if (!this.current && !this.busy && !this.pending.size && !this.tasks.size) this.sleep();
      }, IDLE_MS);
      this.idle.unref();
    }
    this.changed();
  }

  start() {
    const buf = [];
    let wake = null, ended = false;
    this.input = {
      push: (m) => { buf.push(m); wake?.(); },
      end: () => { ended = true; wake?.(); },
    };
    async function* stream() {
      while (true) {
        while (buf.length) yield buf.shift();
        if (ended) return;
        await new Promise((r) => { wake = r; });
        wake = null;
      }
    }
    const opts = this.hub.optionsFor(this);
    const q = query({
      prompt: stream(),
      options: {
        ...opts,
        cwd: this.cwd,
        env: cleanEnv(),
        pathToClaudeCodeExecutable: CLAUDE,
        permissionMode: this.mode,
        includePartialMessages: true,
        askWhenAutoModeCannotCheck: true, // si el control automático no responde, que decida la persona
        settingsDelivery: 'initialize',
        settings: { permissions: { allow: this.hub.rulesFor(this.cwd) } },
        canUseTool: (name, input, o) => this.ask(name, input, o),
        ...(this.sid ? { resume: this.sid, forkSession: this.fork } : { title: this.name }),
      },
    });
    this.q = q;
    this.read(q);
  }

  async read(q) {
    let fail = null;
    try {
      for await (const m of q) {
        if (this.q !== q) return;
        this.onMessage(m);
      }
    } catch (e) { fail = e; }
    if (this.q !== q) return; // la cerramos nosotros
    this.q = null;
    this.busy = false;
    this.tasks.clear();
    this.dropPending();
    if (this.current || fail) this.finish(false, fail?.message || 'Claude Code se cerró antes de terminar.');
    this.pump();
  }

  onMessage(m) {
    if (m.type === 'stream_event') {
      const d = m.event.delta;
      if (!m.parent_tool_use_id && d?.type === 'text_delta') this.hub.delta(this, d.text);
      return;
    }
    if (m.type === 'system') {
      if (m.subtype === 'permission_denied' && m.decision_reason_type !== 'rule') this.block(m);
      if (m.subtype === 'task_started') this.tasks.add(m.task_id);
      if (m.subtype === 'task_notification') this.tasks.delete(m.task_id);
      return;
    }
    if (m.type === 'assistant' || m.type === 'user') {
      if (m.type === 'assistant') for (const b of m.message.content || []) if (b.type === 'tool_use') this.inputs.set(b.id, b.input);
      if (m.type === 'assistant' && !m.parent_tool_use_id) {
        if (this.sid !== m.session_id) { this.sid = m.session_id; this.fork = false; this.hub.save(); }
        const text = (m.message.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
        if (text) this.lastText = text;
        if (!this.current && !this.busy) { this.busy = true; this.changed(); }
      }
      for (const i of apply(this.items, m)) this.hub.itemChanged(this, i);
      return;
    }
    if (m.type === 'result') {
      this.busy = false;
      // Un turno que Claude arrancó solo (p. ej. terminó algo en segundo plano) no cierra el pedido en curso.
      if (m.origin?.kind === 'task-notification' && this.current) return;
      const stopped = this.stopping;
      this.stopping = false;
      if (stopped) this.finish(false, `${config.nombre} lo interrumpió.`, true);
      else if (m.is_error) this.finish(false, m.result || m.errors?.join('\n') || m.subtype);
      else this.finish(true, m.result || this.lastText);
      this.pump();
    }
  }

  finish(ok, text, stopped = false) {
    const turn = this.current;
    this.current = null;
    this.inputs.clear();
    if (!ok) {
      this.error = stopped ? null : text;
      this.add({ k: 'note', text: stopped ? 'Interrumpido.' : 'Error: ' + text, error: !stopped });
    }
    this.doneAt = Date.now();
    if (!stopped) this.hub.announce(this, turn, ok, text);
    this.hub.turnDone(this, turn, ok, text);
  }

  // Claude pide permiso o hace una pregunta: queda pendiente hasta que la persona contesta en la pantalla.
  ask(tool, input, o) {
    return new Promise((resolve) => {
      const id = o.toolUseID;
      const canAlways = !!o.suggestions?.length && !o.suppressAlwaysAllowRule && tool !== 'AskUserQuestion' && tool !== 'ExitPlanMode';
      const done = (r) => {
        if (!this.pending.delete(id)) return;
        resolve(r);
        this.changed();
      };
      this.pending.set(id, {
        input, done, suggestions: o.suggestions,
        view: { id, tool, input, reason: o.decisionReason, canAlways, summary: toolLabel(tool, input) },
      });
      this.hub.notify(this, tool === 'AskUserQuestion' ? 'Te pregunta: ' + input.questions?.[0]?.question : tool === 'ExitPlanMode' ? 'Tiene un plan para que apruebes' : `Pide permiso para ${tool}: ${toolLabel(tool, input)}`, 'Ping');
      o.signal.addEventListener('abort', () => done({ behavior: 'deny', message: 'Cancelado' }), { once: true });
      this.changed();
    });
  }

  answer(id, { decision, message, answers }) {
    const p = this.pending.get(id);
    if (!p) return;
    if (decision === 'allow' || decision === 'always') {
      p.done({
        behavior: 'allow',
        updatedInput: answers ? { ...p.input, answers } : p.input,
        ...(decision === 'always' && p.view.canAlways ? { updatedPermissions: p.suggestions } : {}),
      });
    } else p.done({ behavior: 'deny', message: message || `${config.nombre} dijo que no.` });
  }

  block(m) {
    const input = this.inputs.get(m.tool_use_id);
    if (!input) return;
    const label = toolLabel(m.tool_name, input);
    this.blocked = this.blocked.filter((b) => b.summary !== label).slice(-4);
    // "Siempre" solo para comandos que se puedan escribir como regla exacta.
    const rule = m.tool_name === 'Bash' && !/[*\n]/.test(input.command) ? `Bash(${input.command})` : null;
    this.blocked.push({ id: m.tool_use_id, tool: m.tool_name, summary: label, reason: m.decision_reason || m.message, rule });
    this.changed();
  }

  // La persona habilita en pantalla una acción frenada: se la nombramos exacta, que es lo que Claude Code reconoce como aprobación.
  async unblock(id, decision) {
    const b = this.blocked.find((x) => x.id === id);
    if (!b) return;
    this.blocked = this.blocked.filter((x) => x !== b);
    if (decision === 'always' && b.rule) await this.hub.addRule(this.cwd, b.rule);
    if (decision === 'no') return this.changed();
    const rest = this.blocked;
    await this.send({ text: `Habilito esta acción exacta (${b.tool})${decision === 'always' ? '' : ', por esta vez'}:\n\n${b.summary}\n\nReintentala tal cual y seguí con lo que estabas haciendo.`, depth: 0 });
    this.blocked = rest;
    this.changed();
  }

  dropPending() {
    for (const p of [...this.pending.values()]) p.done({ behavior: 'deny', message: 'La sesión se cerró.' });
  }

  async setMode(mode) {
    if (!MODES.includes(mode)) return;
    if (this.q) await this.q.setPermissionMode(mode);
    this.mode = mode;
    this.changed();
  }

  async interrupt() {
    if (!this.q || !(this.current || this.busy)) return;
    this.stopping = true;
    this.dropPending();
    await this.q.interrupt();
  }

  // Apaga el proceso para liberar memoria; la conversación queda guardada y se retoma sola.
  sleep() {
    clearTimeout(this.idle);
    const q = this.q;
    this.q = null;
    this.current = null;
    this.busy = false;
    this.dropPending();
    this.input?.end();
    q?.close();
    this.changed();
  }
}

function toolLabel(tool, input) {
  if (tool === 'Bash') return input.command;
  if (tool === 'Edit') return `${input.file_path}\n\n- ${input.old_string}\n+ ${input.new_string}`;
  if (tool === 'Write') return `${input.file_path}\n\n${input.content}`;
  if (tool === 'ExitPlanMode') return input.plan || '';
  return JSON.stringify(input, null, 2);
}
