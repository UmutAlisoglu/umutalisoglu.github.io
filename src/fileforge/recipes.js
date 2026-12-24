// Recipes are plain data: a name and an ordered list of steps. Everything here
// works from file names alone, so the page can show what a recipe will do to a
// folder before a single file is opened.
const IMAGES = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'heic', 'heif'];
const FORMATS = ['jpg', 'png', 'webp', 'pdf'];
export const LANGUAGES = { eng: 'English', deu: 'German', tur: 'Turkish' };
export const LEVELS = { gentle: { quality: '0.85', edge: '2400' }, balanced: { quality: '0.7', edge: '1800' }, small: { quality: '0.5', edge: '1200' } };
export const LIMITS = { files: 500, total: 1_000_000_000, image: 40_000_000, heic: 20_000_000, pdf: 100_000_000, steps: 8, saved: 20, pages: 100 };

export const stepTypes = {
  resize: { title: 'Resize', add: 'Resize', defaults: { edge: 2048 }, takes: IMAGES, gives: ext => ['gif', 'bmp'].includes(ext) ? 'png' : ['jpeg', 'heic', 'heif'].includes(ext) ? 'jpg' : ext, needs: 'photos and images' },
  convert: { title: 'Convert', add: 'Convert', defaults: { format: 'jpg', quality: 82 }, takes: IMAGES, gives: (ext, step) => step.format, needs: 'photos and images' },
  clean: { title: 'Remove GPS and camera data', add: 'Remove GPS data', defaults: {}, takes: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'], gives: ext => ['jpeg', 'heic', 'heif'].includes(ext) ? 'jpg' : ext, needs: 'JPG, PNG, WebP and HEIC photos' },
  search: { title: 'Make scans searchable', add: 'Make scans searchable', defaults: { language: 'eng' }, takes: ['pdf'], gives: () => 'pdf', needs: 'PDFs. Convert photos to PDF first' },
  compress: { title: 'Compress PDF', add: 'Compress PDF', defaults: { level: 'balanced' }, takes: ['pdf'], gives: () => 'pdf', needs: 'PDFs. Convert photos to PDF first' },
  rename: { title: 'Rename', add: 'Rename', defaults: { pattern: '{name}-{n}' }, takes: null, gives: ext => ext, needs: 'any file' },
};

export const starters = [
  { name: 'Photos to share', steps: [{ type: 'resize', edge: 2048 }, { type: 'convert', format: 'jpg', quality: 82 }, { type: 'clean' }] },
  { name: 'Photos for a website', steps: [{ type: 'resize', edge: 1600 }, { type: 'convert', format: 'webp', quality: 80 }, { type: 'clean' }] },
  { name: 'Searchable scans', steps: [{ type: 'search', language: 'eng' }, { type: 'compress', level: 'gentle' }] },
  { name: 'Receipts to PDF', steps: [{ type: 'resize', edge: 2400 }, { type: 'convert', format: 'pdf', quality: 80 }, { type: 'search', language: 'eng' }] },
];

export const extensionOf = name => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() || '';
const whole = (value, low, high) => { const number = Number(value); return Number.isInteger(number) && number >= low && number <= high ? number : null; };

export function parseStep(value) {
  switch (value?.type) {
    case 'resize': { const edge = whole(value.edge, 16, 12000); return edge && { type: 'resize', edge }; }
    case 'convert': { const quality = whole(value.quality, 10, 100); return FORMATS.includes(value.format) && quality ? { type: 'convert', format: value.format, quality } : null; }
    case 'clean': return { type: 'clean' };
    case 'search': return Object.hasOwn(LANGUAGES, value.language) ? { type: 'search', language: value.language } : null;
    case 'compress': return Object.hasOwn(LEVELS, value.level) ? { type: 'compress', level: value.level } : null;
    case 'rename': return typeof value.pattern === 'string' && value.pattern.trim() && value.pattern.length <= 80 ? { type: 'rename', pattern: value.pattern.trim() } : null;
    default: return null;
  }
}
export function parseRecipe(value) {
  const name = typeof value?.name === 'string' ? value.name.trim().slice(0, 60) : '';
  if (!name || !Array.isArray(value.steps) || !value.steps.length || value.steps.length > LIMITS.steps) return null;
  const steps = value.steps.map(parseStep);
  return steps.every(Boolean) ? { name, steps } : null;
}

// What happens to one file: which steps fit it, and what it is at the end.
export function planFile(name, steps) {
  let extension = extensionOf(name);
  const applies = steps.map(step => {
    const { takes, gives } = stepTypes[step.type];
    if (takes && !takes.includes(extension)) return false;
    extension = gives(extension, step); return true;
  });
  return { applies, extension, fits: applies.some(Boolean) };
}

const clean = text => text.normalize('NFC').replace(/[\\/<>:"|?*\x00-\x1f\x7f]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 140);
// Folders are kept. Names that would collide, such as cat.jpg and cat.png both
// becoming cat.webp, get a number, also on case-insensitive disks.
export function outputPaths(items) {
  const used = new Set(), width = String(items.length).length;
  return items.map(({ path, extension, steps }, index) => {
    const parts = path.split(/[\\/]+/).filter(part => part && part !== '.' && part !== '..').map(part => clean(part) || '_');
    let stem = (parts.pop() || 'file').replace(/\.[^.]+$/, '') || 'file';
    for (const step of steps) if (step.type === 'rename') stem = clean(step.pattern.replaceAll('{name}', stem).replaceAll('{n}', String(index + 1).padStart(width, '0'))) || 'file';
    const suffix = extension ? `.${extension}` : '', folder = parts.map(part => `${part}/`).join('');
    let result = `${folder}${stem}${suffix}`, copy = 2;
    while (used.has(result.toLowerCase())) result = `${folder}${stem}-${copy++}${suffix}`;
    used.add(result.toLowerCase());
    return result;
  });
}

export function describeStep(step) {
  if (step.type === 'resize') return `resize to ${step.edge} px`;
  if (step.type === 'convert') return `convert to ${step.format === 'webp' ? 'WebP' : step.format.toUpperCase()}`;
  if (step.type === 'clean') return 'remove GPS data';
  if (step.type === 'search') return `make searchable (${LANGUAGES[step.language]})`;
  if (step.type === 'compress') return 'compress';
  return `rename to ${step.pattern}`;
}
