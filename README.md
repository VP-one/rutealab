# RuteáLab

[![Pruebas](https://github.com/VP-one/rutealab/actions/workflows/ci.yml/badge.svg)](https://github.com/VP-one/rutealab/actions/workflows/ci.yml)

**Mirá cómo viaja un paquete.** RuteáLab explica los protocolos de red paso a paso, byte a byte, y te deja comprobar lo aprendido en un laboratorio con equipos Cisco, MikroTik y TP-Link. Es gratis, funciona en el navegador y no hace falta instalar nada.

**[Abrir RuteáLab →](https://rutealab.vercel.app)**

![Modo Simulación: un ping del Wi-Fi de invitados al servidor de archivos, descartado por el firewall del router de borde](docs/img/demo.gif)

Hecho por **Valentino Eloy Peralta Lucentini** (Buenos Aires, Argentina).

**¿Qué tan real es?** Lo marcado como verificado se compara automáticamente, en cada cambio del código, contra software real: RouterOS de verdad (MikroTik CHR en una máquina virtual) y una red de Linux con FRRouting e iptables. Son 33 escenarios fijos (16 contra RouterOS y 17 contra Linux) más topologías al azar en cada corrida. La misma topología y la misma configuración van a los dos lados, y se comparan rutas, ping, traceroute, conexiones y NAT. **No hay ningún Cisco en esas pruebas:** lo de Cisco se compara con FRRouting e iptables, con la config IOS traducida, y algunas partes (spanning-tree, el formato de `show ip route`, los errores de IOS) solo con Packet Tracer, a mano. Detalle en [`test/diff/README.md`](test/diff/README.md) y [`docs/comparacion-packet-tracer.md`](docs/comparacion-packet-tracer.md); dentro de la página, «¿Qué tan real es?» dice de cada función con qué se comparó. RuteáLab no está afiliado a Cisco, MikroTik ni TP-Link.

## Qué tiene

### Explorador de protocolos
- 41 protocolos (DNS, TCP, TLS, DHCP, ARP, VLAN, OSPF, IPsec, WireGuard y más) animados sobre una red, con cada paso explicado en simple y con el detalle técnico.
- Los paquetes se arman con un codificador real: campos, bits y bytes en hexa, encabezados dibujados como en los RFC y checksums verificados.
- Vista Red y vista Secuencia, captura de paquetes tipo Wireshark y modo Desafío con preguntas antes de cada paso.

### Laboratorio de redes
- 96 equipos con sus puertos reales: routers MikroTik y Cisco, switches Cisco/TP-Link/MikroTik, firewalls, APs, servidores, PCs, ISPs.
- Tres formas de trabajar: **Visual** (lienzo y formularios), **Importar** (pegar `/export` de MikroTik o `show running-config` de Cisco) y **Consola** (RouterOS, IOS y Windows simulados).
- Ventana de cada equipo al estilo Packet Tracer: Physical, Config, CLI, Desktop, Services y Attributes.
- Simula VLANs y troncales, router-on-a-stick, switch multicapa, EtherChannel, port-security, DHCP (router, servidor y relay), NAT, firewall con estado, ACLs, rutas estáticas, **OSPF, RIP, EIGRP, BGP**, **spanning-tree PVST+**, VRRP/HSRP, failover entre ISPs, PPPoE (cliente y servidor), WireGuard, IPv6 básico y DNS.
- Pruebas con traza (qué regla aceptó o descartó, dónde se hizo NAT…), modo Simulación paso a paso, matriz de alcance, problemas detectados y exportación a RouterOS / IOS / TP-Link.

### Comparado con Packet Tracer
Las mismas redes (router-on-a-stick con ACL, OSPF en triángulo, STP, switch multicapa con DHCP relay y NAT) se armaron en Packet Tracer 9.0.1 y en RuteáLab: rutas, métricas, vecinos, puertos bloqueados, direcciones DHCP y TTL dieron igual. Los valores anotados quedaron como tests de regresión (`test/protocols.test.js`, `test/fixtures/pt-compare.mjs`) y las tablas están en [`docs/comparacion-packet-tracer.md`](docs/comparacion-packet-tracer.md). Packet Tracer es otro simulador: lo que solo tiene esta evidencia no cuenta como verificado.

### Verificado contra RouterOS, Linux y FRRouting reales
Un banco diferencial carga la misma red y la misma config en RuteáLab y en software real: MikroTik CHR (RouterOS 7 en QEMU) para los MikroTik, y una red Linux (namespaces de red, FRRouting en los routers, iptables) para la config IOS. Compara tablas de ruteo, ping y traceroute, también con enlaces caídos y en topologías al azar. Corre en GitHub Actions en cada push. Ver [`test/diff/README.md`](test/diff/README.md).

### ¿Qué tan real es?
Dentro de la app, la ventana **¿Qué tan real es?** muestra qué está verificado contra RouterOS y Linux reales, qué se comparó solo con Packet Tracer, qué es aproximado y qué no existe, con la evidencia de cada cosa. Si escribís un comando real de IOS que RuteáLab no simula, te lo avisa en vez de inventar una respuesta.

## Usarlo

Abrí la página publicada o `dist/index.html` (funciona sin internet). El laboratorio se guarda en tu navegador y se puede exportar e importar como `.json`. RuteáLab no tiene servidor: nada de lo que hacés sale de tu computadora.

## Desarrollo

```bash
npm install
npm test          # lecciones, motor de simulación, protocolos, parsers y comparaciones con Packet Tracer
sudo npm run test:diff   # banco diferencial contra Linux + FRRouting (necesita root y frr)
npm run build     # genera dist/index.html (un único archivo con todo adentro)
```

```
src/packet/      codificador de paquetes (campos → bytes, checksums)
src/explorer/    lecciones y vista del explorador
src/lab/engine/  modelo, simulador, OSPF/RIP/EIGRP/STP, validación y exportación
src/lab/parsers/ intérpretes RouterOS, IOS (y TP-Link), consola Windows y lab>
src/lab/ui/      lienzo, formularios, consolas, ventana de equipo y modo simulación
src/ui/          portada, animaciones, estilos e íconos
test/            pruebas con node:test
```

### Publicar en Vercel
El repo ya trae `vercel.json`: importá el repositorio en Vercel y listo (corre `npm run build` y publica la carpeta `dist`). También sirve cualquier hosting estático: es un solo `index.html`.

## Límites

RuteáLab es un simulador educativo de la **lógica** de red, no un emulador: no corre el sistema operativo real de cada equipo. No simula los tiempos de convergencia ni los mensajes de control uno por uno (calcula el estado al que converge la red), ni QoS, políticas de BGP (route-maps), IPsec/OpenVPN, ruteo dinámico de IPv6 ni SLAAC. Revisá siempre la config exportada antes de pegarla en un equipo en producción; en MikroTik usá Safe Mode.

No está afiliado a Cisco, MikroTik ni TP-Link; los nombres se usan solo para describir con qué es compatible.

## Contacto

¿Dudas, ideas o algo que no da igual que el equipo real? Abrí un [issue](https://github.com/VP-one/rutealab/issues) o escribí a rutealab@gmail.com.

## Licencia

MIT — ver `LICENSE`.
