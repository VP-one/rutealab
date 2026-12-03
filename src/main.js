import { h, s, store } from './ui/dom.js';
// El explorador y el laboratorio se cargan recién cuando se abren (la portada carga liviana)
const loadEx = () => import('./explorer/view.js');
const loadLab = () => import('./lab/ui/app.js');
import { introView } from './ui/intro.js';
import { initMotion, enterView } from './ui/motion.js';
import { mobileHint } from './ui/mobile-hint.js';


const app = document.getElementById('app');
initMotion();
const inRoot = h('div', { class: 'view intro-view' });
const exRoot = h('div', { class: 'view' });
const labRoot = h('div', { class: 'view' });
let explorer = null, lab = null, intro = null, lastView = null;
if (store.get('redlab.theme') === 'light') document.documentElement.classList.add('light');
// íconos de sol y luna para el botón de tema
const sun = () => s('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round' }, s('circle', { cx: 12, cy: 12, r: 4.2 }), s('path', { d: 'M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6' }));
const moon = () => s('svg', { viewBox: '0 0 24 24', width: 18, height: 18, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linejoin': 'round' }, s('path', { d: 'M20.5 14.2A8.5 8.5 0 1 1 9.8 3.5a6.6 6.6 0 0 0 10.7 10.7Z' }));
const paintTheme = () => { const l = document.documentElement.classList.contains('light'); theme.replaceChildren(l ? moon() : sun()); theme.title = l ? 'Pasar a tema oscuro' : 'Pasar a tema claro'; };
const theme = h('button', { class: 'icon-btn', 'aria-label': 'Cambiar tema', onclick: () => { const l = document.documentElement.classList.toggle('light'); store.set('redlab.theme', l ? 'light' : 'dark'); paintTheme(); explorer?.redraw(); } });
paintTheme();
theme.className = 'icon-btn theme-fab';
app.append(h('main', { style: { minHeight: 0 } }, inRoot, exRoot, labRoot), theme);
inRoot.style.height = exRoot.style.height = labRoot.style.height = '100%';

const spinner = () => h('div', { class: 'view-loading', role: 'status' }, 'Cargando…');
function go(hash) { if (location.hash !== hash) location.hash = hash; else route(); }
function route() {
  // sin hash (primera visita) se muestra la portada
  const hsh = (location.hash || '#inicio').replace('#/', '#').replace(/\//g, '-');
  const view = hsh.startsWith('#lab') ? 'lab' : hsh.startsWith('#explorar') ? 'ex' : 'in';
  inRoot.classList.toggle('hidden', view !== 'in'); exRoot.classList.toggle('hidden', view !== 'ex'); labRoot.classList.toggle('hidden', view !== 'lab');
  if (view === 'in') { if (!intro) intro = introView(inRoot, { go }); intro.show(); } else intro?.hide();
  if (view === 'lab') { if (lab) lab.canvas?.render(); else if (!labRoot.dataset.loading) { labRoot.dataset.loading = '1'; labRoot.append(spinner()); loadLab().then(({ LabApp }) => { labRoot.replaceChildren(); lab = new LabApp(labRoot); }); } }
  if (view === 'ex') {
    const id = hsh.startsWith('#explorar-') ? hsh.slice(10) : null;
    if (explorer) { if (id) explorer.open(id); explorer.redraw(); }
    else if (!exRoot.dataset.loading) { exRoot.dataset.loading = '1'; exRoot.append(spinner()); loadEx().then(({ explorerView }) => { exRoot.replaceChildren(); explorer = explorerView(exRoot, { initial: id }); }); }
  }
  if (lastView !== view) enterView({ in: inRoot, ex: exRoot, lab: labRoot }[view]);
  if (view !== 'in' && lastView !== view) mobileHint();
  lastView = view;
  placeTheme();
}
// El botón de tema va dentro de la barra del explorador o del laboratorio; donde no hay barra, flota
// arriba a la derecha pero corrido para no tapar la barra de desplazamiento.
function placeTheme() {
  const root = { in: inRoot, ex: exRoot, lab: labRoot }[lastView];
  const slot = root?.querySelector('[data-theme-slot]');
  if (slot) { theme.className = 'icon-btn theme-inline'; theme.style.right = ''; if (theme.parentNode !== slot) slot.append(theme); return; }
  theme.className = 'icon-btn theme-fab';
  if (theme.parentNode !== app) app.append(theme);
  const scroller = [root, ...(root ? root.querySelectorAll(':scope > *') : [])].find((el) => el && el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== 'visible');
  const sbw = scroller ? scroller.offsetWidth - scroller.clientWidth : 0;
  theme.style.right = `${12 + sbw}px`;
}
window.addEventListener('rl:bars', () => requestAnimationFrame(placeTheme));
// si una vista se redibuja y se lleva la barra donde estaba el botón, se vuelve a ubicar
new MutationObserver(() => { if (!theme.isConnected || (theme.classList.contains('theme-fab') && ({ in: inRoot, ex: exRoot, lab: labRoot }[lastView])?.querySelector('[data-theme-slot]'))) placeTheme(); }).observe(app, { childList: true, subtree: true });
window.addEventListener('resize', () => placeTheme());
window.addEventListener('hashchange', route);
route();
