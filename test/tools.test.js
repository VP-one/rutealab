import test from 'node:test';
import assert from 'node:assert';
import { resolveCmd, macOf, arpTable, macTable, portRows, addScenario, runScenario } from '../src/lab/ui/tools.js';
import { TEMPLATES } from '../src/lab/templates.js';
import { Sim } from '../src/lab/engine/sim.js';
import { IOS } from '../src/lab/parsers/ios.js';

const appFor = (t) => { let sim = null; return { topo: t, sim: () => sim || (sim = new Sim(t)), save() {}, showRun() {} }; };

test('comando resuelto como en el IOS Command Log', () => {
  const sw = { type: 'switch', vendor: 'cisco' };
  assert.equal(resolveCmd(sw, 'sh ip int br'), 'show ip interface brief');
  assert.equal(resolveCmd(sw, 'conf t'), 'configure terminal');
  assert.equal(resolveCmd(sw, 'int g0/1'), 'interface GigabitEthernet0/1');
  assert.equal(resolveCmd(sw, 'no shu'), 'no shutdown');
  assert.equal(resolveCmd({ type: 'router', vendor: 'mikrotik' }, '/ip address print'), '/ip address print');
});
test('MAC estable y con formato Cisco', () => {
  const d = { id: 'dX' };
  assert.match(macOf(d, 'eth0'), /^[0-9A-F]{4}\.[0-9A-F]{4}\.[0-9A-F]{4}$/);
  assert.equal(macOf(d, 'eth0'), macOf(d, 'eth0'));
  assert.notEqual(macOf(d, 'eth0'), macOf(d, 'eth1'));
});
test('inspeccionar: puertos, ARP y MAC sobre la plantilla pyme', () => {
  const t = TEMPLATES.find((x) => x.id === 'pyme').build();
  const app = appFor(t);
  const r = t.devices.find((d) => d.type === 'router');
  const sw = t.devices.find((d) => d.type === 'switch');
  assert.ok(portRows(app, r).some((p) => p.up));
  assert.ok(arpTable(app, r).length > 2, 'el router ve vecinos por ARP');
  const mt = macTable(app, sw);
  assert.ok(mt.length > 0, 'el switch aprende MACs');
});
test('escenarios guardados: esperado vs. obtenido', () => {
  const t = TEMPLATES.find((x) => x.id === 'pyme').build();
  const app = appFor(t);
  const pc = t.devices.find((d) => d.type === 'pc');
  const x = addScenario(app, { src: pc.id, dst: '8.8.8.8', proto: 'icmp', port: 0 });
  assert.equal(addScenario(app, { src: pc.id, dst: '8.8.8.8', proto: 'icmp', port: 0 }), x, 'no duplica');
  const last = runScenario(app, x);
  assert.ok(['ok', 'fail', 'closed'].includes(last.status));
  x.expect = last.status === 'fail' ? 'fail' : 'ok';
  assert.equal(runScenario(app, x).pass, true);
});
test('IOS: palabra suelta se intenta como nombre de equipo', () => {
  const t = TEMPLATES.find((x) => x.id === 'cisco').build();
  const d = t.devices.find((x) => x.type === 'router');
  const cli = new IOS(t, d, { sim: () => new Sim(t) });
  assert.match(cli.exec('q'), /Translating "q"/);
  cli.exec('en'); assert.match(cli.prompt(), /#$/, 'en = enable en modo exec');
  cli.exec('enable'); cli.exec('conf t'); cli.exec('no ip domain-lookup'); cli.exec('end');
  assert.doesNotMatch(cli.exec('q'), /Translating/);
});

import { buildEvents, buildPdu } from '../src/lab/ui/simmode.js';
test('modo simulación: eventos ARP + ICMP y trama armada', () => {
  const t = TEMPLATES.find((x) => x.id === 'pyme').build();
  const app = appFor(t);
  const pc = t.devices.find((d) => d.name === 'PC-GESTION');
  const r = app.sim().test(pc.id, '8.8.8.8', { proto: 'icmp' });
  const ev = buildEvents(app, r);
  app.simEvents = ev;
  assert.ok(ev.some((e) => e.type === 'ARP' && e.op === 'req'), 'hay ARP');
  const ic = ev.filter((e) => e.type === 'ICMP');
  assert.ok(ic.length >= 2, 'hay ICMP');
  assert.equal(ev[ev.length - 1].end, true);
  const pk = buildPdu(app, ic[0]);
  assert.deepEqual(pk.layers.map((L) => L.short).slice(-2), ['IPv4', 'ICMP']);
  const tagged = ev.find((e) => e.type === 'ICMP' && buildPdu(app, e).layers[0].short.startsWith('Eth·VLAN'));
  assert.ok(tagged, 'algún tramo viaja etiquetado por el troncal');
  const blocked = app.sim().test(t.devices.find((d) => d.name === 'CELULAR-INVITADO').id, app.sim().hostIp(pc).ip, { proto: 'icmp' });
  const ev2 = buildEvents(app, blocked);
  assert.equal(ev2[ev2.length - 1].status, 'fail');
});

import { eqDiff } from '../src/lab/ui/tools.js';
test('comandos equivalentes: diff con contexto', () => {
  const a = 'hostname SW\n!\ninterface Fa0/1\n switchport mode access\n!\n';
  const b = 'hostname SW\n!\ninterface Fa0/1\n switchport mode trunk\n!\n';
  const d = eqDiff(a, b);
  assert.deepEqual(d.map((x) => x.k), ['ctx', 'add', 'del']);
  assert.equal(d[0].t, 'interface Fa0/1');
  assert.equal(d[1].t.trim(), 'switchport mode trunk');
  const r = eqDiff('/ip address\nadd address=10.0.0.1/24 interface=ether2\n', '/ip address\nadd address=10.0.0.1/24 interface=ether2\nadd address=10.0.1.1/24 interface=ether3\n');
  assert.deepEqual(r.map((x) => x.t), ['/ip address', 'add address=10.0.1.1/24 interface=ether3']);
});

import { HostCLI } from '../src/lab/parsers/hostcli.js';
test('comparación con Packet Tracer 9.0.1 (20/11/2026): router-on-a-stick + ACL', () => {
  const t = TEMPLATES.find((x) => x.id === 'cisco').build();
  const isp = t.devices.find((d) => d.type === 'isp');
  t.links = t.links.filter((l) => l.a.dev !== isp.id && l.b.dev !== isp.id); t.devices = t.devices.filter((d) => d !== isp);
  const sim = new Sim(t), D = (n) => t.devices.find((d) => d.name === n);
  const of = D('PC-OFICINA'), ta = D('PC-TALLER');
  // DHCP: Packet Tracer dio 10.10.10.10 y 10.10.20.10 con gateway .1
  assert.equal(sim.hostIp(of).address, '10.10.10.10/24'); assert.equal(sim.hostIp(of).gateway, '10.10.10.1');
  assert.equal(sim.hostIp(ta).address, '10.10.20.10/24'); assert.equal(sim.hostIp(ta).gateway, '10.10.20.1');
  const cli = (d) => new HostCLI(t, d, { sim: () => sim });
  // Oficina → gateways: 4/4 con TTL=255 (responde el router Cisco)
  assert.match(cli(of).exec('ping 10.10.10.1'), /recibidos = 4[\s\S]*/); assert.match(cli(of).exec('ping 10.10.10.1'), /TTL=255/);
  assert.match(cli(of).exec('ping 10.10.20.1'), /recibidos = 4/);
  // Taller → su gateway 4/4; → Oficina y → 10.10.10.1: "Destination host unreachable" desde 10.10.20.1
  assert.match(cli(ta).exec('ping 10.10.20.1'), /recibidos = 4/);
  assert.match(cli(ta).exec('ping 10.10.10.10'), /Respuesta desde 10\.10\.20\.1: Host de destino inaccesible/);
  assert.match(cli(ta).exec('ping 10.10.10.1'), /Respuesta desde 10\.10\.20\.1: Host de destino inaccesible/);
  // Oficina → Taller: Request timed out (la respuesta la corta la ACL)
  assert.match(cli(of).exec('ping 10.10.20.10'), /Tiempo de espera agotado/);
});

test('reporte de diferencias: contraseñas y claves salen tapadas', async () => {
  const { redactText, redactTopo, hasSecrets, MASK } = await import('../src/lab/redact.js');
  const { emptyTopology, newDevice } = await import('../src/lab/engine/model.js');
  const { RouterOS } = await import('../src/lab/parsers/routeros.js');
  const { IOS } = await import('../src/lab/parsers/ios.js');
  const t = emptyTopology();
  const r = newDevice(t, 'router', { vendor: 'mikrotik', name: 'R' });
  new RouterOS(t, r).importText('/interface pppoe-client add name=pppoe-out1 interface=ether1 user=u123@proveedor password=SuperSecreta1\n/interface wireguard add name=wg1 private-key="aGVsbG9oZWxsb2hlbGxvaGVsbG9oZWxsb2hlbGxvMTI="\n/interface wireguard peers add interface=wg1 public-key="cHVibGljYXB1YmxpY2FwdWJsaWNhcHVibGljYXB1YjE=" preshared-key="cHNrcHNrcHNrcHNrcHNrcHNrcHNrcHNrcHNrcHNrcHM="\n/ppp secret add name=juan password=clavejuan\n/user add name=admin2 password=OtraClave group=full');
  const c = newDevice(t, 'router', { vendor: 'cisco', name: 'C' });
  new IOS(t, c).importText('hostname C\nenable secret 5 $1$abcd$0123456789abcdefghijk.\nusername admin privilege 15 password 7 0822455D0A16\nsnmp-server community publica RO\nline vty 0 4\n password 7 045802150C2E\n');
  t.cmdLog = [{ t: 1, dev: 'R', prompt: '[admin@R] >', cmd: '/interface pppoe-client set 0 password=NuevaClave9', res: '' }];
  assert.equal(hasSecrets(t), true);
  const j = JSON.stringify(redactTopo(t));
  for (const s of ['SuperSecreta1', 'aGVsbG9oZWxsb2hlbGxv', 'cHNrcHNrcHNr', 'clavejuan', 'OtraClave', '$1$abcd', '0822455D0A16', 'publica RO', '045802150C2E', 'NuevaClave9']) assert.ok(!j.includes(s), `quedó a la vista: ${s}`);
  // lo que no es secreto queda: usuario, clave pública, nombres
  for (const s of ['u123@proveedor', 'cHVibGljYXB1YmxpY2F', 'pppoe-out1', 'juan']) assert.ok(j.includes(s), `se tapó de más: ${s}`);
  // la topología original no se toca
  assert.ok(JSON.stringify(t).includes('SuperSecreta1'));
  assert.equal(hasSecrets(redactTopo(t)), false);
  // líneas sueltas, como las que van en «últimos comandos»
  assert.equal(redactText('/interface pppoe-client add user=a password=b interface=ether1'), `/interface pppoe-client add user=a password=${MASK} interface=ether1`);
  assert.equal(redactText('/snmp community add name=privada addresses=10.0.0.0/24'), `/snmp community add name=${MASK} addresses=10.0.0.0/24`);
  assert.equal(redactText('/ip ipsec identity add peer=p1 secret="una clave larga"'), `/ip ipsec identity add peer=p1 secret=${MASK}`);
  assert.equal(redactText('enable secret 5 $1$x$y'), `enable secret ${MASK}`);
  assert.equal(redactText(' crypto isakmp key CLAVEvpn address 1.2.3.4'), ` crypto isakmp key ${MASK} address 1.2.3.4`);
  assert.equal(redactText('ip route 0.0.0.0 0.0.0.0 10.0.0.1'), 'ip route 0.0.0.0 0.0.0.0 10.0.0.1');
  assert.equal(redactText('/interface wireguard peers add public-key="abc=" interface=wg1'), '/interface wireguard peers add public-key="abc=" interface=wg1');
});

test('reporte de diferencias: el cuerpo entra en la URL del issue aunque el informe sea largo', async () => {
  // report.js importa el DOM; acá se prueba solo el recorte, con la misma cuenta
  const src = (await import('node:fs')).readFileSync(new URL('../src/ui/report.js', import.meta.url), 'utf8');
  const fn = src.match(/export function fitEncoded[\s\S]*?\n}\n/)[0].replace('export ', '').replace('max = ISSUE_MAX', 'max = 6000');
  const fitEncoded = new Function(`${fn}; return fitEncoded;`)();
  const long = '### Qué mostró RuteáLab\n```\n' + ' 0  As  0.0.0.0/0  192.168.88.1  1 «ñandú»\n'.repeat(400) + '```';
  const out = fitEncoded(long);
  assert.ok(encodeURIComponent(out).length <= 6000);
  assert.ok(out.endsWith('adjunto)'));
  assert.equal(fitEncoded('corto'), 'corto');
});

test('el código público no nombra redes ni empresas reales', async () => {
  // Rastro que ya se escapó una vez (un dominio de ejemplo con el nombre de una empresa real): queda vigilado
  const { execSync } = await import('node:child_process');
  const files = execSync('git ls-files src test docs README.md scripts .github', { encoding: 'utf8' }).split('\n').filter((f) => f && !/\.(png|gif|woff2)$/.test(f) && f !== 'test/tools.test.js' && !/^docs\/relevamiento-/.test(f)); // las notas internas de trabajo no se publican
  const fs = await import('node:fs');
  const banned = [/duncan/i, /fibertel/i, /telecentro/i, /\bd[ií]a D\b/, /181\.47\.\d+\.\d+/, /190\.18\.\d+\.\d+/];
  for (const f of files) { const s = fs.readFileSync(f, 'utf8'); for (const re of banned) assert.ok(!re.test(s), `${f} contiene ${re}`); }
});
