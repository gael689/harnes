// Proyectos de la carpeta elegida y si la persona ya confió en cada uno.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from './config.js';

export const ROOT = config.carpeta;

const dirs = (d) => fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules').map((e) => e.name).sort();

// Si la carpeta está ordenada en categorías numeradas (1-trabajo/, 2-personal/…), entra en ellas. Si no, cada carpeta es un proyecto.
export function listProjects(root = ROOT) {
  if (!fs.existsSync(root)) return [];
  const all = dirs(root), cats = all.filter((d) => /^\d+-/.test(d));
  if (!cats.length) return all.map((name) => ({ name, category: '', path: path.join(root, name) }));
  return cats.flatMap((category) => dirs(path.join(root, category)).map((name) => ({ name, category, path: path.join(root, category, name) })));
}
export const label = (p) => (p.category ? `${p.category}/${p.name}` : p.name);

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

// Acepta nombre, "categoria/nombre" o ruta. Si es ambiguo devuelve los candidatos.
export function findProject(query, projects = listProjects()) {
  const q = String(query || '').trim().replace(/\/$/, '');
  const exact = projects.filter((p) => p.path === q || p.name === q || `${p.category}/${p.name}` === q);
  if (exact.length === 1) return { project: exact[0] };
  if (exact.length > 1) return { candidates: exact };
  const n = norm(q);
  if (!n) return { candidates: [] };
  const same = projects.filter((p) => norm(p.name) === n);
  if (same.length === 1) return { project: same[0] };
  const part = projects.filter((p) => norm(p.name).includes(n));
  return part.length === 1 ? { project: part[0] } : { candidates: part };
}

// Mismo criterio que Claude Code: vale la confianza de la carpeta o de una carpeta de arriba.
export function isTrusted(dir, own = []) {
  let known = {};
  try {
    known = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8')).projects || {};
  } catch {}
  for (let d = dir; ; d = path.dirname(d)) {
    if (own.includes(d) || known[d]?.hasTrustDialogAccepted) return true;
    if (d === path.dirname(d)) return false;
  }
}
