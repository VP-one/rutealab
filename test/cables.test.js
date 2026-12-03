import test from 'node:test';
import assert from 'node:assert';
import { cableProblem, autoMedium } from '../src/lab/engine/cables.js';

const R = { type: 'router', vendor: 'cisco', model: 'cs-2811', name: 'R1' };
const S = { type: 'switch', vendor: 'cisco', model: 'cs-2950', name: 'S1' };
const P = { type: 'pc', name: 'PC' };
const L = (medium, pa, pb) => ({ medium, a: { dev: 'a', port: pa }, b: { dev: 'b', port: pb } });

test('cables: directo/cruzado según tipo de equipo cuando no hay auto-MDIX (2811/2950 Fa)', () => {
  assert.equal(cableProblem(L('straight', 'Fa0/0', 'Fa0/1'), R, S), null);
  assert.match(cableProblem(L('cross', 'Fa0/0', 'Fa0/1'), R, S), /va directo/);
  assert.match(cableProblem(L('straight', 'Fa0/1', 'Fa0/2'), S, S), /va cruzado/);
  assert.equal(cableProblem(L('cross', 'Fa0/1', 'Fa0/2'), S, S), null);
});
test('cables: serial solo entre seriales y auto elige cruzado router↔PC', () => {
  assert.match(cableProblem(L('serial-dce', 'Fa0/0', 'Se0/0/0'), R, R), /serial/);
  assert.equal(autoMedium(R, 'Fa0/0', P, 'Fa0'), 'cross');
});
