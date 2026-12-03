import test from 'node:test';
import assert from 'node:assert';
import { TEMPLATES } from '../src/lab/templates.js';
import { Sim } from '../src/lab/engine/sim.js';
import { findDev, defaultCfg, clone, emptyTopology, newDevice } from '../src/lab/engine/model.js';
import { exportDevice } from '../src/lab/engine/export.js';
import { RouterOS } from '../src/lab/parsers/routeros.js';
import { IOS } from '../src/lab/parsers/ios.js';

function matrixSig(t) { const s = new Sim(t); const m = s.matrix(); return Object.entries(m.cells).map(([k, v]) => k.split('|').map(id => findDev(t, id)?.name || id).join('>') + '=' + v.status).sort(); }
function roundTrip(id) {
  const t = TEMPLATES.find(x => x.id === id).build();
  const before = matrixSig(t);
  const t2 = clone(t);
  const warns = [];
  for (const d of t2.devices) {
    if (!['router', 'switch', 'ap'].includes(d.type)) continue;
    const text = exportDevice(d);
    const name = d.name;
    d.cfg = defaultCfg(d.type, d.vendor);
    const I = d.type === 'router' && d.vendor !== 'cisco' ? new RouterOS(t2, d) : new IOS(t2, d);
    const r = I.importText(text);
    warns.push(...r.warnings.map(w => `${name}: ${w}`));
  }
  const after = matrixSig(t2);
  return { before, after, warns, t2 };
}
for (const id of ['pyme', 'basico', 'cisco']) test(`ida y vuelta ${id}`, () => {
  const { before, after, warns } = roundTrip(id);
  if (warns.length) console.log(warns.slice(0, 10).join('\n'));
  const diff = before.filter((x, i) => x !== after[i]);
  assert.deepEqual(diff, [], 'cambió: ' + diff.slice(0, 5).join(', ') + ' vs ' + after.filter((x,i)=>x!==before[i]).slice(0,5).join(', '));
});
test('import RouterOS real (estilo export)', () => {
  const t = TEMPLATES.find(x => x.id === 'basico').build();
  const r = findDev(t, 'R1'); r.cfg = defaultCfg('router', 'mikrotik');
  const I = new RouterOS(t, r);
  const res = I.importText(`# 2026-11-18 by RouterOS 7.16
/interface bridge
add name=bridge-lan comment="LAN"
/interface ethernet
set [ find default-name=ether1 ] name=WAN1
/interface list
add name=WAN
add name=LAN
/ip pool
add name=pool1 ranges=192.168.88.10-192.168.88.254
/ip dhcp-server
add address-pool=pool1 interface=bridge-lan name=dhcp1
/interface bridge port
add bridge=bridge-lan interface=ether2
/interface list member
add interface=WAN1 list=WAN
add interface=bridge-lan list=LAN
/ip address
add address=192.168.88.1/24 interface=bridge-lan network=192.168.88.0
/ip dhcp-client
add interface=WAN1
/ip dhcp-server network
add address=192.168.88.0/24 dns-server=192.168.88.1 gateway=192.168.88.1
/ip dns
set allow-remote-requests=yes servers=8.8.8.8
/ip firewall filter
add action=accept chain=input connection-state=established,related,untracked comment="defconf: accept established,related,untracked"
add action=drop chain=input in-interface-list=!LAN comment="defconf: drop all not coming from LAN"
add action=fasttrack-connection chain=forward connection-state=established,related hw-offload=yes
add action=accept chain=forward connection-state=established,related,untracked
add action=drop chain=forward connection-nat-state=!dstnat connection-state=new in-interface-list=WAN
/ip firewall nat
add action=masquerade chain=srcnat out-interface-list=WAN
/ip service
set telnet disabled=yes
/system identity
set name=MikroTik-Casa
/tool mac-server
set allowed-interface-list=LAN`);
  console.log('warnings:', res.warnings);
  assert.equal(findDev(t, 'MikroTik-Casa')?.id, r.id);
  assert.ok(r.ports.some(p => p.name === 'WAN1'));
  const s = new Sim(t);
  assert.ok(s.hostIp(findDev(t, 'PC1')), 'PC1 con DHCP');
  assert.equal(s.test(findDev(t,'PC1').id, '8.8.8.8').status, 'ok');
  assert.equal(s.test(findDev(t,'PC1').id, 'example.com', {proto:'tcp', port:443}).status, 'ok');
});
test('import IOS con interface range y TP-Link', () => {
  const t = TEMPLATES.find(x => x.id === 'pyme').build();
  const sw = findDev(t, 'SW-DEPOSITO'); sw.cfg = defaultCfg('switch', 'cisco');
  const I = new IOS(t, sw);
  I.importText(`hostname SW-DEPOSITO
vlan 100
 name GESTION
vlan 120
 name DEPOSITO
vlan 130
interface FastEthernet0/1
 switchport trunk native vlan 1000
 switchport trunk allowed vlan 100,120,130
 switchport mode trunk
interface range fa0/2 - 12
 switchport mode access
 switchport access vlan 120
interface range FastEthernet0/13 - 20
 switchport access vlan 130
 switchport protected
interface Vlan100
 ip address 10.0.100.253 255.255.255.0
ip default-gateway 10.0.100.1
end`);
  console.log(I.warnings);
  const s = new Sim(t);
  assert.equal(s.test(findDev(t,'PC-DEPOSITO1').id, '8.8.8.8').status, 'ok');
  assert.equal(s.test(findDev(t,'CAM-1').id, '10.0.130.12').status, 'fail');
  assert.equal(s.test(findDev(t,'PC-GESTION').id, '10.0.100.253').status, 'ok');
  const tp = findDev(t, 'SW-OFICINA'); tp.cfg = defaultCfg('switch', 'tplink');
  new IOS(t, tp).importText(`vlan 100,110,140
interface gigabitEthernet 1/0/1
 switchport general allowed vlan 100,110,140 tagged
interface gigabitEthernet 1/0/2
 switchport general allowed vlan 100 untagged
 switchport pvid 100
interface range gigabitEthernet 1/0/3-20
 switchport general allowed vlan 110 untagged
 switchport pvid 110
interface range gigabitEthernet 1/0/23-24
 switchport general allowed vlan 140 untagged
 switchport pvid 140`);
  const s2 = new Sim(t);
  assert.equal(s2.test(findDev(t,'PC-OFICINA1').id, '8.8.8.8').status, 'ok');
  assert.equal(s2.test(findDev(t,'PC-GESTION').id, '10.0.140.10').status, 'ok');
});
test('CLI: consolas', () => {
  const t = TEMPLATES.find(x => x.id === 'pyme').build();
  let sim = new Sim(t); const get = () => sim;
  const r = new RouterOS(t, findDev(t, 'R-BORDE'), { sim: get });
  console.log(r.exec('/ip route print'));
  console.log(r.exec('/ping 8.8.8.8'));
  r.exec('/ip firewall filter'); console.log(r.prompt());
  const c = new IOS(t, findDev(t, 'SW-DEPOSITO'), { sim: get });
  c.exec('enable'); console.log(c.exec('show vlan brief').split('\n').slice(0,5).join('\n')); console.log(c.exec('show interfaces trunk'));
  console.log(c.exec('ping 8.8.8.8'));
});

test('importar RouterOS: toda línea que no entra queda como aviso y los puertos que faltan se agregan', () => {
  const t = emptyTopology(); const r = newDevice(t, 'router', { vendor: 'mikrotik', model: 'mt-hex', name: 'R' });
  const res = new RouterOS(t, r).importText(`/interface bridge
add name=bridge vlan-filtering=yes
/interface bridge port
add bridge=bridge interface=ether7 pvid=20
add bridge=bridge interface=sfp-sfpplus1
/ip address
add address=192.168.88.1/24 interface=ether7
add address=10.20.0.1/24 interface=vlan20
add address=172.16.0.1/33 interface=ether2
/ip firewall filter
add chain=forward action=drop connection-state=invalid
add chain=forward action=acept in-interface=ether2
/ip route
add dst-address=0.0.0.0/0 gateway=192.168.88.254 distance=abc
`);
  // el hEX trae 5 puertos: ether7 y sfp-sfpplus1 se agregan en vez de perder las líneas que los usan
  assert.ok(r.ports.some((p) => p.name === 'ether7') && r.ports.some((p) => p.name === 'sfp-sfpplus1'));
  assert.equal(res.notes.length, 2);
  assert.equal(r.cfg.bridgePorts.length, 2);
  assert.deepEqual(r.cfg.addresses.map((a) => a.address), ['192.168.88.1/24']);
  // las 4 líneas inválidas quedan avisadas, con el menú y el motivo
  assert.equal(res.warnings.length, 4);
  assert.match(res.warnings[0], /^\/ip address add address=10\.20\.0\.1\/24 interface=vlan20 → no se aplicó: input does not match any value of interface/);
  assert.ok(res.warnings.some((w) => /netmask out of range/.test(w)) && res.warnings.some((w) => /acept/.test(w)) && res.warnings.some((w) => /distance out of range/.test(w)));
  assert.equal(res.applied, 5);
});

test('importar IOS: una máscara o un valor que el equipo rechaza queda como aviso', () => {
  const t = emptyTopology(); const c = newDevice(t, 'router', { vendor: 'cisco', name: 'C' });
  const res = new IOS(t, c).importText('interface GigabitEthernet0/0\n ip address 10.1.0.0 255.255.255.0\n no shutdown\nrouter bgp 65000\n neighbor 10.0.0.2 next-hop-self\n');
  assert.ok(res.warnings.some((w) => /Bad mask/.test(w)), JSON.stringify(res.warnings));
});
