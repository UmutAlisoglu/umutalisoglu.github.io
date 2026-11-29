// PDF text editing, without a server.
//
// A PDF does not store paragraphs, only glyphs placed at positions. So a "text edit" is an
// overlay: the original text is covered with a patch in the page colour and the new text is
// drawn on top in a standard font (or Noto Sans for characters outside Latin-1). This file
// holds the parts that do not need a browser: grouping pdf.js text items into editable lines,
// sampling colours, geometry and writing the edited file with pdf-lib.
export const EDIT_LIMIT = 25 * 1024 * 1024;
export const PAGE_LIMIT = 200;

// Vertical extent of a line, as fractions of the font size (above and below the baseline).
const ASCENT = 0.86, DESCENT = 0.24, PAD = 1.3;

const STANDARD = {
  sans: ['Helvetica', 'HelveticaBold', 'HelveticaOblique', 'HelveticaBoldOblique'],
  serif: ['TimesRoman', 'TimesRomanBold', 'TimesRomanItalic', 'TimesRomanBoldItalic'],
  mono: ['Courier', 'CourierBold', 'CourierOblique', 'CourierBoldOblique'],
};
export const standardFontName = (family, bold, italic) => (STANDARD[family] || STANDARD.sans)[(bold ? 1 : 0) + (italic ? 2 : 0)];

// Guess the closest standard font from the embedded font's name and pdf.js' CSS family.
export function describeFont(fontName = '', cssFamily = '') {
  const name = `${fontName} ${cssFamily}`.toLowerCase();
  const family = /courier|mono|consol|typewriter|menlo|code/.test(name) ? 'mono'
    : /sans|arial|helvet|calibri|verdana|tahoma|segoe|roboto|open ?sans|noto|inter|futura|gothic|lato/.test(name) ? 'sans'
      : /times|serif|georgia|garamond|palatino|cambria|minion|book|roman|lora|charter/.test(name) ? 'serif' : 'sans';
  return { family, bold: /bold|black|heavy|semibold|demi/.test(name), italic: /italic|oblique/.test(name) };
}

export const toHex = ([r, g, b]) => `#${[r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
export function fromHex(value, fallback = [0, 0, 0]) {
  const match = /^#?([0-9a-f]{6})$/i.exec(String(value).trim());
  return match ? [0, 2, 4].map(i => parseInt(match[1].slice(i, i + 2), 16)) : fallback;
}

// pdf.js returns many small items, often one per word or even per glyph run. Merge the ones
// that sit on the same baseline with the same font and size into one editable line.
export function groupTextItems(items, styles = {}) {
  const out = [];
  let cur = null;
  const flush = () => {
    if (cur && cur.str.trim()) {
      const along = (cur.endX - cur.x) * cur.dx + (cur.endY - cur.y) * cur.dy;
      const given = styles[cur.fontName] || {}, guess = describeFont(cur.fontName, given.fontFamily);
      const style = { family: guess.family, bold: guess.bold || Boolean(given.bold), italic: guess.italic || Boolean(given.italic) };
      out.push({ id: `s${out.length}`, str: cur.str.replace(/\s+$/, ''), x: cur.x, y: cur.y, width: Math.max(along, 0), fontSize: cur.fs, angle: cur.angle, fontName: cur.fontName, ...style });
    }
    cur = null;
  };
  for (const item of items) {
    if (typeof item?.str !== 'string' || !Array.isArray(item.transform)) continue;
    if (styles[item.fontName]?.vertical) { flush(); continue; }
    const [a, b, , , tx, ty] = item.transform;
    const fs = Math.hypot(a, b);
    if (!item.str) { if (item.hasEOL) flush(); continue; }
    if (!fs || !Number.isFinite(fs) || !Number.isFinite(tx) || !Number.isFinite(ty)) { flush(); continue; }
    const angle = Math.atan2(b, a), dx = Math.cos(angle), dy = Math.sin(angle), width = Number.isFinite(item.width) ? item.width : 0;
    if (cur) {
      const rx = tx - cur.endX, ry = ty - cur.endY;
      const along = rx * dx + ry * dy, across = -rx * dy + ry * dx;
      const same = item.fontName === cur.fontName && Math.abs(angle - cur.angle) < 0.02 && Math.abs(fs - cur.fs) < Math.max(0.5, fs * 0.08)
        && Math.abs(across) < fs * 0.25 && along > -fs * 0.4 && along < fs * 1.5;
      if (same) {
        if (along > fs * 0.12 && !/\s$/.test(cur.str) && !/^\s/.test(item.str)) cur.str += ' ';
        cur.str += item.str; cur.endX = tx + dx * width; cur.endY = ty + dy * width;
        if (item.hasEOL) flush();
        continue;
      }
      flush();
    }
    cur = { str: item.str, x: tx, y: ty, endX: tx + dx * width, endY: ty + dy * width, fs, angle, dx, dy, fontName: item.fontName };
    if (item.hasEOL) flush();
  }
  flush();
  return out;
}

// Four corners (PDF user space) of the patch that hides a line of original text.
export function coverQuad({ x, y, angle = 0, width, fontSize }) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const x0 = -PAD, x1 = width + PAD, y0 = -DESCENT * fontSize - PAD * 0.5, y1 = ASCENT * fontSize + PAD * 0.5;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([lx, ly]) => [x + lx * c - ly * s, y + lx * s + ly * c]);
}

// Page colour around a box and the colour of the text inside it, from rendered pixels.
// image: { data: Uint8ClampedArray (RGBA), width, height }; box in pixels.
export function sampleColors(image, box) {
  const { data, width, height } = image;
  const x0 = Math.max(0, Math.floor(box.x0)), x1 = Math.min(width - 1, Math.ceil(box.x1));
  const y0 = Math.max(0, Math.floor(box.y0)), y1 = Math.min(height - 1, Math.ceil(box.y1));
  if (x1 < x0 || y1 < y0) return { bg: [255, 255, 255], fg: [0, 0, 0] };
  const px = (x, y) => { const i = (y * width + x) * 4; return [data[i], data[i + 1], data[i + 2]]; };
  const bins = new Map();
  const count = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const [r, g, b] = px(x, y), key = (r >> 4) << 8 | (g >> 4) << 4 | (b >> 4);
    const bin = bins.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    bin.n++; bin.r += r; bin.g += g; bin.b += b; bins.set(key, bin);
  };
  for (let x = x0 - 3; x <= x1 + 3; x++) { count(x, y0 - 3); count(x, y1 + 3); }
  for (let y = y0; y <= y1; y++) { count(x0 - 3, y); count(x1 + 3, y); }
  let best = null;
  for (const bin of bins.values()) if (!best || bin.n > best.n) best = bin;
  const bg = best ? [best.r / best.n, best.g / best.n, best.b / best.n].map(Math.round) : [255, 255, 255];
  const dist = ([r, g, b]) => (r - bg[0]) ** 2 + (g - bg[1]) ** 2 + (b - bg[2]) ** 2;
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0 + 1) * (y1 - y0 + 1)) / 30000)));
  let far = 0;
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) far = Math.max(far, dist(px(x, y)));
  const luma = (bg[0] * 299 + bg[1] * 587 + bg[2] * 114) / 1000;
  if (far < 60 * 60) return { bg, fg: luma > 140 ? [0, 0, 0] : [255, 255, 255] };
  let n = 0, r = 0, g = 0, b = 0;
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
    const p = px(x, y);
    if (dist(p) >= far * 0.8) { n++; r += p[0]; g += p[1]; b += p[2]; }
  }
  return { bg, fg: n ? [r / n, g / n, b / n].map(Math.round) : [0, 0, 0] };
}

// Place (x, y, angle) from PDF user space on a flattened page. `transform` is the pdf.js
// viewport transform at scale 1, `height` the flattened page height in points.
export function viewPlacement(transform, height, x, y, angle = 0) {
  const [a, b, c, d, e, f] = transform;
  const co = Math.cos(angle), si = Math.sin(angle);
  return { x: a * x + c * y + e, y: height - (b * x + d * y + f), angle: -Math.atan2(b * co + d * si, a * co + c * si) };
}

export function viewPoint(transform, height, x, y) {
  const [a, b, c, d, e, f] = transform;
  return { x: a * x + c * y + e, y: height - (b * x + d * y + f) };
}

export function viewBox(transform, height, x, y, width, boxHeight) {
  const p1 = viewPoint(transform, height, x, y);
  const p2 = viewPoint(transform, height, x + width, y + boxHeight);
  return {
    x: Math.min(p1.x, p2.x),
    y: Math.min(p1.y, p2.y),
    width: Math.abs(p2.x - p1.x),
    height: Math.abs(p2.y - p1.y),
  };
}

// Characters the standard PDF fonts can draw (Latin-1 plus the Windows-1252 extras).
const WIN_EXTRA = new Set('\u20ac\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u017d\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u017e\u0178');
export const needsUnicode = text => [...String(text)].some(ch => ch.codePointAt(0) > 255 && !WIN_EXTRA.has(ch));

const cleanLine = text => String(text).replace(/[\r\n\t\u2028\u2029]+/g, ' ');
const cleanLines = text => String(text).replace(/\r\n?/g, '\n').split('\n').map(line => line.replace(/[\t\u2028\u2029]+/g, ' '));
const clamp01 = (v, fallback = 1) => Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : fallback;
const toRgb = (color, rgbFn, fallback = [0, 0, 0]) => {
  const [r, g, b] = Array.isArray(color) && color.length >= 3 ? color : fallback;
  return rgbFn(Math.max(0, Math.min(255, r)) / 255, Math.max(0, Math.min(255, g)) / 255, Math.max(0, Math.min(255, b)) / 255);
};

// edits: array of page edits (0-based output `page` index):
//   - replace: { page, kind: 'replace', x, y, angle, width, fontSize, text, removed, family, bold, italic, size, color, bg }
//   - add: { page, kind: 'add', x, y, angle, text, family, bold, italic, size, color } (supports \n multi-line)
//   - whiteout: { page, kind: 'whiteout', x, y, width, height, color }
//   - highlight: { page, kind: 'highlight', x, y, width, height, color, opacity }
//   - shape: { page, kind: 'shape', shape: 'rect'|'ellipse'|'line'|'arrow', x, y, width, height, x2, y2, stroke, fill, strokeWidth, opacity }
//   - draw: { page, kind: 'draw', points: [[x, y], ...], color, strokeWidth, opacity }
//   - image / signature: { page, kind: 'image'|'signature', x, y, width, height, bytes: Uint8Array, mime, opacity }
//   - stamp: { page, kind: 'stamp', stamp: 'check'|'cross'|'dot'|'text', text, x, y, width, height, color }
// options.flat: Map(pageIndex -> { jpeg: Uint8Array, width, height, transform })
// options.pageOps: [{ sourceIndex: number|null, rotateDelta?: number, width?: number, height?: number }]
// options.formValues: { [fieldName]: string | boolean }
// options.loadUnicodeFont: async () => bytes of a TrueType font for characters outside Latin-1.
export async function buildEditedPdf(bytes, edits, { flat = new Map(), pageOps = null, formValues = null, loadUnicodeFont } = {}) {
  const { PDFDocument, StandardFonts, BlendMode, LineCapStyle, rgb, degrees } = await import('pdf-lib');
  const srcDoc = await PDFDocument.load(bytes, { updateMetadata: false });
  const srcCount = srcDoc.getPageCount();
  const hasPageOps = Array.isArray(pageOps) && pageOps.length > 0;
  const structural = hasPageOps && (
    pageOps.length !== srcCount ||
    pageOps.some((op, idx) => op.sourceIndex === null || op.sourceIndex !== idx)
  );

  let doc = srcDoc;
  let changed = 0;

  if (structural) {
    doc = await PDFDocument.create();
    const copyMeta = (get, set) => { try { const v = get(); if (v) set(v); } catch {} };
    copyMeta(() => srcDoc.getTitle(), v => doc.setTitle(v));
    copyMeta(() => srcDoc.getAuthor(), v => doc.setAuthor(v));
    copyMeta(() => srcDoc.getSubject(), v => doc.setSubject(v));
    copyMeta(() => srcDoc.getCreator(), v => doc.setCreator(v));
    const needed = [...new Set(pageOps.map(op => op.sourceIndex).filter(i => Number.isInteger(i) && i >= 0 && i < srcCount))];
    const copiedMap = new Map();
    if (needed.length) {
      const copied = await doc.copyPages(srcDoc, needed);
      needed.forEach((srcIdx, k) => copiedMap.set(srcIdx, copied[k]));
    }
    for (let i = 0; i < pageOps.length; i++) {
      const op = pageOps[i];
      if (op.sourceIndex === null || !copiedMap.has(op.sourceIndex)) {
        doc.addPage([op.width || 595, op.height || 842]);
      } else {
        const page = doc.addPage(copiedMap.get(op.sourceIndex));
        const delta = ((op.rotateDelta || 0) % 360 + 360) % 360;
        if (delta && !flat.has(i)) {
          page.setRotation(degrees((page.getRotation().angle + delta) % 360));
        }
      }
    }
    changed++;
  } else if (hasPageOps) {
    for (let i = 0; i < pageOps.length; i++) {
      const delta = ((pageOps[i].rotateDelta || 0) % 360 + 360) % 360;
      if (delta) {
        if (!flat.has(i)) {
          const page = doc.getPage(i);
          page.setRotation(degrees((page.getRotation().angle + delta) % 360));
        }
        changed++;
      }
    }
  }

  if (formValues && typeof formValues === 'object' && !structural) {
    const entries = Object.entries(formValues);
    if (entries.length) {
      try {
        const form = doc.getForm();
        let filled = 0;
        for (const [name, value] of entries) {
          try {
            const field = form.getField(name);
            if (typeof field.check === 'function') {
              if (value) field.check(); else field.uncheck();
              filled++;
            } else if (typeof field.setText === 'function') {
              field.setText(String(value ?? ''));
              filled++;
            } else if (typeof field.select === 'function') {
              if (value) field.select(String(value));
              filled++;
            }
          } catch { /* ignore unknown or incompatible field */ }
        }
        if (filled) {
          changed += filled;
          try { form.updateFieldAppearances(); } catch { /* custom font appearances may fail */ }
        }
      } catch { /* document has no AcroForm */ }
    }
  }

  const warnings = [], fonts = new Map(), imageCache = new Map();
  let unicode = null, covered = null;
  const unicodeFont = async () => {
    if (unicode) return unicode;
    if (!loadUnicodeFont) throw new Error('Noto Sans is needed for these characters but could not be loaded.');
    const { default: fontkit } = await import('@pdf-lib/fontkit');
    doc.registerFontkit(fontkit);
    unicode = await doc.embedFont(await loadUnicodeFont(), { subset: true });
    covered = new Set(unicode.getCharacterSet());
    return unicode;
  };
  const standard = async (family, bold, italic) => {
    const name = standardFontName(family, bold, italic);
    if (!fonts.has(name)) fonts.set(name, await doc.embedFont(StandardFonts[name]));
    return fonts.get(name);
  };
  const encodable = (font, text) => { try { font.encodeText(text.replace(/\n/g, ' ')); return true; } catch { return false; } };
  const pick = async (rawText, family, bold, italic, singleLine = true) => {
    const text = singleLine ? cleanLine(rawText) : rawText;
    if (family !== 'unicode') {
      const font = await standard(family, bold, italic);
      if (encodable(font, text)) return { font, text };
    }
    const font = await unicodeFont();
    const missing = [...new Set([...text])].filter(ch => ch !== '\n' && !covered.has(ch.codePointAt(0)));
    if (missing.length) warnings.push(`Some characters (${missing.slice(0, 6).join(' ')}) are not in the fallback font and will show as empty squares.`);
    return { font, text };
  };
  const embedGraphic = async (edit) => {
    if (!(edit.bytes instanceof Uint8Array) || !edit.bytes.length) return null;
    const key = edit.bytes;
    if (imageCache.has(key)) return imageCache.get(key);
    const embedded = edit.mime === 'image/jpeg' ? await doc.embedJpg(edit.bytes) : await doc.embedPng(edit.bytes);
    imageCache.set(key, embedded);
    return embedded;
  };

  const byPage = new Map();
  for (const edit of edits) {
    if (!Number.isInteger(edit.page) || edit.page < 0 || edit.page >= doc.getPageCount()) continue;
    if (!byPage.has(edit.page)) byPage.set(edit.page, []);
    byPage.get(edit.page).push(edit);
  }

  for (const [index, group] of [...byPage].sort((a, b) => a[0] - b[0])) {
    const raster = flat.get(index);
    let page = doc.getPage(index);
    if (raster) {
      const image = await doc.embedJpg(raster.jpeg);
      doc.insertPage(index, [raster.width, raster.height]);
      doc.removePage(index + 1);
      page = doc.getPage(index);
      page.drawImage(image, { x: 0, y: 0, width: raster.width, height: raster.height });
    } else {
      for (const edit of group) {
        if (edit.kind === 'replace') {
          const [[cx, cy]] = coverQuad(edit);
          const angle = edit.angle || 0, w = edit.width + 2 * PAD, h = (ASCENT + DESCENT) * edit.fontSize + PAD;
          page.drawRectangle({ x: cx, y: cy, width: w, height: h, rotate: degrees(angle * 180 / Math.PI), color: toRgb(edit.bg, rgb, [255, 255, 255]), borderWidth: 0 });
        } else if (edit.kind === 'whiteout') {
          page.drawRectangle({ x: edit.x, y: edit.y, width: Math.max(1, edit.width || 1), height: Math.max(1, edit.height || 1), color: toRgb(edit.color, rgb, [255, 255, 255]), borderWidth: 0 });
        }
      }
    }

    const mapPoint = (x, y) => raster ? viewPoint(raster.transform, raster.height, x, y) : { x, y };
    const mapBox = (x, y, w, h) => raster ? viewBox(raster.transform, raster.height, x, y, w, h) : { x, y, width: w, height: h };

    // 1. Highlights (multiply blend)
    for (const edit of group) {
      if (edit.kind !== 'highlight') continue;
      changed++;
      const box = mapBox(edit.x, edit.y, Math.max(1, edit.width || 1), Math.max(1, edit.height || 1));
      page.drawRectangle({
        x: box.x, y: box.y, width: box.width, height: box.height,
        color: toRgb(edit.color, rgb, [254, 240, 138]),
        opacity: clamp01(edit.opacity, 0.38),
        blendMode: BlendMode.Multiply,
        borderWidth: 0,
      });
    }

    // 2. Vector shapes
    for (const edit of group) {
      if (edit.kind !== 'shape') continue;
      changed++;
      const op = clamp01(edit.opacity, 1);
      const sw = Math.max(0.5, edit.strokeWidth || 2);
      const strokeColor = edit.stroke ? toRgb(edit.stroke, rgb, [31, 63, 184]) : undefined;
      const fillColor = edit.fill ? toRgb(edit.fill, rgb, [230, 237, 252]) : undefined;
      if (edit.shape === 'line' || edit.shape === 'arrow') {
        const p1 = mapPoint(edit.x, edit.y);
        const p2 = mapPoint(edit.x2 ?? (edit.x + (edit.width || 0)), edit.y2 ?? (edit.y + (edit.height || 0)));
        const color = strokeColor || rgb(0.12, 0.25, 0.72);
        page.drawLine({ start: p1, end: p2, thickness: sw, color, opacity: op, lineCap: LineCapStyle.Round });
        if (edit.shape === 'arrow') {
          const ang = Math.atan2(p2.y - p1.y, p2.x - p1.x);
          const head = Math.max(8, sw * 4.2);
          const spread = 0.48; // ~27.5 deg
          page.drawLine({ start: p2, end: { x: p2.x - head * Math.cos(ang - spread), y: p2.y - head * Math.sin(ang - spread) }, thickness: sw, color, opacity: op, lineCap: LineCapStyle.Round });
          page.drawLine({ start: p2, end: { x: p2.x - head * Math.cos(ang + spread), y: p2.y - head * Math.sin(ang + spread) }, thickness: sw, color, opacity: op, lineCap: LineCapStyle.Round });
        }
      } else if (edit.shape === 'ellipse') {
        const box = mapBox(edit.x, edit.y, Math.max(1, edit.width || 1), Math.max(1, edit.height || 1));
        page.drawEllipse({
          x: box.x + box.width / 2, y: box.y + box.height / 2,
          xScale: box.width / 2, yScale: box.height / 2,
          borderColor: strokeColor, borderWidth: strokeColor ? sw : 0,
          color: fillColor, opacity: op, borderOpacity: op,
        });
      } else {
        const box = mapBox(edit.x, edit.y, Math.max(1, edit.width || 1), Math.max(1, edit.height || 1));
        page.drawRectangle({
          x: box.x, y: box.y, width: box.width, height: box.height,
          borderColor: strokeColor, borderWidth: strokeColor ? sw : 0,
          color: fillColor, opacity: op, borderOpacity: op,
        });
      }
    }

    // 3. Freehand ink strokes
    for (const edit of group) {
      if (edit.kind !== 'draw' || !Array.isArray(edit.points) || !edit.points.length) continue;
      changed++;
      const color = toRgb(edit.color, rgb, [17, 24, 39]);
      const sw = Math.max(0.5, edit.strokeWidth || 2.5);
      const op = clamp01(edit.opacity, 1);
      const pts = edit.points.map(([px, py]) => mapPoint(px, py));
      if (pts.length === 1) {
        page.drawCircle({ x: pts[0].x, y: pts[0].y, size: sw / 2, color, opacity: op });
      } else {
        for (let i = 1; i < pts.length; i++) {
          page.drawLine({ start: pts[i - 1], end: pts[i], thickness: sw, color, opacity: op, lineCap: LineCapStyle.Round });
        }
      }
    }

    // 4. Images & signatures
    for (const edit of group) {
      if (edit.kind !== 'image' && edit.kind !== 'signature') continue;
      const embedded = await embedGraphic(edit);
      if (!embedded) continue;
      changed++;
      const box = mapBox(edit.x, edit.y, Math.max(4, edit.width || 80), Math.max(4, edit.height || 40));
      page.drawImage(embedded, { x: box.x, y: box.y, width: box.width, height: box.height, opacity: clamp01(edit.opacity, 1) });
    }

    // 5. Stamps (check, cross, dot, or bordered text stamp)
    for (const edit of group) {
      if (edit.kind !== 'stamp') continue;
      changed++;
      const box = mapBox(edit.x, edit.y, Math.max(8, edit.width || 18), Math.max(8, edit.height || 18));
      const color = toRgb(edit.color, rgb, [22, 101, 52]);
      const sw = Math.max(1.6, Math.min(box.width, box.height) * 0.14);
      if (edit.stamp === 'check') {
        const p1 = { x: box.x + box.width * 0.15, y: box.y + box.height * 0.45 };
        const p2 = { x: box.x + box.width * 0.42, y: box.y + box.height * 0.18 };
        const p3 = { x: box.x + box.width * 0.88, y: box.y + box.height * 0.82 };
        page.drawLine({ start: p1, end: p2, thickness: sw, color, lineCap: LineCapStyle.Round });
        page.drawLine({ start: p2, end: p3, thickness: sw, color, lineCap: LineCapStyle.Round });
      } else if (edit.stamp === 'cross') {
        page.drawLine({ start: { x: box.x + box.width * 0.18, y: box.y + box.height * 0.18 }, end: { x: box.x + box.width * 0.82, y: box.y + box.height * 0.82 }, thickness: sw, color, lineCap: LineCapStyle.Round });
        page.drawLine({ start: { x: box.x + box.width * 0.18, y: box.y + box.height * 0.82 }, end: { x: box.x + box.width * 0.82, y: box.y + box.height * 0.18 }, thickness: sw, color, lineCap: LineCapStyle.Round });
      } else if (edit.stamp === 'dot') {
        page.drawCircle({ x: box.x + box.width / 2, y: box.y + box.height / 2, size: Math.min(box.width, box.height) * 0.36, color });
      } else {
        const label = cleanLine(edit.text || 'APPROVED').trim() || 'APPROVED';
        const fontSize = Math.max(9, Math.min(18, box.height * 0.48));
        const { font, text } = await pick(label, 'sans', true, false, true);
        page.drawRectangle({ x: box.x, y: box.y, width: box.width, height: box.height, borderColor: color, borderWidth: 1.8, opacity: 0.08, color });
        const textWidth = font.widthOfTextAtSize(text, fontSize);
        page.drawText(text, {
          x: box.x + Math.max(6, (box.width - textWidth) / 2),
          y: box.y + (box.height - fontSize * 0.72) / 2,
          size: fontSize, font, color,
        });
      }
    }

    // 6. Text replacements and added text (supports multi-line \n for added text)
    for (const edit of group) {
      if (edit.kind === 'whiteout') { changed++; continue; }
      if (edit.kind !== 'replace' && edit.kind !== 'add') continue;
      changed++;
      const lines = edit.kind === 'add' ? cleanLines(edit.text) : [cleanLine(edit.text)];
      if (edit.removed || !lines.some(line => line.trim())) continue;
      const size = edit.size || edit.fontSize || 12;
      const { font, text } = await pick(lines.join('\n'), edit.family, edit.bold, edit.italic, false);
      const where = raster ? viewPlacement(raster.transform, raster.height, edit.x, edit.y, edit.angle || 0) : { x: edit.x, y: edit.y, angle: edit.angle || 0 };
      const color = toRgb(edit.color, rgb, [0, 0, 0]);
      const rad = where.angle, step = size * 1.25;
      const rendered = text.split('\n');
      rendered.forEach((lineText, lineIndex) => {
        if (!lineText.trim()) return;
        const offsetX = lineIndex * step * Math.sin(rad);
        const offsetY = -lineIndex * step * Math.cos(rad);
        page.drawText(lineText, {
          x: where.x + offsetX,
          y: where.y + offsetY,
          size, font, color,
          rotate: degrees(rad * 180 / Math.PI),
        });
      });
    }
  }
  return { bytes: await doc.save(), warnings: [...new Set(warnings)], changed };
}

export function ocrBlocksToSegments(blocks, imageWidth, imageHeight, viewport) {
  if (!Array.isArray(blocks) || !imageWidth || !imageHeight || !viewport) return [];
  const sx = viewport.width / imageWidth, sy = viewport.height / imageHeight;
  const out = [];
  for (const block of blocks) {
    for (const para of block?.paragraphs || []) {
      for (const line of para?.lines || []) {
        const str = String(line?.text || '').replace(/[\r\n\t]+/g, ' ').trim();
        if (!str) continue;
        if (typeof line.confidence === 'number' && line.confidence < 15) continue;
        const b = line.bbox;
        if (!b || (b.x1 - b.x0) < 4 || (b.y1 - b.y0) < 4) continue;
        const vx0 = b.x0 * sx, vx1 = b.x1 * sx, vy0 = b.y0 * sy, vy1 = b.y1 * sy;
        const base = line.baseline;
        const vyBase = (base && Number.isFinite(base.y0) && Number.isFinite(base.y1) && base.y0 >= b.y0 && base.y0 <= b.y1 + 6)
          ? ((base.y0 + base.y1) * 0.5 * sy)
          : (vy1 - (vy1 - vy0) * 0.18);
        const startPdf = viewport.convertToPdfPoint(vx0, vyBase);
        const endPdf = viewport.convertToPdfPoint(vx1, vyBase);
        const topPdf = viewport.convertToPdfPoint(vx0, vy0);
        const botPdf = viewport.convertToPdfPoint(vx0, vy1);
        const width = Math.max(4, Math.hypot(endPdf[0] - startPdf[0], endPdf[1] - startPdf[1]));
        const height = Math.hypot(topPdf[0] - botPdf[0], topPdf[1] - botPdf[1]);
        const angle = Math.atan2(endPdf[1] - startPdf[1], endPdf[0] - startPdf[0]);
        const fontSize = Math.max(6, Math.min(96, Math.round(height * 0.85 * 10) / 10));
        out.push({
          id: `ocr${out.length}`,
          str,
          x: startPdf[0],
          y: startPdf[1],
          width,
          fontSize,
          angle: Math.abs(angle) < 1e-6 ? 0 : angle,
          fontName: 'ocr',
          family: 'sans',
          bold: false,
          italic: false,
          ocr: true,
        });
      }
    }
  }
  return out;
}

export function replaceTextMatches(text, query, replacement = '', { caseSensitive = false } = {}) {
  const source = String(text ?? '');
  const needle = String(query ?? '');
  if (!needle) return { text: source, count: 0 };
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi');
  let count = 0;
  const next = source.replace(regex, () => { count++; return String(replacement ?? ''); });
  return { text: next, count };
}
