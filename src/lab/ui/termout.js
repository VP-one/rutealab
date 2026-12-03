import { h } from '../../ui/dom.js';
// Salida de una consola: las líneas que empiezan con «↳» son explicaciones de RuteáLab (no las dice el equipo real)
// y se muestran aparte, para que no se confundan con la salida del equipo.
export function termOut(text, cls = 'out') {
  const lines = String(text).split('\n');
  if (!lines.some((l) => l.trimStart().startsWith('↳'))) return h('div', { class: cls }, text);
  const el = h('div', { class: cls });
  let buf = [];
  const flush = () => { if (buf.length) { el.append(h('span', null, buf.join('\n'))); buf = []; } };
  for (const l of lines) {
    if (l.trimStart().startsWith('↳')) { flush(); el.append(h('span', { class: 'rl-hint', title: 'Explicación de RuteáLab (el equipo real no la muestra)' }, l.trimStart().replace(/^↳\s*/, ''))); }
    else buf.push(l);
  }
  flush();
  return el;
}
