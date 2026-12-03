// IPv6 básico: direcciones globales, rutas conectadas y estáticas, reenvío y ping/traceroute.
// Se apoya en el mismo modelo de capa 2 (reach) que IPv4. No hay firewall, NAT, SLAAC ni ruteo dinámico de IPv6.
export function p6(s) {
  s = String(s || '').trim().toLowerCase().split('%')[0];
  if (!/^[0-9a-f:.]+$/.test(s) || !s.includes(':')) return null;
  const dbl = s.split('::'); if (dbl.length > 2) return null;
  const part = (x) => (x ? x.split(':') : []);
  let a = part(dbl[0]), b = dbl.length === 2 ? part(dbl[1]) : [];
  const fix = (arr) => { const last = arr[arr.length - 1]; if (last && last.includes('.')) { const q = last.split('.').map(Number); if (q.length !== 4 || q.some((x) => !(x >= 0 && x <= 255))) return null; arr = [...arr.slice(0, -1), ((q[0] << 8) | q[1]).toString(16), ((q[2] << 8) | q[3]).toString(16)]; } return arr; };
  a = fix(a); b = fix(b); if (!a || !b) return null;
  const miss = 8 - a.length - b.length;
  if (dbl.length === 1 ? miss !== 0 : miss < 1) return null;
  const all = [...a, ...Array(dbl.length === 2 ? miss : 0).fill('0'), ...b];
  let n = 0n;
  for (const h of all) { if (!/^[0-9a-f]{1,4}$/.test(h)) return null; n = (n << 16n) | BigInt(parseInt(h, 16)); }
  return n;
}
export const isIp6 = (s) => p6(s) !== null;
export function f6(n) {
  const g = []; for (let i = 7; i >= 0; i--) g.push(Number((n >> BigInt(i * 16)) & 0xffffn));
  let best = [-1, 0], cur = [-1, 0];
  g.forEach((x, i) => { if (x === 0) { if (cur[0] < 0) cur = [i, 0]; cur[1]++; if (cur[1] > best[1]) best = [...cur]; } else cur = [-1, 0]; });
  const h = g.map((x) => x.toString(16));
  if (best[1] < 2) return h.join(':');
  return `${h.slice(0, best[0]).join(':')}::${h.slice(best[0] + best[1]).join(':')}`;
}
const M = (len) => (len === 0 ? 0n : ((1n << 128n) - 1n) ^ ((1n << BigInt(128 - len)) - 1n));
export function c6(s) {
  const [ip, l] = String(s || '').split('/'); const n = p6(ip); const len = l === undefined ? 128 : Number(l);
  if (n === null || !(len >= 0 && len <= 128)) return null;
  const net = n & M(len);
  return { n, len, net, ip: f6(n), cidr: `${f6(net)}/${len}` };
}
export const in6 = (n, c) => (n & M(c.len)) === c.net;
const linkLocal = (n) => (n >> 118n) === 0x3fan; // fe80::/10

// direcciones IPv6 de un equipo (las link-local no se modelan: se usan siempre direcciones globales)
export function addrs6(sim, d) {
  const out = [];
  if (d.type === 'pc' || d.type === 'server') { const c = c6(d.cfg.ipv6); if (c && sim.portUp(d, 'eth0') && !d.cfg.ifDown) out.push({ ...c, iface: 'eth0' }); return out; }
  const r = sim.l3of(d); if (!r) return out;
  for (const a of r.cfg.ipv6Addrs || (d.cfg.ipv6Addrs || [])) { if (a.disabled) continue; const c = c6(a.address); if (c && !linkLocal(c.n) && sim.ifaceRunning(r, a.iface)) out.push({ ...c, iface: a.iface }); }
  return out;
}
export function forwards6(d) {
  if (d.type !== 'router' && !(d.type === 'switch' && d.cfg.ipRouting)) return false;
  return d.vendor === 'mikrotik' ? d.cfg.ipv6Forward !== false : !!d.cfg.ipv6Routing;
}
export function routes6(sim, d) {
  const out = [];
  if (d.type === 'pc' || d.type === 'server') {
    for (const a of addrs6(sim, d)) out.push({ dst: `${f6(a.net)}/${a.len}`, c: c6(`${f6(a.net)}/${a.len}`), iface: 'eth0', connected: true, distance: 0, kind: 'C' });
    const g = p6(d.cfg.gw6); if (g !== null && out.length) out.push({ dst: '::/0', c: c6('::/0'), gw: g, iface: 'eth0', distance: 1, kind: 'S' });
    for (const x of out) x.selected = true;
    return out;
  }
  const r = sim.l3of(d); if (!r) return out;
  const addrs = addrs6(sim, d);
  for (const a of addrs) { const dst = `${f6(a.net)}/${a.len}`; if (!out.some((x) => x.dst === dst && x.iface === a.iface)) out.push({ dst, c: c6(dst), iface: a.iface, connected: true, distance: 0, kind: 'C' }); }
  for (const s of r.cfg.routes6 || d.cfg.routes6 || []) {
    if (s.disabled) continue; const c = c6(s.dst); if (!c) continue;
    const g = p6(s.gateway);
    if (g === null) { if (s.gateway && sim.ifaceRunning(r, s.gateway)) out.push({ dst: c.cidr, c, iface: s.gateway, distance: Number(s.distance ?? 1), kind: 'S' }); continue; }
    const via = out.filter((x) => x.connected).find((x) => in6(g, x.c)); // siguiente salto en una red conectada
    if (via) out.push({ dst: c.cidr, c, gw: g, iface: via.iface, distance: Number(s.distance ?? 1), kind: 'S' });
  }
  const best = new Map();
  for (const x of out) { const b = best.get(x.dst); if (!b || x.distance < b.distance) best.set(x.dst, x); }
  for (const x of out) x.selected = best.get(x.dst) === x;
  return out;
}
function lookup6(rs, n) { let b = null; for (const r of rs) if (r.selected && in6(n, r.c) && (!b || r.c.len > b.c.len)) b = r; return b; }

// quién tiene la IP en el dominio de capa 2 de esa interfaz
function inDomain(sim, dev, iface, n) {
  for (const { ep, path } of sim.reach({ dev: dev.id, l3: iface }).values()) {
    const o = sim.dev.get(ep.dev); if (!o || o.id === dev.id) continue;
    if (addrs6(sim, o).some((a) => a.n === n && a.iface === ep.l3)) return { dev: o, iface: ep.l3, path };
  }
  return null;
}
function walk(sim, from, src, dst, hops) {
  let cur = from, ttl = 64;
  for (;;) {
    if (addrs6(sim, cur).some((a) => a.n === dst)) return { ok: true, at: cur };
    if (cur !== from && !forwards6(cur)) return { reason: `${cur.name} no reenvía IPv6 (${cur.vendor === 'mikrotik' ? '/ipv6 settings forward=no' : 'falta «ipv6 unicast-routing»'})` };
    if (--ttl <= 0) return { reason: 'TTL (hop limit) agotado: posible loop de ruteo IPv6' };
    const r = lookup6(routes6(sim, cur), dst);
    if (!r) return { reason: `${cur.name}: sin ruta IPv6 a ${f6(dst)}` };
    const nh = r.gw ?? dst;
    const hit = inDomain(sim, cur, r.iface, nh);
    if (!hit) return { reason: `${cur.name}: ${f6(nh)} no responde en ${r.iface} (vecino IPv6 inalcanzable)` };
    hops.push({ from: cur.id, to: hit.dev.id, links: hit.path, toIface: hit.iface });
    cur = hit.dev;
  }
}
export function test6(sim, srcId, dstStr) {
  const src = sim.dev.get(srcId); const dst = p6(dstStr);
  const run = { ok: false, hops: [], back: [], v6: true, dstIp: dstStr };
  if (dst === null) return { ...run, reason: 'Dirección IPv6 inválida' };
  const mine = addrs6(sim, src); if (!mine.length) return { ...run, reason: `${src.name} no tiene dirección IPv6` };
  const go = walk(sim, src, null, dst, run.hops);
  if (!go.ok) return { ...run, reason: go.reason };
  // la respuesta sale del destino hacia la IP de origen (la de la interfaz de salida de la ida, o la primera)
  const first = lookup6(routes6(sim, src), dst); const s = mine.find((a) => a.iface === first?.iface) || mine[0];
  const back = walk(sim, go.at, null, s.n, run.back);
  if (!back.ok) return { ...run, reason: `La ida llega, pero la respuesta no vuelve: ${back.reason}` };
  return { ...run, ok: true, reason: 'Responde al ping', srcIp: f6(s.n) };
}
export function trace6(sim, srcId, dstStr) {
  const r = test6(sim, srcId, dstStr);
  const hops = r.hops.map((h) => { const d = sim.dev.get(h.to); const a = addrs6(sim, d).find((x) => x.iface === h.toIface) || addrs6(sim, d)[0]; return { name: d.name, ip: a ? f6(a.n) : '?' }; });
  return { run: r, hops };
}
