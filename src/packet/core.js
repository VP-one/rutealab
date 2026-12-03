// Núcleo del codificador de paquetes: campos -> bytes, con mapa de qué bits ocupa cada campo.
// Un "builder" de capa es { name, meta, build(inner, outer, innerMetas) => { name, color, fields, info } }.

export const te = new TextEncoder();

export function concat(...arrs) {
  const len = arrs.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}

export function hex(n, w = 2) { return n.toString(16).padStart(w, '0'); }
export function hexBytes(b, max = 24, sep = ' ') {
  const arr = Array.from(b.slice(0, max)).map((x) => hex(x));
  return arr.join(sep) + (b.length > max ? ' …' : '');
}

// ---------- Helpers de campos ----------
export const F = {
  bits: (n, b, v, extra = {}) => ({ n, b, v, ...extra }),
  u8: (n, v, extra = {}) => ({ n, b: 8, v, ...extra }),
  u16: (n, v, extra = {}) => ({ n, b: 16, v, ...extra }),
  u24: (n, v, extra = {}) => ({ n, b: 24, v, ...extra }),
  u32: (n, v, extra = {}) => ({ n, b: 32, v, ...extra }),
  u64: (n, v, extra = {}) => ({ n, b: 64, v: BigInt(v), ...extra }),
  bytes: (n, bytes, extra = {}) => ({ n, bytes, ...extra }),
  text: (n, s, extra = {}) => ({ n, bytes: te.encode(s), d: JSON.stringify(s), ...extra }),
  ip4: (n, s, extra = {}) => ({ n, bytes: ip4b(s), d: s, ...extra }),
  ip6: (n, s, extra = {}) => ({ n, bytes: ip6b(s), d: s, ...extra }),
  mac: (n, s, extra = {}) => ({ n, bytes: macb(s), d: s, ...extra }),
};

export function ip4b(s) { return new Uint8Array(s.split('.').map(Number)); }
export function macb(s) { return new Uint8Array(s.split(/[:-]/).map((x) => parseInt(x, 16))); }
export function ip6b(s) {
  let [head, tail] = s.includes('::') ? s.split('::') : [s, null];
  const h = head ? head.split(':').filter(Boolean) : [];
  const t = tail ? tail.split(':').filter(Boolean) : [];
  const fill = tail !== null ? 8 - h.length - t.length : 0;
  const groups = [...h, ...Array(fill).fill('0'), ...t].map((g) => parseInt(g, 16));
  const out = new Uint8Array(16);
  groups.forEach((g, i) => { out[i * 2] = g >> 8; out[i * 2 + 1] = g & 255; });
  return out;
}

// PRNG determinista (para "bytes cifrados" que no cambien entre recargas)
export function rnd(seed, n) {
  let x = 0;
  for (const c of String(seed)) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  x = x || 0x9e3779b9;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
    out[i] = x & 255;
  }
  return out;
}

// ---------- Codificación ----------
export function encFields(fields) {
  let total = 0;
  for (const f of fields) {
    f.len = f.bytes ? f.bytes.length * 8 : f.b;
    total += f.len;
  }
  const out = new Uint8Array(Math.ceil(total / 8));
  let pos = 0;
  for (const f of fields) {
    f.start = pos;
    if (f.bytes) {
      if (pos % 8 === 0) out.set(f.bytes, pos / 8);
      else for (let i = 0; i < f.bytes.length * 8; i++) writeBit(out, pos + i, (f.bytes[i >> 3] >> (7 - (i & 7))) & 1);
    } else {
      const v = BigInt(f.v ?? 0);
      for (let i = 0; i < f.b; i++) {
        const bit = Number((v >> BigInt(f.b - 1 - i)) & 1n);
        writeBit(out, pos + i, bit);
      }
    }
    pos += f.len;
  }
  return out;
}
function writeBit(arr, pos, bit) { if (bit) arr[pos >> 3] |= 0x80 >> (pos & 7); }

// Suma de verificación de Internet (RFC 1071)
export function inetChecksum(...parts) {
  const b = concat(...parts);
  let sum = 0;
  for (let i = 0; i < b.length; i += 2) sum += (b[i] << 8) + (i + 1 < b.length ? b[i + 1] : 0);
  while (sum >> 16) sum = (sum & 0xffff) + (sum >> 16);
  return (~sum) & 0xffff;
}

// Rellena un campo de checksum: codifica con 0, calcula, vuelve a poner.
export function fillChecksum(fields, name, compute) {
  const f = fields.find((x) => x.n === name);
  f.v = 0;
  const bytes = encFields(fields);
  f.v = compute(bytes);
  f.d = `0x${hex(f.v, 4)} (verificada)`;
}

// Arma el paquete completo a partir de builders (de afuera hacia adentro).
export function packet(...builders) {
  builders = builders.flat().filter(Boolean);
  const metas = builders.map((b) => b.meta || {});
  let inner = new Uint8Array(0);
  const built = new Array(builders.length);
  for (let i = builders.length - 1; i >= 0; i--) {
    const spec = builders[i].build(inner, metas.slice(0, i), metas.slice(i + 1));
    const hdr = encFields(spec.fields);
    built[i] = { spec, hdrLen: hdr.length };
    inner = concat(hdr, inner);
  }
  let off = 0;
  const layers = built.map(({ spec, hdrLen }) => {
    const L = {
      name: spec.name,
      short: spec.short || spec.name,
      color: spec.color || 'c0',
      info: spec.info || '',
      offset: off,
      length: hdrLen,
      fields: spec.fields.map((f) => ({
        n: f.n,
        start: off * 8 + f.start,
        len: f.len,
        d: f.d ?? fmtVal(f),
        info: f.info || '',
        flags: f.flags || null,
        sub: !!f.sub,
      })),
    };
    off += hdrLen;
    return L;
  });
  return { bytes: inner, layers };
}

function fmtVal(f) {
  if (f.bytes) {
    if (f.k === 'text') return JSON.stringify(new TextDecoder().decode(f.bytes));
    return f.bytes.length ? hexBytes(f.bytes, 16) + `  (${f.bytes.length} bytes)` : '(vacío)';
  }
  const v = BigInt(f.v ?? 0);
  if (f.b <= 4) return `${v} (${v.toString(2).padStart(f.b, '0')}b)`;
  if (f.k === 'hex') return '0x' + v.toString(16).padStart(Math.ceil(f.b / 4), '0');
  if (f.b >= 8 && f.b % 4 === 0) return `${v} (0x${v.toString(16).padStart(f.b / 4, '0')})`;
  return String(v);
}

// Capa genérica a partir de campos ya armados
export function layer(name, fields, opts = {}) {
  return { meta: opts.meta || {}, build: () => ({ name, short: opts.short, color: opts.color || 'c6', info: opts.info, fields: typeof fields === 'function' ? fields() : fields.map((f) => ({ ...f })) }) };
}

// Capa de texto (HTTP, SMTP, SIP...): un campo por línea
export function textLayer(name, s, opts = {}) {
  return layer(name, () => {
    const lines = s.split(/(?<=\r\n)/);
    return lines.map((ln, i) => {
      const clean = ln.replace(/\r\n$/, '');
      let n = i === 0 ? (opts.firstName || 'Línea inicial') : (clean === '' ? 'Fin de encabezados' : (clean.includes(':') && !opts.noHeaders && i < (opts.bodyFrom ?? 1e9) ? clean.split(':')[0] : 'Línea'));
      return { n, bytes: te.encode(ln), d: JSON.stringify(ln), k: 'text', info: opts.lineInfo?.[i] || '' };
    });
  }, { color: opts.color || 'c5', short: opts.short, info: opts.info });
}
