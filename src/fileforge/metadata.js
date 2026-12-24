// Remove descriptive metadata without decoding or recompressing the pixels.
// Only orientation survives EXIF; colour profiles remain for faithful display.
const ascii = (b, a, n) => String.fromCharCode(...b.subarray(a, a + n));
const join = parts => { const b = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { b.set(p, at); at += p.length; } return b; };
function orientation(tiff) {
  try {
    const v = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
    const little = ascii(tiff, 0, 2) === 'II';
    if (!little && ascii(tiff, 0, 2) !== 'MM') return 1;
    if (v.getUint16(2, little) !== 42) return 1;
    const at = v.getUint32(4, little), count = v.getUint16(at, little);
    for (let i = 0; i < Math.min(count, 4096); i++) {
      const p = at + 2 + i * 12;
      if (v.getUint16(p, little) === 274 && v.getUint16(p + 2, little) === 3 && v.getUint32(p + 4, little) === 1) {
        const value = v.getUint16(p + 8, little); return value >= 1 && value <= 8 ? value : 1;
      }
    }
  } catch { /* An invalid EXIF directory cannot supply a valid orientation. */ }
  return 1;
}
function minimalExif(value) {
  return new Uint8Array([73,73,42,0,8,0,0,0,1,0,18,1,3,0,1,0,0,0,value,0,0,0,0,0,0,0]);
}
export function jpegOrientation(bytes) {
  if (bytes[0] !== 255 || bytes[1] !== 216) return 1;
  for (let at = 2; at + 4 <= bytes.length;) {
    if (bytes[at++] !== 255) return 1;
    while (bytes[at] === 255) at++;
    const marker = bytes[at++]; if (marker === 218 || marker === 217) return 1;
    const length = (bytes[at] << 8) | bytes[at + 1];
    if (length < 2 || at + length > bytes.length) return 1;
    if (marker === 225 && ascii(bytes, at + 2, 6) === 'Exif\0\0') return orientation(bytes.subarray(at + 8, at + length));
    at += length;
  }
  return 1;
}
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) { crc ^= byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const b = new Uint8Array(data.length + 12), v = new DataView(b.buffer);
  v.setUint32(0, data.length); b.set([...type].map(c => c.charCodeAt(0)), 4); b.set(data, 8);
  v.setUint32(b.length - 4, crc32(b.subarray(4, b.length - 4))); return b;
}
// The same rule for WebP: only the EXIF and XMP chunks go.
export function stripWebP(bytes) {
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') throw new Error('This file is not a valid WebP image.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), parts = [bytes.slice(0, 12)];
  let extended, turned = 1;
  const end = Math.min(bytes.length, view.getUint32(4, true) + 8);
  for (let at = 12; at + 8 <= end;) {
    const type = ascii(bytes, at, 4), length = view.getUint32(at + 4, true), next = at + 8 + length + (length & 1);
    if (at + 8 + length > bytes.length) throw new Error('Truncated WebP.');
    if (type === 'EXIF') { const start = at + 8 + (ascii(bytes, at + 8, 6) === 'Exif\0\0' ? 6 : 0); turned = orientation(bytes.subarray(start, at + 8 + length)); }
    else if (type !== 'XMP ') { const chunk = bytes.slice(at, next); if (type === 'VP8X') extended = chunk; parts.push(chunk); }
    at = next;
  }
  if (extended) extended[8] &= ~(turned === 1 ? 12 : 4);
  if (turned !== 1) { const data = minimalExif(turned), head = new Uint8Array(8); head.set([69, 88, 73, 70]); new DataView(head.buffer).setUint32(4, data.length, true); parts.push(head, data); }
  const result = join(parts); new DataView(result.buffer).setUint32(4, result.length - 8, true);
  return { bytes: result, type: 'image/webp', extension: 'webp' };
}
// True when a photo carries GPS coordinates in its EXIF or XMP data. HEIC keeps
// EXIF as a plain item, so looking for the marker works for every format.
export function hasLocation(bytes) {
  const gps = tiff => {
    try {
      const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength), little = ascii(tiff, 0, 2) === 'II';
      if (!little && ascii(tiff, 0, 2) !== 'MM' || view.getUint16(2, little) !== 42) return false;
      const at = view.getUint32(4, little), count = Math.min(view.getUint16(at, little), 4096);
      for (let index = 0; index < count; index++) {
        const entry = at + 2 + index * 12;
        // An empty GPS directory, or one with only a version tag, is not a location.
        if (view.getUint16(entry, little) === 0x8825) {
          const directory = view.getUint32(entry + 8, little), tags = Math.min(view.getUint16(directory, little), 64);
          for (let tag = 0; tag < tags; tag++) if (view.getUint16(directory + 2 + tag * 12, little) === 2) return true;
        }
      }
    } catch { /* An unreadable directory holds no usable location. */ }
    return false;
  };
  const text = new TextDecoder('latin1');
  for (let at = 0; at + 8 < bytes.length; at++) {
    if (bytes[at] === 69 && bytes[at + 1] === 120 && ascii(bytes, at, 6) === 'Exif\0\0' && gps(bytes.subarray(at + 6))) return true;
    if ((bytes[at] === 73 || bytes[at] === 77) && bytes[at + 1] === bytes[at] && (bytes[at + 2] === 42 || bytes[at + 3] === 42) && gps(bytes.subarray(at))) return true;
    if (bytes[at] === 60 && ascii(bytes, at, 10) === '<x:xmpmeta' && /GPSLatitude/.test(text.decode(bytes.subarray(at, at + 65536)))) return true;
  }
  return false;
}
export function stripMetadata(bytes) {
  if (bytes[0] === 255 && bytes[1] === 216) {
    const parts = [bytes.subarray(0, 2)]; let at = 2;
    while (at < bytes.length) {
      const start = at;
      if (bytes[at++] !== 255) throw new Error('Invalid JPG marker.');
      while (bytes[at] === 255) at++;
      const marker = bytes[at++];
      if (marker === 217) { parts.push(bytes.subarray(start, at)); return { bytes: join(parts), type: 'image/jpeg', extension: 'jpg' }; }
      if (marker === 1 || (marker >= 208 && marker <= 215)) { parts.push(bytes.subarray(start, at)); continue; }
      if (at + 2 > bytes.length) throw new Error('Truncated JPG.');
      const length = (bytes[at] << 8) | bytes[at + 1], end = at + length;
      if (length < 2 || end > bytes.length) throw new Error('Truncated JPG segment.');
      const payload = bytes.subarray(at + 2, end);
      if (marker === 218) {
        // Preserve entropy-coded pixels, then parse the next real marker too.
        // Progressive JPEGs may have metadata between their scans.
        let next = end;
        while (next < bytes.length) {
          if (bytes[next] !== 255) { next++; continue; }
          let following = next + 1; while (bytes[following] === 255) following++;
          if (bytes[following] === 0 || bytes[following] >= 208 && bytes[following] <= 215) { next = following + 1; continue; }
          break;
        }
        parts.push(bytes.subarray(start, next)); at = next; continue;
      }
      if (marker === 225 && ascii(payload, 0, 6) === 'Exif\0\0') {
        const value = orientation(payload.subarray(6));
        if (value !== 1) { const data = join([new Uint8Array([69,120,105,102,0,0]), minimalExif(value)]); parts.push(new Uint8Array([255,225,0,data.length + 2]), data); }
      } else if (marker === 224 && ascii(payload, 0, 5) === 'JFIF\0' && payload.length >= 14) {
        const jfif = payload.slice(0, 14); jfif[12] = jfif[13] = 0;
        parts.push(new Uint8Array([255,224,0,16]), jfif);
      } else if ((marker === 226 && ascii(payload, 0, 12) === 'ICC_PROFILE\0') || (marker === 238 && ascii(payload, 0, 5) === 'Adobe') || (marker < 224 || marker > 239) && marker !== 254) parts.push(bytes.subarray(start, end));
      at = end;
    }
    throw new Error('Incomplete JPG.');
  }
  if (ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') {
    const parts = [bytes.subarray(0, 8)], v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const safe = new Set(['cHRM','gAMA','iCCP','sRGB','pHYs','tRNS','sBIT','acTL','fcTL','fdAT','cICP','mDCV','cLLI']);
    for (let at = 8; at + 12 <= bytes.length;) {
      const length = v.getUint32(at), end = at + length + 12;
      if (end > bytes.length) throw new Error('Truncated PNG chunk.');
      const type = ascii(bytes, at + 4, 4);
      if (type === 'eXIf') { const value = orientation(bytes.subarray(at + 8, end - 4)); if (value !== 1) parts.push(pngChunk('eXIf', minimalExif(value))); }
      else if (type[0] === type[0].toUpperCase() || safe.has(type)) parts.push(bytes.subarray(at, end));
      if (type === 'IEND') return { bytes: join(parts), type: 'image/png', extension: 'png' };
      at = end;
    }
    throw new Error('Incomplete PNG.');
  }
  throw new Error('Choose a JPG or PNG. Other formats aren’t supported by the metadata cleaner.');
}
