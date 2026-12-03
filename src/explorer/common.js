// Ayudas compartidas por las lecciones: hosts de ejemplo, atajos de paquetes y campos little-endian.
import { packet, F, encFields, te, rnd, concat, hex } from '../packet/core.js';
import { eth, ip4, ip6, udp, tcp } from '../packet/layers.js';

export const H = {
  pc: { mac: 'a4:5e:60:11:22:33', ip: '192.168.1.10', ip6: '2001:db8:1::10' },
  pc2: { mac: 'a4:5e:60:44:55:66', ip: '192.168.1.20' },
  gw: { mac: '18:fd:74:aa:bb:01', ip: '192.168.1.1', wan: '198.51.100.2' },
  isp: { mac: '00:1a:2b:3c:4d:5e', ip: '198.51.100.1' },
  web: { ip: '93.184.215.14', name: 'example.com' },
  dns: { ip: '1.1.1.1' },
  srv: { mac: '3c:ec:ef:10:20:30', ip: '192.168.1.50' },
};

// Trama desde la perspectiva de la LAN del cliente: 'up' = cliente → afuera, 'down' = afuera → cliente.
export function lan(dir, extra = {}) {
  return dir === 'up' ? eth({ src: H.pc.mac, dst: H.gw.mac, ...extra }) : eth({ src: H.gw.mac, dst: H.pc.mac, ...extra });
}
export function T(dir, remote, sp, dp, t, ...payload) {
  const [src, dst] = dir === 'up' ? [H.pc.ip, remote] : [remote, H.pc.ip];
  const [s, d] = dir === 'up' ? [sp, dp] : [dp, sp];
  return packet(lan(dir), ip4({ src, dst, ttl: dir === 'up' ? 64 : 56 }), tcp({ sp: s, dp: d, ...t }), ...payload);
}
export function U(dir, remote, sp, dp, ...payload) {
  const [src, dst] = dir === 'up' ? [H.pc.ip, remote] : [remote, H.pc.ip];
  const [s, d] = dir === 'up' ? [sp, dp] : [dp, sp];
  return packet(lan(dir), ip4({ src, dst, ttl: dir === 'up' ? 64 : 56 }), udp({ sp: s, dp: d }), ...payload);
}

// Saludo de tres vías genérico
export function handshake(c, s, remote, sp, dp, label = '') {
  return [
    { f: c, t: s, label: 'SYN', text: `El cliente abre una conexión TCP al puerto ${dp}${label}. Elige un número de secuencia inicial al azar.`, pkt: () => T('up', remote, sp, dp, { flags: 'SYN', seq: 0, mss: 1460 }) },
    { f: s, t: c, label: 'SYN, ACK', text: 'El servidor acepta: confirma la secuencia del cliente (+1) y manda la suya.', pkt: () => T('down', remote, sp, dp, { flags: 'SYN,ACK', seq: 0, ack: 1, mss: 1460, win: 65160 }) },
    { f: c, t: s, label: 'ACK', text: 'El cliente confirma. La conexión queda ESTABLISHED: ya se pueden mandar datos.', pkt: () => T('up', remote, sp, dp, { flags: 'ACK', seq: 1, ack: 1 }) },
  ];
}

// Campos little-endian (SMB, Wi-Fi, WireGuard…)
export function leBytes(v, n) { const out = new Uint8Array(n); let x = BigInt(v); for (let i = 0; i < n; i++) { out[i] = Number(x & 255n); x >>= 8n; } return out; }
export const LE = {
  u16: (n, v, x = {}) => F.bytes(n, leBytes(v, 2), { d: x.d ?? `${v} (0x${hex(v, 4)}, little-endian)`, ...x }),
  u32: (n, v, x = {}) => F.bytes(n, leBytes(v, 4), { d: x.d ?? `${v} (little-endian)`, ...x }),
  u64: (n, v, x = {}) => F.bytes(n, leBytes(v, 8), { d: x.d ?? `${v} (little-endian)`, ...x }),
};

export function byteLen(fields) { return encFields(fields.map((f) => ({ ...f }))).length; }
export function utf16(s) { const out = new Uint8Array(s.length * 2); for (let i = 0; i < s.length; i++) { out[i * 2] = s.charCodeAt(i) & 255; out[i * 2 + 1] = s.charCodeAt(i) >> 8; } return out; }

export { packet, F, te, rnd, concat, hex };
