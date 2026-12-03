// Consola de PC/servidor (estilo Windows) y consola de topología ("lab>").
import { c6, isIp6 } from '../engine/ip6.js';
import { parseCidr, isIp, maskFromPrefix } from '../engine/ip.js';
import { arpMiss } from '../engine/arp.js';
import { winUnsimulated } from '../fidelity.js';
import { newDevice, addLink, findDev, removeDevice, DEVICE_TYPES, freePorts, autoPlace } from '../engine/model.js';
import { byId, CATALOG, searchCatalog, modelLabel } from '../catalog.js';

export class HostCLI {
  constructor(topo, dev, { sim, onChange }) { this.topo = topo; this.dev = dev; this.sim = sim; this.onChange = onChange; }
  prompt() { return `C:\\Users\\${this.dev.name}>`; }
  exec(line) {
    const w = line.trim().split(/\s+/); const cmd = (w[0] || '').toLowerCase();
    const c = this.dev.cfg; const sim = this.sim();
    if (!cmd) return '';
    if (cmd === 'ipconfig') {
      if (w[1] === '/renew' || w[1] === '/release') { this.onChange?.(); return w[1] === '/renew' ? this.ipconfig(this.sim(), true) : 'Se liberó la dirección.'; }
      return this.ipconfig(sim, w[1] === '/all');
    }
    if (cmd === 'ping') {
      const dst = w.find((x, i) => i > 0 && !x.startsWith('-')); if (!dst) return 'Uso: ping <ip|nombre>';
      const r = sim.test(this.dev.id, dst, { proto: 'icmp' }); this.lastRun = r; const ip = r.dstIp || dst;
      const head = `\nHaciendo ping a ${ip} con 32 bytes de datos:`;
      if (r.v6) return r.ok ? `${head}\n${[1, 2, 3, 4].map((i) => `Respuesta desde ${ip}: tiempo${i < 2 ? '<1' : '=' + i}ms`).join('\n')}\n\nEstadísticas de ping para ${ip}:\n    Paquetes: enviados = 4, recibidos = 4, perdidos = 0 (0% perdidos)` : `${head}\n${'Tiempo de espera agotado para esta solicitud.\n'.repeat(4)}\n  ↳ ${r.reason}\n\nEstadísticas de ping para ${ip}:\n    Paquetes: enviados = 4, recibidos = 0, perdidos = 4 (100% perdidos)`;
      const stats = (ok) => `\n\nEstadísticas de ping para ${ip}:\n    Paquetes: enviados = 4, recibidos = ${ok}, perdidos = ${4 - ok} (${(4 - ok) * 25}% perdidos)`;
      if (r.ok) {
        // TTL como en un equipo real: el que responde arranca en 255 (router Cisco), 128 (Windows) o 64 (Linux, MikroTik), y cada router lo baja en 1
        const devOf = (id) => this.topo.devices.find((x) => x.id === id);
        const fwd = (r.hops || []).filter((x) => !x.pkt?.reply), back = (r.hops || []).filter((x) => x.pkt?.reply);
        const resp = devOf(fwd[fwd.length - 1]?.to);
        const inet = r.trace.some((t) => /Internet/.test(t.dev));
        // servidores genéricos (como Server-PT o un Windows Server) arrancan en 128; NAS, NVR, centrales y servidores web/correo/backup son Linux
        const linuxSrv = ['nas', 'nvr', 'pbx', 'web', 'mail', 'backup'];
        const init = inet ? 128 : !resp ? 64 : resp.type === 'router' ? (resp.vendor === 'cisco' ? 255 : 64) : resp.type === 'pc' ? 128 : resp.type === 'server' ? (linuxSrv.includes(resp.role) ? 64 : 128) : resp.type === 'switch' || resp.type === 'ap' ? 255 : 64;
        const ttl = inet ? 117 : init - Math.max(0, back.length - 1);
        // el primer paquete se pierde si algún router del camino tuvo que hacer ARP (como en Packet Tracer)
        const lost = arpMiss(this.topo, sim, r) ? 1 : 0;
        return `${head}\n${[1, 2, 3, 4].map((i) => (i <= lost ? 'Tiempo de espera agotado para esta solicitud.' : `Respuesta desde ${ip}: bytes=32 tiempo=${i < 2 ? '<1' : i}ms TTL=${ttl}`)).join('\n')}${stats(4 - lost)}`;
      }
      // Una ACL de Cisco que descarta a la ida hace que el router conteste "inaccesible" (ICMP), como en Packet Tracer
      const m = /^(.+?): ACL /.exec(r.reason || '');
      if (m && !/la respuesta no vuelve/i.test(r.reason)) {
        const rt = this.topo.devices.find((x) => x.name === m[1]);
        const hop = (r.hops || []).find((x) => x.to === rt?.id && !x.pkt?.reply);
        const r3 = rt && sim.l3of(rt);
        const gw = r3 && hop ? sim.routerAddrs(r3).find((a) => a.iface === hop.toL3)?.ip : null;
        if (rt && rt.vendor === 'cisco' && gw) return `${head}\n${[1, 2, 3, 4].map(() => `Respuesta desde ${gw}: Host de destino inaccesible.`).join('\n')}\n\n  ↳ ${r.reason}${stats(0)}`;
      }
      return `${head}\nTiempo de espera agotado para esta solicitud.\nTiempo de espera agotado para esta solicitud.\nTiempo de espera agotado para esta solicitud.\nTiempo de espera agotado para esta solicitud.\n\n  ↳ ${r.reason}${stats(0)}`;
    }
    if (cmd === 'tracert' || cmd === 'traceroute') { const t = sim.traceroute(this.dev.id, w[1]); this.lastRun = t.run; const hops = t.hops.filter((h) => h.name !== this.dev.name); return `\nTraza a ${w[1]} sobre un máximo de 30 saltos\n\n` + hops.map((h, i) => `  ${i + 1}     ${i + 1} ms     ${i + 1} ms     ${i + 2} ms  ${h.ip}  [${h.name}]`).join('\n') + (t.run.ok ? '\n\nTraza completa.' : `\n  ${hops.length + 1}     *        *        *     Tiempo de espera agotado.\n  ↳ ${t.run.reason}`); }
    if (cmd === 'nslookup') { const run = { trace: [], hops: [], conntrack: [] }; const r = sim.resolve(this.dev, w[1] || '', run); const h = sim.hostIp(this.dev); return `Servidor:  ${h?.dns?.[0] || 'desconocido'}\n\n` + (r.ip ? `Respuesta no autoritativa:\nNombre:  ${w[1]}\nAddress:  ${r.ip}` : `*** ${r.reason}`) + (run.trace.length ? '\n\n' + run.trace.map((t) => `  · ${t.dev}: ${t.msg}`).join('\n') : ''); }
    if (cmd === 'test-netconnection' || cmd === 'tnc' || cmd === 'telnet' || cmd === 'curl' || cmd === 'nc') {
      let host = w[1], port = Number(w[w.indexOf('-Port') + 1] || w[2]);
      if (cmd === 'curl') { const m = (w[1] || '').match(/^(https?):\/\/([^/:]+)(?::(\d+))?/); if (!m) return 'Uso: curl http://host[:puerto]'; host = m[2]; port = Number(m[3] || (m[1] === 'https' ? 443 : 80)); }
      if (!port) return 'Uso: Test-NetConnection <host> -Port <puerto>';
      const r = sim.test(this.dev.id, host, { proto: 'tcp', port }); this.lastRun = r;
      return `ComputerName     : ${host}\nRemoteAddress    : ${r.dstIp || '?'}\nRemotePort       : ${port}\nTcpTestSucceeded : ${r.ok ? 'True' : 'False'}${r.ok ? '' : `\n  ↳ ${r.reason}`}`;
    }
    if (cmd === 'set') {
      // set ip 192.168.20.10/24 gw 192.168.20.1 dns 192.168.20.1 | set dhcp
      if ((w[1] || '').toLowerCase() === 'dhcp') { c.mode = 'dhcp'; this.onChange?.(); return 'Configurado por DHCP.'; }
      if ((w[1] || '').toLowerCase() === 'ip') {
        if (!parseCidr(w[2]) || !w[2].includes('/')) return 'Uso: set ip 192.168.1.10/24 gw 192.168.1.1 dns 192.168.1.1';
        c.mode = 'static'; c.address = w[2];
        const gi = w.findIndex((x) => x.toLowerCase() === 'gw'); if (gi > 0) c.gateway = w[gi + 1];
        const di = w.findIndex((x) => x.toLowerCase() === 'dns'); if (di > 0) c.dns = w.slice(di + 1).filter(isIp);
        this.onChange?.(); return 'IP configurada.';
      }
      if ((w[1] || '').toLowerCase() === 'ipv6') {
        if (!c6(w[2]) || !w[2].includes('/')) return 'Uso: set ipv6 2001:db8:1::10/64 gw 2001:db8:1::1';
        c.ipv6 = w[2]; const gi = w.findIndex((x) => x.toLowerCase() === 'gw'); if (gi > 0 && isIp6(w[gi + 1])) c.gw6 = w[gi + 1];
        this.onChange?.(); return 'IPv6 configurada.';
      }
      if ((w[1] || '').toLowerCase() === 'service') { const p = Number(w[2]); c.services = c.services || []; if (w[3] === 'off') c.services = c.services.filter((x) => x !== p); else if (!c.services.includes(p)) c.services.push(p); this.onChange?.(); return `Servicio ${p} ${w[3] === 'off' ? 'cerrado' : 'escuchando'}.`; }
    }
    if (cmd === 'hostname') return this.dev.name;
    if (cmd === 'cls' || cmd === 'clear') return '\f';
    if (cmd === 'help' || cmd === '?') return 'Comandos: ipconfig [/all|/renew], ping, tracert, nslookup, Test-NetConnection <host> -Port <n>, curl http://host,\n  set ip <ip/prefijo> gw <ip> dns <ip...>, set ipv6 <ip/64> gw <ip>, set dhcp, set service <puerto> [off], cls';
    const un = winUnsimulated(cmd); if (un) return un;
    const msg = `"${w[0]}" no se reconoce como un comando interno o externo,\nprograma o archivo por lotes ejecutable.`;
    if (!this.hints) return msg;
    const lw0 = w[0].toLowerCase();
    const hint = lw0.startsWith('/') ? 'Eso es de RouterOS (MikroTik): en la PC las IPs se ven con «ipconfig».'
      : ['show', 'sh', 'enable', 'en', 'conf', 'configure'].includes(lw0) ? 'Eso es de Cisco IOS. En la PC se usan ipconfig, ping, tracert y nslookup.'
      : ['ifconfig', 'ip'].includes(lw0) ? 'Eso es de Linux. En Windows es «ipconfig».'
      : `Comandos de esta PC: ipconfig, ping, tracert, nslookup, set ip, set dhcp, set ipv6 y help (los lista todos).`;
    return `${msg}\n↳ ${hint}`;
  }
  ipconfig(sim, all) {
    const h = sim.hostIp(this.dev);
    const c = this.dev.cfg;
    const v6 = c6(c.ipv6); const l6 = v6 ? `   Dirección IPv6 . . . . . . . . . . . . . : ${v6.ip}\n` : '';
    const g6 = v6 && c.gw6 ? c.gw6 : '';
    if (!h && v6) return `\nConfiguración IP de Windows\n\nAdaptador de Ethernet Ethernet:\n\n${l6}   Puerta de enlace predeterminada . . . . . : ${g6}`;
    if (!h) return `\nConfiguración IP de Windows\n\nAdaptador de Ethernet Ethernet:\n\n   Sufijo DNS específico para la conexión. . :\n   Vínculo: dirección IPv6 local. . . : fe80::1c2a:3b4d:5e6f%12\n   Dirección IPv4 de configuración automática: 169.254.${(this.dev.name.length * 37) % 254}.${(this.dev.name.length * 11) % 254}\n   Máscara de subred . . . . . . . . . . . . : 255.255.0.0\n   Puerta de enlace predeterminada . . . . . :\n\n  ↳ ${c.mode === 'dhcp' ? 'No llegó respuesta DHCP: revisá la VLAN del puerto, el troncal o que haya un servidor DHCP en esa red.' : 'Sin IP configurada.'}`;
    return `\nConfiguración IP de Windows\n\nAdaptador de Ethernet Ethernet:\n\n${l6}${all ? `   DHCP habilitado . . . . . . . . . . . . . : ${c.mode === 'dhcp' ? 'sí' : 'no'}\n${h.server ? `   Servidor DHCP . . . . . . . . . . . . . . : ${h.server}\n` : ''}` : ''}   Dirección IPv4. . . . . . . . . . . . . . : ${h.ip}\n   Máscara de subred . . . . . . . . . . . . : ${maskFromPrefix(h.prefix)}\n   Puerta de enlace predeterminada . . . . . : ${g6 ? `${g6}\n                                               ` : ''}${h.gateway || ''}${all ? `\n   Servidores DNS. . . . . . . . . . . . . . : ${(h.dns || []).join('\n                                               ')}` : ''}`;
  }
}

// Consola de topología: armar el laboratorio sin mouse
export class TopoCLI {
  constructor(topo, { sim, onChange, openDevice }) { this.topo = topo; this.sim = sim; this.onChange = onChange; this.openDevice = openDevice; }
  prompt() { return 'lab>'; }
  exec(line) {
    const w = line.trim().split(/\s+/); const cmd = (w[0] || '').toLowerCase();
    const t = this.topo;
    if (!cmd) return '';
    if (cmd === 'help' || cmd === '?') return [
      'Armado del laboratorio:',
      '  add <tipo|modelo> <nombre> [modelo]                      ej: add router R1 · add mt-hap-ax3 R2 · add cs-2960 SW1',
      '  models [texto]                                           lista el catálogo (ej: models fortigate, models cámara)',
      '  link <equipo>:<puerto> <equipo>:<puerto>                 ej: link R1:ether2 SW1:Fa0/1',
      '  link <equipo> <equipo>                                   usa el primer puerto libre de cada uno',
      '  unlink <equipo>:<puerto>       del <equipo>       rename <equipo> <nuevo>',
      '  cable <equipo>:<puerto> up|down                          simular cable desconectado',
      '  isp <nombre> ok|noinet|down                              simular caída del proveedor',
      '  list   ·   ports <equipo>   ·   open <equipo> (entra a su consola)',
      'Pruebas:',
      '  ping <origen> <destino>   ·   tcp <origen> <destino> <puerto>   ·   trace <origen> <destino>',
      '  matrix [tcp <puerto>]      ·   wan                                   (estado del failover)',
    ].join('\n');
    if (cmd === 'models' || cmd === 'modelos') {
      const list = searchCatalog(w.slice(1).join(' '));
      return list.map((m) => `${m.id.padEnd(16)} ${m.type.padEnd(7)} ${m.label}${m.sub ? ' · ' + m.sub : ''}`).join('\n') || 'Sin resultados';
    }
    if (cmd === 'add') {
      // add <tipo|modelo> [nombre] [modelo]
      let a = (w[1] || '').toLowerCase(), name = w[2], mid = w[3];
      let model = byId.get(a);
      if (!model && !DEVICE_TYPES[a]) return `Tipo o modelo inválido. Tipos: ${Object.keys(DEVICE_TYPES).join(', ')}. Modelos: escribí "models" (o "models mikrotik").`;
      if (model) { mid = model.id; a = model.type; }
      else if (mid) { const byV = CATALOG.find((m) => m.type === a && (m.id === mid.toLowerCase() || m.vendor === mid.toLowerCase())); mid = byV?.id; if (!mid) return `Modelo "${w[3]}" no encontrado para ${a}. Probá "models ${a}".`; }
      if (name && findDev(t, name)) return `Ya existe ${name}`;
      const d = newDevice(t, a, { model: mid, name, ...autoPlace(t, a) });
      this.onChange(); return `Agregado ${d.name} (${modelLabel(d)}). Puertos: ${d.ports.map((p) => p.name).slice(0, 8).join(', ')}${d.ports.length > 8 ? '…' : ''}`;
    }
    if (cmd === 'link') {
      const parse = (s) => { const [dn, pn] = String(s || '').split(':'); const d = findDev(t, dn); return { d, p: pn }; };
      const A = parse(w[1]), B = parse(w[2]);
      if (!A.d || !B.d) return 'Equipo no encontrado (usá list)';
      const pa = A.p ? matchPort(A.d, A.p) : freePorts(t, A.d)[0];
      const pb = B.p ? matchPort(B.d, B.p) : freePorts(t, B.d)[0];
      if (!pa || !pb) return 'No hay puerto libre o no existe ese puerto';
      try { addLink(t, A.d, pa, B.d, pb); } catch (e) { return e.message; }
      this.onChange(); return `Conectado ${A.d.name}:${pa} ↔ ${B.d.name}:${pb}`;
    }
    if (cmd === 'unlink') { const [dn, pn] = String(w[1] || '').split(':'); const d = findDev(t, dn); if (!d) return 'Equipo no encontrado'; const p = matchPort(d, pn); const before = t.links.length; t.links = t.links.filter((l) => !((l.a.dev === d.id && l.a.port === p) || (l.b.dev === d.id && l.b.port === p))); this.onChange(); return before === t.links.length ? 'No había cable ahí' : 'Cable quitado'; }
    if (cmd === 'cable') { const [dn, pn] = String(w[1] || '').split(':'); const d = findDev(t, dn); if (!d) return 'Equipo no encontrado'; const p = matchPort(d, pn); const l = t.links.find((x) => (x.a.dev === d.id && x.a.port === p) || (x.b.dev === d.id && x.b.port === p)); if (!l) return 'No hay cable en ese puerto'; l.up = w[2] !== 'down'; this.onChange(); return `Cable ${l.up ? 'conectado' : 'desconectado'}`; }
    if (cmd === 'isp') { const d = findDev(t, w[1]); if (!d || d.type !== 'isp') return 'ISP no encontrado'; if (!['ok', 'noinet', 'down'].includes(w[2])) return 'Estado: ok | noinet | down'; d.cfg.status = w[2]; this.onChange(); return `${d.name}: ${{ ok: 'operativo', noinet: 'enlace arriba sin internet', down: 'caído' }[w[2]]}`; }
    if (cmd === 'del' || cmd === 'delete' || cmd === 'rm') { const d = findDev(t, w[1]); if (!d) return 'Equipo no encontrado'; removeDevice(t, d); this.onChange(); return `Eliminado ${d.name}`; }
    if (cmd === 'rename') { const d = findDev(t, w[1]); if (!d || !w[2]) return 'Uso: rename <equipo> <nuevo>'; d.name = w[2]; if (d.type === 'router') d.cfg.identity = w[2]; else if (d.cfg.hostname !== undefined) d.cfg.hostname = w[2]; this.onChange(); return 'OK'; }
    if (cmd === 'list' || cmd === 'ls') return t.devices.map((d) => `${d.name.padEnd(16)} ${(byId.get(d.model)?.label || d.type).padEnd(28)} ${t.links.filter((l) => l.a.dev === d.id || l.b.dev === d.id).length} cables`).join('\n') || '(vacío — usá add)';
    if (cmd === 'ports') { const d = findDev(t, w[1]); if (!d) return 'Equipo no encontrado'; return d.ports.map((p) => { const l = t.links.find((x) => (x.a.dev === d.id && x.a.port === p.name) || (x.b.dev === d.id && x.b.port === p.name)); const o = l && (l.a.dev === d.id && l.a.port === p.name ? l.b : l.a); return `${p.name.padEnd(12)} ${o ? `→ ${findDev(t, o.dev).name}:${o.port}${l.up ? '' : ' (desconectado)'}` : '-'}`; }).join('\n'); }
    if (cmd === 'open') { const d = findDev(t, w[1]); if (!d) return 'Equipo no encontrado'; this.openDevice(d); return ''; }
    if (cmd === 'ping' || cmd === 'tcp' || cmd === 'udp' || cmd === 'trace') {
      const s = findDev(t, w[1]); if (!s) return 'Origen no encontrado';
      let dst = w[2]; const dd = findDev(t, dst); const sim = this.sim();
      if (dd && (dd.type === 'pc' || dd.type === 'server')) dst = sim.hostIp(dd)?.ip || dst;
      if (cmd === 'trace') { const tr = sim.traceroute(s.id, dst); tr.run.srcDev = s.id; this.lastRun = tr.run; return tr.hops.map((h, i) => `${i + 1}  ${h.ip}  ${h.name}`).join('\n') + (tr.run.ok ? '' : `\n*  ${tr.run.reason}`); }
      const r = sim.test(s.id, dst, { proto: cmd === 'ping' ? 'icmp' : cmd, port: Number(w[3]) });
      r.srcDev = s.id; this.lastRun = r;
      return `${r.status === 'ok' ? '✔' : r.status === 'closed' ? '◐' : '✘'} ${r.reason}\n` + r.trace.map((x) => `   ${x.level === 'ok' ? '✓' : x.level === 'warn' ? '!' : '·'} ${x.dev}: ${x.msg}`).join('\n');
    }
    if (cmd === 'matrix') {
      const sim = this.sim();
      const m = sim.matrix(w[1] === 'tcp' ? { proto: 'tcp', port: Number(w[2]) } : {});
      const W = Math.max(...m.rows.map((r) => r.label.length), 6);
      const head = ''.padEnd(W + 1) + m.cols.map((c, i) => String(i + 1).padStart(3)).join('');
      const lines = m.rows.map((r) => r.label.padEnd(W + 1) + m.cols.map((c) => { const s = m.cells[`${r.id}|${c.id}`].status; return (s === 'ok' ? '  ✔' : s === 'self' ? '  ·' : s === 'closed' ? '  ◐' : '  ✘'); }).join(''));
      return [head, ...lines, '', ...m.cols.map((c, i) => `${i + 1}=${c.label}`)].join('\n');
    }
    if (cmd === 'wan') {
      const sim = this.sim();
      return t.devices.filter((d) => d.type === 'router').map((d) => `${d.name}:\n` + sim.routes(d).filter((r) => r.dst === '0.0.0.0/0').map((r) => `  ${r.selected ? '★ ACTIVA ' : r.active ? '  espera ' : '  caída  '} vía ${r.gateway} (distancia ${r.distance})${r.reason ? ' — ' + r.reason : ''}`).join('\n')).join('\n') || 'No hay routers';
    }
    if (cmd === 'cls' || cmd === 'clear') return '\f';
    return 'Comando desconocido. Escribí help.';
  }
}
function matchPort(d, p) { if (!p) return null; const s = p.toLowerCase(); return d.ports.find((x) => x.name.toLowerCase() === s)?.name || d.ports.find((x) => x.name.toLowerCase().replace(/[a-z]+/, '') === s.replace(/[a-z]+/, '') && x.name[0].toLowerCase() === s[0])?.name || null; }
