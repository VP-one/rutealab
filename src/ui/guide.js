// «Cómo se usa»: guía de todo lo que hay en RuteáLab, por sección.
import { h, s, modal, store } from './dom.js';
import { reduced } from './motion.js';

const K = (t) => h('kbd', null, t);
const ico = (...d) => s('svg', { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, ...d.map((x) => s('path', { d: x })));
const ICONS = {
  inicio: () => ico('M3 11l9-7 9 7', 'M5 10v10h14V10'),
  explorar: () => ico('M3 12h4l3-7 4 14 3-7h4'),
  lab: () => ico('M4 4h6v6H4z', 'M14 14h6v6h-6z', 'M14 4h6v6h-6z', 'M10 7h4', 'M17 10v4'),
  equipo: () => ico('M3 5h18v11H3z', 'M8 20h8', 'M12 16v4'),
  cables: () => ico('M4 18c4 0 4-12 8-12s4 12 8 12', 'M2 18h4', 'M18 18h4'),
  atajos: () => ico('M3 7h18v10H3z', 'M7 11h1', 'M11 11h1', 'M15 11h2', 'M8 14h8'),
};
const SECTIONS = [
  { id: 'inicio', title: 'Inicio', intro: 'RuteáLab tiene dos partes: el explorador, para entender cómo viaja cada protocolo, y el laboratorio, para armar una red y comprobar lo aprendido.', items: [
    ['Aprender un protocolo', 'Abre el explorador con las animaciones paso a paso.'],
    ['Armar una red', 'Abre el laboratorio: equipos, cables, configuración y pruebas.'],
    ['¿Qué tan real es?', 'Qué partes están comparadas contra RouterOS y Linux reales, cuáles solo contra Packet Tracer, cuáles son aproximadas y cuáles no existen.'],
    ['Reportar una diferencia', 'Si algo da distinto que en Packet Tracer o en un equipo real, lo contás y se corrige.'],
    ['☀ / ☾', 'Tema claro u oscuro. En la portada está arriba a la derecha; en el explorador y el laboratorio, al final de la barra.'],
    ['⌂ Inicio', 'Vuelve a esta portada desde el explorador o el laboratorio.'],
  ] },
  { id: 'explorar', title: 'Explorador', intro: 'Elegís un protocolo y lo ves viajar por una red animada, con cada paso explicado en simple y en técnico.', items: [
    ['☰ Protocolos', 'Muestra u oculta el menú de la izquierda: buscador y categorías (web, transporte, red y ruteo, nombres y seguridad, enlace y acceso, túneles). También con « / » arriba del menú.'],
    ['Paso a paso (arriba del diagrama)', 'Qué pasa en el paso actual: la explicación simple, el detalle técnico y los datos del paquete (MAC, IP, puertos, TTL).'],
    ['RED / SECUENCIA', 'RED muestra el paquete moviéndose por los equipos; SECUENCIA, el diagrama de mensajes entre los extremos.'],
    ['🎯 Desafío', 'Antes de cada paso te pregunta qué va a pasar. Suma puntaje.'],
    ['ⓘ Ficha', 'Resumen del protocolo: para qué sirve, puertos, capa y datos clave.'],
    ['◧ Panel', 'Panel lateral con: Paso a paso (todas las fases), Para el día a día, Captura de paquetes (como Wireshark) y Paquete decodificado (campos, encabezado dibujado y bytes).'],
    ['⏮ ◀ ▶ Reproducir', 'Volver al inicio, paso anterior, siguiente o reproducir todo. A la derecha, la velocidad.'],
    ['− 100% + ⤢', 'Zoom del diagrama. También Ctrl + rueda del mouse y arrastrar para moverte.'],
  ] },
  { id: 'lab', title: 'Laboratorio', intro: 'Armás una red con equipos reales (Cisco, MikroTik, TP-Link y más), la configurás y probás quién llega a quién.', items: [
    ['⟵ y la lista de inicio', 'Plantillas para empezar (básica, VLANs, OSPF, STP, multicapa…) o un laboratorio vacío.'],
    ['Visual / Importar / Consola', 'Visual: formularios. Importar: pegás un export de MikroTik o un running-config de Cisco/TP-Link. Consola: todo por comandos (IOS, RouterOS, Windows y «lab>» para armar la topología).'],
    ['＋ Equipo', 'Catálogo con buscador: routers, firewalls, switches, Wi-Fi, terminales, servidores e Internet/WAN.'],
    ['⟷ Cable', 'Elegís el tipo de cable (ver «Cables») y tocás los dos equipos. La tecla C repite el último.'],
    ['✉ PDU', 'Ping rápido: tocás origen y destino; queda guardado como escenario. Tecla P.'],
    ['✎ Nota / ▭ Zona', 'Textos y zonas de colores para ordenar el lienzo (doble clic para editar).'],
    ['☰ Tabla', 'Equipos y enlaces en una tabla, con estado de cada punta.'],
    ['✓ ¿Qué tan real es? · ⚑ Reportar diferencia', 'Qué está verificado y cómo avisar si algo da distinto.'],
    ['↶ ↷ · Guardar .json · Abrir', 'Deshacer, rehacer, y guardar o abrir el laboratorio en un archivo.'],
    ['Panel', 'Muestra u oculta el panel derecho (configuración del equipo, consola, importar).'],
    ['¿Cómo se usa?', 'Esta guía. También está en la portada y en el explorador.'],
    ['Clic en un equipo', 'Lo selecciona y el panel derecho muestra sus acciones: Abrir ventana, Inspeccionar (puertos, ruteo, ARP, MAC), Consola, Exportar config, Probar desde acá y Eliminar; abajo, sus formularios de configuración.'],
    ['Lienzo', 'Arrastrá para mover, rueda para zoom, doble clic abre la ventana del equipo, clic derecho abre el menú del equipo o del cable.'],
    ['Pestañas de abajo', 'Pruebas (ping, TCP, UDP y escenarios guardados), ⏱ Simulación (paquete por paquete, como el modo Simulation de PT), Matriz de alcance (quién llega a quién), Problemas (errores de configuración), Tabla, Comandos (todo lo que escribiste) y Exportar (configs listas para pegar en el equipo real).'],
    ['Luces de los cables', 'Verde: arriba. Naranja: spanning-tree aprendiendo o puerto bloqueado. Rojo: caído (apagado, shutdown o cable equivocado).'],
  ] },
  { id: 'equipo', title: 'Ventana de equipo', intro: 'Doble clic en un equipo abre su ventana, como en Packet Tracer. Podés tener varias abiertas, moverlas y agrandarlas.', items: [
    ['Physical', 'El frente del equipo con sus puertos y luces, el botón de encendido y los módulos (HWIC-2T para seriales, con el equipo apagado).'],
    ['Config', 'Menú lateral: Settings (nombre, NVRAM, running/startup), Algorithm Settings, Static, RIP, VLAN Database, cada interfaz y cada SVI. Abajo, los comandos equivalentes de lo que vas cambiando.'],
    ['CLI', 'La consola IOS o RouterOS del equipo, con Copy y Paste.'],
    ['Desktop (PCs y servidores)', 'IP Configuration, Terminal (entra a un router o switch por el cable de consola), Command Prompt (ping, tracert, ipconfig, nslookup…), Web Browser y Text Editor.'],
    ['Services (servidores)', 'HTTP/HTTPS con File Manager, DHCP, DNS y más.'],
    ['Attributes', 'Datos del modelo.'],
  ] },
  { id: 'cables', title: 'Cables', intro: 'Como en Packet Tracer, cada conexión usa un tipo de cable. Si no sabés cuál, dejá «Automático».', items: [
    ['Automático', 'Elige el que corresponde según los puertos y los equipos.'],
    ['Cobre directo (línea lisa)', 'Entre equipos distintos: PC ↔ switch, router ↔ switch.'],
    ['Cobre cruzado (línea cortada)', 'Entre equipos iguales: switch ↔ switch, PC ↔ PC, router ↔ PC. Con el cable equivocado el enlace no levanta, salvo que un puerto tenga auto-MDIX (los Gigabit y los equipos modernos lo tienen).'],
    ['Fibra (naranja)', 'Solo entre puertos SFP.'],
    ['Serial DCE / DTE (rojo)', 'Entre puertos serial (HWIC-2T). El lado DCE tiene que poner el reloj con «clock rate»; si no, el enlace queda caído.'],
    ['Consola RS-232 (celeste punteado) y USB (violeta)', 'De la PC al puerto Console del router o switch. No llevan tráfico: sirven para entrar desde Desktop → Terminal.'],
    ['Coaxial y telefónico', 'Están en la lista, pero el lado del proveedor no se simula.'],
    ['Clic derecho sobre un cable', 'Desconectarlo (simular falla), cambiar el tipo o quitarlo. Si no levanta, ahí dice por qué.'],
  ] },
  { id: 'atajos', title: 'Atajos', intro: 'Teclas del laboratorio.', items: [
    [[K('C')], 'Conectar cable (repite el último tipo).'],
    [[K('P')], 'PDU simple.'],
    [[K('Supr')], 'Borrar el equipo seleccionado.'],
    [[K('Ctrl'), '+', K('Z'), ' / ', K('Ctrl'), '+', K('Y')], 'Deshacer / rehacer.'],
    [[K('Esc')], 'Cancelar el cable o la PDU en curso.'],
    [['doble clic'], 'Ventana del equipo.'],
    [['clic derecho'], 'Menú del equipo o del cable.'],
    [[K('?'), ' en la CLI'], 'Ayuda de comandos, como en IOS. También funcionan las abreviaturas («sh ip int br»).'],
  ] },
];

export function showGuide(start) {
  let cur = SECTIONS.find((x) => x.id === start) ? start : store.get('redlab.guideSec') || 'inicio';
  let q = '';
  const anim = !reduced();
  const search = h('input', { class: 'in gd-search', type: 'search', placeholder: 'Buscar en la guía…', 'aria-label': 'Buscar en la guía', oninput: (e) => { q = e.target.value.trim(); draw(); } });
  const nav = h('div', { class: 'gd-nav', role: 'tablist', 'aria-orientation': 'vertical' });
  const body = h('div', { class: 'gd-body', tabindex: '-1' });
  const textOf = (k) => (Array.isArray(k) ? k.map((x) => (typeof x === 'string' ? x : x.textContent)).join('') : k);
  // resalta lo buscado sin usar innerHTML
  const mark = (txt) => {
    if (!q) return [txt];
    const i = txt.toLowerCase().indexOf(q.toLowerCase());
    return i < 0 ? [txt] : [txt.slice(0, i), h('mark', null, txt.slice(i, i + q.length)), txt.slice(i + q.length)];
  };
  const row = ([k, v], i) => h('div', { class: 'gd-row', style: anim ? { '--d': `${Math.min(i, 12) * 28}ms` } : null },
    h('div', { class: 'gd-k' }, ...(Array.isArray(k) ? k.map((x) => (typeof x === 'string' ? mark(x) : x)).flat() : mark(k))),
    h('div', { class: 'gd-v' }, ...mark(v)));
  const go = (id, focus) => { cur = id; q = ''; search.value = ''; store.set('redlab.guideSec', id); draw(); if (focus) nav.querySelector('.on')?.focus(); };
  const draw = () => {
    const lq = q.toLowerCase();
    const hits = q ? SECTIONS.map((sec) => ({ sec, items: sec.items.filter(([k, v]) => (textOf(k) + ' ' + v).toLowerCase().includes(lq)) })).filter((x) => x.items.length) : null;
    nav.replaceChildren(...SECTIONS.map((x) => {
      const n = hits ? hits.find((y) => y.sec === x)?.items.length || 0 : x.items.length;
      const on = !hits && x.id === cur;
      return h('button', { class: 'gd-tab' + (on ? ' on' : '') + (hits && !n ? ' dim' : ''), role: 'tab', 'aria-selected': on ? 'true' : 'false', tabindex: on || (hits && x === SECTIONS[0]) ? '0' : '-1', onclick: () => go(x.id) },
        h('span', { class: 'gd-ic' }, ICONS[x.id]()), h('span', { class: 'gd-tt' }, x.title), h('span', { class: 'gd-n' }, String(n)));
    }));
    if (hits) {
      body.replaceChildren(...(hits.length ? hits.map(({ sec, items }) => h('section', { class: 'gd-sec' },
        h('button', { class: 'gd-h3', onclick: () => go(sec.id) }, ICONS[sec.id](), sec.title, h('span', { class: 'gd-go' }, 'ver sección →')),
        h('div', { class: 'gd-rows' }, items.map(row)))) : [h('p', { class: 'gd-empty' }, `No encontré «${q}» en la guía. Probá con otra palabra (cable, ping, VLAN, consola…).`)]));
    } else {
      const i = SECTIONS.findIndex((x) => x.id === cur), sec = SECTIONS[i], next = SECTIONS[i + 1];
      body.replaceChildren(
        h('header', { class: 'gd-head' }, h('span', { class: 'gd-badge' }, ICONS[sec.id]()), h('div', null, h('h3', null, sec.title), h('p', null, sec.intro))),
        h('div', { class: 'gd-rows' }, sec.items.map(row)),
        next ? h('button', { class: 'gd-next', onclick: () => go(next.id) }, h('small', null, 'Siguiente'), h('b', null, next.title, ' →')) : null);
    }
    body.classList.toggle('anim', anim);
    body.scrollTop = 0;
  };
  // flechas para moverse entre secciones, «/» para buscar
  nav.addEventListener('keydown', (e) => {
    const i = SECTIONS.findIndex((x) => x.id === cur);
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); go(SECTIONS[(i + 1) % SECTIONS.length].id, true); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); go(SECTIONS[(i - 1 + SECTIONS.length) % SECTIONS.length].id, true); }
  });
  const box = h('div', { class: 'gd' }, h('aside', { class: 'gd-side' }, search, nav, h('p', { class: 'gd-tip' }, h('kbd', null, '↑'), h('kbd', null, '↓'), ' secciones · ', h('kbd', null, '/'), ' buscar')), body);
  box.addEventListener('keydown', (e) => { if (e.key === '/' && document.activeElement !== search) { e.preventDefault(); search.focus(); } });
  draw();
  const close = modal('Cómo se usa RuteáLab', box, [{ label: 'Listo', primary: true }]);
  box.closest('.modal')?.classList.add('wide', 'gd-modal');
  requestAnimationFrame(() => nav.querySelector('.on')?.focus({ preventScroll: true }));
  return close;
}
