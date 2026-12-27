import { hasLocation, stripMetadata, stripWebP } from './metadata.js';

const types = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const read = async blob => new Uint8Array(await blob.arrayBuffer());

// The steps share one decoded picture and one export, so a photo that is resized
// and converted loses quality once, not twice.
async function image({ blob, name, steps, known = false }) {
  const source = await read(blob), located = known || hasLocation(source);
  let bitmap, canvas, extension = name.split('.').pop().toLowerCase().replace('jpeg', 'jpg'), quality = .9, strip = false, encode = false;
  const detail = [];
  try {
    if (steps.some(step => step.type !== 'clean')) {
      try { bitmap = await createImageBitmap(new Blob([source])); } catch { throw new Error('This image could not be opened.'); }
      if (bitmap.width * bitmap.height > 50e6) throw new Error('This image has more than 50 megapixels.');
    }
    let width = bitmap?.width, height = bitmap?.height;
    for (const step of steps) {
      if (step.type === 'resize') {
        const scale = Math.min(1, step.edge / Math.max(width, height));
        if (scale < 1) { width = Math.max(1, Math.round(width * scale)); height = Math.max(1, Math.round(height * scale)); encode = true; }
        if (['gif', 'bmp'].includes(extension)) { extension = 'png'; encode = true; }
      }
      if (step.type === 'convert') { extension = step.format; quality = step.quality / 100; encode = true; }
      if (step.type === 'clean') strip = true;
    }
    let result = source;
    if (encode) {
      const pdf = extension === 'pdf', type = pdf ? types.jpg : types[extension];
      canvas = new OffscreenCanvas(width, height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('This browser ran out of memory for this image.');
      if (type === types.jpg) { context.fillStyle = '#fff'; context.fillRect(0, 0, width, height); }
      context.imageSmoothingQuality = 'high'; context.drawImage(bitmap, 0, 0, width, height);
      const output = await canvas.convertToBlob({ type, quality });
      if (output.type !== type) throw new Error('This browser cannot save that image format. Choose JPG or PNG.');
      result = await read(output);
      if (pdf) {
        const { PDFDocument } = await import('pdf-lib');
        const document = await PDFDocument.create(), size = width > height ? [841.89, 595.28] : [595.28, 841.89];
        const fit = Math.min((size[0] - 48) / width, (size[1] - 48) / height);
        document.addPage(size).drawImage(await document.embedJpg(result), { x: (size[0] - width * fit) / 2, y: (size[1] - height * fit) / 2, width: width * fit, height: height * fit });
        result = await document.save();
      }
      detail.push(`${width} × ${height} px`);
    } else if (strip) result = (extension === 'webp' ? stripWebP : stripMetadata)(source).bytes;
    const remains = extension !== 'pdf' && hasLocation(result);
    if (strip && remains) throw new Error('The location could not be removed from this photo.');
    return { blob: new Blob([result], { type: extension === 'pdf' ? 'application/pdf' : types[extension] || blob.type }), detail, location: located ? remains ? 'kept' : 'removed' : 'none' };
  } finally { bitmap?.close(); if (canvas) canvas.width = canvas.height = 1; }
}

const locate = async ({ blob }) => ({ located: hasLocation(await read(blob)) });

async function textLayer({ blob, layers }) {
  const { addTextLayer } = await import('./searchable-pdf.js');
  const response = await fetch(new URL('/fonts/NotoSans-Regular.ttf', self.location.origin));
  if (!response.ok) throw new Error('The PDF font could not be loaded. Check your connection and try again.');
  const { bytes, count } = await addTextLayer(await read(blob), layers, await response.arrayBuffer());
  return { blob: new Blob([bytes], { type: 'application/pdf' }), count };
}

// Files are added one by one and handed to the browser as Blobs, which it can
// keep on disk. Photos and PDFs are already compressed, so they are only stored.
async function pack({ entries }) {
  const { Zip, ZipPassThrough } = await import('fflate');
  let parts = [], pending = 0, failure;
  const zip = new Zip((error, chunk) => { if (error) failure = error; else { parts.push(chunk); pending += chunk.length; } });
  for (const { path, blob } of entries) {
    const file = new ZipPassThrough(path); zip.add(file); file.push(await read(blob), true);
    if (failure) throw new Error('The ZIP could not be written.');
    if (pending > 32e6) { parts = [new Blob(parts)]; pending = 0; }
  }
  zip.end();
  return { blob: new Blob(parts, { type: 'application/zip' }) };
}

self.onmessage = async ({ data: { id, task, ...input } }) => {
  try { self.postMessage({ id, result: await { image, locate, textLayer, pack }[task](input) }); }
  catch (error) { self.postMessage({ id, error: error.message || 'This file could not be processed.' }); }
};
