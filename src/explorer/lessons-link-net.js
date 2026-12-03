// Lecciones: Enlace y acceso / Red y ruteo
import { H, lan, T, U, LE, byteLen, packet, F, te, rnd, concat } from './common.js';
import { eth, arp, ip4, ip6, icmp, icmp6, udp, tcp, dhcp, dopt, ETH, opaque } from '../packet/layers.js';
import { layer } from '../packet/core.js';

const A = (id, label, kind) => ({ id, label, kind });

// ---------- 802.11 helpers ----------
function wifiHdr({ type, subtype, toDS = 0, fromDS = 0, prot = 0, a1, a2, a3, seq = 100, name }) {
  const fc0 = (subtype << 4) | (type << 2);
  const fc1 = toDS | (fromDS << 1) | (prot << 6);
  const types = ['Gestión', 'Control', 'Datos'];
  return [
    F.u8('Frame Control: tipo/subtipo', fc0, { d: `${types[type]} / subtipo ${subtype}${name ? ` (${name})` : ''}` }),
    F.u8('Frame Control: flags', fc1, { d: `ToDS=${toDS} FromDS=${fromDS}${prot ? ' Protegida' : ''}`, info: 'ToDS/FromDS dicen si la trama va hacia la red cableada o viene de ella.' }),
    LE.u16('Duración', type === 0 ? 0 : 44),
    F.mac('Dirección 1 (receptor)', a1), F.mac('Dirección 2 (transmisor)', a2), F.mac('Dirección 3 (BSSID / destino)', a3),
    LE.u16('Control de secuencia', seq << 4, { d: `secuencia ${seq}` }),
  ];
}
const ie = (id, name, bytes, d, info) => [F.u8(`IE ${id}: tipo`, id, { d: `${id} (${name})`, sub: true }), F.u8(`IE ${id}: largo`, bytes.length, { sub: true }), F.bytes(`IE ${id}: ${name}`, bytes, { d, sub: true, info })];
const rsn = (akm) => new Uint8Array([1, 0, 0x00, 0x0f, 0xac, 4, 1, 0, 0x00, 0x0f, 0xac, 4, 1, 0, 0x00, 0x0f, 0xac, akm, akm === 8 ? 0xcc : 0x0c, 0]);
const AP = '18:fd:74:ee:00:01', STA = H.pc.mac;
const wifi = (name, fields, color = 'c0') => layer(name, fields, { color });
const llc = (type) => layer('LLC / SNAP', [F.u8('DSAP', 0xaa, { k: 'hex' }), F.u8('SSAP', 0xaa, { k: 'hex' }), F.u8('Control', 3), F.u24('OUI', 0, { k: 'hex' }), F.u16('Tipo', type, { k: 'hex', d: `0x${type.toString(16)} (${type === ETH.EAPOL ? 'EAPOL' : 'IPv4'})` })], { color: 'c0', meta: {} });

function eapolKey(msg, { mic = true, install = false, ack = false, secure = false, data = 0 }) {
  let ki = 2; // versión de descriptor (AES)
  if (msg === 1 || msg === 3) ki |= 1 << 3; // pairwise
  else ki |= 1 << 3;
  if (install) ki |= 1 << 6; if (ack) ki |= 1 << 7; if (mic) ki |= 1 << 8; if (secure) ki |= 1 << 9; if (msg === 3) ki |= 1 << 12;
  const body = [
    F.u8('Tipo de descriptor', 2, { d: '2 (RSN)' }),
    F.u16('Key Information', ki, { k: 'hex', d: `0x${ki.toString(16)} (${[ack && 'ACK', mic && 'MIC', install && 'Install', secure && 'Secure'].filter(Boolean).join(', ')})` }),
    F.u16('Largo de clave', 16), F.u64('Contador de repetición', msg <= 2 ? 1 : 2),
    F.bytes('Nonce', msg === 2 ? rnd('snonce', 32) : msg === 4 ? new Uint8Array(32) : rnd('anonce', 32), { d: msg === 1 || msg === 3 ? 'ANonce (lo elige el AP)' : msg === 2 ? 'SNonce (lo elige el cliente)' : '(vacío)' }),
    F.bytes('IV', new Uint8Array(16)), F.bytes('RSC', new Uint8Array(8)), F.bytes('Reservado', new Uint8Array(8)),
    F.bytes('MIC', mic ? rnd('mic' + msg, 16) : new Uint8Array(16), { d: mic ? 'firma con la clave derivada (KCK)' : '(sin MIC en el mensaje 1)', info: 'Prueba que el otro lado derivó la misma clave sin mandarla nunca.' }),
    F.u16('Largo de datos de clave', data),
  ];
  if (data) body.push(F.bytes('Datos de clave', rnd('gtk' + msg, data), { d: msg === 3 ? 'GTK cifrada (clave de broadcast/multicast)' : 'RSN IE' }));
  const len = byteLen(body);
  return layer(`EAPOL-Key (mensaje ${msg} de 4)`, [F.u8('Versión', 2), F.u8('Tipo', 3, { d: '3 (Key)' }), F.u16('Largo', len), ...body], { color: 'c3' });
}

function pppoe(code, session, tags, name) {
  const tf = [];
  for (const t of tags) { tf.push(F.u16('Tag: tipo', t.type, { d: `0x${t.type.toString(16)} (${t.name})`, sub: true }), F.u16('Tag: largo', t.bytes.length, { sub: true }), F.bytes(`Tag: ${t.name}`, t.bytes, { d: t.d, sub: true })); }
  return layer(`PPPoE ${name}`, [F.bits('Versión', 4, 1), F.bits('Tipo', 4, 1), F.u8('Código', code, { k: 'hex', d: `0x${code.toString(16).padStart(2, '0')} (${name})` }), F.u16('ID de sesión', session, { k: 'hex', info: session ? 'El servidor asignó esta sesión: desde acá todo viaja con este ID.' : 'Todavía no hay sesión.' }), F.u16('Largo', byteLen(tf)), ...tf], { color: 'c1', meta: { ethertype: ETH.PPPOED } });
}
function pppoeSess(session, proto, protoName, body, name) {
  const pf = [F.u16('Protocolo PPP', proto, { k: 'hex', d: `0x${proto.toString(16)} (${protoName})` }), ...body];
  return layer(`PPPoE Sesión · ${name}`, [F.bits('Versión', 4, 1), F.bits('Tipo', 4, 1), F.u8('Código', 0, { d: '0x00 (datos de sesión)' }), F.u16('ID de sesión', session, { k: 'hex' }), F.u16('Largo', byteLen(pf)), ...pf], { color: 'c1', meta: { ethertype: ETH.PPPOES } });
}
const tag = (type, name, s) => ({ type, name, bytes: typeof s === 'string' ? te.encode(s) : s, d: typeof s === 'string' ? s || '(cualquiera)' : undefined });
const MOD = '00:25:9e:aa:00:01', RT = '18:fd:74:aa:bb:10';

function radius(code, id, attrs) {
  const names = { 1: 'Access-Request', 2: 'Access-Accept', 3: 'Access-Reject', 11: 'Access-Challenge' };
  const af = [];
  for (const a of attrs) { af.push(F.u8(`Atributo ${a.t}: tipo`, a.t, { d: `${a.t} (${a.n})`, sub: true }), F.u8(`Atributo ${a.t}: largo`, a.b.length + 2, { sub: true }), F.bytes(`Atributo ${a.t}: ${a.n}`, a.b, { d: a.d, sub: true, info: a.info || '' })); }
  const len = 20 + byteLen(af);
  return layer(`RADIUS ${names[code]}`, [F.u8('Código', code, { d: `${code} (${names[code]})` }), F.u8('Identificador', id), F.u16('Largo', len), F.bytes('Autenticador', rnd('auth' + code + id, 16), { info: 'En la respuesta es un hash con el secreto compartido: así el switch sabe que contestó el RADIUS de verdad.' }), ...af], { color: 'c4' });
}
const ra = (t, n, v, info) => ({ t, n, b: typeof v === 'string' ? te.encode(v) : v, d: typeof v === 'string' ? v : undefined, info });
function eap(code, id, type, data, name) {
  const f = [F.u8('Código EAP', code, { d: `${code} (${['', 'Request', 'Response', 'Success', 'Failure'][code]})` }), F.u8('ID', id)];
  const rest = type != null ? [F.u8('Tipo', type, { d: `${type} (${{ 1: 'Identity', 25: 'PEAP', 13: 'EAP-TLS' }[type] || type})` }), ...(data ? [F.bytes('Datos', data, { d: new TextDecoder().decode(data) })] : [])] : [];
  const len = 4 + byteLen(rest);
  return [...f, F.u16('Largo EAP', len), ...rest];
}
function eapol(type, eapFields, name) {
  const len = eapFields ? byteLen(eapFields) : 0;
  return layer(name, [F.u8('Versión', 2, { d: '2 (802.1X-2004)' }), F.u8('Tipo', type, { d: `${type} (${['EAP-Packet', 'Start', 'Logoff', 'Key'][type]})` }), F.u16('Largo', len), ...(eapFields || [])], { color: 'c3', meta: { ethertype: ETH.EAPOL } });
}

export const linkLessons = [
  {
    id: 'ethernet', cat: 'enlace', name: 'Ethernet y switches', title: 'Ethernet y cómo aprende un switch',
    summary: 'Ethernet mueve tramas dentro de un mismo segmento usando direcciones MAC. El switch no sabe nada de IP: mira la MAC de origen para aprender en qué puerto está cada equipo y la de destino para decidir por dónde mandar.',
    actors: [A('a', 'PC-A', 'pc'), A('sw', 'Switch', 'switch'), A('b', 'PC-B', 'pc'), A('c', 'PC-C', 'pc')],
    steps: [
      { f: 'a', t: 'sw', label: 'Trama A → B', text: 'PC-A manda una trama a la MAC de PC-B. El switch anota: "MAC de A está en el puerto 1". Todavía no sabe dónde está B.', pkt: () => packet(eth({ src: H.pc.mac, dst: H.pc2.mac }), ip4({ src: H.pc.ip, dst: H.pc2.ip }), icmp({ type: 8 })) },
      { f: 'sw', t: 'b', label: 'Inundación (flooding)', text: 'Como no conoce la MAC destino, la copia por todos los puertos menos por el que entró (B y C la reciben). C la descarta porque no es para él.', pkt: () => packet(eth({ src: H.pc.mac, dst: H.pc2.mac }), ip4({ src: H.pc.ip, dst: H.pc2.ip }), icmp({ type: 8 })) },
      { f: 'sw', t: 'c', label: 'Copia a C (la descarta)', text: 'Esto es normal la primera vez. Si la tabla MAC se llena (o hay un ataque de MAC flooding), el switch inunda todo y se vuelve un hub.', pkt: () => packet(eth({ src: H.pc.mac, dst: H.pc2.mac }), ip4({ src: H.pc.ip, dst: H.pc2.ip }), icmp({ type: 8 })) },
      { f: 'b', t: 'sw', label: 'Respuesta B → A', text: 'B contesta. El switch aprende "MAC de B en el puerto 2". Ya conoce a A, así que la manda solo por el puerto 1.', pkt: () => packet(eth({ src: H.pc2.mac, dst: H.pc.mac }), ip4({ src: H.pc2.ip, dst: H.pc.ip }), icmp({ type: 0 })) },
      { f: 'sw', t: 'a', label: 'Unicast directo', text: 'A partir de ahora A y B se hablan sin molestar a C. Las entradas vencen por inactividad (típico: 300 s). En Cisco: show mac address-table.', pkt: () => packet(eth({ src: H.pc2.mac, dst: H.pc.mac }), ip4({ src: H.pc2.ip, dst: H.pc.ip }), icmp({ type: 0 })) },
    ],
    tips: ['El switch trabaja en capa 2: una VLAN = un dominio de broadcast.', 'Un loop entre switches sin STP genera una tormenta de broadcast que tira la red en segundos.', 'Los primeros 3 bytes de la MAC (OUI) identifican al fabricante.'],
  },
  {
    id: 'arp', cat: 'enlace', name: 'ARP', title: 'ARP: de IP a MAC',
    summary: 'Para mandar un paquete IP dentro de la red local, la PC necesita la MAC del destino (o del gateway, si el destino está afuera). ARP pregunta por broadcast y guarda la respuesta en caché.',
    actors: [A('pc', 'PC 192.168.1.10', 'pc'), A('sw', 'Switch', 'switch'), A('gw', 'Router 192.168.1.1', 'router')],
    steps: [
      { f: 'pc', t: 'sw', label: 'ARP: ¿quién tiene .1?', text: 'La PC quiere salir a internet: el destino no está en su red, así que necesita la MAC del gateway. Pregunta a todos (destino ff:ff:ff:ff:ff:ff).', pkt: () => packet(eth({ src: H.pc.mac, dst: 'ff:ff:ff:ff:ff:ff' }), arp({ op: 1, smac: H.pc.mac, sip: H.pc.ip, tip: H.gw.ip })) },
      { f: 'sw', t: 'gw', label: 'Broadcast a toda la VLAN', text: 'El switch reparte el broadcast por todos los puertos de esa VLAN. Solo el que tiene la IP contesta.', pkt: () => packet(eth({ src: H.pc.mac, dst: 'ff:ff:ff:ff:ff:ff' }), arp({ op: 1, smac: H.pc.mac, sip: H.pc.ip, tip: H.gw.ip })) },
      { f: 'gw', t: 'pc', label: 'ARP: .1 está en 18:fd:…', text: 'El router contesta directo (unicast) a la PC. De paso, él también aprende la MAC de la PC.', pkt: () => packet(eth({ src: H.gw.mac, dst: H.pc.mac }), arp({ op: 2, smac: H.gw.mac, sip: H.gw.ip, tmac: H.pc.mac, tip: H.pc.ip })) },
      { f: 'pc', t: 'gw', label: 'Ahora sí: el paquete', text: 'Con la MAC en la caché (arp -a), la PC arma la trama: MAC destino = router, IP destino = el servidor de internet.', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: '8.8.8.8' }), icmp({ type: 8 })) },
    ],
    tips: ['"Gratuitous ARP": un equipo anuncia su propia IP; sirve para detectar IPs duplicadas.', 'ARP spoofing: alguien responde haciéndose pasar por el gateway. Se mitiga con DHCP snooping + Dynamic ARP Inspection.', 'En Windows: arp -a para ver la caché, arp -d * para borrarla.'],
  },
  {
    id: 'vlan', cat: 'enlace', name: 'VLAN 802.1Q', title: 'VLANs, puertos access y troncales',
    summary: 'Una VLAN divide un switch físico en varias redes separadas. En un puerto access la trama viaja sin etiqueta; en un troncal (trunk) se agregan 4 bytes 802.1Q con el número de VLAN. Para pasar de una VLAN a otra hace falta un router (o un switch de capa 3).',
    actors: [A('a', 'PC Operaciones (VLAN 20)', 'pc'), A('sw', 'Switch', 'switch'), A('r', 'Router (inter-VLAN)', 'router'), A('b', 'PC Ventas (VLAN 30)', 'pc')],
    steps: [
      { f: 'a', t: 'sw', label: 'Trama sin etiqueta', text: 'La PC no sabe que existe una VLAN: manda una trama normal. El puerto access del switch está en la VLAN 20, así que la trama "pertenece" a la 20.', pkt: () => packet(eth({ src: H.pc.mac, dst: H.gw.mac }), ip4({ src: '192.168.20.15', dst: '192.168.30.40' }), icmp({ type: 8 })) },
      { f: 'sw', t: 'r', label: 'Troncal: etiqueta 20', text: 'Para mandarla al router por el troncal, el switch inserta la etiqueta 802.1Q con VLAN ID 20 (si la 20 no fuera la VLAN nativa).', pkt: () => packet(eth({ src: H.pc.mac, dst: H.gw.mac, vlan: 20 }), ip4({ src: '192.168.20.15', dst: '192.168.30.40' }), icmp({ type: 8 })) },
      { f: 'r', t: 'sw', label: 'Rutea: etiqueta 30', text: 'El router recibe en su interfaz VLAN 20, rutea (y acá aplica el firewall: ¿20 puede hablar con 30?) y lo devuelve por el mismo troncal con etiqueta 30. Baja el TTL en 1.', pkt: () => packet(eth({ src: H.gw.mac, dst: 'a4:5e:60:30:30:40', vlan: 30 }), ip4({ src: '192.168.20.15', dst: '192.168.30.40', ttl: 63 }), icmp({ type: 8 })) },
      { f: 'sw', t: 'b', label: 'Access VLAN 30: sin etiqueta', text: 'El switch saca la etiqueta y entrega por el puerto access de la VLAN 30. La PC de ventas recibe una trama común.', pkt: () => packet(eth({ src: H.gw.mac, dst: 'a4:5e:60:30:30:40' }), ip4({ src: '192.168.20.15', dst: '192.168.30.40', ttl: 63 }), icmp({ type: 8 })) },
    ],
    tips: ['VLAN nativa: la que viaja sin etiqueta por el troncal. Tiene que coincidir en ambas puntas; conviene que sea una VLAN sin uso (ej. 999).', 'En MikroTik, con bridge vlan-filtering=yes la tabla /interface bridge vlan define qué puertos llevan cada VLAN tagged/untagged.', 'Router-on-a-stick: un solo cable troncal al router y una subinterfaz por VLAN.'],
  },
  {
    id: 'pppoe', cat: 'enlace', name: 'PPPoE', title: 'PPPoE: cómo se conecta el router al ISP',
    summary: 'Muchos ISP con módem en bridge piden PPPoE: el router "marca" con usuario y contraseña sobre Ethernet. Primero se descubre el concentrador (PADI/PADO/PADR/PADS), después PPP negocia el enlace, autentica y asigna IP.',
    actors: [A('r', 'Tu router (cliente PPPoE)', 'router'), A('m', 'Módem en bridge', 'switch'), A('bras', 'Concentrador del ISP (BRAS)', 'cloud')],
    steps: [
      { f: 'r', t: 'bras', label: 'PADI (broadcast)', text: 'PPPoE Active Discovery Initiation: "¿hay algún concentrador?". Va a la MAC de broadcast; el módem en bridge lo deja pasar tal cual.', pkt: () => packet(eth({ src: RT, dst: 'ff:ff:ff:ff:ff:ff', type: ETH.PPPOED }), pppoe(0x09, 0, [tag(0x0101, 'Service-Name', ''), tag(0x0103, 'Host-Uniq', new Uint8Array([0x1a, 0x2b, 0x3c, 0x4d]))], 'PADI')) },
      { f: 'bras', t: 'r', label: 'PADO (oferta)', text: 'El BRAS responde con su nombre (AC-Name). Si hubiera varios, el cliente elige uno.', pkt: () => packet(eth({ src: MOD, dst: RT, type: ETH.PPPOED }), pppoe(0x07, 0, [tag(0x0102, 'AC-Name', 'BRAS-CABA-01'), tag(0x0101, 'Service-Name', ''), tag(0x0103, 'Host-Uniq', new Uint8Array([0x1a, 0x2b, 0x3c, 0x4d]))], 'PADO')) },
      { f: 'r', t: 'bras', label: 'PADR (pedido)', text: 'El router pide la sesión a ese concentrador puntual (ya en unicast).', pkt: () => packet(eth({ src: RT, dst: MOD, type: ETH.PPPOED }), pppoe(0x19, 0, [tag(0x0101, 'Service-Name', ''), tag(0x0103, 'Host-Uniq', new Uint8Array([0x1a, 0x2b, 0x3c, 0x4d]))], 'PADR')) },
      { f: 'bras', t: 'r', label: 'PADS (sesión 0x2e41)', text: 'Confirmación: queda asignado un ID de sesión. Desde ahora las tramas usan EtherType 0x8864.', pkt: () => packet(eth({ src: MOD, dst: RT, type: ETH.PPPOED }), pppoe(0x65, 0x2e41, [tag(0x0101, 'Service-Name', '')], 'PADS')) },
      { f: 'r', t: 'bras', label: 'LCP Configure-Request', text: 'PPP negocia el enlace: MRU 1492 (8 bytes menos que Ethernet por el encabezado PPPoE+PPP) y método de autenticación.', pkt: () => packet(eth({ src: RT, dst: MOD, type: ETH.PPPOES }), pppoeSess(0x2e41, 0xc021, 'LCP', [F.u8('Código', 1, { d: '1 (Configure-Request)' }), F.u8('ID', 1), F.u16('Largo', 14), F.u8('Opción: tipo', 1, { d: '1 (MRU)' }), F.u8('Opción: largo', 4), F.u16('MRU', 1492, { info: 'Por esto en PPPoE se usa MTU 1492 y conviene ajustar el MSS (mangle change-mss).' }), F.u8('Opción: tipo', 5, { d: '5 (Magic number)' }), F.u8('Opción: largo', 6), F.u32('Magic number', 0x5f3a9c21, { k: 'hex' })], 'LCP')) },
      { f: 'r', t: 'bras', label: 'PAP: usuario y clave', text: 'Autenticación PAP: el usuario y la clave viajan en texto claro hasta el BRAS (por eso algunos ISP usan CHAP, que manda un hash).', pkt: () => { const u = te.encode('cliente@isp'), p = te.encode('********'); return packet(eth({ src: RT, dst: MOD, type: ETH.PPPOES }), pppoeSess(0x2e41, 0xc023, 'PAP', [F.u8('Código', 1, { d: '1 (Authenticate-Request)' }), F.u8('ID', 1), F.u16('Largo', 6 + u.length + p.length), F.u8('Largo usuario', u.length), F.bytes('Usuario', u, { d: 'cliente@isp' }), F.u8('Largo clave', p.length), F.bytes('Clave', p, { d: '******** (texto claro en el paquete real)' })], 'PAP')); } },
      { f: 'bras', t: 'r', label: 'IPCP: tu IP es 203.0.113.x', text: 'IPCP asigna la IP pública (y DNS). En MikroTik aparece como interfaz pppoe-out1 y, con add-default-route=yes, crea la ruta por defecto.', pkt: () => packet(eth({ src: MOD, dst: RT, type: ETH.PPPOES }), pppoeSess(0x2e41, 0x8021, 'IPCP', [F.u8('Código', 3, { d: '3 (Configure-Nak: "usá esta")' }), F.u8('ID', 2), F.u16('Largo', 10), F.u8('Opción: tipo', 3, { d: '3 (Dirección IP)' }), F.u8('Opción: largo', 6), F.ip4('IP asignada', '203.0.113.33')], 'IPCP')) },
      { f: 'r', t: 'bras', label: 'Tráfico IP sobre PPPoE', text: 'Cada paquete IP viaja dentro de PPPoE (protocolo PPP 0x0021). Si el ISP corta, el router reintenta todo el descubrimiento.', pkt: () => packet(eth({ src: RT, dst: MOD, type: ETH.PPPOES }), pppoeSess(0x2e41, 0x0021, 'IPv4', [], 'IP'), ip4({ src: '203.0.113.33', dst: '8.8.8.8' }), icmp({ type: 8 })) },
    ],
    tips: ['Si la sesión PPPoE no levanta, mirá el log: "authentication failed" es usuario/clave; "timeout" en PADI suele ser el módem no en bridge o VLAN del ISP mal puesta.', 'MTU 1492 + mangle change-mss=clamp-to-pmtu evita páginas que "cargan a medias".'],
  },
  {
    id: 'wifi', cat: 'enlace', name: 'Wi-Fi (802.11)', title: 'Cómo se conecta un equipo a un Wi-Fi',
    summary: 'El access point anuncia la red con beacons. El cliente se autentica (en redes abiertas es un trámite), se asocia, y recién ahí puede mandar datos. Las tramas 802.11 tienen hasta 4 direcciones MAC y se convierten a Ethernet en el AP.',
    actors: [A('sta', 'Notebook', 'pc'), A('ap', 'Access Point', 'ap'), A('gw', 'Router', 'router')],
    steps: [
      { f: 'ap', t: 'sta', label: 'Beacon "Invitados"', text: 'El AP grita su SSID unas 10 veces por segundo (cada 100 TU ≈ 102 ms) con las velocidades y la seguridad que soporta.', pkt: () => packet(wifi('802.11 Beacon', [...wifiHdr({ type: 0, subtype: 8, name: 'Beacon', a1: 'ff:ff:ff:ff:ff:ff', a2: AP, a3: AP }), LE.u64('Marca de tiempo', 123456789012), LE.u16('Intervalo de beacon', 100, { d: '100 TU (~102 ms)' }), LE.u16('Capacidades', 0x0411, { d: '0x0411 (ESS, privacidad)' }), ...ie(0, 'SSID', te.encode('Invitados'), 'Invitados'), ...ie(1, 'Velocidades', new Uint8Array([0x82, 0x84, 0x8b, 0x96, 0x0c, 0x12, 0x18, 0x24]), '1, 2, 5.5, 11, 6, 9, 12, 18 Mbps'), ...ie(3, 'Canal', new Uint8Array([6]), 'canal 6'), ...ie(48, 'RSN', rsn(2), 'WPA2-PSK, AES-CCMP')])) },
      { f: 'sta', t: 'ap', label: 'Probe Request', text: 'El cliente también puede preguntar activamente por redes conocidas (por eso los celulares "filtran" los nombres de redes guardadas).', pkt: () => packet(wifi('802.11 Probe Request', [...wifiHdr({ type: 0, subtype: 4, name: 'Probe Request', a1: 'ff:ff:ff:ff:ff:ff', a2: STA, a3: 'ff:ff:ff:ff:ff:ff' }), ...ie(0, 'SSID', te.encode('Invitados'), 'Invitados')])) },
      { f: 'sta', t: 'ap', label: 'Authentication (abierta)', text: 'En WPA2 esta autenticación 802.11 es "Open System": un formalismo. La seguridad real viene después con el 4-way handshake.', pkt: () => packet(wifi('802.11 Authentication', [...wifiHdr({ type: 0, subtype: 11, name: 'Authentication', a1: AP, a2: STA, a3: AP }), LE.u16('Algoritmo', 0, { d: '0 (Open System)' }), LE.u16('Secuencia', 1), LE.u16('Estado', 0, { d: '0 (éxito)' })])) },
      { f: 'sta', t: 'ap', label: 'Association Request', text: 'El cliente pide unirse a la red y declara qué soporta.', pkt: () => packet(wifi('802.11 Association Request', [...wifiHdr({ type: 0, subtype: 0, name: 'Association Request', a1: AP, a2: STA, a3: AP }), LE.u16('Capacidades', 0x0431), LE.u16('Intervalo de escucha', 10), ...ie(0, 'SSID', te.encode('Invitados'), 'Invitados'), ...ie(48, 'RSN', rsn(2), 'WPA2-PSK')])) },
      { f: 'ap', t: 'sta', label: 'Association Response (AID 3)', text: 'El AP acepta y le da un número de asociación. Si la red es WPA2/WPA3, sigue el 4-way handshake (ver lección WPA3).', pkt: () => packet(wifi('802.11 Association Response', [...wifiHdr({ type: 0, subtype: 1, name: 'Association Response', a1: STA, a2: AP, a3: AP }), LE.u16('Capacidades', 0x0411), LE.u16('Estado', 0, { d: '0 (éxito)' }), LE.u16('ID de asociación', 0xc003, { d: 'AID 3' })])) },
      { f: 'sta', t: 'ap', label: 'Datos (cifrados)', text: 'Una trama de datos ToDS=1: dirección 1 = AP, 2 = cliente, 3 = destino final (el router). El AP la convierte en Ethernet; si el SSID está mapeado a una VLAN, la etiqueta.', pkt: () => packet(wifi('802.11 Datos (QoS)', [...wifiHdr({ type: 2, subtype: 8, toDS: 1, prot: 1, name: 'QoS Data', a1: AP, a2: STA, a3: H.gw.mac }), LE.u16('QoS Control', 0), F.bytes('Encabezado CCMP', rnd('ccmp', 8), { d: 'número de paquete + ID de clave' })]), opaque('Carga cifrada (AES-CCMP)', 'wifidata', 64, 'Adentro viaja LLC/SNAP + IP, pero cifrado con la clave de sesión (PTK).')) },
      { f: 'ap', t: 'gw', label: 'Sale como Ethernet', text: 'Del lado cableado ya es una trama Ethernet común (con etiqueta de VLAN si corresponde: ej. SSID Invitados → VLAN 50).', pkt: () => packet(eth({ src: STA, dst: H.gw.mac, vlan: 50 }), ip4({ src: '192.168.50.23', dst: '8.8.8.8' }), icmp({ type: 8 })) },
    ],
    tips: ['2,4 GHz llega más lejos; 5 GHz tiene más canales y menos interferencia. En 2,4 usá solo canales 1, 6 u 11.', 'Un SSID por VLAN (empleados, invitados) es la forma prolija de separar redes inalámbricas.'],
  },
  {
    id: 'wpa3', cat: 'enlace', name: 'WPA3', title: 'WPA3-SAE y el 4-way handshake',
    summary: 'WPA3-Personal reemplaza la PSK de WPA2 por SAE ("Dragonfly"): ambos lados prueban que conocen la contraseña sin que viaje nada que permita adivinarla offline. Después, el 4-way handshake deriva las claves de la sesión.',
    actors: [A('sta', 'Celular', 'pc'), A('ap', 'Access Point', 'ap')],
    steps: [
      { f: 'sta', t: 'ap', label: 'SAE Commit', text: 'El cliente manda un escalar y un elemento de curva elíptica (grupo 19 = P-256) derivados de la contraseña y de números aleatorios. Capturarlo no sirve para un ataque de diccionario offline.', pkt: () => packet(wifi('802.11 Authentication (SAE Commit)', [...wifiHdr({ type: 0, subtype: 11, name: 'Authentication', a1: AP, a2: STA, a3: AP }), LE.u16('Algoritmo', 3, { d: '3 (SAE)' }), LE.u16('Secuencia', 1, { d: '1 (Commit)' }), LE.u16('Estado', 0), LE.u16('Grupo', 19, { d: '19 (ECC P-256)' }), F.bytes('Escalar', rnd('scalar', 32)), F.bytes('Elemento', rnd('element', 64))])) },
      { f: 'ap', t: 'sta', label: 'SAE Commit (AP)', text: 'El AP hace lo mismo. Con los dos commits, cada lado calcula un secreto compartido (PMK) que nunca viajó.', pkt: () => packet(wifi('802.11 Authentication (SAE Commit)', [...wifiHdr({ type: 0, subtype: 11, name: 'Authentication', a1: STA, a2: AP, a3: AP }), LE.u16('Algoritmo', 3, { d: '3 (SAE)' }), LE.u16('Secuencia', 1), LE.u16('Estado', 0), LE.u16('Grupo', 19), F.bytes('Escalar', rnd('scalar2', 32)), F.bytes('Elemento', rnd('element2', 64))])) },
      { f: 'sta', t: 'ap', label: 'SAE Confirm', text: 'Cada uno manda un hash que prueba que llegó al mismo secreto. Si la contraseña era otra, el confirm no coincide.', pkt: () => packet(wifi('802.11 Authentication (SAE Confirm)', [...wifiHdr({ type: 0, subtype: 11, name: 'Authentication', a1: AP, a2: STA, a3: AP }), LE.u16('Algoritmo', 3), LE.u16('Secuencia', 2, { d: '2 (Confirm)' }), LE.u16('Estado', 0), LE.u16('Send-Confirm', 1), F.bytes('Confirm', rnd('confirm', 32))])) },
      { f: 'ap', t: 'sta', label: 'EAPOL 1/4: ANonce', text: 'Tras la asociación, el AP manda su nonce. Con PMK + ANonce + SNonce + MACs, cada lado calcula la PTK.', pkt: () => packet(wifi('802.11 Datos', wifiHdr({ type: 2, subtype: 8, fromDS: 1, a1: STA, a2: AP, a3: AP, name: 'QoS Data' })), llc(ETH.EAPOL), eapolKey(1, { mic: false, ack: true })) },
      { f: 'sta', t: 'ap', label: 'EAPOL 2/4: SNonce + MIC', text: 'El cliente responde con su nonce y un MIC calculado con la PTK: prueba que tiene la PMK correcta.', pkt: () => packet(wifi('802.11 Datos', wifiHdr({ type: 2, subtype: 8, toDS: 1, a1: AP, a2: STA, a3: AP, name: 'QoS Data' })), llc(ETH.EAPOL), eapolKey(2, { data: 22 })) },
      { f: 'ap', t: 'sta', label: 'EAPOL 3/4: GTK', text: 'El AP manda la clave de grupo (para broadcast/multicast) cifrada y le dice "instalá las claves".', pkt: () => packet(wifi('802.11 Datos', wifiHdr({ type: 2, subtype: 8, fromDS: 1, a1: STA, a2: AP, a3: AP, name: 'QoS Data' })), llc(ETH.EAPOL), eapolKey(3, { install: true, ack: true, secure: true, data: 56 })) },
      { f: 'sta', t: 'ap', label: 'EAPOL 4/4', text: 'Confirmación. Desde acá todo va cifrado con AES-CCMP (o GCMP). WPA3 además obliga a usar PMF: las tramas de gestión (deauth) también van protegidas.', pkt: () => packet(wifi('802.11 Datos', wifiHdr({ type: 2, subtype: 8, toDS: 1, a1: AP, a2: STA, a3: AP, name: 'QoS Data' })), llc(ETH.EAPOL), eapolKey(4, { secure: true })) },
    ],
    tips: ['Con WPA2-PSK, quien captura el 4-way handshake puede probar contraseñas offline. Con SAE, no.', 'Modo de transición WPA2/WPA3 sirve para equipos viejos, pero deja abierta la puerta del ataque de downgrade.'],
  },
  {
    id: 'radius', cat: 'enlace', name: 'RADIUS y 802.1X', title: '802.1X: el puerto no anda hasta que te autenticás',
    summary: 'Con 802.1X el switch (o AP) bloquea el puerto hasta que el equipo se autentica contra un servidor RADIUS. El switch solo es intermediario: pasa EAP del cliente al RADIUS. Como premio, el RADIUS puede decir en qué VLAN va el usuario.',
    actors: [A('pc', 'PC (suplicante)', 'pc'), A('sw', 'Switch (autenticador)', 'switch'), A('rad', 'Servidor RADIUS', 'server')],
    steps: [
      { f: 'pc', t: 'sw', label: 'EAPOL-Start', text: 'Al conectar el cable, el puerto solo deja pasar EAPOL. La PC avisa que quiere autenticarse (va a una MAC multicast especial 01:80:c2:00:00:03).', pkt: () => packet(eth({ src: H.pc.mac, dst: '01:80:c2:00:00:03', type: ETH.EAPOL }), eapol(1, null, 'EAPOL-Start')) },
      { f: 'sw', t: 'pc', label: 'EAP Request/Identity', text: '"¿Quién sos?"', pkt: () => packet(eth({ src: '00:1e:be:11:22:33', dst: H.pc.mac, type: ETH.EAPOL }), eapol(0, eap(1, 1, 1, null), 'EAPOL · EAP')) },
      { f: 'pc', t: 'sw', label: 'EAP Response: vperalta', text: 'La PC responde con su identidad (usuario de dominio o certificado).', pkt: () => packet(eth({ src: H.pc.mac, dst: '01:80:c2:00:00:03', type: ETH.EAPOL }), eapol(0, eap(2, 1, 1, te.encode('vperalta')), 'EAPOL · EAP')) },
      { f: 'sw', t: 'rad', label: 'Access-Request', text: 'El switch mete el EAP dentro de RADIUS (UDP 1812) junto con datos del puerto. Comparte un secreto con el servidor para firmar los mensajes.', pkt: () => packet(eth({ src: '00:1e:be:11:22:33', dst: '3c:ec:ef:00:18:12' }), ip4({ src: '192.168.50.3', dst: '192.168.50.20' }), udp({ sp: 1645, dp: 1812 }), radius(1, 7, [ra(1, 'User-Name', 'vperalta'), ra(4, 'NAS-IP-Address', new Uint8Array([192, 168, 10, 3]), 'IP del switch'), ra(5, 'NAS-Port', new Uint8Array([0, 0, 0, 14]), 'puerto 14'), ra(79, 'EAP-Message', concat(new Uint8Array([2, 1, 0, 13, 1]), te.encode('vperalta'))), ra(80, 'Message-Authenticator', rnd('ma', 16))])) },
      { f: 'rad', t: 'sw', label: 'Access-Challenge', text: 'Empieza el método EAP elegido (PEAP o EAP-TLS): varios ida y vuelta que arman un túnel TLS entre la PC y el RADIUS. El switch no ve la contraseña.', pkt: () => packet(eth({ src: '3c:ec:ef:00:18:12', dst: '00:1e:be:11:22:33' }), ip4({ src: '192.168.50.20', dst: '192.168.50.3' }), udp({ sp: 1812, dp: 1645 }), radius(11, 7, [ra(79, 'EAP-Message', new Uint8Array([1, 2, 0, 6, 25, 0x20]), 'EAP Request PEAP (Start)'), ra(24, 'State', rnd('state', 16)), ra(80, 'Message-Authenticator', rnd('ma2', 16))])) },
      { f: 'rad', t: 'sw', label: 'Access-Accept + VLAN 20', text: 'Usuario válido. Además el RADIUS devuelve atributos de túnel: Tunnel-Type=VLAN, Tunnel-Medium=802, Tunnel-Private-Group-ID=20 → el switch pone el puerto en la VLAN 20.', pkt: () => packet(eth({ src: '3c:ec:ef:00:18:12', dst: '00:1e:be:11:22:33' }), ip4({ src: '192.168.50.20', dst: '192.168.50.3' }), udp({ sp: 1812, dp: 1645 }), radius(2, 9, [ra(64, 'Tunnel-Type', new Uint8Array([0, 0, 0, 13]), '13 (VLAN)'), ra(65, 'Tunnel-Medium-Type', new Uint8Array([0, 0, 0, 6]), '6 (802)'), ra(81, 'Tunnel-Private-Group-ID', '20', 'VLAN asignada dinámicamente'), ra(79, 'EAP-Message', new Uint8Array([3, 9, 0, 4]), 'EAP Success'), ra(80, 'Message-Authenticator', rnd('ma3', 16))])) },
      { f: 'sw', t: 'pc', label: 'EAP Success', text: 'El puerto pasa a "autorizado". La PC recién ahora hace DHCP (y le toca una IP de la VLAN 20).', pkt: () => packet(eth({ src: '00:1e:be:11:22:33', dst: H.pc.mac, type: ETH.EAPOL }), eapol(0, [F.u8('Código EAP', 3, { d: '3 (Success)' }), F.u8('ID', 9), F.u16('Largo EAP', 4)], 'EAPOL · EAP Success')) },
    ],
    tips: ['RADIUS: 1812 autenticación, 1813 accounting. MikroTik usa RADIUS para hotspot, PPPoE server, Wi-Fi y login de administración.', 'Equipos que no saben 802.1X (impresoras) se manejan con MAB: el switch usa la MAC como usuario.'],
  },
  {
    id: 'portal', cat: 'enlace', name: 'Portal cautivo', title: 'Portal cautivo: el "aceptá los términos" del Wi-Fi de invitados',
    summary: 'El equipo se conecta y obtiene IP, pero el gateway intercepta todo hasta que el usuario se loguea. Los sistemas operativos detectan el portal pidiendo una URL conocida por HTTP: si en vez de la respuesta esperada llega una redirección, abren la ventanita de login.',
    actors: [A('pc', 'Celular invitado', 'pc'), A('gw', 'Gateway con hotspot', 'router'), A('net', 'Internet', 'cloud')],
    steps: [
      { f: 'gw', t: 'pc', label: 'DHCP con opción 114', text: 'Al darle IP, el gateway puede avisar la URL del portal (RFC 8910). Los equipos modernos la usan directo; los demás la descubren solos.', pkt: () => packet(eth({ src: H.gw.mac, dst: 'ff:ff:ff:ff:ff:ff' }), ip4({ src: '192.168.50.1', dst: '255.255.255.255' }), udp({ sp: 67, dp: 68 }), dhcp({ op: 2, msg: 5, yiaddr: '192.168.50.23', siaddr: '192.168.50.1', chaddr: H.pc.mac, opts: [dopt.ip(1, 'Máscara', '255.255.255.0'), dopt.ip(3, 'Router', '192.168.50.1'), dopt.text(114, 'URL del portal cautivo', 'https://portal.invitados.local/api')] })) },
      { f: 'pc', t: 'gw', label: 'GET /generate_204', text: 'Android pide http://connectivitycheck.gstatic.com/generate_204 y espera un 204 vacío. (Apple usa captive.apple.com, Windows msftconnecttest.com).', pkt: () => packet(lan('up'), ip4({ src: '192.168.50.23', dst: '142.250.79.99' }), tcp({ sp: 41200, dp: 80, seq: 1, ack: 1, flags: 'PSH,ACK' }), layer('HTTP', [F.text('Línea', 'GET /generate_204 HTTP/1.1\r\n'), F.text('Host', 'Host: connectivitycheck.gstatic.com\r\n'), F.text('Fin', '\r\n')], { color: 'c5' })) },
      { f: 'gw', t: 'pc', label: '302 → portal', text: 'El gateway intercepta (dstnat del puerto 80) y contesta él mismo con una redirección. El celular detecta "no es un 204" y abre el navegador del portal.', pkt: () => packet(lan('down'), ip4({ src: '142.250.79.99', dst: '192.168.50.23' }), tcp({ sp: 80, dp: 41200, seq: 1, ack: 80, flags: 'PSH,ACK' }), layer('HTTP', [F.text('Línea', 'HTTP/1.1 302 Found\r\n'), F.text('Location', 'Location: https://portal.invitados.local/login\r\n'), F.text('Content-Length', 'Content-Length: 0\r\n'), F.text('Fin', '\r\n')], { color: 'c5' })) },
      { f: 'pc', t: 'gw', label: 'Login (HTTPS)', text: 'El usuario acepta términos o pone el código. El gateway asocia la MAC/IP del equipo como autorizada (en MikroTik Hotspot: /ip hotspot active).', pkt: () => packet(lan('up'), ip4({ src: '192.168.50.23', dst: '192.168.50.1' }), tcp({ sp: 41210, dp: 443, seq: 1, ack: 1, flags: 'PSH,ACK' }), opaque('TLS Application Data', 'login', 96, 'POST /login con el código, cifrado.')) },
      { f: 'pc', t: 'net', label: 'GET /generate_204 otra vez', text: 'Ahora el gateway deja pasar: llega a Google de verdad.', pkt: () => packet(lan('up'), ip4({ src: '192.168.50.23', dst: '142.250.79.99' }), tcp({ sp: 41220, dp: 80, seq: 1, ack: 1, flags: 'PSH,ACK' }), layer('HTTP', [F.text('Línea', 'GET /generate_204 HTTP/1.1\r\n'), F.text('Host', 'Host: connectivitycheck.gstatic.com\r\n'), F.text('Fin', '\r\n')], { color: 'c5' })) },
      { f: 'net', t: 'pc', label: '204 No Content', text: 'Respuesta esperada: el sistema marca la red como "con internet" y cierra la ventana del portal.', pkt: () => packet(lan('down'), ip4({ src: '142.250.79.99', dst: '192.168.50.23', ttl: 117 }), tcp({ sp: 80, dp: 41220, seq: 1, ack: 80, flags: 'PSH,ACK' }), layer('HTTP', [F.text('Línea', 'HTTP/1.1 204 No Content\r\n'), F.text('Content-Length', 'Content-Length: 0\r\n'), F.text('Fin', '\r\n')], { color: 'c5' })) },
    ],
    tips: ['Los portales no pueden interceptar HTTPS sin dar error de certificado: por eso los sistemas prueban con HTTP plano.', 'Separá la red de invitados en su VLAN y bloqueá que inicie conexiones hacia las redes internas.'],
  },
];

// ---------- Red y ruteo ----------
const NTP_EPOCH = 2208988800;
const ntpTs = (unix, frac = 0) => (BigInt(unix + NTP_EPOCH) << 32n) | BigInt(frac);
function ntp(mode, { stratum = 0, ref = 0, org = 0n, rec = 0n, xmt = 0n, refts = 0n }) {
  const t = (n, v, info) => F.u64(n, v, { d: v ? new Date(Number((BigInt(v) >> 32n) - BigInt(NTP_EPOCH)) * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC') : '0 (sin dato)', info });
  return layer('NTP', [
    F.bits('LI (aviso de segundo intercalar)', 2, 0), F.bits('Versión', 3, 4), F.bits('Modo', 3, mode, { d: `${mode} (${mode === 3 ? 'cliente' : 'servidor'})` }),
    F.u8('Estrato', stratum, { d: stratum ? `${stratum} (${stratum === 1 ? 'conectado a un reloj de referencia' : 'sincroniza de un estrato ' + (stratum - 1)})` : '0 (sin especificar)' }),
    F.u8('Intervalo de sondeo', 6, { d: '6 (2⁶ = 64 s)' }), F.u8('Precisión', 0xe9, { d: '-23 (≈ 0,1 µs)' }),
    F.u32('Retardo a la raíz', mode === 4 ? 0x0000001a : 0), F.u32('Dispersión de la raíz', mode === 4 ? 0x00000030 : 0),
    F.u32('ID de referencia', ref, { k: 'hex', d: ref ? 'GPS' : '0' }),
    t('Hora de referencia', refts), t('Origen (T1)', org, 'Copia del "transmit" del cliente: así empareja la respuesta.'), t('Recepción (T2)', rec, 'Cuándo llegó al servidor.'), t('Transmisión (T3/T1)', xmt, 'Cuándo salió de quien manda.'),
  ], { color: 'c4', info: 'offset = ((T2 − T1) + (T3 − T4)) / 2. Con 4 marcas de tiempo el cliente corrige el retardo de la red.' });
}
function igmp(type, group, maxResp = 0) {
  const names = { 0x11: 'Membership Query', 0x16: 'Membership Report v2', 0x17: 'Leave Group' };
  return {
    meta: { ipproto: 2 },
    build: () => {
      const fields = [F.u8('Tipo', type, { k: 'hex', d: `0x${type.toString(16)} (${names[type]})` }), F.u8('Tiempo máx. de respuesta', maxResp, { d: `${maxResp / 10} s` }), F.u16('Checksum', 0), F.ip4('Dirección de grupo', group)];
      const f = fields.find((x) => x.n === 'Checksum');
      f.v = 0; // checksum IGMP sobre el mensaje
      return { name: `IGMP ${names[type]}`, short: 'IGMP', color: 'c3', fields: withCk(fields) };
    },
  };
}
import { encFields, inetChecksum, fillChecksum } from '../packet/core.js';
function withCk(fields) { fillChecksum(fields, 'Checksum', (b) => inetChecksum(b)); return fields; }
function bgp(type, body, name) {
  const len = 19 + byteLen(body);
  return layer(`BGP ${name}`, [F.bytes('Marcador', new Uint8Array(16).fill(255), { d: '16 × 0xff' }), F.u16('Largo', len), F.u8('Tipo', type, { d: `${type} (${name})` }), ...body], { color: 'c4' });
}
const mcastMac = (ip) => { const p = ip.split('.').map(Number); return `01:00:5e:${(p[1] & 0x7f).toString(16).padStart(2, '0')}:${p[2].toString(16).padStart(2, '0')}:${p[3].toString(16).padStart(2, '0')}`; };

const R1 = '18:fd:74:aa:bb:02', ISPR = '00:1a:2b:3c:4d:5e';
function origHdr(ttl) { const p = packet(ip4({ src: H.pc.ip, dst: '8.8.8.8', ttl }), icmp({ type: 8, seq: ttl })); return p.bytes.slice(0, 28); }

export const netLessons = [
  {
    id: 'ipv4', cat: 'red', name: 'IPv4', title: 'IPv4: el paquete que cruza routers',
    summary: 'IP lleva el paquete de origen a destino atravesando redes. En cada salto cambia la trama Ethernet (MACs nuevas), pero las IPs de origen y destino se mantienen (salvo NAT). Cada router resta 1 al TTL y recalcula el checksum del encabezado.',
    actors: [A('pc', 'PC 192.168.1.10', 'pc'), A('r', 'Tu router', 'router'), A('isp', 'Router del ISP', 'router'), A('s', 'Servidor 93.184.215.14', 'server')],
    steps: [
      { f: 'pc', t: 'r', label: 'TTL 64 · MAC → router', text: 'La PC calcula: 93.184.215.14 no está en 192.168.1.0/24 → lo mando al gateway. MAC destino = router; IP destino = servidor.', pkt: () => packet(eth({ src: H.pc.mac, dst: H.gw.mac }), ip4({ src: H.pc.ip, dst: H.web.ip, ttl: 64, id: 0x4d21 }), icmp({ type: 8 })) },
      { f: 'r', t: 'isp', label: 'TTL 63 · NAT · MACs nuevas', text: 'El router busca en su tabla de rutas (0.0.0.0/0 → ISP), baja el TTL, hace NAT (cambia la IP de origen por la pública) y arma una trama nueva hacia la MAC del ISP.', pkt: () => packet(eth({ src: R1, dst: ISPR }), ip4({ src: H.gw.wan, dst: H.web.ip, ttl: 63, id: 0x4d21 }), icmp({ type: 8 })) },
      { f: 'isp', t: 's', label: 'TTL ~55 · muchos saltos', text: 'Cada router del camino repite: mirar destino, elegir ruta, bajar TTL, recalcular checksum. El contenido (ICMP) no lo tocan.', pkt: () => packet(eth({ src: '00:00:5e:00:01:01', dst: '00:50:56:9a:00:01' }), ip4({ src: H.gw.wan, dst: H.web.ip, ttl: 55, id: 0x4d21 }), icmp({ type: 8 })) },
      { f: 's', t: 'pc', label: 'Respuesta', text: 'El servidor contesta a la IP pública; el router deshace el NAT gracias a su tabla de conexiones y entrega a la PC.', pkt: () => packet(eth({ src: H.gw.mac, dst: H.pc.mac }), ip4({ src: H.web.ip, dst: H.pc.ip, ttl: 52, id: 0x0000, df: false }), icmp({ type: 0 })) },
    ],
    tips: ['Privadas (RFC 1918): 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16. No se rutean en internet.', 'Máscara /24 = 255.255.255.0 = 254 hosts. /30 = 2 hosts (enlaces punto a punto).', 'MTU típico 1500. Si un paquete con DF=1 no entra, el router devuelve ICMP "fragmentation needed".'],
  },
  {
    id: 'nat', cat: 'red', name: 'NAT', title: 'NAT: muchas PCs, una IP pública',
    summary: 'El router reemplaza la IP (y a veces el puerto) de origen por la suya pública y anota la traducción en su tabla de conexiones (conntrack). Cuando vuelve la respuesta, deshace el cambio. El port-forwarding (dstnat) es lo mismo al revés: para que desde afuera lleguen a un servidor interno.',
    actors: [A('pc', 'PC 192.168.1.10', 'pc'), A('r', 'Router (masquerade)', 'router'), A('s', 'Servidor web', 'server'), A('ext', 'Cliente externo', 'pc'), A('int', 'Servidor interno .50', 'server')],
    steps: [
      { f: 'pc', t: 'r', label: '192.168.1.10:50000 → :443', text: 'Sale desde la LAN con la IP privada y un puerto efímero.', pkt: () => T('up', H.web.ip, 50000, 443, { flags: 'SYN', mss: 1460 }) },
      { f: 'r', t: 's', label: 'srcnat: 198.51.100.2:50000', text: 'Regla srcnat action=masquerade out-interface=WAN: el origen pasa a ser la IP pública. Si el puerto ya estuviera usado por otra PC, el router elige otro.', pkt: () => packet(eth({ src: R1, dst: ISPR }), ip4({ src: H.gw.wan, dst: H.web.ip, ttl: 63 }), tcp({ sp: 50000, dp: 443, flags: 'SYN', mss: 1460 })) },
      { f: 's', t: 'r', label: 'Respuesta a la pública', text: 'El servidor solo conoce 198.51.100.2. La conexión ya está en conntrack, así que el router sabe a quién pertenece.', pkt: () => packet(eth({ src: ISPR, dst: R1 }), ip4({ src: H.web.ip, dst: H.gw.wan, ttl: 55 }), tcp({ sp: 443, dp: 50000, flags: 'SYN,ACK', ack: 1, mss: 1460 })) },
      { f: 'r', t: 'pc', label: 'Des-NAT → 192.168.1.10', text: 'Traduce el destino de vuelta a la IP privada y lo entrega. Para el firewall esta respuesta es "established".', pkt: () => T('down', H.web.ip, 50000, 443, { flags: 'SYN,ACK', ack: 1, mss: 1460 }) },
      { f: 'ext', t: 'r', label: 'Afuera → 198.51.100.2:8443', text: 'Ahora al revés: alguien de internet quiere entrar a un servidor interno. Pega a la IP pública en el puerto publicado.', pkt: () => packet(eth({ src: ISPR, dst: R1 }), ip4({ src: '198.51.100.200', dst: H.gw.wan, ttl: 50 }), tcp({ sp: 61000, dp: 8443, flags: 'SYN', mss: 1460 })) },
      { f: 'r', t: 'int', label: 'dstnat → 192.168.1.50:443', text: 'Regla dstnat dst-port=8443 action=dst-nat to-addresses=192.168.1.50 to-ports=443. Ojo: además hace falta que el firewall forward lo permita.', pkt: () => packet(eth({ src: H.gw.mac, dst: H.srv.mac }), ip4({ src: '198.51.100.200', dst: H.srv.ip, ttl: 49 }), tcp({ sp: 61000, dp: 443, flags: 'SYN', mss: 1460 })) },
    ],
    tips: ['Doble NAT (módem del ISP en modo router + tu router) complica el port-forwarding: poné el módem en bridge.', 'CGNAT: el ISP te da una IP privada (100.64.0.0/10) y no podés publicar servicios.', 'Hairpin NAT: para que desde adentro funcione la IP pública del servidor interno.'],
  },
  {
    id: 'ipv6', cat: 'red', name: 'IPv6', title: 'IPv6: autoconfiguración sin DHCP',
    summary: 'IPv6 usa direcciones de 128 bits y no tiene ARP ni broadcast: usa ICMPv6 (Neighbor Discovery) sobre multicast. Con SLAAC el equipo arma su propia dirección a partir del prefijo que anuncia el router.',
    actors: [A('pc', 'PC', 'pc'), A('r', 'Router', 'router'), A('s', 'Servidor IPv6', 'server')],
    steps: [
      { f: 'pc', t: 'r', label: 'Router Solicitation', text: 'Al levantar la interfaz, la PC ya tiene una dirección link-local (fe80::). Pregunta a todos los routers (ff02::2) si hay prefijo.', pkt: () => packet(eth({ src: H.pc.mac, dst: '33:33:00:00:00:02', type: ETH.IPV6 }), ip6({ src: 'fe80::a65e:60ff:fe11:2233', dst: 'ff02::2', hop: 255 }), icmp6({ type: 133, body: [F.u32('Reservado', 0), F.u8('Opción: tipo', 1, { d: '1 (MAC de origen)' }), F.u8('Opción: largo', 1, { d: '1 (×8 bytes)' }), F.mac('MAC', H.pc.mac)] })) },
      { f: 'r', t: 'pc', label: 'Router Advertisement 2001:db8:1::/64', text: 'El router anuncia el prefijo /64 con flag A (autónomo): "armá tu dirección con esto". También se ofrece como gateway.', pkt: () => packet(eth({ src: H.gw.mac, dst: '33:33:00:00:00:01', type: ETH.IPV6 }), ip6({ src: 'fe80::1', dst: 'ff02::1', hop: 255 }), icmp6({ type: 134, body: [F.u8('Hop limit sugerido', 64), F.bits('M (usar DHCPv6)', 1, 0), F.bits('O (otra info por DHCPv6)', 1, 0), F.bits('Reservado', 6, 0), F.u16('Vida como router', 1800, { d: '1800 s' }), F.u32('Tiempo alcanzable', 0), F.u32('Retransmisión', 0), F.u8('Opción: tipo', 3, { d: '3 (Información de prefijo)' }), F.u8('Opción: largo', 4), F.u8('Largo del prefijo', 64), F.bits('L (en el enlace)', 1, 1), F.bits('A (autoconfigurar)', 1, 1, { info: 'Con A=1 la PC usa SLAAC.' }), F.bits('Reservado', 6, 0), F.u32('Vida válida', 2592000), F.u32('Vida preferida', 604800), F.u32('Reservado 2', 0), F.ip6('Prefijo', '2001:db8:1::'), F.u8('Opción: tipo', 1, { d: '1 (MAC de origen)' }), F.u8('Opción: largo', 1), F.mac('MAC', H.gw.mac)] })) },
      { f: 'pc', t: 'r', label: 'NS: DAD (¿alguien usa mi IP?)', text: 'Detección de direcciones duplicadas: antes de usar 2001:db8:1::10, pregunta al multicast de "nodo solicitado" (ff02::1:ff00:10) con origen ::.', pkt: () => packet(eth({ src: H.pc.mac, dst: '33:33:ff:00:00:10', type: ETH.IPV6 }), ip6({ src: '::', dst: 'ff02::1:ff00:10', hop: 255 }), icmp6({ type: 135, body: [F.u32('Reservado', 0), F.ip6('Dirección buscada', H.pc.ip6)] })) },
      { f: 'pc', t: 's', label: 'TCP SYN sobre IPv6', text: 'Sin respuesta al DAD, la dirección es suya. Sin NAT: la PC tiene una dirección global y el firewall del router decide qué entra.', pkt: () => packet(eth({ src: H.pc.mac, dst: H.gw.mac, type: ETH.IPV6 }), ip6({ src: H.pc.ip6, dst: '2001:db8:80::14' }), tcp({ sp: 50100, dp: 443, flags: 'SYN', mss: 1440 })) },
    ],
    tips: ['El encabezado IPv6 es fijo (40 bytes) y no tiene checksum: lo delega a las capas de arriba.', 'Sin NAT, el firewall en el router es lo que protege la LAN: aceptá established/related y bloqueá lo nuevo que entra.', 'ping -6 / tracert -6 en Windows.'],
  },
  {
    id: 'icmp', cat: 'red', name: 'ICMP', title: 'ICMP: ping y traceroute por dentro',
    summary: 'ICMP es el canal de mensajes de control de IP. ping usa echo request/reply. traceroute manda paquetes con TTL creciente: cada router que lo descarta (TTL = 0) avisa con "tiempo excedido", y así se descubre el camino.',
    actors: [A('pc', 'PC', 'pc'), A('r1', 'Tu router', 'router'), A('r2', 'Router del ISP', 'router'), A('d', '8.8.8.8', 'server')],
    steps: [
      { f: 'pc', t: 'd', label: 'Echo request', text: 'ping 8.8.8.8: tipo 8, con identificador y secuencia para emparejar respuestas. Windows manda 32 bytes de datos (abcdefg…).', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: '8.8.8.8', ttl: 128 }), icmp({ type: 8, id: 1, seq: 41 })) },
      { f: 'd', t: 'pc', label: 'Echo reply', text: 'Tipo 0, mismos datos. El tiempo de ida y vuelta es el RTT que ves en pantalla.', pkt: () => packet(lan('down'), ip4({ src: '8.8.8.8', dst: H.pc.ip, ttl: 117 }), icmp({ type: 0, id: 1, seq: 41 })) },
      { f: 'pc', t: 'r1', label: 'tracert: TTL = 1', text: 'Primer sondeo con TTL 1: el primer router lo baja a 0 y lo descarta.', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: '8.8.8.8', ttl: 1 }), icmp({ type: 8, seq: 1 })) },
      { f: 'r1', t: 'pc', label: 'Tiempo excedido (salto 1)', text: 'El router avisa con ICMP tipo 11 y adjunta el encabezado del paquete original. Su IP de origen es el salto 1.', pkt: () => packet(lan('down'), ip4({ src: H.gw.ip, dst: H.pc.ip, ttl: 64 }), icmp({ type: 11, rest: true, data: origHdr(1) })) },
      { f: 'pc', t: 'r2', label: 'TTL = 2', text: 'Ahora pasa el primer router y muere en el segundo.', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: '8.8.8.8', ttl: 2 }), icmp({ type: 8, seq: 2 })) },
      { f: 'r2', t: 'pc', label: 'Tiempo excedido (salto 2)', text: 'Salto 2 = router del ISP. Si un router no responde ICMP verás "* * *" en ese salto, aunque el tráfico pase igual.', pkt: () => packet(lan('down'), ip4({ src: H.isp.ip, dst: H.pc.ip, ttl: 254 }), icmp({ type: 11, rest: true, data: origHdr(2) })) },
      { f: 'r1', t: 'pc', label: 'Destino inalcanzable', text: 'Otro mensaje clave: tipo 3. Código 1 = host inalcanzable (ARP sin respuesta), código 3 = puerto (llegó pero nadie escucha). Un firewall con action=reject también lo manda.', pkt: () => packet(lan('down'), ip4({ src: H.gw.ip, dst: H.pc.ip, ttl: 64 }), icmp({ type: 3, code: 1, rest: true, data: origHdr(64) })) },
    ],
    tips: ['Bloquear todo ICMP rompe Path MTU Discovery. Mejor limitar (rate-limit) que bloquear.', '"Respuesta desde 192.168.1.1: host de destino inaccesible" = el problema está pasando ese router.', 'En MikroTik: /tool traceroute 8.8.8.8 y /ping 8.8.8.8 src-address=… para probar por qué WAN sale.'],
  },
  {
    id: 'dhcp', cat: 'red', name: 'DHCP', title: 'DHCP: DORA (Discover, Offer, Request, Ack)',
    summary: 'Un equipo sin IP no puede hablar con nadie… salvo por broadcast. DHCP usa eso: el cliente grita, el servidor ofrece una IP, el cliente la pide y el servidor confirma. Junto con la IP vienen máscara, gateway, DNS y el tiempo de préstamo (lease).',
    actors: [A('pc', 'PC (sin IP)', 'pc'), A('sw', 'Switch', 'switch'), A('srv', 'Servidor DHCP (router)', 'router')],
    steps: [
      { f: 'pc', t: 'srv', label: 'DISCOVER (broadcast)', text: 'Origen 0.0.0.0:68 → 255.255.255.255:67. MAC destino broadcast: lo reciben todos en la VLAN. Por eso cada VLAN necesita su servidor DHCP (o un relay).', pkt: () => packet(eth({ src: H.pc.mac, dst: 'ff:ff:ff:ff:ff:ff' }), ip4({ src: '0.0.0.0', dst: '255.255.255.255', ttl: 128 }), udp({ sp: 68, dp: 67 }), dhcp({ op: 1, msg: 1, chaddr: H.pc.mac, opts: [dopt.list(61, 'Client ID', [1, ...H.pc.mac.split(':').map((x) => parseInt(x, 16))], H.pc.mac), dopt.text(12, 'Nombre de host', 'PC-VENTAS-03'), dopt.list(55, 'Parámetros pedidos', [1, 3, 6, 15, 51], 'máscara, router, DNS, dominio, lease')] })) },
      { f: 'srv', t: 'pc', label: 'OFFER 192.168.1.10', text: 'El servidor elige una IP libre del pool y la ofrece. Antes suele hacer un ping o ARP para comprobar que nadie la esté usando.', pkt: () => packet(eth({ src: H.gw.mac, dst: 'ff:ff:ff:ff:ff:ff' }), ip4({ src: H.gw.ip, dst: '255.255.255.255' }), udp({ sp: 67, dp: 68 }), dhcp({ op: 2, msg: 2, yiaddr: H.pc.ip, siaddr: H.gw.ip, chaddr: H.pc.mac, opts: [dopt.ip(54, 'Servidor DHCP', H.gw.ip), dopt.u32(51, 'Tiempo de préstamo', 86400, '86400 s (1 día)'), dopt.ip(1, 'Máscara', '255.255.255.0'), dopt.ip(3, 'Router (gateway)', H.gw.ip), dopt.ips(6, 'Servidores DNS', [H.gw.ip])] })) },
      { f: 'pc', t: 'srv', label: 'REQUEST', text: 'El cliente pide formalmente esa IP. Va por broadcast para que, si hubo varias ofertas, los otros servidores sepan que no los eligió.', pkt: () => packet(eth({ src: H.pc.mac, dst: 'ff:ff:ff:ff:ff:ff' }), ip4({ src: '0.0.0.0', dst: '255.255.255.255', ttl: 128 }), udp({ sp: 68, dp: 67 }), dhcp({ op: 1, msg: 3, chaddr: H.pc.mac, opts: [dopt.ip(50, 'IP pedida', H.pc.ip), dopt.ip(54, 'Servidor DHCP', H.gw.ip), dopt.text(12, 'Nombre de host', 'PC-VENTAS-03')] })) },
      { f: 'srv', t: 'pc', label: 'ACK', text: 'Confirmado: la IP es suya por 1 día. A la mitad del lease (T1) la renueva directo con el servidor, en unicast.', pkt: () => packet(eth({ src: H.gw.mac, dst: 'ff:ff:ff:ff:ff:ff' }), ip4({ src: H.gw.ip, dst: '255.255.255.255' }), udp({ sp: 67, dp: 68 }), dhcp({ op: 2, msg: 5, yiaddr: H.pc.ip, siaddr: H.gw.ip, chaddr: H.pc.mac, opts: [dopt.ip(54, 'Servidor DHCP', H.gw.ip), dopt.u32(51, 'Tiempo de préstamo', 86400, '86400 s (1 día)'), dopt.ip(1, 'Máscara', '255.255.255.0'), dopt.ip(3, 'Router (gateway)', H.gw.ip), dopt.ips(6, 'Servidores DNS', [H.gw.ip])] })) },
    ],
    tips: ['Una IP 169.254.x.x (APIPA) en Windows = no llegó respuesta DHCP: VLAN mal, servidor caído o pool lleno.', 'ipconfig /release y /renew fuerzan el proceso. En MikroTik: /ip dhcp-server lease print.', 'DHCP snooping en el switch evita servidores DHCP truchos (un router hogareño enchufado al revés).'],
  },
  {
    id: 'ntp', cat: 'red', name: 'NTP', title: 'NTP: poner todos los relojes en hora',
    summary: 'NTP sincroniza la hora sobre UDP 123. El truco está en las cuatro marcas de tiempo: con ellas el cliente calcula cuánto tardó el paquete y corrige su reloj sin importarle la demora de la red. La hora bien puesta es clave para logs, Kerberos/Active Directory y certificados.',
    actors: [A('c', 'Router / servidor', 'router'), A('s', 'pool.ntp.org', 'server')],
    steps: [
      { f: 'c', t: 's', label: 'Pedido (modo 3, T1)', text: 'El cliente anota en "transmisión" su hora local (T1) y manda el paquete.', pkt: () => U('up', '162.159.200.1', 123, 123, ntp(3, { xmt: ntpTs(1795468800, 0x10000000) })) },
      { f: 's', t: 'c', label: 'Respuesta (modo 4, T2/T3)', text: 'El servidor (estrato 2) copia T1 en "origen", anota cuándo lo recibió (T2) y cuándo lo despacha (T3). El cliente anota T4 al recibir.', pkt: () => U('down', '162.159.200.1', 123, 123, ntp(4, { stratum: 2, ref: 0x47505300, refts: ntpTs(1795468790), org: ntpTs(1795468800, 0x10000000), rec: ntpTs(1795468800, 0x18000000), xmt: ntpTs(1795468800, 0x18100000) })) },
    ],
    tips: ['Estrato 1 = conectado a GPS o reloj atómico. Cada salto suma uno.', 'En MikroTik: /system ntp client set enabled=yes servers=… y opcionalmente servir hora a la LAN.', 'Si Kerberos (AD) se queja de "clock skew", es más de 5 minutos de diferencia.'],
  },
  {
    id: 'igmp', cat: 'red', name: 'IGMP y multicast', title: 'Multicast: un emisor, muchos receptores',
    summary: 'Multicast manda un solo flujo a un grupo (224.0.0.0/4) y la red lo copia donde haga falta. Los equipos avisan a qué grupos quieren unirse con IGMP; un switch con IGMP snooping escucha esos avisos para no inundar todos los puertos.',
    actors: [A('r', 'Router (querier)', 'router'), A('sw', 'Switch (snooping)', 'switch'), A('tv', 'Decodificador IPTV', 'pc'), A('src', 'Fuente de video', 'server')],
    steps: [
      { f: 'r', t: 'tv', label: 'Query general → 224.0.0.1', text: 'Periódicamente el router pregunta "¿quién escucha algún grupo?". TTL 1: no sale de la red local.', pkt: () => packet(eth({ src: H.gw.mac, dst: '01:00:5e:00:00:01' }), ip4({ src: H.gw.ip, dst: '224.0.0.1', ttl: 1, proto: 2 }), igmp(0x11, '0.0.0.0', 100)) },
      { f: 'tv', t: 'r', label: 'Report: me uno a 239.1.1.1', text: 'El receptor se anota en el grupo. El switch lo ve (snooping) y anota que el puerto del deco quiere ese grupo.', pkt: () => packet(eth({ src: H.pc.mac, dst: mcastMac('239.1.1.1') }), ip4({ src: H.pc.ip, dst: '239.1.1.1', ttl: 1, proto: 2 }), igmp(0x16, '239.1.1.1')) },
      { f: 'src', t: 'tv', label: 'Flujo UDP → 239.1.1.1', text: 'La fuente manda una sola copia al grupo. MAC destino: 01:00:5e + los últimos 23 bits de la IP. El switch la entrega solo a los puertos anotados.', pkt: () => packet(eth({ src: H.srv.mac, dst: mcastMac('239.1.1.1') }), ip4({ src: H.srv.ip, dst: '239.1.1.1', ttl: 16 }), udp({ sp: 5004, dp: 5004 }), opaque('Video MPEG-TS', 'mpegts', 188, '1 paquete de transport stream (188 bytes).', 'c5')) },
      { f: 'tv', t: 'r', label: 'Leave Group', text: 'Al cambiar de canal avisa que se va (a 224.0.0.2, todos los routers). Sin snooping, ese video inundaría todos los puertos de la VLAN.', pkt: () => packet(eth({ src: H.pc.mac, dst: '01:00:5e:00:00:02' }), ip4({ src: H.pc.ip, dst: '224.0.0.2', ttl: 1, proto: 2 }), igmp(0x17, '239.1.1.1')) },
    ],
    tips: ['224.0.0.x es de control local (OSPF usa 224.0.0.5, VRRP 224.0.0.18).', 'Las cámaras IP y sistemas de alarma a veces usan multicast para descubrir equipos.'],
  },
  {
    id: 'bgp', cat: 'red', name: 'BGP', title: 'BGP: cómo se arma el mapa de internet',
    summary: 'BGP es el protocolo con el que los sistemas autónomos (ISPs, grandes empresas) se anuncian qué redes tienen. Corre sobre TCP 179 entre "vecinos" configurados a mano. No busca el camino más rápido sino el que cumple las políticas (y el AS_PATH más corto como desempate).',
    actors: [A('a', 'Router AS 64500 (empresa)', 'router'), A('b', 'Router AS 64501 (ISP)', 'router')],
    steps: [
      ...[{ f: 'a', t: 'b', label: 'TCP SYN :179', text: 'Primero, una conexión TCP común al puerto 179.', pkt: () => packet(eth({ src: R1, dst: ISPR }), ip4({ src: '203.0.113.2', dst: '203.0.113.1', ttl: 1 }), tcp({ sp: 52011, dp: 179, flags: 'SYN', mss: 1460 })) }],
      { f: 'a', t: 'b', label: 'OPEN (AS 64500)', text: 'Cada lado declara su número de AS, el hold time y su router-id. Si algo no coincide con lo configurado del otro lado, se corta con NOTIFICATION.', pkt: () => packet(eth({ src: R1, dst: ISPR }), ip4({ src: '203.0.113.2', dst: '203.0.113.1', ttl: 1 }), tcp({ sp: 52011, dp: 179, flags: 'PSH,ACK', seq: 1, ack: 1 }), bgp(1, [F.u8('Versión', 4), F.u16('Mi AS', 64500), F.u16('Hold time', 180, { d: '180 s' }), F.ip4('BGP identifier (router-id)', '10.255.255.1'), F.u8('Largo de parámetros opcionales', 8), F.u8('Parámetro: tipo', 2, { d: '2 (capacidades)', sub: true }), F.u8('Parámetro: largo', 6, { sub: true }), F.u8('Capacidad', 65, { d: '65 (AS de 4 bytes)', sub: true }), F.u8('Largo', 4, { sub: true }), F.u32('AS de 4 bytes', 64500, { sub: true })], 'OPEN')) },
      { f: 'b', t: 'a', label: 'KEEPALIVE', text: 'Un mensaje de 19 bytes: solo encabezado. Se manda cada ~60 s; si pasan 180 s sin nada, la sesión se cae y se retiran las rutas.', pkt: () => packet(eth({ src: ISPR, dst: R1 }), ip4({ src: '203.0.113.1', dst: '203.0.113.2', ttl: 1 }), tcp({ sp: 179, dp: 52011, flags: 'PSH,ACK', seq: 1, ack: 30 }), bgp(4, [], 'KEEPALIVE')) },
      { f: 'a', t: 'b', label: 'UPDATE 198.51.100.0/24', text: 'La empresa anuncia su bloque. Atributos: ORIGIN, AS_PATH (por dónde pasó: evita loops) y NEXT_HOP. El ISP lo propaga agregando su AS al camino.', pkt: () => packet(eth({ src: R1, dst: ISPR }), ip4({ src: '203.0.113.2', dst: '203.0.113.1', ttl: 1 }), tcp({ sp: 52011, dp: 179, flags: 'PSH,ACK', seq: 49, ack: 20 }), bgp(2, [F.u16('Largo de rutas retiradas', 0), F.u16('Largo de atributos', 18), F.u8('Atr. flags', 0x40, { k: 'hex', sub: true }), F.u8('Atr. tipo', 1, { d: '1 (ORIGIN)', sub: true }), F.u8('Atr. largo', 1, { sub: true }), F.u8('ORIGIN', 0, { d: '0 (IGP)', sub: true }), F.u8('Atr. flags', 0x40, { k: 'hex', sub: true }), F.u8('Atr. tipo', 2, { d: '2 (AS_PATH)', sub: true }), F.u8('Atr. largo', 4, { sub: true }), F.u8('Segmento', 2, { d: '2 (AS_SEQUENCE)', sub: true }), F.u8('Cantidad de AS', 1, { sub: true }), F.u16('AS', 64500, { sub: true }), F.u8('Atr. flags', 0x40, { k: 'hex', sub: true }), F.u8('Atr. tipo', 3, { d: '3 (NEXT_HOP)', sub: true }), F.u8('Atr. largo', 4, { sub: true }), F.ip4('NEXT_HOP', '203.0.113.2', { sub: true }), F.u8('NLRI: largo de prefijo', 24), F.bytes('NLRI: prefijo', new Uint8Array([198, 51, 100]), { d: '198.51.100.0/24' })], 'UPDATE')) },
    ],
    tips: ['Un error de anuncio BGP (route leak, hijack) puede dejar sin internet a medio país: RPKI firma qué AS puede anunciar qué prefijo.', 'Para una pyme con dos ISP sin IPs propias, el failover se resuelve con rutas y check-gateway, no con BGP.'],
  },
];
