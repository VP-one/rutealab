// Traductor independiente IOS → FRRouting.
// Lee el MISMO texto IOS que se le da a RuteáLab, pero sin usar el parser de RuteáLab:
// así, si el parser de RuteáLab entiende mal algo, la comparación lo detecta.
//
// Adaptaciones (cosas en que FRR y IOS difieren por fabricante, no por protocolo):
//  - Costo OSPF: se escribe explícito con la fórmula de IOS (100 Mbps / ancho de banda; Gi y Fa = 1, Serial = 64).
//  - default-information originate y redistribute en OSPF: métrica explícita con los valores por defecto de IOS (1 y 20, E2).
//  - RIP: «allow-ecmp» (IOS instala hasta 4 caminos de igual costo; FRR por defecto, uno solo) y métrica
//    mostrada como saltos, como IOS (FRR muestra la del RFC, un salto más; se corrige al leer).
//  - Timers de OSPF y RIP acelerados para que el banco converja en segundos (no cambia el resultado convergido).
//    Si algún router del caso configura hello/dead a mano, se usan los valores reales de IOS (10/40) en todos.

export const ifName = (p) => p.toLowerCase().replace(/[\/.]/g, '_');
const LONG = [[/^gigabitethernet/i, 'Gi'], [/^fastethernet/i, 'Fa'], [/^serial/i, 'Se'], [/^ethernet/i, 'Eth']];
export function shortIf(n) { for (const [re, s] of LONG) if (re.test(n)) return n.replace(re, s); return n.replace(/^(gi|fa|se)/i, (m) => m[0].toUpperCase() + m[1].toLowerCase()); }
const ip2n = (ip) => ip.split('.').reduce((a, b) => (a * 256 + Number(b)) >>> 0, 0);
const n2ip = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
export function maskLen(mask, wildcard = false) {
  let n = ip2n(mask); if (wildcard) n = ~n >>> 0;
  let c = 0; for (let i = 31; i >= 0; i--) { if ((n >>> i) & 1) c++; else break; }
  if (((0xffffffff << (32 - c)) >>> 0) !== n && c !== 0) throw new Error(`máscara no contigua: ${mask}`);
  return c;
}
const net = (ip, len) => n2ip(len === 0 ? 0 : (ip2n(ip) & ((0xffffffff << (32 - len)) >>> 0)) >>> 0);
const classful = (ip) => { const a = Number(ip.split('.')[0]); return a < 128 ? 8 : a < 192 ? 16 : 24; };
const defaultBw = (p) => /^se/i.test(p) ? 1544 : /^fa/i.test(p) ? 100000 : 1000000;

/** Devuelve { conf, ifaces: {Gi0/0: {ip, len, up}}, protos: Set, unsupported: [] } */
export function ios2frr(text, { hostname = 'r', realTimers = false } = {}) {
  const ifaces = {}; const ospf = { nets: [], passive: new Set(), passiveDefault: false, noPassive: new Set(), extra: [] }; const rip = { nets: [], passive: new Set(), passiveDefault: false, noPassive: new Set(), extra: [], version: null };
  const statics = []; const unsupported = []; const protos = new Set(); const bgp = { as: null, lines: [], af: [] }; const eigrp = { as: null, lines: [] };
  let ctx = null; let cur = null;
  const lines = text.split('\n').map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim() && !l.trim().startsWith('!'));
  for (const raw of lines) {
    const indented = /^\s/.test(raw); const l = raw.trim(); const w = l.split(/\s+/);
    if (!indented) { ctx = null; cur = null; }
    // las subinterfaces (Gi0/0.10) siguen a la física: no hace falta «no shutdown»
    if (!indented && w[0] === 'interface') { const n = shortIf(w.slice(1).join('')); cur = ifaces[n] ||= { up: n.includes('.'), cost: null, bw: null }; ctx = 'if'; continue; }
    // ACL y NAT los traduce ios2nf.mjs (iptables); acá solo se saltean
    if (!indented && (w[0] === 'access-list' || (w[0] === 'ip' && w[1] === 'nat'))) continue;
    if (!indented && w[0] === 'ip' && w[1] === 'access-list') { ctx = 'acl'; continue; }
    if (!indented && w[0] === 'ip' && w[1] === 'dhcp') { ctx = w[2] === 'pool' ? 'acl' : null; continue; } // DHCP: lo sirve dnsmasq (ios2dhcp)
    if (ctx === 'acl') continue;
    if (!indented && w[0] === 'router' && w[1] === 'ospf') { ctx = 'ospf'; protos.add('ospf'); continue; }
    if (!indented && w[0] === 'router' && w[1] === 'rip') { ctx = 'rip'; protos.add('rip'); continue; }
    if (!indented && w[0] === 'router' && w[1] === 'eigrp') { ctx = 'eigrp'; protos.add('eigrp'); eigrp.as = w[2]; continue; }
    if (ctx === 'eigrp') {
      if (w[0] === 'network') { const len = w[2] ? maskLen(w[2], true) : classful(w[1]); eigrp.lines.push(`network ${net(w[1], len)}/${len}`); continue; }
      if (w[0] === 'passive-interface') { eigrp.lines.push(`passive-interface ${ifName(shortIf(w[1]))}`); continue; }
      if (w[0] === 'eigrp' && w[1] === 'router-id') { eigrp.lines.push(`eigrp router-id ${w[2]}`); continue; }
      if (l === 'no auto-summary') continue;
    }
    if (!indented && w[0] === 'router' && w[1] === 'bgp') { ctx = 'bgp'; protos.add('bgp'); bgp.as = w[2]; continue; }
    if (ctx === 'bgp') {
      if (w[0] === 'neighbor' && w[2] === 'remote-as') { bgp.lines.push(`neighbor ${w[1]} remote-as ${w[3]}`, `neighbor ${w[1]} timers connect 5`); continue; }
      if (w[0] === 'neighbor' && ['shutdown', 'default-originate', 'next-hop-self'].includes(w[2])) { bgp.af.push(w[2] === 'shutdown' ? null : `neighbor ${w[1]} ${w[2]}`); if (w[2] === 'shutdown') bgp.lines.push(`neighbor ${w[1]} shutdown`); continue; }
      if (w[0] === 'network') { const len = w[2] === 'mask' ? maskLen(w[3]) : classful(w[1]); bgp.af.push(`network ${w[1]}/${len}`); continue; }
      if (w[0] === 'redistribute' && ['connected', 'static', 'ospf', 'rip'].includes(w[1])) { bgp.af.push(`redistribute ${w[1]}`); continue; }
      if (w[0] === 'bgp' && w[1] === 'router-id') { bgp.lines.push(`bgp router-id ${w[2]}`); continue; }
      if ((w[0] === 'bgp' && w[1] === 'log-neighbor-changes') || l === 'no synchronization' || l === 'no auto-summary') continue;
    }
    if (!indented && w[0] === 'hostname') { hostname = w[1]; continue; }
    if (!indented && w[0] === 'ipv6' && w[1] === 'unicast-routing') continue; // se aplica con sysctl (forwarding)
    if (!indented && w[0] === 'ipv6' && w[1] === 'route') { const [, , p, gw, ad] = w; statics.push(`ipv6 route ${p} ${gw.includes(':') ? gw : ifName(shortIf(gw))}${ad ? ' ' + ad : ''}`); protos.add('static'); continue; }
    if (!indented && w[0] === 'ip' && w[1] === 'route') {
      const [, , p, m, gw, ad] = w; statics.push(`ip route ${p}/${maskLen(m)} ${/^\d/.test(gw) ? gw : ifName(shortIf(gw))}${ad ? ' ' + ad : ''}`); protos.add('static'); continue;
    }
    if (!indented && (l === 'ip routing' || l === 'end' || l === 'enable' || l === 'configure terminal')) continue;
    if (ctx === 'if') {
      if (w[0] === 'ip' && w[1] === 'address') { cur.ip = w[2]; cur.len = maskLen(w[3]); continue; }
      if (l === 'no shutdown') { cur.up = true; continue; }
      if (l === 'shutdown') { cur.up = false; continue; }
      if (w[0] === 'ip' && w[1] === 'ospf' && w[2] === 'cost') { cur.cost = Number(w[3]); continue; }
      if (w[0] === 'ipv6' && w[1] === 'address' && w[2]?.includes('/') && !w[3]) { (cur.v6 ||= []).push(w[2]); continue; }
      if (w[0] === 'ipv6' && w[1] === 'enable') continue;
      if (w[0] === 'bandwidth') { cur.bw = Number(w[1]); continue; }
      if (w[0] === 'delay') { cur.delay = Number(w[1]); continue; }
      if (w[0] === 'bandwidth') { cur.bw = Number(w[1]); continue; }
      if (w[0] === 'encapsulation' && /^dot1q$/i.test(w[1])) {
        if (/native/i.test(w[3] || '')) { unsupported.push(`${l} (VLAN nativa en subinterfaz)`); continue; }
        const n = Object.keys(ifaces).find((x) => ifaces[x] === cur); cur.vid = Number(w[2]); cur.parent = n.split('.')[0]; continue;
      }
      if (w[0] === 'ip' && (w[1] === 'access-group' || (w[1] === 'nat' && /^(inside|outside)$/.test(w[2])))) continue;
      if (w[0] === 'delay') continue; // solo EIGRP
      if (w[0] === 'ip' && w[1] === 'ospf' && w[2] === 'hello-interval') { cur.hello = Number(w[3]); continue; }
      if (w[0] === 'ip' && w[1] === 'ospf' && w[2] === 'dead-interval') { cur.dead = Number(w[3]); continue; }
      if (/^(description|duplex|speed|clock rate|encapsulation hdlc|no ip address)/.test(l)) continue;
    }
    if (ctx === 'ospf' || ctx === 'rip') {
      const P = ctx === 'ospf' ? ospf : rip;
      if (ctx === 'ospf' && w[0] === 'network' && w[3] === 'area') { const len = maskLen(w[2], true); P.nets.push(`network ${net(w[1], len)}/${len} area ${w[4]}`); continue; }
      if (ctx === 'ospf' && w[0] === 'router-id') { P.extra.push(`ospf router-id ${w[1]}`); continue; }
      if (ctx === 'ospf' && w[0] === 'auto-cost' && w[1] === 'reference-bandwidth') { ospf.refBw = Number(w[2]); continue; }
      if (ctx === 'ospf' && w[0] === 'maximum-paths') { P.extra.push(`maximum-paths ${w[1]}`); continue; }
      if (w[0] === 'distance' && w.length === 2) { P.extra.push(`distance ${w[1]}`); continue; }
      if (/^(log-adjacency-changes|timers)/.test(l)) continue; // solo cambian tiempos
      if (ctx === 'rip' && w[0] === 'network') { const len = classful(w[1]); P.nets.push(`network ${net(w[1], len)}/${len}`); continue; }
      if (ctx === 'rip' && w[0] === 'version') { rip.version = w[1]; continue; }
      if (ctx === 'rip' && l === 'no auto-summary') continue;
      if (l === 'passive-interface default') { P.passiveDefault = true; continue; }
      if (w[0] === 'passive-interface') { P.passive.add(shortIf(w[1])); continue; }
      if (w[0] === 'no' && w[1] === 'passive-interface') { P.noPassive.add(shortIf(w[2])); continue; }
      if (w[0] === 'default-information' && w[1] === 'originate') {
        const always = w.includes('always'); const mi = w.indexOf('metric'); const ti = w.indexOf('metric-type');
        if (ctx === 'ospf') P.extra.push(`default-information originate${always ? ' always' : ''} metric ${mi > 0 && w[mi + 1] !== undefined && mi !== ti ? w[mi + 1] : 1} metric-type ${ti > 0 ? w[ti + 1] : 2}`);
        else P.extra.push('default-information originate'); continue;
      }
      if (w[0] === 'redistribute' && (w[1] === 'static' || w[1] === 'connected')) {
        const mi = w.indexOf('metric');
        if (ctx === 'ospf') { P.extra.push(`redistribute ${w[1]} metric ${mi > 0 ? w[mi + 1] : 20}`); continue; }
        if (mi > 0) { P.extra.push(`redistribute ${w[1]} metric ${w[mi + 1]}`); continue; }
      }
    }
    unsupported.push(l);
  }
  if (protos.has('rip') && rip.version !== '2') unsupported.push('router rip sin «version 2» (RIPv1 no está en el banco)');
  const out = [`hostname ${hostname}`, 'log file /dev/null'];
  for (const [n, i] of Object.entries(ifaces)) {
    out.push(`interface ${ifName(n)}`);
    if (i.ip) out.push(` ip address ${i.ip}/${i.len}`);
    for (const a of i.v6 || []) out.push(` ipv6 address ${a}`);
    // EIGRP: el ancho de banda y el retardo de IOS según el tipo de puerto (Gi 1 Gbps / 10 µs, Fa 100 Mbps / 100 µs)
    if (protos.has('eigrp')) { const fa = /^Fa/i.test(n); out.push(` bandwidth ${i.bw ?? (fa ? 100000 : 1000000)}`, ` delay ${i.delay ?? (fa ? 10 : 1)}`); }
    if (protos.has('ospf')) {
      const cost = i.cost ?? Math.max(1, Math.floor((ospf.refBw || 100) * 1000 / (i.bw || defaultBw(n))));
      const hello = realTimers ? (i.hello ?? 10) : 1, dead = realTimers ? (i.dead ?? (i.hello ?? 10) * 4) : 4;
      out.push(` ip ospf cost ${cost}`, ` ip ospf hello-interval ${hello}`, ` ip ospf dead-interval ${dead}`, ' ip ospf retransmit-interval 1');
      const pas = (ospf.passiveDefault && !ospf.noPassive.has(n)) || ospf.passive.has(n);
      if (pas) out.push(' ip ospf passive');
    }
  }
  if (protos.has('ospf')) out.push('router ospf', ...ospf.extra.map((x) => ' ' + x), ...ospf.nets.map((x) => ' ' + x), ' timers throttle spf 0 50 200');
  if (protos.has('rip')) {
    out.push('router rip', ' version 2', ...rip.nets.map((x) => ' ' + x), ...rip.extra.map((x) => ' ' + x), ' timers basic 5 15 10', ' allow-ecmp');
    for (const n of Object.keys(ifaces)) if ((rip.passiveDefault && !rip.noPassive.has(n)) || rip.passive.has(n)) out.push(` passive-interface ${ifName(n)}`);
  }
  if (protos.has('eigrp')) out.push(`router eigrp ${eigrp.as}`, ...eigrp.lines.map((x) => ' ' + x));
  // IOS no exige políticas para eBGP; FRR sí por defecto (RFC 8212): se apaga para que se comporte como IOS
  if (protos.has('bgp')) out.push(`router bgp ${bgp.as}`, ' no bgp ebgp-requires-policy', ...bgp.lines.map((x) => ' ' + x), ' address-family ipv4 unicast', ...bgp.af.filter(Boolean).map((x) => '  ' + x), ' exit-address-family');
  out.push(...statics);
  return { conf: out.join('\n') + '\n', ifaces, protos, unsupported, hostname };
}
