// Portada de RuteáLab: red animada de fondo, título con efecto de tipeo, demo de encapsulado,
// contadores que suben y tarjetas que aparecen al hacer scroll.
import { h, s } from './dom.js';
import { waveLogo } from './icons.js';
// Los números de la portada se calculan al compilar (así la portada no carga las lecciones ni el motor del laboratorio)
/* global __COUNTS__ */
const N = typeof __COUNTS__ !== 'undefined' ? __COUNTS__ : { lessons: 0, steps: 0, devices: 0, vendors: 0, templates: 0 };
import { AUTHOR } from './credits.js';
import { showFidelity, fidelityCounts, BENCH, benchDate } from './fidelity-view.js';
import { showReport } from './report.js';
import { showGuide } from './guide.js';
import { flowBg } from './flowbg.js';
import { reduced, reveal, countUp, spot } from './motion.js';

export function introView(root, { go }) {
  const steps = N.steps;
  const vendors = N.vendors;
  const canvas = h('canvas', { class: 'in-net', 'aria-hidden': 'true' });
  const word = h('span', { class: 'in-word' });
  const demo = encapDemo();

  // íconos dibujados (no caracteres especiales: algunas fuentes no los tienen y salen como cuadraditos)
  const ico = (paths) => s('svg', { viewBox: '0 0 24 24', width: 22, height: 22, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, ...paths.map((d) => s('path', { d })));
  const ICON_EX = ico(['M3 12h4l3-7 4 14 3-7h4']);
  const ICON_LAB = ico(['M4 4h6v6H4zM14 14h6v6h-6zM14 4h6v6h-6z', 'M10 7h4M17 10v4']);
  const cta = (k, title, sub, icon, onclick) => h('button', { class: `in-cta ${k}`, 'data-spot': '', 'data-tilt': '', onclick },
    h('span', { class: 'in-cta-ic' }, icon), h('span', { class: 'in-cta-t' }, h('b', null, title), h('small', null, sub)), h('span', { class: 'in-cta-go', 'aria-hidden': 'true' }, ico(['M5 12h14', 'M13 6l6 6-6 6'])));

  const hero = h('section', { class: 'in-hero' }, canvas,
    h('div', { class: 'in-brand' }, waveLogo(), h('span', null, 'RuteáLab')),
    h('div', { class: 'in-hero-in' },
      h('div', { class: 'in-copy' },
        h('div', { class: 'in-kicker reveal' }, h('span', { class: 'in-dot' }), 'Gratis · en el navegador · hecho en Argentina'),
        h('h1', { class: 'in-h1 reveal' }, 'Mirá cómo viaja', h('br'), word, h('span', { class: 'in-caret' })),
        h('p', { class: 'in-lead reveal' }, 'RuteáLab te explica los protocolos de red paso a paso, byte a byte, y te deja comprobar lo aprendido en un laboratorio con equipos Cisco, MikroTik y TP-Link. Sin instalar nada.'),
        h('div', { class: 'in-ctas reveal' },
          cta('ex', 'Aprender un protocolo', `${N.lessons} protocolos animados`, ICON_EX, () => go('#explorar')),
          cta('lab', 'Armar una red', `${N.devices} equipos para conectar`, ICON_LAB, () => go('#lab'))),
        h('p', { class: 'mob-note reveal' }, '🖥️ Se usa mejor en una PC o laptop: en el celular funciona, pero es incómodo.')),
      h('div', { class: 'in-demo reveal' }, demo.el)),
    h('button', { class: 'in-down', title: 'Ver más', onclick: () => root.querySelector('.in-stats')?.scrollIntoView({ behavior: 'smooth' }) }, '↓'));

  const stat = (n, label) => h('div', { class: 'in-stat reveal' }, h('b', { 'data-count': n }, '0'), h('span', null, label));
  const stats = h('section', { class: 'in-stats' }, stat(N.lessons, 'protocolos explicados'), stat(steps, 'pasos con detalle técnico'), stat(N.devices, 'equipos en el catálogo'), stat(vendors, 'fabricantes'), stat(N.templates, 'redes de ejemplo'), h('button', { class: 'in-stat in-stat-fid reveal', title: 'Ver qué está comparado contra RouterOS y Linux reales y con qué resultado', onclick: () => showFidelity() }, h('b', { 'data-count': BENCH?.fixed || fidelityCounts().ok }, '0'), h('span', null, BENCH ? 'escenarios contra RouterOS y Linux reales ↗' : 'partes verificadas contra RouterOS y Linux reales ↗'), BENCH ? h('small', null, `${BENCH.fixedEqual === BENCH.fixed ? 'todos iguales' : `${BENCH.fixedEqual} iguales`} · ${benchDate()}`) : null));

  const feats = [
    ['01', 'Paso a paso, en simple y en técnico', 'Cada paquete se explica dos veces: como se lo contarías a alguien que arranca y con el detalle del encabezado real.'],
    ['02', 'Byte a byte', 'Los encabezados se arman de verdad: campos, bits y bytes en hexa, dibujados como en los RFC.'],
    ['03', 'Laboratorio multimarca', 'Consola Cisco IOS y MikroTik RouterOS, switches TP-Link, firewalls, WiFi, ISPs con failover. Se configura por CLI o con formularios.'],
    ['04', 'Modo Simulación', 'Seguí cada trama equipo por equipo: ARP, VLAN, ruteo, NAT y firewall, con la decisión que toma cada capa.'],
    ['05', 'Ruteo y switching de verdad', 'OSPF, RIP, EIGRP, estáticas, spanning-tree, switch multicapa, DHCP relay, ACLs y NAT. Si escribís un comando real que no está simulado, te avisa en vez de inventar.'],
    ['06', 'Comparado contra RouterOS y Linux reales', 'Un banco de pruebas carga la misma red en RuteáLab, en RouterOS de verdad y en Linux con FRRouting, y compara tablas de ruteo, ping y traceroute, también con enlaces caídos. Algunas partes se compararon además con Packet Tracer.'],
  ];
  const features = h('section', { class: 'in-sec' }, h('h2', { class: 'in-h2 reveal' }, 'Aprendé y comprobá en el mismo lugar'),
    h('div', { class: 'in-feats' }, feats.map(([n, t, d], i) => h('article', { class: 'in-feat reveal', 'data-spot': '', style: { '--d': `${i * 70}ms` } }, h('span', { class: 'in-feat-n' }, n), h('h3', null, t), h('p', null, d)))));

  const how = [['Elegí un protocolo', 'DNS, TCP, VLAN, IPsec… Lo ves animado sobre una red, con cada paso explicado.'], ['Armá la red', 'Arrastrá equipos, conectá cables y configuralos como en la vida real, por consola o por formulario.'], ['Probá', 'Ping, traceroute, PDUs y modo simulación te dicen si anda y, si no, por qué.']];
  const howEl = h('section', { class: 'in-sec' }, h('h2', { class: 'in-h2 reveal' }, 'Cómo se usa'),
    h('ol', { class: 'in-how' }, h('li', { class: 'in-how-line', role: 'presentation', 'aria-hidden': 'true' }), how.map(([t, d], i) => h('li', { class: 'reveal', style: { '--d': `${i * 120}ms` } }, h('span', { class: 'in-how-n' }, String(i + 1)), h('b', null, t), h('p', null, d)))),
    h('div', { class: 'in-how-more reveal' }, h('button', { class: 'in-guide-btn', 'data-spot': '', onclick: () => showGuide('inicio') }, h('span', { class: 'in-guide-ic' }, ico(['M4 5h7a3 3 0 0 1 3 3v11a2 2 0 0 0-2-2H4z', 'M20 5h-7a3 3 0 0 0-3 3v11a2 2 0 0 1 2-2h8z'])), h('span', { class: 'in-guide-t' }, h('b', null, 'Ver la guía completa'), h('small', null, 'Secciones, botones, cables y atajos')), h('span', { class: 'in-guide-go', 'aria-hidden': 'true' }, ico(['M5 12h14', 'M13 6l6 6-6 6'])))));

  const links = [AUTHOR.linkedin && h('a', { href: AUTHOR.linkedin, target: '_blank', rel: 'noopener' }, 'LinkedIn'), AUTHOR.github && h('a', { href: AUTHOR.github, target: '_blank', rel: 'noopener' }, 'GitHub'), AUTHOR.repo && h('a', { href: AUTHOR.repo, target: '_blank', rel: 'noopener' }, 'Código fuente'), AUTHOR.issues && h('a', { href: AUTHOR.issues, target: '_blank', rel: 'noopener' }, 'Reportar un error'), AUTHOR.email && h('a', { href: `mailto:${AUTHOR.email}` }, 'Contacto')].filter(Boolean);
  const foot = h('footer', { class: 'in-foot' },
    h('div', { class: 'in-foot-l' }, h('div', { class: 'logo' }, waveLogo(), 'RuteáLab'), h('p', null, 'Hecho por ', h('b', null, AUTHOR.name), '.'), h('nav', null, h('a', { href: '#inicio', onclick: (e) => { e.preventDefault(); showGuide('inicio'); } }, 'Cómo se usa'), h('a', { href: '#inicio', onclick: (e) => { e.preventDefault(); showFidelity(); } }, '¿Qué tan real es?'), h('a', { href: '#inicio', onclick: (e) => { e.preventDefault(); showReport(); } }, 'Reportar una diferencia'), ...links)),
    h('p', { class: 'in-disc' }, 'RuteáLab es un simulador educativo de la lógica de red: modela cómo se comportan los protocolos y los equipos, pero no reemplaza probar en equipos reales. No está afiliado a Cisco, MikroTik ni TP-Link; los nombres de productos se usan solo para describir con qué es compatible.'),
    h('p', { class: 'in-proof' }, h('span', { class: 'in-proof-ic', 'aria-hidden': 'true' }, '✓'), 'Lo marcado como verificado se compara automáticamente contra software real: RouterOS (MikroTik CHR) y Linux con FRRouting. ', h('a', { href: '#inicio', onclick: (e) => { e.preventDefault(); showFidelity(); } }, 'Ver qué tan real es →')));

  root.append(h('div', { class: 'in-page' }, hero, stats, features, howEl, h('section', { class: 'in-sec in-final reveal' }, h('h2', { class: 'in-h2' }, '¿Arrancamos?'), h('div', { class: 'in-ctas c' },
    cta('ex', 'Aprender un protocolo', 'Empezá por DNS o TCP', '◉', () => go('#explorar')), cta('lab', 'Armar una red', 'Probá una red de ejemplo', '⌬', () => go('#lab')))), foot));

  // fondo de rutas con paquetes detrás de todo lo que sigue a la portada
  const flowWrap = h('div', { class: 'in-flow' });
  stats.before(flowWrap); flowWrap.append(stats, features, howEl, root.querySelector('.in-final'));
  flowBg(flowWrap, { viewport: root });

  // ---------- animaciones ----------
  const net = netCanvas(canvas);
  const typer = typeWords(word, ['un paquete', 'un ping', 'tu VLAN', 'un túnel IPsec', 'una consulta DNS', 'un handshake TCP', 'una ruta OSPF']);
  reveal(root);
  root.querySelectorAll('[data-count]').forEach((el) => countUp(el));
  spot(root);
  return {
    show() { net.start(); typer.start(); demo.start(); },
    hide() { net.stop(); typer.stop(); demo.stop(); },
  };
}

// ---------- red animada en canvas ----------
function netCanvas(cv) {
  const ctx = cv.getContext('2d');
  let W = 0, H = 0, dpr = 1, raf = 0, on = false, last = 0;
  const mouse = { x: -9999, y: -9999, on: false };
  let nodes = [], packets = [], rings = [];
  // colores del tema leídos una vez (getComputedStyle en cada cuadro fuerza a recalcular estilos)
  let pal = {};
  const readPal = () => { const st = getComputedStyle(document.documentElement); pal = {}; for (const v of ['--acc2', '--c1', '--c2', '--line2']) pal[v] = st.getPropertyValue(v).trim(); };
  const css = (v) => pal[v] || '#e5283a';
  const themeObs = new MutationObserver(readPal);
  const resize = () => {
    const r = cv.getBoundingClientRect();
    dpr = Math.min(2, window.devicePixelRatio || 1);
    W = r.width; H = r.height; cv.width = W * dpr; cv.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = Math.round(Math.min(70, Math.max(24, (W * H) / 16000)));
    nodes = Array.from({ length: n }, (_, i) => ({ x: Math.random() * W, y: Math.random() * H, vx: (Math.random() - .5) * .25, vy: (Math.random() - .5) * .25, r: i % 7 === 0 ? 3.6 : 2 + Math.random() * 1.2, hub: i % 7 === 0 }));
  };
  const near = (a, max) => nodes.filter((b) => b !== a && Math.hypot(a.x - b.x, a.y - b.y) < max);
  const spawn = (from) => {
    const ns = near(from, 170); if (!ns.length) return;
    const to = ns[(Math.random() * ns.length) | 0];
    packets.push({ a: from, b: to, t: 0, sp: .008 + Math.random() * .012, hop: 2 + ((Math.random() * 4) | 0), c: Math.random() < .5 ? '--acc2' : Math.random() < .5 ? '--c1' : '--c2' });
  };
  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(3, (now - last) / 16.7 || 1); last = now;
    ctx.clearRect(0, 0, W, H);
    const acc = css('--acc2'), line = pal['--line2'] || '#34343b';
    for (const n of nodes) {
      n.x += n.vx * dt; n.y += n.vy * dt;
      if (n.x < -20) n.x = W + 20; if (n.x > W + 20) n.x = -20; if (n.y < -20) n.y = H + 20; if (n.y > H + 20) n.y = -20;
      if (mouse.on) { const dx = mouse.x - n.x, dy = mouse.y - n.y, d = Math.hypot(dx, dy); if (d < 160 && d > 1) { n.x += (dx / d) * .35 * dt; n.y += (dy / d) * .35 * dt; } }
    }
    ctx.lineWidth = 1;
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < 150) { ctx.globalAlpha = (1 - d / 150) * .55; ctx.strokeStyle = line; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
    }
    if (mouse.on) for (const n of nodes) { const d = Math.hypot(mouse.x - n.x, mouse.y - n.y); if (d < 170) { ctx.globalAlpha = (1 - d / 170) * .8; ctx.strokeStyle = acc; ctx.beginPath(); ctx.moveTo(mouse.x, mouse.y); ctx.lineTo(n.x, n.y); ctx.stroke(); } }
    ctx.globalAlpha = 1;
    for (const n of nodes) { ctx.fillStyle = n.hub ? acc : line; ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, 7); ctx.fill(); if (n.hub) { ctx.globalAlpha = .18; ctx.beginPath(); ctx.arc(n.x, n.y, n.r * 3.2, 0, 7); ctx.fill(); ctx.globalAlpha = 1; } }
    if (Math.random() < .06 * dt && packets.length < 40) spawn(nodes[(Math.random() * nodes.length) | 0]);
    packets = packets.filter((p) => {
      p.t += p.sp * dt;
      const x = p.a.x + (p.b.x - p.a.x) * p.t, y = p.a.y + (p.b.y - p.a.y) * p.t;
      const c = css(p.c);
      ctx.fillStyle = c; ctx.globalAlpha = .22; ctx.beginPath(); ctx.arc(x, y, 7, 0, 7); ctx.fill(); ctx.globalAlpha = 1; ctx.beginPath(); ctx.arc(x, y, 2.6, 0, 7); ctx.fill(); // halo sin shadowBlur (es caro)
      if (p.t >= 1) { if (p.hop-- > 0) { const ns = near(p.b, 170).filter((n) => n !== p.a); if (ns.length) { p.a = p.b; p.b = ns[(Math.random() * ns.length) | 0]; p.t = 0; return true; } } rings.push({ x: p.b.x, y: p.b.y, r: 2, c }); return false; }
      return true;
    });
    rings = rings.filter((r) => { r.r += 1.1 * dt; const a = Math.max(0, 1 - r.r / 30); ctx.globalAlpha = a * .7; ctx.strokeStyle = r.c; ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, 7); ctx.stroke(); ctx.globalAlpha = 1; return a > 0; });
  };
  const host = cv.parentNode;
  const mv = (e) => { const r = cv.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; mouse.on = mouse.y >= 0 && mouse.y <= H; };
  const click = (e) => {
    if (e.target.closest('button, a')) return;
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    rings.push({ x, y, r: 2, c: css('--acc2') });
    const ns = [...nodes].sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y)).slice(0, 5);
    ns.forEach((n) => { spawn(n); spawn(n); });
  };
  const ro = new ResizeObserver(() => resize());
  const vis = new IntersectionObserver(([e]) => {
    if (!on || reduced()) return;
    cancelAnimationFrame(raf);
    if (e.isIntersecting) { last = performance.now(); raf = requestAnimationFrame(frame); }
  });
  return {
    start() {
      if (on) return; on = true; readPal(); themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] }); resize(); ro.observe(cv);
      // fuera de pantalla (scroll más abajo o pestaña oculta) no se anima
      vis.observe(cv);
      host.addEventListener('pointermove', mv); host.addEventListener('pointerleave', () => { mouse.on = false; }); host.addEventListener('click', click);
      if (reduced()) { frame(0); cancelAnimationFrame(raf); return; }
      last = performance.now(); raf = requestAnimationFrame(frame);
    },
    stop() { on = false; cancelAnimationFrame(raf); ro.disconnect(); vis.disconnect(); themeObs.disconnect(); host.removeEventListener('pointermove', mv); host.removeEventListener('click', click); },
  };
}

// ---------- palabras que se tipean y se borran ----------
function typeWords(el, words) {
  let i = 0, t = 0, alive = false;
  const wait = (ms) => new Promise((r) => { t = setTimeout(r, ms); });
  const loop = async () => {
    while (alive) {
      const w = words[i % words.length];
      if (reduced()) { el.textContent = w; await wait(2600); i++; continue; }
      for (let k = 1; k <= w.length && alive; k++) { el.textContent = w.slice(0, k); await wait(55 + Math.random() * 45); }
      await wait(1700);
      for (let k = w.length; k >= 0 && alive; k--) { el.textContent = w.slice(0, k); await wait(28); }
      await wait(250); i++;
    }
  };
  return { start() { if (alive) return; alive = true; loop(); }, stop() { alive = false; clearTimeout(t); } };
}

// ---------- demo: un paquete que se encapsula, viaja y se desencapsula ----------
// Tres ejemplos que se turnan (web por TCP, DNS por UDP y ping por ICMP); los tres puntos de arriba marcan cuál se ve
// y se pueden tocar para saltar a uno.
const ENCAP_EXAMPLES = [
  { tag: 'web', to: 'Servidor web', first: 'El navegador arma el pedido HTTP', end: 'Llegó el pedido: responde 200 OK ✓',
    layers: [['Datos', 'GET /index.html', '--c4'], ['TCP', ':51000 → :80', '--c2'], ['IPv4', '192.168.1.10 → 93.184.216.34', '--c1'], ['Ethernet', 'a4:5e:… → 00:1a:…', '--c0']] },
  { tag: 'dns', to: 'Servidor DNS', first: 'Antes de abrir la página, pregunta la IP del nombre', end: 'Responde: ejemplo.com es 93.184.216.34 ✓',
    layers: [['DNS', '¿A de ejemplo.com?', '--c4'], ['UDP', ':53124 → :53', '--c5'], ['IPv4', '192.168.1.10 → 8.8.8.8', '--c1'], ['Ethernet', 'a4:5e:… → 00:1a:…', '--c0']] },
  { tag: 'ping', to: '1.1.1.1', first: 'ping arma un eco ICMP: no usa TCP ni UDP', end: 'Vuelve el echo reply: 18 ms, TTL 57 ✓',
    layers: [['ICMP', 'echo request · seq 1', '--c3'], ['IPv4', '192.168.1.10 → 1.1.1.1 · TTL 64', '--c1'], ['Ethernet', 'a4:5e:… → 00:1a:…', '--c0']] },
];
function encapDemo() {
  const stack = h('div', { class: 'ed-stack' });
  const pc = h('div', { class: 'ed-node' }, devIcon('pc'), h('span', null, 'Tu PC'));
  const dstName = h('span', null, ENCAP_EXAMPLES[0].to);
  const srv = h('div', { class: 'ed-node' }, devIcon('srv'), dstName);
  const wire = h('div', { class: 'ed-wire' }, h('span', { class: 'ed-pkt' }));
  const cap = h('div', { class: 'ed-cap', 'aria-live': 'polite' }, 'Armando el paquete…');
  const tag = h('span', { class: 'ed-tag' }, ENCAP_EXAMPLES[0].tag);
  let cur = 0, run = 0, alive = false, t = 0, wake = null;
  const dots = ENCAP_EXAMPLES.map((x, k) => h('button', { class: 'ed-dot' + (k === 0 ? ' on' : ''), type: 'button', 'aria-label': `Ver el ejemplo ${k + 1}: ${x.tag}`, onclick: () => go(k) }));
  const el = h('div', { class: 'ed', 'data-spot': '' }, h('div', { class: 'ed-head' }, h('span', { class: 'ed-dots' }, ...dots), 'encapsulado en vivo', tag), stack, h('div', { class: 'ed-path' }, pc, wire, srv), cap);
  // espera cortable: al tocar un punto se interrumpe el ejemplo que está corriendo
  const wait = (ms) => new Promise((r) => { wake = r; t = setTimeout(r, ms); });
  const go = (k) => { cur = k; run++; clearTimeout(t); wake?.(); if (!alive) { alive = true; loop(); } };
  const show = (k) => { dots.forEach((d, i) => { d.classList.toggle('on', i === k); d.setAttribute('aria-current', i === k ? 'true' : 'false'); }); tag.textContent = ENCAP_EXAMPLES[k].tag; dstName.textContent = ENCAP_EXAMPLES[k].to; };
  const loop = async () => {
    while (alive) {
      const me = ++run; const ex = ENCAP_EXAMPLES[cur]; const stale = () => !alive || me !== run;
      show(cur);
      stack.innerHTML = ''; wire.classList.remove('go', 'back'); el.classList.remove('arrived');
      for (const [i, [n, d, c]] of ex.layers.entries()) {
        cap.textContent = i === 0 ? ex.first : `Se agrega el encabezado ${n}`;
        stack.prepend(h('div', { class: 'ed-l', style: { '--c': `var(${c})` } }, h('b', null, n), h('span', null, d)));
        await wait(reduced() ? 300 : 850); if (stale()) break;
      }
      if (stale()) continue;
      cap.textContent = 'Viaja por la red…'; wire.classList.add('go'); stack.classList.add('fly');
      await wait(reduced() ? 300 : 1500); if (stale()) continue;
      stack.classList.remove('fly'); el.classList.add('arrived');
      let cut = false;
      for (const [n] of [...ex.layers].reverse().slice(0, -1)) {
        cap.textContent = `${ex.to === '1.1.1.1' ? 'El equipo' : 'El servidor'} saca el encabezado ${n}`;
        stack.firstChild?.classList.add('out'); await wait(reduced() ? 250 : 650); stack.firstChild?.remove();
        if (stale()) { cut = true; break; }
      }
      if (cut) continue;
      cap.textContent = ex.end; wire.classList.remove('go'); wire.classList.add('back');
      await wait(reduced() ? 1600 : 2400); if (stale()) continue;
      cur = (cur + 1) % ENCAP_EXAMPLES.length;
    }
  };
  return { el, start() { if (alive) return; alive = true; loop(); }, stop() { alive = false; run++; clearTimeout(t); wake?.(); } };
}
function devIcon(k) {
  return k === 'pc'
    ? s('svg', { viewBox: '0 0 40 32', width: 40, height: 32 }, s('rect', { x: 3, y: 2, width: 34, height: 21, rx: 3, class: 'ed-ic' }), s('rect', { x: 15, y: 24, width: 10, height: 4, class: 'ed-ic' }), s('rect', { x: 10, y: 28, width: 20, height: 2.5, rx: 1, class: 'ed-ic' }))
    : s('svg', { viewBox: '0 0 40 32', width: 40, height: 32 }, [3, 12, 21].map((y) => s('g', null, s('rect', { x: 6, y, width: 28, height: 8, rx: 2, class: 'ed-ic' }), s('circle', { cx: 29, cy: y + 4, r: 1.5, class: 'ed-led' }))));
}
