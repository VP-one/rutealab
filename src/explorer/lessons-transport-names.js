// Lecciones: Transporte / Nombres y seguridad
import { H, lan, T, U, handshake, byteLen, packet, F, te, rnd } from './common.js';
import { eth, ip4, udp, tcp, dns, opaque } from '../packet/layers.js';
import { layer, textLayer } from '../packet/core.js';
import { clientHello, serverHello, ccs, appData } from './tls.js';

const A = (id, label, kind) => ({ id, label, kind });
const SRV = H.web.ip;

function quicLong(type, dcid, scid, pn, payloadLen, seed, name) {
  const types = ['Initial', '0-RTT', 'Handshake', 'Retry'];
  return [
    layer(`QUIC ${types[type]} (encabezado largo)`, [
      F.bits('Forma de encabezado', 1, 1, { d: '1 (largo)' }), F.bits('Bit fijo', 1, 1), F.bits('Tipo de paquete', 2, type, { d: `${type} (${types[type]})` }),
      F.bits('Reservado (protegido)', 2, 0), F.bits('Largo del n.º de paquete', 2, 1, { d: '1 (2 bytes)' }),
      F.u32('Versión', 1, { k: 'hex', d: '0x00000001 (QUIC v1, RFC 9000)' }),
      F.u8('Largo DCID', dcid.length), F.bytes('Connection ID destino', dcid, { info: 'QUIC identifica la conexión por ID, no por IP:puerto: si el celular cambia de Wi-Fi a 4G, la conexión sigue.' }),
      F.u8('Largo SCID', scid.length), F.bytes('Connection ID origen', scid),
      ...(type === 0 ? [F.u8('Largo del token', 0)] : []),
      F.u16('Largo (varint)', 0x4000 | (payloadLen + 2), { d: `${payloadLen + 2} bytes` }),
      F.u16('Número de paquete', pn),
    ], { color: 'c2' }),
    opaque(name, seed, payloadLen, type === 0 ? 'Frames CRYPTO con el ClientHello/ServerHello de TLS 1.3, protegidos con claves derivadas del Connection ID (cualquiera puede descifrar el Initial, pero no lo que sigue).' : 'Protegido con las claves del handshake.'),
  ];
}
function quicShort(dcid, pn, n, seed, what) {
  return [
    layer('QUIC 1-RTT (encabezado corto)', [F.bits('Forma de encabezado', 1, 0, { d: '0 (corto)' }), F.bits('Bit fijo', 1, 1), F.bits('Spin bit', 1, 0, { info: 'Permite a la red medir el RTT sin ver el contenido.' }), F.bits('Reservado', 2, 0), F.bits('Fase de clave', 1, 0), F.bits('Largo del n.º de paquete', 2, 1), F.bytes('Connection ID destino', dcid), F.u16('Número de paquete', pn)], { color: 'c2' }),
    opaque('Frames cifrados', seed, n, what),
  ];
}
const dcid = rnd('dcid', 8), scid = rnd('scid', 8);

// HTTP/2 frame
function h2(type, flags, stream, payload, name, info) {
  const tn = { 0: 'DATA', 1: 'HEADERS', 4: 'SETTINGS' };
  return [F.u24(`H2 ${tn[type]}: largo`, byteLen(payload)), F.u8(`H2 ${tn[type]}: tipo`, type, { d: `${type} (${tn[type]})` }), F.u8(`H2 ${tn[type]}: flags`, flags, { k: 'hex', d: `0x${flags.toString(16)}${flags & 1 ? ' END_STREAM' : ''}${flags & 4 ? ' END_HEADERS' : ''}` }), F.bits('Reservado', 1, 0), F.bits(`H2 ${tn[type]}: stream`, 31, stream, { info: 'HTTP/2 multiplexa: muchas consultas en paralelo por la misma conexión, cada una en su stream.' }), ...payload];
}

export const transportLessons = [
  {
    id: 'tcp', cat: 'transporte', name: 'TCP', title: 'TCP: conexión confiable y ordenada',
    summary: 'TCP garantiza que los datos lleguen completos y en orden: numera cada byte, confirma lo recibido (ACK) y retransmite lo que se pierde. Antes de mandar datos hace el saludo de tres vías, y al final cada lado cierra su mitad con FIN.',
    actors: [A('c', 'Cliente', 'pc'), A('s', 'Servidor :8080', 'server')],
    steps: [
      ...handshake('c', 's', SRV, 50422, 8080),
      { f: 'c', t: 's', label: 'Datos: 12 bytes (seq 1)', text: 'PSH: "entregalo ya a la aplicación". La secuencia arranca en 1 (relativa: Wireshark muestra relativos, en el cable es un número al azar).', pkt: () => T('up', SRV, 50422, 8080, { flags: 'PSH,ACK', seq: 1, ack: 1 }, textLayer('Datos', 'hola server\n', { firstName: 'Datos', color: 'c5' })) },
      { f: 's', t: 'c', label: 'ACK 13', text: 'El servidor confirma: "recibí hasta el byte 12, espero el 13". Si este ACK no llega a tiempo, el cliente retransmite.', pkt: () => T('down', SRV, 50422, 8080, { flags: 'ACK', seq: 1, ack: 13 }) },
      { f: 'c', t: 's', label: 'FIN', text: 'El cliente no va a mandar más. Cierra su mitad (half-close).', pkt: () => T('up', SRV, 50422, 8080, { flags: 'FIN,ACK', seq: 13, ack: 1 }) },
      { f: 's', t: 'c', label: 'FIN, ACK', text: 'El servidor confirma y cierra la suya.', pkt: () => T('down', SRV, 50422, 8080, { flags: 'FIN,ACK', seq: 1, ack: 14 }) },
      { f: 'c', t: 's', label: 'ACK final', text: 'El cliente queda en TIME_WAIT unos segundos por si llega algo tarde. Un RST en cambio corta de golpe (por ejemplo, puerto cerrado o firewall con reject).', pkt: () => T('up', SRV, 50422, 8080, { flags: 'ACK', seq: 14, ack: 2 }) },
    ],
    tips: ['SYN sin respuesta = filtrado por firewall (drop). RST inmediato = puerto cerrado o reject.', 'netstat -ano / ss -tan muestran el estado de cada conexión.', 'Test-NetConnection host -Port 443 (PowerShell) prueba un puerto TCP.'],
  },
  {
    id: 'udp', cat: 'transporte', name: 'UDP', title: 'UDP: mandar y olvidarse',
    summary: 'UDP no tiene conexión, ni confirmaciones, ni orden: solo puertos, largo y checksum (8 bytes). Es ideal cuando conviene más la velocidad que la garantía: DNS, voz, video en vivo, juegos, syslog. Si hace falta confiabilidad, la agrega la aplicación (como QUIC).',
    actors: [A('c', 'Switch / servidor', 'switch'), A('s', 'Servidor syslog', 'server'), A('d', 'Resolver DNS', 'server')],
    steps: [
      { f: 'c', t: 's', label: 'Syslog UDP 514', text: 'El equipo manda un evento a syslog y sigue. Si se pierde, nadie se entera: por eso para logs críticos se usa syslog sobre TCP/TLS.', pkt: () => packet(eth({ src: '00:1e:be:11:22:33', dst: H.srv.mac }), ip4({ src: '192.168.50.3', dst: H.srv.ip }), udp({ sp: 49152, dp: 514 }), textLayer('Syslog', '<189>Nov 18 20:15:02 SW-CATALYST %LINK-3-UPDOWN: Interface FastEthernet0/14, changed state to up', { firstName: 'Mensaje', color: 'c5', info: '<189> = facility local7 (23×8) + severidad 5 (notice).' })) },
      { f: 'c', t: 'd', label: 'Consulta DNS', text: 'Una pregunta, una respuesta, sin saludo previo. Si no vuelve en ~1 s, el cliente reintenta.', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: H.dns.ip }), udp({ sp: 53111, dp: 53 }), dns({ q: [{ name: 'empresa.local', type: 'A' }] })) },
      { f: 'd', t: 'c', label: 'Respuesta DNS', text: 'Vuelve al mismo puerto de origen. El firewall stateful "recuerda" el par de puertos un rato para dejar pasar la respuesta.', pkt: () => packet(lan('down'), ip4({ src: H.dns.ip, dst: H.pc.ip, ttl: 56 }), udp({ sp: 53, dp: 53111 }), dns({ qr: 1, ra: 1, q: [{ name: 'empresa.local', type: 'A' }], an: [{ ptr: true, name: 'empresa.local', type: 'A', data: '192.168.50.20', ttl: 600 }] })) },
    ],
    tips: ['Escanear UDP es lento: un puerto cerrado responde ICMP "puerto inalcanzable", uno abierto muchas veces no responde nada.', 'VoIP: 20 ms de audio por paquete; la pérdida se escucha como cortes, no como demora.'],
  },
  {
    id: 'tls', cat: 'transporte', name: 'TLS', title: 'TLS 1.3: cifrado en un solo viaje',
    summary: 'TLS cifra y autentica una conexión. En TLS 1.3 el cliente manda su clave pública en el primer mensaje, así que con un solo ida y vuelta ambos lados tienen la clave de sesión. El servidor prueba quién es con su certificado, que ya viaja cifrado.',
    actors: [A('c', 'Navegador', 'pc'), A('s', 'Servidor', 'server')],
    steps: [
      { f: 'c', t: 's', label: 'ClientHello (SNI)', text: 'Propone versión 1.3, cifrados AES-GCM/ChaCha20, manda su key_share y el nombre del sitio (SNI) en claro.', pkt: () => T('up', SRV, 50510, 443, { flags: 'PSH,ACK', seq: 1, ack: 1 }, clientHello('example.com')) },
      { f: 's', t: 'c', label: 'ServerHello + cifrado', text: 'Elige TLS_AES_128_GCM_SHA256 y manda su clave pública. Con eso ya hay secreto compartido: EncryptedExtensions, Certificate, CertificateVerify y Finished van cifrados.', pkt: () => T('down', SRV, 50510, 443, { flags: 'PSH,ACK', seq: 1, ack: 518 }, serverHello(), ccs(), appData('srvhs', 180, 'EncryptedExtensions + Certificate + CertificateVerify + Finished')) },
      { f: 'c', t: 's', label: 'Finished', text: 'El navegador valida el certificado (cadena hasta una CA de confianza, nombre, fecha) y manda su Finished.', pkt: () => T('up', SRV, 50510, 443, { flags: 'PSH,ACK', seq: 518, ack: 3800 }, ccs(), appData('clifin', 53, 'Finished del cliente')) },
      { f: 'c', t: 's', label: 'Datos de aplicación', text: 'De acá en más, solo registros "Application Data". Se ven el tamaño y el momento, no el contenido.', pkt: () => T('up', SRV, 50510, 443, { flags: 'PSH,ACK', seq: 588, ack: 3800 }, appData('req', 120, 'GET / HTTP/2 (cifrado)')) },
    ],
    tips: ['Certificado vencido, nombre que no coincide o CA desconocida → el navegador corta. Revisá con openssl s_client -connect host:443.', 'Un proxy que inspecciona HTTPS necesita instalar su propia CA en todas las PCs.'],
  },
  {
    id: 'quic', cat: 'transporte', name: 'QUIC', title: 'QUIC y HTTP/3: TCP + TLS reinventados sobre UDP',
    summary: 'QUIC lleva confiabilidad, control de congestión y TLS 1.3 dentro de UDP 443. Conexión y cifrado se arman en un solo viaje, cada stream es independiente (una pérdida no frena a los demás) y la conexión sobrevive a cambios de red.',
    actors: [A('c', 'Navegador', 'pc'), A('s', 'Servidor HTTP/3', 'server')],
    steps: [
      { f: 'c', t: 's', label: 'Initial (ClientHello)', text: 'El primer paquete se rellena hasta 1200 bytes: así un atacante no puede usar al servidor para amplificar tráfico.', pkt: () => U('up', SRV, 55123, 443, ...quicLong(0, dcid, scid, 0, 1162, 'qi', 'Payload protegido (CRYPTO: ClientHello + PADDING)')) },
      { f: 's', t: 'c', label: 'Initial + Handshake', text: 'El servidor responde con su ServerHello (Initial) y el resto del handshake TLS (Handshake) en el mismo datagrama UDP.', pkt: () => U('down', SRV, 55123, 443, ...quicLong(0, scid, rnd('sdc', 8), 0, 120, 'qsi', 'CRYPTO: ServerHello'), ...quicLong(2, scid, rnd('sdc', 8), 0, 900, 'qsh', 'CRYPTO: Certificate…Finished')) },
      { f: 'c', t: 's', label: '1-RTT: GET /', text: 'Ya con claves: encabezado corto. Adentro viaja HTTP/3 (frames HEADERS comprimidos con QPACK).', pkt: () => U('up', SRV, 55123, 443, ...quicShort(rnd('sdc', 8), 2, 80, 'q1', 'STREAM 0: HEADERS GET /')) },
      { f: 's', t: 'c', label: '1-RTT: respuesta', text: 'La respuesta y los ACK de QUIC (que son frames, no flags como en TCP).', pkt: () => U('down', SRV, 55123, 443, ...quicShort(scid, 3, 1200, 'q2', 'STREAM 0: HEADERS 200 + DATA; frame ACK')) },
    ],
    tips: ['Si un firewall bloquea UDP 443, el navegador vuelve silenciosamente a HTTP/2 sobre TCP.', 'Para filtrar por dominio en la red, a veces se bloquea QUIC a propósito para forzar TCP (y ver el SNI).'],
  },
];

// ---------- Nombres ----------
const ROOT = '198.41.0.4', TLD = '192.5.6.30', AUTH = '199.43.135.53', RES = '192.168.1.1';
const rp = (src, dst, sp, dp, d, up = true) => packet(eth({ src: up ? H.gw.mac : '00:1a:2b:3c:4d:5e', dst: up ? '00:1a:2b:3c:4d:5e' : H.gw.mac }), ip4({ src, dst, ttl: up ? 63 : 52 }), udp({ sp, dp }), d);
export const nameLessons = [
  {
    id: 'dns', cat: 'nombres', name: 'DNS', title: 'DNS: de nombre a IP, paso a paso',
    summary: 'La PC le pregunta a su resolver (el router o un DNS público). Si no lo tiene en caché, el resolver sale a buscarlo: raíz → dominio de primer nivel (.com) → servidor autoritativo del dominio. La respuesta queda en caché según su TTL.',
    actors: [A('pc', 'PC', 'pc'), A('res', 'Resolver (router)', 'router'), A('root', 'Servidor raíz', 'server'), A('tld', 'Servidor .com', 'server'), A('auth', 'Autoritativo example.com', 'server')],
    steps: [
      { f: 'pc', t: 'res', label: 'A example.com? (RD=1)', text: 'Consulta recursiva: "resolvémelo vos".', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: RES }), udp({ sp: 53211, dp: 53 }), dns({ id: 0x9a01, q: [{ name: 'example.com', type: 'A' }] })) },
      { f: 'res', t: 'root', label: 'A example.com? (raíz)', text: 'El resolver no lo tiene en caché. Pregunta a un servidor raíz (hay 13 nombres, a–m, con cientos de copias por anycast).', pkt: () => rp(H.gw.wan, ROOT, 40001, 53, dns({ id: 0x1111, rd: 0, q: [{ name: 'example.com', type: 'A' }] })) },
      { f: 'root', t: 'res', label: 'Referencia: andá a .com', text: 'La raíz no sabe la IP pero sabe quién maneja .com: responde con registros NS en "autoridad" y sus IPs en "adicionales".', pkt: () => rp(ROOT, H.gw.wan, 53, 40001, dns({ id: 0x1111, qr: 1, rd: 0, q: [{ name: 'example.com', type: 'A' }], ns: [{ name: 'com', type: 'NS', data: 'a.gtld-servers.net', ttl: 172800 }], ar: [{ name: 'a.gtld-servers.net', type: 'A', data: TLD, ttl: 172800 }] }), false) },
      { f: 'res', t: 'tld', label: 'A example.com? (.com)', text: 'Misma pregunta al servidor de .com.', pkt: () => rp(H.gw.wan, TLD, 40002, 53, dns({ id: 0x2222, rd: 0, q: [{ name: 'example.com', type: 'A' }] })) },
      { f: 'tld', t: 'res', label: 'Referencia: NS del dominio', text: 'El .com responde con los servidores autoritativos que el dueño configuró en su registrador.', pkt: () => rp(TLD, H.gw.wan, 53, 40002, dns({ id: 0x2222, qr: 1, rd: 0, q: [{ name: 'example.com', type: 'A' }], ns: [{ name: 'example.com', type: 'NS', data: 'a.iana-servers.net', ttl: 172800 }], ar: [{ name: 'a.iana-servers.net', type: 'A', data: AUTH, ttl: 172800 }] }), false) },
      { f: 'res', t: 'auth', label: 'A example.com? (autoritativo)', text: 'Pregunta al que realmente tiene la zona.', pkt: () => rp(H.gw.wan, AUTH, 40003, 53, dns({ id: 0x3333, rd: 0, q: [{ name: 'example.com', type: 'A' }] })) },
      { f: 'auth', t: 'res', label: 'A = 93.184.215.14 (AA)', text: 'Respuesta autoritativa (AA=1) con TTL. El resolver la guarda en caché ese tiempo.', pkt: () => rp(AUTH, H.gw.wan, 53, 40003, dns({ id: 0x3333, qr: 1, aa: 1, rd: 0, q: [{ name: 'example.com', type: 'A' }], an: [{ ptr: true, name: 'example.com', type: 'A', data: SRV, ttl: 3600 }] }), false) },
      { f: 'res', t: 'pc', label: 'Respuesta a la PC', text: 'La PC recibe la IP (y también la guarda: ipconfig /displaydns, ipconfig /flushdns).', pkt: () => packet(lan('down'), ip4({ src: RES, dst: H.pc.ip }), udp({ sp: 53, dp: 53211 }), dns({ id: 0x9a01, qr: 1, ra: 1, q: [{ name: 'example.com', type: 'A' }], an: [{ ptr: true, name: 'example.com', type: 'A', data: SRV, ttl: 3600 }] })) },
    ],
    tips: ['A = IPv4, AAAA = IPv6, MX = correo, CNAME = alias, TXT = verificaciones (SPF, DKIM, DMARC).', 'Si el correo no llega, revisá MX y SPF del dominio: nslookup -type=mx dominio.', 'Bloquear sitios por DNS (lo que hace un MikroTik con entradas estáticas) se saltea cambiando el DNS de la PC: forzá el DNS con dstnat del puerto 53.'],
  },
  {
    id: 'doh', cat: 'nombres', name: 'DNS sobre HTTPS', title: 'DoH: consultas DNS dentro de HTTPS',
    summary: 'DNS clásico viaja en claro: cualquiera en el camino ve (y puede falsear) qué sitios consultás. DoH mete la consulta DNS como un pedido HTTPS a un resolver (ej. cloudflare-dns.com/dns-query). Para la red es tráfico HTTPS común.',
    actors: [A('pc', 'Navegador', 'pc'), A('r', 'Router / firewall', 'router'), A('doh', 'Resolver DoH 1.1.1.1', 'server')],
    steps: [
      { f: 'pc', t: 'doh', label: 'ClientHello cloudflare-dns.com', text: 'Se abre una conexión TLS normal al puerto 443. Lo único visible es el SNI.', pkt: () => T('up', H.dns.ip, 51000, 443, { flags: 'PSH,ACK', seq: 1, ack: 1 }, clientHello('cloudflare-dns.com', 'doh')) },
      { f: 'pc', t: 'r', label: 'Lo que ve el router', text: 'El firewall solo ve un registro TLS Application Data hacia 1.1.1.1:443. Las reglas de bloqueo por DNS del router no se enteran.', pkt: () => T('up', H.dns.ip, 51000, 443, { flags: 'PSH,ACK', seq: 518, ack: 4100 }, appData('dohq', 96, 'Consulta DNS cifrada dentro de HTTP/2')) },
      { f: 'pc', t: 'doh', label: 'Descifrado: POST /dns-query', text: 'Lo que hay adentro: un frame HEADERS de HTTP/2 (POST /dns-query, content-type: application/dns-message) y un frame DATA con el mensaje DNS de siempre en binario.', pkt: () => packet(layer('HTTP/2 (descifrado)', [...h2(1, 4, 1, [F.bytes('Bloque HPACK', rnd('hpack', 22), { d: ':method POST · :path /dns-query · content-type: application/dns-message', info: 'Encabezados comprimidos con HPACK.' })], 'HEADERS'), ...h2(0, 1, 1, [], 'DATA')], { color: 'c5' }), dns({ id: 0, q: [{ name: 'example.com', type: 'A' }] })) },
      { f: 'doh', t: 'pc', label: 'Descifrado: 200 + respuesta', text: 'La respuesta viaja igual: HEADERS :status 200 y DATA con el DNS. El ID va en 0 porque HTTP ya empareja pedido y respuesta.', pkt: () => packet(layer('HTTP/2 (descifrado)', [...h2(1, 4, 1, [F.bytes('Bloque HPACK', rnd('hpack2', 18), { d: ':status 200 · content-type: application/dns-message' })], 'HEADERS'), ...h2(0, 1, 1, [], 'DATA')], { color: 'c5' }), dns({ id: 0, qr: 1, ra: 1, q: [{ name: 'example.com', type: 'A' }], an: [{ ptr: true, name: 'example.com', type: 'A', data: SRV, ttl: 2950 }] })) },
    ],
    tips: ['Para que el filtrado por DNS de la empresa siga funcionando, se suele desactivar DoH por política (GPO en Chrome/Edge) o bloquear IPs de resolvers DoH conocidos.', 'DoT (DNS over TLS) es lo mismo pero en el puerto 853: más fácil de identificar y bloquear.'],
  },
  {
    id: 'dnssec', cat: 'nombres', name: 'DNSSEC', title: 'DNSSEC: firmas para que nadie falsee el DNS',
    summary: 'DNSSEC agrega firmas digitales a las respuestas. Cada zona firma sus registros (RRSIG) con su clave (DNSKEY), y la zona de arriba publica un resumen de esa clave (DS). Así se arma una cadena de confianza desde la raíz.',
    actors: [A('pc', 'PC', 'pc'), A('res', 'Resolver validador', 'router'), A('auth', 'Autoritativo', 'server'), A('tld', 'Zona .com', 'server')],
    steps: [
      { f: 'res', t: 'auth', label: 'A? con DO=1', text: 'El resolver pide la respuesta con el bit DO (DNSSEC OK) en un registro OPT (EDNS0).', pkt: () => rp(H.gw.wan, AUTH, 40100, 53, dns({ id: 0x4444, rd: 0, q: [{ name: 'example.com', type: 'A' }], ar: [{ type: 'OPT', do: 1 }] })) },
      { f: 'auth', t: 'res', label: 'A + RRSIG', text: 'Llega la IP y su firma. Para verificarla hace falta la clave pública de la zona.', pkt: () => rp(AUTH, H.gw.wan, 53, 40100, dns({ id: 0x4444, qr: 1, aa: 1, rd: 0, q: [{ name: 'example.com', type: 'A' }], an: [{ ptr: true, name: 'example.com', type: 'A', data: SRV, ttl: 3600 }, { ptr: true, name: 'example.com', type: 'RRSIG', len: 151, d: 'firma de A con la clave de zona (ZSK), algoritmo 13 (ECDSA P-256)', info: 'Incluye fecha de vencimiento: firmas vencidas = la zona "se rompe".' }], ar: [{ type: 'OPT', do: 1 }] }), false) },
      { f: 'res', t: 'auth', label: 'DNSKEY?', text: 'Pide las claves públicas de la zona.', pkt: () => rp(H.gw.wan, AUTH, 40101, 53, dns({ id: 0x5555, rd: 0, q: [{ name: 'example.com', type: 'DNSKEY' }], ar: [{ type: 'OPT', do: 1 }] })) },
      { f: 'auth', t: 'res', label: 'DNSKEY (KSK + ZSK) + RRSIG', text: 'Dos claves: la KSK firma el conjunto de claves; la ZSK firma el resto de los registros.', pkt: () => rp(AUTH, H.gw.wan, 53, 40101, dns({ id: 0x5555, qr: 1, aa: 1, rd: 0, q: [{ name: 'example.com', type: 'DNSKEY' }], an: [{ ptr: true, name: 'example.com', type: 'DNSKEY', len: 68, d: 'flags 257 (KSK)' }, { ptr: true, name: 'example.com', type: 'DNSKEY', len: 68, d: 'flags 256 (ZSK)' }, { ptr: true, name: 'example.com', type: 'RRSIG', len: 151, d: 'firma del DNSKEY con la KSK' }] }), false) },
      { f: 'res', t: 'tld', label: 'DS example.com? (a .com)', text: 'Para confiar en la KSK, el resolver pide a la zona padre el DS: un hash de esa KSK, firmado por .com. Y así hasta la raíz, cuya clave viene preinstalada.', pkt: () => rp(H.gw.wan, TLD, 40102, 53, dns({ id: 0x6666, rd: 0, q: [{ name: 'example.com', type: 'DS' }], ar: [{ type: 'OPT', do: 1 }] })) },
      { f: 'res', t: 'pc', label: 'Respuesta con AD=1', text: 'Cadena verificada: la PC recibe la IP con AD=1 (datos autenticados). Si la firma no valida, el resolver devuelve SERVFAIL en vez de una IP falsa.', pkt: () => packet(lan('down'), ip4({ src: RES, dst: H.pc.ip }), udp({ sp: 53, dp: 53300 }), dns({ id: 0x9a02, qr: 1, ra: 1, ad: 1, q: [{ name: 'example.com', type: 'A' }], an: [{ ptr: true, name: 'example.com', type: 'A', data: SRV, ttl: 3600 }] })) },
    ],
    tips: ['DNSSEC autentica pero no cifra: para privacidad está DoH/DoT.', 'Un SERVFAIL solo en resolvers validadores (y no en otros) suele ser DNSSEC mal configurado en el dominio.'],
  },
];
