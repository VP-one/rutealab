#!/usr/bin/env node
// Banco de pruebas diferencial: RuteáLab contra RouterOS real (MikroTik CHR) y Linux con FRRouting.
// Uso (como root):  node test/diff/run.mjs [--only texto] [--fuzz N] [--seed S] [--json salida.json]
import { writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { CASES } from './cases.mjs';
import { CASES_L2 } from './cases-l2.mjs';
import { CASES_MT } from './cases-mt.mjs';
import { chrImage } from './chr.mjs';
import { fuzzCases } from './fuzz.mjs';
import { runCase } from './compare.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const only = arg('--only'); const fuzz = Number(arg('--fuzz', 0)); const seed = Number(arg('--seed', Date.now() % 100000)); const out = arg('--json');
if (process.getuid && process.getuid() !== 0) { console.error('El banco necesita root (crea namespaces de red).'); process.exit(2); }

// los casos MikroTik necesitan la imagen del CHR (CHR_IMG); sin ella se saltean.
// En la CI eso sería dar verde sin haber probado contra RouterOS: con REQUIRE_CHR=1 la falta del CHR es un error.
if (!chrImage() && process.env.REQUIRE_CHR === '1') { console.error('REQUIRE_CHR=1 y no encuentro la imagen del CHR (CHR_IMG o test/diff/chr/chr-*.img): no se puede probar contra RouterOS.'); process.exit(2); }
if (!chrImage()) console.log(`AVISO: sin imagen del CHR, se saltean los ${CASES_MT.length} casos contra RouterOS.`);
const linuxCases = [...CASES, ...CASES_L2]; const mtCases = chrImage() ? CASES_MT : [];
let cases = [...linuxCases, ...mtCases].filter((c) => !only || c.name.toLowerCase().includes(only.toLowerCase()));
const fixedNames = new Set(cases.map((c) => c.name));
if (fuzz) cases = [...cases, ...fuzzCases(fuzz, seed)];
const results = [];
for (const c of cases) {
  process.stdout.write(`• ${c.name} … `);
  try {
    let r = await runCase(c);
    // los CHR corren emulados (sin KVM) y a veces una medición sale antes de tiempo (un traceroute que se corta en el
    // último salto, una dirección IPv6 que todavía no quedó válida): se repite UNA vez y queda anotado como reintento
    if (r.diffs?.length && c.name.startsWith('MikroTik')) { const r2 = await runCase(c); if (!r2.diffs.length) { r2.retried = r.diffs.length; r = r2; } }
    r.name = r.name || c.name;
    results.push(r);
    if (r.skipped) { console.log(`salteado\n    ${r.unsupported.join('\n    ')}`); continue; }
    console.log(r.diffs.length ? `✗ ${r.diffs.length} diferencias` : `✓ igual (${r.times.map((x) => (x / 1000).toFixed(1) + 's').join(', ')})${r.retried ? ` · al segundo intento (el primero dio ${r.retried} diferencias de tiempo)` : ''}`);
    for (const d of r.diffs) console.log(`    [${d.stage}] ${d.dev} · ${d.what}\n        RuteáLab: ${d.redlab}\n        Real:   ${d.real}`);
    for (const n of r.notes) console.log(`    nota [${n.stage}] ${n.dev} · ${n.what}\n        RuteáLab: ${n.redlab}\n        Real:   ${n.real}`);
    for (const w of r.warns) console.log(`    aviso del parser de RuteáLab: ${w}`);
  } catch (e) { console.log(`error: ${e.message}`); results.push({ name: c.name, error: e.message }); }
}
const bad = results.filter((r) => r.error || r.diffs?.length);
console.log(`\n${results.length} casos · ${results.filter((r) => r.diffs && !r.diffs.length && !r.skipped).length} iguales · ${bad.length} con diferencias o error · ${results.filter((r) => r.skipped).length} salteados${fuzz ? ` · semilla ${seed}` : ''}`);
if (out) writeFileSync(out, JSON.stringify({ seed, results }, null, 2));
// resumen de la última corrida completa (sin --only): lo usa la página para mostrar cuántas pruebas hay y cuándo se corrieron
if (!only) {
  const img = chrImage();
  let frr = null; try { frr = execSync('/usr/lib/frr/zebra --version', { encoding: 'utf8' }).match(/version ([\d.]+)/)?.[1] || null; } catch {}
  const done = results.filter((r) => !r.skipped && !r.error);
  // Los escenarios fijos y las topologías al azar se cuentan aparte: la página dice cuántos son de cada uno y contra qué
  const eq = (arr) => arr.filter((r) => !r.diffs.length).length;
  const fixed = done.filter((r) => fixedNames.has(r.name)); const random = done.filter((r) => !fixedNames.has(r.name));
  const mtNames = new Set(mtCases.map((c) => c.name));
  const sum = { date: new Date().toISOString().slice(0, 10), fixed: fixed.length, fixedEqual: eq(fixed), linux: fixed.filter((r) => !mtNames.has(r.name)).length, mikrotik: fixed.filter((r) => mtNames.has(r.name)).length,
    fuzz: random.length, fuzzEqual: eq(random), retried: done.filter((r) => r.retried).length, seed, chr: img ? img.match(/chr-([\d.]+)\.img/)?.[1] || null : null, frr };
  writeFileSync(new URL('./last-run.json', import.meta.url), JSON.stringify(sum, null, 2) + '\n');
}
process.exit(bad.length ? 1 : 0);
