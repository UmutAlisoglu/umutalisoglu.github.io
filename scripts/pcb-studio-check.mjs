// Checks PCB Art Studio in a browser: the 3D board, autosave between visits, and the ZIP.
// Run it against a preview: TEST_URL, BROWSER_CHANNEL and the .local folder work as in the other checks.
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const base = process.env.TEST_URL || 'http://127.0.0.1:8780', page = `${base}/projects/pcb-art-studio/`;
const output = new URL('../.local/pcb-studio-check/', import.meta.url); await mkdir(output, { recursive: true });
// Software rendering, so the 3D view is also tested on machines without a graphics card.
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const errors = [];

async function studio(options = {}, query = '') {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true, ...options });
  const tab = await context.newPage();
  tab.on('pageerror', error => errors.push(error.message));
  await tab.goto(page + query); await ready(tab);
  return { context, tab };
}
const ready = tab => tab.waitForFunction(() => document.querySelector('[data-pcb-studio].is-ready') && !document.querySelector('#pcb-download').disabled && !document.querySelector('[data-pcb-studio] form').inert);
const width = tab => tab.locator('[name=width]').inputValue();
const setWidth = async (tab, value) => { await tab.fill('[name=width]', String(value)); await tab.waitForFunction(text => document.querySelector('#pcb-status').textContent.startsWith(text), `${value} ×`); };
const saved = tab => tab.waitForFunction(() => document.querySelector('[data-autosave]').textContent.includes('is saved'));
const pressed = (tab, name) => tab.locator(name).getAttribute('aria-pressed');

async function turning() {
  const { context, tab } = await studio();
  assert.equal(await pressed(tab, '[data-mode="3d"]'), 'true');
  const board = tab.locator('#pcb-board-3d');
  await board.screenshot({ path: new URL('front.png', output).pathname });
  await tab.click('[data-3d=flip]');
  assert.equal(await pressed(tab, '[data-show=back]'), 'true');
  await board.screenshot({ path: new URL('back.png', output).pathname });
  // Half a turn by hand brings the front around, and the buttons follow.
  const box = await board.boundingBox();
  await tab.mouse.move(box.x + 100, box.y + 100); await tab.mouse.down();
  await tab.mouse.move(box.x + 100 + Math.PI / 0.009, box.y + 100, { steps: 6 }); await tab.mouse.up();
  await tab.waitForFunction(() => document.querySelector('[data-show=front]').getAttribute('aria-pressed') === 'true');
  await board.focus(); const before = await board.screenshot(); await tab.keyboard.press('ArrowLeft'); await tab.waitForTimeout(200);
  assert.notDeepEqual(await board.screenshot(), before, 'arrow keys turn the board');
  await tab.click('[data-3d=spin]'); assert.equal(await pressed(tab, '[data-3d=spin]'), 'true');
  await tab.click('[data-3d=reset]'); assert.equal(await pressed(tab, '[data-3d=spin]'), 'false');
  const download = tab.waitForEvent('download'); await tab.click('#pcb-save-preview');
  const png = await readFile(await (await download).path());
  assert.equal(Math.max(png.readUInt32BE(16), png.readUInt32BE(20)), 2400);
  // The flat view, text dragging and the other modes are still there.
  await tab.click('[data-mode=draw]'); assert.equal(await tab.locator('#pcb-preview').isVisible(), true); assert.equal(await board.isVisible(), false);
  await tab.click('[data-draw-tools] [data-mode-switch]'); assert.equal(await board.isVisible(), true);
  await tab.click('[data-add-text]'); assert.equal(await pressed(tab, '[data-mode=preview]'), 'true');
  await tab.click('[data-show=both]'); await tab.click('[data-mode="3d"]'); assert.equal(await tab.locator('[data-show=both]').isDisabled(), true);
  const zip = tab.waitForEvent('download'); await ready(tab); await tab.click('#pcb-download'); assert.match((await zip).suggestedFilename(), /gerbers\.zip$/);
  await context.close();
}

async function keeping() {
  const { context, tab } = await studio();
  await tab.reload(); await ready(tab);
  assert.equal(await tab.locator('[data-project-status]').textContent(), '', 'an untouched sample is not kept');
  await tab.setInputFiles('#pcb-file', new URL('../assets/pcb-art/sunrise.svg', import.meta.url).pathname);
  await tab.locator('.pcb-crop-tools [data-mode-switch]').click();
  await setWidth(tab, 70); await saved(tab);
  await tab.reload(); await ready(tab);
  assert.equal(await width(tab), '70'); assert.equal(await tab.locator('.pcb-drop-name').textContent(), 'sunrise.svg');
  assert.match(await tab.locator('[data-project-status]').textContent(), /where you left off/);
  // Leaving right after a change still keeps it.
  await tab.fill('[name=width]', '71'); await tab.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await tab.waitForTimeout(400); await tab.reload(); await ready(tab); assert.equal(await width(tab), '71');
  // Two templates in a row must not push out the real board, and it can swap back.
  await tab.locator('#pcb-templates').evaluate(element => { element.open = true; });
  await tab.click('[data-template=badge]'); await tab.click('[data-template=coaster]');
  await tab.locator('[data-bring-back]').click(); await tab.waitForFunction(() => document.querySelector('[name=width]').value === '71');
  assert.equal(await tab.locator('.pcb-drop-name').textContent(), 'sunrise.svg');
  await tab.waitForTimeout(1200); await tab.reload(); await ready(tab); assert.equal(await width(tab), '71');
  // A template link opens the template and leaves the kept board alone until it is edited.
  await tab.goto(`${page}?template=badge`); await ready(tab); assert.equal(await tab.locator('[name=shape]').inputValue(), 'circle');
  await tab.goto(page); await ready(tab); assert.equal(await width(tab), '71');
  await tab.goto(`${page}?template=badge`); await ready(tab);
  await tab.locator('[data-text-field=value]').first().fill('KADIR'); await saved(tab);
  await tab.reload(); await ready(tab); assert.equal(await tab.locator('[data-text-field=value]').first().inputValue(), 'KADIR');
  await tab.locator('[data-bring-back]').click(); await tab.waitForFunction(() => document.querySelector('[name=width]').value === '71');
  await context.close();
}

async function phone() {
  const { context, tab } = await studio({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  assert.equal(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await tab.locator('#pcb-board-3d').evaluate(canvas => getComputedStyle(canvas).touchAction), 'pan-y');
  await tab.locator('.pcb-stage').scrollIntoViewIfNeeded();
  await tab.screenshot({ path: new URL('phone.png', output).pathname });
  await context.close();
}

async function without3D() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return type === 'webgl2' ? null : original.call(this, type, ...rest); };
    Object.defineProperty(window, 'indexedDB', { value: { open() { throw new Error('blocked'); } } });
  });
  const tab = await context.newPage(); tab.on('pageerror', error => errors.push(error.message));
  await tab.goto(page); await ready(tab);
  assert.equal(await tab.locator('[data-mode="3d"]').isVisible(), false); assert.equal(await tab.locator('#pcb-preview').isVisible(), true);
  await setWidth(tab, 70);
  await tab.waitForFunction(() => document.querySelector('[data-autosave]').textContent.includes('not keeping'));
  await context.close();
}

try {
  await Promise.all([turning(), keeping(), phone(), without3D()]);
  assert.deepEqual(errors, []);
  console.log('PCB Art Studio: 3D board, autosave, phone layout and fallbacks passed.');
} finally { await browser.close(); }
