// Las tres redes armadas en Packet Tracer 9.0.1 el 20/11/2026, con los mismos puertos y configs.
import { Sim } from '../../src/lab/engine/sim.js';
import { IOS } from '../../src/lab/parsers/ios.js';
import { HostCLI } from '../../src/lab/parsers/hostcli.js';
import { emptyTopology, newDevice, addLink } from '../../src/lab/engine/model.js';
const cfg = (t, d, text) => { const r = new IOS(t, d, {}).importText(text); if (r.warnings.length) console.log('WARN', d.name, r.warnings); };
const pc = (t, name, mode, a='', g='') => { const d = newDevice(t, 'pc', { name }); d.cfg.mode = mode; d.cfg.address = a; d.cfg.gateway = g; return d; };
const sh = (t, sim, d, w) => { const s = new IOS(t, d, { sim: () => sim }); s.priv = true; return s.exec('show ' + w); };
const ping = (t, sim, d, ip) => new HostCLI(t, d, { sim: () => sim }).exec('ping ' + ip).split('\n').filter(l=>/Respuesta|Tiempo|recibidos/.test(l)).slice(0,2).join(' | ');
export const A = () => { const t = emptyTopology();
  const [r1,r2,r3] = [1,2,3].map(i=>newDevice(t,'router',{vendor:'cisco',model:'cs-2911',name:'R'+i}));
  addLink(t,r1,'Gi0/0',r2,'Gi0/0'); addLink(t,r2,'Gi0/1',r3,'Gi0/0'); addLink(t,r1,'Gi0/1',r3,'Gi0/1');
  const p1=pc(t,'PC1','static','192.168.1.10/24','192.168.1.1'), p3=pc(t,'PC3','static','192.168.3.10/24','192.168.3.1');
  addLink(t,p1,'eth0',r1,'Gi0/2'); addLink(t,p3,'eth0',r3,'Gi0/2');
  const C = {
   R1:`interface Gi0/0\n ip address 10.0.12.1 255.255.255.252\n no shutdown\ninterface Gi0/1\n ip address 10.0.13.1 255.255.255.252\n ip ospf cost 50\n no shutdown\ninterface Gi0/2\n ip address 192.168.1.1 255.255.255.0\n no shutdown\nrouter ospf 1\n router-id 1.1.1.1\n passive-interface Gi0/2\n network 10.0.0.0 0.255.255.255 area 0\n network 192.168.1.0 0.0.0.255 area 0`,
   R2:`interface Gi0/0\n ip address 10.0.12.2 255.255.255.252\n no shutdown\ninterface Gi0/1\n ip address 10.0.23.2 255.255.255.252\n no shutdown\nrouter ospf 1\n router-id 2.2.2.2\n network 10.0.0.0 0.255.255.255 area 0`,
   R3:`interface Gi0/0\n ip address 10.0.23.1 255.255.255.252\n no shutdown\ninterface Gi0/1\n ip address 10.0.13.2 255.255.255.252\n ip ospf cost 50\n no shutdown\ninterface Gi0/2\n ip address 192.168.3.1 255.255.255.0\n no shutdown\nrouter ospf 1\n router-id 3.3.3.3\n passive-interface Gi0/2\n network 10.0.0.0 0.255.255.255 area 0\n network 192.168.3.0 0.0.0.255 area 0`};
  cfg(t,r1,C.R1); cfg(t,r2,C.R2); cfg(t,r3,C.R3); return {t,r1,r2,r3,p1,p3,C}; };
export const B = () => { const t = emptyTopology();
  const S=[1,2,3].map(i=>newDevice(t,'switch',{vendor:'cisco',model:'cs-2960',name:'S'+i}));
  addLink(t,S[0],'Fa0/1',S[1],'Fa0/1'); addLink(t,S[1],'Fa0/2',S[2],'Fa0/1'); addLink(t,S[0],'Fa0/2',S[2],'Fa0/2');
  const a=pc(t,'PC4','static','192.168.50.1/24'), b=pc(t,'PC5','static','192.168.50.2/24');
  addLink(t,a,'eth0',S[1],'Fa0/3'); addLink(t,b,'eth0',S[2],'Fa0/3');
  cfg(t,S[0],'spanning-tree vlan 1 priority 4096'); return {t,S,a,b}; };
export const C = () => { const t = emptyTopology();
  const r=newDevice(t,'router',{vendor:'cisco',model:'cs-2911',name:'R4'}), ml=newDevice(t,'switch',{vendor:'cisco',model:'cs-3560',name:'MLS'});
  const a=pc(t,'PC6','dhcp'), b=pc(t,'PC7','dhcp');
  const srv=newDevice(t,'server',{name:'Server0'}); srv.cfg.mode='static'; srv.cfg.address='200.0.0.10/24'; srv.cfg.gateway='200.0.0.1';
  addLink(t,r,'Gi0/0',ml,'Fa0/1'); addLink(t,a,'eth0',ml,'Fa0/2'); addLink(t,b,'eth0',ml,'Fa0/3'); addLink(t,srv,'eth0',r,'Gi0/1');
  const CR=`interface Gi0/0\n ip address 10.255.0.1 255.255.255.252\n ip nat inside\n no shutdown\ninterface Gi0/1\n ip address 200.0.0.1 255.255.255.0\n ip nat outside\n no shutdown\nip route 10.0.0.0 255.0.0.0 10.255.0.2\naccess-list 1 permit 10.0.0.0 0.255.255.255\nip nat inside source list 1 interface Gi0/1 overload\nip dhcp excluded-address 10.0.10.1 10.0.10.9\nip dhcp excluded-address 10.0.20.1 10.0.20.9\nip dhcp pool V10\n network 10.0.10.0 255.255.255.0\n default-router 10.0.10.1\nip dhcp pool V20\n network 10.0.20.0 255.255.255.0\n default-router 10.0.20.1`;
  const CM=`ip routing\nvlan 10\nvlan 20\ninterface Fa0/1\n no switchport\n ip address 10.255.0.2 255.255.255.252\ninterface Fa0/2\n switchport mode access\n switchport access vlan 10\ninterface Fa0/3\n switchport mode access\n switchport access vlan 20\ninterface Vlan10\n ip address 10.0.10.1 255.255.255.0\n ip helper-address 10.255.0.1\n no shutdown\ninterface Vlan20\n ip address 10.0.20.1 255.255.255.0\n ip helper-address 10.255.0.1\n no shutdown\nip route 0.0.0.0 0.0.0.0 10.255.0.1`;
  cfg(t,r,CR); cfg(t,ml,CM); return {t,r,ml,a,b,srv,CR,CM}; };
