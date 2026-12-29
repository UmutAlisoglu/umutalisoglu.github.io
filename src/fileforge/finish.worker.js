import { PDFDocument, PDFName, PDFRawStream, PDFNumber, PDFDict, PDFArray, PDFRef } from 'pdf-lib';
import { minifyContent, deflate, inflate } from './pdf-streams.js';
import { pageSelection } from './advanced-shared.js';
import { stripMetadata, jpegOrientation } from './metadata.js';
import { decodeSamples, encodeGrayJPEG, imageKind, jpegBytes, rgbaToGray, samplesToRGBA } from './pdf-photos.js';

const name = PDFName.of;
const fail = message => { throw new Error(message); };
const report = message => self.postMessage({ type: 'progress', message });
async function loadPDF(file) {
  let doc;
  try { doc = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false }); }
  catch (error) { if (/encrypt/i.test(error.message)) fail('Choose an unlocked PDF. This tool does not remove passwords.'); throw new Error('This PDF could not be read. Try another unlocked copy.'); }
  if (doc.getPageCount() > 200) fail('Choose a PDF with up to 200 pages.');
  // These operations cannot preserve interactive fields or validate signatures.
  if (doc.catalog.has(name('AcroForm')) && doc.getForm().getFields().length) fail('This PDF contains form fields or signatures. Use a plain, unsigned copy.');
  if (doc.catalog.has(name('Perms'))) fail('Use an unsigned PDF without certification permissions.');
  for (const [, object] of doc.context.enumerateIndirectObjects()) if (object instanceof PDFDict && (String(object.get(name('Type'))) === '/Sig' || String(object.get(name('FT'))) === '/Sig')) fail('Use an unsigned PDF. Signatures cannot be preserved by this tool.');
  return doc;
}
function heicDimensions(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let found = false;
  for (let at = 4; at + 16 <= bytes.length; at++) {
    if (bytes[at] === 105 && bytes[at+1] === 115 && bytes[at+2] === 112 && bytes[at+3] === 101 && view.getUint32(at-4) === 20) {
      const w = view.getUint32(at+8), h = view.getUint32(at+12);
      if (!w || !h || w * h > 24e6) fail('HEIC conversion supports up to 24 megapixels. Choose a smaller photo.');
      found = true;
    }
  }
  if (!found) fail('This HEIC has no supported image dimensions. Try exporting a JPG from your phone.');
}
async function convertHEIC(file, options) {
  const bytes = new Uint8Array(await file.arrayBuffer()); heicDimensions(bytes);
  report('Loading the local HEIC decoder…');
  const { heicTo } = await import(/* @vite-ignore */ '/vendor/heic/heic-to.js');
  report('Converting the first photo to JPG…');
  let blob;
  try { blob = await heicTo({ blob: file, type: 'image/jpeg', quality: Number(options.quality) }); }
  catch { fail('This HEIC variant could not be decoded. Export a JPG from Photos, then open it here.'); }
  return { blob, extension: 'jpg', detail: 'First photo only · JPG export · location and camera metadata removed. HDR/depth and Live Photo video aren’t retained.' };
}
async function split(file, options) {
  const source = await loadPDF(file), pages = pageSelection(options.pages || '', source.getPageCount(), 200);
  report(`Extracting ${pages.length} pages…`);
  const output = await PDFDocument.create();
  for (const page of await output.copyPages(source, pages.map(n => n - 1))) output.addPage(page);
  return { blob: new Blob([await output.save()], { type: 'application/pdf' }), extension: 'pdf', detail: `${pages.length} selected pages in a separate PDF · original kept unchanged. Bookmarks and interactive features may not be retained.` };
}
const filterOf = dict => {
  const filter = dict.get(name('Filter'));
  if (!filter) return 'none';
  if (filter instanceof PDFArray) return filter.size() === 1 ? String(filter.get(0)) : 'chain';
  return String(filter);
};
// Page drawings, fonts and other data streams: compress uncompressed ones,
// shorten page drawing commands (numbers and whitespace) and keep each change
// only when it is actually smaller. Images other than plain JPEGs are only
// recompressed losslessly, never resampled.
async function compactStreams(doc) {
  const content = new Set();
  const addContent = value => {
    if (value instanceof PDFRef) content.add(String(value));
    else if (value instanceof PDFArray) for (let k = 0; k < value.size(); k++) addContent(value.get(k));
  };
  for (const page of doc.getPages()) addContent(page.node.get(name('Contents')));
  const entries = [...doc.context.enumerateIndirectObjects()];
  for (const [ref, object] of entries) if (object instanceof PDFRawStream && String(object.dict.get(name('Subtype'))) === '/Form') content.add(String(ref));
  let compacted = 0, seen = 0;
  for (const [ref, object] of entries) {
    if (!(object instanceof PDFRawStream) || object.contents.length < 256) continue;
    const d = object.dict, type = String(d.get(name('Type'))), filter = filterOf(d);
    if (['/XRef', '/ObjStm', '/Metadata'].includes(type) || (filter !== 'none' && filter !== '/FlateDecode')) continue;
    if (d.has(name('DecodeParms')) && (filter === 'none' || d.get(name('Filter')) instanceof PDFArray)) continue;
    if (++seen % 200 === 0) report(`Compacting drawings and data… ${seen} streams checked`);
    try {
      let data = filter === 'none' ? object.contents : await inflate(object.contents);
      // Predictor parameters describe the decoded bytes, so those stay untouched.
      if (content.has(String(ref)) && !d.has(name('DecodeParms'))) data = minifyContent(data) || data;
      const packed = await deflate(data);
      if (packed.length >= object.contents.length) continue;
      const replacement = new PDFDict(new Map(), doc.context);
      for (const [key, value] of d.entries()) replacement.set(key, value);
      replacement.set(name('Filter'), name('FlateDecode'));
      replacement.set(name('Length'), PDFNumber.of(packed.length));
      doc.context.assign(ref, PDFRawStream.of(replacement, packed)); compacted++;
    } catch { /* unreadable stream: keep it as it is */ }
  }
  return compacted;
}
async function compress(file, options) {
  const doc = await loadPDF(file); let changed = 0, skipped = 0, processed = 0, lossless = 0;
  const quality = Number(options.quality), edge = Number(options.edge);
  if (![0.5,0.7,0.85].includes(quality) || ![1200,1800,2400].includes(edge)) fail('Choose a supported quality and image size.');
  const entries = [...doc.context.enumerateIndirectObjects()];
  // JPEG streams referenced as masks must never be resized independently.
  const masks = new Set();
  for (const [, object] of entries) if (object instanceof PDFRawStream) {
    for (const key of ['SMask','Mask']) { const mask = object.dict.get(name(key)); if (mask) masks.add(String(mask)); }
  }
  let totalPixels = 0;
  for (const [ref, object] of entries) {
    if (!(object instanceof PDFRawStream) || String(object.dict.get(name('Subtype'))) !== '/Image') continue;
    const d = object.dict, w = d.get(name('Width')), h = d.get(name('Height'));
    // The mask of a transparent picture is a separate image with its own size and stays as it is.
    const kind = masks.has(String(ref)) ? null : imageKind(doc.context, d, object.contents);
    if (!kind || !(w instanceof PDFNumber) || !(h instanceof PDFNumber) || w.asNumber()*h.asNumber() > 40e6) { skipped++; continue; }
    const width = w.asNumber(), height = h.asNumber(), jpeg = kind.format === 'jpeg' ? await jpegBytes(object) : null;
    // PDF image placement controls rotation, whereas browser JPEG decoding may
    // also apply EXIF rotation. Leave those images untouched to avoid rotating twice.
    if (jpeg && jpegOrientation(jpeg) !== 1) { skipped++; continue; }
    // Small lossless pictures are usually icons and logos, which JPEG would smudge.
    if (!jpeg && width * height < 250_000) { skipped++; continue; }
    totalPixels += width * height;
    if (++processed > 400 || totalPixels > 600e6) { skipped++; continue; }
    report(`Optimizing image ${processed}…`);
    let bitmap;
    try {
      bitmap = jpeg ? await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }), { colorSpaceConversion: 'none' })
        : await createImageBitmap(new ImageData(samplesToRGBA(await decodeSamples(object, width, height, kind.channels, inflate), kind.channels), width, height));
      if (bitmap.width !== width || bitmap.height !== height) { skipped++; continue; }
      const scale = Math.min(1, edge / Math.max(width, height));
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(width*scale)), Math.max(1, Math.round(height*scale)));
      try {
        const context = canvas.getContext('2d');
        context.imageSmoothingQuality = 'high'; context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        // Greyscale stays greyscale, so the picture keeps its own colour profile.
        const bytes = kind.channels === 1
          ? encodeGrayJPEG(rgbaToGray(context.getImageData(0, 0, canvas.width, canvas.height).data), canvas.width, canvas.height, quality)
          : new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer());
        // Screenshots and drawings already pack well without loss. Only trade that for JPEG when it clearly pays off.
        if (bytes.length >= object.contents.length * (jpeg ? .97 : .5)) { if (!jpeg) lossless++; continue; }
        const replacement = new PDFDict(new Map(), doc.context);
        for (const [key, value] of d.entries()) if (String(key) !== '/DecodeParms') replacement.set(key, value);
        replacement.set(name('Filter'), name('DCTDecode'));
        replacement.set(name('Width'), PDFNumber.of(canvas.width)); replacement.set(name('Height'), PDFNumber.of(canvas.height));
        replacement.set(name('Length'), PDFNumber.of(bytes.length));
        doc.context.assign(ref, PDFRawStream.of(replacement, bytes)); changed++;
      } finally { canvas.width = canvas.height = 1; }
    } catch { skipped++; } finally { bitmap?.close(); }
  }
  const streams = await compactStreams(doc);
  report('Writing the compressed PDF…');
  const bytes = await doc.save({ useObjectStreams: true });
  // Under 3% isn't worth a second copy, so say so and hand back the original.
  const smaller = bytes.length < file.size * .97, kept = skipped + lossless;
  return smaller
    ? { suffix: 'compressed', blob: new Blob([bytes], { type: 'application/pdf' }), extension: 'pdf', detail: `${[`${Math.round((1-bytes.length/file.size)*100)}% smaller`, changed && `${changed} image${changed === 1 ? '' : 's'} optimized`, streams && `${streams} drawing and data stream${streams === 1 ? '' : 's'} compacted`, kept && `${kept} other image${kept === 1 ? '' : 's'} kept`].filter(Boolean).join(' · ')}. Selectable text retained. Review the result before sharing.` }
    : { suffix: 'original', unchanged: true, heading: 'This PDF didn’t get smaller.', blob: file, extension: 'pdf', detail: `${kept && !changed ? 'Its images use a format this tool can’t shrink, or are already compact.' : 'It is already compact.'} You don’t need a new copy: the download is your original file.${options.edge === '1200' && options.quality === '0.5' ? '' : ' You can also try a smaller image size and lower quality.'}` };
}
self.onmessage = async ({ data: { kind, file, options } }) => {
  try {
    if (!file?.size || file.size > ({ compress: 200e6, split: 25e6 }[kind] || 20e6)) fail('This file is empty or exceeds the tool’s size limit.');
    let result;
    if (kind === 'heic') result = await convertHEIC(file, options);
    else if (kind === 'split') result = await split(file, options);
    else if (kind === 'compress') result = await compress(file, options);
    else if (kind === 'metadata') {
      const clean = stripMetadata(new Uint8Array(await file.arrayBuffer()));
      result = { blob: new Blob([clean.bytes], { type: clean.type }), extension: clean.extension, detail: 'Location, camera tags, comments and descriptive metadata removed. Image pixels, colour profiles and display orientation kept. Faces and visible details are unchanged.' };
    } else fail('Unsupported task.');
    self.postMessage({ type: 'result', ...result });
  } catch (error) { self.postMessage({ type: 'error', message: error.message || 'The file could not be processed.' }); }
};
