// Traductor independiente de la parte de capa 2 de un switch Cisco (VLANs, acceso, troncales, SVIs, puertos
// ruteados), para el banco diferencial. No usa el parser de RuteáLab.
//
// Base de VLANs como en IOS: la 1, las creadas con «vlan N» y las que crea «switchport access vlan N» (IOS avisa
// «Access VLAN does not exist. Creating vlan N»). Una troncal solo lleva las VLANs permitidas QUE EXISTEN en el
// switch: un switch de paso sin «vlan 30» no pasa la VLAN 30 (sin VTP, que no está configurado en los casos).
// SVI arriba = «no shutdown» + la VLAN existe + algún puerto activo en esa VLAN (autostate de IOS).
// Lo de capa 3 (SVIs, puertos ruteados, ip route, router ospf/rip, ACL, NAT) se devuelve como texto para ios2frr/ios2nf.
import { shortIf } from './ios2frr.mjs';

export function parseVlanList(s) {
  const out = new Set();
  for (const part of String(s).split(',')) { const [a, b] = part.split('-').map(Number); if (!Number.isFinite(a)) continue; for (let i = a; i <= (Number.isFinite(b) ? b : a); i++) out.add(i); }
  return out;
}
// «Fa0/1 - 12 , Fa0/20» → ['Fa0/1', …, 'Fa0/12', 'Fa0/20']
export function expandRange(spec) {
  const out = [];
  for (const part of spec.replace(/\s+/g, '').split(',')) {
    const m = part.match(/^([A-Za-z]+[\d/]*\/)(\d+)(?:-(\d+))?$/) || part.match(/^([A-Za-z]+)(\d+)(?:-(\d+))?$/);
    if (!m) { out.push(shortIf(part)); continue; }
    const pre = shortIf(m[1] + '0').slice(0, -1);
    for (let i = Number(m[2]); i <= Number(m[3] ?? m[2]); i++) out.push(pre + i);
  }
  return out;
}

export function ios2l2(text) {
  const vlans = new Set([1]); const ports = {}; const svis = {}; const unsupported = []; const l3 = [];
  let ipRouting = false, ctx = null, cur = [], svi = null, routedBlock = null;
  const P = (n) => (ports[n] ||= { mode: null, access: 1, allowed: 'all', native: 1, up: true, routed: false });
  for (const raw of text.split('\n').map((x) => x.replace(/\s+$/, '')).filter((x) => x.trim() && !x.trim().startsWith('!'))) {
    const ind = /^\s/.test(raw); const l = raw.trim(); const w = l.split(/\s+/); const lw = w.map((x) => x.toLowerCase());
    if (!ind) { ctx = null; cur = []; svi = null; routedBlock = null; }
    if (!ind && lw[0] === 'vlan' && /^[\d,-]+$/.test(w[1] || '')) { parseVlanList(w[1]).forEach((v) => vlans.add(v)); ctx = 'vlan'; continue; }
    if (ctx === 'vlan') { if (lw[0] === 'name') continue; unsupported.push(l); continue; }
    if (!ind && lw[0] === 'ip' && lw[1] === 'routing') { ipRouting = true; continue; }
    if (!ind && /^(hostname|end|enable|configure)$/.test(lw[0])) continue;
    if (!ind && lw[0] === 'spanning-tree') continue; // el banco no tiene bucles: STP no cambia nada
    if (!ind && lw[0] === 'interface' && /^vlan$/i.test(w[1]) || (!ind && lw[0] === 'interface' && /^vlan\d+$/i.test(w[1]))) {
      const id = Number((w[2] ?? w[1].replace(/\D/g, ''))); svi = svis[id] ||= { up: false, ip: null, lines: [] }; ctx = 'svi'; continue;
    }
    if (!ind && lw[0] === 'interface') { cur = lw[1] === 'range' ? expandRange(w.slice(2).join(' ')) : [shortIf(w.slice(1).join(''))]; ctx = 'if'; continue; }
    if (ctx === 'svi') {
      if (lw[0] === 'ip' && lw[1] === 'address') { svi.ip = w[2]; svi.lines.push(' ' + l); continue; }
      if (l === 'no shutdown') { svi.up = true; continue; }
      if (l === 'shutdown') { svi.up = false; continue; }
      if (lw[0] === 'ip' && (lw[1] === 'access-group' || lw[1] === 'nat' || lw[1] === 'ospf')) { svi.lines.push(' ' + l); continue; }
      if (lw[0] === 'description') continue;
      unsupported.push(`${l} (en interface Vlan)`); continue;
    }
    if (ctx === 'if') {
      for (const n of cur) {
        const p = P(n);
        if (l === 'no switchport') { p.routed = true; continue; }
        if (l === 'shutdown') { p.up = false; continue; }
        if (l === 'no shutdown') { p.up = true; continue; }
        if (lw[0] === 'switchport' && lw[1] === 'mode') { p.mode = lw[2] === 'trunk' ? 'trunk' : lw[2] === 'access' ? 'access' : (unsupported.push(`${l} (DTP)`), p.mode); continue; }
        if (lw[0] === 'switchport' && lw[1] === 'access' && lw[2] === 'vlan') { p.access = Number(w[3]); vlans.add(p.access); continue; }
        if (lw[0] === 'switchport' && lw[1] === 'trunk' && lw[2] === 'native' && lw[3] === 'vlan') { p.native = Number(w[4]); continue; }
        if (lw[0] === 'switchport' && lw[1] === 'trunk' && lw[2] === 'allowed' && lw[3] === 'vlan') {
          const op = lw[4]; const cur0 = p.allowed === 'all' ? parseVlanList('1-4094') : p.allowed;
          if (op === 'all') p.allowed = 'all'; else if (op === 'none') p.allowed = new Set();
          else if (op === 'add') { parseVlanList(w[5]).forEach((v) => cur0.add(v)); p.allowed = cur0; }
          else if (op === 'remove') { parseVlanList(w[5]).forEach((v) => cur0.delete(v)); p.allowed = cur0; }
          else if (op === 'except') { const ex = parseVlanList(w[5]); p.allowed = new Set([...parseVlanList('1-4094')].filter((v) => !ex.has(v))); }
          else p.allowed = parseVlanList(w[4]);
          continue;
        }
        if ((lw[0] === 'switchport' && lw[1] === 'trunk' && lw[2] === 'encapsulation') || l === 'switchport nonegotiate' || lw[0] === 'description' || lw[0] === 'speed' || lw[0] === 'duplex' || (lw[0] === 'spanning-tree' && lw[1] === 'portfast')) continue;
        if (p.routed && (lw[0] === 'ip')) { routedBlock = routedBlock || (l3.push(`interface ${n}`, ' no shutdown'), true); l3.push(' ' + l); continue; }
        unsupported.push(`${n}: ${l}`);
      }
      continue;
    }
    // global de capa 3: va entero a ios2frr / ios2nf (las líneas con sangría de router ospf, ip access-list…)
    if (!ind && (lw[0] === 'router' || (lw[0] === 'ip' && /^(route|access-list|nat)$/.test(lw[1])) || lw[0] === 'access-list')) { ctx = 'l3'; l3.push(l); continue; }
    if (ctx === 'l3') { l3.push(' ' + l); continue; }
    if (!ind && lw[0] === 'ip' && lw[1] === 'default-gateway') continue; // gestión del switch de capa 2
    unsupported.push(l);
  }
  for (const [n, p] of Object.entries(ports)) if (p.routed && !p.up) { const i = l3.indexOf(`interface ${n}`); if (i >= 0) l3[i + 1] = ' shutdown'; }
  // SVI apagada o de una VLAN que no existe: en IOS queda down/down y no da ruta conectada → se escribe sin IP.
  // Sin puertos activos en la VLAN, el bridge de Linux queda sin portadora y FRR tampoco la usa (autostate).
  for (const [id, s] of Object.entries(svis)) l3.unshift(`interface Vlan${id}`, ...(s.up && vlans.has(Number(id)) ? s.lines : s.lines.filter((x) => !/^ ip address/.test(x))), ' no shutdown');
  if (!ipRouting && l3.some((x) => /^router |^ip route/.test(x))) unsupported.push('ruteo en un switch sin «ip routing» (el banco no lo cubre)');
  return { vlans, ports, svis, ipRouting, l3text: l3.join('\n'), unsupported };
}
