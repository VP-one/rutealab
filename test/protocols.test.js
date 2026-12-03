import test from 'node:test';
import assert from 'node:assert';
import { Sim } from '../src/lab/engine/sim.js';
import { IOS } from '../src/lab/parsers/ios.js';
import { HostCLI } from '../src/lab/parsers/hostcli.js';
import { emptyTopology, newDevice, addLink } from '../src/lab/engine/model.js';
import { exportDevice } from '../src/lab/engine/export.js';

const cfg = (t, d, text) => { const r = new IOS(t, d, { sim: () => new Sim(t) }).importText(text); assert.deepEqual(r.warnings, [], `${d.name}: ${r.warnings.join('; ')}`); };
const pc = (t, name, mode = 'dhcp', address = '', gateway = '') => { const d = newDevice(t, 'pc', { name }); d.cfg.mode = mode; d.cfg.address = address; d.cfg.gateway = gateway; return d; };
const ping = (t, sim, d, ip) => new HostCLI(t, d, { sim: () => sim }).exec(`ping ${ip}`);
const show = (t, sim, d, what) => { const s = new IOS(t, d, { sim: () => sim }); s.priv = true; return s.exec(`show ${what}`); };

test('switch multicapa: ip routing entre SVIs, pool DHCP en el switch', () => {
  const t = emptyTopology();
  const ml = newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-3560', name: 'MLS' });
  const a = pc(t, 'PC-A'), b = pc(t, 'PC-B');
  addLink(t, a, 'eth0', ml, 'Fa0/1'); addLink(t, b, 'eth0', ml, 'Fa0/2');
  cfg(t, ml, `vlan 10\nvlan 20\ninterface Fa0/1\n switchport mode access\n switchport access vlan 10\ninterface Fa0/2\n switchport mode access\n switchport access vlan 20\ninterface Vlan10\n ip address 10.0.10.1 255.255.255.0\n no shutdown\ninterface Vlan20\n ip address 10.0.20.1 255.255.255.0\n no shutdown\nip dhcp excluded-address 10.0.10.1 10.0.10.9\nip dhcp excluded-address 10.0.20.1 10.0.20.9\nip dhcp pool V10\n network 10.0.10.0 255.255.255.0\n default-router 10.0.10.1\nip dhcp pool V20\n network 10.0.20.0 255.255.255.0\n default-router 10.0.20.1`);
  let sim = new Sim(t);
  assert.equal(sim.hostIp(a).address, '10.0.10.10/24');
  assert.equal(sim.hostIp(b).address, '10.0.20.10/24');
  // sin ip routing el switch no rutea
  assert.match(ping(t, sim, a, '10.0.20.10'), /Tiempo de espera agotado|inaccesible/);
  cfg(t, ml, 'ip routing');
  sim = new Sim(t);
  assert.match(ping(t, sim, a, '10.0.20.10'), /recibidos = [34]/);
  assert.match(ping(t, sim, a, '10.0.20.1'), /TTL=255/);
  assert.match(show(t, sim, ml, 'ip route'), /C\s+10\.0\.20\.0\/24 is directly connected, Vlan20/);
  assert.match(exportDevice(ml), /^ip routing$/m);
  // en un 2960 «ip routing» no existe
  const sw = newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960', name: 'SW2960' });
  const r = new IOS(t, sw, {}); r.mode = 'config'; r.priv = true;
  assert.match(r.exec('ip routing'), /Invalid input/);
});

test('DHCP relay: ip helper-address en la SVI hacia un router central', () => {
  const t = emptyTopology();
  const r1 = newDevice(t, 'router', { vendor: 'cisco', model: 'cs-2911', name: 'R1' });
  const ml = newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-3560', name: 'MLS' });
  const a = pc(t, 'PC-A');
  addLink(t, r1, 'Gi0/0', ml, 'Gi0/1'); addLink(t, a, 'eth0', ml, 'Fa0/1');
  cfg(t, ml, `ip routing\nvlan 10\ninterface Fa0/1\n switchport access vlan 10\ninterface Gi0/1\n no switchport\n ip address 10.255.0.2 255.255.255.252\ninterface Vlan10\n ip address 10.0.10.1 255.255.255.0\n ip helper-address 10.255.0.1\nip route 0.0.0.0 0.0.0.0 10.255.0.1`);
  cfg(t, r1, `interface Gi0/0\n ip address 10.255.0.1 255.255.255.252\n no shutdown\nip route 10.0.10.0 255.255.255.0 10.255.0.2\nip dhcp excluded-address 10.0.10.1 10.0.10.20\nip dhcp pool OFI\n network 10.0.10.0 255.255.255.0\n default-router 10.0.10.1\n dns-server 8.8.8.8`);
  const sim = new Sim(t);
  const l = sim.hostIp(a);
  assert.equal(l?.address, '10.0.10.21/24', 'toma IP del pool del router a través del relay');
  assert.equal(l.gateway, '10.0.10.1');
  assert.equal(l.relay, 'MLS');
  assert.match(ping(t, sim, a, '10.255.0.1'), /recibidos = [34]/);
  // sin helper no hay IP
  ml.cfg.svis.find((s) => s.vlan === 10).helper = '';
  assert.equal(new Sim(t).hostIp(a), null);
});

function triangle(proto) {
  const t = emptyTopology();
  const R = [1, 2, 3].map((i) => newDevice(t, 'router', { vendor: 'cisco', model: 'cs-2911', name: `R${i}` }));
  addLink(t, R[0], 'Gi0/0', R[1], 'Gi0/0'); // 10.0.12.0/30
  addLink(t, R[1], 'Gi0/1', R[2], 'Gi0/1'); // 10.0.23.0/30
  addLink(t, R[0], 'Se0/0/0', R[2], 'Se0/0/0'); // 10.0.13.0/30 (serial, lento)
  const lan = [1, 2, 3].map((i) => { const p = pc(t, `PC${i}`, 'static', `192.168.${i}.10/24`, `192.168.${i}.1`); addLink(t, p, 'eth0', R[i - 1], 'Gi0/2'); return p; });
  const ifs = {
    1: [['Gi0/0', '10.0.12.1'], ['Se0/0/0', '10.0.13.1'], ['Gi0/2', '192.168.1.1', 24]],
    2: [['Gi0/0', '10.0.12.2'], ['Gi0/1', '10.0.23.2'], ['Gi0/2', '192.168.2.1', 24]],
    3: [['Gi0/1', '10.0.23.1'], ['Se0/0/0', '10.0.13.2'], ['Gi0/2', '192.168.3.1', 24]],
  };
  for (const i of [1, 2, 3]) {
    const txt = ifs[i].map(([n, ip, p]) => `interface ${n}\n ip address ${ip} ${p === 24 ? '255.255.255.0' : '255.255.255.252'}\n no shutdown`).join('\n');
    const rt = proto === 'ospf' ? `router ospf 1\n network 10.0.0.0 0.255.255.255 area 0\n network 192.168.${i}.0 0.0.0.255 area 0\n passive-interface Gi0/2`
      : proto === 'rip' ? `router rip\n version 2\n no auto-summary\n network 10.0.0.0\n network 192.168.${i}.0\n passive-interface Gi0/2`
        : `router eigrp 100\n network 10.0.0.0\n network 192.168.${i}.0\n no auto-summary`;
    cfg(t, R[i - 1], `${txt}\n${rt}`);
  }
  return { t, R, lan };
}

test('OSPF en triángulo: vecinos, costo por ancho de banda y reconvergencia', () => {
  const { t, R, lan } = triangle('ospf');
  let sim = new Sim(t);
  const r1 = sim.routesOf(R[0]);
  const to3 = r1.find((r) => r.dst === '192.168.3.0/24' && r.selected);
  assert.equal(to3.kind, 'O'); assert.equal(to3.distance, 110);
  assert.equal(to3.nexthop, '10.0.12.2', 'prefiere Gi+Gi (costo 3) antes que el serial (costo 65)');
  assert.equal(to3.metric, 3);
  assert.match(show(t, sim, R[0], 'ip route'), /O\s+192\.168\.3\.0\/24 \[110\/3\] via 10\.0\.12\.2/);
  assert.match(show(t, sim, R[0], 'ip ospf neighbor'), /10\.0\.12\.2/);
  assert.equal(sim.dynInfo.nbrs.get(R[0].id).length, 2, 'R1 tiene dos vecinos (la LAN es pasiva)');
  assert.match(ping(t, sim, lan[0], '192.168.3.10'), /recibidos = [34]/);
  // se cae el enlace R1–R2: reconverge por el serial
  t.links.find((l) => l.a.port === 'Gi0/0' && l.a.dev === R[0].id).up = false;
  sim = new Sim(t);
  assert.equal(sim.routesOf(R[0]).find((r) => r.dst === '192.168.3.0/24' && r.selected).nexthop, '10.0.13.2');
  assert.match(ping(t, sim, lan[0], '192.168.3.10'), /recibidos = [34]/);
  assert.match(exportDevice(R[0]), /router ospf 1\n passive-interface Gi0\/2\n network 10\.0\.0\.0 0\.255\.255\.255 area 0/);
});

test('RIP v2 y EIGRP: métrica por saltos y por ancho de banda', () => {
  const rip = triangle('rip');
  const s1 = new Sim(rip.t);
  const r = s1.routesOf(rip.R[0]).find((x) => x.dst === '192.168.3.0/24' && x.selected);
  assert.equal(r.kind, 'R'); assert.equal(r.metric, 1, 'RIP va directo por el serial: 1 salto');
  assert.equal(r.nexthop, '10.0.13.2');
  assert.match(ping(rip.t, s1, rip.lan[0], '192.168.2.10'), /recibidos = [34]/);
  const eig = triangle('eigrp');
  const s2 = new Sim(eig.t);
  const e = s2.routesOf(eig.R[0]).find((x) => x.dst === '192.168.3.0/24' && x.selected);
  assert.equal(e.kind, 'D'); assert.equal(e.distance, 90);
  assert.equal(e.nexthop, '10.0.12.2', 'EIGRP evita el serial');
  assert.equal(e.metric, 3328, '256 × (10^7/10^6 + 3 × 10 µs / 10) = 256 × 13');
});

test('OSPF anuncia la ruta por defecto con default-information originate', () => {
  const { t, R } = triangle('ospf');
  cfg(t, R[1], 'ip route 0.0.0.0 0.0.0.0 Gi0/2\nrouter ospf 1\n default-information originate');
  const sim = new Sim(t);
  const d = sim.routesOf(R[0]).find((x) => x.dst === '0.0.0.0/0' && x.selected);
  assert.equal(d.kind, 'O*E2'); assert.equal(d.nexthop, '10.0.12.2');
});

test('STP en triángulo de switches: un puerto bloqueado, raíz por prioridad y ping que sigue andando', () => {
  const t = emptyTopology();
  const S = [1, 2, 3].map((i) => newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960', name: `S${i}` }));
  addLink(t, S[0], 'Gi0/1', S[1], 'Gi0/1');
  addLink(t, S[1], 'Gi0/2', S[2], 'Gi0/2');
  addLink(t, S[0], 'Gi0/2', S[2], 'Gi0/1');
  const a = pc(t, 'PC-A', 'static', '192.168.1.1/24'), b = pc(t, 'PC-B', 'static', '192.168.1.2/24');
  addLink(t, a, 'eth0', S[1], 'Fa0/1'); addLink(t, b, 'eth0', S[2], 'Fa0/1');
  cfg(t, S[0], 'spanning-tree vlan 1 priority 4096');
  const sim = new Sim(t);
  assert.ok(sim.stp.info.get(`${S[0].id}|1`).isRoot, 'S1 es raíz por prioridad 4096');
  const blk = [...sim.stp.blocked];
  assert.equal(blk.length, 1, 'exactamente un puerto bloqueado');
  assert.ok(blk[0].startsWith(S[1].id) || blk[0].startsWith(S[2].id), 'el bloqueado está entre S2 y S3');
  assert.match(ping(t, sim, a, '192.168.1.2'), /recibidos = [34]/);
  const st = show(t, sim, S[0], 'spanning-tree');
  assert.match(st, /VLAN0001/); assert.match(st, /This bridge is the root/); assert.match(st, /Gi0\/1\s+Desg FWD 4\s+128\.25/);
  const blkDev = blk[0].startsWith(S[1].id) ? S[1] : S[2];
  assert.match(show(t, sim, blkDev, 'spanning-tree'), /Altn BLK/);
  // se cae el enlace raíz de quien no bloquea → el bloqueado pasa a FWD
  t.links[0].up = false;
  const s2 = new Sim(t);
  assert.equal(s2.stp.blocked.size, 0);
  assert.match(ping(t, s2, a, '192.168.1.2'), /recibidos = [34]/);
});

test('NAT con sobrecarga y rutas estáticas entre dos routers', () => {
  const t = emptyTopology();
  const r1 = newDevice(t, 'router', { vendor: 'cisco', model: 'cs-2911', name: 'R1' });
  const r2 = newDevice(t, 'router', { vendor: 'cisco', model: 'cs-2911', name: 'R2' });
  const a = pc(t, 'PC-A', 'static', '192.168.1.10/24', '192.168.1.1');
  const srv = newDevice(t, 'server', { name: 'WEB' }); srv.cfg.mode = 'static'; srv.cfg.address = '203.0.113.10/24'; srv.cfg.gateway = '203.0.113.1'; srv.cfg.services = [80];
  addLink(t, a, 'eth0', r1, 'Gi0/0'); addLink(t, r1, 'Se0/0/0', r2, 'Se0/0/0'); addLink(t, srv, 'eth0', r2, 'Gi0/0');
  cfg(t, r1, `interface Gi0/0\n ip address 192.168.1.1 255.255.255.0\n ip nat inside\n no shutdown\ninterface Se0/0/0\n ip address 200.0.0.1 255.255.255.252\n ip nat outside\n clock rate 64000\n no shutdown\naccess-list 1 permit 192.168.1.0 0.0.0.255\nip nat inside source list 1 interface Se0/0/0 overload\nip route 0.0.0.0 0.0.0.0 200.0.0.2`);
  cfg(t, r2, `interface Gi0/0\n ip address 203.0.113.1 255.255.255.0\n no shutdown\ninterface Se0/0/0\n ip address 200.0.0.2 255.255.255.252\n no shutdown`);
  const sim = new Sim(t);
  const run = sim.test(a.id, '203.0.113.10', { proto: 'tcp', port: 80 });
  assert.equal(run.status, 'ok', run.reason);
  assert.ok(run.trace.some((x) => /srcnat.*200\.0\.0\.1/.test(x.msg)), 'traduce a la IP de Se0/0/0');
  // sin la ruta por defecto en R1 no llega
  r1.cfg.routes = [];
  assert.match(new Sim(t).test(a.id, '203.0.113.10').reason, /sin ruta/);
});

test('bucle con switches no administrables: error de tormenta de broadcast', async () => {
  const { validate } = await import('../src/lab/engine/validate.js');
  const t = emptyTopology();
  const A = newDevice(t, 'switch', { model: 'sw-u8', name: 'U1' }), B = newDevice(t, 'switch', { model: 'sw-u8', name: 'U2' });
  addLink(t, A, A.ports[0].name, B, B.ports[0].name); addLink(t, A, A.ports[1].name, B, B.ports[1].name);
  assert.ok(validate(t, new Sim(t)).some((p) => p.level === 'error' && /Bucle de capa 2/.test(p.msg)));
  const t2 = emptyTopology();
  const C = newDevice(t2, 'switch', { vendor: 'cisco', model: 'cs-2960', name: 'C1' }), D = newDevice(t2, 'switch', { vendor: 'cisco', model: 'cs-2960', name: 'C2' });
  addLink(t2, C, 'Gi0/1', D, 'Gi0/1'); addLink(t2, C, 'Gi0/2', D, 'Gi0/2');
  const v2 = validate(t2, new Sim(t2));
  assert.ok(!v2.some((p) => /Bucle/.test(p.msg)), 'con STP no hay error');
  assert.ok(v2.some((p) => /STP bloquea/.test(p.msg)));
});

test('comparación con Packet Tracer 9.0.1 (20/11/2026): OSPF, STP, multicapa + relay + NAT', async () => {
  const { A, B, C } = await import('./fixtures/pt-compare.mjs');
  // OSPF: R1 llega a 192.168.3.0/24 por R2 con costo 3; con Gi0/0 apagada, por el enlace de costo 50 → 51
  let x = A(), s = new Sim(x.t);
  assert.match(show(x.t, s, x.r1, 'ip route'), /O\s+10\.0\.23\.0\/30 \[110\/2\] via 10\.0\.12\.2, \S+, GigabitEthernet0\/0/);
  assert.match(show(x.t, s, x.r1, 'ip route'), /O\s+192\.168\.3\.0\/24 \[110\/3\] via 10\.0\.12\.2/);
  assert.match(show(x.t, s, x.r1, 'ip route'), /10\.0\.0\.0\/8 is variably subnetted, 5 subnets, 2 masks/);
  const nb = show(x.t, s, x.r1, 'ip ospf neighbor');
  assert.match(nb, /3\.3\.3\.3\s+1\s+FULL\/DR\s+\S+\s+10\.0\.13\.2\s+GigabitEthernet0\/1/); assert.match(nb, /2\.2\.2\.2\s+1\s+FULL\/DR\s+\S+\s+10\.0\.12\.2\s+GigabitEthernet0\/0/);
  // Packet Tracer: el primer ping pierde uno (el router hace ARP) y después responde con TTL 125 (3 routers)
  const p1 = ping(x.t, s, x.p1, '192.168.3.10'); assert.match(p1, /^Tiempo de espera agotado/m); assert.match(p1, /recibidos = 3/); assert.match(p1, /TTL=125/);
  assert.match(ping(x.t, s, x.p1, '192.168.3.10'), /recibidos = 4/);
  x.r1.cfg.ifaces['Gi0/0'].disabled = true; s = new Sim(x.t);
  assert.match(show(x.t, s, x.r1, 'ip route'), /O\s+192\.168\.3\.0\/24 \[110\/51\] via 10\.0\.13\.2/);
  assert.match(ping(x.t, s, x.p1, '192.168.3.10'), /TTL=126/);
  // STP: un solo puerto Altn BLK en el enlace S2–S3, raíz 4097, costo 19 por Fast Ethernet
  const y = B(); s = new Sim(y.t);
  assert.equal(s.stp.blocked.size, 1);
  const blk = y.S.find((d) => [...s.stp.blocked][0].startsWith(d.id));
  assert.ok(blk === y.S[1] || blk === y.S[2]);
  const st = show(y.t, s, blk, 'spanning-tree');
  assert.match(st, /Priority\s+4097/); assert.match(st, /Cost\s+19/); // cuál de los dos bloquea depende de las MAC (en PT bloqueó S3); el formato es el mismo
  if (blk === y.S[2]) { assert.match(st, /Port\s+2\(FastEthernet0\/2\)/); assert.match(st, /Fa0\/1\s+Altn BLK 19\s+128\.1\s+P2p/); }
  else { assert.match(st, /Port\s+1\(FastEthernet0\/1\)/); assert.match(st, /Fa0\/2\s+Altn BLK 19\s+128\.2\s+P2p/); }
  assert.match(ping(y.t, s, y.a, '192.168.50.2'), /recibidos = 4[\s\S]*/); assert.match(ping(y.t, s, y.a, '192.168.50.2'), /TTL=128/);
  // Multicapa + relay + NAT: 10.0.10.10 y 10.0.20.10 del pool de R4; TTL 127 / 255 / 254 / 126 como en PT
  const z = C(); s = new Sim(z.t);
  assert.equal(s.hostIp(z.a).address, '10.0.10.10/24'); assert.equal(s.hostIp(z.b).address, '10.0.20.10/24');
  const q = (ip) => ping(z.t, s, z.a, ip);
  const a1 = q('10.0.20.10'); assert.match(a1, /recibidos = 3/); assert.match(a1, /TTL=127/);
  const a2 = q('10.0.10.1'); assert.match(a2, /recibidos = 4/); assert.match(a2, /TTL=255/);
  const a3 = q('10.255.0.1'); assert.match(a3, /recibidos = 4/); assert.match(a3, /TTL=254/);
  const a4 = q('200.0.0.10'); assert.match(a4, /recibidos = 3/); assert.match(a4, /TTL=126/);
  assert.ok(s.test(z.a.id, '200.0.0.10').trace.some((t) => /srcnat.*200\.0\.0\.1/.test(t.msg)));
  assert.match(show(z.t, s, z.r, 'ip dhcp binding'), /10\.0\.10\.10[\s\S]*10\.0\.20\.10/);
});

test('IOS rechaza la dirección de red o de broadcast en una interfaz', () => {
  const t = emptyTopology();
  const r = newDevice(t, 'router', { vendor: 'cisco', model: 'cs-2911', name: 'R' });
  const i = new IOS(t, r, {}); i.priv = true; i.mode = 'config';
  i.exec('interface Gi0/0');
  assert.equal(i.exec('ip address 10.0.23.3 255.255.255.252'), 'Bad mask /30 for address 10.0.23.3');
  assert.equal(r.cfg.addresses.length, 0);
  assert.equal(i.exec('ip address 10.0.23.1 255.255.255.252'), '');
  assert.equal(i.exec('ip address 10.0.23.0 255.255.255.252'), 'Bad mask /30 for address 10.0.23.0');
  assert.equal(r.cfg.addresses[0].address, '10.0.23.1/30', 'conserva la anterior');
});

test('servidor con servicios DHCP y DNS como Server-PT (directo y por relay)', () => {
  const t = emptyTopology();
  const sw = newDevice(t, 'switch', { vendor: 'cisco', model: 'cs-2960', name: 'SW' });
  const srv = newDevice(t, 'server', { name: 'SRV' }); srv.cfg.mode = 'static'; srv.cfg.address = '192.168.1.2/24'; srv.cfg.gateway = '192.168.1.1';
  srv.cfg.dhcp = { on: true, pools: [{ name: 'serverPool', gateway: '192.168.1.1', dns: '192.168.1.2', start: '192.168.1.0', mask: '255.255.255.0', max: 50 }, { name: 'remota', gateway: '10.9.9.1', dns: '192.168.1.2', start: '10.9.9.100', mask: '255.255.255.0', max: 20 }] };
  srv.cfg.dnsOn = true; srv.cfg.dnsRecords = [{ name: 'intranet.lab', type: 'A', address: '192.168.1.2' }]; srv.cfg.services = [53, 80, 67];
  const a = pc(t, 'PC-A');
  addLink(t, srv, 'eth0', sw, 'Fa0/1'); addLink(t, a, 'eth0', sw, 'Fa0/2');
  let sim = new Sim(t);
  const l = sim.hostIp(a);
  assert.equal(l.address, '192.168.1.3/24', 'saltea la red (.0), el gateway (.1) y la IP del servidor (.2)');
  assert.notEqual(l.ip, '192.168.1.0'); assert.notEqual(l.ip, '192.168.1.2'); assert.notEqual(l.ip, '192.168.1.1');
  assert.equal(l.server, 'SRV'); assert.deepEqual(l.dns, ['192.168.1.2']);
  const r = sim.test(a.id, 'intranet.lab', { proto: 'tcp', port: 80 });
  assert.equal(r.status, 'ok', r.reason); assert.equal(r.dstIp, '192.168.1.2');
  // otra red detrás de un router con helper apuntando al servidor
  const r1 = newDevice(t, 'router', { vendor: 'cisco', model: 'cs-2911', name: 'R1' });
  const b = pc(t, 'PC-B');
  addLink(t, r1, 'Gi0/0', sw, 'Fa0/3'); addLink(t, b, 'eth0', r1, 'Gi0/1');
  cfg(t, r1, 'interface Gi0/0\n ip address 192.168.1.1 255.255.255.0\n no shutdown\ninterface Gi0/1\n ip address 10.9.9.1 255.255.255.0\n ip helper-address 192.168.1.2\n no shutdown');
  sim = new Sim(t);
  assert.equal(sim.hostIp(b)?.address, '10.9.9.100/24'); assert.equal(sim.hostIp(b).relay, 'R1');
  // apagado: el servidor no reparte
  srv.off = true; sim = new Sim(t);
  assert.equal(sim.hostIp(b), null);
});
