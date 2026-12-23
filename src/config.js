// Preferencias de cada persona: config.json (fuera de git). Ver config.example.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const file = process.env.HARNES_CONFIG || path.resolve(import.meta.dirname, '../config.json');
const own = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
const home = (p) => p.replace(/^~(?=\/|$)/, os.homedir());

export const config = {
  nombre: own.nombre || os.userInfo().username, // cómo te llaman los agentes
  marca: own.marca || '', // texto chico al lado de "Jarvis"
  carpeta: home(process.env.HARNES_ROOT || own.carpeta || '~/Developer'),
  modelo: process.env.HARNES_MODEL || own.modelo || 'sonnet', // solo para el agente principal
  idioma: own.idioma || 'es', // dictado
  vocabulario: own.vocabulario || [], // nombres propios que el dictado tiene que escribir bien
  usarApiKey: own.usarApiKey === true, // true: respeta ANTHROPIC_API_KEY en vez del login de Claude Code
};
