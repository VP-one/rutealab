// Casos de capa 2 (VLANs, troncales, switch multicapa), ACL y NAT para el banco diferencial.
import { emptyTopology, newDevice, addLink } from '../../src/lab/engine/model.js';
import { R, H, ifc } from './cases.mjs';

const S = (t, name, model = 'cs-2960') => newDevice(t, 'switch', { vendor: 'cisco', model, name });
const M30 = '255.255.255.252', M24 = '255.255.255.0';
const acc = (ports, v) => `interface range ${ports}\n switchport mode access\n switchport access vlan ${v}`;
const trunk = (p, ...x) => `interface ${p}\n switchport mode trunk${x.map((e) => '\n ' + e).join('')}`;
const sub = (p, v, ip) => `interface ${p}.${v}\n encapsulation dot1Q ${v}\n ip address ${ip} ${M24}`;

/** Router-on-a-stick: R1 con subinterfaces .10 y .20, SW1 y SW2 unidos por troncal. */
function stick(t, { acl = '' } = {}) {
  const r = R(t, 'R1'), s1 = S(t, 'SW1'), s2 = S(t, 'SW2');
  addLink(t, r, 'Gi0/0', s1, 'Gi0/1'); addLink(t, s1, 'Gi0/2', s2, 'Gi0/2');
  addLink(t, H(t, 'PC1', '10.10.10.10/24', '10.10.10.1'), 'eth0', s1, 'Fa0/1'); addLink(t, H(t, 'PC2', '10.10.20.10/24', '10.10.20.1'), 'eth0', s1, 'Fa0/2');
  addLink(t, H(t, 'PC3', '10.10.10.11/24', '10.10.10.1'), 'eth0', s2, 'Fa0/1'); addLink(t, H(t, 'PC4', '10.10.20.11/24', '10.10.20.1'), 'eth0', s2, 'Fa0/2');
  addLink(t, H(t, 'SRV', '200.0.0.10/24', '200.0.0.1'), 'eth0', r, 'Gi0/1');
  const sw = ['vlan 10\n name OFICINA', 'vlan 20\n name TALLER', acc('Fa0/1', 10), acc('Fa0/2', 20)];
  return { t, texts: {
    R1: ['interface Gi0/0\n no shutdown', sub('Gi0/0', 10, '10.10.10.1'), sub('Gi0/0', 20, '10.10.20.1') + (acl ? '\n ip access-group BLOQUEO-20 in' : ''), ifc('Gi0/1', '200.0.0.1', M24), acl].join('\n'),
    SW1: [...sw, trunk('Gi0/1'), trunk('Gi0/2')].join('\n'),
    SW2: [...sw, trunk('Gi0/2')].join('\n'),
  } };
}

export const CASES_L2 = [
  { name: 'VLANs: router-on-a-stick con dos switches y troncal', events: [{ dev: 'SW1', port: 'Gi0/2' }], build() { return stick(emptyTopology()); } },
  { name: 'ACL extendida en router-on-a-stick (la plantilla de Packet Tracer)', events: [], build() {
    return stick(emptyTopology(), { acl: 'ip access-list extended BLOQUEO-20\n deny ip 10.10.20.0 0.0.0.255 10.10.10.0 0.0.0.255\n permit ip any any' });
  } },
  { name: 'VLANs: troncal con «allowed» sin la 20 y switch de paso sin la VLAN 30', events: [], build() {
    const t = emptyTopology(); const [a, b, c] = ['SW1', 'SW2', 'SW3'].map((n) => S(t, n));
    addLink(t, a, 'Gi0/1', b, 'Gi0/1'); addLink(t, b, 'Gi0/2', c, 'Gi0/2');
    const pcs = [['PC1', '10.0.10.1/24', 'Fa0/1'], ['PC2', '10.0.20.1/24', 'Fa0/2'], ['PC3', '10.0.30.1/24', 'Fa0/3']];
    pcs.forEach(([n, ip, p]) => addLink(t, H(t, n, ip), 'eth0', a, p));
    pcs.forEach(([n, ip, p]) => addLink(t, H(t, n.replace('PC', 'PC1'), ip.replace(/\.1\//, '.2/')), 'eth0', c, p));
    const lan = ['vlan 10,20,30', acc('Fa0/1', 10), acc('Fa0/2', 20), acc('Fa0/3', 30)];
    return { t, texts: {
      SW1: [...lan, trunk('Gi0/1', 'switchport trunk allowed vlan 10,30')].join('\n'),
      SW2: ['vlan 10\nvlan 20', trunk('Gi0/1'), trunk('Gi0/2')].join('\n'),
      SW3: [...lan, trunk('Gi0/2')].join('\n'),
    } };
  } },
  { name: 'VLANs: VLAN nativa distinta en cada punta de la troncal', events: [], build() {
    const t = emptyTopology(); const a = S(t, 'SW1'), b = S(t, 'SW2');
    addLink(t, a, 'Gi0/1', b, 'Gi0/1');
    addLink(t, H(t, 'PC1', '10.0.0.1/24'), 'eth0', a, 'Fa0/1'); addLink(t, H(t, 'PC2', '10.0.0.2/24'), 'eth0', b, 'Fa0/1');
    addLink(t, H(t, 'PC3', '10.9.0.1/24'), 'eth0', a, 'Fa0/2'); addLink(t, H(t, 'PC4', '10.9.0.2/24'), 'eth0', b, 'Fa0/2');
    return { t, texts: {
      SW1: ['vlan 99', acc('Fa0/1', 1), acc('Fa0/2', 99), trunk('Gi0/1')].join('\n'),
      SW2: ['vlan 99', acc('Fa0/1', 99), acc('Fa0/2', 1), trunk('Gi0/1', 'switchport trunk native vlan 99')].join('\n'),
    } };
  } },
  { name: 'Switch multicapa: SVIs, puerto ruteado, SVI sin puertos y estática', events: [{ dev: 'ML1', port: 'Fa0/2' }], build() {
    const t = emptyTopology(); const ml = S(t, 'ML1', 'cs-3560'); const r = R(t, 'R1');
    addLink(t, ml, 'Gi0/1', r, 'Gi0/0');
    addLink(t, H(t, 'PC1', '192.168.10.10/24', '192.168.10.1'), 'eth0', ml, 'Fa0/1'); addLink(t, H(t, 'PC2', '192.168.20.10/24', '192.168.20.1'), 'eth0', ml, 'Fa0/2');
    addLink(t, H(t, 'SRV', '200.0.0.10/24', '200.0.0.1'), 'eth0', r, 'Gi0/1');
    return { t, texts: {
      ML1: ['ip routing', 'vlan 10\nvlan 20\nvlan 30', acc('Fa0/1', 10), acc('Fa0/2', 20),
        'interface Vlan10\n ip address 192.168.10.1 255.255.255.0\n no shutdown', 'interface Vlan20\n ip address 192.168.20.1 255.255.255.0\n no shutdown', 'interface Vlan30\n ip address 192.168.30.1 255.255.255.0\n no shutdown',
        'interface Gi0/1\n no switchport\n ip address 10.0.0.1 255.255.255.252\n no shutdown', 'ip route 0.0.0.0 0.0.0.0 10.0.0.2'].join('\n'),
      R1: [ifc('Gi0/0', '10.0.0.2', M30), ifc('Gi0/1', '200.0.0.1', M24), 'ip route 192.168.0.0 255.255.0.0 10.0.0.1'].join('\n'),
    } };
  } },
  { name: 'ACL estándar de salida y extendida que corta solo el echo', events: [], build() {
    const t = emptyTopology(); const a = R(t, 'R1'), b = R(t, 'R2');
    addLink(t, a, 'Gi0/0', b, 'Gi0/0');
    addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', a, 'Gi0/1');
    addLink(t, H(t, 'PC2', '192.168.2.10/24', '192.168.2.1'), 'eth0', b, 'Gi0/1'); addLink(t, H(t, 'PC3', '192.168.3.10/24', '192.168.3.1'), 'eth0', b, 'Gi0/2');
    return { t, texts: {
      R1: [ifc('Gi0/0', '10.0.0.1', M30), ifc('Gi0/1', '192.168.1.1', M24), 'ip route 0.0.0.0 0.0.0.0 10.0.0.2'].join('\n'),
      R2: [ifc('Gi0/0', '10.0.0.2', M30), ifc('Gi0/1', '192.168.2.1', M24, 'ip access-group 110 in'), ifc('Gi0/2', '192.168.3.1', M24, 'ip access-group 1 out'), 'ip route 192.168.1.0 255.255.255.0 10.0.0.1',
        'access-list 1 deny 192.168.1.0 0.0.0.255', 'access-list 1 permit any', 'access-list 110 deny icmp 192.168.2.0 0.0.0.255 any echo', 'access-list 110 permit ip any any'].join('\n'),
    } };
  } },
  { name: 'NAT: PAT (overload) hacia un ISP', events: [], build() { return natCase(false); } },
  { name: 'NAT: estático para un servidor + PAT para el resto', events: [], build() { return natCase(true); } },
];

function natCase(withStatic) {
  const t = emptyTopology(); const a = R(t, 'R1'), isp = R(t, 'ISP'); const sw = S(t, 'SW1');
  addLink(t, a, 'Gi0/0', isp, 'Gi0/0'); addLink(t, a, 'Gi0/1', sw, 'Gi0/1');
  addLink(t, H(t, 'PC1', '192.168.1.10/24', '192.168.1.1'), 'eth0', sw, 'Fa0/1'); addLink(t, H(t, 'PC2', '192.168.1.11/24', '192.168.1.1'), 'eth0', sw, 'Fa0/2');
  if (withStatic) addLink(t, H(t, 'WEB', '192.168.1.20/24', '192.168.1.1'), 'eth0', sw, 'Fa0/3');
  addLink(t, H(t, 'SRV', '8.8.8.8/24', '8.8.8.1'), 'eth0', isp, 'Gi0/1');
  return { t, texts: {
    R1: [ifc('Gi0/0', '200.0.0.1', M30, 'ip nat outside'), ifc('Gi0/1', '192.168.1.1', M24, 'ip nat inside'), 'ip route 0.0.0.0 0.0.0.0 200.0.0.2',
      'access-list 1 permit 192.168.1.0 0.0.0.255', 'ip nat inside source list 1 interface Gi0/0 overload', ...(withStatic ? ['ip nat inside source static 192.168.1.20 203.0.113.5'] : [])].join('\n'),
    ISP: [ifc('Gi0/0', '200.0.0.2', M30), ifc('Gi0/1', '8.8.8.1', M24), ...(withStatic ? ['ip route 203.0.113.0 255.255.255.0 200.0.0.1'] : [])].join('\n'),
  } };
}
