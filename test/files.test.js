import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Files, safeName, MAX } from '../src/files.js';
import { userItem } from '../src/transcript.js';

const F = () => new Files(fs.mkdtempSync(path.join(os.tmpdir(), 'harnes-')));
test('guarda, adjunta y vuelve a mostrar un archivo', async () => {
  const f = F(), r = await f.save(Readable.from([Buffer.from('x')]), 'Captura de pantalla 5 p. m..png');
  const it = userItem(f.attach('mirá', [r.ref]));
  assert.equal(it.text, 'mirá');
  assert.deepEqual(it.files, [{ name: r.name, ref: r.ref, img: true }]);
  assert.equal(userItem(f.attach('', [r.ref])).files.length, 1);
});
test('no sale de su carpeta', () => {
  const f = F();
  assert.equal(safeName('../../.zshrc'), 'zshrc');
  for (const x of ['../estado.json', '/etc/passwd', '00000000-0000-0000-0000-000000000000/..', null]) { assert.equal(f.resolve(x), null); assert.throws(() => f.attach('', [x])); }
});
test('corta los archivos enormes y no deja restos', async () => {
  const f = F();
  await assert.rejects(f.save(Readable.from([Buffer.alloc(MAX + 1)]), 'a.bin'), /50 MB/);
  assert.equal(fs.readdirSync(f.dir).length, 0);
});
