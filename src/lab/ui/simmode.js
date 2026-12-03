// Modo Simulación del laboratorio (como el de Packet Tracer): la prueba se convierte en una lista de eventos,
// se avanza paquete por paquete y cada evento abre la "ventana del paquete" con capas de entrada y salida.
import { h, s, clear, modal } from '../../ui/dom.js';
import { headerBox } from '../../ui/headerbox.js';
import { macOf } from './tools.js';
import { packet } from '../../packet/core.js';
import { eth, arp, ip4, icmp, tcp, udp, ETH } from '../../packet/layers.js';

const COLORS = { ARP: '#3fb96b', ICMP: '#b25ad6', TCP: '#4f8ef7', UDP: '#e8a33d', Internet: '#9a9aa3' };
const colon = (m) => m.replace(/\./g, '').match(/../g).join(':').toLowerCase();

function hopVlan(t, hp, linkSeq) {
  const dev = (id) => t.devices.find((d) => d.id === id);
  const A = dev(hp.from);
  if (A?.type === 'router') { const v = A.cfg.vlans?.find((x) => x.name === hp.fromL3); if (v?.vlanId) return v.vlanId; }
  if (/^vlan\d+$/i.test(hp.fromL3 || '')) return Number(hp.fromL3.slice(4));
  for (const L of linkSeq) for (const [d, p] of [[L.a, L.aPort], [L.b, L.bPort]]) {
    const D = dev(d);
    if ((D?.type === 'switch' || D?.type === 'ap') && D.cfg.ports?.[p] && D.cfg.ports[p].mode !== 'trunk') return D.cfg.ports[p].access ?? 1;
  }
  return null;
}
function tagged(t, dId, port, vlan) {
  const D = t.devices.find((d) => d.id === dId);
  if (!D || vlan == null) return false;
  if (D.type === 'switch' || D.type === 'ap') { const c = D.cfg.ports?.[port]; return !!c && c.mode === 'trunk' && Number(c.native ?? 1) !== Number(vlan); }
  if (D.type === 'router') return D.cfg.vlans?.some((v) => v.iface === port && v.vlanId === vlan);
  return false;
}

export function buildEvents(app, run) {
  const t = app.topo, ev = [], arpDone = new Set();
  const dev = (id) => t.devices.find((d) => d.id === id);
  let time = 0;
  const push = (e) => { time += 0.001; ev.push({ ...e, time: time.toFixed(3) }); };
  const traceFor = (k, devId) => {
    const from = run.hops[k]?.tr ?? 0, to = run.hops[k + 1]?.tr ?? run.trace.length;
    const name = dev(devId)?.name;
    return run.trace.slice(from, to).filter((x) => x.dev === name).map((x) => x.msg);
  };
  run.hops.forEach((hp, k) => {
    if (hp.internet || !hp.links.length) {
      push({ type: 'Internet', a: hp.from, b: hp.to, hp, k, info: hp.from === 'internet' || hp.to === 'internet' ? 'Cruza internet' : 'Pasa por el proveedor', explain: traceFor(k, hp.to) });
      return;
    }
    const seq = []; let cur = hp.from;
    for (const lid of hp.links) {
      const l = t.links.find((x) => x.id === lid); if (!l) continue;
      const aSide = l.a.dev === cur ? l.a : l.b, bSide = l.a.dev === cur ? l.b : l.a;
      seq.push({ lid, a: aSide.dev, aPort: aSide.port, b: bSide.dev, bPort: bSide.port });
      cur = bSide.dev;
    }
    const vlan = hopVlan(t, hp, seq);
    const A = dev(hp.from), B = dev(hp.to);
    const smac = A ? macOf(A, hp.fromL3 || 'eth0') : '0000.0000.0000', dmac = B ? macOf(B, hp.toL3 || 'eth0') : '0000.0000.0000';
    const key = `${hp.from}|${hp.nh}|${hp.fromL3}`;
    if (hp.nh && !arpDone.has(key)) {
      arpDone.add(key);
      seq.forEach((L, i) => push({ type: 'ARP', op: 'req', ...L, hp, k, vlan, smac, dmac: 'FFFF.FFFF.FFFF', last: i === seq.length - 1, info: `¿Quién tiene ${hp.nh}?` }));
      [...seq].reverse().forEach((L, i) => push({ type: 'ARP', op: 'rep', lid: L.lid, a: L.b, aPort: L.bPort, b: L.a, bPort: L.aPort, hp, k, vlan, smac: dmac, dmac: smac, last: i === seq.length - 1, info: `${hp.nh} está en ${dmac}` }));
    }
    const proto = (hp.pkt?.proto || 'icmp').toUpperCase();
    seq.forEach((L, i) => push({ type: proto, ...L, hp, k, vlan, smac, dmac, last: i === seq.length - 1, info: pktInfo(hp.pkt), explain: i === seq.length - 1 ? traceFor(k, hp.to) : null }));
  });
  if (run.arpFail) push({ type: 'ARP', op: 'req', a: run.arpFail.from, b: null, fail: true, hp: { pkt: run.arpFail.pkt, from: run.arpFail.from, fromL3: run.arpFail.l3 }, info: `¿Quién tiene ${run.arpFail.nh}? — nadie responde` });
  push({ type: 'Fin', end: true, status: run.status, info: run.reason || '' });
  return ev;
}
function pktInfo(p) {
  if (!p) return '';
  const pr = (p.proto || 'icmp').toLowerCase();
  if (pr === 'icmp') return `${p.src} → ${p.dst} · ${p.reply ? 'echo reply' : 'echo request'} · TTL ${p.ttl}`;
  return `${p.src}:${p.sport} → ${p.dst}:${p.dport} · ${pr.toUpperCase()}${pr === 'tcp' ? (p.reply ? ' SYN,ACK' : ' SYN') : ''} · TTL ${p.ttl}`;
}

// ---------- capas y explicación del equipo (como "PDU Information") ----------
function layersFor(app, e) {
  const t = app.topo, p = e.hp?.pkt || {};
  const B = t.devices.find((d) => d.id === e.b);
  const inTag = e.b && tagged(t, e.b, e.bPort, e.vlan);
  const L = (n, txt) => ({ n, txt });
  const l2 = (tag) => L(2, `Ethernet: ${e.smac} → ${e.dmac}${tag ? ` · 802.1Q VLAN ${e.vlan}` : ''}`);
  const l3 = e.type === 'ARP' ? L(3, `ARP ${e.op === 'req' ? 'pregunta' : 'respuesta'}: ${e.info}`) : L(3, `IPv4: ${p.src} → ${p.dst} · TTL ${p.ttl}`);
  const l4 = e.type === 'TCP' || e.type === 'UDP' ? L(4, `${e.type}: puerto ${p.sport} → ${p.dport}`) : e.type === 'ICMP' ? L(4, `ICMP ${p.reply ? 'echo reply (0)' : 'echo request (8)'}`) : null;
  const inL = [L(1, `Puerto ${e.bPort || '—'}`), l2(inTag), l3, l4].filter(Boolean);
  let outL = [], steps = [];
  // un switch reenvía por capa 2, salvo que la trama sea para su propia SVI o puerto ruteado (switch multicapa)
  const sw = B && (B.type === 'switch' || B.type === 'ap') && !(e.last && e.hp?.to === B.id);
  if (e.end) return { inL: [], outL: [], steps: [e.status === 'ok' ? `Resultado: llega. ${e.info}` : e.status === 'closed' ? `Resultado: el equipo responde pero el puerto está cerrado. ${e.info}` : `Resultado: no llega. ${e.info}`] };
  if (e.type === 'Internet') return { inL: [L(3, `IPv4: ${p.src} → ${p.dst}`)], outL: [L(3, `IPv4: ${p.src} → ${p.dst}`)], steps: ['El paquete viaja por internet (varios routers del proveedor que no se simulan uno por uno).', ...(e.explain || [])] };
  if (e.fail) return { inL: [], outL: [L(2, `Ethernet: ${macOf(t.devices.find((d) => d.id === e.a), e.hp.fromL3 || 'eth0')} → FFFF.FFFF.FFFF`), L(3, e.info)], steps: ['El equipo necesita la MAC del siguiente salto y la pregunta por broadcast (ARP).', 'Nadie con esa IP está en el mismo dominio de broadcast: revisá VLAN, troncal, cable o la IP del gateway.', 'Sin MAC de destino el paquete no puede salir: se descarta.'] };
  if (sw) {
    const nextL = !e.last ? app.simEvents?.find((x) => x.k === e.k && x.type === e.type && x.op === e.op && x.a === e.b) : null;
    const outTag = nextL ? tagged(t, e.b, nextL.aPort, e.vlan) : false;
    steps.push(`${B.name} recibe la trama por ${e.bPort}${inTag ? ` con etiqueta de VLAN ${e.vlan}` : e.vlan ? ` (VLAN ${e.vlan})` : ''}.`);
    steps.push(`Aprende que la MAC ${e.smac} está detrás de ${e.bPort} y la anota en su tabla MAC.`);
    if (e.dmac === 'FFFF.FFFF.FFFF') steps.push(`La MAC destino es broadcast: la reenvía por todos los puertos${e.vlan ? ` de la VLAN ${e.vlan}` : ''} menos por el que entró.`);
    else steps.push(`Busca ${e.dmac} en su tabla MAC: la conoce por ${nextL ? nextL.aPort : 'su puerto'}, así que la manda solo por ahí.`);
    if (nextL && inTag && !outTag) steps.push(`Sale por un puerto de acceso: le saca la etiqueta 802.1Q.`);
    if (nextL && !inTag && outTag) steps.push(`Sale por un troncal: le agrega la etiqueta 802.1Q VLAN ${e.vlan}.`);
    outL = nextL ? [L(1, `Puerto ${nextL.aPort}`), l2(outTag), l3, l4].filter(Boolean) : [];
    return { inL, outL, steps };
  }
  // equipo de capa 3 al final del tramo
  if (e.type === 'ARP') {
    if (e.op === 'req') { steps.push(`${B?.name} recibe la pregunta ARP "¿quién tiene ${e.hp.nh}?".`); steps.push(e.last ? `Es su IP: responde con su MAC ${e.hp && macOf(B, e.hp.toL3 || 'eth0')}.` : 'No es su IP: la ignora.'); }
    else { steps.push(`${B?.name} recibe la respuesta ARP y anota ${e.hp.nh} → ${e.smac} en su tabla ARP.`); steps.push('Ahora ya puede armar la trama con la MAC de destino correcta.'); }
    return { inL, outL: [], steps };
  }
  steps.push(`La MAC destino ${e.dmac} es la de su interfaz ${e.hp.toL3 || ''}: acepta la trama y la desencapsula.`);
  for (const m of e.explain || []) steps.push(m);
  const nx = app.simEvents?.find((x) => x.k === e.k + 1 && x.type === e.type && x.a === e.b);
  if (nx) {
    const np = nx.hp.pkt || {}, tg = tagged(t, e.b, nx.aPort, nx.vlan);
    outL = [L(1, `Puerto ${nx.aPort}`), L(2, `Ethernet: ${nx.smac} → ${nx.dmac}${tg ? ` · 802.1Q VLAN ${nx.vlan}` : ''}`), L(3, `IPv4: ${np.src} → ${np.dst} · TTL ${np.ttl}`), nx.type === 'ICMP' ? L(4, `ICMP ${np.reply ? 'echo reply (0)' : 'echo request (8)'}`) : L(4, `${nx.type}: puerto ${np.sport} → ${np.dport}`)];
    if (np.src !== p.src) steps.push(`Sale con otra IP de origen (${np.src}) por el NAT.`);
    steps.push(`Arma una trama nueva para el siguiente salto (MAC ${nx.dmac}) y le baja el TTL a ${np.ttl}.`);
  }
  const run = app.simState?.run, lastData = app.simEvents?.filter((x) => !x.end && x.type !== 'ARP').pop();
  if (run && run.status !== 'ok' && lastData === e) steps.push(`✕ ${run.reason}`);
  return { inL, outL, steps };
}

export function buildPdu(app, e) {
  const p = e.hp?.pkt || {}, layers = [];
  if (!e.smac || e.end || e.type === 'Internet') return null;
  const tag = e.b ? tagged(app.topo, e.b, e.bPort, e.vlan) || tagged(app.topo, e.a, e.aPort, e.vlan) : false;
  if (e.type === 'ARP') {
    const sipOf = e.op === 'req' ? p.src || '0.0.0.0' : e.hp.nh;
    const tip = e.op === 'req' ? e.hp.nh : p.src || '0.0.0.0';
    return packet(eth({ src: colon(e.smac), dst: colon(e.dmac), type: ETH.ARP, vlan: tag ? e.vlan : undefined }), arp({ op: e.op === 'req' ? 1 : 2, smac: colon(e.smac), sip: sipOf, tmac: e.op === 'req' ? '00:00:00:00:00:00' : colon(e.dmac), tip }));
  }
  layers.push(eth({ src: colon(e.smac), dst: colon(e.dmac), vlan: tag ? e.vlan : undefined }), ip4({ src: p.src || '0.0.0.0', dst: p.dst || '0.0.0.0', ttl: p.ttl || 64 }));
  if (e.type === 'ICMP') layers.push(icmp({ type: p.reply ? 0 : 8 }));
  if (e.type === 'TCP') layers.push(tcp({ sp: p.sport || 49152, dp: p.dport || 80, flags: p.reply ? 'SYN,ACK' : 'SYN' }));
  if (e.type === 'UDP') layers.push(udp({ sp: p.sport || 49152, dp: p.dport || 53 }));
  return packet(...layers);
}

export function openPdu(app, e) {
  const t = app.topo, nm = (id) => (id === 'internet' ? 'Internet' : t.devices.find((d) => d.id === id)?.name || '—');
  const { inL, outL, steps } = layersFor(app, e);
  const col = (title, arr) => h('div', { class: 'pdu-col' }, h('div', { class: 'pdu-ct' }, title), [7, 6, 5, 4, 3, 2, 1].map((n) => { const x = arr.find((q) => q.n === n); return h('div', { class: 'pdu-l' + (x ? ' on' : '') }, h('b', null, `Capa ${n}`), x ? h('span', null, x.txt) : h('span', { class: 'muted' }, '—')); }));
  const osi = h('div', null,
    h('div', { class: 'pdu-hd mono' }, `En el equipo: ${nm(e.b || e.a)} · Tramo: ${nm(e.hp?.from || e.a)} → ${e.dmac === 'FFFF.FFFF.FFFF' ? 'broadcast' : nm(e.hp?.to || e.b)}${e.hp?.pkt?.dst ? ` · Paquete: ${e.hp.pkt.src || '?'} → ${e.hp.pkt.dst}` : ''}`),
    h('div', { class: 'pdu-cols' }, col('Capas de entrada', inL), col('Capas de salida', outL)),
    h('ol', { class: 'pdu-steps' }, steps.map((x) => h('li', null, x))));
  const pk = buildPdu(app, e);
  const det = h('div', { class: 'hidden' }, pk ? pk.layers.map((L) => h('div', { class: 'pdu-box' }, h('div', { class: 'pdu-ct' }, L.name), headerBox(L))) : h('div', { class: 'empty' }, 'Este evento no tiene una trama para mostrar.'));
  const tabs = h('div', { class: 'insp-tabs' });
  const show = (k) => { osi.classList.toggle('hidden', k !== 'osi'); det.classList.toggle('hidden', k !== 'det'); clear(tabs).append(h('button', { class: k === 'osi' ? 'on' : '', onclick: () => show('osi') }, 'Modelo OSI'), h('button', { class: k === 'det' ? 'on' : '', onclick: () => show('det') }, 'Detalle del encabezado')); };
  show('osi');
  const body = h('div', null, tabs, osi, det);
  modal(`Paquete en ${nm(e.b || e.a)} · ${e.type}${e.op ? (e.op === 'req' ? ' (pregunta)' : ' (respuesta)') : ''}`, body, [{ label: 'Cerrar' }]);
  body.closest('.modal')?.classList.add('wide');
}

// ---------- lienzo: sobre de color en el evento actual ----------
export function markEvent(app, e) {
  const c = app.canvas; clear(c.fxG);
  if (!e || e.end) return;
  const A = c.pos(e.a), B = e.b ? c.pos(e.b) : null;
  if (!A) return;
  const f = 0.78, x = B ? A.x + (B.x - A.x) * f : A.x + 30, y = B ? A.y + (B.y - A.y) * f : A.y - 30;
  const col = COLORS[e.type] || '#e5484d';
  if (B) c.fxG.append(s('line', { class: 'sim-path', x1: A.x, y1: A.y, x2: B.x, y2: B.y, stroke: col }));
  const inner = s('g', { class: 'sim-env' },
    s('rect', { width: 26, height: 18, rx: 3, fill: col, stroke: 'rgba(0,0,0,.45)' }),
    s('path', { d: 'M2 3 L13 11 L24 3', fill: 'none', stroke: 'rgba(255,255,255,.85)', 'stroke-width': 1.6 }));
  if (e.fail) inner.append(s('text', { x: 13, y: -6, 'text-anchor': 'middle', class: 'sim-x' }, '✕'));
  const env = s('g', { transform: `translate(${x - 13},${y - 9})`, style: 'cursor:pointer' }, inner);
  env.addEventListener('click', () => openPdu(app, e));
  c.fxG.append(env);
}

// ---------- pestaña Simulación ----------
export function simTab(app, b) {
  const t = app.topo, S = (app.simState = app.simState || { i: 0, playing: false, speed: 1 });
  const srcs = t.devices.filter((x) => x.type !== 'isp');
  if (!srcs.length) { b.append(h('div', { class: 'empty' }, 'Agregá equipos para simular.')); return; }
  const src = h('select', { class: 'in' }, srcs.map((x) => h('option', { value: x.id, selected: x.id === (S.src || app.ui.testSrc) }, x.name)));
  const dst = h('input', { class: 'in', value: S.dst || app.ui.testDst || '8.8.8.8', placeholder: 'IP o nombre' });
  const proto = h('select', { class: 'in', style: { width: 'auto' } }, [['icmp', 'Ping (ICMP)'], ['tcp', 'TCP'], ['udp', 'UDP']].map(([v, l]) => h('option', { value: v, selected: v === (S.proto || 'icmp') }, l)));
  const port = h('input', { class: 'in', style: { width: '80px' }, value: S.port || '443', placeholder: 'puerto' });
  const run = () => {
    Object.assign(S, { src: src.value, dst: dst.value.trim(), proto: proto.value, port: port.value });
    const r = app.sim().test(S.src, S.dst, { proto: S.proto, port: S.proto === 'icmp' ? undefined : Number(S.port) });
    app.simEvents = buildEvents(app, r); S.run = r; S.i = 0; stop(); app.drawDock(); markEvent(app, app.simEvents[0]);
  };
  const stop = () => { S.playing = false; clearTimeout(S.timer); };
  const goTo = (i) => { S.i = Math.max(0, Math.min((app.simEvents?.length || 1) - 1, i)); markEvent(app, app.simEvents?.[S.i]); app.drawDock(); };
  const play = () => { if (!app.simEvents) return; S.playing = true; const tick = () => { if (!S.playing) return; if (S.i >= app.simEvents.length - 1) { stop(); app.drawDock(); return; } goTo(S.i + 1); S.timer = setTimeout(tick, 900 / S.speed); }; app.drawDock(); S.timer = setTimeout(tick, 400 / S.speed); };
  app.simGo = goTo;
  b.append(h('div', { class: 'testbar' }, h('span', { class: 'muted' }, 'Desde'), src, h('span', { class: 'muted' }, 'hacia'), dst, proto, port, h('button', { class: 'btn primary', onclick: run }, '⏱ Simular'),
    h('span', { class: 'muted', style: { fontSize: '12px' } }, 'Como el modo Simulación de Packet Tracer: el recorrido se divide en eventos y avanzás de a uno. Tocá el sobre en el lienzo o una fila para abrir el paquete.')));
  const ev = app.simEvents;
  if (!ev) { b.append(h('div', { class: 'empty', style: { marginTop: '10px' } }, 'Elegí origen y destino y tocá "Simular".')); return; }
  const nm = (id) => (id === 'internet' ? 'Internet' : id ? t.devices.find((d) => d.id === id)?.name || '—' : '—');
  b.append(h('div', { class: 'sim-ctrl' },
    h('button', { class: 'btn sm', title: 'Volver al inicio', onclick: () => { stop(); goTo(0); } }, '⏮'),
    h('button', { class: 'btn sm', title: 'Evento anterior', onclick: () => { stop(); goTo(S.i - 1); } }, '◀'),
    h('button', { class: 'btn sm primary', onclick: () => (S.playing ? (stop(), app.drawDock()) : play()) }, S.playing ? '⏸ Pausa' : '▶ Reproducir'),
    h('button', { class: 'btn sm', title: 'Evento siguiente', onclick: () => { stop(); goTo(S.i + 1); } }, '▶'),
    h('select', { class: 'in', style: { width: 'auto' }, onchange: (e) => { S.speed = Number(e.target.value); } }, [0.5, 1, 2, 4].map((v) => h('option', { value: v, selected: v === S.speed }, `${v}×`))),
    h('span', { class: 'muted mono' }, `Evento ${S.i + 1} de ${ev.length}`),
    h('span', { class: 'sp' }),
    h('button', { class: 'btn sm', onclick: () => openPdu(app, ev[S.i]) }, '🔍 Abrir paquete'),
    h('span', { class: `st ${S.run.status === 'ok' ? 'ok' : S.run.status === 'closed' ? 'closed' : 'fail'}` }, S.run.status === 'ok' ? 'Llega' : S.run.status === 'closed' ? 'Puerto cerrado' : 'No llega')));
  const tbl = h('table', { class: 'grid-t sim-t' }, h('tr', null, ['#', 'Tiempo (s)', 'Último equipo', 'En equipo', 'Tipo', 'Info'].map((c) => h('th', null, c))),
    ev.map((e, i) => h('tr', { class: (i === S.i ? 'cur' : i < S.i ? 'done' : 'fut'), onclick: () => { stop(); goTo(i); }, ondblclick: () => openPdu(app, e) },
      h('td', { class: 'muted' }, String(i + 1)), h('td', { class: 'mono' }, e.time), h('td', null, e.end ? '—' : nm(e.a)), h('td', null, e.end ? '—' : nm(e.b)),
      h('td', null, h('span', { class: 'sim-chip', style: { '--c': COLORS[e.type] || 'var(--acc)' } }, e.type)), h('td', { class: 'mono' }, e.info))));
  b.append(tbl);
  requestAnimationFrame(() => tbl.querySelector('tr.cur')?.scrollIntoView({ block: 'nearest' }));
}
