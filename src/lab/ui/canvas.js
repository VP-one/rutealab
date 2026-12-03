// Lienzo SVG de la topología: arrastrar, conectar, pan/zoom y animación de paquetes.
import { cableById, isEdgePort } from '../engine/cables.js';
import { h, s, clear } from '../../ui/dom.js';
import { parseCidr } from '../engine/ip.js';
import { deviceIcon } from '../../ui/icons.js';
import { roleOf } from '../catalog.js';
const LY = 16; // los cables salen del centro visual del equipo, no de su base

export function icon(type) {
  const g = s('g');
  if (type === 'router') { g.append(s('circle', { class: 'ico', r: 21 }), s('path', { class: 'ico-l', d: 'M-11,-4 L-4,-4 M-7,-8 L-3,-4 L-7,0 M11,4 L4,4 M7,0 L3,4 L7,8 M-4,7 L-11,7 M4,-7 L11,-7' })); }
  else if (type === 'switch') { g.append(s('rect', { class: 'ico', x: -26, y: -14, width: 52, height: 28, rx: 6 }), s('path', { class: 'ico-l', d: 'M-16,-4 L16,-4 M12,-8 L16,-4 L12,0 M16,5 L-16,5 M-12,1 L-16,5 L-12,9' })); }
  else if (type === 'ap') { g.append(s('rect', { class: 'ico', x: -20, y: -6, width: 40, height: 18, rx: 6 }), s('path', { class: 'ico-l', d: 'M-12,-12 Q0,-22 12,-12 M-7,-8 Q0,-14 7,-8' }), s('circle', { class: 'ico-f', cx: 0, cy: 3, r: 2.5 })); }
  else if (type === 'pc') { g.append(s('rect', { class: 'ico', x: -19, y: -16, width: 38, height: 26, rx: 4 }), s('path', { class: 'ico-l', d: 'M-8,16 L8,16 M0,10 L0,16' })); }
  else if (type === 'server') { g.append(s('rect', { class: 'ico', x: -15, y: -21, width: 30, height: 42, rx: 4 }), s('path', { class: 'ico-l', d: 'M-9,-12 L9,-12 M-9,-3 L9,-3 M-9,6 L9,6' }), s('circle', { class: 'ico-f', cx: 8, cy: 14, r: 2 })); }
  else { g.append(s('path', { class: 'ico', d: 'M-20,10 Q-30,10 -28,0 Q-27,-9 -17,-8 Q-14,-20 0,-19 Q12,-19 15,-9 Q28,-10 28,1 Q28,10 18,10 Z' })); }
  return g;
}

export class Canvas {
  constructor(wrap, app) {
    this.app = app; this.wrap = wrap;
    this.view = app.topo.view || { x: 0, y: 0, k: 1 };
    this.svg = s('svg', { tabindex: 0 });
    this.world = s('g');
    this.zonesG = s('g'); this.linksG = s('g'); this.devsG = s('g'); this.notesG = s('g'); this.fxG = s('g');
    this.world.append(this.zonesG, this.linksG, this.devsG, this.notesG, this.fxG);
    this.svg.append(this.world);
    this.hint = h('div', { class: 'canvas-hint' });
    this.tools = h('div', { class: 'canvas-tools' },
      h('button', { class: 'icon-btn', title: 'Acercar', onclick: () => this.zoomBy(1.2) }, '+'),
      h('button', { class: 'icon-btn', title: 'Alejar', onclick: () => this.zoomBy(1 / 1.2) }, '−'),
      h('button', { class: 'icon-btn', title: 'Encuadrar todo', onclick: () => this.fit() }, '⤢'));
    wrap.append(this.svg, this.tools, this.hint);
    this.connectFrom = null;
    this.bind();
  }
  setHint(t) { this.hint.textContent = t || ''; }
  applyView() { this.world.setAttribute('transform', `translate(${this.view.x},${this.view.y}) scale(${this.view.k})`); this.app.topo.view = this.view; }
  toWorld(e) { const r = this.svg.getBoundingClientRect(); return { x: (e.clientX - r.left - this.view.x) / this.view.k, y: (e.clientY - r.top - this.view.y) / this.view.k }; }
  zoomBy(f, cx, cy) {
    const r = this.svg.getBoundingClientRect();
    cx = cx ?? r.width / 2; cy = cy ?? r.height / 2;
    const k2 = Math.max(0.3, Math.min(2.5, this.view.k * f));
    this.view.x = cx - ((cx - this.view.x) * k2) / this.view.k; this.view.y = cy - ((cy - this.view.y) * k2) / this.view.k; this.view.k = k2;
    this.applyView();
  }
  fit() {
    const ds = this.app.topo.devices;
    const r = this.svg.getBoundingClientRect();
    if (!ds.length || !r.width) { this.view = { x: 0, y: 0, k: 1 }; this.applyView(); return; }
    const pts = [...ds.map((d) => [d.x, d.y])];
    const inet = this.inetPos(); if (inet) pts.push([inet.x, inet.y]);
    const minX = Math.min(...pts.map((p) => p[0])) - 70, maxX = Math.max(...pts.map((p) => p[0])) + 70;
    const minY = Math.min(...pts.map((p) => p[1])) - 60, maxY = Math.max(...pts.map((p) => p[1])) + 80;
    const k = Math.max(0.35, Math.min(1.4, Math.min(r.width / (maxX - minX), r.height / (maxY - minY))));
    this.view = { k, x: (r.width - (maxX - minX) * k) / 2 - minX * k, y: (r.height - (maxY - minY) * k) / 2 - minY * k };
    this.applyView();
  }
  inetPos() {
    const isps = this.app.topo.devices.filter((d) => d.type === 'isp');
    if (!isps.length) return null;
    return { x: isps.reduce((a, d) => a + d.x, 0) / isps.length, y: Math.min(...isps.map((d) => d.y)) - 100 };
  }
  pos(id) { if (id === 'internet') return this.inetPos(); const d = this.app.topo.devices.find((x) => x.id === id); return d ? { x: d.x, y: d.y - LY } : null; }

  // Luz de cada punta: verde (reenvía), roja (caída) y naranja unos segundos al levantar un puerto de switch,
  // como en Packet Tracer mientras STP pasa por "listening/learning" antes de reenviar.
  lamp(l, end, D, up, blk = false) {
    this.lampState = this.lampState || new Map();
    const k = `${l.id}|${end}`, prev = this.lampState.get(k);
    const stp = D && (D.type === 'switch' || D.type === 'ap') && !D.unmanaged && !isEdgePort(D, l[end].port);
    if (!prev) { this.lampState.set(k, { up, since: this._lampReady && up && stp ? Date.now() : 0 }); }
    else if (prev.up !== up) { prev.up = up; prev.since = up && stp ? Date.now() : 0; }
    const st = this.lampState.get(k);
    const learning = st.up && st.since && Date.now() - st.since < 3500;
    if (learning && !this._lampTimer) this._lampTimer = setTimeout(() => { this._lampTimer = null; this.render(); }, 3600 - (Date.now() - st.since));
    return !up ? 'off' : learning ? 'learn' : blk ? 'blk' : 'on';
  }
  render() {
    setTimeout(() => { this._lampReady = true; }, 0);
    const app = this.app, t = app.topo, sim = app.sim();
    clear(this.linksG); clear(this.devsG); clear(this.zonesG); clear(this.notesG);
    this.applyView();
    // zonas (debajo de todo) y notas (arriba)
    for (const z of t.zones || []) {
      this.zonesG.append(s('g', { class: `zone z-${z.color || 'red'}`, 'data-zone': z.id },
        s('rect', { class: 'zb', x: z.x, y: z.y, width: z.w, height: z.h, rx: 14 }),
        s('rect', { class: 'zh', x: z.x, y: z.y, width: Math.min(z.w, Math.max(90, z.label.length * 7.4 + 24)), height: 24, rx: 8 }),
        s('text', { x: z.x + 12, y: z.y + 16 }, z.label),
        s('path', { class: 'zr', 'data-zres': z.id, d: `M${z.x + z.w - 16},${z.y + z.h - 4} L${z.x + z.w - 4},${z.y + z.h - 16} M${z.x + z.w - 10},${z.y + z.h - 4} L${z.x + z.w - 4},${z.y + z.h - 10}` }),
        s('rect', { class: 'zrh', 'data-zres': z.id, x: z.x + z.w - 20, y: z.y + z.h - 20, width: 20, height: 20, fill: 'transparent' })));
    }
    for (const n of t.notes || []) {
      const lines = String(n.text).split('\n').flatMap((ln) => ln.match(/.{1,34}(\s|$)|\S+/g) || ['']).slice(0, 8);
      const w = Math.max(80, Math.min(260, Math.max(...lines.map((l) => l.length)) * 6.6 + 20)), hh = lines.length * 15 + 14;
      this.notesG.append(s('g', { class: 'note', 'data-note': n.id, transform: `translate(${n.x},${n.y})` },
        s('rect', { x: 0, y: 0, width: w, height: hh, rx: 6 }), ...lines.map((l, i) => s('text', { x: 10, y: 19 + i * 15 }, l.trim()))));
    }
    const inet = this.inetPos();
    if (inet) {
      for (const d of t.devices.filter((x) => x.type === 'isp')) this.linksG.append(s('g', { class: 'link' + (d.cfg.status === 'ok' ? '' : ' down') }, s('line', { class: 'ln', x1: inet.x, y1: inet.y, x2: d.x, y2: d.y - LY, style: 'stroke-dasharray:2 6' }), s('line', { class: 'flow', x1: inet.x, y1: inet.y, x2: d.x, y2: d.y - LY })));
      this.devsG.append(s('g', { class: 'dev inet', transform: `translate(${inet.x},${inet.y + 10})` }, deviceIcon('internet'), s('text', { y: 22 }, 'Internet')));
    }
    for (const l of t.links) {
      const A = t.devices.find((d) => d.id === l.a.dev), B = t.devices.find((d) => d.id === l.b.dev);
      if (!A || !B) continue;
      const down = !l.up || !sim.portUp(A, l.a.port) || !sim.portUp(B, l.b.port);
      const trunk = this.isTrunk(A, l.a.port) || this.isTrunk(B, l.b.port);
      const wifi = (A.type === 'ap' && /^wlan/.test(l.a.port)) || (B.type === 'ap' && /^wlan/.test(l.b.port));
      const why = sim.cableIssue?.(l);
      const cls = 'link' + (down ? ' down' : '') + (trunk ? ' trunk' : '') + (wifi ? ' wifi' : '') + (l.medium ? ` m-${l.medium}` : '') + (app.selLink === l.id ? ' sel' : '');
      const lx = (f) => A.x + (B.x - A.x) * f, ly = (f) => A.y - LY + (B.y - A.y) * f;
      const dist = Math.hypot(B.x - A.x, B.y - A.y) || 1;
      const fa = Math.min(0.42, 52 / dist), fb = 1 - fa;
      const nx = -(B.y - A.y) / dist * 9, ny = (B.x - A.x) / dist * 9;
      const g = s('g', { class: cls, 'data-link': l.id },
        s('title', null, `${cableById(l.medium)?.label || 'Cable'} · ${A.name} ${l.a.port} ↔ ${B.name} ${l.b.port}${why ? `\nNo levanta: ${why}` : ''}${l.medium?.startsWith('serial') ? `\nDCE: ${l.medium === 'serial-dce' ? A.name : B.name}` : ''}`),
        s('line', { class: 'hit', x1: A.x, y1: A.y - LY, x2: B.x, y2: B.y - LY }),
        s('line', { class: 'ln', x1: A.x, y1: A.y - LY, x2: B.x, y2: B.y - LY }),
        s('line', { class: 'flow', x1: A.x, y1: A.y - LY, x2: B.x, y2: B.y - LY, style: `animation-delay:-${(l.id.length * 0.37) % 1.6}s` }),
        s('circle', { class: 'lamp ' + this.lamp(l, 'a', A, l.up && sim.portUp(A, l.a.port), sim.stpPortBlocked(A, l.a.port)), cx: lx(Math.min(0.3, 30 / dist)), cy: ly(Math.min(0.3, 30 / dist)), r: 4.2 }),
        s('circle', { class: 'lamp ' + this.lamp(l, 'b', B, l.up && sim.portUp(B, l.b.port), sim.stpPortBlocked(B, l.b.port)), cx: lx(1 - Math.min(0.3, 30 / dist)), cy: ly(1 - Math.min(0.3, 30 / dist)), r: 4.2 }),
        s('text', { x: lx(fa) + nx, y: ly(fa) + ny + 3, 'text-anchor': 'middle' }, this.portLabel(A, l.a.port)),
        s('text', { x: lx(fb) + nx, y: ly(fb) + ny + 3, 'text-anchor': 'middle' }, this.portLabel(B, l.b.port)));
      this.linksG.append(g);
    }
    // cables de consola / USB (gestión): punteados, no llevan tráfico
    for (const c of t.consoles || []) {
      const A = t.devices.find((d) => d.id === c.a.dev), B = t.devices.find((d) => d.id === c.b.dev);
      if (!A || !B) continue;
      const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2 - LY;
      this.linksG.append(s('g', { class: `link console m-${c.medium}`, 'data-console': c.id },
        s('title', null, `${cableById(c.medium).label} · ${A.name} ${c.a.port} ↔ ${B.name} ${c.b.port}`),
        s('line', { class: 'hit', x1: A.x, y1: A.y - LY, x2: B.x, y2: B.y - LY }),
        s('line', { class: 'ln', x1: A.x, y1: A.y - LY, x2: B.x, y2: B.y - LY }),
        s('text', { x: mx, y: my - 6, 'text-anchor': 'middle' }, c.medium === 'usb' ? 'USB' : 'consola')));
    }
    for (const d of t.devices) {
      const cls = { router: 'r', switch: 'sw', ap: 'ap', pc: 'pc', server: 'srv', isp: 'isp' }[d.type];
      const extra = d.type === 'isp' && d.cfg.status !== 'ok' ? ` isp-${d.cfg.status}` : '';
      const g = s('g', { class: `dev ${cls}${d.off ? ' off' : ''}${app.sel === d.id ? ' sel' : ''}${this.connectFrom === d.id ? ' from' : ''}${extra}`, transform: `translate(${d.x},${d.y})`, 'data-dev': d.id },
        s('rect', { x: -36, y: -70, width: 72, height: 82, fill: 'transparent' }),
        deviceIcon(roleOf(d), 1.35), s('text', { y: 28 }, d.name), s('text', { class: 'ip', y: 41 }, this.subLabel(d, sim)));
      this.devsG.append(g);
    }
    const n = t.devices.length;
    this.setHint(this.connectFrom ? 'Cable: tocá el segundo equipo (Esc cancela)' : n ? 'Arrastrá para mover · doble clic: ventana del equipo · clic derecho: opciones · rueda: zoom · C: cable · Supr: borrar' : 'Agregá equipos con la barra de arriba, o cargá una plantilla.');
  }
  isTrunk(d, port) {
    if (d.type === 'switch' || d.type === 'ap') return d.cfg.ports[port]?.mode === 'trunk';
    if (d.type === 'router') { const c = d.cfg; if (c.vlans.some((v) => v.iface === port)) return true; const bp = c.bridgePorts.find((b) => b.iface === port); return !!bp && c.bridgeVlans.some((v) => v.bridge === bp.bridge && v.tagged.includes(port)); }
    return false;
  }
  portLabel(d, p) { if (d.type === 'pc' || d.type === 'server' || d.type === 'isp') return ''; if (d.type === 'ap' && /^wlan/.test(p)) return d.cfg.ports[p]?.ssid || p; return p; }
  subLabel(d, sim) {
    if (d.type === 'pc' || d.type === 'server') { const hip = sim.hostIp(d); return hip ? hip.address : d.cfg.mode === 'dhcp' ? 'sin DHCP' : 'sin IP'; }
    if (d.type === 'isp') return { ok: d.cfg.mode.toUpperCase(), noinet: 'sin internet', down: 'caído' }[d.cfg.status];
    if (d.type === 'switch' || d.type === 'ap') { const c = d.cfg.svis.map((x) => parseCidr(x.address)).find(Boolean); return c ? `${c.ip}` : `${d.cfg.vlans.length} VLANs`; }
    if (d.type === 'router') { const a = sim.routerAddrs(d); const wan = a.find((x) => x.kind !== 'static'); return wan ? `WAN ${wan.ip}` : a.length ? `${a.length} IPs` : d.vendor === 'cisco' ? 'IOS' : 'RouterOS'; }
    return '';
  }

  bind() {
    const svg = this.svg;
    let drag = null, pan = null, moved = false;
    svg.addEventListener('pointerdown', (e) => {
      if (e.button === 2) return;
      this.app.closeMenu();
      const dg = e.target.closest('[data-dev]');
      const lk = e.target.closest('[data-link]');
      const nt = e.target.closest('[data-note]'), zr = e.target.closest('[data-zres]'), zn = e.target.closest('.zh, .zone > text') ? e.target.closest('[data-zone]') : null;
      moved = false;
      if (nt || zr || zn) {
        const t = this.app.topo, w = this.toWorld(e);
        const obj = nt ? t.notes.find((x) => x.id === nt.dataset.note) : t.zones.find((x) => x.id === (zr ? zr.dataset.zres : zn.dataset.zone));
        if (obj) { drag = { obj, resize: !!zr, dx: w.x - obj.x, dy: w.y - obj.y, w0: obj.w, h0: obj.h, x0: w.x, y0: w.y }; svg.setPointerCapture(e.pointerId); }
        return;
      }
      if (dg) {
        const d = this.app.topo.devices.find((x) => x.id === dg.dataset.dev);
        const w = this.toWorld(e);
        drag = { d, dx: w.x - d.x, dy: w.y - d.y, g: dg };
        svg.setPointerCapture(e.pointerId);
      } else if (lk) { this.app.selectLink(lk.dataset.link); }
      else { pan = { x: e.clientX, y: e.clientY, vx: this.view.x, vy: this.view.y }; svg.setPointerCapture(e.pointerId); }
    });
    svg.addEventListener('pointermove', (e) => {
      if (drag && drag.obj) {
        const w = this.toWorld(e), o = drag.obj;
        if (drag.resize) { o.w = Math.max(120, Math.round((drag.w0 + w.x - drag.x0) / 10) * 10); o.h = Math.max(80, Math.round((drag.h0 + w.y - drag.y0) / 10) * 10); }
        else { o.x = Math.round((w.x - drag.dx) / 10) * 10; o.y = Math.round((w.y - drag.dy) / 10) * 10; }
        moved = true; this.render(); return;
      }
      if (drag) {
        const w = this.toWorld(e);
        const nx = Math.round((w.x - drag.dx) / 10) * 10, ny = Math.round((w.y - drag.dy) / 10) * 10;
        if (Math.abs(nx - drag.d.x) + Math.abs(ny - drag.d.y) > 0) { moved = true; drag.d.x = nx; drag.d.y = ny; this.render(); }
      } else if (pan) { const dx = e.clientX - pan.x, dy = e.clientY - pan.y; if (Math.abs(dx) + Math.abs(dy) > 3) moved = true; this.view.x = pan.vx + dx; this.view.y = pan.vy + dy; this.applyView(); }
    });
    svg.addEventListener('pointerup', () => {
      if (drag && drag.obj) { if (moved) this.app.changed({ layout: true }); drag = null; return; }
      if (drag) {
        if (!moved) {
          // doble clic detectado acá: el primer clic re-dibuja el lienzo y el evento dblclick del navegador pierde el equipo
          const now = Date.now(), dd = drag.d;
          if (this._lastClick && this._lastClick.id === dd.id && now - this._lastClick.t < 450) { this._lastClick = null; this.app.openWindow(dd); }
          else { this._lastClick = { id: dd.id, t: now }; this.app.clickDevice(dd); }
        }
        else this.app.changed({ layout: true });
      } else if (pan && !moved) { if (this.connectFrom) { this.connectFrom = null; this.render(); } else this.app.select(null); }
      drag = null; pan = null;
    });
    svg.addEventListener('dblclick', (e) => {
      const nt = e.target.closest('[data-note]'), zn = e.target.closest('[data-zone]'), t = this.app.topo;
      if (nt) return this.app.editNote(t.notes.find((x) => x.id === nt.dataset.note));
      if (zn && !e.target.closest('[data-dev]')) return this.app.editZone(t.zones.find((x) => x.id === zn.dataset.zone));
    });
    svg.addEventListener('wheel', (e) => { e.preventDefault(); const r = svg.getBoundingClientRect(); this.zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
    svg.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const dg = e.target.closest('[data-dev]'), lk = e.target.closest('[data-link]');
      const nt = e.target.closest('[data-note]'), zn = e.target.closest('[data-zone]'), t = this.app.topo;
      if (nt) { const n = t.notes.find((x) => x.id === nt.dataset.note); this.app.menu(e.clientX, e.clientY, [{ label: 'Editar nota', on: () => this.app.editNote(n) }, { label: 'Borrar nota', on: () => { t.notes = t.notes.filter((x) => x !== n); this.app.changed({ layout: true }); } }]); return; }
      if (zn && !dg) { const z = t.zones.find((x) => x.id === zn.dataset.zone); this.app.menu(e.clientX, e.clientY, [{ label: 'Editar zona', on: () => this.app.editZone(z) }, { label: 'Borrar zona', on: () => { t.zones = t.zones.filter((x) => x !== z); this.app.changed({ layout: true }); } }]); return; }
      if (dg) this.app.deviceMenu(this.app.topo.devices.find((x) => x.id === dg.dataset.dev), e.clientX, e.clientY);
      else if (lk) this.app.linkMenu(lk.dataset.link, e.clientX, e.clientY);
      else if (e.target.closest('[data-console]')) this.app.consoleMenu(e.target.closest('[data-console]').dataset.console, e.clientX, e.clientY);
    });
  }

  // ---------- animación ----------
  animate(run) {
    clear(this.fxG);
    const t = this.app.topo;
    const segs = [];
    for (const hp of run.hops || []) {
      if (hp.internet || !hp.links.length) {
        if (hp.from && hp.to && hp.from !== hp.to) {
          if (hp.from !== 'internet' && hp.to !== 'internet' && this.pos(hp.from) && this.pos(hp.to) && t.devices.find((d) => d.id === hp.from)?.type === 'isp' && t.devices.find((d) => d.id === hp.to)?.type === 'isp') { segs.push({ a: hp.from, b: 'internet', dir: hp.dir }); segs.push({ a: 'internet', b: hp.to, dir: hp.dir }); }
          else segs.push({ a: hp.from, b: hp.to, dir: hp.dir });
        }
        continue;
      }
      let cur = hp.from;
      for (const lid of hp.links) {
        const l = t.links.find((x) => x.id === lid);
        if (!l) continue;
        const next = l.a.dev === cur ? l.b.dev : l.a.dev;
        segs.push({ a: cur, b: next, dir: hp.dir, link: lid });
        cur = next;
      }
    }
    const failAt = !run.ok && run.status !== 'closed' ? (segs.length ? segs[segs.length - 1].b : (run.srcDev || null)) : null;
    const step = (i) => {
      if (i >= segs.length) {
        if (failAt && this.pos(failAt)) { const p = this.pos(failAt); const x = s('g', { transform: `translate(${p.x + 24},${p.y - 24})` }, s('line', { class: 'xmark', x1: -8, y1: -8, x2: 8, y2: 8 }), s('line', { class: 'xmark', x1: 8, y1: -8, x2: -8, y2: 8 })); this.fxG.append(x); setTimeout(() => x.remove(), 3500); }
        return;
      }
      const sg = segs[i]; const A = this.pos(sg.a), B = this.pos(sg.b);
      if (!A || !B) return step(i + 1);
      const dot = s('circle', { class: `pdot ${sg.dir === 'rep' ? 'rep' : 'req'}`, r: 6, cx: A.x, cy: A.y });
      const tr = [1, 2, 3].map((j) => s('circle', { class: `pdot ptrail ${sg.dir === 'rep' ? 'rep' : 'req'}`, r: 5 - j, cx: A.x, cy: A.y }));
      this.fxG.append(...tr, dot);
      const lg = sg.link && this.linksG.querySelector(`[data-link="${sg.link}"]`); lg?.classList.add('flash');
      const dur = Math.max(160, Math.min(420, Math.hypot(B.x - A.x, B.y - A.y) * 1.4));
      const t0 = performance.now();
      const f = (now) => { const k = Math.min(1, (now - t0) / dur); dot.setAttribute('cx', A.x + (B.x - A.x) * k); dot.setAttribute('cy', A.y + (B.y - A.y) * k); tr.forEach((c, j) => { const kk = Math.max(0, k - (j + 1) * 0.07); c.setAttribute('cx', A.x + (B.x - A.x) * kk); c.setAttribute('cy', A.y + (B.y - A.y) * kk); }); if (k < 1) requestAnimationFrame(f); else { dot.remove(); tr.forEach((c) => c.remove()); lg?.classList.remove('flash'); step(i + 1); } };
      requestAnimationFrame(f);
    };
    step(0);
  }
}
