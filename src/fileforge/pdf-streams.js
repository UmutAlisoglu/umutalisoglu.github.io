// Lossless-ish compaction of PDF streams for vector-heavy files (CAD, EDA and
// plotter exports) where there are no photos to recompress.
const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37]);
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;

// Shortens numbers: trailing zeros go, and values with more than three
// decimals are rounded to 0.001 while keeping at least six significant digits,
// so tiny scale factors in `cm` matrices stay exact enough.
export function compactNumber(token) {
  if (!NUMBER.test(token)) return token;
  let value = token;
  const dot = value.indexOf('.');
  if (dot !== -1 && value.length - dot - 1 > 3) {
    const n = Number(value), abs = Math.abs(n);
    const decimals = abs >= 1e-3 ? Math.max(3, 6 - Math.floor(Math.log10(abs)) - 1) : 10;
    if (decimals < value.length - dot - 1) value = n.toFixed(Math.min(decimals, 10));
  }
  let sign = '';
  if (value[0] === '-' || value[0] === '+') { sign = value[0] === '-' ? '-' : ''; value = value.slice(1); }
  if (value.includes('.')) value = value.replace(/0+$/, '').replace(/\.$/, '');
  value = value.replace(/^0+(?=\d)/, '');
  if (value.startsWith('0.')) value = value.slice(1);
  if (value === '' || value === '0' || /^\.?$/.test(value)) return '0';
  return sign + value;
}

// Returns a shorter content stream, or null when it contains syntax we do
// not rewrite (inline images) or nothing could be saved.
export function minifyContent(bytes) {
  const out = new Uint8Array(bytes.length); let o = 0, i = 0, pendingSpace = 0;
  const n = bytes.length;
  const flushSpace = next => {
    if (pendingSpace && o && !DELIM.has(out[o-1]) && !DELIM.has(next)) out[o++] = pendingSpace;
    pendingSpace = 0;
  };
  while (i < n) {
    const c = bytes[i];
    if (WS.has(c)) { if (pendingSpace !== 10) pendingSpace = c === 10 || c === 13 ? 10 : 32; i++; continue; }
    if (c === 37) { while (i < n && bytes[i] !== 10 && bytes[i] !== 13) i++; pendingSpace = 10; continue; }
    if (c === 40) { // literal string, copied verbatim
      flushSpace(c); let depth = 0;
      do { const b = bytes[i]; out[o++] = b; i++;
        if (b === 92) { if (i < n) out[o++] = bytes[i++]; }
        else if (b === 40) depth++; else if (b === 41) depth--;
      } while (i < n && depth > 0);
      continue;
    }
    if ((c === 60 && bytes[i+1] === 60) || (c === 62 && bytes[i+1] === 62)) { flushSpace(c); out[o++] = c; out[o++] = c; i += 2; continue; }
    if (c === 60) { // hex string
      flushSpace(c); while (i < n && bytes[i] !== 62) { if (!WS.has(bytes[i])) out[o++] = bytes[i]; i++; }
      if (i < n) out[o++] = bytes[i++]; continue;
    }
    if (DELIM.has(c) && c !== 47) { flushSpace(c); out[o++] = c; i++; continue; }
    // Regular token (or a /Name).
    let j = i + 1; while (j < n && !WS.has(bytes[j]) && !(DELIM.has(bytes[j]))) j++;
    if (c !== 47 && j - i === 2 && bytes[i] === 66 && bytes[i+1] === 73) return null; // BI: inline image
    flushSpace(c);
    if (c === 47) { for (let k = i; k < j; k++) out[o++] = bytes[k]; }
    else {
      let token = ''; for (let k = i; k < j; k++) token += String.fromCharCode(bytes[k]);
      const compact = compactNumber(token); for (let k = 0; k < compact.length; k++) out[o++] = compact.charCodeAt(k);
    }
    i = j;
  }
  return o < n ? out.slice(0, o) : null;
}

async function pipe(bytes, transform) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(transform)).arrayBuffer());
}
export const deflate = bytes => pipe(bytes, new CompressionStream('deflate'));
export const inflate = bytes => pipe(bytes, new DecompressionStream('deflate'));
