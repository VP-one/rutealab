// Traductor independiente IOS → iptables (ACL y NAT), para el banco diferencial.
// Como ios2frr, lee el MISMO texto que RuteáLab pero sin usar su parser.
//
// Cómo se mapea:
//  - ACL estándar/extendida (numerada o con nombre) → una cadena de iptables con DROP implícito al final.
//    «ip access-group X in» → FORWARD -i e INPUT -i (en IOS la ACL de entrada filtra también lo que va al router);
//    «out» → FORWARD -o (lo que genera el propio router no pasa por la ACL de salida, igual que OUTPUT acá).
//    Una ACL aplicada que no existe deja pasar todo, como en IOS.
//  - NAT: lo que entra por una interfaz «ip nat inside» se marca; «ip nat inside source list X interface Y overload»
//    → SNAT a la IP de Y para lo marcado que sale por Y y coincide con la ACL X; «ip nat inside source static A B»
//    → DNAT B→A entrando por outside y SNAT A→B saliendo por outside (antes que el PAT, como en IOS).
// No se cubre (el caso se saltea): ACL de salida en una interfaz outside con NAT ni de entrada en outside con NAT
// estático (iptables y IOS ordenan NAT y ACL distinto), pools de NAT, puertos que no sean «eq», tipos ICMP que no
// sean echo/echo-reply.
import { shortIf, ifName, maskLen } from './ios2frr.mjs';

const PORTS = { www: 80, http: 80, https: 443, ssh: 22, telnet: 23, domain: 53, ftp: 21, smtp: 25, pop3: 110, ntp: 123, tftp: 69, snmp: 161 };
const ICMP = { echo: 'echo-request', 'echo-reply': 'echo-reply' };

function addr(w, i, unsupported, l) {
  if (w[i] === 'any') return { a: null, n: i + 1 };
  if (w[i] === 'host') return { a: `${w[i + 1]}/32`, n: i + 2 };
  if (/^\d+\.\d+\.\d+\.\d+$/.test(w[i] || '')) {
    if (/^\d+\.\d+\.\d+\.\d+$/.test(w[i + 1] || '')) { try { return { a: `${w[i]}/${maskLen(w[i + 1], true)}`, n: i + 2 }; } catch { unsupported.push(`${l} (wildcard no contigua)`); return null; } }
    return { a: `${w[i]}/32`, n: i + 1 };
  }
  unsupported.push(l); return null;
}
function port(w, i, unsupported, l) {
  if (w[i] === 'eq') { const p = PORTS[w[i + 1]] ?? Number(w[i + 1]); if (!Number.isFinite(p)) { unsupported.push(l); return null; } return { p, n: i + 2 }; }
  if (/^(gt|lt|neq|range)$/.test(w[i] || '')) { unsupported.push(`${l} (${w[i]})`); return null; }
  return { p: null, n: i };
}
/** Una línea de ACL («permit tcp any host 10.0.0.1 eq 80») → regla abstracta, o null si no se soporta. */
function ace(w, std, unsupported, l) {
  if (w[0] === 'remark') return 'skip';
  if (/^\d+$/.test(w[0])) w = w.slice(1); // número de secuencia de una ACL con nombre
  const act = w[0]; if (act !== 'permit' && act !== 'deny') { unsupported.push(l); return null; }
  if (std) { const s = addr(w, 1, unsupported, l); if (!s) return null; if (w[s.n] && w[s.n] !== 'log') { unsupported.push(l); return null; } return { act, proto: null, src: s.a }; }
  const proto = w[1]; if (!/^(ip|icmp|tcp|udp)$/.test(proto)) { unsupported.push(`${l} (protocolo ${proto})`); return null; }
  const s = addr(w, 2, unsupported, l); if (!s) return null;
  const sp = proto === 'tcp' || proto === 'udp' ? port(w, s.n, unsupported, l) : { p: null, n: s.n }; if (!sp) return null;
  const d = addr(w, sp.n, unsupported, l); if (!d) return null;
  const dp = proto === 'tcp' || proto === 'udp' ? port(w, d.n, unsupported, l) : { p: null, n: d.n }; if (!dp) return null;
  let icmp = null, rest = w.slice(dp.n).filter((x) => x !== 'log');
  if (proto === 'icmp' && rest.length) { icmp = ICMP[rest[0]]; if (!icmp) { unsupported.push(`${l} (tipo ICMP ${rest[0]})`); return null; } rest = rest.slice(1); }
  if (rest.length) { unsupported.push(l); return null; }
  return { act, proto: proto === 'ip' ? null : proto, src: s.a, dst: d.a, sport: sp.p, dport: dp.p, icmp };
}
const rule = (r) => [r.proto ? `-p ${r.proto}` : '', r.src ? `-s ${r.src}` : '', r.dst ? `-d ${r.dst}` : '', r.sport ? `--sport ${r.sport}` : '', r.dport ? `--dport ${r.dport}` : '', r.icmp ? `--icmp-type ${r.icmp}` : ''].filter(Boolean).join(' ');

/** Devuelve { rules: [líneas de iptables-restore por tabla], globals: [IP globales de NAT estático], unsupported } */
export function ios2nf(text, ifaceIps = {}) {
  const acls = {}; const bind = []; const inside = new Set(), outside = new Set(); const pat = []; const statics = []; const unsupported = [];
  let ctx = null, cur = null, acl = null;
  for (const raw of text.split('\n').map((x) => x.replace(/\s+$/, '')).filter((x) => x.trim() && !x.trim().startsWith('!'))) {
    const ind = /^\s/.test(raw); const l = raw.trim(); const w = l.split(/\s+/);
    if (!ind) { ctx = null; cur = null; acl = null; }
    if (!ind && w[0] === 'interface') { ctx = 'if'; cur = shortIf(w.slice(1).join('')); continue; }
    if (!ind && w[0] === 'access-list') {
      const n = w[1]; const std = Number(n) < 100 || (Number(n) >= 1300 && Number(n) < 2000);
      const r = ace(w.slice(2), std, unsupported, l); if (r && r !== 'skip') (acls[n] ||= { std, rules: [] }).rules.push(r); continue;
    }
    if (!ind && w[0] === 'ip' && w[1] === 'access-list') { acl = w[3]; acls[acl] ||= { std: w[2] === 'standard', rules: [] }; ctx = 'acl'; continue; }
    if (ctx === 'acl') { const r = ace(w, acls[acl].std, unsupported, l); if (r && r !== 'skip') acls[acl].rules.push(r); continue; }
    if (!ind && w[0] === 'ip' && w[1] === 'nat') {
      if (w[2] === 'inside' && w[3] === 'source' && w[4] === 'list' && w[6] === 'interface' && w[8] === 'overload') { pat.push({ list: w[5], out: shortIf(w[7]) }); continue; }
      if (w[2] === 'inside' && w[3] === 'source' && w[4] === 'static' && /^\d/.test(w[5] || '') && /^\d/.test(w[6] || '') && w.length === 7) { statics.push({ local: w[5], global: w[6] }); continue; }
      unsupported.push(l); continue;
    }
    if (ctx === 'if') {
      if (w[0] === 'ip' && w[1] === 'access-group') { bind.push({ iface: cur, acl: w[2], dir: w[3] || 'in' }); continue; }
      if (w[0] === 'ip' && w[1] === 'nat' && w[2] === 'inside') { inside.add(cur); continue; }
      if (w[0] === 'ip' && w[1] === 'nat' && w[2] === 'outside') { outside.add(cur); continue; }
    }
  }
  for (const b of bind) {
    if (outside.has(b.iface) && b.dir === 'out' && (pat.length || statics.length)) unsupported.push(`ACL de salida en ${b.iface}, que es «ip nat outside» (iptables filtra antes del NAT; IOS, después)`);
    if (outside.has(b.iface) && b.dir === 'in' && statics.length) unsupported.push(`ACL de entrada en ${b.iface} con NAT estático (iptables traduce antes de filtrar; IOS, después)`);
  }
  const filter = [], nat = [], mangle = [];
  const chain = (n) => `A_${n.replace(/[^\w]/g, '_')}`.slice(0, 28);
  for (const n of new Set(bind.map((b) => b.acl))) {
    if (!acls[n]) continue; // ACL inexistente: IOS deja pasar todo
    filter.push(`-N ${chain(n)}`);
    for (const r of acls[n].rules) filter.push(`-A ${chain(n)} ${rule(r)} -j ${r.act === 'permit' ? 'ACCEPT' : 'DROP'}`.replace(/\s+/g, ' '));
    filter.push(`-A ${chain(n)} -j DROP`);
  }
  for (const b of bind) {
    if (!acls[b.acl]) continue;
    const i = ifName(b.iface);
    if (b.dir === 'in') filter.push(`-A FORWARD -i ${i} -j ${chain(b.acl)}`, `-A INPUT -i ${i} -j ${chain(b.acl)}`);
    else filter.push(`-A FORWARD -o ${i} -j ${chain(b.acl)}`);
  }
  for (const i of inside) mangle.push(`-A PREROUTING -i ${ifName(i)} -j MARK --set-mark 1`);
  for (const s of statics) for (const o of outside) {
    nat.push(`-A PREROUTING -i ${ifName(o)} -d ${s.global}/32 -j DNAT --to-destination ${s.local}`);
    nat.push(`-A POSTROUTING -o ${ifName(o)} -s ${s.local}/32 -m mark --mark 1 -j SNAT --to-source ${s.global}`);
  }
  for (const p of pat) {
    const ip = ifaceIps[p.out]; if (!ip) { unsupported.push(`NAT a la interfaz ${p.out} sin IP`); continue; }
    if (!acls[p.list]) continue; // sin ACL no traduce nada
    const c = `N_${p.list.replace(/[^\w]/g, '_')}`.slice(0, 28);
    nat.push(`-N ${c}`);
    for (const r of acls[p.list].rules) nat.push(`-A ${c} ${rule(r)} -j ${r.act === 'permit' ? `SNAT --to-source ${ip}` : 'RETURN'}`.replace(/\s+/g, ' '));
    nat.push(`-A POSTROUTING -o ${ifName(p.out)} -m mark --mark 1 -j ${c}`);
  }
  // las cadenas propias se declaran arriba de cada tabla («:CADENA - [0:0]»), como pide iptables-restore
  const table = (name, L) => (L.length ? [`*${name}`, ...L.filter((x) => x.startsWith('-N ')).map((x) => `:${x.slice(3)} - [0:0]`), ...L.filter((x) => !x.startsWith('-N ')), 'COMMIT'] : []);
  return { restore: [...table('filter', filter), ...table('nat', nat), ...table('mangle', mangle)].join('\n') + '\n', globals: statics.map((s) => s.global), hasNat: !!(pat.length || statics.length), inside: [...inside], unsupported };
}

/** Pools DHCP de IOS («ip dhcp pool», «network», «default-router», «dns-server», «ip dhcp excluded-address») para dnsmasq. */
export function ios2dhcp(text) {
  const pools = []; const excluded = []; let cur = null;
  for (const raw of text.split('\n')) {
    const ind = /^\s/.test(raw); const w = raw.trim().split(/\s+/);
    if (!ind) cur = null;
    if (!ind && w[0] === 'ip' && w[1] === 'dhcp' && w[2] === 'excluded-address') { excluded.push([w[3], w[4] || w[3]]); continue; }
    if (!ind && w[0] === 'ip' && w[1] === 'dhcp' && w[2] === 'pool') { cur = { name: w[3] }; pools.push(cur); continue; }
    if (cur && ind) {
      if (w[0] === 'network') { cur.net = w[1]; cur.len = maskLen(w[2]); cur.mask = w[2]; }
      if (w[0] === 'default-router') cur.router = w[1];
      if (w[0] === 'dns-server') cur.dns = w[1];
    }
  }
  return { pools: pools.filter((p) => p.net), excluded };
}
