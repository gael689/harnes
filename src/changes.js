// Qué cambió en el proyecto desde que arrancó la sesión.
// Se saca una "foto" del código con git, en un índice y un depósito aparte: no toca el repo de la persona.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const BIG = 2e6, MAX_DIFF = 2e6;

function git(cwd, args, { env, input, maxBuffer = 50e6 } = {}) {
  return new Promise((ok, no) => {
    const p = execFile('git', ['-c', 'core.fsmonitor=false', '-c', 'core.quotepath=false', ...args], { cwd, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...env }, maxBuffer, timeout: 30_000 }, (e, out) => (e ? no(e) : ok(out)));
    p.stdin.on('error', () => {});
    p.stdin.end(input ?? '');
  });
}

export class Changes {
  constructor(dataDir) { this.dir = path.join(dataDir, 'fotos'); }

  async repo(cwd, id) {
    let top, gitDir;
    try { [top, gitDir] = (await git(cwd, ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'])).trim().split('\n'); } catch { return null; }
    const index = (await git(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'index'])).trim();
    const store = path.join(this.dir, id);
    fs.mkdirSync(store, { recursive: true, mode: 0o700 });
    return { top, index, store, env: { GIT_OBJECT_DIRECTORY: store, GIT_ALTERNATE_OBJECT_DIRECTORIES: path.join(gitDir, 'objects') } };
  }

  // Devuelve el id de la foto (un árbol de git) o null si la carpeta no usa git.
  async snapshot(cwd, id) {
    const r = await this.repo(cwd, id);
    return r && this.shoot(r);
  }
  async shoot(r) {
    const tmp = path.join(r.store, `index-${process.pid}-${Math.random().toString(36).slice(2)}`);
    const env = { ...r.env, GIT_INDEX_FILE: tmp };
    try {
      if (fs.existsSync(r.index)) fs.copyFileSync(r.index, tmp); // arranca de lo que git ya calculó: solo mira lo cambiado
      await git(r.top, ['add', '-u'], { env });
      const fresh = (await git(r.top, ['ls-files', '-o', '--exclude-standard', '-z'], { env })).split('\0').filter((f) => {
        if (!f || f.endsWith('/') || path.basename(f).startsWith('.env')) return false; // ni secretos ni archivos pesados
        try { const s = fs.lstatSync(path.join(r.top, f)); return s.isFile() && s.size <= BIG; } catch { return false; }
      });
      if (fresh.length) await git(r.top, ['--literal-pathspecs', 'add', '--pathspec-from-file=-', '--pathspec-file-nul'], { env, input: fresh.join('\0') });
      return (await git(r.top, ['write-tree'], { env })).trim();
    } finally { fs.rmSync(tmp, { force: true }); fs.rmSync(tmp + '.lock', { force: true }); }
  }

  async diff(cwd, id, from) {
    const r = await this.repo(cwd, id);
    if (!r) return { error: 'Este proyecto no usa git, así que no puedo comparar.' };
    if (!from) { try { from = (await git(cwd, ['rev-parse', '--verify', '-q', 'HEAD^{tree}'])).trim(); } catch { from = (await git(cwd, ['hash-object', '-t', 'tree', '-w', '--stdin'], { env: r.env })).trim(); } }
    const now = await this.shoot(r);
    const args = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '-M', from, now];
    const files = (await git(r.top, [...args, '--name-only', '-z'], { env: r.env })).split('\0').filter(Boolean);
    try { return { files, diff: await git(r.top, args, { env: r.env, maxBuffer: MAX_DIFF }) }; }
    catch (e) { if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return { files, big: true }; throw e; }
  }

  forget(id) { fs.rmSync(path.join(this.dir, id), { recursive: true, force: true }); }
}
