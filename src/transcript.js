// Convierte mensajes de Claude Code en los renglones que muestra la pantalla.
import { splitAttachments } from './files.js';

const cut = (s, n) => (s.length > n ? s.slice(0, n) + '\n… (recortado)' : s);

export function wrapPeer(from, kind, text) {
  const safe = String(text).replaceAll('</mensaje-de-agente', '<\\/mensaje-de-agente');
  return `<mensaje-de-agente de=${JSON.stringify(from)} tipo="${kind}">\n${safe}\n</mensaje-de-agente>`;
}

export function userItem(text) {
  const m = /^<mensaje-de-agente de=("(?:[^"\\]|\\.)*") tipo="(\w+)">\n([\s\S]*)\n<\/mensaje-de-agente>$/.exec(text);
  if (m) return { k: 'peer', from: JSON.parse(m[1]), kind: m[2], text: m[3].replaceAll('<\\/', '</') };
  return { k: 'user', ...splitAttachments(text) };
}

export function toolSummary(name, input = {}) {
  const v = input.description || input.file_path || input.command || input.pattern || input.query || input.url ||
    input.proyecto || input.sesion || input.skill || input.prompt || '';
  return cut(String(v).split('\n')[0], 140);
}

function resultText(content) {
  if (typeof content === 'string') return content;
  return (content || []).map((b) => (b.type === 'text' ? b.text : `[${b.type}]`)).join('\n');
}

const HIDDEN = /^\s*<(system-reminder|command-|local-command|task-notification)/;

// Agrega a `items` lo que trae el mensaje. Devuelve los índices que cambiaron.
export function apply(items, msg) {
  if (msg.parent_tool_use_id) return [];
  const changed = [];
  const push = (it) => changed.push(items.push(it) - 1);
  const content = msg.message?.content;
  if (msg.type === 'assistant') {
    for (const b of Array.isArray(content) ? content : []) {
      if (b.type === 'text' && b.text.trim()) push({ k: 'text', text: b.text });
      if (b.type === 'tool_use') {
        push({ k: 'tool', id: b.id, name: b.name, summary: toolSummary(b.name, b.input), input: cut(JSON.stringify(b.input, null, 2), 4000) });
      }
    }
  } else if (msg.type === 'user') {
    for (const b of typeof content === 'string' ? [{ type: 'text', text: content }] : content || []) {
      if (b.type === 'text' && b.text.trim() && !HIDDEN.test(b.text)) push(userItem(b.text));
      if (b.type === 'tool_result') {
        const i = items.findLastIndex((x) => x.k === 'tool' && x.id === b.tool_use_id);
        if (i < 0) continue;
        items[i].result = cut(resultText(b.content), 4000);
        items[i].error = !!b.is_error;
        changed.push(i);
      }
    }
  }
  return changed;
}
