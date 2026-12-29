export function formatBytes(bytes) {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

const sameFormat = (a, b) => a.toLowerCase().replace('jpeg', 'jpg') === b.toLowerCase().replace('jpeg', 'jpg');
// Results keep the visitor's own file name. The note ("cropped", "compressed") is only added when the
// name would otherwise be the same as the original's, or when the caller always wants it.
export function resultName(name, extension, note = 'edited', always = false) {
  const original = name.match(/\.([^.]+)$/)?.[1] || '';
  const safe = name.replace(/[\\/<>:"|?*\x00-\x1f]/g, '_').replace(/\.[^.]+$/, '').replace(/(?:-fileforge)+$/i, '').slice(0, 140) || 'file';
  const noted = (always || sameFormat(original, extension)) && !safe.toLowerCase().endsWith(`-${note}`);
  return `${safe}${noted ? `-${note}` : ''}.${extension}`;
}

// A custom stem never changes the real export's extension or format.
export function downloadName(stem, original) {
  const extension = original.match(/\.([a-z0-9]+)$/i)?.[1] || 'bin';
  let safe = String(stem).normalize('NFC').replace(/[\\/<>:"|?*\x00-\x1f\x7f]/g, '_').trim().replace(/^\.+|[. ]+$/g, '').slice(0, 140);
  if (!safe) safe = original.replace(/\.[^.]+$/, '') || 'result';
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safe)) safe = `file_${safe}`;
  return `${safe}.${extension}`;
}

// ZIP entries must stay distinct, including on case-insensitive filesystems.
export function batchNames(files, extension) {
  const used = new Set();
  return files.map(file => {
    const base = resultName(file.name, extension, 'converted');
    let name = base, suffix = 2;
    while (used.has(name.toLowerCase())) name = base.replace(/\.[^.]+$/, `-${suffix++}.${extension}`);
    used.add(name.toLowerCase());
    return name;
  });
}

export function imageSettings(value) {
  if (!value || !['jpg', 'png', 'webp', 'pdf'].includes(value.format)) return null;
  const quality = Number(value.quality), width = Number(value.width);
  if (!Number.isInteger(quality) || quality < 10 || quality > 100 || !Number.isInteger(width) || width < 0 || width > 12000) return null;
  return { format: value.format, quality, width };
}

// Leave space for the MP4 container; audio is part of the total target, too.
export function videoBudget(targetBytes, duration, keepAudio) {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Could not read this video’s duration.');
  const total = Math.floor(targetBytes * 8 * 0.94 / duration);
  const audio = keepAudio ? Math.min(96_000, Math.floor(total * 0.18)) : 0;
  const video = total - audio;
  if (video < 24_000 || (keepAudio && audio < 8_000)) {
    throw new Error('This target is too small for the full video. Choose a larger size or remove audio.');
  }
  return { video, audio };
}

// Preserve ordinary text/number editing while allowing file paste on drop zones.
export function isTextEditingTarget(target) {
  const control = target?.closest?.('input,textarea,[contenteditable]');
  return Boolean(control && (control.tagName !== 'INPUT' || !['file', 'range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'image', 'hidden'].includes(control.type)));
}

// Text files from Excel are often UTF-16 or Windows-1252 rather than UTF-8. "guessed" marks the
// last case, where a few special characters may need a look.
export function decodeTextFile(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes), guessed: false };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes), guessed: false };
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), guessed: false }; }
  catch { return { text: new TextDecoder('windows-1252').decode(bytes), guessed: true }; }
}

// A phone's "12 megapixel" photo is 4032 × 3024, slightly over 12 million pixels. Photos up to
// WORKING_PIXELS are used as they are; larger ones are reduced to that size when opened.
export const WORKING_PIXELS = 12_600_000;
export const PHOTO_PIXELS = 50_000_000;
export function workingSize(width, height, limit = WORKING_PIXELS) {
  const scale = Math.min(1, Math.sqrt(limit / (width * height)));
  return scale === 1 ? { width, height } : { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}
/** Opens a photo, reduced when it's too large to work on. Throws above 50 megapixels. */
export async function openPhoto(file) {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('This image could not be read. Choose a valid JPG, PNG or WebP file.'); });
  if (bitmap.width * bitmap.height > PHOTO_PIXELS) { bitmap.close(); throw new Error('Choose an image up to 50 megapixels. Resize it in Image studio first.'); }
  const size = workingSize(bitmap.width, bitmap.height);
  if (size.width === bitmap.width && size.height === bitmap.height) return { bitmap, reduced: false };
  try { return { bitmap: await createImageBitmap(bitmap, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'high' }), reduced: true }; }
  finally { bitmap.close(); }
}
