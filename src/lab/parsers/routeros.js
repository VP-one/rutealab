// Intérprete de RouterOS: sirve para importar un .rsc y como consola del MikroTik simulado.
import { renamePort } from '../engine/model.js';
import { parseCidr, isIp } from '../engine/ip.js';
import { wgPublic, wgGenKey } from '../engine/wg.js';
import { addrs6, routes6, f6 } from '../engine/ip6.js';

const CMDS = new Set(['add', 'set', 'remove', 'print', 'enable', 'disable', 'export', 'edit', 'find', 'comment', 'reset', 'monitor']);
const camel = (k) => k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
const bool = (v) => v === 'yes' || v === 'true' || v === true;

export function tokenize(line) {
  const out = []; let cur = ''; let q = false; let br = 0;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '\\' && q && i + 1 < line.length) { cur += line[++i]; continue; }
    if (ch === '"') { q = !q; continue; }
    if (!q && ch === '[') br++;
    if (!q && ch === ']') br--;
    if (!q && br === 0 && /\s/.test(ch)) { if (cur) out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
export function joinLines(text) {
  const out = [];
  let buf = '';
  for (const raw of String(text).replace(/\r/g, '').split('\n')) {
    let l = raw.replace(/\s+$/, '');
    if (l.endsWith('\\')) { buf += l.slice(0, -1).trimStart() + (buf ? '' : ''); buf += ''; continue; }
    out.push((buf + l.trimStart()).trim());
    buf = '';
  }
  if (buf) out.push(buf.trim());
  return out.filter((l) => l && !l.startsWith('#'));
}

// Tablas: path -> { key en cfg, campos }
const TABLES = {
  '/interface bridge': { key: 'bridges', map: { name: 'name', 'vlan-filtering': ['vlanFiltering', bool], pvid: ['pvid', Number], comment: 'comment', disabled: ['disabled', bool] } },
  '/interface bridge port': { key: 'bridgePorts', map: { bridge: 'bridge', interface: 'iface', pvid: ['pvid', Number], 'frame-types': 'frameTypes', disabled: ['disabled', bool], comment: 'comment' } },
  '/interface bridge vlan': { key: 'bridgeVlans', map: { bridge: 'bridge', 'vlan-ids': ['vlanIds', (v) => String(v).split(',').flatMap(expandRange)], tagged: ['tagged', list], untagged: ['untagged', list], comment: 'comment' } },
  '/interface vlan': { key: 'vlans', map: { name: 'name', 'vlan-id': ['vlanId', Number], interface: 'iface', disabled: ['disabled', bool], comment: 'comment' } },
  '/interface list': { key: 'lists', map: { name: 'name', comment: 'comment' } },
  '/interface list member': { key: 'listMembers', map: { list: 'list', interface: 'iface', comment: 'comment' } },
  '/interface pppoe-client': { key: 'pppoe', map: { name: 'name', interface: 'iface', user: 'user', password: 'password', 'add-default-route': ['addDefaultRoute', bool], 'default-route-distance': ['distance', Number], disabled: ['disabled', bool], comment: 'comment', 'use-peer-dns': 'usePeerDns' } },
  '/interface pppoe-server server': { key: 'pppoeServers', map: { 'service-name': 'serviceName', interface: 'iface', 'default-profile': 'profile', disabled: ['disabled', bool], 'one-session-per-host': 'oneSession', authentication: 'auth', comment: 'comment' } },
  '/ppp profile': { key: 'pppProfiles', map: { name: 'name', 'local-address': 'localAddress', 'remote-address': 'remoteAddress', 'dns-server': 'dns', comment: 'comment' } },
  '/ppp secret': { key: 'pppSecrets', map: { name: 'name', password: 'password', service: 'service', profile: 'profile', 'local-address': 'localAddress', 'remote-address': 'remoteAddress', disabled: ['disabled', bool], comment: 'comment' } },
  '/ipv6 address': { key: 'ipv6Addrs', map: { address: 'address', interface: 'iface', advertise: 'advertise', 'eui-64': 'eui64', 'from-pool': 'fromPool', disabled: ['disabled', bool], comment: 'comment' } },
  '/ipv6 route': { key: 'routes6', map: { 'dst-address': 'dst', gateway: 'gateway', distance: ['distance', Number], disabled: ['disabled', bool], comment: 'comment' } },
  '/interface wireguard': { key: 'wg', map: { name: 'name', 'listen-port': ['listenPort', Number], 'private-key': 'privateKey', mtu: 'mtu', disabled: ['disabled', bool], comment: 'comment' } },
  '/interface wireguard peers': { key: 'wgPeers', map: { name: 'name', interface: 'iface', 'public-key': 'publicKey', 'endpoint-address': 'endpoint', 'endpoint-port': ['endpointPort', Number], 'allowed-address': ['allowed', list], 'persistent-keepalive': 'keepalive', 'preshared-key': 'psk', disabled: ['disabled', bool], comment: 'comment' } },
  '/interface vrrp': { key: 'vrrps', map: { name: 'name', interface: 'iface', vrid: ['vrid', Number], priority: ['priority', Number], 'preemption-mode': ['preempt', (v) => v !== 'no'], interval: 'interval', version: 'version', disabled: ['disabled', bool], comment: 'comment' } },
  '/ip address': { key: 'addresses', map: { address: 'address', interface: 'iface', network: 'network', disabled: ['disabled', bool], comment: 'comment' } },
  '/ip pool': { key: 'pools', map: { name: 'name', ranges: 'ranges', comment: 'comment' } },
  '/ip dhcp-server': { key: 'dhcpServers', map: { name: 'name', interface: 'iface', 'address-pool': 'pool', disabled: ['disabled', bool], 'lease-time': 'leaseTime', comment: 'comment' } },
  '/ip dhcp-server network': { key: 'dhcpNetworks', map: { address: 'address', gateway: 'gateway', 'dns-server': 'dns', comment: 'comment' } },
  '/ip dhcp-client': { key: 'dhcpClients', map: { interface: 'iface', 'add-default-route': ['addDefaultRoute', (v) => v !== 'no'], 'default-route-distance': ['distance', Number], disabled: ['disabled', bool], comment: 'comment', 'use-peer-dns': 'usePeerDns' } },
  '/ip route': { key: 'routes', map: { 'dst-address': 'dst', gateway: 'gateway', distance: ['distance', Number], 'check-gateway': 'checkGateway', scope: ['scope', Number], 'target-scope': ['targetScope', Number], disabled: ['disabled', bool], comment: 'comment', 'routing-table': 'table' } },
  '/ip firewall address-list': { key: 'addressLists', map: { list: 'list', address: 'address', comment: 'comment' } },
  '/ip dns static': { key: 'dns.static', map: { name: 'name', address: 'address', regexp: 'regexp', comment: 'comment' } },
};
const RULE_KEYS = ['chain', 'action', 'src-address', 'dst-address', 'protocol', 'dst-port', 'src-port', 'in-interface', 'out-interface', 'in-interface-list', 'out-interface-list', 'connection-state', 'connection-nat-state', 'src-address-list', 'dst-address-list', 'to-addresses', 'to-ports', 'jump-target', 'comment'];
TABLES['/ip firewall filter'] = { key: 'filter', map: { ...Object.fromEntries(RULE_KEYS.map((k) => [k, camel(k)])), disabled: ['disabled', bool] } };
TABLES['/ip firewall nat'] = { key: 'nat', map: { ...Object.fromEntries(RULE_KEYS.map((k) => [k, camel(k)])), disabled: ['disabled', bool] } };
function list(v) { return String(v).split(',').map((x) => x.trim()).filter(Boolean); }
function expandRange(s) { s = s.trim(); if (s.includes('-')) { const [a, b] = s.split('-').map(Number); const o = []; for (let i = a; i <= b; i++) o.push(i); return o; } return s ? [Number(s)] : []; }

const KNOWN_PATHS = ['/ppp active', '/system identity', '/interface ethernet', '/interface', '/ip dns', '/ip service', '/ip neighbor discovery-settings', '/system ntp client', '/system clock', '/user', '/ip settings', '/ipv6 settings', '/tool mac-server', '/tool mac-server mac-winbox', '/ip firewall mangle', '/ip firewall raw', '/system scheduler', '/system script', '/tool netwatch', '/snmp', '/ip cloud', '/system logging', '/ip upnp', '/queue simple', '/system note', '/disk', '/ip ssh', '/certificate', '/system ntp server', '/ip smb', '/ip proxy', '/ip hotspot', '/routing table', '/system routerboard settings', '/interface wireless', '/interface wifi', '/ip ipsec', '/interface ovpn-client', '/interface l2tp-client', '/interface sstp-client', '/interface bonding'];
const REAL_ROOTS = ['/routing', '/ipv6', '/interface', '/ip', '/mpls', '/queue', '/caps-man', '/container', '/certificate', '/radius', '/ppp', '/port', '/file', '/log', '/snmp', '/disk', '/lora', '/iot', '/special-login', '/partitions'];
// OSPF de RouterOS 7: se traduce al mismo motor de OSPF que usa IOS (ver ospfRebuild)
const OSPF_PATHS = ['/routing ospf instance', '/routing ospf area', '/routing ospf interface-template'];
// BGP de RouterOS 7: connection (y template default) se traducen al motor de BGP común (ver bgpRebuild)
const BGP_PATHS = ['/routing bgp connection', '/routing bgp template', '/routing bgp instance', '/routing bgp session'];
const ALL_PATHS = [...Object.keys(TABLES), ...KNOWN_PATHS, ...OSPF_PATHS, ...BGP_PATHS].sort((a, b) => b.length - a.length);

// Menús reales de RouterOS 7 que RuteáLab conoce (para navegar, abreviar y avisar). Los que no simula igual existen:
// ahí se avisa «existe pero no se simula» en vez de «bad command name».
const REAL_MENUS = ['/ip arp', '/ip neighbor', '/ip dhcp-server lease', '/ip dhcp-server network', '/ip dhcp-server option', '/ip dhcp-relay', '/ip firewall connection',
  '/ip firewall layer7-protocol', '/ip firewall service-port', '/ip socks', '/ip traffic-flow', '/ip vrf', '/ip kid-control', '/ip tftp', '/ip media', '/ip packing', '/ip route rule',
  '/interface list member', '/interface ethernet switch', '/interface eoip', '/interface gre', '/interface ipip', '/interface veth', '/interface macvlan', '/interface 6to4',
  '/interface lte', '/interface detect-internet', '/interface ovpn-server server', '/interface l2tp-server server', '/interface sstp-server server', '/interface pptp-client',
  '/interface pptp-server server', '/interface vxlan', '/interface vpls', '/interface bridge host', '/interface bridge msti', '/interface bridge settings', '/interface bridge filter', '/interface bridge nat',
  '/routing filter rule', '/routing rip', '/routing pimsm', '/routing igmp-proxy', '/routing bfd', '/routing rule', '/routing id', '/routing route', '/routing nexthop', '/routing ospf neighbor', '/routing ospf lsa',
  '/routing ospf interface', '/routing bgp advertisements', '/ipv6 firewall filter', '/ipv6 firewall nat', '/ipv6 firewall address-list', '/ipv6 firewall mangle', '/ipv6 firewall raw', '/ipv6 nd', '/ipv6 nd prefix',
  '/ipv6 dhcp-client', '/ipv6 dhcp-server', '/ipv6 pool', '/ipv6 neighbor', '/ppp aaa', '/user group', '/user active', '/user ssh-keys', '/queue tree', '/queue type',
  '/system resource', '/system package', '/system history', '/system license', '/system health', '/system leds', '/system console', '/system logging action', '/system watchdog',
  '/system ups', '/system upgrade', '/system device-mode', '/tool bandwidth-server', '/tool e-mail', '/tool graphing', '/tool romon', '/tool sniffer', '/tool traffic-generator',
  '/mpls ldp', '/caps-man', '/container', '/file', '/log', '/radius', '/port', '/disk', '/certificate', '/special-login', '/partitions', '/lora', '/iot', '/console', '/task', '/user-manager', '/zerotier', '/dude'];
const MENUS = new Set(['']);
for (const p of [...Object.keys(TABLES), ...KNOWN_PATHS, ...OSPF_PATHS, ...BGP_PATHS, ...REAL_ROOTS, ...REAL_MENUS, '/system', '/tool', '/routing', '/routing ospf', '/routing bgp', '/ipv6 firewall', '/ip firewall', '/interface pppoe-server']) {
  const w = p.split(' '); for (let i = 1; i <= w.length; i++) MENUS.add(w.slice(0, i).join(' '));
}
const KIDS = new Map();
for (const m of MENUS) { if (!m) continue; const i = m.lastIndexOf(' '); const parent = i < 0 ? '' : m.slice(0, i); const word = i < 0 ? m.slice(1) : m.slice(i + 1); (KIDS.get(parent) || KIDS.set(parent, new Set()).get(parent)).add(word); }
const SIMULATED = new Set([...Object.keys(TABLES), ...KNOWN_PATHS, ...OSPF_PATHS, ...BGP_PATHS]);
// comandos de cada menú, y los globales (se pueden usar desde cualquier menú)
const MENU_CMDS = ['add', 'set', 'remove', 'print', 'enable', 'disable', 'export', 'edit', 'find', 'comment', 'reset', 'monitor', 'unset', 'move', 'get', 'reset-counters'];
const GLOBAL_CMDS = ['ping', 'quit', 'export', 'put', 'beep', 'delay', 'undo', 'redo', 'import', 'execute', 'blink', 'environment', 'find', 'global', 'local', 'if', 'do', 'for', 'foreach', 'while', 'resolve', 'parse', 'error', 'nothing', 'len', 'pick', 'time', 'typeof'];
const MENU_EXTRA_CMDS = { '/system': ['reboot', 'shutdown', 'reset-configuration', 'backup', 'check-installation', 'sup-output'], '/tool': ['traceroute', 'fetch', 'bandwidth-test', 'torch', 'flood-ping', 'profile', 'ip-scan', 'mac-scan', 'wol', 'speed-test'], '/ip address': [], '/interface': ['monitor-traffic'] };
const IF_FIELDS = new Set(['interface', 'in-interface', 'out-interface']);
const ACTIONS = { '/ip firewall filter': ['accept', 'drop', 'reject', 'jump', 'return', 'log', 'passthrough', 'fasttrack-connection', 'tarpit', 'add-src-to-address-list', 'add-dst-to-address-list'],
  '/ip firewall nat': ['accept', 'masquerade', 'src-nat', 'dst-nat', 'netmap', 'redirect', 'same', 'endpoint-independent-nat', 'jump', 'return', 'log', 'passthrough', 'add-src-to-address-list', 'add-dst-to-address-list'] };
const REQUIRED = { '/ip address': ['address', 'interface'], '/ip firewall filter': ['chain'], '/ip firewall nat': ['chain'], '/interface vlan': ['interface', 'vlan-id'], '/interface bridge port': ['bridge', 'interface'], '/ip dhcp-client': ['interface'] };
const okIp = (v) => /^\d{1,3}(\.\d{1,3}){3}$/.test(v) && v.split('.').every((x) => Number(x) <= 255);
// sugerencias para quien viene de Cisco o de Windows
const OTHER = { show: 'En RouterOS no hay «show»: se usa el menú y print. Por ejemplo, «show ip route» es /ip route print y «show ip interface brief» es /ip address print.',
  ipconfig: '«ipconfig» es de Windows. En RouterOS las IPs se ven con /ip address print y las rutas con /ip route print.', ifconfig: '«ifconfig» es de Linux. En RouterOS: /ip address print.',
  enable: 'En RouterOS no hay modo privilegiado: ya podés configurar desde el prompt.', conf: 'En RouterOS no hay «configure terminal»: cada menú (/ip address, /ip route…) configura directo.',
  configure: 'En RouterOS no hay «configure terminal»: cada menú (/ip address, /ip route…) configura directo.', hostname: 'El nombre se cambia con /system identity set name=R1.',
  tracert: 'En RouterOS es /tool traceroute 8.8.8.8.', traceroute: 'En RouterOS es /tool traceroute 8.8.8.8 (está dentro de /tool).', write: 'RouterOS guarda solo cada cambio: no hace falta «write» ni «copy run start».',
  copy: 'RouterOS guarda solo cada cambio: no hace falta «copy running-config startup-config».', help: 'En RouterOS la ayuda es «?» o la tecla Tab. Probá con /ip address print, /ip route print o /export.', exit: 'Para subir un nivel de menú se usa «..» y para ir a la raíz «/». «/quit» cierra la sesión.',
  ls: 'Para ver los archivos: /file print.', dir: 'Para ver los archivos: /file print.', cd: 'En RouterOS se entra a un menú escribiéndolo (ip, address…) y se sube con «..».' };

export class RouterOS {
  constructor(topo, dev, { sim } = {}) { this.topo = topo; this.dev = dev; this.path = ''; this.warnings = []; this.sim = sim; this.applied = 0; }
  get c() { return this.dev.cfg; }
  prompt() {
    if (this.pending) return `${this.pending.missing[0]}:`;
    return `[admin@${this.c.identity || this.dev.name}] ${(this.path || '').replace(/ /g, '/')}>`;
  }
  // error con la explicación de RuteáLab abajo (solo en la consola: this.hints)
  fail(msg, hint) { return this.hints && hint ? `${msg}\n↳ ${hint}` : msg; }
  ifaceNames() { const c = this.c; return [...this.dev.ports.map((p) => p.name), ...c.bridges.map((b) => b.name), ...c.vlans.map((v) => v.name), ...c.pppoe.map((p) => p.name), ...(c.vrrps || []).map((v) => v.name), ...(c.wg || []).map((v) => v.name), 'lo']; }
  listNames() { return ['all', 'none', 'dynamic', 'static', ...(this.c.lists || []).map((l) => l.name)]; }

  importText(text) {
    const lines = joinLines(text);
    // con hints, cada error trae abajo la explicación («↳ …») que se muestra en el aviso
    const hints = this.hints; this.hints = true;
    // Puertos físicos que la config usa y el modelo elegido no tiene: se agregan (y se avisa) para no perder esas líneas
    this.notes = this.notes || [];
    const phys = /^(ether\d+|sfp\d+|sfp-sfpplus\d+|sfp28-\d+|qsfp\S*|combo\d+)$/;
    for (const l of lines) for (const m of l.matchAll(/(?:^|\s)(?:interface|in-interface|out-interface|interfaces|tagged|untagged|default-name)=("[^"]*"|\S+)/g)) {
      for (const n of m[1].replace(/"/g, '').split(',')) if (phys.test(n) && !this.dev.ports.some((x) => x.name === n || x.defaultName === n)) { this.dev.ports.push({ name: n, defaultName: n }); this.notes.push(`El modelo no trae el puerto ${n}: se agregó para no perder la config que lo usa`); }
    }
    for (const l of lines) {
      const before = this.applied; const where = l.startsWith('/') || !this.path ? l : `${this.path} ${l}`;
      try {
        const o = this.exec(l, { quiet: true });
        if (typeof o !== 'string' || !o.trim()) continue;
        const [msg, ...rest] = o.split('\n'); const why = rest.join(' ').replace(/^↳\s*/, '').trim();
        if (o.startsWith('RuteáLab:')) this.warnings.push(`${where} → existe en RouterOS pero RuteáLab no lo simula (no se aplicó)`);
        else if (o.startsWith('bad command name')) this.warnings.push(`${where} → no reconocido`);
        // cualquier otra respuesta a una línea que no cambió nada es un error del equipo: la línea no entró
        else if (this.applied === before) this.warnings.push(`${where} → no se aplicó: ${msg}${why ? ` · ${why}` : ''}`);
      } catch (e) { this.warnings.push(`${where} → ${e.message}`); }
    }
    this.hints = hints;
    return { applied: this.applied, warnings: this.warnings, notes: this.notes };
  }

  // Ejecuta una línea; devuelve texto de salida
  exec(line, { quiet = false } = {}) {
    // RouterOS pide en un prompt aparte el parámetro obligatorio que falta («address:»)
    if (this.pending) {
      const p = this.pending; const v = line.trim();
      if (!v) { this.pending = null; return this.fail('Script Error: action cancelled', 'Se canceló el comando porque quedó vacío un parámetro obligatorio.'); }
      p.args[p.missing.shift()] = v;
      if (p.missing.length) return '';
      this.pending = null;
      return this.finish(p.path, p.cmd, p.args, p.pos, p.selector, p.cols, quiet);
    }
    line = line.trim();
    if (!line || line.startsWith('#')) return '';
    if (line.startsWith(':')) line = line.slice(1); // :put, :ping… (sintaxis de script)
    const raw = tokenize(line);
    // columna (1..n) de cada token, para los mensajes «(line 1 column N)» como el equipo real
    const cols = []; let at = 0; for (const t of raw) { const i = line.indexOf(t.replace(/^"|"$/g, ''), at); cols.push(i + 1); at = i >= 0 ? i + t.length : at; }
    let toks = [...raw]; let tc = [...cols];
    let path = this.path;
    if (toks[0] === '/' && toks.length === 1) { this.path = ''; return ''; }
    if (toks[0] === '..') { this.path = this.path.split(' ').slice(0, -1).join(' '); toks.shift(); tc.shift(); if (!toks.length) return ''; path = this.path; }
    if (toks[0].startsWith('/')) {
      // /ip/address/add o /ip address add: se arranca desde la raíz
      const first = toks.shift(); const c0 = tc.shift(); const words = []; const wc = []; let off = 0;
      for (const w of first.split('/')) { if (w) { words.push(w); wc.push(c0 + off); } off += w.length + 1; }
      toks = [...words, ...toks]; tc = [...wc, ...tc]; path = '';
    }
    // menús (con abreviatura si no es ambigua) y después el comando
    let cmd = null; let i = 0;
    for (; i < toks.length; i++) {
      const t = toks[i];
      if (t.includes('=') || t.startsWith('[')) break;
      const kids = [...(KIDS.get(path) || [])];
      const cmds = [...new Set([...(SIMULATED.has(path) || path === '' ? MENU_CMDS : ['print', 'export']), ...(MENU_EXTRA_CMDS[path] || []), ...GLOBAL_CMDS])];
      const hit = (arr) => (arr.includes(t) ? [t] : arr.filter((x) => x.startsWith(t)));
      const mk = hit(kids); const mc = hit(cmds);
      if (mk.length === 1 && (mc.length === 0 || mk[0] === t)) { path = `${path} /${mk[0]}`.replace(' /', path ? ' ' : '/').trim(); if (!path.startsWith('/')) path = '/' + path; continue; }
      if (mc.length === 1 || cmds.includes(t)) { cmd = cmds.includes(t) ? t : mc[0]; i++; break; }
      // menú real del que RuteáLab no conoce los submenús (por ejemplo /ip arp): se avisa en vez de decir que no existe
      if (path && !SIMULATED.has(path) && !KIDS.has(path)) return `RuteáLab: «${`${path} ${toks.slice(i).join(' ')}`.trim()}» existe en RouterOS, pero RuteáLab todavía no lo simula (no se aplicó). Ver «¿Qué tan real es?».`;
      return this.fail(`bad command name ${t} (line 1 column ${tc[i]})`, this.badHint(path, t, [...mk, ...mc], raw));
    }
    if (!cmd) {
      if (i < toks.length) return this.fail(`expected command name (line 1 column ${tc[i]})`, `Falta el comando: después de ${path || 'la raíz'} va add, set, remove o print, y recién ahí los parámetros.`);
      if (!SIMULATED.has(path) && path && !MENUS.has(path)) return '';
      this.path = path; return ''; // solo el menú: se entra (el prompt pasa a mostrarlo)
    }
    toks = toks.slice(i); tc = tc.slice(i);
    if (cmd === 'ping') return this.ping(toks);
    if (cmd === 'traceroute') return this.trace(toks);
    if (cmd === 'export') return path === '' || path === '/' ? this.exportText() : this.exportText();
    if (cmd === 'quit') return 'interrupted';
    if (['put', 'beep', 'delay', 'undo', 'redo', 'import', 'execute', 'blink', 'environment', 'global', 'local', 'if', 'do', 'for', 'foreach', 'while', 'resolve', 'parse', 'error', 'nothing', 'len', 'pick', 'time', 'typeof'].includes(cmd) && !(cmd === 'find')) return `RuteáLab: «${cmd}» (scripting de RouterOS) existe, pero RuteáLab no lo simula.`;
    const args = {}; const pos = []; const acol = {};
    let selector = null;
    const T = TABLES[path];
    for (let k = 0; k < toks.length; k++) {
      const t = toks[k];
      if (t.startsWith('[') && t.endsWith(']')) { selector = t.slice(1, -1).trim(); continue; }
      const j = t.indexOf('=');
      if (j > 0) {
        let key = t.slice(0, j);
        // RouterOS también acepta abreviar el nombre del parámetro si no es ambiguo
        if (T && !T.map[key]) { const c2 = Object.keys(T.map).filter((x) => x.startsWith(key)); if (c2.length === 1) key = c2[0]; }
        args[key] = t.slice(j + 1).replace(/^"|"$/g, ''); acol[key] = tc[k] + j + 1;
      } else pos.push(t);
    }
    const bad = this.check(path, cmd, args, pos, selector, acol);
    if (bad) return bad;
    const miss = cmd === 'add' && !quiet ? (REQUIRED[path] || []).filter((k) => args[k] == null) : [];
    if (miss.length) { this.pending = { path, cmd, args, pos, selector, cols: acol, missing: miss }; return ''; }
    return this.finish(path, cmd, args, pos, selector, acol, quiet);
  }
  finish(path, cmd, args, pos, selector) {
    const out = this.run(path, cmd, args, pos, selector);
    if (out !== false && cmd !== 'print') this.applied++;
    if (out === false) {
      if (REAL_ROOTS.some((r) => path === r || path.startsWith(r + ' ')) || MENUS.has(path)) return `RuteáLab: «${`${path} ${cmd}`.trim()}» existe en RouterOS, pero RuteáLab todavía no lo simula (no se aplicó). Ver «¿Qué tan real es?».`;
      return this.fail(`bad command name ${cmd} (line 1 column 1)`, this.badHint(path, cmd, [], [cmd]));
    }
    if (out === 'no such item') return this.fail(out, 'No hay ningún elemento con ese número o nombre. Hacé «print» en ese menú para ver la lista: los números empiezan en 0.');
    return out || '';
  }
  // Validaciones que hace el equipo real antes de aceptar un add/set (mismos mensajes, verificados contra el CHR 7.24.7)
  check(path, cmd, args, pos, selector, acol) {
    if (cmd !== 'add' && cmd !== 'set') return null;
    const c = this.c;
    for (const [k, v0] of Object.entries(args)) {
      const v = String(v0);
      if (IF_FIELDS.has(k) && path !== '/interface ethernet' && path !== '/interface') {
        const n = v.replace(/^!/, '');
        if (n && !this.ifaceNames().includes(n) && !(path.startsWith('/ip firewall') && n === 'all')) return this.fail('input does not match any value of interface', `No existe la interfaz «${n}» en este router. Las que hay: ${this.ifaceNames().join(', ')}. Para verlas: /interface print.`);
      }
      if ((k === 'in-interface-list' || k === 'out-interface-list' || (path === '/interface list member' && k === 'list')) && v) {
        const n = v.replace(/^!/, '');
        if (!this.listNames().includes(n)) return this.fail('input does not match any value of interface-list', `No existe la lista de interfaces «${n}». Creala con /interface list add name=${n} y sumá interfaces con /interface list member add list=${n} interface=ether1.`);
      }
      if (k === 'bridge' && path.startsWith('/interface bridge') && !c.bridges.some((b) => b.name === v)) return this.fail('input does not match any value of bridge', `No existe el bridge «${v}». Crealo primero con /interface bridge add name=${v}.`);
      if (k === 'address' && path === '/ip address') {
        const [ip, len] = v.split('/');
        if (!okIp(ip)) return this.fail('invalid value for argument address', `«${v}» no es una IP válida: son cuatro números de 0 a 255 y, opcional, /máscara (por ejemplo 192.168.88.1/24).`);
        if (len != null && !(Number(len) >= 0 && Number(len) <= 32 && /^\d+$/.test(len))) return this.fail('value of netmask out of range (0..32)', `La máscara va después de la barra y es un número de 0 a 32: /24 es 255.255.255.0.`);
      }
      if (k === 'dst-address' && path === '/ip route') {
        const [ip, len] = v.split('/');
        if (!okIp(ip) || (len != null && !(Number(len) >= 0 && Number(len) <= 32))) return this.fail('failure: invalid dst-address', `El destino es una red con su máscara, por ejemplo 10.0.0.0/24 (máscara de 0 a 32; 0.0.0.0/0 es la ruta por defecto).`);
      }
      if (k === 'distance' && !(Number(v) >= 1 && Number(v) <= 255)) return this.fail('value of distance out of range (1..255)', 'La distancia administrativa va de 1 a 255: gana la más baja (la ruta de respaldo suele llevar una más alta, por ejemplo 5).');
      if (k === 'vlan-id' && !(Number(v) >= 1 && Number(v) <= 4094)) return this.fail('value of vlan-id out of range (1..4094)', 'Las VLAN válidas van de 1 a 4094.');
      if ((k === 'dst-port' || k === 'src-port' || k === 'to-ports') && v) {
        for (const part of v.replace(/^!/, '').split(',')) for (const x of part.split('-')) if (!/^\d+$/.test(x) || Number(x) > 65535) return this.fail('value of range out of range (0..65535)', 'Los puertos van de 0 a 65535; se pueden separar con comas (80,443) o poner rangos (1000-2000).');
      }
      if (k === 'action' && ACTIONS[path] && !ACTIONS[path].includes(v)) return this.fail(`syntax error (line 1 column ${acol[k] || 1})`, `«${v}» no es una acción válida en ${path}. Las que hay: ${ACTIONS[path].join(', ')}.`);
      if (k === 'ranges' && path === '/ip pool') {
        for (const r of v.split(',')) { const [a, b] = r.split('-'); if (!okIp(a)) return this.fail('invalid value for argument ranges', `«${a}» no es una IP válida. El rango se escribe 192.168.88.10-192.168.88.254.`); if (b != null && !okIp(b)) return this.fail("value of range must have ip address after '-'", `Después del guion va la última IP del rango, completa y válida (cada número de 0 a 255): por ejemplo 192.168.88.10-192.168.88.254.`); }
      }
    }
    if (cmd === 'add') {
      const isIf = ['/interface bridge', '/interface vlan', '/interface wireguard', '/interface vrrp', '/interface pppoe-client'].includes(path);
      if (isIf && args.name && this.ifaceNames().includes(args.name)) return this.fail(`failure: already have interface with name ${args.name}`, `Ya hay una interfaz llamada «${args.name}»: usá otro nombre o modificá la existente con set.`);
      if (path === '/ip dhcp-client' && args.interface && c.dhcpClients.some((x) => x.iface === args.interface)) return this.fail('failure: dhcp-client on that interface already exists', `Ya hay un cliente DHCP en ${args.interface}. Para cambiarlo: /ip dhcp-client set [find interface=${args.interface}] …`);
      if (path === '/ip pool' && args.name && c.pools.some((x) => x.name === args.name)) return this.fail('failure: pool with such name exists', `Ya existe el pool «${args.name}». Para cambiar sus rangos: /ip pool set ${args.name} ranges=…`);
    }
    return null;
  }
  badHint(path, t, cands, raw) {
    const low = t.toLowerCase();
    if (OTHER[low]) return OTHER[low];
    if (low === 'ip' && raw[1] && /^(route|address|int)/.test(raw[1]) && path) return `Estás dentro de ${path}: escribí «/» para volver a la raíz, o poné la barra adelante (/ip …).`;
    if (cands.length > 1) return `«${t}» es ambiguo en ${path || 'la raíz'}: puede ser ${cands.slice(0, 8).join(', ')}. Escribí más letras.`;
    const kids = [...(KIDS.get(path) || [])].filter((k) => !k.includes(' ')).sort();
    const close = kids.filter((k) => k[0] === low[0]).slice(0, 6);
    const where = path ? `dentro de ${path.replace(/ /g, '/')}` : 'en la raíz';
    return `«${t}» no existe ${where}.${close.length ? ` ¿Quisiste decir ${close.join(', ')}?` : ''} Acá podés usar: ${kids.slice(0, 14).join(', ')}${kids.length > 14 ? '…' : ''}${path ? ', o los comandos add, set, remove, print' : ''}.`;
  }

  run(path, cmd, args, pos, selector) {
    const c = this.c;
    if (OSPF_PATHS.includes(path) && cmd !== 'print') return this.ospf(path, cmd, args, pos);
    if (BGP_PATHS.includes(path) && cmd !== 'print') return this.bgp(path, cmd, args, pos);
    if (cmd === 'print') return this.print(path, args, pos);
    if (path === '/system identity' && cmd === 'set') { c.identity = args.name || c.identity; this.dev.name = c.identity; return ''; }
    if (path === '/ip dns' && cmd === 'set') {
      if (args.servers != null) c.dns.servers = list(args.servers);
      if (args['allow-remote-requests'] != null) c.dns.allowRemote = bool(args['allow-remote-requests']);
      return '';
    }
    if (path === '/ipv6 settings' && cmd === 'set') { if (args.forward != null) c.ipv6Forward = args.forward !== 'no'; if (args['disable-ipv6'] === 'yes') this.warnings.push('/ipv6 settings disable-ipv6=yes no se simula'); return ''; }
    if (path === '/ip service') {
      const names = selector ? (selector.match(/name=(\S+)/)?.[1] || '') : pos.join(',');
      for (const n of list(names)) { if (cmd === 'disable' || (cmd === 'set' && bool(args.disabled))) c.services[n] = false; if (cmd === 'enable' || (cmd === 'set' && args.disabled === 'no')) c.services[n] = true; }
      return '';
    }
    if (path === '/interface ethernet' || path === '/interface') {
      if (cmd === 'set' || cmd === 'enable' || cmd === 'disable' || cmd === 'comment') {
        let names = [];
        if (selector) { const m = selector.match(/(?:default-name|name)=(\S+)/); if (m) names = [m[1]]; }
        else names = pos.length ? list(pos.join(',')) : [];
        if (names.some((n) => !this.ifaceNames().includes(n) && !this.dev.ports.some((x) => x.defaultName === n))) return 'no such item';
        for (let n of names) {
          const p = this.dev.ports.find((x) => x.defaultName === n || x.name === n);
          if (args.name && p && args.name !== p.name) { renamePort(this.topo, this.dev, p.name, args.name); n = args.name; }
          const nm = p ? p.name : n;
          c.ifaces[nm] = c.ifaces[nm] || {};
          if (cmd === 'disable' || (cmd === 'set' && bool(args.disabled))) c.ifaces[nm].disabled = true;
          if (cmd === 'enable' || (cmd === 'set' && args.disabled === 'no')) c.ifaces[nm].disabled = false;
          if (args.comment != null) c.ifaces[nm].comment = args.comment;
          if (args.mtu) c.ifaces[nm].mtu = args.mtu;
        }
        return '';
      }
    }
    const T = TABLES[path];
    if (T) {
      if (!c[T.key] && T.key !== 'dns.static') c[T.key] = [];
      const arr = T.key === 'dns.static' ? c.dns.static : c[T.key];
      if (cmd === 'add') {
        const o = {};
        for (const [k, v] of Object.entries(args)) {
          const m = T.map[k];
          if (!m) { this.warnings.push(`${path} add: parámetro "${k}" no se simula (se guarda igual)`); o[camel(k)] = v; continue; }
          if (Array.isArray(m)) o[m[0]] = m[1](v); else o[m] = v;
        }
        if (path === '/ip address' && o.address && !o.address.includes('/')) o.address += '/32';
        if (path === '/ip firewall filter' || path === '/ip firewall nat') { if (args['place-before'] != null) { arr.splice(Number(args['place-before']), 0, o); this.ensurePorts(o); return ''; } }
        if (path === '/ip route' && !o.dst) o.dst = '0.0.0.0/0';
        if (path === '/interface bridge' && o.pvid == null) o.pvid = 1;
        if (path === '/interface bridge vlan') { o.tagged = o.tagged || []; o.untagged = o.untagged || []; }
        if (path === '/interface pppoe-client' && !o.name) o.name = `pppoe-out${c.pppoe.length + 1}`;
        if (path === '/interface pppoe-server server' && !o.serviceName) o.serviceName = `service${c.pppoeServers.length + 1}`;
        if (path === '/ip dhcp-server' && !o.name) o.name = `dhcp${c.dhcpServers.length + 1}`;
        if (path === '/interface wireguard') { if (!o.name) o.name = `wireguard${c.wg.length + 1}`; if (o.listenPort == null) o.listenPort = 13231; if (!o.privateKey) o.privateKey = wgGenKey(); }
        if (path === '/ipv6 address') { if (o.address && !o.address.includes('/')) o.address += '/64'; if (o.eui64 === 'yes' || o.fromPool) this.warnings.push('/ipv6 address: eui-64 y from-pool no se simulan (usá la dirección completa)'); }
        if (path === '/ipv6 route' && !o.dst) o.dst = '::/0';
        if (path === '/interface vrrp') { if (!o.name) o.name = `vrrp${c.vrrps.length + 1}`; if (o.vrid == null) o.vrid = 1; if (o.priority == null) o.priority = 100; }
        arr.push(o);
        this.ensurePorts(o);
        return '';
      }
      if (cmd === 'remove' || cmd === 'set' || cmd === 'enable' || cmd === 'disable') {
        const idx = this.select(arr, pos, selector);
        if (!idx.length) return 'no such item';
        if (cmd === 'remove') { for (const i of idx.sort((a, b) => b - a)) arr.splice(i, 1); return ''; }
        for (const i of idx) {
          const o = arr[i];
          if (cmd === 'enable') o.disabled = false;
          else if (cmd === 'disable') o.disabled = true;
          else for (const [k, v] of Object.entries(args)) { const m = T.map[k]; if (!m) { o[camel(k)] = v; continue; } if (Array.isArray(m)) o[m[0]] = m[1](v); else o[m] = v; }
        }
        return '';
      }
    }
    if (KNOWN_PATHS.includes(path) || path.startsWith('/user') || path.startsWith('/system') || path.startsWith('/tool') || path.startsWith('/ip firewall')) {
      c.extra.push(`${path} ${cmd} ${Object.entries(args).map(([k, v]) => `${k}=${/\s/.test(v) ? `"${v}"` : v}`).join(' ')} ${pos.join(' ')}`.replace(/\s+/g, ' ').trim());
      this.warnings.push(`${path} ${cmd}: se guarda pero no afecta la simulación`);
      return '';
    }
    return false;
  }
  // /routing ospf instance | area | interface-template  (add / set / remove)
  ospf(path, cmd, args, pos) {
    const c = this.c; const M = c.mtOspf = c.mtOspf || { instances: [], areas: [], templates: [] };
    const key = { '/routing ospf instance': 'instances', '/routing ospf area': 'areas', '/routing ospf interface-template': 'templates' }[path];
    const arr = M[key];
    const KNOWN = { instances: ['name', 'router-id', 'originate-default', 'redistribute', 'disabled', 'comment', 'version', 'vrf', 'routing-table'], areas: ['name', 'area-id', 'instance', 'disabled', 'comment', 'type'], templates: ['area', 'networks', 'interfaces', 'passive', 'cost', 'disabled', 'comment', 'type', 'priority'] }[key];
    const flags = pos.filter((p) => p === 'passive');
    for (const k of Object.keys(args)) if (!KNOWN.includes(k)) this.warnings.push(`${path} ${cmd}: parámetro "${k}" no se simula (se guarda igual)`);
    if (key === 'areas' && args.type && args.type !== 'default') this.warnings.push(`${path}: áreas ${args.type} no se simulan (se toma como área normal)`);
    if (cmd === 'add') arr.push({ ...args, ...(flags.length ? { passive: 'yes' } : {}) });
    else if (cmd === 'set') { const o = arr.find((x) => x.name && (x.name === pos[0] || x.name === args.numbers)) || (pos[0] === 'default' || pos[0] === '0' ? arr[0] : null) || arr[0]; if (!o) { if (key === 'instances') arr.push({ name: 'default', ...args }); else return false; } else Object.assign(o, args, flags.length ? { passive: 'yes' } : {}); }
    else if (cmd === 'remove') { const i = arr.findIndex((x) => x.name === pos[0]); if (i >= 0) arr.splice(i, 1); }
    else return false;
    this.ospfRebuild();
    return '';
  }
  bgp(path, cmd, args, pos) {
    const c = this.c; const M = c.mtBgp = c.mtBgp || { conns: [], templates: [{ name: 'default' }], instances: [] };
    M.instances = M.instances || [];
    if (path === '/routing bgp session') return false;
    const arr = path.endsWith('template') ? M.templates : path.endsWith('instance') ? M.instances : M.conns;
    const KNOWN = ['name', 'as', 'instance', 'vrf', 'remote.address', 'remote.as', 'local.role', 'local.address', 'router-id', 'output.network', 'output.redistribute', 'output.default-originate', 'nexthop-choice', 'templates', 'disabled', 'comment', 'hold-time', 'keepalive-time', 'connect', 'listen', 'routing-table', 'address-families', 'multihop'];
    for (const k of Object.keys(args)) if (!KNOWN.includes(k)) this.warnings.push(`${path} ${cmd}: parámetro "${k}" no se simula (se guarda igual)`);
    if (args.multihop === 'yes') this.warnings.push(`${path}: multihop=yes no se simula (la sesión eBGP tiene que ser entre redes conectadas)`);
    if (cmd === 'add') { if (path.endsWith('connection') && !args.name) args.name = `bgp${M.conns.length + 1}`; if (path.endsWith('instance') && !args.name) args.name = `bgp-instance-${M.instances.length + 1}`; arr.push({ ...args }); }
    else if (cmd === 'set') { const o = arr.find((x) => x.name === pos[0]) || (/^\d+$/.test(pos[0] || '') ? arr[Number(pos[0])] : null) || (pos[0] === 'default' ? arr[0] : null); if (!o) return 'no such item'; Object.assign(o, args); }
    else if (cmd === 'remove') { const i = arr.findIndex((x) => x.name === pos[0]); if (i >= 0) arr.splice(i, 1); }
    else if (cmd === 'enable' || cmd === 'disable') { const o = arr.find((x) => x.name === pos[0]); if (!o) return 'no such item'; o.disabled = cmd === 'disable' ? 'yes' : 'no'; }
    else return false;
    this.bgpRebuild();
    return '';
  }
  bgpRebuild() {
    const c = this.c; const M = c.mtBgp;
    // RouterOS 7.20+: el AS y el router-id viven en /routing bgp instance; antes, en la conexión o en el template
    const tpl = (o) => { const ins = (M.instances || []).find((i) => i.name === o.instance) || {}; return { ...(M.templates.find((t) => t.name === (o.templates || 'default')) || {}), ...(ins.as ? { as: ins.as } : {}), ...(ins['router-id'] ? { 'router-id': ins['router-id'] } : {}), ...o }; };
    const conns = M.conns.map(tpl);
    const as = Number(conns.find((x) => x.as)?.as || M.templates[0]?.as);
    if (!conns.length || !as) { delete c.bgp; return; }
    const list = (v) => String(v || '').split(',').filter(Boolean);
    c.bgp = { as, vendor: 'routeros', routerId: conns.find((x) => /^\d+\.\d+\.\d+\.\d+$/.test(x['router-id'] || ''))?.['router-id'], networks: [], redistribute: [],
      neighbors: conns.filter((x) => x['remote.address']).map((x) => {
        const role = String(x['local.role'] || '').startsWith('ibgp') ? 'ibgp' : 'ebgp';
        return { ip: String(x['remote.address']).split('/')[0], remoteAs: x['remote.as'] != null ? Number(x['remote.as']) : role === 'ibgp' ? as : null, role, name: x.name,
          shutdown: x.disabled === 'yes', defOrig: x['output.default-originate'] && x['output.default-originate'] !== 'never' ? x['output.default-originate'] : false,
          nhSelf: x['nexthop-choice'] === 'force-self', outNetwork: x['output.network'], redistribute: list(x['output.redistribute']).filter((w) => ['connected', 'static', 'ospf', 'rip'].includes(w)) };
      }) };
  }
  ospfRebuild() {
    const c = this.c; const M = c.mtOspf; const inst = M.instances.find((x) => x.disabled !== 'yes');
    if (!inst) { delete c.ospf; return; }
    const area = (name) => M.areas.find((a) => a.name === name)?.['area-id'] ?? (name === 'backbone' ? '0.0.0.0' : name);
    const wildOf = (len) => { const m = len === 0 ? 0 : (0xffffffff << (32 - len)) >>> 0; const w = (~m) >>> 0; return [w >>> 24, (w >>> 16) & 255, (w >>> 8) & 255, w & 255].join('.'); };
    const networks = [];
    for (const t of M.templates.filter((x) => x.disabled !== 'yes')) {
      const common = { area: area(t.area), passive: t.passive === 'yes' || t.passive === 'true', cost: t.cost != null ? Number(t.cost) : undefined };
      for (const n of String(t.networks || '').split(',').filter(Boolean)) { const [ip, len] = n.split('/'); networks.push({ net: ip, wild: wildOf(Number(len ?? 32)), ...common }); }
      for (const i of String(t.interfaces || '').split(',').filter(Boolean)) networks.push({ iface: i, ...common });
    }
    const od = inst['originate-default'];
    c.ospf = { id: 1, routerId: /^\d+\.\d+\.\d+\.\d+$/.test(inst['router-id'] || '') ? inst['router-id'] : undefined, networks, passive: [], passiveDefault: false, version: 2, autoSummary: false,
      defaultOriginate: od === 'always' || od === 'if-installed', defaultAlways: od === 'always', redistribute: String(inst.redistribute || '').split(',').filter((x) => x === 'connected' || x === 'static'), vendor: 'routeros' };
  }
  ensurePorts(o) {
    for (const k of ['iface']) {
      const n = o[k];
      if (n && /^(ether|sfp|combo|qsfp)/.test(n) && !this.dev.ports.some((p) => p.name === n)) this.dev.ports.push({ name: n, defaultName: n });
    }
  }
  select(arr, pos, selector) {
    if (selector) {
      const conds = [...selector.matchAll(/([\w-]+)=("?)([^"\s]*)\2/g)].map((m) => [camel(m[1]), m[3]]);
      const map = { interface: 'iface', 'dst-address': 'dst', 'address-pool': 'pool' };
      return arr.map((o, i) => [o, i]).filter(([o]) => conds.every(([k, v]) => String(o[map[k] || k] ?? o[k] ?? '') === v || (k === 'iface' && o.iface === v) || (k === 'dstAddress' && o.dst === v))).map(([, i]) => i);
    }
    const out = [];
    for (const p of list(pos.join(','))) {
      if (/^\d+$/.test(p)) { if (arr[Number(p)]) out.push(Number(p)); }
      else { const i = arr.findIndex((o) => o.name === p); if (i >= 0) out.push(i); }
    }
    return out;
  }

  // ---------- print ----------
  print(path, args) {
    const c = this.c;
    const sim = this.sim?.();
    const rows = (arr, cols, flags = () => '') => {
      const head = ' #   ' + cols.map(([h, , w]) => h.toUpperCase().padEnd(w)).join(' ');
      const lines = arr.map((o, i) => `${String(i).padStart(2)} ${flags(o).padEnd(2)} ` + cols.map(([, f, w]) => String(f(o) ?? '').padEnd(w)).join(' '));
      return [head, ...lines].join('\n');
    };
    switch (path) {
      case '/ip address': return 'Flags: X - disabled, D - dynamic\n' + rows([...c.addresses.map((a) => ({ ...a, net: parseCidr(a.address)?.netIp })), ...(sim ? sim.routerAddrs(this.dev).filter((a) => a.kind !== 'static').map((a) => ({ address: `${a.ip}/${a.prefix}`, iface: a.iface, net: a.netIp, dyn: true })) : [])], [['address', (o) => o.address, 18], ['network', (o) => o.net, 15], ['interface', (o) => o.iface, 12]], (o) => (o.disabled ? 'X' : o.dyn ? 'D' : ''));
      case '/ip route': {
        if (!sim) return rows(c.routes, [['dst-address', (o) => o.dst, 18], ['gateway', (o) => o.gateway, 16], ['distance', (o) => o.distance ?? 1, 8]]);
        const rs = sim.routes(this.dev);
        return 'Flags: D - dynamic, X - disabled, I - inactive, A - active; C - connect, S - static\n' + rows(rs, [['dst-address', (o) => o.dst, 18], ['gateway', (o) => o.gateway, 16], ['distance', (o) => o.distance, 8], ['comment', (o) => (o.reason ? `(${o.reason})` : o.comment || ''), 30]], (o) => (o.selected ? 'A' : o.active ? '' : 'I') + (o.kind === 'C' ? 'C' : o.kind === 'D' ? 'D' : 'S'));
      }
      case '/interface': case '/interface ethernet': {
        const all = [...this.dev.ports.map((p) => ({ name: p.name, type: 'ether' })), ...c.bridges.map((b) => ({ name: b.name, type: 'bridge' })), ...c.vlans.map((v) => ({ name: v.name, type: 'vlan' })), ...c.pppoe.map((p) => ({ name: p.name, type: 'pppoe-out' })), ...(c.vrrps || []).map((v) => ({ name: v.name, type: 'vrrp' })), ...(c.wg || []).map((v) => ({ name: v.name, type: 'wg' }))];
        return 'Flags: R - RUNNING, X - DISABLED\n' + rows(all, [['name', (o) => o.name, 16], ['type', (o) => o.type, 10], ['comment', (o) => c.ifaces[o.name]?.comment || '', 20]], (o) => (c.ifaces[o.name]?.disabled ? 'X' : sim?.ifaceRunning(this.dev, o.name) ? 'R' : ''));
      }
      case '/interface bridge': return rows(c.bridges, [['name', (o) => o.name, 12], ['vlan-filtering', (o) => (o.vlanFiltering ? 'yes' : 'no'), 14], ['pvid', (o) => o.pvid ?? 1, 5]]);
      case '/interface bridge port': return rows(c.bridgePorts, [['interface', (o) => o.iface, 14], ['bridge', (o) => o.bridge, 10], ['pvid', (o) => o.pvid ?? 1, 5]]);
      case '/interface bridge vlan': return rows(c.bridgeVlans, [['bridge', (o) => o.bridge, 10], ['vlan-ids', (o) => o.vlanIds.join(','), 10], ['tagged', (o) => o.tagged.join(','), 30], ['untagged', (o) => o.untagged.join(','), 20]]);
      case '/interface vlan': return rows(c.vlans, [['name', (o) => o.name, 12], ['vlan-id', (o) => o.vlanId, 7], ['interface', (o) => o.iface, 12]], (o) => (sim?.ifaceRunning(this.dev, o.name) ? 'R' : ''));
      case '/interface list member': return rows(c.listMembers, [['list', (o) => o.list, 10], ['interface', (o) => o.iface, 14]]);
      case '/interface pppoe-client': return rows(c.pppoe, [['name', (o) => o.name, 12], ['interface', (o) => o.iface, 10], ['user', (o) => o.user, 24], ['estado', (o) => (sim?.pppoe.get(`${this.dev.id}|${o.name}`) ? 'connected ' + sim.pppoe.get(`${this.dev.id}|${o.name}`).ip : o.disabled ? 'disabled' : 'connecting…'), 26]], (o) => (o.disabled ? 'X' : ''));
      case '/routing bgp instance': return rows(c.mtBgp?.instances || [], [['name', (o) => o.name, 10], ['as', (o) => o.as, 8], ['router-id', (o) => o['router-id'] || '', 16]]);
      case '/routing bgp connection': return rows(c.mtBgp?.conns || [], [['name', (o) => o.name, 10], ['as', (o) => o.as, 8], ['remote.address', (o) => o['remote.address'], 16], ['remote.as', (o) => o['remote.as'] || '', 10], ['local.role', (o) => o['local.role'] || '', 10]], (o) => (o.disabled === 'yes' ? 'X' : ''));
      case '/routing bgp session': {
        const ss = (sim?.bgp?.sessions || []).filter((x) => x.dev === this.dev.id && x.state === 'Established');
        return 'Flags: E - established\n' + ss.map((x, i) => ` ${i} E name="${(c.bgp?.neighbors || []).find((n) => n.ip === x.ip)?.name || x.ip}-1"\n     remote.address=${x.ip} .as=${x.remoteAs ?? ''}\n     prefix-count=${x.rx}`).join('\n\n');
      }
      case '/ipv6 address': {
        const live = sim ? addrs6(sim, this.dev) : [];
        return 'Flags: X - disabled, I - invalid, D - dynamic; G - global\n' + rows(c.ipv6Addrs || [], [['address', (o) => o.address, 30], ['interface', (o) => o.iface, 12], ['advertise', (o) => (o.advertise === 'no' ? 'no' : 'yes'), 9]], (o) => (o.disabled ? 'X' : live.some((a) => a.iface === o.iface && o.address.toLowerCase().startsWith(a.ip)) ? 'G' : 'I'));
      }
      case '/ipv6 route': {
        if (!sim) return rows(c.routes6 || [], [['dst-address', (o) => o.dst, 24], ['gateway', (o) => o.gateway, 24]]);
        return 'Flags: D - DYNAMIC; A - ACTIVE; c - CONNECT, s - STATIC\n' + rows(routes6(sim, this.dev), [['dst-address', (o) => o.dst, 24], ['gateway', (o) => (o.gw != null ? f6(o.gw) : o.iface), 24], ['distance', (o) => o.distance, 8]], (o) => (o.connected ? 'DAc' : (o.selected ? 'A' : '') + 's'));
      }
      case '/interface wireguard': return 'Flags: X - disabled; R - running\n' + rows(c.wg || [], [['name', (o) => o.name, 12], ['mtu', (o) => o.mtu || 1420, 5], ['listen-port', (o) => o.listenPort, 11], ['public-key', (o) => wgPublic(o.privateKey) || '(clave inválida)', 44]], (o) => (o.disabled ? 'X' : 'R'));
      case '/interface wireguard peers': return 'Flags: X - disabled\n' + rows(c.wgPeers || [], [['interface', (o) => o.iface, 12], ['public-key', (o) => (o.publicKey || '').slice(0, 12) + '…', 14], ['endpoint', (o) => (o.endpoint ? `${o.endpoint}:${o.endpointPort || 13231}` : ''), 22], ['allowed-address', (o) => (o.allowed || []).join(','), 30], ['handshake', (o) => (sim?.wgTun?.has(`${this.dev.id}|${(c.wgPeers || []).indexOf(o)}`) ? 'hace 5s' : 'nunca'), 9]], (o) => (o.disabled ? 'X' : ''));
      case '/interface vrrp': return 'Flags: X - disabled, R - running; M - master, B - backup\n' + rows(c.vrrps || [], [['name', (o) => o.name, 10], ['interface', (o) => o.iface, 12], ['vrid', (o) => o.vrid, 5], ['priority', (o) => o.priority, 9]], (o) => (o.disabled ? 'X' : sim?.ifaceRunning(this.dev, o.name) ? 'RM' : 'B'));
      case '/interface pppoe-server server': return rows(c.pppoeServers || [], [['service-name', (o) => o.serviceName, 14], ['interface', (o) => o.iface, 12], ['default-profile', (o) => o.profile || 'default', 16]], (o) => (o.disabled ? 'X' : ''));
      case '/ppp secret': return rows(c.pppSecrets || [], [['name', (o) => o.name, 20], ['service', (o) => o.service || 'any', 8], ['profile', (o) => o.profile || 'default', 10], ['remote-address', (o) => o.remoteAddress || '', 16]], (o) => (o.disabled ? 'X' : ''));
      case '/ppp profile': return rows([{ name: 'default' }, ...(c.pppProfiles || []).filter((x) => x.name !== 'default')], [['name', (o) => o.name, 14], ['local-address', (o) => o.localAddress || '', 16], ['remote-address', (o) => o.remoteAddress || '', 16]]);
      case '/ppp active': {
        const act = sim ? [...sim.pppoeSrv].filter(([k]) => k.startsWith(this.dev.id + '|')).map(([, t]) => t) : [];
        return 'Flags: R - RADIUS\n' + rows(act, [['name', (o) => o.user, 20], ['service', () => 'pppoe', 8], ['caller-id', (o) => this.topo.devices.find((x) => x.id === o.client)?.name || '', 18], ['address', (o) => o.remote, 16]]);
      }
      case '/ip dhcp-client': return rows(c.dhcpClients, [['interface', (o) => o.iface, 12], ['status', (o) => (sim?.leases.get(`${this.dev.id}|${o.iface}`) ? 'bound' : 'searching…'), 12], ['address', (o) => sim?.leases.get(`${this.dev.id}|${o.iface}`)?.address || '', 18]]);
      case '/ip firewall filter': case '/ip firewall nat': {
        const arr = path.endsWith('nat') ? c.nat : c.filter;
        return 'Flags: X - disabled\n' + arr.map((r, i) => `${String(i).padStart(2)} ${r.disabled ? 'X' : ' '} ${r.comment ? `;;; ${r.comment}\n      ` : ''}${ruleText(r)}`).join('\n');
      }
      case '/ip pool': return rows(c.pools, [['name', (o) => o.name, 12], ['ranges', (o) => o.ranges, 30]]);
      case '/ip dhcp-server': return rows(c.dhcpServers, [['name', (o) => o.name, 10], ['interface', (o) => o.iface, 12], ['address-pool', (o) => o.pool, 12]]);
      case '/ip dhcp-server lease': {
        if (!sim) return '';
        const ls = [];
        for (const d of this.topo.devices) { const l = sim.leases.get(d.id); if (l && l.server === this.dev.name) ls.push({ ip: l.ip, host: d.name }); }
        return rows(ls, [['address', (o) => o.ip, 16], ['host-name', (o) => o.host, 16], ['status', () => 'bound', 6]], () => 'D');
      }
      case '/ip dhcp-server network': return rows(c.dhcpNetworks, [['address', (o) => o.address, 18], ['gateway', (o) => o.gateway, 15], ['dns-server', (o) => o.dns || '', 15]]);
      case '/ip dns': return `servers: ${c.dns.servers.join(',')}\nallow-remote-requests: ${c.dns.allowRemote ? 'yes' : 'no'}`;
      case '/ip dns static': return rows(c.dns.static, [['name', (o) => o.name, 24], ['address', (o) => o.address, 16]]);
      case '/ip firewall address-list': return rows(c.addressLists, [['list', (o) => o.list, 14], ['address', (o) => o.address, 18]]);
      case '/system identity': return `name: ${c.identity}`;
      default: return `RuteáLab: «${path} print» existe en RouterOS, pero RuteáLab todavía no lo simula. Ver «¿Qué tan real es?».`;
    }
  }
  ping(toks) {
    const dst = toks.find((t) => !t.includes('=')) || (toks.find((t) => t.startsWith('address='))?.split('=')[1]);
    const srcA = toks.find((t) => t.startsWith('src-address='))?.split('=')[1];
    if (!dst) return 'expected address';
    const sim = this.sim();
    let srcIface;
    if (srcA) srcIface = sim.routerAddrs(this.dev).find((a) => a.ip === srcA)?.iface;
    const r = sim.test(this.dev.id, dst, { proto: 'icmp', srcIface });
    this.lastRun = r;
    const ip = r.dstIp || dst;
    const lines = ['  SEQ HOST                                     SIZE TTL TIME       STATUS'];
    // el equipo real hace ping hasta Ctrl+C; RuteáLab manda 3 (o los de count=, hasta 10)
    const n = Math.min(10, Math.max(1, Number(toks.find((t) => t.startsWith('count='))?.split('=')[1]) || 3));
    for (let i = 0; i < n; i++) lines.push(`    ${i} ${String(ip).padEnd(40)} ${r.ok ? `56  ${60 - i}  ${(8 + i * 1.3).toFixed(1)}ms` : '            timeout'}`);
    lines.push(`    sent=${n} received=${r.ok ? n : 0} packet-loss=${r.ok ? 0 : 100}%`);
    if (!r.ok) lines.push(this.hints ? `↳ ${r.reason}` : `  # ${r.reason}`);
    return lines.join('\n');
  }
  trace(toks) {
    const dst = toks.find((t) => !t.includes('='));
    const t = this.sim().traceroute(this.dev.id, dst);
    this.lastRun = t.run;
    const lines = [' # ADDRESS          LOSS SENT    LAST'];
    t.hops.filter((h) => h.name !== this.dev.name).forEach((h, i) => lines.push(`${String(i + 1).padStart(2)} ${String(h.ip).padEnd(16)} 0%      3   ${(2 + i * 4).toFixed(1)}ms`));
    if (!t.run.ok) lines.push(`${String(t.hops.length).padStart(2)}                  100%    3 timeout   # ${t.run.reason}`);
    return lines.join('\n');
  }
  exportText() { return this.exporter ? this.exporter(this.dev) : ''; }
}

export function ruleText(r) {
  const keys = ['chain', 'action', 'connectionState', 'connectionNatState', 'protocol', 'srcAddress', 'dstAddress', 'srcAddressList', 'dstAddressList', 'inInterface', 'outInterface', 'inInterfaceList', 'outInterfaceList', 'srcPort', 'dstPort', 'toAddresses', 'toPorts', 'jumpTarget'];
  return keys.filter((k) => r[k] != null && r[k] !== '').map((k) => `${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}=${r[k]}`).join(' ');
}
export function looksLikeRouterOS(text) { return /^\s*\/(ip|interface|system|routing|tool|user)\b/m.test(text) || /^#.*by RouterOS/m.test(text); }
