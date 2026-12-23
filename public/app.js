import { marked } from '/marked.js';
import DOMPurify from '/purify.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
const MODES = { default: 'Preguntar antes', acceptEdits: 'Editar sin preguntar', plan: 'Solo planear', auto: 'Automático' };
const ST = { espera: 'Te necesita', confianza: 'Confirmá la carpeta', trabajando: 'Trabajando', error: 'Falló', listo: 'Listo' };
const S = { sessions: new Map(), projects: [], feed: [], cur: null, items: [], live: '' };
const seen = JSON.parse(localStorage.seen || '{}');
const drafts = {};
let ws;

DOMPurify.addHook('afterSanitizeAttributes', (n) => { if (n.tagName === 'A' && !n.getAttribute('href')?.startsWith('#')) { n.target = '_blank'; n.rel = 'noopener noreferrer'; } });
const md = (text) => { const d = el('div', { className: 'md' }); d.innerHTML = DOMPurify.sanitize(marked.parse(text), { FORBID_TAGS: ['style', 'form', 'input', 'button'], FORBID_ATTR: ['style', 'id', 'class'] }); return d; };
const toast = (t) => { $('toast').textContent = t; $('toast').hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { $('toast').hidden = true; }, 5000); };
const send = (o) => { if (ws?.readyState === 1) { ws.send(JSON.stringify(o)); return true; } toast('Sin conexión con Jarvis. Reintentando…'); return false; };

function connect() {
  ws = new WebSocket(`ws://${location.host}`);
  ws.onmessage = (e) => { const m = JSON.parse(e.data); on[m.t]?.(m); };
  ws.onclose = () => { $('sub').textContent = 'Sin conexión. Reintentando…'; setTimeout(connect, 1500); };
}

const on = {
  state(m) {
    S.sessions = new Map(m.sessions.map((s) => [s.id, s])); S.projects = m.projects; S.feed = m.feed;
    $('marca').textContent = m.marca; $('default-mode').value = m.defaultMode; renderFeed();
    const want = location.hash.slice(1); if (want) history.replaceState(null, '', '/');
    go(S.sessions.has(want) ? want : S.sessions.has(S.cur) ? S.cur : S.sessions.has(localStorage.cur) ? localStorage.cur : 'jarvis');
  },
  meta({ s }) {
    if (s.id === S.cur && !$('diff').hidden && S.sessions.get(s.id)?.doneAt !== s.doneAt) askDiff(); // terminó algo: refrescar
    S.sessions.set(s.id, s);
    if (s.id === S.cur) { if (document.hasFocus()) markSeen(s); renderHead(); renderAsks(); }
    renderList();
  },
  gone({ id }) { S.sessions.delete(id); if (S.cur === id) go('jarvis'); else renderList(); },
  items({ id, items }) { if (id !== S.cur) return; S.items = items; S.live = ''; renderItems(); bottom(true); },
  item({ id, i, item }) {
    if (id !== S.cur) return;
    const stick = atBottom();
    if (item.k === 'text') { S.live = ''; renderLive(); }
    const base = Math.max(0, S.items.length - 400);
    const node = renderItem(item);
    if (S.items[i] && i >= base) S.nodes?.get(i)?.replaceWith(node); else $('items').append(node);
    S.nodes?.set(i, node);
    S.items[i] = item;
    bottom(stick);
  },
  delta({ id, text }) { if (id !== S.cur) return; const stick = atBottom(); S.live += text; renderLive(); bottom(stick); },
  feed({ m }) { S.feed.push(m); renderFeed(); },
  opened({ id }) { go(id); },
  past(m) { if (m.project === pick?.path) renderPast(m.list); },
  defaultMode({ mode }) { $('default-mode').value = mode; },
  error({ text }) { toast(text); },
};

const atBottom = () => $('log').scrollHeight - $('log').scrollTop - $('log').clientHeight < 90;
const bottom = (yes) => { if (yes) $('log').scrollTop = $('log').scrollHeight; };
function markSeen(s) { if (seen[s.id] !== s.doneAt) { seen[s.id] = s.doneAt; localStorage.seen = JSON.stringify(seen); } }
const unread = (s) => s.doneAt > (seen[s.id] || 0);

function go(id) {
  const s = S.sessions.get(id);
  if (!s) return;
  if (S.cur && S.cur !== id) drafts[S.cur] = $('text').value;
  if (S.cur !== id && voice?.box === $('text')) { voice.then = null; hush(); } // lo dictado queda en su sesión
  if (S.cur !== id) { $('text').value = drafts[id] || ''; grow(); }
  const changed = S.cur !== id;
  S.cur = localStorage.cur = id; S.items = []; S.live = '';
  if (changed) tab(false);
  markSeen(s); trays(); renderItems(); renderHead(); renderAsks(); renderList(); send({ t: 'open', id }); look();
  $('text').focus();
}

const ordered = () => [...S.sessions.values()].filter((s) => !s.main);
function row(s, key) {
  const st = s.status === 'listo' && unread(s) ? 'unread' : s.status;
  const b = el('button', { className: 'ses' + (s.id === S.cur ? ' on' : '') + (st === 'unread' ? ' unread' : ''), onclick: () => go(s.id), title: s.cwd },
    el('span', { className: 'dot ' + st }), el('b', { textContent: s.name }), el('kbd', { textContent: key == null ? '' : '⌘' + key }),
    el('small', { className: s.status, textContent: (s.main ? '' : s.project + ' · ') + (st === 'unread' ? 'Terminó' : ST[s.status]) }));
  return b;
}
function renderList() {
  const top = S.sessions.get('jarvis');
  $('main-session').replaceChildren(...(top ? [row(top, 0)] : []));
  const l = ordered();
  $('list').replaceChildren(...(l.length ? l.map((s, i) => row(s, i < 9 ? i + 1 : null)) : [el('p', { className: 'empty', textContent: 'Todavía no hay ninguna. Pedísela a Jarvis o tocá “+ Nueva”.' })]));
  const n = [...S.sessions.values()].filter((s) => ['espera', 'confianza'].includes(s.status)).length;
  document.title = (n ? `(${n}) ` : '') + 'Jarvis';
}
function renderHead() {
  const s = S.sessions.get(S.cur);
  $('title').textContent = s.name;
  $('sub').textContent = `${s.project} · ${ST[s.status]}` + (s.by ? ` · La abrió ${s.by}` : '') + (s.queued ? ` · ${s.queued} en cola` : '');
  $('mode').value = s.mode; $('bar').hidden = $('close').hidden = s.main;
  $('stop').hidden = !['trabajando', 'espera'].includes(s.status);
  $('text').placeholder = s.main ? 'Pedile algo a Jarvis: “en mi-web revisá tal cosa”' : `Escribile a ${s.name}`;
}
function renderItem(it) {
  if (it.k === 'user') return el('div', { className: 'it user' }, it.text || null, it.files ? el('div', { className: 'files' }, ...it.files.map((f) => f.img ? el('img', { src: '/adjunto/' + f.ref.split('/').map(encodeURIComponent).join('/'), alt: f.name, title: f.name, }) : el('div', { className: 'chip' }, el('span', { textContent: f.name })))) : null);
  if (it.k === 'peer') return el('div', { className: 'it peer' }, el('div', { className: 'from', textContent: it.kind === 'respuesta' ? `Respuesta de ${it.from}` : `Pedido de ${it.from}` }), md(it.text));
  if (it.k === 'note') return el('div', { className: 'it note' + (it.error ? ' error' : ''), textContent: it.text });
  if (it.k === 'tool') {
    const d = el('details', { className: 'it tool' + (it.error ? ' error' : '') });
    d.append(el('summary', {}, el('b', { textContent: it.name.replace(/^mcp__(.+?)__/, '$1 · ') + ' ' }), it.summary + (it.result == null ? ' …' : '')), el('pre', { textContent: it.input }));
    if (it.result) d.append(el('pre', { textContent: it.result }));
    return d;
  }
  return Object.assign(md(it.text), { className: 'it md' });
}
function renderItems() {
  S.nodes = new Map();
  const base = Math.max(0, S.items.length - 400);
  const nodes = S.items.slice(base).map((it, i) => { const n = renderItem(it); S.nodes.set(base + i, n); return n; });
  if (base) nodes.unshift(el('p', { className: 'note', textContent: `Se muestran los últimos 400 de ${S.items.length} pasos.` }));
  $('items').replaceChildren(...nodes); renderLive();
}
function renderLive() { $('live').hidden = !S.live; $('live').className = 'it md'; $('live').replaceChildren(...(S.live ? [md(S.live)] : [])); }

function renderAsks() {
  const s = S.sessions.get(S.cur);
  const key = JSON.stringify([s.id, s.status === 'confianza', s.pending.map((p) => p.id), s.blocked.map((b) => b.id)]);
  if (key === renderAsks.key) return; // no borrar lo que esté escribiendo
  renderAsks.key = key;
  const stick = atBottom();
  const cards = [...s.pending.map((p) => askCard(s, p)), ...s.blocked.map((b) => blockCard(s, b))];
  if (s.status === 'confianza') cards.push(el('div', { className: 'ask' }, el('h3', { textContent: `¿Confiás en la carpeta ${s.project}?` }),
    el('p', { textContent: `Claude Code va a poder leer y ejecutar lo que hay en ${s.cwd}, incluida su configuración. Es la misma pregunta que hace la primera vez en la Terminal.` }),
    el('div', { className: 'row' }, el('button', { className: 'primary', textContent: 'Confío, arrancar', onclick: () => send({ t: 'trust', id: s.id }) }), el('button', { textContent: 'No, cerrar sesión', onclick: () => send({ t: 'close', id: s.id }) }))));
  $('asks').replaceChildren(...cards);
  bottom(stick || cards.length);
}
function blockCard(s, b) {
  const ans = (decision) => send({ t: 'unblock', id: s.id, ask: b.id, decision });
  return el('div', { className: 'ask' }, el('h3', { textContent: `Claude Code frenó esta acción (${b.tool})` }), el('p', { className: 'note', textContent: b.reason || '' }), el('pre', { textContent: b.summary }),
    el('div', { className: 'row' }, el('button', { className: 'primary', textContent: 'Habilitar esta vez', onclick: () => ans('once') }), b.rule ? el('button', { textContent: 'Habilitar siempre en este proyecto', onclick: () => ans('always') }) : null, el('button', { textContent: 'Dejarla frenada', onclick: () => ans('no') })));
}
function askCard(s, p) {
  const ans = (o) => send({ t: 'answer', id: s.id, ask: p.id, ...o });
  if (p.tool === 'AskUserQuestion') {
    const f = el('form', { className: 'ask' });
    p.input.questions.forEach((q, i) => {
      const fs = el('fieldset', {}, el('legend', { textContent: q.question }));
      q.options.forEach((o) => fs.append(el('label', { className: 'opt' }, el('input', { type: q.multiSelect ? 'checkbox' : 'radio', name: 'q' + i, value: o.label }), el('div', {}, o.label, el('span', { textContent: o.description || '' })))));
      fs.append(el('input', { type: 'text', name: 'o' + i, placeholder: 'Otra respuesta… (espacio para hablar)' })); f.append(fs);
    });
    f.append(el('div', { className: 'row' }, el('button', { className: 'primary', textContent: 'Responder' }), el('button', { type: 'button', textContent: 'No responder', onclick: () => ans({ decision: 'deny', message: 'Prefirió no responder.' }) })));
    f.onsubmit = (e) => {
      e.preventDefault();
      const d = new FormData(f), answers = {};
      p.input.questions.forEach((q, i) => { const v = [...d.getAll('q' + i)]; const o = d.get('o' + i).trim(); if (o) { if (!q.multiSelect) v.length = 0; v.push(o); } if (v.length) answers[q.question] = v.join(', '); });
      if (Object.keys(answers).length < p.input.questions.length) return toast('Falta contestar alguna pregunta.');
      ans({ decision: 'allow', answers });
    };
    return f;
  }
  const plan = p.tool === 'ExitPlanMode';
  const why = el('input', { type: 'text', placeholder: 'Si no, ¿qué hago distinto?', ariaLabel: 'Motivo' });
  return el('div', { className: 'ask' }, el('h3', { textContent: plan ? 'Este es el plan. ¿Arranco?' : `¿Permitís usar ${p.tool.replace(/^mcp__(.+?)__/, '$1 · ')}?` }),
    p.reason ? el('p', { className: 'note', textContent: p.reason }) : null, plan ? md(p.summary) : el('pre', { textContent: p.summary }),
    el('div', { className: 'row' }, el('button', { className: 'primary', textContent: plan ? 'Arrancar' : 'Permitir', onclick: () => ans({ decision: 'allow' }) }),
      p.canAlways ? el('button', { textContent: 'Permitir siempre', onclick: () => ans({ decision: 'always' }) }) : null,
      why, el('button', { textContent: 'No', onclick: () => ans({ decision: 'deny', message: why.value.trim() }) })));
}
function renderFeed() {
  $('feed-list').replaceChildren(...(S.feed.length ? S.feed.slice(-80).reverse().map((m) => el('button', { className: 'fm', onclick: () => go(m.toId) },
    el('time', { textContent: new Date(m.at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' }) }), el('b', { textContent: `${m.from} → ${m.to}` }), el('p', { textContent: m.text }))) :
    [el('p', { className: 'empty', textContent: 'Acá ves lo que se dicen Jarvis y las sesiones.' })]));
}
// ---- cambios en el código
const askDiff = () => { $('diff-info').textContent = 'Comparando…'; send({ t: 'changes', id: S.cur, all: !!$('diff-what').value }); };
function tab(diff) {
  $('diff').hidden = !diff; $('log').hidden = diff;
  $('tab-diff').setAttribute('aria-pressed', diff); $('tab-chat').setAttribute('aria-pressed', !diff);
  if (diff) { $('diff-body').replaceChildren(); askDiff(); } else bottom(true);
}
$('tab-chat').onclick = () => tab(false); $('tab-diff').onclick = () => tab(true); $('diff-again').onclick = $('diff-what').onchange = askDiff;
on.changes = (m) => {
  if (m.id !== S.cur || $('diff').hidden || m.all !== !!$('diff-what').value) return;
  const n = m.files?.length;
  $('diff-info').textContent = m.error || (n ? `${n} archivo${n > 1 ? 's' : ''}` : 'Sin cambios.');
  if (m.big) return $('diff-body').replaceChildren(el('p', { className: 'note', textContent: 'Son demasiados cambios para mostrarlos acá. Archivos:' }), el('pre', { textContent: m.files.join('\n') }));
  if (!n) return $('diff-body').replaceChildren();
  const top = $('diff').scrollTop;
  $('diff-body').innerHTML = DOMPurify.sanitize(Diff2Html.html(m.diff, { drawFileList: n > 1, matching: 'lines', outputFormat: 'line-by-line', colorScheme: 'auto' }), { FORBID_TAGS: ['style', 'form', 'input'], FORBID_ATTR: ['style'] });
  $('diff').scrollTop = top;
};

// ---- permisos por proyecto
let mine = [];
$('perms').onclick = () => { send({ t: 'rules', id: S.cur }); $('pdlg').showModal(); };
$('pclose').onclick = () => $('pdlg').close();
on.rules = ({ id, mine: m, others }) => {
  if (id !== S.cur) return;
  mine = m;
  $('pinfo').textContent = `Lo que habilites acá corre sin preguntar en ${S.sessions.get(id).project}, desde el próximo mensaje. En modo Automático, lo demás lo revisa Claude Code y te avisa si frena algo.`;
  $('prules').replaceChildren(...mine.map((x) => el('div', { className: 'rule' }, el('code', { textContent: x }), el('button', { textContent: 'Quitar', onclick: () => send({ t: 'setRules', id, list: mine.filter((y) => y !== x) }) }))));
  $('pothers').replaceChildren(...(others.length ? others.map((o) => el('div', { className: 'rule' }, el('code', { textContent: o.rule }), el('small', { textContent: `${{ allow: 'Permitido', ask: 'Pregunta', deny: 'Prohibido' }[o.kind]} · ${o.from}` }))) : [el('p', { className: 'note', textContent: 'Ninguna.' })]));
};
$('padd').onsubmit = (e) => { e.preventDefault(); const v = $('prule').value.trim(); if (v) { send({ t: 'setRules', id: S.cur, list: [...mine, v] }); $('prule').value = ''; } };
const look = () => ws?.readyState === 1 && ws.send(JSON.stringify({ t: 'look', id: document.hasFocus() ? S.cur : null }));

// ---- nueva sesión
let pick = null;
function openNew() { quiet(); pick = null; clearAtts('dlg'); $('q').value = ''; $('task').value = ''; $('step2').hidden = true; $('create').disabled = true; renderProjects(); $('dlg').showModal(); $('q').focus(); }
const plain = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
const matches = () => S.projects.filter((p) => plain(p.name).includes(plain($('q').value)));
function renderProjects() { $('projects').replaceChildren(...matches().map((p) => el('button', { type: 'button', className: 'pj' + (pick === p ? ' on' : ''), onclick: () => choose(p) }, p.name, el('small', { textContent: p.category })))); }
function choose(p) { pick = p; $('step2').hidden = false; $('create').disabled = false; $('past').replaceChildren(); renderProjects(); send({ t: 'past', project: p.path }); $('task').focus(); }
function renderPast(list) {
  $('past').replaceChildren(...(list.length ? [el('p', { textContent: 'O retomá una conversación anterior:' })] : []), ...list.map((x) => el('button', { type: 'button', className: 'pj', onclick: () => create({ sid: x.sid, name: x.title.slice(0, 60) }) },
    x.title.slice(0, 60), el('small', { textContent: x.live ? 'abierta en Terminal: sigue en una copia' : new Date(x.at).toLocaleDateString('es-AR') }))));
}
const create1 = () => create();
function create(extra) { const files = takeRefs('dlg'); if (pick && files && send({ t: 'new', project: pick.path, text: $('task').value, files, ...extra })) { $('dlg').close(); clearAtts('dlg'); } }
$('new').onclick = openNew; $('cancel').onclick = () => $('dlg').close(); $('create').onclick = () => (voice ? hush(create1) : create1()); $('dlg').onclose = () => quiet(); $('q').oninput = renderProjects;
$('new-form').onsubmit = (e) => e.preventDefault();
$('q').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); const m = matches(); if (m[0]) choose(m[0]); } };
$('task').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('create').click(); } };

// ---- escribir y hablar
const grow = () => { const t = $('text'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
$('text').oninput = grow;
$('composer').onsubmit = (e) => { e.preventDefault(); if (voice?.box === $('text')) hush(submit); else submit(); }; // si está grabando, espera las últimas palabras
function submit() { const text = $('text').value.trim(); const files = takeRefs(S.cur); if (files && (text || files.length) && send({ t: 'send', id: S.cur, text, files })) { clearAtts(S.cur); $('text').value = ''; drafts[S.cur] = ''; grow(); bottom(true); } }

// ---- voz, estilo audio: apagada hasta que la tocan. Graba y transcribe en la Mac (whisper.cpp), nada sale a internet
const FIELD = 'textarea, input[type=text], #q';
const SILENCE = 60_000, LONGEST = 600_000;
let voice = null; // { box, at, state: 'rec' | 'text', rec, stream, ctx, then }
const micUI = () => {
  document.querySelectorAll('.mic').forEach((m) => { m.classList.toggle('rec', voice?.state === 'rec'); m.setAttribute('aria-pressed', voice?.state === 'rec'); m.disabled = voice?.state === 'text'; });
  document.querySelectorAll('.recbar').forEach((r) => { r.hidden = !voice; r.classList.toggle('busy', voice?.state === 'text'); });
  document.querySelectorAll('.recmsg').forEach((x) => { x.textContent = voice?.state === 'text' ? 'Transcribiendo…' : x.dataset.t; });
};
const setBox = (box, text) => { box.value = text; box.dispatchEvent(new Event('input')); };
const release = (v) => { clearInterval(v.tick); v.stream?.getTracks().forEach((t) => t.stop()); v.ctx?.close().catch(() => {}); v.ctx = v.stream = null; };
async function listen(box) {
  if (voice) return;
  const v = voice = { box, at: S.cur, state: 'rec', chunks: [], t0: Date.now(), last: Date.now(), loud: false };
  micUI(); box.focus();
  try { v.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { if (voice === v) quiet(); return toast(e.name === 'NotAllowedError' ? 'Falta el permiso del micrófono para este navegador.' : 'No encontré un micrófono.'); }
  if (voice !== v) return release(v); // cancelaron mientras se prendía
  v.rec = new MediaRecorder(v.stream);
  v.rec.ondataavailable = (e) => v.chunks.push(e.data);
  v.rec.onstop = () => transcribe(v);
  v.ctx = new AudioContext();
  const an = v.ctx.createAnalyser(), buf = new Float32Array(an.fftSize);
  v.ctx.createMediaStreamSource(v.stream).connect(an);
  v.t0 = v.last = Date.now();
  v.tick = setInterval(() => {
    an.getFloatTimeDomainData(buf);
    const vol = Math.sqrt(buf.reduce((a, x) => a + x * x, 0) / buf.length), s = Math.floor((Date.now() - v.t0) / 1000);
    if (vol > 0.008) { v.last = Date.now(); v.loud = true; }
    document.querySelectorAll('.level i').forEach((x) => { x.style.width = Math.min(100, vol * 700) + '%'; });
    document.querySelectorAll('.rectime').forEach((x) => { x.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; });
    if (Date.now() - v.last > SILENCE || Date.now() - v.t0 > LONGEST) { hush(); toast('Apagué el micrófono.'); }
  }, 100);
  v.rec.start();
  if (v.stopSoon) hush(v.then);
}
// Corta la grabación, escribe lo que dijo y después sigue con `then` (por ejemplo, enviar).
function hush(then) {
  const v = voice;
  if (!v) return then?.();
  v.then = then || v.then;
  if (v.state === 'text') return;
  if (!v.rec) { v.stopSoon = true; return; }
  if (v.rec.state !== 'inactive') v.rec.stop();
}
async function transcribe(v) {
  release(v);
  if (voice !== v) return;
  v.state = 'text'; micUI();
  let text = '';
  try {
    if (v.loud) {
      const r = await fetch('/voz', { method: 'POST', body: await toWav(new Blob(v.chunks)), signal: (v.abort = new AbortController()).signal });
      if (!r.ok) throw new Error(await r.text());
      text = (await r.json()).text;
    }
    if (voice !== v) return;
    if (!text) toast('No escuché nada.');
  } catch (e) { if (voice !== v) return; quiet(); return toast(e.message); } // no manda nada a medias
  voice = null; micUI();
  const add = (old) => [old.trimEnd(), text].filter(Boolean).join(' ');
  if (v.box === $('text') && S.cur !== v.at) { drafts[v.at] = add(drafts[v.at] || ''); return toast('Lo que dictaste quedó en el borrador de la otra sesión.'); }
  setBox(v.box, add(v.box.value));
  if (text) v.then?.(); else v.box.focus();
}
// Whisper usa WAV mono de 16 kHz.
async function toWav(blob) {
  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    const a = await ctx.decodeAudioData(await blob.arrayBuffer()), pcm = a.getChannelData(0), d = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const str = (o, x) => [...x].forEach((c, i) => d.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF'); d.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
    d.setUint32(24, 16000, true); d.setUint32(28, 32000, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); str(36, 'data'); d.setUint32(40, pcm.length * 2, true);
    pcm.forEach((x, i) => d.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
    return new Blob([d], { type: 'audio/wav' });
  } finally { ctx.close(); }
}
function quiet() { // descarta la grabación
  const v = voice; voice = null; micUI();
  if (!v) return;
  v.abort?.abort(); release(v);
  if (v.rec && v.rec.state !== 'inactive') v.rec.stop();
}
const cancelVoice = quiet;
const field = () => { const a = document.activeElement; return a?.matches(FIELD) ? a : $('dlg').open ? ($('step2').hidden ? $('q') : $('task')) : $('text'); };
const toggleVoice = (box) => (voice ? hush() : listen(box));
$('mic').onclick = () => toggleVoice($('text')); $('mic2').onclick = () => toggleVoice($('task'));
document.querySelectorAll('.reccancel').forEach((b) => { b.onclick = cancelVoice; });
let held = false;
$('text').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); } };
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && voice) { e.preventDefault(); e.stopPropagation(); return cancelVoice(); }
  if (e.metaKey && !e.repeat && e.key === 'j') { e.preventDefault(); toggleVoice(field()); }
  if (e.code === 'Space' && !e.metaKey && !e.ctrlKey && (held || (e.target.matches?.(FIELD) && !e.target.value))) { e.preventDefault(); if (!e.repeat && !voice) { held = true; listen(e.target); } }
}, true);
addEventListener('keyup', (e) => { if (e.code === 'Space' && held) { held = false; hush(); } });
addEventListener('blur', () => { if (held) { held = false; hush(); } });

// ---- adjuntos: pegar, arrastrar o elegir
const atts = {}; // por sesión; 'dlg' es la ventana de sesión nueva
const slot = () => ($('dlg').open ? 'dlg' : S.cur);
const isImg = (n) => /\.(png|jpe?g|gif|webp)$/i.test(n);
function trays() {
  for (const [id, k] of [['tray', S.cur], ['tray2', 'dlg']]) {
    const l = atts[k] || [];
    $(id).hidden = !l.length;
    $(id).replaceChildren(...l.map((a) => el('div', { className: 'chip' + (a.ref ? '' : ' up') }, a.url ? el('img', { src: a.url, alt: '' }) : null, el('span', { textContent: a.name, title: a.name }),
      el('button', { type: 'button', textContent: '×', ariaLabel: 'Quitar ' + a.name, onclick: () => { atts[k] = atts[k].filter((x) => x !== a); trays(); } }))));
  }
}
async function addFiles(files) {
  const k = slot();
  if (k === 'dlg' && !pick) return toast('Primero elegí el proyecto.');
  for (const f of files) {
    if ((atts[k] ||= []).length >= 20) return toast('Hasta 20 archivos por mensaje.');
    const a = { name: f.name || 'imagen.png', url: isImg(f.name) ? URL.createObjectURL(f) : null };
    atts[k].push(a); trays();
    (async () => {
      try {
        if (f.size > 50e6) throw new Error('pasa los 50 MB');
        const r = await fetch('/subir?nombre=' + encodeURIComponent(a.name), { method: 'POST', body: f });
        if (!r.ok) throw new Error(await r.text());
        Object.assign(a, await r.json());
      } catch (e) { atts[k] = (atts[k] || []).filter((x) => x !== a); toast(`No pude adjuntar ${a.name}: ${e.message}`); }
      trays();
    })();
  }
}
// Devuelve las referencias, o null si todavía se está subiendo alguno.
function takeRefs(k) { const l = atts[k] || []; if (l.some((a) => !a.ref)) { toast('Esperá un segundo, se está subiendo un archivo.'); return null; } return l.map((a) => a.ref); }
const clearAtts = (k) => { delete atts[k]; trays(); };
addEventListener('paste', (e) => {
  const d = e.clipboardData, t = [...d.types];
  if (!d.files.length || (t.includes('text/plain') && (t.includes('text/rtf') || t.includes('text/html')))) return; // de Excel o Word interesa el texto
  e.preventDefault(); addFiles([...d.files]);
});
let drag = 0;
const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => { if (hasFiles(e)) { drag++; $('drop').hidden = false; } });
addEventListener('dragleave', (e) => { if (hasFiles(e) && --drag <= 0) { drag = 0; $('drop').hidden = true; } });
addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault(); drag = 0; $('drop').hidden = true;
  const dirs = [...e.dataTransfer.items].some((i) => i.webkitGetAsEntry?.()?.isDirectory);
  if (dirs) return toast('Las carpetas no se adjuntan. Arrastrá los archivos.');
  addFiles([...e.dataTransfer.files]);
});
$('clip').onclick = $('clip2').onclick = () => $('picker').click();
$('picker').onchange = () => { addFiles([...$('picker').files]); $('picker').value = ''; };
addEventListener('blur', look);
addEventListener('focus', () => { look(); const s = S.sessions.get(S.cur); if (s) { markSeen(s); renderList(); } });

addEventListener('keydown', (e) => {
  if (!e.metaKey || e.altKey || e.ctrlKey || e.shiftKey || $('dlg').open || $('pdlg').open) return;
  if (/^[0-9]$/.test(e.key)) { e.preventDefault(); const s = e.key === '0' ? S.sessions.get('jarvis') : ordered()[e.key - 1]; if (s) go(s.id); }
  if (e.key === 'k') { e.preventDefault(); openNew(); }
});

for (const id of ['mode', 'default-mode']) $(id).append(...Object.entries(MODES).map(([value, textContent]) => el('option', { value, textContent })));
$('mode').onchange = () => send({ t: 'mode', id: S.cur, mode: $('mode').value });
$('default-mode').onchange = () => send({ t: 'defaultMode', mode: $('default-mode').value });
$('stop').onclick = () => send({ t: 'interrupt', id: S.cur });
$('close').onclick = () => { const s = S.sessions.get(S.cur); if (!['trabajando', 'espera'].includes(s.status) || confirm(`${s.name} está trabajando. ¿Cerrarla igual? La conversación queda guardada.`)) send({ t: 'close', id: s.id }); };
const setFeed = (v) => { $('feed').hidden = !v; $('toggle-feed').setAttribute('aria-pressed', v); localStorage.feed = v ? '1' : ''; };
$('toggle-feed').onclick = () => setFeed($('feed').hidden);
setFeed(localStorage.feed !== '');
connect();
