// WireGuard: clave pública a partir de la privada (X25519, RFC 7748). RouterOS la calcula igual y la muestra en
// «/interface wireguard print»; RuteáLab la necesita para saber qué peer corresponde a qué interfaz.
const P = 2n ** 255n - 19n;
const A24 = 121665n;
const mod = (a) => ((a % P) + P) % P;
function pow(b, e) { let r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = (r * b) % P; b = (b * b) % P; e >>= 1n; } return r; }
function fromB64(s) {
  try { const bin = typeof atob === 'function' ? atob(s) : Buffer.from(s, 'base64').toString('binary'); if (bin.length !== 32) return null; return Uint8Array.from(bin, (c) => c.charCodeAt(0)); } catch { return null; }
}
function toB64(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return typeof btoa === 'function' ? btoa(s) : Buffer.from(s, 'binary').toString('base64'); }
const leToBig = (b) => b.reduceRight((acc, x) => (acc << 8n) | BigInt(x), 0n);
function bigToLe(n) { const out = new Uint8Array(32); for (let i = 0; i < 32; i++) { out[i] = Number(n & 255n); n >>= 8n; } return out; }
function x25519(kBytes, u) {
  const k = Uint8Array.from(kBytes); k[0] &= 248; k[31] &= 127; k[31] |= 64;
  const kn = leToBig(k);
  let x1 = u, x2 = 1n, z2 = 0n, x3 = u, z3 = 1n, swap = 0n;
  for (let t = 254n; t >= 0n; t--) {
    const kt = (kn >> t) & 1n; swap ^= kt;
    if (swap) { [x2, x3] = [x3, x2]; [z2, z3] = [z3, z2]; }
    swap = kt;
    const A = mod(x2 + z2), AA = mod(A * A), B = mod(x2 - z2), BB = mod(B * B), E = mod(AA - BB);
    const C = mod(x3 + z3), D = mod(x3 - z3), DA = mod(D * A), CB = mod(C * B);
    x3 = mod((DA + CB) ** 2n); z3 = mod(x1 * mod((DA - CB) ** 2n)); x2 = mod(AA * BB); z2 = mod(E * mod(AA + A24 * E));
  }
  if (swap) { [x2, x3] = [x3, x2]; [z2, z3] = [z3, z2]; }
  return mod(x2 * pow(z2, P - 2n));
}
const cache = new Map();
/** Clave pública (base64) de una privada (base64); null si la clave no es válida. */
export function wgPublic(priv) {
  if (!priv) return null;
  if (cache.has(priv)) return cache.get(priv);
  const k = fromB64(priv); const pub = k ? toB64(bigToLe(x25519(k, 9n))) : null;
  cache.set(priv, pub); return pub;
}
/** Clave privada nueva (para el formulario; RouterOS la genera sola si no se le pasa). */
export function wgGenKey() {
  const b = new Uint8Array(32); globalThis.crypto.getRandomValues(b);
  b[0] &= 248; b[31] &= 127; b[31] |= 64; return toB64(b);
}
