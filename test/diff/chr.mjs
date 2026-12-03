// MikroTik CHR (RouterOS real) en QEMU, manejado por la consola serie: para comparar RuteáLab contra RouterOS.
// Necesita qemu-system-x86_64 y la imagen del CHR (variable CHR_IMG o test/diff/chr/chr-*.img). Sin KVM tarda ~20 s en arrancar.
import { spawn, execSync } from 'node:child_process';
import net from 'node:net';
import { existsSync, readdirSync, rmSync } from 'node:fs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b[()][A-Z0-9]|\x1b[=>c78]|\r/g;
export const PASS = 'rutealab-banco'; // clave de la VM de pruebas (no es de nadie)

export function chrImage() {
  if (process.env.CHR_IMG && existsSync(process.env.CHR_IMG)) return process.env.CHR_IMG;
  for (const dir of [new URL('./chr/', import.meta.url).pathname]) {
    if (!existsSync(dir)) continue;
    const f = readdirSync(dir).find((x) => /^chr-.*\.img$/.test(x)); if (f) return `${dir.replace(/\/$/, '')}/${f}`;
  }
  return null;
}

export class Chr {
  /** taps: nombres de interfaces tap (ya creadas en el namespace ns) que van a ser ether1, ether2… */
  constructor({ ns, taps, id }) { this.ns = ns; this.taps = taps; this.id = id; this.buf = ''; this.sock = `/tmp/rl-chr-${id}.sock`; }

  async start() {
    const img = chrImage(); if (!img) throw new Error('no encuentro la imagen del CHR (CHR_IMG)');
    this.disk = `/tmp/rl-chr-${this.id}.qcow2`;
    rmSync(this.disk, { force: true }); rmSync(this.sock, { force: true });
    execSync(`qemu-img create -q -f qcow2 -b ${img} -F raw ${this.disk}`);
    const nics = this.taps.flatMap((t, i) => ['-netdev', `tap,id=n${i},ifname=${t},script=no,downscript=no`, '-device', `virtio-net-pci,netdev=n${i},mac=52:54:00:${String(this.id).padStart(2, '0')}:00:${String(i + 1).padStart(2, '0')}`]);
    const args = ['netns', 'exec', this.ns, 'qemu-system-x86_64', '-machine', 'accel=kvm:tcg', '-cpu', 'max', '-m', '256', '-smp', '1', '-drive', `file=${this.disk},if=virtio`, '-nographic', '-monitor', `unix:${this.sock}.mon,server,nowait`, '-serial', `unix:${this.sock},server,nowait`, ...(nics.length ? nics : ['-net', 'none'])];
    this.proc = spawn('ip', args, { stdio: 'ignore', detached: true });
    for (let i = 0; i < 50 && !existsSync(this.sock); i++) await sleep(100);
    this.c = net.createConnection(this.sock); this.c.on('data', (d) => { this.buf += d.toString('latin1'); }); this.c.on('error', () => {});
    await this.login();
  }
  async waitFor(re, ms = 60000, poke = true) {
    const t0 = Date.now(); let last = Date.now();
    while (Date.now() - t0 < ms) {
      const m = this.buf.replace(ANSI, '').match(re); if (m) return m;
      if (poke && Date.now() - last > 3000) { this.c.write('\r'); last = Date.now(); }
      await sleep(100);
    }
    throw new Error(`CHR ${this.id}: no apareció ${re} (últimos: ${JSON.stringify(this.buf.replace(ANSI, '').slice(-300))})`);
  }
  async login() {
    await this.waitFor(/Login: *$/, 240000);
    this.buf = ''; this.c.write('admin+ct250w9999h\r'); await this.waitFor(/Password: *$/, 20000, false);
    this.buf = ''; this.c.write('\r');
    // primer arranque: licencia y clave nueva obligatoria
    const m = await this.waitFor(/(\[Y\/n\]|new password>|\] [^\n]*> $)/, 30000, false);
    if (/Y\/n/.test(m[0])) { this.buf = ''; this.c.write('n\r'); await this.waitFor(/new password>/, 20000, false); }
    if (!/\] [^\n]*> $/.test(m[0])) {
      this.buf = ''; this.c.write(`${PASS}\r`); await this.waitFor(/repeat new password>/, 20000, false);
      this.buf = ''; this.c.write(`${PASS}\r`); await this.waitFor(/\] [^\n]*> $/, 30000, false);
    }
    this.prompt = true;
  }
  /** Ejecuta un comando de RouterOS y devuelve lo que imprimió (sin el eco ni el prompt). */
  async cmd(line, ms = 30000) {
    this.buf = ''; this.c.write(line + '\r');
    await this.waitFor(/\] [^\n]*> $/, ms, false);
    const out = this.buf.replace(ANSI, '').split('\n');
    return out.slice(1, -1).join('\n').trim();
  }
  /** Carga una config entera (estilo /export), línea por línea, juntando las que siguen con «\». */
  async load(text) {
    const lines = []; let cur = '';
    // «/ip address» + «add …» se manda como «/ip address add …» para que el prompt no cambie de sección
    let sec = '';
    for (const raw of text.split('\n')) {
      const l = raw.trimEnd(); if (!l || l.trim().startsWith('#')) continue;
      if (l.endsWith('\\')) { cur += l.slice(0, -1).trim() + ' '; continue; }
      const full = (cur + l.trim()).trim(); cur = '';
      if (/^\/[\w\- ]+$/.test(full) && !/ (add|set|remove|print|enable|disable)\b/.test(full)) { sec = full; continue; }
      lines.push(full.startsWith('/') ? full : `${sec} ${full}`);
    }
    const errs = [];
    for (const l of lines) { const o = await this.cmd(l); if (/failure|syntax error|bad command|bad parameter|invalid|expected|no such item|ambiguous/i.test(o)) errs.push(`${l} → ${o.split('\n')[0]}`); }
    return errs;
  }
  /** Enchufa o desenchufa la placa N (1 = ether1), como sacar el cable: RouterOS ve el enlace caído. */
  async setLink(k, up) {
    await new Promise((res) => { const m = net.createConnection(`${this.sock}.mon`); m.on('connect', () => { m.write(`set_link n${k - 1} ${up ? 'on' : 'off'}\n`); setTimeout(() => { m.destroy(); res(); }, 300); }); m.on('error', res); });
  }
  stop() { try { this.c?.destroy(); } catch {} try { process.kill(-this.proc.pid, 'SIGKILL'); } catch {} rmSync(this.disk, { force: true }); rmSync(this.sock, { force: true }); rmSync(`${this.sock}.mon`, { force: true }); }
}
