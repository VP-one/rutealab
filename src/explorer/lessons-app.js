// Lecciones: Web y aplicaciones / Túneles y proxies
import { H, lan, T, U, handshake, LE, leBytes, byteLen, utf16, packet, F, te, rnd, concat } from './common.js';
import { eth, ip4, udp, tcp, opaque } from '../packet/layers.js';
import { layer, textLayer, encFields } from '../packet/core.js';
import { clientHello, serverHello, ccs, appData } from './tls.js';

const A = (id, label, kind) => ({ id, label, kind });
const W = H.web.ip;
const txt = (name, s, o = {}) => textLayer(name, s, { color: 'c5', ...o });
const crlf = (...lines) => lines.join('\r\n');
const http = (s) => txt('HTTP', s, { firstName: s.startsWith('HTTP') ? 'Línea de estado' : 'Línea de pedido' });

// ---- WebSocket frame ----
function wsFrame(op, payload, mask) {
  const p = te.encode(payload);
  const key = mask ? new Uint8Array([0x37, 0xfa, 0x21, 0x3d]) : null;
  const data = key ? p.map((b, i) => b ^ key[i % 4]) : p;
  const ops = { 1: 'texto', 2: 'binario', 8: 'cierre', 9: 'ping', 10: 'pong' };
  return layer(`WebSocket (${ops[op]})`, [
    F.bits('FIN', 1, 1), F.bits('RSV', 3, 0), F.bits('Opcode', 4, op, { d: `${op} (${ops[op]})` }),
    F.bits('MASK', 1, mask ? 1 : 0, { info: mask ? 'El cliente SIEMPRE enmascara (evita envenenar cachés de proxies viejos).' : 'El servidor no enmascara.' }), F.bits('Largo', 7, p.length),
    ...(key ? [F.bytes('Clave de máscara', key)] : []),
    F.bytes('Datos', data, { d: key ? `"${payload}" (enmascarado con XOR)` : `"${payload}"` }),
  ], { color: 'c5' });
}

// ---- STUN ----
const MAGIC = 0x2112a442;
function stun(type, tid, attrs, name) {
  const af = [];
  for (const a of attrs) { af.push(F.u16('Atributo: tipo', a.t, { k: 'hex', d: `0x${a.t.toString(16).padStart(4, '0')} (${a.n})`, sub: true }), F.u16('Atributo: largo', a.b.length, { sub: true }), F.bytes(a.n, a.b, { d: a.d, sub: true, info: a.info || '' })); const pad = (4 - (a.b.length % 4)) % 4; if (pad) af.push(F.bytes('Relleno', new Uint8Array(pad), { sub: true })); }
  return layer(`STUN ${name}`, [F.bits('Ceros', 2, 0), F.bits('Tipo de mensaje', 14, type, { k: 'hex', d: `0x${type.toString(16).padStart(4, '0')} (${name})` }), F.u16('Largo', byteLen(af)), F.u32('Magic cookie', MAGIC, { k: 'hex' }), F.bytes('ID de transacción', tid), ...af], { color: 'c4' });
}
function xorAddr(ip, port) {
  const p = ip.split('.').map(Number);
  const m = [0x21, 0x12, 0xa4, 0x42];
  const xp = port ^ 0x2112;
  return { t: 0x0020, n: 'XOR-MAPPED-ADDRESS', b: new Uint8Array([0, 1, xp >> 8, xp & 255, ...p.map((x, i) => x ^ m[i])]), d: `${ip}:${port} (con XOR para que ningún NAT "arregle" la IP adentro del paquete)`, info: 'Así el equipo descubre su IP pública y puerto tal como los ve internet.' };
}
function rtp(pt, seq, ts, ssrc, n, seed, name, enc) {
  return [layer(`RTP (${name})`, [F.bits('Versión', 2, 2), F.bits('Padding', 1, 0), F.bits('Extensión', 1, 0), F.bits('Cantidad CSRC', 4, 0), F.bits('Marcador', 1, 0), F.bits('Tipo de carga', 7, pt, { d: `${pt} (${name})` }), F.u16('Número de secuencia', seq, { info: 'Para detectar pérdidas y reordenar.' }), F.u32('Marca de tiempo', ts, { info: 'En unidades del reloj del códec (8000 Hz en G.711, 90000 Hz en video).' }), F.u32('SSRC', ssrc, { k: 'hex', info: 'Identifica el flujo.' })], { color: 'c4' }), opaque(enc ? 'Carga SRTP (cifrada)' : `Carga ${name}`, seed, n, enc ? 'Audio/video cifrado con SRTP + tag de autenticación.' : '', 'c5')];
}

// ---- SMB2 ----
function smb2(cmd, { req = true, msgId, tree = 0, session = 0n, status = 0, credits = 1 }, body, name) {
  const cmds = { 0: 'NEGOTIATE', 1: 'SESSION_SETUP', 3: 'TREE_CONNECT', 5: 'CREATE', 8: 'READ' };
  const hdr = [
    F.bytes('ProtocolId', new Uint8Array([0xfe, 0x53, 0x4d, 0x42]), { d: '\\xfeSMB (SMB2/3)' }),
    LE.u16('StructureSize', 64), LE.u16('CreditCharge', 1),
    LE.u32('Status', status, { d: status ? `0x${status.toString(16)} (${status === 0xc0000016 ? 'MORE_PROCESSING_REQUIRED' : '?'})` : '0 (SUCCESS)' }),
    LE.u16('Comando', cmd, { d: `${cmd} (${cmds[cmd]})` }), LE.u16(req ? 'Créditos pedidos' : 'Créditos otorgados', credits),
    LE.u32('Flags', req ? 0 : 1, { d: req ? '0 (pedido)' : '1 (respuesta)' }), LE.u32('NextCommand', 0), LE.u64('MessageId', msgId),
    LE.u32('Reservado (ProcessId)', 0xfeff), LE.u32('TreeId', tree, { d: String(tree) }), LE.u64('SessionId', session, { d: session ? `0x${session.toString(16)}` : '0' }),
    F.bytes('Firma', new Uint8Array(16), { d: cmd >= 3 ? 'firma SMB (HMAC/AES-CMAC) — obligatoria en dominios modernos' : '(sin firmar todavía)' }),
  ];
  const all = [...hdr, ...body];
  const len = byteLen(all);
  return layer(`SMB2 ${cmds[cmd]} ${req ? 'Request' : 'Response'}`, [F.u8('NetBIOS: tipo', 0, { d: '0 (mensaje de sesión)' }), F.u24('NetBIOS: largo', len), ...all], { color: 'c5' });
}

// ---- SSH binary packet ----
function sshPkt(code, body, name) {
  const payload = [F.u8('Código de mensaje', code, { d: `${code} (${name})` }), ...body];
  const plen = byteLen(payload);
  let pad = 8 - ((plen + 5) % 8); if (pad < 4) pad += 8;
  return layer(`SSH ${name}`, [F.u32('Largo del paquete', plen + pad + 1), F.u8('Largo del relleno', pad), ...payload, F.bytes('Relleno', rnd('pad' + code, pad))], { color: 'c6' });
}
const nl = (n, s) => { const b = te.encode(s); return [F.u32(`${n}: largo`, b.length, { sub: true }), F.bytes(n, b, { d: s })]; };

// ---- Modbus ----
function modbus(tid, len, unit, pdu, name) {
  return layer(`Modbus/TCP ${name}`, [F.u16('ID de transacción', tid), F.u16('ID de protocolo', 0, { d: '0 (Modbus)' }), F.u16('Largo', byteLen(pdu) + 1), F.u8('ID de unidad', unit, { info: 'Esclavo destino (útil detrás de un gateway a RS-485).' }), ...pdu], { color: 'c4' });
}

// ---- RTMP / AMF0 ----
function amfStr(s, label) { const b = te.encode(s); return [F.u8(`${label}: marcador`, 2, { d: '0x02 (string)', sub: true }), F.u16(`${label}: largo`, b.length, { sub: true }), F.bytes(label, b, { d: s })]; }
function amfNum(v, label) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return [F.u8(`${label}: marcador`, 0, { d: '0x00 (number)', sub: true }), F.bytes(label, b, { d: String(v) })]; }
function amfProp(k, v) { const kb = te.encode(k); return [F.u16(`Propiedad: largo`, kb.length, { sub: true }), F.bytes('Propiedad', kb, { d: k }), ...amfStr(v, `Valor de ${k}`)]; }

// ---- IKEv2 / ESP / WireGuard ----
function ikeHdr(exch, flags, mid, nextP, payloads, name) {
  const len = 28 + byteLen(payloads);
  return layer(`IKEv2 ${name}`, [F.bytes('SPI del iniciador', rnd('spii', 8)), F.bytes('SPI del respondedor', exch === 34 && !(flags & 0x20) ? new Uint8Array(8) : rnd('spir', 8)), F.u8('Siguiente payload', nextP, { d: `${nextP} (${{ 33: 'SA', 46: 'Encrypted' }[nextP]})` }), F.u8('Versión', 0x20, { d: '2.0' }), F.u8('Tipo de intercambio', exch, { d: `${exch} (${{ 34: 'IKE_SA_INIT', 35: 'IKE_AUTH' }[exch]})` }), F.u8('Flags', flags, { k: 'hex', d: `0x${flags.toString(16)} (${flags & 8 ? 'iniciador' : ''}${flags & 0x20 ? 'respuesta' : ''})` }), F.u32('ID de mensaje', mid), F.u32('Largo', len), ...payloads], { color: 'c6' });
}
function ikeP(next, name, body) { return [F.u8(`${name}: siguiente`, next, { sub: true }), F.u8(`${name}: crítico`, 0, { sub: true }), F.u16(`${name}: largo`, 4 + byteLen(body), { sub: true }), ...body]; }

const PROXY = '192.168.1.5';
export const appLessons = [
  {
    id: 'http', cat: 'app', name: 'HTTP', title: 'HTTP/1.1: pedido y respuesta en texto',
    summary: 'HTTP es texto: una línea de pedido (método, ruta, versión), encabezados, una línea vacía y opcionalmente un cuerpo. El servidor responde con un código de estado (200, 301, 404, 500…), sus encabezados y el contenido. Todo viaja en claro.',
    actors: [A('c', 'Navegador', 'pc'), A('s', 'Servidor web :80', 'server')],
    steps: [
      ...handshake('c', 's', W, 50300, 80),
      { f: 'c', t: 's', label: 'GET / HTTP/1.1', text: 'El encabezado Host es obligatorio: así un mismo servidor (misma IP) sirve muchos sitios (virtual hosts).', pkt: () => T('up', W, 50300, 80, { flags: 'PSH,ACK', seq: 1, ack: 1 }, http(crlf('GET / HTTP/1.1', 'Host: example.com', 'User-Agent: Mozilla/5.0 (Windows NT 10.0)', 'Accept: text/html', 'Accept-Encoding: gzip', 'Connection: keep-alive', '', ''))) },
      { f: 's', t: 'c', label: '200 OK + HTML', text: 'Content-Type dice qué es; Content-Length cuánto mide. Con keep-alive la conexión queda abierta para los siguientes pedidos (CSS, imágenes…).', pkt: () => T('down', W, 50300, 80, { flags: 'PSH,ACK', seq: 1, ack: 135 }, txt('HTTP', crlf('HTTP/1.1 200 OK', 'Content-Type: text/html; charset=UTF-8', 'Content-Length: 61', 'Cache-Control: max-age=600', 'Server: nginx', '', '<!doctype html><html><body><h1>Hola</h1></body></html>\n'), { firstName: 'Línea de estado', bodyFrom: 6 })) },
      { f: 'c', t: 's', label: 'GET /favicon.ico', text: 'Mismo socket, nuevo pedido.', pkt: () => T('up', W, 50300, 80, { flags: 'PSH,ACK', seq: 135, ack: 220 }, http(crlf('GET /favicon.ico HTTP/1.1', 'Host: example.com', '', ''))) },
      { f: 's', t: 'c', label: '404 Not Found', text: '4xx = error del cliente (404 no existe, 403 prohibido, 401 falta login). 5xx = error del servidor (500, 502 Bad Gateway, 503).', pkt: () => T('down', W, 50300, 80, { flags: 'PSH,ACK', seq: 220, ack: 182 }, http(crlf('HTTP/1.1 404 Not Found', 'Content-Length: 0', '', ''))) },
    ],
    tips: ['301/302 = redirección (Location). Muy común para mandar de http:// a https://.', 'curl -v http://sitio muestra exactamente estos encabezados.'],
  },
  {
    id: 'https', cat: 'app', name: 'HTTPS', title: 'HTTPS: HTTP adentro de TLS',
    summary: 'HTTPS es el mismo HTTP pero dentro de un túnel TLS en el puerto 443. Primero TCP, después el handshake TLS (con el certificado del sitio) y recién ahí los pedidos HTTP, que ya no se pueden leer ni modificar en el camino.',
    actors: [A('c', 'Navegador', 'pc'), A('s', 'Servidor :443', 'server')],
    steps: [
      ...handshake('c', 's', W, 50320, 443),
      { f: 'c', t: 's', label: 'TLS ClientHello', text: 'Ver lección TLS para el detalle. Con ALPN pide "h2" (HTTP/2).', pkt: () => T('up', W, 50320, 443, { flags: 'PSH,ACK', seq: 1, ack: 1 }, clientHello('example.com', 'https')) },
      { f: 's', t: 'c', label: 'ServerHello + certificado (cifrado)', text: 'El certificado prueba que el servidor es de example.com (firmado por una CA en la que confía el sistema).', pkt: () => T('down', W, 50320, 443, { flags: 'PSH,ACK', seq: 1, ack: 518 }, serverHello('https'), ccs(), appData('httpscert', 220, 'Certificado + Finished')) },
      { f: 'c', t: 's', label: 'GET / (cifrado)', text: 'El pedido HTTP va cifrado: ni el proveedor ni el router saben la ruta, las cookies o la contraseña.', pkt: () => T('up', W, 50320, 443, { flags: 'PSH,ACK', seq: 588, ack: 4000 }, appData('httpsget', 140, 'HEADERS: GET / (HTTP/2)')) },
      { f: 's', t: 'c', label: '200 OK (cifrado)', text: 'La respuesta igual. Desde afuera solo se ve: IP, SNI, tamaños y tiempos.', pkt: () => T('down', W, 50320, 443, { flags: 'PSH,ACK', seq: 4000, ack: 728 }, appData('https200', 900, 'HEADERS 200 + DATA (HTML)')) },
    ],
    tips: ['HSTS: el sitio le dice al navegador "conmigo solo HTTPS, siempre".', 'Let\'s Encrypt da certificados gratis por 90 días (renovación automática con certbot).'],
  },
  {
    id: 'websocket', cat: 'app', name: 'WebSocket', title: 'WebSocket: un canal bidireccional permanente',
    summary: 'WebSocket arranca como un pedido HTTP con "Upgrade: websocket". Si el servidor acepta (101), la conexión TCP queda abierta y ambos lados se mandan frames cuando quieren: ideal para chats, paneles en vivo y notificaciones.',
    actors: [A('c', 'Navegador', 'pc'), A('s', 'Servidor (wss)', 'server')],
    steps: [
      { f: 'c', t: 's', label: 'GET /chat + Upgrade', text: 'Sec-WebSocket-Key es un valor al azar en base64; el servidor debe devolverlo transformado para probar que entiende WebSocket.', pkt: () => T('up', W, 50400, 80, { flags: 'PSH,ACK', seq: 1, ack: 1 }, http(crlf('GET /chat HTTP/1.1', 'Host: example.com', 'Upgrade: websocket', 'Connection: Upgrade', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version: 13', '', ''))) },
      { f: 's', t: 'c', label: '101 Switching Protocols', text: 'Accept = base64(SHA-1(Key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")). Desde acá, ya no es HTTP.', pkt: () => T('down', W, 50400, 80, { flags: 'PSH,ACK', seq: 1, ack: 170 }, http(crlf('HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', 'Sec-WebSocket-Accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=', '', ''))) },
      { f: 'c', t: 's', label: 'Frame "hola" (enmascarado)', text: 'Frame de texto. 2 bytes de encabezado + 4 de máscara: mucho más liviano que un pedido HTTP entero.', pkt: () => T('up', W, 50400, 80, { flags: 'PSH,ACK', seq: 170, ack: 130 }, wsFrame(1, 'hola', true)) },
      { f: 's', t: 'c', label: 'Frame del servidor', text: 'El servidor empuja datos sin que nadie se los pida.', pkt: () => T('down', W, 50400, 80, { flags: 'PSH,ACK', seq: 130, ack: 180 }, wsFrame(1, '{"alerta":"backup OK"}', false)) },
      { f: 's', t: 'c', label: 'Ping', text: 'Cada tanto, ping/pong para mantener vivo el canal (y que un firewall o proxy no lo corte por inactividad).', pkt: () => T('down', W, 50400, 80, { flags: 'PSH,ACK', seq: 154, ack: 180 }, wsFrame(9, '', false)) },
      { f: 'c', t: 's', label: 'Pong', text: 'Respuesta al ping.', pkt: () => T('up', W, 50400, 80, { flags: 'PSH,ACK', seq: 180, ack: 156 }, wsFrame(10, '', true)) },
    ],
    tips: ['Un proxy inverso (nginx) necesita "proxy_set_header Upgrade/Connection" para dejar pasar WebSocket.', 'wss:// = WebSocket sobre TLS (puerto 443).'],
  },
  {
    id: 'webrtc', cat: 'app', name: 'WebRTC', title: 'WebRTC: videollamada directa entre navegadores',
    summary: 'Dos navegadores intercambian por un servidor de señalización qué saben hacer (SDP) y por dónde se los puede encontrar (candidatos ICE). Con STUN descubren su IP pública, prueban caminos y, si pueden, el audio/video viaja directo entre ellos, cifrado con DTLS-SRTP.',
    actors: [A('a', 'Navegador A', 'pc'), A('sig', 'Señalización', 'server'), A('stun', 'Servidor STUN', 'server'), A('b', 'Navegador B', 'pc')],
    steps: [
      { f: 'a', t: 'sig', label: 'Oferta SDP', text: 'A describe códecs (Opus, VP8/H.264), huellas DTLS y candidatos. La señalización no está estandarizada: suele ir por WebSocket.', pkt: () => T('up', W, 50500, 443, { flags: 'PSH,ACK', seq: 1, ack: 1 }, appData('sdp', 700, 'WebSocket: {"type":"offer","sdp":"v=0 … m=audio … a=fingerprint:sha-256 …"}')) },
      { f: 'a', t: 'stun', label: 'STUN Binding Request', text: '"¿Con qué IP y puerto me ves?" — fundamental detrás de NAT.', pkt: () => U('up', '74.125.250.129', 54400, 19302, stun(0x0001, rnd('tid1', 12), [], 'Binding Request')) },
      { f: 'stun', t: 'a', label: 'Binding Response 198.51.100.2:54400', text: 'El servidor contesta la dirección pública mapeada. Esa va como candidato "srflx" en la señalización.', pkt: () => U('down', '74.125.250.129', 54400, 19302, stun(0x0101, rnd('tid1', 12), [xorAddr(H.gw.wan, 54400)], 'Binding Success')) },
      { f: 'a', t: 'b', label: 'Chequeo ICE (STUN)', text: 'Cada par de candidatos se prueba con un Binding firmado (USERNAME, PRIORITY, MESSAGE-INTEGRITY). Si ningún camino directo anda, se usa un relay TURN.', pkt: () => U('up', '203.0.113.33', 54400, 61002, stun(0x0001, rnd('tid2', 12), [{ t: 0x0006, n: 'USERNAME', b: te.encode('Xk3a:p9Qe'), d: 'ufrag remoto:local' }, { t: 0x0024, n: 'PRIORITY', b: new Uint8Array([0x6e, 0x7f, 0x1e, 0xff]) }, { t: 0x0008, n: 'MESSAGE-INTEGRITY', b: rnd('mi', 20), d: 'HMAC-SHA1 con la clave ICE' }], 'Binding Request (ICE)')) },
      { f: 'a', t: 'b', label: 'DTLS handshake', text: 'Sobre el camino elegido se negocia DTLS (TLS para UDP). Las huellas del certificado se comparan con las del SDP.', pkt: () => U('up', '203.0.113.33', 54400, 61002, layer('DTLS 1.2 Handshake', [F.u8('Tipo', 22, { d: '22 (Handshake)' }), F.u16('Versión', 0xfefd, { k: 'hex', d: '0xfefd (DTLS 1.2)' }), F.u16('Época', 0), F.bits('Número de secuencia', 48, 0), F.u16('Largo', 150), F.bytes('ClientHello', rnd('dtls', 150))], { color: 'c6' })) },
      { f: 'a', t: 'b', label: 'Audio SRTP (Opus)', text: 'Paquetes RTP cifrados cada 20 ms. Directo entre pares: la señalización ya no participa.', pkt: () => U('up', '203.0.113.33', 54400, 61002, ...rtp(111, 1201, 960000, 0x5a1d2c3b, 90, 'opus', 'Opus', true)) },
    ],
    tips: ['Si las videollamadas funcionan dentro de la red pero no hacia afuera, puede ser un firewall que bloquea UDP saliente: el navegador cae a TURN sobre TCP/443 (peor calidad).'],
  },
  {
    id: 'sip', cat: 'app', name: 'SIP', title: 'SIP: cómo suena el teléfono IP',
    summary: 'SIP establece, modifica y corta llamadas. Es texto, parecido a HTTP. La señalización pasa por la central (PBX); la voz viaja aparte por RTP, a los puertos que se acordaron en el SDP.',
    actors: [A('a', 'Interno 201', 'phone'), A('pbx', 'Central (PBX)', 'server'), A('b', 'Interno 202', 'phone')],
    steps: [
      { f: 'a', t: 'pbx', label: 'INVITE 202', text: 'El INVITE lleva un SDP: "puedo recibir audio PCMU/Opus en 192.168.20.31:16384".', pkt: () => packet(eth({ src: H.pc.mac, dst: H.srv.mac }), ip4({ src: '192.168.20.31', dst: '192.168.20.5' }), udp({ sp: 5060, dp: 5060 }), txt('SIP', crlf('INVITE sip:202@192.168.20.5 SIP/2.0', 'Via: SIP/2.0/UDP 192.168.20.31:5060;branch=z9hG4bK776asdhds', 'From: "Sistemas" <sip:201@192.168.20.5>;tag=1928301774', 'To: <sip:202@192.168.20.5>', 'Call-ID: a84b4c76e66710@192.168.20.31', 'CSeq: 1 INVITE', 'Content-Type: application/sdp', 'Content-Length: 92', '', 'v=0', 'c=IN IP4 192.168.20.31', 'm=audio 16384 RTP/AVP 0 8 101', 'a=rtpmap:0 PCMU/8000', 'a=sendrecv', ''), { firstName: 'Línea de pedido', bodyFrom: 9 })) },
      { f: 'pbx', t: 'a', label: '100 Trying', text: 'La central avisa que está procesando (evita retransmisiones).', pkt: () => packet(eth({ src: H.srv.mac, dst: H.pc.mac }), ip4({ src: '192.168.20.5', dst: '192.168.20.31' }), udp({ sp: 5060, dp: 5060 }), txt('SIP', crlf('SIP/2.0 100 Trying', 'Call-ID: a84b4c76e66710@192.168.20.31', 'CSeq: 1 INVITE', '', ''), { firstName: 'Línea de estado' })) },
      { f: 'pbx', t: 'b', label: 'INVITE → 202', text: 'La central reenvía la llamada al teléfono registrado como 202.', pkt: () => packet(eth({ src: H.srv.mac, dst: H.pc2.mac }), ip4({ src: '192.168.20.5', dst: '192.168.20.32' }), udp({ sp: 5060, dp: 5060 }), txt('SIP', crlf('INVITE sip:202@192.168.20.32 SIP/2.0', 'From: "Sistemas" <sip:201@192.168.20.5>;tag=as58f4201b', 'To: <sip:202@192.168.20.5>', 'Call-ID: 3c26700b0f@192.168.20.5', 'CSeq: 102 INVITE', '', ''), { firstName: 'Línea de pedido' })) },
      { f: 'b', t: 'pbx', label: '180 Ringing', text: 'Suena. El que llama escucha el tono de llamada.', pkt: () => packet(eth({ src: H.pc2.mac, dst: H.srv.mac }), ip4({ src: '192.168.20.32', dst: '192.168.20.5' }), udp({ sp: 5060, dp: 5060 }), txt('SIP', crlf('SIP/2.0 180 Ringing', 'Call-ID: 3c26700b0f@192.168.20.5', 'CSeq: 102 INVITE', '', ''), { firstName: 'Línea de estado' })) },
      { f: 'b', t: 'pbx', label: '200 OK (atendió)', text: 'Atiende, con su propio SDP. La central lo pasa al 201, que contesta ACK.', pkt: () => packet(eth({ src: H.pc2.mac, dst: H.srv.mac }), ip4({ src: '192.168.20.32', dst: '192.168.20.5' }), udp({ sp: 5060, dp: 5060 }), txt('SIP', crlf('SIP/2.0 200 OK', 'Call-ID: 3c26700b0f@192.168.20.5', 'CSeq: 102 INVITE', 'Content-Type: application/sdp', '', 'v=0', 'c=IN IP4 192.168.20.32', 'm=audio 18000 RTP/AVP 0', ''), { firstName: 'Línea de estado', bodyFrom: 5 })) },
      { f: 'a', t: 'b', label: 'RTP (voz G.711)', text: '160 bytes de audio cada 20 ms. Si se escucha de un solo lado, casi siempre es NAT o firewall bloqueando RTP en un sentido.', pkt: () => packet(eth({ src: H.pc.mac, dst: H.pc2.mac }), ip4({ src: '192.168.20.31', dst: '192.168.20.32', tos: 0xb8 }), udp({ sp: 16384, dp: 18000 }), ...rtp(0, 4001, 320000, 0x1a2b3c4d, 160, 'pcmu', 'PCMU')) },
      { f: 'a', t: 'pbx', label: 'BYE', text: 'Corta. Se responde 200 OK y se liberan los recursos.', pkt: () => packet(eth({ src: H.pc.mac, dst: H.srv.mac }), ip4({ src: '192.168.20.31', dst: '192.168.20.5' }), udp({ sp: 5060, dp: 5060 }), txt('SIP', crlf('BYE sip:202@192.168.20.5 SIP/2.0', 'Call-ID: a84b4c76e66710@192.168.20.31', 'CSeq: 2 BYE', '', ''), { firstName: 'Línea de pedido' })) },
    ],
    tips: ['El "SIP ALG" de muchos routers reescribe paquetes SIP y rompe más de lo que arregla: en MikroTik /ip firewall service-port disable sip.', 'Marcá la voz con DSCP EF (46) para darle prioridad.'],
  },
  {
    id: 'rtsp', cat: 'app', name: 'RTSP', title: 'RTSP: cómo un NVR mira una cámara IP',
    summary: 'RTSP es el "control remoto" del video: pedir la descripción del flujo, armarlo, darle play y cortarlo. El video en sí viaja por RTP (aparte por UDP, o intercalado en la misma conexión TCP 554).',
    actors: [A('nvr', 'NVR / VLC', 'pc'), A('cam', 'Cámara IP', 'camera')],
    steps: [
      { f: 'nvr', t: 'cam', label: 'OPTIONS', text: 'Qué métodos soporta la cámara. Va a rtsp://ip:554/ruta (la ruta depende del fabricante).', pkt: () => packet(eth({ src: H.pc.mac, dst: H.srv.mac }), ip4({ src: H.pc.ip, dst: '192.168.40.64' }), tcp({ sp: 51000, dp: 554, flags: 'PSH,ACK', seq: 1, ack: 1 }), txt('RTSP', crlf('OPTIONS rtsp://192.168.40.64:554/Streaming/Channels/101 RTSP/1.0', 'CSeq: 1', 'User-Agent: LibVLC/3.0', '', ''), { firstName: 'Línea de pedido' })) },
      { f: 'nvr', t: 'cam', label: 'DESCRIBE', text: 'Pide la descripción del flujo. Si tiene contraseña, primero devuelve 401 con un desafío Digest.', pkt: () => packet(eth({ src: H.pc.mac, dst: H.srv.mac }), ip4({ src: H.pc.ip, dst: '192.168.40.64' }), tcp({ sp: 51000, dp: 554, flags: 'PSH,ACK', seq: 100, ack: 120 }), txt('RTSP', crlf('DESCRIBE rtsp://192.168.40.64:554/Streaming/Channels/101 RTSP/1.0', 'CSeq: 3', 'Accept: application/sdp', 'Authorization: Digest username="nvr", realm="IP Camera", response="6629fae49393a053…"', '', ''), { firstName: 'Línea de pedido' })) },
      { f: 'cam', t: 'nvr', label: '200 OK + SDP (H.264)', text: 'El SDP dice: video H.264, reloj de 90 kHz.', pkt: () => packet(eth({ src: H.srv.mac, dst: H.pc.mac }), ip4({ src: '192.168.40.64', dst: H.pc.ip }), tcp({ sp: 554, dp: 51000, flags: 'PSH,ACK', seq: 120, ack: 330 }), txt('RTSP', crlf('RTSP/1.0 200 OK', 'CSeq: 3', 'Content-Type: application/sdp', 'Content-Length: 120', '', 'v=0', 'm=video 0 RTP/AVP 96', 'a=rtpmap:96 H264/90000', 'a=control:trackID=1', ''), { firstName: 'Línea de estado', bodyFrom: 5 })) },
      { f: 'nvr', t: 'cam', label: 'SETUP (RTP por UDP)', text: 'Arma el transporte: "mandame el RTP a mis puertos 50000-50001". Con TCP sería interleaved=0-1.', pkt: () => packet(eth({ src: H.pc.mac, dst: H.srv.mac }), ip4({ src: H.pc.ip, dst: '192.168.40.64' }), tcp({ sp: 51000, dp: 554, flags: 'PSH,ACK', seq: 330, ack: 400 }), txt('RTSP', crlf('SETUP rtsp://192.168.40.64:554/Streaming/Channels/101/trackID=1 RTSP/1.0', 'CSeq: 4', 'Transport: RTP/AVP;unicast;client_port=50000-50001', '', ''), { firstName: 'Línea de pedido' })) },
      { f: 'nvr', t: 'cam', label: 'PLAY', text: 'Arranca el flujo.', pkt: () => packet(eth({ src: H.pc.mac, dst: H.srv.mac }), ip4({ src: H.pc.ip, dst: '192.168.40.64' }), tcp({ sp: 51000, dp: 554, flags: 'PSH,ACK', seq: 470, ack: 520 }), txt('RTSP', crlf('PLAY rtsp://192.168.40.64:554/Streaming/Channels/101 RTSP/1.0', 'CSeq: 5', 'Session: 12345678', 'Range: npt=0.000-', '', ''), { firstName: 'Línea de pedido' })) },
      { f: 'cam', t: 'nvr', label: 'RTP H.264', text: 'Cada fotograma se parte en varios paquetes RTP (~1400 bytes). Una cámara 1080p típica: 2–4 Mbps.', pkt: () => packet(eth({ src: H.srv.mac, dst: H.pc.mac }), ip4({ src: '192.168.40.64', dst: H.pc.ip }), udp({ sp: 6970, dp: 50000 }), ...rtp(96, 30211, 2700000, 0x77aa11ee, 1200, 'h264', 'H.264')) },
    ],
    tips: ['Las cámaras en su propia VLAN, sin salida a internet y con el NVR como único que puede llegar a ellas.', 'Probar un flujo: VLC → Abrir ubicación de red → rtsp://usuario:clave@ip:554/ruta.'],
  },
  {
    id: 'rtmp', cat: 'app', name: 'RTMP', title: 'RTMP: transmitir en vivo (OBS → plataforma)',
    summary: 'RTMP es el protocolo con el que OBS u otro encoder empuja un stream en vivo al servidor de ingesta (YouTube, Twitch, un nginx-rtmp propio). Corre sobre TCP 1935: handshake fijo, comandos AMF ("connect", "publish") y después audio y video partidos en "chunks".',
    actors: [A('obs', 'OBS (encoder)', 'pc'), A('srv', 'Servidor de ingesta', 'server')],
    steps: [
      { f: 'obs', t: 'srv', label: 'C0 + C1', text: 'C0 es un byte de versión (3). C1 son 1536 bytes: tiempo + ceros + datos al azar.', pkt: () => T('up', W, 50600, 1935, { flags: 'PSH,ACK', seq: 1, ack: 1 }, layer('RTMP Handshake C0+C1', [F.u8('C0: versión', 3), F.u32('C1: tiempo', 0), F.u32('C1: ceros', 0), F.bytes('C1: aleatorio', rnd('c1', 1528))], { color: 'c5' })) },
      { f: 'srv', t: 'obs', label: 'S0 + S1 + S2', text: 'El servidor manda lo suyo y devuelve el C1 como eco (S2). El cliente responde C2 (eco de S1).', pkt: () => T('down', W, 50600, 1935, { flags: 'PSH,ACK', seq: 1, ack: 1538 }, layer('RTMP Handshake S0+S1+S2', [F.u8('S0: versión', 3), F.u32('S1: tiempo', 0), F.u32('S1: ceros', 0), F.bytes('S1: aleatorio', rnd('s1', 1528)), F.u32('S2: tiempo', 0), F.u32('S2: tiempo2', 0), F.bytes('S2: eco de C1', rnd('c1', 1528))], { color: 'c5' })) },
      { f: 'obs', t: 'srv', label: 'connect("live")', text: 'Comando AMF0 "connect" con la app ("live") y la URL. Las propiedades van como pares clave/valor.', pkt: () => { const body = [...amfStr('connect', 'Comando'), ...amfNum(1, 'ID de transacción'), F.u8('Objeto: marcador', 3, { d: '0x03 (object)' }), ...amfProp('app', 'live'), ...amfProp('tcUrl', 'rtmp://ingesta.example.com/live'), F.bytes('Fin de objeto', new Uint8Array([0, 0, 9]))]; return T('up', W, 50600, 1935, { flags: 'PSH,ACK', seq: 1538, ack: 3074 }, layer('RTMP Chunk · AMF0 connect', [F.bits('Formato del chunk', 2, 0), F.bits('ID de chunk stream', 6, 3), F.u24('Timestamp', 0), F.u24('Largo del mensaje', byteLen(body)), F.u8('Tipo de mensaje', 20, { d: '20 (comando AMF0)' }), LE.u32('ID de stream', 0), ...body], { color: 'c5' })); } },
      { f: 'obs', t: 'srv', label: 'publish("clave-de-stream")', text: 'Acá viaja la clave de stream (en claro con RTMP; con RTMPS va dentro de TLS). Quien la tiene puede transmitir en tu canal.', pkt: () => { const body = [...amfStr('publish', 'Comando'), ...amfNum(5, 'ID de transacción'), F.u8('Null', 5, { d: '0x05 (null)' }), ...amfStr('xxxx-xxxx-xxxx-xxxx', 'Clave de stream'), ...amfStr('live', 'Tipo')]; return T('up', W, 50600, 1935, { flags: 'PSH,ACK', seq: 1900, ack: 3300 }, layer('RTMP Chunk · AMF0 publish', [F.bits('Formato del chunk', 2, 0), F.bits('ID de chunk stream', 6, 8), F.u24('Timestamp', 0), F.u24('Largo del mensaje', byteLen(body)), F.u8('Tipo de mensaje', 20), LE.u32('ID de stream', 1), ...body], { color: 'c5' })); } },
      { f: 'obs', t: 'srv', label: 'Video (H.264)', text: 'Mensajes tipo 9 (video) y 8 (audio), cortados en chunks de 4096 bytes. Con 6 Mbps de subida se necesitan unos 750 KB/s sostenidos.', pkt: () => T('up', W, 50600, 1935, { flags: 'PSH,ACK', seq: 2100, ack: 3400 }, layer('RTMP Chunk · Video', [F.bits('Formato del chunk', 2, 1), F.bits('ID de chunk stream', 6, 6), F.u24('Delta de tiempo', 33), F.u24('Largo del mensaje', 4096), F.u8('Tipo de mensaje', 9, { d: '9 (video)' }), F.u8('Frame/códec', 0x17, { k: 'hex', d: '0x17 (keyframe, AVC)' })], { color: 'c5' }), opaque('Datos H.264', 'rtmpv', 400, 'NAL units del video', 'c5')) },
    ],
    tips: ['Si el stream se corta, mirá la subida real (no la bajada) y que nada limite TCP 1935.', 'Las plataformas aceptan RTMPS (TLS, puerto 443): preferilo.'],
  },
  {
    id: 'smtp', cat: 'app', name: 'SMTP', title: 'SMTP: cómo sale un mail',
    summary: 'Outlook entrega el correo a tu servidor por SMTP (puerto 587 con STARTTLS y autenticación) y de ahí viaja de servidor en servidor (puerto 25) hasta el del destinatario, que se busca por el registro MX. Es un diálogo de comandos de texto con códigos numéricos.',
    actors: [A('c', 'Outlook', 'pc'), A('s', 'Servidor SMTP', 'server')],
    steps: [
      { f: 's', t: 'c', label: '220 listo', text: 'Al conectarse, el servidor saluda con 220.', pkt: () => T('down', '198.51.100.25', 50700, 587, { flags: 'PSH,ACK', seq: 1, ack: 1 }, txt('SMTP', crlf('220 mail.empresa.example ESMTP Postfix', ''), { firstName: 'Respuesta' })) },
      { f: 'c', t: 's', label: 'EHLO', text: 'El cliente se presenta; el servidor lista sus extensiones (STARTTLS, AUTH, SIZE…).', pkt: () => T('up', '198.51.100.25', 50700, 587, { flags: 'PSH,ACK', seq: 1, ack: 40 }, txt('SMTP', crlf('EHLO PC-SISTEMAS', ''), { firstName: 'Comando' })) },
      { f: 's', t: 'c', label: '250-STARTTLS…', text: 'Respuestas multilínea: "250-" sigue, "250 " es la última. Después de STARTTLS todo continúa cifrado (lo de abajo, en la vida real, ya no se vería).', pkt: () => T('down', '198.51.100.25', 50700, 587, { flags: 'PSH,ACK', seq: 40, ack: 18 }, txt('SMTP', crlf('250-mail.empresa.example', '250-SIZE 52428800', '250-STARTTLS', '250-AUTH PLAIN LOGIN', '250 8BITMIME', ''), { firstName: 'Respuesta', noHeaders: true })) },
      { f: 'c', t: 's', label: 'MAIL FROM / RCPT TO', text: 'El "sobre": quién manda y a quién. Puede diferir del From:/To: que ve el usuario (por eso existen SPF, DKIM y DMARC).', pkt: () => T('up', '198.51.100.25', 50700, 587, { flags: 'PSH,ACK', seq: 18, ack: 130 }, txt('SMTP', crlf('MAIL FROM:<sistemas@empresa.example>', 'RCPT TO:<proveedor@ejemplo.com>', 'DATA', ''), { firstName: 'Comando', noHeaders: true })) },
      { f: 's', t: 'c', label: '354 mandá el mensaje', text: 'Después de DATA el servidor espera el mensaje completo, terminado por una línea con un punto.', pkt: () => T('down', '198.51.100.25', 50700, 587, { flags: 'PSH,ACK', seq: 130, ack: 95 }, txt('SMTP', crlf('250 2.1.0 Ok', '250 2.1.5 Ok', '354 End data with <CR><LF>.<CR><LF>', ''), { firstName: 'Respuesta', noHeaders: true })) },
      { f: 'c', t: 's', label: 'Mensaje + "."', text: 'Encabezados del mail, línea vacía, cuerpo, punto final.', pkt: () => T('up', '198.51.100.25', 50700, 587, { flags: 'PSH,ACK', seq: 95, ack: 210 }, txt('SMTP', crlf('From: Sistemas <sistemas@empresa.example>', 'To: proveedor@ejemplo.com', 'Subject: Orden de compra 1542', '', 'Adjunto la orden.', '.', ''), { firstName: 'From', bodyFrom: 3 })) },
      { f: 's', t: 'c', label: '250 en cola', text: 'Aceptado: ahora el servidor se encarga de entregarlo. Códigos 4xx = reintentar más tarde; 5xx = rechazo definitivo (rebote).', pkt: () => T('down', '198.51.100.25', 50700, 587, { flags: 'PSH,ACK', seq: 210, ack: 220 }, txt('SMTP', crlf('250 2.0.0 Ok: queued as 4F2A11C03B', ''), { firstName: 'Respuesta' })) },
    ],
    tips: ['25 = entre servidores (muchos ISP lo bloquean saliente), 587 = envío con STARTTLS, 465 = SMTPS (TLS directo).', 'Rebote "550 SPF fail": el servidor que mandó no está autorizado en el SPF del dominio.'],
  },
  {
    id: 'pop3', cat: 'app', name: 'POP3', title: 'POP3: bajar el correo y (opcionalmente) borrarlo',
    summary: 'POP3 descarga los mensajes del servidor a la PC. Es simple: login, listar, bajar, borrar. Si Outlook está configurado con POP3 y "no dejar copia", el correo vive solo en esa PC (y se pierde si se rompe el disco).',
    actors: [A('c', 'Outlook', 'pc'), A('s', 'Servidor POP3 :110', 'server')],
    steps: [
      { f: 's', t: 'c', label: '+OK listo', text: 'Las respuestas empiezan con +OK o -ERR.', pkt: () => T('down', '198.51.100.25', 50800, 110, { flags: 'PSH,ACK', seq: 1, ack: 1 }, txt('POP3', crlf('+OK POP3 server ready', ''), { firstName: 'Respuesta' })) },
      { f: 'c', t: 's', label: 'USER / PASS', text: 'Usuario y contraseña en claro (en el puerto 110). Por eso se usa POP3S en el 995.', pkt: () => T('up', '198.51.100.25', 50800, 110, { flags: 'PSH,ACK', seq: 1, ack: 24 }, txt('POP3', crlf('USER compras@empresa.example', 'PASS ********', ''), { firstName: 'Comando', noHeaders: true })) },
      { f: 'c', t: 's', label: 'STAT', text: 'Cuántos mensajes hay y cuánto pesan.', pkt: () => T('up', '198.51.100.25', 50800, 110, { flags: 'PSH,ACK', seq: 50, ack: 60 }, txt('POP3', crlf('STAT', ''), { firstName: 'Comando' })) },
      { f: 's', t: 'c', label: '+OK 3 mensajes', text: '3 mensajes, 48211 bytes en total.', pkt: () => T('down', '198.51.100.25', 50800, 110, { flags: 'PSH,ACK', seq: 60, ack: 56 }, txt('POP3', crlf('+OK 3 48211', ''), { firstName: 'Respuesta' })) },
      { f: 'c', t: 's', label: 'RETR 1 / DELE 1', text: 'Baja el mensaje 1 y lo marca para borrar (se borra al hacer QUIT).', pkt: () => T('up', '198.51.100.25', 50800, 110, { flags: 'PSH,ACK', seq: 56, ack: 74 }, txt('POP3', crlf('RETR 1', 'DELE 1', 'QUIT', ''), { firstName: 'Comando', noHeaders: true })) },
    ],
    tips: ['Para varios dispositivos (PC + celular) usá IMAP: POP3 no sincroniza carpetas ni leídos.', 'Revisá en Outlook "Dejar una copia en el servidor" si alguien "pierde" correos.'],
  },
  {
    id: 'imap', cat: 'app', name: 'IMAP', title: 'IMAP: el correo queda en el servidor',
    summary: 'IMAP trabaja sobre el buzón del servidor: carpetas, leídos, borrados y búsquedas se sincronizan entre todos los dispositivos. Cada comando lleva una etiqueta (a1, a2…) para emparejar respuestas, y con IDLE el servidor avisa al instante cuando llega algo.',
    actors: [A('c', 'Outlook / celular', 'pc'), A('s', 'Servidor IMAP', 'server')],
    steps: [
      { f: 's', t: 'c', label: '* OK', text: 'Las líneas con * son datos no etiquetados.', pkt: () => T('down', '198.51.100.25', 50900, 143, { flags: 'PSH,ACK', seq: 1, ack: 1 }, txt('IMAP', crlf('* OK [CAPABILITY IMAP4rev1 STARTTLS IDLE] Dovecot ready.', ''), { firstName: 'Respuesta' })) },
      { f: 'c', t: 's', label: 'a1 LOGIN', text: 'Login (en la vida real, tras STARTTLS o directo en el 993).', pkt: () => T('up', '198.51.100.25', 50900, 143, { flags: 'PSH,ACK', seq: 1, ack: 60 }, txt('IMAP', crlf('a1 LOGIN compras@empresa.example ********', ''), { firstName: 'Comando' })) },
      { f: 'c', t: 's', label: 'a2 SELECT INBOX', text: 'Abre la bandeja de entrada.', pkt: () => T('up', '198.51.100.25', 50900, 143, { flags: 'PSH,ACK', seq: 45, ack: 90 }, txt('IMAP', crlf('a2 SELECT INBOX', ''), { firstName: 'Comando' })) },
      { f: 's', t: 'c', label: '* 214 EXISTS…', text: 'Cuántos mensajes hay, cuántos recientes, y "a2 OK" al final.', pkt: () => T('down', '198.51.100.25', 50900, 143, { flags: 'PSH,ACK', seq: 90, ack: 62 }, txt('IMAP', crlf('* 214 EXISTS', '* 2 RECENT', '* OK [UNSEEN 213] First unseen', 'a2 OK [READ-WRITE] Select completed', ''), { firstName: 'Respuesta', noHeaders: true })) },
      { f: 'c', t: 's', label: 'a3 FETCH 214 (ENVELOPE)', text: 'Pide solo el sobre (asunto, remitente) del último: así el cliente muestra la lista sin bajar adjuntos.', pkt: () => T('up', '198.51.100.25', 50900, 143, { flags: 'PSH,ACK', seq: 62, ack: 200 }, txt('IMAP', crlf('a3 FETCH 214 (FLAGS ENVELOPE)', ''), { firstName: 'Comando' })) },
      { f: 'c', t: 's', label: 'a4 IDLE', text: 'Se queda escuchando. Cuando llegue un mail, el servidor manda "* 215 EXISTS" sin que el cliente pregunte.', pkt: () => T('up', '198.51.100.25', 50900, 143, { flags: 'PSH,ACK', seq: 90, ack: 420 }, txt('IMAP', crlf('a4 IDLE', ''), { firstName: 'Comando' })) },
    ],
    tips: ['Puertos: 143 (STARTTLS) y 993 (TLS directo).', 'Un buzón lleno (cuota) hace que los mails nuevos reboten: limpiá o archivá.'],
  },
  {
    id: 'ftp', cat: 'app', name: 'FTP', title: 'FTP: dos conexiones, control y datos',
    summary: 'FTP usa una conexión de control (puerto 21) para comandos y abre otra aparte para cada transferencia. En modo pasivo (PASV) el servidor dice a qué IP y puerto conectarse para los datos. Todo, incluida la contraseña, viaja en claro.',
    actors: [A('c', 'Cliente FTP', 'pc'), A('s', 'Servidor FTP', 'server')],
    steps: [
      { f: 's', t: 'c', label: '220 bienvenido', text: 'Saludo en la conexión de control.', pkt: () => T('down', W, 51100, 21, { flags: 'PSH,ACK', seq: 1, ack: 1 }, txt('FTP', crlf('220 (vsFTPd 3.0.5)', ''), { firstName: 'Respuesta' })) },
      { f: 'c', t: 's', label: 'USER / PASS', text: 'Credenciales en texto claro: cualquiera con Wireshark en el medio las ve. Usá SFTP (sobre SSH) o FTPS.', pkt: () => T('up', W, 51100, 21, { flags: 'PSH,ACK', seq: 1, ack: 21 }, txt('FTP', crlf('USER web', 'PASS ********', ''), { firstName: 'Comando', noHeaders: true })) },
      { f: 'c', t: 's', label: 'PASV', text: 'Pide modo pasivo: el cliente iniciará la conexión de datos (funciona detrás de NAT).', pkt: () => T('up', W, 51100, 21, { flags: 'PSH,ACK', seq: 25, ack: 60 }, txt('FTP', crlf('PASV', ''), { firstName: 'Comando' })) },
      { f: 's', t: 'c', label: '227 (93,184,215,14,195,80)', text: 'IP 93.184.215.14 y puerto 195×256 + 80 = 50000. El firewall del servidor tiene que tener abierto ese rango pasivo.', pkt: () => T('down', W, 51100, 21, { flags: 'PSH,ACK', seq: 60, ack: 31 }, txt('FTP', crlf('227 Entering Passive Mode (93,184,215,14,195,80).', ''), { firstName: 'Respuesta' })) },
      { f: 'c', t: 's', label: 'RETR backup.zip (control)', text: 'Pide el archivo por la conexión de control…', pkt: () => T('up', W, 51100, 21, { flags: 'PSH,ACK', seq: 31, ack: 110 }, txt('FTP', crlf('RETR backup.zip', ''), { firstName: 'Comando' })) },
      { f: 's', t: 'c', label: 'Datos por :50000', text: '…y los bytes llegan por la conexión de datos al puerto 50000. Al terminar: "226 Transfer complete" en la de control.', pkt: () => T('down', W, 51101, 50000, { flags: 'PSH,ACK', seq: 1, ack: 1 }, opaque('Contenido del archivo', 'ftpdata', 300, 'Datos crudos del archivo (sin cifrar).', 'c5')) },
    ],
    tips: ['"Se conecta pero no lista archivos" = la conexión de datos está bloqueada (rango pasivo cerrado o NAT).', 'En MikroTik, el helper /ip firewall service-port ftp abre dinámicamente esos puertos.'],
  },
  {
    id: 'smb', cat: 'app', name: 'SMB', title: 'SMB: carpetas compartidas de Windows',
    summary: 'SMB (puerto 445) es lo que usás al abrir \\\\servidor\\compartida. Negocia la versión (SMB 3.1.1 hoy), autentica con NTLM o Kerberos, se conecta al recurso (tree connect) y después abre, lee y escribe archivos. Los campos van en little-endian.',
    actors: [A('c', 'PC Windows', 'pc'), A('s', 'Servidor de archivos', 'server')],
    steps: [
      { f: 'c', t: 's', label: 'NEGOTIATE', text: 'El cliente ofrece dialectos: 2.0.2, 2.1, 3.0, 3.0.2, 3.1.1. SMB1 debería estar desactivado (WannaCry lo explotaba).', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: H.srv.ip }), tcp({ sp: 51200, dp: 445, flags: 'PSH,ACK', seq: 1, ack: 1 }), smb2(0, { msgId: 0 }, [LE.u16('StructureSize', 36), LE.u16('Cantidad de dialectos', 5), LE.u16('SecurityMode', 1, { d: '1 (firma habilitada)' }), LE.u16('Reservado', 0), LE.u32('Capacidades', 0x7f), F.bytes('Client GUID', rnd('guid', 16)), LE.u64('Contexto', 0), LE.u16('Dialecto', 0x0202, { d: 'SMB 2.0.2' }), LE.u16('Dialecto', 0x0210, { d: 'SMB 2.1' }), LE.u16('Dialecto', 0x0300, { d: 'SMB 3.0' }), LE.u16('Dialecto', 0x0302, { d: 'SMB 3.0.2' }), LE.u16('Dialecto', 0x0311, { d: 'SMB 3.1.1' })], 'Negotiate')) },
      { f: 's', t: 'c', label: 'NEGOTIATE resp: 3.1.1', text: 'El servidor elige el más alto que ambos soportan.', pkt: () => packet(lan('down'), ip4({ src: H.srv.ip, dst: H.pc.ip }), tcp({ sp: 445, dp: 51200, flags: 'PSH,ACK', seq: 1, ack: 180 }), smb2(0, { req: false, msgId: 0 }, [LE.u16('StructureSize', 65), LE.u16('SecurityMode', 3, { d: '3 (firma requerida)' }), LE.u16('Dialecto elegido', 0x0311, { d: 'SMB 3.1.1' })], 'Negotiate')) },
      { f: 'c', t: 's', label: 'SESSION_SETUP (Kerberos)', text: 'Autenticación: en dominio, un ticket Kerberos; fuera de dominio, NTLM. Si la hora de la PC está muy corrida, Kerberos falla.', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: H.srv.ip }), tcp({ sp: 51200, dp: 445, flags: 'PSH,ACK', seq: 180, ack: 140 }), smb2(1, { msgId: 1 }, [LE.u16('StructureSize', 25), F.u8('Flags', 0), F.u8('SecurityMode', 1), LE.u32('Capacidades', 1), LE.u32('Canal', 0), LE.u16('Offset del blob', 88), LE.u16('Largo del blob', 64), LE.u64('Sesión previa', 0), F.bytes('Blob de seguridad (SPNEGO)', rnd('spnego', 64), { d: 'ticket Kerberos (AP-REQ)' })], 'Session Setup')) },
      { f: 'c', t: 's', label: 'TREE_CONNECT \\\\srv\\compartida', text: 'Se conecta al recurso. Acá se aplican los permisos del recurso compartido (después están los NTFS de cada carpeta).', pkt: () => { const path = utf16('\\\\SRV-ARCHIVOS\\Compartida'); return packet(lan('up'), ip4({ src: H.pc.ip, dst: H.srv.ip }), tcp({ sp: 51200, dp: 445, flags: 'PSH,ACK', seq: 340, ack: 300 }), smb2(3, { msgId: 2, session: 0x40000000001dn }, [LE.u16('StructureSize', 9), LE.u16('Flags', 0), LE.u16('Offset de ruta', 72), LE.u16('Largo de ruta', path.length), F.bytes('Ruta (UTF-16LE)', path, { d: '\\\\SRV-ARCHIVOS\\Compartida' })], 'Tree Connect')); } },
      { f: 'c', t: 's', label: 'CREATE "Planillas\\stock.xlsx"', text: 'Abrir un archivo es un CREATE con la disposición "abrir si existe". Si otro usuario lo tiene abierto, verás bloqueos (por eso Excel dice "en uso por…").', pkt: () => { const fn = utf16('Planillas\\stock.xlsx'); return packet(lan('up'), ip4({ src: H.pc.ip, dst: H.srv.ip }), tcp({ sp: 51200, dp: 445, flags: 'PSH,ACK', seq: 470, ack: 380 }), smb2(5, { msgId: 3, tree: 5, session: 0x40000000001dn }, [LE.u16('StructureSize', 57), F.u8('Oplock', 9, { d: 'lease' }), LE.u32('Acceso deseado', 0x0012019f, { d: 'lectura + escritura' }), LE.u32('Disposición', 1, { d: '1 (abrir si existe)' }), LE.u16('Largo del nombre', fn.length), F.bytes('Nombre (UTF-16LE)', fn, { d: 'Planillas\\stock.xlsx' })], 'Create')); } },
    ],
    tips: ['Nunca expongas el 445 a internet. Entre VLANs, solo desde las que realmente necesitan el servidor.', 'net use, Get-SmbConnection (PowerShell) muestran dialecto y estado de las conexiones.'],
  },
  {
    id: 'ssh', cat: 'app', name: 'SSH', title: 'SSH: consola remota cifrada',
    summary: 'SSH arranca con un intercambio de versiones en texto y enseguida pasa a paquetes binarios: negocia algoritmos (KEXINIT), hace un Diffie-Hellman con curvas elípticas, el servidor prueba su identidad con su clave de host, y recién entonces el usuario se autentica con contraseña o clave.',
    actors: [A('c', 'PuTTY / ssh', 'pc'), A('s', 'Servidor Linux :22', 'server')],
    steps: [
      { f: 's', t: 'c', label: 'SSH-2.0-OpenSSH_9.6', text: 'Lo primero es la versión, en texto. Un escáner de puertos ya sabe qué SSH corrés.', pkt: () => T('down', H.srv.ip, 51300, 22, { flags: 'PSH,ACK', seq: 1, ack: 1 }, txt('SSH', 'SSH-2.0-OpenSSH_9.6p1 Ubuntu-3ubuntu13\r\n', { firstName: 'Versión' })) },
      { f: 'c', t: 's', label: 'Versión del cliente', text: 'El cliente responde la suya.', pkt: () => T('up', H.srv.ip, 51300, 22, { flags: 'PSH,ACK', seq: 1, ack: 42 }, txt('SSH', 'SSH-2.0-PuTTY_Release_0.81\r\n', { firstName: 'Versión' })) },
      { f: 'c', t: 's', label: 'KEXINIT', text: 'Lista de algoritmos que acepta, en orden de preferencia. Se elige el primero de la lista del cliente que el servidor también tenga.', pkt: () => T('up', H.srv.ip, 51300, 22, { flags: 'PSH,ACK', seq: 29, ack: 42 }, sshPkt(20, [F.bytes('Cookie', rnd('cookie', 16)), ...nl('kex_algorithms', 'curve25519-sha256,ecdh-sha2-nistp256'), ...nl('host_key_algorithms', 'ssh-ed25519,rsa-sha2-512'), ...nl('cifrado c→s', 'chacha20-poly1305@openssh.com,aes256-gcm@openssh.com'), ...nl('cifrado s→c', 'chacha20-poly1305@openssh.com,aes256-gcm@openssh.com'), ...nl('mac c→s', 'hmac-sha2-256'), ...nl('mac s→c', 'hmac-sha2-256'), ...nl('compresión c→s', 'none'), ...nl('compresión s→c', 'none'), F.u32('idiomas c→s', 0), F.u32('idiomas s→c', 0), F.u8('first_kex_follows', 0), F.u32('Reservado', 0)], 'KEXINIT')) },
      { f: 'c', t: 's', label: 'KEX_ECDH_INIT', text: 'Clave pública efímera del cliente (curve25519).', pkt: () => T('up', H.srv.ip, 51300, 22, { flags: 'PSH,ACK', seq: 400, ack: 900 }, sshPkt(30, [F.u32('Largo', 32), F.bytes('Q_C (clave efímera)', rnd('qc', 32))], 'KEX_ECDH_INIT')) },
      { f: 's', t: 'c', label: 'KEX_ECDH_REPLY (+ clave de host)', text: 'El servidor manda su clave efímera y firma todo con su clave de host. La primera vez el cliente pregunta "¿confiás en esta huella?"; si cambia después, alerta de posible ataque.', pkt: () => T('down', H.srv.ip, 51300, 22, { flags: 'PSH,ACK', seq: 900, ack: 448 }, sshPkt(31, [F.u32('Largo de clave de host', 51), F.bytes('Clave de host (ed25519)', rnd('hostkey', 51)), F.u32('Largo', 32), F.bytes('Q_S (clave efímera)', rnd('qs', 32)), F.u32('Largo de firma', 83), F.bytes('Firma', rnd('sig', 83))], 'KEX_ECDH_REPLY')) },
      { f: 'c', t: 's', label: 'NEWKEYS', text: 'Desde el próximo paquete, todo cifrado.', pkt: () => T('up', H.srv.ip, 51300, 22, { flags: 'PSH,ACK', seq: 448, ack: 1100 }, sshPkt(21, [], 'NEWKEYS')) },
      { f: 'c', t: 's', label: 'Autenticación (cifrada)', text: 'Recién acá el usuario pone clave o usa su llave pública. Recomendado: llaves + PasswordAuthentication no + fail2ban.', pkt: () => T('up', H.srv.ip, 51300, 22, { flags: 'PSH,ACK', seq: 464, ack: 1116 }, opaque('Paquete SSH cifrado', 'sshauth', 96, 'SSH_MSG_USERAUTH_REQUEST (cifrado)', 'c6')) },
    ],
    tips: ['ssh -L 8080:interno:80 usuario@servidor = túnel local; ssh -D 1080 = proxy SOCKS5 (ver lección SOCKS5).', 'En MikroTik y Cisco, SSH en vez de Telnet siempre que el sistema lo permita.'],
  },
  {
    id: 'modbus', cat: 'app', name: 'Modbus', title: 'Modbus/TCP: hablar con equipos industriales',
    summary: 'Modbus es el protocolo clásico de PLCs, variadores y equipos de laboratorio. Un maestro pide leer o escribir "registros" de un esclavo. Sobre TCP 502 agrega un encabezado MBAP de 7 bytes. No tiene autenticación ni cifrado: cualquiera que llegue al puerto puede leer y escribir.',
    actors: [A('m', 'SCADA (maestro)', 'pc'), A('plc', 'PLC / equipo (esclavo)', 'server')],
    steps: [
      { f: 'm', t: 'plc', label: 'Leer 10 registros (FC 3)', text: 'Función 3: leer holding registers desde la dirección 0, cantidad 10.', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: '192.168.60.10' }), tcp({ sp: 51400, dp: 502, flags: 'PSH,ACK', seq: 1, ack: 1 }), modbus(1, 6, 1, [F.u8('Código de función', 3, { d: '3 (Read Holding Registers)' }), F.u16('Dirección inicial', 0), F.u16('Cantidad', 10)], 'Request')) },
      { f: 'plc', t: 'm', label: 'Respuesta: 20 bytes', text: 'Cada registro son 16 bits. Ej: registro 0 = 0x00fa = 250 → 25,0 °C si el fabricante usa décimas.', pkt: () => packet(lan('down'), ip4({ src: '192.168.60.10', dst: H.pc.ip }), tcp({ sp: 502, dp: 51400, flags: 'PSH,ACK', seq: 1, ack: 13 }), modbus(1, 23, 1, [F.u8('Código de función', 3), F.u8('Cantidad de bytes', 20), F.u16('Registro 0', 250, { d: '250 (25,0 °C)' }), F.u16('Registro 1', 455, { d: '455 (45,5 %HR)' }), F.bytes('Registros 2–9', new Uint8Array([0, 1, 0, 0, 0x03, 0xe8, 0, 0, 0, 0, 0, 0, 0, 7, 0, 0]))], 'Response')) },
      { f: 'm', t: 'plc', label: 'Escribir registro (FC 6)', text: 'Función 6: escribir un registro. Setpoint = 220 (22,0 °C). Sin autenticación: por eso estos equipos van en una VLAN aislada.', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: '192.168.60.10' }), tcp({ sp: 51400, dp: 502, flags: 'PSH,ACK', seq: 13, ack: 30 }), modbus(2, 6, 1, [F.u8('Código de función', 6, { d: '6 (Write Single Register)' }), F.u16('Dirección', 100), F.u16('Valor', 220)], 'Request')) },
      { f: 'plc', t: 'm', label: 'Excepción (0x86)', text: 'Si la dirección no existe, responde la función + 0x80 y un código: 2 = dirección ilegal.', pkt: () => packet(lan('down'), ip4({ src: '192.168.60.10', dst: H.pc.ip }), tcp({ sp: 502, dp: 51400, flags: 'PSH,ACK', seq: 30, ack: 25 }), modbus(2, 3, 1, [F.u8('Código de función', 0x86, { k: 'hex', d: '0x86 (excepción de la función 6)' }), F.u8('Código de excepción', 2, { d: '2 (dirección ilegal)' })], 'Exception')) },
    ],
    tips: ['Los manuales de cada equipo traen el "mapa de registros". Ojo con el offset: algunos cuentan desde 1 (40001) y otros desde 0.', 'Herramientas: ModbusPoll, mbpoll (Linux) o un nodo Modbus en n8n/Node-RED.'],
  },
];

export const tunnelLessons = [
  {
    id: 'proxy', cat: 'tuneles', name: 'Proxy HTTP', title: 'Proxy explícito: GET absoluto y CONNECT',
    summary: 'Con un proxy configurado en el navegador, la PC no se conecta al sitio: se conecta al proxy y le pide la URL completa. Para HTTPS usa CONNECT: el proxy abre un túnel TCP y queda pasando bytes cifrados sin poder leerlos (salvo que haga inspección TLS).',
    actors: [A('c', 'PC', 'pc'), A('p', 'Proxy :3128', 'server'), A('s', 'Sitio web', 'server')],
    steps: [
      { f: 'c', t: 'p', label: 'GET http://example.com/', text: 'En la línea de pedido va la URL absoluta: así el proxy sabe a dónde ir. Puede cachear y filtrar por URL.', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: PROXY }), tcp({ sp: 51500, dp: 3128, flags: 'PSH,ACK', seq: 1, ack: 1 }), http(crlf('GET http://example.com/ HTTP/1.1', 'Host: example.com', 'Proxy-Authorization: Basic dnBlcmFsdGE6KioqKg==', '', ''))) },
      { f: 'p', t: 's', label: 'El proxy pide (desde su IP)', text: 'El sitio ve la IP del proxy, no la de la PC (salvo que agregue X-Forwarded-For).', pkt: () => packet(eth({ src: H.srv.mac, dst: H.gw.mac }), ip4({ src: PROXY, dst: W }), tcp({ sp: 40500, dp: 80, flags: 'PSH,ACK', seq: 1, ack: 1 }), http(crlf('GET / HTTP/1.1', 'Host: example.com', 'Via: 1.1 squid', 'X-Forwarded-For: 192.168.1.10', '', ''))) },
      { f: 'c', t: 'p', label: 'CONNECT example.com:443', text: 'Para HTTPS: "abrime un túnel a ese destino". El proxy ve el dominio y puerto, no el contenido.', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: PROXY }), tcp({ sp: 51510, dp: 3128, flags: 'PSH,ACK', seq: 1, ack: 1 }), http(crlf('CONNECT example.com:443 HTTP/1.1', 'Host: example.com:443', '', ''))) },
      { f: 'p', t: 'c', label: '200 Connection established', text: 'Túnel listo. A partir de acá la PC manda su ClientHello por esa misma conexión y el proxy solo copia bytes.', pkt: () => packet(lan('down'), ip4({ src: PROXY, dst: H.pc.ip }), tcp({ sp: 3128, dp: 51510, flags: 'PSH,ACK', seq: 1, ack: 50 }), http(crlf('HTTP/1.1 200 Connection established', '', ''))) },
      { f: 'c', t: 's', label: 'TLS por el túnel', text: 'El handshake TLS es de punta a punta entre la PC y el sitio.', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: PROXY }), tcp({ sp: 51510, dp: 3128, flags: 'PSH,ACK', seq: 50, ack: 40 }), clientHello('example.com', 'proxy')) },
    ],
    tips: ['Proxy transparente: el router redirige el puerto 80 sin configurar nada en la PC (no sirve para HTTPS sin inspección).', 'PAC/WPAD distribuyen la configuración de proxy automáticamente.'],
  },
  {
    id: 'socks5', cat: 'tuneles', name: 'SOCKS5', title: 'SOCKS5: un proxy para cualquier conexión TCP',
    summary: 'SOCKS5 trabaja más abajo que un proxy HTTP: le pide al proxy que se conecte a un host:puerto cualquiera y después reenvía bytes sin interpretarlos. Es lo que arma ssh -D: un túnel SOCKS por dentro de SSH.',
    actors: [A('c', 'Aplicación', 'pc'), A('p', 'Proxy SOCKS :1080', 'server'), A('s', 'Destino', 'server')],
    steps: [
      { f: 'c', t: 'p', label: 'Saludo: métodos', text: 'Versión 5 y métodos que soporta: 0x00 (sin auth) y 0x02 (usuario/clave).', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: PROXY }), tcp({ sp: 51600, dp: 1080, flags: 'PSH,ACK', seq: 1, ack: 1 }), layer('SOCKS5 Saludo', [F.u8('Versión', 5), F.u8('Cantidad de métodos', 2), F.u8('Método', 0, { d: '0x00 (sin autenticación)' }), F.u8('Método', 2, { d: '0x02 (usuario/contraseña)' })], { color: 'c5' })) },
      { f: 'p', t: 'c', label: 'Elijo usuario/clave', text: 'El proxy exige autenticación.', pkt: () => packet(lan('down'), ip4({ src: PROXY, dst: H.pc.ip }), tcp({ sp: 1080, dp: 51600, flags: 'PSH,ACK', seq: 1, ack: 5 }), layer('SOCKS5 Método elegido', [F.u8('Versión', 5), F.u8('Método', 2, { d: '0x02 (usuario/contraseña)' })], { color: 'c5' })) },
      { f: 'c', t: 'p', label: 'Usuario / clave', text: 'Subnegociación RFC 1929 (en claro: por eso SOCKS suele ir dentro de SSH).', pkt: () => { const u = te.encode('vperalta'), p = te.encode('****'); return packet(lan('up'), ip4({ src: H.pc.ip, dst: PROXY }), tcp({ sp: 51600, dp: 1080, flags: 'PSH,ACK', seq: 5, ack: 3 }), layer('SOCKS5 Auth', [F.u8('Versión de subnegociación', 1), F.u8('Largo usuario', u.length), F.bytes('Usuario', u, { d: 'vperalta' }), F.u8('Largo clave', p.length), F.bytes('Clave', p, { d: '****' })], { color: 'c5' })); } },
      { f: 'c', t: 'p', label: 'CONNECT example.com:443', text: 'Comando 1 (CONNECT) con tipo de dirección 3 (nombre de dominio): el DNS lo resuelve el proxy, no la PC.', pkt: () => { const d = te.encode('example.com'); return packet(lan('up'), ip4({ src: H.pc.ip, dst: PROXY }), tcp({ sp: 51600, dp: 1080, flags: 'PSH,ACK', seq: 20, ack: 5 }), layer('SOCKS5 Request', [F.u8('Versión', 5), F.u8('Comando', 1, { d: '1 (CONNECT)' }), F.u8('Reservado', 0), F.u8('Tipo de dirección', 3, { d: '3 (dominio)' }), F.u8('Largo', d.length), F.bytes('Dominio', d, { d: 'example.com' }), F.u16('Puerto', 443)], { color: 'c5' })); } },
      { f: 'p', t: 'c', label: 'Éxito (0x00)', text: 'El proxy se conectó; responde la IP:puerto que usó de su lado.', pkt: () => packet(lan('down'), ip4({ src: PROXY, dst: H.pc.ip }), tcp({ sp: 1080, dp: 51600, flags: 'PSH,ACK', seq: 5, ack: 38 }), layer('SOCKS5 Reply', [F.u8('Versión', 5), F.u8('Respuesta', 0, { d: '0x00 (éxito)' }), F.u8('Reservado', 0), F.u8('Tipo de dirección', 1, { d: '1 (IPv4)' }), F.ip4('Dirección ligada', PROXY), F.u16('Puerto ligado', 40600)], { color: 'c5' })) },
      { f: 'c', t: 's', label: 'Datos por el túnel', text: 'De acá en más el proxy copia bytes en ambos sentidos (en este caso, un TLS ClientHello).', pkt: () => packet(lan('up'), ip4({ src: H.pc.ip, dst: PROXY }), tcp({ sp: 51600, dp: 1080, flags: 'PSH,ACK', seq: 38, ack: 15 }), clientHello('example.com', 'socks')) },
    ],
    tips: ['ssh -D 1080 usuario@servidor + configurar el navegador con SOCKS 127.0.0.1:1080 = navegar "desde" el servidor.'],
  },
  {
    id: 'wireguard', cat: 'tuneles', name: 'WireGuard', title: 'WireGuard: VPN simple y rápida',
    summary: 'WireGuard arma un túnel cifrado sobre UDP con un handshake de solo dos mensajes. Cada punta se identifica con su clave pública. No responde a nadie que no tenga una clave válida, así que el puerto parece cerrado para un escáner. Muy usado para unir una sucursal con la central.',
    actors: [A('a', 'Router sucursal', 'router'), A('b', 'Router central', 'router')],
    steps: [
      { f: 'a', t: 'b', label: 'Handshake Initiation (148 B)', text: 'Clave efímera en claro + clave estática y timestamp cifrados. mac1 prueba que el emisor conoce la clave pública del receptor (sin eso, se ignora en silencio).', pkt: () => packet(eth({ src: H.gw.mac, dst: '00:1a:2b:3c:4d:5e' }), ip4({ src: '203.0.113.33', dst: '198.51.100.2' }), udp({ sp: 51820, dp: 51820 }), layer('WireGuard Handshake Initiation', [F.u8('Tipo', 1, { d: '1 (Initiation)' }), F.bytes('Reservado', new Uint8Array(3)), LE.u32('Índice del emisor', 0x8a3f12c1), F.bytes('Clave efímera', rnd('wge', 32)), F.bytes('Clave estática (cifrada)', rnd('wgs', 48)), F.bytes('Timestamp (cifrado)', rnd('wgt', 28), { info: 'TAI64N: evita que alguien repita el mensaje viejo.' }), F.bytes('mac1', rnd('m1', 16)), F.bytes('mac2', new Uint8Array(16), { d: '(ceros: solo se usa bajo ataque, como cookie)' })], { color: 'c6' })) },
      { f: 'b', t: 'a', label: 'Handshake Response (92 B)', text: 'La central responde con su efímera. Con eso ambos derivan las claves de transporte. Las claves se renuevan cada 2 minutos.', pkt: () => packet(eth({ src: '00:1a:2b:3c:4d:5e', dst: H.gw.mac }), ip4({ src: '198.51.100.2', dst: '203.0.113.33' }), udp({ sp: 51820, dp: 51820 }), layer('WireGuard Handshake Response', [F.u8('Tipo', 2, { d: '2 (Response)' }), F.bytes('Reservado', new Uint8Array(3)), LE.u32('Índice del emisor', 0x1b77e0a2), LE.u32('Índice del receptor', 0x8a3f12c1), F.bytes('Clave efímera', rnd('wge2', 32)), F.bytes('Vacío (cifrado)', rnd('wgn', 16), { d: 'solo el tag de autenticación' }), F.bytes('mac1', rnd('m12', 16)), F.bytes('mac2', new Uint8Array(16))], { color: 'c6' })) },
      { f: 'a', t: 'b', label: 'Datos: ping a la LAN central', text: 'Adentro va el paquete IP completo (ej. 192.168.2.10 → 192.168.50.20). El MTU del túnel suele ser 1420 por el overhead.', pkt: () => packet(eth({ src: H.gw.mac, dst: '00:1a:2b:3c:4d:5e' }), ip4({ src: '203.0.113.33', dst: '198.51.100.2' }), udp({ sp: 51820, dp: 51820 }), layer('WireGuard Transport Data', [F.u8('Tipo', 4, { d: '4 (Datos)' }), F.bytes('Reservado', new Uint8Array(3)), LE.u32('Índice del receptor', 0x1b77e0a2), LE.u64('Contador', 0, { info: 'Nonce: nunca se repite. Protege contra repeticiones.' }), F.bytes('Paquete cifrado + tag', rnd('wgd', 100), { d: 'IP 192.168.2.10 → 192.168.50.20 ICMP (84 B) + tag de 16 B' })], { color: 'c6' })) },
      { f: 'a', t: 'b', label: 'Keepalive', text: 'Con persistent-keepalive (ej. 25 s) manda un paquete vacío para que el NAT del medio no olvide el túnel.', pkt: () => packet(eth({ src: H.gw.mac, dst: '00:1a:2b:3c:4d:5e' }), ip4({ src: '203.0.113.33', dst: '198.51.100.2' }), udp({ sp: 51820, dp: 51820 }), layer('WireGuard Keepalive', [F.u8('Tipo', 4), F.bytes('Reservado', new Uint8Array(3)), LE.u32('Índice del receptor', 0x1b77e0a2), LE.u64('Contador', 57), F.bytes('Tag (sin datos)', rnd('wgk', 16))], { color: 'c6' })) },
    ],
    tips: ['"allowed-address" en MikroTik cumple dos funciones: qué IPs acepta del peer y qué se rutea hacia él.', 'Si el handshake no aparece nunca: puerto UDP cerrado en el firewall input o claves públicas cruzadas.'],
  },
  {
    id: 'ipsec', cat: 'tuneles', name: 'IPsec', title: 'IPsec: IKEv2 negocia, ESP cifra',
    summary: 'IPsec separa la negociación (IKEv2, UDP 500/4500) del transporte de datos (ESP, protocolo IP 50). IKE autentica a las puntas (clave compartida o certificados) y acuerda claves; ESP cifra cada paquete. Si hay NAT en el medio, todo pasa a UDP 4500 (NAT-T).',
    actors: [A('a', 'Router sucursal', 'router'), A('b', 'Firewall central', 'router')],
    steps: [
      { f: 'a', t: 'b', label: 'IKE_SA_INIT (UDP 500)', text: 'Propone algoritmos (SA), manda su parte de Diffie-Hellman (KE) y un nonce. Todavía nada cifrado ni autenticado.', pkt: () => packet(eth({ src: H.gw.mac, dst: '00:1a:2b:3c:4d:5e' }), ip4({ src: '203.0.113.33', dst: '198.51.100.2' }), udp({ sp: 500, dp: 500 }), ikeHdr(34, 0x08, 0, 33, [...ikeP(34, 'SA', [F.bytes('Propuesta', rnd('sa', 40), { d: 'AES-256-GCM, PRF-SHA256, grupo 19 (ECP-256)' })]), ...ikeP(40, 'KE', [F.u16('Grupo DH', 19), F.u16('Reservado', 0), F.bytes('Clave pública DH', rnd('ke', 64))]), ...ikeP(0, 'Nonce', [F.bytes('Nonce', rnd('ni', 32))])], 'IKE_SA_INIT')) },
      { f: 'b', t: 'a', label: 'IKE_SA_INIT respuesta', text: 'Elige la propuesta y manda su KE y nonce. Ambos derivan claves; detectan si hay NAT con los payloads NAT_DETECTION.', pkt: () => packet(eth({ src: '00:1a:2b:3c:4d:5e', dst: H.gw.mac }), ip4({ src: '198.51.100.2', dst: '203.0.113.33' }), udp({ sp: 500, dp: 500 }), ikeHdr(34, 0x20, 0, 33, [...ikeP(34, 'SA', [F.bytes('Propuesta elegida', rnd('sa2', 36))]), ...ikeP(40, 'KE', [F.u16('Grupo DH', 19), F.u16('Reservado', 0), F.bytes('Clave pública DH', rnd('ke2', 64))]), ...ikeP(0, 'Nonce', [F.bytes('Nonce', rnd('nr', 32))])], 'IKE_SA_INIT (respuesta)')) },
      { f: 'a', t: 'b', label: 'IKE_AUTH (cifrado, UDP 4500)', text: 'Identidades, autenticación (PSK o certificado) y los "traffic selectors": qué redes van por el túnel (ej. 192.168.2.0/24 ↔ 192.168.50.0/24). Si no coinciden de ambos lados, "no proposal chosen".', pkt: () => packet(eth({ src: H.gw.mac, dst: '00:1a:2b:3c:4d:5e' }), ip4({ src: '203.0.113.33', dst: '198.51.100.2' }), udp({ sp: 4500, dp: 4500 }), layer('Marcador no-ESP', [F.u32('Ceros', 0, { info: 'En el puerto 4500, 4 bytes en cero distinguen IKE de ESP.' })], { color: 'c6' }), ikeHdr(35, 0x08, 1, 46, [...ikeP(35, 'Encrypted (SK)', [F.bytes('IV', rnd('iv', 8)), F.bytes('Payloads cifrados', rnd('sk', 220), { d: 'IDi, AUTH, SA hija, TSi, TSr' }), F.bytes('ICV', rnd('icv', 16))])], 'IKE_AUTH')) },
      { f: 'a', t: 'b', label: 'ESP (datos)', text: 'Cada paquete de la LAN viaja cifrado con el SPI de la SA hija y un número de secuencia (anti-repetición). Por NAT-T va dentro de UDP 4500.', pkt: () => packet(eth({ src: H.gw.mac, dst: '00:1a:2b:3c:4d:5e' }), ip4({ src: '203.0.113.33', dst: '198.51.100.2' }), udp({ sp: 4500, dp: 4500 }), layer('ESP', [F.u32('SPI', 0xc1a2b3d4, { k: 'hex', info: 'Identifica la asociación de seguridad (cada sentido tiene la suya).' }), F.u32('Número de secuencia', 1), F.bytes('IV', rnd('espiv', 8)), F.bytes('Paquete original cifrado', rnd('esp', 96), { d: 'IP 192.168.2.10 → 192.168.50.20 (cifrado)' }), F.bytes('ICV', rnd('espicv', 16))], { color: 'c6' })) },
    ],
    tips: ['IPsec es el estándar para interoperar entre marcas (MikroTik ↔ Fortinet ↔ Cisco). Entre dos MikroTik, WireGuard es más simple.', 'Abrí UDP 500, UDP 4500 y protocolo 50 en el input del firewall.'],
  },
];
