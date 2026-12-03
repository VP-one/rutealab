// Tipos de cable, como en Packet Tracer: qué puertos acepta cada uno y si el enlace levanta.
// Datos: cobre directo / cruzado, fibra y serial. Gestión: consola RS-232 y USB (no llevan tráfico de red,
// sirven para entrar a la CLI de un equipo desde la terminal de una PC).

/** Puerto de borde para STP: portfast en el puerto, o «spanning-tree portfast default» en un puerto de acceso. */
export function isEdgePort(d, port) {
  const pc = d?.cfg?.ports?.[port];
  return !!(pc?.portfast || (d?.cfg?.stp?.portfastDefault && pc && (pc.mode || 'access') === 'access'));
}

export const CABLES = [
  { id: 'auto', label: 'Automático', short: 'Auto', hint: 'Elige el cable que corresponde según los puertos y los equipos.' },
  { id: 'straight', label: 'Cobre directo', short: 'Directo', hint: 'Entre equipos distintos: PC ↔ switch, router ↔ switch.' },
  { id: 'cross', label: 'Cobre cruzado', short: 'Cruzado', hint: 'Entre equipos del mismo tipo: switch ↔ switch, PC ↔ PC, router ↔ PC.' },
  { id: 'fiber', label: 'Fibra', short: 'Fibra', hint: 'Solo en puertos SFP / de fibra.' },
  { id: 'serial-dce', label: 'Serial DCE', short: 'DCE', hint: 'Entre puertos serial. El primer equipo que tocás es el DCE: tiene que poner el reloj (clock rate).' },
  { id: 'serial-dte', label: 'Serial DTE', short: 'DTE', hint: 'Entre puertos serial. El primer equipo es el DTE y el segundo, el DCE (clock rate).' },
  { id: 'console', label: 'Consola (RS-232)', short: 'Consola', hint: 'De la PC (RS-232) al puerto Console de un router o switch. Después se entra desde Desktop → Terminal.' },
  { id: 'usb', label: 'USB de consola', short: 'USB', hint: 'De la PC (USB) al puerto de consola USB de los equipos que lo tienen.' },
  { id: 'coax', label: 'Coaxial', short: 'Coaxial', hint: 'Cablemódem ↔ red del cable. En RuteáLab el lado del proveedor no se simula.', disabled: true },
  { id: 'phone', label: 'Telefónico (RJ-11)', short: 'Teléfono', hint: 'Módem DSL ↔ línea telefónica. En RuteáLab el lado del proveedor no se simula.', disabled: true },
];
export const cableById = (id) => CABLES.find((c) => c.id === id);

/** Medio físico de un puerto de datos. */
export function portMedia(dev, port) {
  if (/^se(rial)?\d/i.test(port)) return 'serial';
  if (/^sfp/i.test(port)) return 'fiber';
  if (/^wlan/i.test(port)) return 'wireless';
  return 'copper';
}

// Puertos de gestión (no son interfaces de red: no aparecen en la configuración ni llevan tráfico)
const USB_CONSOLE = new Set(['cs-1941', 'cs-2901', 'cs-2911', 'cs-isr4321', 'cs-isr4331', 'cs-2960x', 'cs-9200', 'cs-3650', 'cs-ir1101']);
const MT_CONSOLE = new Set(['mt-rb4011', 'mt-rb5009', 'mt-ccr2004', 'mt-ccr2116']);
export function mgmtPorts(dev) {
  if (dev.type === 'pc' || dev.type === 'server') return dev.model === 'mobile' || dev.model === 'tablet' ? [] : ['RS232', 'USB'];
  const out = [];
  if (dev.vendor === 'cisco' && (dev.type === 'router' || dev.type === 'switch')) out.push('Console');
  if (MT_CONSOLE.has(dev.model)) out.push('Serial0');
  if (USB_CONSOLE.has(dev.model)) out.push('USB-Console');
  return out;
}
const isTerm = (d) => d.type === 'pc' || d.type === 'server';

// Para cobre: equipos "tipo DTE" (routers, PCs, servidores, firewalls, APs) y "tipo DCE" (switches, hubs, módems)
const mdiGroup = (d) => (d.type === 'switch' || d.type === 'isp' ? 'sw' : 'host');
export const needsCross = (A, B) => mdiGroup(A) === mdiGroup(B);
// Auto-MDIX: el puerto se acomoda solo al cable. Lo tienen los puertos Gigabit y los equipos modernos;
// no lo tienen los FastEthernet de equipos viejos (1841, 2811, 2950) ni los de 819/IR1101.
const NO_MDIX = new Set(['cs-1841', 'cs-2811', 'cs-2950', 'cs-819', 'cs-ir1101']);
export const autoMdix = (d, port) => !(NO_MDIX.has(d.model) && /^fa/i.test(port));

/** Puertos de cada equipo que acepta un tipo de cable. */
export function portsFor(dev, medium, free) {
  if (medium === 'console') return mgmtPorts(dev).filter((p) => (isTerm(dev) ? p === 'RS232' : p === 'Console' || p === 'Serial0'));
  if (medium === 'usb') return mgmtPorts(dev).filter((p) => (isTerm(dev) ? p === 'USB' : p === 'USB-Console'));
  const want = medium === 'fiber' ? ['fiber'] : medium.startsWith('serial') ? ['serial'] : medium === 'auto' ? ['copper', 'fiber', 'serial', 'wireless'] : ['copper', 'fiber', 'wireless'];
  return free.filter((p) => want.includes(portMedia(dev, p)));
}

/** El cable que pondría Packet Tracer en modo automático. */
export function autoMedium(A, pa, B, pb) {
  const ma = portMedia(A, pa), mb = portMedia(B, pb);
  if (ma === 'serial' || mb === 'serial') return 'serial-dce';
  if (ma === 'fiber' && mb === 'fiber') return 'fiber';
  return needsCross(A, B) ? 'cross' : 'straight';
}

/** Por qué un enlace no levanta por el cable, o null si el cable está bien. Enlaces sin tipo (viejos o armados por consola) se consideran correctos. */
export function cableProblem(l, A, B) {
  const m = l.medium;
  if (!m || m === 'auto') return null;
  const ma = portMedia(A, l.a.port), mb = portMedia(B, l.b.port);
  if (m.startsWith('serial')) return ma === 'serial' && mb === 'serial' ? null : 'el cable serial va entre puertos serial';
  if (ma === 'serial' || mb === 'serial') return 'un puerto serial necesita cable serial';
  if (m === 'fiber') return ma === 'fiber' && mb === 'fiber' ? null : 'la fibra necesita puertos de fibra (SFP) en las dos puntas';
  // cobre: en un puerto SFP hace falta un módulo de cobre; se acepta
  if ((m === 'straight' || m === 'cross') && (m === 'cross') !== needsCross(A, B) && !autoMdix(A, l.a.port) && !autoMdix(B, l.b.port)) {
    return `cable ${m === 'cross' ? 'cruzado' : 'directo'} incorrecto: entre ${A.name} y ${B.name} va ${needsCross(A, B) ? 'cruzado' : 'directo'} (ningún puerto tiene auto-MDIX)`;
  }
  return null;
}

/** Punta DCE de un enlace serial (la que pone el reloj). */
export const dceEnd = (l) => (l.medium === 'serial-dce' ? 'a' : l.medium === 'serial-dte' ? 'b' : null);
