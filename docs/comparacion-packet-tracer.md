# Comparación de RuteáLab con Packet Tracer

Estas son las redes que se armaron a mano en Packet Tracer 9.0.1 (20/11/2026) y se replicaron en RuteáLab con los mismos puertos. Las predicciones de RuteáLab se anotaron antes de mirar Packet Tracer.

Packet Tracer también es un simulador, no un equipo. Por eso las funciones que solo tienen esta evidencia figuran en «¿Qué tan real es?» con la etiqueta **Packet Tracer** y no como verificadas: spanning-tree, DHCP relay y NAT en el switch multicapa, el formato de `show ip route`, los errores de IOS y los servicios del servidor. Lo verificado contra software real está en [`test/diff/README.md`](../test/diff/README.md).

Los valores de estas tablas quedaron como tests automáticos de regresión (`test/protocols.test.js`, con la red de `test/fixtures/pt-compare.mjs`). No vuelven a consultar a Packet Tracer: comprueban que RuteáLab siga dando lo que se anotó ese día.

## Router-on-a-stick con ACL

Red: router 2911 con subinterfaces Gi0/0.10 y Gi0/0.20 (router-on-a-stick), switch 2960 con troncal en Fa0/24 y VLANs 10 (Fa0/1-8) y 20 (Fa0/9-16), DHCP en el router y ACL extendida BLOQUEO-20 de entrada en Gi0/0.20 (deny 10.10.20.0/24 → 10.10.10.0/24, permit el resto). Es la plantilla "Cisco router-on-a-stick + ACL" de RuteáLab sin el ISP. Las predicciones de RuteáLab se anotaron antes de mirar Packet Tracer.

| Prueba | RuteáLab | Packet Tracer | ¿Coincide? |
|---|---|---|---|
| DHCP PC-OFICINA / PC-TALLER | 10.10.10.10 y 10.10.20.10, gateway .1 | igual | ✅ |
| PC-OFICINA → 10.10.10.1 | llega | 4/4, TTL 255 | ✅ |
| PC-OFICINA → 10.10.20.1 | llega (responde el router) | 4/4 | ✅ |
| PC-TALLER → 10.10.20.1 | llega | 4/4 | ✅ |
| PC-TALLER → PC-OFICINA | no llega (ACL) | "Destination host unreachable" desde 10.10.20.1 | ✅ |
| PC-TALLER → 10.10.10.1 | no llega (ACL) | "Destination host unreachable" desde 10.10.20.1 | ✅ |
| PC-OFICINA → PC-TALLER | no llega: la respuesta la corta la ACL | Request timed out | ✅ |

Diferencias de forma, ya corregidas: el ping de la PC ahora muestra "Respuesta desde <gateway>: Host de destino inaccesible" cuando una ACL de Cisco corta a la ida (el router avisa por ICMP) y "Tiempo de espera agotado" cuando se pierde la respuesta; y el TTL de la respuesta depende de quién contesta (255 router Cisco, 128 Windows, 64 Linux/MikroTik, menos 1 por router). Quedó un test automático que repite esta comparación.


## OSPF en triángulo, spanning-tree y switch multicapa

Tres redes armadas en un archivo nuevo de PT 9.0.1 (cables automáticos) y replicadas con los mismos puertos en RuteáLab (test/fixtures/pt-compare.mjs). Las predicciones de RuteáLab se anotaron antes de mirar PT.

| Prueba | RuteáLab | Packet Tracer | ¿Coincide? |
|---|---|---|---|
| OSPF: R1 → 10.0.23.0/30 | O [110/2] via 10.0.12.2 | igual | ✅ |
| OSPF: R1 → 192.168.3.0/24 | O [110/3] via 10.0.12.2 (evita el enlace de costo 50) | igual | ✅ |
| OSPF: vecinos de R1 | 2.2.2.2 y 3.3.3.3 FULL/DR | igual | ✅ |
| OSPF: R1 con Gi0/0 apagada | O [110/51] via 10.0.13.2 | igual | ✅ |
| OSPF: ping PC → PC | llega, TTL 125 (126 con el enlace caído) | 3/4 (el primero se pierde por ARP), TTL 126 con el enlace caído | ✅ (TTL) / corregido (pérdida) |
| STP: triángulo de 2960, S1 prioridad 4096 | un solo puerto Altn BLK en el enlace S2–S3, raíz 4097, costo 19, luz naranja | igual (bloqueó S3 Fa0/1) | ✅ |
| STP: ping PC4 → PC5 | 4/4, TTL 128 | igual | ✅ |
| Multicapa: DHCP por relay | 10.0.10.10 y 10.0.20.10, gateway .1 | igual (`show ip dhcp binding` en R4) | ✅ |
| Multicapa: PC4 → PC5 / → 10.0.10.1 / → 10.255.0.1 | TTL 127 / 255 / 254 | igual | ✅ |
| NAT: PC4 → servidor 200.0.0.10 | llega, NAT a 200.0.0.1 | llega, `show ip nat statistics` con hits | ✅ |
| TTL del servidor | 62 | 126 (Server-PT arranca en 128) | corregido |

Diferencias encontradas y ya corregidas:
- **IP de broadcast rechazada:** PT respondió "Bad mask /30 for address 10.0.23.3" (en una /30 el .3 es el broadcast). RuteáLab la aceptaba, y las propias pruebas y la plantilla OSPF tenían ese error. Ahora la consola IOS rechaza la dirección de red o de broadcast con el mismo mensaje y conserva la IP anterior. Además, Problemas lo marca como error si se carga desde el formulario.
- **Primer ping:** cuando un router del camino tiene que hacer ARP, el primer paquete se pierde ("Tiempo de espera agotado" + 3/4; en IOS, ".!!!!" con 80 percent). Los routers recuerdan lo aprendido mientras la página está abierta. Los vecinos OSPF/RIP/EIGRP y el camino del DHCP relay ya cuentan como aprendidos.
- **TTL de servidores:** los servidores genéricos responden con 128, como Server-PT. NAS, NVR, centrales y servidores web, correo o backup siguen en 64 (Linux).
- **Formato de show:** `show ip route` agrupa por red con clase ("10.0.0.0/8 is variably subnetted, 5 subnets, 2 masks"), agrega las rutas L y usa nombres largos (GigabitEthernet0/0), igual que PT. `show ip ospf neighbor` y el puerto raíz de `show spanning-tree` también usan el nombre largo.
