// Ventana de equipo al estilo Packet Tracer: pestañas Physical, Config, CLI / Desktop / Services y Attributes.
// Todo lo que se cambia acá impacta en el laboratorio al instante, igual que el panel lateral y la consola.
import { h, s, clear, toast, modal } from '../../ui/dom.js';
import { parseCidr, prefixFromMask, maskFromPrefix, isIp, ip2n, n2ip, parseVlanList } from '../engine/ip.js';
import { modelLabel, byId, isL3Switch } from '../catalog.js';
import { exportDevice } from '../engine/export.js';
import { macOf, logCmd } from './tools.js';
import { termOut } from './termout.js';
import { deviceForm } from './forms.js';
import { IOS } from '../parsers/ios.js';
import { RouterOS } from '../parsers/routeros.js';

const isHost = (d) => d.type === 'pc' || d.type === 'server';
const managedSw = (d) => (d.type === 'switch' && !d.cfg.unmanaged);
const ciscoLike = (d) => d.vendor === 'cisco' || d.vendor === 'tplink';
const longPort = (d, n) => (isHost(d) && n === 'eth0' ? (d.role === 'mobile' ? 'Wireless0' : 'FastEthernet0') : ({ Gi: 'GigabitEthernet', Fa: 'FastEthernet', Se: 'Serial', Te: 'TenGigabitEthernet' }[(/^(Gi|Fa|Se|Te)/.exec(n) || [])[1]] || '') + (n.replace(/^(Gi|Fa|Se|Te)/, '') || n));
const classMask = (ip) => { const a = Number(String(ip).split('.')[0]); return a < 128 ? '255.0.0.0' : a < 192 ? '255.255.0.0' : '255.255.255.0'; };

function tabsFor(d) {
  if (d.type === 'isp') return ['Physical', 'Config', 'Attributes'];
  if (d.type === 'server') return ['Physical', 'Config', 'Services', 'Desktop', 'Attributes'];
  if (d.type === 'pc') return ['printer', 'camera', 'clock', 'iot', 'plc', 'tv'].includes(d.role) ? ['Physical', 'Config', 'Attributes'] : ['Physical', 'Config', 'Desktop', 'Attributes'];
  if (d.type === 'router' || managedSw(d)) return ['Physical', 'Config', 'CLI', 'Attributes'];
  return ['Physical', 'Config', 'Attributes'];
}

export function openDevWin(app, d) {
  app.devWins = app.devWins || new Map();
  const ex = app.devWins.get(d.id);
  if (ex) { ex.front(); return ex; }
  const w = new DevWin(app, d);
  app.devWins.set(d.id, w);
  return w;
}
export function refreshDevWins(app, from) {
  for (const [id, w] of app.devWins || []) {
    if (!app.topo.devices.includes(w.d)) { w.close(); app.devWins.delete(id); continue; }
    w.refresh(from);
  }
}
export function closeAllDevWins(app) { for (const w of app.devWins?.values() || []) w.close(); app.devWins?.clear(); }

let zTop = 60;
class DevWin {
  constructor(app, d) {
    this.app = app; this.d = d;
    this.tabs = tabsFor(d); this.tab = this.tabs[0];
    this.item = 'settings'; this.svc = 'HTTP'; this.dapp = null; this.zoom = 1.35;
    const n = app.devWins.size;
    this.title = h('b');
    this.bar = h('div', { class: 'dw-tabs' });
    this.body = h('div', { class: 'dw-body' });
    this.top = h('input', { type: 'checkbox', onchange: () => this.el.classList.toggle('pinned', this.top.checked) });
    const head = h('div', { class: 'dw-h', onpointerdown: (e) => this.drag(e) }, h('span', { class: 'dw-ic' }, '▣'), this.title, h('span', { class: 'sp' }),
      h('button', { class: 'dw-x', title: 'Maximizar', onclick: () => this.el.classList.toggle('max') }, '▢'),
      h('button', { class: 'dw-x', title: 'Cerrar', onclick: () => { this.close(); app.devWins.delete(d.id); } }, '✕'));
    this.el = h('div', { class: 'dw', style: { left: `${Math.min(innerWidth - 820, 120 + n * 30)}px`, top: `${90 + n * 30}px` }, onpointerdown: () => this.front() },
      head, this.bar, this.body, h('label', { class: 'dw-f' }, this.top, ' Top'));
    (app.root || document.body).append(this.el);
    this.front();
    this.render();
  }
  front() { this.el.style.zIndex = String(++zTop + (this.top?.checked ? 1000 : 0)); }
  close() { this.el.remove(); }
  drag(e) {
    if (e.target.closest('button')) return;
    const r = this.el.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top;
    const mv = (ev) => { this.el.style.left = `${Math.max(0, Math.min(innerWidth - 120, ev.clientX - dx))}px`; this.el.style.top = `${Math.max(0, Math.min(innerHeight - 40, ev.clientY - dy))}px`; };
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up);
  }
  ch(extra = {}) { this.app.changed({ from: 'form', dev: this.d.id, ...extra }); }
  refresh(from) {
    // no pisar lo que el usuario está escribiendo en esta ventana
    if (this.el.contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && from === 'form') { this.paintEq(); return; }
    this.render();
  }
  render() {
    this.title.textContent = this.d.name;
    clear(this.bar).append(...this.tabs.map((t) => h('button', { class: t === this.tab ? 'on' : '', onclick: () => { this.tab = t; this.render(); } }, t)));
    clear(this.body);
    const f = { Physical: () => this.physical(), Config: () => this.config(), CLI: () => this.cli(), Desktop: () => this.desktop(), Services: () => this.services(), Attributes: () => this.attributes() }[this.tab];
    this.body.append(f());
  }

  // ======================= Physical =======================
  physical() {
    const d = this.d, sim = this.app.sim();
    const mods = modulesFor(d);
    const desc = h('div', { class: 'dw-desc' }, descOf(d));
    const list = h('div', { class: 'dw-side' }, h('div', { class: 'dw-sh' }, 'MODULES'),
      mods.length ? null : h('div', { class: 'muted dw-note', style: { padding: '6px' } }, 'Este modelo no lleva módulos.'),
      mods.map((m) => h('button', { class: 'dw-it', onclick: () => { desc.textContent = m.desc + (m.install ? ' — Apagá el equipo y tocá «Instalar» para agregarlo, como en Packet Tracer.' : ''); clear(act); if (m.install) act.append(h('button', { class: 'btn sm', onclick: () => this.install(m) }, `Instalar ${m.name}`)); } }, m.name)));
    const act = h('div');
    const view = h('div', { class: 'dw-phys' }, drawDevice(d, sim, () => { d.off = !d.off; this.ch({}); toast(d.off ? `${d.name} apagado: sus puertos quedan caídos` : `${d.name} encendido`, 'ok'); }, this.zoom));
    const z = (k) => { this.zoom = k === 0 ? 1.35 : Math.max(0.5, Math.min(2.5, this.zoom * k)); this.render(); };
    return h('div', { class: 'dw-split' }, list,
      h('div', { class: 'dw-main' }, h('div', { class: 'dw-sh c' }, 'Physical Device View'),
        h('div', { class: 'dw-zoom' }, h('button', { class: 'btn sm', onclick: () => z(1.25) }, 'Zoom In'), h('button', { class: 'btn sm', onclick: () => z(0) }, 'Original Size'), h('button', { class: 'btn sm', onclick: () => z(0.8) }, 'Zoom Out')),
        view, h('div', { class: 'dw-row' }, desc, act),
        h('p', { class: 'muted dw-note' }, `Tocá el botón de encendido para apagar o prender el equipo (${d.off ? 'ahora está apagado' : 'ahora está encendido'}). Las luces de cada puerto: verde reenvía, naranja bloqueado por STP, apagada sin enlace.`)));
  }
  install(m) {
    const d = this.d;
    if (!d.off) return toast('Primero apagá el equipo (botón de encendido), como en Packet Tracer.', 'err');
    const add = m.ports.filter((p) => !d.ports.some((x) => x.name === p));
    if (!add.length) return toast(`${m.name} ya está instalado`, 'ok');
    d.ports.push(...add.map((p) => ({ name: p, defaultName: p })));
    if (d.type === 'router') for (const p of add) d.cfg.ifaces[p] = d.cfg.ifaces[p] || {};
    this.ch({}); toast(`${m.name} instalado: ${add.join(', ')}. Prendé el equipo de nuevo.`, 'ok');
  }

  // ======================= Config =======================
  config() {
    const d = this.d;
    if (d.type === 'isp') return h('div', { class: 'dw-pad' }, deviceForm(this.app, d));
    const items = this.cfgItems();
    if (!items.some((x) => x.id === this.item)) this.item = 'settings';
    const side = h('div', { class: 'dw-side' }, items.map((x) => (x.head ? h('div', { class: 'dw-sh' }, x.head) : h('button', { class: 'dw-it' + (x.id === this.item ? ' on' : ''), onclick: () => { this.item = x.id; this.render(); } }, x.label))));
    const cur = items.find((x) => x.id === this.item);
    const panel = h('div', { class: 'dw-main dw-pad' }, h('div', { class: 'dw-sh c' }, cur.title || cur.label), this.cfgPanel(cur));
    const wrap = h('div', { class: 'dw-col' }, h('div', { class: 'dw-split' }, side, panel));
    if (d.type !== 'isp') {
      this.eqBox = h('div', { class: 'dw-eq mono' });
      const dialect = d.type === 'router' && d.vendor !== 'cisco' ? 'RouterOS' : isHost(d) ? 'del sistema' : d.role === 'firewall' && d.vendor === 'cisco' ? 'ASA' : 'IOS';
      wrap.append(h('div', { class: 'dw-sh l' }, `Equivalent ${dialect} Commands`), this.eqBox);
      this.paintEq();
    }
    return wrap;
  }
  paintEq() {
    if (!this.eqBox) return;
    const log = this.app.eqLog?.[this.d.id] || [];
    clear(this.eqBox);
    if (!log.length) this.eqBox.append(h('div', { class: 'muted' }, 'Lo que cambies en Config aparece acá como comandos.'));
    else this.eqBox.append(...log.slice(-60).map((x) => h('div', { class: `eq-${x.k}` }, x.k === 'del' ? `no ${x.t.trim()}` : x.t)));
    this.eqBox.scrollTop = this.eqBox.scrollHeight;
  }
  cfgItems() {
    const d = this.d, c = d.cfg, out = [];
    out.push({ head: 'GLOBAL' }, { id: 'settings', label: 'Settings', title: 'Global Settings' });
    if (d.type !== 'ap' && !d.cfg.unmanaged) out.push({ id: 'algo', label: 'Algorithm Settings' });
    const l3 = d.type === 'router' || (isL3Switch(d) && managedSw(d));
    if (l3) { out.push({ head: 'ROUTING' }, { id: 'static', label: 'Static', title: 'Static Routes' }); if (ciscoLike(d) || isL3Switch(d)) out.push({ id: 'rip', label: 'RIP', title: 'RIP Routing' }); }
    if ((d.type === 'router' && d.vendor === 'cisco') || managedSw(d)) out.push({ head: 'SWITCHING' }, { id: 'vlandb', label: 'VLAN Database', title: 'VLAN Configuration' });
    out.push({ head: 'INTERFACE' });
    if (isHost(d)) out.push({ id: 'if:eth0', label: longPort(d, 'eth0') });
    else for (const p of d.ports) out.push({ id: `if:${p.name}`, label: d.type === 'router' || d.type === 'switch' ? longPort(d, p.name) : p.name, title: d.type === 'router' || d.type === 'switch' ? longPort(d, p.name) : p.name });
    if (d.type === 'router') for (const v of c.vlans) out.push({ id: `if:${v.name}`, label: longPort(d, v.name), title: `${longPort(d, v.name)} (subinterfaz)` });
    if (managedSw(d)) for (const sv of c.svis) out.push({ id: `svi:${sv.vlan}`, label: `Vlan${sv.vlan}` });
    out.push({ head: 'REDLAB' }, { id: 'all', label: 'Formulario completo', title: 'Todo lo que se puede configurar (firewall, NAT, DHCP, WAN…)' });
    return out;
  }
  cfgPanel(it) {
    const d = this.d;
    if (it.id === 'settings') return this.pSettings();
    if (it.id === 'algo') return this.pAlgo();
    if (it.id === 'static') return this.pStatic();
    if (it.id === 'rip') return this.pRip();
    if (it.id === 'vlandb') return this.pVlans();
    if (it.id === 'all') { const f = deviceForm(this.app, d); this.app.eqSnap(d); return f; }
    if (it.id.startsWith('svi:')) return this.pSvi(Number(it.id.slice(4)));
    return this.pIface(it.id.slice(3));
  }
  pSettings() {
    const d = this.d, c = d.cfg;
    const rows = [];
    rows.push(row('Display Name', inp(d.name, (v) => { if (!v) return; d.name = v; this.ch({}); })));
    if (d.type === 'router' || managedSw(d) || d.type === 'ap') rows.push(row('Hostname', inp(d.type === 'router' ? c.identity : c.hostname, (v) => { if (d.type === 'router') c.identity = v; else c.hostname = v; this.ch(); })));
    if (isHost(d)) {
      const ip = this.app.sim().hostIp(d);
      rows.push(h('fieldset', { class: 'dw-fs' }, h('legend', null, 'Gateway/DNS IPv4'),
        radio(`gw-${d.id}`, [['dhcp', 'DHCP'], ['static', 'Static']], c.mode, (v) => { c.mode = v; this.ch(); }),
        row('Default Gateway', c.mode === 'dhcp' ? ro(ip?.gateway || '') : inp(c.gateway, (v) => { if (v && !isIp(v)) return toast('Invalid gateway address entered.', 'err'); c.gateway = v; this.ch(); })),
        row('DNS Server', c.mode === 'dhcp' ? ro((ip?.dns || []).join(', ')) : inp((c.dns || []).join(', '), (v) => { c.dns = v.split(/[,\s]+/).filter(isIp); this.ch(); }))));
    }
    if (d.type === 'router' || managedSw(d)) {
      rows.push(row('NVRAM', h('div', { class: 'dw-2' }, h('button', { class: 'btn sm', onclick: () => { d.startup = exportDevice(d); this.ch({}); toast('Guardado en NVRAM (startup-config), como «write memory»', 'ok'); } }, 'Save'),
        h('button', { class: 'btn sm', onclick: () => { delete d.startup; this.ch({}); toast('NVRAM borrada (erase startup-config)', 'ok'); } }, 'Erase'))));
      rows.push(row('Startup Config', h('div', { class: 'dw-2' }, h('button', { class: 'btn sm', onclick: () => showText(`startup-config de ${d.name}`, d.startup || 'startup-config is not present') }, 'Ver'),
        h('button', { class: 'btn sm', onclick: () => { if (!d.startup) return toast('No hay startup-config guardada', 'err'); const P = d.type === 'router' && d.vendor !== 'cisco' ? new RouterOS(this.app.topo, d, {}) : new IOS(this.app.topo, d, {}); P.importText(d.startup); this.ch(); toast('startup-config cargada en la running-config', 'ok'); } }, 'Load…'))));
      rows.push(row('Running Config', h('div', { class: 'dw-2' }, h('button', { class: 'btn sm', onclick: () => showText(`running-config de ${d.name}`, exportDevice(d)) }, 'Ver'), h('button', { class: 'btn sm', onclick: () => this.app.showExport(d) }, 'Export…'))));
      const dirty = d.startup && d.startup !== exportDevice(d);
      rows.push(h('p', { class: 'muted dw-note' }, d.startup ? (dirty ? '⚠ Hay cambios sin guardar en NVRAM: si el equipo se reinicia los pierde (en la vida real, «copy run start»).' : '✓ running-config y startup-config iguales.') : 'Todavía no se guardó nada en NVRAM.'));
    }
    rows.push(row('Device Clock', ro(new Date().toLocaleString('es-AR'))));
    return h('div', { class: 'dw-form' }, rows);
  }
  pAlgo() {
    const t = [['CBAC', [['Half-Open Session Multiplier', 1]]], ['TCP', [['Maximum Number of Connections', 100], ['Maximum Number of Opened Sessions', 1000], ['Maximum Retransmission Timeout in Milliseconds', 1000]]], ['Switching', [['Storm Control Multiplier', 10]]]];
    return h('div', { class: 'dw-form' }, t.map(([g, rs]) => h('fieldset', { class: 'dw-fs' }, h('legend', null, g), rs.map(([k, v]) => row(k, ro(String(v)))))),
      h('p', { class: 'muted dw-note' }, 'Son los valores por defecto de Packet Tracer; RuteáLab no los usa en la simulación.'));
  }
  pStatic() {
    const d = this.d, c = d.cfg;
    c.routes = c.routes || [];
    const net = h('input', { class: 'in' }), mask = h('input', { class: 'in', onfocus: () => { if (!mask.value && isIp(net.value)) mask.value = classMask(net.value); } }), nh = h('input', { class: 'in' });
    const add = () => {
      if (!isIp(net.value) || !isIp(mask.value) || !nh.value) return toast('Completá Network, Mask y Next Hop', 'err');
      const p = prefixFromMask(mask.value), cc = parseCidr(`${net.value}/${p}`);
      c.routes.push({ dst: `${cc.netIp}/${p}`, gateway: nh.value.trim(), distance: 1 });
      this.ch(); this.render();
    };
    return h('div', { class: 'dw-form' }, row('Network', net), row('Mask', mask), row('Next Hop', nh), h('div', { class: 'dw-act' }, h('button', { class: 'btn sm', onclick: add }, 'Add')),
      h('div', { class: 'dw-list' }, h('div', { class: 'dw-lh' }, 'Network Address'),
        c.routes.map((r, i) => h('div', { class: 'dw-li' }, `${parseCidr(r.dst)?.netIp || r.dst}/${parseCidr(r.dst)?.prefix ?? ''} via ${r.gateway}${r.distance && r.distance !== 1 ? ` [${r.distance}]` : ''}`, h('button', { class: 'btn sm ghost', onclick: () => { c.routes.splice(i, 1); this.ch(); this.render(); } }, 'Remove')))));
  }
  pRip() {
    const d = this.d, c = d.cfg;
    const net = h('input', { class: 'in' });
    const P = c.rip;
    const add = () => {
      if (!isIp(net.value)) return toast('Network inválida', 'err');
      c.rip = c.rip || { id: null, networks: [], passive: [], passiveDefault: false, defaultOriginate: false, version: 1, autoSummary: true };
      const a = Number(net.value.split('.')[0]), m = a < 128 ? 0xff000000 : a < 192 ? 0xffff0000 : 0xffffff00;
      const cl = n2ip(((ip2n(net.value) >>> 0) & m) >>> 0);
      if (!c.rip.networks.some((n) => n.net === cl)) c.rip.networks.push({ net: cl, wild: null, area: null });
      this.ch(); this.render();
    };
    return h('div', { class: 'dw-form' }, row('Network', net), h('div', { class: 'dw-act' }, h('button', { class: 'btn sm', onclick: add }, 'Add')),
      h('div', { class: 'dw-list' }, h('div', { class: 'dw-lh' }, 'Network Address'), (P?.networks || []).map((n, i) => h('div', { class: 'dw-li' }, n.net, h('button', { class: 'btn sm ghost', onclick: () => { P.networks.splice(i, 1); if (!P.networks.length) delete c.rip; this.ch(); this.render(); } }, 'Remove')))),
      P ? h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: P.version === 2, onchange: (e) => { P.version = e.target.checked ? 2 : 1; P.autoSummary = !e.target.checked; this.ch(); } }), ' version 2 + no auto-summary') : null,
      h('p', { class: 'muted dw-note' }, 'Como en Packet Tracer, se anota la red con clase (10.0.0.0, 172.16.0.0, 192.168.1.0). OSPF y EIGRP se configuran por CLI.'));
  }
  pVlans() {
    const d = this.d, c = d.cfg;
    const list = d.type === 'router' ? [{ id: 1, name: 'default' }, { id: 1002, name: 'fddi-default' }, { id: 1003, name: 'token-ring-default' }, { id: 1004, name: 'fddinet-default' }, { id: 1005, name: 'trnet-default' }] : c.vlans;
    const num = h('input', { class: 'in' }), name = h('input', { class: 'in' });
    let selId = null;
    const add = () => { const id = Number(num.value); if (!(id >= 2 && id <= 4094)) return toast('VLAN Number entre 2 y 4094', 'err'); const v = c.vlans.find((x) => x.id === id); if (v) v.name = name.value || v.name; else c.vlans.push({ id, name: name.value || `VLAN${String(id).padStart(4, '0')}` }); this.ch(); this.render(); };
    const rm = () => { if (!selId || selId === 1) return toast('Elegí una VLAN de la lista (la 1 no se borra)', 'err'); c.vlans = c.vlans.filter((x) => x.id !== selId); this.ch(); this.render(); };
    return h('div', { class: 'dw-form' }, row('VLAN Number', num), row('VLAN Name', name),
      d.type === 'router' ? h('p', { class: 'muted dw-note' }, 'En un router la VLAN Database es la del módulo de switch (HWIC-4ESW); para VLANs en el router usá subinterfaces (Gi0/0.10).') : h('div', { class: 'dw-act' }, h('button', { class: 'btn sm', onclick: add }, 'Add'), h('button', { class: 'btn sm', onclick: rm }, 'Remove')),
      h('div', { class: 'dw-list' }, h('div', { class: 'dw-lh g2' }, h('span', null, 'VLAN No'), h('span', null, 'VLAN Name')),
        [...list].sort((a, b) => a.id - b.id).map((v) => { const r = h('div', { class: 'dw-li g2', onclick: () => { selId = v.id; num.value = v.id; name.value = v.name; r.parentNode.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); r.classList.add('on'); } }, h('span', null, String(v.id)), h('span', null, v.name)); return r; })));
  }
  linkRows(port) {
    const d = this.d, sim = this.app.sim();
    const up = sim.portUp(d, port);
    const fast = /^Fa|eth0/.test(port) && !/^Gi/.test(port);
    return [
      row('Port Status', h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !this.portDisabled(port), onchange: (e) => this.setPortDisabled(port, !e.target.checked) }), ' On', h('span', { class: 'muted' }, up ? ' · enlace arriba' : ' · sin enlace'))),
      row('Bandwidth', h('div', { class: 'dw-radios dis' }, fast ? null : h('label', null, h('input', { type: 'radio', disabled: true }), '1000 Mbps'), h('label', null, h('input', { type: 'radio', disabled: true }), '100 Mbps'), h('label', null, h('input', { type: 'radio', disabled: true }), '10 Mbps'), h('label', null, h('input', { type: 'checkbox', checked: true, disabled: true }), 'Auto'))),
      row('Duplex', h('div', { class: 'dw-radios dis' }, h('label', null, h('input', { type: 'radio', disabled: true }), 'Half Duplex'), h('label', null, h('input', { type: 'radio', disabled: true }), 'Full Duplex'), h('label', null, h('input', { type: 'checkbox', checked: true, disabled: true }), 'Auto'))),
      row('MAC Address', ro(macOf(d, port))),
    ];
  }
  portDisabled(port) { const d = this.d; return d.type === 'router' ? !!d.cfg.ifaces[port]?.disabled : isHost(d) ? !!d.cfg.ifDown : !!d.cfg.ports?.[port]?.shutdown; }
  setPortDisabled(port, v) {
    const d = this.d;
    if (d.type === 'router') { d.cfg.ifaces[port] = d.cfg.ifaces[port] || {}; d.cfg.ifaces[port].disabled = v; }
    else if (isHost(d)) d.cfg.ifDown = v;
    else { d.cfg.ports[port] = d.cfg.ports[port] || { mode: 'access', access: 1 }; d.cfg.ports[port].shutdown = v; }
    this.ch(); this.render();
  }
  ipRows(get, set, { dhcp } = {}) {
    const cur = parseCidr(get() || '');
    const ip = h('input', { class: 'in', value: cur?.ip || '' });
    const mask = h('input', { class: 'in', value: cur ? maskFromPrefix(cur.prefix) : '', onfocus: () => { if (!mask.value && isIp(ip.value)) { mask.value = classMask(ip.value); apply(); } } });
    const apply = () => {
      if (!ip.value && !mask.value) { set(''); return; }
      if (!isIp(ip.value)) return toast('Invalid IP address detected.', 'err');
      if (!mask.value) return;
      if (!isIp(mask.value)) return toast('Invalid subnet mask detected.', 'err');
      const p = prefixFromMask(mask.value), c = parseCidr(`${ip.value}/${p}`);
      if (p < 31 && (c.ip === c.netIp || (c.n >>> 0) === c.bcast)) return toast(`Bad mask /${p} for address ${ip.value}`, 'err');
      set(`${ip.value}/${p}`);
    };
    ip.onchange = apply; mask.onchange = apply;
    return [row('IPv4 Address', ip), row('Subnet Mask', mask)];
  }
  pIface(port) {
    const d = this.d, c = d.cfg, sim = this.app.sim();
    const out = [];
    if (d.type === 'router') {
      const sub = c.vlans.find((v) => v.name === port);
      if (!sub) out.push(...this.linkRows(port));
      else out.push(row('Encapsulation dot1Q', inp(sub.vlanId, (v) => { sub.vlanId = Number(v) || sub.vlanId; this.ch(); })), row('Native', h('input', { type: 'checkbox', checked: !!sub.native, onchange: (e) => { sub.native = e.target.checked; this.ch(); } })));
      const dhcp = c.dhcpClients.some((x) => x.iface === port);
      out.push(h('fieldset', { class: 'dw-fs' }, h('legend', null, 'IP Configuration'),
        d.vendor === 'cisco' || !sub ? radio(`ipm-${d.id}-${port}`, [['static', 'Static'], ['dhcp', 'DHCP']], dhcp ? 'dhcp' : 'static', (v) => {
          c.dhcpClients = c.dhcpClients.filter((x) => x.iface !== port);
          if (v === 'dhcp') { c.addresses = c.addresses.filter((a) => a.iface !== port); c.dhcpClients.push({ iface: port, addDefaultRoute: true, distance: 254 }); }
          this.ch(); this.render();
        }) : null,
        dhcp ? row('IPv4 Address', ro(sim.routerAddrs(d).find((a) => a.iface === port && a.kind === 'dhcp')?.address || 'esperando al servidor DHCP…'))
          : this.ipRows(() => c.addresses.find((a) => a.iface === port)?.address, (v) => { c.addresses = c.addresses.filter((a) => a.iface !== port); if (v) c.addresses.push({ address: v, iface: port }); this.ch(); })));
      out.push(row('Tx Ring Limit', ro('10')));
      return h('div', { class: 'dw-form' }, out);
    }
    if (isHost(d)) {
      out.push(...this.linkRows('eth0'));
      const ip = sim.hostIp(d);
      out.push(h('fieldset', { class: 'dw-fs' }, h('legend', null, 'IP Configuration'),
        radio(`hm-${d.id}`, [['dhcp', 'DHCP'], ['static', 'Static']], c.mode, (v) => { c.mode = v; this.ch(); this.render(); }),
        c.mode === 'dhcp' ? [row('IPv4 Address', ro(ip?.ip || '0.0.0.0')), row('Subnet Mask', ro(ip ? maskFromPrefix(ip.prefix) : '0.0.0.0'))]
          : this.ipRows(() => c.address, (v) => { c.address = v; this.ch(); })));
      out.push(h('fieldset', { class: 'dw-fs' }, h('legend', null, 'IPv6 Configuration'), row('Link Local Address', ro(linkLocal(macOf(d, 'eth0'))))));
      return h('div', { class: 'dw-form' }, out);
    }
    // switch / AP
    const pc = c.ports[port] = c.ports[port] || { mode: 'access', access: 1 };
    out.push(...this.linkRows(port));
    if (d.cfg.unmanaged) { out.push(h('p', { class: 'muted dw-note' }, 'Switch no administrable: el puerto no tiene configuración.')); return h('div', { class: 'dw-form' }, out); }
    if (isL3Switch(d)) out.push(row('Puerto ruteado', h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!pc.routed, onchange: (e) => { pc.routed = e.target.checked; if (!pc.routed) delete pc.address; this.ch(); this.render(); } }), ' no switchport')));
    if (pc.routed) { out.push(...this.ipRows(() => pc.address, (v) => { pc.address = v; this.ch(); })); return h('div', { class: 'dw-form' }, out); }
    const vl = c.vlans.map((v) => v.id).sort((a, b) => a - b);
    const modeSel = h('select', { class: 'in', onchange: (e) => { pc.mode = e.target.value; if (pc.mode === 'trunk') { pc.native = pc.native ?? 1; pc.allowed = pc.allowed ?? 'all'; } this.ch(); this.render(); } }, h('option', { value: 'access', selected: pc.mode !== 'trunk' }, 'Access'), h('option', { value: 'trunk', selected: pc.mode === 'trunk' }, 'Trunk'));
    if (pc.mode !== 'trunk') {
      out.push(row(modeSel, h('select', { class: 'in', onchange: (e) => { pc.access = Number(e.target.value); this.ch(); } }, vl.map((id) => h('option', { value: id, selected: (pc.access ?? 1) === id }, `${id}:${c.vlans.find((v) => v.id === id)?.name || ''}`)))));
    } else {
      const allowed = parseVlanList(pc.allowed);
      const isAll = allowed === 'all';
      out.push(row(modeSel, h('select', { class: 'in', title: 'VLAN nativa', onchange: (e) => { pc.native = Number(e.target.value); this.ch(); } }, vl.map((id) => h('option', { value: id, selected: (pc.native ?? 1) === id }, `nativa ${id}`)))));
      out.push(row('VLANs permitidas', h('div', { class: 'dw-checks' }, vl.map((id) => h('label', null, h('input', { type: 'checkbox', checked: isAll || allowed.has(id), onchange: (e) => {
        const set = new Set(isAll ? vl : [...allowed]); e.target.checked ? set.add(id) : set.delete(id);
        pc.allowed = vl.every((x) => set.has(x)) ? 'all' : [...set].sort((a, b) => a - b).join(','); this.ch();
      } }), ` ${id}:${c.vlans.find((v) => v.id === id)?.name || ''}`)))));
    }
    if (/^wlan/.test(port)) out.push(row('SSID', inp(pc.ssid, (v) => { pc.ssid = v; this.ch(); })));
    if (d.type === 'switch') out.push(row('PortFast', h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!pc.portfast, onchange: (e) => { pc.portfast = e.target.checked; this.ch(); } }), ' spanning-tree portfast')));
    out.push(row('Tx Ring Limit', ro('10')));
    return h('div', { class: 'dw-form' }, out);
  }
  pSvi(vlan) {
    const d = this.d, c = d.cfg, sv = c.svis.find((x) => x.vlan === vlan);
    if (!sv) return h('div', null, 'SVI inexistente');
    const sim = this.app.sim();
    return h('div', { class: 'dw-form' },
      row('Port Status', h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !sv.shutdown, onchange: (e) => { sv.shutdown = !e.target.checked; this.ch(); this.render(); } }), ' On', h('span', { class: 'muted' }, sim.sviUp(d, vlan) ? ' · up' : ' · down (no hay puertos activos en la VLAN)'))),
      row('MAC Address', ro(macOf(d, `vlan${vlan}`))),
      h('fieldset', { class: 'dw-fs' }, h('legend', null, 'IP Configuration'), this.ipRows(() => sv.address, (v) => { sv.address = v; this.ch(); })),
      isL3Switch(d) ? row('Helper address', inp(sv.helper, (v) => { sv.helper = v; this.ch(); }, 'IP del servidor DHCP')) : null);
  }

  // ======================= CLI =======================
  cli(target = this.d) {
    const s = this.app.cons.session(target);
    const term = h('div', { class: 'term dw-term', onclick: () => { if (!window.getSelection()?.toString()) input?.focus(); } });
    let input;
    const draw = () => {
      clear(term);
      for (const e of s.log) {
        if (e.cmd != null) term.append(h('div', { class: 'out' }, h('span', { class: 'pr' }, e.prompt + ' '), h('span', { class: 'cmd' }, e.cmd)));
        if (e.out) term.append(termOut(e.out, 'out' + (e.hint ? ' hint' : '')));
      }
      let hi = s.hist.length;
      input = h('input', { spellcheck: 'false', autocomplete: 'off', onkeydown: (ev) => {
        if (ev.key === 'Enter') { const v = input.value; input.value = ''; this.runCli(s, v); draw(); }
        else if (ev.key === 'ArrowUp') { hi = Math.max(0, hi - 1); input.value = s.hist[hi] ?? ''; ev.preventDefault(); }
        else if (ev.key === 'ArrowDown') { hi = Math.min(s.hist.length, hi + 1); input.value = s.hist[hi] ?? ''; ev.preventDefault(); }
      } });
      term.append(h('div', { class: 'line' }, h('span', { class: 'pr' }, s.cli.prompt()), input));
      term.scrollTop = term.scrollHeight;
      setTimeout(() => input.focus(), 0);
    };
    draw();
    const copy = h('button', { class: 'btn sm', onclick: () => { navigator.clipboard?.writeText(s.log.map((e) => (e.cmd != null ? `${e.prompt} ${e.cmd}\n` : '') + (e.out || '')).join('\n')); toast('Copiado', 'ok'); } }, 'Copy');
    const paste = h('button', { class: 'btn sm', onclick: async () => { let t = ''; try { t = await navigator.clipboard.readText(); } catch { return toast('El navegador no deja leer el portapapeles: pegá con Ctrl+V en la línea', 'err'); } for (const l of t.split(/\r?\n/)) if (l.trim()) this.runCli(s, l); draw(); } }, 'Paste');
    return h('div', { class: 'dw-col' }, h('div', { class: 'dw-sh c' }, target.type === 'router' && target.vendor !== 'cisco' ? 'RouterOS Terminal' : 'IOS Command Line Interface'), term, h('div', { class: 'dw-act r' }, copy, paste));
  }
  runCli(s, line) {
    const prompt = s.cli.prompt();
    if (line.trim()) s.hist.push(line);
    let out = '';
    s.cli.lastRun = null;
    try { out = s.cli.exec(line); } catch (e) { out = `error: ${e.message}`; }
    if (out === '\f') { s.log = []; return; }
    s.log.push({ prompt, cmd: line, out });
    if (s.log.length > 400) s.log.splice(0, s.log.length - 400);
    logCmd(this.app, s.dev || null, prompt, line);
    if (!/^\s*(show|sh |ping|tracert|traceroute|ipconfig|nslookup|help|\/ping|\/tool|print)/i.test(line) && !/ print\s*$/.test(line)) this.app.changed({ from: 'console' });
    if (s.cli.lastRun) { s.cli.lastRun.srcDev = s.cli.lastRun.srcDev || s.dev?.id; this.app.showRun(s.cli.lastRun, { animate: true, quiet: true }); }
  }

  // ======================= Desktop =======================
  desktop() {
    const apps = [['ip', 'IP Configuration', '⚙'], ['term', 'Terminal', '▤'], ['cmd', 'Command Prompt', '>_'], ['web', 'Web Browser', '🌐'], ['mail', 'Email', '✉'], ['fw', 'Firewall', '🛡'], ['tg', 'Traffic Generator', '⇶'], ['txt', 'Text Editor', '✎']];
    // las demás apps del Escritorio de Packet Tracer: se muestran en gris para que se sepa que existen pero RuteáLab no las simula
    const NOT = ['Dial-up', 'PC Wireless', 'VPN', 'MIB Browser', 'Cisco IP Communicator', 'PPPoE Dialer', 'IPv6 Firewall', 'Netflow Collector', 'TFTP Service', 'Telnet / SSH Client', 'Bluetooth', 'IoT Monitor'];
    if (!this.dapp) {
      return h('div', { class: 'dw-desk' }, apps.map(([id, t, ic]) => h('button', { class: 'dw-app', onclick: () => { this.dapp = id; this.render(); } }, h('span', { class: 'dw-appic' }, ic), h('span', null, t))),
        NOT.map((t) => h('button', { class: 'dw-app off', title: `${t}: está en Packet Tracer pero RuteáLab todavía no lo simula`, onclick: () => toast(`${t}: está en Packet Tracer pero RuteáLab todavía no lo simula. Ver «¿Qué tan real es?».`) }, h('span', { class: 'dw-appic' }, '·'), h('span', null, t))));
    }
    const t = apps.find((a) => a[0] === this.dapp)[1];
    const inner = { ip: () => this.appIp(), term: () => this.appTerm(), cmd: () => this.appCmd(), web: () => this.appWeb(), txt: () => this.appTxt(), fw: () => this.appFw(), tg: () => this.appTg(), mail: () => this.appMail() }[this.dapp]();
    return h('div', { class: 'dw-desk-app' }, h('div', { class: 'dw-apph' }, t, h('span', { class: 'sp' }), h('button', { class: 'dw-x', onclick: () => { this.dapp = null; this.render(); } }, 'X')), inner);
  }
  // Terminal: entra a la CLI de un router o switch por el cable de consola (RS-232 o USB), como en Packet Tracer
  appTerm() {
    const t = this.app.topo, d = this.d;
    const cons = (t.consoles || []).filter((c) => c.a.dev === d.id).map((c) => ({ c, D: t.devices.find((x) => x.id === c.b.dev) })).filter((x) => x.D);
    if (!cons.length) return h('div', { class: 'dw-pad' }, h('p', null, 'No hay ningún equipo conectado por consola.'), h('p', { class: 'muted' }, 'Usá el botón ⟷ Cable → «Consola (RS-232)» o «USB de consola» y conectá esta PC al puerto Console de un router o switch.'));
    if (this.termOn != null && cons[this.termOn]) {
      const { c, D } = cons[this.termOn];
      if (D.off) return h('div', { class: 'dw-pad' }, h('p', null, `${D.name} está apagado: encendelo desde su pestaña Physical.`), h('button', { class: 'btn sm', onclick: () => { this.termOn = null; this.render(); } }, 'Volver'));
      return h('div', { class: 'dw-col' }, h('div', { class: 'dw-sh' }, `Conectado a ${D.name} por ${c.medium === 'usb' ? 'USB' : `${c.a.port} → ${c.b.port}`} · 9600 8N1`, h('span', { class: 'sp' }), h('button', { class: 'btn sm', onclick: () => { this.termOn = null; this.render(); } }, 'Desconectar')), this.cli(D));
    }
    let pick = 0;
    const sel = h('select', { class: 'in', onchange: (e) => { pick = Number(e.target.value); } }, cons.map(({ c, D }, i) => h('option', { value: i }, `${D.name} (${c.b.port}, cable ${c.medium === 'usb' ? 'USB' : 'de consola'})`)));
    const ro = (l, v) => [h('span', { class: 'muted' }, l), h('b', null, v)];
    return h('div', { class: 'dw-pad dw-term-cfg' },
      h('p', { class: 'dw-sh' }, 'Terminal Configuration'),
      h('div', { class: 'dw-2' }, h('span', { class: 'muted' }, 'Equipo'), sel),
      h('div', { class: 'dw-kv' }, ...ro('Bits Per Second', '9600'), ...ro('Data Bits', '8'), ...ro('Parity', 'None'), ...ro('Stop Bits', '1'), ...ro('Flow Control', 'None')),
      h('div', { class: 'dw-act r' }, h('button', { class: 'btn primary sm', onclick: () => { this.termOn = pick; this.render(); } }, 'OK')));
  }
  appIp() {
    const d = this.d, c = d.cfg, sim = this.app.sim(), ip = sim.hostIp(d);
    const status = c.mode === 'dhcp' ? (ip ? 'DHCP request successful.' : 'DHCP failed. APIPA is being used.') : '';
    const apipa = `169.254.${(parseInt(macOf(d, 'eth0').slice(-4, -2), 16) || 1)}.${parseInt(macOf(d, 'eth0').slice(-2), 16) || 1}`;
    const ipRows = c.mode === 'dhcp'
      ? [row('IPv4 Address', ro(ip?.ip || apipa)), row('Subnet Mask', ro(ip ? maskFromPrefix(ip.prefix) : '255.255.0.0')), row('Default Gateway', ro(ip?.gateway || '0.0.0.0')), row('DNS Server', ro((ip?.dns || []).join(', ') || '0.0.0.0'))]
      : [...this.ipRows(() => c.address, (v) => { c.address = v; this.ch(); }),
        row('Default Gateway', inp(c.gateway || '0.0.0.0', (v) => {
          if (v && v !== '0.0.0.0' && !isIp(v)) return toast('Invalid gateway address entered.', 'err');
          const me = parseCidr(c.address);
          if (me && isIp(v) && v !== '0.0.0.0' && ((ip2n(v) >>> (32 - me.prefix)) !== (ip2n(me.ip) >>> (32 - me.prefix)))) toast(`El gateway ${v} no está en la red ${me.cidr}`, 'err');
          c.gateway = v === '0.0.0.0' ? '' : v; this.ch();
        })),
        row('DNS Server', inp((c.dns || []).join(', ') || '0.0.0.0', (v) => { c.dns = v.split(/[,\s]+/).filter((x) => isIp(x) && x !== '0.0.0.0'); this.ch(); }))];
    return h('div', { class: 'dw-form dw-pad' }, row('Interface', ro(longPort(d, 'eth0'))),
      h('fieldset', { class: 'dw-fs' }, h('legend', null, 'IP Configuration'), h('div', { class: 'dw-2' }, radio(`ipc-${d.id}`, [['dhcp', 'DHCP'], ['static', 'Static']], c.mode, (v) => { c.mode = v; this.ch(); this.render(); }), h('span', { class: 'muted' }, status)), ipRows),
      h('fieldset', { class: 'dw-fs' }, h('legend', null, 'IPv6 Configuration'), row('Link Local Address', ro(linkLocal(macOf(d, 'eth0'))))));
  }
  appCmd() {
    const s = this.app.cons.session(this.d);
    const term = h('div', { class: 'term dw-term', onclick: () => { if (!window.getSelection()?.toString()) input?.focus(); } });
    let input;
    const draw = () => {
      clear(term);
      term.append(h('div', { class: 'out' }, 'Cisco Packet Tracer PC Command Line 1.0 (RuteáLab)'));
      for (const e of s.log) {
        if (e.hint) continue;
        if (e.cmd != null) term.append(h('div', { class: 'out' }, h('span', { class: 'pr' }, 'C:\\>'), h('span', { class: 'cmd' }, e.cmd)));
        if (e.out) term.append(termOut(e.out));
      }
      let hi = s.hist.length;
      input = h('input', { spellcheck: 'false', autocomplete: 'off', onkeydown: (ev) => {
        if (ev.key === 'Enter') { const v = input.value; input.value = ''; this.runCli(s, v); draw(); }
        else if (ev.key === 'ArrowUp') { hi = Math.max(0, hi - 1); input.value = s.hist[hi] ?? ''; ev.preventDefault(); }
        else if (ev.key === 'ArrowDown') { hi = Math.min(s.hist.length, hi + 1); input.value = s.hist[hi] ?? ''; ev.preventDefault(); }
      } });
      term.append(h('div', { class: 'line' }, h('span', { class: 'pr' }, 'C:\\>'), input));
      term.scrollTop = term.scrollHeight;
      setTimeout(() => input.focus(), 0);
    };
    draw();
    return term;
  }
  appWeb() {
    const d = this.d;
    const url = h('input', { class: 'in', value: this.lastUrl || 'http://', onkeydown: (e) => { if (e.key === 'Enter') go(); } });
    const page = h('div', { class: 'dw-page' });
    const go = () => {
      this.lastUrl = url.value;
      const m = /^(https?):\/\/([^/:]+)(?::(\d+))?(\/.*)?$/i.exec(url.value.trim()) || /^()([^/:]+)(?::(\d+))?(\/.*)?$/.exec(url.value.trim());
      clear(page);
      if (!m || !m[2]) { page.append(h('div', { class: 'dw-err' }, 'Request Timeout')); return; }
      const proto = (m[1] || 'http').toLowerCase(), host = m[2], port = Number(m[3] || (proto === 'https' ? 443 : 80)), path = m[4] || '/index.html';
      const sim = this.app.sim();
      const r = sim.test(d.id, host, { proto: 'tcp', port });
      if (r.reason && /resolver|DNS|NXDOMAIN/i.test(r.reason) && !isIp(host)) { page.append(h('div', { class: 'dw-err' }, 'Host Name Unresolved'), h('p', { class: 'muted' }, r.reason)); return; }
      if (r.status !== 'ok') { page.append(h('div', { class: 'dw-err' }, 'Request Timeout'), h('p', { class: 'muted' }, r.reason || '')); this.app.showRun({ ...r, srcDev: d.id }, { animate: true, quiet: true }); return; }
      this.app.showRun({ ...r, srcDev: d.id }, { animate: true, quiet: true });
      const srv = this.app.topo.devices.find((x) => x.type === 'server' && sim.hostIp(x)?.ip === r.dstIp);
      const file = srv ? (srv.cfg.httpFiles || defaultFiles()).find((f) => `/${f.name}` === (path === '/' ? '/index.html' : path)) : null;
      if (srv && !file) { page.append(h('div', { class: 'dw-err' }, '404 Not Found'), h('p', { class: 'muted' }, `${srv.name} no tiene ${path} en su File Manager (Services → HTTP).`)); return; }
      const html = file ? file.content : `<h2>${host}</h2><p>Página de internet simulada. RuteáLab no navega la web real: confirma que la conexión ${proto.toUpperCase()} ${r.dstIp}:${port} llega y vuelve.</p>`;
      page.append(h('iframe', { class: 'dw-frame', sandbox: '', srcdoc: `<base target="_blank"><style>body{font-family:sans-serif;padding:12px}</style>${html}` }));
    };
    if (this.lastUrl && this.lastUrl !== 'http://') setTimeout(go, 0);
    return h('div', { class: 'dw-col dw-pad' }, h('div', { class: 'dw-2' }, h('span', { class: 'muted' }, 'URL'), url, h('button', { class: 'btn sm', onclick: go }, 'Go'), h('button', { class: 'btn sm', onclick: () => { clear(page); } }, 'Stop')), page);
  }
  // Firewall de la PC (como el de Packet Tracer): encendido/apagado y reglas de entrada en orden
  appFw() {
    const c = this.d.cfg; const fw = c.hostFw = c.hostFw || { on: false, rules: [] };
    const f = { action: 'allow', proto: 'ip', remote: '0.0.0.0', wild: '255.255.255.255', port: '' };
    const sel = (k, opts) => h('select', { class: 'in', onchange: (e) => { f[k] = e.target.value; } }, opts.map(([v, l]) => h('option', { value: v }, l)));
    const txt = (k, ph) => h('input', { class: 'in', value: f[k], placeholder: ph, oninput: (e) => { f[k] = e.target.value.trim(); } });
    const add = () => {
      if (f.remote && !isIp(f.remote)) return toast('IP remota inválida', 'err');
      if (f.wild && !isIp(f.wild)) return toast('Wildcard inválida', 'err');
      if (f.port && !(Number(f.port) > 0 && Number(f.port) < 65536)) return toast('Puerto inválido', 'err');
      fw.rules.push({ ...f }); this.ch({}); this.render();
    };
    return h('div', { class: 'dw-form dw-pad' },
      row('Service', radio(`fw-${this.d.id}`, [['on', 'On'], ['off', 'Off']], fw.on ? 'on' : 'off', (v) => { fw.on = v === 'on'; this.ch({}); this.render(); })),
      h('fieldset', { class: 'dw-fs' }, h('legend', null, 'Nueva regla (tráfico que entra a la PC)'),
        row('Action', sel('action', [['allow', 'Allow'], ['deny', 'Deny']])), row('Protocol', sel('proto', [['ip', 'IP'], ['icmp', 'ICMP'], ['tcp', 'TCP'], ['udp', 'UDP']])),
        row('Remote IP', txt('remote', '0.0.0.0')), row('Remote Wildcard Mask', txt('wild', '255.255.255.255')), row('Local Port', txt('port', 'todos')),
        h('div', { class: 'dw-act r' }, h('button', { class: 'btn primary sm', onclick: add }, 'Add'))),
      h('div', { class: 'dw-list' }, h('div', { class: 'dw-lh g6' }, ['#', 'Action', 'Protocol', 'Remote IP', 'Wildcard', 'Port', ''].map((x) => h('span', null, x))),
        fw.rules.map((r, i) => h('div', { class: 'dw-li g6' }, [String(i + 1), r.action, r.proto.toUpperCase(), r.remote || '0.0.0.0', r.wild || '-', r.port || 'todos'].map((x) => h('span', null, x)), h('button', { class: 'dw-x', title: 'Quitar', onclick: () => { fw.rules.splice(i, 1); this.ch({}); this.render(); } }, '×')))),
      h('p', { class: 'muted dw-note' }, 'Con el firewall encendido se aplica la primera regla que coincide y lo que ninguna regla permite se bloquea. Las respuestas a lo que la PC pidió siempre entran.'));
  }
  // Generador de tráfico: manda un paquete ICMP/TCP/UDP a un destino y muestra el recorrido (como un PDU complejo)
  appTg() {
    const st = this.tg = this.tg || { dst: '', proto: 'icmp', port: '80', count: '1', out: [] };
    const res = h('div', { class: 'dw-list' });
    const draw = () => { clear(res); res.append(h('div', { class: 'dw-lh g3' }, ['Paquete', 'Resultado', 'Motivo'].map((x) => h('span', null, x))), ...st.out.slice(-12).map((o) => h('div', { class: 'dw-li g3' }, h('span', null, o.what), h('span', { class: o.ok ? 'ok' : 'err' }, o.ok ? 'OK' : 'Falla'), h('span', { class: 'muted' }, o.reason)))); };
    const send = () => {
      if (!st.dst) return toast('Poné un destino (IP o nombre)', 'err');
      const sim = this.app.sim(); const n = Math.max(1, Math.min(10, Number(st.count) || 1));
      let last = null;
      for (let i = 0; i < n; i++) { last = sim.test(this.d.id, st.dst, { proto: st.proto, port: st.proto === 'icmp' ? undefined : Number(st.port) }); st.out.push({ what: `${st.proto.toUpperCase()} → ${st.dst}${st.proto === 'icmp' ? '' : ':' + st.port}`, ok: last.ok, reason: last.reason || '' }); }
      if (last) this.app.showRun({ ...last, srcDev: this.d.id }, { animate: true, quiet: true });
      draw();
    };
    const fld = (k, ph) => h('input', { class: 'in', value: st[k], placeholder: ph, oninput: (e) => { st[k] = e.target.value.trim(); } });
    draw();
    return h('div', { class: 'dw-form dw-pad' },
      row('Source', ro(this.app.sim().hostIp(this.d)?.ip || '(sin IP)')), row('Destination', fld('dst', '192.168.1.10 o www.example.com')),
      row('Protocol', h('select', { class: 'in', onchange: (e) => { st.proto = e.target.value; } }, [['icmp', 'ICMP'], ['tcp', 'TCP'], ['udp', 'UDP']].map(([v, l]) => h('option', { value: v, selected: st.proto === v }, l)))),
      row('Destination Port', fld('port', '80')), row('Cantidad', fld('count', '1')),
      h('div', { class: 'dw-act r' }, h('button', { class: 'btn primary sm', onclick: send }, 'Send')), res,
      h('p', { class: 'muted dw-note' }, 'Cada envío usa el mismo motor que el ping: firewall, ACL, NAT y rutas incluidos. No simula tamaño ni velocidad.'));
  }
  // Email: cuenta, redactar y recibir. Manda por SMTP (TCP 25) y recibe por POP3 (TCP 110) a servidores con el servicio EMAIL
  appMail() {
    const c = this.d.cfg; const m = c.mail = c.mail || { name: '', email: '', incoming: '', outgoing: '', user: '' };
    const topo = this.app.topo; const sim = this.app.sim();
    const srvBy = (ip) => topo.devices.find((x) => x.type === 'server' && sim.hostIp(x)?.ip === ip);
    const field = (k, ph) => h('input', { class: 'in', value: m[k], placeholder: ph, onchange: (e) => { m[k] = e.target.value.trim(); this.ch({}); } });
    const msg = h('div', { class: 'dw-list' });
    const comp = { to: '', subject: '', body: '' };
    const say = (ok, text) => { toast(text, ok ? 'ok' : 'err'); };
    const send = () => {
      if (!m.email || !m.outgoing) return say(false, 'Configurá la cuenta: email y servidor saliente');
      const r = sim.test(this.d.id, m.outgoing, { proto: 'tcp', port: 25 }); this.app.showRun({ ...r, srcDev: this.d.id }, { animate: true, quiet: true });
      if (!r.ok) return say(false, `No se pudo enviar: ${r.reason || 'el servidor SMTP no responde'}`);
      const [user, dom] = comp.to.split('@'); if (!user || !dom) return say(false, 'Destinatario inválido (usuario@dominio)');
      const out = srvBy(r.dstIp);
      // el servidor saliente entrega si el dominio es suyo; si no, lo reenvía al servidor de ese dominio (si lo alcanza por SMTP)
      let dest = out?.cfg.mailDomain === dom ? out : topo.devices.find((x) => x.type === 'server' && x.cfg.mailDomain === dom && (x.cfg.services || []).map(Number).includes(25));
      if (dest && dest !== out && !sim.test(out.id, sim.hostIp(dest)?.ip, { proto: 'tcp', port: 25 }).ok) dest = null;
      if (!dest) return say(false, `El servidor ${out?.name || ''} no conoce el dominio ${dom}`);
      const box = dest.cfg.mailbox = dest.cfg.mailbox || {}; (box[user] = box[user] || []).push({ from: m.email, subject: comp.subject, body: comp.body, at: new Date().toLocaleString('es-AR') });
      this.ch({}); say(true, `Enviado a ${comp.to} (${dest.name})`);
    };
    const receive = () => {
      if (!m.incoming || !m.email) return say(false, 'Configurá la cuenta: email y servidor entrante');
      const r = sim.test(this.d.id, m.incoming, { proto: 'tcp', port: 110 }); this.app.showRun({ ...r, srcDev: this.d.id }, { animate: true, quiet: true });
      if (!r.ok) return say(false, `No se pudo recibir: ${r.reason || 'el servidor POP3 no responde'}`);
      const srv = srvBy(r.dstIp); const [user] = (m.user || m.email).split('@'); const list = srv?.cfg.mailbox?.[user] || [];
      clear(msg); msg.append(h('div', { class: 'dw-lh g3' }, ['De', 'Asunto', 'Fecha'].map((x) => h('span', null, x))), ...(list.length ? list.map((x) => h('div', { class: 'dw-li g3', title: x.body }, h('span', null, x.from), h('span', null, x.subject || '(sin asunto)'), h('span', { class: 'muted' }, x.at))) : [h('p', { class: 'muted' }, 'No hay mensajes.')]));
    };
    return h('div', { class: 'dw-form dw-pad' },
      h('fieldset', { class: 'dw-fs' }, h('legend', null, 'Configure Mail'), row('Your Name', field('name')), row('Email Address', field('email', 'ana@empresa.com')), row('Incoming Mail Server', field('incoming', 'IP del servidor')), row('Outgoing Mail Server', field('outgoing', 'IP del servidor')), row('User Name', field('user', 'ana'))),
      h('fieldset', { class: 'dw-fs' }, h('legend', null, 'Compose'),
        row('To', h('input', { class: 'in', placeholder: 'usuario@dominio', oninput: (e) => { comp.to = e.target.value.trim(); } })), row('Subject', h('input', { class: 'in', oninput: (e) => { comp.subject = e.target.value; } })),
        h('textarea', { class: 'in dw-txt', style: { minHeight: '70px' }, oninput: (e) => { comp.body = e.target.value; } }), h('div', { class: 'dw-act r' }, h('button', { class: 'btn primary sm', onclick: send }, 'Send'))),
      h('div', { class: 'dw-act' }, h('button', { class: 'btn sm', onclick: receive }, 'Receive')), msg,
      h('p', { class: 'muted dw-note' }, 'El servidor necesita el servicio EMAIL (SMTP y POP3) y el dominio cargado en Services → EMAIL.'));
  }
  appTxt() {
    const ta = h('textarea', { class: 'in dw-txt', oninput: (e) => { this.d.cfg.textEditor = e.target.value; } }, this.d.cfg.textEditor || '');
    ta.onblur = () => this.ch({});
    return h('div', { class: 'dw-col dw-pad' }, ta, h('p', { class: 'muted dw-note' }, 'Se guarda con el laboratorio.'));
  }

  // ======================= Services (servidor) =======================
  services() {
    const list = ['HTTP', 'DHCP', 'DHCPv6', 'TFTP', 'DNS', 'SYSLOG', 'AAA', 'NTP', 'EMAIL', 'FTP', 'IoT', 'VM Management', 'Radius EAP', 'PRP'];
    const side = h('div', { class: 'dw-side' }, h('div', { class: 'dw-sh' }, 'SERVICES'), list.map((x) => h('button', { class: 'dw-it' + (x === this.svc ? ' on' : ''), onclick: () => { this.svc = x; this.render(); } }, x)));
    return h('div', { class: 'dw-split' }, side, h('div', { class: 'dw-main dw-pad' }, h('div', { class: 'dw-sh c' }, this.svc), this.svcPanel(this.svc)));
  }
  svcOn(port) { return (this.d.cfg.services || []).map(Number).includes(port); }
  svcSet(port, on) { const c = this.d.cfg; c.services = (c.services || []).map(Number).filter((x) => x !== port); if (on) c.services.push(port); this.ch(); }
  onOff(port, label = 'Service') { return row(label, radio(`sv-${this.d.id}-${port}`, [['on', 'On'], ['off', 'Off']], this.svcOn(port) ? 'on' : 'off', (v) => { this.svcSet(port, v === 'on'); this.render(); })); }
  svcPanel(name) {
    const d = this.d, c = d.cfg;
    if (name === 'HTTP') {
      c.httpFiles = c.httpFiles || defaultFiles();
      return h('div', { class: 'dw-form' }, h('div', { class: 'dw-2' }, h('fieldset', { class: 'dw-fs' }, h('legend', null, 'HTTP'), this.onOff(80, 'HTTP')), h('fieldset', { class: 'dw-fs' }, h('legend', null, 'HTTPS'), this.onOff(443, 'HTTPS'))),
        h('div', { class: 'dw-sh l' }, 'File Manager'),
        h('div', { class: 'dw-list' }, h('div', { class: 'dw-lh g3' }, h('span', null, 'File Name'), h('span', null, 'Edit'), h('span', null, 'Delete')),
          c.httpFiles.map((f, i) => h('div', { class: 'dw-li g3' }, h('span', null, f.name), h('button', { class: 'btn sm ghost', onclick: () => this.editFile(f) }, '(edit)'), h('button', { class: 'btn sm ghost', onclick: () => { c.httpFiles.splice(i, 1); this.ch({}); this.render(); } }, '(delete)')))),
        h('div', { class: 'dw-act r' }, h('button', { class: 'btn sm', onclick: () => { const n = h('input', { class: 'in', value: 'nuevo.html' }); modal('New File', n, [{ label: 'Cancelar' }, { label: 'Crear', primary: true, onclick: () => { if (!n.value.trim()) return false; c.httpFiles.push({ name: n.value.trim(), content: '' }); this.ch({}); this.render(); } }]); } }, 'New File')));
    }
    if (name === 'DHCP') {
      c.dhcp = c.dhcp || { on: false, pools: [] };
      const me = this.app.sim().hostIp(d);
      if (!c.dhcp.pools.length) c.dhcp.pools.push({ name: 'serverPool', gateway: '0.0.0.0', dns: '0.0.0.0', start: me ? me.netIp : '0.0.0.0', mask: me ? maskFromPrefix(me.prefix) : '255.255.255.0', max: 512, tftp: '0.0.0.0', wlc: '0.0.0.0' });
      let sel = c.dhcp.pools[0];
      const f = {};
      const fields = [['name', 'Pool Name'], ['gateway', 'Default Gateway'], ['dns', 'DNS Server'], ['start', 'Start IP Address'], ['mask', 'Subnet Mask'], ['max', 'Maximum Number of Users'], ['tftp', 'TFTP Server'], ['wlc', 'WLC Address']];
      const fill = (p) => { for (const [k] of fields) f[k].value = p[k] ?? ''; };
      const form = fields.map(([k, l]) => { f[k] = h('input', { class: 'in' }); return row(l, f[k]); });
      const read = () => { const p = {}; for (const [k] of fields) p[k] = f[k].value.trim(); p.max = Number(p.max) || 0; return p; };
      const ok = (p) => { for (const k of ['gateway', 'dns', 'start', 'mask', 'tftp', 'wlc']) if (p[k] && !isIp(p[k])) { toast(`${k}: IP inválida`, 'err'); return false; } return !!p.name; };
      const table = h('div', { class: 'dw-list' }, h('div', { class: 'dw-lh g6' }, ['Pool Name', 'Default Gateway', 'DNS Server', 'Start IP Address', 'Subnet Mask', 'Max User'].map((x) => h('span', null, x))),
        c.dhcp.pools.map((p) => { const r = h('div', { class: 'dw-li g6', onclick: () => { sel = p; fill(p); table.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); r.classList.add('on'); } }, [p.name, p.gateway, p.dns, p.start, p.mask, String(p.max)].map((x) => h('span', null, x))); return r; }));
      setTimeout(() => fill(sel), 0);
      return h('div', { class: 'dw-form' },
        h('div', { class: 'dw-2' }, row('Interface', ro('FastEthernet0')), row('Service', radio(`dh-${d.id}`, [['on', 'On'], ['off', 'Off']], c.dhcp.on ? 'on' : 'off', (v) => { c.dhcp.on = v === 'on'; this.svcSet(67, c.dhcp.on); this.render(); }))),
        form,
        h('div', { class: 'dw-act' }, h('button', { class: 'btn sm', onclick: () => { const p = read(); if (!ok(p)) return; if (c.dhcp.pools.some((x) => x.name === p.name)) return toast('Ya existe un pool con ese nombre: usá Save', 'err'); c.dhcp.pools.push(p); this.ch(); this.render(); } }, 'Add'),
          h('button', { class: 'btn sm', onclick: () => { const p = read(); if (!ok(p)) return; Object.assign(sel, p); this.ch(); this.render(); } }, 'Save'),
          h('button', { class: 'btn sm', onclick: () => { if (sel.name === 'serverPool') return toast('serverPool no se puede borrar (como en Packet Tracer)', 'err'); c.dhcp.pools = c.dhcp.pools.filter((x) => x !== sel); this.ch(); this.render(); } }, 'Remove')),
        table,
        h('p', { class: 'muted dw-note' }, 'Como en Packet Tracer: el pool de la red del servidor reparte a su LAN; los demás pools atienden a otras redes a través de un ip helper-address apuntando a este servidor.'));
    }
    if (name === 'DNS') {
      c.dnsRecords = c.dnsRecords || [];
      const nm = h('input', { class: 'in' }), ad = h('input', { class: 'in' });
      let sel = null;
      return h('div', { class: 'dw-form' },
        row('DNS Service', radio(`dn-${d.id}`, [['on', 'On'], ['off', 'Off']], c.dnsOn ? 'on' : 'off', (v) => { c.dnsOn = v === 'on'; this.svcSet(53, c.dnsOn); this.render(); })),
        h('div', { class: 'dw-sh l' }, 'Resource Records'), row('Name', nm), row('Type', ro('A Record')), row('Address', ad),
        h('div', { class: 'dw-act' }, h('button', { class: 'btn sm', onclick: () => { if (!nm.value || !isIp(ad.value)) return toast('Name y Address (IP) obligatorios', 'err'); c.dnsRecords.push({ name: nm.value.trim(), type: 'A', address: ad.value.trim() }); this.ch(); this.render(); } }, 'Add'),
          h('button', { class: 'btn sm', onclick: () => { if (!sel) return; sel.name = nm.value.trim(); sel.address = ad.value.trim(); this.ch(); this.render(); } }, 'Save'),
          h('button', { class: 'btn sm', onclick: () => { if (!sel) return; c.dnsRecords = c.dnsRecords.filter((x) => x !== sel); this.ch(); this.render(); } }, 'Remove')),
        h('div', { class: 'dw-list' }, h('div', { class: 'dw-lh g4' }, ['No.', 'Name', 'Type', 'Detail'].map((x) => h('span', null, x))),
          c.dnsRecords.map((r, i) => { const el = h('div', { class: 'dw-li g4', onclick: () => { sel = r; nm.value = r.name; ad.value = r.address; el.parentNode.querySelectorAll('.on').forEach((x) => x.classList.remove('on')); el.classList.add('on'); } }, [String(i), r.name, 'A Record', r.address].map((x) => h('span', null, x))); return el; })),
        h('p', { class: 'muted dw-note' }, 'Las PCs que tengan a este servidor como DNS resuelven estos nombres (ping, nslookup y Web Browser).'));
    }
    if (name === 'FTP') {
      c.ftpUsers = c.ftpUsers || [{ user: 'cisco', pass: 'cisco', perm: 'RWDNL' }];
      return h('div', { class: 'dw-form' }, this.onOff(21), h('div', { class: 'dw-sh l' }, 'User Setup'),
        h('div', { class: 'dw-list' }, h('div', { class: 'dw-lh g3' }, ['Username', 'Password', 'Permission'].map((x) => h('span', null, x))), c.ftpUsers.map((u) => h('div', { class: 'dw-li g3' }, [u.user, u.pass, u.perm].map((x) => h('span', null, x))))),
        h('p', { class: 'muted dw-note' }, 'RuteáLab simula que el puerto 21 responde; no transfiere archivos.'));
    }
    if (name === 'EMAIL') return h('div', { class: 'dw-form' }, this.onOff(25, 'SMTP Service'), this.onOff(110, 'POP3 Service'), row('Domain Name', inp(c.mailDomain, (v) => { c.mailDomain = v; this.ch({}); })));
    if (name === 'TFTP') return h('div', { class: 'dw-form' }, this.onOff(69), h('div', { class: 'dw-list' }, h('div', { class: 'dw-lh' }, 'File'), ['c1900-universalk9-mz.SPA.155-3.M4a.bin', 'c2900-universalk9-mz.SPA.155-3.M4a.bin', 'c2960-lanbasek9-mz.150-2.SE4.bin', 'asa923-k8.bin'].map((x) => h('div', { class: 'dw-li' }, x))));
    if (name === 'SYSLOG') return h('div', { class: 'dw-form' }, this.onOff(514), h('div', { class: 'dw-list' }, h('div', { class: 'dw-lh g3' }, ['Time', 'HostName', 'Message'].map((x) => h('span', null, x)))));
    if (name === 'NTP') return h('div', { class: 'dw-form' }, this.onOff(123), row('Hora', ro(new Date().toLocaleString('es-AR'))));
    if (name === 'AAA') return h('div', { class: 'dw-form' }, this.onOff(1645), row('Radius Port', ro('1645')), h('p', { class: 'muted dw-note' }, 'RuteáLab simula que el puerto responde; no autentica usuarios.'));
    return h('div', { class: 'dw-form' }, h('p', { class: 'muted' }, `${name}: está en Packet Tracer pero RuteáLab no lo simula.`));
  }
  editFile(f) {
    const ta = h('textarea', { class: 'in', style: { minHeight: '260px', fontFamily: 'var(--mono)' } }, f.content);
    modal(`Editar ${f.name}`, ta, [{ label: 'Cancelar' }, { label: 'Guardar', primary: true, onclick: () => { f.content = ta.value; this.ch({}); } }]);
  }

  // ======================= Attributes =======================
  attributes() {
    const d = this.d, m = byId.get(d.model) || {};
    const a = ATTR[d.type] || ATTR.pc;
    const os = d.type === 'router' ? (d.vendor === 'cisco' ? (d.role === 'firewall' ? 'ASA 9.8' : '15.1') : 'RouterOS 7') : d.type === 'switch' ? (d.cfg.unmanaged ? '—' : d.vendor === 'cisco' ? '15.0' : 'firmware del fabricante') : isHost(d) ? (d.type === 'server' ? 'Server' : 'Windows / genérico') : '—';
    const tbl = (head, rows) => h('div', { class: 'dw-list' }, h('div', { class: 'dw-lh g2' }, head.map((x) => h('span', null, x))), rows.map(([k, v], i) => h('div', { class: 'dw-li g2' }, h('span', null, `${i + 1}  ${k}`), h('span', null, String(v)))));
    return h('div', { class: 'dw-col dw-pad' }, h('div', { class: 'dw-sh l' }, 'Attributes:'), tbl(['Name', 'Attribute'], a),
      h('div', { class: 'dw-sh l' }, 'Properties:'), tbl(['Property', 'Value'], [['MODEL', modelLabel(d)], ['VERSION', os], ['VENDOR', d.vendor], ['PORTS', d.ports.length], ['ROLE', d.role || m.role || d.type]]),
      h('p', { class: 'muted dw-note' }, 'Los atributos son valores de referencia, como los de Packet Tracer (costo, consumo, MTBF).'));
  }
}

// ---------- helpers de formulario ----------
function row(label, el) { return h('div', { class: 'dw-r' }, typeof label === 'string' ? h('label', null, label) : label, el); }
function inp(val, on, ph) { return h('input', { class: 'in', value: val ?? '', placeholder: ph || '', onchange: (e) => on(e.target.value.trim()) }); }
function ro(v) { return h('input', { class: 'in', value: v ?? '', readonly: true }); }
function radio(name, opts, val, on) { return h('div', { class: 'dw-radios' }, opts.map(([v, t]) => h('label', null, h('input', { type: 'radio', name, checked: v === val, onchange: () => on(v) }), t))); }
function showText(title, text) { const ta = h('textarea', { class: 'in', readonly: true, style: { minHeight: '320px', fontFamily: 'var(--mono)' } }); ta.value = text; modal(title, ta, [{ label: 'Cerrar' }]); }
function linkLocal(mac) { const b = mac.replace(/\./g, '').match(/../g).map((x) => parseInt(x, 16)); b[0] ^= 2; const g = [b[0] << 8 | b[1], b[2] << 8 | 0xff, 0xfe << 8 | b[3], b[4] << 8 | b[5]]; return `FE80::${g.map((x) => x.toString(16).toUpperCase()).join(':')}`; }
function defaultFiles() {
  return [
    { name: 'index.html', content: '<html><center><font size="+2" color="blue">RuteáLab</font></center><hr>Welcome to RuteáLab. Opening doors to new opportunities. Mind Wide Open.<p>Quick Links:<br><a href="helloworld.html">A small page</a><br><a href="copyrights.html">Copyrights</a><br><a href="image.html">Image page</a></html>' },
    { name: 'helloworld.html', content: '<html><center><font size="+2" color="blue">Hello World</font></center><hr>Página de prueba del servidor.</html>' },
    { name: 'copyrights.html', content: '<html><center><font size="+2">Copyrights</font></center><hr>Contenido de ejemplo de RuteáLab.</html>' },
    { name: 'image.html', content: '<html><center><font size="+2">Image</font></center><hr>(sin imagen en la simulación)</html>' },
  ];
}
const ATTR = {
  router: [['MTBF', 400000], ['cost', 850], ['power source', 0], ['rack units', 2], ['wattage', 50]],
  switch: [['MTBF', 300000], ['cost', 500], ['power source', 0], ['rack units', 1], ['wattage', 30]],
  ap: [['MTBF', 200000], ['cost', 150], ['power source', 0], ['wattage', 12]],
  pc: [['MTBF', 100000], ['cost', 600], ['power source', 0], ['wattage', 250]],
  server: [['MTBF', 200000], ['cost', 2500], ['power source', 0], ['rack units', 2], ['wattage', 450]],
  isp: [['MTBF', 500000], ['cost', 0], ['power source', 0]],
};

// ---------- módulos (pestaña Physical) ----------
function modulesFor(d) {
  if (d.type === 'router' && d.vendor === 'cisco' && d.role !== 'firewall') {
    const base = /^Se/.test(d.ports.map((p) => p.name).join(' ')) ? [] : [];
    const isr = /^cs-(1941|2901|2911|1841|2811)/.test(d.model);
    return [
      ...base,
      { name: 'HWIC-2T', desc: 'Módulo serial de 2 puertos (Serial0/0/0 y Serial0/0/1) para enlaces WAN punto a punto (HDLC o PPP). Necesita clock rate del lado DCE.', install: isr, ports: ['Se0/0/0', 'Se0/0/1'] },
      { name: 'HWIC-1GE-SFP', desc: 'Un puerto Gigabit Ethernet con ranura SFP (cobre u óptico).' },
      { name: 'HWIC-4ESW', desc: 'Switch de 4 puertos Fast Ethernet integrado al router.' },
      { name: 'HWIC-8A', desc: '8 puertos asíncronos (servidor de consolas).' },
      { name: 'WIC-Cover', desc: 'Tapa para una ranura vacía.' },
    ];
  }
  if (isHost(d)) return [{ name: 'WMP300N', desc: 'Placa inalámbrica 2.4 GHz (Wi-Fi) para conectarse a un access point.' }, { name: 'PT-HOST-NM-1CFE', desc: 'Placa Fast Ethernet de cobre (la que viene instalada).' }, { name: 'PT-HOST-NM-1CGE', desc: 'Placa Gigabit Ethernet de cobre.' }, { name: 'PT-HOST-NM-1FGE', desc: 'Placa Gigabit Ethernet de fibra.' }];
  return [];
}
function descOf(d) { const m = byId.get(d.model); return m ? `${m.label}${m.sub ? ' — ' + m.sub : ''}` : modelLabel(d); }

// ---------- dibujo del frente del equipo ----------
function drawDevice(d, sim, onPower, zoom) {
  const ports = d.ports.map((p) => p.name);
  const host = isHost(d);
  const perRow = host ? 2 : ports.length > 16 ? Math.ceil(ports.length / 2) : ports.length;
  const rows = Math.ceil(ports.length / Math.max(1, perRow));
  const pw = 38, ph = 34;
  const W = Math.max(host ? 260 : 340, 150 + perRow * (pw + 6)), H = host ? 300 : 70 + rows * (ph + 20);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: W * zoom, height: H * zoom, class: 'dw-svg' });
  const bodyCls = `dw-chassis ${d.type}${d.off ? ' off' : ''}`;
  if (host) {
    svg.append(s('rect', { x: 20, y: 10, width: W - 40, height: H - 20, rx: 10, class: bodyCls }),
      s('rect', { x: 40, y: 30, width: W - 80, height: 30, rx: 4, class: 'dw-bay' }), s('rect', { x: 40, y: 70, width: W - 80, height: 18, rx: 3, class: 'dw-bay' }));
  } else svg.append(s('rect', { x: 6, y: 10, width: W - 12, height: H - 20, rx: 8, class: bodyCls }));
  svg.append(s('text', { x: host ? 40 : 22, y: host ? H - 32 : 30, class: 'dw-brand' }, (d.vendor === 'cisco' ? 'CISCO' : d.vendor === 'tplink' ? 'TP-LINK' : d.vendor === 'mikrotik' ? 'MikroTik' : '') + '  ' + (byId.get(d.model)?.label || '').replace(/^(Cisco|TP-Link|MikroTik)\s*/i, '')));
  // botón de encendido
  const px = host ? W / 2 : 40, py = host ? 120 : H - 32;
  svg.append(s('g', { class: 'dw-power', onclick: onPower, style: 'cursor:pointer' }, s('circle', { cx: px, cy: py, r: 13, class: 'dw-pbtn' }), s('path', { d: `M${px} ${py - 7} v6 M${px - 5} ${py - 4} a7 7 0 1 0 10 0`, class: 'dw-picon' }), s('circle', { cx: px + 22, cy: py, r: 3.5, class: 'dw-led' + (d.off ? '' : ' on') }), s('title', null, d.off ? 'Encender' : 'Apagar')));
  ports.forEach((p, i) => {
    const r = Math.floor(i / perRow), c = i % perRow;
    const x = host ? 60 + c * (pw + 30) : 90 + c * (pw + 6), y = host ? 170 + r * 60 : 44 + r * (ph + 20);
    const up = !d.off && sim.portUp(d, p), blk = up && sim.stpPortBlocked?.(d, p);
    const wifi = /^wlan|Wireless/i.test(p) || (host && d.role === 'mobile');
    svg.append(s('g', null, s('title', null, `${p}: ${up ? (blk ? 'bloqueado por STP' : 'enlace arriba') : 'sin enlace'}`),
      wifi ? s('path', { d: `M${x + 4} ${y + 22} q${pw / 2 - 4} -22 ${pw - 8} 0 M${x + 10} ${y + 26} q${pw / 2 - 10} -12 ${pw - 20} 0`, class: 'dw-wifi' }) : s('rect', { x, y: y + 6, width: pw, height: ph - 10, rx: 3, class: /^Se/.test(p) ? 'dw-port ser' : /sfp/i.test(p) ? 'dw-port sfp' : 'dw-port' }),
      s('circle', { cx: x + pw - 5, cy: y + 2, r: 3.2, class: `dw-pled${up ? (blk ? ' blk' : ' on') : ''}` }),
      s('text', { x: x + pw / 2, y: y + ph + 8, class: 'dw-plabel' }, host && p === 'eth0' ? longPort(d, p) : p)));
  });
  return svg;
}
