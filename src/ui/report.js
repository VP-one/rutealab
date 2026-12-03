// «Reportar diferencia»: cuando alguien compara RuteáLab con Packet Tracer o con un equipo real y algo no coincide,
// arma un informe con lo que hizo, lo que vio en cada lado y la topología, para que se pueda reproducir y convertir en un test.
import { h, modal, download, copyText, toast } from './dom.js';
import { AUTHOR } from './credits.js';
import { redactText, redactTopo, hasSecrets } from '../lab/redact.js';

/* global __BUILD__ */
export const BUILD = typeof __BUILD__ !== 'undefined' ? __BUILD__ : 'dev';
const ISSUE_MAX = 6000; // largo ya codificado: GitHub rechaza las URLs largas (414); la topología completa va en el .json
// Recorta el texto para que, codificado en la URL, no pase del máximo
export function fitEncoded(s, max = ISSUE_MAX) {
  if (encodeURIComponent(s).length <= max) return s;
  const tail = '\n\n(recortado: el detalle completo está en el .json adjunto)';
  let lo = 0, hi = s.length;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (encodeURIComponent(s.slice(0, mid) + tail).length <= max) lo = mid; else hi = mid - 1; }
  return s.slice(0, lo) + tail;
}

export function showReport(app = null) {
  const topo = app?.topo || null;
  const f = {
    against: h('select', { class: 'in', 'aria-label': 'Contra qué comparaste' }, ['Packet Tracer', 'Equipo real (Cisco)', 'Equipo real (MikroTik)', 'Equipo real (otro)', 'CML / GNS3 / EVE-NG', 'Otro'].map((x) => h('option', null, x))),
    version: h('input', { class: 'in', placeholder: 'Ej.: Packet Tracer 9.0.1, IOS 15.4, RouterOS 7.16', 'aria-label': 'Versión' }),
    did: h('textarea', { class: 'in', rows: 3, placeholder: 'Qué armaste y qué comando corriste o qué probaste. Ej.: tres routers con OSPF, «show ip route» en R1.', 'aria-label': 'Qué hiciste' }),
    redlab: h('textarea', { class: 'in mono', rows: 4, placeholder: 'Pegá la salida o describí qué mostró RuteáLab.', 'aria-label': 'Qué mostró RuteáLab' }),
    real: h('textarea', { class: 'in mono', rows: 4, placeholder: 'Pegá la salida o describí qué mostró el otro.', 'aria-label': 'Qué mostró el otro' }),
    contact: h('input', { class: 'in', placeholder: 'Opcional: tu nombre o mail, por si hay que preguntarte algo', 'aria-label': 'Contacto' }),
  };
  // Todo lo que sale del navegador pasa por redact: contraseñas y claves van como ****
  const lastCmds = (topo?.cmdLog || []).slice(-25).map((c) => redactText(`${c.dev} ${c.prompt || ''} ${c.cmd}`.replace(/\s+/g, ' ').trim()));
  const withTopo = h('input', { type: 'checkbox', checked: !!topo });
  const sendsTopo = () => !!topo && withTopo.checked;
  const text = () => redactText([
    `## Diferencia entre RuteáLab y ${f.against.value}${f.version.value ? ` (${f.version.value})` : ''}`,
    '', '### Qué hice', f.did.value.trim() || '—',
    '', '### Qué mostró RuteáLab', '```', f.redlab.value.trim() || '—', '```',
    '', `### Qué mostró ${f.against.value}`, '```', f.real.value.trim() || '—', '```',
    ...(lastCmds.length ? ['', '### Últimos comandos en RuteáLab', '```', ...lastCmds, '```'] : []),
    '', '### Datos', `- RuteáLab: ${BUILD}`, `- Topología: ${sendsTopo() ? `${topo.name || 'sin nombre'} (${topo.devices.length} equipos, ${topo.links.length} enlaces) — adjunto el .json` : topo ? 'no incluida' : 'no estaba en el laboratorio'}`,
    `- Navegador: ${navigator.userAgent}`, ...(f.contact.value.trim() ? [`- Contacto: ${f.contact.value.trim()}`] : []),
  ].join('\n'));
  const ready = () => { if (!f.redlab.value.trim() && !f.real.value.trim() && !f.did.value.trim()) { toast('Contá aunque sea qué hiciste o qué viste en cada lado'); return false; } return true; };
  const saveTopo = () => sendsTopo() && download(`rutealab-reporte-${(topo.name || 'topologia').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`, JSON.stringify(redactTopo(topo), null, 2), 'application/json');

  const actions = [];
  if (AUTHOR.issues) actions.push(h('button', { class: 'btn primary', onclick: () => { if (!ready()) return; saveTopo(); const body = fitEncoded(text()); window.open(`${AUTHOR.issues.replace(/\/$/, '')}/new?template=diferencia.md&labels=diferencia&title=${encodeURIComponent(`Diferencia con ${f.against.value}: ${f.did.value.trim().slice(0, 60) || 'sin título'}`)}&body=${encodeURIComponent(body)}`, '_blank', 'noopener'); } }, 'Abrir reporte en GitHub'));
  if (AUTHOR.email) actions.push(h('button', { class: `btn ${AUTHOR.issues ? '' : 'primary'}`, onclick: () => { if (!ready()) return; saveTopo(); const body = `${text().slice(0, 1500)}\n\n${sendsTopo() ? '(Adjuntá el .json que se acaba de descargar)' : ''}`; location.href = `mailto:${AUTHOR.email}?subject=${encodeURIComponent(`RuteáLab: diferencia con ${f.against.value}`)}&body=${encodeURIComponent(body)}`; } }, 'Enviar por mail'));
  actions.push(h('button', { class: 'btn', onclick: () => { if (!ready()) return; copyText(text()); toast('Informe copiado'); } }, 'Copiar informe'));
  if (topo) actions.push(h('button', { class: 'btn', onclick: () => { withTopo.checked = true; saveTopo(); } }, 'Descargar topología'));

  // vista previa de lo que sale: se arma al abrirla, con lo que haya escrito hasta ese momento
  const prePre = h('pre', { class: 'rep-pre', tabindex: '0' });
  const preview = h('details', { class: 'rep-prev' }, h('summary', null, 'Ver exactamente lo que se envía'), prePre);
  preview.addEventListener('toggle', () => { if (preview.open) prePre.textContent = text() + (sendsTopo() ? '\n\n— Además se descarga el .json de la topología, con las claves tapadas, para adjuntarlo.' : ''); });
  const lbl = (t, el, hint) => h('label', { class: 'rep-f' }, h('span', null, t, hint ? h('small', null, ` ${hint}`) : null), el);
  const body = h('div', { class: 'rep' },
    h('p', { class: 'rep-intro' }, '¿Armaste lo mismo en Packet Tracer o en un equipo y dio distinto? Contalo acá. Cada diferencia reportada se reproduce, se corrige y queda como prueba automática para que no vuelva a pasar.'),
    h('div', { class: 'rep-row' }, lbl('Comparé contra', f.against), lbl('Versión', f.version, '(si la sabés)')),
    lbl('Qué hice', f.did),
    h('div', { class: 'rep-row' }, lbl('Qué mostró RuteáLab', f.redlab), lbl('Qué mostró el otro', f.real)),
    lbl('Contacto', f.contact, '(opcional)'),
    topo ? h('label', { class: 'rep-check' }, withTopo, h('span', null, `Sumar mi topología actual (${topo.devices.length} equipos) y los últimos comandos que corrí, para poder reproducirlo`)) : h('p', { class: 'rep-note' }, 'Si el problema es en el laboratorio, abrí este formulario desde ahí y se suma tu topología.'),
    h('div', { class: 'rep-warn', role: 'note' },
      h('b', null, AUTHOR.issues ? 'El reporte en GitHub es público: lo puede leer cualquiera.' : 'Revisá el informe antes de enviarlo.'),
      h('span', null, ` Antes de armarlo, RuteáLab tapa con **** las contraseñas y claves (PPPoE, WireGuard, usuarios, SNMP…)${topo && hasSecrets(topo) ? '; este laboratorio tiene algunas y van tapadas' : ''}. Igual mirá que no vaya nada que no quieras publicar: nombres, IP públicas o comentarios.`)),
    preview,
    h('div', { class: 'rep-actions' }, actions));
  const close = modal('Reportar una diferencia', body, [{ label: 'Cerrar' }]);
  body.closest('.modal')?.classList.add('wide');
  setTimeout(() => f.did.focus(), 50);
  return close;
}
