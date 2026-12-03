// Explicaciones para principiantes: qué es cada protocolo, un ejemplo cotidiano y los pasos agrupados en subsecciones.
// Cada fase: t (título), ej (explicación con analogía), s (una línea simple por paso, en orden).
const handshake = (dest = 'el servidor') => ({ t: 'Se saludan (conexión TCP)', ej: `Antes de hablar, la compu y ${dest} se aseguran de que el otro está y escucha. Es como llamar por teléfono: "¿Hola?" — "¡Hola, te escucho!" — "Perfecto, arranco".`, s: ['Tu compu toca la puerta: "¿estás?"', `${cap(dest)} contesta: "sí, acá estoy, te escucho"`, 'Tu compu confirma: "listo, empecemos". Ya hay conexión.'] });
function cap(s) { return s[0].toUpperCase() + s.slice(1); }

export const GUIDE = {
  http: {
    que: 'HTTP es el idioma con el que tu navegador le pide páginas a un sitio web y el sitio se las devuelve.',
    ej: 'Es como pedir en un restaurante: le decís al mozo "traeme la milanesa" (el pedido) y él vuelve con el plato o con un "no nos queda" (la respuesta). Cada imagen, cada letra de la página, es un pedido así.',
    phases: [handshake(), { t: 'Pedís la página', ej: 'Con la conexión hecha, el navegador hace el pedido escrito en texto común: qué página quiere y de qué sitio.', s: ['El navegador pide: "dame la página principal de example.com"'] }, { t: 'Llega la respuesta', ej: 'El servidor contesta con un número que resume cómo le fue (200 = todo bien, 404 = no existe) y el contenido.', s: ['"200 OK": acá tenés la página', 'El navegador pide también el iconito de la pestaña', '"404": ese iconito no existe. No pasa nada, la página igual se ve.'] }],
  },
  https: {
    que: 'HTTPS es HTTP pero dentro de un sobre cerrado (cifrado). Es el candadito que ves al lado de la dirección del sitio.',
    ej: 'Mandar una postal (HTTP) vs. mandar una carta en sobre cerrado y con sello (HTTPS): el cartero la lleva igual, pero no puede leerla ni cambiarla, y el sello te prueba quién la mandó.',
    phases: [handshake(), { t: 'Se ponen de acuerdo en un "idioma secreto"', ej: 'Antes de mandar nada importante, acuerdan una clave que solo conocen ellos dos. El sitio además muestra su "DNI" (certificado) para probar que es quien dice ser.', s: ['Tu navegador propone cómo cifrar y dice a qué sitio quiere entrar', 'El sitio acepta y muestra su certificado (su DNI firmado por alguien de confianza)'] }, { t: 'Charlan cifrado', ej: 'Desde acá todo va en sobre cerrado: alguien en el medio ve que hay cartas, pero no qué dicen.', s: ['Pedís la página, cifrado', 'Llega la página, cifrada. Solo tu navegador la puede abrir.'] }],
  },
  websocket: {
    que: 'WebSocket deja abierta una línea directa entre la página y el servidor para que los dos se manden mensajes cuando quieran.',
    ej: 'HTTP es como mandar mensajes de a uno y esperar respuesta; WebSocket es como dejar la llamada abierta: el chat de WhatsApp Web o el marcador de un partido en vivo se actualizan solos sin que toques nada.',
    phases: [{ t: 'Piden pasar a "línea abierta"', ej: 'Arranca como un pedido web normal, pero con un "¿pasamos a hablar en vivo?".', s: ['La página pregunta: "¿podemos dejar la línea abierta?"', 'El servidor dice que sí y cambian de modo'] }, { t: 'Charlan en vivo', ej: 'Ahora cualquiera de los dos manda mensajes cortitos cuando quiere, sin volver a pedir permiso.', s: ['La página manda "hola"', 'El servidor manda un aviso sin que nadie se lo pida'] }, { t: '¿Seguís ahí?', ej: 'Cada tanto se hacen un "¿hola?" — "¡acá estoy!" para que la línea no se corte por inactividad.', s: ['El servidor pregunta "¿seguís ahí?"', 'La página contesta "¡acá estoy!"'] }],
  },
  webrtc: {
    que: 'WebRTC permite videollamadas y audio directo entre dos navegadores, sin que el video pase por un servidor en el medio.',
    ej: 'Es como dos amigos que se pasan sus direcciones por un conocido en común (el servidor de señalización) y después se juntan directo en un café, sin el conocido.',
    phases: [{ t: 'Se pasan los datos por un intermediario', ej: 'Cada navegador cuenta qué sabe hacer (cámara, micrófono, formatos) usando un servidor que hace de "celestino".', s: ['A le pasa a B, vía el servidor, cómo puede recibir audio y video'] }, { t: 'Averiguan cómo encontrarse', ej: 'Detrás de un router nadie conoce su propia "dirección de afuera". Le preguntan a un servidor STUN, que es como pedirle a alguien que te diga desde dónde lo estás llamando.', s: ['A pregunta: "¿con qué dirección me ves desde internet?"', 'El servidor le dice su dirección pública', 'Prueban si pueden hablarse directo'] }, { t: 'Hablan directo y cifrado', ej: 'Encontrado el camino, arman un canal cifrado y empieza a fluir la voz y el video entre ellos dos.', s: ['Acuerdan las claves para cifrar', 'Viaja el audio, en paquetitos cada 20 milésimas de segundo'] }],
  },
  sip: {
    que: 'SIP es el protocolo que usan los teléfonos IP para llamar, hacer sonar, atender y cortar. La voz en sí viaja aparte.',
    ej: 'Es la central telefónica de una oficina: SIP es la operadora que conecta las llamadas ("le paso con el interno 202"); la charla en sí va por otro lado.',
    phases: [{ t: 'Marcás el interno', ej: 'Tu teléfono le avisa a la central a quién querés llamar.', s: ['El 201 le dice a la central: "quiero hablar con el 202"', 'La central contesta "estoy en eso"'] }, { t: 'Suena el otro teléfono', ej: 'La central busca el 202 y lo hace sonar; cuando atiende, avisa.', s: ['La central llama al 202', 'Suena: el que llama escucha el "ring"', 'El 202 atiende'] }, { t: 'Hablan y cortan', ej: 'La voz va directo entre los teléfonos en paquetitos chiquitos. Al cortar, se avisa a la central.', s: ['Viaja la voz, paquetito a paquetito', 'El 201 corta'] }],
  },
  rtsp: {
    que: 'RTSP es el "control remoto" para ver una cámara de seguridad: pedir el video, darle play y cortar.',
    ej: 'Como el control de la tele: no es la imagen, son los botones. El grabador (NVR) o el VLC "aprietan play" y la cámara empieza a mandar el video.',
    phases: [{ t: 'Preguntan qué tiene la cámara', ej: 'El grabador pregunta qué sabe hacer la cámara y cómo es su video.', s: ['"¿Qué comandos entendés?"', '"Describime tu video" (con usuario y clave)', 'La cámara cuenta: video H.264'] }, { t: 'Preparan el envío', ej: 'Acuerdan por dónde va a llegar el video y aprietan play.', s: ['"Mandámelo a estos puertos"', '¡Play!'] }, { t: 'Llega el video', ej: 'Cada cuadro de la imagen se parte en muchos paquetitos que llegan sin parar.', s: ['Fluye el video de la cámara'] }],
  },
  rtmp: {
    que: 'RTMP es lo que usa OBS para mandar una transmisión en vivo a YouTube, Twitch u otra plataforma.',
    ej: 'Es como un cronista en la calle que llama a la radio: primero se identifica, dice en qué programa sale al aire (la clave de stream) y después habla sin parar.',
    phases: [{ t: 'Se presentan', ej: 'OBS y el servidor intercambian un saludo fijo para arrancar.', s: ['OBS saluda', 'El servidor responde el saludo'] }, { t: 'Dicen dónde transmitir', ej: 'OBS dice a qué "app" se conecta y entrega la clave de stream, que es como la llave de tu canal.', s: ['"Me conecto a la sala en vivo"', '"Esta es mi clave: transmito en este canal"'] }, { t: 'Sale al aire', ej: 'Desde acá viaja el video y el audio sin parar.', s: ['Va el video en vivo'] }],
  },
  smtp: {
    que: 'SMTP es el protocolo para enviar correos: Outlook se lo entrega a tu servidor y los servidores se lo pasan entre ellos hasta el destino.',
    ej: 'Es ir al correo con una carta: saludás en el mostrador, decís quién la manda y a quién va, entregás la carta y te dan el comprobante.',
    phases: [{ t: 'Saludo en el mostrador', ej: 'El servidor dice que está listo y Outlook se presenta.', s: ['El servidor: "listo, te atiendo"', 'Outlook: "hola, soy la PC de sistemas"', 'El servidor cuenta qué servicios ofrece (incluido cifrar)'] }, { t: 'Datos del envío', ej: 'Como escribir remitente y destinatario en el sobre.', s: ['Remitente y destinatario', 'El servidor: "dale, pasame la carta"'] }, { t: 'Entregás la carta', ej: 'Va el mail completo y el servidor te da el "comprobante" de que lo recibió.', s: ['Va el mail: asunto, texto y un punto final', '"Recibido, lo despacho"'] }],
  },
  pop3: {
    que: 'POP3 es una forma de bajar tus mails del servidor a la compu, y opcionalmente borrarlos del servidor.',
    ej: 'Es ir a la casilla de correo y llevarte las cartas a tu casa: si te las llevás todas, en la casilla no queda nada (y en el celular no las vas a ver).',
    phases: [{ t: 'Te identificás', ej: 'Abrís la casilla con tu usuario y clave.', s: ['El servidor: "listo"', 'Usuario y clave'] }, { t: 'Revisás y te llevás las cartas', ej: 'Preguntás cuántas hay, te las bajás y las marcás para tirar.', s: ['"¿Cuántas cartas tengo?"', '"Tenés 3"', 'Bajás la primera y la marcás para borrar'] }],
  },
  imap: {
    que: 'IMAP deja los mails en el servidor y sincroniza todo: carpetas, leídos y borrados se ven igual en la compu y el celular.',
    ej: 'Es como un archivo compartido en la oficina: no te llevás las carpetas, las mirás ahí y cualquier cambio lo ven todos.',
    phases: [{ t: 'Entrás', ej: 'Te identificás y abrís la bandeja de entrada.', s: ['El servidor saluda', 'Usuario y clave', 'Abrís la bandeja de entrada', 'El servidor: "hay 214 mails, 2 nuevos"'] }, { t: 'Mirás y esperás', ej: 'Pedís solo los encabezados (asunto y remitente) y te quedás "escuchando" para enterarte al instante si llega algo.', s: ['"Mostrame de quién es y el asunto"', '"Avisame si llega algo nuevo"'] }],
  },
  ftp: {
    que: 'FTP sirve para subir y bajar archivos a un servidor. Usa una conexión para las órdenes y otra aparte para los archivos.',
    ej: 'Como pedir una mudanza por teléfono: por la línea das las órdenes ("llevá la caja azul") y el camión va por otro camino con las cosas.',
    phases: [{ t: 'Te identificás', ej: 'Usuario y clave… pero en texto común, cualquiera en el medio puede leerlos.', s: ['El servidor da la bienvenida', 'Usuario y clave (sin cifrar)'] }, { t: 'Acuerdan por dónde va el archivo', ej: 'El servidor dice a qué "puerta" tenés que ir a buscar el archivo.', s: ['"Decime por dónde paso a buscar el archivo"', '"Por la puerta 50000"'] }, { t: 'Viaja el archivo', ej: 'Pedís el archivo por la línea de órdenes y llega por la otra conexión.', s: ['"Quiero backup.zip"', 'Llega el archivo por la otra conexión'] }],
  },
  smb: {
    que: 'SMB es lo que usa Windows para las carpetas compartidas: cuando abrís \\\\servidor\\compartida, por debajo habla SMB.',
    ej: 'Es como pedir una carpeta en el archivo de la empresa: decís qué idioma hablan, mostrás tu credencial, pedís el armario y después la carpeta puntual.',
    phases: [{ t: 'Se ponen de acuerdo en la versión', ej: 'La PC dice qué versiones sabe y el servidor elige la más nueva que tienen en común.', s: ['La PC ofrece las versiones que entiende', 'El servidor elige la 3.1.1'] }, { t: 'Mostrás tu credencial', ej: 'En un dominio, Windows presenta un "pase" (ticket Kerberos) sin que escribas la clave.', s: ['La PC presenta su pase de dominio'] }, { t: 'Abrís la carpeta y el archivo', ej: 'Primero te conectás al recurso compartido y después abrís el archivo.', s: ['Se conecta a \\\\SRV-ARCHIVOS\\Compartida', 'Abre Planillas\\stock.xlsx'] }],
  },
  ssh: {
    que: 'SSH es una consola remota cifrada: te deja manejar un servidor Linux (o un router) a distancia como si estuvieras sentado frente a él.',
    ej: 'Es entrar a una oficina con un pasillo blindado: primero chequean que la oficina sea la de siempre (su "huella"), arman el pasillo seguro y recién ahí mostrás tu llave.',
    phases: [{ t: 'Se presentan', ej: 'Cada uno dice qué programa y versión usa.', s: ['El servidor dice su versión', 'El cliente dice la suya'] }, { t: 'Arman el canal seguro', ej: 'Acuerdan cómo cifrar e intercambian claves de un solo uso. El servidor prueba que es el de siempre: si su huella cambia, PuTTY te avisa.', s: ['Lista de "idiomas" que acepta cada uno', 'El cliente manda su mitad de la clave', 'El servidor manda la suya y firma con su identidad', 'Listo: de acá en más, todo cifrado'] }, { t: 'Entrás', ej: 'Recién ahora va tu usuario y clave (o tu llave), ya protegidos.', s: ['Te identificás, cifrado'] }],
  },
  modbus: {
    que: 'Modbus es el idioma de los equipos industriales y de laboratorio (PLCs, sensores, controladores) para leer y escribir valores.',
    ej: 'Es como preguntarle a un termostato "¿qué temperatura marcás?" y decirle "ponete en 22 grados". Ojo: no pide contraseña, cualquiera que llegue puede hacerlo.',
    phases: [{ t: 'Leés valores', ej: 'El sistema pregunta por varios "casilleros" (registros) del equipo.', s: ['"Pasame los 10 primeros casilleros"', 'El equipo responde: 25,0 °C, 45,5 % de humedad…'] }, { t: 'Cambiás un valor', ej: 'Se escribe un casillero. Si no existe, el equipo responde con un error.', s: ['"Poné el casillero 100 en 22,0 °C"', '"Ese casillero no existe" (error)'] }],
  },
  tcp: {
    que: 'TCP es el que garantiza que lo que mandás llegue completo y en orden. Debajo de la web, el mail y casi todo lo importante.',
    ej: 'Es como mandar un libro por correo en hojas numeradas con acuse de recibo: si falta la hoja 7, el otro te la vuelve a pedir.',
    phases: [handshake(), { t: 'Mandan datos y confirman', ej: 'Cada cosa que se manda se numera, y el otro avisa hasta dónde recibió.', s: ['El cliente manda "hola server"', 'El servidor: "recibí todo hasta acá"'] }, { t: 'Se despiden', ej: 'Cada lado avisa que terminó y el otro lo confirma, como colgar el teléfono de buena manera.', s: ['"Yo terminé"', '"Yo también"', '"Chau, cortamos"'] }],
  },
  udp: {
    que: 'UDP manda mensajes sin conexión ni confirmación: rápido y liviano, pero si algo se pierde nadie avisa.',
    ej: 'TCP es una carta certificada; UDP es tirar un volante por debajo de la puerta: llega rápido, pero no sabés si alguien lo leyó. Sirve para voz, video en vivo, DNS y logs.',
    phases: [{ t: 'Mandar y olvidarse', ej: 'El switch avisa un evento al servidor de logs y sigue con lo suyo.', s: ['El switch avisa "se conectó algo en el puerto 14"'] }, { t: 'Pregunta y respuesta rápida', ej: 'Una consulta DNS: una pregunta, una respuesta, sin saludos previos.', s: ['"¿Qué IP tiene este nombre?"', '"Esta"'] }],
  },
  tls: {
    que: 'TLS es la capa que cifra y autentica una conexión. Es lo que convierte HTTP en HTTPS, y también protege mails, VPN y más.',
    ej: 'Es como dos personas que, antes de contarse un secreto en un bar lleno, se ponen de acuerdo en un código que solo ellas entienden, y una muestra su DNI para que la otra sepa que es ella.',
    phases: [{ t: 'Acuerdan el código secreto', ej: 'El navegador propone cómo cifrar; el servidor elige, muestra su certificado y ya quedan con la misma clave sin haberla mandado nunca.', s: ['El navegador dice a qué sitio va y cómo puede cifrar', 'El servidor elige, muestra su certificado y desde ahí todo va cifrado', 'El navegador revisa el certificado y confirma'] }, { t: 'Hablan en secreto', ej: 'Lo que sigue son datos cifrados: desde afuera solo se ve que hay tráfico.', s: ['Va el pedido, cifrado'] }],
  },
  quic: {
    que: 'QUIC es la versión moderna de TCP + TLS, montada sobre UDP. Es lo que usa HTTP/3 (YouTube, Google y muchos sitios).',
    ej: 'Si TCP + TLS es primero saludarse y después acordar el código secreto, QUIC hace las dos cosas en el mismo saludo. Y si cambiás de Wi-Fi a datos en el celular, la conexión sigue.',
    phases: [{ t: 'Saludo y cifrado en un paso', ej: 'En el primer mensaje ya va la propuesta de cifrado.', s: ['El navegador saluda y propone cifrado, todo junto', 'El servidor acepta y manda su certificado'] }, { t: 'Charla rápida', ej: 'Ya cifrados, piden y reciben la página.', s: ['Pedido de la página', 'Llega la página'] }],
  },
  ipv4: {
    que: 'IPv4 es el sistema de direcciones de internet (tipo 192.168.1.10) y la forma en que un paquete viaja de router en router hasta destino.',
    ej: 'Es como el correo: la dirección del destinatario (IP) nunca cambia, pero en cada sucursal el paquete pasa a otro camión distinto (las MAC cambian en cada salto).',
    phases: [{ t: 'Sale de tu casa', ej: 'Tu compu ve que el destino no es de tu red y le entrega el paquete al router, que es "la salida".', s: ['La compu le da el paquete al router'] }, { t: 'Viaja por internet', ej: 'Cada router mira la dirección, elige el siguiente camino y le baja 1 al "contador de vida" (TTL) para que nada quede dando vueltas para siempre.', s: ['Tu router lo saca a internet con su dirección pública', 'Pasa por muchos routers en el camino'] }, { t: 'Vuelve la respuesta', ej: 'El servidor contesta y el paquete hace el camino inverso hasta tu compu.', s: ['La respuesta llega a tu compu'] }],
  },
  nat: {
    que: 'NAT es lo que permite que todas las compus de tu casa u oficina salgan a internet usando una sola dirección pública.',
    ej: 'Es como la recepción de un edificio: afuera solo conocen la dirección del edificio; el recepcionista anota quién pidió cada cosa y cuando llega la respuesta la sube al departamento correcto.',
    phases: [{ t: 'Salir a internet', ej: 'El router cambia la dirección privada de tu compu por la pública y lo anota en su libreta.', s: ['Tu compu manda el pedido con su dirección privada', 'El router lo saca con la dirección pública del edificio'] }, { t: 'Volver a quien pidió', ej: 'La respuesta llega al edificio y el router, mirando la libreta, se la da a la compu correcta.', s: ['La respuesta llega a la dirección pública', 'El router la entrega a tu compu'] }, { t: 'Publicar un servidor (port-forwarding)', ej: 'Al revés: alguien de afuera toca el timbre del edificio en una puerta puntual, y el router lo manda directo al servidor interno.', s: ['Alguien de internet toca la puerta 8443', 'El router lo deriva al servidor interno'] }],
  },
  ipv6: {
    que: 'IPv6 es la nueva versión de las direcciones de internet: muchísimas más direcciones, y los equipos se configuran solos.',
    ej: 'IPv4 son números de teléfono de 8 cifras que se acabaron; IPv6 son números larguísimos que alcanzan para cada cosa del planeta. Y al llegar al barrio, el equipo se arma solo su dirección con el "código postal" que le da el router.',
    phases: [{ t: 'Pide el código postal', ej: 'El equipo pregunta qué red hay; el router le dice el "prefijo" para armar su dirección.', s: ['"¿Hay algún router por acá?"', 'El router responde con el prefijo de la red'] }, { t: 'Arma su dirección y la usa', ej: 'Antes de usarla, pregunta si alguien ya la tiene. Si nadie responde, es suya.', s: ['"¿Alguien usa esta dirección?"', 'Nadie: la usa para conectarse'] }],
  },
  icmp: {
    que: 'ICMP es el sistema de avisos de la red: lo usan ping (¿estás vivo?) y tracert (¿por dónde pasa el camino?).',
    ej: 'Ping es como gritar "¡eco!" en una montaña y esperar que vuelva. Tracert es mandar cartas que "vencen" a la primera, segunda, tercera parada… y anotar quién te avisa que se vencieron: así descubrís el camino.',
    phases: [{ t: 'Ping: ¿estás vivo?', ej: 'Mandás un "eco" y el otro lo devuelve. El tiempo que tarda es la demora.', s: ['"¿Estás?"', '"¡Acá estoy!"'] }, { t: 'Tracert: descubrir el camino', ej: 'Cada router por el que pasa te avisa "acá se venció", y así sabés quiénes están en el medio.', s: ['Mensaje que vence en el primer router', 'El primer router avisa: "soy yo, el salto 1"', 'Mensaje que vence en el segundo', 'El segundo avisa: "salto 2"'] }, { t: 'Aviso de error', ej: 'Si el destino no existe o no se puede llegar, un router te avisa.', s: ['"No puedo llegar a ese destino"'] }],
  },
  dhcp: {
    que: 'DHCP es lo que le da automáticamente una IP a cada equipo que se conecta a la red.',
    ej: 'Es la recepción de un hotel: llegás sin habitación y gritás "¿hay lugar?", te ofrecen la 10, decís "la tomo", y te dan la llave por un día.',
    phases: [{ t: 'Pide y le ofrecen', ej: 'El equipo no tiene dirección, así que grita a todos; el servidor le ofrece una libre.', s: ['"¿Alguien me da una IP?" (a todos)', '"Te ofrezco la 192.168.1.10"'] }, { t: 'Acepta y se la confirman', ej: 'El equipo dice "la tomo" y el servidor confirma por cuánto tiempo es suya.', s: ['"Quiero esa"', '"Es tuya por un día, con esta salida y este DNS"'] }],
  },
  ntp: {
    que: 'NTP pone en hora los relojes de todos los equipos de la red usando servidores de hora precisos.',
    ej: 'Como poner el reloj en hora con la radio, pero restando lo que tarda en llegar la señal. Sin la hora bien, fallan los logs, los certificados y el login de dominio.',
    phases: [{ t: 'Pregunta la hora y corrige', ej: 'El equipo anota cuándo preguntó; el servidor anota cuándo recibió y cuándo respondió; con eso se calcula la demora y se ajusta el reloj.', s: ['"¿Qué hora tenés?" (anoto cuándo pregunto)', '"Son las…" (con los tiempos para corregir la demora)'] }],
  },
  igmp: {
    que: 'IGMP es cómo un equipo se "anota" para recibir una transmisión de grupo (multicast), como un canal de IPTV.',
    ej: 'Es como una radio: el canal se emite una sola vez y el que quiere sintoniza. IGMP es avisarle al switch "a mí pasame este canal" para no inundar a todos.',
    phases: [{ t: 'Anotarse a un canal', ej: 'El router pregunta quién quiere qué; el deco responde con el canal que quiere ver.', s: ['El router: "¿quién quiere algún canal?"', 'El deco: "yo, el 239.1.1.1"'] }, { t: 'Ver y salir', ej: 'Llega el video solo a quien se anotó. Al cambiar de canal, avisa que se va.', s: ['Llega el canal', '"Ya no lo quiero"'] }],
  },
  bgp: {
    que: 'BGP es cómo se arma el mapa de internet: las grandes redes (proveedores, empresas grandes) se cuentan entre sí qué direcciones tienen.',
    ej: 'Es como las empresas de micros acordando rutas: "por mi terminal se llega a estos barrios". Cada una le cuenta a la vecina, y así todos saben por dónde mandar a cada pasajero.',
    phases: [{ t: 'Se conectan y se presentan', ej: 'Dos routers vecinos abren una conexión y cada uno dice qué red es (su número de sistema autónomo).', s: ['Abren la conexión', '"Soy la red 64500"'] }, { t: 'Se mantienen y se cuentan rutas', ej: 'Se mandan "sigo acá" cada tanto y se avisan qué direcciones se alcanzan por cada uno.', s: ['"Sigo acá"', '"Por mí se llega a 198.51.100.0/24"'] }],
  },
  dns: {
    que: 'DNS es la guía telefónica de internet: traduce nombres (google.com) a direcciones IP (los números que usan los equipos).',
    ej: 'Es como buscar un número: le preguntás a la operadora (tu router); si no lo sabe, va preguntando — primero a la central general, después a la de ".com", después a la empresa — y te pasa el dato.',
    phases: [{ t: 'Le preguntás a tu "operadora"', ej: 'Tu compu le pregunta al router (o a 8.8.8.8): "¿qué número tiene example.com?".', s: ['"¿Qué IP tiene example.com?"'] }, { t: 'La operadora va preguntando', ej: 'Si no lo tiene anotado, pregunta de arriba hacia abajo: la raíz la manda a .com, .com la manda al dueño del dominio.', s: ['Pregunta a la raíz', '"No sé, preguntá a los de .com"', 'Pregunta a .com', '"Preguntale al servidor de example.com"', 'Pregunta al dueño del dominio', '"Es 93.184.215.14"'] }, { t: 'Te pasa la respuesta', ej: 'Tu compu recibe la IP y la anota un rato para no volver a preguntar.', s: ['Tu compu recibe la IP'] }],
  },
  doh: {
    que: 'DNS sobre HTTPS (DoH) es hacer las consultas de nombres dentro de una conexión cifrada, para que nadie en el medio vea qué sitios buscás.',
    ej: 'DNS normal es preguntar en voz alta en un colectivo lleno "¿dónde queda tal lugar?"; DoH es preguntarlo por mensaje privado.',
    phases: [{ t: 'Conexión cifrada', ej: 'El navegador abre una conexión segura con un resolver (por ejemplo, Cloudflare).', s: ['Se abre la conexión segura'] }, { t: 'Lo que se ve desde afuera', ej: 'El router de la oficina solo ve tráfico cifrado: no sabe qué nombre preguntaste.', s: ['Afuera solo se ve un sobre cerrado'] }, { t: 'Lo que hay adentro', ej: 'Adentro va una consulta DNS de siempre, metida en un pedido web.', s: ['La pregunta, dentro del sobre', 'La respuesta, dentro del sobre'] }],
  },
  dnssec: {
    que: 'DNSSEC agrega firmas a las respuestas de DNS para que nadie pueda mandarte una dirección falsa.',
    ej: 'Es como un documento con sello: no alcanza con que te digan una dirección, tiene que venir sellada, y el sello lo avala alguien de arriba (como un escribano que firma lo que firmó otro).',
    phases: [{ t: 'Respuesta con sello', ej: 'Se pide la dirección "con sello" y viene la firma.', s: ['"Dame la IP con firma"', 'La IP y su firma'] }, { t: 'Chequean el sello', ej: 'Para confiar en la firma, se piden las claves del dominio y se confirma con el de arriba (.com), y así hasta la raíz.', s: ['"Pasame tus claves"', 'Las claves, también firmadas', 'Le pregunta a .com si esa clave es legítima'] }, { t: 'Respuesta verificada', ej: 'Si todo cierra, tu compu recibe la IP marcada como verificada.', s: ['Respuesta marcada como verificada'] }],
  },
  ethernet: {
    que: 'Ethernet es cómo se comunican los equipos dentro de la misma red local por cable, y el switch es el que reparte.',
    ej: 'El switch es un portero que va aprendiendo en qué departamento vive cada vecino: la primera vez grita en todos los pisos, después ya sabe a qué puerta ir.',
    phases: [{ t: 'Primera vez: grita en todos lados', ej: 'El switch todavía no sabe dónde está el destino, así que copia la trama por todas sus bocas. Los que no son, la ignoran.', s: ['A manda algo para B', 'El switch lo copia a todos', 'C lo recibe pero no es para él: lo descarta'] }, { t: 'Ya aprendió', ej: 'Con la respuesta, el switch anota dónde está cada uno y desde ahí manda directo.', s: ['B responde; el switch anota dónde está', 'Ahora va directo, sin molestar a C'] }],
  },
  arp: {
    que: 'ARP averigua la "dirección física" (MAC) de un equipo cuando ya sabés su IP, dentro de la misma red.',
    ej: 'Sabés el nombre de alguien pero no su escritorio: preguntás en voz alta en la oficina "¿quién es Juan?" y Juan levanta la mano.',
    phases: [{ t: 'Pregunta en voz alta', ej: 'La compu pregunta a todos quién tiene la IP del router.', s: ['"¿Quién tiene la 192.168.1.1?"', 'El switch lo repite a todos'] }, { t: 'Contesta el que es', ej: 'Solo responde el dueño de esa IP, y la compu se lo anota.', s: ['El router: "¡soy yo!"', 'Ahora sí, la compu manda el paquete'] }],
  },
  vlan: {
    que: 'Una VLAN divide un switch en varias redes separadas, como si fueran switches distintos.',
    ej: 'Es un edificio con pisos: la misma escalera (el cable troncal) lleva gente de todos los pisos, pero cada uno lleva una pulserita con su número de piso. Para pasar de un piso a otro, hay que pasar por recepción (el router).',
    phases: [{ t: 'Sale de su piso', ej: 'La PC no sabe nada de VLANs: el switch le pone la "pulserita" con el número al mandarla por el troncal.', s: ['La PC manda algo común', 'Por el troncal viaja con pulserita "20"'] }, { t: 'Cambia de piso', ej: 'El router decide si puede pasar (firewall) y le cambia la pulserita al piso de destino; el switch se la saca al entregarla.', s: ['El router la pasa al piso 30', 'Llega a la PC de ventas sin pulserita'] }],
  },
  pppoe: {
    que: 'PPPoE es cómo tu router "se loguea" con usuario y clave en el proveedor de internet (típico de fibra con el módem en bridge).',
    ej: 'Es como entrar a un edificio con portero: buscás la portería, te anunciás, mostrás tu credencial y te asignan un lugar (tu IP pública).',
    phases: [{ t: 'Busca al proveedor', ej: 'El router grita "¿hay algún proveedor?", alguien responde y arman una sesión.', s: ['"¿Hay algún proveedor?"', '"Yo, el BRAS de CABA"', '"Quiero conectarme con vos"', '"Listo, tu sesión es la 0x2e41"'] }, { t: 'Se loguea', ej: 'Acuerdan cómo hablar y el router manda usuario y clave.', s: ['Acuerdan el tamaño de los paquetes', 'Usuario y clave'] }, { t: 'Recibe su IP y navega', ej: 'El proveedor le da la IP pública y desde ahí todo el tráfico viaja dentro de esa sesión.', s: ['"Tu IP es 203.0.113.33"', 'Ya navega'] }],
  },
  wifi: {
    que: 'Wi-Fi (802.11) es la red local sin cables: el access point anuncia la red y los equipos se unen a ella.',
    ej: 'Es como un bar con cartel en la puerta: el cartel (beacon) dice el nombre; entrás, saludás al mozo, pedís mesa y recién ahí pedís cosas.',
    phases: [{ t: 'Ver la red', ej: 'El AP anuncia su nombre sin parar, y el celular también pregunta por las redes que conoce.', s: ['El AP anuncia "Invitados"', 'El celular pregunta "¿está Invitados?"'] }, { t: 'Unirse', ej: 'Saludo y pedido de mesa: autenticación (un trámite) y asociación.', s: ['Saludo', '"¿Me puedo unir?"', '"Sí, sos el número 3"'] }, { t: 'Navegar', ej: 'Los datos viajan cifrados por el aire, y el AP los pasa al cable.', s: ['Datos cifrados por el aire', 'El AP los pasa al cable'] }],
  },
  wpa3: {
    que: 'WPA3 es la seguridad moderna del Wi-Fi: protege la contraseña y cifra todo lo que viaja por el aire.',
    ej: 'Es como verificar que alguien sabe la contraseña de la casa sin que la diga en voz alta: cada uno resuelve un acertijo que solo se puede resolver sabiéndola.',
    phases: [{ t: 'Prueban la contraseña sin decirla', ej: 'Celular y AP intercambian "acertijos" armados con la contraseña. Aunque alguien los copie, no le sirven para adivinarla.', s: ['El celular manda su acertijo', 'El AP manda el suyo', 'Confirman que ambos saben la contraseña'] }, { t: 'Arman las claves del día', ej: 'Con 4 mensajes acuerdan las claves con que van a cifrar todo en esta conexión.', s: ['El AP manda un número al azar', 'El celular manda el suyo y prueba que tiene la clave', 'El AP entrega la clave del grupo', 'Confirmado: todo cifrado'] }],
  },
  radius: {
    que: 'RADIUS con 802.1X hace que un puerto de red no funcione hasta que el usuario se identifica; un servidor central decide quién entra y a qué red.',
    ej: 'Es como un molinete con tarjeta: el molinete (switch) no decide, le pregunta a la oficina de seguridad (RADIUS) si tu tarjeta vale y a qué piso podés ir.',
    phases: [{ t: 'Pedís pasar', ej: 'Al enchufar, la compu pide autenticarse y el switch pregunta quién es.', s: ['"Quiero entrar"', '"¿Quién sos?"', '"Soy vperalta"'] }, { t: 'El switch consulta a seguridad', ej: 'El switch le pasa tus datos al servidor RADIUS, que hace sus preguntas de seguridad.', s: ['"¿Este usuario puede entrar?"', 'Preguntas de seguridad (en un canal cifrado)'] }, { t: 'Te dejan pasar', ej: 'RADIUS dice que sí y, de paso, en qué VLAN ponerte.', s: ['"Sí, y va a la VLAN 20"', 'El puerto se habilita'] }],
  },
  portal: {
    que: 'Un portal cautivo es la página de "aceptá los términos" o "poné el código" del Wi-Fi de un hotel, aeropuerto o red de invitados.',
    ej: 'Es como el guardia de un country: entrás al barrio (te conectás), pero hasta que no firmás en la garita no podés ir a ningún lado.',
    phases: [{ t: 'Entrás a la red', ej: 'Te dan una IP y, a veces, ya te avisan dónde está la "garita".', s: ['Te dan IP y la dirección del portal'] }, { t: 'El celular detecta la garita', ej: 'El celular prueba una página conocida; como lo mandan a otro lado, se da cuenta y te abre el portal.', s: ['El celular prueba si hay internet', 'Lo redirigen al portal'] }, { t: 'Firmás y pasás', ej: 'Aceptás o ponés el código, y desde ahí navegás normal.', s: ['Aceptás los términos', 'El celular vuelve a probar', '¡Hay internet!'] }],
  },
  proxy: {
    que: 'Un proxy es un intermediario: tu navegador le pide las páginas a él, y él las va a buscar a internet.',
    ej: 'Es como mandar a un cadete: le decís "traeme esto de tal negocio", él va, lo trae y en el negocio lo ven a él, no a vos. La empresa puede filtrar qué le dejás pedir.',
    phases: [{ t: 'Sitio común', ej: 'Le pedís al proxy la página completa y él la busca por vos.', s: ['"Traeme example.com"', 'El proxy la pide en su nombre'] }, { t: 'Sitio seguro (HTTPS)', ej: 'Para sitios cifrados, el proxy solo abre un "túnel" y pasa el sobre cerrado sin poder leerlo.', s: ['"Abrime un túnel a example.com"', '"Listo, túnel abierto"', 'Tu navegador habla cifrado con el sitio a través del túnel'] }],
  },
  socks5: {
    que: 'SOCKS5 es un proxy "para todo": no solo web, cualquier conexión puede pasar por él.',
    ej: 'Es como un remís con chofer: le decís a dónde ir, te lleva y no le importa qué llevás. Muy usado con SSH para navegar "desde" otro lugar.',
    phases: [{ t: 'Subís al remís', ej: 'Se ponen de acuerdo en cómo identificarte y le das tus datos.', s: ['"¿Cómo me identifico?"', '"Con usuario y clave"', 'Usuario y clave'] }, { t: 'Decís el destino', ej: 'Le pedís que te conecte a un sitio y el proxy confirma.', s: ['"Llevame a example.com"', '"Listo, conectado"'] }, { t: 'Viajás', ej: 'Desde acá todo pasa por el proxy, que solo copia lo que va y viene.', s: ['El tráfico va por el proxy'] }],
  },
  wireguard: {
    que: 'WireGuard es una VPN simple y rápida: une dos redes (por ejemplo, la central y una sucursal) por un túnel cifrado a través de internet.',
    ej: 'Es como un pasadizo secreto entre dos casas del mismo dueño: por afuera es la calle (internet), pero adentro del pasadizo solo pasan los de la familia, y nadie ve qué llevan.',
    phases: [{ t: 'Se reconocen', ej: 'Cada router se presenta con su "llave" pública; si no la conocen, ni contestan. Con dos mensajes ya está el túnel.', s: ['La sucursal se presenta', 'La central la reconoce y responde'] }, { t: 'Usan el túnel', ej: 'Lo que va de una red a la otra viaja cifrado dentro del túnel. Cada tanto mandan un "sigo acá" para que no se corte.', s: ['Va un paquete de la sucursal a la central, cifrado', '"Sigo acá"'] }],
  },
  ipsec: {
    que: 'IPsec es otra forma de VPN, muy estándar entre marcas distintas (MikroTik, Fortinet, Cisco). Primero negocia y después cifra cada paquete.',
    ej: 'Es como una reunión de dos empresas: primero los abogados firman el acuerdo (IKE) y después los empleados mandan paquetes sellados según ese acuerdo (ESP).',
    phases: [{ t: 'Negocian el acuerdo', ej: 'Acuerdan cómo cifrar, intercambian claves y se identifican mutuamente.', s: ['La sucursal propone cómo cifrar', 'La central acepta', 'Se identifican y dicen qué redes van por el túnel'] }, { t: 'Mandan los datos', ej: 'Cada paquete de la red viaja cifrado según lo acordado.', s: ['Va un paquete cifrado'] }],
  },
};

// Divide los pasos de una lección en fases: [{ t, ej, from, to, simple[] }]
export function phasesOf(lesson) {
  const g = GUIDE[lesson.id];
  if (!g) return [{ t: 'Pasos', ej: '', from: 0, to: lesson.steps.length - 1, simple: lesson.steps.map((s) => s.label) }];
  let i = 0;
  return g.phases.map((p) => { const ph = { t: p.t, ej: p.ej, from: i, to: i + p.s.length - 1, simple: p.s }; i += p.s.length; return ph; });
}

// Ficha de cada protocolo: capa (modelo OSI), cómo viaja, estándar que lo define y dónde lo ves en el trabajo.
export const META = {
  http: ['Aplicación (7)', 'TCP 80', 'RFC 9110 / 9112', 'Navegadores, APIs, paneles web de routers e impresoras'],
  https: ['Aplicación (7)', 'TCP 443 (TLS)', 'RFC 9110 + RFC 8446', 'Casi toda la web; el candado del navegador'],
  websocket: ['Aplicación (7)', 'TCP 80 / 443', 'RFC 6455', 'Chats web, WhatsApp Web, paneles en vivo'],
  webrtc: ['Aplicación (7)', 'UDP (puertos dinámicos) · STUN 3478', 'W3C + IETF (RFC 8825 y relacionados)', 'Meet, Teams y videollamadas en el navegador'],
  sip: ['Aplicación (7)', 'UDP / TCP 5060 · TLS 5061', 'RFC 3261', 'Teléfonos IP y centrales (Asterisk, Issabel)'],
  rtsp: ['Aplicación (7)', 'TCP 554 (+ RTP por UDP)', 'RFC 2326 · 2.0: RFC 7826', 'Cámaras IP, NVR, VLC'],
  rtmp: ['Aplicación (7)', 'TCP 1935', 'Especificación de Adobe', 'OBS hacia YouTube, Twitch, Facebook'],
  smtp: ['Aplicación (7)', 'TCP 25 / 587 / 465', 'RFC 5321', 'Envío de correo desde Outlook y entre servidores'],
  pop3: ['Aplicación (7)', 'TCP 110 · TLS 995', 'RFC 1939', 'Cuentas de correo configuradas en POP en Outlook'],
  imap: ['Aplicación (7)', 'TCP 143 · TLS 993', 'RFC 9051', 'Correo sincronizado entre PC y celular'],
  ftp: ['Aplicación (7)', 'TCP 21 + conexión de datos', 'RFC 959', 'Subir sitios web, equipos viejos, escáneres'],
  smb: ['Aplicación (7)', 'TCP 445', 'Microsoft MS-SMB2', 'Carpetas compartidas de Windows, NAS'],
  ssh: ['Aplicación (7)', 'TCP 22', 'RFC 4251–4254', 'PuTTY, servidores Linux, routers y switches'],
  modbus: ['Aplicación (7)', 'TCP 502', 'Modbus Application Protocol (modbus.org)', 'PLCs, sensores y equipos de laboratorio'],
  tcp: ['Transporte (4)', 'Protocolo IP 6', 'RFC 9293', 'Debajo de la web, el correo, SSH, SMB…'],
  udp: ['Transporte (4)', 'Protocolo IP 17', 'RFC 768', 'DNS, DHCP, voz, video en vivo, syslog'],
  tls: ['Entre transporte y aplicación', 'Sobre TCP', 'RFC 8446 (TLS 1.3)', 'HTTPS, correo seguro, VPN SSL'],
  quic: ['Transporte (4)', 'UDP 443', 'RFC 9000 · HTTP/3: RFC 9114', 'Google, YouTube y sitios modernos'],
  ipv4: ['Red (3)', 'EtherType 0x0800', 'RFC 791', 'Todas las IP tipo 192.168.x.x'],
  nat: ['Red (3)', 'Lo hace el router', 'RFC 3022', 'srcnat/masquerade y port-forwarding del MikroTik'],
  ipv6: ['Red (3)', 'EtherType 0x86DD', 'RFC 8200', 'Direcciones tipo 2001:db8::; cada vez más ISPs'],
  icmp: ['Red (3)', 'Protocolo IP 1', 'RFC 792', 'ping y tracert'],
  dhcp: ['Aplicación (7)', 'UDP 67 / 68', 'RFC 2131', 'ipconfig /all, leases del router'],
  ntp: ['Aplicación (7)', 'UDP 123', 'RFC 5905', 'Hora de servidores, routers y dominio'],
  igmp: ['Red (3)', 'Protocolo IP 2', 'RFC 2236 (v2) · RFC 3376 (v3)', 'IPTV, algunas cámaras y descubrimiento de equipos'],
  bgp: ['Aplicación (ruteo)', 'TCP 179', 'RFC 4271', 'Entre proveedores de internet'],
  dns: ['Aplicación (7)', 'UDP / TCP 53', 'RFC 1034 / 1035', 'nslookup, ipconfig /flushdns, DNS del router'],
  doh: ['Aplicación (7)', 'TCP 443', 'RFC 8484', 'Firefox, Chrome y Edge con "DNS seguro"'],
  dnssec: ['Aplicación (7)', 'UDP / TCP 53', 'RFC 4033–4035', 'Dominios firmados y resolvers que validan'],
  ethernet: ['Enlace (2)', 'Cable de red', 'IEEE 802.3', 'Cada boca de switch, tabla MAC'],
  arp: ['Enlace / Red', 'EtherType 0x0806', 'RFC 826', 'arp -a, IPs duplicadas'],
  vlan: ['Enlace (2)', 'Etiqueta 0x8100', 'IEEE 802.1Q', 'Troncales entre switches y router'],
  pppoe: ['Enlace (2)', 'EtherType 0x8863 / 0x8864', 'RFC 2516', 'Fibra con módem en bridge (pppoe-out1)'],
  wifi: ['Enlace (2) + física', 'Radio 2,4 / 5 / 6 GHz', 'IEEE 802.11', 'Access points y routers Wi-Fi'],
  wpa3: ['Enlace (2) · seguridad', 'Radio', 'IEEE 802.11 (SAE) · Wi-Fi Alliance', 'Redes Wi-Fi con clave moderna'],
  radius: ['Aplicación (7) + 802.1X', 'UDP 1812 / 1813', 'RFC 2865 · IEEE 802.1X', 'Wi-Fi empresarial, hotspot, login de equipos'],
  portal: ['Aplicación (7)', 'HTTP 80 / HTTPS 443', 'RFC 8908 / 8910', 'Wi-Fi de hoteles, aeropuertos, invitados'],
  proxy: ['Aplicación (7)', 'TCP 3128 / 8080', 'RFC 9110 (CONNECT)', 'Filtrado web en empresas'],
  socks5: ['Sesión / aplicación', 'TCP 1080', 'RFC 1928', 'ssh -D, navegadores, apps que lo soportan'],
  wireguard: ['Red (túnel)', 'UDP 51820', 'Whitepaper de WireGuard (kernel Linux)', 'VPN central ↔ sucursal en MikroTik'],
  ipsec: ['Red (3)', 'UDP 500 / 4500 · protocolo IP 50', 'RFC 7296 (IKEv2) · RFC 4303 (ESP)', 'VPN entre marcas distintas'],
};
