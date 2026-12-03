// Consolas: lab> (topología) + una por equipo (RouterOS, IOS, Windows).
import { logCmd } from './tools.js';
import { termOut } from './termout.js';
import { h, clear } from '../../ui/dom.js';
import { RouterOS } from '../parsers/routeros.js';
import { IOS } from '../parsers/ios.js';
import { HostCLI, TopoCLI } from '../parsers/hostcli.js';
import { exportDevice } from '../engine/export.js';

export class ConsolePane {
  constructor(app) {
    this.app = app;
    this.sessions = [];
    this.active = null;
    this.el = h('div', { class: 'cons' });
    this.tabs = h('div', { class: 'cons-tabs' });
    this.term = h('div', { class: 'term', onclick: () => { if (!window.getSelection()?.toString()) this.input?.focus(); } });
    this.el.append(this.tabs, this.term);
    this.openTopo();
  }
  openTopo() {
    const app = this.app;
    const cli = new TopoCLI(app.topo, { sim: () => app.sim(), onChange: () => app.changed({ from: 'console' }), openDevice: (d) => this.open(d) });
    const s = { id: 'lab', label: 'lab', cli, log: [{ out: 'Consola de topología. Escribí help para ver los comandos (add, link, ping, matrix, wan…).', hint: true }], hist: [] };
    this.sessions.push(s); this.active = s;
  }
  open(d) { const s = this.session(d); if (!s) return; this.active = s; this.render(); }
  // Sesión de consola de un equipo (la comparten la pestaña Consola y la ventana del equipo)
  session(d) {
    let s = this.sessions.find((x) => x.id === d.id);
    if (!s) {
      const app = this.app;
      const opts = { sim: () => app.sim(), onChange: () => app.changed({ from: 'console' }) };
      let cli, banner;
      if (d.type === 'router' && d.vendor !== 'cisco') { cli = new RouterOS(app.topo, d, opts); banner = `RouterOS (simulado por RuteáLab) — ${d.name}\nProbá: /ip address print · /ip route print · /ip firewall filter print · /ping 8.8.8.8 · /export\nLos cambios impactan en el laboratorio al instante.`; }
      else if (d.type === 'router' || d.type === 'switch' || d.type === 'ap') { cli = new IOS(app.topo, d, opts); banner = `\n${d.name} — CLI estilo Cisco IOS${d.vendor === 'tplink' ? ' (también acepta "switchport general allowed vlan … tagged|untagged" y "switchport pvid" de TP-Link)' : ''}\nProbá: enable · show vlan brief · show ip interface brief · configure terminal`; }
      else if (d.type === 'pc' || d.type === 'server') { cli = new HostCLI(app.topo, d, opts); banner = `Microsoft Windows (simulado) — ${d.name}\nProbá: ipconfig /all · ping 8.8.8.8 · tracert example.com · nslookup example.com · help`; }
      else return null;
      cli.exporter = exportDevice;
      cli.hints = true; // explicación «↳» debajo de cada error
      s = { id: d.id, dev: d, cli, log: [{ out: banner, hint: true }], hist: [] };
      this.sessions.push(s);
    }
    return s;
  }
  close(s) { this.sessions = this.sessions.filter((x) => x !== s); if (this.active === s) this.active = this.sessions[0]; this.render(); }
  syncTopo(topo) {
    // al cargar otra topología se reinician las consolas
    this.sessions = []; this.openTopo(); this.sessions[0].cli.topo = topo; this.render();
  }
  render() {
    clear(this.tabs);
    for (const s of this.sessions) {
      if (s.dev && !this.app.topo.devices.includes(s.dev)) continue;
      this.tabs.append(h('button', { class: s === this.active ? 'on' : '', onclick: () => { this.active = s; this.render(); } }, s.dev ? s.dev.name : 'lab>', s.dev ? h('span', { class: 'x', onclick: (e) => { e.stopPropagation(); this.close(s); } }, '×') : null));
    }
    const sel = h('select', { class: 'in', style: { width: 'auto', marginLeft: 'auto', marginBottom: '4px', fontSize: '12px' }, onchange: (e) => { const d = this.app.topo.devices.find((x) => x.id === e.target.value); if (d) this.open(d); } }, h('option', { value: '' }, '+ abrir consola de…'), this.app.topo.devices.filter((d) => d.type !== 'isp').map((d) => h('option', { value: d.id }, d.name)));
    this.tabs.append(sel);
    this.drawTerm();
  }
  drawTerm() {
    const s = this.active;
    clear(this.term);
    if (!s) return;
    for (const e of s.log) {
      if (e.cmd != null) this.term.append(h('div', { class: 'out' }, h('span', { class: 'pr' }, e.prompt + ' '), h('span', { class: 'cmd' }, e.cmd)));
      if (e.out) this.term.append(termOut(e.out, 'out' + (e.hint ? ' hint' : '')));
    }
    const pr = h('span', { class: 'pr' }, s.cli.prompt());
    let hi = s.hist.length;
    this.input = h('input', { spellcheck: 'false', autocomplete: 'off', onkeydown: (ev) => {
      if (ev.key === 'Enter') { const v = this.input.value; this.input.value = ''; this.run(s, v); }
      else if (ev.key === 'ArrowUp') { hi = Math.max(0, hi - 1); this.input.value = s.hist[hi] ?? ''; ev.preventDefault(); }
      else if (ev.key === 'ArrowDown') { hi = Math.min(s.hist.length, hi + 1); this.input.value = s.hist[hi] ?? ''; ev.preventDefault(); }
      else if (ev.key === 'l' && ev.ctrlKey) { s.log = []; this.drawTerm(); ev.preventDefault(); }
    } });
    this.term.append(h('div', { class: 'line' }, pr, this.input));
    this.term.scrollTop = this.term.scrollHeight;
    setTimeout(() => this.input?.focus(), 0);
  }
  run(s, line) {
    const prompt = s.cli.prompt();
    if (line.trim()) s.hist.push(line);
    let out = '';
    s.cli.lastRun = null;
    try { out = s.cli.exec(line); } catch (e) { out = `error: ${e.message}`; }
    if (out === '\f') { s.log = []; this.drawTerm(); return; }
    s.log.push({ prompt, cmd: line, out });
    logCmd(this.app, s.dev || null, prompt, line);
    if (s.log.length > 400) s.log.splice(0, s.log.length - 400);
    // cambios de config por CLI
    if (!/^\s*(show|sh |ping|tracert|traceroute|ipconfig|nslookup|help|list|ports|matrix|wan|\/ping|\/tool|print)/i.test(line) && !/ print\s*$/.test(line)) this.app.changed({ from: 'console' });
    if (s.cli.lastRun) { s.cli.lastRun.srcDev = s.cli.lastRun.srcDev || s.dev?.id; this.app.showRun(s.cli.lastRun, { animate: true, quiet: true }); }
    this.drawTerm();
    this.app.onConsoleRun?.(s);
  }
}
