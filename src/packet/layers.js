// Builders de capas reales con checksums calculados.
import { F, encFields, inetChecksum, fillChecksum, ip4b, ip6b, te, concat, hex, rnd } from './core.js';

export const ETH = { IPV4: 0x0800, ARP: 0x0806, VLAN: 0x8100, IPV6: 0x86dd, PPPOED: 0x8863, PPPOES: 0x8864, EAPOL: 0x888e };
const ethNames = { 0x0800: 'IPv4', 0x0806: 'ARP', 0x8100: '802.1Q', 0x86dd: 'IPv6', 0x8863: 'PPPoE Discovery', 0x8864: 'PPPoE Session', 0x888e: 'EAPOL', 0x88cc: 'LLDP' };
const ipProtoNames = { 1: 'ICMP', 2: 'IGMP', 6: 'TCP', 17: 'UDP', 50: 'ESP', 58: 'ICMPv6', 89: 'OSPF' };

// ---------- Ethernet (+ 802.1Q opcional) ----------
export function eth({ src, dst, type, vlan, pcp = 0 }) {
  return {
    meta: { l2: true },
    build: (inner, outer, im) => {
      const et = type ?? im[0]?.ethertype ?? ETH.IPV4;
      const fields = [
        F.mac('MAC destino', dst, { info: dst === 'ff:ff:ff:ff:ff:ff' ? 'Broadcast: lo reciben todos los equipos del dominio de difusión (VLAN).' : 'A qué placa de red va la trama dentro de este segmento.' }),
        F.mac('MAC origen', src, { info: 'Placa que envía la trama. Los switches la aprenden en su tabla MAC.' }),
      ];
      if (vlan != null) {
        fields.push(F.u16('TPID', 0x8100, { k: 'hex', d: '0x8100 (802.1Q)', info: 'Indica que viene una etiqueta de VLAN.' }));
        fields.push(F.bits('PCP (prioridad)', 3, pcp, { info: 'Prioridad de calidad de servicio 802.1p (0–7).' }));
        fields.push(F.bits('DEI', 1, 0, { info: 'Elegible para descarte ante congestión.' }));
        fields.push(F.bits('VLAN ID', 12, vlan, { d: String(vlan), info: 'Número de VLAN: así viaja por un troncal (trunk).' }));
      }
      fields.push(F.u16('Tipo (EtherType)', et, { k: 'hex', d: `0x${hex(et, 4)} (${ethNames[et] || '?'})`, info: 'Qué protocolo viene adentro.' }));
      return { name: vlan != null ? `Ethernet II + 802.1Q (VLAN ${vlan})` : 'Ethernet II', short: vlan != null ? `Eth·VLAN${vlan}` : 'Ethernet', color: 'c0', fields };
    },
  };
}

// ---------- ARP ----------
export function arp({ op, smac, sip, tmac = '00:00:00:00:00:00', tip }) {
  return {
    meta: { ethertype: ETH.ARP },
    build: () => ({
      name: 'ARP', color: 'c1',
      fields: [
        F.u16('Tipo de hardware', 1, { d: '1 (Ethernet)' }),
        F.u16('Tipo de protocolo', 0x0800, { d: '0x0800 (IPv4)' }),
        F.u8('Largo de hardware', 6), F.u8('Largo de protocolo', 4),
        F.u16('Operación', op, { d: op === 1 ? '1 (pregunta / request)' : '2 (respuesta / reply)', info: op === 1 ? '"¿Quién tiene esta IP? Avisale a…"' : '"Esa IP la tengo yo, mi MAC es…"' }),
        F.mac('MAC del emisor', smac), F.ip4('IP del emisor', sip),
        F.mac('MAC buscada', tmac, { info: op === 1 ? 'En la pregunta va en ceros: es justo lo que no sabemos.' : '' }),
        F.ip4('IP buscada', tip),
      ],
    }),
  };
}

// ---------- IPv4 ----------
export function ip4({ src, dst, ttl = 64, id = 0x1c46, df = true, tos = 0, proto }) {
  return {
    meta: { ethertype: ETH.IPV4, src, dst, v: 4 },
    build: (inner, outer, im) => {
      const p = proto ?? im[0]?.ipproto ?? 6;
      const fields = [
        F.bits('Versión', 4, 4, { d: '4' }),
        F.bits('IHL (largo del encabezado)', 4, 5, { d: '5 (×4 = 20 bytes)' }),
        F.bits('DSCP', 6, tos >> 2, { info: 'Marca de calidad de servicio.' }), F.bits('ECN', 2, tos & 3),
        F.u16('Largo total', 20 + inner.length, { d: `${20 + inner.length} bytes` }),
        F.u16('Identificación', id, { k: 'hex' }),
        F.bits('Flags: reservado', 1, 0), F.bits("Flags: DF (no fragmentar)", 1, df ? 1 : 0), F.bits('Flags: MF (más fragmentos)', 1, 0),
        F.bits('Offset de fragmento', 13, 0),
        F.u8('TTL', ttl, { info: 'Cada router le resta 1; en 0 se descarta (evita loops). traceroute juega con esto.' }),
        F.u8('Protocolo', p, { d: `${p} (${ipProtoNames[p] || '?'})` }),
        F.u16('Checksum del encabezado', 0),
        F.ip4('IP origen', src), F.ip4('IP destino', dst),
      ];
      fillChecksum(fields, 'Checksum del encabezado', (b) => inetChecksum(b));
      return { name: 'IPv4', short: 'IPv4', color: 'c1', fields };
    },
  };
}

// ---------- IPv6 ----------
export function ip6({ src, dst, hop = 64, next, flow = 0 }) {
  return {
    meta: { ethertype: ETH.IPV6, src, dst, v: 6 },
    build: (inner, outer, im) => {
      const nh = next ?? im[0]?.ipproto ?? 6;
      return {
        name: 'IPv6', color: 'c1',
        fields: [
          F.bits('Versión', 4, 6, { d: '6' }), F.bits('Clase de tráfico', 8, 0), F.bits('Etiqueta de flujo', 20, flow, { k: 'hex' }),
          F.u16('Largo de la carga', inner.length, { d: `${inner.length} bytes` }),
          F.u8('Siguiente encabezado', nh, { d: `${nh} (${ipProtoNames[nh] || '?'})` }),
          F.u8('Límite de saltos', hop, { info: 'Equivalente al TTL de IPv4.' }),
          F.ip6('IP origen', src), F.ip6('IP destino', dst),
        ],
      };
    },
  };
}

function pseudo(outer, proto, len) {
  const ip = [...outer].reverse().find((m) => m.v);
  if (!ip) return new Uint8Array(0);
  if (ip.v === 4) return concat(ip4b(ip.src), ip4b(ip.dst), new Uint8Array([0, proto, len >> 8, len & 255]));
  return concat(ip6b(ip.src), ip6b(ip.dst), new Uint8Array([0, 0, len >> 8, len & 255, 0, 0, 0, proto]));
}

// ---------- ICMP ----------
const icmpTypes = { 0: 'Echo reply (respuesta de ping)', 3: 'Destino inalcanzable', 5: 'Redirección', 8: 'Echo request (ping)', 11: 'Tiempo excedido (TTL = 0)' };
export function icmp({ type, code = 0, id = 1, seq = 1, data, rest }) {
  return {
    meta: { ipproto: 1 },
    build: (inner) => {
      const fields = [
        F.u8('Tipo', type, { d: `${type} (${icmpTypes[type] || '?'})` }),
        F.u8('Código', code, { d: type === 3 ? `${code} (${['red', 'host', 'protocolo', 'puerto'][code] || code} inalcanzable)` : String(code) }),
        F.u16('Checksum', 0),
      ];
      if (rest) fields.push(F.u32('Sin uso', 0));
      else { fields.push(F.u16('Identificador', id), F.u16('Número de secuencia', seq)); }
      fields.push(F.bytes(rest ? 'Encabezado original (IP + 8 bytes)' : 'Datos', data ?? te.encode('abcdefghijklmnopqrstuvwabcdefghi')));
      fillChecksum(fields, 'Checksum', (b) => inetChecksum(b, inner));
      return { name: 'ICMP', color: 'c3', fields };
    },
  };
}

const icmp6Types = { 128: 'Echo request', 129: 'Echo reply', 133: 'Router Solicitation', 134: 'Router Advertisement', 135: 'Neighbor Solicitation', 136: 'Neighbor Advertisement' };
export function icmp6({ type, code = 0, body = [] }) {
  return {
    meta: { ipproto: 58 },
    build: (inner, outer) => {
      const fields = [F.u8('Tipo', type, { d: `${type} (${icmp6Types[type] || '?'})` }), F.u8('Código', code), F.u16('Checksum', 0), ...body.map((f) => ({ ...f }))];
      const len = encFields(fields).length + inner.length;
      fillChecksum(fields, 'Checksum', (b) => inetChecksum(pseudo(outer, 58, len), b, inner));
      return { name: 'ICMPv6', color: 'c3', fields };
    },
  };
}

// ---------- UDP ----------
export function udp({ sp, dp }) {
  return {
    meta: { ipproto: 17, sp, dp },
    build: (inner, outer) => {
      const len = 8 + inner.length;
      const fields = [F.u16('Puerto origen', sp), F.u16('Puerto destino', dp), F.u16('Largo', len, { d: `${len} bytes` }), F.u16('Checksum', 0)];
      fillChecksum(fields, 'Checksum', (b) => inetChecksum(pseudo(outer, 17, len), b, inner) || 0xffff);
      return { name: 'UDP', color: 'c2', fields };
    },
  };
}

// ---------- TCP ----------
const TF = ['CWR', 'ECE', 'URG', 'ACK', 'PSH', 'RST', 'SYN', 'FIN'];
export function tcp({ sp, dp, seq = 0, ack = 0, flags = 'ACK', win = 64240, mss }) {
  return {
    meta: { ipproto: 6, sp, dp },
    build: (inner, outer) => {
      const fl = flags.split(/[ ,]+/).filter(Boolean).map((s) => s.toUpperCase());
      let fv = 0;
      TF.forEach((n, i) => { if (fl.includes(n)) fv |= 1 << (7 - i); });
      const opts = [];
      if (mss) {
        opts.push(F.u8('Opción: tipo', 2, { d: '2 (MSS)', sub: true }), F.u8('Opción: largo', 4, { sub: true }), F.u16('Opción: MSS', mss, { sub: true, info: 'Tamaño máximo de segmento que acepta este extremo.' }));
        opts.push(F.u8('Opción: NOP', 1, { sub: true }), F.u8('Opción: tipo', 3, { d: '3 (Window scale)', sub: true }), F.u8('Opción: largo', 3, { sub: true }), F.u8('Opción: escala', 7, { sub: true }));
        opts.push(F.u8('Opción: NOP', 1, { sub: true }), F.u8('Opción: NOP', 1, { sub: true }), F.u8('Opción: tipo', 4, { d: '4 (SACK permitido)', sub: true }), F.u8('Opción: largo', 2, { sub: true }));
      }
      const optLen = opts.length ? encFields(opts.map((o) => ({ ...o }))).length : 0;
      const doff = 5 + optLen / 4;
      const fields = [
        F.u16('Puerto origen', sp), F.u16('Puerto destino', dp),
        F.u32('Número de secuencia', seq, { d: String(seq), info: 'Posición del primer byte de este segmento en el flujo.' }),
        F.u32('Número de acuse (ACK)', ack, { d: String(ack), info: 'Próximo byte que espero recibir del otro lado.' }),
        F.bits('Largo del encabezado', 4, doff, { d: `${doff} (×4 = ${doff * 4} bytes)` }), F.bits('Reservado', 4, 0),
        F.u8('Flags', fv, { d: `0x${hex(fv)} [${fl.join(', ')}]`, flags: TF.map((n) => ({ n, on: fl.includes(n) })) }),
        F.u16('Ventana', win, { info: 'Cuántos bytes más puedo recibir sin que me confirmes.' }),
        F.u16('Checksum', 0), F.u16('Puntero urgente', 0),
        ...opts,
      ];
      const len = doff * 4 + inner.length;
      fillChecksum(fields, 'Checksum', (b) => inetChecksum(pseudo(outer, 6, len), b, inner));
      return { name: 'TCP', color: 'c2', fields };
    },
  };
}

// ---------- DNS ----------
export function dnsName(name) {
  if (name === '.' || name === '') return new Uint8Array([0]);
  const parts = name.replace(/\.$/, '').split('.');
  const out = [];
  for (const p of parts) { out.push(p.length, ...te.encode(p)); }
  out.push(0);
  return new Uint8Array(out);
}
const RR = { A: 1, NS: 2, CNAME: 5, SOA: 6, MX: 15, TXT: 16, AAAA: 28, OPT: 41, DS: 43, RRSIG: 46, DNSKEY: 48, HTTPS: 65 };
const RRn = Object.fromEntries(Object.entries(RR).map(([k, v]) => [v, k]));
export function dns({ id = 0x2f1a, qr = 0, rd = 1, ra = 0, aa = 0, ad = 0, cd = 0, rcode = 0, q = [], an = [], ns = [], ar = [], tcpLen = false }) {
  return {
    meta: {},
    build: () => {
      const fields = [];
      fields.push(F.u16('ID de transacción', id, { k: 'hex', info: 'La respuesta trae el mismo ID: así se emparejan.' }));
      fields.push(F.bits('QR', 1, qr, { d: qr ? '1 (respuesta)' : '0 (consulta)' }));
      fields.push(F.bits('Opcode', 4, 0, { d: '0 (consulta estándar)' }));
      fields.push(F.bits('AA (autoritativa)', 1, aa), F.bits('TC (truncada)', 1, 0));
      fields.push(F.bits('RD (recursión deseada)', 1, rd, { info: 'El cliente le pide al resolver que haga todo el trabajo.' }));
      fields.push(F.bits('RA (recursión disponible)', 1, ra), F.bits('Z', 1, 0));
      fields.push(F.bits('AD (datos autenticados)', 1, ad, { info: 'DNSSEC: el resolver validó las firmas.' }), F.bits('CD (no validar)', 1, cd));
      fields.push(F.bits('RCODE', 4, rcode, { d: `${rcode} (${['OK', 'Error de formato', 'Falla del servidor', 'NXDOMAIN (no existe)'][rcode] || rcode})` }));
      fields.push(F.u16('Preguntas', q.length), F.u16('Respuestas', an.length), F.u16('Autoridad', ns.length), F.u16('Adicionales', ar.length));
      for (const x of q) {
        fields.push(F.bytes('Pregunta: nombre', dnsName(x.name), { d: x.name }));
        fields.push(F.u16('Pregunta: tipo', RR[x.type], { d: `${x.type} (${RR[x.type]})` }), F.u16('Pregunta: clase', 1, { d: 'IN (Internet)' }));
      }
      const rrs = (list, label) => {
        for (const r of list) {
          if (r.type === 'OPT') {
            fields.push(F.u8(`${label}: nombre`, 0, { d: '<raíz>' }), F.u16(`${label}: tipo`, 41, { d: 'OPT (EDNS0)' }));
            fields.push(F.u16(`${label}: tamaño UDP`, 1232), F.u8(`${label}: RCODE ext.`, 0), F.u8(`${label}: versión EDNS`, 0));
            fields.push(F.bits(`${label}: DO (quiero DNSSEC)`, 1, r.do ? 1 : 0, { info: 'DNSSEC OK: pide que vengan las firmas RRSIG.' }), F.bits(`${label}: Z`, 15, 0), F.u16(`${label}: largo de datos`, 0));
            continue;
          }
          const nameB = r.ptr ? new Uint8Array([0xc0, 0x0c]) : dnsName(r.name);
          fields.push(F.bytes(`${label}: nombre`, nameB, { d: r.ptr ? `${r.name} (puntero 0xc00c)` : r.name, info: r.ptr ? 'Compresión: apunta al nombre que ya apareció en la pregunta.' : '' }));
          fields.push(F.u16(`${label}: tipo`, RR[r.type], { d: r.type }), F.u16(`${label}: clase`, 1, { d: 'IN' }));
          fields.push(F.u32(`${label}: TTL`, r.ttl ?? 300, { d: `${r.ttl ?? 300} s`, info: 'Cuánto tiempo se puede guardar en caché.' }));
          let data;
          if (r.type === 'A') data = ip4b(r.data);
          else if (r.type === 'AAAA') data = ip6b(r.data);
          else if (r.type === 'NS' || r.type === 'CNAME') data = dnsName(r.data);
          else if (r.type === 'TXT') data = concat(new Uint8Array([r.data.length]), te.encode(r.data));
          else data = r.raw || rnd(r.name + r.type, r.len || 64);
          fields.push(F.u16(`${label}: largo de datos`, data.length));
          fields.push(F.bytes(`${label}: datos`, data, { d: r.d || (typeof r.data === 'string' ? r.data : undefined), info: r.info || '' }));
        }
      };
      rrs(an, 'Respuesta'); rrs(ns, 'Autoridad'); rrs(ar, 'Adicional');
      if (tcpLen) {
        const len = encFields(fields.map((f) => ({ ...f }))).length;
        fields.unshift(F.u16('Largo (DNS sobre TCP/HTTPS)', len));
      }
      return { name: 'DNS', color: 'c4', fields, info: 'Cada etiqueta del nombre va precedida por su largo: 7example3com0.' };
    },
  };
}
export { RR, RRn };

// ---------- DHCP (BOOTP + opciones) ----------
const dhcpMsg = { 1: 'DISCOVER', 2: 'OFFER', 3: 'REQUEST', 5: 'ACK', 6: 'NAK', 7: 'RELEASE' };
export function dhcp({ op, msg, xid = 0x3903f326, ciaddr = '0.0.0.0', yiaddr = '0.0.0.0', siaddr = '0.0.0.0', chaddr, opts = [] }) {
  return {
    meta: {},
    build: () => {
      const fields = [
        F.u8('Op', op, { d: op === 1 ? '1 (pedido del cliente)' : '2 (respuesta del servidor)' }),
        F.u8('Tipo de hardware', 1, { d: '1 (Ethernet)' }), F.u8('Largo de dirección HW', 6), F.u8('Saltos', 0, { info: 'Lo incrementa un relay DHCP (ip helper-address).' }),
        F.u32('ID de transacción (xid)', xid, { k: 'hex' }),
        F.u16('Segundos', 0), F.u16('Flags', 0x8000, { d: '0x8000 (respondé por broadcast)' }),
        F.ip4('IP del cliente (ciaddr)', ciaddr), F.ip4('IP ofrecida (yiaddr)', yiaddr, { info: 'La IP que el servidor le da al cliente.' }),
        F.ip4('IP del servidor (siaddr)', siaddr), F.ip4('IP del relay (giaddr)', '0.0.0.0'),
        F.bytes('MAC del cliente (chaddr)', concat(new Uint8Array(chaddr.split(':').map((x) => parseInt(x, 16))), new Uint8Array(10)), { d: chaddr }),
        F.bytes('Nombre del servidor (sname)', new Uint8Array(64), { d: '(vacío, 64 bytes)' }),
        F.bytes('Archivo de booteo (file)', new Uint8Array(128), { d: '(vacío, 128 bytes)' }),
        F.u32('Magic cookie', 0x63825363, { k: 'hex', d: '0x63825363 (DHCP)' }),
        F.u8('Opción 53: tipo', 53, { sub: true }), F.u8('Opción 53: largo', 1, { sub: true }), F.u8('Opción 53: mensaje', msg, { d: `${msg} (${dhcpMsg[msg]})`, sub: true }),
      ];
      for (const o of opts) {
        fields.push(F.u8(`Opción ${o.code}: tipo`, o.code, { d: `${o.code} (${o.name})`, sub: true }));
        fields.push(F.u8(`Opción ${o.code}: largo`, o.bytes.length, { sub: true }));
        fields.push(F.bytes(`Opción ${o.code}: ${o.name}`, o.bytes, { d: o.d, sub: true, info: o.info || '' }));
      }
      fields.push(F.u8('Fin de opciones', 255));
      return { name: `DHCP ${dhcpMsg[msg]}`, short: 'DHCP', color: 'c4', fields };
    },
  };
}
export const dopt = {
  ip: (code, name, ip, info) => ({ code, name, bytes: ip4b(ip), d: ip, info }),
  ips: (code, name, ips) => ({ code, name, bytes: concat(...ips.map(ip4b)), d: ips.join(', ') }),
  u32: (code, name, v, d) => ({ code, name, bytes: new Uint8Array([v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255]), d: d || String(v) }),
  text: (code, name, s) => ({ code, name, bytes: te.encode(s), d: s }),
  list: (code, name, arr, d) => ({ code, name, bytes: new Uint8Array(arr), d }),
};

// ---------- Datos opacos (cifrados) ----------
export function opaque(name, seed, n, info, color = 'c7') {
  return { meta: {}, build: () => ({ name, color, info, fields: [F.bytes('Datos cifrados', rnd(seed, n), { info: info || 'Sin la clave, son bytes indistinguibles de ruido.' })] }) };
}
