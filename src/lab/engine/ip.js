// Utilidades IPv4
export function ip2n(ip) {
  const p = String(ip).trim().split('.');
  if (p.length !== 4) return NaN;
  let n = 0;
  for (const x of p) { const v = Number(x); if (!/^\d+$/.test(x) || v > 255) return NaN; n = n * 256 + v; }
  return n >>> 0;
}
export function n2ip(n) { return [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); }
export function isIp(s) { return !Number.isNaN(ip2n(s)); }
export function maskN(prefix) { return prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0; }
export function prefixFromMask(mask) { const n = ip2n(mask); let c = 0; for (let i = 31; i >= 0; i--) { if ((n >>> i) & 1) c++; else break; } return c; }
export function maskFromPrefix(p) { return n2ip(maskN(p)); }

// "192.168.1.1/24" -> { ip, prefix, net, bcast, n }
export function parseCidr(s) {
  if (!s) return null;
  s = String(s).trim();
  let [ip, p] = s.split('/');
  if (!isIp(ip)) return null;
  const prefix = p === undefined ? 32 : Number(p);
  if (!(prefix >= 0 && prefix <= 32)) return null;
  const n = ip2n(ip);
  const m = maskN(prefix);
  const net = (n & m) >>> 0;
  return { ip, prefix, n, net, netIp: n2ip(net), bcast: (net | (~m >>> 0)) >>> 0, cidr: `${n2ip(net)}/${prefix}` };
}
export function inNet(ip, cidr) {
  const c = typeof cidr === 'string' ? parseCidr(cidr) : cidr;
  if (!c) return false;
  const n = typeof ip === 'number' ? ip : ip2n(ip);
  return ((n & maskN(c.prefix)) >>> 0) === c.net;
}
// Coincidencia flexible para reglas: "10.0.0.0/8", "10.0.0.5", "10.0.0.1-10.0.0.9"
export function matchAddr(ip, spec) {
  if (!spec) return true;
  if (spec.includes('-')) { const [a, b] = spec.split('-').map((x) => ip2n(x.trim())); const n = ip2n(ip); return n >= a && n <= b; }
  return inNet(ip, spec.includes('/') ? spec : spec + '/32');
}
export function isPrivate(ip) {
  return ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '169.254.0.0/16', '127.0.0.0/8'].some((c) => inNet(ip, c));
}
export function isMulticastOrBcast(ip) { return ip === '255.255.255.255' || inNet(ip, '224.0.0.0/4'); }
export function rangeIps(ranges) {
  // "192.168.1.10-192.168.1.200,192.168.1.250"
  const out = [];
  for (const part of String(ranges || '').split(',').map((s) => s.trim()).filter(Boolean)) {
    if (part.includes('-')) { const [a, b] = part.split('-').map(ip2n); for (let n = a; n <= b && out.length < 4096; n++) out.push(n2ip(n)); }
    else if (part.includes('/')) { const c = parseCidr(part); for (let n = c.net + 1; n < c.bcast && out.length < 4096; n++) out.push(n2ip(n)); }
    else if (isIp(part)) out.push(part);
  }
  return out;
}
export function matchPorts(port, spec) {
  if (!spec) return true;
  if (port == null) return false;
  return String(spec).split(',').some((p) => { p = p.trim(); if (p.includes('-')) { const [a, b] = p.split('-').map(Number); return port >= a && port <= b; } return Number(p) === port; });
}
export function parseVlanList(s) {
  // "all" | "10,20,30-40"
  if (s == null || s === 'all' || s === '') return 'all';
  const out = new Set();
  for (const p of String(s).split(',').map((x) => x.trim()).filter(Boolean)) {
    if (p.includes('-')) { const [a, b] = p.split('-').map(Number); for (let i = a; i <= b && i <= 4094; i++) out.add(i); }
    else if (!Number.isNaN(Number(p))) out.add(Number(p));
  }
  return out;
}
export function vlanAllowed(spec, vlan) { const l = parseVlanList(spec); return l === 'all' ? true : l.has(vlan); }
