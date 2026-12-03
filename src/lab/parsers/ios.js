// Intérprete estilo Cisco IOS (también entiende la sintaxis "general/pvid" de los TP-Link JetStream).
import { parseCidr, prefixFromMask, maskFromPrefix, ip2n, n2ip, parseVlanList, isIp } from '../engine/ip.js';
import { c6, isIp6, f6, p6, routes6, addrs6 } from '../engine/ip6.js';
import { isL3Switch } from '../catalog.js';
import { iosUnsimulated } from '../fidelity.js';
import { arpMiss } from '../engine/arp.js';
import { devMac } from '../engine/proto.js';

// Normaliza nombres de interfaz a los puertos del equipo
export function normIf(dev, raw) {
  let s = raw.replace(/\s+/g, '');
  const m = s.match(/^([a-zA-Z-]+)([\d/.:]+)$/);
  if (!m) return s;
  let [, t, num] = m;
  t = t.toLowerCase();
  const map = [['fastethernet', 'Fa'], ['fa', 'Fa'], ['f', 'Fa'], ['gigabitethernet', 'Gi'], ['gi', 'Gi'], ['g', 'Gi'], ['tengigabitethernet', 'Te'], ['te', 'Te'], ['ethernet', 'Eth'], ['eth', 'Eth'], ['vlan', 'Vlan'], ['port-channel', 'Po'], ['po', 'Po'], ['ten-gigabitethernet', 'Te']];
  let pre = null;
  for (const [k, v] of map) if (t === k || (k.length > 2 && k.startsWith(t) && t.length >= 2)) { pre = v; break; }
  if (!pre) pre = t;
  const name = pre + num;
  const hit = dev.ports.find((p) => p.name.toLowerCase() === name.toLowerCase());
  return hit ? hit.name : name;
}
function expandRange(dev, spec) {
  // "fa0/2 - 13" | "fa0/2-13, fa0/15" | "gi1/0/4-18"
  const out = [];
  for (const part of spec.split(',').map((x) => x.trim()).filter(Boolean)) {
    const m = part.replace(/\s+/g, '').match(/^([a-zA-Z-]+)([\d/]*?)(\d+)-(\d+)$/);
    if (m) { for (let i = Number(m[3]); i <= Number(m[4]); i++) out.push(normIf(dev, `${m[1]}${m[2]}${i}`)); }
    else out.push(normIf(dev, part));
  }
  return out;
}
const isRouter = (d) => d.type === 'router';
const l3sw = (d) => isL3Switch(d);
const isL3 = (d) => isRouter(d) || l3sw(d);
// Un switch multicapa guarda lo de capa 3 en las mismas claves que un router
function l3init(c) {
  c.routes = c.routes || []; c.acls = c.acls || {}; c.aclBind = c.aclBind || [];
  c.pools = c.pools || []; c.dhcpServers = c.dhcpServers || []; c.dhcpNetworks = c.dhcpNetworks || [];
}
// Direcciones de capa 3 de un equipo, con el nombre de interfaz que usa el motor
function l3Addrs(d) {
  const c = d.cfg;
  if (isRouter(d)) return c.addresses;
  const out = [];
  for (const s of c.svis || []) if (s.address) out.push({ address: s.address, iface: `vlan${s.vlan}` });
  for (const [n, p] of Object.entries(c.ports || {})) if (p.routed && p.address) out.push({ address: p.address, iface: n });
  return out;
}
// IOS no acepta la dirección de red ni la de broadcast como IP de una interfaz
function badMask(ip, mask) {
  const p = prefixFromMask(mask); if (p >= 31) return '';
  const c = parseCidr(`${ip}/${p}`);
  return c && (c.ip === c.netIp || (c.n >>> 0) === c.bcast) ? `Bad mask /${p} for address ${ip}` : '';
}
// Nombre largo de interfaz como lo muestra IOS en tablas de ruteo y vecinos
export function longIf(n) {
  const m = /^(Gi|Fa|Se|Te|Eth|Po|vlan|Vlan)(.*)$/.exec(String(n || ''));
  if (!m) return n;
  return ({ Gi: 'GigabitEthernet', Fa: 'FastEthernet', Se: 'Serial', Te: 'TenGigabitEthernet', Eth: 'Ethernet', Po: 'Port-channel', vlan: 'Vlan', Vlan: 'Vlan' })[m[1]] + m[2];
}
// bandwidth, delay y timers de OSPF de una interfaz: null = no es de estos; false = mal escrito
function ifTuning(o, k, w, neg) {
  const num = (i) => Number(w[i]);
  if (k('bandwidth')) { if (!neg && !(num(1) >= 1)) return false; o.bandwidth = neg ? undefined : num(1); return true; }
  if (k('delay')) { if (!neg && !(num(1) >= 1)) return false; o.delay = neg ? undefined : num(1); return true; }
  if (k('ip', 'ospf', 'hello-interval')) { if (!neg && !(num(3) >= 1 && num(3) <= 65535)) return false; o.ospfHello = neg ? undefined : num(3); return true; }
  if (k('ip', 'ospf', 'dead-interval')) { if (!neg && !(num(3) >= 1 && num(3) <= 65535)) return false; o.ospfDead = neg ? undefined : num(3); return true; }
  return null;
}
const ifKey = (n) => (/^Vlan\d+$/.test(n) ? n.toLowerCase() : n);

export class IOS {
  constructor(topo, dev, { sim } = {}) { this.topo = topo; this.dev = dev; this.sim = sim; this.mode = 'exec'; this.priv = false; this.ifs = []; this.ctx = null; this.warnings = []; this.applied = 0; }
  get c() { return this.dev.cfg; }
  host() { return isRouter(this.dev) ? (this.c.identity || this.dev.name) : (this.c.hostname || this.dev.name); }
  prompt() {
    const h = this.host();
    if (this.mode === 'exec') return `${h}${this.priv ? '#' : '>'}`;
    return `${h}(${{ config: 'config', if: this.ifs.length > 1 ? 'config-if-range' : (this.ifs[0]?.includes('.') ? 'config-subif' : 'config-if'), vlan: 'config-vlan', dhcp: 'dhcp-config', acl: 'config-ext-nacl', line: 'config-line', rtr: 'config-router', bgp: 'config-router' }[this.mode]})#`;
  }
  importText(text) {
    this.mode = 'config'; this.priv = true;
    for (let raw of String(text).replace(/\r/g, '').split('\n')) {
      const l = raw.replace(/\s+$/, '');
      if (!l.trim() || l.trim().startsWith('!') || /^(Building configuration|Current configuration|version |end$)/.test(l.trim())) continue;
      // indentación = sub-modo; línea sin indentar = global
      if (!/^\s/.test(l) && this.mode !== 'config' && !/^(exit)/.test(l)) { this.mode = 'config'; this.ifs = []; }
      try { const out = this.exec(l.trim(), { importing: true }); if (out && /% Invalid|% Incomplete/.test(out)) this.warnings.push(`${l.trim()} → no reconocido`); else if (out && out.startsWith('% RuteáLab:')) this.warnings.push(`${l.trim()} → existe en IOS pero RuteáLab no lo simula (no se aplicó)`);
        // cualquier otro error del equipo en una línea que no cambió nada: la línea no entró
        else if (out && /^\s*(%|Bad mask)/.test(out)) this.warnings.push(`${l.trim()} → no se aplicó: ${out.split('\n').find((x) => x.trim() && !x.startsWith('↳')).trim()}`); } catch (e) { this.warnings.push(`${l.trim()} → ${e.message}`); }
    }
    this.mode = 'exec';
    return { applied: this.applied, warnings: this.warnings };
  }

  // En la consola (this.hints) cada error lleva abajo una explicación de RuteáLab que empieza con «↳».
  exec(line, opts = {}) {
    const mode = this.mode, priv = this.priv;
    const out = this.execRaw(line, opts);
    return this.hints && typeof out === 'string' ? withHint(out, iosHint(line, out, mode, priv)) : out;
  }
  execRaw(line, { importing = false } = {}) {
    line = line.trim();
    if (!line) return '';
    let w = line.split(/\s+/);
    const lw = w.map((x) => x.toLowerCase());
    const is = (...p) => p.every((x, i) => lw[i] && (lw[i] === x || (x.length > 2 && x.startsWith(lw[i]) && lw[i].length >= 2)));
    if ((is('end') && !(this.mode === 'exec' && lw[0] === 'en')) || line === '\x1a') { this.mode = 'exec'; this.ifs = []; return ''; }
    if (is('exit')) { if (this.mode === 'config') { this.mode = 'exec'; } else if (this.mode === 'exec') { return 'Connection closed.'; } else { this.mode = 'config'; this.ifs = []; } return ''; }
    if (is('do') && this.mode !== 'exec') { const m = this.mode; this.mode = 'exec'; const o = this.exec(line.replace(/^do\s+/i, '')); this.mode = m; return o; }

    if (this.mode === 'exec') return this.execMode(line, w, lw, is);
    if (this.c.unmanaged) return '% Este switch no es administrable: no acepta configuración.';
    this.applied++;
    const neg = lw[0] === 'no';
    if (neg) { w = w.slice(1); lw.shift(); }
    if (this.mode === 'if' && this.po != null && !['exit', 'end'].includes(lw[0])) { const L = this.c.poLines[this.po]; const key = (neg ? 'no ' : '') + w.join(' '); if (!L.includes(key)) L.push(key); }
    const r = this.mode === 'config' ? this.global(w, lw, neg, is2(lw)) : this.mode === 'if' ? this.iface(w, lw, neg, is2(lw)) : this.mode === 'vlan' ? this.vlanMode(w, lw, neg) : this.mode === 'dhcp' ? this.dhcpMode(w, lw, neg) : this.mode === 'acl' ? this.aclMode(w, lw, neg) : this.mode === 'rtr' ? this.rtrMode(w, lw, neg) : this.mode === 'bgp' ? this.bgpMode(w, lw, neg) : '';
    // IOS: un comando global escrito dentro de una interfaz (u otro submodo) se acepta y vuelve a (config)#
    if (r === false && this.mode !== 'config' && !iosUnsimulated(this.mode, lw)) {
      const before = this.mode; const g = this.global(w, lw, neg, is2(lw));
      if (g !== false) { if (this.mode === before) { this.mode = 'config'; this.ifs = []; } return g || ''; }
    }
    if (r === false) { this.applied--; return iosUnsimulated(this.mode, lw) || (importing ? '% Invalid input' : `% Invalid input detected at '^' marker.`); }
    return r || '';
  }

  execMode(line, w, lw, is) {
    if (is('enable') || is('en')) { this.priv = true; return ''; }
    if (is('disable')) { this.priv = false; return ''; }
    if ((is('configure', 'terminal') || is('conf', 't') || is('configure')) && this.c.unmanaged) return '% Este switch no es administrable (no tiene CLI de configuración).';
    if (is('configure', 'terminal') || is('conf', 't') || is('configure')) { if (!this.priv) return `% Invalid input detected at '^' marker.`; this.mode = 'config'; return 'Enter configuration commands, one per line.  End with CNTL/Z.'; }
    if (is('write') || is('copy', 'running-config') || is('wr')) return 'Building configuration...\n[OK]';
    if (is('ping')) return this.ping(lw[1] === 'ipv6' ? w[2] : w[1]);
    if (is('traceroute') || is('tracert')) return this.trace(w[1]);
    if (is('show') || is('sh')) return this.show(lw.slice(1).join(' '));
    const un = iosUnsimulated('exec', lw); if (un) return un;
    // Como en IOS real (y en Packet Tracer): una palabra suelta que no es comando se intenta como nombre de equipo (telnet)
    if (w.length === 1 && /^[a-z0-9._-]+$/i.test(w[0]) && !this.c.noDomainLookup) return `Translating "${w[0]}"...domain server (255.255.255.255)\n% Unknown command or computer name, or unable to find computer address`;
    return `% Invalid input detected at '^' marker.`;
  }

  // ---------- configuración global ----------
  global(w, lw, neg) {
    const c = this.c; const d = this.dev;
    const k = (...p) => p.every((x, i) => lw[i] && (lw[i] === x || (x.startsWith(lw[i]) && lw[i].length >= 2)));
    if (k('hostname')) { if (isRouter(d)) c.identity = w[1]; else c.hostname = w[1]; d.name = w[1]; return ''; }
    if (k('vlan') && /^[\d,-]+$/.test(w[1] || '')) {
      const ids = [...parseVlanList(w[1])];
      for (const id of ids) { if (neg) { if (c.vlans) c.vlans = c.vlans.filter((v) => v.id !== id); continue; } if (c.vlans && !c.vlans.some((v) => v.id === id)) c.vlans.push({ id, name: `VLAN${String(id).padStart(4, '0')}` }); }
      if (!neg) { this.mode = 'vlan'; this.ctx = ids; }
      return '';
    }
    if (k('interface', 'range')) { this.po = null; this.ifs = expandRange(d, w.slice(2).join(' ')); this.mode = 'if'; this.ensureIf(); return ''; }
    if (k('interface')) {
      const name = normIf(d, w.slice(1).join(''));
      // interface Port-channel N (switch): lo que se configura acá se aplica a todos los miembros, como en IOS
      if (/^Po\d+$/.test(name) && !isRouter(d)) {
        const g = Number(name.slice(2)); c.poLines = c.poLines || {}; c.poLines[g] = c.poLines[g] || [];
        this.po = g; this.ifs = Object.entries(c.ports).filter(([, pc]) => pc.channel?.group === g).map(([pn]) => pn); this.mode = 'if'; return '';
      }
      this.po = null; this.ifs = [name]; this.mode = 'if'; this.ensureIf();
      return '';
    }
    if (k('ip', 'default-gateway')) { c.defaultGateway = neg ? '' : w[2]; return ''; }
    if (k('ip', 'route')) {
      if (!isRouter(d) && !l3sw(d)) { if (w[2] === '0.0.0.0' && w[3] === '0.0.0.0') { c.defaultGateway = neg ? '' : w[4]; return ''; } return ''; }
      if (!isIp(w[2] || '') || !isIp(w[3] || '') || !w[4]) return false;
      l3init(c);
      const dst = `${w[2]}/${prefixFromMask(w[3])}`;
      if (neg) { c.routes = c.routes.filter((r) => !(r.dst === dst && r.gateway === normGw(d, w[4]))); return ''; }
      c.routes.push({ dst, gateway: normGw(d, w[4]), distance: w[5] && /^\d+$/.test(w[5]) ? Number(w[5]) : 1 });
      return '';
    }
    if (k('ip', 'dhcp', 'pool')) { if (!isL3(d)) return ''; l3init(c); const name = w[3]; let p = c.pools.find((x) => x.name === name); if (!p) { p = { name, ranges: '' }; c.pools.push(p); c.dhcpServers.push({ name, iface: '', pool: name }); } this.mode = 'dhcp'; this.ctx = name; return ''; }
    if (k('ip', 'dhcp', 'excluded-address')) { if (!isL3(d)) return ''; l3init(c); c.dhcpExcluded = c.dhcpExcluded || []; c.dhcpExcluded.push([w[3], w[4] || w[3]]); this.rebuildPools(); return ''; }
    if (k('ip', 'name-server')) { if (isRouter(d)) c.dns.servers = neg ? [] : w.slice(2); return ''; }
    if (k('ip', 'dns', 'server')) { if (isRouter(d)) c.dns.allowRemote = !neg; return ''; }
    if (k('ip', 'host')) { if (isRouter(d)) c.dns.static.push({ name: w[2], address: w[3] }); return ''; }
    if (k('ip', 'access-list', 'extended') || k('ip', 'access-list', 'standard')) { if (!isL3(d)) return ''; l3init(c); const n = w[3]; if (neg) { delete c.acls[n]; return ''; } c.acls[n] = c.acls[n] || []; this.mode = 'acl'; this.ctx = { name: n, std: lw[2].startsWith('st') }; return ''; }
    if (k('access-list')) { if (!isL3(d)) return ''; l3init(c); const n = w[1]; if (neg) { delete c.acls[n]; return ''; } const e = parseAce(w.slice(2), Number(n) < 100 || (Number(n) >= 1300 && Number(n) < 2000)); if (e === 'remark') return ''; if (e?.unsim) return `% RuteáLab: «${e.unsim}» en una ACL existe en IOS, pero RuteáLab todavía no lo simula (no se aplicó).`; if (!e) return false; c.acls[n] = c.acls[n] || []; addAce(c.acls[n], e); return ''; }
    if (k('ip', 'nat', 'pool')) return `% RuteáLab: «ip nat pool» existe en IOS, pero RuteáLab todavía no simula NAT con pool (no se aplicó). Usá «interface … overload» o NAT estático.`;
    if (k('ip', 'nat', 'inside', 'source')) {
      if (!isRouter(d)) return false;
      if (lw[4] === 'list') {
        if (lw[6] !== 'interface') return `% RuteáLab: «ip nat inside source list … pool» existe en IOS, pero RuteáLab todavía no lo simula (no se aplicó).`;
        const out = normIf(d, w[7] || '');
        c.nat = c.nat.filter((r) => !(r.chain === 'srcnat' && r.ciscoList === w[5]));
        // PAT: solo lo que entra por una interfaz «ip nat inside», sale por «outside» y permite la ACL (ver sim.ruleMatch)
        if (!neg) c.nat.push({ chain: 'srcnat', action: 'masquerade', outInterface: out, ciscoList: w[5], ciscoSide: 'in2out', comment: `ip nat inside source list ${w[5]} interface ${out} overload` });
        return '';
      }
      if (lw[4] === 'static') {
        // ip nat inside source static LOCAL GLOBAL  |  static tcp|udp LOCAL lp GLOBAL gp  |  static tcp LOCAL lp interface Gi0/1 gp
        const proto = ['tcp', 'udp'].includes(lw[5]) ? lw[5] : null;
        const off = proto ? 6 : 5;
        const local = w[off], lport = proto ? w[off + 1] : null;
        const gIdx = proto ? off + 2 : off + 1;
        let inIf = null, gip = null, gport = null;
        if (lw[gIdx] === 'interface') { inIf = normIf(d, w[gIdx + 1]); gport = w[gIdx + 2]; } else { gip = w[gIdx]; gport = proto ? w[gIdx + 1] : null; }
        if (!isIp(local) || (gip !== null && !isIp(gip))) return false;
        const comment = w.join(' ');
        c.nat = c.nat.filter((r) => r.comment !== comment);
        if (neg) return '';
        // de afuera hacia adentro: lo que llega por una interfaz outside a la IP global va a la local
        c.nat.push({ chain: 'dstnat', action: 'dst-nat', protocol: proto || undefined, dstAddress: gip || undefined, dstPort: gport || undefined, inInterface: inIf || undefined, ciscoSide: 'out2in', toAddresses: local, toPorts: lport || undefined, comment });
        // de adentro hacia afuera (estático 1 a 1): la local sale siempre con la global, antes que el PAT
        if (!proto && gip) { const i = c.nat.findIndex((r) => r.chain === 'srcnat'); c.nat.splice(i < 0 ? c.nat.length : i, 0, { chain: 'srcnat', action: 'src-nat', srcAddress: local, ciscoSide: 'in2out', toAddresses: gip, comment }); }
        return '';
      }
      return false;
    }
    if (k('ip', 'routing') && !isRouter(d)) { if (!l3sw(d)) return false; c.ipRouting = !neg; if (!neg) l3init(c); return ''; }
    if (lw[0] === 'ipv6' && lw[1] === 'unicast-routing') { if (!isL3(d)) return false; c.ipv6Routing = !neg; return ''; }
    if (lw[0] === 'ipv6' && lw[1] === 'route') {
      if (!isL3(d)) return false;
      const dst = c6(w[2] || ''); if (!dst) return '% Invalid input detected at \'^\' marker.';
      let gw = w[3]; let dist = w[4];
      if (gw && !isIp6(gw)) { const nh = w[4] && isIp6(w[4]) ? w[4] : null; if (nh) { if (/^fe80/i.test(nh)) return false; gw = nh; dist = w[5]; } else gw = normIf(d, gw); }
      else if (gw && /^fe80/i.test(gw)) return false;
      c.routes6 = (c.routes6 || []).filter((r) => !(r.dst === dst.cidr && (!neg || !gw || r.gateway === gw)));
      if (!neg) c.routes6.push({ dst: dst.cidr, gateway: gw, distance: dist ? Number(dist) : 1 });
      return '';
    }
    if (k('router', 'bgp')) {
      if (!isL3(d)) return false;
      if (neg) { delete c.bgp; return ''; }
      if (!/^\d+$/.test(w[2] || '')) return false;
      if (c.bgp && c.bgp.as !== Number(w[2])) return `BGP is already running; AS is ${c.bgp.as}`;
      c.bgp = c.bgp || { as: Number(w[2]), neighbors: [], networks: [], redistribute: [], vendor: 'ios' };
      this.mode = 'bgp'; return '';
    }
    if (k('router', 'ospf') || k('router', 'rip') || k('router', 'eigrp')) {
      if (!isL3(d)) return false;
      const proto = lw[1].startsWith('o') ? 'ospf' : lw[1].startsWith('r') ? 'rip' : 'eigrp';
      if (neg) { delete c[proto]; return ''; }
      if (proto !== 'rip' && !/^\d+$/.test(w[2] || '')) return false;
      c[proto] = c[proto] || { id: proto === 'rip' ? null : Number(w[2]), networks: [], passive: [], passiveDefault: false, defaultOriginate: false, version: 1, autoSummary: proto !== 'ospf' };
      this.mode = 'rtr'; this.ctx = proto; return '';
    }
    if (k('spanning-tree', 'vlan')) {
      if (isRouter(d)) return false;
      c.stp = c.stp || { prio: {}, off: [] };
      const ids = [...parseVlanList(w[2])];
      const prio = lw[3] === 'priority' ? Number(w[4]) : lw[3] === 'root' ? (lw[4] === 'secondary' ? 28672 : 24576) : null;
      for (const id of ids) {
        if (lw.length === 3) { c.stp.off = c.stp.off.filter((x) => x !== id); if (neg) c.stp.off.push(id); continue; }
        if (prio == null) continue;
        if (prio % 4096) return '% Bridge Priority must be in increments of 4096.\n% Allowed values are:\n  0     4096  8192  12288 16384 20480 24576 28672\n  32768 36864 40960 45056 49152 53248 57344 61440';
        if (neg) delete c.stp.prio[id]; else c.stp.prio[id] = prio;
      }
      return '';
    }
    if (k('spanning-tree', 'mode')) { if (isRouter(d)) return false; c.stp = c.stp || { prio: {}, off: [] }; c.stp.mode = neg ? 'pvst' : lw[2]; return ''; }
    // Comandos reales que cambian el comportamiento y RuteáLab no simula: se avisa en vez de aceptarlos callados.
    // (vtp transparent/off sí: es lo mismo que hace RuteáLab, que no propaga VLANs entre switches)
    if (k('vtp') && !(k('vtp', 'mode') && /^(transparent|off)$/.test(lw[2] || ''))) return false;
    if (k('mac', 'address-table') || k('errdisable') || k('aaa')) return false;
    if (k('spanning-tree', 'portfast')) {
      if (isRouter(d)) return false;
      if (lw[2] === 'default') { c.stp = c.stp || { prio: {}, off: [] }; c.stp.portfastDefault = !neg; return ''; }
      return false; // portfast bpduguard/bpdufilter default
    }
    if (k('spanning-tree', 'bpduguard') || k('spanning-tree', 'bpdufilter') || k('spanning-tree', 'loopguard') || k('spanning-tree', 'uplinkfast') || k('spanning-tree', 'backbonefast') || k('spanning-tree', 'etherchannel')) return false;
    // Gestión (logging, ntp, snmp, banner, usuarios…): se guardan en la running-config y, como en el equipo real, no cambian el tráfico.
    if (k('ip', 'routing') || k('ip', 'cef') || k('ip', 'domain-lookup') || k('ip', 'domain-name') || k('ip', 'ssh') || k('ip', 'http') || k('spanning-tree') || k('service') || k('enable') || k('username') || k('banner') || k('logging') || k('ntp') || k('snmp-server') || k('clock') || k('boot') || k('aaa') || k('crypto') || k('lldp') || k('cdp') || k('vtp') || k('no') || k('system') || k('archive') || k('license') || k('redundancy') || k('control-plane') || k('ip', 'classless') || k('ip', 'subnet-zero')) {
      c.extra = c.extra || []; c.extra.push((neg ? 'no ' : '') + w.join(' '));
      if (k('ip', 'ssh') && isRouter(d)) c.services.ssh = true;
      if (k('ip', 'domain-lookup')) c.noDomainLookup = neg;
      return '';
    }
    if (k('line')) { this.mode = 'line'; return ''; }
    return false;
  }
  // router bgp N: neighbor … remote-as / shutdown / default-originate / next-hop-self, network … mask, redistribute
  bgpMode(w, lw, neg) {
    const B = this.c.bgp; if (!B) return false;
    const pre = (x, full) => full.startsWith(x) && x.length >= 2;
    if (pre(lw[0], 'neighbor')) {
      const ip = w[1]; if (!isIp(ip || '')) return false;
      let n = B.neighbors.find((x) => x.ip === ip);
      const sub = lw[2] || '';
      if (pre(sub, 'remote-as')) { if (neg) { B.neighbors = B.neighbors.filter((x) => x !== n); return ''; } if (!/^\d+$/.test(w[3] || '')) return false; if (!n) B.neighbors.push(n = { ip }); n.remoteAs = Number(w[3]); return ''; }
      if (!n) return '% Specify remote-as or peer-group commands first';
      if (pre(sub, 'shutdown')) { n.shutdown = !neg; return ''; }
      if (pre(sub, 'default-originate')) { n.defOrig = !neg; return ''; }
      if (pre(sub, 'next-hop-self')) { n.nhSelf = !neg; return ''; }
      if (pre(sub, 'description') || pre(sub, 'activate') || pre(sub, 'soft-reconfiguration')) return '';
      return false; // ebgp-multihop, update-source, route-map, password, timers…: cambian el comportamiento y no se simulan
    }
    if (pre(lw[0], 'network')) {
      if (!isIp(w[1] || '')) return false;
      let len; if (lw[2] === 'mask') { if (!isIp(w[3] || '')) return false; len = prefixFromMask(w[3]); } else { const a = Number(w[1].split('.')[0]); len = a < 128 ? 8 : a < 192 ? 16 : 24; }
      const dst = `${w[1]}/${len}`; B.networks = B.networks.filter((x) => x !== dst); if (!neg) B.networks.push(dst); return '';
    }
    if (pre(lw[0], 'redistribute')) { const what = ['connected', 'static', 'ospf', 'rip'].find((x) => pre(lw[1] || '', x)); if (!what) return false; B.redistribute = B.redistribute.filter((x) => x !== what); if (!neg) B.redistribute.push(what); return ''; }
    if (lw[0] === 'bgp' && pre(lw[1] || '', 'router-id')) { if (!isIp(w[2] || '')) return false; B.routerId = neg ? undefined : w[2]; return ''; }
    if (lw[0] === 'bgp' && pre(lw[1] || '', 'log-neighbor-changes')) return '';
    if (pre(lw[0], 'synchronization') || pre(lw[0], 'auto-summary')) return neg ? '' : false;
    if (pre(lw[0], 'address-family') || pre(lw[0], 'exit-address-family')) return '';
    return false;
  }
  rtrMode(w, lw, neg) {
    const r = this.c[this.ctx]; if (!r) return false;
    const proto = this.ctx;
    // abreviaturas como en IOS: «net», «pass», «ver», «no auto», «default-info»
    const full = ['network', 'passive-interface', 'version', 'auto-summary', 'default-information', 'router-id', 'redistribute', 'log-adjacency-changes', 'eigrp', 'area', 'maximum-paths', 'timers', 'distance', 'auto-cost', 'variance'];
    const only = { 'auto-cost': 'ospf', area: 'ospf', 'log-adjacency-changes': 'ospf', eigrp: 'eigrp', variance: 'eigrp', version: 'rip', 'auto-summary': '!ospf' };
    const hit = full.filter((f) => f.startsWith(lw[0]) && (!only[f] || (only[f].startsWith('!') ? only[f].slice(1) !== proto : only[f] === proto)));
    if (hit.length === 1 && lw[0].length >= 2) lw[0] = hit[0];
    if (lw[0] === 'network') {
      if (!isIp(w[1] || '')) return false;
      let wild = null, area = null;
      if (proto === 'ospf') { if (!isIp(w[2] || '') || !lw[3] || !'area'.startsWith(lw[3]) || w[4] == null) return false; wild = w[2]; area = w[4]; }
      else if (proto === 'eigrp' && isIp(w[2] || '')) wild = w[2];
      r.networks = r.networks.filter((n) => !(n.net === w[1] && n.wild === wild));
      if (!neg) r.networks.push({ net: w[1], wild, area });
      return '';
    }
    if (lw[0].startsWith('passive')) {
      if (lw[1] === 'default') { r.passiveDefault = !neg; if (!neg) r.active = []; return ''; }
      const n = ifKey(normIf(this.dev, w.slice(1).join('')));
      if (r.passiveDefault) { r.active = (r.active || []).filter((x) => x !== n); if (neg) r.active.push(n); return ''; }
      r.passive = r.passive.filter((x) => x !== n); if (!neg) r.passive.push(n); return '';
    }
    if (lw[0] === 'version' && proto === 'rip') { r.version = Number(w[1]) === 2 && !neg ? 2 : 1; return ''; }
    if (lw[0].startsWith('auto-s')) { r.autoSummary = !neg; return ''; }
    if (lw[0].startsWith('default-i')) { r.defaultOriginate = !neg; r.defaultAlways = !neg && lw.includes('always'); return ''; }
    if (lw[0] === 'router-id' || lw[0] === 'eigrp') { if (proto === 'ospf' || lw[1] === 'router-id') r.routerId = neg ? null : w[w.length - 1]; return ''; }
    if (lw[0].startsWith('redistribute')) { r.redistribute = r.redistribute || []; r.redistribute = r.redistribute.filter((x) => x !== lw[1]); if (!neg) r.redistribute.push(lw[1]); return ''; }
    if (lw[0] === 'maximum-paths') { const v = Number(w[1]); if (!neg && !(v >= 1 && v <= 16)) return false; r.maxPaths = neg ? undefined : v; return ''; }
    if (lw[0] === 'auto-cost' && proto === 'ospf') { if (neg) { r.refBw = undefined; return ''; } if (!'reference-bandwidth'.startsWith(lw[1] || '#') || !(Number(w[2]) >= 1)) return false; r.refBw = Number(w[2]); return ''; }
    if (lw[0] === 'distance' && /^\d+$/.test(w[1] || '') && w.length === 2) { r.distance = neg ? undefined : Number(w[1]); return ''; }
    // no cambian el estado convergido que muestra RuteáLab (solo el tiempo que tarda en llegar)
    if (lw[0].startsWith('log-adj') || lw[0].startsWith('timers')) return '';
    return false;
  }
  ensureIf() {
    const d = this.dev; const c = this.c;
    for (const n of this.ifs) {
      if (isRouter(d)) {
        if (n.includes('.')) { const [parent, sub] = n.split('.'); if (!c.vlans.some((v) => v.name === n)) c.vlans.push({ name: n, vlanId: Number(sub), iface: parent, pending: true }); }
        else if (!d.ports.some((p) => p.name === n) && !/^(Vlan|Loopback|Tunnel)/i.test(n)) d.ports.push({ name: n, defaultName: n });
        c.ifaces[n] = c.ifaces[n] || {};
      } else {
        if (/^Vlan\d+/.test(n)) { const id = Number(n.slice(4)); if (!c.svis.some((s) => s.vlan === id)) c.svis.push({ vlan: id, address: '', shutdown: false }); }
        else { if (!d.ports.some((p) => p.name === n)) d.ports.push({ name: n, defaultName: n }); c.ports[n] = c.ports[n] || { mode: 'access', access: 1 }; }
      }
    }
  }
  // standby [grupo] ip|priority|preempt|version  ·  vrrp grupo ip|priority|preempt
  fhrp(n, proto, w, lw, neg) {
    const c = this.c; c.fhrp = c.fhrp || [];
    if (proto === 'hsrp' && lw[1] === 'version') return '';
    let i = 1; let group = 0;
    if (/^\d+$/.test(lw[1] || '')) { group = Number(lw[1]); i = 2; } else if (proto === 'vrrp') return false;
    const sub = lw[i];
    let g = c.fhrp.find((x) => x.iface === n && x.proto === proto && x.group === group);
    if (!g) { if (neg) return ''; g = { proto, iface: n, group, priority: 100, preempt: proto === 'vrrp' }; c.fhrp.push(g); }
    if (sub === 'ip') { if (neg) { c.fhrp = c.fhrp.filter((x) => x !== g); return ''; } if (!isIp(w[i + 1] || '')) return false; g.vip = w[i + 1]; return ''; }
    if (sub === 'priority') { g.priority = neg ? 100 : Number(w[i + 1]); return Number.isFinite(g.priority) ? '' : false; }
    if (sub === 'preempt') { g.preempt = !neg; return ''; }
    if (sub === 'timers' || sub === 'name' || sub === 'description' || sub === 'track' || sub === 'authentication') return false;
    return false;
  }
  replayPo(n, line) {
    const save = this.ifs; this.ifs = [n];
    let w = line.split(/\s+/); let lw = w.map((x) => x.toLowerCase()); const neg = lw[0] === 'no'; if (neg) { w = w.slice(1); lw = lw.slice(1); }
    try { this.iface(w, lw, neg); } finally { this.ifs = save; }
  }
  // ---------- interfaz ----------
  iface(w, lw, neg) {
    const d = this.dev; const c = this.c;
    const k = (...p) => p.every((x, i) => lw[i] && (lw[i] === x || (x.startsWith(lw[i]) && lw[i].length >= 2)));
    for (const n of this.ifs) {
      if (isRouter(d)) {
        c.ifaces[n] = c.ifaces[n] || {};
        if (k('shutdown')) { c.ifaces[n].disabled = !neg; continue; }
        if (k('description')) { c.ifaces[n].comment = w.slice(1).join(' '); continue; }
        if (k('encapsulation', 'dot1q')) { const v = c.vlans.find((x) => x.name === n); if (v) { v.vlanId = Number(w[2]); v.native = lw[3] === 'native'; delete v.pending; } continue; }
        if (k('ip', 'address')) {
          if (!neg && lw[2] !== 'dhcp' && isIp(w[2] || '') && isIp(w[3] || '') && badMask(w[2], w[3])) return badMask(w[2], w[3]);
          c.addresses = c.addresses.filter((a) => a.iface !== n);
          c.dhcpClients = c.dhcpClients.filter((x) => x.iface !== n);
          if (neg) continue;
          if (lw[2] === 'dhcp') { c.dhcpClients.push({ iface: n, addDefaultRoute: true, distance: 254 }); continue; }
          if (!isIp(w[2]) || !isIp(w[3] || '')) return false;
          c.addresses.push({ address: `${w[2]}/${prefixFromMask(w[3])}`, iface: n });
          this.rebuildPools();
          continue;
        }
        if (k('ip', 'nat')) { c.ciscoNat = c.ciscoNat || { inside: [], outside: [] }; const side = lw[2] === 'inside' ? 'inside' : 'outside'; c.ciscoNat[side] = c.ciscoNat[side].filter((x) => x !== n); if (!neg) c.ciscoNat[side].push(n); continue; }
        if (k('ip', 'access-group')) { c.aclBind = c.aclBind.filter((b) => !(b.iface === n && b.dir === (lw[3] || 'in'))); if (!neg) c.aclBind.push({ iface: n, acl: w[2], dir: lw[3] || 'in' }); continue; }
        if (k('ip', 'helper-address')) { c.ifaces[n].helper = neg ? '' : w[2]; continue; }
        if (lw[0] === 'ipv6' && lw[1] === 'enable') continue;
        if (lw[0] === 'ipv6' && lw[1] === 'address') {
          c.ipv6Addrs = c.ipv6Addrs || [];
          if (neg && !w[2]) { c.ipv6Addrs = c.ipv6Addrs.filter((a) => a.iface !== n); continue; }
          if (lw[3] === 'eui-64' || lw[2] === 'autoconfig' || lw[2] === 'dhcp') return false;
          if (lw[3] === 'link-local') continue; // las link-local no cambian nada en el modelo (no se usan como next-hop)
          if (!c6(w[2] || '') || !(w[2] || '').includes('/')) return '% Invalid input detected at \'^\' marker.';
          c.ipv6Addrs = c.ipv6Addrs.filter((a) => !(a.iface === n && a.address.toLowerCase() === w[2].toLowerCase()));
          if (!neg) c.ipv6Addrs.push({ iface: n, address: w[2] });
          continue;
        }
        if (k('ip', 'ospf', 'cost')) { c.ifaces[n].ospfCost = neg ? undefined : Number(w[3]); continue; }
        // HSRP («standby») y VRRP: gateway virtual compartido entre routers del mismo segmento
        if (lw[0] === 'standby' || lw[0] === 'vrrp') { const r = this.fhrp(n, lw[0] === 'standby' ? 'hsrp' : 'vrrp', w, lw, neg); if (r !== null) { if (r === false) return false; continue; } }
        { const t = ifTuning(c.ifaces[n], k, w, neg); if (t !== null) { if (t === false) return false; continue; } }
        if (k('clock', 'rate')) { if (!neg && !(Number(w[2]) > 0)) return false; c.ifaces[n].clockRate = neg ? undefined : Number(w[2]); continue; }
        if (k('encapsulation', 'ppp') || k('encapsulation', 'hdlc')) continue;
        if (k('duplex') || k('speed') || k('negotiation') || k('ip', 'virtual-reassembly')) continue;
        return false;
      }
      // switch / AP
      if (/^Vlan\d+/.test(n)) {
        const s = c.svis.find((x) => `Vlan${x.vlan}` === n);
        if (k('ip', 'address')) { if (!neg && (!isIp(w[2] || '') || !isIp(w[3] || ''))) return false; if (!neg && badMask(w[2], w[3])) return badMask(w[2], w[3]); s.address = neg ? '' : `${w[2]}/${prefixFromMask(w[3])}`; this.rebuildPools(); continue; }
        if (k('shutdown')) { s.shutdown = !neg; continue; }
        if (k('description')) continue;
        if (k('ip', 'helper-address')) { if (!l3sw(d)) return false; s.helper = neg ? '' : w[2]; continue; }
        if (k('ip', 'access-group')) { if (!l3sw(d)) return false; l3init(c); const ik = `vlan${s.vlan}`; c.aclBind = c.aclBind.filter((b) => !(b.iface === ik && b.dir === (lw[3] || 'in'))); if (!neg) c.aclBind.push({ iface: ik, acl: w[2], dir: lw[3] || 'in' }); continue; }
        if (k('ip', 'ospf', 'cost')) { s.ospfCost = neg ? undefined : Number(w[3]); continue; }
        { const t = ifTuning(s, k, w, neg); if (t !== null) { if (t === false) return false; continue; } }
        return false;
      }
      const p = c.ports[n] = c.ports[n] || { mode: 'access', access: 1 };
      if (k('shutdown')) { p.shutdown = !neg; continue; }
      if (k('description')) { p.description = w.slice(1).join(' '); continue; }
      if (lw[0] === 'switchport' && lw.length === 1) { if (neg && !l3sw(d)) return false; p.routed = neg && l3sw(d); if (!p.routed) delete p.address; continue; }
      if (k('ip', 'address')) {
        if (!p.routed) return false;
        if (neg) { delete p.address; continue; }
        if (!isIp(w[2] || '') || !isIp(w[3] || '')) return false;
        if (badMask(w[2], w[3])) return badMask(w[2], w[3]);
        p.address = `${w[2]}/${prefixFromMask(w[3])}`; this.rebuildPools(); continue;
      }
      if (k('ip', 'helper-address')) { if (!p.routed) return false; p.helper = neg ? '' : w[2]; continue; }
      if (k('ip', 'access-group')) { if (!p.routed) return false; l3init(c); c.aclBind = c.aclBind.filter((b) => !(b.iface === n && b.dir === (lw[3] || 'in'))); if (!neg) c.aclBind.push({ iface: n, acl: w[2], dir: lw[3] || 'in' }); continue; }
      if (k('ip', 'ospf', 'cost')) { p.ospfCost = neg ? undefined : Number(w[3]); continue; }
      if (k('spanning-tree', 'portfast')) { p.portfast = !neg; continue; }
      if (k('spanning-tree', 'cost')) { p.stpCost = neg ? undefined : Number(w[2]); continue; }
      if (k('spanning-tree', 'port-priority')) { p.stpPrio = neg ? undefined : Number(w[2]); continue; }
      if (k('switchport', 'mode')) { p.modeSet = !neg; p.mode = neg ? 'access' : (lw[2] === 'trunk' ? 'trunk' : 'access'); if (p.mode === 'trunk') { p.native = p.native ?? 1; p.allowed = p.allowed ?? 'all'; } continue; }
      if (k('switchport', 'access', 'vlan')) { p.access = neg ? 1 : Number(w[3]); this.addVlan(p.access); continue; }
      if (k('switchport', 'trunk', 'native', 'vlan')) { p.native = neg ? 1 : Number(w[4]); continue; }
      if (k('switchport', 'trunk', 'allowed', 'vlan')) {
        const op = lw[4]; const val = w[5];
        const cur = parseVlanList(p.allowed);
        if (op === 'add' || op === 'remove' || op === 'except') {
          const set = cur === 'all' ? new Set(Array.from({ length: 4094 }, (_, i) => i + 1)) : new Set(cur);
          for (const v of parseVlanList(val)) op === 'add' ? set.add(v) : set.delete(v);
          p.allowed = compress([...set]);
        } else if (op === 'all') p.allowed = 'all';
        else if (op === 'none') p.allowed = '';
        else p.allowed = neg ? 'all' : w[4];
        continue;
      }
      if (k('switchport', 'protected')) { p.protected = !neg; continue; }
      // TP-Link JetStream
      if (k('switchport', 'general', 'allowed', 'vlan')) {
        if (neg) continue;
        const ids = [...parseVlanList(w[4])]; const kind = lw[5] || 'untagged';
        if (kind.startsWith('tag')) { p.mode = 'trunk'; const cur = parseVlanList(p.allowed); const set = new Set(cur === 'all' ? [] : cur); ids.forEach((i) => set.add(i)); p.allowed = compress([...set]); p.native = p.native ?? 1; }
        else { if (p.mode !== 'trunk') { p.mode = 'access'; p.access = ids[0]; } else p.native = ids[0]; }
        ids.forEach((i) => this.addVlan(i));
        continue;
      }
      if (k('switchport', 'pvid')) { const v = Number(w[2]); if (p.mode === 'trunk') p.native = v; else p.access = v; continue; }
      if (k('channel-group')) {
        if (neg) { delete p.channel; continue; }
        const g = Number(w[1]); const mode = lw[2] === 'mode' ? lw[3] : null;
        if (!(g > 0) || !['on', 'active', 'passive', 'desirable', 'auto'].includes(mode || '')) return '% Incomplete command.';
        p.channel = { group: g, mode };
        for (const l of c.poLines?.[g] || []) this.replayPo(n, l); // hereda la config del Port-channel
        continue;
      }
      if (k('switchport', 'port-security')) {
        if (!neg && !(p.mode === 'access' && p.modeSet)) return `Command rejected: ${longIf(n)} is a dynamic port.`;
        p.psec = p.psec || { on: false, max: 1, violation: 'shutdown', macs: [] };
        const sub = lw[2];
        if (!sub) { p.psec.on = !neg; continue; }
        if (sub.startsWith('max')) { p.psec.max = neg ? 1 : Number(w[3]); if (!(p.psec.max >= 1)) return '% Invalid input'; continue; }
        if (sub.startsWith('vio')) { const v = ['shutdown', 'restrict', 'protect'].find((x) => x.startsWith(lw[3] || '-')); if (!v) return '% Invalid input'; p.psec.violation = neg ? 'shutdown' : v; continue; }
        if (sub.startsWith('mac')) { if (lw[3] === 'sticky' && !w[4]) { p.psec.sticky = !neg; continue; } const m = lw[3] === 'sticky' ? w[4] : w[3]; if (!/^[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}$/i.test(m || '')) return '% Invalid input'; p.psec.macs = p.psec.macs.filter((x) => x.toLowerCase() !== m.toLowerCase()); if (!neg) p.psec.macs.push(m); continue; }
        if (sub.startsWith('aging')) continue;
        return false;
      }
      // cambian el comportamiento y no se simulan: guardas de STP
      if (k('spanning-tree', 'bpduguard') || k('spanning-tree', 'bpdufilter') || k('spanning-tree', 'guard')) return false;
      // sin efecto en la simulación, igual que en un equipo sin tormentas ni negociación: se aceptan
      if (k('switchport', 'trunk', 'encapsulation') || k('switchport', 'nonegotiate') || k('spanning-tree') || k('speed') || k('duplex') || k('storm-control') || k('no', 'switchport') || k('switchport') || k('cdp') || k('lldp')) continue;
      return false;
    }
    return '';
  }
  addVlan(id) { if (this.c.vlans && !this.c.vlans.some((v) => v.id === id)) this.c.vlans.push({ id, name: `VLAN${String(id).padStart(4, '0')}` }); }
  vlanMode(w, lw, neg) { if (lw[0] === 'name') { for (const id of this.ctx) { const v = this.c.vlans.find((x) => x.id === id); if (v) v.name = w.slice(1).join(' ').replace(/"/g, ''); } return ''; } return false; }
  dhcpMode(w, lw) {
    const c = this.c; const name = this.ctx;
    c.ciscoDhcp = c.ciscoDhcp || {};
    const p = c.ciscoDhcp[name] = c.ciscoDhcp[name] || {};
    if (lw[0] === 'network') { p.network = `${w[1]}/${w[2] && w[2].includes('.') ? prefixFromMask(w[2]) : (w[2] ? w[2].replace('/', '') : 24)}`; }
    else if (lw[0].startsWith('default-r')) p.gateway = w[1];
    else if (lw[0].startsWith('dns')) p.dns = w.slice(1).join(',');
    else if (lw[0] === 'lease' || lw[0] === 'domain-name') { /* ok */ }
    else return false;
    this.rebuildPools();
    return '';
  }
  aclMode(w, lw) {
    const e = parseAce(w, this.ctx.std);
    if (e === 'remark') return '';
    if (e?.unsim) return `% RuteáLab: «${e.unsim}» en una ACL existe en IOS, pero RuteáLab todavía no lo simula (no se aplicó).`;
    if (!e) return false;
    addAce(this.c.acls[this.ctx.name], e);
    return '';
  }
  // Traduce pools DHCP de Cisco al modelo común
  rebuildPools() {
    const c = this.c;
    if (!isL3(this.dev) || !c.ciscoDhcp) return;
    l3init(c);
    const addrs = l3Addrs(this.dev);
    for (const [name, p] of Object.entries(c.ciscoDhcp)) {
      if (!p.network) continue;
      const net = parseCidr(p.network);
      const ex = (c.dhcpExcluded || []).map(([a, b]) => [ip2n(a), ip2n(b)]);
      const gw = p.gateway ? ip2n(p.gateway) : -1;
      const free = [];
      for (let n = net.net + 1; n < net.bcast; n++) if (n !== gw && !ex.some(([a, b]) => n >= a && n <= b)) free.push(n);
      const pool = c.pools.find((x) => x.name === name);
      pool.ranges = free.length ? `${n2ip(free[0])}-${n2ip(free[free.length - 1])}` : '';
      // ojo: el rango continuo puede incluir excluidas al medio; las sacamos con una lista si hace falta
      if (free.length && free[free.length - 1] - free[0] + 1 !== free.length) pool.ranges = compressIps(free);
      const srv = c.dhcpServers.find((x) => x.name === name);
      const ifa = addrs.find((a) => { const cc = parseCidr(a.address); return cc && cc.net === net.net && cc.prefix === net.prefix; });
      srv.iface = ifa ? ifa.iface : '';
      c.dhcpNetworks = c.dhcpNetworks.filter((x) => x.ciscoPool !== name);
      c.dhcpNetworks.push({ address: net.cidr, gateway: p.gateway || '', dns: p.dns || '', ciscoPool: name });
    }
  }

  // ---------- show ----------
  show(what) {
    const d = this.dev; const c = this.c; const sim = this.sim?.();
    const is = (s) => s.split(' ').every((x, i) => (what.split(' ')[i] || '').length && x.startsWith(what.split(' ')[i]));
    if (is('running-config') || is('run')) return this.exporter ? this.exporter(d) : '';
    if (is('vlan brief') || is('vlan')) {
      if (isRouter(d)) return '% Invalid input';
      const lines = ['VLAN Name                             Status    Ports', '---- -------------------------------- --------- -------------------------------'];
      for (const v of [...c.vlans].sort((a, b) => a.id - b.id)) {
        const ports = d.ports.filter((p) => { const pc = c.ports[p.name] || { mode: 'access', access: 1 }; return pc.mode !== 'trunk' && (pc.access ?? 1) === v.id; }).map((p) => p.name);
        const chunks = []; for (let i = 0; i < ports.length; i += 4) chunks.push(ports.slice(i, i + 4).join(', '));
        lines.push(`${String(v.id).padEnd(4)} ${v.name.padEnd(32)} active    ${chunks[0] || ''}`);
        for (const ch of chunks.slice(1)) lines.push(`${''.padEnd(48)}${ch}`);
      }
      return lines.join('\n');
    }
    if (is('interfaces trunk')) {
      const tr = d.ports.filter((p) => c.ports?.[p.name]?.mode === 'trunk');
      return ['Port        Mode         Encapsulation  Status        Native vlan', ...tr.map((p) => `${p.name.padEnd(11)} on           802.1q         ${sim?.portUp(d, p.name) ? 'trunking' : 'not-connect'}      ${c.ports[p.name].native ?? 1}`), '', 'Port        Vlans allowed on trunk', ...tr.map((p) => `${p.name.padEnd(11)} ${c.ports[p.name].allowed === 'all' || c.ports[p.name].allowed == null ? '1-4094' : c.ports[p.name].allowed}`)].join('\n');
    }
    if (/^st/.test(what) && 'standby'.startsWith(what.split(' ')[0]) || /^vrrp/.test(what)) {
      const proto = /^vrrp/.test(what) ? 'vrrp' : 'hsrp'; const shortIf = (x) => String(x).replace(/^GigabitEthernet/, 'Gi').replace(/^FastEthernet/, 'Fa');
      const gs = (c.fhrp || []).filter((g) => g.proto === proto);
      const st = (g) => sim?.fhrpState?.(this.dev, g) || { state: 'Init' };
      const H = proto === 'hsrp' ? '                     P indicates configured to preempt.\n                     |\nInterface   Grp  Pri P State   Active          Standby         Virtual IP' : 'Interface          Grp Pri Time  Own Pre State   Master addr     Group addr';
      return [H, ...gs.map((g) => { const s2 = st(g); return proto === 'hsrp'
        ? `${shortIf(g.iface).padEnd(12)}${String(g.group).padEnd(5)}${String(g.priority).padEnd(4)}${g.preempt ? 'P' : ' '} ${s2.state.padEnd(8)}${(s2.active || 'unknown').padEnd(16)}${(s2.standby || 'unknown').padEnd(16)}${g.vip || ''}`
        : `${shortIf(g.iface).padEnd(19)}${String(g.group).padEnd(4)}${String(g.priority).padEnd(4)}3609  ${s2.owner ? 'Y' : 'N'}   ${g.preempt ? 'Y' : 'N'}   ${s2.state.padEnd(8)}${(s2.active || '').padEnd(16)}${g.vip || ''}`; })].join('\n');
    }
    if (is('etherchannel summary') || is('etherchannel')) {
      const bi = (sim?.bundleInfo || []).filter((x) => x.dev === d.id);
      const shortIf = (x) => String(x).replace(/^GigabitEthernet/, 'Gi').replace(/^FastEthernet/, 'Fa');
      const proto = (g) => { const m = Object.values(c.ports).find((pc) => pc.channel?.group === g)?.channel.mode; return m === 'on' ? '-' : ['active', 'passive'].includes(m) ? 'LACP' : 'PAgP'; };
      return ['Flags:  D - down        P - bundled in port-channel', '        I - stand-alone s - suspended', '        S - Layer2      U - in use', '', `Number of channel-groups in use: ${bi.length}`, `Number of aggregators:           ${bi.length}`, '', 'Group  Port-channel  Protocol    Ports', '------+-------------+-----------+-----------------------------------------------',
        ...bi.map((x) => `${String(x.group).padEnd(7)}Po${x.group}(${x.state === 'bundle' ? 'SU' : 'SD'})${' '.repeat(Math.max(1, 9 - String(x.group).length))}${proto(x.group).padEnd(12)}${x.members.map((m) => `${shortIf(m)}(${x.up.includes(m) ? 'P' : x.state === 'suelto' ? 'I' : 'D'})`).join(' ')}${x.why ? `   ← ${x.why}` : ''}`)].join('\n');
    }
    if (is('port-security')) {
      const rows = Object.entries(c.ports).filter(([, pc]) => pc.psec?.on).map(([pn, pc]) => { const i = sim?.psecInfo?.get(`${d.id}|${pn}`) || { behind: [], violation: false }; return `${pn.padEnd(13)}${String(pc.psec.max).padStart(9)}${String(Math.min(i.behind.length, pc.psec.max)).padStart(15)}${String(i.violation ? 1 : 0).padStart(16)}         ${pc.psec.violation[0].toUpperCase() + pc.psec.violation.slice(1)}${i.violation && pc.psec.violation === 'shutdown' ? '   (err-disabled)' : ''}`; });
      return ['Secure Port  MaxSecureAddr  CurrentAddr  SecurityViolation  Security Action', '                (Count)       (Count)          (Count)', '---------------------------------------------------------------------------', ...rows, '---------------------------------------------------------------------------'].join('\n');
    }
    if (/^ipv6 /.test(what) && (is('ipv6 route') || is('ipv6 interface brief'))) {
      const r3 = sim && (isRouter(d) ? d : sim.l3view(d)); if (!r3 || !sim) return '';
      const U = (x) => x.toUpperCase();
      // link-local EUI-64 a partir de la MAC del equipo (solo se muestra: el modelo no usa link-local)
      const devLL = (n) => { const m = devMac(d, n).replace(/\./g, '').toLowerCase(); const b = m.match(/../g).map((x) => parseInt(x, 16)); b[0] ^= 2; const g = [(b[0] << 8) | b[1], (b[2] << 8) | 0xff, 0xfe00 | b[3], (b[4] << 8) | b[5]]; return g.map((x) => x.toString(16).toUpperCase()).join(':'); };
      if (/int/.test(what)) {
        const names = [...new Set([...(c.ipv6Addrs || []).map((a) => a.iface)])];
        return names.map((n) => { const up = sim.ifaceRunning(r3, n); const as = (c.ipv6Addrs || []).filter((a) => a.iface === n).map((a) => c6(a.address)).filter(Boolean); return [`${longIf(n).padEnd(23)}[${up ? 'up/up' : 'down/down'}]`, `    FE80::${devLL(n)}`, ...as.map((a) => `    ${U(a.ip)}`)].join('\n'); }).join('\n');
      }
      const rs = routes6(sim, d).filter((x) => x.selected);
      const lines = [`IPv6 Routing Table - default - ${rs.length + addrs6(sim, d).length} entries`, 'Codes: C - Connected, L - Local, S - Static, U - Per-user Static route', '       B - BGP, R - RIP, O - OSPF Intra, OI - OSPF Inter, OE1 - OSPF ext 1', ''];
      for (const x of rs.sort((a, b) => (a.c.net < b.c.net ? -1 : 1))) {
        lines.push(`${x.kind.padEnd(3)}${U(x.dst)} [${x.distance}/0]`, x.gw != null ? `     via ${U(f6(x.gw))}` : `     via ${longIf(x.iface)}, directly connected`);
        if (x.kind === 'C') for (const a of addrs6(sim, d).filter((a) => a.iface === x.iface && `${f6(a.net)}/${a.len}` === x.dst)) lines.push(`L  ${U(a.ip)}/128 [0/0]`, `     via ${longIf(x.iface)}, receive`);
      }
      return lines.join('\n');
    }
    if (is('ip bgp')) {
      const B = c.bgp; const info = sim?.bgp;
      if (!B) return '% BGP not active';
      const rid = sim ? (B.routerId || sim.routerAddrs(d).map((a) => a.ip).sort((a, b) => ip2n(b) - ip2n(a))[0]) : B.routerId || '0.0.0.0';
      if (/ su/.test(what)) {
        const ss = (info?.sessions || []).filter((x) => x.dev === d.id);
        return [`BGP router identifier ${rid}, local AS number ${B.as}`, '', 'Neighbor        V           AS MsgRcvd MsgSent   TblVer  InQ OutQ Up/Down  State/PfxRcd',
          ...ss.map((x) => `${x.ip.padEnd(16)}4 ${String(x.remoteAs).padStart(12)}       0       0        1    0    0 00:00:00 ${x.state === 'Established' ? String(x.rx) : x.state}`)].join('\n');
      }
      const loc = info?.loc?.get(d.id); if (!loc) return '';
      const rows = [...loc.values()].sort((a, b) => ip2n(a.dst.split('/')[0]) - ip2n(b.dst.split('/')[0]));
      return [`BGP table version is 1, local router ID is ${rid}`, 'Status codes: s suppressed, d damped, h history, * valid, > best, i - internal', 'Origin codes: i - IGP, e - EGP, ? - incomplete', '',
        '     Network          Next Hop            Metric LocPrf Weight Path',
        ...rows.map((p) => `${p.ibgp ? ' *>i' : ' *> '}${p.dst.padEnd(17)}${(p.local ? '0.0.0.0' : p.nh).padEnd(20)}${String(p.med).padStart(6)}${p.ibgp ? String(p.lp).padStart(7) : '       '}${(p.local ? ' 32768' : '      0').padStart(7)} ${[...p.asPath, p.origin].join(' ')}`)].join('\n');
    }
    if (is('ip interface brief') || is('ip int brief') || is('ip int br')) {
      const rows = ['Interface              IP-Address      OK? Method Status                Protocol'];
      if (isRouter(d)) {
        const names = [...d.ports.map((p) => p.name), ...c.vlans.map((v) => v.name)];
        for (const n of names) { const a = sim?.routerAddrs(d).find((x) => x.iface === n) || null; const st = c.ifaces[n]?.disabled ? 'administratively down' : sim?.ifaceRunning(d, n) ? 'up' : 'down'; rows.push(`${n.padEnd(22)} ${(a ? a.ip : 'unassigned').padEnd(15)} YES ${a?.kind === 'dhcp' ? 'DHCP  ' : 'manual'} ${st.padEnd(21)} ${st === 'up' ? 'up' : 'down'}`); }
      } else {
        for (const s of c.svis) { const up = sim ? sim.sviUp(d, s.vlan) : true; rows.push(`${('Vlan' + s.vlan).padEnd(22)} ${(parseCidr(s.address)?.ip || 'unassigned').padEnd(15)} YES manual ${(s.shutdown ? 'administratively down' : up ? 'up' : 'down').padEnd(21)} ${up ? 'up' : 'down'}`); }
        for (const p of d.ports) { const up = sim?.portUp(d, p.name); const sh = c.ports[p.name]?.shutdown; const rip = c.ports[p.name]?.routed ? parseCidr(c.ports[p.name].address)?.ip : null; rows.push(`${p.name.padEnd(22)} ${(rip || 'unassigned').padEnd(15)} YES ${rip ? 'manual' : 'unset '} ${(sh ? 'administratively down' : up ? 'up' : 'down').padEnd(21)} ${up ? 'up' : 'down'}`); }
      }
      return rows.join('\n');
    }
    if (is('ip route')) {
      const r3 = sim && (isRouter(d) ? d : sim.l3view(d));
      if (!r3) return `Default gateway is ${c.defaultGateway || 'not set'}\n\nHost               Gateway           Last Use    Total Uses  Interface\nICMP redirect cache is empty`;
      const rs = sim.routes(r3).filter((r) => r.active && r.selected);
      const def = rs.find((r) => r.dst === '0.0.0.0/0');
      const ifn = longIf;
      const lines = [];
      const key = (r) => (ip2n(r.dst.split('/')[0]) >>> 0) * 64 + Number(r.dst.split('/')[1]);
      // filas como las imprime IOS: conectada + local (/32), estáticas y dinámicas
      const rows = [];
      for (const r of [...rs].sort((x, y) => key(x) - key(y))) {
        if (r.kind === 'C') {
          rows.push({ dst: r.dst, code: 'C', txt: `is directly connected, ${ifn(r.iface)}` });
          for (const a of sim.routerAddrs(r3).filter((x) => x.iface === r.iface && x.kind !== 'pppoe' && `${n2ip(x.net)}/${x.prefix}` === r.dst && x.prefix < 32)) rows.push({ dst: `${a.ip}/32`, code: 'L', txt: `is directly connected, ${ifn(r.iface)}` });
          continue;
        }
        if (r.dyn && /^(ospf|rip|eigrp)$/.test(r.dyn)) {
          const pt = (x) => `[${r.distance}/${r.metric}] via ${x.nexthop}, 00:0${(r.metric % 5) + 1}:${String(10 + (r.metric % 40)).padStart(2, '0')}, ${ifn(x.iface)}`;
          const ps = r.paths || [{ nexthop: r.nexthop, iface: r.iface }];
          rows.push({ dst: r.dst, code: r.kind, txt: pt(ps[0]), more: ps.slice(1).map(pt) }); continue; // caminos de igual costo: una línea más cada uno
        }
        if (r.dyn === 'bgp') { rows.push({ dst: r.dst, code: r.dst === '0.0.0.0/0' ? 'B*' : 'B', txt: `[${r.distance}/${r.metric}] via ${r.bgpNh}, 00:01:12` }); continue; }
        const via = r.nexthop || (isIp(r.gateway) ? r.gateway : null);
        rows.push({ dst: r.dst, code: r.dst === '0.0.0.0/0' ? 'S*' : 'S', txt: via ? `[${r.distance}/0] via ${via}` : `is directly connected, ${ifn(r.iface)}` });
      }
      // agrupadas por red con clase ("10.0.0.0/8 is variably subnetted, …")
      const classful = (ip) => { const a = ip2n(ip) >>> 24; return a < 128 ? 8 : a < 192 ? 16 : 24; };
      const major = (d) => { const [ip] = d.split('/'); const cp = classful(ip); return `${n2ip(((ip2n(ip) >>> 0) & (cp === 8 ? 0xff000000 : cp === 16 ? 0xffff0000 : 0xffffff00)) >>> 0)}/${cp}`; };
      const groups = new Map();
      for (const r of rows) { const g = r.dst === '0.0.0.0/0' ? '0' : major(r.dst); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(r); }
      for (const [g, list] of groups) {
        const cp = Number(g.split('/')[1]);
        const put = (r, w, bare = false) => { const head = `${r.code.padEnd(w)}${bare ? r.dst.split('/')[0] : r.dst} `; lines.push(head + r.txt); for (const m of r.more || []) lines.push(' '.repeat(head.length) + m); };
        if (g === '0' || (list.length === 1 && Number(list[0].dst.split('/')[1]) === cp)) { for (const r of list) put(r, 5); continue; }
        const masks = new Set(list.map((r) => r.dst.split('/')[1]));
        lines.push(masks.size > 1 ? `     ${g} is variably subnetted, ${list.length} subnets, ${masks.size} masks` : `     ${g.split('/')[0]}/${[...masks][0]} is subnetted, ${list.length} subnets`);
        for (const r of list) put(r, 8, masks.size === 1); // «is subnetted» (una sola máscara): IOS no repite la máscara
      }
      return ['Codes: L - local, C - connected, S - static, R - RIP, M - mobile, B - BGP', '       D - EIGRP, EX - EIGRP external, O - OSPF, IA - OSPF inter area', '       E1 - OSPF external type 1, E2 - OSPF external type 2, * - candidate default', '', `Gateway of last resort is ${def ? `${def.nexthop || def.gateway} to network 0.0.0.0` : 'not set'}`, '', ...lines].join('\n');
    }
    if (is('ip ospf neighbor') || is('ip eigrp neighbors') || is('ip protocols') || is('ip rip database')) {
      const r3 = sim && (isRouter(d) ? d : sim.l3view(d));
      if (!r3) return '% Invalid input detected at \'^\' marker.';
      const ifn = longIf;
      const nb = sim.dynInfo?.nbrs.get(r3.id) || [];
      if (is('ip ospf neighbor')) {
        if (!c.ospf) return '';
        const me = sim.dynRouterId(r3, 'ospf');
        const rows = ['', 'Neighbor ID     Pri   State           Dead Time   Address         Interface'];
        for (const n of nb.filter((x) => x.proto === 'ospf')) {
          const p2p = /^Se/i.test(n.iface);
          const st = p2p ? 'FULL/  -' : (ip2n(n.rid) >>> 0) > (ip2n(me) >>> 0) ? 'FULL/DR' : 'FULL/BDR';
          rows.push(`${n.rid.padEnd(15)} ${p2p ? '  0' : '  1'}   ${st.padEnd(15)} 00:00:3${(n.ip.length % 9)}    ${n.ip.padEnd(15)} ${ifn(n.iface)}`);
        }
        return rows.join('\n');
      }
      if (is('ip eigrp neighbors')) {
        if (!c.eigrp) return '';
        const rows = [`IP-EIGRP neighbors for process ${c.eigrp.id}`, 'H   Address         Interface      Hold Uptime    SRTT   RTO   Q   Seq', '                                   (sec)          (ms)        Cnt  Num'];
        nb.filter((x) => x.proto === 'eigrp').forEach((n, i) => rows.push(`${String(i).padEnd(3)} ${n.ip.padEnd(15)} ${ifn(n.iface).padEnd(14)} 12   00:01:0${i}  40     1000  0   ${10 + i}`));
        return rows.join('\n');
      }
      if (is('ip rip database')) {
        if (!c.rip) return '';
        return sim.routes(r3).filter((r) => r.selected && (r.dyn === 'rip' || r.connected)).map((r) => r.connected ? `${r.dst}    directly connected, ${ifn(r.iface)}` : `${r.dst}\n    [${r.metric}] via ${r.nexthop}, 00:00:12, ${ifn(r.iface)}`).join('\n');
      }
      const out = [];
      for (const proto of ['eigrp', 'ospf', 'rip']) {
        const P = c[proto]; if (!P) continue;
        const name = proto === 'ospf' ? `"ospf ${P.id}"` : proto === 'eigrp' ? `"eigrp ${P.id}"` : '"rip"';
        out.push(`Routing Protocol is ${name}`, '  Outgoing update filter list for all interfaces is not set', '  Incoming update filter list for all interfaces is not set');
        if (proto === 'ospf') out.push(`  Router ID ${sim.dynRouterId(r3, 'ospf')}`);
        if (proto === 'rip') out.push(`  Default version control: send version ${P.version}, receive ${P.version === 2 ? '2' : 'any version'}`, `  Automatic network summarization is ${P.autoSummary ? 'in effect' : 'not in effect'}`);
        out.push('  Routing for Networks:', ...P.networks.map((n) => `    ${n.net}${n.wild ? ' ' + n.wild : ''}${n.area != null ? ' area ' + n.area : ''}`));
        const pas = P.passiveDefault ? ['(default)'] : P.passive;
        if (pas.length) out.push('  Passive Interface(s):', ...pas.map((x) => `    ${ifn(x)}`));
        out.push('  Routing Information Sources:', '    Gateway         Distance      Last Update', ...nb.filter((x) => x.proto === proto).map((n) => `    ${(n.rid || n.ip).padEnd(15)} ${String({ ospf: 110, rip: 120, eigrp: 90 }[proto]).padEnd(13)} 00:00:12`), `  Distance: (default is ${{ ospf: 110, rip: 120, eigrp: 90 }[proto]})`, '');
      }
      return out.join('\n');
    }
    if (is('spanning-tree')) {
      if (isRouter(d)) return '% Invalid input detected at \'^\' marker.';
      if (!sim) return '';
      const vm = what.match(/vlan\s+(\d+)/);
      const out = [];
      const insts = [...sim.stp.info.values()].filter((x) => sim.stp.info.get(`${d.id}|${x.vlan}`) === x && (!vm || x.vlan === Number(vm[1])));
      if (!insts.length) return vm ? `Spanning tree instance(s) for vlan ${vm[1]} does not exist.` : 'No spanning tree instance exists.';
      for (const x of insts.sort((p, q) => p.vlan - q.vlan)) {
        const rp = x.root.port ? d.ports.findIndex((p) => p.name === x.root.port) + 1 : 0;
        out.push(`VLAN${String(x.vlan).padStart(4, '0')}`, `  Spanning tree enabled protocol ${c.stp?.mode === 'rapid-pvst' ? 'rstp' : 'ieee'}`, `  Root ID    Priority    ${x.root.prio}`, `             Address     ${x.root.mac}`);
        if (x.isRoot) out.push('             This bridge is the root'); else out.push(`             Cost        ${x.root.cost}`, `             Port        ${rp}(${longIf(x.root.port)})`);
        out.push('             Hello Time  2 sec  Max Age 20 sec  Forward Delay 15 sec', '', `  Bridge ID  Priority    ${x.bridge.prio}  (priority ${x.bridge.prio - x.vlan} sys-id-ext ${x.vlan})`, `             Address     ${x.bridge.mac}`, '             Hello Time  2 sec  Max Age 20 sec  Forward Delay 15 sec', '             Aging Time  20', '', 'Interface        Role Sts Cost      Prio.Nbr Type', '---------------- ---- --- --------- -------- --------------------------------');
        for (const p of d.ports) {
          const st = (sim.stp.ports.get(`${d.id}|${p.name}`) || []).find((y) => y.vlan === x.vlan);
          if (st) out.push(`${p.name.padEnd(16)} ${st.role} ${st.state} ${String(st.cost).padEnd(9)} ${`${st.prio}.${st.num}`.padEnd(8)} ${st.p2p ? 'P2p' : 'Shr'}${st.edge ? ' Edge' : ''}`);
        }
        out.push('');
      }
      return out.join('\n');
    }
    if (is('access-lists') || is('ip access-lists')) {
      return Object.entries(c.acls || {}).map(([n, es]) => `${es.length && es.every((e) => e.std) ? 'Standard' : 'Extended'} IP access list ${n}\n` + es.map((e, i) => `    ${e.seq ?? (i + 1) * 10} ${aceText(e)}`).join('\n')).join('\n') || '';
    }
    if (is('ip dhcp binding')) {
      if (!sim) return '';
      const rows = ['IP address       Client-ID/Hardware address   Lease expiration   Type'];
      for (const h of this.topo.devices) { const l = sim.leases.get(h.id); if (l && l.server === d.name) rows.push(`${l.ip.padEnd(16)} ${h.name.padEnd(28)} Infinite           Automatic`); }
      return rows.join('\n');
    }
    if (is('version')) return `Cisco IOS Software (simulado en RuteáLab), ${isRouter(d) ? 'router' : 'switch'} ${d.name}`;
    return iosUnsimulated('exec', ['show', ...what.split(' ')]) || '% Invalid input detected at \'^\' marker.';
  }
  ping(dst) {
    if (!dst) return '% Incomplete command.';
    const r = this.sim().test(this.dev.id, dst, { proto: 'icmp' });
    this.lastRun = r;
    const lost = r.ok && !r.v6 && arpMiss(this.topo, this.sim(), r) ? 1 : 0;
    return `Type escape sequence to abort.\nSending 5, 100-byte ICMP Echos to ${r.dstIp || dst}, timeout is 2 seconds:\n${r.ok ? '.'.repeat(lost) + '!'.repeat(5 - lost) : '.....'}\nSuccess rate is ${r.ok ? `${lost ? '80 percent (4/5)' : '100 percent (5/5)'}, round-trip min/avg/max = 1/2/4 ms` : '0 percent (0/5)'}${r.ok ? '' : `\n! ${r.reason}`}`;
  }
  trace(dst) {
    const t = this.sim().traceroute(this.dev.id, dst);
    this.lastRun = t.run;
    const hops = t.hops.filter((h) => h.name !== this.dev.name);
    return `Type escape sequence to abort.\nTracing the route to ${dst}\n` + hops.map((h, i) => `  ${i + 1} ${h.ip} ${4 + i * 3} msec`).join('\n') + (t.run.ok ? '' : `\n  ${hops.length + 1}  *  *  *    ! ${t.run.reason}`);
  }
}
function is2() { return null; }
function normGw(d, g) { return isIp(g) ? g : normIf(d, g); }
// Una línea de ACL de IOS. Devuelve la entrada, 'remark' para comentarios, o { unsim } si es válida en IOS pero
// usa algo que RuteáLab no simula (dscp, precedence, time-range…), para avisar en vez de «% Invalid input».
const ICMP_TYPES = ['echo', 'echo-reply', 'unreachable', 'time-exceeded', 'host-unreachable', 'net-unreachable', 'port-unreachable', 'administratively-prohibited', 'redirect', 'parameter-problem', 'source-quench', 'ttl-exceeded', 'traceroute', 'packet-too-big', 'timestamp-request', 'timestamp-reply', 'information-request', 'information-reply', 'mask-request', 'mask-reply'];
export function parseAce(w, std) {
  let lw = w.map((x) => x.toLowerCase());
  let seq = null; if (/^\d+$/.test(lw[0] || '')) { seq = Number(lw[0]); w = w.slice(1); lw = lw.slice(1); } // número de secuencia (ACL con nombre)
  if (lw[0] === 'remark') return 'remark';
  if (!['permit', 'deny'].includes(lw[0])) return null;
  const e = { action: lw[0] }; if (seq != null) e.seq = seq;
  let i = 1;
  const addr = () => { if (lw[i] === 'any') { i++; return 'any'; } if (lw[i] === 'host') { i += 2; return `host ${w[i - 1]}`; } const a = w[i]; if (!a || !isIp(a)) return null; const m = w[i + 1]; if (m && isIp(m)) { i += 2; return `${a} ${m}`; } i++; return a; };
  // operadores de puerto: se guarda el texto original (para mostrar/exportar) y el rango para comparar
  const ports = (k) => {
    const op = lw[i];
    if (op === 'eq') { e[k] = portName(w[i + 1]); e[k + 'Txt'] = `eq ${w[i + 1]}`; i += 2; }
    else if (op === 'gt') { e[k] = `${portName(w[i + 1]) + 1}-65535`; e[k + 'Txt'] = `gt ${w[i + 1]}`; i += 2; }
    else if (op === 'lt') { e[k] = `0-${portName(w[i + 1]) - 1}`; e[k + 'Txt'] = `lt ${w[i + 1]}`; i += 2; }
    else if (op === 'neq') { e[k + 'Neq'] = portName(w[i + 1]); e[k + 'Txt'] = `neq ${w[i + 1]}`; i += 2; }
    else if (op === 'range') { e[k] = `${portName(w[i + 1])}-${portName(w[i + 2])}`; e[k + 'Txt'] = `range ${w[i + 1]} ${w[i + 2]}`; i += 3; }
  };
  if (std) { e.std = true; e.proto = 'ip'; e.src = addr(); if (!e.src) return null; }
  else {
    e.proto = lw[i++];
    if (!['ip', 'icmp', 'tcp', 'udp', 'gre', 'esp', 'ahp', 'ospf', 'eigrp', 'pim', 'igmp'].includes(e.proto) && !/^\d+$/.test(e.proto || '')) return null;
    e.src = addr(); if (!e.src) return null;
    if (e.proto === 'tcp' || e.proto === 'udp') ports('sport');
    e.dst = addr(); if (!e.dst) return null;
    if (e.proto === 'tcp' || e.proto === 'udp') ports('dport');
    if (e.proto === 'icmp' && ICMP_TYPES.includes(lw[i])) e.icmpType = lw[i++];
    if (lw[i] === 'established' && e.proto === 'tcp') { e.established = true; i++; }
  }
  while (lw[i] === 'log' || lw[i] === 'log-input') i++;
  if (lw[i]) return { unsim: lw.slice(i).join(' ') };
  return e;
}
// Agrega una entrada respetando el número de secuencia (sin número: 10 más que la última, como IOS)
function addAce(list, e) {
  const last = list.length ? (list[list.length - 1].seq ?? list.length * 10) : 0;
  if (e.seq == null) e.seq = last + 10;
  const i = list.findIndex((x) => x.seq === e.seq); if (i >= 0) { list[i] = e; return; }
  list.push(e); list.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
}
/** Texto IOS de una entrada (para show access-lists y la exportación). */
export function aceText(e) {
  if (e.std) return `${e.action} ${e.src || 'any'}`;
  return [e.action, e.proto || 'ip', e.src || 'any', e.sportTxt, e.dst ?? 'any', e.dportTxt || (e.dport ? `eq ${e.dport}` : ''), e.icmpType, e.established ? 'established' : ''].filter(Boolean).join(' ');
}
function portName(p) { return { www: 80, http: 80, https: 443, ssh: 22, telnet: 23, domain: 53, ftp: 21, smtp: 25, pop3: 110, ntp: 123 }[String(p).toLowerCase()] ?? Number(p); }
function compress(ids) {
  ids = [...new Set(ids)].sort((a, b) => a - b);
  const out = []; let s = null, prev = null;
  for (const v of ids) { if (s === null) { s = prev = v; continue; } if (v === prev + 1) { prev = v; continue; } out.push(s === prev ? `${s}` : `${s}-${prev}`); s = prev = v; }
  if (s !== null) out.push(s === prev ? `${s}` : `${s}-${prev}`);
  return out.join(',');
}
function compressIps(ns) {
  const out = []; let s = ns[0], prev = ns[0];
  for (const n of ns.slice(1)) { if (n === prev + 1) { prev = n; continue; } out.push(s === prev ? n2ip(s) : `${n2ip(s)}-${n2ip(prev)}`); s = prev = n; }
  out.push(s === prev ? n2ip(s) : `${n2ip(s)}-${n2ip(prev)}`);
  return out.join(',');
}
export function looksLikeIOS(text) { return /^\s*(hostname|interface\s+\S+|switchport|ip address \d|vlan \d+|!)/m.test(text) && !/^\s*\/(ip|interface)/m.test(text); }
export { maskFromPrefix };

// ---------- explicaciones de RuteáLab para los errores de IOS (solo en la consola) ----------
export function withHint(out, hint) { return hint ? `${out}\n↳ ${hint}` : out; }
const IF_CMDS = ['ip address', 'switchport', 'shutdown', 'no shutdown', 'duplex', 'speed', 'encapsulation', 'ip nat inside', 'ip nat outside', 'ip access-group', 'ip helper-address', 'channel-group', 'standby', 'spanning-tree portfast', 'clock rate', 'ipv6 address', 'ip ospf'];
const CFG_FIRST = ['interface', 'hostname', 'ip', 'router', 'vlan', 'access-list', 'no', 'switchport', 'username', 'line', 'banner', 'service', 'enable', 'spanning-tree', 'ipv6'];
function iosHint(line, out, mode, priv) {
  const lw = line.trim().toLowerCase().split(/\s+/); const w0 = lw[0] || '';
  const two = lw.slice(0, 2).join(' '), three = lw.slice(0, 3).join(' ');
  if (out.startsWith('Translating')) return `IOS no reconoció «${line.trim()}» como comando y lo tomó como el nombre de un equipo para conectarse por telnet. En un equipo real esto tarda unos segundos; se evita con «no ip domain-lookup» en modo configuración.`;
  if (out.startsWith('% Incomplete command')) return `Al comando le falta una parte. Por ejemplo, «ip address» necesita la IP y la máscara: ip address 192.168.1.1 255.255.255.0.`;
  if (out.startsWith('% Ambiguous command')) return `Lo que escribiste coincide con más de un comando: agregá letras hasta que quede uno solo.`;
  if (!out.startsWith('% Invalid input')) return null;
  if (w0.startsWith('/')) return `Eso es sintaxis de RouterOS (MikroTik). En IOS se ve con show: por ejemplo «show ip interface brief» o «show ip route».`;
  if (['ipconfig', 'ifconfig'].includes(w0)) return `«${w0}» es de la PC. En IOS las IPs se ven con «show ip interface brief».`;
  if (mode === 'exec' && !priv && ['conf', 'configure', 'write', 'copy', 'reload', 'debug', 'clear', 'erase', 'wr'].some((x) => x.startsWith(w0) && w0.length >= 2)) return `Ese comando necesita el modo privilegiado: escribí «enable» primero (el prompt pasa de > a #).`;
  if (mode === 'exec' && CFG_FIRST.includes(w0)) return `Ese comando es de configuración. Entrá con «configure terminal» (conf t)${priv ? '' : ', después de «enable»'}.`;
  if (mode !== 'exec' && (w0 === 'show' || w0 === 'sh' || w0 === 'ping' || w0 === 'traceroute' || w0 === 'write' || w0 === 'wr')) return `En modo configuración los comandos de consulta van con «do» adelante: do ${line.trim()}.`;
  if (mode === 'config' && IF_CMDS.some((c) => two === c || three === c || w0 === c)) return `Ese comando va dentro de una interfaz: primero «interface GigabitEthernet0/0» (o la que corresponda) y después el comando.`;
  const where = { exec: priv ? 'modo privilegiado (#)' : 'modo usuario (>)', config: 'configuración global', if: 'configuración de interfaz', vlan: 'configuración de VLAN', dhcp: 'un pool DHCP', acl: 'una ACL', rtr: 'el protocolo de ruteo', bgp: 'BGP', line: 'una línea' }[mode] || mode;
  return `IOS no acepta «${line.trim()}» en ${where}: puede ser un error de tipeo, un parámetro inválido o un comando de otro modo. Si existe en IOS pero RuteáLab no lo simula, lo avisa con un mensaje propio.`;
}
