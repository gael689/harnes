// Archivos adjuntos: se guardan en data/adjuntos/<id>/<nombre> y a Claude se le pasa la ruta.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

export const MAX = 50e6;
const IMG = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
export const imageType = (name) => IMG[path.extname(name).toLowerCase()];

export function safeName(name) {
  const n = path.basename(String(name).replaceAll('\\', '/')).normalize('NFC').replace(/[\p{C}<>:"|?*\/]/gu, '_').replace(/^\.+/, '');
  const ext = path.extname(n).slice(0, 12);
  return (path.basename(n, path.extname(n)).slice(0, 80) || 'archivo') + ext;
}

export class Files {
  constructor(dataDir) { this.dir = path.join(dataDir, 'adjuntos'); fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 }); }

  async save(stream, name) {
    const id = randomUUID(), folder = path.join(this.dir, id), n = safeName(name);
    fs.mkdirSync(folder);
    let size = 0;
    const limit = new Transform({ transform(c, _, cb) { size += c.length; cb(size > MAX ? new Error('El archivo pasa los 50 MB') : null, c); } });
    try { await pipeline(stream, limit, fs.createWriteStream(path.join(folder, n), { mode: 0o600 })); } catch (e) { fs.rmSync(folder, { recursive: true, force: true }); throw e; }
    return { ref: `${id}/${n}`, name: n };
  }

  // Solo acepta "<id>/<nombre>" de algo que subió la propia app.
  resolve(ref) {
    const m = /^([0-9a-f-]{36})\/([^/]+)$/.exec(String(ref));
    if (!m || m[2] !== safeName(m[2])) return null;
    const p = path.join(this.dir, m[1], m[2]);
    return fs.existsSync(p) ? p : null;
  }

  attach(text, refs) {
    const paths = (Array.isArray(refs) ? refs : []).slice(0, 20).map((r) => this.resolve(r));
    if (paths.includes(null)) throw new Error('Un adjunto ya no está. Volvé a adjuntarlo.');
    return paths.length ? `${text}\n\n<adjuntos nota="Archivos adjuntos: leelos con Read">\n${paths.join('\n')}\n</adjuntos>` : text;
  }
}

export function splitAttachments(text) {
  const m = /^([\s\S]*?)\n\n<adjuntos nota="[^"]*">\n([\s\S]+)\n<\/adjuntos>$/.exec(text);
  if (!m) return { text };
  return { text: m[1], files: m[2].split('\n').map((p) => { const [id, name] = p.split('/').slice(-2); return { name, ref: `${id}/${name}`, img: !!imageType(name) }; }) };
}
