// A real folder through real recipes, in the production preview.
import { chromium } from 'playwright';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { unzipSync } from 'fflate';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { hasLocation, jpegOrientation } from '../src/fileforge/metadata.js';

const base = process.env.TEST_URL || 'http://127.0.0.1:8780';
const output = resolve('.local/recipes-check'); await rm(output, { recursive: true, force: true }); await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'chrome' });
const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1100 }, reducedMotion: 'reduce' });
const page = await context.newPage(), errors = [], outbound = [];
page.on('pageerror', error => errors.push(error.message));
context.on('request', request => { const url = request.url(); if (request.method() !== 'GET' || !/^(blob|data):/.test(url) && new URL(url).origin !== new URL(base).origin) outbound.push(`${request.method()} ${url}`); });
const check = async (label, work) => { await work(); console.log(`PASS ${label}`); };
const text = selector => page.locator(selector).innerText();
const recipe = name => page.locator('#recipe-starters, #recipe-saved').getByRole('button', { name, exact: true }).click();
async function run() {
  await page.locator('#recipe-run').click();
  await page.waitForFunction(() => document.querySelector('#recipe-workspace').getAttribute('aria-busy') === 'false' && !document.querySelector('#recipe-result').hidden, undefined, { timeout: 180_000 });
}
async function download() {
  const pending = page.waitForEvent('download'); await page.locator('#recipe-download').click();
  const file = await pending, path = resolve(output, file.suggestedFilename()); await file.saveAs(path);
  return { name: file.suggestedFilename(), bytes: new Uint8Array(await readFile(path)) };
}
async function pdfText(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise, pages = [];
  for (let index = 1; index <= pdf.numPages; index++) pages.push((await (await pdf.getPage(index)).getTextContent()).items.map(item => item.str).join(' ').replace(/\s+/g, ' '));
  return pages;
}
const jpegSize = bytes => { for (let at = 2; at < bytes.length;) { const marker = bytes[at + 1], length = bytes[at + 2] << 8 | bytes[at + 3]; if (marker >= 0xc0 && marker <= 0xc2) return [bytes[at + 7] << 8 | bytes[at + 8], bytes[at + 5] << 8 | bytes[at + 6]]; at += length + 2; } };

try {
  await page.goto(`${base}/tools/recipes/`);
  await page.locator('#recipe-sample').click(); await page.waitForFunction(() => /ready/.test(document.querySelector('#recipe-status').textContent));
  await check('the preview shows what each step reaches before anything runs', async () => {
    assert.match(await text('#recipe-summary'), /3 files/); assert.match(await text('#recipe-plan'), /2 × JPG\s+→ JPG[\s\S]*1 × PDF\s+left out/);
    assert.equal(await text('#recipe-run'), 'Run on 2 files');
  });
  await page.screenshot({ path: resolve(output, 'ready.png'), fullPage: true });
  await check('photos are resized, converted and lose their GPS data', async () => {
    await run(); assert.match(await text('#recipe-result-detail'), /location removed from 2 photos/);
    const { name, bytes } = await download(), files = unzipSync(bytes); assert.equal(name, 'photos-to-share.zip');
    assert.deepEqual(Object.keys(files), ['Sample folder/Photos/desk.jpg', 'Sample folder/Photos/window.jpg']);
    for (const file of Object.values(files)) { assert.deepEqual(jpegSize(file), [2048, 1536]); assert.equal(hasLocation(file), false); }
  });
  await page.screenshot({ path: resolve(output, 'result.png'), fullPage: true });
  await check('a scan becomes searchable and looks the same', async () => {
    await recipe('Searchable scans'); await page.getByRole('button', { name: 'Remove: Compress PDF' }).click(); await run();
    const { name, bytes } = await download(); assert.equal(name, 'invoice.pdf');
    const [words] = await pdfText(bytes); assert.match(words, /Invoice 2026-114/); assert.match(words, /Total amount: 248\.50 EUR/);
    const document = await PDFDocument.load(bytes); assert.equal(document.getPageCount(), 1);
    await writeFile(resolve(output, 'again.pdf'), bytes);
  });
  await check('running the result again leaves its text alone', async () => {
    await page.locator('#recipe-clear').click(); await page.locator('#recipe-input').setInputFiles(resolve(output, 'again.pdf')); await run();
    assert.match(await text('#recipe-rows'), /already searchable/); assert.deepEqual((await download()).bytes, new Uint8Array(await readFile(resolve(output, 'again.pdf'))));
  });

  // A folder on disk: a turned photo with GPS, a transparent PNG, a real document, a broken photo, a system file and a stranger.
  const folder = resolve(output, 'Holiday 2026'); await mkdir(resolve(folder, 'Day 1'), { recursive: true });
  const made = await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 800; const context = canvas.getContext('2d');
    const save = async type => [...new Uint8Array(await (await new Promise(done => canvas.toBlob(done, type, .9))).arrayBuffer())];
    context.fillStyle = '#c33'; context.fillRect(0, 0, 600, 800); const png = await save('image/png');
    context.fillStyle = '#36c'; context.fillRect(600, 0, 600, 800); return { png, jpg: await save('image/jpeg') };
  });
  const tiff = Buffer.alloc(60); tiff.write('II'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4); tiff.writeUInt16LE(2, 8);
  [[274, 3, 1, 6], [0x8825, 4, 1, 40]].forEach(([tag, type, count, value], index) => { const at = 10 + index * 12; tiff.writeUInt16LE(tag, at); tiff.writeUInt16LE(type, at + 2); tiff.writeUInt32LE(count, at + 4); tiff.writeUInt32LE(value, at + 8); });
  tiff.writeUInt16LE(1, 40); tiff.writeUInt16LE(2, 42);
  const photo = Buffer.concat([Buffer.from([255, 216, 255, 225, 0, tiff.length + 8]), Buffer.from('Exif\0\0'), tiff, Buffer.from(made.jpg).subarray(2)]);
  const letter = await PDFDocument.create(), sheet = letter.addPage([400, 300]); sheet.drawText('A real letter with real text in it.', { x: 30, y: 200, size: 14, font: await letter.embedFont(StandardFonts.Helvetica) });
  await Promise.all([[`Day 1/turned.jpg`, photo], ['same.jpg', photo], ['same.png', Buffer.from(made.png)], ['letter.pdf', await letter.save()], ['broken.jpg', Buffer.from('not a photo')], ['notes.docx', 'x'], ['.DS_Store', 'x']].map(([name, data]) => writeFile(resolve(folder, name), data)));
  await check('a chosen folder keeps its structure, and one broken file does not stop the rest', async () => {
    await page.locator('#recipe-clear').click(); await page.locator('#recipe-folder').setInputFiles(folder);
    assert.match(await text('#recipe-summary'), /6 files/); await recipe('Photos for a website'); assert.match(await text('#recipe-plan'), /1 × DOCX\s+left out/);
    await run(); const files = unzipSync((await download()).bytes);
    assert.deepEqual(Object.keys(files).sort(), ['Holiday 2026/Day 1/turned.webp', 'Holiday 2026/same-2.webp', 'Holiday 2026/same.webp']);
    assert.match(await text('#recipe-rows'), /broken\.jpg\s+This image could not be opened/); assert.match(await text('#recipe-result-detail'), /1 file not included/);
    // Orientation 6 means the camera was turned, so the upright picture is 800 wide.
    const size = await page.evaluate(async bytes => { const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)])); return [bitmap.width, bitmap.height]; }, [...files['Holiday 2026/Day 1/turned.webp']]); assert.deepEqual(size, [800, 1200]);
  });
  await check('removing only GPS data keeps every pixel byte', async () => {
    await recipe('Photos to share'); for (const name of ['Remove: Resize', 'Remove: Convert']) await page.getByRole('button', { name, exact: true }).click();
    await page.locator('[data-add-step=rename]').click(); await run();
    const files = unzipSync((await download()).bytes), clean = Buffer.from(files[Object.keys(files).find(name => /Day 1\/turned-\d\.jpg$/.test(name))]);
    assert.equal(hasLocation(clean), false); assert.equal(jpegOrientation(clean), 6);
    const scan = Buffer.from(made.jpg); assert.ok(clean.includes(scan.subarray(scan.indexOf(Buffer.from([255, 218])))));
    assert.ok(Object.keys(files).some(name => name.includes('notes-')));
  });
  await check('photos become searchable PDFs in one recipe', async () => {
    await page.locator('#recipe-clear').click(); await recipe('Receipts to PDF');
    const receipt = await page.evaluate(async () => { const canvas = document.createElement('canvas'); canvas.width = 1400; canvas.height = 1800; const context = canvas.getContext('2d'); context.fillStyle = '#fff'; context.fillRect(0, 0, 1400, 1800); context.fillStyle = '#111'; context.font = '64px Arial'; context.fillText('Straßenbahn Größe schön', 120, 300); context.fillText('Betrag 12,40 Euro', 120, 460); return [...new Uint8Array(await (await new Promise(done => canvas.toBlob(done, 'image/png'))).arrayBuffer())]; });
    await page.locator('#recipe-input').setInputFiles([1, 2].map(number => ({ name: `beleg ${number}.png`, mimeType: 'image/png', buffer: Buffer.from(receipt) })));
    await page.getByLabel('Text language').selectOption('deu'); await run();
    const files = unzipSync((await download()).bytes); assert.deepEqual(Object.keys(files), ['beleg 1.pdf', 'beleg 2.pdf']);
    for (const file of Object.values(files)) { const [words] = await pdfText(file); assert.match(words, /Straßenbahn Größe schön/); assert.match(words, /Betrag 12,40 Euro/); }
  });
  await check('a saved recipe survives a reload and holds no file names', async () => {
    await page.locator('#recipe-name').fill('Belege'); await page.locator('#recipe-save').click(); assert.equal(await text('#recipe-save'), 'Saved');
    const stored = await page.evaluate(() => localStorage.getItem('fileforge:recipes:v1')); assert.ok(!/beleg \d|png/.test(stored));
    await page.reload(); await recipe('Belege'); assert.equal(await page.getByLabel('Text language').inputValue(), 'deu');
    await page.getByRole('button', { name: 'Delete the saved recipe Belege' }).click(); assert.equal(await page.evaluate(() => localStorage.getItem('fileforge:recipes:v1')), null);
    await page.evaluate(() => localStorage.setItem('fileforge:recipes:v1', '{"version":1,"recipes":[{"name":"bad","steps":[{"type":"nope"}]},5]}')); await page.reload(); assert.equal(await page.locator('#recipe-saved-group').isVisible(), false);
  });
  await check('cancelling a run stops it and allows a new one', async () => {
    await page.locator('#recipe-sample').click(); await page.waitForFunction(() => /ready/.test(document.querySelector('#recipe-status').textContent));
    await recipe('Searchable scans'); await page.locator('#recipe-run').click(); await page.locator('#recipe-cancel').click();
    await page.waitForFunction(() => /Cancelled/.test(document.querySelector('#recipe-status').textContent)); assert.equal(await page.locator('#recipe-result').isVisible(), false);
    await recipe('Photos to share'); await run(); assert.match(await text('#recipe-result-title'), /2 files ready/);
  });
  await check('Extract text can save the scan as a searchable PDF', async () => {
    await page.goto(`${base}/tools/extract-text/`); await page.locator('#ocr-input').setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await scan()) });
    await page.locator('#ocr-run').click(); await page.locator('#ocr-searchable').waitFor({ timeout: 120_000 });
    const pending = page.waitForEvent('download'); await page.locator('#ocr-searchable').click(); const file = await pending; assert.equal(file.suggestedFilename(), 'scan-searchable.pdf');
    assert.match((await pdfText(await readFile(await file.path())))[0], /Searchable from the reader/);
  });
  async function scan() {
    const png = await page.evaluate(async () => { const canvas = document.createElement('canvas'); canvas.width = 1400; canvas.height = 600; const context = canvas.getContext('2d'); context.fillStyle = '#fff'; context.fillRect(0, 0, 1400, 600); context.fillStyle = '#111'; context.font = '60px Arial'; context.fillText('Searchable from the reader', 100, 200); return canvas.toDataURL('image/png'); });
    const document = await PDFDocument.create(); document.addPage([700, 300]).drawImage(await document.embedPng(png), { x: 0, y: 0, width: 700, height: 300 }); return document.save();
  }
  await check('fits narrow and wide screens', async () => {
    await page.goto(`${base}/tools/recipes/`); await page.locator('#recipe-sample').click(); await page.waitForFunction(() => /ready/.test(document.querySelector('#recipe-status').textContent));
    for (const width of [320, 390, 768, 1440]) { await page.setViewportSize({ width, height: 900 }); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${width}px`); await page.screenshot({ path: resolve(output, `recipes-${width}.png`), fullPage: true }); }
  });
  assert.deepEqual(errors, []); assert.deepEqual(outbound, []);
  console.log('PASS no page errors and no request left this website');
} finally { await browser.close(); }
