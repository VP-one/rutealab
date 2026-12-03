// Fondo sutil de "rutas con paquetes": líneas tenues que cruzan la sección y paquetes chiquitos que viajan por
// ellas. Usa los colores del tema (--line2 y --acc) con poca opacidad, se pausa cuando no se ve y queda quieto
// si la persona pidió reducir el movimiento.
import { reduced } from './motion.js';

const rnd = (a, b) => a + Math.random() * (b - a);

export function flowBg(host, { density = 1, viewport = null } = {}) {
  // el lienzo es del alto de la pantalla y queda pegado (sticky) mientras se scrollea: no hace falta dibujar toda la página
  const cv = document.createElement('canvas');
  cv.className = 'flow-bg';
  cv.setAttribute('aria-hidden', 'true');
  host.classList.add('has-flow');
  host.prepend(cv);
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1, routes = [], pal = {}, raf = 0, last = 0, running = false;

  const readPal = () => {
    const st = getComputedStyle(document.documentElement);
    pal = { line: st.getPropertyValue('--line2').trim() || '#333', acc: st.getPropertyValue('--acc').trim() || '#e0263a', bg: st.getPropertyValue('--bg').trim() || '#0b0b0d', light: document.documentElement.classList.contains('light') };
  };
  // una ruta es una curva de un costado al otro, muestreada en puntos para poder recorrerla
  const makeRoute = (y0) => {
    const y1 = y0 + rnd(-H * 0.18, H * 0.18), c1 = y0 + rnd(-120, 120), c2 = y1 + rnd(-120, 120);
    const P = [-40, y0, W * rnd(0.25, 0.4), c1, W * rnd(0.6, 0.75), c2, W + 40, y1];
    const pts = [];
    for (let i = 0; i <= 120; i++) {
      const t = i / 120, u = 1 - t;
      pts.push([u * u * u * P[0] + 3 * u * u * t * P[2] + 3 * u * t * t * P[4] + t * t * t * P[6], u * u * u * P[1] + 3 * u * u * t * P[3] + 3 * u * t * t * P[5] + t * t * t * P[7]]);
    }
    const nodes = [rnd(0.12, 0.3), rnd(0.45, 0.6), rnd(0.72, 0.9)].map((f) => ({ i: Math.round(f * 120), glow: 0 }));
    const n = Math.random() < 0.5 ? 1 : 2;
    const pk = Array.from({ length: n }, (_, k) => ({ t: (k / n + rnd(0, 0.3)) % 1, v: rnd(0.035, 0.06) * (900 / Math.max(W, 600)) }));
    return { pts, nodes, pk };
  };
  const build = () => {
    const vp = viewport || host;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(1, host.clientWidth); H = Math.max(1, Math.min(vp.clientHeight || window.innerHeight, window.innerHeight));
    cv.style.height = `${H}px`; cv.style.marginBottom = `${-H}px`;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.max(3, Math.round((H / 170) * density));
    routes = Array.from({ length: n }, (_, i) => makeRoute(((i + 0.5) / n) * H + rnd(-30, 30)));
    readPal();
    draw(0);
  };
  const at = (pts, t) => {
    const f = Math.max(0, Math.min(1, t)) * (pts.length - 1), i = Math.floor(f), k = f - i, a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)];
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  };
  const draw = (dt) => {
    ctx.clearRect(0, 0, W, H);
    const lineA = pal.light ? 0.55 : 0.45, pkA = pal.light ? 0.45 : 0.55;
    for (const r of routes) {
      // la ruta, apenas visible
      ctx.globalAlpha = lineA; ctx.strokeStyle = pal.line; ctx.lineWidth = 1; ctx.setLineDash([2, 7]);
      ctx.beginPath(); r.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke(); ctx.setLineDash([]);
      // paquetes con una estela corta
      for (const p of r.pk) {
        p.t += p.v * dt; if (p.t > 1.08) p.t = -0.08;
        for (let j = 0; j < 7; j++) {
          const [x, y] = at(r.pts, p.t - j * 0.006);
          ctx.globalAlpha = pkA * (1 - j / 7) * (j ? 0.5 : 1);
          ctx.fillStyle = pal.acc; ctx.beginPath(); ctx.arc(x, y, j ? 1.6 : 2.3, 0, Math.PI * 2); ctx.fill();
        }
        for (const nd of r.nodes) if (Math.abs(nd.i / 120 - p.t) < 0.012) nd.glow = 1;
      }
      // equipos en el camino: se encienden un instante cuando pasa un paquete
      for (const nd of r.nodes) {
        const [x, y] = r.pts[nd.i];
        ctx.globalAlpha = lineA + 0.15; ctx.strokeStyle = pal.line; ctx.fillStyle = pal.bg; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.arc(x, y, 3.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        if (nd.glow > 0.02) { ctx.globalAlpha = nd.glow * 0.35; ctx.strokeStyle = pal.acc; ctx.beginPath(); ctx.arc(x, y, 3.5 + (1 - nd.glow) * 9, 0, Math.PI * 2); ctx.stroke(); nd.glow *= Math.pow(0.04, dt); }
      }
    }
    ctx.globalAlpha = 1;
  };
  const loop = (ts) => { const dt = last ? Math.min(0.05, (ts - last) / 1000) : 0; last = ts; draw(dt); raf = requestAnimationFrame(loop); };
  const start = () => { if (running || reduced()) return; running = true; last = 0; raf = requestAnimationFrame(loop); };
  const stop = () => { running = false; cancelAnimationFrame(raf); };

  const ro = new ResizeObserver(() => build()); ro.observe(host); if (viewport) ro.observe(viewport);
  new MutationObserver(() => { readPal(); if (!running) draw(0); }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  const io = new IntersectionObserver(([e]) => (e.isIntersecting && !document.hidden ? start() : stop()));
  io.observe(host);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else { io.unobserve(host); io.observe(host); } });
  return { stop };
}
