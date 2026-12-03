// Generador de topologías al azar (reproducible por semilla): routers con OSPF o RIPv2,
// enlaces Gigabit y serie con costos variados, una LAN con host en algunos routers y una caída de enlace.
import { emptyTopology, addLink } from '../../src/lab/engine/model.js';
import { R, H, ifc } from './cases.mjs';

function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export function fuzzCases(n, seed) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const s = seed * 1000 + k; const rnd = rng(s); const pick = (a) => a[Math.floor(rnd() * a.length)];
    const proto = rnd() < 0.65 ? 'ospf' : 'rip';
    const N = 3 + Math.floor(rnd() * 3); // 3 a 5 routers
    // pares de enlaces: árbol + extras, sin repetir pares
    const pairs = []; const has = (a, b) => pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
    for (let i = 1; i < N; i++) pairs.push([Math.floor(rnd() * i), i]);
    for (let e = 0; e < 1 + Math.floor(rnd() * 3); e++) { const a = Math.floor(rnd() * N), b = Math.floor(rnd() * N); if (a !== b && !has(a, b)) pairs.push([a, b]); }
    const plan = { proto, N, pairs, lan: [], cost: [], serial: [] };
    pairs.forEach(() => { plan.serial.push(rnd() < 0.2); plan.cost.push(proto === 'ospf' && rnd() < 0.5 ? pick([1, 5, 10, 20, 50]) : null); });
    for (let i = 0; i < N; i++) plan.lan.push(i === 0 || i === N - 1 || rnd() < 0.4);
    const ev = Math.floor(rnd() * pairs.length);
    out.push({ name: `azar #${s} · ${proto.toUpperCase()} · ${N} routers · ${pairs.length} enlaces`, seed: s, events: [{ dev: `R${pairs[ev][0] + 1}`, port: null, link: ev }], build() { return buildFuzz(plan, this); } });
  }
  return out;
}

function buildFuzz(p, c) {
  const t = emptyTopology(); const rs = []; const free = [];
  for (let i = 0; i < p.N; i++) { rs.push(R(t, `R${i + 1}`)); free.push({ g: ['Gi0/0', 'Gi0/1', 'Gi0/2'], s: ['Se0/0/0', 'Se0/0/1'] }); }
  const conf = rs.map(() => []); const nets = rs.map(() => new Set());
  // la LAN usa Gi0/2 si queda libre, se reserva antes
  p.lan.forEach((on, i) => { if (on) free[i].g = free[i].g.filter((x) => x !== 'Gi0/2'); });
  p.pairs.forEach(([a, b], li) => {
    const kind = p.serial[li] && free[a].s.length && free[b].s.length ? 's' : 'g';
    if (!free[a][kind].length || !free[b][kind].length) return; // sin puertos: se omite el enlace
    const pa = free[a][kind].shift(), pb = free[b][kind].shift();
    addLink(t, rs[a], pa, rs[b], pb);
    const base = `10.${20 + li}.0`; const extra = p.cost[li] ? [`ip ospf cost ${p.cost[li]}`] : [];
    conf[a].push(ifc(pa, `${base}.1`, '255.255.255.252', ...extra)); conf[b].push(ifc(pb, `${base}.2`, '255.255.255.252', ...extra));
    if (li === c.events[0].link) c.events[0].port = pa;
  });
  if (!c.events[0].port) c.events = [];
  p.lan.forEach((on, i) => {
    if (!on) return;
    const n = `192.168.${i + 1}`; addLink(t, H(t, `PC${i + 1}`, `${n}.10/24`, `${n}.1`), 'eth0', rs[i], 'Gi0/2');
    conf[i].push(ifc('Gi0/2', `${n}.1`, '255.255.255.0'));
  });
  const texts = {};
  rs.forEach((r, i) => {
    const lan = p.lan[i];
    const rp = p.proto === 'ospf'
      ? `router ospf 1\n router-id ${i + 1}.${i + 1}.${i + 1}.${i + 1}\n network 10.0.0.0 0.255.255.255 area 0${lan ? `\n network 192.168.${i + 1}.0 0.0.0.255 area 0\n passive-interface Gi0/2` : ''}`
      : `router rip\n version 2\n no auto-summary\n network 10.0.0.0${lan ? `\n network 192.168.${i + 1}.0\n passive-interface Gi0/2` : ''}`;
    texts[r.name] = [...conf[i], rp].join('\n');
  });
  return { t, texts };
}
