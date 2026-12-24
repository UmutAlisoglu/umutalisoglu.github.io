import test from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, degrees } from 'pdf-lib';
import { readFile } from 'node:fs/promises';
import { outputPaths, parseRecipe, planFile, starters } from '../src/fileforge/recipes.js';
import { hasLocation, stripWebP } from '../src/fileforge/metadata.js';
import { addTextLayer } from '../src/fileforge/searchable-pdf.js';
import { placeWords } from '../src/fileforge/word-layer.js';

test('a plan follows the file type through the steps', () => {
  const steps = [{ type: 'convert', format: 'pdf', quality: 80 }, { type: 'search', language: 'eng' }];
  assert.deepEqual(planFile('a.HEIC', steps), { applies: [true, true], extension: 'pdf', fits: true });
  assert.deepEqual(planFile('a.pdf', steps), { applies: [false, true], extension: 'pdf', fits: true });
  assert.deepEqual(planFile('a.jpg', steps.toReversed()).applies, [false, true]);
  assert.equal(planFile('notes.docx', steps).fits, false);
  assert.equal(planFile('no-extension', steps).fits, false);
  assert.equal(planFile('a.gif', [{ type: 'resize', edge: 100 }, { type: 'clean' }]).extension, 'png');
});
test('output paths keep folders, stay unique and cannot leave the ZIP', () => {
  const rename = [{ type: 'rename', pattern: 'trip/{name}-{n}' }], item = (path, extension, steps = []) => ({ path, extension, steps });
  assert.deepEqual(outputPaths([item('a/Cat.jpg', 'webp'), item('a/cat.png', 'webp'), item('b/cat.png', 'webp')]), ['a/Cat.webp', 'a/cat-2.webp', 'b/cat.webp']);
  assert.deepEqual(outputPaths([item('../../x/one.jpg', 'jpg', rename)]), ['x/trip_one-1.jpg']);
  assert.deepEqual(outputPaths(Array.from({ length: 10 }, (_, index) => item(`p${index}.jpg`, 'jpg', [{ type: 'rename', pattern: '{n}' }])))[1], '02.jpg');
});
test('saved recipes are checked before use', () => {
  for (const recipe of starters) assert.deepEqual(parseRecipe(recipe), recipe);
  assert.equal(parseRecipe({ name: 'x', steps: [{ type: 'resize', edge: 'big' }] }), null);
  assert.equal(parseRecipe({ name: 'x', steps: [{ type: 'search', language: 'constructor' }] }), null);
  assert.equal(parseRecipe({ name: ' ', steps: starters[0].steps }), null);
  assert.equal(parseRecipe({ name: 'x', steps: [] }), null);
});

function gpsTiff() {
  const tiff = Buffer.alloc(60); tiff.write('II'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4); tiff.writeUInt16LE(2, 8);
  tiff.writeUInt16LE(274, 10); tiff.writeUInt16LE(3, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt16LE(6, 18);
  tiff.writeUInt16LE(0x8825, 22); tiff.writeUInt16LE(4, 24); tiff.writeUInt32LE(1, 26); tiff.writeUInt32LE(40, 30);
  tiff.writeUInt16LE(1, 40); tiff.writeUInt16LE(2, 42); return tiff;
}
test('WebP cleaner drops EXIF and XMP, keeps pixels, colours and orientation', () => {
  const chunk = (type, data) => { const head = Buffer.alloc(8); head.write(type); head.writeUInt32LE(data.length, 4); return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]); };
  const extended = Buffer.alloc(10); extended[0] = 0x2c;
  const body = Buffer.concat([Buffer.from('WEBP'), chunk('VP8X', extended), chunk('ICCP', Buffer.from('COLOUR')), chunk('VP8 ', Buffer.from('PIXEL')), chunk('EXIF', gpsTiff()), chunk('XMP ', Buffer.from('SECRET'))]);
  const head = Buffer.alloc(8); head.write('RIFF'); head.writeUInt32LE(body.length, 4);
  const input = Buffer.concat([head, body]), out = Buffer.from(stripWebP(input).bytes);
  assert.equal(hasLocation(input), true); assert.equal(hasLocation(out), false);
  assert.ok(!out.includes('SECRET')); assert.ok(out.includes('PIXEL')); assert.ok(out.includes('COLOUR'));
  assert.equal(out.readUInt32LE(4), out.length - 8); assert.equal(out[20], 0x28);
  assert.throws(() => stripWebP(Buffer.from('nope')), /WebP/);
});

test('words land on the page where they were read, also when the page is rotated', async () => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const font = await readFile('public/fonts/NotoSans-Regular.ttf');
  const word = (text, x0, y0, x1, y1) => ({ text, confidence: 90, bbox: { x0, y0, x1, y1 } });
  for (const angle of [0, 90, 180, 270]) {
    const source = await PDFDocument.create(); const page = source.addPage([400, 600]); page.setRotation(degrees(angle)); page.setCropBox(20, 30, 360, 540);
    const bytes = await source.save();
    const open = async data => { const pdf = await getDocument({ data: new Uint8Array(data), verbosity: 0 }).promise; return pdf.getPage(1); };
    const viewport = (await open(bytes)).getViewport({ scale: 2 });
    const line = { baseline: { x0: 100, y0: 230, x1: 420, y1: 230 }, words: [word('Größe', 100, 200, 220, 236), word('ığşİ', 240, 200, 420, 230), word('smudge', 10, 10, 20, 20)] };
    line.words[2].confidence = 3;
    const layers = [{ index: 0, words: placeWords([{ paragraphs: [{ lines: [line] }] }], viewport) }];
    const { bytes: result, count } = await addTextLayer(bytes, layers, font); assert.equal(count, 2);
    const read = await open(result), { items } = await read.getTextContent(), found = items.filter(item => item.str.trim());
    assert.equal(found.map(item => item.str.trim()).join(' '), 'Größe ığşİ', `rotation ${angle}`);
    const [x, y] = read.getViewport({ scale: 2 }).convertToViewportPoint(found[0].transform[4], found[0].transform[5]);
    assert.ok(Math.abs(x - 100) < .5 && Math.abs(y - 230) < .5, `rotation ${angle}: ${x}, ${y}`);
  }
});
