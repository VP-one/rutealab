// Ventana «¿Qué tan real es?»: qué partes de RuteáLab están verificadas contra RouterOS y Linux reales, cuáles solo contra Packet Tracer, cuáles son aproximadas y cuáles no existen.
import { h, modal } from './dom.js';
import { FEATURES, STATUS } from '../lab/fidelity.js';
import { showReport } from './report.js';

export function fidelityCounts() { const c = { ok: 0, pt: 0, approx: 0, none: 0 }; for (const f of FEATURES) c[f.status]++; return c; }

/* global __BENCH__ */
// resumen de la última corrida del banco (null si el build no lo tiene)
export const BENCH = typeof __BENCH__ !== 'undefined' ? __BENCH__ : null;
export const benchDate = () => (BENCH?.date ? BENCH.date.split('-').reverse().join('/') : null);

export function showFidelity(app = null) {
  const c = fidelityCounts();
  const badge = (s) => h('span', { class: `fid-b ${STATUS[s].cls}`, title: STATUS[s].hint }, STATUS[s].label);
  const areas = [...new Set(FEATURES.map((f) => f.area))];
  const body = h('div', { class: 'fid' },
    BENCH ? h('div', { class: 'fid-banner' }, h('b', null, `✓ ${BENCH.fixedEqual}/${BENCH.fixed}`), h('span', null, `escenarios dan igual que RouterOS real y Linux con FRRouting${BENCH.fuzz ? `, más ${BENCH.fuzzEqual}/${BENCH.fuzz} topologías al azar` : ''} · última corrida ${benchDate()}`)) : null,
    h('p', { class: 'fid-intro' }, 'RuteáLab calcula cómo se comporta la red, no corre el software de los equipos. Para que no diga algo distinto, lo marcado como «Verificada» se compara en cada cambio contra software real: RouterOS de verdad y Linux con FRRouting. No hay ningún Cisco en esas pruebas: lo de Cisco se compara con FRRouting e iptables, y algunas partes solo con Packet Tracer. Lo que todavía no se comparó está marcado, y lo que no existe te lo avisa en vez de inventar.'),
    h('div', { class: 'fid-sum' }, ['ok', 'pt', 'approx', 'none'].map((s) => h('div', { class: `fid-n ${STATUS[s].cls}` }, h('b', null, String(c[s])), h('span', null, STATUS[s].label), h('small', null, STATUS[s].hint)))),
    ...areas.map((a) => h('section', { class: 'fid-area' }, h('h4', null, a), ...FEATURES.filter((f) => f.area === a).map((f) => h('details', { class: 'fid-it' }, h('summary', null, badge(f.status), h('span', null, f.label)), h('p', null, f.evidence))))),
    h('div', { class: 'fid-how' },
      h('h4', null, 'Cómo se verifica'),
      h('ul', null,
        h('li', null, h('b', null, 'Banco diferencial: '), 'la misma topología y la misma configuración se cargan en RuteáLab y en software real: RouterOS de verdad (MikroTik CHR en una máquina virtual) para los MikroTik, y una red de Linux con FRRouting e iptables para lo de Cisco (ruteo, VLANs, ACL y NAT), con la config IOS traducida. Se comparan tablas de ruteo, ping, traceroute, conexiones TCP y con qué IP llega cada paquete, también después de tirar un enlace. Además genera topologías al azar para buscar diferencias solo, y corre en cada cambio del código.'),
        h('li', null, h('b', null, 'Packet Tracer: '), 'las mismas redes armadas a mano en Packet Tracer 9.0.1, comparando salida por salida. Es otro simulador, por eso esas partes llevan su propia etiqueta y no cuentan como verificadas.'),
        h('li', null, h('b', null, 'Próximo: '), 'Cisco Modeling Labs (IOS real, para el formato exacto de cada comando, EIGRP, DTP y VTP).')),
      BENCH ? h('p', { class: 'fid-run' }, '✓ Última corrida completa: ', h('b', null, `${BENCH.fixedEqual} de ${BENCH.fixed} escenarios fijos iguales`), ` (${BENCH.mikrotik} contra RouterOS${BENCH.chr ? ` ${BENCH.chr}` : ''} y ${BENCH.linux} contra Linux${BENCH.frr ? ` con FRRouting ${BENCH.frr}` : ''})${BENCH.fuzz ? ` y ${BENCH.fuzzEqual} de ${BENCH.fuzz} topologías al azar` : ''}, el ${benchDate()}.`) : null,
      h('p', null, '¿Encontraste algo que da distinto en Packet Tracer o en un equipo real? ', h('button', { class: 'btn sm', onclick: () => { close(); showReport(app); } }, '⚑ Reportar diferencia'), ' y se convierte en una prueba más.')));
  const close = modal('¿Qué tan real es RuteáLab?', body, [{ label: 'Cerrar' }]);
  body.closest('.modal')?.classList.add('wide');
  return close;
}
