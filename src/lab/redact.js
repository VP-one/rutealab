// Tapa contraseñas y claves antes de que un laboratorio salga del navegador (reporte de diferencias).
// Quien importó la config de su red real tiene acá la clave PPPoE, la de WireGuard o el «enable secret»:
// nada de eso hace falta para reproducir una diferencia, y un issue de GitHub es público.
export const MASK = '****';

// claves del modelo que guardan un secreto
const SECRET_KEYS = /^(password|privateKey|psk|presharedKey|secret|passphrase|wpaKey|authKey)$/;

// RouterOS: parámetro=valor
const ROS_PARAM = /(?<![\w-])(password|secret|ipsec-secret|private-key|preshared-key|pre-shared-key|wpa-pre-shared-key|wpa2-pre-shared-key|passphrase|authentication-key|authentication-password|encryption-password|auth-key|tcp-md5-key|key|community|radius-password|tls-certificate-password)=("(?:[^"\\]|\\.)*"|\S+)/gi;

// IOS: cada regla captura lo que se conserva (1) y tapa el resto de la línea o el valor
const IOS_RULES = [
  [/^(\s*enable (?:secret|password))\s+.+$/i, `$1 ${MASK}`],
  [/^(\s*username \S+(?: privilege \d+)?(?: (?:secret|password)))\s+.+$/i, `$1 ${MASK}`],
  [/^(\s*(?:no )?snmp-server community)\s+\S+/i, `$1 ${MASK}`],
  [/^(\s*snmp-server host \S+(?: (?:traps|informs))?(?: version \S+)?)\s+\S+/i, `$1 ${MASK}`],
  [/^(\s*crypto isakmp key)\s+\S+/i, `$1 ${MASK}`],
  [/^(\s*(?:pre-shared-key|key-string|tunnel key)(?: (?:local|remote))?)\s+.+$/i, `$1 ${MASK}`],
  [/^(\s*password)(?: \d)?\s+.+$/i, `$1 ${MASK}`],
  [/^(\s*neighbor \S+ password)(?: \d)?\s+.+$/i, `$1 ${MASK}`],
  [/^(\s*ip ospf authentication-key)(?: \d)?\s+.+$/i, `$1 ${MASK}`],
  [/^(\s*ip ospf message-digest-key \d+ md5)(?: \d)?\s+.+$/i, `$1 ${MASK}`],
  [/^(\s*(?:standby|vrrp) \d+ authentication(?: (?:md5 key-string|text))?)\s+.+$/i, `$1 ${MASK}`],
  [/^(\s*ppp (?:chap|pap) (?:password|sent-username \S+ password))(?: \d)?\s+.+$/i, `$1 ${MASK}`],
  [/^(\s*(?:wpa-psk|authentication key-management wpa.*psk) (?:ascii|hex))(?: \d)?\s+.+$/i, `$1 ${MASK}`],
  [/^(\s*(?:tacacs-server|radius-server) key)(?: \d)?\s+.+$/i, `$1 ${MASK}`],
  [/^(\s*key)(?: \d)?\s+\S+\s*$/i, `$1 ${MASK}`],
];

/** Tapa los secretos de un texto de config o de un comando (una o varias líneas). */
export function redactText(text) {
  if (typeof text !== 'string' || !text) return text;
  return text.split('\n').map((line) => {
    let l = line.replace(ROS_PARAM, (m, k) => `${k}=${MASK}`);
    // en /snmp community el secreto es el nombre
    if (/\/?snmp community\b/i.test(l)) l = l.replace(/(?<![\w-])name=("(?:[^"\\]|\\.)*"|\S+)/i, `name=${MASK}`);
    for (const [re, to] of IOS_RULES) if (re.test(l)) { l = l.replace(re, to); break; }
    return l;
  }).join('\n');
}

/** Copia de la topología con contraseñas y claves tapadas (el original no se toca). */
export function redactTopo(topo) {
  const walk = (v, key) => {
    if (typeof v === 'string') return v && SECRET_KEYS.test(key || '') ? MASK : redactText(v);
    if (Array.isArray(v)) return v.map((x) => walk(x, key));
    if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = walk(x, k); return o; }
    return v;
  };
  return walk(topo, '');
}

/** ¿Tiene algo que tapar? (para avisarlo en el formulario) */
export function hasSecrets(topo) { return JSON.stringify(redactTopo(topo)) !== JSON.stringify(topo); }
