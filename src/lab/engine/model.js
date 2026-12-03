// Modelo de topología: equipos, puertos, configuraciones por defecto.
import { byId, DEFAULT_MODEL, modelFor } from '../catalog.js';
let seq = 1;
export function uid(p = 'd') { return `${p}${Date.now().toString(36)}${(seq++).toString(36)}`; }

export const DEVICE_TYPES = {
  router: { label: 'Router', prefix: 'R' },
  switch: { label: 'Switch', prefix: 'SW' },
  ap: { label: 'Access point', prefix: 'AP' },
  pc: { label: 'PC', prefix: 'PC' },
  server: { label: 'Servidor', prefix: 'SRV' },
  isp: { label: 'ISP / Internet', prefix: 'ISP' },
};

// Compatibilidad: modelo por defecto de cada tipo y fabricante (el catálogo completo está en ../catalog.js)
export const MODELS = Object.fromEntries(Object.entries(DEFAULT_MODEL).map(([type, vs]) => [type, Object.fromEntries(Object.entries(vs).map(([v, id]) => [v, byId.get(id)]))]));
function range(a, b) { const o = []; for (let i = a; i <= b; i++) o.push(i); return o; }

export function defaultCfg(type, vendor) {
  if (type === 'router') return {
    identity: '', ifaces: {}, bridges: [], bridgePorts: [], bridgeVlans: [], vlans: [], lists: [], listMembers: [],
    addresses: [], routes: [], dhcpClients: [], pppoe: [], pppoeServers: [], pppProfiles: [], pppSecrets: [], vrrps: [], wg: [], wgPeers: [], ipv6Addrs: [], routes6: [], pools: [], dhcpServers: [], dhcpNetworks: [],
    filter: [], nat: [], addressLists: [], dns: { servers: [], allowRemote: false, static: [] },
    acls: {}, aclBind: [], services: vendor === 'cisco' ? { telnet: true, ssh: false } : { ssh: true, winbox: true, www: true, telnet: true },
    extra: [],
  };
  if (type === 'switch' || type === 'ap') return { hostname: '', vlans: [{ id: 1, name: 'default' }], ports: {}, svis: [], defaultGateway: '', extra: [] };
  if (type === 'pc') return { mode: 'dhcp', address: '', gateway: '', dns: [], services: [], icmp: true };
  if (type === 'server') return { mode: 'static', address: '', gateway: '', dns: [], services: [22, 80, 443], icmp: true };
  if (type === 'isp') return { name: 'ISP', mode: 'dhcp', network: '198.51.100.0/30', gateway: '198.51.100.1', clientIp: '198.51.100.2', status: 'ok', pppoeUser: '' };
  return {};
}

export function newDevice(topo, type, { vendor, model, name, x = 100, y = 100 } = {}) {
  const m = modelFor(type, vendor, model);
  vendor = m.vendor;
  const prefix = { router: m.role === 'firewall' ? 'FW' : 'R', switch: 'SW', ap: 'AP', pc: { pc: 'PC', laptop: 'NB', mobile: 'CEL', tablet: 'TAB', printer: 'IMP', phone: 'TEL', camera: 'CAM', tv: 'TV', plc: 'PLC', labeq: 'EQ', clock: 'RELOJ', iot: 'IOT', pos: 'POS' }[m.role] || 'PC', server: { nas: 'NAS', nvr: 'NVR', pbx: 'PBX', dc: 'DC', files: 'FS', web: 'WEB', mail: 'MAIL', backup: 'BKP' }[m.role] || 'SRV', isp: 'ISP' }[type];
  const n = name || nextName(topo, prefix);
  const d = { id: uid('d'), type, vendor, model: m.id, role: m.role, name: n, x, y, ports: m.ports.map((p) => ({ name: p, defaultName: p })), cfg: defaultCfg(type, vendor) };
  if (type === 'router') d.cfg.identity = n;
  if (type === 'switch' || type === 'ap') d.cfg.hostname = n;
  if (m.unmanaged) d.cfg.unmanaged = true;
  if (type === 'ap') { const up = m.ports[0]; d.cfg.ports[up] = { mode: 'trunk', native: 1, allowed: 'all' }; m.ports.slice(1).forEach((p, i) => { d.cfg.ports[p] = { mode: 'access', access: 1, ssid: ['Wi-Fi', 'Invitados', 'IoT'][i] || `SSID${i + 1}` }; }); }
  if ((type === 'pc' || type === 'server') && m.services) d.cfg.services = [...m.services];
  if ((type === 'pc' || type === 'server') && m.mode) d.cfg.mode = m.mode;
  if (type === 'isp' && m.isp) Object.assign(d.cfg, m.isp);
  topo.devices.push(d);
  return d;
}
export function nextName(topo, prefix) {
  let i = 1;
  while (topo.devices.some((d) => d.name === `${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}
export function emptyTopology(name = 'Laboratorio sin título') { return { version: 1, name, devices: [], links: [] }; }

export function findDev(topo, idOrName) {
  if (!idOrName) return null;
  const s = String(idOrName).toLowerCase();
  return topo.devices.find((d) => d.id === idOrName) || topo.devices.find((d) => d.name.toLowerCase() === s) || null;
}
export function portNames(dev) { return dev.ports.map((p) => p.name); }
export function multiLinkPort(dev, port) { return dev.type === 'ap' && /^wlan/.test(port); }
export { byId as CATALOG_BY_ID };
export function linksOf(topo, dev, port) {
  return topo.links.filter((l) => (l.a.dev === dev.id && (port == null || l.a.port === port)) || (l.b.dev === dev.id && (port == null || l.b.port === port)));
}
export function freePorts(topo, dev) { return portNames(dev).filter((p) => multiLinkPort(dev, p) || !linksOf(topo, dev, p).length); }
export function addLink(topo, devA, portA, devB, portB) {
  if (devA.id === devB.id) throw new Error('No se puede conectar un equipo consigo mismo');
  for (const [d, p] of [[devA, portA], [devB, portB]]) {
    if (!portNames(d).includes(p)) throw new Error(`${d.name} no tiene el puerto ${p}`);
    if (!multiLinkPort(d, p) && linksOf(topo, d, p).length) throw new Error(`${d.name} ${p} ya está conectado`);
  }
  const l = { id: uid('l'), a: { dev: devA.id, port: portA }, b: { dev: devB.id, port: portB }, up: true };
  topo.links.push(l);
  return l;
}
export function removeDevice(topo, dev) {
  topo.links = topo.links.filter((l) => l.a.dev !== dev.id && l.b.dev !== dev.id);
  topo.devices = topo.devices.filter((d) => d.id !== dev.id);
}
export function renamePort(topo, dev, from, to) {
  const p = dev.ports.find((x) => x.name === from);
  if (!p) return false;
  p.name = to;
  for (const l of topo.links) for (const e of [l.a, l.b]) if (e.dev === dev.id && e.port === from) e.port = to;
  // referencias internas del router
  const c = dev.cfg;
  const ren = (o, k) => { if (o && o[k] === from) o[k] = to; };
  if (dev.type === 'router') {
    c.bridgePorts.forEach((x) => ren(x, 'iface')); c.vlans.forEach((x) => ren(x, 'iface')); c.addresses.forEach((x) => ren(x, 'iface'));
    c.listMembers.forEach((x) => ren(x, 'iface')); c.dhcpClients.forEach((x) => ren(x, 'iface')); c.pppoe.forEach((x) => ren(x, 'iface'));
    c.dhcpServers.forEach((x) => ren(x, 'iface'));
    c.bridgeVlans.forEach((v) => { v.tagged = v.tagged.map((t) => (t === from ? to : t)); v.untagged = v.untagged.map((t) => (t === from ? to : t)); });
    for (const r of [...c.filter, ...c.nat]) { ren(r, 'inInterface'); ren(r, 'outInterface'); }
    if (c.ifaces[from]) { c.ifaces[to] = c.ifaces[from]; delete c.ifaces[from]; }
  }
  return true;
}
export function clone(o) { return JSON.parse(JSON.stringify(o)); }

// Ubicación automática por "capas": ISP arriba, routers, switches/AP, equipos finales abajo
export function autoPlace(topo, type) {
  const row = { isp: 80, router: 240, switch: 400, ap: 400, pc: 570, server: 570 }[type] ?? 320;
  const same = topo.devices.filter((d) => Math.abs(d.y - row) < 60);
  let x = 160;
  while (same.some((d) => Math.abs(d.x - x) < 130)) x += 160;
  return { x, y: row };
}
