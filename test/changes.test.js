import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Changes } from '../src/changes.js';

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'harnes-')));
test('muestra lo de la sesión aunque commitee, sin tocar el repo ni mostrar secretos', async () => {
  const d = tmp(), c = new Changes(tmp()), w = (f, t) => fs.writeFileSync(path.join(d, f), t);
  const g = (...a) => execFileSync('git', ['-c', 'user.name=x', '-c', 'user.email=x@x', ...a], { cwd: d }).toString();
  g('init', '-q'); w('a.txt', 'uno\n'); w('b.txt', 'b\n'); g('add', '.'); g('commit', '-qm', '1');
  w('a.txt', 'uno\nprevio\n'); // ya estaba cambiado antes de la sesión
  const base = await c.snapshot(d, 's');
  assert.deepEqual((await c.diff(d, 's', base)).files, []);
  w('b.txt', 'b\nsesión\n'); g('commit', '-qam', '2'); w('ñandú nuevo.txt', 'hola\n'); w('.env.local', 'CLAVE=1\n');
  const state = () => g('status', '--porcelain') + g('count-objects') + fs.readFileSync(path.join(d, '.git/index')).toString('hex');
  const before = state(), r = await c.diff(d, 's', base);
  assert.deepEqual(r.files, ['b.txt', 'ñandú nuevo.txt']);
  assert.match(r.diff, /\+sesión/); assert.doesNotMatch(r.diff, /CLAVE/);
  assert.equal(state(), before);
  assert.deepEqual((await c.diff(d, 's', null)).files, ['ñandú nuevo.txt']);
});
test('repo sin commits y carpeta sin git', async () => {
  const d = tmp(), c = new Changes(tmp());
  assert.equal(await c.snapshot(d, 's'), null);
  assert.match((await c.diff(d, 's', null)).error, /git/);
  execFileSync('git', ['init', '-q'], { cwd: d }); fs.writeFileSync(path.join(d, 'x'), '1\n');
  assert.deepEqual((await c.diff(d, 's', null)).files, ['x']);
});
