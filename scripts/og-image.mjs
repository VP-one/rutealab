// Genera static/og.png (1200×630) para compartir el link. Necesita playwright y una captura del laboratorio en /home/claude/og/lab.png.
// Uso: node scripts/og-image.mjs  (se corre a mano cuando cambia el diseño; el build solo copia el PNG)
import { chromium } from '/home/claude/.npm-global/lib/node_modules/playwright/index.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { logoParts } from '/home/claude/redlab/src/ui/brand.js';
const at = (o) => Object.entries(o).map(([k, v]) => k + '="' + v + '"').join(' ');
const logo = '<svg viewBox="0 0 48 48" width="64" height="64">' + logoParts({ color: '#E0263A', hole: '#0B0B0D' }).map(([t, a]) => '<' + t + ' ' + at(a) + '/>').join('') + '</svg>';
const lab = 'data:image/png;base64,' + readFileSync('/home/claude/og/lab.png').toString('base64');
const bench = JSON.parse(readFileSync('/home/claude/redlab/test/diff/last-run.json', 'utf8'));
const F = '/home/claude/redlab/dist/fonts/';
const s = 0.43;
const html = `<html><head><style>
@font-face { font-family: CP; src: url(file://${F}chakra-petch-latin-700-normal.woff2); font-weight: 700; }
@font-face { font-family: PS; src: url(file://${F}ibm-plex-sans-latin-400-normal.woff2); font-weight: 400; }
@font-face { font-family: PS; src: url(file://${F}ibm-plex-sans-latin-600-normal.woff2); font-weight: 600; }
@font-face { font-family: PM; src: url(file://${F}ibm-plex-mono-latin-500-normal.woff2); }
* { box-sizing: border-box; } body { margin: 0; }
.og { width: 1200px; height: 630px; position: relative; overflow: hidden; background: #0b0b0d; color: #f4f4f5; font-family: PS; }
.glow { position: absolute; inset: 0; background: radial-gradient(700px 420px at 85% 30%, rgba(224,38,58,.20), transparent 70%), radial-gradient(500px 300px at 0% 100%, rgba(224,38,58,.10), transparent 70%); }
.grid { position: absolute; inset: 0; background-image: radial-gradient(rgba(255,255,255,.07) 1px, transparent 1px); background-size: 22px 22px; }
.l { position: absolute; left: 64px; top: 58px; width: 520px; }
.brand { display: flex; align-items: center; gap: 14px; font: 700 34px CP; }
h1 { font: 700 62px/1.02 CP; margin: 40px 0 0; letter-spacing: -.5px; } h1 em { font-style: normal; color: #ff8a3d; }
p { font-size: 21px; line-height: 1.45; color: #b4b4bc; margin: 20px 0 0; }
.chips { display: flex; gap: 8px; margin-top: 22px; } .chips span { font: 500 15px PM; color: #d4d4d8; padding: 6px 11px; border: 1px solid #2e2e34; border-radius: 8px; background: #141417; }
.proof { position: absolute; left: 64px; bottom: 52px; display: flex; align-items: center; gap: 12px; font-size: 18px; color: #c9f7d6; padding: 11px 16px; border-radius: 12px; border: 1px solid rgba(34,197,94,.45); background: rgba(34,197,94,.09); }
.proof b { font: 700 24px CP; color: #22c55e; }
.url { position: absolute; right: 56px; bottom: 60px; font: 500 18px PM; color: #8c8c96; }
.frame { position: absolute; right: 48px; top: 70px; width: 600px; height: 372px; border-radius: 16px; overflow: hidden; border: 1px solid #2e2e34; box-shadow: 0 30px 80px rgba(0,0,0,.6), 0 0 0 6px rgba(255,255,255,.02); background: #0e0e11; }
.frame img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 40%; }
.bar { position: absolute; left: 0; right: 0; top: 0; height: 30px; background: #141417; border-bottom: 1px solid #26262b; z-index: 2; display: flex; align-items: center; gap: 7px; padding-left: 12px; }
.bar i { width: 10px; height: 10px; border-radius: 50%; background: #3a3a40; } .bar i:first-child { background: #e0263a; }
.frame .in { position: absolute; top: 30px; left: 0; right: 0; bottom: 0; overflow: hidden; }
</style></head><body><div class="og"><div class="glow"></div><div class="grid"></div>
<div class="l"><div class="brand">${logo}RuteáLab</div>
<h1>Mirá cómo viaja<br><em>un paquete</em></h1>
<p>Protocolos de red paso a paso, byte a byte, y un laboratorio para probar tu red antes de tocar los equipos.</p>
<div class="chips"><span>Cisco IOS</span><span>MikroTik</span><span>TP-Link</span><span>Gratis</span></div></div>
<div class="frame"><div class="bar"><i></i><i></i><i></i></div><div class="in"><img src="${lab}"></div></div>
<div class="proof"><b>✓</b> Probado contra equipos reales: RouterOS y Linux con FRRouting</div>
<div class="url">rutealab.vercel.app</div>
</div></body></html>`;
writeFileSync('/home/claude/og/og.html', html);
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
await p.goto('file:///home/claude/og/og.html'); await p.waitForTimeout(800);
await p.screenshot({ path: '/home/claude/og/og.png' }); await b.close();
