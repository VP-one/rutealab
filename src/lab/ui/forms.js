import { wgPublic, wgGenKey } from '../engine/wg.js';
import { c6, isIp6 } from '../engine/ip6.js';
// Formularios del modo visual: un editor por tipo de equipo, sobre el mismo modelo que usan CLI e importación.
import { h, clear, modal, toast } from '../../ui/dom.js';
import { renamePort, removeDevice } from '../engine/model.js';
import { modelLabel, isL3Switch } from '../catalog.js';
import { parseCidr, isIp, ip2n } from '../engine/ip.js';
import { ruleText } from '../parsers/routeros.js';
import { exportDevice } from '../engine/export.js';

// ---------- editor de tabla genérico ----------
// cols: { k, label, type: text|num|sel|chk|list|ro, opts, ph, w, get, set }
export function table(rows, cols, { onChange, add, reorder, rowClass, empty = 'Sin elementos', del = true } = {}) {
  const wrap = h('div', { class: 'tblwrap' });
  const draw = () => {
    clear(wrap);
    const tb = h('tbody');
    rows.forEach((r, i) => {
      const tr = h('tr', { class: rowClass?.(r, i) || (r.disabled ? 'dis' : '') });
      for (const c of cols) tr.append(h('td', { class: c.type === 'ro' ? 'ro' : '', style: c.w ? { width: c.w } : null }, cell(r, c, i)));
      if (reorder || del) tr.append(h('td', { class: 'act' },
        reorder ? h('button', { title: 'Subir', onclick: () => { if (i > 0) { [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; onChange(); draw(); } } }, '▲') : null,
        reorder ? h('button', { title: 'Bajar', onclick: () => { if (i < rows.length - 1) { [rows[i + 1], rows[i]] = [rows[i], rows[i + 1]]; onChange(); draw(); } } }, '▼') : null,
        del ? h('button', { title: 'Quitar', onclick: () => { rows.splice(i, 1); onChange(); draw(); } }, '✕') : null));
      tb.append(tr);
    });
    wrap.append(h('table', { class: 'tbl' }, h('thead', null, h('tr', null, cols.map((c) => h('th', null, c.label)), reorder || del ? h('th') : null)), tb));
    if (!rows.length) wrap.append(h('div', { class: 'empty' }, empty));
    if (add) wrap.append(h('button', { class: 'btn sm', style: { marginTop: '6px' }, onclick: () => { rows.push(add()); onChange(); draw(); } }, '+ Agregar'));
  };
  const cell = (r, c, i) => {
    const get = () => (c.get ? c.get(r) : r[c.k]);
    const set = (v) => { if (c.set) c.set(r, v); else if (v === '' || v == null) delete r[c.k]; else r[c.k] = v; onChange(); };
    if (c.type === 'ro') return String(c.get ? c.get(r, i) : r[c.k] ?? '');
    if (c.type === 'chk') return h('input', { type: 'checkbox', checked: !!get(), onchange: (e) => set(e.target.checked || undefined) });
    if (c.type === 'sel') { const opts = typeof c.opts === 'function' ? c.opts(r) : c.opts; const v = get() ?? ''; const list = opts.includes(v) || v === '' ? opts : [v, ...opts]; return h('select', { onchange: (e) => set(c.num ? Number(e.target.value) : e.target.value) }, list.map((o) => h('option', { value: o, selected: String(o) === String(v) }, o === '' ? '—' : o))); }
    if (c.type === 'num') return h('input', { value: get() ?? '', placeholder: c.ph || '', inputmode: 'numeric', onchange: (e) => set(e.target.value === '' ? undefined : Number(e.target.value)) });
    if (c.type === 'list') return h('input', { value: (get() || []).join(','), placeholder: c.ph || '', onchange: (e) => set(e.target.value.split(',').map((x) => x.trim()).filter(Boolean).map((x) => (c.numList ? Number(x) : x))) });
    const inp = h('input', { value: get() ?? '', placeholder: c.ph || '', list: c.dl || null, onchange: (e) => { const v = e.target.value.trim(); if (c.validate && v && !c.validate(v)) { e.target.classList.add('bad'); return; } e.target.classList.remove('bad'); set(v); } });
    return inp;
  };
  draw();
  return wrap;
}
const fld = (label, el) => [h('label', null, label), el];
const inp = (val, on, o = {}) => h('input', { class: 'in', value: val ?? '', placeholder: o.ph || '', onchange: (e) => on(e.target.value.trim()), ...o.attrs });
const sel = (val, opts, on) => h('select', { class: 'in', onchange: (e) => on(e.target.value) }, opts.map(([v, t]) => h('option', { value: v, selected: String(v) === String(val) }, t)));
const chk = (val, on, label) => h('label', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, h('input', { type: 'checkbox', checked: !!val, onchange: (e) => on(e.target.checked) }), label);
const sec = (t, ...extra) => h('div', { class: 'sec' }, t, h('span', { class: 'sp' }), ...extra);
const cidrOk = (v) => !!parseCidr(v) && v.includes('/');

export function deviceForm(app, d) {
  const root = h('div', { class: 'pane' });
  const ch = (opts) => app.changed({ from: 'form', ...opts });
  const typeLabel = { router: 'Router', switch: 'Switch', ap: 'Access point', pc: 'PC', server: 'Servidor', isp: 'Proveedor (ISP)' }[d.type];
  const vendorLabel = modelLabel(d) + (d.type === 'router' && d.vendor === 'generic' ? ' — se configura en lenguaje RouterOS como referencia' : '');
  root.append(
    h('h3', null, d.name, h('span', { class: 'st info' }, typeLabel)),
    h('div', { class: 'sub' }, vendorLabel),
    h('div', { class: 'pill-row dev-acts' },
      h('button', { class: 'btn sm primary', title: 'Ventana del equipo como en Packet Tracer: Physical, Config, CLI, Desktop…', onclick: () => app.openWindow(d) }, '▣ Abrir ventana'),
      h('button', { class: 'btn sm', title: 'Puertos, tabla de ruteo, ARP y MAC', onclick: () => app.inspectDev(d) }, '⌕ Inspeccionar'),
      d.type !== 'isp' ? h('button', { class: 'btn sm', onclick: () => app.openConsole(d) }, '⌨ Consola') : null,
      d.type !== 'isp' ? h('button', { class: 'btn sm', onclick: () => app.showExport(d) }, '⇪ Exportar config') : null,
      d.type !== 'isp' ? h('button', { class: 'btn sm', onclick: () => app.setTestSource(d) }, '▶ Probar desde acá') : null,
      h('button', { class: 'btn sm danger', onclick: () => app.removeDevice(d) }, 'Eliminar')),
  );
  const nameIn = inp(d.name, (v) => { if (!v) return; d.name = v; if (d.type === 'router') d.cfg.identity = v; else if (d.cfg.hostname !== undefined) d.cfg.hostname = v; ch({}); app.refreshSide(); });
  root.append(sec('General'), h('div', { class: 'frm' }, fld('Nombre', nameIn)));
  if (d.type === 'router') routerForm(app, d, root, ch);
  else if (d.type === 'switch' || d.type === 'ap') switchForm(app, d, root, ch);
  else if (d.type === 'pc' || d.type === 'server') hostForm(app, d, root, ch);
  else if (d.type === 'isp') ispForm(app, d, root, ch);
  if (d.type !== 'isp') {
    // Como "Equivalent IOS Commands" de Packet Tracer: lo que hacés con el formulario, escrito como comandos
    const box = h('div', { class: 'eq-box mono' });
    const dialect = d.type === 'router' && d.vendor !== 'cisco' ? 'RouterOS' : d.type === 'pc' || d.type === 'server' ? 'del sistema' : 'IOS';
    app.renderEq = (dd) => {
      if (dd.id !== d.id) return;
      clear(box);
      const log = app.eqLog?.[d.id] || [];
      if (!log.length) { box.append(h('div', { class: 'muted' }, `Cambiá algo en el formulario y acá aparecen los comandos ${dialect} equivalentes.`)); return; }
      box.append(...log.map((x) => h('div', { class: `eq-${x.k}` }, x.k === 'del' ? `quitado: ${x.t.trim()}` : x.t)));
      box.scrollTop = box.scrollHeight;
    };
    root.append(sec(`Comandos equivalentes (${dialect})`), box);
    app.renderEq(d);
  }
  return root;
}

// ---------- host ----------
function hostForm(app, d, root, ch) {
  const c = d.cfg; const sim = app.sim(); const ip = sim.hostIp(d);
  const live = h('div', { class: 'kv', style: { marginTop: '8px' } }, 'IP actual', ip ? `${ip.address}${c.mode === 'dhcp' ? ` (DHCP de ${ip.server})` : ''}` : (c.mode === 'dhcp' ? 'sin respuesta DHCP' : '—'), 'Gateway', ip?.gateway || '—', 'DNS', (ip?.dns || []).join(', ') || '—');
  const staticBox = h('div', { class: 'frm' + (c.mode === 'dhcp' ? ' hidden' : '') },
    ...fld('IP/prefijo', inp(c.address, (v) => {
      // Como Packet Tracer: si cargás solo la IP, completa la máscara de clase (A /8, B /16, C /24)
      if (v && /^\d+\.\d+\.\d+\.\d+$/.test(v.trim())) { const o = Number(v.split('.')[0]); const pf = o < 128 ? 8 : o < 192 ? 16 : 24; v = `${v.trim()}/${pf}`; toast(`Máscara de clase completada: /${pf}. Si tu red es otra (por ej. /24), corregila.`, 'ok'); }
      if (v && !cidrOk(v)) return toast('Formato: 192.168.1.10/24', 'err'); c.address = v; ch(); }, { ph: '192.168.1.10/24' })),
    ...fld('Gateway', inp(c.gateway, (v) => {
      if (v) {
        if (!/^\d+\.\d+\.\d+\.\d+$/.test(v.trim()) || v.split('.').some((x) => Number(x) > 255)) return toast('Gateway inválido: tiene que ser una IP (ej. 192.168.1.1)', 'err');
        const ip = parseCidr(c.address);
        if (ip && ip.prefix > 0 && ip.prefix < 32 && ((ip2n(v.trim()) >>> (32 - ip.prefix)) !== (ip2n(ip.ip) >>> (32 - ip.prefix)))) toast(`Ojo: ${v} no está en la misma red que ${c.address}. El equipo no va a poder llegar a su gateway.`, 'err');
      }
      c.gateway = v.trim(); ch(); }, { ph: '192.168.1.1' })),
    ...fld('DNS', inp((c.dns || []).join(', '), (v) => { c.dns = v.split(/[,\s]+/).filter(isIp); ch(); }, { ph: '192.168.1.1, 8.8.8.8' })));
  root.append(h('div', { class: 'frm', style: { marginTop: '6px' } },
    ...fld('Direccionamiento', sel(c.mode, [['dhcp', 'DHCP (automático)'], ['static', 'Estático']], (v) => { c.mode = v; staticBox.classList.toggle('hidden', v === 'dhcp'); ch(); })),
  ), staticBox, live,
  sec('IPv6 (opcional)'), h('div', { class: 'frm' },
    ...fld('Dirección IPv6', inp(c.ipv6 || '', (v) => { v = v.trim(); if (v && (!c6(v) || !v.includes('/'))) return toast('Formato: 2001:db8:1::10/64', 'err'); c.ipv6 = v; ch(); }, { ph: '2001:db8:1::10/64' })),
    ...fld('Gateway IPv6', inp(c.gw6 || '', (v) => { v = v.trim(); if (v && !isIp6(v)) return toast('Gateway IPv6 inválido', 'err'); c.gw6 = v; ch(); }, { ph: '2001:db8:1::1' }))),
  sec('Servicios que escucha'), h('div', { class: 'frm' },
    ...fld('Puertos TCP/UDP', inp((c.services || []).join(', '), (v) => { c.services = v.split(/[,\s]+/).map(Number).filter((x) => x > 0); ch(); }, { ph: '22, 80, 443' })),
    ...fld('Responde ping', chk(c.icmp !== false, (v) => { c.icmp = v; ch(); }, 'sí'))),
  sec('Pruebas rápidas'), h('div', { class: 'pill-row' },
    h('button', { class: 'btn sm', onclick: () => ip?.gateway && app.runTest(d.id, ip.gateway) }, 'Ping al gateway'),
    h('button', { class: 'btn sm', onclick: () => app.runTest(d.id, '8.8.8.8') }, 'Ping 8.8.8.8'),
    h('button', { class: 'btn sm', onclick: () => app.runTest(d.id, 'example.com', { proto: 'tcp', port: 443 }) }, 'HTTPS example.com')));
}

// ---------- ISP ----------
function ispForm(app, d, root, ch) {
  const c = d.cfg;
  root.append(h('div', { class: 'frm' },
    ...fld('Proveedor', inp(c.name, (v) => { c.name = v; ch(); })),
    ...fld('Entrega', sel(c.mode, [['dhcp', 'DHCP (IP automática)'], ['pppoe', 'PPPoE (usuario y clave)'], ['static', 'IP fija']], (v) => { c.mode = v; ch(); app.refreshSide(); })),
    ...fld('Red WAN', inp(c.network, (v) => { if (!cidrOk(v)) return toast('Formato: 198.51.100.0/30', 'err'); c.network = v; ch(); })),
    ...fld('Gateway del ISP', inp(c.gateway, (v) => { c.gateway = v; ch(); })),
    ...fld('IP del cliente', inp(c.clientIp, (v) => { c.clientIp = v; ch(); })),
    ...(c.mode === 'pppoe' ? fld('Usuario PPPoE', inp(c.pppoeUser, (v) => { c.pppoeUser = v; ch(); }, { ph: 'vacío = acepta cualquiera' })) : [])),
  sec('Estado del servicio (para probar el failover)'),
  h('div', { class: 'modes', style: { display: 'inline-flex' } }, [['ok', 'Operativo'], ['noinet', 'Enlace arriba, sin internet'], ['down', 'Caído']].map(([v, t]) => h('button', { class: c.status === v ? 'on' : '', onclick: () => { c.status = v; ch(); app.refreshSide(); } }, t))),
  h('p', { class: 'muted', style: { fontSize: '12px' } }, '"Sin internet" es el caso traicionero: el módem responde, el gateway responde, pero no hay salida. Solo un check-gateway recursivo (contra 8.8.8.8 u otro host externo) lo detecta.'));
}

// ---------- switch / AP ----------
function switchForm(app, d, root, ch) {
  const c = d.cfg;
  if (c.unmanaged) { root.append(h('div', { class: 'sec' }, 'Switch no administrable'), h('p', { class: 'muted' }, 'No tiene VLANs ni configuración: todos sus puertos están en la misma red y deja pasar las tramas tal como llegan (incluidas las etiquetadas). Si lo conectás a un troncal, solo verán la VLAN nativa los equipos que no etiquetan.')); return; }
  const tabs = ['Puertos', 'VLANs', 'Gestión', ...(isL3Switch(d) ? ['Capa 3'] : [])];
  let tab = tabs.includes(app.ui.swTab) ? app.ui.swTab : 'Puertos';
  const body = h('div');
  const bar = h('div', { class: 'subtabs' });
  const draw = () => {
    clear(bar); tabs.forEach((t) => bar.append(h('button', { class: t === tab ? 'on' : '', onclick: () => { tab = app.ui.swTab = t; draw(); } }, t)));
    clear(body);
    const vlanOpts = () => c.vlans.map((v) => v.id);
    if (tab === 'Puertos') {
      const rows = d.ports.map((p) => (c.ports[p.name] = c.ports[p.name] || { mode: 'access', access: 1 }));
      const cols = [{ label: 'Puerto', type: 'ro', get: (r, i) => d.ports[i].name }, { k: 'mode', label: 'Modo', type: 'sel', opts: ['access', 'trunk'] },
        { k: 'access', label: 'VLAN', type: 'num', w: '54px' }, { k: 'native', label: 'Nativa', type: 'num', w: '54px', ph: '1' }, { k: 'allowed', label: 'Permitidas', type: 'text', ph: 'all' }];
      if (d.type === 'ap') cols.push({ k: 'ssid', label: 'SSID', type: 'text' });
      if (d.vendor === 'cisco') cols.push({ k: 'protected', label: 'Prot.', type: 'chk' });
      cols.push({ k: 'shutdown', label: 'Apagado', type: 'chk' });
      const t = table(rows, cols, { onChange: () => { rows.forEach((r) => { if (r.mode === 'trunk') { r.native = r.native ?? 1; r.allowed = r.allowed ?? 'all'; } }); ch(); }, del: false });
      // edición masiva
      const rIn = h('input', { class: 'in', placeholder: d.vendor === 'tplink' ? '4-18' : '2-13', style: { width: '90px' } });
      const mSel = h('select', { class: 'in', style: { width: '90px' } }, h('option', { value: 'access' }, 'access'), h('option', { value: 'trunk' }, 'trunk'));
      const vIn = h('input', { class: 'in', placeholder: 'VLAN', style: { width: '70px' } });
      const apply = () => {
        const [a, b] = rIn.value.split('-').map(Number); if (!a) return;
        const nums = (n) => Number(String(n).split('/').pop().replace(/\D/g, ''));
        let k = 0;
        for (const p of d.ports) { const n = nums(p.name); if (n >= a && n <= (b || a)) { const pc = c.ports[p.name]; pc.mode = mSel.value; if (mSel.value === 'access') pc.access = Number(vIn.value) || 1; else { pc.native = pc.native ?? 1; pc.allowed = vIn.value || 'all'; } k++; } }
        if (!c.vlans.some((v) => v.id === Number(vIn.value)) && mSel.value === 'access' && Number(vIn.value)) c.vlans.push({ id: Number(vIn.value), name: `VLAN${vIn.value}` });
        ch(); draw(); toast(`${k} puertos actualizados`, 'ok');
      };
      body.append(h('div', { class: 'testbar', style: { marginBottom: '8px' } }, h('span', { class: 'muted' }, 'Rango'), rIn, mSel, vIn, h('button', { class: 'btn sm', onclick: apply }, 'Aplicar')), t);
    }
    if (tab === 'VLANs') body.append(table(c.vlans, [{ k: 'id', label: 'ID', type: 'num', w: '70px' }, { k: 'name', label: 'Nombre', type: 'text' }], { onChange: () => ch(), add: () => ({ id: (Math.max(1, ...c.vlans.map((v) => v.id)) + 10), name: '' }) }));
    if (tab === 'Gestión') {
      body.append(h('div', { class: 'frm' }, ...fld('Gateway por defecto', inp(c.defaultGateway, (v) => { c.defaultGateway = v; ch(); }, { ph: '192.168.10.1' }))),
        sec('Interfaces de gestión (SVI)'), table(c.svis, [{ k: 'vlan', label: 'VLAN', type: 'num', w: '70px' }, { k: 'address', label: 'IP/prefijo', type: 'text', ph: '192.168.10.2/24', validate: cidrOk }, { k: 'shutdown', label: 'Apagada', type: 'chk' }], { onChange: () => ch(), add: () => ({ vlan: 1, address: '' }) }),
        sec('Spanning-tree'), h('div', { class: 'frm' }, ...fld('Prioridad (todas las VLAN)', inp(c.stp?.prio?.[1] ?? '', (v) => { c.stp = c.stp || { prio: {}, off: [] }; const n = Number(v); for (const x of c.vlans) { if (n) c.stp.prio[x.id] = n; else delete c.stp.prio[x.id]; } ch(); }, { ph: '32768 (múltiplo de 4096)' }))),
        h('p', { class: 'muted' }, 'Gana la raíz la prioridad más baja; con todas iguales, la MAC más baja. Para una VLAN puntual: «spanning-tree vlan 10 priority 4096» en la consola.'));
    }
    if (tab === 'Capa 3') {
      c.routes = c.routes || [];
      body.append(h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!c.ipRouting, onchange: (e) => { c.ipRouting = e.target.checked; ch(); } }), ' Ruteo entre VLANs (ip routing)'),
        h('p', { class: 'muted' }, c.ipRouting ? 'Las SVI con IP son el gateway de cada VLAN y el switch rutea entre ellas como un router.' : 'Sin «ip routing» el switch solo usa sus SVI para gestión, como uno de capa 2.'),
        sec('SVI (interfaces de VLAN)'), table(c.svis, [{ k: 'vlan', label: 'VLAN', type: 'num', w: '70px' }, { k: 'address', label: 'IP/prefijo', type: 'text', ph: '10.0.10.1/24', validate: cidrOk }, { k: 'helper', label: 'DHCP relay (helper)', type: 'text', ph: 'IP del servidor' }, { k: 'shutdown', label: 'Apagada', type: 'chk' }], { onChange: () => ch(), add: () => ({ vlan: 1, address: '' }) }),
        sec('Rutas estáticas'), table(c.routes, [{ k: 'dst', label: 'Destino', type: 'text', ph: '0.0.0.0/0', validate: cidrOk }, { k: 'gateway', label: 'Gateway', type: 'text', ph: '10.255.0.1' }, { k: 'distance', label: 'Dist.', type: 'num', w: '60px', ph: '1' }], { onChange: () => ch(), add: () => ({ dst: '0.0.0.0/0', gateway: '', distance: 1 }) }),
        h('p', { class: 'muted' }, 'Puertos ruteados («no switchport»), OSPF, RIP, EIGRP y ACL se configuran desde la consola, igual que en el equipo real.'));
    }
  };
  draw();
  root.append(bar, body);
}

// ---------- router ----------
function routerForm(app, d, root, ch) {
  const c = d.cfg; const cisco = d.vendor === 'cisco';
  const tabs = cisco ? ['Interfaces', 'IP', 'Rutas', 'ACL', 'NAT', 'DHCP', 'DNS'] : ['Interfaces', 'Bridge', 'IP', 'Rutas', 'Firewall', 'NAT', 'DHCP', 'DNS', 'Listas'];
  let tab = tabs.includes(app.ui.rTab) ? app.ui.rTab : 'Interfaces';
  const bar = h('div', { class: 'subtabs' }); const body = h('div');
  const ifaces = () => [...d.ports.map((p) => p.name), ...c.bridges.map((b) => b.name), ...c.vlans.map((v) => v.name), ...c.pppoe.map((p) => p.name)];
  const dlId = `dl-${d.id}`;
  const dl = h('datalist', { id: dlId }, ifaces().map((n) => h('option', { value: n })));
  const sim = app.sim();
  const draw = () => {
    clear(bar); tabs.forEach((t) => bar.append(h('button', { class: t === tab ? 'on' : '', onclick: () => { tab = app.ui.rTab = t; draw(); } }, t)));
    clear(body); body.append(dl);
    if (tab === 'Interfaces') {
      const rows = d.ports.map((p) => ({ name: p.name, _p: p }));
      body.append(sec('Puertos físicos'), table(rows, [
        { k: 'name', label: 'Nombre', type: 'text', set: (r, v) => { if (v && v !== r.name) { renamePort(app.topo, d, r.name, v); r.name = v; } } },
        { label: 'Estado', type: 'ro', get: (r) => (sim.ifaceRunning(d, r.name) ? 'running' : '—') },
        { label: 'Deshab.', type: 'chk', get: (r) => c.ifaces[r.name]?.disabled, set: (r, v) => { c.ifaces[r.name] = c.ifaces[r.name] || {}; c.ifaces[r.name].disabled = !!v; } },
        { label: 'Comentario', type: 'text', get: (r) => c.ifaces[r.name]?.comment, set: (r, v) => { c.ifaces[r.name] = c.ifaces[r.name] || {}; c.ifaces[r.name].comment = v; } },
      ], { onChange: () => ch(), del: false }));
      body.append(sec(cisco ? 'Subinterfaces 802.1Q' : 'Interfaces VLAN'), table(c.vlans, [
        { k: 'name', label: 'Nombre', type: 'text', ph: cisco ? 'Gi0/0.10' : 'vlan10' }, { k: 'vlanId', label: 'VLAN', type: 'num', w: '60px' },
        { k: 'iface', label: 'Sobre', type: 'sel', opts: () => [...d.ports.map((p) => p.name), ...c.bridges.map((b) => b.name)] },
        ...(cisco ? [{ k: 'native', label: 'Nativa', type: 'chk' }] : [{ k: 'comment', label: 'Comentario', type: 'text' }]),
      ], { onChange: () => ch(), add: () => { const id = 10 * (c.vlans.length + 1); return cisco ? { name: `${d.ports[0].name}.${id}`, vlanId: id, iface: d.ports[0].name } : { name: `vlan${id}`, vlanId: id, iface: c.bridges[0]?.name || d.ports[0].name }; } }));
    }
    if (tab === 'Bridge') {
      body.append(sec('Bridges'), table(c.bridges, [{ k: 'name', label: 'Nombre', type: 'text' }, { k: 'vlanFiltering', label: 'vlan-filtering', type: 'chk' }, { k: 'pvid', label: 'PVID', type: 'num', w: '60px', ph: '1' }], { onChange: () => ch(), add: () => ({ name: `bridge${c.bridges.length + 1}`, vlanFiltering: true, pvid: 1 }) }),
        sec('Puertos del bridge'), table(c.bridgePorts, [{ k: 'bridge', label: 'Bridge', type: 'sel', opts: () => c.bridges.map((b) => b.name) }, { k: 'iface', label: 'Interfaz', type: 'sel', opts: () => d.ports.map((p) => p.name) }, { k: 'pvid', label: 'PVID', type: 'num', w: '60px', ph: '1' }], { onChange: () => ch(), add: () => ({ bridge: c.bridges[0]?.name || 'bridge1', iface: d.ports.find((p) => !c.bridgePorts.some((b) => b.iface === p.name))?.name, pvid: 1 }) }),
        sec('Tabla de VLANs del bridge'), table(c.bridgeVlans, [{ k: 'bridge', label: 'Bridge', type: 'sel', opts: () => c.bridges.map((b) => b.name) }, { k: 'vlanIds', label: 'VLAN', type: 'list', numList: true, w: '70px' }, { k: 'tagged', label: 'Tagged', type: 'list', ph: 'bridge1,ether2' }, { k: 'untagged', label: 'Untagged', type: 'list' }], { onChange: () => ch(), add: () => ({ bridge: c.bridges[0]?.name || 'bridge1', vlanIds: [10], tagged: [c.bridges[0]?.name || 'bridge1'], untagged: [] }) }),
        h('p', { class: 'muted', style: { fontSize: '12px' } }, 'Para que el router "vea" una VLAN del bridge, el propio bridge tiene que figurar como tagged en esa VLAN.'));
    }
    if (tab === 'IP') {
      body.append(sec('Direcciones'), table(c.addresses, [{ k: 'address', label: 'IP/prefijo', type: 'text', ph: '192.168.10.1/24', validate: cidrOk }, { k: 'iface', label: 'Interfaz', type: 'sel', opts: ifaces }, { k: 'comment', label: 'Comentario', type: 'text' }, { k: 'disabled', label: 'Deshab.', type: 'chk' }], { onChange: () => ch(), add: () => ({ address: '', iface: ifaces()[0] }) }));
      if (!c.ipv6Addrs) c.ipv6Addrs = []; if (!c.routes6) c.routes6 = [];
      body.append(sec('IPv6: direcciones'), table(c.ipv6Addrs, [{ k: 'address', label: 'IPv6/prefijo', type: 'text', ph: '2001:db8:1::1/64', validate: (v) => !!c6(v) && v.includes('/') }, { k: 'iface', label: 'Interfaz', type: 'sel', opts: ifaces }], { onChange: () => ch(), add: () => ({ address: '', iface: ifaces()[0] }) }));
      if (c.ipv6Addrs.length) body.append(sec('IPv6: rutas estáticas'), table(c.routes6, [{ k: 'dst', label: 'Destino', type: 'text', ph: '::/0' }, { k: 'gateway', label: 'Gateway', type: 'text', ph: '2001:db8:12::2' }, { k: 'distance', label: 'Dist.', type: 'num', w: '50px' }], { onChange: () => ch(), add: () => ({ dst: '::/0', gateway: '', distance: 1 }) }),
        ...(cisco ? [h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!c.ipv6Routing, onchange: (e) => { c.ipv6Routing = e.target.checked; ch(); } }), ' ipv6 unicast-routing (reenviar IPv6)')] : []));
      body.append(sec(cisco ? 'IP por DHCP (ip address dhcp)' : 'Cliente DHCP (WAN)'), table(c.dhcpClients, [{ k: 'iface', label: 'Interfaz', type: 'sel', opts: () => d.ports.map((p) => p.name) }, { k: 'addDefaultRoute', label: 'Ruta default', type: 'chk' }, { k: 'distance', label: 'Distancia', type: 'num', w: '64px' }, { label: 'Estado', type: 'ro', get: (r) => sim.leases.get(`${d.id}|${r.iface}`)?.address || 'buscando…' }], { onChange: () => ch(), add: () => ({ iface: d.ports[0].name, addDefaultRoute: true, distance: 1 }) }));
      if (!cisco) body.append(sec('Cliente PPPoE'), table(c.pppoe, [{ k: 'name', label: 'Nombre', type: 'text', w: '96px' }, { k: 'iface', label: 'Sobre', type: 'sel', opts: () => d.ports.map((p) => p.name) }, { k: 'user', label: 'Usuario', type: 'text' }, { k: 'password', label: 'Clave', type: 'text', w: '80px' }, { k: 'addDefaultRoute', label: 'Default', type: 'chk' }, { k: 'distance', label: 'Dist.', type: 'num', w: '50px' }, { label: 'Estado', type: 'ro', get: (r) => sim.pppoe.get(`${d.id}|${r.name}`)?.ip || (r.disabled ? 'deshab.' : 'conectando…') }, { k: 'disabled', label: 'Deshab.', type: 'chk' }], { onChange: () => ch(), add: () => ({ name: `pppoe-out${c.pppoe.length + 1}`, iface: 'ether1', user: '', password: '', addDefaultRoute: true, distance: 1 }) }));
      if (!cisco) {
        if (!c.wg) c.wg = []; if (!c.wgPeers) c.wgPeers = [];
        body.append(sec('WireGuard (VPN)'), table(c.wg, [{ k: 'name', label: 'Nombre', type: 'text', w: '80px' }, { k: 'listenPort', label: 'Puerto', type: 'num', w: '64px' }, { k: 'privateKey', label: 'Clave privada', type: 'text' }, { label: 'Clave pública (pasala al otro lado)', type: 'ro', get: (r) => wgPublic(r.privateKey) || 'clave inválida' }, { k: 'disabled', label: 'Deshab.', type: 'chk' }], { onChange: () => ch(), add: () => ({ name: `wg${c.wg.length + 1}`, listenPort: 13231, privateKey: wgGenKey() }) }));
        if (c.wg.length) body.append(sec('WireGuard: peers'), table(c.wgPeers, [{ k: 'iface', label: 'Interfaz', type: 'sel', opts: () => c.wg.map((w) => w.name) }, { k: 'publicKey', label: 'Clave pública del otro', type: 'text' }, { k: 'endpoint', label: 'Endpoint (IP)', type: 'text', w: '110px' }, { k: 'endpointPort', label: 'Puerto', type: 'num', w: '64px' }, { k: 'allowed', label: 'allowed-address', type: 'text', get: (r) => (r.allowed || []).join(','), set: (r, v) => { r.allowed = String(v).split(',').map((x) => x.trim()).filter(Boolean); } }, { label: 'Handshake', type: 'ro', get: (r) => (sim.wgTun?.has(`${d.id}|${c.wgPeers.indexOf(r)}`) ? 'sí' : 'no') }], { onChange: () => ch(), add: () => ({ iface: c.wg[0].name, publicKey: '', allowed: [] }) }));
      }
      if (!cisco) { if (!c.vrrps) c.vrrps = []; body.append(sec('VRRP (gateway redundante)'), table(c.vrrps, [{ k: 'name', label: 'Nombre', type: 'text', w: '90px' }, { k: 'iface', label: 'Sobre', type: 'sel', opts: ifaces }, { k: 'vrid', label: 'VRID', type: 'num', w: '50px' }, { k: 'priority', label: 'Prioridad', type: 'num', w: '60px' }, { label: 'Estado', type: 'ro', get: (r) => (sim.ifaceRunning(d, r.name) ? 'master' : 'backup') }, { k: 'disabled', label: 'Deshab.', type: 'chk' }], { onChange: () => ch(), add: () => ({ name: `vrrp${c.vrrps.length + 1}`, iface: d.ports[1]?.name || d.ports[0]?.name, vrid: 1, priority: 100 }) })); }
      else { if (!c.fhrp) c.fhrp = []; body.append(sec('HSRP / VRRP (gateway redundante)'), table(c.fhrp, [{ k: 'proto', label: 'Protocolo', type: 'sel', opts: ['hsrp', 'vrrp'] }, { k: 'iface', label: 'Interfaz', type: 'sel', opts: ifaces }, { k: 'group', label: 'Grupo', type: 'num', w: '50px' }, { k: 'vip', label: 'IP virtual', type: 'text' }, { k: 'priority', label: 'Prioridad', type: 'num', w: '60px' }, { k: 'preempt', label: 'Preempt', type: 'chk' }, { label: 'Estado', type: 'ro', get: (r) => sim.fhrpState(d, r).state }], { onChange: () => ch(), add: () => ({ proto: 'hsrp', iface: d.ports[0]?.name, group: 1, vip: '', priority: 100, preempt: true }) })); }
      if (!cisco) {
        if (!c.pppoeServers) c.pppoeServers = []; if (!c.pppSecrets) c.pppSecrets = []; if (!c.pppProfiles) c.pppProfiles = [];
        body.append(sec('Servidor PPPoE (hacer de proveedor)'), table(c.pppoeServers, [{ k: 'serviceName', label: 'Servicio', type: 'text', w: '90px' }, { k: 'iface', label: 'Interfaz', type: 'sel', opts: ifaces }, { k: 'profile', label: 'Perfil', type: 'text', w: '80px', ph: 'default' }, { k: 'disabled', label: 'Deshab.', type: 'chk' }], { onChange: () => ch(), add: () => ({ serviceName: `service${c.pppoeServers.length + 1}`, iface: d.ports[0]?.name, profile: '' }) }));
        if (c.pppoeServers.length || c.pppSecrets.length) {
          body.append(sec('PPP: perfiles'), table(c.pppProfiles, [{ k: 'name', label: 'Nombre', type: 'text', w: '80px' }, { k: 'localAddress', label: 'local-address', type: 'text', ph: '100.64.0.1' }, { k: 'remoteAddress', label: 'remote-address', type: 'text', ph: 'IP o pool' }], { onChange: () => ch(), add: () => ({ name: `perfil${c.pppProfiles.length + 1}` }) }));
          body.append(sec('PPP: usuarios (secrets)'), table(c.pppSecrets, [{ k: 'name', label: 'Usuario', type: 'text' }, { k: 'password', label: 'Clave', type: 'text', w: '80px' }, { k: 'profile', label: 'Perfil', type: 'text', w: '70px', ph: 'default' }, { k: 'remoteAddress', label: 'IP del cliente', type: 'text', ph: 'IP o pool' }, { label: 'Sesión', type: 'ro', get: (r) => sim.pppoeSrv?.get(`${d.id}|<pppoe-${r.name}>`)?.remote || '—' }, { k: 'disabled', label: 'Deshab.', type: 'chk' }], { onChange: () => ch(), add: () => ({ name: '', password: '', service: 'pppoe', profile: '' }) }));
        }
      }
    }
    if (tab === 'Rutas') {
      body.append(sec('Rutas estáticas'), table(c.routes, [{ k: 'dst', label: 'Destino', type: 'text', ph: '0.0.0.0/0', validate: cidrOk }, { k: 'gateway', label: 'Gateway', type: 'text', dl: dlId }, { k: 'distance', label: 'Dist.', type: 'num', w: '48px', ph: '1' },
        ...(cisco ? [] : [{ k: 'checkGateway', label: 'check-gw', type: 'sel', opts: ['', 'ping'] }, { k: 'scope', label: 'scope', type: 'num', w: '48px', ph: '30' }, { k: 'targetScope', label: 't-scope', type: 'num', w: '52px', ph: '10' }]),
        { k: 'comment', label: 'Comentario', type: 'text' }, { k: 'disabled', label: 'X', type: 'chk' }], { onChange: () => ch(), add: () => ({ dst: '0.0.0.0/0', gateway: '', distance: 1 }) }));
      const live = sim.routes(d);
      body.append(sec('Tabla de ruteo en vivo'), table(live, [{ label: '', type: 'ro', get: (r) => (r.selected ? '★' : r.active ? '·' : '✕') }, { label: 'Destino', type: 'ro', get: (r) => r.dst }, { label: 'Gateway', type: 'ro', get: (r) => r.gateway }, { label: 'Dist.', type: 'ro', get: (r) => r.distance }, { label: 'Estado', type: 'ro', get: (r) => (r.selected ? 'activa' : r.active ? 'en espera' : r.reason || 'inactiva') }], { onChange: () => {}, del: false, rowClass: (r) => (r.active ? '' : 'dis') }));
    }
    if (tab === 'Firewall') body.append(ruleCards(app, d, c.filter, 'filter', ch, dlId));
    if (tab === 'NAT') body.append(ruleCards(app, d, c.nat, 'nat', ch, dlId));
    if (tab === 'ACL') {
      for (const [name, es] of Object.entries(c.acls)) {
        body.append(sec(`ACL ${name}`, h('button', { class: 'btn sm ghost', onclick: () => { delete c.acls[name]; ch(); draw(); } }, 'Borrar')), table(es, [{ k: 'action', label: 'Acción', type: 'sel', opts: ['permit', 'deny'] }, { k: 'proto', label: 'Proto', type: 'sel', opts: ['ip', 'tcp', 'udp', 'icmp'] }, { k: 'src', label: 'Origen', type: 'text', ph: 'any | host x | red wildcard' }, { k: 'dst', label: 'Destino', type: 'text', ph: 'any' }, { k: 'dport', label: 'eq', type: 'text', w: '50px' }, { k: 'established', label: 'estab.', type: 'chk' }], { onChange: () => ch(), add: () => ({ action: 'permit', proto: 'ip', src: 'any', dst: 'any' }), reorder: true }));
      }
      const nIn = h('input', { class: 'in', placeholder: 'nombre de la ACL', style: { width: '160px' } });
      body.append(h('div', { class: 'testbar', style: { marginTop: '8px' } }, nIn, h('button', { class: 'btn sm', onclick: () => { const n = nIn.value.trim(); if (n && !c.acls[n]) { c.acls[n] = []; ch(); draw(); } } }, '+ ACL')),
        sec('Aplicadas en interfaces'), table(c.aclBind, [{ k: 'iface', label: 'Interfaz', type: 'sel', opts: ifaces }, { k: 'acl', label: 'ACL', type: 'sel', opts: () => Object.keys(c.acls) }, { k: 'dir', label: 'Sentido', type: 'sel', opts: ['in', 'out'] }], { onChange: () => ch(), add: () => ({ iface: ifaces()[0], acl: Object.keys(c.acls)[0] || '', dir: 'in' }) }),
        h('p', { class: 'muted', style: { fontSize: '12px' } }, 'Las ACL de Cisco no tienen estado: la respuesta también tiene que estar permitida en el camino de vuelta (o usar "established" en TCP). Siempre terminan en un deny implícito.'));
    }
    if (tab === 'DHCP') {
      body.append(sec('Pools'), table(c.pools, [{ k: 'name', label: 'Nombre', type: 'text' }, { k: 'ranges', label: 'Rango', type: 'text', ph: '192.168.10.100-192.168.10.200' }], { onChange: () => ch(), add: () => ({ name: `pool${c.pools.length + 1}`, ranges: '' }) }),
        sec('Servidores'), table(c.dhcpServers, [{ k: 'name', label: 'Nombre', type: 'text' }, { k: 'iface', label: 'Interfaz', type: 'sel', opts: ifaces }, { k: 'pool', label: 'Pool', type: 'sel', opts: () => c.pools.map((p) => p.name) }, { k: 'disabled', label: 'Deshab.', type: 'chk' }], { onChange: () => ch(), add: () => ({ name: `dhcp${c.dhcpServers.length + 1}`, iface: ifaces()[0], pool: c.pools[0]?.name }) }),
        sec('Redes (lo que se entrega)'), table(c.dhcpNetworks, [{ k: 'address', label: 'Red', type: 'text', validate: cidrOk }, { k: 'gateway', label: 'Gateway', type: 'text' }, { k: 'dns', label: 'DNS', type: 'text' }], { onChange: () => ch(), add: () => ({ address: '', gateway: '', dns: '' }) }));
      const leases = app.topo.devices.map((x) => ({ x, l: sim.leases.get(x.id) })).filter((o) => o.l?.server === d.name);
      body.append(sec(`Leases activos (${leases.length})`), h('div', { class: 'kv' }, leases.flatMap((o) => [o.x.name, o.l.address])));
    }
    if (tab === 'DNS') {
      body.append(h('div', { class: 'frm' }, ...fld('Servidores', inp(c.dns.servers.join(', '), (v) => { c.dns.servers = v.split(/[,\s]+/).filter(isIp); ch(); }, { ph: '8.8.8.8, 1.1.1.1' })), ...fld('Responder a la LAN', chk(c.dns.allowRemote, (v) => { c.dns.allowRemote = v; ch(); }, cisco ? 'ip dns server' : 'allow-remote-requests'))),
        sec('Entradas estáticas'), table(c.dns.static, [{ k: 'name', label: 'Nombre', type: 'text' }, { k: 'address', label: 'IP', type: 'text', ph: '0.0.0.0 = bloquear' }], { onChange: () => ch(), add: () => ({ name: '', address: '' }) }),
        h('p', { class: 'muted', style: { fontSize: '12px' } }, 'Bloquear un sitio por DNS: entrada estática a 0.0.0.0. Ojo: si la PC usa otro DNS (8.8.8.8 a mano), se lo saltea.'));
      if (!cisco) body.append(sec('Servicios del router'), h('div', { class: 'pill-row' }, ['ssh', 'telnet', 'www', 'winbox'].map((sv) => chk(c.services[sv], (v) => { c.services[sv] = v; ch(); }, sv))));
    }
    if (tab === 'Listas') {
      body.append(sec('Listas de interfaces'), table(c.lists, [{ k: 'name', label: 'Nombre', type: 'text' }], { onChange: () => ch(), add: () => ({ name: '' }) }),
        sec('Miembros'), table(c.listMembers, [{ k: 'list', label: 'Lista', type: 'sel', opts: () => c.lists.map((l) => l.name) }, { k: 'iface', label: 'Interfaz', type: 'sel', opts: ifaces }], { onChange: () => ch(), add: () => ({ list: c.lists[0]?.name || '', iface: ifaces()[0] }) }),
        sec('Listas de direcciones'), table(c.addressLists, [{ k: 'list', label: 'Lista', type: 'text' }, { k: 'address', label: 'Dirección', type: 'text' }], { onChange: () => ch(), add: () => ({ list: '', address: '' }) }));
    }
  };
  draw();
  root.append(bar, body);
}

// Reglas de firewall/NAT como tarjetas plegables (entran en el panel angosto)
const RULE_FIELDS = [['chain', 'Chain'], ['action', 'Acción'], ['srcAddress', 'Origen'], ['dstAddress', 'Destino'], ['protocol', 'Protocolo'], ['dstPort', 'Puerto dst'], ['srcPort', 'Puerto src'], ['inInterface', 'In-interface'], ['outInterface', 'Out-interface'], ['inInterfaceList', 'In-lista'], ['outInterfaceList', 'Out-lista'], ['connectionState', 'Estado conexión'], ['connectionNatState', 'Estado NAT'], ['srcAddressList', 'Lista origen'], ['dstAddressList', 'Lista destino'], ['toAddresses', 'To-addresses'], ['toPorts', 'To-ports'], ['jumpTarget', 'Jump target'], ['comment', 'Comentario']];
function ruleCards(app, d, arr, kind, ch, dlId) {
  const wrap = h('div');
  const hit = app.lastRun?.blockedBy?.dev === d.id && kind === 'filter' ? app.lastRun.blockedBy.rule : -1;
  const draw = (open = -1) => {
    clear(wrap);
    arr.forEach((r, i) => {
      const body = h('div', { class: 'frm' + (open === i ? '' : ' hidden'), style: { padding: '8px 10px', borderTop: '1px solid var(--line)' } });
      for (const [k, label] of RULE_FIELDS) {
        if (kind === 'filter' && (k === 'toAddresses' || k === 'toPorts')) continue;
        if (kind === 'nat' && (k === 'jumpTarget' || k === 'connectionState')) continue;
        let el;
        if (k === 'chain') el = sel(r.chain, (kind === 'nat' ? ['srcnat', 'dstnat'] : ['forward', 'input', 'output', ...new Set(arr.map((x) => x.chain).filter((x) => !['forward', 'input', 'output'].includes(x)))]).map((x) => [x, x]), (v) => { r.chain = v; ch(); draw(i); });
        else if (k === 'action') el = sel(r.action, (kind === 'nat' ? ['masquerade', 'src-nat', 'dst-nat', 'redirect', 'accept'] : ['accept', 'drop', 'reject', 'jump', 'return', 'log', 'fasttrack-connection']).map((x) => [x, x]), (v) => { r.action = v; ch(); draw(i); });
        else if (k === 'protocol') el = sel(r.protocol || '', [['', '(cualquiera)'], ['tcp', 'tcp'], ['udp', 'udp'], ['icmp', 'icmp']], (v) => { if (v) r.protocol = v; else delete r.protocol; ch(); draw(i); });
        else el = h('input', { class: 'in', value: r[k] ?? '', list: /Interface$/.test(k) ? dlId : null, placeholder: k === 'connectionState' ? 'established,related' : k.endsWith('Address') ? '192.168.10.0/24 (! niega)' : '', onchange: (e) => { const v = e.target.value.trim(); if (v) r[k] = v; else delete r[k]; ch(); draw(i); } });
        body.append(...fld(label, el));
      }
      body.append(...fld('Deshabilitada', chk(r.disabled, (v) => { r.disabled = v || undefined; ch(); draw(i); }, 'sí')));
      const head = h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', padding: '6px 8px', cursor: 'pointer' }, onclick: () => body.classList.toggle('hidden') },
        h('span', { class: 'mono muted', style: { width: '22px' } }, `#${i}`),
        h('span', { class: `st ${r.action === 'drop' || r.action === 'reject' ? 'fail' : r.action === 'accept' || r.action === 'masquerade' || r.action === 'dst-nat' ? 'ok' : 'info'}` }, r.action || 'accept'),
        h('span', { style: { flex: 1, fontSize: '12px', minWidth: 0 } }, r.comment ? h('b', null, r.comment, ' ') : null, h('span', { class: 'mono muted', style: { wordBreak: 'break-all' } }, ruleText(r).replace(/^chain=/, '').replace(/ action=\S+/, ''))),
        h('button', { class: 'btn sm ghost', title: 'Subir', onclick: (e) => { e.stopPropagation(); if (i > 0) { [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; ch(); draw(); } } }, '▲'),
        h('button', { class: 'btn sm ghost', title: 'Bajar', onclick: (e) => { e.stopPropagation(); if (i < arr.length - 1) { [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; ch(); draw(); } } }, '▼'),
        h('button', { class: 'btn sm ghost', title: 'Quitar', onclick: (e) => { e.stopPropagation(); arr.splice(i, 1); ch(); draw(); } }, '✕'));
      wrap.append(h('div', { class: 'card', style: { margin: '6px 0', opacity: r.disabled ? 0.55 : 1, borderColor: i === hit ? 'var(--err)' : '' } }, head, body));
    });
    if (!arr.length) wrap.append(h('div', { class: 'empty' }, kind === 'nat' ? 'Sin reglas de NAT: las IPs privadas no pueden salir a internet.' : 'Sin reglas: todo está permitido (política por defecto accept).'));
    wrap.append(h('button', { class: 'btn sm', onclick: () => { arr.push(kind === 'nat' ? { chain: 'srcnat', action: 'masquerade' } : { chain: 'forward', action: 'accept' }); ch(); draw(arr.length - 1); } }, '+ Regla'));
    if (kind === 'filter') wrap.append(h('p', { class: 'muted', style: { fontSize: '12px' } }, 'Se evalúan en orden y gana la primera que coincide. Si ninguna coincide, el paquete pasa. La regla que bloqueó la última prueba se marca en rojo.'));
  };
  draw();
  return wrap;
}

export { exportDevice };
