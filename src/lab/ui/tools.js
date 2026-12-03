// Herramientas de análisis inspiradas en Packet Tracer: registro de comandos, vista en tabla,
// info rápida / inspeccionar (tablas de ruteo, ARP, NAT, MAC) y escenarios de prueba guardados.
import { cableById } from '../engine/cables.js';
import { h, clear, copyText, toast, modal, download } from '../../ui/dom.js';
import { modelLabel } from '../catalog.js';
import { parseCidr } from '../engine/ip.js';

// ---------- MAC determinística por equipo y puerto (estable entre sesiones) ----------
export function macOf(d, port) {
  let x = 2166136261;
  for (const ch of `${d.id}|${port}`) { x ^= ch.charCodeAt(0); x = Math.imul(x, 16777619) >>> 0; }
  const hex = (x.toString(16).padStart(8, '0') + (Math.imul(x, 2654435761) >>> 0).toString(16).padStart(8, '0')).slice(0, 10);
  const b = `00${hex}`.match(/../g); // OUI que empieza con 00 como en Packet Tracer
  return `${b[0]}${b[1]}.${b[2]}${b[3]}.${b[4]}${b[5]}`.toUpperCase();
}

// ---------- comandos abreviados → comando completo (como la columna "Resolved Command") ----------
const IOS_WORDS = ['ospf', 'rip', 'eigrp', 'router', 'router-id', 'area', 'passive-interface', 'default-information', 'originate', 'redistribute', 'auto-summary', 'helper-address', 'neighbor', 'neighbors', 'protocols', 'database', 'priority', 'cost', 'clock', 'rate', 'show', 'running-config', 'startup-config', 'interface', 'interfaces', 'brief', 'configure', 'terminal', 'enable', 'disable', 'shutdown', 'switchport', 'mode', 'access', 'trunk', 'allowed', 'native', 'vlan', 'version', 'route', 'routing', 'address', 'ip', 'ipv6', 'no', 'exit', 'end', 'write', 'memory', 'copy', 'hostname', 'description', 'encapsulation', 'dot1q', 'access-list', 'access-group', 'standard', 'extended', 'permit', 'deny', 'host', 'any', 'nat', 'inside', 'outside', 'overload', 'pool', 'network', 'default-router', 'dns-server', 'dhcp', 'excluded-address', 'spanning-tree', 'portfast', 'mac', 'address-table', 'arp', 'protocol', 'ping', 'traceroute', 'domain-lookup', 'domain-name', 'username', 'password', 'secret', 'line', 'console', 'vty', 'login', 'local', 'transport', 'input', 'ssh', 'crypto', 'key', 'generate', 'rsa', 'service', 'password-encryption', 'banner', 'motd', 'clock', 'set', 'cdp', 'neighbors', 'detail', 'dhcp-snooping', 'trust', 'speed', 'duplex', 'auto', 'full', 'half', 'range', 'gateway', 'default-gateway', 'logging', 'synchronous', 'history', 'reload', 'erase', 'flash', 'dir', 'vlan-database', 'database', 'name', 'status', 'counters', 'translations', 'statistics', 'binding', 'protocols'];
export function resolveCmd(dev, line) {
  const t = String(line || '').trim();
  if (!dev || !['router', 'switch', 'ap'].includes(dev.type) || (dev.type === 'router' && dev.vendor !== 'cisco') || t.startsWith('/')) return t;
  const words = t.split(/\s+/);
  return words.map((w, i) => {
    const lw = w.toLowerCase();
    if (/[\d/.:]/.test(lw) && /^[a-z-]+\d/.test(lw)) { // nombres de interfaz: g0/1 → GigabitEthernet0/1
      const m = lw.match(/^([a-z-]+)([\d/.:]+)$/);
      if (m) { const full = [['gigabitethernet', 'GigabitEthernet'], ['fastethernet', 'FastEthernet'], ['tengigabitethernet', 'TenGigabitEthernet'], ['ethernet', 'Ethernet'], ['serial', 'Serial'], ['vlan', 'Vlan'], ['port-channel', 'Port-channel'], ['loopback', 'Loopback']].find(([k]) => k.startsWith(m[1])); if (full) return full[1] + m[2]; }
      return w;
    }
    if (i > 0 && /^\d/.test(lw)) return w;
    if (lw === 'sh') return 'show';
    if (lw === 'en' && i === 0) return 'enable';
    if (lw === 'int') return /^sh/i.test(words[i - 1] || '') ? 'interfaces' : 'interface';
    if (lw === 'br' || lw === 'bri') return 'brief';
    if (lw === 't' && words[i - 1]?.toLowerCase().startsWith('conf')) return 'terminal';
    if (lw.length < 2) return w;
    const hit = IOS_WORDS.filter((k) => k.startsWith(lw));
    return hit.length === 1 || hit.includes(lw) ? (hit.includes(lw) ? lw : hit[0]) : w;
  }).join(' ');
}

// ---------- registro de comandos ----------
export function logCmd(app, dev, prompt, cmd) {
  const t = app.topo;
  if (!String(cmd || '').trim()) return;
  t.cmdLog = t.cmdLog || [];
  t.cmdLog.push({ t: Date.now(), dev: dev ? dev.name : 'lab', prompt, cmd, res: resolveCmd(dev, cmd) });
  if (t.cmdLog.length > 800) t.cmdLog.splice(0, t.cmdLog.length - 800);
}
export function cmdLogTab(app, b) {
  const log = app.topo.cmdLog || [];
  const devs = [...new Set(log.map((x) => x.dev))];
  const f = app.ui.logDev || '';
  const sel = h('select', { class: 'in', style: { width: 'auto' }, onchange: (e) => { app.ui.logDev = e.target.value; app.drawDock(); } }, h('option', { value: '' }, 'Todos los equipos'), devs.map((d) => h('option', { value: d, selected: d === f }, d)));
  const rows = log.filter((x) => !f || x.dev === f);
  const asText = () => rows.map((x) => `${new Date(x.t).toLocaleString('es-AR')}\t${x.dev}\t${x.prompt}\t${x.res}`).join('\n');
  b.append(h('div', { class: 'testbar', style: { marginBottom: '8px' } }, sel,
    h('button', { class: 'btn sm', onclick: async () => toast((await copyText(rows.map((x) => x.res).join('\n'))) ? 'Comandos copiados' : 'No se pudo copiar', 'ok') }, 'Copiar comandos'),
    h('button', { class: 'btn sm', onclick: () => download(`comandos-${(f || 'todos').replace(/\W+/g, '-')}.txt`, asText()) }, 'Descargar'),
    h('button', { class: 'btn sm ghost', onclick: () => modal('Vaciar registro', h('p', null, '¿Borrar todo el registro de comandos de este laboratorio?'), [{ label: 'Cancelar' }, { label: 'Vaciar', primary: true, onclick: () => { app.topo.cmdLog = []; app.save(); app.drawDock(); } }]) }, 'Vaciar'),
    h('span', { class: 'muted', style: { fontSize: '12px' } }, 'Todo lo que se tipeó en las consolas, en orden. "Comando completo" expande las abreviaturas (sh ip int br → show ip interface brief).')));
  if (!rows.length) { b.append(h('div', { class: 'empty' }, 'Todavía no se tipeó nada en las consolas.')); return; }
  b.append(h('table', { class: 'grid-t' },
    h('tr', null, ['#', 'Hora', 'Equipo', 'Prompt', 'Comando', 'Comando completo'].map((x) => h('th', null, x))),
    rows.map((x, i) => h('tr', null, h('td', { class: 'muted' }, String(i + 1)), h('td', { class: 'mono muted' }, new Date(x.t).toLocaleTimeString('es-AR')), h('td', null, x.dev), h('td', { class: 'mono muted' }, x.prompt), h('td', { class: 'mono' }, x.cmd), h('td', { class: 'mono' + (x.res !== x.cmd ? ' hl' : '') }, x.res)))));
}

// ---------- puertos de un equipo (Info rápida) ----------
export function portRows(app, d) {
  const sim = app.sim(), t = app.topo;
  const linkOf = (p) => t.links.find((l) => (l.a.dev === d.id && l.a.port === p) || (l.b.dev === d.id && l.b.port === p));
  const addrs = d.type === 'router' ? sim.routerAddrs(d) : [];
  return d.ports.map((p) => {
    const l = linkOf(p.name);
    const up = !!l && l.up && sim.portUp(d, p.name);
    let vlan = '—', ip = '—';
    if (d.type === 'switch' || d.type === 'ap') { const c = d.cfg.ports[p.name] || {}; vlan = c.mode === 'trunk' ? `trunk (nativa ${c.native ?? 1})` : String(c.access ?? 1); }
    if (d.type === 'router') { const a = addrs.filter((x) => x.iface === p.name || d.cfg.vlans?.some((v) => v.name === x.iface && v.iface === p.name) || d.cfg.bridgePorts?.some((bp) => bp.iface === p.name && bp.bridge === x.iface)); ip = a.length ? a.map((x) => `${x.ip}/${x.prefix}${x.iface !== p.name ? ` (${x.iface})` : ''}`).join(', ') : '—'; }
    if (d.type === 'pc' || d.type === 'server') { const hi = sim.hostIp(d); ip = hi ? `${hi.ip}/${hi.prefix}` : 'sin IP'; }
    const peer = l ? (() => { const o = l.a.dev === d.id ? l.b : l.a; const od = t.devices.find((x) => x.id === o.dev); return od ? `${od.name} ${o.port}` : ''; })() : '';
    return { port: p.name, link: !l ? 'sin cable' : up ? 'arriba' : 'abajo', up, vlan, ip, mac: macOf(d, p.name), peer };
  });
}
function table(cols, rows) {
  if (!rows.length) return h('div', { class: 'empty' }, 'Sin entradas.');
  return h('table', { class: 'grid-t' }, h('tr', null, cols.map((c) => h('th', null, c))), rows.map((r) => h('tr', null, r.map((v) => h('td', { class: typeof v === 'object' && v?.cls ? v.cls : 'mono' }, typeof v === 'object' && v ? v.v : v)))));
}

// ---------- ARP / MAC derivadas del dominio de difusión ----------
function endpointsOf(app, d) {
  const sim = app.sim();
  if (d.type === 'pc' || d.type === 'server') return sim.hostIp(d) ? [{ dev: d.id, l3: 'eth0' }] : [];
  if (d.type === 'router') return [...new Set(sim.routerAddrs(d).filter((a) => a.kind !== 'pppoe').map((a) => a.iface))].map((i) => ({ dev: d.id, l3: i }));
  if (d.type === 'switch' || d.type === 'ap') return d.cfg.svis.filter((x) => parseCidr(x.address)).map((x) => ({ dev: d.id, l3: `vlan${x.vlan}` }));
  return [];
}
function macForEp(app, ep) { const d = app.topo.devices.find((x) => x.id === ep.dev); return d ? macOf(d, ep.l3) : ''; }
export function arpTable(app, d) {
  const sim = app.sim(), out = [];
  for (const ep of endpointsOf(app, d)) {
    const mine = sim.epIps(ep);
    for (const ip of mine) out.push([ip, macForEp(app, ep), ep.l3, { v: 'propia', cls: 'muted' }]);
    try {
      for (const { ep: e } of sim.reach(ep).values()) {
        if (e.dev === d.id) continue;
        const od = app.topo.devices.find((x) => x.id === e.dev);
        for (const ip of sim.epIps(e)) {
          out.push([ip, macForEp(app, e), ep.l3, { v: od?.name || '', cls: '' }]);
        }
      }
    } catch { /* dominio sin calcular */ }
  }
  const seen = new Set();
  return out.filter((r) => { const k = r[0] + r[2]; if (seen.has(k)) return false; seen.add(k); return true; });
}
export function macTable(app, sw) {
  const sim = app.sim(), t = app.topo, out = new Map();
  const ports = new Set(sw.ports.map((p) => p.name));
  for (const d of t.devices) {
    if (d.id === sw.id) continue;
    for (const ep of endpointsOf(app, d)) {
      let dom; try { dom = sim.reach(ep); } catch { continue; }
      for (const { path } of dom.values()) {
        if (!path) continue;
        const idx = path.findIndex((lid) => { const l = t.links.find((x) => x.id === lid); return l && (l.a.dev === sw.id || l.b.dev === sw.id); });
        if (idx < 0) continue;
        const l = t.links.find((x) => x.id === path[idx]);
        const port = l.a.dev === sw.id ? l.a.port : l.b.port;
        if (!ports.has(port)) continue;
        const pc = sw.cfg.ports[port] || {};
        let vlan = pc.mode === 'trunk' ? null : (pc.access ?? 1);
        if (vlan == null) { const nl = t.links.find((x) => x.id === path[idx + 1]); const np = nl ? (nl.a.dev === sw.id ? nl.a.port : nl.b.port) : null; const npc = np ? sw.cfg.ports[np] || {} : {}; vlan = np && npc.mode !== 'trunk' ? (npc.access ?? 1) : '—'; }
        const mac = macForEp(app, ep);
        out.set(mac + port, [String(vlan), mac, port, { v: d.name, cls: '' }]);
      }
    }
  }
  return [...out.values()].sort((a, b) => String(a[2]).localeCompare(String(b[2]), 'es', { numeric: true }));
}
function routeRows(app, d) {
  return app.sim().routesOf(d).map((r) => [{ v: r.selected ? '●' : '○', cls: r.selected ? 'ok' : 'muted' }, r.kind || (r.connected ? 'C' : 'S'), r.dst, r.connected ? `conectada (${r.iface})` : r.paths?.length > 1 ? r.paths.map((x) => x.nexthop).join(' y ') : r.gateway || '—', r.paths?.length > 1 ? r.paths.map((x) => x.iface).join(' y ') : r.iface || '—', String(r.distance ?? 0), { v: r.active === false ? 'inactiva' : r.selected ? 'en uso' : 'respaldo', cls: r.active === false ? 'err' : r.selected ? 'ok' : 'muted' }]);
}
function natRows(d) {
  return (d.cfg.nat || []).map((r, i) => [String(i), r.chain, r.action, [r.srcAddress && `src ${r.srcAddress}`, r.dstAddress && `dst ${r.dstAddress}`, r.outInterface && `out ${r.outInterface}`, r.inInterface && `in ${r.inInterface}`, r.protocol && `${r.protocol}${r.dstPort ? ':' + r.dstPort : ''}`].filter(Boolean).join(' · ') || 'todo', r.toAddresses ? `${r.toAddresses}${r.toPorts ? ':' + r.toPorts : ''}` : r.action === 'masquerade' ? 'IP de la interfaz de salida' : '—', { v: r.disabled ? 'deshabilitada' : 'activa', cls: r.disabled ? 'muted' : 'ok' }]);
}

function stpView(app, d) {
  const sim = app.sim();
  const out = [];
  const insts = [...sim.stp.info.entries()].filter(([k]) => k.startsWith(`${d.id}|`)).map(([, v]) => v).sort((a, b) => a.vlan - b.vlan);
  if (!insts.length) return [h('div', { class: 'empty' }, 'Sin instancias de spanning-tree (no hay puertos activos en ninguna VLAN).')];
  for (const x of insts) {
    out.push(h('div', { class: 'muted', style: { margin: '10px 0 4px' } }, `VLAN ${x.vlan} · raíz ${x.root.prio} ${x.root.mac}${x.isRoot ? ' (este switch es la raíz)' : ` · costo ${x.root.cost} por ${x.root.port}`} · este switch ${x.bridge.prio} ${x.bridge.mac}`));
    const rows = d.ports.map((p) => (sim.stp.ports.get(`${d.id}|${p.name}`) || []).find((y) => y.vlan === x.vlan) && [p.name, (sim.stp.ports.get(`${d.id}|${p.name}`) || []).find((y) => y.vlan === x.vlan)]).filter(Boolean)
      .map(([n, st]) => [n, { v: { Root: 'Raíz', Desg: 'Designado', Altn: 'Alternativo', Back: 'Respaldo' }[st.role], cls: '' }, { v: st.state === 'FWD' ? 'reenvía' : 'bloqueado', cls: st.state === 'FWD' ? 'ok' : 'err' }, String(st.cost), `${st.prio}.${st.num}`]);
    out.push(table(['Puerto', 'Rol', 'Estado', 'Costo', 'Prio.Nº'], rows));
  }
  out.push(h('p', { class: 'muted', style: { fontSize: '12px' } }, 'PVST+: una instancia por VLAN. Gana la raíz el menor Bridge ID (prioridad + VLAN, después la MAC). Cada switch elige su puerto raíz (menor costo hacia la raíz) y en cada enlace queda un designado; el resto se bloquea para cortar el bucle.'));
  return out;
}

// ---------- ventana Inspeccionar / Info rápida ----------
export function inspect(app, d, tab = 'ports') {
  const tabs = [['ports', 'Puertos (info rápida)']];
  if (d.type === 'router') tabs.push(['routes', 'Tabla de ruteo'], ['arp', 'Tabla ARP'], ['nat', 'NAT']);
  if (d.type === 'switch' || d.type === 'ap') tabs.push(['mac', 'Tabla MAC'], ['arp', 'Tabla ARP']);
  if (d.type === 'switch' && app.sim().l3view(d)) tabs.push(['routes', 'Tabla de ruteo']);
  if (d.type === 'switch' && !d.cfg.unmanaged) tabs.push(['stp', 'Spanning-tree']);
  if (app.sim().l3of(d) && app.sim().dynInfo?.nbrs.get(d.id)?.length) tabs.push(['nbr', 'Vecinos de ruteo']);
  if (d.type === 'pc' || d.type === 'server') tabs.push(['arp', 'Tabla ARP']);
  const body = h('div', { class: 'insp-m' });
  const head = h('div', { class: 'insp-tabs' });
  const box = h('div', { class: 'insp-box' });
  const draw = (k) => {
    clear(head).append(...tabs.map(([id, t]) => h('button', { class: id === k ? 'on' : '', onclick: () => draw(id) }, t)));
    clear(box);
    if (k === 'ports') box.append(table(['Puerto', 'Enlace', 'VLAN', 'IPv4', 'MAC', 'Conectado a'], portRows(app, d).map((r) => [r.port, { v: r.link, cls: r.up ? 'ok' : r.link === 'sin cable' ? 'muted' : 'err' }, r.vlan, r.ip, r.mac, { v: r.peer, cls: '' }])));
    if (k === 'routes') box.append(table(['', 'Tipo', 'Destino', 'Vía', 'Interfaz', 'Dist.', 'Estado'], routeRows(app, d)), h('p', { class: 'muted', style: { fontSize: '12px' } }, 'C = conectada · S = estática · D = dinámica (DHCP/PPPoE). Gana la más específica; entre iguales, la de menor distancia.'));
    if (k === 'arp') box.append(table(['IP', 'MAC', 'Interfaz', 'Equipo'], arpTable(app, d)), h('p', { class: 'muted', style: { fontSize: '12px' } }, 'Equipos con IP alcanzables por capa 2 desde cada interfaz (lo que el equipo aprendería al hablar con ellos).'));
    if (k === 'mac') box.append(table(['VLAN', 'MAC', 'Puerto', 'Equipo'], macTable(app, d)), h('p', { class: 'muted', style: { fontSize: '12px' } }, 'Por qué puerto ve el switch a cada equipo (lo que aprende al recibir sus tramas).'));
    if (k === 'stp') box.append(...stpView(app, d));
    if (k === 'nbr') box.append(table(['Protocolo', 'Vecino', 'IP', 'Interfaz local', 'Router-ID / Área'], (app.sim().dynInfo.nbrs.get(d.id) || []).map((n) => [n.proto.toUpperCase(), n.name, n.ip, n.iface, n.rid ? `${n.rid} · área ${n.area}` : '—'])), h('p', { class: 'muted', style: { fontSize: '12px' } }, 'Adyacencias formadas: misma subred, interfaz no pasiva y (en OSPF) la misma área; en EIGRP, el mismo número de sistema autónomo.'));
    if (k === 'nat') box.append(table(['#', 'Cadena', 'Acción', 'Coincide con', 'Traduce a', 'Estado'], natRows(d)));
  };
  draw(tabs.some(([id]) => id === tab) ? tab : 'ports');
  body.append(h('div', { class: 'muted', style: { marginBottom: '8px' } }, `${modelLabel(d)}${d.cfg.hostname || d.cfg.identity ? ` · hostname ${d.cfg.hostname || d.cfg.identity}` : ''}`), head, box);
  const close = modal(`Inspeccionar: ${d.name}`, body, [{ label: 'Cerrar' }]);
  body.closest('.modal')?.classList.add('wide');
  return close;
}

// ---------- vista en tabla (Workspace List) ----------
const CABLE = (A, B, l) => {
  if (l.medium && l.medium !== 'auto') return cableById(l.medium)?.label || l.medium;
  if ((A.type === 'ap' && /^wlan/.test(l.a.port)) || (B.type === 'ap' && /^wlan/.test(l.b.port))) return 'Wi-Fi';
  if (/sfp/i.test(l.a.port) || /sfp/i.test(l.b.port)) return 'Fibra';
  const same = (x) => ({ pc: 'h', server: 'h', router: 'h', switch: 's', ap: 's', isp: 'h' }[x.type]);
  return same(A) === same(B) && A.type !== 'isp' && B.type !== 'isp' ? 'Cobre (auto-MDIX)' : 'Cobre directo';
};
export function tableTab(app, b) {
  const t = app.topo, sim = app.sim();
  if (!t.devices.length) { b.append(h('div', { class: 'empty' }, 'Todavía no hay equipos.')); return; }
  const ipOf = (d) => {
    if (d.type === 'pc' || d.type === 'server') return sim.hostIp(d)?.address || 'sin IP';
    if (d.type === 'router') return sim.routerAddrs(d).map((a) => `${a.ip}/${a.prefix}`).slice(0, 3).join(', ') || '—';
    if (d.type === 'switch' || d.type === 'ap') return d.cfg.svis.map((x) => x.address).filter(Boolean).join(', ') || '—';
    if (d.type === 'isp') return d.cfg.status === 'ok' ? d.cfg.mode.toUpperCase() : d.cfg.status;
    return '—';
  };
  b.append(h('div', { class: 'sec', style: { marginTop: 0 } }, `Equipos (${t.devices.length})`),
    h('table', { class: 'grid-t' }, h('tr', null, ['Nombre', 'Modelo', 'Tipo', 'Direcciones', 'Cables', 'X', 'Y', ''].map((x) => h('th', null, x))),
      t.devices.map((d) => h('tr', null, h('td', null, h('b', null, d.name)), h('td', null, modelLabel(d)), h('td', { class: 'muted' }, d.type), h('td', { class: 'mono' }, ipOf(d)), h('td', { class: 'mono' }, String(t.links.filter((l) => l.a.dev === d.id || l.b.dev === d.id).length)), h('td', { class: 'mono muted' }, String(d.x)), h('td', { class: 'mono muted' }, String(d.y)),
        h('td', null, h('button', { class: 'btn sm', onclick: () => inspect(app, d) }, 'Info rápida'), ' ', h('button', { class: 'btn sm ghost', onclick: () => { app.setMode('visual'); app.select(d.id); } }, 'Configurar'))))));
  const st = (d, p, l) => (l.up && sim.portUp(d, p) ? h('span', { class: 'st ok' }, 'arriba') : h('span', { class: 'st fail' }, 'abajo'));
  b.append(h('div', { class: 'sec' }, `Enlaces (${t.links.length})`),
    t.links.length ? h('table', { class: 'grid-t' }, h('tr', null, ['Tipo', 'Origen', 'Estado', 'Destino', 'Estado', ''].map((x) => h('th', null, x))),
      t.links.map((l) => { const A = t.devices.find((x) => x.id === l.a.dev), B = t.devices.find((x) => x.id === l.b.dev); if (!A || !B) return null; return h('tr', null, h('td', null, CABLE(A, B, l)), h('td', { class: 'mono' }, `${A.name}:${l.a.port}`), h('td', null, st(A, l.a.port, l)), h('td', { class: 'mono' }, `${B.name}:${l.b.port}`), h('td', null, st(B, l.b.port, l)), h('td', null, h('button', { class: 'btn sm ghost', onclick: () => { l.up = !l.up; app.changed({}); } }, l.up ? 'Desconectar' : 'Conectar'))); })) : h('div', { class: 'empty' }, 'Sin cables.'));
}

// ---------- escenarios de prueba guardados (como la lista de PDUs) ----------
export function addScenario(app, sc) {
  const t = app.topo; t.tests = t.tests || [];
  const dup = t.tests.find((x) => x.src === sc.src && x.dst === sc.dst && x.proto === sc.proto && (x.port || 0) === (sc.port || 0));
  if (dup) return dup;
  const x = { id: `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, expect: 'ok', ...sc };
  t.tests.push(x); app.save();
  return x;
}
export function runScenario(app, x, { animate = false } = {}) {
  const sim = app.sim();
  const r = x.src === '@internet' ? sim.testFromInternet(x.dst, { proto: x.proto, port: x.port }) : sim.test(x.src, x.dst, { proto: x.proto, port: x.port });
  const reached = r.status === 'ok' || r.status === 'closed';
  x.last = { status: r.status, reason: r.reason, at: Date.now(), pass: x.expect === 'any' ? true : x.expect === 'ok' ? reached : !reached };
  if (animate) { r.srcDev = x.src === '@internet' ? 'internet' : x.src; r.label = scenarioLabel(app, x); app.showRun(r, { animate: true, quiet: true }); }
  return x.last;
}
export function scenarioLabel(app, x) {
  const n = (id) => (id === '@internet' ? 'Internet' : app.topo.devices.find((d) => d.id === id)?.name || '?');
  return `${n(x.src)} → ${x.dst}${x.proto && x.proto !== 'icmp' ? ` ${x.proto}/${x.port}` : ' (ping)'}`;
}
export function scenariosSection(app, b) {
  const t = app.topo, list = t.tests || [];
  const runAll = () => { let ok = 0; for (const x of list) if (runScenario(app, x).pass) ok++; app.save(); app.drawDock(); toast(`${ok} de ${list.length} pruebas dieron lo esperado`, ok === list.length ? 'ok' : 'warn'); };
  b.append(h('div', { class: 'sec' }, `Escenarios guardados (${list.length})`, list.length ? h('button', { class: 'btn sm primary', onclick: runAll }, '▶ Correr todas') : null,
    h('span', { class: 'muted', style: { textTransform: 'none', letterSpacing: 0, fontWeight: 500 } }, 'Como la lista de PDUs de Packet Tracer: guardá lo que tiene que andar (y lo que tiene que estar bloqueado) y volvé a correrlo después de cada cambio.')));
  if (!list.length) { b.append(h('div', { class: 'empty' }, 'Todavía no hay escenarios. Probá algo arriba y tocá "Guardar como escenario", o usá la herramienta ✉ PDU de la barra.')); return; }
  b.append(h('table', { class: 'grid-t' }, h('tr', null, ['', 'Prueba', 'Esperado', 'Último resultado', 'Veredicto', ''].map((c) => h('th', null, c))),
    list.map((x) => {
      const last = x.last;
      const exp = h('select', { class: 'in', style: { width: 'auto', padding: '1px 4px' }, onchange: (e) => { x.expect = e.target.value; if (x.last) runScenario(app, x); app.save(); app.drawDock(); } }, [['ok', 'Que llegue'], ['fail', 'Que esté bloqueado'], ['any', 'Solo observar']].map(([v, l]) => h('option', { value: v, selected: x.expect === v }, l)));
      return h('tr', null,
        h('td', null, h('button', { class: 'btn sm', title: 'Disparar', onclick: () => { runScenario(app, x, { animate: true }); app.save(); app.drawDock(); } }, '▶')),
        h('td', { class: 'mono' }, scenarioLabel(app, x)), h('td', null, exp),
        h('td', null, last ? h('span', { title: last.reason }, h('span', { class: `st ${last.status === 'ok' ? 'ok' : last.status === 'closed' ? 'closed' : 'fail'}` }, { ok: 'Llega', closed: 'Puerto cerrado', fail: 'No llega' }[last.status] || 'No llega'), ' ', h('span', { class: 'muted', style: { fontSize: '12px' } }, last.reason)) : h('span', { class: 'muted' }, 'sin correr')),
        h('td', null, last ? h('span', { class: `st ${last.pass ? 'ok' : 'fail'}` }, last.pass ? '✔ como se esperaba' : '✕ distinto a lo esperado') : '—'),
        h('td', null, h('button', { class: 'btn sm ghost', title: 'Borrar', onclick: () => { t.tests = list.filter((q) => q !== x); app.save(); app.drawDock(); } }, '✕')));
    })));
}

// ---------- comandos equivalentes (como "Equivalent IOS Commands" de Packet Tracer) ----------
// Compara la config exportada antes y después de un cambio hecho con el formulario y devuelve
// las líneas nuevas con su contexto (sección o interfaz), y las que se quitaron.
export function eqDiff(before, after) {
  const A = String(before || '').split('\n'), B = String(after || '').split('\n');
  const count = (arr) => { const m = new Map(); for (const x of arr) m.set(x, (m.get(x) || 0) + 1); return m; };
  const ca = count(A), cb = count(B);
  const ctxOf = (arr, i) => {
    const ln = arr[i];
    if (/^\s/.test(ln)) { for (let j = i - 1; j >= 0; j--) if (arr[j] && !/^\s/.test(arr[j]) && arr[j] !== '!') return arr[j]; }
    if (/^(add|set|remove)\b/.test(ln)) { for (let j = i - 1; j >= 0; j--) if (arr[j].startsWith('/')) return arr[j]; }
    return null;
  };
  const out = []; let lastCtx = null;
  const used = new Map(ca);
  B.forEach((ln, i) => {
    if (!ln.trim() || /^\s*[!#]/.test(ln)) return;
    if ((used.get(ln) || 0) > 0) { used.set(ln, used.get(ln) - 1); return; }
    const ctx = ctxOf(B, i);
    if (ctx && ctx !== lastCtx) { out.push({ k: 'ctx', t: ctx }); lastCtx = ctx; }
    out.push({ k: 'add', t: ln });
  });
  const usedB = new Map(cb);
  A.forEach((ln, i) => {
    if (!ln.trim() || /^\s*[!#]/.test(ln)) return;
    if ((usedB.get(ln) || 0) > 0) { usedB.set(ln, usedB.get(ln) - 1); return; }
    const ctx = ctxOf(A, i);
    if (ctx && ctx !== lastCtx && !B.includes(ctx)) { out.push({ k: 'ctx', t: ctx }); lastCtx = ctx; }
    out.push({ k: 'del', t: ln });
  });
  return out;
}
