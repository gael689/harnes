// Dictado local con whisper.cpp: el audio no sale de la Mac y se borra apenas se transcribe.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { config } from './config.js';

const run = promisify(execFile);
const MAX = 25e6; // unos 13 minutos a 16 kHz
export const MODEL = 'ggml-large-v3-turbo-q5_0.bin', VAD = 'ggml-silero-v5.1.2.bin';

export class Voice {
  constructor(repo, dataDir) {
    this.models = process.env.HARNES_MODELOS || path.join(repo, 'data/modelos');
    this.tmp = path.join(dataDir, 'voz');
    fs.rmSync(this.tmp, { recursive: true, force: true }); // restos de un corte
    fs.mkdirSync(this.tmp, { recursive: true, mode: 0o700 });
    this.last = Promise.resolve();
  }

  // Whisper escribe mejor los nombres propios si los ve antes. Le entran pocos: primero los elegidos a mano.
  prompt(names) {
    const words = [...new Set(['Jarvis', ...config.vocabulario, ...names.map((n) => n.replace(/[-_]+/g, ' '))])];
    let out = '';
    for (const w of words) { if (out.length + w.length > 500) break; out += (out ? ', ' : '') + w; }
    return out + '.';
  }

  async transcribe(stream, names) {
    for (const f of [MODEL, VAD]) if (!fs.existsSync(path.join(this.models, f))) { stream.resume(); throw new Error('Falta el modelo de voz. Corré bin/voz en la Terminal.'); }
    const wav = path.join(this.tmp, randomUUID() + '.wav');
    let size = 0;
    const limit = new Transform({ transform(c, _, cb) { size += c.length; cb(size > MAX ? new Error('La grabación es demasiado larga.') : null, c); } });
    try {
      await pipeline(stream, limit, fs.createWriteStream(wav, { mode: 0o600 }));
      const job = this.last.then(() => run('whisper-cli', ['-m', path.join(this.models, MODEL), '--vad', '-vm', path.join(this.models, VAD), '-l', config.idioma, '-np', '-nt', '-sns', '--prompt', this.prompt(names), '-f', wav], { timeout: 180_000, maxBuffer: 5e6 }));
      this.last = job.catch(() => {}); // de a una
      return (await job).stdout.replace(/\s+/g, ' ').trim();
    } catch (e) {
      if (e.code === 'ENOENT') throw new Error('Falta whisper.cpp. Corré bin/voz en la Terminal.');
      throw e.stderr != null ? new Error('No pude transcribir ese audio.') : e;
    } finally { fs.rmSync(wav, { force: true }); }
  }
}
