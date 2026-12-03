# Banco diferencial: RuteáLab contra RouterOS real y Linux con FRRouting

RuteáLab calcula cómo se comporta la red; no corre el software de los equipos. Para que no diga algo distinto al software real, este banco carga **la misma topología y la misma configuración IOS** en dos lugares:

1. **RuteáLab** (el motor del simulador, igual que en el navegador).
2. **RouterOS real**: MikroTik **CHR** (RouterOS 7 de verdad, en QEMU) para los routers MikroTik, y
3. **Una red Linux real**: un namespace de red por equipo, cables `veth`, **FRRouting** en los routers y switches multicapa, un bridge de Linux por VLAN en los switches, **iptables** para ACL y NAT, y hosts con IP y gateway.

**No hay ningún Cisco en el banco.** La config IOS se traduce a FRRouting, bridges e iptables (con un traductor aparte del parser de RuteáLab), así que lo que se comprueba es que RuteáLab aplique los estándares igual que otra implementación real, no el formato ni las particularidades de IOS. Eso queda para Cisco Modeling Labs.

Después compara tablas de ruteo (prefijo, protocolo, distancia, métrica y siguientes saltos), ping y traceroute entre todos los hosts y, si hay NAT, con qué IP de origen le llega cada ping al destino y si se llega a las IP globales del NAT estático. Cada caso también puede tirar un enlace y volver a comparar.

## Cómo se corre

Necesita Linux, root y estos paquetes: `frr iproute2 iputils-ping traceroute iptables dnsmasq-base udhcpc`. Para los casos MikroTik, además `qemu-system-x86 qemu-utils` y la imagen del CHR (`chr-7.x.img`, de mikrotik.com/download) en `test/diff/chr/` o en la variable `CHR_IMG`; sin ella esos casos se saltean y el banco lo avisa. Con `REQUIRE_CHR=1` (así corre en la CI) la falta de la imagen es un error, para que nunca dé verde sin haber probado contra RouterOS. Sin KVM, cada CHR tarda unos 20 s en arrancar.

```
sudo node test/diff/run.mjs                 # los casos armados a mano
sudo node test/diff/run.mjs --only rip      # solo los que contienen «rip»
sudo node test/diff/run.mjs --fuzz 20 --seed 7 --json informe.json   # más 20 topologías al azar
```

Sale con código 1 si encuentra alguna diferencia. GitHub Actions lo corre en cada push y todos los lunes con una semilla nueva.

## Piezas

- `ios2frr.mjs`: traduce el texto IOS a FRR **sin usar el parser de RuteáLab**, para que un error del parser no se esconda (también subinterfaces `encapsulation dot1Q`).
- `ios2l2.mjs`: la parte de capa 2 de un switch Cisco (base de VLANs, acceso, troncales con allowed y nativa, SVIs, puertos ruteados).
- `ios2nf.mjs`: ACL y NAT de IOS a iptables.
- `netlab.mjs`: arma y desarma la red de Linux y lee los resultados.
- `compare.mjs`: corre cada caso y compara.
- `cases.mjs`: casos a mano de ruteo (OSPF, RIPv2, estáticas, serial, LAN con switch, hello distinto, bandwidth, auto-cost, maximum-paths, distance).
- `chr.mjs`: arranca el CHR en QEMU (cada puerto es un tap puenteado con el cable), entra por la consola serie, carga la config en sintaxis RouterOS y lee `/ip route print`. Para un evento «se cae el enlace» desenchufa la placa virtual (`set_link`), así RouterOS ve el cable desconectado.
- `cases-mt.mjs`: MikroTik con el firewall de casa y masquerade, port-forwarding con TCP real, bridge con vlan-filtering, matriz de permisos entre VLANs con listas de interfaces, dos WAN en failover (cae el enlace, o el ISP deja de responder con el cable enchufado), sondas recursivas, OSPF y DHCP de RouterOS, y varios casos con **dos o tres CHR**: PPPoE (uno hace de proveedor con pppoe-server, /ppp secret y pool; también una doble WAN con sondas y respaldo por DHCP), VRRP (falla parcial, caída total y preempt), BGP (eBGP entre tres AS con dos Cisco, e iBGP sobre OSPF), WireGuard entre dos sitios (firewall del UDP y allowed-address) e IPv6 con rutas estáticas.
- `cases-l2.mjs`: VLANs (router-on-a-stick, allowed, switch de paso sin la VLAN, nativa distinta), switch multicapa, ACL estándar y extendidas, NAT overload y estático.
- `fuzz.mjs`: topologías al azar reproducibles por semilla.

## Diferencias de fabricante que el banco compensa

No son diferencias de protocolo sino de cómo cada software muestra o elige por defecto:

- **Costo OSPF**: se escribe explícito con la fórmula de IOS (referencia 100 Mbps; Gigabit y Fast = 1, serial = 64).
- **Métricas por defecto de IOS** en `default-information originate` (1, E2) y `redistribute` (20, E2).
- **RIP**: FRR muestra la métrica del RFC (vecino directo = 2) e IOS muestra saltos (= 1); se resta 1 al leer. FRR necesita `allow-ecmp` para instalar caminos de igual costo como IOS.
- **Timers**: hello 1 / dead 4 en OSPF y updates cada 5 s en RIP, para converger en segundos. No cambia el resultado final. Si un caso configura hello o dead a mano, se usan los valores reales (10/40).
- **Traceroute con caminos de igual costo**: cada uno elige un camino por hash, así que un camino distinto entre iguales queda como nota, no como error. El traceroute es por ICMP, como el `tracert` de Windows.
- **Troncales 802.1Q como haz de cables**: en vez de etiquetar tramas, cada troncal se arma con un cable sin etiqueta (VLAN nativa) y uno por cada VLAN que las dos puntas llevan. El resultado es el mismo (incluso cuando la nativa no coincide) y no depende del módulo 8021q del kernel.
- **Base de VLANs como IOS**: la 1, las creadas con `vlan N` y las que crea `switchport access vlan N`. Sin VTP, un switch de paso que no tiene la VLAN no la pasa.
- **SVIs**: zebra levanta toda interfaz que tiene en su config, así que una SVI sin puertos activos se escribe con `shutdown` (en IOS queda down por autostate).
- **IPv6**: el kernel del banco arranca sin IPv6, así que no hay PCs Linux con IPv6: los casos de IPv6 son entre CHR (los bridges de Linux pasan las tramas igual, con `bridge-nf-call-ip6tables=0` y sin multicast snooping). Por lo mismo, el IPv6 de Cisco no está en el banco.
- **BGP en FRR**: se apaga `bgp ebgp-requires-policy` (RFC 8212) para que se comporte como IOS, que no exige políticas.
- **ACL y NAT**: iptables ordena el NAT y el filtrado distinto que IOS en la interfaz outside, así que el banco saltea los casos con ACL de salida en la outside o de entrada en la outside con NAT estático. Tampoco compara el traceroute hacia una IP global (Linux re-traduce los ICMP de error del router con NAT; IOS no) ni prueba el «NAT hairpin».

## Reintento en los casos con CHR

Los CHR corren emulados (sin KVM), así que a veces una medición sale antes de tiempo: un traceroute que no espera la respuesta del último salto, o una dirección IPv6 que RouterOS todavía no dio por válida. Un caso MikroTik con diferencias se corre **una vez más** desde cero; si la segunda da igual, cuenta como igual y queda anotado (`retried` en `last-run.json` y «al segundo intento» en la salida). Si vuelve a dar distinto, es una diferencia de verdad.

## Qué no cubre todavía

EIGRP (se probó contra el eigrpd de FRR 8.4 y no sirve: ignora el ancho de banda y deja rutas por enlaces caídos; el caso queda armado en `cases.mjs` sin correr), HSRP/VRRP de Cisco y EtherChannel/port-security (el kernel no tiene macvlan para el vrrpd de FRR, y los bridges no hacen LACP ni port-security), IPv6 de Cisco, DTP (los enlaces entre switches tienen que tener el modo explícito), VTP, NAT con pool, DHCP y el formato exacto de cada `show`. Para eso van Cisco Modeling Labs (IOS real) y MikroTik CHR (RouterOS real).
