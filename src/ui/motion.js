// Animaciones de interfaz compartidas: ripple en botones, brillo que sigue al mouse, tarjetas con inclinación 3D,
// botones "magnéticos", indicador deslizante de pestañas, aparición escalonada de listas y transición entre vistas.
// Todo respeta "reducir movimiento" del sistema operativo.
export const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// ---------- aparición al hacer scroll ----------
export function reveal(root) {
  const els = root.querySelectorAll('.reveal');
  if (reduced() || !('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('in')); return; }
  const io = new IntersectionObserver((ents) => ents.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.15, root: root.closest('.view') || null });
  els.forEach((e) => io.observe(e));
}

// ---------- contador que sube ----------
export function countUp(el) {
  const to = Number(el.dataset.count) || 0;
  const run = () => {
    if (reduced()) { el.textContent = to.toLocaleString('es-AR'); return; }
    const t0 = performance.now(), dur = 1300 + Math.min(900, to * 2);
    const f = (now) => { const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 4); el.textContent = Math.round(to * e).toLocaleString('es-AR'); if (k < 1) requestAnimationFrame(f); };
    requestAnimationFrame(f);
  };
  if (!('IntersectionObserver' in window)) return run();
  const io = new IntersectionObserver((ents) => { if (ents.some((e) => e.isIntersecting)) { io.disconnect(); run(); } }, { threshold: 0.4 });
  io.observe(el);
}

// ---------- brillo que sigue al mouse (data-spot) e inclinación 3D (data-tilt) ----------
export function spot(root) {
  root.addEventListener('pointermove', (e) => {
    const el = e.target.closest?.('[data-spot]');
    if (el) { const r = el.getBoundingClientRect(); el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`); }
    const t = e.target.closest?.('[data-tilt]');
    if (t && !reduced()) { const r = t.getBoundingClientRect(), px = (e.clientX - r.left) / r.width - .5, py = (e.clientY - r.top) / r.height - .5; t.style.transform = `perspective(700px) rotateX(${(-py * 8).toFixed(2)}deg) rotateY(${(px * 10).toFixed(2)}deg) translateY(-2px)`; }
  });
  root.addEventListener('pointerout', (e) => { const t = e.target.closest?.('[data-tilt]'); if (t && !t.contains(e.relatedTarget)) t.style.transform = ''; });
}

// ---------- indicador que se desliza entre pestañas ----------
export function slidingTabs(nav) {
  const ind = document.createElement('span');
  ind.className = 'tab-ind';
  nav.prepend(ind);
  nav.classList.add('has-ind');
  const place = (instant) => {
    const on = nav.querySelector('button.on');
    if (!on) { ind.style.opacity = '0'; return; }
    ind.style.opacity = '1';
    if (instant) ind.style.transition = 'none';
    ind.style.width = `${on.offsetWidth}px`; ind.style.transform = `translateX(${on.offsetLeft - 4}px)`;
    if (instant) requestAnimationFrame(() => { ind.style.transition = ''; });
  };
  new ResizeObserver(() => place(true)).observe(nav);
  new MutationObserver(() => place(false)).observe(nav, { subtree: true, attributes: true, attributeFilter: ['class'] });
  place(true);
  return place;
}

// ---------- transición al cambiar de vista ----------
export function enterView(el) {
  if (reduced()) return;
  el.classList.remove('view-in'); void el.offsetWidth; el.classList.add('view-in');
}

// ---------- efectos globales (se instalan una vez) ----------
export function initMotion() {
  // ripple en botones
  document.addEventListener('pointerdown', (e) => {
    if (reduced() || e.button !== 0) return;
    const b = e.target.closest?.('.btn, .tabs button, .dw-tabs button, .seg button, .in-cta, .ex-item, .ex-cat, .icon-btn, .dw-it, .mcard, .tpl');
    if (!b || b.disabled) return;
    const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height) * 2.2;
    const sp = document.createElement('span');
    sp.className = 'ripple';
    sp.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
    if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
    b.classList.add('rippling');
    b.append(sp);
    sp.addEventListener('animationend', () => sp.remove());
  }, { passive: true });

  // botones primarios "magnéticos": se corren un poco hacia el mouse
  document.addEventListener('pointermove', (e) => {
    if (reduced()) return;
    const b = e.target.closest?.('.btn.primary, .in-down');
    document.querySelectorAll('.magnet').forEach((x) => { if (x !== b) { x.style.translate = ''; x.classList.remove('magnet'); } });
    if (!b) return;
    const r = b.getBoundingClientRect(), dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
    b.classList.add('magnet'); b.style.translate = `${(dx * .18).toFixed(1)}px ${(dy * .25).toFixed(1)}px`;
  }, { passive: true });

  // brillo que sigue al mouse en tarjetas del laboratorio y del explorador
  document.addEventListener('pointermove', (e) => {
    const el = e.target.closest?.('.tpl, .mcard, .card, .dw, .pal-item');
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }, { passive: true });

  // listas que aparecen escalonadas (menú de protocolos, fases, menús de la ventana de equipo, catálogo, plantillas)
  if (!reduced()) {
    const SEL = '.ex-item, .ex-cat, .dw-it, .pal-item, .tpl, .mcard, .dw-app, .ctx button, .in-stat';
    const stagger = (nodes) => {
      const byParent = new Map();
      for (const n of nodes) { if (!n.matches?.(SEL) || n.dataset.st) continue; const p = n.parentNode; if (!byParent.has(p)) byParent.set(p, []); byParent.get(p).push(n); }
      for (const list of byParent.values()) list.forEach((n, i) => { n.dataset.st = '1'; n.style.setProperty('--st', `${Math.min(i, 14) * 28}ms`); n.classList.add('st-in'); });
    };
    new MutationObserver((muts) => {
      const added = [];
      for (const m of muts) for (const n of m.addedNodes) { if (n.nodeType !== 1) continue; added.push(n); if (n.querySelectorAll) added.push(...n.querySelectorAll(SEL)); }
      if (added.length) stagger(added);
    }).observe(document.body, { childList: true, subtree: true });
  }
}
