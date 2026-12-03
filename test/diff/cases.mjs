// Casos armados a mano. Cada uno: topología + config IOS por equipo + eventos (caídas de enlace).
import { emptyTopology, newDevice, addLink } from '../../src/lab/engine/model.js';

export const R = (t, name, model = 'cs-2911') => newDevice(t, 'router', { vendor: 'cisco', model, name });
export const H = (t, name, address, gateway = '') => { const d = newDevice(t, 'pc', { name }); d.cfg.mode = 'static'; d.cfg.address = address; d.cfg.gateway = gateway; return d; };
export const ifc = (n, ip, mask, ...extra) => `interface ${n}\n ip address ${ip} ${mask}\n${extra.map((e) => ' ' + e + '\n').join('')} no shutdown`;
const M30 = '255.255.255.252', M24 = '255.255.255.0';

export const CASES = [
  { name: 'OSPF triángulo (el mismo de Packet Tracer)', events: [{ dev: 'R1', port: 'Gi0/0' }], build() {
    const t = emptyTopology(); const [r1, r2, r3] = ['R1', 'R2', 'R3'].map((n) => R(t, n));
    addLink(t, r1, 'Gi0/0', r2, 'Gi0/0'); addLink(t, r2, 'Gi0/1', r3, 'Gi0/0'); addLink(t, r1, 'Gi0/1', r3, 'Gi0/1');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', r1, 'Gi0/2'); addLink(t, H(t, 'PC3', '192.168.3.10/24', '192.168.3.1'), 'eth0', r3, 'Gi0/2');
    return { t, texts: {
      R1: [ifc('Gi0/0', '10.0.12.1', M30), ifc('Gi0/1', '10.0.13.1', M30, 'ip ospf cost 50'), ifc('Gi0/2', '192.168.1.1', M24), 'router ospf 1\n router-id 1.1.1.1\n passive-interface Gi0/2\n network 10.0.0.0 0.255.255.255 area 0\n network 192.168.1.0 0.0.0.255 area 0'].join('\n'),
      R2: [ifc('Gi0/0', '10.0.12.2', M30), ifc('Gi0/1', '10.0.23.2', M30), 'router ospf 1\n router-id 2.2.2.2\n network 10.0.0.0 0.255.255.255 area 0'].join('\n'),
      R3: [ifc('Gi0/0', '10.0.23.1', M30), ifc('Gi0/1', '10.0.13.2', M30, 'ip ospf cost 50'), ifc('Gi0/2', '192.168.3.1', M24), 'router ospf 1\n router-id 3.3.3.3\n passive-interface Gi0/2\n network 10.0.0.0 0.255.255.255 area 0\n network 192.168.3.0 0.0.0.255 area 0'].join('\n'),
    } };
  } },
  { name: 'OSPF cuadrado con dos caminos de igual costo', events: [{ dev: 'R2', port: 'Gi0/1' }], build() {
    const t = emptyTopology(); const [a, b, c, d] = ['R1', 'R2', 'R3', 'R4'].map((n) => R(t, n));
    addLink(t, a, 'Gi0/0', b, 'Gi0/0'); addLink(t, b, 'Gi0/1', c, 'Gi0/0'); addLink(t, c, 'Gi0/1', d, 'Gi0/1'); addLink(t, d, 'Gi0/0', a, 'Gi0/1');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', a, 'Gi0/2'); addLink(t, H(t, 'PC3', '192.168.3.10/24', '192.168.3.1'), 'eth0', c, 'Gi0/2');
    const o = (id) => `router ospf 1\n router-id ${id}\n passive-interface default\n no passive-interface Gi0/0\n no passive-interface Gi0/1\n network 0.0.0.0 255.255.255.255 area 0`;
    return { t, texts: {
      R1: [ifc('Gi0/0', '10.0.12.1', M30), ifc('Gi0/1', '10.0.14.1', M30), ifc('Gi0/2', '192.168.1.1', M24), o('1.1.1.1')].join('\n'),
      R2: [ifc('Gi0/0', '10.0.12.2', M30), ifc('Gi0/1', '10.0.23.1', M30), o('2.2.2.2')].join('\n'),
      R3: [ifc('Gi0/0', '10.0.23.2', M30), ifc('Gi0/1', '10.0.34.1', M30), ifc('Gi0/2', '192.168.3.1', M24), o('3.3.3.3')].join('\n'),
      R4: [ifc('Gi0/0', '10.0.14.2', M30), ifc('Gi0/1', '10.0.34.2', M30), o('4.4.4.4')].join('\n'),
    } };
  } },
  { name: 'OSPF con enlace serial (costo 64) y ruta por defecto', events: [{ dev: 'R2', port: 'Se0/0/0' }], build() {
    const t = emptyTopology(); const [a, b, c] = ['R1', 'R2', 'R3'].map((n) => R(t, n));
    addLink(t, a, 'Se0/0/0', b, 'Se0/0/0'); addLink(t, b, 'Gi0/0', c, 'Gi0/0'); addLink(t, a, 'Gi0/0', c, 'Gi0/1');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', a, 'Gi0/2'); addLink(t, H(t, 'SRV', '200.0.0.10/24', '200.0.0.1'), 'eth0', b, 'Gi0/2');
    return { t, texts: {
      R1: [ifc('Se0/0/0', '10.1.12.1', M30, 'clock rate 64000'), ifc('Gi0/0', '10.1.13.1', M30, 'ip ospf cost 100'), ifc('Gi0/2', '192.168.1.1', M24), 'router ospf 1\n router-id 1.1.1.1\n passive-interface Gi0/2\n network 10.1.0.0 0.0.255.255 area 0\n network 192.168.1.0 0.0.0.255 area 0'].join('\n'),
      R2: [ifc('Se0/0/0', '10.1.12.2', M30), ifc('Gi0/0', '10.1.23.1', M30), ifc('Gi0/2', '200.0.0.1', M24), 'ip route 0.0.0.0 0.0.0.0 200.0.0.10', 'router ospf 1\n router-id 2.2.2.2\n network 10.1.0.0 0.0.255.255 area 0\n default-information originate'].join('\n'),
      R3: [ifc('Gi0/0', '10.1.23.2', M30), ifc('Gi0/1', '10.1.13.2', M30, 'ip ospf cost 100'), 'router ospf 1\n router-id 3.3.3.3\n network 10.1.0.0 0.0.255.255 area 0'].join('\n'),
    } };
  } },
  { name: 'RIPv2 en cadena de 4 routers', events: [{ dev: 'R2', port: 'Gi0/1' }], build() {
    const t = emptyTopology(); const rs = ['R1', 'R2', 'R3', 'R4'].map((n) => R(t, n));
    for (let i = 0; i < 3; i++) addLink(t, rs[i], 'Gi0/1', rs[i + 1], 'Gi0/0');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', rs[0], 'Gi0/2'); addLink(t, H(t, 'PC4', '192.168.4.10/24', '192.168.4.1'), 'eth0', rs[3], 'Gi0/2');
    const rip = (...n) => `router rip\n version 2\n no auto-summary\n${n.map((x) => ' network ' + x).join('\n')}`;
    return { t, texts: {
      R1: [ifc('Gi0/1', '10.2.12.1', M30), ifc('Gi0/2', '192.168.1.1', M24), rip('10.0.0.0', '192.168.1.0') + '\n passive-interface Gi0/2'].join('\n'),
      R2: [ifc('Gi0/0', '10.2.12.2', M30), ifc('Gi0/1', '10.2.23.1', M30), rip('10.0.0.0')].join('\n'),
      R3: [ifc('Gi0/0', '10.2.23.2', M30), ifc('Gi0/1', '10.2.34.1', M30), rip('10.0.0.0')].join('\n'),
      R4: [ifc('Gi0/0', '10.2.34.2', M30), ifc('Gi0/2', '192.168.4.1', M24), rip('10.0.0.0', '192.168.4.0')].join('\n'),
    } };
  } },
  { name: 'RIPv2 en anillo con default-information originate', events: [{ dev: 'R1', port: 'Gi0/0' }], build() {
    const t = emptyTopology(); const [a, b, c] = ['R1', 'R2', 'R3'].map((n) => R(t, n));
    addLink(t, a, 'Gi0/0', b, 'Gi0/0'); addLink(t, b, 'Gi0/1', c, 'Gi0/0'); addLink(t, c, 'Gi0/1', a, 'Gi0/1');
    addLink(t, H(t, 'SRV', '200.0.0.10/24', '200.0.0.1'), 'eth0', a, 'Gi0/2'); addLink(t, H(t, 'PC2', '192.168.2.10/24', '192.168.2.1'), 'eth0', b, 'Gi0/2');
    return { t, texts: {
      R1: [ifc('Gi0/0', '10.3.12.1', M30), ifc('Gi0/1', '10.3.13.1', M30), ifc('Gi0/2', '200.0.0.1', M24), 'ip route 0.0.0.0 0.0.0.0 200.0.0.10', 'router rip\n version 2\n no auto-summary\n network 10.0.0.0\n default-information originate'].join('\n'),
      R2: [ifc('Gi0/0', '10.3.12.2', M30), ifc('Gi0/1', '10.3.23.1', M30), ifc('Gi0/2', '192.168.2.1', M24), 'router rip\n version 2\n no auto-summary\n network 10.0.0.0\n network 192.168.2.0\n passive-interface Gi0/2'].join('\n'),
      R3: [ifc('Gi0/0', '10.3.23.2', M30), ifc('Gi0/1', '10.3.13.2', M30), 'router rip\n version 2\n no auto-summary\n network 10.0.0.0'].join('\n'),
    } };
  } },
  { name: 'Estáticas: recursiva, por interfaz y flotante', events: [{ dev: 'R1', port: 'Gi0/0' }], build() {
    const t = emptyTopology(); const [a, b, c] = ['R1', 'R2', 'R3'].map((n) => R(t, n));
    addLink(t, a, 'Gi0/0', b, 'Gi0/0'); addLink(t, b, 'Gi0/1', c, 'Gi0/0'); addLink(t, a, 'Gi0/1', c, 'Gi0/1');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', a, 'Gi0/2'); addLink(t, H(t, 'PC3', '192.168.3.10/24', '192.168.3.1'), 'eth0', c, 'Gi0/2');
    return { t, texts: {
      R1: [ifc('Gi0/0', '10.4.12.1', M30), ifc('Gi0/1', '10.4.13.1', M30), ifc('Gi0/2', '192.168.1.1', M24), 'ip route 192.168.3.0 255.255.255.0 10.4.12.2', 'ip route 192.168.3.0 255.255.255.0 10.4.13.2 5', 'ip route 10.4.23.0 255.255.255.252 10.4.12.2'].join('\n'),
      R2: [ifc('Gi0/0', '10.4.12.2', M30), ifc('Gi0/1', '10.4.23.1', M30), 'ip route 192.168.1.0 255.255.255.0 10.4.12.1', 'ip route 192.168.3.0 255.255.255.0 10.4.23.2', 'ip route 10.4.13.0 255.255.255.252 Gi0/0'].join('\n'),
      R3: [ifc('Gi0/0', '10.4.23.2', M30), ifc('Gi0/1', '10.4.13.2', M30), ifc('Gi0/2', '192.168.3.1', M24), 'ip route 0.0.0.0 0.0.0.0 10.4.13.1', 'ip route 192.168.0.0 255.255.0.0 10.4.23.1 10'].join('\n'),
    } };
  } },
  { name: 'LAN con switch, varios hosts y OSPF redistribuyendo estática', events: [{ dev: 'R2', port: 'Gi0/0' }], build() {
    const t = emptyTopology(); const a = R(t, 'R1'), b = R(t, 'R2'); const sw = newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960', name: 'SW1' });
    addLink(t, a, 'Gi0/0', b, 'Gi0/0'); addLink(t, a, 'Gi0/1', sw, 'Gi0/1');
    ['PC1', 'PC2', 'PC3'].forEach((n, i) => addLink(t, H(t, n, `192.168.10.${11 + i}/24`, '192.168.10.1'), 'eth0', sw, `Fa0/${i + 1}`));
    addLink(t, H(t, 'SRV', '172.16.5.10/24', '172.16.5.1'), 'eth0', b, 'Gi0/2');
    return { t, texts: {
      R1: [ifc('Gi0/0', '10.5.12.1', M30), ifc('Gi0/1', '192.168.10.1', M24), 'router ospf 1\n router-id 1.1.1.1\n network 10.5.12.0 0.0.0.3 area 0\n network 192.168.10.0 0.0.0.255 area 0\n passive-interface Gi0/1'].join('\n'),
      R2: [ifc('Gi0/0', '10.5.12.2', M30), ifc('Gi0/2', '172.16.5.1', M24), 'ip route 172.31.0.0 255.255.0.0 172.16.5.10', 'router ospf 1\n router-id 2.2.2.2\n network 10.5.12.0 0.0.0.3 area 0\n network 172.16.5.0 0.0.0.255 area 0\n passive-interface Gi0/2\n redistribute static subnets'].join('\n'),
    } };
  } },
];

// Parámetros que cambian el resultado: ancho de banda, referencia de costo, distancia y caminos máximos
CASES.push(
  { name: 'OSPF: bandwidth, auto-cost reference-bandwidth, maximum-paths 1 y distance', events: [{ dev: 'R1', port: 'Gi0/1' }], build() {
    const t = emptyTopology(); const [a, b, c, d] = ['R1', 'R2', 'R3', 'R4'].map((n) => R(t, n));
    addLink(t, a, 'Gi0/0', b, 'Gi0/0'); addLink(t, b, 'Gi0/1', c, 'Gi0/0'); addLink(t, c, 'Gi0/1', d, 'Gi0/1'); addLink(t, d, 'Gi0/0', a, 'Gi0/1');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', a, 'Gi0/2'); addLink(t, H(t, 'PC3', '192.168.3.10/24', '192.168.3.1'), 'eth0', c, 'Gi0/2');
    const o = (id, more = '') => `router ospf 1\n router-id ${id}\n auto-cost reference-bandwidth 10000\n network 0.0.0.0 255.255.255.255 area 0${more}`;
    return { t, texts: {
      R1: [ifc('Gi0/0', '10.6.12.1', M30, 'bandwidth 100000'), ifc('Gi0/1', '10.6.14.1', M30), ifc('Gi0/2', '192.168.1.1', M24), o('1.1.1.1', '\n passive-interface Gi0/2\n distance 100')].join('\n'),
      R2: [ifc('Gi0/0', '10.6.12.2', M30, 'bandwidth 100000'), ifc('Gi0/1', '10.6.23.1', M30), o('2.2.2.2')].join('\n'),
      R3: [ifc('Gi0/0', '10.6.23.2', M30), ifc('Gi0/1', '10.6.34.1', M30), ifc('Gi0/2', '192.168.3.1', M24), o('3.3.3.3', '\n passive-interface Gi0/2\n maximum-paths 1')].join('\n'),
      R4: [ifc('Gi0/0', '10.6.14.2', M30), ifc('Gi0/1', '10.6.34.2', M30), o('4.4.4.4')].join('\n'),
    } };
  } },
  { name: 'OSPF: hello distinto en un enlace, no se forma esa adyacencia', events: [], build() {
    const t = emptyTopology(); const [a, b, c] = ['R1', 'R2', 'R3'].map((n) => R(t, n));
    addLink(t, a, 'Gi0/0', b, 'Gi0/0'); addLink(t, b, 'Gi0/1', c, 'Gi0/0'); addLink(t, a, 'Gi0/1', c, 'Gi0/1');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', a, 'Gi0/2'); addLink(t, H(t, 'PC3', '192.168.3.10/24', '192.168.3.1'), 'eth0', c, 'Gi0/2');
    const o = (id) => `router ospf 1\n router-id ${id}\n network 0.0.0.0 255.255.255.255 area 0\n passive-interface Gi0/2`;
    return { t, texts: {
      R1: [ifc('Gi0/0', '10.7.12.1', M30, 'ip ospf hello-interval 5'), ifc('Gi0/1', '10.7.13.1', M30, 'ip ospf cost 50'), ifc('Gi0/2', '192.168.1.1', M24), o('1.1.1.1')].join('\n'),
      R2: [ifc('Gi0/0', '10.7.12.2', M30), ifc('Gi0/1', '10.7.23.1', M30), o('2.2.2.2')].join('\n'),
      R3: [ifc('Gi0/0', '10.7.23.2', M30), ifc('Gi0/1', '10.7.13.2', M30, 'ip ospf cost 50'), ifc('Gi0/2', '192.168.3.1', M24), o('3.3.3.3')].join('\n'),
    } };
  } },
);

// EIGRP: NO está en el banco. Se probó contra el eigrpd de FRRouting 8.4 (27/11/2026) y no sirve de referencia:
// ignora el ancho de banda (da 30720 en todos los enlaces) y deja rutas por un enlace caído. Queda para CML.
// El caso se deja armado para cuando haya un EIGRP real con qué compararlo: node test/diff/run.mjs --only EIGRP no lo corre.
export const CASE_EIGRP = { name: 'EIGRP: triángulo con un enlace Fast Ethernet (métrica por ancho de banda y retardo) y caída de enlace',
  events: [{ dev: 'R1', port: 'Gi0/1' }],
  build() {
    const t = emptyTopology(); const r1 = R(t, 'R1'), r2 = R(t, 'R2'), r3 = R(t, 'R3');
    for (const r of [r1, r3]) r.ports.push({ name: 'Fa0/0', defaultName: 'Fa0/0' });
    const M30 = '255.255.255.252', M24 = '255.255.255.0';
    addLink(t, r1, 'Gi0/1', r2, 'Gi0/0'); addLink(t, r2, 'Gi0/1', r3, 'Gi0/0'); addLink(t, r1, 'Fa0/0', r3, 'Fa0/0');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', r1, 'Gi0/2'); addLink(t, H(t, 'PC3', '192.168.3.10/24', '192.168.3.1'), 'eth0', r3, 'Gi0/2');
    const e = (...n) => `router eigrp 10\n no auto-summary\n${n.map((x) => ' network ' + x).join('\n')}`;
    return { t, texts: {
      R1: [ifc('Gi0/1', '10.0.12.1', M30), ifc('Fa0/0', '10.0.13.1', M30), ifc('Gi0/2', '192.168.1.1', M24), e('10.0.0.0', '192.168.1.0 0.0.0.255')].join('\n'),
      R2: [ifc('Gi0/0', '10.0.12.2', M30), ifc('Gi0/1', '10.0.23.1', M30), e('10.0.0.0')].join('\n'),
      R3: [ifc('Gi0/0', '10.0.23.2', M30), ifc('Fa0/0', '10.0.13.2', M30), ifc('Gi0/2', '192.168.3.1', M24), e('10.0.0.0', '192.168.3.0 0.0.0.255')].join('\n'),
    } };
  } };
