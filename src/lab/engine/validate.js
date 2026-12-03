// Chequeos estáticos: errores típicos antes de pasar a lo físico.
import { parseCidr, inNet, parseVlanList } from './ip.js';
import { linksOf } from './model.js';

export function validate(topo, sim) {
  const P = [];
  const add = (level, dev, msg, fix) => P.push({ level, dev: dev?.name || '', devId: dev?.id, msg, fix });
  const byId = new Map(topo.devices.map((d) => [d.id, d]));
  const isSw = (d) => d.type === 'switch' || d.type === 'ap';

  // Enlaces: coherencia de troncales
  for (const l of topo.links) {
    const A = byId.get(l.a.dev), B = byId.get(l.b.dev);
    if (!A || !B) continue;
    const pa = isSw(A) ? A.cfg.ports[l.a.port] || { mode: 'access', access: 1 } : null;
    const pb = isSw(B) ? B.cfg.ports[l.b.port] || { mode: 'access', access: 1 } : null;
    if (pa && pb) {
      if (pa.mode !== pb.mode) add('warn', A, `${A.name} ${l.a.port} es ${pa.mode} y ${B.name} ${l.b.port} es ${pb.mode}: no coinciden`, 'Poné ambos extremos como trunk (o ambos access en la misma VLAN).');
      else if (pa.mode === 'trunk') {
        if ((pa.native ?? 1) !== (pb.native ?? 1)) add('error', A, `VLAN nativa distinta en el troncal ${A.name} ${l.a.port} (${pa.native ?? 1}) ↔ ${B.name} ${l.b.port} (${pb.native ?? 1})`, 'Las VLAN nativas se "mezclan": igualalas en ambos lados.');
        const la = parseVlanList(pa.allowed), lb = parseVlanList(pb.allowed);
        if (la !== 'all' && lb !== 'all') { const only = [...la].filter((v) => !lb.has(v)); if (only.length) add('warn', A, `VLAN ${only.join(',')} permitida en ${A.name} ${l.a.port} pero no en ${B.name} ${l.b.port}`); }
      } else if ((pa.access ?? 1) !== (pb.access ?? 1)) add('warn', A, `Enlace access entre VLANs distintas: ${A.name} ${l.a.port} (VLAN ${pa.access ?? 1}) ↔ ${B.name} ${l.b.port} (VLAN ${pb.access ?? 1}) — une las dos VLANs`);
    }
    for (const [S, p, O] of [[A, pa, B], [B, pb, A]]) {
      if (p && p.mode === 'trunk' && (O.type === 'pc' || O.type === 'server')) add('warn', S, `${S.name} tiene un troncal hacia ${O.name}: la PC solo verá la VLAN nativa`, 'Poné ese puerto como access.');
    }
    if (!l.up) add('info', A, `Cable desconectado: ${A.name} ${l.a.port} ↔ ${B.name} ${l.b.port}`);
    const cab = sim?.cableIssue?.(l);
    if (cab) add('error', A, `Enlace caído ${A.name} ${l.a.port} ↔ ${B.name} ${l.b.port}: ${cab}`, /clock rate/.test(cab) ? 'En el router DCE: interface <serial> → clock rate 64000 (o 2000000).' : 'Cambiá el cable (clic derecho sobre el cable → Cambiar cable) o usá el modo automático.');
  }
  // Switches: VLAN usada pero no creada
  for (const d of topo.devices.filter(isSw)) {
    const known = new Set(d.cfg.vlans.map((v) => v.id));
    for (const [pn, pc] of Object.entries(d.cfg.ports)) {
      if (pc.mode !== 'trunk' && pc.access && !known.has(pc.access) && d.type === 'switch') add('warn', d, `${d.name} ${pn} está en la VLAN ${pc.access}, que no existe en la base de VLANs`, `En Cisco el puerto queda inactivo: "vlan ${pc.access}".`);
    }
  }
  // Troncal que llega a un switch de paso que no tiene creada la VLAN: no la pasa a la troncal siguiente
  for (const l of topo.links) {
    const A = topo.devices.find((x) => x.id === l.a.dev), B = topo.devices.find((x) => x.id === l.b.dev);
    if (!A || !B || !isSw(A) || !isSw(B) || A.type !== 'switch' || B.type !== 'switch') continue;
    for (const [S, sp, O, op] of [[A, l.a.port, B, l.b.port], [B, l.b.port, A, l.a.port]]) {
      const ps = S.cfg.ports[sp], po = O.cfg.ports[op];
      if (ps?.mode !== 'trunk' || po?.mode !== 'trunk') continue;
      const otherTrunks = Object.entries(O.cfg.ports).filter(([n, p]) => n !== op && p.mode === 'trunk' && linksOf(topo, O, n).length);
      if (!otherTrunks.length) continue;
      const usedS = new Set(Object.values(S.cfg.ports).filter((p) => p.mode !== 'trunk' && !p.routed).map((p) => p.access ?? 1));
      const knownO = new Set(O.cfg.vlans.map((v) => v.id));
      const al = parseVlanList(ps.allowed); const okS = (v) => al === 'all' || al.has(v);
      const missing = [...usedS].filter((v) => v !== 1 && okS(v) && !knownO.has(v));
      if (missing.length) add('warn', O, `${O.name} no tiene creada la VLAN ${missing.join(', ')} que le llega por la troncal desde ${S.name}: no la pasa a sus otras troncales`, `En ${O.name}: ${missing.map((v) => `vlan ${v}`).join(' · ')} (sin VTP, cada switch de paso necesita las VLANs creadas).`);
    }
  }
  // IPs duplicadas
  const seen = new Map();
  for (const d of topo.devices) {
    let ips = [];
    if (d.type === 'pc' || d.type === 'server') { const h = sim.hostIp(d); if (h) ips = [h.ip]; }
    if (d.type === 'router') ips = d.cfg.addresses.map((a) => parseCidr(a.address)?.ip).filter(Boolean);
    if (isSw(d)) ips = d.cfg.svis.map((s) => parseCidr(s.address)?.ip).filter(Boolean);
    for (const ip of ips) { if (seen.has(ip) && seen.get(ip) !== d) add('error', d, `IP duplicada ${ip}: ${seen.get(ip).name} y ${d.name}`); else seen.set(ip, d); }
  }
  // Hosts
  for (const d of topo.devices.filter((x) => x.type === 'pc' || x.type === 'server')) {
    if (!linksOf(topo, d, 'eth0').length) { add('info', d, `${d.name} no está conectado`); continue; }
    const h = sim.hostIp(d);
    if (!h) { add(d.cfg.mode === 'dhcp' ? 'error' : 'warn', d, d.cfg.mode === 'dhcp' ? `${d.name} no recibe IP por DHCP` : `${d.name} no tiene IP`, d.cfg.mode === 'dhcp' ? 'Revisá la VLAN del puerto del switch, el troncal y que el router tenga servidor DHCP en esa VLAN.' : ''); continue; }
    if (h.gateway && !inNet(h.gateway, h)) add('error', d, `${d.name}: el gateway ${h.gateway} no está en su red ${h.cidr}`);
    if (!h.gateway) add('warn', d, `${d.name} no tiene gateway: solo llega a su propia red`);
  }
  // Routers
  for (const d of topo.devices.filter((x) => x.type === 'router')) {
    const c = d.cfg;
    const ifNames = new Set([...d.ports.map((p) => p.name), ...c.bridges.map((b) => b.name), ...c.vlans.map((v) => v.name), ...c.pppoe.map((p) => p.name)]);
    const lists = new Set(['all', 'none', 'dynamic', 'static', ...c.lists.map((l) => l.name)]);
    for (const a of c.addresses) {
      if (!ifNames.has(a.iface)) add('error', d, `${d.name}: la dirección ${a.address} está en "${a.iface}", que no existe`);
      else if (!sim.ifaceRunning(d, a.iface)) add('warn', d, `${d.name}: ${a.address} está en ${a.iface}, que no está corriendo (sin cable o deshabilitada)`);
    }
    for (const v of c.vlans) {
      const br = c.bridges.find((b) => b.name === v.iface);
      if (br?.vlanFiltering && !c.bridgeVlans.some((r) => r.bridge === br.name && r.vlanIds.includes(v.vlanId) && r.tagged.includes(br.name))) add('error', d, `${d.name}: ${v.name} (VLAN ${v.vlanId}) está sobre ${br.name} con vlan-filtering, pero el bridge no figura como tagged para esa VLAN`, `/interface bridge vlan add bridge=${br.name} tagged=${br.name},… vlan-ids=${v.vlanId}`);
    }
    for (const m of c.listMembers) { if (!ifNames.has(m.iface)) add('warn', d, `${d.name}: la lista ${m.list} incluye "${m.iface}", que no existe`); if (!lists.has(m.list)) add('warn', d, `${d.name}: la lista "${m.list}" no está creada`); }
    for (const [i, r] of c.filter.entries()) {
      for (const k of ['inInterface', 'outInterface']) if (r[k] && !ifNames.has(String(r[k]).replace(/^!/, ''))) add('warn', d, `${d.name}: regla filter #${i} usa la interfaz "${r[k]}", que no existe`);
      for (const k of ['inInterfaceList', 'outInterfaceList']) if (r[k] && !lists.has(String(r[k]).replace(/^!/, ''))) add('warn', d, `${d.name}: regla filter #${i} usa la lista "${r[k]}", que no existe`);
    }
    for (const p of c.pppoe) if (!p.disabled && !sim.pppoe.get(`${d.id}|${p.name}`)) add('warn', d, `${d.name}: ${p.name} no conecta (¿del otro lado hay un ISP en modo PPPoE o un MikroTik con pppoe-server, el usuario y la clave coinciden con un /ppp secret, el cable está en ${p.iface}?)`);
    for (const dc of c.dhcpClients) if (!dc.disabled && !sim.leases.get(`${d.id}|${dc.iface}`)) add('warn', d, `${d.name}: el cliente DHCP de ${dc.iface} no obtiene IP`);
    const wans = topo.devices.filter((x) => x.type === 'isp' && topo.links.some((l) => (l.a.dev === x.id && byId.get(l.b.dev) === d) || (l.b.dev === x.id && byId.get(l.a.dev) === d)));
    if (wans.length && !c.nat.some((n) => n.chain === 'srcnat' && !n.disabled)) add('error', d, `${d.name} sale a internet pero no tiene srcnat: las IPs privadas no pueden volver`, '/ip firewall nat add chain=srcnat action=masquerade out-interface-list=WAN');
    const routes = sim.routes(d);
    if (wans.length && !routes.some((r) => r.dst === '0.0.0.0/0' && r.selected)) add('error', d, `${d.name} no tiene ruta por defecto activa`);
    const defs = routes.filter((r) => r.dst === '0.0.0.0/0');
    if (defs.length > 1 && defs.every((r) => !r.checkGateway && !r.dyn)) add('info', d, `${d.name}: hay ${defs.length} rutas por defecto sin check-gateway: si un ISP pierde internet pero no el enlace, no hay failover`);
    const hasInputDrop = c.filter.some((r) => r.chain === 'input' && (r.action === 'drop' || r.action === 'reject') && !r.disabled);
    if (d.vendor !== 'cisco' && wans.length && !hasInputDrop) add('warn', d, `${d.name}: el firewall input no tiene ningún drop: el router queda administrable desde internet`);
  }
  // IP de red o de broadcast puesta como dirección de un equipo (IOS la rechaza con "Bad mask")
  for (const d of topo.devices) {
    const list = d.type === 'router' ? d.cfg.addresses.map((a) => [a.iface, a.address])
      : d.type === 'switch' || d.type === 'ap' ? [...d.cfg.svis.map((x) => [`Vlan${x.vlan}`, x.address]), ...Object.entries(d.cfg.ports).filter(([, p]) => p.routed).map(([n, p]) => [n, p.address])]
        : (d.type === 'pc' || d.type === 'server') && d.cfg.mode !== 'dhcp' ? [['eth0', d.cfg.address]] : [];
    for (const [ifn, addr] of list) {
      const c = parseCidr(addr);
      if (!c || c.prefix >= 31) continue;
      if (c.ip === c.netIp || (c.n >>> 0) === c.bcast) add('error', d, `${d.name} ${ifn}: ${c.ip}/${c.prefix} es la dirección de ${c.ip === c.netIp ? 'red' : 'broadcast'}, no se puede usar en un equipo`, `Usá una IP entre ${c.netIp.replace(/\d+$/, (x) => Number(x) + 1)} y la anterior al broadcast.`);
    }
  }
  // Bucles de capa 2: con STP se cortan solos; sin STP (switches no administrables, hubs o STP apagado) son una tormenta de broadcast
  if (sim?.stp) {
    const parent = new Map();
    const find = (x) => { while (parent.has(x) && parent.get(x) !== x) x = parent.get(x); return x; };
    for (const l of topo.links) {
      const A = byId.get(l.a.dev), B = byId.get(l.b.dev);
      if (!A || !B || !isSw(A) || !isSw(B) || !l.up || !sim.portUp(A, l.a.port) || !sim.portUp(B, l.b.port)) continue;
      if (sim.stpPortBlocked(A, l.a.port) || sim.stpPortBlocked(B, l.b.port)) continue;
      const ra = find(A.id), rb = find(B.id);
      if (!parent.has(ra)) parent.set(ra, ra); if (!parent.has(rb)) parent.set(rb, rb);
      if (ra === rb) add('error', A, `Bucle de capa 2 sin spanning-tree que lo corte (${A.name} ${l.a.port} ↔ ${B.name} ${l.b.port}): en el equipo real es una tormenta de broadcast que tumba la red`, 'Sacá el cable redundante o usá switches administrables con STP activo en esa VLAN.');
      else parent.set(ra, rb);
    }
    for (const [k, list] of sim.stp.ports) {
      const blk = list.filter((x) => x.state === 'BLK');
      if (!blk.length) continue;
      const [id, port] = k.split('|');
      add('info', byId.get(id), `STP bloquea ${byId.get(id)?.name} ${port} (VLAN ${blk.map((x) => x.vlan).join(',')}) para cortar un bucle: luz naranja, es lo esperado`);
    }
  }
  const order = { error: 0, warn: 1, info: 2 };
  return P.sort((a, b) => order[a.level] - order[b.level]);
}
