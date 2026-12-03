import { isEdgePort } from './cables.js';
// Protocolos de control: ruteo dinámico (OSPF / RIP / EIGRP) y spanning-tree (PVST+).
// No se simulan los mensajes uno por uno: se calcula el estado al que converge la red,
// que es lo que muestran "show ip route", "show ip ospf neighbor" y "show spanning-tree".
import { ip2n, n2ip, vlanAllowed } from './ip.js';
import { linksOf } from './model.js';

// ---------------------------------------------------------------------
// MAC base del equipo (misma familia de MAC que muestra el inspector)
export function devMac(d, salt = 'bridge') {
  let x = 2166136261;
  for (const ch of `${d.id}|${salt}`) { x ^= ch.charCodeAt(0); x = Math.imul(x, 16777619) >>> 0; }
  const hex = (x.toString(16).padStart(8, '0') + (Math.imul(x, 2654435761) >>> 0).toString(16).padStart(8, '0')).slice(0, 10);
  const b = `00${hex}`.match(/../g);
  return `${b[0]}${b[1]}.${b[2]}${b[3]}.${b[4]}${b[5]}`.toUpperCase();
}

// ---------------------------------------------------------------------
// Ruteo dinámico
export const AD = { eigrp: 90, ospf: 110, rip: 120 };
const KIND = { eigrp: 'D', ospf: 'O', rip: 'R' };
const classfulMask = (n) => { const a = n >>> 24; return a < 128 ? 0xff000000 : a < 192 ? 0xffff0000 : 0xffffff00; };
function netMatch(proto, st, ip) {
  const a = ip2n(ip) >>> 0, n = ip2n(st.net) >>> 0;
  if (st.wild) { const w = ip2n(st.wild) >>> 0; return ((a & ~w) >>> 0) === ((n & ~w) >>> 0); }
  const m = classfulMask(n) >>> 0;
  return ((a & m) >>> 0) === ((n & m) >>> 0);
}
function linkSpeed(name) {
  if (/^Se/i.test(name)) return { bw: 1544, delay: 20000 };
  if (/^Eth\d/i.test(name)) return { bw: 10000, delay: 1000 };
  if (/^Fa/i.test(name)) return { bw: 100000, delay: 100 };
  if (/^Te/i.test(name) || /^sfp-?plus/i.test(name)) return { bw: 10000000, delay: 10 };
  return { bw: 1000000, delay: 10 }; // Gi, ether de MikroTik, SVI
}
// bandwidth (kbps) y delay (decenas de µs) de la interfaz pisan los valores del tipo de puerto, como en IOS
function ifSpeed(d, iface) {
  const sp = linkSpeed(iface); const o = d.cfg.ifaces?.[iface] || {};
  return { bw: o.bandwidth || sp.bw, delay: o.delay ? o.delay * 10 : sp.delay };
}
function ifCost(proto, d, iface) {
  if (proto === 'rip') return 1;
  const sp = ifSpeed(d, iface);
  // RouterOS no calcula el costo por ancho de banda: todas las interfaces valen 1 salvo que se diga otra cosa
  if (proto === 'ospf') return d.cfg.ifaces[iface]?.ospfCost ?? (d.cfg.ospf?.vendor === 'routeros' ? 1 : Math.max(1, Math.floor((d.cfg.ospf?.refBw || 100) * 1000 / sp.bw)));
  return sp;
}
// hello/dead de OSPF: tienen que coincidir para que se forme la adyacencia (10/40 por defecto)
const ospfTimers = (d, iface) => { const o = d.cfg.ifaces?.[iface] || {}; const h = o.ospfHello || 10; return `${h}/${o.ospfDead || h * 4}`; };
const eigrpMetric = (bw, delay) => 256 * (Math.floor(10000000 / bw) + Math.floor(delay / 10));
const normArea = (a) => (a == null ? '0' : String(a).includes('.') ? String(ip2n(a) >>> 0) : String(Number(a)));

export function routerId(sim, d, P) {
  if (P?.routerId) return P.routerId;
  const ips = sim.routerAddrs(d).map((a) => ip2n(a.ip) >>> 0);
  return ips.length ? n2ip(Math.max(...ips)) : '0.0.0.0';
}

export function dynamicRoutes(sim) {
  const routes = new Map();
  const nbrs = new Map();
  const enabled = new Map();
  const devs = sim.topo.devices.map((d) => sim.l3of(d)).filter(Boolean);
  for (const proto of ['eigrp', 'ospf', 'rip']) {
    const parts = devs.filter((d) => d.cfg[proto]);
    if (!parts.length) continue;
    const en = new Map();
    for (const d of parts) {
      const P = d.cfg[proto];
      const list = [];
      for (const a of sim.routerAddrs(d)) {
        if (a.kind === 'pppoe') continue;
        const st = P.networks.find((n) => (n.iface ? n.iface === a.iface : netMatch(proto, n, a.ip)));
        if (!st) continue;
        const passive = !!st.passive || (P.passiveDefault ? !(P.active || []).includes(a.iface) : P.passive.includes(a.iface));
        list.push({ iface: a.iface, ip: a.ip, net: a.net, prefix: a.prefix, dst: `${n2ip(a.net)}/${a.prefix}`, passive, area: normArea(st.area), cost: st.cost ?? ifCost(proto, d, a.iface) });
      }
      en.set(d.id, list);
      enabled.set(`${proto}|${d.id}`, list);
    }
    // adyacencias: interfaces no pasivas en la misma subred y el mismo dominio de broadcast
    const adj = new Map(parts.map((d) => [d.id, []]));
    const byId = new Map(parts.map((d) => [d.id, d]));
    for (const d of parts) {
      for (const i of en.get(d.id)) {
        if (i.passive) continue;
        const dom = sim.reach({ dev: d.id, l3: i.iface });
        for (const { ep } of dom.values()) {
          const o = byId.get(ep.dev);
          if (!o || o.id === d.id) continue;
          const j = en.get(o.id).find((x) => x.iface === ep.l3);
          if (!j || j.passive || j.net !== i.net || j.prefix !== i.prefix) continue;
          if (proto === 'ospf' && j.area !== i.area) continue;
          if (proto === 'ospf' && ospfTimers(d, i.iface) !== ospfTimers(o, j.iface)) continue;
          if (proto === 'eigrp' && d.cfg.eigrp.id !== o.cfg.eigrp.id) continue;
          if (adj.get(d.id).some((e) => e.to === o.id && e.fi.iface === i.iface && e.nh === j.ip)) continue;
          adj.get(d.id).push({ to: o.id, fi: i, ti: j, nh: j.ip });
          const list = nbrs.get(d.id) || []; nbrs.set(d.id, list);
          list.push({ proto, dev: o.id, name: o.name, ip: j.ip, iface: i.iface, rid: proto === 'ospf' ? routerId(sim, o, o.cfg.ospf) : null, area: i.area });
        }
      }
    }
    // qué anuncia cada equipo
    const adv = new Map();
    for (const d of parts) {
      const P = d.cfg[proto];
      const list = en.get(d.id).map((i) => ({ dst: i.dst, cost: i.cost, area: i.area }));
      const base = sim.routes(d).filter((r) => r.selected && !r.dyn?.match(/^(ospf|rip|eigrp)$/));
      if (P.defaultOriginate) { const def = base.find((r) => r.dst === '0.0.0.0/0'); if (def || P.defaultAlways) list.push({ dst: '0.0.0.0/0', ext: true, extMetric: proto === 'ospf' ? 1 : proto === 'rip' ? 1 : 0, cost: proto === 'eigrp' ? ifSpeed(d, def.iface || '') : 0 }); }
      for (const what of P.redistribute || []) {
        for (const r of base) {
          if (what === 'static' && r.kind !== 'S') continue;
          if (what === 'connected' && !r.connected) continue;
          if (what !== 'static' && what !== 'connected') continue;
          if (list.some((x) => x.dst === r.dst)) continue;
          list.push({ dst: r.dst, ext: true, extMetric: proto === 'ospf' ? 20 : 1, cost: proto === 'eigrp' ? ifSpeed(d, r.iface || '') : 0 });
        }
      }
      adv.set(d.id, list);
    }
    // camino más corto desde cada equipo
    for (const S of parts) {
      const dist = new Map([[S.id, proto === 'eigrp' ? { bw: Infinity, delay: 0, m: 0 } : 0]]);
      const first = new Map();
      const done = new Set();
      const val = (x) => (proto === 'eigrp' ? x.m : x);
      for (;;) {
        let u = null;
        for (const [k, v] of dist) if (!done.has(k) && (u === null || val(v) < val(dist.get(u)))) u = k;
        if (u === null) break;
        done.add(u);
        for (const e of adj.get(u)) {
          if (done.has(e.to)) continue;
          const du = dist.get(u);
          let nd;
          if (proto === 'eigrp') { const bw = Math.min(du.bw, e.fi.cost.bw); const delay = du.delay + e.fi.cost.delay; nd = { bw, delay, m: eigrpMetric(bw, delay) }; }
          else nd = du + e.fi.cost;
          const via = u === S.id ? [e] : first.get(u);
          if (!dist.has(e.to) || val(nd) < val(dist.get(e.to))) { dist.set(e.to, nd); first.set(e.to, [...via]); }
          else if (val(nd) === val(dist.get(e.to))) first.set(e.to, mergeEdges(first.get(e.to), via)); // caminos de igual costo
        }
      }
      const mine = new Set(en.get(S.id).map((i) => i.dst));
      const best = new Map();
      for (const [x, dx] of dist) {
        if (x === S.id) continue;
        const es = first.get(x); const e = es[0];
        for (const p of adv.get(x)) {
          if (mine.has(p.dst)) continue;
          let metric;
          if (proto === 'rip') { metric = dx + (p.ext ? p.extMetric - 1 : 0); if (metric > 15) continue; }
          else if (proto === 'ospf') metric = p.ext ? p.extMetric : dx + p.cost;
          else { const c = p.cost || { bw: Infinity, delay: 0 }; const bw = Math.min(dx.bw, c.bw); metric = eigrpMetric(bw, dx.delay + c.delay); }
          const tie = proto === 'ospf' && p.ext ? dx : 0;
          const cur = best.get(p.dst);
          if (cur && cur.metric === metric && cur.tie === tie) { cur._edges = mergeEdges(cur._edges, es); continue; } // ECMP
          if (cur && (cur.metric < metric || (cur.metric === metric && cur.tie < tie))) continue;
          const kind = proto === 'ospf' && p.ext ? 'O*E2' : proto === 'ospf' && p.area !== e.fi.area ? 'O IA' : KIND[proto];
          best.set(p.dst, { dst: p.dst, gateway: e.nh, nexthop: e.nh, iface: e.fi.iface, distance: S.cfg[proto].distance || AD[proto], kind: p.dst === '0.0.0.0/0' && proto !== 'ospf' ? `${KIND[proto]}*` : kind, metric, tie, active: true, scope: 20, dyn: proto, via: byId.get(x).name, ext: !!p.ext, _edges: [...es] });
        }
      }
      const out = routes.get(S.id) || [];
      for (const r of best.values()) {
        // como IOS: hasta 4 caminos de igual costo (maximum-paths 4); se reenvía por el primero
        const paths = r._edges.slice().sort((a, b) => ipNum(a.nh) - ipNum(b.nh)).slice(0, S.cfg[proto].maxPaths || MAX_PATHS).map((x) => ({ nexthop: x.nh, iface: x.fi.iface }));
        delete r._edges;
        Object.assign(r, { paths, gateway: paths[0].nexthop, nexthop: paths[0].nexthop, iface: paths[0].iface });
        out.push(r);
      }
      routes.set(S.id, out);
    }
  }
  return { routes, nbrs, enabled };
}

const MAX_PATHS = 4;
const ipNum = (ip) => String(ip).split('.').reduce((a, b) => a * 256 + Number(b), 0);
function mergeEdges(a, b) { const out = [...a]; for (const e of b) if (!out.some((x) => x.nh === e.nh)) out.push(e); return out; }

// ---------------------------------------------------------------------
// Spanning-tree PVST+ (una instancia por VLAN, como Cisco y Packet Tracer)
export function stpCost(d, port) {
  const pc = d.cfg.ports[port];
  if (pc?.stpCost) return pc.stpCost;
  if (/^Eth\d/i.test(port)) return 100;
  if (/^Fa/i.test(port)) return 19;
  if (/^Te/i.test(port) || /^sfp-?plus/i.test(port)) return 2;
  return 4;
}
const portId = (d, port) => ({ prio: d.cfg.ports[port]?.stpPrio ?? 128, num: d.ports.findIndex((p) => p.name === port) + 1 });
const pidCmp = (a, b) => a.prio - b.prio || a.num - b.num;

export function computeStp(sim) {
  const topo = sim.topo;
  const blocked = new Set();
  const ports = new Map();
  const info = new Map();
  const managed = (d) => d.type === 'switch' && !d.cfg.unmanaged;
  const sws = topo.devices.filter(managed);
  if (!sws.length) return { blocked, ports, info };
  const carries = (d, pn, v) => { const pc = d.cfg.ports[pn] || { mode: 'access', access: 1 }; if (pc.routed || pc.shutdown) return false; return pc.mode === 'trunk' ? vlanAllowed(pc.allowed, v) : (pc.access ?? 1) === v; };
  const vlans = new Set([1]);
  for (const d of sws) { for (const v of d.cfg.vlans || []) vlans.add(v.id); for (const pc of Object.values(d.cfg.ports)) if (pc.mode !== 'trunk' && pc.access) vlans.add(pc.access); }
  const mac = new Map(sws.map((d) => [d.id, devMac(d)]));
  for (const v of [...vlans].sort((a, b) => a - b)) {
    const part = sws.filter((d) => !(d.cfg.stp?.off || []).includes(v) && d.ports.some((p) => carries(d, p.name, v)));
    if (!part.length) continue;
    const pset = new Set(part.map((d) => d.id));
    const bid = (d) => ({ prio: (d.cfg.stp?.prio?.[v] ?? 32768) + v, mac: mac.get(d.id) });
    const bidCmp = (a, b) => a.prio - b.prio || (a.mac < b.mac ? -1 : a.mac > b.mac ? 1 : 0);
    // segmentos: grupos de puertos de switches con STP unidos por cable directo o por equipos transparentes (hubs, switches no administrables, APs)
    const segs = [];
    const segOf = new Map();
    for (const d of part) for (const p of d.ports) {
      const key = `${d.id}|${p.name}`;
      if (segOf.has(key) || !carries(d, p.name, v) || !sim.portUp(d, p.name) || sim.bundleSkip?.(d, p.name)) continue;
      const members = [{ d, port: p.name }];
      const seenM = new Set([key]);
      const seenT = new Set();
      const front = [[d, p.name]];
      while (front.length) {
        const [dev, port] = front.pop();
        for (const l of linksOf(topo, dev, port)) {
          if (!l.up || !sim.peerOk(l, dev)) continue;
          const o = l.a.dev === dev.id && l.a.port === port ? l.b : l.a;
          const od = sim.dev.get(o.dev);
          if (!od) continue;
          if (pset.has(od.id)) {
            const k2 = `${od.id}|${o.port}`;
            if (!seenM.has(k2) && carries(od, o.port, v) && sim.portUp(od, o.port) && !sim.bundleSkip?.(od, o.port)) { seenM.add(k2); members.push({ d: od, port: o.port }); }
            continue;
          }
          const transparent = (od.type === 'switch' || od.type === 'ap') && (!managed(od) || (od.cfg.stp?.off || []).includes(v));
          if (!transparent || seenT.has(od.id)) continue;
          seenT.add(od.id);
          for (const op of od.ports) if (op.name !== o.port && (!managed(od) || carries(od, op.name, v))) front.push([od, op.name]);
        }
      }
      const idx = segs.length;
      segs.push(members);
      for (const m of members) segOf.set(`${m.d.id}|${m.port}`, idx);
    }
    // componentes conexos y raíz de cada uno
    const nb = new Map(part.map((d) => [d.id, new Set()]));
    for (const s of segs) for (const a of s) for (const b of s) if (a.d.id !== b.d.id) nb.get(a.d.id).add(b.d.id);
    const comp = new Map();
    for (const d of part) {
      if (comp.has(d.id)) continue;
      const q = [d.id]; const ids = [];
      comp.set(d.id, ids);
      while (q.length) { const x = q.pop(); ids.push(x); for (const y of nb.get(x)) if (!comp.has(y)) { comp.set(y, ids); q.push(y); } }
    }
    const rootOf = new Map();
    for (const ids of new Set(comp.values())) {
      const r = ids.map((id) => sim.dev.get(id)).sort((a, b) => bidCmp(bid(a), bid(b)))[0];
      for (const id of ids) rootOf.set(id, r);
    }
    // costo a la raíz (Bellman-Ford: las redes de laboratorio son chicas)
    const dist = new Map(part.map((d) => [d.id, rootOf.get(d.id).id === d.id ? 0 : Infinity]));
    for (let it = 0, ch = true; ch && it < part.length + 2; it++) {
      ch = false;
      for (const s of segs) for (const a of s) for (const b of s) {
        if (a.d.id === b.d.id || dist.get(b.d.id) === Infinity) continue;
        const nd = dist.get(b.d.id) + stpCost(a.d, a.port);
        if (nd < dist.get(a.d.id)) { dist.set(a.d.id, nd); ch = true; }
      }
    }
    // puerto raíz de cada switch no raíz
    const rootPort = new Map();
    for (const d of part) {
      if (rootOf.get(d.id).id === d.id) continue;
      let best = null;
      for (const p of d.ports) {
        const si = segOf.get(`${d.id}|${p.name}`);
        if (si == null) continue;
        for (const b of segs[si]) {
          if (b.d.id === d.id || dist.get(b.d.id) === Infinity) continue;
          const cand = { port: p.name, cost: dist.get(b.d.id) + stpCost(d, p.name), sb: bid(b.d), sp: portId(b.d, b.port), op: portId(d, p.name) };
          if (!best || cand.cost < best.cost || (cand.cost === best.cost && (bidCmp(cand.sb, best.sb) < 0 || (bidCmp(cand.sb, best.sb) === 0 && (pidCmp(cand.sp, best.sp) < 0 || (pidCmp(cand.sp, best.sp) === 0 && pidCmp(cand.op, best.op) < 0)))))) best = cand;
        }
      }
      if (best) rootPort.set(d.id, best.port);
    }
    // puerto designado de cada segmento
    const desig = new Set();
    for (const s of segs) {
      const best = [...s].sort((a, b) => dist.get(a.d.id) - dist.get(b.d.id) || bidCmp(bid(a.d), bid(b.d)) || pidCmp(portId(a.d, a.port), portId(b.d, b.port)))[0];
      desig.add(`${best.d.id}|${best.port}`);
    }
    for (const d of part) {
      const root = rootOf.get(d.id);
      info.set(`${d.id}|${v}`, { vlan: v, root: { ...bid(root), cost: dist.get(d.id), port: rootPort.get(d.id) || null }, bridge: bid(d), isRoot: root.id === d.id });
      for (const p of [...d.ports].sort((x, y) => (sim.bundleSkip?.(d, x.name) ? 1 : 0) - (sim.bundleSkip?.(d, y.name) ? 1 : 0))) {
        if (!carries(d, p.name, v) || !sim.portUp(d, p.name)) continue;
        const k = `${d.id}|${p.name}`;
        // miembro de EtherChannel: mismo rol y estado que el puerto principal del bundle
        if (sim.bundleSkip?.(d, p.name)) { const pk = `${d.id}|${sim.bundles.get(k).primary}`; const e = (ports.get(pk) || []).find((x) => x.vlan === v); if (e) { (ports.get(k) || ports.set(k, []).get(k)).push({ ...e }); if (e.state === 'BLK') blocked.add(`${k}|${v}`); } continue; }
        const si = segOf.get(k);
        let role = 'Desg';
        if (rootPort.get(d.id) === p.name) role = 'Root';
        else if (!desig.has(k)) role = segs[si].some((m) => m.d.id === d.id && desig.has(`${d.id}|${m.port}`)) ? 'Back' : 'Altn';
        const state = role === 'Altn' || role === 'Back' ? 'BLK' : 'FWD';
        if (state === 'BLK') blocked.add(`${k}|${v}`);
        const list = ports.get(k) || []; ports.set(k, list);
        const pid = portId(d, p.name);
        list.push({ vlan: v, role, state, cost: stpCost(d, p.name), prio: pid.prio, num: pid.num, p2p: segs[si].length <= 2, edge: isEdgePort(d, p.name) });
      }
    }
  }
  return { blocked, ports, info };
}

// ---------------------------------------------------------------------
// BGP (eBGP e iBGP básico). Como el resto: se calcula el estado convergido.
// Sesión: los dos lados se declaran vecinos con la IP y el AS correctos y se alcanzan (eBGP: en una red conectada).
// Mejor camino (orden de IOS/FRR, que RouterOS también sigue en lo que importa acá): local-preference, originada
// localmente, AS_PATH más corto, origen (i < e < ?), MED, eBGP antes que iBGP, router-id más bajo, IP de vecino más baja.
const ORIGIN = { i: 0, e: 1, '?': 2 };
export function bgpNeighbors(sim, d) {
  const B = d.cfg.bgp; if (!B?.as) return [];
  // RouterOS: «output.network» apunta a una address-list; se resuelve acá porque la lista puede cargarse después
  return (B.neighbors || []).map((n) => ({ ...n, networks: n.outNetwork ? (d.cfg.addressLists || []).filter((a) => a.list === n.outNetwork).map((a) => (a.address.includes('/') ? a.address : a.address + '/32')) : null }));
}
export function bgpRoutes(sim) {
  const devs = sim.topo.devices.map((d) => sim.l3of(d)).filter((d) => d?.cfg?.bgp?.as && !d.off);
  const res = { routes: new Map(), sessions: [], loc: new Map() };
  if (!devs.length) return res;
  const base = new Map(devs.map((d) => [d.id, sim.routes(d).filter((r) => r.selected)]));
  const lookup = (d, ip) => sim.lookup(d, ip, base.get(d.id));
  const rid = (d) => routerId(sim, d, d.cfg.bgp);
  // sesiones
  const owner = (ip) => devs.find((o) => sim.routerAddrs(o).some((a) => a.ip === ip));
  const sess = new Map(); // `${d.id}|${n.ip}` -> { d, o, n, m, ebgp, src, state }
  for (const d of devs) {
    for (const n of bgpNeighbors(sim, d)) {
      const s = { d, n, state: 'Idle', ebgp: n.remoteAs != null ? n.remoteAs !== d.cfg.bgp.as : n.role !== 'ibgp' };
      sess.set(`${d.id}|${n.ip}`, s);
      if (n.shutdown) { s.state = 'Idle (Admin)'; continue; }
      const o = owner(n.ip);
      const r = lookup(d, n.ip);
      if (!r) { s.state = 'Active'; continue; }
      s.src = s.ebgp ? sim.routerAddrs(d).find((a) => a.kind !== 'fhrp' && r.connected && a.iface === r.iface && ((ip2n(a.ip) ^ ip2n(n.ip)) >>> (32 - a.prefix) === 0 || a.prefix === 0))?.ip : sim.routerAddrs(d).find((a) => a.iface === r.iface && a.kind !== 'fhrp')?.ip;
      if (s.ebgp && !r.connected) { s.state = 'Active'; s.why = 'el vecino eBGP no está en una red conectada (ebgp-multihop no se simula)'; continue; }
      if (!o || !s.src) { s.state = 'Active'; continue; }
      const m = bgpNeighbors(sim, o).find((x) => x.ip === s.src && !x.shutdown);
      if (!m) { s.state = 'Active'; s.why = `${o.name} no tiene a ${s.src} como vecino`; continue; }
      if ((m.remoteAs != null && m.remoteAs !== d.cfg.bgp.as) || (n.remoteAs != null && n.remoteAs !== o.cfg.bgp.as) || (s.ebgp === (o.cfg.bgp.as === d.cfg.bgp.as))) { s.state = 'Idle'; s.why = 'el AS del vecino no coincide (bad remote-as)'; continue; }
      if (!sim.test(d.id, n.ip).ok) { s.state = 'Active'; s.why = `no llega a ${n.ip}`; continue; }
      Object.assign(s, { o, m, state: 'Established' });
    }
  }
  // lo que origina cada router
  const own = new Map();
  for (const d of devs) {
    const B = d.cfg.bgp; const rs = base.get(d.id).filter((r) => r.dyn !== 'bgp'); const list = new Map();
    const add = (dst, origin, r) => { if (!list.has(dst)) list.set(dst, { dst, asPath: [], origin, med: r && r.dyn ? (r.metric || 0) : 0, lp: 100, local: true, from: null }); };
    // «network» (IOS) y «output.network» (RouterOS) solo anuncian si la red está en la tabla de ruteo: verificado contra el CHR
    for (const net of B.networks || []) { const r = rs.find((x) => x.dst === net); if (r) add(net, 'i', r); }
    for (const n of bgpNeighbors(sim, d)) for (const net of n.networks || []) { const r = rs.find((x) => x.dst === net); if (r) add(net, 'i', r); }
    for (const what of [...(B.redistribute || []), ...bgpNeighbors(sim, d).flatMap((n) => n.redistribute || [])]) for (const r of rs) {
      if ((what === 'connected' && r.connected) || (what === 'static' && r.kind === 'S') || (what === 'ospf' && r.dyn === 'ospf') || (what === 'rip' && r.dyn === 'rip')) add(r.dst, '?', r);
    }
    own.set(d.id, list);
  }
  const better = (a, b) => {
    if (a.lp !== b.lp) return a.lp > b.lp;
    if (a.local !== b.local) return a.local;
    if (a.asPath.length !== b.asPath.length) return a.asPath.length < b.asPath.length;
    if (ORIGIN[a.origin] !== ORIGIN[b.origin]) return ORIGIN[a.origin] < ORIGIN[b.origin];
    if (a.med !== b.med) return a.med < b.med;
    if (a.ebgp !== b.ebgp) return !!a.ebgp;
    if (a.rid !== b.rid) return ip2n(a.rid || '0.0.0.0') < ip2n(b.rid || '0.0.0.0');
    return ip2n(a.peer || '0.0.0.0') < ip2n(b.peer || '0.0.0.0');
  };
  const est = [...sess.values()].filter((s) => s.state === 'Established');
  let loc = new Map(devs.map((d) => [d.id, new Map(own.get(d.id))]));
  for (let round = 0; round < 32; round++) {
    const next = new Map();
    for (const d of devs) {
      const cand = new Map([...own.get(d.id)].map(([k, v]) => [k, [v]]));
      for (const s of est.filter((x) => x.d.id === d.id)) {
        const o = s.o; const ebgp = s.ebgp;
        const theirs = [...loc.get(o.id).values()];
        if (s.m.defOrig && (s.m.defOrig !== 'if-installed' || base.get(o.id).some((r) => r.dst === '0.0.0.0/0'))) theirs.push({ dst: '0.0.0.0/0', asPath: [], origin: 'i', med: 0, lp: 100, local: true, from: null, defOrig: true });
        for (const p of theirs) {
          if (p.from === d.id && !ebgp) continue;
          if (!ebgp && p.ibgp && !p.local) continue; // lo aprendido por iBGP no se pasa a otro vecino iBGP
          const asPath = ebgp ? [o.cfg.bgp.as, ...p.asPath] : p.asPath;
          if (ebgp && asPath.includes(d.cfg.bgp.as)) continue; // evita loops: su propio AS en el camino
          const nh = ebgp || s.m.nhSelf || p.local ? s.n.ip : p.nh;
          const r = lookup(d, nh); if (!r) continue;
          const q = { dst: p.dst, asPath, origin: p.origin, med: ebgp ? (p.local ? p.med : 0) : p.med, lp: ebgp ? 100 : p.lp, local: false, nh, ebgp, ibgp: !ebgp, from: o.id, peer: s.n.ip, rid: rid(o), via: r };
          (cand.get(p.dst) || cand.set(p.dst, []).get(p.dst)).push(q);
        }
      }
      const best = new Map();
      for (const [dst, ps] of cand) { let b = null; for (const p of ps) if (!b || better(p, b)) b = p; best.set(dst, b); }
      next.set(d.id, best);
    }
    const sig = (m) => JSON.stringify([...m].map(([id, b]) => [id, [...b].map(([k, p]) => [k, p.nh, p.asPath, p.from])]));
    const same = sig(next) === sig(loc); loc = next;
    if (same) break;
  }
  for (const d of devs) {
    const out = [];
    for (const p of loc.get(d.id).values()) {
      if (p.local) continue;
      const v = p.via;
      out.push({ dst: p.dst, gateway: p.nh, nexthop: v.connected ? p.nh : (v.nexthop || p.nh), iface: v.iface, distance: p.ebgp ? 20 : 200, kind: 'B', metric: p.med, active: true, scope: 40, dyn: 'bgp', asPath: p.asPath, origin: p.origin, via: sim.dev.get(p.from)?.name, bgpNh: p.nh });
    }
    res.routes.set(d.id, out);
  }
  res.sessions = [...sess.values()].map((s) => ({ dev: s.d.id, ip: s.n.ip, remoteAs: s.n.remoteAs, state: s.state, why: s.why, ebgp: s.ebgp, peer: s.o?.id, rx: s.state === 'Established' ? [...loc.get(s.d.id).values()].filter((p) => p.from === s.o.id && p.peer === s.n.ip).length : 0 }));
  res.loc = loc; res.own = own;
  return res;
}
