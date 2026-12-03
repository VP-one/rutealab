// Escena de red animada: equipos isométricos, cámara que sigue al paquete, encapsulado capa por capa,
// notas en cada salto, pulsos y tráfico de fondo.
import { s, h, clear } from '../ui/dom.js';
import { deviceIcon, iconHeight } from '../ui/icons.js';

// Topologías por lección: "a-b-c; c-d". Los ids que no son actores son infraestructura.
export const SCENES = {
  http: 'c-sw-gw-inet-s', https: 'c-sw-gw-inet-s', websocket: 'c-sw-gw-inet-s', webrtc: 'a-sw-gw-inet-gw2-b; inet-sig; inet-stun',
  sip: 'a-sw-pbx; sw-b', rtsp: 'nvr-sw-cam; sw-cam2', rtmp: 'obs-sw-gw-inet-srv', smtp: 'c-sw-gw-inet-s', pop3: 'c-sw-gw-inet-s', imap: 'c-sw-gw-inet-s',
  ftp: 'c-sw-gw-inet-s', smb: 'c-sw-s; sw-pc2', ssh: 'c-sw-s', modbus: 'm-sw-gw-sw2-plc',
  tcp: 'c-sw-gw-inet-s', udp: 'c-s; c-gw-inet-d', tls: 'c-sw-gw-inet-s', quic: 'c-sw-gw-inet-s',
  ipv4: 'pc-sw-r-isp-inet-s', nat: 'pc-sw-r-inet-s; inet-ext; sw-int', ipv6: 'pc-sw-r-inet-s', icmp: 'pc-sw-r1-r2-inet-d',
  dhcp: 'pc-sw-srv; sw-pc2', ntp: 'lan1-c-inet-s', igmp: 'src-sw-tv; sw-r; sw-pc2', bgp: 'srv1-a-b-inet',
  dns: 'pc-sw-res-inet-root; inet-tld; inet-auth', doh: 'pc-sw-r-inet-doh', dnssec: 'pc-sw-res-inet-auth; inet-tld',
  ethernet: 'a-sw-b; sw-c', arp: 'pc-sw-gw; sw-pc2', vlan: 'a-sw-r; sw-b', pppoe: 'pc1-r-m-bras-inet',
  wifi: 'sta-ap-gw-inet', wpa3: 'sta-ap-gw', radius: 'pc-sw-rad', portal: 'pc-ap-gw-net',
  proxy: 'c-sw-p-gw-inet-s', socks5: 'c-sw-p-gw-inet-s', wireguard: 'pc1-a-inet-b-srv1', ipsec: 'pc1-a-inet-b-srv1',
};
const INFRA = {
  sw: ['switch', 'Switch'], sw2: ['switch', 'Switch'], gw: ['router', 'Router'], gw2: ['router', 'Router remoto'], isp: ['router', 'Router del ISP'],
  inet: ['internet', 'Internet'], ap: ['ap', 'Access point'], modem: ['ont', 'Módem'], fw: ['firewall', 'Firewall'],
  pc1: ['pc', 'PC'], pc2: ['pc', 'PC'], lan1: ['pc', 'LAN'], srv1: ['server', 'Servidor'], cam2: ['camera', 'Cámara 2'],
};
function roleOf(a) {
  const L = a.label.toLowerCase();
  if (a.kind === 'cloud') return /internet/.test(L) ? 'internet' : 'isp';
  if (a.kind === 'router') return /firewall/.test(L) ? 'firewall' : 'router';
  if (a.kind === 'switch') return /servidor/.test(L) ? 'switch' : 'switch';
  if (a.kind === 'ap') return 'ap';
  if (a.kind === 'camera') return 'camera';
  if (a.kind === 'phone') return 'phone';
  if (a.kind === 'server') {
    if (/smtp|pop3|imap|correo/.test(L)) return 'mail';
    if (/web|http|ingesta|:443|:80/.test(L)) return 'web';
    if (/archivos/.test(L)) return 'files';
    if (/central|pbx/.test(L)) return 'pbx';
    if (/radius/.test(L)) return 'dc';
    if (/plc|esclavo/.test(L)) return 'plc';
    if (/video|fuente/.test(L)) return 'nvr';
    return 'server';
  }
  if (/iptv|decodificador/.test(L)) return 'tv';
  if (/celular/.test(L)) return 'mobile';
  if (/scada|obs|nvr|vlc|cliente ftp|putty/.test(L)) return 'pc';
  return 'laptop';
}
const routerish = (r) => ['router', 'firewall', 'isp'].includes(r);

export function buildScene(lesson) {
  const spec = SCENES[lesson.id] || lesson.actors.map((a) => a.id).join('-');
  const actors = new Map(lesson.actors.map((a) => [a.id, a]));
  const nodes = new Map(); const edges = [];
  const add = (id) => {
    if (nodes.has(id)) return;
    const a = actors.get(id);
    if (a) nodes.set(id, { id, label: a.label, role: roleOf(a), actor: true });
    else { const [role, label] = INFRA[id] || INFRA[id.replace(/\d+$/, '')] || ['router', id]; nodes.set(id, { id, label, role, actor: false }); }
  };
  for (const chain of spec.split(';').map((x) => x.trim()).filter(Boolean)) {
    const ids = chain.split('-').map((x) => x.trim());
    ids.forEach(add);
    for (let i = 0; i < ids.length - 1; i++) if (!edges.some(([a, b]) => (a === ids[i] && b === ids[i + 1]) || (b === ids[i] && a === ids[i + 1]))) edges.push([ids[i], ids[i + 1]]);
  }
  for (const a of lesson.actors) if (!nodes.has(a.id)) { add(a.id); edges.push([a.id, [...nodes.keys()][0]]); }
  // capas por BFS
  const adj = new Map([...nodes.keys()].map((k) => [k, []]));
  for (const [a, b] of edges) { adj.get(a).push(b); adj.get(b).push(a); }
  const root = [...nodes.keys()][0];
  const depth = new Map([[root, 0]]); const q = [root];
  while (q.length) { const n = q.shift(); for (const m of adj.get(n)) if (!depth.has(m)) { depth.set(m, depth.get(n) + 1); q.push(m); } }
  const cols = new Map();
  for (const [id] of nodes) { const d = depth.get(id) ?? 0; if (!cols.has(d)) cols.set(d, []); cols.get(d).push(id); }
  const maxD = Math.max(...cols.keys());
  const dx = maxD > 4 ? 165 : 200;
  for (const [d, ids] of cols) ids.forEach((id, i) => {
    const row = i - (ids.length - 1) / 2;
    const n = nodes.get(id);
    n.x = d * dx + row * 46;
    n.y = -d * 34 + row * 118;
  });
  return { nodes, edges, adj };
}
export function shortestPath(sc, a, b) {
  const prev = new Map([[a, null]]); const q = [a];
  while (q.length) { const n = q.shift(); if (n === b) break; for (const m of sc.adj.get(n) || []) if (!prev.has(m)) { prev.set(m, n); q.push(m); } }
  if (!prev.has(b)) return [a, b];
  const out = []; for (let c = b; c != null; c = prev.get(c)) out.unshift(c);
  return out;
}

export class SceneView {
  constructor(host) {
    this.host = host;
    this.svg = s('svg', { class: 'world', preserveAspectRatio: 'xMidYMid meet' });
    this.floorG = s('g'); this.lanesG = s('g'); this.nodesG = s('g'); this.fxG = s('g'); this.pktG = s('g');
    this.svg.append(this.floorG, this.lanesG, this.nodesG, this.fxG, this.pktG);
    host.append(this.svg);
    this.vb = { x: -100, y: -200, w: 1000, h: 400 };
    this.token = 0; this.speed = 1; this.userZoom = 1;
    this.ambient = setInterval(() => this.ambientTick(), 1100);
    this.zoomLbl = h('span', { class: 'zl' }, '100%');
    host.append(h('div', { class: 'scene-zoom' },
      h('button', { title: 'Alejar (también Ctrl + rueda del mouse)', onclick: () => this.zoomBy(1 / 1.25) }, '−'), this.zoomLbl,
      h('button', { title: 'Acercar (también Ctrl + rueda del mouse; arrastrá para moverte)', onclick: () => this.zoomBy(1.25) }, '+'),
      h('button', { title: 'Ver toda la red (restablecer zoom)', onclick: () => { this.userZoom = 1; this.updZoom(); this._manual = false; this._target = { raw: this.fullRaw, z: false }; this.setView(this.full); } }, '⤢')));
    // Si cambia el tamaño (panel o menú que se abren), solo se reencuadra la cámara: la escena no se rearma.
    this._ro = new ResizeObserver(() => this.onResize()); this._ro.observe(host);
    this.svg.addEventListener('wheel', (e) => { e.preventDefault(); const r = this.svg.getBoundingClientRect(); this.zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height); }, { passive: false });
    let drag = null;
    this.svg.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, vx: this.vb.x, vy: this.vb.y }; this.svg.setPointerCapture(e.pointerId); this.svg.classList.add('grab'); });
    this.svg.addEventListener('pointermove', (e) => { if (!drag) return; const r = this.svg.getBoundingClientRect(); const k = Math.max(this.vb.w / r.width, this.vb.h / r.height); this.vb.x = drag.vx - (e.clientX - drag.x) * k; this.vb.y = drag.vy - (e.clientY - drag.y) * k; this._manual = true; this.applyVb(); });
    this.svg.addEventListener('pointerup', () => { drag = null; this.svg.classList.remove('grab'); });
  }
  applyVb() { cancelAnimationFrame(this._cam); this.svg.setAttribute('viewBox', `${this.vb.x} ${this.vb.y} ${this.vb.w} ${this.vb.h}`); }
  updZoom() { this.zoomLbl.textContent = `${Math.round(this.userZoom * 100)}%`; }
  // Zoom manual alrededor de un punto (fx, fy = fracción del ancho/alto; por defecto el centro)
  zoomBy(f, fx = 0.5, fy = 0.5) {
    const nz = Math.max(0.4, Math.min(5, this.userZoom * f));
    f = nz / this.userZoom; this.userZoom = nz; this.updZoom(); this._manual = true;
    const v = this.vb, cx = v.x + v.w * fx, cy = v.y + v.h * fy;
    const w = v.w / f, hh = v.h / f;
    this.vb = { x: cx - w * fx, y: cy - hh * fy, w, h: hh };
    this.applyVb();
  }
  destroy() { clearInterval(this.ambient); this._ro?.disconnect(); this.token++; }
  // Estira las posiciones para que la red use todo el ancho y el alto disponibles.
  stretch(ns) {
    if (ns.length < 2) return;
    const r = this.host.getBoundingClientRect();
    const ar = (r.width || 900) / Math.max(120, (r.height || 400) - (this.topInset || 0)), PX = 220, PY = 180;
    const xs = ns.map((n) => n.x), ys = ns.map((n) => n.y);
    const x0 = Math.min(...xs), w0 = Math.max(...xs) - x0, y0 = Math.min(...ys), h0 = Math.max(...ys) - y0;
    const cx = x0 + w0 / 2, cy = y0 + h0 / 2;
    if ((w0 + PX) / (h0 + PY) > ar && h0 > 1) { const k = Math.min(3, Math.max(1, (((w0 + PX) / ar) - PY) / h0)); ns.forEach((n) => { n.y = cy + (n.y - cy) * k; }); }
    else if (w0 > 1) { const k = Math.min(2.2, Math.max(1, (((h0 + PY) * ar) - PX) / w0)); ns.forEach((n) => { n.x = cx + (n.x - cx) * k; }); }
  }
  setLesson(lesson) {
    this.token++;
    this.lesson = lesson;
    this.sc = buildScene(lesson);
    clear(this.floorG); clear(this.lanesG); clear(this.nodesG); clear(this.fxG); clear(this.pktG);
    const ns = [...this.sc.nodes.values()];
    this.stretch(ns);
    const minX = Math.min(...ns.map((n) => n.x)) - 110, maxX = Math.max(...ns.map((n) => n.x)) + 110;
    const minY = Math.min(...ns.map((n) => n.y)) - 110, maxY = Math.max(...ns.map((n) => n.y)) + 70;
    this.fullRaw = [minX, minY, maxX, maxY];
    this._target = { raw: this.fullRaw, z: false }; this._manual = false;
    this.laneEls = new Map();
    for (const [a, b] of this.sc.edges) {
      const A = this.sc.nodes.get(a), B = this.sc.nodes.get(b);
      const el = s('line', { class: 'lane', x1: A.x, y1: A.y - 6, x2: B.x, y2: B.y - 6 });
      this.laneEls.set(`${a}|${b}`, el); this.laneEls.set(`${b}|${a}`, el);
      this.lanesG.append(el);
    }
    this.nodeEls = new Map();
    ns.sort((p, q) => p.y - q.y).forEach((n, i) => {
      const hgt = iconHeight(n.role);
      const g = s('g', { class: `snode ${n.actor ? 'actor' : 'infra'}`, transform: `translate(${n.x},${n.y})` },
        s('g', { class: 'sinner pop', style: `animation-delay:${i * 70}ms` },
          deviceIcon(n.role, n.role === 'internet' ? 1 : 1.25),
          ...wrap(n.label, 20).slice(0, 2).map((ln, j) => s('text', { class: 'nlabel', y: 24 + j * 13 }, ln))));
      n.top = -hgt * 1.25 - 6;
      this.nodeEls.set(n.id, g);
      this.nodesG.append(g);
    });
    this.setView(this.full, false);
  }
  get full() { return this.fitBox(...this.fullRaw); }
  onResize() {
    const r = this.host.getBoundingClientRect();
    if (!this.sc || !this.vb || !r.width || !r.height) return;
    cancelAnimationFrame(this._cam);
    if (this._manual || !this._target) {
      const k = this.vb.w / (this._lastW || r.width), cx = this.vb.x + this.vb.w / 2, cy = this.vb.y + this.vb.h / 2;
      const w = r.width * k, hh = r.height * k;
      this.vb = { x: cx - w / 2, y: cy - hh / 2, w, h: hh };
    } else {
      const b = this.fitBox(...this._target.raw), z = this._target.z ? this.userZoom : 1, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      this.vb = { x: cx - b.w / z / 2, y: cy - b.h / z / 2, w: b.w / z, h: b.h / z };
    }
    this._lastW = r.width;
    this.svg.setAttribute('viewBox', `${this.vb.x} ${this.vb.y} ${this.vb.w} ${this.vb.h}`);
  }
  // Encaja la caja en la vista dejando libre arriba el alto del paso a paso (topInset, en píxeles)
  fitBox(x0, y0, x1, y1) {
    const r = this.host.getBoundingClientRect();
    const H = r.height || 400, inset = Math.min(this.topInset || 0, H * 0.45), effH = Math.max(120, H - inset);
    const ar = (r.width || 900) / effH;
    let w = x1 - x0, h = y1 - y0;
    if (w / h < ar) { const nw = h * ar; x0 -= (nw - w) / 2; w = nw; } else { const nh = w / ar; y0 -= (nh - h) / 2; h = nh; }
    const k = h / effH;
    return { x: x0, y: y0 - inset * k, w, h: h + inset * k };
  }
  setView(v, animate = true) {
    const from = { ...this.vb }; const to = v;
    if (!animate) { this.vb = { ...to }; this.svg.setAttribute('viewBox', `${to.x} ${to.y} ${to.w} ${to.h}`); return; }
    const t0 = performance.now(), dur = 700 / Math.max(0.6, this.speed);
    cancelAnimationFrame(this._cam);
    const f = (now) => { const k = Math.min(1, (now - t0) / dur); const e = 1 - Math.pow(1 - k, 3); for (const key of ['x', 'y', 'w', 'h']) this.vb[key] = from[key] + (to[key] - from[key]) * e; this.svg.setAttribute('viewBox', `${this.vb.x} ${this.vb.y} ${this.vb.w} ${this.vb.h}`); if (k < 1) this._cam = requestAnimationFrame(f); };
    this._cam = requestAnimationFrame(f);
  }
  focus(ids) {
    const ns = ids.map((id) => this.sc.nodes.get(id)).filter(Boolean);
    let x0 = Math.min(...ns.map((n) => n.x)) - 120, x1 = Math.max(...ns.map((n) => n.x)) + 120;
    let y0 = Math.min(...ns.map((n) => n.y)) - 120, y1 = Math.max(...ns.map((n) => n.y)) + 90;
    const minW = Math.min(this.full.w, 620);
    if (x1 - x0 < minW) { const c = (x0 + x1) / 2; x0 = c - minW / 2; x1 = c + minW / 2; }
    this._target = { raw: [x0, y0, x1, y1], z: true }; this._manual = false;
    const b = this.fitBox(x0, y0, x1, y1);
    const z = this.userZoom, cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    this.setView({ x: cx - b.w / z / 2, y: cy - b.h / z / 2, w: b.w / z, h: b.h / z });
  }
  showOverview() { this.token++; this.clearMarks(); clear(this.pktG); this._target = { raw: this.fullRaw, z: false }; this._manual = false; this.setView(this.full); }
  clearMarks() {
    for (const el of this.nodeEls.values()) el.classList.remove('act', 'off');
    this.lanesG.querySelectorAll('.hot').forEach((x) => x.classList.remove('hot'));
    this.fxG.querySelectorAll('.halo').forEach((x) => x.remove());
  }

  // Reproduce un paso: encapsula, viaja salto a salto y desencapsula.
  async playStep(step, pkt, { animate = true } = {}) {
    const tok = ++this.token;
    const sc = this.sc;
    const path = shortestPath(sc, step.f, step.t);
    this.clearMarks(); clear(this.pktG);
    for (const [id, el] of this.nodeEls) { if (!path.includes(id)) el.classList.add('off'); }
    [step.f, step.t].forEach((id) => this.nodeEls.get(id)?.classList.add('act'));
    for (let i = 0; i < path.length - 1; i++) this.laneEls.get(`${path[i]}|${path[i + 1]}`)?.classList.add('hot');
    this.focus(path);
    const chips = chipCard(pkt);
    const P = s('g', { class: 'pkt' });
    const trail = s('g');
    P.append(s('rect', { class: 'pkt-env', x: -9, y: -6, width: 18, height: 12, rx: 3 }), s('path', { d: 'M-9,-6 L0,1 L9,-6', fill: 'none', stroke: 'var(--acc2)', 'stroke-width': 1.2 }), s('circle', { class: 'pkt-core', cx: 0, cy: 0, r: 3 }));
    this.pktG.append(trail, P, chips.g);
    const src = sc.nodes.get(path[0]);
    const place = (x, y) => { P.setAttribute('transform', `translate(${x},${y})`); chips.g.setAttribute('transform', `translate(${x},${y - 30})`); };
    place(src.x, src.y + src.top + 10);
    if (!animate) { const dst = sc.nodes.get(path[path.length - 1]); place(dst.x, dst.y + dst.top + 10); chips.showAll(); return; }
    const sp = () => this.speed;
    const wait = (ms) => new Promise((r) => setTimeout(r, ms / sp()));
    this.ring(src, false);
    // encapsulado
    await chips.build(wait, () => tok === this.token);
    if (tok !== this.token) return;
    await wait(220);
    const pts = [];
    const broadcast = /ff:ff:ff:ff:ff:ff/.test(pkt.layers[0]?.fields?.[0]?.d || '');
    for (let i = 0; i < path.length - 1; i++) {
      const A = sc.nodes.get(path[i]), B = sc.nodes.get(path[i + 1]);
      const ay = A.y - 14, by = B.y - 14;
      const dist = Math.hypot(B.x - A.x, by - ay);
      const dur = Math.max(320, Math.min(900, dist * 2.4)) / sp();
      await new Promise((res) => {
        const t0 = performance.now();
        const f = (now) => {
          if (tok !== this.token) return res();
          const k = Math.min(1, (now - t0) / dur); const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
          const x = A.x + (B.x - A.x) * e, y = ay + (by - ay) * e - Math.sin(Math.PI * k) * 18;
          place(x, y);
          pts.push([x, y]); if (pts.length > 14) pts.shift();
          clear(trail); pts.forEach(([tx, ty], j) => trail.append(s('circle', { class: 'trail', cx: tx, cy: ty, r: 1 + j * 0.25, opacity: (j / pts.length) * 0.5 })));
          if (k < 1) requestAnimationFrame(f); else res();
        };
        requestAnimationFrame(f);
      });
      if (tok !== this.token) return;
      if (i < path.length - 2) {
        this.ring(B, false);
        const note = this.hopNote(B, pkt, broadcast);
        if (note) this.note(B, note);
        if (routerish(B.role) && chips.eth) chips.flash(chips.eth);
        if (B.role === 'switch' && broadcast) this.flood(B, path[i], path[i + 2]);
        await wait(note ? 520 : 200);
      }
    }
    clear(trail);
    const dst = sc.nodes.get(path[path.length - 1]);
    this.ring(dst, true);
    await chips.peel(wait, () => tok === this.token);
  }
  hopNote(n, pkt, broadcast) {
    const has = (name) => pkt.layers.some((l) => l.short === name || l.name.startsWith(name));
    if (n.role === 'switch') return broadcast ? 'broadcast: copia por todos los puertos' : has('Eth·VLAN') || pkt.layers.some((l) => /802\.1Q/.test(l.name)) ? 'mira la VLAN y la MAC' : 'reenvía según la MAC destino';
    if (n.role === 'internet') return 'cruza internet (varios routers)';
    if (n.role === 'ap') return '802.11 ↔ Ethernet';
    if (n.role === 'ont') return 'módem en bridge: pasa tal cual';
    if (routerish(n.role)) return has('IPv4') || has('IPv6') ? 'TTL −1 · trama Ethernet nueva' : 'reenvía';
    if (/proxy/i.test(n.label)) return 'el proxy reenvía';
    return null;
  }
  ring(n, rx) {
    const el = this.nodeEls.get(n.id)?.querySelector('.iso');
    el?.animate([{ filter: 'drop-shadow(0 0 0 transparent)' }, { filter: `drop-shadow(0 0 10px ${rx ? '#ffffff' : 'var(--acc)'})` }, { filter: 'drop-shadow(0 0 0 transparent)' }], { duration: 900 });
  }
  note(n, text) {
    const w = text.length * 5.8 + 16;
    const g = s('g', { class: 'note', transform: `translate(${n.x},${n.y + n.top - 30})` }, s('rect', { x: -w / 2, y: -11, width: w, height: 20, rx: 6 }), s('text', { y: 3 }, text));
    g.animate([{ opacity: 0, transform: `translate(${n.x}px,${n.y + n.top - 18}px)` }, { opacity: 1, transform: `translate(${n.x}px,${n.y + n.top - 30}px)` }], { duration: 250, fill: 'forwards' });
    this.fxG.append(g);
    setTimeout(() => { g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' }); setTimeout(() => g.remove(), 420); }, 1500 / this.speed);
  }
  flood(sw, from, to) {
    for (const m of this.sc.adj.get(sw.id)) {
      if (m === from || m === to) continue;
      const B = this.sc.nodes.get(m);
      this.spark(sw.x, sw.y - 14, B.x, B.y - 14, 'pkt-core', 600);
    }
  }
  spark(x1, y1, x2, y2, cls, dur) {
    const c = s('circle', { class: cls, r: 3.5, cx: x1, cy: y1 });
    this.fxG.append(c);
    const t0 = performance.now(); dur = dur / this.speed;
    const f = (now) => { const k = Math.min(1, (now - t0) / dur); c.setAttribute('cx', x1 + (x2 - x1) * k); c.setAttribute('cy', y1 + (y2 - y1) * k); c.setAttribute('opacity', String(1 - k * 0.7)); if (k < 1) requestAnimationFrame(f); else c.remove(); };
    requestAnimationFrame(f);
  }
  ambientTick() {
    if (!this.sc || !this.svg.isConnected || document.hidden) return;
    const e = this.sc.edges[Math.floor(Math.random() * this.sc.edges.length)];
    if (!e) return;
    const [a, b] = Math.random() < 0.5 ? e : [e[1], e[0]];
    const A = this.sc.nodes.get(a), B = this.sc.nodes.get(b);
    const c = s('circle', { class: 'ambient', r: 2.2, cx: A.x, cy: A.y - 6 });
    this.fxG.append(c);
    const t0 = performance.now(), dur = 1400;
    const f = (now) => { const k = Math.min(1, (now - t0) / dur); c.setAttribute('cx', A.x + (B.x - A.x) * k); c.setAttribute('cy', A.y - 6 + (B.y - A.y) * k); c.setAttribute('opacity', String(Math.sin(Math.PI * k) * 0.7)); if (k < 1) requestAnimationFrame(f); else c.remove(); };
    requestAnimationFrame(f);
  }
}

// Tarjeta de capas sobre el paquete (Ethernet | IPv4 | TCP | HTTP…)
function chipCard(pkt) {
  const g = s('g', { class: 'chips' });
  const ls = pkt.layers.map((l) => ({ name: l.short.length > 12 ? l.short.slice(0, 11) + '…' : l.short, color: l.color }));
  const widths = ls.map((l) => Math.max(30, l.name.length * 5.6 + 12));
  const total = widths.reduce((a, b) => a + b, 0);
  let x = -total / 2;
  const els = ls.map((l, i) => {
    const c = s('g', { class: 'chip', opacity: 0, transform: `translate(${x},0)` }, s('rect', { width: widths[i] - 2, height: 15, rx: 3, fill: `var(--${l.color})` }), s('text', { x: (widths[i] - 2) / 2, y: 10.5 }, l.name));
    x += widths[i];
    g.append(c);
    return c;
  });
  const isEth = (i) => /Ethernet|Eth·|802\.11/.test(pkt.layers[i].name);
  return {
    g, eth: els.find((_, i) => isEth(i)),
    showAll() { els.forEach((c) => c.setAttribute('opacity', 1)); },
    async build(wait, alive) { for (let i = els.length - 1; i >= 0; i--) { if (!alive()) return; els[i].animate([{ opacity: 0, transform: `translate(${pos(els[i])}px,-12px)` }, { opacity: 1, transform: `translate(${pos(els[i])}px,0px)` }], { duration: 220, fill: 'forwards' }); els[i].setAttribute('opacity', 1); await wait(130); } },
    async peel(wait, alive) { for (let i = 0; i < els.length; i++) { if (!alive()) return; els[i].animate([{ opacity: 1 }, { opacity: 0, transform: `translate(${pos(els[i])}px,12px)` }], { duration: 220, fill: 'forwards' }); await wait(110); } },
    flash(c) { c.animate([{ filter: 'brightness(1)' }, { filter: 'brightness(2.2)' }, { filter: 'brightness(1)' }], { duration: 500 }); },
  };
}
function pos(el) { return Number((el.getAttribute('transform') || '').match(/translate\(([-\d.]+)/)?.[1] || 0); }
function wrap(t, n) { const w = t.split(' '); const out = []; let cur = ''; for (const x of w) { if ((cur + ' ' + x).trim().length > n && cur) { out.push(cur); cur = x; } else cur = (cur + ' ' + x).trim(); } if (cur) out.push(cur); return out; }
