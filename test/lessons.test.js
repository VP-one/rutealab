import test from 'node:test';
import assert from 'node:assert';
import { LESSONS } from '../src/explorer/lessons.js';
test('todas las lecciones generan sus paquetes', () => {
  let n = 0;
  for (const L of LESSONS) {
    const ids = new Set(L.actors.map(a => a.id));
    for (const [i, s] of L.steps.entries()) {
      assert.ok(ids.has(s.f) && ids.has(s.t), `${L.id} paso ${i}: actor inválido ${s.f}->${s.t}`);
      const p = s.pkt();
      assert.ok(p.bytes.length > 0, `${L.id} paso ${i}`);
      for (const ly of p.layers) for (const f of ly.fields) assert.ok(f.start + f.len <= p.bytes.length * 8, `${L.id} ${ly.name} ${f.n} fuera de rango`);
      n++;
    }
  }
  console.log(LESSONS.length, 'lecciones,', n, 'paquetes');
});
import { GUIDE } from '../src/explorer/guide.js';
test('la guía cubre todas las lecciones y cada paso', () => {
  for (const L of LESSONS) {
    const g = GUIDE[L.id];
    assert.ok(g && g.que && g.ej, 'falta guía: ' + L.id);
    const n = g.phases.reduce((a, p) => a + p.s.length, 0);
    assert.equal(n, L.steps.length, `${L.id}: la guía tiene ${n} pasos y la lección ${L.steps.length}`);
  }
});
