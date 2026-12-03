// Aplicación del laboratorio: pantalla de inicio, barra, lienzo, panel lateral (según modo) y dock de pruebas.
import { showFidelity } from '../../ui/fidelity-view.js';
import { showReport } from '../../ui/report.js';
import { showGuide } from '../../ui/guide.js';
import { CABLES, cableById, portsFor, autoMedium, needsCross, autoMdix, mgmtPorts } from '../engine/cables.js';
import { h, clear, download, copyText, store, toast, modal } from '../../ui/dom.js';
import { Sim, INTERNET_ZONE } from '../engine/sim.js';
import { emptyTopology, newDevice, addLink, freePorts, removeDevice, MODELS, clone, findDev, autoPlace } from '../engine/model.js';
import { validate } from '../engine/validate.js';
import { exportDevice } from '../engine/export.js';
import { RouterOS, looksLikeRouterOS } from '../parsers/routeros.js';
import { IOS, looksLikeIOS } from '../parsers/ios.js';
import { TEMPLATES } from '../templates.js';
import { Canvas } from './canvas.js';
import { CATALOG, CATEGORIES as CAT, byId } from '../catalog.js';
import { deviceIcon, waveLogo } from '../../ui/icons.js';
import { s as svgEl } from '../../ui/dom.js';
import { deviceForm } from './forms.js';
import { openDevWin, refreshDevWins, closeAllDevWins } from './devwin.js';
import { ConsolePane } from './console.js';
import { flowBg } from '../../ui/flowbg.js';
import { simTab } from './simmode.js';
import { inspect, tableTab, cmdLogTab, scenariosSection, addScenario, runScenario, logCmd, eqDiff } from './tools.js';

const KEY = 'redlab.lab.v1', KEY_MODE = 'redlab.mode';
const MODE_INFO = {
  visual: { ic: '◫', name: 'Visual', desc: 'Arrastrás equipos, conectás cables y configurás con formularios. Lo más rápido para armar y probar.' },
  import: { ic: '⇩', name: 'Importar configuración', desc: 'Pegás un /export de MikroTik o un show running-config de Cisco/TP-Link y se arma el equipo con esa config.' },
  console: { ic: '⌨', name: 'Consola', desc: 'Todo por comandos: RouterOS, IOS y Windows simulados, y una consola "lab>" para armar la topología sin mouse.' },
};

export class LabApp {
  constructor(root) {
    this.root = root;
    this.ui = {};
    this.mode = store.get(KEY_MODE, 'visual');
    this.undoStack = []; this.redoStack = [];
    this.showStart();
    window.addEventListener('keydown', (e) => this.onKey(e));
  }

  // ---------- inicio ----------
  showStart() {
    clear(this.root);
    const saved = store.get(KEY);
    const cards = h('div', { class: 'mode-cards' });
    const note = h('p', { class: 'mode-note', 'aria-live': 'polite' });
    const step2 = h('h2', null);
    const list = h('div', { class: 'tpl-list' });
    const drawCards = () => {
      clear(cards);
      for (const [k, m] of Object.entries(MODE_INFO)) cards.append(h('button', { class: 'mcard' + (this.mode === k ? ' on' : ''), 'aria-pressed': String(this.mode === k), onclick: () => pick(k) }, h('div', { class: 'mi' }, m.ic), h('b', null, m.name, this.mode === k ? h('em', { class: 'mcard-ok' }, '✓ Elegido') : null), h('span', null, m.desc)));
      const name = MODE_INFO[this.mode]?.name || 'Visual';
      clear(note); note.append(h('b', null, `Modo ${name}.`), ' Ahora elegí abajo desde dónde arrancás. Podés cambiar de modo en cualquier momento desde la barra superior del laboratorio.');
      step2.textContent = `2 · ¿Desde dónde arrancás? · modo ${name}`;
    };
    // elegir el modo lleva al paso 2 y lo resalta, para que se vea que el clic hizo algo
    const pick = (k) => {
      this.mode = k; store.set(KEY_MODE, k); drawCards();
      const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
      step2.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      list.classList.remove('flash'); void list.offsetWidth; list.classList.add('flash');
      list.querySelector('.tpl')?.focus({ preventScroll: true });
    };
    drawCards();
    const file = h('input', { type: 'file', accept: '.json,application/json', class: 'hidden', onchange: (e) => this.loadFile(e.target.files[0]) });
    this.root.append(h('div', { class: 'start' }, h('div', { class: 'start-in' },
      h('button', { class: 'btn sm home-btn', title: 'Volver al inicio de RuteáLab', onclick: () => { location.hash = '#inicio'; } }, '⌂ Inicio'),
      heroWave(),
      h('h1', null, 'Laboratorio de redes'),
      h('p', { class: 'lead' }, `${CATALOG.length} equipos reales para elegir. Armá la red, probala y recién después tocá los equipos de verdad. VLANs, troncales, ruteo, firewall con estado, NAT, DHCP, DNS y failover entre dos ISP, con MikroTik y Cisco en el mismo escenario. Lo que configures en un modo se ve en los otros dos.`),
      h('h2', null, '1 · ¿Cómo querés trabajar?'), cards, note,
      step2,
      list,
      file)));
    // las opciones del paso 2 son botones de verdad (teclado y lector de pantalla)
    const opt = (title, desc, fn) => h('button', { class: 'tpl', onclick: fn }, h('b', null, title), h('span', null, desc));
    list.append(...[
      saved ? opt('↺ Continuar donde quedé', `${saved.name} · ${saved.devices.length} equipos`, () => this.openTopo(saved)) : null,
      opt('＋ Laboratorio vacío', 'Empezás de cero.', () => this.openTopo(emptyTopology())),
      ...TEMPLATES.map((t) => opt(t.name, t.desc, () => this.openTopo(t.build()))),
      opt('📂 Abrir archivo .json', 'Un laboratorio que guardaste antes.', () => file.click()),
    ].filter(Boolean));
    flowBg(this.root.querySelector('.start'), { density: 0.8 });
    window.dispatchEvent(new Event('rl:bars'));
  }
  loadFile(f) {
    if (!f) return;
    const r = new FileReader();
    r.onload = () => this.loadLabText(r.result);
    r.readAsText(f);
  }

  /** Abre un laboratorio guardado (.json de RuteáLab). Devuelve false si el texto no es uno. */
  loadLabText(text, { ask = false } = {}) {
    let t;
    try { t = JSON.parse(text); } catch (e) { toast(`No se pudo abrir: el .json está mal formado (${e.message})`, 'err'); return false; }
    if (!t || !Array.isArray(t.devices) || !Array.isArray(t.links)) { toast('No se pudo abrir: no es un laboratorio de RuteáLab', 'err'); return false; }
    const go = () => { this.openTopo(t); this.setMode('visual'); toast(`Laboratorio «${t.name || 'sin título'}» cargado`, 'ok'); };
    if (ask && this.topo.devices.length) modal('Abrir laboratorio', h('p', null, `Eso es un laboratorio guardado (${t.devices.length} equipos, ${t.links.length} cables), no la config de un equipo. ¿Lo abro? Reemplaza lo que tenés ahora en el lienzo (guardalo antes con «Guardar .json» si lo querés conservar).`), [{ label: 'Cancelar' }, { label: 'Abrir laboratorio', primary: true, onclick: go }]);
    else go();
    return true;
  }

  // ---------- espacio de trabajo ----------
  openTopo(topo) {
    closeAllDevWins(this); this.topo = topo; this._sim = null; this.simEvents = null; if (this.canvas) { this.canvas._lampReady = false; this.canvas.lampState = new Map(); } this.sel = null; this.selLink = null; this.lastRun = null;
    this.undoStack = [JSON.stringify(topo)]; this.redoStack = [];
    clear(this.root);
    this.titleEl = h('span', { class: 'title', title: 'Clic para renombrar', onclick: () => this.rename() }, topo.name);
    this.modesEl = h('div', { class: 'modes' });
    this.cableType = store.get('redlab.cable') || 'auto';
    this.connectBtn = h('button', { class: 'btn sm', title: 'Elegí el tipo de cable y después tocá los dos equipos (C repite el último)', onclick: (e) => this.cableMenu(e) }, '⟷ Cable');
    this.paintCableBtn();
    this.pduBtn = h('button', { class: 'btn sm', title: 'PDU simple: tocá el origen y después el destino; se prueba y queda guardado como escenario (P)', onclick: () => this.togglePdu() }, '✉ PDU');
    this.pdu = null;
    const file = h('input', { type: 'file', accept: '.json', class: 'hidden', onchange: (e) => this.loadFile(e.target.files[0]) });
    const bar = h('div', { class: 'lab-bar' },
      h('div', { class: 'grp' }, h('button', { class: 'btn sm home-btn', title: 'Volver al inicio de RuteáLab', onclick: () => { location.hash = '#inicio'; } }, '⌂ Inicio'), h('button', { class: 'btn sm ghost', onclick: () => this.showStart(), title: 'Volver a la pantalla de arranque del laboratorio (plantillas y modos)' }, '⟵'), this.titleEl),
      h('div', { class: 'grp' }, this.modesEl),
      h('div', { class: 'grp' }, h('button', { class: 'btn sm primary', title: 'Elegí entre todos los equipos, con buscador y filtros', onclick: () => this.palette() }, `＋ Equipo`), this.connectBtn, this.pduBtn),
      h('div', { class: 'grp' },
        h('button', { class: 'btn sm ghost', title: 'Agregar una nota de texto al lienzo', onclick: () => this.addNote() }, '✎ Nota'),
        h('button', { class: 'btn sm ghost', title: 'Agregar una zona para agrupar equipos (VLAN, rack, sector)', onclick: () => this.addZone() }, '▭ Zona'),
        h('button', { class: 'btn sm ghost', title: 'Ver equipos y enlaces en una tabla', onclick: () => { this.dockTab = 'table'; this.drawDock(); } }, '☰ Tabla'),
        h('button', { class: 'btn sm ghost fid-btn', title: 'Qué partes de RuteáLab están verificadas contra RouterOS y Linux reales, cuáles solo contra Packet Tracer, cuáles son aproximadas y cuáles no existen', onclick: () => showFidelity(this) }, '✓ ¿Qué tan real es?'),
        h('button', { class: 'btn sm ghost', title: 'Armaste lo mismo en Packet Tracer o en un equipo y dio distinto: contalo y se corrige', onclick: () => showReport(this) }, '⚑ Reportar diferencia')),
      h('div', { class: 'grp' },
        h('button', { class: 'btn sm ghost', title: 'Deshacer (Ctrl+Z)', onclick: () => this.undo() }, '↶'),
        h('button', { class: 'btn sm ghost', title: 'Rehacer (Ctrl+Y)', onclick: () => this.redo() }, '↷'),
        h('button', { class: 'btn sm', onclick: () => download(`${slug(this.topo.name)}.json`, JSON.stringify(this.topo, null, 2), 'application/json') }, 'Guardar .json'),
        h('button', { class: 'btn sm', onclick: () => file.click() }, 'Abrir'), file),
      h('div', { class: 'grp' },
        h('button', { class: 'btn sm ghost', title: 'Guía de todo lo que hay en RuteáLab', onclick: () => showGuide('lab') }, '¿Cómo se usa?'),
        this.sideBtn = h('button', { class: 'btn sm side-btn', title: 'Mostrar u ocultar el panel derecho (configuración del equipo, consola, importar)', onclick: () => this.setSide(!this.sideOpen) }), h('span', { class: 'theme-slot', 'data-theme-slot': '' })));
    this.body = h('div', { class: 'lab-body' });
    const cwrap = h('div', { class: 'canvas-wrap' });
    this.side = h('div', { class: 'side' });
    this.dock = h('div', { class: 'dock' });
    const grip = h('div', { class: 'dock-grip', title: 'Arrastrá para cambiar el alto', onpointerdown: (e) => {
      const y0 = e.clientY, h0 = this.dock.getBoundingClientRect().height;
      const mv = (ev) => { const v = Math.max(120, Math.min(innerHeight - 220, h0 - (ev.clientY - y0))); this.body.style.setProperty('--dock', v + 'px'); store.set('redlab.dockH', v); };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); this.canvas.render(); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    } });
    this.dock.append(grip);
    const dh = store.get('redlab.dockH'); if (dh) this.body.style.setProperty('--dock', dh + 'px');
    this.body.append(cwrap, this.side, this.dock);
    this.root.append(h('div', { class: 'lab' }, bar, this.body));
    window.dispatchEvent(new Event('rl:bars'));
    this.setSide(store.get('redlab.labSide') ?? 1, false);
    const needFit = !topo.view;
    this.canvas = new Canvas(cwrap, this);
    this.cons = new ConsolePane(this);
    this.buildDock();
    this.setMode(this.mode, true);
    this.canvas.render();
    const fitLater = () => { if (this.canvas.svg.getBoundingClientRect().width > 50) { if (needFit) this.canvas.fit(); else this.canvas.applyView(); } else setTimeout(fitLater, 60); };
    setTimeout(fitLater, 30);
    this.save();
  }
  sim() { if (!this._sim) this._sim = new Sim(this.topo); return this._sim; }
  changed({ from, layout, dev } = {}) {
    if (!layout) { this._sim = null; this.simEvents = null; }
    if (from === 'form') this.trackEq(dev);
    this.canvas.render();
    if (from !== 'form' && this.mode === 'visual') this.refreshSide();
    if (this.mode === 'console' && from !== 'console') this.cons.render();
    this.refreshDock();
    refreshDevWins(this, from);
    this.snapshot();
    this.save();
  }
  snapshot() { const j = JSON.stringify(this.topo); if (this.undoStack[this.undoStack.length - 1] !== j) { this.undoStack.push(j); if (this.undoStack.length > 60) this.undoStack.shift(); this.redoStack = []; } }
  undo() { if (this.undoStack.length < 2) return; this.redoStack.push(this.undoStack.pop()); this.restore(this.undoStack[this.undoStack.length - 1]); }
  redo() { const j = this.redoStack.pop(); if (!j) return; this.undoStack.push(j); this.restore(j); }
  restore(j) { closeAllDevWins(this); const t = JSON.parse(j); this.topo.devices = t.devices; this.topo.links = t.links; this.topo.name = t.name; this.topo.notes = t.notes || []; this.topo.zones = t.zones || []; this._sim = null; this.cons.syncTopo(this.topo); this.canvas.render(); this.refreshSide(); this.refreshDock(); this.save(); }
  save() { clearTimeout(this._st); this._st = setTimeout(() => store.set(KEY, this.topo), 300); }
  rename() { const i = h('input', { class: 'in', value: this.topo.name }); modal('Nombre del laboratorio', i, [{ label: 'Cancelar' }, { label: 'Guardar', primary: true, onclick: () => { this.topo.name = i.value.trim() || this.topo.name; this.titleEl.textContent = this.topo.name; this.save(); } }]); }

  // panel derecho desplegable
  setSide(open, persist = true) {
    this.sideOpen = open; if (persist) store.set('redlab.labSide', open ? 1 : 0);
    this.body.classList.toggle('side-closed', !open);
    this.sideBtn.textContent = open ? 'Panel ▸' : '◂ Panel'; this.sideBtn.classList.toggle('on', open);
    requestAnimationFrame(() => this.canvas?.render());
  }
  setMode(m, initial) {
    this.mode = m; store.set(KEY_MODE, m);
    clear(this.modesEl);
    for (const [k, v] of Object.entries(MODE_INFO)) this.modesEl.append(h('button', { class: k === m ? 'on' : '', onclick: () => this.setMode(k) }, { visual: 'Visual', import: 'Importar', console: 'Consola' }[k]));
    this.body.classList.toggle('console', m === 'console');
    if (m !== 'visual' && this.sideOpen === false) this.setSide(true, false); // la consola y el importador viven en el panel
    this.refreshSide();
    if (!initial) requestAnimationFrame(() => this.canvas.render());
  }
  refreshSide() {
    clear(this.side);
    if (this.mode === 'console') { this.side.append(this.cons.el); this.cons.render(); return; }
    if (this.mode === 'import') { this.side.append(this.importPane()); return; }
    const d = this.topo.devices.find((x) => x.id === this.sel);
    if (d) { this.side.append(deviceForm(this, d)); this.eqSnap(d); }
    else this.side.append(this.helpPane());
  }
  helpPane() {
    const n = this.topo.devices.length;
    return h('div', { class: 'pane' },
      h('h3', null, n ? 'Elegí un equipo' : 'Laboratorio vacío'),
      h('p', { class: 'muted' }, n ? 'Tocá un equipo en el lienzo para configurarlo. Lo que cambies acá se refleja al instante en las pruebas, la consola y la exportación.' : 'Agregá equipos con los botones de arriba, o cargá una plantilla desde el inicio (⟵).'),
      h('div', { class: 'sec' }, 'Atajos'),
      h('div', { class: 'kv' }, h('span', null, h('kbd', null, 'C')), 'conectar cable', h('span', null, h('kbd', null, 'Supr')), 'borrar el equipo seleccionado', h('span', null, 'doble clic'), 'abrir la ventana del equipo (Physical, Config, CLI…)', h('span', null, 'clic derecho'), 'menú del equipo o del cable', h('span', null, h('kbd', null, 'Ctrl'), '+', h('kbd', null, 'Z')), 'deshacer'),
      h('div', { class: 'sec' }, 'Flujo recomendado'),
      h('ol', { class: 'muted', style: { paddingLeft: '18px', margin: 0 } }, h('li', null, 'Armá la topología (o importá las configs reales).'), h('li', null, 'Revisá la pestaña Problemas.'), h('li', null, 'Corré la Matriz de alcance: muestra quién llega a quién.'), h('li', null, 'Simulá fallas: cables, ISP sin internet, ISP caído.'), h('li', null, 'Exportá la config y pegala en el equipo real.')));
  }

  // ---------- importar ----------
  importPane() {
    const ta = h('textarea', { class: 'in', placeholder: '/interface bridge\nadd name=bridge1 vlan-filtering=yes\n…\n\n— o —\n\nhostname SW-CORE\ninterface FastEthernet0/1\n switchport mode trunk\n…' , spellcheck: 'false' });
    const fmt = h('select', { class: 'in' }, h('option', { value: 'auto' }, 'Detectar automáticamente'), h('option', { value: 'ros' }, 'MikroTik RouterOS (.rsc / export)'), h('option', { value: 'ios' }, 'Cisco IOS / TP-Link (running-config)'));
    const target = h('select', { class: 'in' });
    const typeSel = h('select', { class: 'in' }, h('option', { value: 'router' }, 'Router'), h('option', { value: 'switch' }, 'Switch'), h('option', { value: 'ap' }, 'Access point'));
    const vendSel = h('select', { class: 'in' });
    const fillV = () => { clear(vendSel); for (const m of CATALOG.filter((x) => x.type === typeSel.value)) vendSel.append(h('option', { value: m.id }, `${m.label}${m.sub ? ' · ' + m.sub : ''}`)); };
    typeSel.onchange = fillV; fillV();
    const newBox = h('div', { class: 'frm' }, h('label', null, 'Tipo'), typeSel, h('label', null, 'Modelo'), vendSel);
    clear(target).append(h('option', { value: '' }, 'Equipo nuevo'), ...this.topo.devices.filter((d) => ['router', 'switch', 'ap'].includes(d.type)).map((d) => h('option', { value: d.id, selected: d.id === this.sel }, `Reemplazar config de ${d.name}`)));
    target.onchange = () => newBox.classList.toggle('hidden', !!target.value);
    newBox.classList.toggle('hidden', !!target.value);
    const out = h('div');
    const run = () => {
      const text = ta.value;
      if (!text.trim()) return toast('Pegá una configuración primero', 'err');
      if (/^\s*\{/.test(text)) { this.loadLabText(text, { ask: true }); return; }
      let f = fmt.value;
      if (f === 'auto') f = looksLikeRouterOS(text) ? 'ros' : looksLikeIOS(text) ? 'ios' : null;
      if (!f) return toast('No reconozco el formato: elegí MikroTik o Cisco en «Formato». Un laboratorio guardado (.json) se abre con «Abrir».', 'err');
      let d = this.topo.devices.find((x) => x.id === target.value);
      if (!d) {
        let type = typeSel.value, model = vendSel.value;
        const mm = byId.get(model);
        if (f === 'ros' && (type !== 'router' || mm?.vendor === 'cisco')) { type = 'router'; model = mm?.vendor === 'mikrotik' ? model : 'mt-rb4011'; }
        if (f === 'ios' && type === 'router' && mm?.vendor !== 'cisco') model = 'cs-generic';
        d = newDevice(this.topo, type, { model, ...autoPlace(this.topo, type) });
      } else { const keep = d.cfg; d.cfg = JSON.parse(JSON.stringify(keep)); const fresh = newDevice({ devices: [], links: [] }, d.type, { model: d.model, vendor: d.vendor, name: d.name }); d.cfg = fresh.cfg; }
      const I = f === 'ros' ? new RouterOS(this.topo, d) : new IOS(this.topo, d);
      if (f === 'ros' && d.vendor === 'cisco') toast('Ojo: importaste RouterOS sobre un Cisco', 'err');
      const r = I.importText(text);
      this.sel = d.id;
      this.changed({ from: 'import' });
      // lo que no entró se dice arriba y en rojo: un «Importado» a secas con líneas perdidas confunde
      // «se guarda pero no afecta la simulación» es información, no una línea perdida: va con los ajustes
      const info = r.warnings.filter((w) => /se guarda pero no afecta/.test(w)); const miss = r.warnings.filter((w) => !info.includes(w));
      const notes = [...(r.notes || []), ...info];
      const nw = miss.length; const MAXW = 200;
      clear(out).append(...[h('div', { class: 'result' }, h('span', { class: `st ${nw ? 'warn' : 'ok'}` }, nw ? 'Importado con avisos' : 'Importado'), h('span', null, `${d.name}: ${r.applied} líneas aplicadas`), nw ? h('b', { class: 'imp-miss' }, `${nw} sin aplicar`) : null),
        notes.length ? h('div', null, h('div', { class: 'sec' }, `Ajustes y avisos (${notes.length})`), h('ul', { class: 'muted imp-list' }, notes.map((w) => h('li', null, w)))) : null,
        nw ? h('div', null, h('div', { class: 'sec' }, `Líneas que no se aplicaron (${nw})`), h('p', { class: 'muted', style: { fontSize: '12px', margin: '0 0 4px' } }, 'El laboratorio quedó sin estas líneas: revisalas antes de confiar en la prueba.'),
          h('ul', { class: 'imp-list', role: 'list' }, miss.slice(0, MAXW).map((w) => h('li', null, w)), nw > MAXW ? h('li', null, `…y ${nw - MAXW} más`) : null)) : null,
        h('p', { class: 'muted', style: { fontSize: '12.5px' } }, 'Ahora conectá sus cables en el lienzo (botón ⟷ Cable o la consola lab> con "link") y probá.')].filter(Boolean));
      clear(target).append(h('option', { value: '' }, 'Equipo nuevo'), ...this.topo.devices.filter((x) => ['router', 'switch', 'ap'].includes(x.type)).map((x) => h('option', { value: x.id, selected: x.id === d.id }, `Reemplazar config de ${x.name}`)));
      newBox.classList.toggle('hidden', !!target.value);
    };
    const file = h('input', { type: 'file', accept: '.rsc,.txt,.cfg,.conf,.json', class: 'hidden', onchange: (e) => { const f0 = e.target.files[0]; if (!f0) return; const fr = new FileReader(); fr.onload = () => { if (/\.json$/i.test(f0.name) || /^\s*\{/.test(fr.result)) this.loadLabText(fr.result, { ask: true }); else ta.value = fr.result; }; fr.readAsText(f0); e.target.value = ''; } });
    return h('div', { class: 'pane' },
      h('h3', null, 'Importar configuración'),
      h('div', { class: 'sub' }, 'Traé la config de un equipo real y probala acá antes de tocar nada.'),
      h('div', { class: 'frm' }, h('label', null, 'Formato'), fmt, h('label', null, 'Destino'), target), newBox,
      h('div', { style: { margin: '8px 0' } }, ta),
      h('div', { class: 'pill-row' }, h('button', { class: 'btn primary', onclick: run }, 'Importar'), h('button', { class: 'btn', onclick: () => file.click() }, 'Desde archivo…'), file),
      out,
      h('div', { class: 'sec' }, 'Cómo sacar la config'),
      h('div', { class: 'kv' }, 'MikroTik', h('span', { class: 'mono' }, '/export  (o /export compact)'), 'Cisco', h('span', { class: 'mono' }, 'show running-config'), 'TP-Link', h('span', { class: 'mono' }, 'show running-config')),
      h('p', { class: 'muted', style: { fontSize: '12px' } }, 'Lo que el simulador no usa (usuarios, NTP, SNMP…) se guarda igual y vuelve a salir al exportar. Las contraseñas no se procesan: si las tiene el export, borralas antes de pegar si no querés que queden guardadas en este navegador.'));
  }

  // ---------- acciones ----------
  addDevice(type, vendor, model) {
    const d = newDevice(this.topo, type, { vendor, model, ...autoPlace(this.topo, type) });
    this.sel = d.id;
    if (this.mode !== 'visual' && this.mode !== 'console') this.setMode('visual');
    this.changed({});
    const r = this.canvas.svg.getBoundingClientRect(), v = this.canvas.view;
    const sx = d.x * v.k + v.x, sy = d.y * v.k + v.y;
    if (sx < 30 || sy < 60 || sx > r.width - 30 || sy > r.height - 30) this.canvas.fit();
    toast(`Agregado ${d.name}`, 'ok');
  }
  palette(cat = '') {
    let q = '', curCat = cat;
    const grid = h('div', { class: 'pal-grid' });
    const cats = h('div', { class: 'pal-cats' });
    const search = h('input', { class: 'in', placeholder: `Buscar entre ${CATALOG.length} equipos… (mikrotik, fortigate, cámara, NAS)`, oninput: () => { q = search.value.toLowerCase(); draw(); } });
    let close;
    const draw = () => {
      clear(cats).append(...[['', 'Todos'], ...CAT.map((c) => [c.id, c.name])].map(([id, name]) => h('button', { class: 'btn sm' + (curCat === id ? ' on' : ''), onclick: () => { curCat = id; draw(); } }, name)));
      clear(grid);
      const list = CATALOG.filter((m) => (!curCat || m.cat === curCat) && (!q || `${m.label} ${m.sub} ${m.id} ${m.cat}`.toLowerCase().includes(q)));
      list.forEach((m, i) => {
        const pic = svgEl('svg', { viewBox: '-46 -62 92 80' }, deviceIcon(m.role, m.role === 'internet' ? 1 : 1.15));
        grid.append(h('div', { class: 'pal-item', style: { animationDelay: `${Math.min(i * 18, 400)}ms` }, onclick: () => { close(); this.addDevice(m.type, m.vendor, m.id); } }, pic, h('b', null, m.label), h('span', null, m.sub || '')));
      });
      if (!list.length) grid.append(h('div', { class: 'empty' }, 'No hay equipos con ese nombre.'));
    };
    draw();
    close = modal('Agregar equipo', h('div', null, search, h('div', { style: { height: '8px' } }), cats, grid));
    document.querySelector('.modal')?.classList.add('palette');
    setTimeout(() => search.focus(), 40);
  }
  removeDevice(d) { modal(`Eliminar ${d.name}`, h('p', null, 'Se borran el equipo y sus cables.'), [{ label: 'Cancelar' }, { label: 'Eliminar', primary: true, onclick: () => { removeDevice(this.topo, d); if (this.sel === d.id) this.sel = null; this.changed({}); } }]); }
  // comandos equivalentes: guarda la config exportada del equipo seleccionado y anota lo que cambió
  eqSnap(d) { this._eqSnap = this._eqSnap || {}; try { this._eqSnap[d.id] = exportDevice(d); } catch { /* sin exportador */ } }
  trackEq(devId) {
    const d = this.topo.devices.find((x) => x.id === (devId || this.sel));
    if (!d || d.type === 'isp') return;
    this._eqSnap = this._eqSnap || {}; this.eqLog = this.eqLog || {};
    let now; try { now = exportDevice(d); } catch { return; }
    const diff = eqDiff(this._eqSnap[d.id] ?? now, now);
    this._eqSnap[d.id] = now;
    if (!diff.length) return;
    const log = (this.eqLog[d.id] = this.eqLog[d.id] || []);
    log.push(...diff); if (log.length > 120) log.splice(0, log.length - 120);
    this.renderEq?.(d);
    this.devWins?.get(d.id)?.paintEq();
  }
  select(id) { this.sel = id; this.selLink = null; this.canvas.render(); if (this.mode === 'visual' || (this.mode === 'import' && id)) this.refreshSide(); }
  selectLink(id) { this.selLink = id; this.canvas.render(); }
  togglePdu() {
    this.pdu = this.pdu ? null : { from: null };
    if (this.pdu) { this.canvas.connectFrom = null; this.connectBtn.classList.remove('on'); }
    this.pduBtn.classList.toggle('on', !!this.pdu);
    this.canvas.setHint(this.pdu ? 'PDU simple: tocá el equipo de origen (Esc cancela)' : '');
    if (!this.pdu) this.canvas.render();
  }
  pduClick(d) {
    const sim = this.sim();
    const ipOf = (x) => (x.type === 'pc' || x.type === 'server' ? sim.hostIp(x)?.ip : x.type === 'router' ? sim.routerAddrs(x)[0]?.ip : x.type === 'switch' || x.type === 'ap' ? x.cfg.svis.map((v) => v.address?.split('/')[0]).find(Boolean) : x.type === 'isp' ? x.cfg.clientIp : null);
    if (!this.pdu.from) {
      if (d.type === 'isp') { toast('Elegí como origen un equipo de tu red', 'err'); return; }
      if (!ipOf(d)) { toast(`${d.name} no tiene puertos funcionales (no tiene IP)`, 'err'); return; }
      this.pdu.from = d.id; this.canvas.setHint(`PDU simple: origen ${d.name}. Ahora tocá el destino`); this.sel = d.id; this.canvas.render(); return;
    }
    if (d.id === this.pdu.from) return;
    const dst = ipOf(d);
    if (!dst) { toast(`${d.name} no tiene puertos funcionales (no tiene IP)`, 'err'); return; }
    const x = addScenario(this, { src: this.pdu.from, dst, proto: 'icmp', port: 0 });
    runScenario(this, x, { animate: true });
    this.pdu = { from: null }; this.canvas.setHint('PDU simple: tocá otro origen o Esc para terminar');
    this.dockTab = 'test'; this.drawDock();
  }
  clickDevice(d) {
    if (this.pdu) return this.pduClick(d);
    if (this.canvas.connectFrom) return this.finishConnect(d);
    if (this.mode === 'console') { this.cons.open(d); this.sel = d.id; this.canvas.render(); return; }
    this.select(d.id);
  }
  paintCableBtn() { this.connectBtn.textContent = `⟷ Cable: ${cableById(this.cableType)?.short || 'Auto'}`; }
  cableMenu(e) {
    if (this.canvas.connectFrom) { this.toggleConnect(); return; }
    const r = e.currentTarget.getBoundingClientRect();
    this.closeMenu();
    const m = h('div', { class: 'ctx-menu cab-menu', style: { left: `${Math.min(r.left, innerWidth - 320)}px`, top: `${r.bottom + 4}px` } },
      h('div', { class: 'cab-h' }, 'Tipo de cable'),
      CABLES.map((c) => h('button', { class: (c.id === this.cableType ? 'on ' : '') + (c.disabled ? 'dis' : ''), title: c.hint, onclick: () => {
        if (c.disabled) { toast(c.hint); return; }
        this.closeMenu(); this.cableType = c.id; store.set('redlab.cable', c.id); this.paintCableBtn(); this.toggleConnect(true);
      } }, svgCable(c.id), h('span', null, h('b', null, c.label), h('small', null, c.hint)))));
    document.body.appendChild(m); this._menu = m;
    setTimeout(() => document.addEventListener('pointerdown', (ev) => { if (!m.contains(ev.target)) this.closeMenu(); }, { once: true }), 0);
  }
  toggleConnect(force) {
    if (force === true && this.canvas.connectFrom) this.canvas.connectFrom = null; this.canvas.connectFrom = this.canvas.connectFrom ? null : (this.sel || '__pick'); this.connectBtn.classList.toggle('on', !!this.canvas.connectFrom); if (this.canvas.connectFrom === '__pick') toast(`Cable ${cableById(this.cableType)?.label.toLowerCase() || ''}: tocá el primer equipo`); this.canvas.render(); }
  finishConnect(d) {
    const fromId = this.canvas.connectFrom;
    if (fromId === '__pick' || fromId === d.id) { this.canvas.connectFrom = d.id; this.canvas.render(); return; }
    const A = this.topo.devices.find((x) => x.id === fromId), B = d;
    this.canvas.connectFrom = null; this.connectBtn.classList.remove('on');
    const type = this.cableType, cab = cableById(type);
    if (type === 'console' || type === 'usb') return this.connectConsole(A, B, type);
    const fa = portsFor(A, type, freePorts(this.topo, A)), fb = portsFor(B, type, freePorts(this.topo, B));
    if (!fa.length || !fb.length) { const X = !fa.length ? A : B; toast(`${X.name} no tiene puertos libres para ${type === 'auto' ? 'un cable' : `cable ${cab.label.toLowerCase()}`}`, 'err'); this.canvas.render(); return; }
    const sa = h('select', { class: 'in' }, fa.map((p) => h('option', { value: p }, p)));
    const sb = h('select', { class: 'in' }, fb.map((p) => h('option', { value: p }, p)));
    const note = h('p', { class: 'cab-note' });
    const upd = () => {
      const m = type === 'auto' ? autoMedium(A, sa.value, B, sb.value) : type;
      const c = cableById(m); let t = `Cable: ${c.label}.`;
      if (m.startsWith('serial')) t += ` DCE (pone el reloj con clock rate): ${m === 'serial-dce' ? `${A.name} ${sa.value}` : `${B.name} ${sb.value}`}.`;
      if ((m === 'straight' || m === 'cross') && (m === 'cross') !== needsCross(A, B)) t += !autoMdix(A, sa.value) && !autoMdix(B, sb.value) ? ` Ojo: entre estos equipos va ${needsCross(A, B) ? 'cruzado' : 'directo'} y ninguno de los dos puertos tiene auto-MDIX: el enlace no va a levantar.` : ` Entre estos equipos va ${needsCross(A, B) ? 'cruzado' : 'directo'}, pero los puertos tienen auto-MDIX y se acomodan solos.`;
      note.textContent = t; note.classList.toggle('warn', /no va a levantar/.test(t));
    };
    sa.onchange = upd; sb.onchange = upd; upd();
    modal('Conectar cable', h('div', { class: 'frm' }, h('label', null, A.name), sa, h('label', null, B.name), sb, note), [{ label: 'Cancelar', onclick: () => this.canvas.render() }, { label: 'Conectar', primary: true, onclick: () => { try { const l = addLink(this.topo, A, sa.value, B, sb.value); l.medium = type === 'auto' ? autoMedium(A, sa.value, B, sb.value) : type; this.changed({}); } catch (e) { toast(e.message, 'err'); } } }]);
  }
  connectConsole(A, B, type) {
    const term = (d) => d.type === 'pc' || d.type === 'server';
    const [T, D] = term(A) && !term(B) ? [A, B] : term(B) && !term(A) ? [B, A] : [null, null];
    const what = type === 'usb' ? 'USB de consola' : 'de consola';
    if (!T) { toast(`El cable ${what} va de una PC o notebook al puerto de consola de un router o switch`, 'err'); this.canvas.render(); return; }
    this.topo.consoles = this.topo.consoles || [];
    const used = (d, p) => this.topo.consoles.some((c) => (c.a.dev === d.id && c.a.port === p) || (c.b.dev === d.id && c.b.port === p));
    const pt = portsFor(T, type).filter((p) => !used(T, p)), pd = portsFor(D, type).filter((p) => !used(D, p));
    if (!portsFor(T, type).length) { toast(`${T.name} no tiene puerto ${type === 'usb' ? 'USB' : 'RS-232'}`, 'err'); this.canvas.render(); return; }
    if (!portsFor(D, type).length) { toast(`${D.name} no tiene puerto ${what}${mgmtPorts(D).length ? ` (tiene: ${mgmtPorts(D).join(', ')})` : ''}`, 'err'); this.canvas.render(); return; }
    if (!pt.length || !pd.length) { toast(`${!pt.length ? T.name : D.name} ya tiene ese puerto ocupado`, 'err'); this.canvas.render(); return; }
    this.topo.consoles.push({ id: `c${Date.now().toString(36)}`, a: { dev: T.id, port: pt[0] }, b: { dev: D.id, port: pd[0] }, medium: type });
    this.changed({}); toast(`Listo: entrá desde ${T.name} → Desktop → Terminal`, 'ok');
  }
  closeMenu() { this._menu?.remove(); this._menu = null; }
  viewCenter() { const r = this.canvas.svg.getBoundingClientRect(), v = this.canvas.view; return { x: Math.round(((r.width / 2) - v.x) / v.k / 10) * 10, y: Math.round(((r.height / 2) - v.y) / v.k / 10) * 10 }; }
  addNote() { const c = this.viewCenter(); this.topo.notes = this.topo.notes || []; const n = { id: `n${Date.now().toString(36)}`, x: c.x, y: c.y, text: 'Nota: doble clic para editar' }; this.topo.notes.push(n); this.changed({ layout: true }); this.editNote(n); }
  addZone() { const c = this.viewCenter(); this.topo.zones = this.topo.zones || []; const z = { id: `z${Date.now().toString(36)}`, x: c.x - 160, y: c.y - 110, w: 320, h: 220, label: 'Zona', color: 'red' }; this.topo.zones.push(z); this.changed({ layout: true }); this.editZone(z); }
  editNote(n) { const i = h('textarea', { class: 'in', rows: 4 }, n.text); modal('Nota', i, [{ label: 'Borrar', onclick: () => { this.topo.notes = this.topo.notes.filter((x) => x !== n); this.changed({ layout: true }); } }, { label: 'Guardar', primary: true, onclick: () => { n.text = i.value.trim() || n.text; this.changed({ layout: true }); } }]); }
  editZone(z) {
    const i = h('input', { class: 'in', value: z.label });
    const c = h('select', { class: 'in' }, [['red', 'Rojo'], ['gray', 'Gris'], ['blue', 'Azul'], ['green', 'Verde'], ['amber', 'Ámbar']].map(([v, l]) => h('option', { value: v, selected: z.color === v }, l)));
    modal('Zona', h('div', { class: 'frm' }, h('label', null, 'Nombre (ej. VLAN 10 · Administración, Rack 1, Planta alta)'), i, h('label', null, 'Color'), c), [{ label: 'Borrar', onclick: () => { this.topo.zones = this.topo.zones.filter((x) => x !== z); this.changed({ layout: true }); } }, { label: 'Guardar', primary: true, onclick: () => { z.label = i.value.trim() || z.label; z.color = c.value; this.changed({ layout: true }); } }]);
  }
  menu(x, y, items) {
    this.closeMenu();
    const m = h('div', { class: 'ctx-menu', style: { left: `${Math.min(x, innerWidth - 220)}px`, top: `${Math.min(y, innerHeight - 40 * items.length)}px` } }, items.map((it) => (it === '-' ? h('hr') : h('button', { onclick: () => { this.closeMenu(); it.on(); } }, it.label))));
    document.body.appendChild(m); this._menu = m;
    setTimeout(() => document.addEventListener('pointerdown', (e) => { if (!m.contains(e.target)) this.closeMenu(); }, { once: true }), 0);
  }
  deviceMenu(d, x, y) {
    const items = [{ label: 'Abrir ventana (Physical · Config · CLI…)', on: () => this.openWindow(d) }, { label: 'Configurar en el panel', on: () => { this.setMode('visual'); this.setSide(true); this.select(d.id); } }, { label: 'Inspeccionar (puertos, ruteo, ARP, MAC)', on: () => inspect(this, d) }];
    if (d.type !== 'isp') items.push({ label: 'Abrir consola', on: () => this.openConsole(d) }, { label: 'Probar desde acá', on: () => this.setTestSource(d) }, { label: 'Exportar config', on: () => this.showExport(d) });
    if (['router', 'switch', 'ap'].includes(d.type)) items.push({ label: 'Importar config en este equipo', on: () => { this.sel = d.id; this.setMode('import'); } });
    if (d.type === 'isp') items.push('-', ...[['ok', 'Operativo'], ['noinet', 'Sin internet (enlace arriba)'], ['down', 'Caído']].map(([v, t]) => ({ label: (d.cfg.status === v ? '● ' : '○ ') + t, on: () => { d.cfg.status = v; this.changed({}); } })));
    items.push({ label: 'Conectar cable desde acá', on: () => { this.canvas.connectFrom = d.id; this.connectBtn.classList.add('on'); this.canvas.render(); } }, '-', { label: 'Eliminar', on: () => this.removeDevice(d) });
    this.menu(x, y, items);
  }
  linkMenu(id, x, y) {
    const l = this.topo.links.find((q) => q.id === id);
    const A = this.topo.devices.find((d) => d.id === l.a.dev), B = this.topo.devices.find((d) => d.id === l.b.dev);
    const why = this.sim().cableIssue(l);
    const alts = ['straight', 'cross', 'fiber', 'serial-dce', 'serial-dte'].filter((m) => m !== l.medium && portsFor(A, m, [l.a.port]).length && portsFor(B, m, [l.b.port]).length);
    this.menu(x, y, [
      ...(why ? [{ label: `⚠ ${why}`, on: () => {} }, '-'] : []),
      { label: l.up ? 'Desconectar cable (simular falla)' : 'Volver a conectar', on: () => { l.up = !l.up; this.changed({}); } },
      ...alts.map((m) => ({ label: `Cambiar a cable ${cableById(m).label.toLowerCase()}`, on: () => { l.medium = m; this.changed({}); } })),
      { label: 'Quitar cable', on: () => { this.topo.links = this.topo.links.filter((q) => q !== l); this.changed({}); } }]);
  }
  consoleMenu(id, x, y) {
    const c = (this.topo.consoles || []).find((q) => q.id === id); if (!c) return;
    const T = this.topo.devices.find((d) => d.id === c.a.dev);
    this.menu(x, y, [{ label: `Abrir la terminal de ${T?.name || 'la PC'}`, on: () => { if (T) this.openWindow(T); } }, { label: 'Quitar cable de consola', on: () => { this.topo.consoles = this.topo.consoles.filter((q) => q !== c); this.changed({}); } }]);
  }
  openWindow(d) { this.eqSnap(d); openDevWin(this, d); }
  inspectDev(d) { inspect(this, d); }
  openConsole(d) { if (d.type === 'isp') return; this.setMode('console'); this.cons.open(d); }
  showExport(d) { this.dockTab = 'export'; this.ui.exportDev = d.id; this.drawDock(); }
  setTestSource(d) { this.ui.testSrc = d.id; this.dockTab = 'test'; this.drawDock(); }
  onKey(e) {
    if (!this.topo || !this.root.isConnected || this.root.closest('.hidden')) return;
    const tag = document.activeElement?.tagName;
    if (/input|select|textarea/i.test(tag)) return;
    if (e.key === 'Escape') { this.canvas.connectFrom = null; this.connectBtn.classList.remove('on'); if (this.pdu) this.togglePdu(); this.closeMenu(); this.canvas.render(); }
    if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey) this.togglePdu();
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel) { const d = this.topo.devices.find((x) => x.id === this.sel); if (d) this.removeDevice(d); }
    if (e.key === 'c' || e.key === 'C') { if (!e.ctrlKey && !e.metaKey) this.toggleConnect(); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'z') { e.preventDefault(); this.undo(); }
    if ((e.ctrlKey || e.metaKey) && e.key === 'y') { e.preventDefault(); this.redo(); }
  }

  // ---------- pruebas ----------
  runTest(src, dst, opts = {}) {
    const sim = this.sim();
    const r = src === '@internet' ? sim.testFromInternet(dst, opts) : sim.test(src, dst, opts);
    r.srcDev = src === '@internet' ? 'internet' : src;
    r.label = `${src === '@internet' ? 'Internet' : this.topo.devices.find((d) => d.id === src)?.name} → ${dst}${opts.proto && opts.proto !== 'icmp' ? ` ${opts.proto}/${opts.port}` : ' (ping)'}`;
    r.params = { src, dst, proto: opts.proto || 'icmp', port: opts.proto && opts.proto !== 'icmp' ? Number(opts.port) || 0 : 0 };
    this.showRun(r, { animate: true });
    return r;
  }
  showRun(r, { animate, quiet } = {}) {
    this.lastRun = r;
    if (animate) this.canvas.animate(r);
    if (!quiet) { this.dockTab = 'test'; }
    if (!quiet || this.dockTab === 'test') this.drawDock();
    if (r.blockedBy && this.mode === 'visual' && this.sel === r.blockedBy.dev) this.refreshSide();
  }

  // ---------- dock ----------
  buildDock() { this.dockTab = this.dockTab || 'test'; this.drawDock(); }
  refreshDock() { this.drawDock(); }
  drawDock() {
    const d = this.dock; const grip = d.querySelector('.dock-grip'); clear(d); if (grip) d.append(grip);
    const probs = validate(this.topo, this.sim());
    const errs = probs.filter((p) => p.level === 'error').length, warns = probs.filter((p) => p.level === 'warn').length;
    const tabs = h('div', { class: 'dock-tabs' }, [['test', 'Pruebas'], ['sim', '⏱ Simulación'], ['matrix', 'Matriz de alcance'], ['probs', 'Problemas'], ['table', 'Tabla'], ['cmds', 'Comandos'], ['export', 'Exportar']].map(([k, t]) => h('button', { class: this.dockTab === k ? 'on' : '', onclick: () => { this.dockTab = k; this.drawDock(); } }, t, k === 'probs' && (errs || warns) ? h('span', { class: 'badge' + (errs ? '' : ' w') }, String(errs || warns)) : null)));
    const b = h('div', { class: 'dock-b' });
    d.append(tabs, b);
    if (this.dockTab === 'test') this.testTab(b);
    if (this.dockTab === 'matrix') this.matrixTab(b);
    if (this.dockTab === 'probs') this.probsTab(b, probs);
    if (this.dockTab === 'export') this.exportTab(b);
    if (this.dockTab === 'table') tableTab(this, b);
    if (this.dockTab === 'cmds') cmdLogTab(this, b);
    if (this.dockTab === 'sim') simTab(this, b);
    else if (this.simState) { this.simState.playing = false; clearTimeout(this.simState.timer); if (this._wasSim) clear(this.canvas.fxG); }
    this._wasSim = this.dockTab === 'sim';
  }
  testTab(b) {
    const t = this.topo;
    const srcs = t.devices.filter((x) => x.type !== 'isp');
    if (!srcs.length) { b.append(h('div', { class: 'empty' }, 'Agregá equipos para poder probar.')); return; }
    const src = h('select', { class: 'in', onchange: () => { this.ui.testSrc = src.value; } }, srcs.map((x) => h('option', { value: x.id, selected: x.id === this.ui.testSrc }, x.name)), t.devices.some((x) => x.type === 'isp') ? h('option', { value: '@internet', selected: this.ui.testSrc === '@internet' }, '🌐 Cliente en internet') : null);
    if (!this.ui.testSrc || (!srcs.some((x) => x.id === this.ui.testSrc) && this.ui.testSrc !== '@internet')) this.ui.testSrc = (srcs.find((x) => x.type === 'pc' || x.type === 'server') || srcs[0]).id;
    src.value = this.ui.testSrc;
    const sim = this.sim();
    const dl = h('datalist', { id: 'dl-dst' }, t.devices.flatMap((x) => { const ip = x.type === 'pc' || x.type === 'server' ? sim.hostIp(x)?.ip : null; return ip ? [h('option', { value: ip }, x.name)] : []; }), ['8.8.8.8', '1.1.1.1', 'example.com', 'google.com', ...t.devices.filter((x) => x.type === 'isp').map((x) => x.cfg.clientIp)].map((v) => h('option', { value: v })));
    const dst = h('input', { class: 'in', list: 'dl-dst', placeholder: 'IP, nombre o equipo', value: this.ui.testDst || '8.8.8.8', style: { width: '170px' } });
    const proto = h('select', { class: 'in', onchange: () => port.classList.toggle('hidden', proto.value === 'icmp') }, [['icmp', 'Ping (ICMP)'], ['tcp', 'TCP'], ['udp', 'UDP']].map(([v, l]) => h('option', { value: v, selected: v === (this.ui.testProto || 'icmp') }, l)));
    const port = h('input', { class: 'in' + ((this.ui.testProto || 'icmp') === 'icmp' ? ' hidden' : ''), placeholder: 'puerto', value: this.ui.testPort || '443', style: { width: '80px', minWidth: '60px' } });
    const go = () => {
      let target = dst.value.trim();
      const byName = findDev(t, target);
      if (byName && (byName.type === 'pc' || byName.type === 'server')) target = sim.hostIp(byName)?.ip || target;
      Object.assign(this.ui, { testSrc: src.value, testDst: dst.value.trim(), testProto: proto.value, testPort: port.value });
      if (!target) return;
      this.runTest(src.value, target, { proto: proto.value, port: Number(port.value) });
    };
    dst.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    b.append(h('div', { class: 'testbar' }, h('span', { class: 'muted' }, 'Desde'), src, h('span', { class: 'muted' }, 'hacia'), dst, dl, proto, port, h('button', { class: 'btn primary', onclick: go }, '▶ Probar')));
    const r = this.lastRun;
    if (r) {
      const st = { ok: ['ok', 'Llega y vuelve'], closed: ['closed', 'Llega, puerto cerrado'], fail: ['fail', 'No llega'] }[r.status] || ['fail', 'No llega'];
      b.append(h('div', { class: 'result' }, h('span', { class: `st ${st[0]}` }, st[1]), r.label ? h('span', { class: 'muted mono' }, r.label) : null, h('span', { class: 'why' }, r.reason)));
      const ul = h('ul', { class: 'trace' });
      for (const x of r.trace) ul.append(h('li', { class: x.level }, h('span', { class: 'ic' }, x.level === 'ok' ? '✓' : x.level === 'warn' ? '!' : '·'), h('span', { class: 'who' }, x.dev), h('span', null, x.msg)));
      if (!r.ok && r.status !== 'closed') ul.append(h('li', { class: 'err' }, h('span', { class: 'ic' }, '✕'), h('span', { class: 'who' }, 'Resultado'), h('span', null, r.reason)));
      b.append(ul);
      if (r.params) b.append(h('div', { style: { marginTop: '6px' } }, h('button', { class: 'btn sm', onclick: () => { const x = addScenario(this, r.params); x.expect = r.status === 'fail' ? 'fail' : 'ok'; runScenario(this, x); this.save(); this.drawDock(); toast('Guardado como escenario', 'ok'); } }, '＋ Guardar como escenario'), h('span', { class: 'muted', style: { fontSize: '12px', marginLeft: '8px' } }, 'queda con el resultado de ahora como "esperado"; después lo volvés a correr con un clic')));
    }
    scenariosSection(this, b);
    // estado WAN
    const routers = t.devices.filter((x) => x.type === 'router');
    const isps = t.devices.filter((x) => x.type === 'isp');
    if (isps.length) {
      const box = h('div', { class: 'wanbox' });
      for (const i of isps) box.append(h('div', { class: 'wan' }, h('b', null, i.name), ' ', h('select', { class: 'in', style: { width: 'auto', display: 'inline-block', padding: '1px 4px' }, onchange: (e) => { i.cfg.status = e.target.value; this.changed({}); } }, [['ok', 'operativo'], ['noinet', 'sin internet'], ['down', 'caído']].map(([v, l]) => h('option', { value: v, selected: i.cfg.status === v }, l)))));
      for (const R of routers) { const def = sim.routes(R).find((x) => x.dst === '0.0.0.0/0' && x.selected); box.append(h('div', { class: 'wan' + (def ? ' act' : '') }, h('b', null, R.name), ' sale por ', def ? `${def.iface} (vía ${def.gateway}, dist. ${def.distance})` : h('span', { style: { color: 'var(--err)' } }, 'ninguna ruta por defecto'))); }
      b.append(h('div', { class: 'sec' }, 'WAN y failover'), box);
    }
  }
  matrixTab(b) {
    const proto = h('select', { class: 'in', style: { width: 'auto' } }, [['icmp', 'Ping'], ['tcp', 'TCP'], ['udp', 'UDP']].map(([v, l]) => h('option', { value: v, selected: v === (this.ui.mProto || 'icmp') }, l)));
    const port = h('input', { class: 'in', value: this.ui.mPort || '445', style: { width: '80px', minWidth: '60px' } });
    const box = h('div');
    const calc = () => {
      this.ui.mProto = proto.value; this.ui.mPort = port.value;
      const m = this.sim().matrix({ proto: proto.value, port: Number(port.value) });
      clear(box);
      if (!m.rows.length) { box.append(h('div', { class: 'empty' }, 'No hay PCs ni servidores.')); return; }
      const tbl = h('table', { class: 'matrix' }, h('tr', null, h('th', null, h('span', { class: 'muted' }, 'origen ↓ / destino →')), m.cols.map((c) => h('th', { class: 'col' }, c.label))));
      let ok = 0, tot = 0;
      for (const r of m.rows) {
        const tr = h('tr', null, h('th', { style: { textAlign: 'right' } }, r.label, h('span', { class: 'muted mono', style: { fontWeight: 400 } }, ` ${r.ip || 'sin IP'}`)));
        for (const c of m.cols) {
          const cell = m.cells[`${r.id}|${c.id}`];
          if (cell.status !== 'self') { tot++; if (cell.status === 'ok') ok++; }
          tr.append(h('td', { class: cell.status, title: cell.status === 'self' ? '' : `${r.label} → ${c.label}: ${cell.reason}`, onclick: () => { if (cell.status !== 'self' && cell.dst) this.runTest(r.id, cell.dst, { proto: proto.value, port: Number(port.value) }); } }, { ok: '✔', fail: '✕', closed: '◐', self: '·' }[cell.status]));
        }
        tbl.append(tr);
      }
      box.append(h('div', { class: 'muted', style: { marginTop: '6px' } }, `${ok} de ${tot} combinaciones llegan. Tocá una celda para ver el camino y la regla que decide.`), tbl);
    };
    b.append(h('div', { class: 'testbar' }, h('span', { class: 'muted' }, 'Probar'), proto, port, h('button', { class: 'btn primary', onclick: calc }, 'Calcular matriz'), h('span', { class: 'muted' }, '✔ llega · ✕ no llega · ◐ llega pero el puerto está cerrado')), box);
    if (this.topo.devices.length) calc();
  }
  probsTab(b, probs) {
    if (!probs.length) { b.append(h('div', { class: 'empty' }, '✔ No se detectaron problemas. Igual corré la matriz de alcance para confirmar la política.')); return; }
    b.append(h('ul', { class: 'probs' }, probs.map((p) => h('li', { onclick: () => { if (p.devId) { this.setMode('visual'); this.select(p.devId); } } }, h('span', null, h('span', { class: `st ${p.level === 'error' ? 'fail' : p.level === 'warn' ? 'warn' : 'info'}` }, { error: 'error', warn: 'aviso', info: 'info' }[p.level])), h('div', null, p.msg, p.fix ? h('div', { class: 'fix' }, p.fix) : null)))));
  }
  exportTab(b) {
    const devs = this.topo.devices.filter((x) => x.type !== 'isp');
    if (!devs.length) { b.append(h('div', { class: 'empty' }, 'No hay equipos para exportar.')); return; }
    if (!devs.some((x) => x.id === this.ui.exportDev)) this.ui.exportDev = devs[0].id;
    const d = devs.find((x) => x.id === this.ui.exportDev);
    const text = exportDevice(d);
    const ext = d.type === 'router' && d.vendor !== 'cisco' ? 'rsc' : 'txt';
    const selEl = h('select', { class: 'in', style: { width: 'auto' }, onchange: (e) => { this.ui.exportDev = e.target.value; this.drawDock(); } }, devs.map((x) => h('option', { value: x.id, selected: x.id === d.id }, x.name)));
    b.append(h('div', { class: 'testbar', style: { marginBottom: '8px' } }, selEl,
      h('button', { class: 'btn sm', onclick: async () => toast((await copyText(text)) ? 'Copiado' : 'No se pudo copiar', 'ok') }, 'Copiar'),
      h('button', { class: 'btn sm', onclick: () => download(`${slug(d.name)}.${ext}`, text) }, `Descargar .${ext}`),
      h('button', { class: 'btn sm', onclick: () => download(`${slug(this.topo.name)}-configs.txt`, devs.map((x) => `######## ${x.name} ########\n${exportDevice(x)}\n`).join('\n')) }, 'Todo en un .txt'),
      h('span', { class: 'muted', style: { fontSize: '12px' } }, 'Revisá siempre antes de pegar en producción. En MikroTik, probá con Safe Mode (Ctrl+X).')),
      h('pre', { class: 'code' }, text));
  }
}
function slug(s) { return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'redlab'; }
export { INTERNET_ZONE, clone };

function heroWave() {
  const path = (amp, per, ph) => { let d = ''; for (let x = -10; x <= 1210; x += 10) d += `${x === -10 ? 'M' : 'L'}${x},${(45 + Math.sin((x / per) * Math.PI * 2 + ph) * amp).toFixed(1)}`; return d; };
  return svgEl('svg', { class: 'hero-wave', viewBox: '0 0 800 90', preserveAspectRatio: 'none' },
    svgEl('path', { class: 'w3', d: path(10, 200, 1) }), svgEl('path', { class: 'w2', d: path(18, 400, 2) }), svgEl('path', { class: 'w1', d: path(26, 400, 0) }));
}

// muestra del trazo de cada cable (mismo estilo que en el lienzo)
function svgCable(id) {
  const NS = 'http://www.w3.org/2000/svg'; const sv = document.createElementNS(NS, 'svg');
  sv.setAttribute('viewBox', '0 0 30 10'); sv.setAttribute('width', 30); sv.setAttribute('height', 10); sv.setAttribute('class', `cab-sw link m-${id}`);
  const ln = document.createElementNS(NS, 'line'); ln.setAttribute('class', 'ln'); ln.setAttribute('x1', 2); ln.setAttribute('y1', 5); ln.setAttribute('x2', 28); ln.setAttribute('y2', 5);
  sv.append(ln); return sv;
}
