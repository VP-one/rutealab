// Lo que salió del banco diferencial contra FRRouting y del registro de fidelidad.
import test from 'node:test';
import assert from 'node:assert';
import { Sim } from '../src/lab/engine/sim.js';
import { IOS } from '../src/lab/parsers/ios.js';
import { HostCLI } from '../src/lab/parsers/hostcli.js';
import { RouterOS } from '../src/lab/parsers/routeros.js';
import { emptyTopology, newDevice, addLink } from '../src/lab/engine/model.js';
import { exportDevice } from '../src/lab/engine/export.js';
import { FEATURES, iosUnsimulated } from '../src/lab/fidelity.js';
import { CASES } from './diff/cases.mjs';
import { applyIos } from './diff/compare.mjs';
import { CASES_L2 } from './diff/cases-l2.mjs';

const build = (name) => { const c = CASES.find((x) => x.name.startsWith(name)); const { t, texts } = c.build(); for (const d of t.devices) if (texts[d.name]) assert.deepEqual(applyIos(t, d, texts[d.name]), [], d.name); return t; };
const dev = (t, n) => t.devices.find((d) => d.name === n);
const route = (sim, d, dst) => sim.routesOf(d).find((r) => r.selected && r.dst === dst);
const show = (t, sim, d, w) => { const s = new IOS(t, d, { sim: () => sim }); s.priv = true; return s.exec('show ' + w); };

test('OSPF instala hasta 4 caminos de igual costo y show ip route los lista como IOS', () => {
  const t = build('OSPF cuadrado'); const sim = new Sim(t);
  const r = route(sim, dev(t, 'R1'), '192.168.3.0/24');
  assert.deepEqual(r.paths.map((x) => x.nexthop), ['10.0.12.2', '10.0.14.2']);
  assert.match(show(t, sim, dev(t, 'R1'), 'ip route'), /O {4}192\.168\.3\.0\/24 \[110\/3\] via 10\.0\.12\.2, .*GigabitEthernet0\/0\n {20}\[110\/3\] via 10\.0\.14\.2, .*GigabitEthernet0\/1/);
});

test('maximum-paths 1 deja un solo camino', () => {
  const t = build('OSPF cuadrado'); applyIos(t, dev(t, 'R1'), 'router ospf 1\n maximum-paths 1');
  assert.equal(route(new Sim(t), dev(t, 'R1'), '192.168.3.0/24').paths.length, 1);
});

test('RIP también reparte entre caminos de igual costo (anillo)', () => {
  const t = build('RIPv2 en anillo'); const sim = new Sim(t);
  assert.equal(route(sim, dev(t, 'R3'), '10.3.12.0/30').paths.length, 2);
});

test('bandwidth, auto-cost reference-bandwidth, maximum-paths y distance cambian el resultado', () => {
  const t = build('OSPF: bandwidth'); const sim = new Sim(t);
  // referencia 10 Gbps: Gi = 10; el enlace R1-R2 con bandwidth 100000 = 100
  const r1 = route(sim, dev(t, 'R1'), '192.168.3.0/24');
  assert.equal(r1.metric, 30); assert.equal(r1.nexthop, '10.6.14.2'); assert.equal(r1.distance, 100);
  const run = exportDevice(dev(t, 'R1'));
  assert.match(run, /^ bandwidth 100000$/m); assert.match(run, /^ auto-cost reference-bandwidth 10000$/m); assert.match(run, /^ distance 100$/m);
});

test('hello distinto en un enlace: no se forma esa adyacencia y el tráfico va por el otro lado', () => {
  const t = build('OSPF: hello distinto'); const sim = new Sim(t);
  const nb = (sim.dynInfo.nbrs.get(dev(t, 'R1').id) || []).map((n) => n.name);
  assert.deepEqual(nb, ['R3']);
  assert.equal(route(sim, dev(t, 'R1'), '192.168.3.0/24').nexthop, '10.7.13.2');
});

test('comandos reales que no se simulan: avisa en vez de «Invalid input» o de aceptarlos callado', () => {
  const t = emptyTopology(); const r = newDevice(t, 'router', { vendor: 'cisco', model: 'cs-2911' });
  const s = new IOS(t, r, {}); s.priv = true;
  assert.match(s.exec('sh cdp nei'), /RuteáLab: «show cdp» existe en IOS/);
  assert.match(s.exec('show nada'), /Invalid input/);
  s.exec('conf t'); s.exec('router ospf 1');
  assert.match(s.exec('area 1 stub'), /no lo simula \(no se aplicó\)/);
  s.exec('exit'); s.exec('interface Gi0/0');
  assert.match(s.exec('ip ospf network point-to-point'), /no lo simula/);
  assert.equal(s.exec('ip ospf hello-interval 5'), '');
  const imp = new IOS(t, r, {}).importText('ipv6 router ospf 1\nfoo bar');
  assert.deepEqual(imp.warnings, ['ipv6 router ospf 1 → existe en IOS pero RuteáLab no lo simula (no se aplicó)', 'foo bar → no reconocido']);
  assert.equal(iosUnsimulated('config', ['ip', 'routing']), null); // «ip» no es abreviatura de «ipv6»
  const pc = newDevice(t, 'pc', {});
  assert.match(new HostCLI(t, pc, { sim: () => new Sim(t) }).exec('netstat -an'), /comando real de Windows/);
});

test('cada función del registro tiene estado válido y evidencia', () => {
  for (const f of FEATURES) { assert.ok(['ok', 'pt', 'approx', 'none'].includes(f.status), f.label); assert.ok(f.evidence.length > 20, f.label); }
  // «Verificada» es solo lo que se compara contra software real (CHR, o Linux con FRRouting); Packet Tracer tiene su propio estado
  for (const f of FEATURES.filter((x) => x.status === 'ok')) assert.match(f.evidence, /CHR|FRRouting|Linux real/, `«${f.label}» figura como verificada sin evidencia del banco`);
  for (const f of FEATURES.filter((x) => x.status === 'pt')) assert.match(f.evidence, /Packet Tracer/, f.label);
  assert.ok(FEATURES.filter((f) => f.status === 'ok').length >= 5);
});

test('switch: comandos que cambian el comportamiento y no se simulan avisan; los de gestión se guardan', () => {
  const t = emptyTopology(); const sw = newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960' });
  const r = new IOS(t, sw, { sim: () => new Sim(t) }).importText([
    'logging buffered 4096', 'ntp server 10.0.0.1', 'snmp-server community x RO', 'banner motd #hola#', 'vtp mode transparent',
    'vtp domain LAB', 'mac address-table aging-time 60', 'errdisable recovery cause psecure-violation', 'aaa new-model',
    'spanning-tree portfast default', 'spanning-tree portfast bpduguard default',
    'interface Fa0/1', ' spanning-tree bpduguard enable', ' storm-control broadcast level 5', ' cdp enable',
  ].join('\n'));
  const flagged = r.warnings.map((w) => w.split(' →')[0].trim());
  assert.deepEqual(flagged, ['vtp domain LAB', 'mac address-table aging-time 60', 'errdisable recovery cause psecure-violation', 'aaa new-model', 'spanning-tree portfast bpduguard default', 'spanning-tree bpduguard enable']);
  assert.ok(r.warnings.every((w) => /no lo simula/.test(w)));
  assert.equal(sw.cfg.stp.portfastDefault, true);
  assert.match(exportDevice(sw), /spanning-tree portfast default/);
});

test('NAT de IOS: estático 1 a 1 gana al PAT, solo traduce de inside a outside y la ACL del PAT se respeta', () => {
  const c = CASES_L2.find((x) => x.name.includes('estático')); const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) assert.deepEqual(applyIos(t, d, texts[d.name]), [], d.name);
  const sim = new Sim(t); const id = (n) => dev(t, n).id;
  assert.equal(sim.test(id('WEB'), '8.8.8.8').seenSrc, '203.0.113.5');
  assert.equal(sim.test(id('PC1'), '8.8.8.8').seenSrc, '200.0.0.1');
  assert.equal(sim.test(id('SRV'), '203.0.113.5').ok, true);
  assert.equal(sim.test(id('SRV'), '192.168.1.10').ok, false);
  // sin la ACL del PAT no se traduce nada (y el ISP no sabe volver a la red privada)
  applyIos(t, dev(t, 'R1'), 'no access-list 1');
  assert.equal(new Sim(t).test(id('PC1'), '8.8.8.8').ok, false);
  assert.match(exportDevice(dev(t, 'R1')), /ip nat inside source static 192\.168\.1\.20 203\.0\.113\.5/);
});

test('ACL: «echo» corta solo el pedido del ping, no la respuesta; secuencias, remarks y gt/lt', () => {
  const c = CASES_L2.find((x) => x.name.includes('corta solo el echo')); const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) assert.deepEqual(applyIos(t, d, texts[d.name]), [], d.name);
  const sim = new Sim(t); const id = (n) => dev(t, n).id;
  assert.equal(sim.test(id('PC2'), '192.168.1.10').ok, false);
  assert.equal(sim.test(id('PC1'), '192.168.2.10').ok, true);
  const r2 = dev(t, 'R2');
  assert.deepEqual(applyIos(t, r2, 'ip access-list extended WEB\n 10 remark solo web\n 20 permit tcp any gt 1023 any eq 80\n 30 deny tcp any any lt 1024 log\naccess-list 5 remark nada'), []);
  assert.match(show(t, sim, r2, 'access-lists'), /20 permit tcp any gt 1023 any eq 80\n {4}30 deny tcp any any lt 1024/);
  assert.match(applyIos(t, r2, 'access-list 120 permit ip any any dscp ef').join(), /no lo simula/);
});

test('switch: una VLAN que no está creada no pasa por la troncal (switch de paso)', () => {
  const c = CASES_L2.find((x) => x.name.includes('allowed')); const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) applyIos(t, d, texts[d.name]);
  const sim = new Sim(t); const id = (n) => dev(t, n).id;
  assert.equal(sim.test(id('PC1'), '10.0.10.2').ok, true);
  assert.equal(sim.test(id('PC2'), '10.0.20.2').ok, false); // la troncal SW1–SW2 no permite la 20
  assert.equal(sim.test(id('PC3'), '10.0.30.2').ok, false); // SW2 no tiene la 30
  applyIos(t, dev(t, 'SW2'), 'vlan 30');
  assert.equal(new Sim(t).test(id('PC3'), '10.0.30.2').ok, true);
});

test('Problemas avisa del switch de paso sin la VLAN', async () => {
  const { validate } = await import('../src/lab/engine/validate.js');
  const c = CASES_L2.find((x) => x.name.includes('allowed')); const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) applyIos(t, d, texts[d.name]);
  const p = validate(t, new Sim(t)).filter((x) => /no tiene creada la VLAN/.test(x.msg));
  assert.ok(p.some((x) => x.dev === 'SW2' && /VLAN 30/.test(x.msg)), JSON.stringify(p));
});

test('check-gateway: si el gateway filtra el ping (cable enchufado), la ruta por defecto pasa a la de respaldo', async () => {
  const { CASES_MT } = await import('./diff/cases-mt.mjs');
  const { applyCfg } = await import('./diff/compare.mjs');
  const c = CASES_MT.find((x) => x.name.includes('check-gateway con')); const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) assert.deepEqual(applyCfg(t, d, texts[d.name]), [], d.name);
  const def = (sim) => sim.routesOf(dev(t, 'R1')).find((r) => r.selected && r.dst === '0.0.0.0/0');
  assert.equal(def(new Sim(t)).gateway, '200.0.0.2');
  applyIos(t, dev(t, 'ISP1'), c.events[0].ios);
  const sim = new Sim(t);
  assert.equal(def(sim).gateway, '201.0.0.2');
  assert.equal(sim.test(dev(t, 'PC1').id, '8.8.8.8').ok, true);
});

test('MikroTik: la matriz de permisos entre VLANs da lo mismo que el RouterOS real', async () => {
  const { CASES_MT } = await import('./diff/cases-mt.mjs');
  const { applyCfg } = await import('./diff/compare.mjs');
  const c = CASES_MT.find((x) => x.name.includes('matriz')); const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) applyCfg(t, d, texts[d.name]);
  const sim = new Sim(t); const ok = (a, b) => sim.test(dev(t, a).id, dev(t, b).cfg.address.split('/')[0]).ok;
  // resultado del CHR 7.24.7 (30/11/2026)
  const P = [['PC100', 'PC140'], ['PC140', 'PC100'], ['PC110', 'PC140'], ['PC110', 'PC120'], ['PC130', 'PC140'], ['PC130', 'SRV'], ['PC110', 'SRV'], ['SRV', 'PC100']];
  assert.deepEqual(P.map(([a, b]) => ok(a, b)), [true, false, true, false, true, false, true, false]);
});

test('failover con sondas recursivas: si la WAN principal pierde su salida, las defaults por 1.1.1.1/8.8.8.8 caen y queda la de DHCP', async () => {
  const { CASE_PROBES: c } = await import('./diff/cases-mt.mjs');
  const { applyCfg } = await import('./diff/compare.mjs');
  const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) assert.deepEqual(applyCfg(t, d, texts[d.name]), [], d.name);
  const sel = () => new Sim(t).routesOf(dev(t, 'R1')).find((r) => r.selected && r.dst === '0.0.0.0/0').gateway;
  assert.equal(sel(), '1.1.1.1');
  applyIos(t, dev(t, 'ISP1'), 'interface Gi0/1\n shutdown');
  assert.equal(sel(), '201.0.0.2');
  const sim = new Sim(t);
  assert.equal(sim.test(dev(t, 'PC1').id, '1.1.1.10').ok, true); // sale por la de respaldo
  assert.equal(sim.test(dev(t, 'PC1').id, '1.1.1.1').ok, false); // la /32 de la sonda sigue forzada por la principal (igual que RouterOS)
});

test('OSPF de RouterOS 7 (instancia, área, plantillas con costo y pasiva) convive con IOS como en el CHR', async () => {
  const { CASE_OSPF: c } = await import('./diff/cases-mt.mjs');
  const { applyCfg } = await import('./diff/compare.mjs');
  const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) assert.deepEqual(applyCfg(t, d, texts[d.name]), [], d.name);
  const r = (dst) => new Sim(t).routesOf(dev(t, 'R1')).find((x) => x.selected && x.dst === dst);
  // métricas que dio el CHR 7.24.7: 10.0.23.0/30 = 2, 192.168.3.0/24 = 3, default E2 = 1, todas por R2
  assert.deepEqual(['10.0.23.0/30', '192.168.3.0/24', '0.0.0.0/0'].map((x) => [r(x).metric, r(x).nexthop]), [[2, '10.0.12.2'], [3, '10.0.12.2'], [1, '10.0.12.2']]);
  applyCfg(t, dev(t, 'R1'), '/interface disable ether1');
  assert.equal(r('192.168.3.0/24').nexthop, '10.0.13.2');
});

test('DHCP de RouterOS reparte desde el final del pool (como el CHR)', async () => {
  const { CASE_DHCP: c } = await import('./diff/cases-mt.mjs');
  const { applyCfg } = await import('./diff/compare.mjs');
  const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) applyCfg(t, d, texts[d.name]);
  const sim = new Sim(t);
  assert.deepEqual(['PC1', 'PC2'].map((n) => sim.hostIp(dev(t, n)).address), ['192.168.88.110/24', '192.168.88.109/24']);
});

test('PPPoE entre dos MikroTik: sesión con /ppp secret y pool, masquerade con esa IP y clave incorrecta (como el CHR)', async () => {
  const { CASE_PPPOE: c } = await import('./diff/cases-mt.mjs');
  const { applyCfg } = await import('./diff/compare.mjs');
  const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) assert.deepEqual(applyCfg(t, d, texts[d.name]).filter((w) => !/se guarda/.test(w)), [], d.name);
  let sim = new Sim(t);
  const r1 = dev(t, 'R1'), isp = dev(t, 'ISP');
  assert.equal(sim.pppoe.get(`${r1.id}|pppoe-out1`).ip, '100.64.0.50');
  assert.ok(sim.routesOf(isp).some((r) => r.dst === '100.64.0.50/32' && r.iface === '<pppoe-cliente1>'));
  const run = sim.test(dev(t, 'PC1').id, '8.8.8.8');
  assert.equal(run.ok, true); assert.equal(run.seenSrc, '100.64.0.50');
  applyCfg(t, r1, '/interface pppoe-client set pppoe-out1 password=otra');
  sim = new Sim(t);
  assert.equal(sim.pppoe.get(`${r1.id}|pppoe-out1`), undefined);
  assert.equal(sim.test(dev(t, 'PC1').id, '8.8.8.8').ok, false);
});

test('firewall de la PC: encendido, primera regla que coincide; lo no permitido se bloquea y las respuestas entran', () => {
  const c = CASES_L2.find((x) => x.name.includes('router-on-a-stick con dos')); const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) applyIos(t, d, texts[d.name]);
  const id = (n) => dev(t, n).id; const pc3 = dev(t, 'PC3');
  pc3.cfg.services = [80];
  pc3.cfg.hostFw = { on: true, rules: [{ action: 'deny', proto: 'icmp', remote: '0.0.0.0', wild: '255.255.255.255' }, { action: 'allow', proto: 'tcp', remote: '10.10.10.0', wild: '0.0.0.255', port: '80' }] };
  let sim = new Sim(t);
  assert.equal(sim.test(id('PC1'), '10.10.10.11').ok, false);                           // ICMP denegado
  assert.equal(sim.test(id('PC1'), '10.10.10.11', { proto: 'tcp', port: 80 }).ok, true);   // TCP 80 desde su red: permitido
  assert.equal(sim.test(id('PC2'), '10.10.10.11', { proto: 'tcp', port: 80 }).ok, false);  // desde otra red: ninguna regla lo permite
  assert.equal(sim.test(id('PC3'), '10.10.10.10').ok, true);                            // la respuesta a lo que pidió la PC entra
  pc3.cfg.hostFw.on = false; sim = new Sim(t);
  assert.equal(sim.test(id('PC1'), '10.10.10.11').ok, true);
});

test('VRRP de MikroTik: master por prioridad, la IP virtual se mueve al caer la LAN y vuelve con preempt (como el CHR)', async () => {
  const { CASE_VRRP: c } = await import('./diff/cases-mt.mjs');
  const { applyCfg } = await import('./diff/compare.mjs');
  const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) applyCfg(t, d, texts[d.name]);
  const r1 = dev(t, 'R1'), r2 = dev(t, 'R2'); const pc = dev(t, 'PC1').id;
  let sim = new Sim(t);
  assert.equal(sim.ifaceRunning(r1, 'vrrp-lan'), true); assert.equal(sim.ifaceRunning(r2, 'vrrp-lan'), false);
  assert.equal(sim.traceroute(pc, '10.0.0.10').hops[0].name, 'R1');
  applyCfg(t, r1, '/interface disable ether2'); sim = new Sim(t);
  assert.equal(sim.ifaceRunning(r2, 'vrrp-lan'), true); assert.equal(sim.ifaceRunning(r1, 'vrrp-wan'), true);
  assert.equal(sim.test(pc, '10.0.0.10').ok, false); // a medias: la vuelta sigue yendo a R1
  applyCfg(t, r1, '/interface disable ether1'); sim = new Sim(t);
  assert.equal(sim.test(pc, '10.0.0.10').ok, true);
  assert.match(exportDevice(r2), /\/interface vrrp\nadd name=vrrp-lan interface=ether2 vrid=10 priority=100/);
});

test('HSRP de Cisco: activo por prioridad, standby toma la IP virtual al caer el activo; show standby brief', () => {
  const t = emptyTopology();
  const mk = (n) => newDevice(t, 'router', { vendor: 'cisco', model: 'cs-generic', name: n });
  const r1 = mk('R1'), r2 = mk('R2'); const sw = newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960', name: 'SW' });
  const pc = newDevice(t, 'pc', { name: 'PC' }); pc.cfg.mode = 'static'; pc.cfg.address = '192.168.1.10/24'; pc.cfg.gateway = '192.168.1.1';
  addLink(t, pc, 'eth0', sw, 'Fa0/1'); addLink(t, r1, 'Gi0/0', sw, 'Fa0/2'); addLink(t, r2, 'Gi0/0', sw, 'Fa0/3');
  applyIos(t, r1, 'interface Gi0/0\n ip address 192.168.1.2 255.255.255.0\n standby 1 ip 192.168.1.1\n standby 1 priority 110\n standby 1 preempt\n no shutdown');
  applyIos(t, r2, 'interface Gi0/0\n ip address 192.168.1.3 255.255.255.0\n standby 1 ip 192.168.1.1\n no shutdown');
  let sim = new Sim(t);
  assert.equal(sim.test(pc.id, '192.168.1.1').ok, true);
  assert.match(show(t, sim, r1, 'standby brief'), /Gi0\/0\s+1\s+110 P Active\s+192\.168\.1\.2\s+192\.168\.1\.3\s+192\.168\.1\.1/);
  assert.match(show(t, sim, r2, 'standby brief'), /Standby/);
  assert.ok(!sim.routesOf(r1).some((r) => r.dst === '192.168.1.1/24'));
  applyIos(t, r1, 'interface Gi0/0\n shutdown'); sim = new Sim(t);
  assert.equal(sim.test(pc.id, '192.168.1.1').ok, true);
  assert.match(show(t, sim, r2, 'standby brief'), /Active/);
  assert.match(exportDevice(r1), / standby 1 ip 192\.168\.1\.1\n standby 1 priority 110\n standby 1 preempt/);
});

test('BGP: eBGP MikroTik ↔ Cisco y iBGP con next-hop recursivo, como el CHR y FRRouting', async () => {
  const { CASE_BGP, CASE_IBGP } = await import('./diff/cases-mt.mjs');
  const { applyCfg } = await import('./diff/compare.mjs');
  let { t, texts } = CASE_BGP.build();
  for (const d of t.devices) if (texts[d.name]) applyCfg(t, d, texts[d.name]);
  let sim = new Sim(t);
  const R1 = dev(t, 'R1'), R2 = dev(t, 'R2');
  assert.equal(route(sim, R1, '8.8.8.0/24').nexthop, '10.0.13.2');
  assert.equal(route(sim, R2, '192.168.1.0/24').distance, 20);
  assert.equal(route(sim, R2, '172.16.0.0/16'), undefined); // address-list sin ruta en la tabla: no se anuncia
  assert.match(show(t, sim, R2, 'ip bgp summary'), /10\.0\.12\.1\s+4\s+65001.*\s1$/m);
  assert.match(show(t, sim, R2, 'ip bgp'), /\*> 8\.8\.8\.0\/24\s+10\.0\.23\.2\s+0\s+0 65003 \?/);
  assert.match(show(t, sim, R2, 'ip route'), /8\.0\.0\.0\/24 is subnetted, 1 subnets\nB       8\.8\.8\.0 \[20\/0\] via 10\.0\.23\.2/);
  applyCfg(t, R1, '/interface disable ether2'); sim = new Sim(t);
  assert.equal(route(sim, R1, '8.8.8.0/24').nexthop, '10.0.12.2');
  assert.match(exportDevice(R2), /router bgp 65002\n bgp router-id 2\.2\.2\.2[\s\S]* network 192\.168\.2\.0 mask 255\.255\.255\.0/);
  assert.match(exportDevice(R1), /\/routing bgp connection\nadd name=to-r2 instance=bgp1 remote.address=10.0.12.2/);
  ({ t, texts } = CASE_IBGP.build());
  for (const d of t.devices) if (texts[d.name]) applyCfg(t, d, texts[d.name]);
  sim = new Sim(t);
  const r = route(sim, dev(t, 'R4'), '192.168.1.0/24');
  assert.equal(r.distance, 200); assert.equal(r.bgpNh, '10.0.12.1'); assert.equal(r.nexthop, '10.0.24.1');
});

test('WireGuard entre dos MikroTik: claves públicas, handshake por UDP, firewall y allowed-address (como el CHR)', async () => {
  const { wgPublic } = await import('../src/lab/engine/wg.js');
  assert.equal(wgPublic('iH8GFBlWd4aOHta98PYAu0zq3O7elAWakl/o+LJo8Wk='), 'tNteTu64Bjh0gdTgbUjgsoH/sd+pUzi1akg4hNFj2T8=');
  const { CASE_WG: c } = await import('./diff/cases-mt.mjs');
  const { applyCfg } = await import('./diff/compare.mjs');
  const { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) applyCfg(t, d, texts[d.name]);
  const pc1 = dev(t, 'PC1').id, pc2 = dev(t, 'PC2').id, r2 = dev(t, 'R2');
  let sim = new Sim(t);
  assert.equal(sim.test(pc1, '192.168.2.10').ok, true);
  assert.deepEqual(sim.traceroute(pc2, '192.168.1.10').hops.map((h) => h.ip), ['192.168.2.1', '10.10.10.1', '192.168.1.10']);
  applyCfg(t, r2, c.events[0].ros); sim = new Sim(t);
  assert.match(sim.test(pc1, '192.168.2.10').reason, /no hizo handshake/);
  applyCfg(t, r2, c.events[1].ros); applyCfg(t, r2, c.events[2].ros); sim = new Sim(t);
  assert.match(sim.test(pc1, '192.168.2.10').reason, /no está en allowed-address/);
  assert.match(exportDevice(r2), /\/interface wireguard\nadd name=wg1 listen-port=13231 private-key=/);
});

test('IPv6: rutas estáticas entre MikroTik (como el CHR) y en IOS hace falta ipv6 unicast-routing para reenviar', async () => {
  const { CASE_V6: c } = await import('./diff/cases-mt.mjs');
  const { applyCfg } = await import('./diff/compare.mjs');
  let { t, texts } = c.build();
  for (const d of t.devices) if (texts[d.name]) applyCfg(t, d, texts[d.name]);
  let sim = new Sim(t);
  const R1 = dev(t, 'R1'), R2 = dev(t, 'R2');
  assert.equal(sim.test(R1.id, '2001:db8:3::1').ok, true);
  assert.match(sim.test(R1.id, '2001:db8:99::1').reason, /sin ruta IPv6/);
  applyCfg(t, R2, '/ipv6 settings set forward=no'); sim = new Sim(t);
  assert.match(sim.test(R1.id, '2001:db8:3::1').reason, /no reenvía IPv6/);
  // Cisco + PCs
  t = emptyTopology();
  const r = newDevice(t, 'router', { vendor: 'cisco', model: 'cs-generic', name: 'R' });
  const pc = (n, a, g, p) => { const x = newDevice(t, 'pc', { name: n }); x.cfg.mode = 'static'; x.cfg.ipv6 = a; x.cfg.gw6 = g; addLink(t, x, 'eth0', r, p); return x; };
  const a = pc('A', '2001:db8:1::10/64', '2001:db8:1::1', 'Gi0/0'), b = pc('B', '2001:db8:2::10/64', '2001:db8:2::1', 'Gi0/1');
  applyIos(t, r, 'interface Gi0/0\n ipv6 address 2001:db8:1::1/64\n no shutdown\ninterface Gi0/1\n ipv6 address 2001:db8:2::1/64\n no shutdown');
  sim = new Sim(t);
  assert.equal(sim.test(a.id, '2001:db8:1::1').ok, true);
  assert.match(sim.test(a.id, '2001:db8:2::10').reason, /ipv6 unicast-routing/);
  applyIos(t, r, 'ipv6 unicast-routing'); sim = new Sim(t);
  assert.equal(sim.test(a.id, '2001:db8:2::10').ok, true);
  assert.match(show(t, sim, r, 'ipv6 route'), /C  2001:DB8:1::\/64 \[0\/0\]\n     via GigabitEthernet0\/0, directly connected\nL  2001:DB8:1::1\/128/);
  assert.match(new HostCLI(t, a, { sim: () => sim }).exec('ping 2001:db8:2::10'), /Respuesta desde 2001:db8:2::10: tiempo<1ms/);
  assert.match(exportDevice(r), /ipv6 unicast-routing[\s\S]* ipv6 address 2001:DB8:1::1\/64/);
});

test('EtherChannel: dos cables entre switches forman un Port-channel (STP no bloquea ninguno) y sigue con uno solo', () => {
  const t = emptyTopology();
  const sw = (n) => newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960', name: n });
  const a = sw('SW1'), b = sw('SW2');
  addLink(t, a, 'Fa0/23', b, 'Fa0/24'); addLink(t, a, 'Fa0/24', b, 'Fa0/23');
  const pc = (n, ip, s2, p) => { const x = newDevice(t, 'pc', { name: n }); x.cfg.mode = 'static'; x.cfg.address = ip; addLink(t, x, 'eth0', s2, p); return x; };
  const p1 = pc('PC1', '10.0.0.1/24', a, 'Fa0/1'), p2 = pc('PC2', '10.0.0.2/24', b, 'Fa0/1');
  let sim = new Sim(t);
  assert.ok(sim.stpPortBlocked(a, 'Fa0/24') || sim.stpPortBlocked(b, 'Fa0/23') || sim.stpPortBlocked(a, 'Fa0/23') || sim.stpPortBlocked(b, 'Fa0/24')); // sin EtherChannel, STP corta uno
  for (const [d, m] of [[a, 'active'], [b, 'passive']]) applyIos(t, d, `interface range Fa0/23 - 24\n channel-group 1 mode ${m}\ninterface Port-channel1\n switchport mode trunk`);
  sim = new Sim(t);
  assert.equal(['Fa0/23', 'Fa0/24'].some((p) => sim.stpPortBlocked(a, p) || sim.stpPortBlocked(b, p)), false);
  assert.equal(a.cfg.ports['Fa0/23'].mode, 'trunk'); // hereda la config del Port-channel
  assert.match(show(t, sim, a, 'etherchannel summary'), /1\s+Po1\(SU\)\s+LACP\s+Fa0\/23\(P\) Fa0\/24\(P\)/);
  assert.equal(sim.test(p1.id, '10.0.0.2').ok, true);
  t.links.find((l) => l.a.port === 'Fa0/23').up = false; sim = new Sim(t);
  assert.equal(sim.test(p1.id, '10.0.0.2').ok, true);
  t.links.find((l) => l.a.port === 'Fa0/23').up = true;
  applyIos(t, b, 'interface range Fa0/23 - 24\n channel-group 1 mode on'); sim = new Sim(t);
  assert.match(show(t, sim, a, 'etherchannel summary'), /modos incompatibles: active de este lado y on/);
  void p2;
});

test('port-security: con más equipos que el máximo, shutdown deja el puerto err-disabled y restrict solo deja pasar al primero', () => {
  const t = emptyTopology();
  const s1 = newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960', name: 'SW' }); const hub = newDevice(t, 'switch', { vendor: 'generic', model: 'sw-u8', name: 'HUB' });
  hub.cfg.unmanaged = true;
  const pc = (n, ip, sw2, p) => { const x = newDevice(t, 'pc', { name: n }); x.cfg.mode = 'static'; x.cfg.address = ip; addLink(t, x, 'eth0', sw2, p); return x; };
  const srv = pc('SRV', '10.0.0.100/24', s1, 'Fa0/2');
  addLink(t, s1, 'Fa0/1', hub, hub.ports[0].name);
  const a = pc('A', '10.0.0.1/24', hub, hub.ports[1].name), b = pc('B', '10.0.0.2/24', hub, hub.ports[2].name);
  const ios = new IOS(t, s1, {}); ios.priv = true; ios.exec('conf t'); ios.exec('interface Fa0/1');
  assert.match(ios.exec('switchport port-security'), /Command rejected: FastEthernet0\/1 is a dynamic port/);
  applyIos(t, s1, 'interface Fa0/1\n switchport mode access\n switchport port-security');
  let sim = new Sim(t);
  assert.equal(sim.test(a.id, '10.0.0.100').ok, false); assert.equal(sim.test(b.id, '10.0.0.100').ok, false);
  assert.match(show(t, sim, s1, 'port-security'), /Fa0\/1\s+1\s+1\s+1\s+Shutdown\s+\(err-disabled\)/);
  applyIos(t, s1, 'interface Fa0/1\n switchport port-security violation restrict'); sim = new Sim(t);
  assert.equal(sim.test(a.id, '10.0.0.100').ok, true); assert.equal(sim.test(b.id, '10.0.0.100').ok, false);
  applyIos(t, s1, 'interface Fa0/1\n switchport port-security maximum 2'); sim = new Sim(t);
  assert.equal(sim.test(b.id, '10.0.0.100').ok, true);
  void srv;
});

test('consola RouterOS: menús sin barra, abreviaturas y errores con el mismo texto que el CHR 7.24.7, más la explicación', () => {
  const t = emptyTopology(); const d = newDevice(t, 'router', { vendor: 'mikrotik', model: 'mt-hex' });
  const r = new RouterOS(t, d, { sim: () => new Sim(t) }); r.hints = true;
  assert.equal(r.exec('ip'), ''); assert.match(r.prompt(), /\] \/ip>$/);
  r.exec('address'); assert.match(r.prompt(), /\/ip\/address>$/);
  r.exec('..'); assert.match(r.prompt(), /\/ip>$/); r.exec('/'); assert.match(r.prompt(), /\] >$/);
  assert.match(r.exec('/ip addres pr'), /^Flags/);
  assert.match(r.exec('/ip a print'), /^bad command name a \(line 1 column 5\)\n↳ .*ambiguo/);
  assert.match(r.exec('/system reboot2'), /^bad command name reboot2 \(line 1 column 9\)/);
  assert.match(r.exec('show ip route'), /^bad command name show \(line 1 column 1\)\n↳ En RouterOS no hay «show»/);
  assert.match(r.exec('/ip address add address=10.0.0.1/33 interface=ether1'), /^value of netmask out of range \(0\.\.32\)/);
  assert.match(r.exec('/ip address add address=300.1.1.1/24 interface=ether1'), /^invalid value for argument address/);
  assert.match(r.exec('/ip address add address=10.0.0.1/24 interface=ether99'), /^input does not match any value of interface/);
  assert.match(r.exec('/ip firewall nat add chain=srcnat action=masquerade out-interface-list=WAN'), /^input does not match any value of interface-list/);
  assert.match(r.exec('/ip firewall filter add chain=input action=dropp'), /^syntax error \(line 1 column 44\)/);
  assert.match(r.exec('/ip firewall filter add chain=input protocol=tcp dst-port=99999 action=drop'), /^value of range out of range \(0\.\.65535\)/);
  assert.match(r.exec('/ip pool add name=p ranges=10.0.0.1-10.0.0.300'), /^value of range must have ip address after '-'/);
  assert.match(r.exec('/ip route add gateway=1.2.3.4 distance=300'), /^value of distance out of range \(1\.\.255\)/);
  assert.match(r.exec('/interface vlan add name=v1 interface=ether1 vlan-id=5000'), /^value of vlan-id out of range \(1\.\.4094\)/);
  assert.match(r.exec('/interface ethernet set ether99 disabled=yes'), /^no such item/);
  r.exec('/interface bridge add name=br'); assert.match(r.exec('/interface bridge add name=br'), /^failure: already have interface with name br/);
  // parámetro obligatorio que falta: RouterOS lo pide en un prompt aparte
  assert.equal(r.exec('/ip address add interface=ether1'), ''); assert.equal(r.prompt(), 'address:');
  r.exec('10.1.1.1/24'); assert.match(r.exec('/ip address print'), /10\.1\.1\.1\/24/);
  // sin hints (importar, tests) el texto es solo el del equipo real
  r.hints = false; assert.equal(r.exec('ipconfig'), 'bad command name ipconfig (line 1 column 1)');
});

test('consola IOS y de la PC: explicación debajo del error, y un comando global desde (config-if)# vuelve a (config)# como IOS', () => {
  const t = emptyTopology(); const d = newDevice(t, 'router', { vendor: 'cisco', model: 'cs-2911' }); const pc = newDevice(t, 'pc', {});
  const ios = new IOS(t, d, { sim: () => new Sim(t) }); ios.hints = true;
  assert.match(ios.exec('conf t'), /^% Invalid input detected at '\^' marker\.\n↳ .*enable/);
  ios.exec('enable'); ios.exec('conf t');
  assert.match(ios.exec('ip address 1.1.1.1 255.255.255.0'), /↳ Ese comando va dentro de una interfaz/);
  assert.match(ios.exec('show ip route'), /↳ .*do show ip route/);
  ios.exec('interface Gi0/0'); assert.equal(ios.exec('hostname R9'), ''); assert.equal(ios.prompt(), 'R9(config)#');
  const host = new HostCLI(t, pc, { sim: () => new Sim(t) }); host.hints = true;
  assert.match(host.exec('show ip route'), /^"show" no se reconoce como un comando interno o externo,\nprograma o archivo por lotes ejecutable\.\n↳ Eso es de Cisco IOS/);
});
