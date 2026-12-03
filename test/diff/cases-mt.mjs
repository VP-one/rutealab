// Casos MikroTik: la config en sintaxis RouterOS va al parser de RuteáLab y a un CHR real (RouterOS 7 en QEMU).
import { emptyTopology, newDevice, addLink } from '../../src/lab/engine/model.js';
import { R, H, ifc } from './cases.mjs';

const MT = (t, name, model = 'mt-rb4011') => newDevice(t, 'router', { vendor: 'mikrotik', model, name });
const SRV = (t, name, address, gateway, ports) => { const d = newDevice(t, 'server', { name }); d.cfg.mode = 'static'; d.cfg.address = address; d.cfg.gateway = gateway; d.cfg.services = ports; return d; };
const M30 = '255.255.255.252', M24 = '255.255.255.0';

// el firewall «de casa» de RouterOS: entrada solo establecidas + ICMP, forward de la LAN a la WAN, el resto se descarta
const FW = `/ip firewall filter
add chain=input action=accept connection-state=established,related
add chain=input action=accept protocol=icmp
add chain=input action=drop in-interface=ether1
add chain=forward action=accept connection-state=established,related
add chain=forward action=drop connection-state=invalid
add chain=forward action=accept connection-nat-state=dstnat
add chain=forward action=accept in-interface=ether2 out-interface=ether1
add chain=forward action=drop`;

function home(t, extra = '') {
  const r = MT(t, 'R1'), isp = R(t, 'ISP');
  addLink(t, r, 'ether1', isp, 'Gi0/0');
  addLink(t, H(t, 'PC1', '192.168.88.10/24', '192.168.88.1'), 'eth0', r, 'ether2');
  addLink(t, SRV(t, 'SRV', '8.8.8.8/24', '8.8.8.1', [80]), 'eth0', isp, 'Gi0/1');
  return { r, isp, texts: {
    R1: `/ip address
add address=200.0.0.1/30 interface=ether1
add address=192.168.88.1/24 interface=ether2
/ip route
add dst-address=0.0.0.0/0 gateway=200.0.0.2
${FW}
/ip firewall nat
add chain=srcnat action=masquerade out-interface=ether1
${extra}`,
    ISP: [ifc('Gi0/0', '200.0.0.2', M30), ifc('Gi0/1', '8.8.8.1', M24)].join('\n'),
  } };
}

export const CASES_MT = [
  { name: 'MikroTik: LAN/WAN con masquerade y el firewall de casa', events: [],
    tcp: [{ from: 'PC1', to: '8.8.8.8', port: 80 }, { from: 'SRV', to: '200.0.0.1', port: 22 }, { from: 'PC1', to: '192.168.88.1', port: 22 }],
    build() { const t = emptyTopology(); const { texts } = home(t); return { t, texts }; } },
  { name: 'MikroTik: port-forwarding (dst-nat) a un servidor de la LAN', events: [],
    tcp: [{ from: 'SRV', to: '200.0.0.1', port: 8080 }, { from: 'SRV', to: '200.0.0.1', port: 80 }, { from: 'PC1', to: '8.8.8.8', port: 80 }],
    build() {
      const t = emptyTopology(); const { r, texts } = home(t, 'add chain=dstnat action=dst-nat in-interface=ether1 protocol=tcp dst-port=8080 to-addresses=192.168.88.20 to-ports=80');
      addLink(t, SRV(t, 'WEB', '192.168.88.20/24', '192.168.88.1', [80]), 'eth0', r, 'ether3');
      texts.R1 = texts.R1.replace('add address=192.168.88.1/24 interface=ether2', 'add address=192.168.88.1/24 interface=bridge-lan')
        .replace('/ip address', '/interface bridge\nadd name=bridge-lan\n/interface bridge port\nadd bridge=bridge-lan interface=ether2\nadd bridge=bridge-lan interface=ether3\n/ip address')
        .replace('in-interface=ether2 out-interface=ether1', 'in-interface=bridge-lan out-interface=ether1');
      return { t, texts };
    } },
  { name: 'MikroTik: bridge con VLAN filtering, VLANs ruteadas y una que no puede entrar a la otra', events: [],
    build() {
      const t = emptyTopology(); const r = MT(t, 'R1');
      addLink(t, H(t, 'PC10', '10.0.10.10/24', '10.0.10.1'), 'eth0', r, 'ether2'); addLink(t, H(t, 'PC20', '10.0.20.10/24', '10.0.20.1'), 'eth0', r, 'ether3');
      addLink(t, H(t, 'PC10B', '10.0.10.11/24', '10.0.10.1'), 'eth0', r, 'ether4');
      return { t, texts: { R1: `/interface bridge
add name=br1 vlan-filtering=yes
/interface bridge port
add bridge=br1 interface=ether2 pvid=10
add bridge=br1 interface=ether3 pvid=20
add bridge=br1 interface=ether4 pvid=10
/interface bridge vlan
add bridge=br1 tagged=br1 untagged=ether2,ether4 vlan-ids=10
add bridge=br1 tagged=br1 untagged=ether3 vlan-ids=20
/interface vlan
add name=vlan10 interface=br1 vlan-id=10
add name=vlan20 interface=br1 vlan-id=20
/ip address
add address=10.0.10.1/24 interface=vlan10
add address=10.0.20.1/24 interface=vlan20
/ip firewall filter
add chain=forward action=accept connection-state=established,related
add chain=forward action=drop in-interface=vlan20 out-interface=vlan10` } };
    } },
  { name: 'MikroTik: matriz de permisos entre VLANs con listas de interfaces (pyme de ejemplo)', events: [], build() {
    const t = emptyTopology(); const r = MT(t, 'R1'); const isp = R(t, 'ISP');
    addLink(t, r, 'ether1', isp, 'Gi0/0'); addLink(t, SRV(t, 'SRV', '8.8.8.8/24', '8.8.8.1', []), 'eth0', isp, 'Gi0/1');
    const V = [[100, 'ether2'], [110, 'ether3'], [120, 'ether4'], [130, 'ether5'], [140, 'ether6']];
    for (const [v, p] of V) addLink(t, H(t, `PC${v}`, `10.0.${v}.10/24`, `10.0.${v}.1`), 'eth0', r, p);
    return { t, texts: {
      ISP: [ifc('Gi0/0', '200.0.0.2', M30), ifc('Gi0/1', '8.8.8.1', M24)].join('\n'),
      R1: [`/interface bridge\nadd name=br1 vlan-filtering=yes`, '/interface bridge port', ...V.map(([v, p]) => `add bridge=br1 interface=${p} pvid=${v}`),
        '/interface bridge vlan', ...V.map(([v, p]) => `add bridge=br1 tagged=br1 untagged=${p} vlan-ids=${v}`),
        '/interface vlan', ...V.map(([v]) => `add name=vlan${v} interface=br1 vlan-id=${v}`),
        '/interface list\nadd name=WAN\nadd name=LAN', '/interface list member\nadd list=WAN interface=ether1', ...V.map(([v]) => `add list=LAN interface=vlan${v}`),
        '/ip address\nadd address=200.0.0.1/30 interface=ether1', ...V.map(([v]) => `add address=10.0.${v}.1/24 interface=vlan${v}`),
        '/ip route\nadd dst-address=0.0.0.0/0 gateway=200.0.0.2',
        `/ip firewall filter
add chain=forward action=accept connection-state=established,related
add chain=forward action=drop connection-state=invalid
add chain=forward action=accept in-interface=vlan100 comment="gestion llega a todas"
add chain=forward action=accept in-interface=vlan110 out-interface=vlan140 comment="oficina a servidores"
add chain=forward action=accept in-interface=vlan120 out-interface=vlan140 comment="deposito a servidores"
add chain=forward action=accept in-interface=vlan130 out-interface=vlan140 comment="camaras solo al NVR"
add chain=forward action=accept in-interface-list=LAN out-interface-list=WAN in-interface=!vlan130
add chain=forward action=drop
/ip firewall nat
add chain=srcnat action=masquerade out-interface-list=WAN`].join('\n'),
    } };
  } },
  { name: 'MikroTik: dos WAN en failover (distancia y check-gateway), cae la principal', events: [{ dev: 'ISP1', port: 'Gi0/0' }], build() { return failover(); } },
  { name: 'MikroTik: check-gateway con el cable enchufado pero el ISP sin responder', events: [{ dev: 'ISP1', label: 'ISP1 deja de responder (cable enchufado)', ios: 'access-list 199 deny ip any any\ninterface Gi0/0\n ip access-group 199 in' }], build() { return failover(); } },
];

function failover() {
  {
      const t = emptyTopology(); const r = MT(t, 'R1'); const i1 = R(t, 'ISP1'), i2 = R(t, 'ISP2');
      addLink(t, r, 'ether1', i1, 'Gi0/0'); addLink(t, r, 'ether2', i2, 'Gi0/0');
      addLink(t, H(t, 'PC1', '192.168.88.10/24', '192.168.88.1'), 'eth0', r, 'ether3');
      addLink(t, SRV(t, 'SRV1', '8.8.8.8/24', '8.8.8.1', []), 'eth0', i1, 'Gi0/1'); addLink(t, SRV(t, 'SRV2', '9.9.9.9/24', '9.9.9.1', []), 'eth0', i2, 'Gi0/1');
      // los dos ISP se conocen (como internet): cada uno llega al servidor del otro
      addLink(t, i1, 'Gi0/2', i2, 'Gi0/2');
      return { t, texts: {
        R1: `/ip address
add address=200.0.0.1/30 interface=ether1
add address=201.0.0.1/30 interface=ether2
add address=192.168.88.1/24 interface=ether3
/ip route
add dst-address=0.0.0.0/0 gateway=200.0.0.2 distance=1 check-gateway=ping
add dst-address=0.0.0.0/0 gateway=201.0.0.2 distance=5
/ip firewall nat
add chain=srcnat action=masquerade out-interface=ether1
add chain=srcnat action=masquerade out-interface=ether2`,
        ISP1: [ifc('Gi0/0', '200.0.0.2', M30), ifc('Gi0/1', '8.8.8.1', M24), ifc('Gi0/2', '100.64.0.1', M30), 'ip route 9.9.9.0 255.255.255.0 100.64.0.2', 'ip route 201.0.0.0 255.255.255.252 100.64.0.2'].join('\n'),
        ISP2: [ifc('Gi0/0', '201.0.0.2', M30), ifc('Gi0/1', '9.9.9.1', M24), ifc('Gi0/2', '100.64.0.2', M30), 'ip route 8.8.8.0 255.255.255.0 100.64.0.1', 'ip route 200.0.0.0 255.255.255.252 100.64.0.1'].join('\n'),
      } };
  }
}

// Failover con sondas, como se suele armar una doble WAN: dos sondas (1.1.1.1 y 8.8.8.8) por la WAN principal con rutas /32,
// defaults recursivas con check-gateway, y la WAN de respaldo por DHCP con distancia 5.
// La principal acá es IP fija (el banco no tiene PPPoE: el kernel no trae /dev/ppp); el check-gateway funciona igual.
export const CASE_PROBES = { name: 'MikroTik: failover con sondas recursivas (1.1.1.1 y 8.8.8.8) y respaldo por DHCP',
  events: [{ dev: 'ISP1', port: 'Gi0/1', label: 'ISP1 pierde su salida a internet (su enlace con R1 sigue arriba)' }, { dev: 'ISP1', port: 'Gi0/1', up: true, label: 'vuelve la salida de ISP1' }],
  build() {
    const t = emptyTopology(); const r = MT(t, 'R1'); const i1 = R(t, 'ISP1'), i2 = R(t, 'ISP2'); const net = R(t, 'NET', 'cs-generic');
    const sw = newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960', name: 'SWNET' });
    addLink(t, r, 'ether1', i1, 'Gi0/0'); addLink(t, r, 'ether2', i2, 'Gi0/0'); addLink(t, H(t, 'PC1', '192.168.88.10/24', '192.168.88.1'), 'eth0', r, 'ether3');
    addLink(t, i1, 'Gi0/1', net, 'Gi0/0'); addLink(t, i2, 'Gi0/1', net, 'Gi0/1'); addLink(t, net, 'Gi0/2', sw, 'Gi0/1');
    addLink(t, SRV(t, 'P1', '1.1.1.1/24', '1.1.1.254', []), 'eth0', sw, 'Fa0/1'); addLink(t, SRV(t, 'WEB', '1.1.1.10/24', '1.1.1.254', []), 'eth0', sw, 'Fa0/2');
    addLink(t, SRV(t, 'P2', '8.8.8.8/24', '8.8.8.254', []), 'eth0', net, 'Gi0/3');
    return { t, texts: {
      R1: `/ip address
add address=200.0.0.1/30 interface=ether1
add address=192.168.88.1/24 interface=ether3
/ip dhcp-client
add interface=ether2 add-default-route=yes default-route-distance=5 use-peer-dns=no
/ip route
add dst-address=1.1.1.1/32 gateway=200.0.0.2 scope=10
add dst-address=8.8.8.8/32 gateway=200.0.0.2 scope=10
add dst-address=0.0.0.0/0 gateway=1.1.1.1 target-scope=11 check-gateway=ping distance=1
add dst-address=0.0.0.0/0 gateway=8.8.8.8 target-scope=11 check-gateway=ping distance=2
/ip firewall nat
add chain=srcnat action=masquerade out-interface=ether1
add chain=srcnat action=masquerade out-interface=ether2`,
      ISP1: [ifc('Gi0/0', '200.0.0.2', M30), ifc('Gi0/1', '100.64.1.1', M30), 'ip route 0.0.0.0 0.0.0.0 100.64.1.2'].join('\n'),
      ISP2: [ifc('Gi0/0', '201.0.0.2', M30), ifc('Gi0/1', '100.64.2.1', M30), 'ip route 0.0.0.0 0.0.0.0 100.64.2.2', 'ip dhcp excluded-address 201.0.0.2', 'ip dhcp pool RESPALDO\n network 201.0.0.0 255.255.255.252\n default-router 201.0.0.2'].join('\n'),
      NET: [ifc('Gi0/0', '100.64.1.2', M30), ifc('Gi0/1', '100.64.2.2', M30), ifc('Gi0/2', '1.1.1.254', M24), ifc('Gi0/3', '8.8.8.254', M24), 'ip route 200.0.0.0 255.255.255.252 100.64.1.1', 'ip route 201.0.0.0 255.255.255.252 100.64.2.1'].join('\n'),
    } };
  } };
CASES_MT.push(CASE_PROBES);

// OSPF entre un MikroTik (RouterOS 7) y dos Cisco: el triángulo de Packet Tracer con R1 MikroTik.
// RouterOS no calcula el costo por ancho de banda (vale 1), IOS sí (Gigabit = 1): acá coinciden salvo el enlace de costo 50.
export const CASE_OSPF = { name: 'MikroTik + Cisco: OSPF en triángulo (R1 MikroTik), costo 50 y default originada', events: [{ dev: 'R1', port: 'ether1' }],
  build() {
    const t = emptyTopology(); const r1 = MT(t, 'R1'); const r2 = R(t, 'R2'), r3 = R(t, 'R3');
    addLink(t, r1, 'ether1', r2, 'Gi0/0'); addLink(t, r2, 'Gi0/1', r3, 'Gi0/0'); addLink(t, r1, 'ether2', r3, 'Gi0/1');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', r1, 'ether3'); addLink(t, H(t, 'PC3', '192.168.3.10/24', '192.168.3.1'), 'eth0', r3, 'Gi0/2');
    addLink(t, SRV(t, 'SRV', '8.8.8.8/24', '8.8.8.1', []), 'eth0', r2, 'Gi0/2');
    return { t, texts: {
      R1: `/ip address
add address=10.0.12.1/30 interface=ether1
add address=10.0.13.1/30 interface=ether2
add address=192.168.1.1/24 interface=ether3
/routing ospf instance
add name=default router-id=1.1.1.1
/routing ospf area
add name=backbone area-id=0.0.0.0 instance=default
/routing ospf interface-template
add area=backbone networks=10.0.12.0/30
add area=backbone networks=10.0.13.0/30 cost=50
add area=backbone networks=192.168.1.0/24 passive`,
      R2: [ifc('Gi0/0', '10.0.12.2', M30), ifc('Gi0/1', '10.0.23.2', M30), ifc('Gi0/2', '8.8.8.1', M24), 'router ospf 1\n router-id 2.2.2.2\n passive-interface Gi0/2\n network 10.0.0.0 0.255.255.255 area 0\n default-information originate always'].join('\n'),
      R3: [ifc('Gi0/0', '10.0.23.1', M30), ifc('Gi0/1', '10.0.13.2', M30, 'ip ospf cost 50'), ifc('Gi0/2', '192.168.3.1', M24), 'router ospf 1\n router-id 3.3.3.3\n passive-interface Gi0/2\n network 10.0.0.0 0.255.255.255 area 0\n network 192.168.3.0 0.0.0.255 area 0'].join('\n'),
    } };
  } };
CASES_MT.push(CASE_OSPF);

// DHCP server de RouterOS repartiendo a PCs (bridge de LAN, pool, network con gateway y DNS)
export const CASE_DHCP = { name: 'MikroTik: DHCP server en el bridge de la LAN, dos PCs por DHCP y masquerade', events: [],
  build() {
    const t = emptyTopology(); const r = MT(t, 'R1'), isp = R(t, 'ISP');
    addLink(t, r, 'ether1', isp, 'Gi0/0'); addLink(t, SRV(t, 'SRV', '8.8.8.8/24', '8.8.8.1', [80]), 'eth0', isp, 'Gi0/1');
    for (const [n, p] of [['PC1', 'ether2'], ['PC2', 'ether3']]) { const d = newDevice(t, 'pc', { name: n }); d.cfg.mode = 'dhcp'; addLink(t, d, 'eth0', r, p); }
    addLink(t, H(t, 'IMP', '192.168.88.5/24', '192.168.88.1'), 'eth0', r, 'ether4');
    return { t, texts: {
      R1: `/interface bridge
add name=bridge-lan
/interface bridge port
add bridge=bridge-lan interface=ether2
add bridge=bridge-lan interface=ether3
add bridge=bridge-lan interface=ether4
/ip address
add address=200.0.0.1/30 interface=ether1
add address=192.168.88.1/24 interface=bridge-lan
/ip pool
add name=lan ranges=192.168.88.100-192.168.88.110
/ip dhcp-server
add name=dhcp1 interface=bridge-lan address-pool=lan
/ip dhcp-server network
add address=192.168.88.0/24 gateway=192.168.88.1 dns-server=192.168.88.1
/ip route
add dst-address=0.0.0.0/0 gateway=200.0.0.2
/ip firewall nat
add chain=srcnat action=masquerade out-interface=ether1`,
      ISP: [ifc('Gi0/0', '200.0.0.2', M30), ifc('Gi0/1', '8.8.8.1', M24)].join('\n'),
    } };
  } };
CASES_MT.push(CASE_DHCP);

// PPPoE como el de un proveedor de fibra: otro CHR hace de proveedor (pppoe-server + /ppp secret + pool); el cliente arma la default
// y la sesión, y el masquerade sale con la IP que le dio el servidor. Después se cambia la clave y la sesión no levanta.
export const CASE_PPPOE = { name: 'MikroTik ↔ MikroTik: PPPoE (servidor del proveedor con pool), masquerade y clave incorrecta',
  events: [{ dev: 'R1', label: 'R1 con la clave PPPoE incorrecta', ros: '/interface pppoe-client set pppoe-out1 password=otra' },
    { dev: 'R1', label: 'R1 vuelve a la clave correcta', ros: '/interface pppoe-client set pppoe-out1 password=clave1' }],
  build() {
    const t = emptyTopology(); const r = MT(t, 'R1'), isp = MT(t, 'ISP', 'mt-hex');
    addLink(t, r, 'ether1', isp, 'ether1');
    addLink(t, H(t, 'PC1', '192.168.88.10/24', '192.168.88.1'), 'eth0', r, 'ether2');
    addLink(t, SRV(t, 'SRV', '8.8.8.8/24', '8.8.8.1', [80]), 'eth0', isp, 'ether2');
    return { t, texts: {
      R1: `/interface pppoe-client
add name=pppoe-out1 interface=ether1 user=cliente1 password=clave1 add-default-route=yes disabled=no
/ip address
add address=192.168.88.1/24 interface=ether2
/ip firewall nat
add chain=srcnat action=masquerade out-interface=pppoe-out1`,
      ISP: `/ip address
add address=8.8.8.1/24 interface=ether2
/ip pool
add name=clientes ranges=100.64.0.10-100.64.0.50
/ppp profile
add name=isp local-address=100.64.0.1 remote-address=clientes
/ppp secret
add name=cliente1 password=clave1 service=pppoe profile=isp
/interface pppoe-server server
add service-name=fibra interface=ether1 default-profile=isp disabled=no`,
    } };
  } };
CASES_MT.push(CASE_PPPOE);

// Doble WAN de una pyme: el proveedor principal por PPPoE (sondas 1.1.1.1 y 8.8.8.8 por la sesión) y el de respaldo por
// DHCP con distancia 5. El principal es un CHR con pppoe-server; se corta primero su salida y después la sesión misma.
export const CASE_PPPOE_FO = { name: 'MikroTik: PPPoE principal con sondas y DHCP de respaldo (doble WAN)',
  events: [{ dev: 'ISP1', port: 'ether2', label: 'el ISP principal pierde internet (la sesión PPPoE sigue arriba)' }, { dev: 'ISP1', port: 'ether2', up: true, label: 'vuelve internet en el ISP principal' },
    { dev: 'ISP1', port: 'ether1', label: 'se cae la sesión PPPoE (cable de la ONT)' }, { dev: 'ISP1', port: 'ether1', up: true, label: 'vuelve la sesión PPPoE' }],
  build() {
    const t = emptyTopology(); const r = MT(t, 'R1'); const i1 = MT(t, 'ISP1', 'mt-hex'), i2 = R(t, 'ISP2'); const net = R(t, 'NET', 'cs-generic');
    const sw = newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960', name: 'SWNET' });
    addLink(t, r, 'ether1', i1, 'ether1'); addLink(t, r, 'ether2', i2, 'Gi0/0'); addLink(t, H(t, 'PC1', '192.168.88.10/24', '192.168.88.1'), 'eth0', r, 'ether3');
    addLink(t, i1, 'ether2', net, 'Gi0/0'); addLink(t, i2, 'Gi0/1', net, 'Gi0/1'); addLink(t, net, 'Gi0/2', sw, 'Gi0/1');
    addLink(t, SRV(t, 'P1', '1.1.1.1/24', '1.1.1.254', []), 'eth0', sw, 'Fa0/1'); addLink(t, SRV(t, 'WEB', '1.1.1.10/24', '1.1.1.254', []), 'eth0', sw, 'Fa0/2');
    addLink(t, SRV(t, 'P2', '8.8.8.8/24', '8.8.8.254', []), 'eth0', net, 'Gi0/3');
    return { t, texts: {
      R1: `/interface pppoe-client
add name=pppoe-out1 interface=ether1 user=cliente@isp-ejemplo password=clave1 add-default-route=no disabled=no
/ip address
add address=192.168.88.1/24 interface=ether3
/ip dhcp-client
add interface=ether2 add-default-route=yes default-route-distance=5 use-peer-dns=no
/ip route
add dst-address=1.1.1.1/32 gateway=pppoe-out1 scope=10
add dst-address=8.8.8.8/32 gateway=pppoe-out1 scope=10
add dst-address=0.0.0.0/0 gateway=1.1.1.1 target-scope=11 check-gateway=ping distance=1
add dst-address=0.0.0.0/0 gateway=8.8.8.8 target-scope=11 check-gateway=ping distance=2
/ip firewall nat
add chain=srcnat action=masquerade out-interface=pppoe-out1
add chain=srcnat action=masquerade out-interface=ether2`,
      ISP1: `/ip address
add address=100.64.1.1/30 interface=ether2
/ip pool
add name=clientes ranges=203.0.113.33
/ppp profile
add name=fibra local-address=203.0.113.1 remote-address=clientes
/ppp secret
add name=cliente@isp-ejemplo password=clave1 service=pppoe profile=fibra
/interface pppoe-server server
add service-name=fibra interface=ether1 default-profile=fibra disabled=no
/ip route
add dst-address=0.0.0.0/0 gateway=100.64.1.2`,
      ISP2: [ifc('Gi0/0', '201.0.0.2', M30), ifc('Gi0/1', '100.64.2.1', M30), 'ip route 0.0.0.0 0.0.0.0 100.64.2.2', 'ip dhcp excluded-address 201.0.0.2', 'ip dhcp pool RESPALDO\n network 201.0.0.0 255.255.255.252\n default-router 201.0.0.2'].join('\n'),
      NET: [ifc('Gi0/0', '100.64.1.2', M30), ifc('Gi0/1', '100.64.2.2', M30), ifc('Gi0/2', '1.1.1.254', M24), ifc('Gi0/3', '8.8.8.254', M24), 'ip route 203.0.113.0 255.255.255.0 100.64.1.1', 'ip route 201.0.0.0 255.255.255.252 100.64.2.1'].join('\n'),
    } };
  } };
CASES_MT.push(CASE_PPPOE_FO);

// VRRP entre dos MikroTik: gateway virtual en la LAN y en la WAN. Primero cae solo la LAN del master (queda a medias:
// la ida entra por R2 y la vuelta sigue yendo a R1), después cae también su WAN y R2 toma todo; al volver, R1 recupera (preempt).
const sw0 = (t, name) => newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960', name });
export const CASE_VRRP = { name: 'MikroTik: VRRP en LAN y WAN entre dos routers, falla parcial, caída total y preempt',
  events: [{ dev: 'R1', port: 'ether2', label: 'R1 pierde la LAN (la WAN sigue con él)' }, { dev: 'R1', port: 'ether1', label: 'R1 pierde también la WAN' },
    { dev: 'R1', port: 'ether2', up: true, label: 'vuelve la LAN de R1' }, { dev: 'R1', port: 'ether1', up: true, label: 'vuelve la WAN de R1 (preempt)' }],
  build() {
    const t = emptyTopology(); const r1 = MT(t, 'R1'), r2 = MT(t, 'R2'); const swl = sw0(t, 'SWL'), sww = sw0(t, 'SWW');
    addLink(t, H(t, 'PC1', '192.168.88.10/24', '192.168.88.1'), 'eth0', swl, 'Fa0/1'); addLink(t, r1, 'ether2', swl, 'Fa0/2'); addLink(t, r2, 'ether2', swl, 'Fa0/3');
    addLink(t, SRV(t, 'SRV', '10.0.0.10/24', '10.0.0.1', [80]), 'eth0', sww, 'Fa0/1'); addLink(t, r1, 'ether1', sww, 'Fa0/2'); addLink(t, r2, 'ether1', sww, 'Fa0/3');
    const cfg = (me, prio) => `/interface vrrp
add name=vrrp-lan interface=ether2 vrid=10 priority=${prio}
add name=vrrp-wan interface=ether1 vrid=20 priority=${prio}
/ip address
add address=192.168.88.${me}/24 interface=ether2
add address=10.0.0.${me}/24 interface=ether1
add address=192.168.88.1/32 interface=vrrp-lan
add address=10.0.0.1/32 interface=vrrp-wan`;
    return { t, texts: { R1: cfg(2, 200), R2: cfg(3, 100) } };
  } };
CASES_MT.push(CASE_VRRP);

// eBGP entre tres sistemas autónomos: R1 MikroTik (AS 65001), R2 y R3 Cisco (AS 65002 y 65003, FRRouting).
// R1 anuncia con address-list (una de las redes no existe en su tabla), R2 con «network», R3 redistribuye conectadas.
export const CASE_BGP = { name: 'MikroTik + Cisco: eBGP entre tres AS (network, address-list y redistribute) y caída de un enlace',
  events: [{ dev: 'R1', port: 'ether2' }, { dev: 'R1', port: 'ether2', up: true }],
  build() {
    const t = emptyTopology(); const r1 = MT(t, 'R1'); const r2 = R(t, 'R2'), r3 = R(t, 'R3');
    addLink(t, r1, 'ether1', r2, 'Gi0/0'); addLink(t, r1, 'ether2', r3, 'Gi0/0'); addLink(t, r2, 'Gi0/1', r3, 'Gi0/1');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', r1, 'ether3'); addLink(t, H(t, 'PC2', '192.168.2.10/24', '192.168.2.1'), 'eth0', r2, 'Gi0/2');
    addLink(t, SRV(t, 'SRV', '8.8.8.8/24', '8.8.8.1', []), 'eth0', r3, 'Gi0/2');
    return { t, texts: {
      R1: `/ip address
add address=10.0.12.1/30 interface=ether1
add address=10.0.13.1/30 interface=ether2
add address=192.168.1.1/24 interface=ether3
/ip firewall address-list
add list=bgp-net address=192.168.1.0/24
add list=bgp-net address=172.16.0.0/16
/routing bgp instance
add name=bgp1 as=65001 router-id=1.1.1.1
/routing bgp connection
add name=to-r2 instance=bgp1 remote.address=10.0.12.2 remote.as=65002 local.role=ebgp output.network=bgp-net
add name=to-r3 instance=bgp1 remote.address=10.0.13.2 remote.as=65003 local.role=ebgp output.network=bgp-net`,
      R2: [ifc('Gi0/0', '10.0.12.2', M30), ifc('Gi0/1', '10.0.23.1', M30), ifc('Gi0/2', '192.168.2.1', M24), 'router bgp 65002\n bgp router-id 2.2.2.2\n neighbor 10.0.12.1 remote-as 65001\n neighbor 10.0.23.2 remote-as 65003\n network 192.168.2.0 mask 255.255.255.0'].join('\n'),
      R3: [ifc('Gi0/0', '10.0.13.2', M30), ifc('Gi0/1', '10.0.23.2', M30), ifc('Gi0/2', '8.8.8.1', M24), 'router bgp 65003\n bgp router-id 3.3.3.3\n neighbor 10.0.13.1 remote-as 65001\n neighbor 10.0.23.1 remote-as 65002\n redistribute connected'].join('\n'),
    } };
  } };
CASES_MT.push(CASE_BGP);

// iBGP dentro del AS 65002 con OSPF debajo: R4 aprende la red de R1 por iBGP con el next-hop original (10.0.12.1),
// que resuelve por OSPF a través de R2. Después R2 pasa a next-hop-self.
export const CASE_IBGP = { name: 'MikroTik + Cisco: eBGP hacia un AS con iBGP adentro (next-hop recursivo por OSPF y next-hop-self)',
  events: [{ dev: 'R2', label: 'R2 con next-hop-self hacia R4', ios: 'router bgp 65002\n neighbor 10.0.24.2 next-hop-self' }],
  build() {
    const t = emptyTopology(); const r1 = MT(t, 'R1'); const r2 = R(t, 'R2'), r4 = R(t, 'R4');
    addLink(t, r1, 'ether1', r2, 'Gi0/0'); addLink(t, r2, 'Gi0/1', r4, 'Gi0/0');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', r1, 'ether3'); addLink(t, H(t, 'PC4', '192.168.4.10/24', '192.168.4.1'), 'eth0', r4, 'Gi0/2');
    return { t, texts: {
      R1: `/ip address
add address=10.0.12.1/30 interface=ether1
add address=192.168.1.1/24 interface=ether3
/routing bgp instance
add name=bgp1 as=65001 router-id=1.1.1.1
/routing bgp connection
add name=to-r2 instance=bgp1 remote.address=10.0.12.2 remote.as=65002 local.role=ebgp output.redistribute=connected`,
      R2: [ifc('Gi0/0', '10.0.12.2', M30), ifc('Gi0/1', '10.0.24.1', M30), 'router ospf 1\n router-id 2.2.2.2\n passive-interface Gi0/0\n network 10.0.0.0 0.255.255.255 area 0', 'router bgp 65002\n bgp router-id 2.2.2.2\n neighbor 10.0.12.1 remote-as 65001\n neighbor 10.0.24.2 remote-as 65002'].join('\n'),
      R4: [ifc('Gi0/0', '10.0.24.2', M30), ifc('Gi0/2', '192.168.4.1', M24), 'router ospf 1\n router-id 4.4.4.4\n network 10.0.0.0 0.255.255.255 area 0', 'router bgp 65002\n bgp router-id 4.4.4.4\n neighbor 10.0.24.1 remote-as 65002\n network 192.168.4.0 mask 255.255.255.0'].join('\n'),
    } };
  } };
CASES_MT.push(CASE_IBGP);

// WireGuard entre dos sitios MikroTik a través de «internet» (un Cisco). Claves de prueba, solo para el banco.
// R1 tiene endpoint y keepalive; R2 solo espera. Después R2 deja de aceptar el UDP en input y, por último, se le
// saca la LAN de R1 del allowed-address (WireGuard descarta lo que llega con ese origen).
const WG1 = { priv: 'iH8GFBlWd4aOHta98PYAu0zq3O7elAWakl/o+LJo8Wk=', pub: 'tNteTu64Bjh0gdTgbUjgsoH/sd+pUzi1akg4hNFj2T8=' };
const WG2 = { priv: 'wNohoRqPZG09edl36iiFr1K4FveAPJj+0JQnV3iJnEQ=', pub: 'tdAXiyvfBk9ZDzKrJ3Br+ZeTremwsqJieP8xBRz/XGc=' };
export const CASE_WG = { name: 'MikroTik ↔ MikroTik: WireGuard entre dos sitios por internet, firewall del UDP y allowed-address',
  events: [{ dev: 'R2', label: 'R2 descarta el UDP 13231 en input', ros: '/ip firewall filter add chain=input action=drop protocol=udp dst-port=13231 in-interface=ether1' },
    { dev: 'R2', label: 'R2 vuelve a aceptar el UDP', ros: '/ip firewall filter remove [find chain=input]' },
    { dev: 'R2', label: 'R2 saca la LAN de R1 del allowed-address', ros: '/interface wireguard peers set [find interface=wg1] allowed-address=10.10.10.1/32' }],
  build() {
    const t = emptyTopology(); const r1 = MT(t, 'R1'), r2 = MT(t, 'R2'); const isp = R(t, 'INET');
    addLink(t, r1, 'ether1', isp, 'Gi0/0'); addLink(t, r2, 'ether1', isp, 'Gi0/1');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', r1, 'ether2'); addLink(t, H(t, 'PC2', '192.168.2.10/24', '192.168.2.1'), 'eth0', r2, 'ether2');
    const site = (me, wan, lan, k, peer, peerLan, endpoint) => `/interface wireguard
add name=wg1 listen-port=13231 private-key="${k.priv}"
/interface wireguard peers
add interface=wg1 public-key="${peer.pub}" allowed-address=10.10.10.${3 - me}/32,${peerLan}${endpoint ? ` endpoint-address=${endpoint} endpoint-port=13231 persistent-keepalive=10s` : ''}
/ip address
add address=${wan}/30 interface=ether1
add address=${lan}/24 interface=ether2
add address=10.10.10.${me}/30 interface=wg1
/ip route
add dst-address=0.0.0.0/0 gateway=${wan.replace(/\d+$/, (x) => Number(x) + 1)}
add dst-address=${peerLan} gateway=wg1`;
    return { t, texts: {
      R1: site(1, '200.0.0.1', '192.168.1.1', WG1, WG2, '192.168.2.0/24', '201.0.0.1'),
      R2: site(2, '201.0.0.1', '192.168.2.1', WG2, WG1, '192.168.1.0/24', null),
      INET: [ifc('Gi0/0', '200.0.0.2', M30), ifc('Gi0/1', '201.0.0.2', M30)].join('\n'),
    } };
  } };
CASES_MT.push(CASE_WG);

// IPv6 entre tres MikroTik (el kernel del banco no tiene IPv6, así que también los «hosts» son los propios routers):
// direcciones globales, rutas estáticas y default, ping de punta a punta; después R2 deja de reenviar IPv6.
export const CASE_V6 = { name: 'MikroTik: IPv6 con rutas estáticas entre tres routers y forward apagado en el del medio',
  v6: { pings: [['R1', '2001:db8:3::1'], ['R3', '2001:db8:1::1'], ['R1', '2001:db8:23::3'], ['R1', '2001:db8:99::1']] },
  events: [{ dev: 'R2', label: 'R2 con /ipv6 settings forward=no', ros: '/ipv6 settings set forward=no' }, { dev: 'R2', label: 'R2 vuelve a reenviar IPv6', ros: '/ipv6 settings set forward=yes' }],
  build() {
    const t = emptyTopology(); const r1 = MT(t, 'R1'), r2 = MT(t, 'R2'), r3 = MT(t, 'R3');
    addLink(t, r1, 'ether1', r2, 'ether1'); addLink(t, r2, 'ether2', r3, 'ether1');
    return { t, texts: {
      R1: `/interface bridge
add name=lan
/ipv6 address
add address=2001:db8:12::1/64 interface=ether1 advertise=no
add address=2001:db8:1::1/64 interface=lan advertise=no
/ipv6 route
add dst-address=::/0 gateway=2001:db8:12::2`,
      R2: `/ipv6 address
add address=2001:db8:12::2/64 interface=ether1 advertise=no
add address=2001:db8:23::2/64 interface=ether2 advertise=no
/ipv6 route
add dst-address=2001:db8:1::/64 gateway=2001:db8:12::1
add dst-address=2001:db8:3::/64 gateway=2001:db8:23::3`,
      R3: `/interface bridge
add name=lan
/ipv6 address
add address=2001:db8:23::3/64 interface=ether1 advertise=no
add address=2001:db8:3::1/64 interface=lan advertise=no
/ipv6 route
add dst-address=::/0 gateway=2001:db8:23::2`,
    } };
  } };
CASES_MT.push(CASE_V6);
