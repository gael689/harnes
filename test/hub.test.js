import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Hub } from '../src/hub.js';

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harnes-'));
  const hub = new Hub(dir, () => {});
  hub.save = () => {};
  const mk = (name) => { const s = hub.open({ project: { name, path: '/x/' + name }, name }); s.got = []; s.send = (t) => s.got.push(t); return s; };
  const J = hub.sessions.get('jarvis'); J.got = []; J.send = (t) => J.got.push(t);
  const ask = (a, b, depth = 1) => { hub.deliver(a, b, 'pedido', '?', { depth, reply: true }); return b.got.at(-1); };
  return { hub, J, A: mk('A'), B: mk('B'), C: mk('C'), ask };
}
test('no le contesta a Jarvis hasta tener la respuesta de la otra sesión', () => {
  const { hub, J, A, B, ask } = setup();
  const t = ask(J, A), u = ask(A, B, 2);
  hub.turnDone(A, t, true, 'todavía no sé');
  assert.equal(J.got.length, 0);
  hub.turnDone(B, u, true, 'rama main');
  hub.turnDone(A, A.got.at(-1), true, 'es main');
  assert.equal(J.got.length, 1);
  assert.match(J.got[0].text, /es main/);
  assert.deepEqual([J.waitingOn, A.waitingOn, A.owed], [[], [], []]);
});
test('una vuelta entre tres no se traba', () => {
  const { hub, A, B, C, ask } = setup();
  ask(A, B); const c = ask(B, C), a = ask(C, A);
  hub.turnDone(A, a, true, 'dato');
  assert.equal(C.got.length, 2);
  hub.turnDone(C, c, true, 'x'); // C ya tiene lo de A
  assert.match(B.got.at(-1).text, /x/);
});
test('si falla o se cierra, el que esperaba se entera', () => {
  const { hub, J, A, B, C, ask } = setup();
  hub.turnDone(A, ask(J, A), false, 'sin cuota');
  assert.match(J.got[0].text, /NO TERMINÓ: sin cuota/);
  const t = ask(J, B); ask(B, C);
  hub.turnDone(B, t, true, 'espero');
  hub.close(B.id);
  assert.match(J.got[1].text, /cerró/);
});
test('las sesiones pueden abrir otras, sin ganar permisos', () => {
  const { hub, J, A } = setup();
  assert.ok(hub.toolsFor(A).some((t) => t.name === 'abrir_sesion'));
  assert.equal(hub.childMode(J), 'auto');
  A.mode = 'plan'; assert.equal(hub.childMode(A), 'plan');
  A.mode = 'acceptEdits'; assert.equal(hub.childMode(A), 'acceptEdits');
  A.mode = 'auto'; hub.defaultMode = 'default'; assert.equal(hub.childMode(A), 'default');
});
test('una acción frenada queda esperando y solo se habilita a mano', async () => {
  const { hub, A } = setup();
  const sent = [];
  A.trusted = true; A.items = []; A.pump = () => {};
  A.send = async (t) => sent.push(t);
  const block = (id, command) => { A.inputs.set(id, { command }); A.block({ tool_name: 'Bash', tool_use_id: id, message: 'frenado' }); };
  block('1', 'npm publish'); block('2', 'rm *.log'); block('3', 'make x');
  assert.equal(A.status, 'espera');
  assert.equal(A.blocked[1].rule, null); // con comodines no se ofrece "siempre"
  assert.equal(sent.length, 0);
  await A.unblock('3', 'no');
  assert.equal(sent.length, 0);
  await A.unblock('2', 'once');
  assert.match(sent[0].text, /por esta vez[\s\S]*rm \*\.log/);
  assert.deepEqual(hub.rulesFor(A.cwd), []);
  await A.unblock('1', 'always');
  assert.deepEqual(hub.rulesFor(A.cwd), ['Bash(npm publish)']);
  assert.equal(A.blocked.length, 0);
});
