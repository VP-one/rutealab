import { faviconSvg } from '../src/ui/brand.js';
// Dos salidas:
//  dist/         → para la web (Vercel): JS dividido (la portada carga liviana y el explorador y el laboratorio
//                   se bajan al abrirlos) y fuentes como archivos aparte, cacheables.
//  dist-single/  → un solo index.html autocontenido (fuentes y JS embebidos): funciona sin internet y es lo que
//                   se publica como artifact.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, rmSync, copyFileSync, readdirSync, statSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';

let rev = 'sin-git'; try { rev = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch {}
const BUILD = `${new Date().toISOString().slice(0, 10)} · ${rev}`;

// números de la portada, calculados acá para que la portada no tenga que cargar lecciones ni el motor
const { LESSONS } = await import('../src/explorer/lessons.js');
const { CATALOG } = await import('../src/lab/catalog.js');
const { TEMPLATES } = await import('../src/lab/templates.js');
const COUNTS = {
  lessons: LESSONS.length, steps: LESSONS.reduce((a, l) => a + l.steps.length, 0), devices: CATALOG.length,
  vendors: new Set(CATALOG.map((m) => m.vendor).filter((v) => v && v !== 'generic')).size, templates: TEMPLATES.length,
};
// última corrida completa del banco diferencial (test/diff/run.mjs la escribe): la portada muestra esos números
let BENCH = null; try { BENCH = JSON.parse((await import('node:fs')).readFileSync(new URL('../test/diff/last-run.json', import.meta.url), 'utf8')); } catch {}
const define = { __BUILD__: JSON.stringify(BUILD), __COUNTS__: JSON.stringify(COUNTS), __BENCH__: JSON.stringify(BENCH) };
const common = { entryPoints: ['src/main.js'], bundle: true, minify: true, target: ['es2020'], legalComments: 'none', define };

// Tipografías: Chakra Petch (títulos), IBM Plex Sans (texto), IBM Plex Mono (IPs, bytes, consola)
const FONTS = [
  ['Chakra Petch', 'chakra-petch', [600, 700]],
  ['IBM Plex Sans', 'ibm-plex-sans', [400, 500, 600, 700]],
  ['IBM Plex Mono', 'ibm-plex-mono', [400, 500, 600]],
];
const PRELOAD = ['ibm-plex-sans-latin-400-normal.woff2', 'chakra-petch-latin-700-normal.woff2']; // lo que se ve en la portada al abrir
const fontFiles = FONTS.flatMap(([fam, pkg, ws]) => ws.map((w) => ({ fam, w, file: `${pkg}-latin-${w}-normal.woff2`, path: `node_modules/@fontsource/${pkg}/files/${pkg}-latin-${w}-normal.woff2` })));
const face = (f, src) => `@font-face{font-family:"${f.fam}";font-style:normal;font-weight:${f.w};font-display:swap;src:url(${src}) format("woff2");}`;
const styles = readFileSync('src/ui/styles.css', 'utf8');

const fav = encodeURIComponent(faviconSvg());
const page = ({ head = '', css, body }) => `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="theme-color" content="#0a0a0b">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RuteáLab — protocolos y laboratorio de redes</title>
<meta name="description" content="RuteáLab: protocolos de red explicados paso a paso, byte a byte, y un laboratorio con Cisco, MikroTik y TP-Link para comprobar lo aprendido. Gratis y en el navegador.">
<meta property="og:title" content="RuteáLab — mirá cómo viaja un paquete">
<meta property="og:description" content="Protocolos de red explicados paso a paso y un laboratorio con Cisco, MikroTik y TP-Link para comprobar lo aprendido. Gratis, en el navegador.">
<meta property="og:type" content="website">
<meta property="og:url" content="https://rutealab.vercel.app/">
<meta property="og:site_name" content="RuteáLab">
<meta property="og:locale" content="es_AR">
<meta property="og:image" content="https://rutealab.vercel.app/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="RuteáLab: mirá cómo viaja un paquete. Laboratorio de redes con Cisco, MikroTik y TP-Link, probado contra RouterOS real y Linux con FRRouting.">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="https://rutealab.vercel.app/og.png">
<meta name="author" content="Valentino Eloy Peralta Lucentini">
<link rel="icon" href="data:image/svg+xml,${fav}">
${head}<style>${css}</style>
</head>
<body>
<div id="app"></div>
<noscript>RuteáLab necesita JavaScript.</noscript>
${body}
</body>
</html>`;

// ---------- dist/ (web) ----------
rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/fonts', { recursive: true });
const web = await build({ ...common, format: 'esm', splitting: true, outdir: 'dist/assets', entryNames: '[name]-[hash]', chunkNames: 'c-[hash]', metafile: true, write: true });
const entry = Object.entries(web.metafile.outputs).find(([, o]) => o.entryPoint === 'src/main.js')[0].replace(/^dist/, '');
const entryImports = web.metafile.outputs[`dist${entry}`].imports.filter((i) => i.kind === 'import-statement').map((i) => i.path.replace(/^dist/, ''));
for (const f of fontFiles) copyFileSync(f.path, `dist/fonts/${f.file}`);
const webHtml = page({
  head: [...PRELOAD.map((f) => `<link rel="preload" href="/fonts/${f}" as="font" type="font/woff2" crossorigin>`), ...entryImports.map((p) => `<link rel="modulepreload" href="${p}">`)].join('\n') + '\n',
  css: fontFiles.map((f) => face(f, `/fonts/${f.file}`)).join('') + styles,
  body: `<script type="module" src="${entry}"></script>`,
});
writeFileSync('dist/index.html', webHtml);
writeFileSync('dist/robots.txt', 'User-agent: *\nAllow: /\n');
// imagen para compartir el link (LinkedIn, WhatsApp…): la genera scripts/og-image.mjs
copyFileSync('static/og.png', 'dist/og.png');

// ---------- dist-single/ (un solo archivo) ----------
rmSync('dist-single', { recursive: true, force: true });
mkdirSync('dist-single', { recursive: true });
const one = await build({ ...common, format: 'iife', write: false });
const js = one.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const single = page({
  css: fontFiles.map((f) => face(f, `data:font/woff2;base64,${readFileSync(f.path).toString('base64')}`)).join('') + styles,
  body: `<script>${js}</script>`,
});
writeFileSync('dist-single/index.html', single);

const size = (d) => readdirSync(d, { recursive: true }).reduce((a, f) => { const p = `${d}/${f}`; return a + (statSync(p).isFile() ? statSync(p).size : 0); }, 0);
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
console.log(`dist/ ${kb(size('dist'))} (portada: ${kb(statSync('dist/index.html').size + statSync(`dist${entry}`).size + entryImports.reduce((a, p) => a + statSync(`dist${p}`).size, 0))} + fuentes)`);
console.log(`dist-single/index.html ${kb(single.length)} · ${BUILD} · ${createHash('sha1').update(single).digest('hex').slice(0, 8)}`);
