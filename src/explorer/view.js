// Vista del explorador de protocolos: diagrama de escalera animado + decodificador byte a byte.
import { headerBox } from '../ui/headerbox.js';
import { h, s, clear, store } from '../ui/dom.js';
import { LESSONS, CATEGORIES } from './lessons.js';
import { hex } from '../packet/core.js';
import { SceneView } from './scene.js';
import { GUIDE, phasesOf, META } from './guide.js';
import { showGuide as showHowTo } from '../ui/guide.js';

export function explorerView(root, { initial } = {}) {
  let lesson = LESSONS.find((l) => l.id === initial) || LESSONS[0];
  let step = 0, playing = false, speed = 1, timer = null, anim = null;
  const cache = new Map();
  const pktOf = (L, i) => { const k = `${L.id}#${i}`; if (!cache.has(k)) cache.set(k, L.steps[i].pkt()); return cache.get(k); };

  const search = h('input', { class: 'search', placeholder: 'Buscar protocolo… (dns, vlan, tls)', oninput: () => renderList() });
  const list = h('div', { class: 'ex-list' });
  const main = h('div', { class: 'ex-main' });
  // en el celular el menú arranca cerrado y se abre como cajón encima del contenido
  const narrow = () => matchMedia('(max-width: 760px)').matches;
  const exEl = h('div', { class: 'ex' + (narrow() || store.get('redlab.sideClosed') ? ' side-closed' : '') });
  const sideIcon = () => (exEl.classList.contains('side-closed') ? '»' : '«');
  let protoBtn = null;
  const syncSide = () => { const c = exEl.classList.contains('side-closed'); sideBtn.textContent = sideIcon(); sideBtn.title = c ? 'Abrir el menú de protocolos' : 'Cerrar el menú de protocolos'; if (protoBtn) { protoBtn.classList.toggle('on', !c); protoBtn.title = sideBtn.title; } };
  const toggleSide = (force) => { const c = exEl.classList.toggle('side-closed', force); if (!narrow()) store.set('redlab.sideClosed', c); syncSide(); if (view === 'seq') setTimeout(drawLadder, 280); };
  const sideBtn = h('button', { class: 'icon-btn side-toggle', onclick: () => toggleSide() });
  syncSide();
  exEl.append(h('aside', { class: 'ex-side' }, h('div', { class: 'side-top' }, sideBtn, search), list), main);
  root.append(exEl);

  const openCats = new Set([lesson.cat]);
  function renderList() {
    clear(list);
    const q = search.value.trim().toLowerCase();
    for (const c of CATEGORIES) {
      const items = LESSONS.filter((l) => l.cat === c.id && (!q || (l.name + ' ' + l.title + ' ' + l.summary + ' ' + (GUIDE[l.id]?.que || '')).toLowerCase().includes(q)));
      if (!items.length) continue;
      const isOpen = !!q || openCats.has(c.id);
      list.append(h('button', { class: 'ex-cat' + (isOpen ? ' open' : ''), onclick: () => { openCats.has(c.id) ? openCats.delete(c.id) : openCats.add(c.id); renderList(); } }, h('span', { class: 'chev' }, '›'), c.name, h('span', { class: 'cnt' }, String(items.length))));
      const box = h('div', { class: 'ex-group' + (isOpen ? ' open' : '') });
      for (const l of items) box.append(h('div', { class: 'ex-item' + (l === lesson ? ' on' : ''), onclick: () => open(l) }, h('span', { class: 'dot' }), l.name));
      list.append(box);
    }
  }
  function open(l) { if (narrow() && !exEl.classList.contains('side-closed')) { exEl.classList.add('side-closed'); syncSide(); }
    lesson = l; openCats.add(l.cat); step = 0; stop(); try { history.replaceState(null, '', `#explorar-${l.id}`); } catch {} renderList(); renderMain(); }

  let capOpen = true, toggleCap = () => {}, openLayers = new Set();
  let ladderSvg, seqCap, phasesEl, openPh = new Set(), userPh = false, playBtn, scene, sceneBox, ladderBox, progress, hud, capBody, legendEl, segEl, view = 'red', seen = new Set();
  let secOpen = store.get('redlab.secOpen') || { pasos: true, dia: false, cap: true, dec: false };
  let fichaOpen = store.get('redlab.fichaIn') ?? false, panelOpen = store.get('redlab.panelIn') ?? false;
  let layerView = store.get('redlab.layerView') || 'fields';
  let challenge = store.get('redlab.challenge') ?? false, quizEl = null, score = { ok: 0, n: 0 }, quizBusy = false;
  let insp = {}, bytesOv;
  function renderMain() {
    clear(main);
    main.classList.add('full');
    scene?.destroy();
    stop();
    const L = lesson;
    const cat = CATEGORIES.find((c) => c.id === L.cat)?.name;
    const G = GUIDE[L.id] || {}, M = META[L.id] || [];
    ladderSvg = s('svg', { class: 'ladder' });
    phasesEl = h('div', { class: 'phases' }); openPh = new Set(); userPh = false;
    playBtn = h('button', { class: 'btn primary', onclick: toggle }, '▶ Reproducir');
    const speedSel = h('select', { class: 'in', 'aria-label': 'Velocidad de la animación', style: { width: 'auto' }, onchange: (e) => { speed = Number(e.target.value); if (scene) scene.speed = speed; } }, [['0.5', '0.5×'], ['1', '1×'], ['2', '2×']].map(([v, t]) => h('option', { value: v, selected: Number(v) === speed }, t)));
    sceneBox = h('div', { class: 'scene' + (view === 'red' ? '' : ' hidden') });
    seqCap = h('div', { class: 'seq-cap' });
    ladderBox = h('div', { class: 'ladder-box' + (view === 'seq' ? '' : ' hidden') }, h('div', { class: 'ladder-scroll' }, ladderSvg), seqCap);
    hud = h('div', { class: 'scene-hud' });
    progress = h('div', { class: 'progress' }, L.steps.map((_, i) => h('span', { title: `${i + 1}. ${L.steps[i].label}`, onclick: () => { stop(); go(i); } })));
    segEl = h('div', { class: 'seg' }, [['red', 'Red'], ['seq', 'Secuencia']].map(([k, t]) => h('button', { class: view === k ? 'on' : '', onclick: () => setView(k) }, t)));
    legendEl = h('div', { class: 'legend' });
    capBody = h('tbody');
    seen = new Set();
    // inspector repartido: capas en el panel, bytes en un visor sobre el simulador
    insp = { layers: h('div', { class: 'layers' }), hex: h('div', { class: 'hex' }), info: h('div', { class: 'finfo' }), info2: h('div', { class: 'finfo' }), sum: h('span', { class: 'muted mono' }) };
    bytesOv = h('div', { class: 'bytes-ov hidden' },
      h('div', { class: 'card-h' }, 'Bytes del paquete (hexadecimal)', h('span', { class: 'sp' }), h('span', { class: 'muted', style: { fontWeight: 500 } }, 'pasá el mouse por un byte para ver a qué campo pertenece'), h('button', { class: 'icon-btn sm', title: 'Cerrar', onclick: () => bytesOv.classList.add('hidden') }, '✕')),
      insp.hex, insp.info2);
    const relayout = () => setTimeout(() => { if (view === 'seq') drawLadder(); }, 320);
    // ficha superior
    const ficha = h('div', { class: 'ex-ficha' + (fichaOpen ? '' : ' closed') },
      h('div', { class: 'intro-b' }, h('span', { class: 'intro-k' }, '¿Qué es?'), h('p', null, G.que || L.summary)),
      h('div', { class: 'intro-b ej' }, h('span', { class: 'intro-k' }, 'Ejemplo cotidiano'), h('p', null, G.ej || '')),
      h('div', { class: 'intro-b meta' }, h('span', { class: 'intro-k' }, 'Ficha'),
        h('dl', null, h('dt', null, 'Capa'), h('dd', null, M[0] || '—'), h('dt', null, 'Viaja por'), h('dd', null, M[1] || '—'), h('dt', null, 'Estándar'), h('dd', null, M[2] || '—'), h('dt', null, 'Dónde lo ves'), h('dd', null, M[3] || '—')),
        h('details', { class: 'tech' }, h('summary', null, 'Explicación técnica'), h('p', null, L.summary))));
    const setFicha = (v) => { fichaOpen = v; store.set('redlab.fichaIn', v); ficha.classList.toggle('closed', !v); fichaBtn.classList.toggle('on', v); fichaBtn.lastChild.textContent = v ? '▴' : '▾'; };
    const fichaBtn = h('button', { class: 'btn sm drop' + (fichaOpen ? ' on' : ''), title: 'Qué es, ejemplo cotidiano y ficha técnica', onclick: () => setFicha(!fichaOpen) }, 'ⓘ Ficha ', h('span', { class: 'dchev' }, fichaOpen ? '▴' : '▾'));
    ficha.prepend(h('button', { class: 'icon-btn sm ficha-x', title: 'Cerrar la ficha', onclick: () => setFicha(false) }, '✕'));
    // panel lateral con secciones desplegables
    const SECS = [
      ['pasos', 'Paso a paso', phasesEl],
      ['dia', 'Para el día a día', L.tips?.length ? h('ul', { class: 'tips-ul' }, L.tips.map((t) => h('li', null, t))) : h('div', { class: 'empty' }, 'Sin notas para esta lección.')],
      ['cap', 'Captura de paquetes', h('div', null, h('div', { class: 'cap-hint muted' }, 'Se llena a medida que avanzás. Tocá una fila para ir a ese paso.'), h('table', { class: 'capture' }, h('thead', null, h('tr', null, ['N.º', 'Origen → destino', 'Proto', 'Info', 'B'].map((t) => h('th', null, t)))), capBody))],
      ['dec', 'Paquete decodificado', h('div', null, h('div', { class: 'dec-top' }, insp.sum, h('button', { class: 'btn sm', onclick: () => bytesOv.classList.toggle('hidden') }, '⌗ Ver bytes')), insp.layers, insp.info)],
    ];
    const panel = h('div', { class: 'stage-panel' });
    for (const [k, t, body] of SECS) {
      const b = h('div', { class: 'psec-b' }, body);
      const sec = h('div', { class: 'psec' + (secOpen[k] ? ' open' : ''), 'data-k': k },
        h('button', { class: 'psec-h', onclick: () => { secOpen[k] = !secOpen[k]; store.set('redlab.secOpen', secOpen); sec.classList.toggle('open', secOpen[k]); } }, h('span', { class: 'chev' }, '›'), t), b);
      panel.append(sec);
    }
    const body = h('div', { class: 'stage-body' + (panelOpen ? '' : ' nopanel') });
    const panelBtn = h('button', { class: 'btn sm drop' + (panelOpen ? ' on' : ''), title: 'Paso a paso, captura y paquete decodificado', onclick: () => { panelOpen = !panelOpen; store.set('redlab.panelIn', panelOpen); body.classList.toggle('nopanel', !panelOpen); panelBtn.classList.toggle('on', panelOpen); panelBtn.lastChild.textContent = panelOpen ? '▸' : '◂'; relayout(); } }, '◧ Panel ', h('span', { class: 'dchev' }, panelOpen ? '▸' : '◂'));
    quizEl = h('div', { class: 'quiz hidden' });
    score = { ok: 0, n: 0 };
    const chBtn = h('button', { class: 'btn sm drop' + (challenge ? ' on' : ''), title: 'Modo desafío: antes de cada paso te pregunta qué va a pasar (como "Challenge Me" de Packet Tracer)', onclick: () => { challenge = !challenge; store.set('redlab.challenge', challenge); chBtn.classList.toggle('on', challenge); score = { ok: 0, n: 0 }; if (!challenge) quizEl.classList.add('hidden'); } }, '🎯 Desafío');
    body.append(h('div', { class: 'stage-view' }, sceneBox, ladderBox, ficha, bytesOv, quizEl), h('div', { class: 'ctrls' }, h('button', { class: 'btn', onclick: () => { stop(); go(0); }, title: 'Inicio' }, '⏮'), h('button', { class: 'btn', onclick: () => { stop(); go(step - 1); } }, '◀'), playBtn, h('button', { class: 'btn', onclick: () => { stop(); next(); } }, '▶'), progress, speedSel), panel);
    const sim = h('div', { class: 'card stage-sim' },
      h('div', { class: 'scene-top' },
        h('button', { class: 'btn sm home-btn', title: 'Volver al inicio de RuteáLab', onclick: () => { location.hash = '#inicio'; } }, '⌂ Inicio'),
        protoBtn = h('button', { class: 'btn sm side-btn proto-btn', onclick: () => toggleSide() }, '☰ Protocolos'),
        h('div', { class: 'ex-titles' }, h('div', { class: 'kicker' }, cat), h('h1', null, L.title)),
        h('span', { class: 'sp' }), legendEl, segEl, chBtn, fichaBtn, panelBtn, h('button', { class: 'btn sm ghost', title: 'Guía de todo lo que hay en RuteáLab', onclick: () => showHowTo('explorar') }, '¿Cómo se usa?'), h('span', { class: 'theme-slot', 'data-theme-slot': '' })),
      body);
    main.append(h('div', { class: 'ex-full' }, sim));
    syncSide();
    window.dispatchEvent(new Event('rl:bars'));
    scene = new SceneView(sceneBox); scene.speed = speed; scene.topInset = 130; // lugar para el paso a paso de arriba
    sceneBox.append(hud);
    requestAnimationFrame(() => { scene.setLesson(L); drawLadder(); showStep(true); });
  }
  function setView(k) {
    view = k;
    segEl.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', (i === 0) === (k === 'red')));
    sceneBox.classList.toggle('hidden', k !== 'red'); ladderBox.classList.toggle('hidden', k !== 'seq');
    if (k === 'seq') { drawLadder(); showStep(false); } else { scene.setLesson(lesson); showStep(false); }
  }

  function drawLadder() {
    const L = lesson;
    clear(ladderSvg);
    const W = Math.max(560, Math.min(980, ladderBox.clientWidth || 760));
    const n = L.actors.length;
    const mx = Math.min(90, W / (n * 2));
    const xs = L.actors.map((_, i) => (n === 1 ? W / 2 : mx + (i * (W - 2 * mx)) / (n - 1)));
    const sc = ladderSvg.parentNode, cw = sc?.clientWidth || W, ch = sc?.clientHeight || 0;
    const top = 64, rowH = Math.max(38, Math.min(76, ch ? ((ch * W) / cw - top - 16) / L.steps.length : 38));
    const H = top + L.steps.length * rowH + 16;
    ladderSvg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    ladderSvg.append(s('defs', null, s('marker', { id: 'ah', viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, s('path', { d: 'M0,0 L10,5 L0,10 z', fill: 'context-stroke' }))));
    const colW = n === 1 ? W : (W - 2 * mx) / (n - 1);
    L.actors.forEach((a, i) => {
      const bw = Math.min(colW - 8, 150);
      const lines = wrap(a.label, Math.max(10, Math.floor(bw / 7)));
      ladderSvg.append(s('line', { class: 'life', x1: xs[i], y1: 46, x2: xs[i], y2: H - 6 }));
      ladderSvg.append(s('rect', { class: 'actor-box', x: xs[i] - bw / 2, y: 6, width: bw, height: 40, rx: 8 }));
      lines.slice(0, 2).forEach((ln, j) => ladderSvg.append(s('text', { class: 'actor-t', x: xs[i], y: lines.length > 1 ? 23 + j * 14 : 30, 'text-anchor': 'middle' }, ln)));
    });
    L.steps.forEach((st, i) => {
      const fi = L.actors.findIndex((a) => a.id === st.f), ti = L.actors.findIndex((a) => a.id === st.t);
      const y = top + i * rowH + 20;
      const x1 = xs[fi], x2 = xs[ti];
      ladderSvg.append(s('g', { class: 'row', 'data-i': i, onclick: () => { stop(); go(i); } },
        s('rect', { class: 'rowbg', x: 0, y: y - 22, width: W, height: rowH, fill: 'transparent' }),
        s('text', { class: 'num', x: 6, y: y + 4 }, String(i + 1)),
        s('line', { class: 'arrow', x1, y1: y, x2: x2 + (x2 > x1 ? -2 : 2), y2: y, 'marker-end': 'url(#ah)' }),
        s('text', { class: 'lbl', x: (x1 + x2) / 2, y: y - 6, 'text-anchor': 'middle' }, st.label)));
    });
    ladderSvg._geo = { xs, top, rowH };
  }
  function wrap(t, n) { const w = t.split(' '); const out = []; let cur = ''; for (const x of w) { if ((cur + ' ' + x).trim().length > n && cur) { out.push(cur); cur = x; } else cur = (cur + ' ' + x).trim(); } if (cur) out.push(cur); return out; }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  function go(i) { step = Math.max(0, Math.min(lesson.steps.length - 1, i)); return showStep(true); }
  async function next() { const n = step + 1; if (n >= lesson.steps.length) return; if (challenge && !(await askQuiz(n))) return; go(n); }
  // ---------- modo desafío ----------
  function shuffle(a) { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
  function quizFor(i) {
    const L = lesson, st = L.steps[i], p = pktOf(L, i);
    const name = (id) => L.actors.find((a) => a.id === id)?.label || id;
    const actors = L.actors.map((a) => a.label);
    const top = p.layers[p.layers.length - 1]?.short || '';
    const pool = ['HTTP', 'DNS', 'TCP', 'UDP', 'ARP', 'ICMP', 'DHCP', 'TLS', 'IPv4', 'Ethernet', 'SSH', 'NTP'];
    const kinds = [];
    if (actors.length > 1) kinds.push('from', 'to');
    if (top) kinds.push('top');
    const k = kinds[i % kinds.length];
    if (k === 'from') return { q: '¿Quién manda el próximo paquete?', ok: name(st.f), opts: shuffle([...new Set([name(st.f), ...shuffle(actors)])].slice(0, 4)), hint: 'Pensá quién tiene que hablar ahora para que la conversación avance.' };
    if (k === 'to') return { q: `${name(st.f)} manda un paquete. ¿A quién va dirigido?`, ok: name(st.t), opts: shuffle([...new Set([name(st.t), ...shuffle(actors.filter((a) => a !== name(st.f)))])].slice(0, 4)), hint: 'Mirá quién estaba esperando respuesta en el paso anterior.' };
    return { q: '¿Qué protocolo va arriba de todo en el próximo paquete?', ok: top, opts: shuffle([...new Set([top, ...shuffle(pool.filter((x) => x !== top))])].slice(0, 4)), hint: 'Es el que lleva el mensaje "útil"; los de abajo solo lo transportan.' };
  }
  function askQuiz(i) {
    if (quizBusy) return Promise.resolve(false);
    quizBusy = true;
    const Q = quizFor(i), phs = phasesOf(lesson), ph = phs.find((x) => i >= x.from && i <= x.to);
    return new Promise((res) => {
      let answered = false;
      const fb = h('div', { class: 'quiz-fb' });
      const done = (v) => { quizEl.classList.add('hidden'); quizBusy = false; res(v); };
      const opts = h('div', { class: 'quiz-opts' }, Q.opts.map((o) => {
        const b = h('button', { class: 'quiz-o', onclick: () => {
          if (answered) return; answered = true; score.n++;
          const good = o === Q.ok; if (good) score.ok++;
          opts.querySelectorAll('button').forEach((x) => x.classList.add(x.textContent === Q.ok ? 'right' : x === b ? 'wrong' : 'dim'));
          clear(fb).append(h('b', null, good ? '¡Bien!' : `Era: ${Q.ok}`), ' ', ph ? ph.simple[i - ph.from] : '', h('div', { class: 'quiz-act' }, h('span', { class: 'muted' }, `Aciertos: ${score.ok} de ${score.n}`), h('button', { class: 'btn primary', onclick: () => done(true) }, 'Ver el paso ▶')));
        } }, o);
        return b;
      }));
      clear(quizEl).append(
        h('div', { class: 'quiz-k' }, `🎯 Desafío · paso ${i + 1} de ${lesson.steps.length}`, h('span', { class: 'sp' }), h('button', { class: 'icon-btn sm', title: 'Salir del desafío por ahora', onclick: () => { stop(); done(false); } }, '✕')),
        h('div', { class: 'quiz-q' }, Q.q), opts,
        h('div', { class: 'quiz-act' }, h('button', { class: 'btn sm ghost', onclick: (e) => { e.target.replaceWith(h('span', { class: 'muted' }, '💡 ' + Q.hint)); } }, 'Pista'), h('button', { class: 'btn sm ghost', onclick: () => done(true) }, 'Saltar')),
        fb);
      quizEl.classList.remove('hidden');
    });
  }
  function toggle() { playing ? stop() : play(); }
  async function play() {
    playing = true; playBtn.textContent = '⏸ Pausa';
    if (step >= lesson.steps.length - 1) { step = 0; await showStep(true); await sleep(600 / speed); }
    while (playing) {
      if (step >= lesson.steps.length - 1) { stop(); break; }
      if (challenge) { const okGo = await askQuiz(step + 1); if (!okGo || !playing) break; }
      step++;
      await showStep(true);
      if (!playing) break;
      await sleep(650 / speed);
    }
  }
  function stop() { playing = false; if (playBtn) playBtn.textContent = '▶ Reproducir'; }

  function showStep(animate) {
    const L = lesson, st = L.steps[step];
    const p = pktOf(L, step);
    // escalera
    if (ladderSvg._geo) {
      ladderSvg.querySelectorAll('.row').forEach((g) => { const i = Number(g.dataset.i); g.setAttribute('class', 'row ' + (i < step ? 'done' : i === step ? 'cur' : 'fut')); });
      ladderSvg.querySelector('.pkt')?.remove();
      cancelAnimationFrame(anim);
      const { xs, top, rowH } = ladderSvg._geo;
      const fi = L.actors.findIndex((a) => a.id === st.f), ti = L.actors.findIndex((a) => a.id === st.t);
      const y = top + step * rowH + 20;
      const dot = s('circle', { class: 'pkt', r: 6, cx: xs[fi], cy: y });
      ladderSvg.append(dot);
      const t0 = performance.now(), dur = 650 / speed;
      const f = (t) => { const k = Math.min(1, (t - t0) / dur); const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; dot.setAttribute('cx', xs[fi] + (xs[ti] - xs[fi]) * e); if (k < 1) anim = requestAnimationFrame(f); };
      if (animate && view === 'seq') anim = requestAnimationFrame(f); else dot.setAttribute('cx', xs[ti]);
    }
    progress.querySelectorAll('span').forEach((x, i) => x.className = i < step ? 'done' : i === step ? 'cur' : '');
    const fa = L.actors.find((a) => a.id === st.f).label, ta = L.actors.find((a) => a.id === st.t).label;
    const phs = phasesOf(L); const cph = phs.find((x) => step >= x.from && step <= x.to);
    // Paso a paso arriba a la izquierda, horizontal y siempre visible: qué pasa, en simple y el detalle técnico, sin tener que tocar nada
    const fcH = factsOf(p);
    clear(hud).append(h('div', { class: 'hud-step' },
      h('div', { class: 'hud-k' }, h('span', { class: 'hud-n' }, `Paso ${step + 1}/${L.steps.length}`), cph ? h('b', null, cph.t) : null, h('span', { class: 'hud-dir mono' }, `${fa} → ${ta}`)),
      h('div', { class: 'hud-t' }, cph ? cph.simple[step - cph.from] : st.label),
      h('div', { class: 'hud-d' }, h('b', null, st.label), ' — ', st.text),
      h('div', { class: 'hud-f' }, fcH.slice(0, 6).map(([kk, v]) => h('span', null, h('i', null, kk), v)))));
    hud.classList.remove('pop'); void hud.offsetWidth; hud.classList.add('pop');
    clear(seqCap).append(
      h('div', { class: 'seq-k' }, h('b', null, `Paso ${step + 1} de ${L.steps.length}`), cph ? ` · ${cph.t}` : '', h('span', { class: 'seq-dir mono' }, `${fa} → ${ta}`)),
      h('div', { class: 'seq-t' }, cph ? cph.simple[step - cph.from] : st.label));
    seqCap.classList.remove('pop'); void seqCap.offsetWidth; seqCap.classList.add('pop');
    const fc = factsOf(p);
    clear(legendEl).append(...p.layers.map((l) => h('span', null, h('i', { style: { background: `var(--${l.color})` } }), l.short)));
    renderPhases(st, fc);
    renderInspector(p);
    addCapture(step, p, st);
    if (view === 'red' && scene) return scene.playStep(st, p, { animate });
    return sleep(animate ? 1100 / speed : 0);
  }
  function renderPhases(st, fc) {
    const L = lesson; const phs = phasesOf(L);
    const cur = phs.findIndex((x) => step >= x.from && step <= x.to);
    if (!userPh) { openPh = new Set([cur]); }
    else openPh.add(cur);
    clear(phasesEl);
    phs.forEach((ph, k) => {
      const isOpen = true; // todo el paso a paso a la vista, sin desplegar
      const state = k < cur ? 'done' : k === cur ? 'cur' : '';
      const body = h('div', { class: 'ph-b' + (isOpen ? '' : ' hidden') },
        h('p', { class: 'ph-ej' }, ph.ej),
        h('ol', { class: 'ph-steps', start: ph.from + 1 }, ph.simple.map((txt, j) => {
          const i = ph.from + j; const S = L.steps[i];
          return h('li', { class: i === step ? 'cur' : i < step ? 'done' : '' },
            h('span', { class: 'ph-txt' }, txt),
            i === step ? h('div', { class: 'tech-step' }, h('div', { class: 'tech-k' }, `Detalle técnico: ${S.label}`), h('p', null, S.text), h('div', { class: 'facts' }, fc.map(([kk, v], n) => h('div', { class: 'fact', style: { animationDelay: `${n * 50}ms` } }, h('span', null, kk), h('b', null, v))))) : null);
        })));
      const head = h('div', { class: `ph-h ${state}` },
        h('span', { class: 'ph-n' }, String(k + 1)), h('span', { class: 'ph-t' }, ph.t), h('span', { class: 'ph-c' }, `${ph.simple.length} ${ph.simple.length === 1 ? 'paso' : 'pasos'}`), h('span', { class: 'chev' }, '›'));
      if (isOpen) head.classList.add('open');
      phasesEl.append(h('div', { class: `ph ${state}` }, head, body));
    });
  }
  function factsOf(p) {
    const want = [['MAC origen', 'MAC orig.'], ['MAC destino', 'MAC dest.'], ['VLAN ID', 'VLAN'], ['IP origen', 'IP orig.'], ['IP destino', 'IP dest.'], ['TTL', 'TTL'], ['Límite de saltos', 'Hop limit'], ['Puerto origen', 'Puerto orig.'], ['Puerto destino', 'Puerto dest.'], ['Flags', 'Flags TCP']];
    const out = [];
    for (const [n, label] of want) {
      for (const L of p.layers) { const f = L.fields.find((x) => x.n === n); if (f) { let v = String(f.d); if (n === 'Flags') v = v.replace(/^0x\w+ /, ''); out.push([label, v.replace(/ \(.*\)$/, '')]); break; } }
    }
    out.push(['Tamaño', `${p.bytes.length} B`]);
    return out;
  }
  function addCapture(i, p, st) {
    const isNew = !seen.has(i); seen.add(i);
    const get = (n) => { for (const L of p.layers) { const f = L.fields.find((x) => x.n === n); if (f) return String(f.d).replace(/ \(.*\)$/, ''); } return null; };
    clear(capBody);
    for (const k of [...seen].sort((a, b) => a - b)) {
      const pk = pktOf(lesson, k), s2 = lesson.steps[k];
      const g2 = (n) => { for (const L of pk.layers) { const f = L.fields.find((x) => x.n === n); if (f) return String(f.d).replace(/ \(.*\)$/, ''); } return null; };
      const src = g2('IP origen') || g2('MAC origen') || g2('MAC del emisor') || g2('Dirección 2 (transmisor)') || '—';
      const dst = g2('IP destino') || g2('MAC destino') || g2('IP buscada') || g2('Dirección 1 (receptor)') || '—';
      const top = [...pk.layers].reverse().find((l) => !/cifrad|Datos|Carga/.test(l.name)) || pk.layers[pk.layers.length - 1];
      const color = top.color;
      capBody.append(h('tr', { class: (k === i ? 'cur' : '') + (k === i && isNew ? ' new' : ''), onclick: () => { stop(); go(k); } },
        h('td', null, String(k + 1)), h('td', { class: 'ep' }, h('div', null, src), h('div', { class: 'muted' }, '→ ' + dst)),
        h('td', { class: 'pr', style: { color: `var(--${color})` } }, top.short), h('td', { class: 'info' }, s2.label), h('td', { class: 'muted' }, String(pk.bytes.length))));
    }
  }

  // ---------- inspector ----------
  function renderInspector(p) {
    const info = clear(insp.info), info2 = clear(insp.info2);
    const hint = () => h('span', { class: 'muted' }, 'Pasá el mouse por un campo o un byte para ver qué es.');
    info.append(hint()); info2.append(hint());
    const owners = new Array(p.bytes.length).fill(null).map(() => []);
    const fieldEls = [];
    const byteEls = [], ascEls = [];
    p.layers.forEach((L, li) => L.fields.forEach((f, fi) => { const a = Math.floor(f.start / 8), b = Math.ceil((f.start + f.len) / 8) - 1; for (let i = a; i <= b && i < owners.length; i++) owners[i].push([li, fi]); }));
    const layersEl = clear(insp.layers);
    p.layers.forEach((L, li) => {
      const body = h('div', { class: 'layer-b' });
      body.append(h('div', { class: 'lv-seg' }, [['fields', 'Campos'], ['box', 'Encabezado']].map(([k, t]) => h('button', { class: layerView === k ? 'on' : '', title: k === 'box' ? 'Ver el encabezado dibujado como cajas, con la regla de bits (como en los RFC y en Packet Tracer)' : 'Ver la lista de campos', onclick: (e) => { e.stopPropagation(); layerView = k; store.set('redlab.layerView', k); renderInspector(p); } }, t))));
      if (layerView === 'box') body.append(headerBox(L, { onHover: (fi) => hl(li, fi), onLeave: unhl }));
      L.fields.forEach((f, fi) => {
        const el = h('div', { class: 'field' + (f.sub ? ' sub' : ''), style: { '--hl': `var(--${L.color})` }, onmouseenter: () => hl(li, fi), onmouseleave: unhl },
          h('span', { class: 'fn', title: f.n }, f.n),
          h('span', { class: 'fv' }, f.d, f.flags ? h('span', { class: 'flags' }, f.flags.map((x) => h('span', { class: x.on ? 'on' : '' }, x.n))) : null));
        fieldEls.push([li, fi, el]);
        if (layerView !== 'box') body.append(el);
      });
      const isOpen = openLayers.has(L.short);
      if (!isOpen) body.classList.add('hidden');
      const head = h('div', { class: 'layer-h' + (isOpen ? ' open' : ''), title: 'Tocá para ver los campos', onclick: () => { const o = body.classList.toggle('hidden'); head.classList.toggle('open', !o); o ? openLayers.delete(L.short) : openLayers.add(L.short); } }, h('span', { class: 'chev' }, '›'), h('span', { class: 'sw', style: { background: `var(--${L.color})` } }), L.name, h('span', { class: 'len' }, `${L.fields.length} campos · ${L.length} B`));
      layersEl.append(h('div', { class: 'layer', style: { animationDelay: `${li * 90}ms` } }, head, body));
    });
    const hexEl = clear(insp.hex);
    for (let r = 0; r < p.bytes.length; r += 16) {
      const row = h('div', { class: 'r' }, h('span', { class: 'off' }, hex(r, 4)));
      const bs = h('span'), as = h('span');
      for (let i = r; i < Math.min(r + 16, p.bytes.length); i++) {
        const own = owners[i][0];
        const color = own ? p.layers[own[0]].color : 'c7';
        const b = h('span', { class: 'b', style: { '--hl': `var(--${color})`, animationDelay: `${Math.min(i * 4, 700)}ms` }, onmouseenter: () => own && hl(own[0], own[1]), onmouseleave: unhl }, hex(p.bytes[i]));
        const ch = p.bytes[i] >= 32 && p.bytes[i] < 127 ? String.fromCharCode(p.bytes[i]) : '·';
        const a = h('span', { class: 'a', style: { '--hl': `var(--${color})` } }, ch);
        byteEls[i] = b; ascEls[i] = a;
        bs.append(b, i % 16 === 7 ? ' ' : '');
        as.append(a);
      }
      row.append(bs, as);
      hexEl.append(row);
    }
    function hl(li, fi) {
      unhl();
      const L = p.layers[li], f = L.fields[fi];
      const a = Math.floor(f.start / 8), b = Math.ceil((f.start + f.len) / 8) - 1;
      for (let i = a; i <= b; i++) { byteEls[i]?.classList.add('hl'); ascEls[i]?.classList.add('hl'); }
      fieldEls.find((x) => x[0] === li && x[1] === fi)?.[2].classList.add('hl');
      if (byteEls[a]) { const box = hexEl.getBoundingClientRect(), r = byteEls[a].getBoundingClientRect(); if (r.top < box.top || r.bottom > box.bottom) hexEl.scrollTop += r.top - box.top - 40; }
      const bitInfo = f.len % 8 || f.start % 8 ? bitsView(p.bytes, f) : null;
      const infoNodes = () => [h('div', null, h('b', null, f.n), h('span', { class: 'muted' }, `  ·  ${L.short} · ${f.len % 8 || f.start % 8 ? `bits ${f.start}–${f.start + f.len - 1}` : `bytes ${a}–${b}`} (${f.len % 8 ? f.len + ' bits' : f.len / 8 + ' B'})`)), h('div', { class: 'mono', style: { color: 'var(--tx)', marginTop: '2px', wordBreak: 'break-all' } }, f.d), f.info ? h('div', { style: { marginTop: '4px' } }, f.info) : L.info ? h('div', { class: 'muted', style: { marginTop: '4px' } }, L.info) : null, bitInfo && bitInfo.cloneNode(true)].filter(Boolean);
      clear(info).append(...infoNodes()); clear(info2).append(...infoNodes());
    }
    function unhl() { hexEl.querySelectorAll('.hl').forEach((x) => x.classList.remove('hl')); layersEl.querySelectorAll('.field.hl').forEach((x) => x.classList.remove('hl')); }
    insp.sum.textContent = `${p.bytes.length} bytes · ${p.layers.map((l) => l.short).join(' › ')}`;
  }
  function bitsView(bytes, f) {
    const a = Math.floor(f.start / 8), b = Math.ceil((f.start + f.len) / 8) - 1;
    const parts = [];
    for (let i = a; i <= b; i++) {
      let str = [];
      for (let k = 0; k < 8; k++) { const bit = (bytes[i] >> (7 - k)) & 1; const pos = i * 8 + k; str.push(pos >= f.start && pos < f.start + f.len ? h('i', null, String(bit)) : String(bit)); }
      parts.push(h('span', null, ...str), ' ');
    }
    return h('div', { class: 'bits' }, ...parts);
  }

  const onKey = (e) => {
    if (root.classList.contains('hidden') || /input|select|textarea/i.test(document.activeElement?.tagName)) return;
    if (e.key === 'ArrowRight') { stop(); next(); e.preventDefault(); }
    if (e.key === 'ArrowLeft') { stop(); go(step - 1); e.preventDefault(); }
    if (e.key === ' ') { toggle(); e.preventDefault(); }
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', () => { if (!root.classList.contains('hidden') && scene && view === 'seq') drawLadder(); });
  renderList();
  renderMain();
  return { open: (id) => { const l = LESSONS.find((x) => x.id === id); if (l) open(l); }, redraw: () => { drawLadder(); scene?.setLesson(lesson); showStep(false); } };
}
