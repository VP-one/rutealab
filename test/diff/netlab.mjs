// Arma una topología de RuteáLab con equipos reales de Linux: un namespace de red por equipo,
// cables veth, FRRouting en los routers, bridges de Linux en los switches y hosts con IP y gateway.
// Necesita root, iproute2, frr, iputils-ping y traceroute (ver README del banco).
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { ios2frr, ifName } from './ios2frr.mjs';
import { ios2nf, ios2dhcp } from './ios2nf.mjs';
import { ios2l2 } from './ios2l2.mjs';
import { Chr } from './chr.mjs';

// Las troncales 802.1Q se arman como un haz de cables: uno sin etiqueta (VLAN nativa) y uno por cada VLAN que las
// dos puntas etiquetan. Así no hace falta el módulo 8021q ni bridges con filtrado de VLAN, y el resultado es el mismo:
// cada VLAN es un dominio aparte y lo nativo de un lado cae en lo nativo del otro (también si no coinciden).
const ipsOf = (ifaces) => Object.fromEntries(Object.entries(ifaces).filter(([, i]) => i.ip).map(([n, i]) => [n, i.ip]));

const sh = (c, { ok = false } = {}) => { try { return execSync(c, { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }); } catch (e) { if (ok) return e.stdout || ''; throw new Error(`${c}\n${e.stderr || e.message}`); } };
const ipn = (ip) => ip.split('.').reduce((a, b) => (a * 256 + Number(b)) >>> 0, 0);
const nip = (n) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BASE = '/tmp/redlab-diff';

export class NetLab {
  constructor(topo, texts) { this.t = topo; this.texts = texts; this.ns = new Map(); this.frr = new Map(); this.nf = new Map(); this.l2 = new Map(); this.wires = []; this.mt = new Set(); this.chr = new Map(); this.devs = new Map(topo.devices.map((d) => [d.id, d])); }
  nsOf(d) { return this.ns.get(d.id); }
  x(d, cmd, o) { return sh(`ip netns exec ${this.nsOf(d)} ${cmd}`, o); }
  vtysh(d, ...cmds) { return this.x(d, `vtysh -N ${this.nsOf(d)} ${cmds.map((c) => `-c '${c}'`).join(' ')}`, { ok: true }); }

  /** Traduce y valida antes de tocar nada: si hay líneas sin traducir, el caso no se corre. */
  plan() {
    const unsupported = [];
    // con un MikroTik en OSPF se usan los timers reales (10/40) en todos: RouterOS no tiene los acelerados del banco
    this.realTimers = Object.values(this.texts).some((x) => /ospf (hello|dead)-interval/.test(x) || /\/routing ospf/.test(x));
    for (const d of this.t.devices) {
      const l3 = (text) => {
        const r = ios2frr(text, { hostname: d.name, realTimers: this.realTimers }); this.frr.set(d.id, r);
        const n = ios2nf(text, ipsOf(r.ifaces)); this.nf.set(d.id, n);
        for (const u of [...r.unsupported, ...n.unsupported]) unsupported.push(`${d.name}: ${u}`);
      };
      if (d.type === 'router' && d.vendor === 'mikrotik') { this.mt.add(d.id); continue; } // RouterOS real: CHR en QEMU
      if (d.type === 'router') l3(this.texts[d.name] || '');
      else if (d.type === 'switch') {
        const s = ios2l2(this.texts[d.name] || ''); this.l2.set(d.id, s);
        for (const u of s.unsupported) unsupported.push(`${d.name}: ${u}`);
        if (s.ipRouting) l3(s.l3text);
      } else if (d.type === 'pc' || d.type === 'server') {
        if (d.cfg.mode !== 'static' && !this.t.devices.some((x) => x.vendor === 'mikrotik' || /ip dhcp pool/.test(this.texts[x.name] || ''))) unsupported.push(`${d.name}: host por DHCP sin servidor DHCP en el caso`);
      } else unsupported.push(`${d.name}: tipo ${d.type} no soportado en el banco`);
    }
    // entre switches, DTP decidiría si el enlace es troncal: el banco pide el modo explícito en las dos puntas
    for (const l of this.t.links) {
      const A = this.devs.get(l.a.dev), B = this.devs.get(l.b.dev);
      if (A.type === 'switch' && B.type === 'switch' && this.texts[A.name] && this.texts[B.name]) for (const [D, port] of [[A, l.a.port], [B, l.b.port]]) {
        const p = this.l2.get(D.id).ports[port]; if (!p || (!p.mode && !p.routed)) unsupported.push(`${D.name} ${port}: enlace entre switches sin «switchport mode» (DTP no está en el banco)`);
      }
    }
    return unsupported;
  }

  /** Qué ofrece cada punta de un cable: lo que va sin etiqueta y las VLANs que manda etiquetadas. */
  ends(d, port) {
    const out = { untagged: null, tagged: new Map(), up: true };
    if (d.type === 'pc' || d.type === 'server') { out.untagged = ifName(port); return out; }
    // CHR: cada puerto es un tap de QEMU puenteado con el cable; las etiquetas 802.1Q las pone el propio RouterOS
    if (this.mt.has(d.id)) { out.untagged = { br: `b_${port}` }; return out; }
    if (d.type === 'router' || (d.type === 'switch' && this.l2.get(d.id)?.ports[port]?.routed)) {
      const f = this.frr.get(d.id)?.ifaces || {}; out.untagged = ifName(port); out.up = d.type === 'router' ? !!f[port]?.up : this.l2.get(d.id).ports[port].up;
      for (const [n, i] of Object.entries(f)) if (i.parent === port && i.vid) out.tagged.set(i.vid, ifName(n));
      return out;
    }
    const s = this.l2.get(d.id); const p = s?.ports[port] || { mode: null, access: 1, allowed: 'all', native: 1, up: true };
    const db = s?.vlans || new Set([1]); out.up = p.up;
    if (p.mode !== 'trunk') { if (db.has(p.access)) out.untagged = { br: `vlan${p.access}` }; return out; }
    const allowed = (v) => p.allowed === 'all' || p.allowed.has(v);
    if (db.has(p.native) && allowed(p.native)) out.untagged = { br: `vlan${p.native}` };
    for (const v of db) if (v !== p.native && allowed(v)) out.tagged.set(v, { br: `vlan${v}` });
    return out;
  }

  up() {
    this.down();
    rmSync(BASE, { recursive: true, force: true }); mkdirSync(BASE, { recursive: true });
    this.t.devices.forEach((d, i) => {
      const n = `rl${i}`; this.ns.set(d.id, n);
      sh(`ip netns add ${n}`); sh(`ip -n ${n} link set lo up`);
      sh(`ip netns exec ${n} sysctl -qw net.ipv4.ip_forward=${d.type === 'router' ? 1 : 0} net.ipv4.conf.all.rp_filter=0 net.ipv4.conf.default.rp_filter=0 net.ipv4.icmp_ratelimit=0`);
      // con br_netfilter cargado y el kernel sin IPv6, el bridge descartaría las tramas IPv6 (ND incluido) entre los CHR
      sh(`ip netns exec ${n} sysctl -qw net.bridge.bridge-nf-call-ip6tables=0`, { ok: true });
      // IPv6: sin SLAAC ni DAD (los equipos de RuteáLab tienen direcciones fijas); un Cisco reenvía solo con «ipv6 unicast-routing»
      sh(`ip netns exec ${n} sysctl -qw net.ipv6.conf.all.accept_ra=0 net.ipv6.conf.default.accept_ra=0 net.ipv6.conf.all.accept_dad=0 net.ipv6.conf.default.accept_dad=0 net.ipv6.icmp.ratelimit=0`, { ok: true });
      sh(`ip netns exec ${n} sysctl -qw net.ipv6.conf.all.forwarding=${d.type !== 'pc' && d.type !== 'server' && /^ipv6 unicast-routing/m.test(this.texts[d.name] || '') ? 1 : 0}`, { ok: true });
      if (this.mt.has(d.id)) {
        // ether1…etherN en orden (QEMU numera las placas como RouterOS): un tap y un bridge por puerto
        const max = Math.max(1, ...this.t.links.flatMap((l) => [l.a, l.b]).filter((e) => e.dev === d.id).map((e) => Number(e.port.replace(/\D/g, ''))));
        this.taps = this.taps || new Map(); const taps = [];
        for (let k = 1; k <= max; k++) { sh(`ip -n ${n} tuntap add t_ether${k} mode tap`); sh(`ip -n ${n} link add b_ether${k} type bridge stp_state 0 forward_delay 0 mcast_snooping 0`); sh(`ip -n ${n} link set t_ether${k} master b_ether${k}`); sh(`ip -n ${n} link set t_ether${k} up`); sh(`ip -n ${n} link set b_ether${k} up`); taps.push(`t_ether${k}`); }
        this.taps.set(d.id, taps);
      }
      if (d.type === 'switch') {
        // un bridge por VLAN existente; si el switch rutea, el bridge es la SVI (vlan10) y lleva la IP vía FRR
        for (const v of this.l2.get(d.id)?.vlans || [1]) { sh(`ip -n ${n} link add vlan${v} type bridge stp_state 0 forward_delay 0 mcast_snooping 0`); sh(`ip -n ${n} link set vlan${v} up`); }
        if (this.l2.get(d.id)?.ipRouting) sh(`ip netns exec ${n} sysctl -qw net.ipv4.ip_forward=1`);
      }
    });
    let k = 0;
    this.t.links.forEach((l) => {
      const A = this.devs.get(l.a.dev), B = this.devs.get(l.b.dev);
      const ea = this.ends(A, l.a.port), eb = this.ends(B, l.b.port);
      const wires = [];
      if (ea.untagged && eb.untagged) wires.push([ea.untagged, eb.untagged]);
      for (const [v, x] of ea.tagged) if (eb.tagged.has(v)) wires.push([x, eb.tagged.get(v)]);
      for (const [x, y] of wires) {
        const id = k++; sh(`ip link add rlA${id} type veth peer name rlB${id}`);
        for (const [d, att, tmp, e] of [[A, x, `rlA${id}`, ea], [B, y, `rlB${id}`, eb]]) {
          const n = this.nsOf(d); const name = typeof att === 'string' ? att : `w${id}`;
          sh(`ip link set ${tmp} netns ${n}`); sh(`ip -n ${n} link set ${tmp} name ${name}`);
          if (typeof att !== 'string') sh(`ip -n ${n} link set ${name} master ${att.br}`);
          this.wires.push({ link: l.id, dev: d.id, n, name, br: typeof att === 'string' ? null : att.br });
          if (e.up) sh(`ip -n ${n} link set ${name} up`);
        }
      }
    });
    // un bridge de Linux sin ningún puerto figura con portadora; en IOS la SVI de una VLAN sin puertos queda down
    for (const d of this.t.devices) if (d.type === 'switch') for (const v of this.l2.get(d.id)?.vlans || []) {
      if (this.wires.some((w) => w.dev === d.id && w.br === `vlan${v}`)) continue;
      sh(`ip -n ${this.nsOf(d)} link set vlan${v} down`);
      // zebra levanta las interfaces que tiene en su config: a esta SVI hay que decirle «shutdown» explícito
      const r = this.frr.get(d.id); if (r) r.conf = r.conf.replace(`interface vlan${v}\n`, `interface vlan${v}\n shutdown\n`);
    }
    for (const d of this.t.devices) {
      const n = this.nsOf(d);
      if (d.type === 'pc' || d.type === 'server') {
        const port = d.ports[0].name;
        if (d.cfg.address) sh(`ip -n ${n} addr add ${d.cfg.address} dev ${ifName(port)}`);
        if (d.cfg.gateway) sh(`ip -n ${n} route add default via ${d.cfg.gateway}`, { ok: true });
        if (d.cfg.ipv6) sh(`ip -n ${n} -6 addr add ${d.cfg.ipv6} dev ${ifName(port)} nodad`, { ok: true });
        if (d.cfg.ipv6 && d.cfg.gw6) sh(`ip -n ${n} -6 route add default via ${d.cfg.gw6}`, { ok: true });
      }
      const nf = this.nf.get(d.id);
      if (nf && nf.restore.trim()) { writeFileSync(`${BASE}/${n}.ipt`, nf.restore); sh(`ip netns exec ${n} iptables-restore ${BASE}/${n}.ipt`); }
      // en cada host, una cadena que cuenta de qué IP llegan los ping (para ver la traducción de NAT)
      if ((d.type === 'pc' || d.type === 'server') && this.seenIps?.length) {
        sh(`ip netns exec ${n} iptables -N SEEN`); sh(`ip netns exec ${n} iptables -A INPUT -p icmp --icmp-type echo-request -j SEEN`);
        for (const ip of this.seenIps) sh(`ip netns exec ${n} iptables -A SEEN -s ${ip} -j RETURN`);
      }
      // DHCP de un router Cisco: dnsmasq en esa interfaz, con el rango del pool menos las excluidas
      if (d.type === 'router' && !this.mt.has(d.id)) for (const pool of ios2dhcp(this.texts[d.name] || '').pools) {
        const f = Object.entries(this.frr.get(d.id).ifaces).find(([, i]) => i.ip && i.len === pool.len && ipn(i.ip) >>> (32 - i.len) === ipn(pool.net) >>> (32 - i.len));
        if (!f) continue;
        const ex = ios2dhcp(this.texts[d.name]).excluded.flatMap(([a, b]) => { const out = []; for (let x = ipn(a); x <= ipn(b); x++) out.push(x); return out; });
        const size = 2 ** (32 - pool.len); const free = []; for (let x = ipn(pool.net) + 1; x < ipn(pool.net) + size - 1; x++) if (!ex.includes(x) && x !== ipn(f[1].ip)) free.push(x);
        if (!free.length) continue;
        sh(`ip netns exec ${n} dnsmasq --port=0 --interface=${ifName(f[0])} --bind-dynamic --dhcp-range=${nip(free[0])},${nip(free[free.length - 1])},${pool.mask},1h${pool.router ? ` --dhcp-option=3,${pool.router}` : ''}${pool.dns ? ` --dhcp-option=6,${pool.dns}` : ' --dhcp-option=6'} --dhcp-leasefile=${BASE}/${n}-${pool.name}.leases --pid-file=${BASE}/${n}-${pool.name}.pid`);
      }
      if (this.frr.has(d.id)) {
        const r = this.frr.get(d.id); const dir = `${BASE}/${n}`; mkdirSync(dir, { recursive: true });
        writeFileSync(`${dir}/frr.conf`, r.conf);
        mkdirSync(`/var/run/frr/${n}`, { recursive: true }); mkdirSync(`/etc/frr/${n}`, { recursive: true }); writeFileSync(`/etc/frr/${n}/vtysh.conf`, '');
        sh(`chown -R frr:frr /var/run/frr/${n} ${dir}`);
        const daemons = ['zebra', 'staticd', ...(r.protos.has('ospf') ? ['ospfd'] : []), ...(r.protos.has('rip') ? ['ripd'] : []), ...(r.protos.has('bgp') ? ['bgpd'] : []), ...(r.protos.has('eigrp') ? ['eigrpd'] : [])];
        for (const dm of daemons) sh(`ip netns exec ${n} /usr/lib/frr/${dm} -d -N ${n} -u frr -g frr -f ${dir}/frr.conf -i /var/run/frr/${n}/${dm}.pid`);
      }
    }
  }

  /** Agrega config IOS a un router FRR en marcha: por ahora solo ACL/NAT (se recalcula iptables entero). */
  applyIosLive(d, extra) {
    this.texts[d.name] = `${this.texts[d.name] || ''}\n${extra}`;
    const n = ios2nf(this.texts[d.name], ipsOf(this.frr.get(d.id).ifaces)); this.nf.set(d.id, n);
    if (n.unsupported.length) throw new Error(`${d.name}: ${n.unsupported.join('; ')}`);
    const ns = this.nsOf(d); writeFileSync(`${BASE}/${ns}.ipt`, n.restore); sh(`ip netns exec ${ns} iptables-restore ${BASE}/${ns}.ipt`);
    // cambios de BGP en caliente: «router bgp N» + « neighbor X next-hop-self|shutdown|default-originate»
    const m = extra.match(/^router bgp (\d+)/m);
    if (m) for (const l of extra.split('\n').map((x) => x.trim()).filter((x) => /^(no )?neighbor \S+ (next-hop-self|default-originate|shutdown)$/.test(x))) {
      const af = !/shutdown$/.test(l);
      this.vtysh(d, 'conf t', `router bgp ${m[1]}`, ...(af ? ['address-family ipv4 unicast'] : []), l);
      this.vtysh(d, 'clear bgp * soft');
    }
  }
  /** Arranca los CHR (en paralelo) y les carga la config. Devuelve los errores que dio RouterOS al cargarla. */
  async startChr() {
    const errs = [];
    await Promise.all([...this.mt].map(async (id, i) => {
      const d = this.devs.get(id); const c = new Chr({ ns: this.nsOf(d), taps: this.taps.get(id), id: i + 1 }); this.chr.set(id, c);
      await c.start(); await c.cmd(`/system identity set name=${d.name}`);
      for (const e of await c.load(this.texts[d.name] || '')) errs.push(`${d.name}: ${e}`);
    }));
    return errs;
  }
  /** Rutas activas de un CHR, en el mismo formato que las de FRR. */
  async chrRoutes(d) {
    const o = await this.chr.get(d.id).cmd('/ip route print terse without-paging');
    const out = [];
    // la métrica de OSPF no está en /ip route: sale de /routing route (ospf.metric=N)
    const om = new Map();
    if (/o/.test(o.split('\n').map((l) => l.match(/^\s*(?:\d+\s+)?([A-Za-z+]+)\s+dst-address/)?.[1] || '').join(''))) {
      for (const l of (await this.chr.get(d.id).cmd('/routing route print terse without-paging where ospf')).split('\n')) { const m = l.match(/dst-address=(\S+).*ospf\.metric=(\d+)/); if (m && /\bA/.test(l)) om.set(m[1], Number(m[2])); }
    }
    for (const line of o.split('\n')) {
      const m = line.match(/^\s*(?:\d+\s+)?([A-Za-z+]+)\s+(dst-address=.*)$/); if (!m || !/A/.test(m[1])) continue;
      const kv = Object.fromEntries([...m[2].matchAll(/([\w-]+)=(\S+)/g)].map((x) => [x[1], x[2]]));
      const f = m[1]; const proto = /c/.test(f) ? 'C' : /s/.test(f) ? 'S' : /o/.test(f) ? 'O' : /b/.test(f) ? 'B' : /r/.test(f) ? 'R' : /[dv]/.test(f) ? 'D' : '?';
      const gws = (kv['immediate-gw'] || kv.gateway || '').split(',').map((g) => g.split('%')[0]).filter((g) => /^\d+\.\d+\.\d+\.\d+$/.test(g));
      out.push({ dst: kv['dst-address'], proto, distance: Number(kv.distance ?? 0), metric: om.get(kv['dst-address']) ?? 0, nh: proto === 'C' ? [] : gws.sort() });
    }
    return out.sort((a, b) => a.dst.localeCompare(b.dst));
  }
  /** Hosts por DHCP: pide dirección con udhcpc (script propio: solo IP y gateway, no toca /etc/resolv.conf). */
  dhcpHosts() {
    const script = `${BASE}/udhcpc.sh`;
    writeFileSync(script, '#!/bin/sh\ncase "$1" in bound|renew) ip addr flush dev "$interface"; ip addr add "$ip/$mask" dev "$interface"; [ -n "$router" ] && ip route replace default via "${router%% *}";; esac\n', { mode: 0o755 });
    const got = new Map();
    for (const d of this.t.devices.filter((x) => (x.type === 'pc' || x.type === 'server') && x.cfg.mode === 'dhcp')) {
      const dev = ifName(d.ports[0].name);
      sh(`ip netns exec ${this.nsOf(d)} udhcpc -i ${dev} -n -q -t 6 -T 2 -s ${script}`, { ok: true });
      const a = sh(`ip -n ${this.nsOf(d)} -4 -o addr show dev ${dev}`, { ok: true }).match(/inet (\S+)/);
      const g = sh(`ip -n ${this.nsOf(d)} route show default`, { ok: true }).match(/via (\S+)/);
      got.set(d.id, { address: a ? a[1] : null, gateway: g ? g[1] : null });
    }
    return got;
  }
  /** Abre una conexión TCP (como un navegador o telnet al puerto). */
  tcp(src, ip, port) { const o = sh(`ip netns exec ${this.nsOf(src)} timeout 3 bash -c "</dev/tcp/${ip}/${port}" && echo ok || echo no`, { ok: true }); return /ok/.test(o); }
  /** Servidores de RuteáLab con puertos abiertos: en Linux se escucha en esos puertos TCP. */
  listen(d, ports) { if (!ports.length) return; sh(`ip netns exec ${this.nsOf(d)} setsid python3 -c "import socket,threading
def srv(p):
    s=socket.socket(); s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1); s.bind(('0.0.0.0',p)); s.listen(50)
    while True:
        c,_=s.accept(); c.close()
for p in [${ports.join(',')}]: threading.Thread(target=srv,args=(p,),daemon=True).start()
threading.Event().wait()" >/dev/null 2>&1 &`); }

  down() {
    for (const c of this.chr.values()) c.stop(); this.chr.clear();
    sh('pkill -f "socket.SOL_SOCKET,socket.SO_REUSEADDR"; pkill -f "dnsmasq --port=0"', { ok: true });
    sh(`pkill -f "/usr/lib/frr/.* -N rl[0-9]"; for i in $(seq 30); do pgrep -f "/usr/lib/frr/.* -N rl[0-9]" >/dev/null || break; sleep 0.1; done; pkill -9 -f "/usr/lib/frr/.* -N rl[0-9]"; rm -rf /var/run/frr/rl[0-9]* /etc/frr/rl[0-9]*`, { ok: true });
    for (const n of sh('ip netns list', { ok: true }).split('\n').map((l) => l.split(' ')[0]).filter((x) => /^rl\d+$/.test(x))) sh(`ip netns del ${n}`, { ok: true });
  }

  routers() { return this.t.devices.filter((d) => this.frr.has(d.id)); }
  routes(d) {
    const j = JSON.parse(this.vtysh(d, 'show ip route json') || '{}');
    const out = [];
    for (const [dst, list] of Object.entries(j)) for (const r of list) {
      if (!r.selected || r.protocol === 'kernel') continue;
      const proto = { connected: 'C', static: 'S', ospf: 'O', rip: 'R', bgp: 'B', eigrp: 'D' }[r.protocol] || r.protocol;
      // RIP: FRR muestra la métrica del RFC (vecino directo = 2); IOS muestra saltos (vecino directo = 1)
      out.push({ dst, proto, distance: r.distance ?? 0, metric: (r.metric ?? 0) - (proto === 'R' ? 1 : 0), nh: (r.nexthops || []).filter((h) => h.active !== false && !h.recursive).map((h) => h.ip || null).filter(Boolean).sort() });
    }
    return out.sort((a, b) => a.dst.localeCompare(b.dst));
  }
  routes6(d) {
    if (this.mt.has(d.id)) return null;
    const j = JSON.parse(this.vtysh(d, 'show ipv6 route json') || '{}'); const out = [];
    for (const [dst, list] of Object.entries(j)) for (const r of list) {
      if (!r.selected || r.protocol === 'kernel' || /^fe80/i.test(dst)) continue;
      out.push({ dst, proto: { connected: 'C', static: 'S' }[r.protocol] || r.protocol, distance: r.distance ?? 0, nh: (r.nexthops || []).filter((h) => h.active !== false && h.ip && !/^fe80/i.test(h.ip)).map((h) => h.ip).sort() });
    }
    return out.sort((a, b) => a.dst.localeCompare(b.dst));
  }
  async chrRoutes6(d) {
    const o = await this.chr.get(d.id).cmd('/ipv6 route print terse without-paging'); const out = [];
    for (const line of o.split('\n')) {
      const m = line.match(/^\s*(?:\d+\s+)?([A-Za-z+]+)\s+(dst-address=.*)$/); if (!m || !/A/.test(m[1])) continue;
      const kv = Object.fromEntries([...m[2].matchAll(/([\w-]+)=(\S+)/g)].map((x) => [x[1], x[2]]));
      if (/^fe80/i.test(kv['dst-address']) || kv['dst-address'] === '::1/128') continue;
      const proto = /c/.test(m[1]) ? 'C' : /s/.test(m[1]) ? 'S' : '?';
      const g = (kv['immediate-gw'] || kv.gateway || '').split('%')[0];
      out.push({ dst: kv['dst-address'], proto, distance: Number(kv.distance ?? 0), nh: proto === 'C' || !g.includes(':') || /^fe80/i.test(g) ? [] : [g] });
    }
    return out.sort((a, b) => a.dst.localeCompare(b.dst));
  }
  ping6(src, ip) { const o = this.x(src, `ping -6 -c 3 -i 0.2 -W 1 ${ip}`, { ok: true }); const m = o.match(/(\d+) received/); return { ok: !!m && Number(m[1]) > 0 }; }
  snapshot() { return JSON.stringify(this.routers().map((d) => this.routes(d))); }

  /** Espera a que las tablas de ruteo no cambien durante 3 lecturas seguidas. */
  async converge({ first = false, max = 120000, every = 1000, still = 4 } = {}) {
    let last = '', same = 0; const t0 = Date.now();
    // OSPF espera el «wait timer» (= dead interval, 4 s) antes de elegir DR; RIP manda updates cada 5 s
    const P = new Set(this.routers().flatMap((d) => [...this.frr.get(d.id).protos]));
    const bgp = P.has('bgp') || [...this.mt].some((id) => /\/routing bgp/.test(this.texts[this.devs.get(id).name] || ''));
    const min = first && this.realTimers ? 50000 : first ? (P.has('ospf') ? 14000 : bgp ? 15000 : P.has('eigrp') ? 12000 : P.has('rip') ? 7000 : 1500) : (P.has('rip') ? 7000 : P.has('ospf') ? 5000 : bgp ? 8000 : 1500);
    // check-gateway de RouterOS hace ping cada 10 s y da el gateway por muerto a los 2 fallos
    const cg = [...this.mt].some((id) => /check-gateway/.test(this.texts[this.devs.get(id).name] || ''));
    // VRRP: al arrancar cada router espera el «master down interval» (~3 s) antes de declararse master
    // y después de un evento, el cambio de master tarda unos segundos más (y el ARP gratuito que mueve la MAC virtual)
    const vr = [...this.mt].some((id) => /\/interface vrrp/.test(this.texts[this.devs.get(id).name] || ''));
    // IPv6: RouterOS tarda un poco en dar por válida cada dirección (DAD); las rutas IPv6 también cuentan para la estabilidad
    const v6 = [...this.mt].some((id) => /\/ipv6 /.test(this.texts[this.devs.get(id).name] || ''));
    await sleep(!first && cg ? Math.max(min, 32000) : vr ? Math.max(min, first ? 10000 : 8000) : v6 && first ? Math.max(min, 8000) : min);
    while (Date.now() - t0 < max + (cg ? 40000 : 0)) {
      // OSPF a mitad de camino (Loading, Exchange…) no cuenta como estable aunque la tabla no cambie
      const busy = this.routers().some((d) => this.frr.get(d.id).protos.has('ospf') && /(Init|ExStart|Exchange|Loading)\//.test(this.vtysh(d, 'show ip ospf neighbor')));
      const s = this.snapshot() + (busy ? `#${Date.now()}` : '') + (this.mt.size ? JSON.stringify(await Promise.all([...this.mt].map((id) => this.chrRoutes(this.devs.get(id))))) : '') + (v6 ? JSON.stringify(await Promise.all([...this.mt].map((id) => this.chrRoutes6(this.devs.get(id))))) : '');
      same = s === last ? same + 1 : 0; last = s;
      if (same >= still) return Date.now() - t0;
      await sleep(every);
    }
    throw new Error(`no convergió en ${max / 1000} s`);
  }

  ping(src, ip) { const o = this.x(src, `ping -c 3 -i 0.2 -W 1 ${ip}`, { ok: true }); const m = o.match(/(\d+) received/); const ttl = o.match(/ttl=(\d+)/); return { ok: !!m && Number(m[1]) > 0, ttl: ttl ? Number(ttl[1]) : null }; }
  /** Desde qué IP le llegó el ping al destino (después de NAT). */
  seen(dst) { const o = this.x(dst, 'iptables -L SEEN -n -v -x', { ok: true }); const hit = o.split('\n').map((l) => l.trim().split(/\s+/)).find((c) => /^\d+$/.test(c[0]) && Number(c[0]) > 0); return hit ? hit[7] : null; }
  zeroSeen(dst) { this.x(dst, 'iptables -Z SEEN', { ok: true }); }
  // ICMP como el tracert de Windows (los hosts de RuteáLab son PCs)
  trace(src, ip) { const o = this.x(src, `traceroute -I -N 1 -n -q 1 -w 1 -m 12 ${ip}`, { ok: true }); return o.split('\n').slice(1).map((l) => l.trim().split(/\s+/)[1]).filter(Boolean); }
  async setIface(d, port, up) {
    const l = this.t.links.find((x) => (x.a.dev === d.id && x.a.port === port) || (x.b.dev === d.id && x.b.port === port));
    for (const w of this.wires.filter((x) => x.dev === d.id && l && x.link === l.id)) sh(`ip -n ${w.n} link set ${w.name} ${up ? 'up' : 'down'}`);
    // si del otro lado (o de este) hay un CHR, se le «saca el cable» también a su placa virtual
    for (const e of l ? [l.a, l.b] : []) if (this.chr.has(e.dev)) await this.chr.get(e.dev).setLink(Number(e.port.replace(/\D/g, '')), up);
  }
}
