import test from 'node:test';
import assert from 'node:assert';
import { TEMPLATES } from '../src/lab/templates.js';
import { Sim } from '../src/lab/engine/sim.js';
import { findDev } from '../src/lab/engine/model.js';

const T = (id) => TEMPLATES.find(t => t.id === id).build();
const ping = (sim, t, a, b, o) => { const d = findDev(t, b); const dst = d ? sim.hostIp(d).ip : b; return sim.test(findDev(t, a).id, dst, o); };

test('pyme: DHCP en todas las VLANs', () => {
  const t = T('pyme'); const s = new Sim(t);
  for (const n of ['PC-GESTION','PC-OFICINA1','PC-DEPOSITO1','NOTEBOOK-STAFF','CELULAR-INVITADO']) {
    const ip = s.hostIp(findDev(t, n)); assert.ok(ip, n + ' sin IP'); console.log(n, ip.address, ip.gateway);
  }
  assert.ok(s.hostIp(findDev(t,'PC-GESTION')).ip.startsWith('10.0.100.'));
  assert.ok(s.hostIp(findDev(t,'PC-DEPOSITO1')).ip.startsWith('10.0.120.'));
  assert.ok(s.hostIp(findDev(t,'CELULAR-INVITADO')).ip.startsWith('10.0.160.'));
});
test('pyme: política entre VLANs', () => {
  const t = T('pyme'); const s = new Sim(t);
  const exp = [['PC-GESTION','PC-OFICINA1','ok'],['PC-GESTION','SRV-ARCHIVOS','ok'],['PC-OFICINA1','SRV-ARCHIVOS','ok'],['PC-DEPOSITO1','SRV-ARCHIVOS','ok'],
    ['PC-OFICINA1','PC-GESTION','fail'],['PC-OFICINA1','PC-DEPOSITO1','fail'],['CAM-1','NVR','ok'],['CAM-1','CAM-2','fail'],['CAM-1','8.8.8.8','fail'],
    ['CELULAR-INVITADO','PC-OFICINA1','fail'],['CELULAR-INVITADO','1.1.1.1','ok'],['PC-OFICINA1','PC-OFICINA2','ok'],['PC-DEPOSITO1','8.8.8.8','ok'],['PC-GESTION','10.0.100.253','ok']];
  for (const [a,b,st] of exp) { const r = ping(s,t,a,b); console.log(a,'→',b, r.status, '|', r.reason); assert.equal(r.status, st, `${a}->${b}: ${r.reason}`); }
});
test('pyme: failover', () => {
  const t = T('pyme');
  let s = new Sim(t);
  const r = findDev(t,'R-BORDE');
  const def = () => s.routes(r).filter(x=>x.dst==='0.0.0.0/0' && x.selected).map(x=>x.gateway);
  assert.deepEqual(def(), ['9.9.9.9']);
  findDev(t,'ISP-PPPoE').cfg.status = 'noinet'; s = new Sim(t);
  assert.deepEqual(def(), ['1.0.0.1']);
  const p = ping(s,t,'PC-OFICINA1','example.com'); console.log('failover example.com', p.status, p.reason); p.trace.forEach(x=>console.log('   ',x.dev,x.msg));
  assert.equal(p.status, 'ok');
  findDev(t,'ISP-PPPoE').cfg.status = 'down'; findDev(t,'ISP-DHCP').cfg.status = 'down'; s = new Sim(t);
  assert.equal(ping(s,t,'PC-OFICINA1','8.8.8.8').status, 'fail');
});
test('básico: NAT, port-forwarding, TCP cerrado', () => {
  const t = T('basico'); const s = new Sim(t);
  assert.equal(ping(s,t,'PC1','PC2').status,'ok');
  assert.equal(ping(s,t,'PC1','8.8.8.8').status,'ok');
  assert.equal(s.test(findDev(t,'PC1').id,'93.184.215.14',{proto:'tcp',port:443}).status,'ok');
  assert.equal(s.test(findDev(t,'PC1').id,'192.168.88.5',{proto:'tcp',port:3389}).status,'closed');
  const f = s.testFromInternet('198.51.100.2',{proto:'tcp',port:8443}); console.log('pf', f.status, f.reason); f.trace.forEach(x=>console.log('   ',x.dev,x.msg));
  assert.equal(f.status,'ok');
  assert.equal(s.testFromInternet('198.51.100.2',{proto:'tcp',port:22}).status,'fail');
  // sin NAT
  findDev(t,'R1').cfg.nat[0].disabled = true; const s2 = new Sim(t);
  const n = ping(s2,t,'PC1','8.8.8.8'); console.log('sin nat:', n.reason); assert.equal(n.status,'fail');
});
test('cisco: subinterfaces y ACL', () => {
  const t = T('cisco'); const s = new Sim(t);
  console.log(s.hostIp(findDev(t,'PC-OFICINA')), s.hostIp(findDev(t,'PC-TALLER'))?.address);
  assert.equal(ping(s,t,'PC-OFICINA','PC-TALLER').status,'fail'); // la respuesta 20->10 es bloqueada por la ACL
  assert.equal(ping(s,t,'PC-TALLER','PC-OFICINA').status,'fail');
  assert.equal(ping(s,t,'PC-TALLER','8.8.8.8').status,'ok');
  const m = s.matrix(); assert.ok(Object.keys(m.cells).length > 0);
});
