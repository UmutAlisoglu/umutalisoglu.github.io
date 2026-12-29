import { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream, decodePDFRawStream } from 'pdf-lib';

// Which pictures inside a PDF can be made smaller, and how to read and write their pixels.
const name = PDFName.of;
const number = value => value instanceof PDFNumber ? value.asNumber() : undefined;
const filtersOf = dict => {
  const filter = dict.lookup(name('Filter'));
  if (!filter) return [];
  return filter instanceof PDFArray ? Array.from({ length: filter.size() }, (_, i) => String(filter.lookup(i))) : [String(filter)];
};
const WRAPPERS = ['/FlateDecode', '/ASCII85Decode', '/ASCIIHexDecode'];

/** 1 for grey, 3 for RGB, or null for colour spaces that are left alone (CMYK, palettes, spot colours). */
export function channelsOf(context, dict) {
  const space = context.lookup(dict.get(name('ColorSpace')));
  const plain = value => ({ '/DeviceRGB': 3, '/CalRGB': 3, '/DeviceGray': 1, '/CalGray': 1 }[String(value)] || null);
  if (space instanceof PDFName) return plain(space);
  if (!(space instanceof PDFArray)) return null;
  const family = String(space.lookup(0));
  if (family !== '/ICCBased') return plain(family);
  const count = number(space.lookup(1)?.dict?.lookup(name('N')));
  return count === 1 || count === 3 ? count : null;
}

/** { format: 'jpeg' | 'samples', channels } for pictures that can be recompressed, otherwise null. */
export function imageKind(context, dict, contents) {
  if (['Mask', 'Decode', 'ImageMask', 'Alternates', 'SMaskInData'].some(key => dict.has(name(key))) || number(dict.lookup(name('BitsPerComponent'))) !== 8) return null;
  // A matte means the colours were mixed with the mask and must keep the same size.
  const mask = dict.lookup(name('SMask'));
  if (mask?.dict?.has(name('Matte'))) return null;
  const channels = channelsOf(context, dict), filters = filtersOf(dict);
  if (!channels || !filters.length) return null;
  if (filters.at(-1) === '/DCTDecode') {
    if (dict.has(name('DecodeParms')) || !filters.slice(0, -1).every(filter => WRAPPERS.includes(filter))) return null;
    // CMYK or grey pictures labelled as something else would change colour.
    return filters.length > 1 || jpegChannels(contents) === channels ? { format: 'jpeg', channels } : null;
  }
  return filters.at(-1) === '/FlateDecode' && (filters.length === 1 || !dict.has(name('DecodeParms')) && filters.slice(0, -1).every(filter => WRAPPERS.includes(filter))) ? { format: 'samples', channels } : null;
}

export function jpegChannels(bytes) {
  for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff;) {
    const marker = bytes[at + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return bytes[at + 9];
    at += 2 + (bytes[at + 2] << 8 | bytes[at + 3]);
  }
  return 0;
}

/** The JPEG file itself, without the text or ZIP packing some programs put around it. */
export async function jpegBytes(stream) {
  const bytes = unwrapped(stream);
  if (bytes !== stream.contents && jpegChannels(bytes) !== channelsOf(stream.dict.context, stream.dict)) throw new Error('Unexpected colours.');
  return bytes;
}
function unwrapped(stream) {
  const filters = filtersOf(stream.dict);
  if (filters.length === 1) return stream.contents;
  const wrapper = PDFDict.withContext(stream.dict.context), list = PDFArray.withContext(stream.dict.context);
  for (const filter of filters.slice(0, -1)) list.push(name(filter.slice(1)));
  wrapper.set(name('Filter'), list);
  return decodePDFRawStream(PDFRawStream.of(wrapper, stream.contents)).decode();
}

/** Uncompressed 8-bit pixels, with the PNG row filters undone. */
export async function decodeSamples(stream, width, height, channels, inflate) {
  let parms = stream.dict.lookup(name('DecodeParms'));
  if (parms instanceof PDFArray) parms = parms.lookup(0);
  const setting = (key, fallback) => parms instanceof PDFDict ? number(parms.lookup(name(key))) ?? fallback : fallback;
  const predictor = setting('Predictor', 1), data = await inflate(unwrapped(stream)), row = width * channels;
  if (predictor === 1) { if (data.length < row * height) throw new Error('Short image.'); return data; }
  if (predictor < 10 || setting('Colors', 1) !== channels || setting('Columns', 1) !== width || setting('BitsPerComponent', 8) !== 8 || data.length < (row + 1) * height) throw new Error('Unsupported rows.');
  return unfilterRows(data, row, height, channels);
}
export function unfilterRows(data, row, height, step) {
  const out = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const type = data[y * (row + 1)], from = y * (row + 1) + 1, to = y * row;
    for (let x = 0; x < row; x++) {
      const left = x >= step ? out[to + x - step] : 0, up = y ? out[to + x - row] : 0, corner = x >= step && y ? out[to + x - row - step] : 0;
      let guess = 0;
      if (type === 1) guess = left;
      else if (type === 2) guess = up;
      else if (type === 3) guess = left + up >> 1;
      else if (type === 4) { const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner); guess = a <= b && a <= c ? left : b <= c ? up : corner; }
      else if (type) throw new Error('Unknown row filter.');
      out[to + x] = data[from + x] + guess;
    }
  }
  return out;
}
export function samplesToRGBA(samples, channels) {
  const count = Math.floor(samples.length / channels), out = new Uint8ClampedArray(count * 4);
  for (let i = 0; i < count; i++) {
    out[i * 4] = samples[i * channels]; out[i * 4 + 1] = samples[i * channels + (channels === 3 ? 1 : 0)];
    out[i * 4 + 2] = samples[i * channels + (channels === 3 ? 2 : 0)]; out[i * 4 + 3] = 255;
  }
  return out;
}
export function rgbaToGray(rgba) {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = rgba[i * 4];
  return out;
}

// Browsers only write colour JPEGs. This small encoder writes real greyscale ones (baseline, with the
// standard tables from the JPEG specification).
const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const DC_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], DC_VALUES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
const AC_VALUES = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa];
function codes(bits, values) {
  const code = new Uint16Array(256), size = new Uint8Array(256);
  for (let length = 1, next = 0, at = 0; length <= 16; length++, next <<= 1) for (let i = 0; i < bits[length - 1]; i++, at++) { code[values[at]] = next++; size[values[at]] = length; }
  return { code, size };
}
const DC = codes(DC_BITS, DC_VALUES), AC = codes(AC_BITS, AC_VALUES);
const COS = Float64Array.from({ length: 64 }, (_, i) => Math.cos((2 * (i & 7) + 1) * (i >> 3) * Math.PI / 16) * (i >> 3 ? .5 : Math.SQRT1_2 / 2));

export function encodeGrayJPEG(gray, width, height, quality) {
  const percent = Math.max(1, Math.min(100, Math.round(quality * 100))), factor = percent < 50 ? 5000 / percent : 200 - percent * 2;
  const table = LUMA.map(value => Math.max(1, Math.min(255, Math.floor((value * factor + 50) / 100))));
  let out = new Uint8Array(Math.max(4096, width * height >> 2)), at = 0, buffer = 0, filled = 0;
  const byte = value => { if (at === out.length) { const more = new Uint8Array(out.length * 2); more.set(out); out = more; } out[at++] = value; };
  const segment = (marker, data) => { byte(0xff); byte(marker); byte(data.length + 2 >> 8); byte(data.length + 2 & 255); data.forEach(byte); };
  const put = (value, size) => {
    buffer = buffer << size | value; filled += size;
    while (filled >= 8) { const next = buffer >> filled - 8 & 255; byte(next); if (next === 255) byte(0); filled -= 8; }
    buffer &= (1 << filled) - 1;
  };
  byte(0xff); byte(0xd8);
  segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  segment(0xdb, [0, ...ZIGZAG.map(i => table[i])]);
  segment(0xc0, [8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 0x11, 0]);
  segment(0xc4, [0, ...DC_BITS, ...DC_VALUES]); segment(0xc4, [0x10, ...AC_BITS, ...AC_VALUES]);
  segment(0xda, [1, 1, 0, 0, 63, 0]);
  const block = new Float64Array(64), half = new Float64Array(64), scaled = new Int32Array(64);
  let previous = 0;
  const magnitude = value => 32 - Math.clz32(Math.abs(value));
  const bits = (value, size) => value < 0 ? value + (1 << size) - 1 : value;
  for (let by = 0; by < height; by += 8) for (let bx = 0; bx < width; bx += 8) {
    for (let y = 0; y < 8; y++) { const line = Math.min(height - 1, by + y) * width; for (let x = 0; x < 8; x++) block[y * 8 + x] = gray[line + Math.min(width - 1, bx + x)] - 128; }
    for (let y = 0; y < 8; y++) for (let u = 0; u < 8; u++) { let sum = 0; for (let x = 0; x < 8; x++) sum += block[y * 8 + x] * COS[u * 8 + x]; half[y * 8 + u] = sum; }
    for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) { let sum = 0; for (let y = 0; y < 8; y++) sum += half[y * 8 + u] * COS[v * 8 + y]; scaled[v * 8 + u] = Math.round(sum / table[v * 8 + u]); }
    const change = scaled[0] - previous, size = magnitude(change); previous = scaled[0];
    put(DC.code[size], DC.size[size]); if (size) put(bits(change, size), size);
    let zeros = 0;
    for (let i = 1; i < 64; i++) {
      const value = scaled[ZIGZAG[i]];
      if (!value) { zeros++; continue; }
      while (zeros > 15) { put(AC.code[0xf0], AC.size[0xf0]); zeros -= 16; }
      const length = magnitude(value), symbol = zeros << 4 | length;
      put(AC.code[symbol], AC.size[symbol]); put(bits(value, length), length); zeros = 0;
    }
    if (zeros) put(AC.code[0], AC.size[0]);
  }
  if (filled) put((1 << 8 - filled) - 1, 8 - filled);
  byte(0xff); byte(0xd9);
  return out.slice(0, at);
}
