import { aceText } from '../parsers/ios.js';
// Exporta la configuración del modelo a la sintaxis real de cada equipo, para pasar a la parte física.
import { parseCidr, maskFromPrefix, prefixFromMask, inNet, rangeIps, ip2n, n2ip } from './ip.js';

const q = (v) => (v == null ? '' : /[\s;"=]/.test(String(v)) || String(v) === '' ? `"${String(v).replace(/"/g, '\\"')}"` : String(v));
const kv = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== false).map(([k, v]) => `${k}=${v === true ? 'yes' : q(v)}`).join(' ');
const ruleKeys = [['chain', 'chain'], ['action', 'action'], ['connectionState', 'connection-state'], ['connectionNatState', 'connection-nat-state'], ['protocol', 'protocol'], ['srcAddress', 'src-address'], ['dstAddress', 'dst-address'], ['srcAddressList', 'src-address-list'], ['dstAddressList', 'dst-address-list'], ['inInterface', 'in-interface'], ['outInterface', 'out-interface'], ['inInterfaceList', 'in-interface-list'], ['outInterfaceList', 'out-interface-list'], ['srcPort', 'src-port'], ['dstPort', 'dst-port'], ['toAddresses', 'to-addresses'], ['toPorts', 'to-ports'], ['jumpTarget', 'jump-target'], ['comment', 'comment']];

export function exportRouterOS(dev) {
  const c = dev.cfg;
  const L = [`# ${new Date().toISOString().slice(0, 10)} exportado por RuteáLab — revisalo antes de pegarlo en el equipo real`, `# equipo: ${dev.name}`];
  if (dev.vendor !== 'mikrotik') L.push('# Este modelo no usa RouterOS: lo que sigue es la configuración equivalente escrita en RouterOS,', '# para usar como guía al cargarla en su propia interfaz (web, GUI o CLI del fabricante).');
  const sec = (path, lines) => { if (lines.length) L.push(path, ...lines); };
  sec('/system identity', [`set name=${q(c.identity || dev.name)}`]);
  sec('/interface bridge', c.bridges.map((b) => `add ${kv({ name: b.name, 'vlan-filtering': b.vlanFiltering ? 'yes' : 'no', pvid: b.pvid && b.pvid !== 1 ? b.pvid : undefined, comment: b.comment })}`));
  sec('/interface ethernet', dev.ports.filter((p) => p.name !== p.defaultName || c.ifaces[p.name]?.disabled || c.ifaces[p.name]?.comment).map((p) => `set [ find default-name=${p.defaultName} ] ${kv({ name: p.name !== p.defaultName ? p.name : undefined, disabled: c.ifaces[p.name]?.disabled ? 'yes' : undefined, comment: c.ifaces[p.name]?.comment })}`));
  sec('/interface pppoe-client', c.pppoe.map((p) => `add ${kv({ name: p.name, interface: p.iface, user: p.user, password: p.password, 'add-default-route': p.addDefaultRoute === false ? 'no' : 'yes', 'default-route-distance': p.addDefaultRoute === false ? undefined : p.distance, disabled: p.disabled ? 'yes' : 'no' })}`));
  sec('/interface vlan', c.vlans.map((v) => `add ${kv({ name: v.name, 'vlan-id': v.vlanId, interface: v.iface, comment: v.comment, disabled: v.disabled ? 'yes' : undefined })}`));
  sec('/interface wireguard', (c.wg || []).map((w) => `add ${kv({ name: w.name, 'listen-port': w.listenPort, 'private-key': w.privateKey, mtu: w.mtu, disabled: w.disabled ? 'yes' : undefined })}`));
  sec('/interface wireguard peers', (c.wgPeers || []).map((p) => `add ${kv({ interface: p.iface, 'public-key': p.publicKey, 'endpoint-address': p.endpoint, 'endpoint-port': p.endpointPort, 'allowed-address': (p.allowed || []).join(','), 'persistent-keepalive': p.keepalive, disabled: p.disabled ? 'yes' : undefined })}`));
  sec('/interface vrrp', (c.vrrps || []).map((v) => `add ${kv({ name: v.name, interface: v.iface, vrid: v.vrid, priority: v.priority, 'preemption-mode': v.preempt === false ? 'no' : undefined, disabled: v.disabled ? 'yes' : undefined })}`));
  sec('/interface list', c.lists.map((l) => `add name=${q(l.name)}`));
  sec('/ip pool', c.pools.map((p) => `add ${kv({ name: p.name, ranges: p.ranges })}`));
  sec('/ip dhcp-server', c.dhcpServers.map((s) => `add ${kv({ name: s.name, interface: s.iface, 'address-pool': s.pool, disabled: s.disabled ? 'yes' : undefined })}`));
  sec('/interface bridge port', c.bridgePorts.map((p) => `add ${kv({ bridge: p.bridge, interface: p.iface, pvid: p.pvid && p.pvid !== 1 ? p.pvid : undefined, 'frame-types': p.frameTypes })}`));
  sec('/interface bridge vlan', c.bridgeVlans.map((v) => `add ${kv({ bridge: v.bridge, tagged: v.tagged.join(','), untagged: v.untagged.join(','), 'vlan-ids': v.vlanIds.join(','), comment: v.comment })}`));
  sec('/ppp profile', (c.pppProfiles || []).map((o) => `add ${kv({ name: o.name, 'local-address': o.localAddress, 'remote-address': o.remoteAddress, 'dns-server': o.dns })}`));
  sec('/ppp secret', (c.pppSecrets || []).map((o) => `add ${kv({ name: o.name, password: o.password, service: o.service, profile: o.profile, 'local-address': o.localAddress, 'remote-address': o.remoteAddress, disabled: o.disabled ? 'yes' : undefined })}`));
  sec('/interface pppoe-server server', (c.pppoeServers || []).map((o) => `add ${kv({ 'service-name': o.serviceName, interface: o.iface, 'default-profile': o.profile, disabled: o.disabled ? 'yes' : 'no' })}`));
  sec('/interface list member', c.listMembers.map((m) => `add ${kv({ list: m.list, interface: m.iface })}`));
  sec('/ip address', c.addresses.map((a) => `add ${kv({ address: a.address, interface: a.iface, network: parseCidr(a.address)?.netIp, comment: a.comment, disabled: a.disabled ? 'yes' : undefined })}`));
  sec('/ip dhcp-client', c.dhcpClients.map((d) => `add ${kv({ interface: d.iface, 'add-default-route': d.addDefaultRoute === false ? 'no' : 'yes', 'default-route-distance': d.addDefaultRoute === false ? undefined : d.distance, disabled: d.disabled ? 'yes' : 'no' })}`));
  sec('/ip dhcp-server network', c.dhcpNetworks.map((n) => `add ${kv({ address: n.address, gateway: n.gateway, 'dns-server': n.dns })}`));
  sec('/ip dns', [`set ${kv({ 'allow-remote-requests': c.dns.allowRemote ? 'yes' : 'no', servers: c.dns.servers.join(',') })}`]);
  sec('/ip dns static', c.dns.static.map((s) => `add ${kv({ name: s.name, address: s.address })}`));
  sec('/ip firewall address-list', c.addressLists.map((a) => `add ${kv({ list: a.list, address: a.address })}`));
  const rules = (arr) => arr.map((r) => `add ${ruleKeys.map(([k, rk]) => (r[k] != null && r[k] !== '' ? `${rk}=${q(r[k])}` : '')).filter(Boolean).join(' ')}${r.disabled ? ' disabled=yes' : ''}`);
  sec('/ip firewall filter', rules(c.filter));
  sec('/ip firewall nat', rules(c.nat.filter((r) => !r.ciscoList)));
  if (c.mtOspf) {
    const M = c.mtOspf; const strip = (o) => { const { passive, ...r } = o; return r; };
    sec('/routing ospf instance', M.instances.map((o) => `add ${kv(o)}`));
    sec('/routing ospf area', M.areas.map((o) => `add ${kv(o)}`));
    sec('/routing ospf interface-template', M.templates.map((o) => `add ${kv(strip(o))}${o.passive === 'yes' ? ' passive' : ''}`));
  }
  if (c.mtBgp) {
    sec('/routing bgp instance', (c.mtBgp.instances || []).map((o) => `add ${kv(o)}`));
    sec('/routing bgp template', c.mtBgp.templates.filter((o) => Object.keys(o).length > 1).map((o) => `set ${o.name} ${kv(Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'name')))}`));
    sec('/routing bgp connection', c.mtBgp.conns.map((o) => `add ${kv(o)}`));
  }
  sec('/ipv6 address', (c.ipv6Addrs || []).map((a) => `add ${kv({ address: a.address, interface: a.iface, advertise: a.advertise, disabled: a.disabled ? 'yes' : undefined })}`));
  sec('/ipv6 route', (c.routes6 || []).map((r) => `add ${kv({ 'dst-address': r.dst, gateway: r.gateway, distance: r.distance && r.distance !== 1 ? r.distance : undefined })}`));
  if (c.ipv6Forward === false) sec('/ipv6 settings', ['set forward=no']);
  sec('/ip route', c.routes.map((r) => `add ${kv({ 'dst-address': r.dst, gateway: r.gateway, distance: r.distance, 'check-gateway': r.checkGateway, scope: r.scope, 'target-scope': r.targetScope, comment: r.comment, disabled: r.disabled ? 'yes' : undefined })}`));
  const svc = c.services || {};
  const off = ['telnet', 'ftp', 'www', 'api', 'api-ssl', 'ssh', 'winbox'].filter((s) => svc[s] === false);
  if (off.length) sec('/ip service', off.map((s) => `set ${s} disabled=yes`));
  if (c.extra?.length) L.push('# --- líneas importadas que el simulador no usa (se conservan) ---', ...c.extra);
  return L.join('\n');
}

export function exportIOS(dev) {
  const c = dev.cfg;
  const L = ['!', `! exportado por RuteáLab — ${dev.name}`, '!'];
  if (dev.type === 'router') {
    const excl = [...(c.dhcpExcluded || [])];
    L.push(`hostname ${c.identity || dev.name}`, '!');
    if (c.ipv6Routing) L.push('ipv6 unicast-routing', '!');
    const pools = c.ciscoDhcp ? Object.entries(c.ciscoDhcp) : c.dhcpServers.map((srv) => {
      const pool = c.pools.find((x) => x.pool === srv.pool || x.name === srv.pool);
      const first = pool && String(pool.ranges).split(/[-,]/)[0];
      const net = c.dhcpNetworks.find((n) => first && inNet(first, n.address));
      if (!net) return null;
      const cc = parseCidr(net.address);
      const ips = rangeIps(pool.ranges).map(ip2n);
      const lo = Math.min(...ips), hi = Math.max(...ips);
      if (lo > cc.net + 1) excl.push([n2ip(cc.net + 1), n2ip(lo - 1)]);
      if (hi < cc.bcast - 1) excl.push([n2ip(hi + 1), n2ip(cc.bcast - 1)]);
      return [srv.name, { network: net.address, gateway: net.gateway, dns: net.dns }];
    }).filter(Boolean);
    for (const [name, p] of pools) { L.push(`ip dhcp pool ${name}`, ` network ${parseCidr(p.network).netIp} ${maskFromPrefix(parseCidr(p.network).prefix)}`); if (p.gateway) L.push(` default-router ${p.gateway}`); if (p.dns) L.push(` dns-server ${p.dns.split(',').join(' ')}`); L.push('!'); }
    for (const [a, b] of excl) L.push(`ip dhcp excluded-address ${a}${b !== a ? ' ' + b : ''}`);
    if (c.dns.servers.length) L.push(`ip name-server ${c.dns.servers.join(' ')}`);
    if (c.dns.allowRemote) L.push('ip dns server');
    const names = [...dev.ports.map((p) => p.name), ...c.vlans.map((v) => v.name)];
    for (const n of names) {
      const v = c.vlans.find((x) => x.name === n);
      L.push(`interface ${n}`);
      if (c.ifaces[n]?.comment) L.push(` description ${c.ifaces[n].comment}`);
      if (v) L.push(` encapsulation dot1Q ${v.vlanId}${v.native ? ' native' : ''}`);
      for (const a of c.addresses.filter((x) => x.iface === n)) { const cc = parseCidr(a.address); L.push(` ip address ${cc.ip} ${maskFromPrefix(cc.prefix)}`); }
      if (c.dhcpClients.some((x) => x.iface === n)) L.push(' ip address dhcp');
      if (c.ciscoNat?.inside?.includes(n)) L.push(' ip nat inside');
      if (c.ciscoNat?.outside?.includes(n)) L.push(' ip nat outside');
      for (const b of c.aclBind.filter((x) => x.iface === n)) L.push(` ip access-group ${b.acl} ${b.dir}`);
      if (c.ifaces[n]?.helper) L.push(` ip helper-address ${c.ifaces[n].helper}`);
      for (const a of (c.ipv6Addrs || []).filter((x) => x.iface === n)) L.push(` ipv6 address ${a.address.toUpperCase()}`);
      for (const g of (c.fhrp || []).filter((x) => x.iface === n && x.vip)) {
        const cmd = g.proto === 'hsrp' ? `standby${g.group ? ' ' + g.group : ''}` : `vrrp ${g.group}`;
        L.push(` ${cmd} ip ${g.vip}`); if (g.priority !== 100) L.push(` ${cmd} priority ${g.priority}`); if (g.proto === 'hsrp' && g.preempt) L.push(` ${cmd} preempt`); if (g.proto === 'vrrp' && !g.preempt) L.push(` no ${cmd} preempt`);
      }
      tuning(c.ifaces[n], L);
      L.push(c.ifaces[n]?.disabled ? ' shutdown' : ' no shutdown', '!');
    }
    // una regla armada desde el formulario no tiene ACL: en IOS «list NAT» sin ACL no traduce nada, así que se exporta una que permite todo
    if (c.nat.some((x) => x.chain === 'srcnat' && x.action === 'masquerade' && !x.ciscoList) && !c.acls?.NAT) L.push('ip access-list standard NAT', ' permit any', '!');
    for (const r of c.nat.filter((x) => x.chain === 'srcnat' && x.action === 'masquerade')) L.push(`ip nat inside source list ${r.ciscoList || 'NAT'} interface ${r.outInterface} overload`);
    // NAT estático (de «ip nat inside source static»): se exporta una vez por comentario original
    for (const cm of new Set(c.nat.filter((x) => x.ciscoSide && /^ip nat inside source static /.test(x.comment || '')).map((x) => x.comment))) L.push(cm);
    for (const r of c.nat.filter((x) => x.chain === 'dstnat' && !(x.ciscoSide && /^ip nat inside source static /.test(x.comment || '')))) L.push(`ip nat inside source static ${r.protocol || ''} ${r.toAddresses} ${r.toPorts || ''} interface ${r.inInterface} ${r.dstPort || ''}`.replace(/\s+/g, ' '));
    iosL3Tail(c, L);
    if (c.extra?.length) L.push('! --- líneas importadas que el simulador no usa ---', ...c.extra);
    L.push('end');
    return L.join('\n');
  }
  // switch / AP
  if (c.unmanaged) return `! ${dev.name}: switch no administrable — no tiene configuración para exportar.`;
  const tp = dev.vendor === 'tplink';
  if (dev.vendor === 'generic' && dev.type === 'switch') L.push('! Sintaxis estilo Cisco como referencia: adaptala a la interfaz de este modelo.');
  L.push(`hostname ${c.hostname || dev.name}`, '!');
  if (tp) L.push('! Sintaxis TP-Link JetStream (T-series). Verificá contra la versión de firmware.');
  if (c.ipRouting) L.push('ip routing', '!');
  if (c.stp?.mode && c.stp.mode !== 'pvst') L.push(`spanning-tree mode ${c.stp.mode}`);
  if (c.stp?.portfastDefault) L.push('spanning-tree portfast default');
  for (const [v, pr] of Object.entries(c.stp?.prio || {})) L.push(`spanning-tree vlan ${v} priority ${pr}`);
  for (const v of c.stp?.off || []) L.push(`no spanning-tree vlan ${v}`);
  for (const v of c.vlans.filter((x) => x.id !== 1)) L.push(`vlan ${v.id}`, ` name ${tp ? `"${v.name}"` : v.name}`, '!');
  for (const p of dev.ports) {
    const pc = c.ports[p.name];
    if (!pc) continue;
    L.push(tp ? `interface gigabitEthernet ${p.name.replace(/^Gi/, '')}` : `interface ${p.name}`);
    if (pc.description) L.push(` description ${pc.description}`);
    if (tp) {
      if (pc.mode === 'trunk') { L.push(` switchport general allowed vlan ${pc.allowed === 'all' || !pc.allowed ? c.vlans.map((v) => v.id).filter((x) => x !== 1).join(',') : pc.allowed} tagged`); if ((pc.native ?? 1) !== 1) L.push(` switchport general allowed vlan ${pc.native} untagged`, ` switchport pvid ${pc.native}`); }
      else if ((pc.access ?? 1) !== 1) L.push(` switchport general allowed vlan ${pc.access} untagged`, ` switchport pvid ${pc.access}`, ' no switchport general allowed vlan 1');
    } else if (pc.routed) {
      L.push(' no switchport');
      const cc = parseCidr(pc.address); if (cc) L.push(` ip address ${cc.ip} ${maskFromPrefix(cc.prefix)}`);
      if (pc.helper) L.push(` ip helper-address ${pc.helper}`);
      tuning(pc, L);
    } else {
      if (pc.mode === 'trunk') { L.push(' switchport mode trunk'); if ((pc.native ?? 1) !== 1) L.push(` switchport trunk native vlan ${pc.native}`); if (pc.allowed && pc.allowed !== 'all') L.push(` switchport trunk allowed vlan ${pc.allowed}`); }
      else { L.push(' switchport mode access'); if ((pc.access ?? 1) !== 1) L.push(` switchport access vlan ${pc.access}`); }
      if (pc.protected) L.push(' switchport protected');
      if (pc.psec?.on) { L.push(' switchport port-security'); if (pc.psec.max !== 1) L.push(` switchport port-security maximum ${pc.psec.max}`); if (pc.psec.violation !== 'shutdown') L.push(` switchport port-security violation ${pc.psec.violation}`); if (pc.psec.sticky) L.push(' switchport port-security mac-address sticky'); for (const m of pc.psec.macs || []) L.push(` switchport port-security mac-address ${m}`); }
      if (pc.portfast) L.push(' spanning-tree portfast');
      if (pc.stpCost) L.push(` spanning-tree cost ${pc.stpCost}`);
      if (pc.channel) L.push(` channel-group ${pc.channel.group} mode ${pc.channel.mode}`);
    }
    if (pc.shutdown) L.push(' shutdown');
    L.push('!');
  }
  for (const [g, lines] of Object.entries(c.poLines || {})) if (lines.length) L.push(`interface Port-channel${g}`, ...lines.map((x) => ' ' + x), '!');
  for (const s of c.svis) { const cc = parseCidr(s.address); L.push(tp ? `interface vlan ${s.vlan}` : `interface Vlan${s.vlan}`); if (cc) L.push(` ip address ${cc.ip} ${maskFromPrefix(cc.prefix)}`); if (s.helper) L.push(` ip helper-address ${s.helper}`); tuning(s, L); for (const b of (c.aclBind || []).filter((x) => x.iface === `vlan${s.vlan}`)) L.push(` ip access-group ${b.acl} ${b.dir}`); if (!tp) L.push(s.shutdown ? ' shutdown' : ' no shutdown'); L.push('!'); }
  if (c.defaultGateway) L.push(tp ? `ip route 0.0.0.0 0.0.0.0 ${c.defaultGateway}` : `ip default-gateway ${c.defaultGateway}`);
  if (c.ciscoDhcp) { for (const [a, b] of c.dhcpExcluded || []) L.push(`ip dhcp excluded-address ${a}${b !== a ? ' ' + b : ''}`); for (const [n, p] of Object.entries(c.ciscoDhcp)) { const cc = parseCidr(p.network); L.push(`ip dhcp pool ${n}`, ` network ${cc.netIp} ${maskFromPrefix(cc.prefix)}`); if (p.gateway) L.push(` default-router ${p.gateway}`); if (p.dns) L.push(` dns-server ${p.dns.split(',').join(' ')}`); L.push('!'); } }
  iosL3Tail(c, L);
  if (c.extra?.length) L.push('! --- líneas importadas que el simulador no usa ---', ...c.extra);
  L.push('end');
  return L.join('\n');
}

// Rutas estáticas, ACLs y protocolos de ruteo (router Cisco o switch multicapa)
function iosL3Tail(c, L) {
  for (const r of c.routes || []) { const cc = parseCidr(r.dst); L.push(`ip route ${cc.netIp} ${maskFromPrefix(cc.prefix)} ${r.gateway}${r.distance && r.distance !== 1 ? ' ' + r.distance : ''}`); }
  for (const [n, es] of Object.entries(c.acls || {})) {
    // numerada → «access-list N …»; con nombre → «ip access-list standard|extended NOMBRE»
    const std = es.length > 0 && es.every((e) => e.std);
    if (/^\d+$/.test(n)) for (const e of es) L.push(`access-list ${n} ${aceText(e)}`);
    else { L.push(`ip access-list ${std ? 'standard' : 'extended'} ${n}`); for (const e of es) L.push(` ${aceText(e)}`); }
    L.push('!');
  }
  const ifn = (n) => (/^vlan\d+$/.test(n) ? `Vlan${n.slice(4)}` : n);
  for (const proto of ['eigrp', 'ospf', 'rip']) {
    const P = c[proto]; if (!P) continue;
    L.push(proto === 'rip' ? 'router rip' : `router ${proto} ${P.id}`);
    if (P.routerId) L.push(` ${proto === 'eigrp' ? 'eigrp ' : ''}router-id ${P.routerId}`);
    if (proto === 'rip' && P.version === 2) L.push(' version 2');
    if (P.passiveDefault) { L.push(' passive-interface default'); for (const a of P.active || []) L.push(` no passive-interface ${ifn(a)}`); }
    for (const x of P.passive) L.push(` passive-interface ${ifn(x)}`);
    for (const n of P.networks) L.push(` network ${n.net}${n.wild ? ' ' + n.wild : ''}${n.area != null ? ' area ' + n.area : ''}`);
    for (const x of P.redistribute || []) L.push(` redistribute ${x}${proto === 'ospf' ? ' subnets' : ''}`);
    if (P.defaultOriginate) L.push(' default-information originate');
    if (proto !== 'ospf' && !P.autoSummary) L.push(' no auto-summary');
    if (P.refBw) L.push(` auto-cost reference-bandwidth ${P.refBw}`);
    if (P.maxPaths) L.push(` maximum-paths ${P.maxPaths}`);
    if (P.distance) L.push(` distance ${P.distance}`);
    L.push('!');
  }
  for (const r of c.routes6 || []) L.push(`ipv6 route ${r.dst.toUpperCase()} ${/:/.test(r.gateway || '') ? r.gateway.toUpperCase() : r.gateway}${r.distance && r.distance !== 1 ? ' ' + r.distance : ''}`);
  if (c.bgp?.as) {
    const B = c.bgp; L.push(`router bgp ${B.as}`);
    if (B.routerId) L.push(` bgp router-id ${B.routerId}`);
    L.push(' bgp log-neighbor-changes');
    for (const n of B.neighbors) { L.push(` neighbor ${n.ip} remote-as ${n.remoteAs ?? B.as}`); if (n.shutdown) L.push(` neighbor ${n.ip} shutdown`); if (n.defOrig) L.push(` neighbor ${n.ip} default-originate`); if (n.nhSelf) L.push(` neighbor ${n.ip} next-hop-self`); }
    for (const net of B.networks || []) { const cc = parseCidr(net); L.push(` network ${cc.netIp} mask ${maskFromPrefix(cc.prefix)}`); }
    for (const x of B.redistribute || []) L.push(` redistribute ${x}`);
    L.push('!');
  }
}

export function exportHost(dev) {
  const c = dev.cfg;
  if (c.mode === 'dhcp') return `REM ${dev.name}: IP por DHCP\nnetsh interface ip set address name="Ethernet" source=dhcp\nnetsh interface ip set dns name="Ethernet" source=dhcp`;
  const cc = parseCidr(c.address);
  if (!cc) return `REM ${dev.name}: sin IP configurada`;
  return [`REM ${dev.name} — Windows (cmd como administrador)`, `netsh interface ip set address name="Ethernet" static ${cc.ip} ${maskFromPrefix(cc.prefix)} ${c.gateway || ''}`.trim(), ...(c.dns || []).map((d, i) => (i === 0 ? `netsh interface ip set dns name="Ethernet" static ${d}` : `netsh interface ip add dns name="Ethernet" ${d} index=${i + 1}`)), '', `# Linux (netplan) — /etc/netplan/01-rutealab.yaml`, 'network:', '  version: 2', '  ethernets:', '    eth0:', `      addresses: [${cc.ip}/${cc.prefix}]`, ...(c.gateway ? ['      routes:', `        - to: default`, `          via: ${c.gateway}`] : []), ...(c.dns?.length ? ['      nameservers:', `        addresses: [${c.dns.join(', ')}]`] : [])].join('\n');
}

export function exportDevice(dev) {
  if (dev.type === 'router') return dev.vendor === 'cisco' ? exportIOS(dev) : exportRouterOS(dev);
  if (dev.type === 'switch' || dev.type === 'ap') return exportIOS(dev);
  if (dev.type === 'pc' || dev.type === 'server') return exportHost(dev);
  return `# ${dev.name}: ${dev.cfg.name || 'ISP'} (${dev.cfg.mode}) — equipo externo, no se exporta`;
}
export { prefixFromMask };

// ancho de banda, retardo y parámetros de OSPF de una interfaz (router, SVI o puerto ruteado)
function tuning(o, L) {
  if (!o) return;
  if (o.clockRate) L.push(` clock rate ${o.clockRate}`);
  if (o.bandwidth) L.push(` bandwidth ${o.bandwidth}`);
  if (o.delay) L.push(` delay ${o.delay}`);
  if (o.ospfCost) L.push(` ip ospf cost ${o.ospfCost}`);
  if (o.ospfHello) L.push(` ip ospf hello-interval ${o.ospfHello}`);
  if (o.ospfDead) L.push(` ip ospf dead-interval ${o.ospfDead}`);
}
