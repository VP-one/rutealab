// Logo de RuteáLab: una R hecha con una ruta (tronco recto, panza y pata en diagonal) y tres nodos;
// el último nodo es el destino y brilla. Sin dependencias del DOM: lo usan la página y el build (favicon).
export function logoParts({ color = 'var(--acc)', hole = 'var(--bg)', dot = '#fff', glow = true, sw = 4.8 } = {}) {
  const x = 9.5, top = 8, mid = 25, bot = 41, bx = 31, r = (mid - top) / 2, ex = 36, ey = 41.5;
  const node = (cx, cy, inner, ir) => [['circle', { cx, cy, r: 4.4, fill: color }], ['circle', { cx, cy, r: ir, fill: inner }]];
  return [
    ...(glow ? [['circle', { cx: ex, cy: ey, r: 6.5, fill: color, opacity: 0.28 }]] : []),
    ['path', { d: `M${x} ${bot}V${top}H${bx}a${r} ${r} 0 0 1 0 ${2 * r}H${x}M${x} ${mid}L${ex} ${ey}`, fill: 'none', stroke: color, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }],
    ...node(x, top, hole, 1.6), ...node(x, mid, hole, 1.6), ...node(ex, ey, dot, 1.9),
  ];
}
const attrs = (o) => Object.entries(o).map(([k, v]) => `${k}="${v}"`).join(' ');
/** Favicon: la R roja sobre un cuadrado oscuro redondeado. */
export function faviconSvg() {
  const inner = logoParts({ color: '#E0263A', hole: '#0B0B0D', glow: false, sw: 5.4 }).map(([t, a]) => `<${t} ${attrs(a)}/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="11" fill="#0B0B0D"/><g transform="translate(3.6 1.8) scale(.86)">${inner}</g></svg>`;
}
