// Escenarios listos para arrancar
import { emptyTopology, newDevice, addLink, findDev } from './engine/model.js';
import { IOS } from './parsers/ios.js';
const ios = (t, d, text) => new IOS(t, d, {}).importText(text);

const R = (o) => ({ chain: 'forward', action: 'accept', ...o });

// Pyme de ejemplo (inventada): oficina, depósito, cámaras, servidores y dos Wi-Fi, con un firewall entre VLANs
// y dos proveedores (PPPoE principal y DHCP de respaldo) con sondas. Las IPs públicas son de documentación (RFC 5737).
function pyme() {
  const t = emptyTopology('Pyme: 7 VLANs, firewall entre VLANs y doble WAN');
  const r = newDevice(t, 'router', { vendor: 'mikrotik', model: 'mt-rb5009', name: 'R-BORDE', x: 520, y: 150 });
  const isp1 = newDevice(t, 'isp', { name: 'ISP-PPPoE', x: 380, y: 30 });
  Object.assign(isp1.cfg, { name: 'ISP principal (PPPoE)', mode: 'pppoe', network: '203.0.113.0/24', gateway: '203.0.113.1', clientIp: '203.0.113.50', pppoeUser: 'cliente@isp-ejemplo' });
  const isp2 = newDevice(t, 'isp', { name: 'ISP-DHCP', x: 660, y: 30 });
  Object.assign(isp2.cfg, { name: 'ISP respaldo (DHCP)', mode: 'dhcp', network: '198.51.100.0/30', gateway: '198.51.100.1', clientIp: '198.51.100.2' });
  const tp = newDevice(t, 'switch', { vendor: 'tplink', name: 'SW-OFICINA', x: 230, y: 300 });
  const cat = newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960', name: 'SW-DEPOSITO', x: 620, y: 320 });
  const ap = newDevice(t, 'ap', { name: 'AP-WIFI', x: 900, y: 300 });
  addLink(t, r, 'ether1', isp1, 'eth0');
  addLink(t, r, 'ether2', isp2, 'eth0');
  addLink(t, r, 'ether3', tp, 'Gi1/0/1');
  addLink(t, r, 'ether4', cat, 'Fa0/1');
  addLink(t, r, 'ether5', ap, 'eth0');

  const c = r.cfg;
  c.bridges.push({ name: 'bridge1', vlanFiltering: true, pvid: 1 });
  c.bridgePorts.push({ bridge: 'bridge1', iface: 'ether3', pvid: 1 }, { bridge: 'bridge1', iface: 'ether4', pvid: 1000 }, { bridge: 'bridge1', iface: 'ether5', pvid: 1 });
  const vl = { 100: 'GESTION', 110: 'OFICINA', 120: 'DEPOSITO', 130: 'CAMARAS', 140: 'SERVIDORES', 150: 'WIFI-STAFF', 160: 'WIFI-INVITADOS' };
  const trunks = { 100: ['ether3', 'ether4', 'ether5'], 110: ['ether3'], 120: ['ether4'], 130: ['ether4'], 140: ['ether3'], 150: ['ether5'], 160: ['ether5'] };
  const noDhcp = [130, 140]; // cámaras y servidores van con IP fija
  for (const [id, name] of Object.entries(vl)) {
    const n = Number(id);
    c.bridgeVlans.push({ bridge: 'bridge1', vlanIds: [n], tagged: ['bridge1', ...trunks[n]], untagged: [] });
    c.vlans.push({ name: `vlan${n}`, vlanId: n, iface: 'bridge1', comment: name });
    c.addresses.push({ address: `10.0.${n}.1/24`, iface: `vlan${n}` });
    if (!noDhcp.includes(n)) {
      c.pools.push({ name: `pool${n}`, ranges: `10.0.${n}.100-10.0.${n}.200` });
      c.dhcpServers.push({ name: `dhcp${n}`, iface: `vlan${n}`, pool: `pool${n}` });
      c.dhcpNetworks.push({ address: `10.0.${n}.0/24`, gateway: `10.0.${n}.1`, dns: `10.0.${n}.1` });
    }
  }
  c.lists.push({ name: 'WAN' }, { name: 'LAN' }, { name: 'INTERNET' });
  c.listMembers.push({ list: 'WAN', iface: 'pppoe-out1' }, { list: 'WAN', iface: 'ether2' });
  for (const n of Object.keys(vl)) c.listMembers.push({ list: 'LAN', iface: `vlan${n}` });
  for (const n of [100, 110, 120, 140, 150, 160]) c.listMembers.push({ list: 'INTERNET', iface: `vlan${n}` }); // las cámaras no salen a internet
  c.pppoe.push({ name: 'pppoe-out1', iface: 'ether1', user: 'cliente@isp-ejemplo', password: '****', addDefaultRoute: false, distance: 1 });
  c.dhcpClients.push({ iface: 'ether2', addDefaultRoute: false, distance: 5 });
  c.routes.push(
    { dst: '9.9.9.9/32', gateway: 'pppoe-out1', scope: 10, comment: 'sonda ISP principal' },
    { dst: '0.0.0.0/0', gateway: '9.9.9.9', distance: 1, checkGateway: 'ping', targetScope: 11, comment: 'default por ISP principal' },
    { dst: '1.0.0.1/32', gateway: '198.51.100.1', scope: 10, comment: 'sonda ISP respaldo' },
    { dst: '0.0.0.0/0', gateway: '1.0.0.1', distance: 2, checkGateway: 'ping', targetScope: 11, comment: 'default por ISP respaldo' },
  );
  c.filter.push(
    { chain: 'input', action: 'accept', connectionState: 'established,related', comment: 'input: established/related' },
    { chain: 'input', action: 'accept', protocol: 'icmp', comment: 'input: ICMP' },
    { chain: 'input', action: 'accept', inInterfaceList: 'LAN', protocol: 'udp', dstPort: '53', comment: 'input: DNS desde la LAN' },
    { chain: 'input', action: 'accept', inInterface: 'vlan100', comment: 'input: administración solo desde GESTION' },
    { chain: 'input', action: 'drop', comment: 'input: todo lo demás' },
    R({ connectionState: 'established,related', comment: 'established/related' }),
    R({ action: 'drop', connectionState: 'invalid', comment: 'invalid' }),
    R({ inInterface: 'vlan100', comment: 'GESTION llega a todas' }),
    R({ inInterface: 'vlan110', outInterface: 'vlan140', comment: 'OFICINA → SERVIDORES' }),
    R({ inInterface: 'vlan120', outInterface: 'vlan140', comment: 'DEPOSITO → SERVIDORES' }),
    R({ inInterface: 'vlan150', outInterface: 'vlan140', comment: 'WIFI-STAFF → SERVIDORES' }),
    R({ inInterface: 'vlan130', outInterface: 'vlan140', comment: 'CAMARAS → NVR (SERVIDORES)' }),
    R({ inInterfaceList: 'INTERNET', outInterfaceList: 'WAN', comment: 'salida a internet (sin cámaras)' }),
    R({ action: 'drop', comment: 'todo lo demás' }),
  );
  c.nat.push({ chain: 'srcnat', action: 'masquerade', outInterfaceList: 'WAN', comment: 'NAT a internet' });
  c.dns = { servers: ['9.9.9.9', '1.0.0.1'], allowRemote: true, static: [{ name: 'archivos.local', address: '10.0.140.10' }, { name: 'nvr.local', address: '10.0.140.20' }] };

  // TP-Link: gestión, oficina y servidores
  const tpc = tp.cfg;
  tpc.vlans.push({ id: 100, name: 'GESTION' }, { id: 110, name: 'OFICINA' }, { id: 140, name: 'SERVIDORES' });
  tpc.ports['Gi1/0/1'] = { mode: 'trunk', native: 1, allowed: '100,110,140', description: 'a R-BORDE ether3' };
  tpc.ports['Gi1/0/2'] = { mode: 'access', access: 100 };
  for (let i = 3; i <= 20; i++) tpc.ports[`Gi1/0/${i}`] = { mode: 'access', access: 110 };
  for (let i = 23; i <= 24; i++) tpc.ports[`Gi1/0/${i}`] = { mode: 'access', access: 140, description: 'servidores' };
  tpc.svis.push({ vlan: 100, address: '10.0.100.252/24' }); tpc.defaultGateway = '10.0.100.1';
  // Cisco: depósito y cámaras (puertos protegidos: las cámaras no se ven entre sí)
  const cc = cat.cfg;
  cc.vlans.push({ id: 100, name: 'GESTION' }, { id: 120, name: 'DEPOSITO' }, { id: 130, name: 'CAMARAS' }, { id: 1000, name: 'NATIVA' });
  cc.ports['Fa0/1'] = { mode: 'trunk', native: 1000, allowed: '100,120,130', description: 'a R-BORDE ether4' };
  for (let i = 2; i <= 12; i++) cc.ports[`Fa0/${i}`] = { mode: 'access', access: 120 };
  for (let i = 13; i <= 20; i++) cc.ports[`Fa0/${i}`] = { mode: 'access', access: 130, protected: true };
  cc.ports['Fa0/24'] = { mode: 'access', access: 1, shutdown: true };
  cc.svis.push({ vlan: 100, address: '10.0.100.253/24' }); cc.defaultGateway = '10.0.100.1';
  // AP
  ap.cfg.vlans.push({ id: 100, name: 'GESTION' }, { id: 150, name: 'WIFI-STAFF' }, { id: 160, name: 'WIFI-INVITADOS' });
  ap.cfg.ports.eth0 = { mode: 'trunk', native: 1, allowed: '100,150,160' };
  ap.cfg.ports.wlan1 = { mode: 'access', access: 150, ssid: 'Staff' };
  ap.cfg.ports.wlan2 = { mode: 'access', access: 160, ssid: 'Invitados' };
  ap.cfg.svis.push({ vlan: 100, address: '10.0.100.251/24' }); ap.cfg.defaultGateway = '10.0.100.1';

  const host = (type, name, x, y, sw, port, extra = {}, model) => { const h = newDevice(t, type, { name, x, y, model }); Object.assign(h.cfg, extra); addLink(t, h, 'eth0', sw, port); return h; };
  const fixed = (ip, n) => ({ mode: 'static', address: `${ip}/24`, gateway: `10.0.${n}.1`, dns: [`10.0.${n}.1`] });
  host('pc', 'PC-GESTION', 50, 450, tp, 'Gi1/0/2');
  host('pc', 'PC-OFICINA1', 150, 490, tp, 'Gi1/0/3');
  host('pc', 'PC-OFICINA2', 250, 500, tp, 'Gi1/0/4');
  host('server', 'SRV-ARCHIVOS', 350, 470, tp, 'Gi1/0/23', { ...fixed('10.0.140.10', 140), services: [22, 445] }, 'srv-files');
  host('server', 'NVR', 450, 440, tp, 'Gi1/0/24', { ...fixed('10.0.140.20', 140), services: [80, 554] }, 'nvr');
  host('pc', 'PC-DEPOSITO1', 560, 490, cat, 'Fa0/2');
  host('pc', 'CAM-1', 660, 490, cat, 'Fa0/13', fixed('10.0.130.11', 130), 'camera');
  host('pc', 'CAM-2', 760, 480, cat, 'Fa0/14', fixed('10.0.130.12', 130), 'camera');
  host('pc', 'NOTEBOOK-STAFF', 870, 460, ap, 'wlan1', {}, 'laptop');
  host('pc', 'CELULAR-INVITADO', 980, 440, ap, 'wlan2', {}, 'mobile');
  return t;
}

function basico() {
  const t = emptyTopology('Básico: router, switch, 2 PCs y un servidor publicado');
  const isp = newDevice(t, 'isp', { name: 'ISP', x: 420, y: 40 });
  const r = newDevice(t, 'router', { vendor: 'mikrotik', name: 'R1', x: 420, y: 170 });
  const sw = newDevice(t, 'switch', { vendor: 'generic', name: 'SW1', x: 420, y: 300 });
  addLink(t, r, 'ether1', isp, 'eth0');
  addLink(t, r, 'ether2', sw, 'p1');
  const c = r.cfg;
  c.addresses.push({ address: '192.168.88.1/24', iface: 'ether2' });
  c.dhcpClients.push({ iface: 'ether1', addDefaultRoute: true, distance: 1 });
  c.pools.push({ name: 'dhcp_pool', ranges: '192.168.88.10-192.168.88.254' });
  c.dhcpServers.push({ name: 'dhcp1', iface: 'ether2', pool: 'dhcp_pool' });
  c.dhcpNetworks.push({ address: '192.168.88.0/24', gateway: '192.168.88.1', dns: '192.168.88.1' });
  c.dns = { servers: ['8.8.8.8'], allowRemote: true, static: [] };
  c.lists.push({ name: 'WAN' }, { name: 'LAN' });
  c.listMembers.push({ list: 'WAN', iface: 'ether1' }, { list: 'LAN', iface: 'ether2' });
  c.filter.push(
    { chain: 'input', action: 'accept', connectionState: 'established,related' },
    { chain: 'input', action: 'drop', inInterfaceList: '!LAN', comment: 'no gestionar desde la WAN' },
    { chain: 'forward', action: 'accept', connectionState: 'established,related' },
    { chain: 'forward', action: 'drop', connectionState: 'new', connectionNatState: '!dstnat', inInterfaceList: 'WAN', comment: 'nada entra de la WAN salvo lo publicado' },
  );
  c.nat.push(
    { chain: 'srcnat', action: 'masquerade', outInterfaceList: 'WAN' },
    { chain: 'dstnat', action: 'dst-nat', inInterface: 'ether1', protocol: 'tcp', dstPort: '8443', toAddresses: '192.168.88.5', toPorts: '443', comment: 'publicar el servidor' },
  );
  const h1 = newDevice(t, 'pc', { name: 'PC1', x: 280, y: 430 }); addLink(t, h1, 'eth0', sw, 'p2');
  const h2 = newDevice(t, 'pc', { name: 'PC2', x: 420, y: 450 }); addLink(t, h2, 'eth0', sw, 'p3');
  const s = newDevice(t, 'server', { name: 'SRV-WEB', x: 560, y: 430, model: 'srv-web' }); addLink(t, s, 'eth0', sw, 'p4');
  Object.assign(s.cfg, { mode: 'static', address: '192.168.88.5/24', gateway: '192.168.88.1', dns: ['192.168.88.1'], services: [22, 80, 443] });
  return t;
}

function ciscoStick() {
  const t = emptyTopology('Cisco: router-on-a-stick con ACL');
  const isp = newDevice(t, 'isp', { name: 'ISP', x: 420, y: 40 });
  const r = newDevice(t, 'router', { vendor: 'cisco', name: 'R-CISCO', x: 420, y: 170 });
  const sw = newDevice(t, 'switch', { vendor: 'cisco', name: 'SW-ACCESO', x: 420, y: 300 });
  addLink(t, r, 'Gi0/1', isp, 'eth0');
  addLink(t, r, 'Gi0/0', sw, 'Fa0/24');
  const c = r.cfg;
  c.ifaces['Gi0/0'] = {};
  c.vlans.push({ name: 'Gi0/0.10', vlanId: 10, iface: 'Gi0/0' }, { name: 'Gi0/0.20', vlanId: 20, iface: 'Gi0/0' });
  c.addresses.push({ address: '10.10.10.1/24', iface: 'Gi0/0.10' }, { address: '10.10.20.1/24', iface: 'Gi0/0.20' });
  c.dhcpClients.push({ iface: 'Gi0/1', addDefaultRoute: true, distance: 254 });
  c.pools.push({ name: 'VLAN10', ranges: '10.10.10.10-10.10.10.254' }, { name: 'VLAN20', ranges: '10.10.20.10-10.10.20.254' });
  c.dhcpServers.push({ name: 'VLAN10', iface: 'Gi0/0.10', pool: 'VLAN10' }, { name: 'VLAN20', iface: 'Gi0/0.20', pool: 'VLAN20' });
  c.dhcpNetworks.push({ address: '10.10.10.0/24', gateway: '10.10.10.1', dns: '8.8.8.8' }, { address: '10.10.20.0/24', gateway: '10.10.20.1', dns: '8.8.8.8' });
  c.acls['BLOQUEO-20'] = [
    { action: 'deny', proto: 'ip', src: '10.10.20.0 0.0.0.255', dst: '10.10.10.0 0.0.0.255' },
    { action: 'permit', proto: 'ip', src: 'any', dst: 'any' },
  ];
  c.aclBind.push({ iface: 'Gi0/0.20', acl: 'BLOQUEO-20', dir: 'in' });
  c.acls.NAT = [{ action: 'permit', proto: 'ip', std: true, src: '10.10.0.0 0.0.255.255' }];
  c.nat.push({ chain: 'srcnat', action: 'masquerade', outInterface: 'Gi0/1', ciscoList: 'NAT', ciscoSide: 'in2out', comment: 'ip nat inside source list NAT interface Gi0/1 overload' });
  c.ciscoNat = { inside: ['Gi0/0.10', 'Gi0/0.20'], outside: ['Gi0/1'] };
  const s = sw.cfg;
  s.vlans.push({ id: 10, name: 'OFICINA' }, { id: 20, name: 'TALLER' });
  s.ports['Fa0/24'] = { mode: 'trunk', native: 1, allowed: '10,20' };
  for (let i = 1; i <= 8; i++) s.ports[`Fa0/${i}`] = { mode: 'access', access: 10 };
  for (let i = 9; i <= 16; i++) s.ports[`Fa0/${i}`] = { mode: 'access', access: 20 };
  const a = newDevice(t, 'pc', { name: 'PC-OFICINA', x: 300, y: 430 }); addLink(t, a, 'eth0', sw, 'Fa0/1');
  const b = newDevice(t, 'pc', { name: 'PC-TALLER', x: 540, y: 430 }); addLink(t, b, 'eth0', sw, 'Fa0/9');
  return t;
}

function ospfTriangle() {
  const t = emptyTopology('OSPF: tres routers en triángulo');
  const pos = [[260, 120], [580, 120], [420, 330]];
  const R = pos.map(([x, y], i) => newDevice(t, 'router', { vendor: 'cisco', model: 'cs-2911', name: `R${i + 1}`, x, y }));
  addLink(t, R[0], 'Gi0/0', R[1], 'Gi0/0');
  addLink(t, R[1], 'Gi0/1', R[2], 'Gi0/1');
  addLink(t, R[0], 'Se0/0/0', R[2], 'Se0/0/0');
  const lanPos = [[110, 120], [730, 120], [420, 470]];
  const ifs = [[['Gi0/0', '10.0.12.1'], ['Se0/0/0', '10.0.13.1']], [['Gi0/0', '10.0.12.2'], ['Gi0/1', '10.0.23.2']], [['Gi0/1', '10.0.23.1'], ['Se0/0/0', '10.0.13.2']]];
  R.forEach((r, i) => {
    const n = i + 1;
    const pc = newDevice(t, 'pc', { name: `PC${n}`, x: lanPos[i][0], y: lanPos[i][1] });
    pc.cfg.mode = 'static'; pc.cfg.address = `192.168.${n}.10/24`; pc.cfg.gateway = `192.168.${n}.1`;
    addLink(t, pc, 'eth0', r, 'Gi0/2');
    ios(t, r, [...ifs[i].map(([p, ip]) => `interface ${p}\n ip address ${ip} 255.255.255.252\n no shutdown`), `interface Gi0/2\n ip address 192.168.${n}.1 255.255.255.0\n no shutdown`,
      `router ospf 1\n router-id ${n}.${n}.${n}.${n}\n passive-interface Gi0/2\n network 10.0.0.0 0.255.255.255 area 0\n network 192.168.${n}.0 0.0.0.255 area 0`].join('\n'));
  });
  return t;
}
function stpTriangle() {
  const t = emptyTopology('STP: triángulo de switches');
  const pos = [[420, 110], [250, 320], [590, 320]];
  const S = pos.map(([x, y], i) => newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960', name: `S${i + 1}`, x, y }));
  addLink(t, S[0], 'Gi0/1', S[1], 'Gi0/1');
  addLink(t, S[1], 'Gi0/2', S[2], 'Gi0/2');
  addLink(t, S[0], 'Gi0/2', S[2], 'Gi0/1');
  ios(t, S[0], 'spanning-tree vlan 1 priority 4096');
  [[1, 120, 450], [2, 720, 450]].forEach(([n, x, y]) => {
    const pc = newDevice(t, 'pc', { name: `PC${n}`, x, y });
    pc.cfg.mode = 'static'; pc.cfg.address = `192.168.1.${n}/24`;
    addLink(t, pc, 'eth0', S[n], 'Fa0/1');
    ios(t, S[n], 'interface Fa0/1\n spanning-tree portfast');
  });
  return t;
}
function multilayer() {
  const t = emptyTopology('Switch multicapa + DHCP relay + NAT');
  const isp = newDevice(t, 'isp', { name: 'ISP', x: 420, y: 40 });
  const r = newDevice(t, 'router', { vendor: 'cisco', model: 'cs-2911', name: 'R-BORDE', x: 420, y: 160 });
  const ml = newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-3560', name: 'MLS-CORE', x: 420, y: 290 });
  addLink(t, r, 'Gi0/1', isp, 'eth0');
  addLink(t, r, 'Gi0/0', ml, 'Gi0/1');
  ios(t, r, `interface Gi0/0\n ip address 10.255.0.1 255.255.255.252\n ip nat inside\n no shutdown\ninterface Gi0/1\n ip address dhcp\n ip nat outside\n no shutdown
ip route 10.0.0.0 255.0.0.0 10.255.0.2
access-list 1 permit 10.0.0.0 0.255.255.255
ip nat inside source list 1 interface Gi0/1 overload
ip dhcp excluded-address 10.0.10.1 10.0.10.9
ip dhcp excluded-address 10.0.20.1 10.0.20.9
ip dhcp pool VENTAS\n network 10.0.10.0 255.255.255.0\n default-router 10.0.10.1\n dns-server 8.8.8.8
ip dhcp pool DEPOSITO\n network 10.0.20.0 255.255.255.0\n default-router 10.0.20.1\n dns-server 8.8.8.8`);
  ios(t, ml, `ip routing\nvlan 10\n name VENTAS\nvlan 20\n name DEPOSITO
interface Gi0/1\n no switchport\n ip address 10.255.0.2 255.255.255.252
interface range Fa0/1 - 12\n switchport mode access\n switchport access vlan 10\n spanning-tree portfast
interface range Fa0/13 - 24\n switchport mode access\n switchport access vlan 20\n spanning-tree portfast
interface Vlan10\n ip address 10.0.10.1 255.255.255.0\n ip helper-address 10.255.0.1\n no shutdown
interface Vlan20\n ip address 10.0.20.1 255.255.255.0\n ip helper-address 10.255.0.1\n no shutdown
ip route 0.0.0.0 0.0.0.0 10.255.0.1`);
  const a = newDevice(t, 'pc', { name: 'PC-VENTAS', x: 300, y: 420 }); addLink(t, a, 'eth0', ml, 'Fa0/1');
  const b = newDevice(t, 'pc', { name: 'PC-DEPOSITO', x: 540, y: 420 }); addLink(t, b, 'eth0', ml, 'Fa0/13');
  return t;
}

export const TEMPLATES = [
  { id: 'pyme', name: 'Pyme: 7 VLANs + firewall + doble WAN', desc: 'Pyme de ejemplo: MikroTik con bridge vlan-filtering, TP-Link, Cisco con cámaras en puertos protegidos, AP con 2 SSID, PPPoE + DHCP con failover recursivo y política entre VLANs.', build: pyme },
  { id: 'basico', name: 'Básico + port-forwarding', desc: 'Router MikroTik, switch, 2 PCs por DHCP y un servidor publicado en el puerto 8443.', build: basico },
  { id: 'mls', name: 'Switch multicapa + DHCP relay + NAT', desc: 'Catalyst 3560 con ip routing y SVIs, uplink ruteado (no switchport) al router de borde, que reparte DHCP por ip helper-address y hace NAT con sobrecarga.', build: multilayer },
  { id: 'ospf', name: 'OSPF: tres routers en triángulo', desc: 'Tres 2911 en área 0, dos enlaces Gigabit y uno serial: OSPF elige el camino por costo y reconverge si cortás un enlace.', build: ospfTriangle },
  { id: 'stp', name: 'STP: triángulo de switches', desc: 'Tres 2960 en bucle: S1 es raíz (prioridad 4096) y un puerto queda en naranja (bloqueado). Cortá un enlace y mirá cómo se reacomoda.', build: stpTriangle },
  { id: 'cisco', name: 'Cisco router-on-a-stick + ACL', desc: 'Subinterfaces 802.1Q, DHCP en el router y una ACL que impide que la VLAN 20 llegue a la 10.', build: ciscoStick },
];
export { findDev };
