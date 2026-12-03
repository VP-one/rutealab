// Mini-helpers de DOM sin dependencias
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  setAttrs(el, attrs);
  append(el, kids);
  return el;
}
const SVGNS = 'http://www.w3.org/2000/svg';
export function s(tag, attrs, ...kids) {
  const el = document.createElementNS(SVGNS, tag);
  setAttrs(el, attrs, true);
  append(el, kids);
  return el;
}
function setAttrs(el, attrs, isSvg) {
  if (!attrs) return;
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') isSvg ? el.setAttribute('class', v) : (el.className = v);
    else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, sv); else el.style[sk] = sv; } }
    else if (k === 'value' && !isSvg) el.value = v;
    else if (k === 'checked' && !isSvg) el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.appendChild(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
export function download(name, text, mime = 'text/plain') {
  let framed = true; try { framed = window.self !== window.top; } catch {}
  if (framed) {
    // dentro de un visor que bloquea descargas: mostrar el contenido para copiarlo
    const ta = h('textarea', { class: 'in', readonly: true, style: { minHeight: '320px' } }); ta.value = text;
    modal(name, h('div', null, h('p', { class: 'muted', style: { marginTop: 0 } }, 'Este visor no permite descargar archivos. Copiá el contenido y guardalo como ', h('b', null, name), ' (o abrí RuteáLab desde el archivo index.html para descargar directo).'), ta),
      [{ label: 'Cerrar' }, { label: 'Copiar', primary: true, onclick: () => { copyText(text).then((ok) => toast(ok ? 'Copiado' : 'No se pudo copiar', ok ? 'ok' : 'err')); return false; } }]);
    return;
  }
  const blob = new Blob([text], { type: mime + ';charset=utf-8' });
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
export async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: 0 } }); ta.value = t; document.body.appendChild(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch {} ta.remove(); return ok;
  }
}
export const store = {
  get(k, d = null) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
export function toast(msg, kind = 'info') {
  let host = document.getElementById('toasts');
  if (!host) { host = h('div', { id: 'toasts' }); document.body.appendChild(host); }
  const t = h('div', { class: `toast ${kind}` }, msg);
  host.appendChild(t);
  setTimeout(() => t.classList.add('out'), 2600);
  setTimeout(() => t.remove(), 3100);
}
export function modal(title, body, actions = []) {
  // Esc cierra la ventana de arriba de todo (si escribías en un buscador con texto, primero lo borra)
  const onKey = (e) => {
    if (e.key !== 'Escape' || [...document.querySelectorAll('.modal-back')].pop() !== back) return;
    const t = e.target; if (t && t.type === 'search' && t.value) { e.preventDefault(); t.value = ''; t.dispatchEvent(new Event('input', { bubbles: true })); return; }
    e.stopPropagation(); close();
  };
  const close = () => { back.remove(); document.removeEventListener('keydown', onKey, true); };
  document.addEventListener('keydown', onKey, true);
  const back = h('div', { class: 'modal-back', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onmousedown: (e) => { if (e.target === back) close(); } },
    h('div', { class: 'modal' },
      h('div', { class: 'modal-h' }, h('b', null, title), h('button', { class: 'icon-btn', onclick: close, title: 'Cerrar' }, '✕')),
      h('div', { class: 'modal-b' }, body),
      actions.length ? h('div', { class: 'modal-f' }, actions.map((a) => h('button', { class: a.primary ? 'btn primary' : 'btn', onclick: () => { if (a.onclick?.() !== false) close(); } }, a.label))) : null));
  document.body.appendChild(back);
  setTimeout(() => back.querySelector('input,select,textarea,button.primary')?.focus(), 30);
  return close;
}
