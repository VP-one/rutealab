import test from 'node:test';
import assert from 'node:assert';
import { CATALOG } from '../src/lab/catalog.js';
import { emptyTopology, newDevice, addLink } from '../src/lab/engine/model.js';
import { Sim } from '../src/lab/engine/sim.js';
import { exportDevice } from '../src/lab/engine/export.js';
import { TopoCLI } from '../src/lab/parsers/hostcli.js';
import { buildScene, shortestPath, SCENES } from '../src/explorer/scene.js';
import { LESSONS } from '../src/explorer/lessons.js';

test('todos los modelos del catálogo se crean, exportan y simulan', () => {
  const t = emptyTopology();
  for (const m of CATALOG) {
    const d = newDevice(t, m.type, { model: m.id });
    assert.equal(new Set(d.ports.map(p => p.name)).size, d.ports.length, m.id + ' puertos duplicados');
    assert.ok(exportDevice(d).length > 0, m.id);
  }
  new Sim(t);
  console.log(CATALOG.length, 'modelos');
});
test('lab> add por modelo', () => {
  const t = emptyTopology(); let sim = null;
  const cli = new TopoCLI(t, { sim: () => sim || (sim = new Sim(t)), onChange: () => { sim = null; } });
  assert.match(cli.exec('add mt-hap-ax3 R1'), /hAP ax³/);
  assert.match(cli.exec('add switch SW1 cs-2960'), /2960/);
  assert.match(cli.exec('add fg-60f FW1'), /FortiGate/);
  assert.match(cli.exec('models fortigate'), /fg-60f/);
  assert.match(cli.exec('add camera CAM1'), /Cámara/);
});
test('escenas: todas las lecciones tienen camino entre emisor y receptor', () => {
  for (const L of LESSONS) {
    assert.ok(SCENES[L.id], 'sin escena: ' + L.id);
    const sc = buildScene(L);
    for (const st of L.steps) { const p = shortestPath(sc, st.f, st.t); assert.equal(p[0], st.f); assert.equal(p[p.length - 1], st.t); for (let i = 0; i < p.length - 1; i++) assert.ok(sc.adj.get(p[i]).includes(p[i + 1]), `${L.id}: ${st.f}->${st.t} sin enlace`); }
  }
});
