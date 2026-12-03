import { logoParts } from './brand.js';
// Íconos isométricos de equipos (SVG), compartidos por el explorador y el laboratorio.
import { s } from './dom.js';

const C = 0.866, S = 0.5;
const P = (x, y, z) => [(x - y) * C, (x + y) * S - z];
const pts = (arr) => arr.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ');

// Caja isométrica centrada en el origen (base). Devuelve el grupo y helpers para decorar caras.
function box(w, d, h, { cls = '', z0 = 0, ox = 0, oy = 0 } = {}) {
  const x0 = -w / 2 + ox, y0 = -d / 2 + oy, x1 = x0 + w, y1 = y0 + d, z1 = z0 + h;
  const g = s('g', { class: 'ibox ' + cls });
  g.append(
    s('polygon', { class: 'f-l', points: pts([P(x0, y1, z0), P(x1, y1, z0), P(x1, y1, z1), P(x0, y1, z1)]) }),
    s('polygon', { class: 'f-r', points: pts([P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1), P(x1, y0, z1)]) }),
    s('polygon', { class: 'f-t', points: pts([P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)]) }),
  );
  // punto sobre la cara frontal izquierda (y = y1): u en [0,1] a lo largo de x, v en [0,1] en altura
  const fl = (u, v) => P(x0 + u * w, y1, z0 + v * h);
  const fr = (u, v) => P(x1, y1 - u * d, z0 + v * h);
  const top = (u, v) => P(x0 + u * w, y0 + v * d, z1);
  return { g, fl, fr, top, h: z1 };
}
const led = ([x, y], i = 0, cls = '') => s('circle', { class: 'led ' + cls, cx: x, cy: y, r: 1.6, style: `animation-delay:${(i * 0.37) % 2}s` });
const line = (a, b, cls = 'ln-d') => s('line', { class: cls, x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
const poly = (arr, cls) => s('polygon', { class: cls, points: pts(arr) });
function shadow(rx, ry = rx * 0.5) { return s('ellipse', { class: 'ishadow', cx: 0, cy: 2, rx, ry }); }

function cloud(scale = 1) {
  const outer = s('g', { transform: `scale(${scale})` });
  const g = s('g', { class: 'icloud' });
  outer.append(g);
  g.append(s('path', { class: 'cloud-b', d: 'M-26,6 Q-38,6 -36,-6 Q-34,-16 -22,-14 Q-18,-30 0,-29 Q16,-29 20,-15 Q36,-17 36,-3 Q36,7 24,7 Z' }));
  g.append(s('circle', { class: 'globe', cx: 0, cy: -9, r: 8 }), s('path', { class: 'globe-l', d: 'M-8,-9 L8,-9 M0,-17 Q-5,-9 0,-1 M0,-17 Q5,-9 0,-1' }));
  return outer;
}

const BUILD = {
  router(g) { const b = box(34, 22, 9); g.append(shadow(26), b.g, line(b.top(0.15, 0.2), [b.top(0.15, 0.2)[0], b.top(0.15, 0.2)[1] - 14], 'ant'), line(b.top(0.85, 0.2), [b.top(0.85, 0.2)[0], b.top(0.85, 0.2)[1] - 14], 'ant')); for (let i = 0; i < 4; i++) g.append(led(b.fl(0.2 + i * 0.18, 0.5), i)); },
  firewall(g) { const b = box(34, 22, 14, { cls: 'fw' }); g.append(shadow(26), b.g); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { const u = 0.08 + c * 0.3 + (r % 2) * 0.12, v = 0.18 + r * 0.28; g.append(line(b.fl(u, v), b.fl(Math.min(0.95, u + 0.22), v), 'brick')); } g.append(led(b.fr(0.3, 0.5), 1), led(b.fr(0.6, 0.5), 2)); },
  switch(g) { const b = box(50, 20, 6); g.append(shadow(32, 14), b.g); for (let i = 0; i < 8; i++) g.append(poly([b.fl(0.08 + i * 0.105, 0.25), b.fl(0.15 + i * 0.105, 0.25), b.fl(0.15 + i * 0.105, 0.75), b.fl(0.08 + i * 0.105, 0.75)], 'port'), led(b.fl(0.115 + i * 0.105, 0.88), i, 'sm')); },
  'switch-u'(g) { const b = box(40, 18, 5, { cls: 'dim' }); g.append(shadow(26, 12), b.g); for (let i = 0; i < 5; i++) g.append(poly([b.fl(0.1 + i * 0.17, 0.3), b.fl(0.2 + i * 0.17, 0.3), b.fl(0.2 + i * 0.17, 0.75), b.fl(0.1 + i * 0.17, 0.75)], 'port')); },
  ap(g) { const t = 'translate(0,-4)'; g.append(shadow(20, 9), s('ellipse', { class: 'f-t', cx: 0, cy: -4, rx: 18, ry: 9 }), s('ellipse', { class: 'f-l', cx: 0, cy: -2, rx: 18, ry: 9 }), s('ellipse', { class: 'f-t', cx: 0, cy: -5, rx: 18, ry: 9 }), s('circle', { class: 'led', cx: 0, cy: -5, r: 2 })); for (let i = 0; i < 3; i++) g.append(s('path', { class: 'wave', d: `M${-8 - i * 6},${-14 - i * 5} Q0,${-22 - i * 8} ${8 + i * 6},${-14 - i * 5}`, transform: t, style: `animation-delay:${i * 0.35}s` })); },
  pc(g) { const t = box(12, 22, 26, { ox: -14 }); const m = box(30, 4, 20, { z0: 6, ox: 8, oy: -4 }); g.append(shadow(26), t.g, line(P(8, -2, 0), P(8, -2, 6), 'ln-d'), m.g, poly([m.fl(0.08, 0.12), m.fl(0.92, 0.12), m.fl(0.92, 0.88), m.fl(0.08, 0.88)], 'screen'), led(t.fl(0.5, 0.85), 0)); },
  laptop(g) { const b = box(34, 22, 2.5); g.append(shadow(26), b.g); const a = P(-17, -11, 2.5), bb = P(17, -11, 2.5), c = P(17, -11, 24), d = P(-17, -11, 24); g.append(poly([a, bb, c, d], 'f-r'), poly([P(-15, -11, 4.5), P(15, -11, 4.5), P(15, -11, 22), P(-15, -11, 22)], 'screen')); for (let i = 0; i < 3; i++) g.append(line(b.top(0.12, 0.3 + i * 0.18), b.top(0.88, 0.3 + i * 0.18), 'keys')); },
  mobile(g) { const b = box(10, 3, 22, { cls: 'thin' }); g.append(shadow(10, 5), b.g, poly([b.fl(0.12, 0.1), b.fl(0.88, 0.1), b.fl(0.88, 0.9), b.fl(0.12, 0.9)], 'screen')); },
  tablet(g) { const b = box(20, 3, 26, { cls: 'thin' }); g.append(shadow(14, 6), b.g, poly([b.fl(0.08, 0.08), b.fl(0.92, 0.08), b.fl(0.92, 0.92), b.fl(0.08, 0.92)], 'screen')); },
  printer(g) { const b = box(30, 24, 14); g.append(shadow(24), b.g, poly([b.top(0.15, 0.1), b.top(0.85, 0.1), b.top(0.85, 0.5), b.top(0.15, 0.5)], 'paper'), line(b.fl(0.15, 0.55), b.fl(0.85, 0.55), 'ln-d'), led(b.fr(0.2, 0.7), 0)); },
  phone(g) { const b = box(20, 18, 8); g.append(shadow(16), b.g, poly([b.top(0.1, 0.1), b.top(0.35, 0.1), b.top(0.35, 0.9), b.top(0.1, 0.9)], 'handset'), poly([b.top(0.5, 0.15), b.top(0.9, 0.15), b.top(0.9, 0.45), b.top(0.5, 0.45)], 'screen'), led(b.fl(0.85, 0.6), 0)); },
  camera(g) { const b = box(12, 26, 10, { z0: 14 }); g.append(shadow(12, 6), line(P(0, 4, 0), P(0, 4, 14), 'ant'), b.g, s('circle', { class: 'lens', cx: b.fr(0.5, 0.5)[0] + 2, cy: b.fr(0.5, 0.5)[1], r: 3.4 }), led(b.fl(0.2, 0.7), 0, 'rec')); },
  tv(g) { const b = box(40, 3, 24, { z0: 6 }); g.append(shadow(22, 8), line(P(0, 0, 0), P(0, 0, 6), 'ant'), b.g, poly([b.fl(0.05, 0.08), b.fl(0.95, 0.08), b.fl(0.95, 0.92), b.fl(0.05, 0.92)], 'screen')); },
  plc(g) { g.append(shadow(24)); for (let i = 0; i < 4; i++) { const b = box(8, 20, 22, { ox: -12 + i * 8.5 }); g.append(b.g, led(b.fl(0.5, 0.82), i)); } },
  labeq(g) { const b = box(30, 24, 12); g.append(shadow(24), b.g, s('ellipse', { class: 'f-t', cx: b.top(0.5, 0.5)[0], cy: b.top(0.5, 0.5)[1] - 6, rx: 9, ry: 7 }), poly([b.fl(0.1, 0.3), b.fl(0.5, 0.3), b.fl(0.5, 0.75), b.fl(0.1, 0.75)], 'screen'), led(b.fr(0.3, 0.6), 1)); },
  clock(g) { const b = box(16, 6, 24); g.append(shadow(12, 6), b.g, poly([b.fl(0.1, 0.55), b.fl(0.9, 0.55), b.fl(0.9, 0.88), b.fl(0.1, 0.88)], 'screen'), s('circle', { class: 'lens', cx: b.fl(0.5, 0.3)[0], cy: b.fl(0.5, 0.3)[1], r: 3 })); },
  iot(g) { g.append(shadow(10, 5), s('ellipse', { class: 'f-l', cx: 0, cy: -2, rx: 10, ry: 5 }), s('ellipse', { class: 'f-t', cx: 0, cy: -5, rx: 10, ry: 5 }), s('circle', { class: 'led', cx: 0, cy: -5, r: 1.8 })); for (let i = 0; i < 2; i++) g.append(s('path', { class: 'wave', d: `M${-5 - i * 5},${-11 - i * 4} Q0,${-16 - i * 6} ${5 + i * 5},${-11 - i * 4}`, style: `animation-delay:${i * 0.4}s` })); },
  pos(g) { const b = box(22, 18, 6); const sc = box(18, 3, 14, { z0: 6, oy: -4 }); g.append(shadow(18), b.g, sc.g, poly([sc.fl(0.1, 0.12), sc.fl(0.9, 0.12), sc.fl(0.9, 0.88), sc.fl(0.1, 0.88)], 'screen')); },
  server(g) { const b = box(22, 26, 40); g.append(shadow(26), b.g); for (let i = 0; i < 4; i++) g.append(line(b.fl(0.1, 0.18 + i * 0.2), b.fl(0.9, 0.18 + i * 0.2), 'slot'), led(b.fr(0.2, 0.2 + i * 0.2), i)); },
  nas(g) { const b = box(24, 22, 22); g.append(shadow(22), b.g); for (let i = 0; i < 4; i++) g.append(poly([b.fl(0.08 + i * 0.22, 0.15), b.fl(0.26 + i * 0.22, 0.15), b.fl(0.26 + i * 0.22, 0.85), b.fl(0.08 + i * 0.22, 0.85)], 'port'), led(b.fl(0.17 + i * 0.22, 0.92), i, 'sm')); },
  nvr(g) { const b = box(36, 24, 8); g.append(shadow(26), b.g, led(b.fl(0.1, 0.5), 0, 'rec'), led(b.fl(0.2, 0.5), 1)); const c = s('g', { transform: `translate(${b.top(0.5, 0.5)[0]},${b.top(0.5, 0.5)[1] - 7})` }); c.append(s('rect', { class: 'glyph-b', x: -6, y: -4, width: 9, height: 7, rx: 1.5 }), s('path', { class: 'glyph', d: 'M3,-1 L7,-3 L7,3 L3,1' })); g.append(c); },
  pbx(g) { BUILD.server(g); g.append(glyph('M-4,-2 Q-4,-6 0,-6 Q4,-6 4,-2 M-6,-2 L-2,-2 L-2,1 L-6,1 Z M2,-2 L6,-2 L6,1 L2,1 Z')); },
  web(g) { BUILD.server(g); g.append(glyph('M-5,-2 A5,5 0 1,0 5,-2 A5,5 0 1,0 -5,-2 M-5,-2 L5,-2 M0,-7 Q-3,-2 0,3 M0,-7 Q3,-2 0,3')); },
  backup(g) { BUILD.server(g); g.append(glyph('M-5,-2 A5,5 0 1,1 0,3 M-5,-2 L-6,-6 M-5,-2 L-1,-3')); },
  dc(g) { BUILD.server(g); g.append(glyph('M-5,-2 A2.5,2.5 0 1,1 -5,-1.9 M-2.5,-2 L5,-2 L5,1 M2,-2 L2,0')); },
  mail(g) { BUILD.server(g); g.append(glyph('M-6,-6 L6,-6 L6,2 L-6,2 Z M-6,-6 L0,-1 L6,-6')); },
  files(g) { BUILD.server(g); g.append(glyph('M-6,-6 L-1,-6 L1,-4 L6,-4 L6,3 L-6,3 Z')); },
  isp(g) { g.append(shadow(30, 10), cloud(0.85)); },
  internet(g) { g.append(shadow(40, 12), cloud(1.2)); },
  ont(g) { const b = box(10, 22, 20); g.append(shadow(14, 7), b.g); for (let i = 0; i < 4; i++) g.append(led(b.fr(0.5, 0.25 + i * 0.17), i)); },
  modem(g) { BUILD.ont(g); },
  lte(g) { g.append(shadow(14, 6), s('path', { class: 'tower', d: 'M-9,0 L0,-34 L9,0 M-6,-12 L6,-12 M-4,-22 L4,-22 M-9,0 L4,-22 M9,0 L-4,-22' })); for (let i = 0; i < 3; i++) g.append(s('path', { class: 'wave', d: `M${-6 - i * 5},${-38 - i * 4} Q0,${-44 - i * 6} ${6 + i * 5},${-38 - i * 4}`, style: `animation-delay:${i * 0.35}s` })); },
  starlink(g) { g.append(shadow(18, 7), line(P(0, 0, 0), P(0, 0, 12), 'ant'), s('ellipse', { class: 'f-t', cx: 0, cy: -16, rx: 16, ry: 9, transform: 'rotate(-18 0 -16)' }), s('ellipse', { class: 'f-r', cx: 1, cy: -14, rx: 16, ry: 9, transform: 'rotate(-18 0 -16)' })); },
};
function glyph(d) { const g = s('g', { transform: 'translate(0,-50)' }); g.append(s('circle', { class: 'glyph-b', r: 9 }), s('path', { class: 'glyph', d })); return g; }

export const ROLES = Object.keys(BUILD);
// Devuelve un <g> con el equipo dibujado (base en 0,0; crece hacia arriba)
export function deviceIcon(role, scale = 1) {
  const g = s('g', { class: `iso iso-${role}` });
  (BUILD[role] || BUILD.pc)(g);
  return scale !== 1 ? s('g', { transform: `scale(${scale})` }, g) : g;
}
// Alto aproximado del ícono (para ubicar etiquetas)
export function iconHeight(role) { return { server: 54, pbx: 64, web: 64, backup: 64, dc: 64, mail: 64, files: 64, internet: 40, isp: 32, lte: 50, router: 26, firewall: 26, switch: 18, 'switch-u': 16, ap: 30, pc: 40, laptop: 30, camera: 30, tv: 34, plc: 30, starlink: 28 }[role] || 30; }

// Ícono de la app: onda de frecuencia
// los atributos de presentación de SVG no aceptan var(): esos colores van como estilo
const cssVars = (a) => { const o = {}, st = []; for (const [k, v] of Object.entries(a)) (typeof v === 'string' && v.startsWith('var(') ? st.push(`${k}:${v}`) : (o[k] = v)); if (st.length) o.style = st.join(';'); return o; };
// el logo de la marca (antes una onda; se mantiene el nombre para no tocar a quien lo usa)
export function waveLogo() {
  return s('svg', { viewBox: '0 0 48 48', class: 'brand-logo', role: 'img', 'aria-label': 'RuteáLab' }, ...logoParts().map(([t, a]) => s(t, cssVars(a))));
}
