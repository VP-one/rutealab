// Lado RuteáLab de la comparación y el comparador en sí.
import { routes6, f6 } from '../../src/lab/engine/ip6.js';
import { Sim } from '../../src/lab/engine/sim.js';
import { IOS } from '../../src/lab/parsers/ios.js';
import { RouterOS } from '../../src/lab/parsers/routeros.js';
import { NetLab } from './netlab.mjs';
import { ios2frr, shortIf } from './ios2frr.mjs';
import { inNet } from '../../src/lab/engine/ip.js';

export function applyIos(t, d, text) { const r = new IOS(t, d, {}).importText(text); return r.warnings || []; }
// la config de cada equipo en su sintaxis: RouterOS para MikroTik, IOS para el resto
export function applyCfg(t, d, text) { if (d.type === 'router' && d.vendor === 'mikrotik') return new RouterOS(t, d, {}).importText(text).warnings || []; return applyIos(t, d, text); }

function redlabRoutes(sim, d) {
  return sim.routesOf(d).filter((r) => r.selected && r.active)
    .map((r) => ({ dst: r.dst, proto: String(r.kind || '?')[0], distance: Number(r.distance ?? 0), metric: Number(r.metric ?? 0), nh: (r.paths ? r.paths.map((x) => x.nexthop) : r.nexthop ? [r.nexthop] : []).slice().sort() }))
    .sort((a, b) => a.dst.localeCompare(b.dst));
}

// Dueño de cada IP según el texto de config (para traducir saltos de traceroute a equipos)
function owners(t, lab) {
  const m = new Map();
  for (const d of t.devices) {
    if (lab.frr.has(d.id)) for (const i of Object.values(lab.frr.get(d.id).ifaces)) if (i.ip) m.set(i.ip, d.name);
    if (lab.mt.has(d.id)) for (const x of (lab.texts[d.name] || '').matchAll(/(?:(?:^|\s)address=(\d+\.\d+\.\d+\.\d+)\/|local-address=(\d+\.\d+\.\d+\.\d+)\b)/g)) m.set(x[1] || x[2], d.name);
    if ((d.type === 'pc' || d.type === 'server') && hip(d)) m.set(hip(d).split('/')[0], d.name);
  }
  return m;
}

// IP de cada host: la fija, o la que le dio el DHCP de RuteáLab (la real se compara aparte)
let SIMREF = null;
const hip = (d) => (d.cfg.mode === 'dhcp' ? SIMREF?.hostIp(d)?.address || '' : d.cfg.address || '');
const hosts = (t) => t.devices.filter((d) => (d.type === 'pc' || d.type === 'server') && hip(d));

/** Compara un estado (tablas de ruteo, ping y traceroute entre todos los hosts). */
async function compareState(t, texts, sim, lab, stage, c = {}) {
  const diffs = []; const notes = [];
  const add = (o) => diffs.push({ stage, ...o });
  SIMREF = sim;
  // hosts por DHCP: misma dirección y gateway que el servidor real
  for (const [id, real] of lab.leases || []) {
    const d = t.devices.find((x) => x.id === id); const l = sim.hostIp(d);
    const a = l ? `${l.address} gw ${l.gateway || '-'}` : 'sin dirección', b = real.address ? `${real.address} gw ${real.gateway || '-'}` : 'sin dirección';
    if (a !== b) add({ dev: d.name, what: 'dirección por DHCP', redlab: a, real: b });
  }
  const real = new Map(lab.routers().map((d) => [d, lab.routes(d)]));
  for (const id of lab.mt) { const d = t.devices.find((x) => x.id === id); real.set(d, await lab.chrRoutes(d)); }
  for (const [d, rr] of real) {
    const A = new Map(redlabRoutes(sim, d).map((r) => [r.dst, r])); const B = new Map(rr.map((r) => [r.dst, r]));
    for (const dst of new Set([...A.keys(), ...B.keys()])) {
      const a = A.get(dst), b = B.get(dst);
      if (!a) { add({ dev: d.name, what: `ruta ${dst}`, redlab: 'no está', real: fmt(b) }); continue; }
      if (!b) { add({ dev: d.name, what: `ruta ${dst}`, redlab: fmt(a), real: 'no está' }); continue; }
      if (a.proto !== b.proto || a.distance !== b.distance || a.metric !== b.metric || a.nh.join() !== b.nh.join()) add({ dev: d.name, what: `ruta ${dst}`, redlab: fmt(a), real: fmt(b) });
    }
  }
  const own = owners(t, lab); const H = hosts(t);
  // destinos: cada host por su IP y, si hay NAT estático, también por la IP global
  const globals = [...lab.nf.values()].flatMap((n) => n.globals);
  const targets = H.map((d) => ({ d, ip: hip(d).split('/')[0] }));
  // la IP global se prueba desde afuera: desde adentro del mismo router sería «NAT hairpin», que IOS no hace y el banco no emula
  const insideNets = (g) => { const [id, n] = [...lab.nf.entries()].find(([, x]) => x.globals.includes(g)); const f = lab.frr.get(id).ifaces; return n.inside.map((i) => f[i]).filter((i) => i?.ip).map((i) => `${i.ip}/${i.len}`); };
  for (const g of globals) targets.push({ d: null, ip: g, label: `IP global ${g}`, skip: insideNets(g) });
  for (const s of H) for (const { d: dst, ip, label, skip } of targets) {
    if (s === dst) continue;
    if (skip && skip.some((n) => inNet(hip(s).split('/')[0], n))) continue;
    const name = dst ? dst.name : label;
    const A = sim.test(s.id, ip); if (lab.seenIps) for (const h of H) lab.zeroSeen(h);
    const ra = A.ok; const rb = lab.ping(s, ip).ok;
    if (ra !== rb) { add({ dev: s.name, what: `ping a ${name} (${ip})`, redlab: ra ? 'responde' : `no responde (${A.reason || '?'})`, real: rb ? 'responde' : 'no responde' }); continue; }
    if (!ra) continue;
    if (lab.seenIps) {
      const to = dst || H.find((h) => lab.seen(h)); const sb = to ? lab.seen(to) : null;
      if (sb && A.seenSrc && sb !== A.seenSrc) add({ dev: s.name, what: `IP de origen con la que llega a ${name}`, redlab: A.seenSrc, real: sb });
    }
    // traceroute a una IP global de NAT: Linux re-traduce los ICMP de error y IOS no; se compara solo ping y origen
    if (!dst) continue;
    const ta = sim.traceroute(s.id, ip).hops; const tb = lab.trace(s, ip);
    const na = ta.map((h) => h.name).join(' → '); const nb = tb.map((ipx) => own.get(ipx) || ipx).join(' → ');
    // con caminos de igual costo cada uno elige por hash (CEF en IOS, Linux acá): distinto camino no es error
    const ecmp = [...real.values()].some((rr) => rr.some((r) => r.nh.length > 1 && inNet(ip, r.dst)));
    if (na !== nb) (ecmp ? notes : diffs).push({ stage, dev: s.name, what: `traceroute a ${name}${ecmp ? ': hay caminos de igual costo, cada uno eligió uno' : ''}`, redlab: na, real: nb });
    else { const ia = ta.map((h) => h.ip).join(' '), ib = tb.join(' '); if (ia !== ib) notes.push({ stage, dev: s.name, what: `traceroute a ${name}: mismo camino, distinta IP de respuesta`, redlab: ia, real: ib }); }
  }
  // conexiones TCP que pide el caso (por ejemplo, un port-forwarding desde afuera)
  for (const k of c.tcp || []) {
    const s = t.devices.find((x) => x.name === k.from);
    const ra = sim.test(s.id, k.to, { proto: 'tcp', port: k.port }); const rb = lab.tcp(s, k.to, k.port);
    if (ra.ok !== rb) add({ dev: s.name, what: `TCP a ${k.to}:${k.port}`, redlab: ra.ok ? 'conecta' : `no conecta (${ra.reason || '?'})`, real: rb ? 'conecta' : 'no conecta' });
  }
  // IPv6 (entre CHR: el kernel del banco no tiene IPv6): tablas de /ipv6 route y ping desde el router
  if (c.v6) {
    const fmt6 = (r) => `${r.proto} [${r.distance}]${r.nh.length ? ' via ' + r.nh.join(', ') : ' conectada'}`;
    for (const id of lab.mt) {
      const d = t.devices.find((x) => x.id === id);
      const A = routes6(sim, d).filter((r) => r.selected).map((r) => ({ dst: r.dst, proto: r.kind, distance: r.distance, nh: r.gw != null ? [f6(r.gw)] : [] }));
      const B = await lab.chrRoutes6(d);
      for (const dst of new Set([...A, ...B].map((r) => r.dst))) {
        const a = A.find((r) => r.dst === dst), b = B.find((r) => r.dst === dst);
        if (!a || !b || fmt6(a) !== fmt6(b)) add({ dev: d.name, what: `ruta IPv6 ${dst}`, redlab: a ? fmt6(a) : 'no está', real: b ? fmt6(b) : 'no está' });
      }
    }
    for (const [from, ip] of c.v6.pings || []) {
      const d = t.devices.find((x) => x.name === from);
      const ra = sim.test(d.id, ip); const o = await lab.chr.get(d.id).cmd(`/ping ${ip} count=3`, 15000); const rb = Number(o.match(/received=(\d+)/)?.[1] || 0) > 0;
      if (ra.ok !== rb) add({ dev: from, what: `ping IPv6 a ${ip}`, redlab: ra.ok ? 'responde' : `no responde (${ra.reason || '?'})`, real: rb ? 'responde' : 'no responde' });
    }
  }
  return { diffs, notes };
}
const fmt = (r) => `${r.proto} [${r.distance}/${r.metric}]${r.nh.length ? ' via ' + r.nh.join(', ') : ' conectada'}`;

/** Corre un caso completo: arma RuteáLab y Linux/FRR, compara, aplica eventos (caídas de enlace) y vuelve a comparar. */
export async function runCase(c, { log = () => {} } = {}) {
  const { t, texts } = c.build();
  const warns = [];
  for (const d of t.devices) if (texts[d.name] && d.type !== 'pc' && d.type !== 'server') warns.push(...applyCfg(t, d, texts[d.name]).map((w) => `${d.name}: ${w}`));
  SIMREF = new Sim(t);
  const lab = new NetLab(t, texts);
  const unsupported = lab.plan();
  if (unsupported.length) return { name: c.name, skipped: true, unsupported };
  // con NAT se mira además con qué IP de origen llega cada ping
  const mtNat = [...lab.mt].some((id) => /action=(masquerade|src-nat)/.test(texts[t.devices.find((x) => x.id === id).name] || ''));
  if (mtNat) lab.seenIps = [...new Set([...hosts(t).map((d) => hip(d).split('/')[0]), ...t.devices.filter((d) => d.type === 'router').flatMap((d) => SIMREF.routerAddrs(d).map((a) => a.ip)), ...[...lab.nf.values()].flatMap((n) => n.globals)])];
  else if ([...lab.nf.values()].some((n) => n.hasNat)) lab.seenIps = [...new Set([...hosts(t).map((d) => hip(d).split('/')[0]), ...[...lab.frr.values()].flatMap((f) => Object.values(f.ifaces).map((i) => i.ip).filter(Boolean)), ...[...lab.nf.values()].flatMap((n) => n.globals)])];
  const result = { name: c.name, diffs: [], notes: [], warns, times: [] };
  try {
    lab.up();
    if (lab.mt.size) { const errs = await lab.startChr(); if (errs.length) result.diffs.push(...errs.map((e) => ({ stage: 'carga', dev: e.split(':')[0], what: 'RouterOS no aceptó una línea de la config', redlab: '-', real: e }))); }
    if (t.devices.some((d) => (d.type === 'pc' || d.type === 'server') && d.cfg.mode === 'dhcp')) lab.leases = lab.dhcpHosts();
    SIMREF = new Sim(t);
    for (const d of hosts(t)) lab.listen(d, (d.cfg.services || []).filter((p) => Number(p) > 0 && Number(p) < 65536));
    result.times.push(await lab.converge({ first: true }));
    let sim = new Sim(t);
    let r = await compareState(t, texts, sim, lab, 'inicial', c); result.diffs.push(...r.diffs); result.notes.push(...r.notes);
    for (const ev of c.events || []) {
      const d = t.devices.find((x) => x.name === ev.dev);
      if (ev.ios) { applyIos(t, d, ev.ios); lab.applyIosLive(d, ev.ios); } // cambio de config en caliente (ACL, NAT)
      else if (ev.ros) { applyCfg(t, d, ev.ros); for (const e of await lab.chr.get(d.id).load(ev.ros)) result.diffs.push({ stage: ev.label, dev: d.name, what: 'RouterOS no aceptó una línea', redlab: '-', real: e }); }
      else {
        if (lab.mt.has(d.id)) applyCfg(t, d, `/interface ${ev.up ? 'enable' : 'disable'} ${ev.port}`); else applyIos(t, d, `interface ${ev.port}\n ${ev.up ? 'no ' : ''}shutdown`);
        await lab.setIface(d, lab.mt.has(d.id) ? ev.port : shortIf(ev.port), !!ev.up);
      }
      result.times.push(await lab.converge());
      sim = new Sim(t);
      r = await compareState(t, texts, sim, lab, ev.label || `${ev.dev} ${ev.port} ${ev.up ? 'arriba' : 'caído'}`, c); result.diffs.push(...r.diffs); result.notes.push(...r.notes);
    }
  } finally { lab.down(); }
  log(result);
  return result;
}
