// Encabezado dibujado como cajas, al estilo de los RFC y de "PDU Details" de Packet Tracer:
// una regla de 32 bits por fila y cada campo como una caja que ocupa sus bits.
import { h } from './dom.js';

const ROW = 32;

export function headerBox(L, { onHover, onLeave } = {}) {
  const base = L.offset * 8;
  const pieces = [];
  let row = 0, maxRow = 0;
  L.fields.forEach((f, fi) => {
    let s = f.start - base, left = f.len;
    if (left <= 0) return;
    // campos larguísimos (datos, certificados): una sola fila con el tamaño
    if (left > ROW * 4) {
      const r = Math.ceil(s / ROW);
      if (s % ROW) { pieces.push({ fi, row: Math.floor(s / ROW), col: s % ROW, span: ROW - (s % ROW), first: true, f }); }
      pieces.push({ fi, row: r, col: 0, span: ROW, first: !(s % ROW), f, big: true });
      maxRow = Math.max(maxRow, r);
      return;
    }
    let first = true;
    while (left > 0) {
      row = Math.floor(s / ROW);
      const col = s % ROW, take = Math.min(left, ROW - col);
      pieces.push({ fi, row, col, span: take, first, f, cont: !first });
      first = false; s += take; left -= take; maxRow = Math.max(maxRow, row);
    }
  });
  // las filas que quedaron después de un campo "grande" se compactan
  const usedRows = [...new Set(pieces.map((p) => p.row))].sort((a, b) => a - b);
  const rowIdx = new Map(usedRows.map((r, i) => [r, i]));
  const ruler = h('div', { class: 'hb-ruler' }, [0, 8, 16, 24].map((n) => h('span', { style: { gridColumn: `${n + 1} / span 8` } }, String(n))), );
  const grid = h('div', { class: 'hb-grid', style: { gridTemplateRows: `repeat(${usedRows.length}, minmax(34px, auto))` } },
    pieces.map((p) => {
      const sz = p.f.len >= 8 && p.f.len % 8 === 0 ? `${p.f.len / 8} B` : `${p.f.len} bit${p.f.len > 1 ? 's' : ''}`;
      const val = p.big ? `${p.f.n} · ${Math.ceil(p.f.len / 8)} bytes` : p.f.d;
      return h('div', {
        class: 'hb-cell' + (p.cont ? ' cont' : '') + (p.span <= 4 ? ' tiny' : ''),
        style: { gridRow: `${rowIdx.get(p.row) + 1}`, gridColumn: `${p.col + 1} / span ${p.span}`, '--hl': `var(--${L.color})` },
        title: `${p.f.n}: ${p.f.d} (${sz})${p.f.info ? '\n' + p.f.info : ''}`,
        onmouseenter: () => onHover?.(p.fi), onmouseleave: () => onLeave?.(),
      }, p.first || p.big ? [h('b', null, p.big ? p.f.n : p.f.n), p.span > 6 ? h('span', null, p.big ? `${Math.ceil(p.f.len / 8)} bytes` : val) : null] : h('span', { class: 'muted' }, '…'));
    }));
  return h('div', { class: 'hbox' }, ruler, grid);
}
