// TLS 1.3: registros y mensajes de handshake con largos calculados.
import { F, rnd, te } from '../packet/core.js';
import { layer } from '../packet/core.js';
import { byteLen } from './common.js';

const recNames = { 20: 'ChangeCipherSpec', 21: 'Alert', 22: 'Handshake', 23: 'Application Data' };
export function tlsRecord(type, body, name, info) {
  return layer(`TLS ${name || recNames[type]}`, [
    F.u8('Tipo de registro', type, { d: `${type} (${recNames[type]})` }),
    F.u16('Versión (legado)', type === 22 && name === 'ClientHello' ? 0x0301 : 0x0303, { k: 'hex', d: type === 22 && name === 'ClientHello' ? '0x0301 (por compatibilidad)' : '0x0303 (TLS 1.2 en el registro, por compatibilidad)' }),
    F.u16('Largo', byteLen(body)), ...body,
  ], { color: 'c6', info });
}
function hs(type, body, name) {
  return [F.u8('Handshake: tipo', type, { d: `${type} (${name})` }), F.u24('Handshake: largo', byteLen(body)), ...body];
}
function ext(type, name, data, info) {
  return [F.u16(`Ext ${name}: tipo`, type, { d: `${type} (${name})`, sub: true, info }), F.u16(`Ext ${name}: largo`, byteLen(data), { sub: true }), ...data.map((d) => ({ ...d, sub: true }))];
}
export function clientHello(sni, seed = 'ch', alpn = ['h2', 'http/1.1']) {
  const name = te.encode(sni);
  const alpnF = alpn.flatMap((a) => [F.u8('ALPN: largo', a.length), F.text('ALPN: protocolo', a)]);
  const exts = [
    ...ext(0, 'server_name', [F.u16('Largo de la lista', name.length + 3), F.u8('Tipo de nombre', 0, { d: '0 (host)' }), F.u16('Largo del nombre', name.length), F.bytes('SNI', name, { d: sni, info: 'El nombre del sitio viaja en claro: por esto un firewall puede filtrar HTTPS por dominio. ECH lo cifra.' })], 'Server Name Indication'),
    ...ext(10, 'supported_groups', [F.u16('Largo', 4), F.u16('Grupo', 0x001d, { d: 'x25519' }), F.u16('Grupo', 0x0017, { d: 'secp256r1' })]),
    ...ext(13, 'signature_algorithms', [F.u16('Largo', 6), F.u16('Algoritmo', 0x0403, { d: 'ecdsa_secp256r1_sha256' }), F.u16('Algoritmo', 0x0804, { d: 'rsa_pss_rsae_sha256' }), F.u16('Algoritmo', 0x0401, { d: 'rsa_pkcs1_sha256' })]),
    ...ext(16, 'ALPN', [F.u16('Largo', byteLen(alpnF)), ...alpnF], 'Qué protocolo de aplicación quiere usar (h2 = HTTP/2).'),
    ...ext(43, 'supported_versions', [F.u8('Largo', 4), F.u16('Versión', 0x0304, { d: 'TLS 1.3' }), F.u16('Versión', 0x0303, { d: 'TLS 1.2' })], 'La versión real se negocia acá.'),
    ...ext(51, 'key_share', [F.u16('Largo de shares', 36), F.u16('Grupo', 0x001d, { d: 'x25519' }), F.u16('Largo de clave', 32), F.bytes('Clave pública efímera', rnd(seed + 'ks', 32), { info: 'Mitad del Diffie-Hellman: con la del servidor, ambos derivan la misma clave sin mandarla.' })]),
  ];
  const body = [
    F.u16('Versión del cliente (legado)', 0x0303, { k: 'hex' }),
    F.bytes('Random', rnd(seed + 'r', 32), { info: '32 bytes aleatorios: hacen única cada sesión.' }),
    F.u8('Largo de session ID', 32), F.bytes('Session ID', rnd(seed + 's', 32)),
    F.u16('Largo de cipher suites', 6), F.u16('Cipher suite', 0x1301, { d: 'TLS_AES_128_GCM_SHA256' }), F.u16('Cipher suite', 0x1302, { d: 'TLS_AES_256_GCM_SHA384' }), F.u16('Cipher suite', 0x1303, { d: 'TLS_CHACHA20_POLY1305_SHA256' }),
    F.u8('Largo de compresión', 1), F.u8('Compresión', 0, { d: 'ninguna' }),
    F.u16('Largo de extensiones', byteLen(exts)), ...exts,
  ];
  return tlsRecord(22, hs(1, body, 'ClientHello'), 'ClientHello', 'Primer mensaje: propone versiones, cifrados y ya manda su clave pública (TLS 1.3 ahorra un viaje).');
}
export function serverHello(seed = 'sh') {
  const exts = [
    ...ext(43, 'supported_versions', [F.u16('Versión elegida', 0x0304, { d: 'TLS 1.3' })]),
    ...ext(51, 'key_share', [F.u16('Grupo', 0x001d, { d: 'x25519' }), F.u16('Largo de clave', 32), F.bytes('Clave pública efímera', rnd(seed + 'ks', 32))]),
  ];
  const body = [
    F.u16('Versión (legado)', 0x0303, { k: 'hex' }), F.bytes('Random', rnd(seed + 'r', 32)),
    F.u8('Largo de session ID', 32), F.bytes('Session ID (eco)', rnd('chs', 32)),
    F.u16('Cipher suite elegida', 0x1301, { d: 'TLS_AES_128_GCM_SHA256' }), F.u8('Compresión', 0),
    F.u16('Largo de extensiones', byteLen(exts)), ...exts,
  ];
  return tlsRecord(22, hs(2, body, 'ServerHello'), 'ServerHello', 'Elige cifrado y manda su mitad del intercambio de claves. Desde acá, todo lo demás va cifrado.');
}
export function ccs() { return tlsRecord(20, [F.u8('Mensaje', 1, { info: 'Solo por compatibilidad con equipos intermedios: en TLS 1.3 no hace nada.' })], 'ChangeCipherSpec'); }
export function appData(seed, n, what) {
  return tlsRecord(23, [F.bytes('Datos cifrados', rnd(seed, n), { info: what || 'Cifrado con AES-GCM: incluye un tag de 16 bytes que detecta cualquier modificación.' })], 'Application Data', what);
}
