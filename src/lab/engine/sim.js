// Motor de simulación: capa 2 (VLAN/troncales/bridge), capa 3 (rutas, failover), firewall stateful, NAT, DHCP, DNS.
import { parseCidr, inNet, matchAddr, isPrivate, ip2n, n2ip, rangeIps, matchPorts, vlanAllowed, isIp } from './ip.js';
import { linksOf, multiLinkPort } from './model.js';
import { dynamicRoutes, computeStp, routerId, bgpRoutes, devMac } from './proto.js';
import { isL3Switch } from '../catalog.js';
import { cableProblem, dceEnd } from './cables.js';
import { wgPublic } from './wg.js';
import { isIp6, test6, trace6 } from './ip6.js';

export const INTERNET_HOSTS = [
  { ip: '8.8.8.8', name: 'dns.google', services: [53, 443], dns: true },
  { ip: '8.8.4.4', name: 'dns.google', services: [53, 443], dns: true },
  { ip: '1.1.1.1', name: 'one.one.one.one', services: [53, 80, 443], dns: true },
  { ip: '1.0.0.1', name: 'one.one.one.one', services: [53, 80, 443], dns: true },
  { ip: '9.9.9.9', name: 'dns.quad9.net', services: [53, 443], dns: true },
  { ip: '93.184.215.14', name: 'example.com', services: [80, 443] },
  { ip: '142.250.79.99', name: 'google.com', services: [80, 443] },
  { ip: '162.159.200.1', name: 'pool.ntp.org', services: [123] },
];
export const EXT_CLIENT = '198.51.100.200';
export const INTERNET_ZONE = { 'example.com': '93.184.215.14', 'www.example.com': '93.184.215.14', 'google.com': '142.250.79.99', 'www.google.com': '142.250.79.99', 'dns.google': '8.8.8.8', 'one.one.one.one': '1.1.1.1', 'dns.quad9.net': '9.9.9.9', 'pool.ntp.org': '162.159.200.1', 'microsoft.com': '20.70.246.20', 'youtube.com': '142.250.79.110', 'facebook.com': '157.240.12.35' };

const prefixOf = (m) => (String(m).includes('.') ? String(m).split('.').reduce((a, o) => a + (Number(o) >>> 0).toString(2).replace(/0/g, '').length, 0) : Number(m || 24));
const epKey = (ep) => `${ep.dev}|${ep.l3}`;

// =====================================================================
const snap = (p) => ({ src: p.src ?? p.origSrc ?? null, dst: p.dst, proto: p.proto, sport: p.sport, dport: p.dport, ttl: p.ttl, reply: !!p.reply });

export class Sim {
  constructor(topo) {
    this.topo = topo;
    this.dev = new Map(topo.devices.map((d) => [d.id, d]));
    this.reachCache = new Map();
    this.compute();
  }

  // ---------- estado de puertos / interfaces ----------
  portUp(d, port) {
    if ((d.real || d).off) return false;
    if ((d.type === 'pc' || d.type === 'server') && d.cfg.ifDown) return false;
    if (d.type === 'router' && d.cfg.ifaces[port]?.disabled) return false;
    if ((d.type === 'switch' || d.type === 'ap') && d.cfg.ports[port]?.shutdown) return false;
    if (this.psecDown?.has(`${d.id}|${port}`)) return false; // err-disabled por port-security
    if (d.type === 'isp' && d.cfg.status === 'down') return false;
    return linksOf(this.topo, d, port).some((l) => l.up && this.peerOk(l, d) && !this.cableIssue(l));
  }
  /** Problema físico del enlace por el cable (tipo equivocado, serial sin reloj en el DCE) o null. */
  cableIssue(l) {
    this._cable = this._cable || new Map();
    if (this._cable.has(l.id)) return this._cable.get(l.id);
    const A = this.dev.get(l.a.dev), B = this.dev.get(l.b.dev);
    let why = A && B ? cableProblem(l, A, B) : null;
    const end = !why && dceEnd(l);
    if (end) {
      const D = end === 'a' ? A : B, port = l[end].port;
      if (D.type === 'router' && D.vendor === 'cisco' && !D.cfg.ifaces[port]?.clockRate) why = `falta «clock rate» en ${D.name} ${port}: es el lado DCE del cable serial y tiene que poner el reloj`;
    }
    this._cable.set(l.id, why);
    return why;
  }
  peerOk(l, d) {
    const other = l.a.dev === d.id ? l.b : l.a;
    const od = this.dev.get(other.dev);
    if (!od || od.off) return false;
    if ((od.type === 'pc' || od.type === 'server') && od.cfg.ifDown) return false;
    if (od.type === 'router' && od.cfg.ifaces[other.port]?.disabled) return false;
    if ((od.type === 'switch' || od.type === 'ap') && od.cfg.ports[other.port]?.shutdown) return false;
    if (this.psecDown?.has(`${od.id}|${other.port}`)) return false;
    if (od.type === 'isp' && od.cfg.status === 'down') return false;
    return true;
  }
  isPhys(d, name) { return d.ports.some((p) => p.name === name); }
  routerIfaceKind(d, name) {
    if (d.l3sw && /^vlan\d+$/.test(name)) return 'svi';
    if (this.isPhys(d, name)) return 'ether';
    if (d.cfg.bridges.some((b) => b.name === name)) return 'bridge';
    if (d.cfg.vlans.some((v) => v.name === name)) return 'vlan';
    if (d.cfg.pppoe.some((p) => p.name === name)) return 'pppoe';
    if (this.pppoeSrv?.has(`${d.id}|${name}`)) return 'pppoe-in';
    if ((d.cfg.vrrps || []).some((v) => v.name === name)) return 'vrrp';
    if ((d.cfg.wg || []).some((v) => v.name === name)) return 'wg';
    return null;
  }
  ifaceRunning(d, name, depth = 0) {
    if (depth > 6) return false;
    const c = d.cfg;
    if (c.ifaces[name]?.disabled) return false;
    const kind = this.routerIfaceKind(d, name);
    if (kind === 'ether') return this.portUp(d, name);
    if (kind === 'bridge') { const ports = c.bridgePorts.filter((p) => p.bridge === name); return ports.length === 0 || ports.some((p) => this.ifaceRunning(d, p.iface, depth + 1)); }
    if (kind === 'vlan') { const v = c.vlans.find((x) => x.name === name); return v.disabled ? false : this.ifaceRunning(d, v.iface, depth + 1); }
    if (kind === 'pppoe') return !!this.pppoe.get(`${d.id}|${name}`);
    if (kind === 'pppoe-in') return true;
    if (kind === 'wg') return !(d.cfg.wg.find((v) => v.name === name)?.disabled); // RouterOS la muestra «running» aunque no haya handshake
    if (kind === 'vrrp') return !!this.fhrpMaster?.has(`${d.id}|vrrp:${name}`);
    if (kind === 'svi') return this.sviUp(d.real, Number(name.slice(4)));
    return false;
  }
  // Una SVI está "up/up" si existe, no está apagada y hay al menos un puerto activo en esa VLAN (como en IOS)
  sviUp(sw, vlan) {
    const s = sw.cfg.svis.find((x) => x.vlan === vlan);
    if (!s || s.shutdown || !vlanExists(sw, vlan)) return false;
    return sw.ports.some((p) => {
      const pc = sw.cfg.ports[p.name] || { mode: 'access', access: 1 };
      if (pc.routed || pc.shutdown) return false;
      const carries = pc.mode === 'trunk' ? vlanAllowed(pc.allowed, vlan) : (pc.access ?? 1) === vlan;
      return carries && this.portUp(sw, p.name);
    });
  }
  // Vista "router" de un switch multicapa con ip routing: el motor de capa 3 la trata igual que a un router
  l3view(d, force = false) {
    if (!d || d.type !== 'switch' || d.cfg.unmanaged || (!d.cfg.ipRouting && !force)) return null;
    if (this._l3.has(d.id)) return this._l3.get(d.id);
    const c = d.cfg;
    const addresses = []; const ifaces = {};
    for (const sv of c.svis) { const n = `vlan${sv.vlan}`; ifaces[n] = { disabled: !!sv.shutdown, helper: sv.helper, ospfCost: sv.ospfCost, bandwidth: sv.bandwidth, delay: sv.delay, ospfHello: sv.ospfHello, ospfDead: sv.ospfDead }; if (sv.address) addresses.push({ address: sv.address, iface: n }); }
    for (const [n, pc] of Object.entries(c.ports)) if (pc.routed) { ifaces[n] = { disabled: !!pc.shutdown, helper: pc.helper, ospfCost: pc.ospfCost, bandwidth: pc.bandwidth, delay: pc.delay, ospfHello: pc.ospfHello, ospfDead: pc.ospfDead }; if (pc.address) addresses.push({ address: pc.address, iface: n }); }
    const pv = { ...d, type: 'router', l3sw: true, real: d, cfg: { identity: c.hostname || d.name, ifaces, bridges: [], bridgePorts: [], bridgeVlans: [], vlans: [], lists: [], listMembers: [], addresses, routes: c.routes || [], dhcpClients: [], pppoe: [], pools: c.pools || [], dhcpServers: c.dhcpServers || [], dhcpNetworks: c.dhcpNetworks || [], filter: [], nat: [], addressLists: [], dns: { servers: [], allowRemote: false, static: [] }, acls: c.acls || {}, aclBind: c.aclBind || [], services: { ssh: true, telnet: true, www: true }, ospf: c.ospf, rip: c.rip, eigrp: c.eigrp } };
    this._l3.set(d.id, pv);
    return pv;
  }
  // Equipo de capa 3 (router o vista de switch multicapa) o null
  l3of(d) { return d?.type === 'router' ? d : this.l3view(d); }
  dynRouterId(d, proto) { return routerId(this, d, d.cfg[proto]); }
  routesOf(d) { const r = this.l3of(d); return r ? this.routes(r) : []; }
  stpBlocked(d, port, vlan) { const b = this.bundles?.get(`${d.id}|${port}`); return this.stp?.blocked.has(`${d.id}|${b ? b.primary : port}|${vlan}`) || false; }
  // miembro de un EtherChannel que no es el «principal»: spanning-tree ve el bundle como un solo puerto
  bundleSkip(d, port) { const b = this.bundles?.get(`${d.id}|${port}`); return !!b && b.primary !== port; }
  // ---------- EtherChannel ----------
  // Se arma si todos los miembros del grupo van al mismo switch y los modos son compatibles: on↔on, LACP
  // (active con active o passive) o PAgP (desirable con desirable o auto). Si no, los puertos quedan sueltos.
  computeBundles() {
    this.bundles = new Map(); this.bundleInfo = [];
    const ok = (a, b) => (a === 'on' && b === 'on') || (['active', 'passive'].includes(a) && ['active', 'passive'].includes(b) && (a === 'active' || b === 'active')) || (['desirable', 'auto'].includes(a) && ['desirable', 'auto'].includes(b) && (a === 'desirable' || b === 'desirable'));
    for (const d of this.topo.devices) {
      if (d.type !== 'switch') continue;
      const groups = new Map();
      for (const [pn, pc] of Object.entries(d.cfg.ports)) if (pc.channel) (groups.get(pc.channel.group) || groups.set(pc.channel.group, []).get(pc.channel.group)).push(pn);
      for (const [g, members] of groups) {
        const peers = members.map((pn) => { const l = linksOf(this.topo, d, pn).find((x) => x.up); if (!l) return null; const o = l.a.dev === d.id && l.a.port === pn ? l.b : l.a; return { pn, o, od: this.dev.get(o.dev), lid: l.id }; });
        const live = peers.filter((x) => x && this.portUp(d, x.pn));
        const info = { dev: d.id, group: g, members, up: [], state: 'down', why: '' };
        this.bundleInfo.push(info);
        if (!live.length) continue;
        const od = live[0].od;
        if (od?.type !== 'switch' || live.some((x) => x.od?.id !== od.id)) { info.why = 'los puertos no van todos al mismo switch'; info.state = 'suelto'; continue; }
        const mine = d.cfg.ports[members[0]].channel.mode;
        const theirs = live.map((x) => od.cfg.ports[x.o.port]?.channel);
        if (theirs.some((t) => !t) || new Set(theirs.map((t) => t.group)).size > 1) { info.why = `del otro lado (${od.name}) los puertos no están en el mismo channel-group`; info.state = 'suelto'; continue; }
        if (!ok(mine, theirs[0].mode)) { info.why = `modos incompatibles: ${mine} de este lado y ${theirs[0].mode} en ${od.name}`; info.state = 'suelto'; continue; }
        const up = live.map((x) => x.pn).sort();
        // el «principal» es el puerto del cable de menor id: los dos switches eligen el mismo cable
        const primary = [...live].sort((a, b) => String(a.lid).localeCompare(String(b.lid)))[0].pn;
        info.up = up; info.state = 'bundle'; info.peer = od.id;
        for (const pn of up) this.bundles.set(`${d.id}|${pn}`, { group: g, primary, members: up });
      }
    }
  }
  // ---------- port-security ----------
  // Cuenta los equipos que hay detrás de cada puerto de acceso con port-security. Si pasan el máximo (o no
  // coinciden con las MAC fijas): shutdown deja el puerto err-disabled; restrict y protect solo dejan pasar a los permitidos.
  computePortSecurity() {
    this.psecDown = new Set(); this.psecAllow = new Map(); this.psecInfo = new Map();
    const ends = (sw, port) => {
      const out = []; const seen = new Set([sw.id]); const front = [];
      for (const l of linksOf(this.topo, sw, port)) if (l.up) front.push(l.a.dev === sw.id && l.a.port === port ? l.b.dev : l.a.dev);
      while (front.length) {
        const id = front.shift(); if (seen.has(id)) continue; seen.add(id);
        const x = this.dev.get(id); if (!x || x.off) continue;
        if (x.type === 'switch' || x.type === 'ap' || x.type === 'hub') { for (const l of this.topo.links) if (l.up && (l.a.dev === id || l.b.dev === id)) front.push(l.a.dev === id ? l.b.dev : l.a.dev); continue; }
        out.push(x);
      }
      return out;
    };
    for (const d of this.topo.devices) {
      if (d.type !== 'switch') continue;
      for (const [pn, pc] of Object.entries(d.cfg.ports)) {
        const ps = pc.psec; if (!ps?.on || pc.mode === 'trunk' || pc.shutdown) continue;
        const behind = ends(d, pn);
        const norm = (m) => String(m).toLowerCase().replace(/[^0-9a-f]/g, '');
        const fixed = (ps.macs || []).map(norm);
        const macOf = (x) => norm(devMac(x, 'eth0'));
        let allowed = fixed.length ? behind.filter((x) => fixed.includes(macOf(x))) : [];
        const free = Math.max(0, (ps.max || 1) - allowed.length);
        allowed = [...allowed, ...behind.filter((x) => !allowed.includes(x)).slice(0, fixed.length && !ps.sticky ? 0 : free)];
        const extra = behind.filter((x) => !allowed.includes(x));
        this.psecInfo.set(`${d.id}|${pn}`, { behind: behind.map((x) => x.name), allowed: allowed.map((x) => x.name), violation: extra.length > 0, mode: ps.violation || 'shutdown' });
        if (!extra.length) continue;
        if ((ps.violation || 'shutdown') === 'shutdown') this.psecDown.add(`${d.id}|${pn}`);
        else this.psecAllow.set(`${d.id}|${pn}`, new Set(allowed.map((x) => x.id)));
      }
    }
  }
  // ¿El puerto está bloqueado por STP en todas las VLAN que transporta? (para la luz naranja)
  stpPortBlocked(d, port) { const st = this.stp?.ports.get(`${d.id}|${port}`); return !!st && st.length > 0 && st.every((x) => x.state === 'BLK'); }

  // ---------- capa 2 ----------
  // Devuelve Map(epKey -> { ep, path: [linkIds] }) con todo lo alcanzable en el dominio de broadcast.
  reach(ep) {
    const k = epKey(ep);
    if (this.reachCache.has(k)) return this.reachCache.get(k);
    const found = new Map();
    const visited = new Set();
    const q = [];
    const d0 = this.dev.get(ep.dev);
    const push = (fn, path) => q.push([fn, path]);
    const self = this;

    function record(dev, l3, path) { const e = { dev: dev.id, l3 }; const kk = epKey(e); if (!found.has(kk)) found.set(kk, { ep: e, path }); }
    function sendOut(dev, port, tag, path, excludeLink) {
      if (!self.portUp(dev, port)) return;
      for (const l of linksOf(self.topo, dev, port)) {
        if (!l.up || l.id === excludeLink) continue;
        const other = l.a.dev === dev.id && l.a.port === port ? l.b : l.a;
        const od = self.dev.get(other.dev);
        if (!od || !self.peerOk(l, dev)) continue;
        push(() => arrive(od, other.port, tag, [...path, l.id], l.id), null);
      }
    }
    function arrive(dev, port, tag, path, viaLink) {
      const key = `${dev.id}|${port}|${tag ?? 'u'}|${viaLink}`;
      if (visited.has(key)) return; visited.add(key);
      if (dev.type === 'pc' || dev.type === 'server' || dev.type === 'isp') { if (tag == null) record(dev, 'eth0', path); return; }
      if (dev.type === 'switch' || dev.type === 'ap') {
        const pc = dev.cfg.ports[port] || { mode: 'access', access: 1 };
        if (pc.shutdown) return;
        const pa = self.psecAllow.get(`${dev.id}|${port}`); if (pa && !pa.has(d0.id) && d0.id !== dev.id) return; // port-security restrict/protect
        if (pc.routed) { if (tag == null) record(dev, port, path); return; }
        let vlan;
        if (pc.mode === 'trunk') { vlan = tag ?? (pc.native ?? 1); if (!vlanAllowed(pc.allowed, vlan)) return; }
        else { if (tag != null) return; vlan = pc.access ?? 1; }
        if (!vlanExists(dev, vlan)) return; // un switch descarta las tramas de una VLAN que no tiene creada
        if (self.stpBlocked(dev, port, vlan)) return;
        return swForward(dev, vlan, port, path, viaLink);
      }
      if (dev.type === 'router') {
        const c = dev.cfg;
        const bp = c.bridgePorts.find((p) => p.iface === port && !p.disabled);
        if (bp) return bridgeIn(dev, bp.bridge, port, tag, path);
        if (tag == null) {
          const nat = c.vlans.find((v) => v.iface === port && v.native);
          record(dev, nat ? nat.name : port, path);
        } else {
          const v = c.vlans.find((x) => x.iface === port && x.vlanId === tag && !x.native);
          if (v && !v.disabled) record(dev, v.name, path);
        }
      }
    }
    function swForward(dev, vlan, ingress, path, viaLink) {
      const key = `${dev.id}|sw|${vlan}|${ingress}`;
      if (visited.has(key)) return; visited.add(key);
      const svi = dev.cfg.svis.find((s) => s.vlan === vlan && !s.shutdown);
      if (svi) record(dev, `vlan${vlan}`, path);
      const inCfg = dev.cfg.ports[ingress] || {};
      for (const p of dev.ports) {
        const pn = p.name;
        const pc = dev.cfg.ports[pn] || { mode: 'access', access: 1 };
        if (pc.shutdown || pc.routed) continue;
        if (pn === ingress && !multiLinkPort(dev, pn)) continue;
        if (self.stpBlocked(dev, pn, vlan)) continue;
        if (inCfg.protected && pc.protected && pn !== ingress) continue;
        if (pc.mode === 'trunk') { if (vlanAllowed(pc.allowed, vlan)) sendOut(dev, pn, vlan === (pc.native ?? 1) ? null : vlan, path, pn === ingress ? viaLink : null); }
        else if ((pc.access ?? 1) === vlan) sendOut(dev, pn, null, path, pn === ingress ? viaLink : null);
      }
    }
    function bridgeIn(dev, bname, ingress, tag, path) {
      const c = dev.cfg;
      const br = c.bridges.find((b) => b.name === bname);
      if (!br || c.ifaces[bname]?.disabled) return;
      const members = c.bridgePorts.filter((p) => p.bridge === bname && !p.disabled);
      if (!br.vlanFiltering) {
        const key = `${dev.id}|br|${bname}|${tag ?? 'u'}`;
        if (visited.has(key)) return; visited.add(key);
        if (ingress !== '@self') {
          if (tag == null) record(dev, bname, path);
          else { const v = c.vlans.find((x) => x.iface === bname && x.vlanId === tag); if (v) record(dev, v.name, path); }
        }
        for (const m of members) if (m.iface !== ingress) sendOut(dev, m.iface, tag, path);
        return;
      }
      const bpv = br.pvid ?? 1;
      const inPort = members.find((m) => m.iface === ingress);
      const vlan = tag ?? (ingress === '@self' ? bpv : (inPort?.pvid ?? 1));
      const rows = c.bridgeVlans.filter((r) => r.bridge === bname && r.vlanIds.includes(vlan));
      const tagged = new Set(rows.flatMap((r) => r.tagged));
      const untagged = new Set(rows.flatMap((r) => r.untagged));
      if (tag != null && ingress !== '@self' && !tagged.has(ingress)) return; // ingress filtering
      const key = `${dev.id}|br|${bname}|${vlan}`;
      if (visited.has(key)) return; visited.add(key);
      if (ingress !== '@self') {
        if (tagged.has(bname)) for (const v of c.vlans.filter((x) => x.iface === bname && x.vlanId === vlan && !x.disabled)) record(dev, v.name, path);
        if (vlan === bpv) record(dev, bname, path);
      }
      for (const m of members) {
        if (m.iface === ingress) continue;
        if (tagged.has(m.iface)) sendOut(dev, m.iface, vlan, path);
        else if (untagged.has(m.iface) || (m.pvid ?? 1) === vlan) sendOut(dev, m.iface, null, path);
      }
    }

    // Emisión desde el endpoint de origen
    if (d0) {
      if (d0.type === 'pc' || d0.type === 'server' || d0.type === 'isp') sendOut(d0, 'eth0', null, []);
      else if (d0.type === 'switch' || d0.type === 'ap') {
        if (/^vlan\d+$/.test(ep.l3)) { const vlan = Number(String(ep.l3).replace('vlan', '')); push(() => swForward(d0, vlan, '@svi', []), null); }
        else if (d0.cfg.ports[ep.l3]?.routed) sendOut(d0, ep.l3, null, []);
      }
      else if (d0.type === 'router') {
        const c = d0.cfg;
        const kind = this.routerIfaceKind(d0, ep.l3);
        if (kind === 'ether') {
          const bp = c.bridgePorts.find((p) => p.iface === ep.l3);
          if (!bp) sendOut(d0, ep.l3, null, []);
        } else if (kind === 'vlan') {
          const v = c.vlans.find((x) => x.name === ep.l3);
          if (v.native) sendOut(d0, v.iface, null, []);
          else if (this.routerIfaceKind(d0, v.iface) === 'bridge') push(() => bridgeIn(d0, v.iface, '@self', v.vlanId, []), null);
          else sendOut(d0, v.iface, v.vlanId, []);
        } else if (kind === 'bridge') push(() => bridgeIn(d0, ep.l3, '@self', null, []), null);
      }
    }
    let guard = 0;
    while (q.length && guard++ < 20000) { const [fn] = q.shift(); fn(); }
    found.delete(k);
    this.reachCache.set(k, found);
    return found;
  }

  // ---------- direcciones ----------
  hostIp(d) {
    if (d.type === 'pc' || d.type === 'server') {
      if (d.cfg.mode === 'dhcp') return this.leases.get(d.id) || null;
      const c = parseCidr(d.cfg.address);
      return c ? { address: d.cfg.address, ...c, gateway: d.cfg.gateway, dns: d.cfg.dns || [] } : null;
    }
    return null;
  }
  // Todas las IPs de un endpoint
  epIps(ep) {
    const d = this.dev.get(ep.dev);
    if (!d) return [];
    if (d.type === 'pc' || d.type === 'server') { const h = this.hostIp(d); return h ? [h.ip] : []; }
    if (d.type === 'isp') return [d.cfg.gateway];
    if (d.type === 'switch' || d.type === 'ap') { const s = d.cfg.svis.find((x) => `vlan${x.vlan}` === ep.l3); const c = parseCidr(s ? s.address : d.cfg.ports[ep.l3]?.routed ? d.cfg.ports[ep.l3].address : ''); return c ? [c.ip] : []; }
    if (d.type === 'router') return this.routerAddrs(d).filter((a) => a.iface === ep.l3).map((a) => a.ip);
    return [];
  }
  routerAddrs(d) {
    const out = [];
    for (const a of d.cfg.addresses) {
      if (a.disabled) continue; const c = parseCidr(a.address); if (!c || !this.ifaceRunning(d, a.iface)) continue;
      // la IP de una interfaz VRRP (solo en el master) se atiende por la interfaz física de abajo
      const v = (d.cfg.vrrps || []).find((x) => x.name === a.iface);
      if (v) out.push({ ...c, iface: v.iface, vrrp: v.name, kind: 'vrrp' }); else out.push({ ...c, iface: a.iface, kind: 'static' });
    }
    // HSRP / VRRP de Cisco: el router activo atiende la IP virtual (sin ruta conectada propia)
    for (const g of d.cfg.fhrp || []) {
      if (!g.vip || !this.fhrpMaster?.has(`${d.id}|${g.proto}:${g.iface}:${g.group}`)) continue;
      const base = out.find((a) => a.iface === g.iface && a.kind === 'static');
      out.push({ ...parseCidr(`${g.vip}/${base ? base.prefix : 32}`), iface: g.iface, kind: 'fhrp' });
    }
    for (const dc of d.cfg.dhcpClients) { const l = this.leases.get(`${d.id}|${dc.iface}`); if (l && this.ifaceRunning(d, dc.iface)) out.push({ ...parseCidr(l.address), iface: dc.iface, kind: 'dhcp' }); }
    for (const p of d.cfg.pppoe) { const s = this.pppoe.get(`${d.id}|${p.name}`); if (s) out.push({ ...parseCidr(s.ip + '/32'), iface: p.name, kind: 'pppoe', peer: s.gw }); }
    // lado servidor: cada sesión es una interfaz dinámica <pppoe-usuario> con local-address y el cliente como par
    for (const [k, t] of this.pppoeSrv || []) { if (k.startsWith(d.id + '|')) out.push({ ...parseCidr(t.local + '/32'), iface: t.iface, kind: 'pppoe', peer: t.remote }); }
    return out;
  }
  findIpInDomain(dom, ip) {
    for (const { ep, path } of dom.values()) if (this.epIps(ep).includes(ip)) return { ep, path };
    return null;
  }

  // ---------- compute: leases, PPPoE, rutas ----------
  compute() {
    this.reachCache.clear();
    this._cable = new Map();
    this._l3 = new Map();
    this.dyn = new Map();
    this.computePortSecurity();
    this.computeBundles();
    this.stp = computeStp(this);
    this.reachCache.clear();
    this.leases = new Map();
    this.pppoe = new Map();
    this.pppoeSrv = new Map();
    const srvUsed = new Map();
    this.leaseLog = [];
    const used = new Set();
    for (const d of this.topo.devices) if ((d.type === 'pc' || d.type === 'server') && d.cfg.mode !== 'dhcp') { const c = parseCidr(d.cfg.address); if (c) used.add(c.ip); }
    for (const d of this.topo.devices) if (d.type === 'router') for (const a of d.cfg.addresses) { const c = parseCidr(a.address); if (c) used.add(c.ip); }
    for (const d of this.topo.devices) if (d.type === 'switch' || d.type === 'ap') { for (const sv of d.cfg.svis) { const c = parseCidr(sv.address); if (c) used.add(c.ip); } for (const pc of Object.values(d.cfg.ports)) { const c = pc.routed && parseCidr(pc.address); if (c) used.add(c.ip); } }
    // PPPoE y DHCP de routers (contra ISP u otro servidor)
    for (const d of this.topo.devices) {
      if (d.type !== 'router') continue;
      for (const p of d.cfg.pppoe) {
        if (p.disabled || !this.portUp(d, p.iface)) continue;
        const dom = this.reach({ dev: d.id, l3: p.iface });
        for (const { ep } of dom.values()) {
          const isp = this.dev.get(ep.dev);
          if (isp?.type === 'isp' && isp.cfg.mode === 'pppoe' && isp.cfg.status !== 'down' && (!isp.cfg.pppoeUser || isp.cfg.pppoeUser === p.user)) {
            this.pppoe.set(`${d.id}|${p.name}`, { ip: isp.cfg.clientIp, gw: isp.cfg.gateway, isp: isp.id }); break;
          }
          // otro router (MikroTik) con /interface pppoe-server en esa interfaz y un /ppp secret que coincida
          if (isp?.type === 'router' && isp.id !== d.id && !isp.off) {
            const t = this.pppAuth(isp, ep.l3, p, srvUsed);
            if (t) { this.pppoe.set(`${d.id}|${p.name}`, { ip: t.remote, gw: t.local, srv: isp.id, srvIface: t.iface }); this.pppoeSrv.set(`${isp.id}|${t.iface}`, { ...t, client: d.id, clientIface: p.name }); break; }
          }
        }
      }
    }
    this.electFhrp();
    for (const d of this.topo.devices) {
      if (d.type !== 'router') continue;
      for (const dc of d.cfg.dhcpClients) {
        if (dc.disabled || !this.ifaceRunning(d, dc.iface)) continue;
        const l = this.dhcpFor({ dev: d.id, l3: dc.iface }, used, d.mac);
        if (l) this.leases.set(`${d.id}|${dc.iface}`, l);
      }
    }
    // ruteo dinámico (OSPF / RIP / EIGRP): necesita interfaces y leases de los routers
    this.dynInfo = dynamicRoutes(this);
    this.dyn = this.dynInfo.routes;
    // BGP va arriba del IGP: necesita las rutas conectadas, estáticas y del IGP para armar sesiones y resolver next-hops
    this.bgp = bgpRoutes(this);
    for (const [id, rs] of this.bgp.routes) this.dyn.set(id, [...(this.dyn.get(id) || []), ...rs]);
    this.reachCache.clear();
    // hosts DHCP
    for (const d of this.topo.devices) {
      if ((d.type !== 'pc' && d.type !== 'server') || d.cfg.mode !== 'dhcp') continue;
      if (!this.portUp(d, 'eth0')) continue;
      const l = this.dhcpFor({ dev: d.id, l3: 'eth0' }, used);
      if (l) this.leases.set(d.id, l);
    }
    this.wgEstablish();
  }
  dhcpFor(ep, used) {
    const dom = this.reach(ep);
    for (const { ep: e } of dom.values()) {
      const s0 = this.dev.get(e.dev);
      if (s0?.type === 'isp' && s0.cfg.mode === 'dhcp' && s0.cfg.status !== 'down') {
        const c = parseCidr(s0.cfg.network);
        return { address: `${s0.cfg.clientIp}/${c?.prefix ?? 30}`, ...parseCidr(`${s0.cfg.clientIp}/${c?.prefix ?? 30}`), gateway: s0.cfg.gateway, dns: ['8.8.8.8'], server: s0.name };
      }
      if (s0?.type === 'server' && s0.cfg.dhcp?.on && !s0.off) { const l = this.serverLease(s0, used, null); if (l) return l; continue; }
      const s = this.l3of(s0) || (s0?.type === 'switch' && s0.cfg.dhcpServers?.length ? this.l3view(s0, true) : null);
      if (!s) continue;
      const srv = s.cfg.dhcpServers.find((x) => x.iface === e.l3 && !x.disabled);
      if (!srv) continue;
      const myAddr = s.cfg.addresses.find((a) => a.iface === e.l3 && !a.disabled);
      return this.leaseFrom(s, srv, used, myAddr ? parseCidr(myAddr.address) : null);
    }
    // DHCP relay: una interfaz de capa 3 del dominio con ip helper-address reenvía el DISCOVER por unicast
    for (const { ep: e } of dom.values()) {
      const r = this.l3of(this.dev.get(e.dev));
      const helper = r?.cfg.ifaces[e.l3]?.helper;
      if (!helper) continue;
      const gi = this.routerAddrs(r).find((a) => a.iface === e.l3);
      if (!gi) continue;
      const srvHost = this.topo.devices.find((x) => x.type === 'server' && x.cfg.dhcp?.on && !x.off && this.hostIp(x)?.ip === helper);
      const S = srvHost ? null : this.ownerOfIp(helper);
      if (!S && !srvHost) return null;
      const sub = { trace: [], hops: [], conntrack: [] };
      const t = this.originate(r, { src: gi.ip, origSrc: gi.ip, dst: helper, proto: 'udp', sport: 67, dport: 67, ttl: 64, state: 'new' }, sub, 'dhcp');
      if (!t.delivered) return null;
      this.arpSeed = this.arpSeed || [];
      for (const h of sub.hops) if (h.nh) this.arpSeed.push(`${h.from}|${h.nh}`, `${h.to}|${this.epIps({ dev: h.from, l3: h.fromL3 })[0] || h.pkt?.src}`);
      if (srvHost) { const l = this.serverLease(srvHost, used, gi.ip); if (l) l.relay = r.name; return l; }
      const net = S.cfg.dhcpNetworks.find((n) => inNet(gi.ip, n.address));
      if (!net) return null;
      const srv = S.cfg.dhcpServers.find((x) => !x.disabled && (net.ciscoPool ? x.name === net.ciscoPool : rangeIps(S.cfg.pools.find((p) => p.name === x.pool)?.ranges || '').some((ip) => inNet(ip, net.address))));
      if (!srv) return null;
      const l = this.leaseFrom(S, srv, used, gi, net);
      if (l) l.relay = r.name;
      return l;
    }
    return null;
  }
  leaseFrom(s, srv, used, myC, forceNet) {
    const pool = s.cfg.pools.find((p) => p.name === srv.pool);
    const ipsPool = pool ? rangeIps(pool.ranges) : [];
    const net = forceNet || s.cfg.dhcpNetworks.find((n) => ipsPool[0] && inNet(ipsPool[0], n.address)) || s.cfg.dhcpNetworks.find((n) => myC && inNet(myC.ip, n.address));
    // RouterOS reparte desde el final del pool hacia abajo (verificado contra un CHR 7.24); IOS, desde el principio
    const free = (s.vendor === 'mikrotik' ? [...ipsPool].reverse() : ipsPool).find((ip) => !used.has(ip));
    if (!free) return null;
    used.add(free);
    const prefix = net ? parseCidr(net.address).prefix : (myC ? myC.prefix : 24);
    const gw = net?.gateway || (myC ? myC.ip : '');
    const dns = net?.dns ? String(net.dns).split(',').map((x) => x.trim()).filter(Boolean) : (s.cfg.dns.allowRemote && gw ? [gw] : (s.cfg.dns.servers || []));
    return { address: `${free}/${prefix}`, ...parseCidr(`${free}/${prefix}`), gateway: gw, dns, server: s.name };
  }
  // Pool del servicio DHCP de un servidor: el que corresponde a la red del relay (giaddr) o, sin relay, el de la red del servidor
  serverLease(srv, used, giaddr) {
    const h = this.hostIp(srv);
    const pools = srv.cfg.dhcp.pools || [];
    const net = (p) => parseCidr(`${p.start}/${prefixOf(p.mask)}`);
    const pool = pools.find((p) => { const c = net(p); return c && (giaddr ? inNet(giaddr, c) : h && inNet(h.ip, c)); });
    if (!pool) return null;
    const c = net(pool);
    let n = Math.max(ip2n(pool.start) >>> 0, c.net + 1), count = 0;
    while (count < Number(pool.max || 256) && n < c.bcast) { const ip = n2ip(n); if (!used.has(ip) && ip !== pool.gateway && ip !== h?.ip) { used.add(ip); return { address: `${ip}/${c.prefix}`, ...parseCidr(`${ip}/${c.prefix}`), gateway: pool.gateway || '', dns: pool.dns ? [pool.dns] : [], server: srv.name }; } n++; count++; }
    return null;
  }
  ownerOfIp(ip) {
    for (const d of this.topo.devices) { const r = this.l3of(d); if (r && this.routerAddrs(r).some((a) => a.ip === ip)) return r; }
    return null;
  }

  // ---------- rutas ----------
  routes(d) {
    const out = [];
    const addrs = this.routerAddrs(d);
    for (const a of addrs) {
      if (a.kind === 'pppoe' || a.kind === 'fhrp') continue;
      out.push({ dst: `${n2ip(a.net)}/${a.prefix}`, gateway: a.vrrp || a.iface, iface: a.iface, distance: 0, kind: 'C', active: true, scope: 10, connected: true });
    }
    for (const a of addrs.filter((x) => x.kind === 'pppoe')) out.push({ dst: `${a.peer}/32`, gateway: a.iface, iface: a.iface, distance: 0, kind: 'C', active: true, scope: 10, connected: true });
    for (const dc of d.cfg.dhcpClients) {
      const l = this.leases.get(`${d.id}|${dc.iface}`);
      if (l && dc.addDefaultRoute !== false && !dc.disabled) out.push({ dst: '0.0.0.0/0', gateway: l.gateway, nexthop: l.gateway, iface: dc.iface, distance: dc.distance ?? 1, kind: 'D', active: true, scope: 30, dyn: 'dhcp', checkGateway: dc.checkGateway });
    }
    for (const p of d.cfg.pppoe) {
      const s = this.pppoe.get(`${d.id}|${p.name}`);
      if (s && p.addDefaultRoute !== false) out.push({ dst: '0.0.0.0/0', gateway: p.name, iface: p.name, distance: p.distance ?? 1, kind: 'D', active: true, scope: 30, dyn: 'pppoe' });
    }
    // estáticas: se resuelven en dos pasadas (directas, luego recursivas)
    const statics = d.cfg.routes.filter((r) => !r.disabled).map((r) => ({ ...r, active: false, distance: Number(r.distance ?? 1), scope: Number(r.scope ?? 30), targetScope: Number(r.targetScope ?? 10), kind: 'S' }));
    const resolved = [];
    for (let pass = 0; pass < 3; pass++) {
      for (const r of statics) {
        if (resolved.includes(r)) continue;
        const g = r.gateway;
        if (!g) continue;
        if (!isIp(g)) { // gateway = interfaz
          if (this.ifaceRunning(d, g)) { r.iface = g; r.nexthop = null; r.active = true; resolved.push(r); }
          continue;
        }
        const base = [...out, ...resolved.filter((x) => x.active)];
        const conn = base.find((x) => x.connected && inNet(g, x.dst));
        if (conn) { r.iface = conn.iface; r.nexthop = g; r.recursive = false; r.active = true; resolved.push(r); continue; }
        if (pass > 0) {
          const cand = base.filter((x) => !x.connected && x.dst !== '0.0.0.0/0' && inNet(g, x.dst) && x.scope <= r.targetScope && x.active).sort((a, b) => parseCidr(b.dst).prefix - parseCidr(a.dst).prefix || a.distance - b.distance)[0];
          if (cand) { r.iface = cand.iface; r.nexthop = cand.nexthop ?? g; r.recursive = true; r.via = cand; r.active = true; resolved.push(r); }
        }
      }
    }
    for (const r of statics) {
      r.active = resolved.includes(r);
      if (!r.active) { r.reason = isIp(r.gateway) ? 'gateway inalcanzable' : 'interfaz caída'; continue; }
      if (r.checkGateway === 'ping') {
        const ok = this.gwResponds(d, r);
        if (!ok) { r.active = false; r.reason = 'check-gateway: el gateway no responde al ping'; continue; }
      }
      out.push(r);
    }
    for (const r of statics) if (!r.active) out.push(r);
    for (const r of this.dyn.get(d.id) || []) if (!out.some((x) => x.connected && x.dst === r.dst)) out.push({ ...r });
    // marcar cuál queda activa entre iguales (menor distancia)
    const best = new Map();
    for (const r of out) { if (!r.active) continue; const b = best.get(r.dst); if (!b || r.distance < b.distance) best.set(r.dst, r); }
    for (const r of out) r.selected = r.active && best.get(r.dst) === r;
    return out;
  }
  // ---------- VRRP / HSRP: elección del master (activo) ----------
  // Candidatos: routers con el mismo protocolo y número de grupo que se ven en capa 2. Gana la prioridad más alta
  // (en VRRP, el dueño de la IP virtual vale 255) y, si empatan, la IP más alta de la interfaz. Se toma el estado
  // estable con preempt: sin «standby preempt» un HSRP real puede quedarse con el que arrancó primero.
  fhrpCands(d) {
    const out = []; const c = d.cfg;
    const own = (iface) => c.addresses.filter((a) => a.iface === iface && !a.disabled).map((a) => parseCidr(a.address)).filter(Boolean);
    for (const v of c.vrrps || []) {
      if (v.disabled) continue;
      const vips = c.addresses.filter((a) => a.iface === v.name && !a.disabled).map((a) => parseCidr(a.address)?.ip).filter(Boolean);
      const mine = own(v.iface);
      out.push({ key: `vrrp:${v.name}`, proto: 'vrrp', group: v.vrid ?? 1, parent: v.iface, prio: vips.some((ip) => mine.some((m) => m.ip === ip)) ? 255 : (v.priority ?? 100), ip: mine[0]?.ip, vips });
    }
    for (const g of c.fhrp || []) {
      if (!g.vip) continue;
      const mine = own(g.iface);
      out.push({ key: `${g.proto}:${g.iface}:${g.group}`, proto: g.proto, group: g.group, parent: g.iface, prio: g.proto === 'vrrp' && mine.some((m) => m.ip === g.vip) ? 255 : (g.priority ?? 100), ip: mine[0]?.ip, vips: [g.vip] });
    }
    return out;
  }
  electFhrp() {
    this.fhrpMaster = new Set(); this.fhrpInfo = new Map();
    const all = [];
    for (const d of this.topo.devices) if (d.type === 'router' && !d.off) for (const x of this.fhrpCands(d)) if (this.ifaceRunning(d, x.parent)) all.push({ ...x, d });
    const better = (a, b) => a.prio !== b.prio ? a.prio > b.prio : ip2n(a.ip || '0.0.0.0') > ip2n(b.ip || '0.0.0.0');
    for (const x of all) {
      const dom = this.reach({ dev: x.d.id, l3: x.parent });
      const peers = all.filter((y) => y !== x && y.d.id !== x.d.id && y.proto === x.proto && y.group === x.group && [...dom.values()].some(({ ep }) => ep.dev === y.d.id && ep.l3 === y.parent));
      const master = peers.every((y) => better(x, y));
      if (master) this.fhrpMaster.add(`${x.d.id}|${x.key}`);
      const sorted = [x, ...peers].sort((a, b) => (better(a, b) ? -1 : 1));
      this.fhrpInfo.set(`${x.d.id}|${x.key}`, { state: master ? (x.proto === 'hsrp' ? 'Active' : 'Master') : (x.proto === 'hsrp' ? 'Standby' : 'Backup'), active: sorted[0]?.ip, standby: master ? sorted[1]?.ip || 'unknown' : (sorted[1] === x ? 'local' : sorted[1]?.ip), owner: x.prio === 255 });
    }
  }
  fhrpState(d, g) { return this.fhrpInfo?.get(`${d.id}|${g.proto}:${g.iface}:${g.group}`) || { state: 'Init' }; }
  // ---------- WireGuard ----------
  // Túnel entre dos interfaces cuyos peers se conocen por clave pública. Levanta si el lado que tiene endpoint
  // llega por UDP al listen-port del otro (pasando ruteo, NAT y firewall del camino). Sin persistent-keepalive el
  // lado sin endpoint no puede iniciar: RuteáLab supone que hubo tráfico desde el que sí lo tiene.
  wgFind(pub) {
    for (const o of this.topo.devices) { if (o.type !== 'router' || o.off) continue; for (const v of o.cfg.wg || []) if (!v.disabled && wgPublic(v.privateKey) === pub) return { o, v }; }
    return null;
  }
  wgEstablish() {
    this.wgTun = new Map();
    const peersOf = (d, w) => (d.cfg.wgPeers || []).map((p, i) => ({ p, i })).filter(({ p }) => p.iface === w.name && !p.disabled);
    for (const d of this.topo.devices) {
      if (d.type !== 'router' || d.off) continue;
      for (const w of d.cfg.wg || []) {
        if (w.disabled) continue;
        const myPub = wgPublic(w.privateKey);
        for (const { p, i } of peersOf(d, w)) {
          if (this.wgTun.has(`${d.id}|${i}`)) continue;
          const f = this.wgFind(p.publicKey); if (!f || f.o.id === d.id) continue;
          const back = peersOf(f.o, f.v).find(({ p: q }) => q.publicKey === myPub); if (!back) continue;
          const q = back.p;
          // el handshake tiene que llegar al otro router (directo o por un dst-nat) y volver
          const hs = (a, b, ep, port) => { if (!ep) return false; const r = this.test(a.id, ep, { proto: 'udp', port: Number(port) }); return r.ok && (r.at?.dev ?? b.id) === b.id; };
          const try1 = hs(d, f.o, p.endpoint, p.endpointPort || f.v.listenPort || 13231);
          const try2 = !try1 && hs(f.o, d, q.endpoint, q.endpointPort || w.listenPort || 13231);
          if (!try1 && !try2) continue;
          this.wgTun.set(`${d.id}|${i}`, { dev: d.id, iface: w.name, peer: p, rdev: f.o.id, riface: f.v.name, rpeer: q });
          this.wgTun.set(`${f.o.id}|${back.i}`, { dev: f.o.id, iface: f.v.name, peer: q, rdev: d.id, riface: w.name, rpeer: p });
        }
      }
    }
  }
  wgOut(d, iface, pkt, run, dir) {
    const inAllowed = (list, ip) => (list || []).map((x) => parseCidr(x.includes('/') ? x : x + '/32')).filter(Boolean).filter((c) => inNet(ip, c)).sort((a, b) => b.prefix - a.prefix)[0];
    const cands = (d.cfg.wgPeers || []).map((p, i) => ({ p, i, m: p.iface === iface && !p.disabled ? inAllowed(p.allowed, pkt.dst) : null })).filter((x) => x.m).sort((a, b) => b.m.prefix - a.m.prefix);
    if (!cands.length) return { reason: `${d.name}: ningún peer de ${iface} tiene ${pkt.dst} en allowed-address (WireGuard descarta el paquete)` };
    const t = this.wgTun.get(`${d.id}|${cands[0].i}`);
    if (!t) return { reason: `${d.name}: el túnel WireGuard ${iface} no hizo handshake con el peer (¿clave pública, endpoint, puerto UDP o firewall del otro lado?)` };
    const o = this.dev.get(t.rdev);
    if (!inAllowed(t.rpeer.allowed, pkt.src)) return { reason: `${o.name}: llega por ${t.riface} con origen ${pkt.src}, que no está en allowed-address del peer: WireGuard lo descarta` };
    run.trace.push({ dev: d.name, msg: `WireGuard: cifra hacia ${o.name} por ${iface}`, level: 'info' });
    run.hops.push({ links: [], dir, from: d.id, to: o.id, toL3: t.riface, tunnel: true, pkt: snap(pkt), tr: run.trace.length });
    return this.routerIn(o, t.riface, pkt, run, dir);
  }
  // RouterOS como servidor PPPoE: busca el servidor en esa interfaz, valida usuario/clave contra /ppp secret
  // y arma las direcciones con el secret o, si no las tiene, con su perfil (local-address / remote-address)
  pppAuth(srv, l3, p, used) {
    const c = srv.cfg;
    const ps = (c.pppoeServers || []).find((x) => !x.disabled && x.iface === l3);
    if (!ps || (ps.serviceName && p.serviceName && ps.serviceName !== p.serviceName)) return null;
    const sec = (c.pppSecrets || []).find((x) => !x.disabled && x.name === p.user && (!x.service || x.service === 'any' || x.service === 'pppoe'));
    if (!sec || (sec.password ?? '') !== (p.password ?? '')) return null;
    const prof = (c.pppProfiles || []).find((x) => x.name === (sec.profile || ps.profile || 'default')) || {};
    const iface = `<pppoe-${sec.name}>`;
    if (this.pppoeSrv.has(`${srv.id}|${iface}`)) return null; // ese usuario ya tiene una sesión abierta
    const pick = (v) => {
      if (!v) return null;
      if (isIp(v)) return v;
      const pool = c.pools.find((x) => x.name === v); if (!pool) return null;
      const k = `${srv.id}|${v}`; const u = used.get(k) || new Set(); used.set(k, u);
      const ips = rangeIps(pool.ranges).reverse(); // RouterOS reparte el pool desde el final, como en el DHCP
      const ip = ips.find((x) => !u.has(x)); if (ip) u.add(ip); return ip || null;
    };
    const local = pick(sec.localAddress || prof.localAddress);
    const remote = pick(sec.remoteAddress || prof.remoteAddress);
    if (!local || !remote) return null;
    return { iface, local, remote, user: sec.name };
  }
  gwResponds(d, r) {
    // ping al gateway: si es directo, que exista y responda; si es recursivo, que la salida tenga internet
    const nh = r.recursive ? r.via.nexthop : r.gateway;
    const dom = this.reach({ dev: d.id, l3: r.iface });
    if (this.routerIfaceKind(d, r.iface) === 'pppoe') {
      const s = this.pppoe.get(`${d.id}|${r.iface}`);
      if (!r.recursive) return !!s;
      if (s && s.isp) { const isp = this.dev.get(s.isp); return isp && isp.cfg.status === 'ok' && !isPrivate(r.gateway); }
      if (!s) return false;
      if (this._cg) return true;
      this._cg = true;
      try { return this.test(d.id, r.gateway).ok; } finally { this._cg = false; }
    }
    if (this.routerIfaceKind(d, r.iface) === 'pppoe-in') return !r.recursive || this.test(d.id, r.gateway).ok;
    const hit = this.findIpInDomain(dom, nh);
    if (!hit) return false;
    const t = this.dev.get(hit.ep.dev);
    if (!r.recursive) {
      if (t.type === 'isp') return t.cfg.status !== 'down';
      if ((t.real || t).off) return false;
      if ((t.type === 'pc' || t.type === 'server') && t.cfg.icmp === false) return false;
      // un router que filtra el ping en esa interfaz (ACL de entrada de Cisco) no responde aunque el cable esté enchufado
      const T = this.l3of(t);
      if (T?.cfg?.aclBind?.length) {
        const src = this.routerAddrs(d).find((a) => a.iface === r.iface)?.ip;
        const ck = this.aclCheck(T, hit.ep.l3, 'in', { proto: 'icmp', src, dst: nh, state: 'new' });
        if (ck && !ck.permit) return false;
      }
      return true;
    }
    if (t.type === 'isp') return t.cfg.status === 'ok' && !isPrivate(r.gateway);
    // gateway recursivo detrás de otro router (las «sondas» 1.1.1.1 / 8.8.8.8): se hace el ping de verdad, como RouterOS.
    // Mientras dura, las demás verificaciones se dan por buenas para no entrar en un bucle.
    if (this._cg) return true;
    this._cg = true;
    try { return this.test(d.id, r.gateway).ok; } finally { this._cg = false; }
  }
  lookup(d, ip, routes = this.routes(d)) {
    let best = null;
    for (const r of routes) {
      if (!r.selected) continue;
      const c = parseCidr(r.dst);
      if (!inNet(ip, c)) continue;
      if (!best || c.prefix > parseCidr(best.dst).prefix || (c.prefix === parseCidr(best.dst).prefix && r.distance < best.distance)) best = r;
    }
    return best;
  }

  // ---------- firewall ----------
  inList(d, list, iface) {
    if (list === 'all') return true;
    if (list === 'none') return false;
    const members = d.cfg.listMembers.filter((m) => m.list === list).map((m) => m.iface);
    if (members.includes(iface)) return true;
    // miembros que son listas (include) no soportado; bridge members: un puerto del bridge cuenta para el bridge
    return false;
  }
  ruleMatch(d, r, pkt, ctx) {
    const neg = (v, fn) => { if (v == null || v === '') return true; const s = String(v); return s.startsWith('!') ? !fn(s.slice(1)) : fn(s); };
    if (r.disabled) return false;
    if (!neg(r.srcAddress, (v) => matchAddr(pkt.src, v))) return false;
    if (!neg(r.dstAddress, (v) => matchAddr(pkt.dst, v))) return false;
    if (!neg(r.protocol, (v) => v === pkt.proto || (v === '6' && pkt.proto === 'tcp') || (v === '17' && pkt.proto === 'udp') || (v === '1' && pkt.proto === 'icmp'))) return false;
    if (r.dstPort && !neg(r.dstPort, (v) => matchPorts(pkt.dport, v))) return false;
    if (r.srcPort && !neg(r.srcPort, (v) => matchPorts(pkt.sport, v))) return false;
    if (!neg(r.inInterface, (v) => v === ctx.inIface || v === ctx.inPhys || v === ctx.inBridge)) return false;
    if (!neg(r.outInterface, (v) => v === ctx.outIface || v === ctx.outPhys)) return false;
    // NAT de Cisco: traduce solo de una interfaz «ip nat inside» a una «outside» (o al revés), y el PAT solo lo que permite su ACL
    const side = r.ciscoSide || (r.ciscoList ? 'in2out' : null);
    if (side) {
      const cn = d.cfg.ciscoNat || { inside: [], outside: [] };
      if (side === 'in2out' && !(cn.inside.includes(ctx.inIface) && cn.outside.includes(ctx.outIface))) return false;
      if (side === 'out2in' && !cn.outside.includes(ctx.inIface)) return false;
    }
    if (r.ciscoList && !this.aclPermits(d, r.ciscoList, pkt)) return false;
    if (!neg(r.inInterfaceList, (v) => this.inList(d, v, ctx.inIface))) return false;
    if (!neg(r.outInterfaceList, (v) => this.inList(d, v, ctx.outIface))) return false;
    if (!neg(r.srcAddressList, (v) => d.cfg.addressLists.some((a) => a.list === v && matchAddr(pkt.src, a.address)))) return false;
    if (!neg(r.dstAddressList, (v) => d.cfg.addressLists.some((a) => a.list === v && matchAddr(pkt.dst, a.address)))) return false;
    if (r.connectionState) { const st = String(r.connectionState).replace(/^!/, '').split(',').map((s) => s.trim()); const hit = st.includes(pkt.state) || (pkt.state === 'established' && st.includes('related') && pkt.related); if (String(r.connectionState).startsWith('!') ? hit : !hit) return false; }
    if (r.connectionNatState) { const want = String(r.connectionNatState).replace(/^!/, ''); const has = want === 'dstnat' ? !!pkt.dstnat : want === 'srcnat' ? !!pkt.srcnat : false; if (String(r.connectionNatState).startsWith('!') ? has : !has) return false; }
    return true;
  }
  runChain(d, chain, pkt, ctx, depth = 0) {
    if (depth > 8) return { action: 'accept' };
    const rules = d.cfg.filter;
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      if (r.chain !== chain) continue;
      if (!this.ruleMatch(d, r, pkt, ctx)) continue;
      const a = r.action || 'accept';
      if (a === 'accept' || a === 'fasttrack-connection') return { action: 'accept', rule: i, r };
      if (a === 'drop' || a === 'reject' || a === 'tarpit') return { action: a, rule: i, r };
      if (a === 'jump' && r.jumpTarget) { const res = this.runChain(d, r.jumpTarget, pkt, ctx, depth + 1); if (res.action !== 'return') return res; }
      if (a === 'return') return { action: 'return' };
      // log / passthrough / add-*-to-address-list: siguen
    }
    return { action: depth ? 'return' : 'accept', implicit: true };
  }
  aclCheck(d, iface, dir, pkt) {
    const b = d.cfg.aclBind.find((x) => x.iface === iface && x.dir === dir);
    if (!b) return null;
    const acl = d.cfg.acls[b.acl];
    if (!acl) return null;
    return { ...this.aclEval(acl, pkt), acl: b.acl };
  }
  aclPermits(d, name, pkt) { const acl = d.cfg.acls?.[name]; return !!acl && this.aclEval(acl, pkt).permit; }
  aclEval(acl, pkt) {
    for (let i = 0; i < acl.length; i++) {
      const e = acl[i];
      if (e.proto && e.proto !== 'ip' && e.proto !== pkt.proto) continue;
      if (!aclAddr(pkt.src, e.src)) continue;
      if (e.dst !== undefined && !aclAddr(pkt.dst, e.dst)) continue;
      if (e.sport && !matchPorts(pkt.sport, e.sport)) continue;
      if (e.dport && !matchPorts(pkt.dport, e.dport)) continue;
      if (e.sportNeq != null && pkt.sport === e.sportNeq) continue;
      if (e.dportNeq != null && pkt.dport === e.dportNeq) continue;
      // tipo ICMP: «echo» es el pedido del ping, «echo-reply» la respuesta, «time-exceeded» lo que devuelve un router al traceroute
      if (e.icmpType && (pkt.proto !== 'icmp' || icmpKind(pkt) !== ({ 'ttl-exceeded': 'time-exceeded', traceroute: 'time-exceeded' }[e.icmpType] || e.icmpType))) continue;
      if (e.established && !(pkt.proto === 'tcp' && pkt.state === 'established')) continue;
      return { permit: e.action === 'permit', line: i, e };
    }
    return { permit: false, implicit: true };
  }
  natRun(d, chain, pkt, ctx) {
    for (let i = 0; i < d.cfg.nat.length; i++) {
      const r = d.cfg.nat[i];
      if (r.chain !== chain || r.disabled) continue;
      if (!this.ruleMatch(d, r, pkt, ctx)) continue;
      return { r, i };
    }
    return null;
  }

  // ---------- paquetes ----------
  // Prueba completa: ida + vuelta. kind: 'icmp' | 'tcp' | 'udp'
  test(srcDevId, dst, { proto = 'icmp', port, srcIface } = {}) {
    if (isIp6(dst)) { // IPv6: motor aparte (sin firewall ni NAT), mismo formato de resultado
      const r = test6(this, srcDevId, dst);
      return { ...r, status: r.ok ? 'ok' : 'fail', trace: [{ dev: this.dev.get(srcDevId)?.name, msg: `IPv6 hacia ${dst}`, level: 'info' }], conntrack: [], hops: [...r.hops.map((h) => ({ ...h, dir: 'req', pkt: { reply: false } })), ...r.back.map((h) => ({ ...h, dir: 'rep', pkt: { reply: true } }))] };
    }
    const run = { trace: [], hops: [], conntrack: [], ok: false };
    const src = this.dev.get(srcDevId);
    if (!src) return { ...run, reason: 'Equipo de origen inexistente' };
    let dstIp = dst;
    if (!isIp(dst)) {
      const r = this.resolve(src, dst, run);
      if (!r.ip) { run.reason = r.reason; run.status = 'fail'; return run; }
      dstIp = r.ip;
      run.trace.push({ dev: src.name, msg: `DNS: ${dst} → ${dstIp}`, level: 'info' });
    }
    const pkt = { src: null, dst: dstIp, proto, dport: proto === 'icmp' ? undefined : Number(port), sport: proto === 'icmp' ? undefined : 49152 + (Math.abs(hash(srcDevId + dst)) % 10000), ttl: 64, state: 'new' };
    const res = this.originate(src, pkt, run, 'req', srcIface);
    run.dstIp = dstIp;
    run.srcIp = pkt.origSrc;
    if (res.pkt) run.seenSrc = res.pkt.src; // con qué IP de origen le llega al destino (después de NAT)
    run.at = res.at;
    if (!res.delivered) { run.status = 'fail'; run.reason = res.reason; return run; }
    if (res.closed) { run.status = 'closed'; run.reason = res.reason; }
    // vuelta
    const rpkt = { src: res.pkt.dst, dst: res.pkt.src, proto, dport: res.pkt.sport, sport: res.pkt.dport, ttl: 64, state: 'established', reply: true, closedReply: res.closed };
    const back = this.originateFrom(res.at, rpkt, run, 'rep');
    if (!back.delivered) { run.status = 'fail'; run.reason = `La ida llega, pero la respuesta no vuelve: ${back.reason}`; return run; }
    if (back.pkt.dst !== pkt.origSrc) { run.status = 'fail'; run.reason = 'La respuesta vuelve a otra IP (NAT asimétrico)'; return run; }
    if (!res.closed) { run.status = 'ok'; run.ok = true; run.reason = proto === 'icmp' ? 'Responde al ping' : `${proto.toUpperCase()} ${port} abierto`; }
    return run;
  }

  // Prueba desde un cliente externo de internet hacia una IP pública del laboratorio (port-forwarding)
  testFromInternet(dstIp, { proto = 'tcp', port } = {}) {
    const run = { trace: [], hops: [], conntrack: [], ok: false, dstIp };
    const pkt = { src: EXT_CLIENT, dst: dstIp, proto, dport: proto === 'icmp' ? undefined : Number(port), sport: proto === 'icmp' ? undefined : 61000, ttl: 64, state: 'new' };
    const isp = this.topo.devices.find((x) => x.type === 'isp' && x.cfg.clientIp === dstIp);
    if (!isp) return { ...run, status: 'fail', reason: `${dstIp} no es la IP pública de ningún ISP del laboratorio` };
    if (isp.cfg.status !== 'ok') return { ...run, status: 'fail', reason: `${isp.name} no está operativo` };
    run.trace.push({ dev: 'Internet', msg: `Cliente externo ${EXT_CLIENT} → ${dstIp}${pkt.dport ? ':' + pkt.dport : ''}`, level: 'info' });
    run.hops.push({ links: [], dir: 'req', from: 'internet', to: isp.id, internet: true, pkt: snap(pkt), tr: run.trace.length });
    const res = this.ispToCustomer(isp, pkt, run, 'req');
    if (!res.delivered) return { ...run, status: 'fail', reason: res.reason };
    const rpkt = { src: res.pkt.dst, dst: res.pkt.src, proto, dport: res.pkt.sport, sport: res.pkt.dport, ttl: 64, state: 'established', reply: true };
    const back = this.originateFrom(res.at, rpkt, run, 'rep');
    if (!back.delivered) return { ...run, status: 'fail', reason: `La ida llega, pero la respuesta no vuelve: ${back.reason}` };
    if (res.closed) return { ...run, status: 'closed', reason: res.reason };
    return { ...run, status: 'ok', ok: true, reason: 'Accesible desde internet' };
  }

  // Salida desde un equipo (host, router, switch)
  originate(dev, pkt, run, dir, srcIface) {
    if (dev.type === 'pc' || dev.type === 'server') {
      const h = this.hostIp(dev);
      if (!h) return { reason: dev.cfg.mode === 'dhcp' ? `${dev.name} no obtuvo IP por DHCP (¿VLAN o servidor DHCP?)` : `${dev.name} no tiene IP` };
      pkt.src = pkt.src || h.ip; pkt.origSrc = pkt.origSrc || pkt.src;
      run.trace.push({ dev: dev.name, msg: `Sale ${fmtPkt(pkt)}`, level: 'info' });
      if (pkt.dst === h.ip) return this.deliver({ dev: dev.id, l3: 'eth0' }, pkt, run, dir);
      const local = inNet(pkt.dst, h);
      const nh = local ? pkt.dst : h.gateway;
      if (!nh) return { reason: `${dev.name}: el destino no está en su red y no tiene gateway` };
      if (!local && !inNet(nh, h)) return { reason: `${dev.name}: el gateway ${nh} no está en su red (${h.cidr})` };
      return this.l2hop(dev, { dev: dev.id, l3: 'eth0' }, nh, pkt, run, dir);
    }
    if ((dev.type === 'switch' || dev.type === 'ap') && this.l3view(dev)) return this.routerOut(this.l3view(dev), pkt, run, dir, { local: true, srcIface });
    if (dev.type === 'switch' || dev.type === 'ap') {
      const s = dev.cfg.svis.map((x) => ({ x, c: parseCidr(x.address) })).find((o) => o.c);
      if (!s) return { reason: `${dev.name} no tiene IP de gestión` };
      pkt.src = pkt.src || s.c.ip; pkt.origSrc = pkt.origSrc || pkt.src;
      const ep = { dev: dev.id, l3: `vlan${s.x.vlan}` };
      const local = inNet(pkt.dst, s.c);
      const nh = local ? pkt.dst : dev.cfg.defaultGateway;
      if (!nh) return { reason: `${dev.name}: sin default-gateway` };
      return this.l2hop(dev, ep, nh, pkt, run, dir);
    }
    if (dev.type === 'router') return this.routerOut(dev, pkt, run, dir, { local: true, srcIface });
    if (dev.type === 'isp') return { reason: 'Elegí un equipo de la red como origen' };
    return { reason: 'Origen no soportado' };
  }
  // Respuesta desde donde terminó la ida
  originateFrom(at, pkt, run, dir) {
    if (at.kind === 'internet') return this.fromInternet(pkt, run, dir, at);
    if (at.kind === 'ispgw') { const isp = this.dev.get(at.dev); return this.ispToCustomer(isp, pkt, run, dir); }
    const d = this.dev.get(at.dev);
    if (d.type === 'router') return this.routerOut(d, pkt, run, dir, { local: true });
    return this.originate(d, pkt, run, dir);
  }

  l2hop(fromDev, fromEp, nhIp, pkt, run, dir) {
    const dom = this.reach(fromEp);
    const hit = this.findIpInDomain(dom, nhIp);
    if (!hit) { run.arpFail = { from: fromDev.id, l3: fromEp.l3, nh: nhIp, path: [], pkt: snap(pkt), tr: run.trace.length }; }
    if (!hit) return { reason: `${fromDev.name}: ARP sin respuesta para ${nhIp} (nadie con esa IP en el dominio de broadcast — revisá VLAN, troncal o cable)` };
    run.hops.push({ links: hit.path, dir, from: fromDev.id, to: hit.ep.dev, fromL3: fromEp.l3, toL3: hit.ep.l3, nh: nhIp, pkt: snap(pkt), tr: run.trace.length });
    return this.deliver(hit.ep, pkt, run, dir);
  }

  deliver(ep, pkt, run, dir) {
    const d = this.dev.get(ep.dev);
    if (d.type === 'pc' || d.type === 'server') {
      const h = this.hostIp(d);
      if (!h || h.ip !== pkt.dst) return { reason: `${d.name} recibió un paquete que no es para él y no rutea` };
      return this.serviceAt(d, pkt, run, { kind: 'host', dev: d.id }, d.cfg.services || [], d.cfg.icmp !== false);
    }
    if (d.type === 'switch' || d.type === 'ap') {
      const pv = this.l3view(d);
      if (pv) return this.routerIn(pv, ep.l3, pkt, run, dir);
      if (!this.epIps(ep).includes(pkt.dst)) return { reason: `${d.name} no rutea${isL3Switch(d) && !this.epIps(ep).includes(pkt.dst) ? ' (falta «ip routing» en el switch multicapa)' : ''}` };
      return this.serviceAt(d, pkt, run, { kind: 'host', dev: d.id }, [22, 23, 80], true);
    }
    if (d.type === 'isp') return this.atIsp(d, pkt, run, dir);
    if (d.type === 'router') return this.routerIn(d, ep.l3, pkt, run, dir);
    return { reason: 'Destino desconocido' };
  }
  serviceAt(d, pkt, run, at, services, icmp) {
    if (pkt.reply) { run.trace.push({ dev: d.name, msg: `Recibe la respuesta`, level: 'ok' }); return { delivered: true, pkt, at }; }
    // firewall de la PC (Desktop → Firewall, como Packet Tracer): reglas en orden; encendido, lo que no se permite se bloquea
    const fw = at.kind === 'host' ? d.cfg?.hostFw : null;
    if (fw?.on) {
      const i = (fw.rules || []).findIndex((r) => hostFwMatch(r, pkt));
      if (i < 0 || fw.rules[i].action !== 'allow') { run.trace.push({ dev: d.name, msg: i < 0 ? 'Firewall de la PC: ninguna regla lo permite, se descarta' : `Firewall de la PC: la regla ${i + 1} lo descarta`, level: 'err' }); return { reason: `${d.name}: su firewall lo bloquea${i < 0 ? ' (ninguna regla lo permite)' : ` (regla ${i + 1})`}` }; }
    }
    if (pkt.proto === 'icmp') {
      if (!icmp) return { reason: `${d.name} no responde ICMP` };
      run.trace.push({ dev: d.name, msg: 'Recibe el echo request y responde', level: 'ok' });
      return { delivered: true, pkt, at };
    }
    const open = services.map(Number).includes(pkt.dport);
    run.trace.push({ dev: d.name, msg: open ? `Puerto ${pkt.proto}/${pkt.dport} abierto` : `Puerto ${pkt.proto}/${pkt.dport} cerrado (${pkt.proto === 'tcp' ? 'responde RST' : 'ICMP puerto inalcanzable'})`, level: open ? 'ok' : 'warn' });
    return { delivered: true, pkt, at, closed: !open, reason: open ? '' : `Llega a ${d.name} pero el puerto ${pkt.dport} está cerrado` };
  }

  routerIn(d, inIface, pkt, run, dir) {
    if (--pkt.ttl <= 0) return { reason: `${d.name}: TTL agotado (posible loop de ruteo)` };
    const ctx = { inIface, inPhys: this.physOf(d, inIface), inBridge: this.bridgeOf(d, inIface) };
    // des-NAT de respuestas
    if (pkt.state === 'established') {
      for (const ct of run.conntrack) {
        if (ct.dev !== d.id) continue;
        if (ct.snat && pkt.dst === ct.snat.to && (pkt.dport === ct.snat.toPort || pkt.proto === 'icmp')) { run.trace.push({ dev: d.name, msg: `Des-NAT: destino ${pkt.dst} → ${ct.snat.from}`, level: 'info' }); pkt.dst = ct.snat.from; pkt.dport = ct.snat.fromPort; }
        if (ct.dnat && pkt.src === ct.dnat.to && (pkt.sport === ct.dnat.toPort || pkt.proto === 'icmp')) { run.trace.push({ dev: d.name, msg: `Des-DNAT: origen ${pkt.src} → ${ct.dnat.from}`, level: 'info' }); pkt.src = ct.dnat.from; pkt.sport = ct.dnat.fromPort; }
      }
    }
    // dstnat
    let ct = null;
    if (pkt.state === 'new') {
      const m = this.natRun(d, 'dstnat', pkt, ctx);
      if (m && (m.r.action === 'dst-nat' || m.r.action === 'redirect')) {
        const to = m.r.action === 'redirect' ? this.addrOn(d, inIface) : (m.r.toAddresses || pkt.dst);
        const toPort = m.r.toPorts ? Number(m.r.toPorts) : pkt.dport;
        ct = { dev: d.id, dnat: { from: pkt.dst, fromPort: pkt.dport, to, toPort } };
        run.trace.push({ dev: d.name, msg: `dstnat (regla nat #${m.i}): ${pkt.dst}${pkt.dport ? ':' + pkt.dport : ''} → ${to}${toPort ? ':' + toPort : ''}`, level: 'info' });
        pkt.dst = to; pkt.dport = toPort; pkt.dstnat = true;
      }
    }
    const mine = this.routerAddrs(d).map((a) => a.ip);
    if (mine.includes(pkt.dst)) {
      // chain input
      const acl = this.aclCheck(d, inIface, 'in', pkt);
      if (acl && !acl.permit) return { reason: `${d.name}: ACL ${acl.acl} (in en ${inIface}) ${acl.implicit ? 'deny implícito' : 'línea ' + (acl.line + 1)} descarta` };
      const fw = this.runChain(d, 'input', pkt, ctx);
      if (fw.action !== 'accept') return { reason: `${d.name}: firewall input regla #${fw.rule} (${fw.action})${fw.r?.comment ? ' «' + fw.r.comment + '»' : ''}` };
      if (fw.rule != null) run.trace.push({ dev: d.name, msg: `firewall input: aceptado por regla #${fw.rule}${fw.r?.comment ? ' «' + fw.r.comment + '»' : ''}`, level: 'info' });
      if (ct) run.conntrack.push(ct);
      const svc = [];
      const s = d.cfg.services || {};
      if (s.ssh) svc.push(22); if (s.telnet) svc.push(23); if (s.www) svc.push(80); if (s.winbox) svc.push(8291);
      if (d.cfg.dns?.allowRemote) svc.push(53);
      for (const w of d.cfg.wg || []) if (!w.disabled) svc.push(w.listenPort || 13231);
      if (d.cfg.bgp?.as) svc.push(179);
      return this.serviceAt(d, pkt, run, { kind: 'host', dev: d.id }, svc, true);
    }
    return this.routerOut(d, pkt, run, dir, { inIface, ctx, ct });
  }
  physOf(d, iface) { const v = d.cfg.vlans.find((x) => x.name === iface); return v ? v.iface : iface; }
  bridgeOf(d, iface) { const b = d.cfg.bridgePorts.find((x) => x.iface === iface); return b ? b.bridge : undefined; }
  addrOn(d, iface) { return this.routerAddrs(d).find((a) => a.iface === iface)?.ip; }

  routerOut(d, pkt, run, dir, { inIface, ctx = {}, ct = null, local = false, srcIface } = {}) {
    const routes = this.routes(d);
    const r = this.lookup(d, pkt.dst, routes);
    if (!r) return { reason: `${d.name}: sin ruta hacia ${pkt.dst} (ICMP red inalcanzable)` };
    const outIface = r.iface;
    if (local && !pkt.src) pkt.src = (srcIface && this.addrOn(d, srcIface)) || this.addrOn(d, outIface) || this.routerAddrs(d)[0]?.ip;
    if (local) pkt.origSrc = pkt.origSrc || pkt.src;
    const fctx = { ...ctx, outIface, outPhys: this.physOf(d, outIface) };
    run.trace.push({ dev: d.name, msg: `${local ? 'Origina' : 'Rutea'} ${fmtPkt(pkt)} por ${outIface}${r.dst === '0.0.0.0/0' ? ' (ruta por defecto' + (r.distance ? `, distancia ${r.distance}` : '') + ')' : ` (ruta ${r.dst})`}`, level: 'info' });
    if (!local) {
      const aIn = this.aclCheck(d, inIface, 'in', pkt);
      if (aIn && !aIn.permit) return { reason: `${d.name}: ACL ${aIn.acl} (in en ${inIface}) ${aIn.implicit ? 'deny implícito' : 'línea ' + (aIn.line + 1)} descarta` };
      const aOut = this.aclCheck(d, outIface, 'out', pkt);
      if (aOut && !aOut.permit) return { reason: `${d.name}: ACL ${aOut.acl} (out en ${outIface}) ${aOut.implicit ? 'deny implícito' : 'línea ' + (aOut.line + 1)} descarta` };
      const fw = this.runChain(d, 'forward', pkt, fctx);
      if (fw.action !== 'accept') return { reason: `${d.name}: firewall forward regla #${fw.rule} → ${fw.action}${fw.r?.comment ? ' «' + fw.r.comment + '»' : ''}`, blockedBy: { dev: d.id, chain: 'forward', rule: fw.rule } };
      if (fw.rule != null) run.trace.push({ dev: d.name, msg: `firewall forward: aceptado por regla #${fw.rule}${fw.r?.comment ? ' «' + fw.r.comment + '»' : ''}`, level: 'info' });
    }
    // srcnat
    if (pkt.state === 'new') {
      const m = this.natRun(d, 'srcnat', pkt, fctx);
      if (m && (m.r.action === 'masquerade' || m.r.action === 'src-nat')) {
        const to = m.r.action === 'masquerade' ? this.addrOn(d, outIface) : m.r.toAddresses;
        if (to && to !== pkt.src) {
          ct = ct || { dev: d.id };
          ct.snat = { from: pkt.src, fromPort: pkt.sport, to, toPort: pkt.sport };
          run.trace.push({ dev: d.name, msg: `srcnat (${m.r.action}, regla nat #${m.i}): origen ${pkt.src} → ${to}`, level: 'info' });
          pkt.src = to; pkt.srcnat = true;
        }
      }
    }
    if (ct) run.conntrack.push(ct);
    // siguiente salto
    const ok = this.routerIfaceKind(d, outIface);
    if (ok === 'wg') return this.wgOut(d, outIface, pkt, run, dir);
    if (ok === 'pppoe-in') {
      const t = this.pppoeSrv.get(`${d.id}|${outIface}`);
      const cl = this.dev.get(t.client);
      const p = cl.cfg.pppoe.find((x) => x.name === t.clientIface);
      const hit = [...this.reach({ dev: cl.id, l3: p.iface }).values()].find((x) => x.ep.dev === d.id);
      run.hops.push({ links: hit ? [...hit.path].reverse() : [], dir, from: d.id, to: cl.id, toL3: t.clientIface, pkt: snap(pkt), tr: run.trace.length });
      run.trace.push({ dev: d.name, msg: `Sale por la sesión PPPoE ${outIface} hacia ${cl.name}`, level: 'info' });
      return this.routerIn(cl, t.clientIface, pkt, run, dir);
    }
    if (ok === 'pppoe' && this.pppoe.get(`${d.id}|${outIface}`)?.srv) {
      const s = this.pppoe.get(`${d.id}|${outIface}`);
      const sv = this.dev.get(s.srv);
      const p = d.cfg.pppoe.find((x) => x.name === outIface);
      const hit = [...this.reach({ dev: d.id, l3: p.iface }).values()].find((x) => x.ep.dev === sv.id);
      run.hops.push({ links: hit ? hit.path : [], dir, from: d.id, to: sv.id, toL3: s.srvIface, pkt: snap(pkt), tr: run.trace.length });
      return this.routerIn(sv, s.srvIface, pkt, run, dir);
    }
    if (ok === 'pppoe') {
      const s = this.pppoe.get(`${d.id}|${outIface}`);
      const isp = this.dev.get(s.isp);
      const p = d.cfg.pppoe.find((x) => x.name === outIface);
      const dom = this.reach({ dev: d.id, l3: p.iface });
      const hit = [...dom.values()].find((x) => x.ep.dev === isp.id);
      run.hops.push({ links: hit ? hit.path : [], dir, from: d.id, to: isp.id, pkt: snap(pkt), tr: run.trace.length });
      return this.atIsp(isp, pkt, run, dir);
    }
    const nh = r.connected ? pkt.dst : (r.nexthop || pkt.dst);
    return this.l2hop(d, { dev: d.id, l3: outIface }, nh, pkt, run, dir);
  }

  atIsp(isp, pkt, run, dir) {
    if (isp.cfg.status === 'down') return { reason: `${isp.name} está caído` };
    if (pkt.dst === isp.cfg.gateway) {
      if (pkt.reply) return { reason: 'respuesta mal dirigida' };
      run.trace.push({ dev: isp.name, msg: 'El gateway del ISP responde', level: 'ok' });
      return { delivered: true, pkt, at: { kind: 'ispgw', dev: isp.id }, closed: pkt.proto !== 'icmp', reason: pkt.proto !== 'icmp' ? 'El gateway del ISP no tiene ese servicio' : '' };
    }
    if (isp.cfg.status === 'noinet') return { reason: `${isp.name}: el enlace está arriba pero el ISP no tiene salida a internet` };
    if (isPrivate(pkt.dst)) return { reason: `${isp.name} descarta el paquete: ${pkt.dst} es una IP privada (no se rutea en internet)` };
    if (isPrivate(pkt.src) && !pkt.reply) {
      run.trace.push({ dev: isp.name, msg: `Sale a internet con origen privado ${pkt.src}: falta NAT`, level: 'warn' });
      return { reason: `Sale sin NAT: el origen ${pkt.src} es privado y la respuesta nunca puede volver (agregá srcnat masquerade en la WAN)` };
    }
    run.trace.push({ dev: isp.name, msg: `Internet: ${pkt.src} → ${pkt.dst}`, level: 'info' });
    // ¿es la IP pública de otro cliente del laboratorio?
    const other = this.topo.devices.find((x) => x.type === 'isp' && x.cfg.status === 'ok' && x.cfg.clientIp === pkt.dst);
    if (other) return this.ispToCustomer(other, pkt, run, dir, isp);
    if (pkt.reply && pkt.dst === EXT_CLIENT) { run.hops.push({ links: [], dir, from: isp.id, to: 'internet', internet: true, pkt: snap(pkt), tr: run.trace.length }); run.trace.push({ dev: 'Internet', msg: `El cliente externo ${EXT_CLIENT} recibe la respuesta`, level: 'ok' }); return { delivered: true, pkt }; }
    if (pkt.reply) return { reason: `La respuesta va a ${pkt.dst}, que no es de ningún cliente` };
    const h = INTERNET_HOSTS.find((x) => x.ip === pkt.dst) || { ip: pkt.dst, name: 'host de internet', services: [80, 443] };
    run.hops.push({ links: [], dir, from: isp.id, to: 'internet', internet: true, pkt: snap(pkt), tr: run.trace.length });
    return this.serviceAt({ name: `${h.name} (${h.ip})` }, pkt, run, { kind: 'internet', ip: h.ip, isp: isp.id }, h.services, true);
  }
  ispToCustomer(isp, pkt, run, dir, fromIsp) {
    if (isp.cfg.status === 'down') return { reason: `${isp.name} está caído` };
    if (fromIsp && fromIsp.id !== isp.id) run.hops.push({ links: [], dir, from: fromIsp.id, to: isp.id, internet: true, pkt: snap(pkt), tr: run.trace.length });
    // PPPoE
    for (const [k, s] of this.pppoe) {
      if (s.isp === isp.id && s.ip === pkt.dst) {
        const [devId, ifname] = k.split('|');
        const d = this.dev.get(devId);
        const p = d.cfg.pppoe.find((x) => x.name === ifname);
        const dom = this.reach({ dev: d.id, l3: p.iface });
        const hit = [...dom.values()].find((x) => x.ep.dev === isp.id);
        run.hops.push({ links: hit ? hit.path : [], dir, from: isp.id, to: d.id, pkt: snap(pkt), tr: run.trace.length });
        return this.routerIn(d, ifname, pkt, run, dir);
      }
    }
    const dom = this.reach({ dev: isp.id, l3: 'eth0' });
    const hit = this.findIpInDomain(dom, pkt.dst);
    if (!hit) return { reason: `${isp.name}: no encuentra a ${pkt.dst} del lado del cliente` };
    run.hops.push({ links: hit.path, dir, from: isp.id, to: hit.ep.dev, pkt: snap(pkt), tr: run.trace.length });
    return this.deliver(hit.ep, pkt, run, dir);
  }
  fromInternet(pkt, run, dir, at) {
    run.trace.push({ dev: 'Internet', msg: `${at.ip} responde a ${pkt.dst}`, level: 'info' });
    const isp = this.topo.devices.find((x) => x.type === 'isp' && x.cfg.clientIp === pkt.dst);
    if (!isp) return { reason: `nadie anuncia ${pkt.dst} en internet` };
    if (isp.cfg.status !== 'ok') return { reason: `${isp.name} no está operativo` };
    run.hops.push({ links: [], dir, from: 'internet', to: isp.id, internet: true, pkt: snap(pkt), tr: run.trace.length });
    return this.ispToCustomer(isp, pkt, run, dir);
  }

  // ---------- DNS ----------
  resolve(dev, name, run) {
    name = String(name).toLowerCase().replace(/\.$/, '');
    let servers = [];
    if (dev.type === 'pc' || dev.type === 'server') { const h = this.hostIp(dev); servers = h?.dns || []; }
    else if (dev.type === 'router') servers = dev.cfg.dns.servers || [];
    if (dev.type === 'router' && dev.cfg.dns.static.some((s) => s.name.toLowerCase() === name)) return { ip: dev.cfg.dns.static.find((s) => s.name.toLowerCase() === name).address };
    if (!servers.length) return { reason: `${dev.name} no tiene servidor DNS configurado` };
    for (const sip of servers) {
      const sub = { trace: [], hops: [], conntrack: [] };
      const t = this.originate(dev, { src: null, dst: sip, proto: 'udp', dport: 53, sport: 53000, ttl: 64, state: 'new' }, sub, 'dns');
      if (!t.delivered || t.closed) { run.trace.push({ dev: dev.name, msg: `DNS ${sip} no responde: ${t.reason || 'puerto 53 cerrado'}`, level: 'warn' }); continue; }
      const back = this.originateFrom(t.at, { src: t.pkt.dst, dst: t.pkt.src, proto: 'udp', sport: 53, dport: 53000, ttl: 64, state: 'established', reply: true }, sub, 'dns');
      if (!back.delivered) { run.trace.push({ dev: dev.name, msg: `La respuesta DNS de ${sip} no vuelve: ${back.reason}`, level: 'warn' }); continue; }
      // ¿quién respondió?
      if (t.at.kind === 'internet') { const ip = INTERNET_ZONE[name]; return ip ? { ip } : { reason: `${name}: NXDOMAIN (no existe)` }; }
      const srv = this.dev.get(t.at.dev);
      if (srv?.type === 'router') {
        const st = srv.cfg.dns.static.find((s) => s.name.toLowerCase() === name || (s.regexp && new RegExp(s.regexp).test(name)));
        if (st) { run.trace.push({ dev: srv.name, msg: `DNS estático: ${name} → ${st.address}${st.address === '0.0.0.0' || st.address === '127.0.0.1' ? ' (bloqueado)' : ''}`, level: 'info' }); return { ip: st.address }; }
        const up = this.resolve(srv, name, run);
        if (up.ip) run.trace.push({ dev: srv.name, msg: `Resuelve ${name} preguntando a ${srv.cfg.dns.servers.join(', ')}`, level: 'info' });
        return up;
      }
      if (srv?.type === 'server') {
        const rec = (srv.cfg.dnsRecords || []).find((r) => String(r.name).toLowerCase().replace(/\.$/, '') === name);
        if (srv.cfg.dnsOn && rec) { run.trace.push({ dev: srv.name, msg: `DNS: ${name} → ${rec.address} (registro A del servidor)`, level: 'info' }); return { ip: rec.address }; }
        return INTERNET_ZONE[name] ? { ip: INTERNET_ZONE[name] } : { reason: `${name}: NXDOMAIN` };
      }
    }
    return { reason: `No se pudo resolver ${name}` };
  }

  // ---------- traceroute ----------
  traceroute(devId, dst) {
    if (isIp6(dst)) { const t = trace6(this, devId, dst); return { run: this.test(devId, dst), hops: t.hops }; }
    const run = this.test(devId, dst, { proto: 'icmp' });
    const hops = [];
    const seen = new Set();
    for (const h of run.hops.filter((x) => x.dir === 'req')) {
      const id = h.to;
      if (seen.has(id)) continue; seen.add(id);
      if (id === 'internet') { hops.push({ name: 'Internet', ip: run.dstIp }); continue; }
      const d = this.dev.get(id);
      if (!d) continue;
      const r3 = this.l3of(d);
      if (r3) hops.push({ name: d.name, ip: this.routerAddrs(r3).find((a) => a.iface === h.toL3)?.ip || this.routerAddrs(r3)[0]?.ip || '?' });
      else if (d.type === 'isp') hops.push({ name: d.name, ip: d.cfg.gateway });
      else if (d.type === 'pc' || d.type === 'server') hops.push({ name: d.name, ip: this.hostIp(d)?.ip });
    }
    return { run, hops };
  }

  // ---------- matriz de alcance ----------
  matrix({ proto = 'icmp', port, targets } = {}) {
    const hosts = this.topo.devices.filter((d) => d.type === 'pc' || d.type === 'server');
    const cols = targets || [...hosts.map((h) => ({ id: h.id, label: h.name, dev: h })), { id: 'inet', label: 'Internet (8.8.8.8)', ip: '8.8.8.8' }];
    const rows = hosts.map((h) => ({ id: h.id, label: h.name, ip: this.hostIp(h)?.ip }));
    const cells = {};
    for (const r of rows) for (const c of cols) {
      if (c.id === r.id) { cells[`${r.id}|${c.id}`] = { status: 'self' }; continue; }
      const dst = c.ip || this.hostIp(c.dev)?.ip;
      if (!dst) { cells[`${r.id}|${c.id}`] = { status: 'fail', reason: `${c.label} no tiene IP` }; continue; }
      const t = this.test(r.id, dst, { proto, port });
      cells[`${r.id}|${c.id}`] = { status: t.status, reason: t.reason, dst };
    }
    return { rows, cols, cells };
  }
}

function aclAddr(ip, spec) {
  if (!spec || spec === 'any') return true;
  if (spec.startsWith('host ')) return ip === spec.slice(5).trim();
  const [a, w] = spec.split(' ');
  if (!w) return ip === a;
  const wild = ip2n(w);
  return ((ip2n(ip) & ~wild) >>> 0) === ((ip2n(a) & ~wild) >>> 0);
}
// La VLAN tiene que estar en la base del switch (vlan N). La consola la crea sola al asignarla a un puerto, como IOS
// («% Access VLAN does not exist. Creating vlan N»); si falta (la borraron), el puerto queda inactivo y la troncal no la
// pasa. Switches sin base de VLANs (no administrables, APs): todas.
export function vlanExists(dev, v) {
  const db = dev.cfg?.vlans;
  if (!Array.isArray(db) || dev.unmanaged) return true;
  return db.some((x) => Number(x.id) === v);
}
// regla del firewall de la PC: acción, protocolo (ip/icmp/tcp/udp), IP remota + wildcard, puerto local
export function hostFwMatch(r, pkt) {
  if (r.proto && r.proto !== 'ip' && r.proto !== pkt.proto) return false;
  if (r.port && (pkt.proto === 'tcp' || pkt.proto === 'udp') && Number(r.port) !== pkt.dport) return false;
  if (r.port && pkt.proto === 'icmp') return false;
  if (r.remote && r.remote !== '0.0.0.0' && isIp(r.remote) && pkt.src) {
    const w = isIp(r.wild || '') ? ip2n(r.wild) >>> 0 : 0;
    if (((ip2n(pkt.src) & ~w) >>> 0) !== ((ip2n(r.remote) & ~w) >>> 0)) return false;
  }
  return true;
}
const icmpKind = (p) => p.icmpType || (p.reply ? 'echo-reply' : 'echo');
export function fmtPkt(p) { return `${p.proto.toUpperCase()} ${p.src || '?'}${p.sport && p.proto !== 'icmp' ? ':' + p.sport : ''} → ${p.dst}${p.dport ? ':' + p.dport : ''}${p.state === 'established' ? ' (respuesta)' : ''}`; }
function hash(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return h; }
