import { chromium } from 'playwright';
import { PDFDocument } from 'pdf-lib';
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { sitePaths, retiredPaths, toolPages } from '../src/site/templates.js';
import { advancedTools, documentTools } from '../src/site/tool-catalog.js';

const base = process.env.TEST_URL || 'http://127.0.0.1:8780';
const output = resolve('.local/browser-check'); await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || 'chrome' });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
const page = await context.newPage();
const errors = [], outbound = [], links = new Set(), titles = new Set();
context.on('page', item => item.on('pageerror', error => errors.push(error.message)));
page.on('pageerror', error => errors.push(error.message));
context.on('request', request => {
  if (request.method() !== 'GET' || (!request.url().startsWith('blob:') && new URL(request.url()).origin !== new URL(base).origin)) outbound.push(`${request.method()} ${request.url()}`);
});
const check = async (label, run) => { await run(); console.log(`PASS ${label}`); };
async function resultPDF() {
  await page.waitForFunction(() => !document.querySelector('#result').hidden, null, { timeout: 30_000 });
  const pending = page.waitForEvent('download'); await page.locator('#download-result').click();
  const download = await pending; const file = resolve(output, download.suggestedFilename()); await download.saveAs(file);
  return PDFDocument.load(await readFile(file));
}
try {
  await check('all pages render complete HTML with unique titles, canonical URLs and navigation', async () => {
    for (const path of sitePaths) {
      const response = await page.goto(base + path); assert.equal(response.status(), 200, path);
      const source = await response.text(); assert.doesNotMatch(source, /<site-header|<site-footer|<fileforge-workspace|<fileforge-launcher|<fileforge-workbench/, path);
      assert.equal(await page.locator('h1').count(), 1, path);
      const title = await page.title(); assert.ok(!titles.has(title), title); titles.add(title);
      assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), `https://alisoglu.com${path}`);
      assert.equal(await page.locator('header nav [aria-current]').count(), ['/', '/privacy/', '/idea-machine/', '/games/', '/downloads/'].includes(path) ? 0 : 1, path);
      assert.equal(await page.locator('footer a[href="/privacy/"]').count(), 1);
      const duplicates = await page.evaluate(() => { const ids = [...document.querySelectorAll('[id]')].map(node => node.id); return ids.filter((id, index) => ids.indexOf(id) !== index); });
      assert.deepEqual(duplicates, [], path);
      if (toolPages.some(tool => path === `/tools/${tool.slug}/`) || advancedTools.some(tool => path === `/tools/${tool.slug}/`)) {
        const feedback = page.locator('.limit-note a[href^="mailto:"]'); assert.equal(await feedback.count(), 1, path);
        assert.match(await page.locator('.page-intro').innerText(), /MB/); assert.match(await feedback.getAttribute('href'), /subject=FileForge/);
        assert.equal(await page.locator('.more-tools + .privacy-strip').count(), 1, `${path} lists related tools after the guide`);
      }
      for (const href of await page.locator('a[href]').evaluateAll(nodes => nodes.map(node => node.href))) {
        const url = new URL(href); if (url.origin === new URL(base).origin) links.add(url.pathname + url.hash);
      }
    }
  });
  await check('retired bookmarks offer current tools without loading the removed studio', async () => {
    for (const path of retiredPaths) {
      const response = await page.goto(base + path); assert.equal(response.status(), 200);
      assert.equal(await page.locator('meta[name=robots]').getAttribute('content'), 'noindex, follow');
      assert.equal(await page.locator('a[href="/tools/image-converter/"]').count(), 1);
      assert.equal(await page.locator('a[href="/tools/workspace/?job=product"]').count(), 1);
      assert.equal(await page.locator('#kit-input, #kit-run').count(), 0);
      assert.match(await page.locator('h1').textContent(), /has been retired/);
      for (const width of [1440, 390, 320]) {
        await page.setViewportSize({ width, height: 1000 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${path} at ${width}px`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 1000 });
    for (const path of ['/', '/tools/', '/projects/fileforge/']) {
      const response = await page.goto(base + path);
      assert.doesNotMatch(await response.text(), /Product Kit|href="\/tools\/product-kit\/"|product-kit-feature/);
    }
  });
  await check('internal destinations, fragments and sitemap entries resolve', async () => {
    for (const href of links) {
      const [path, fragment] = href.split('#');
      // GitHub serves the game from a separate repository; it isn't in local dist.
      const destination = path.startsWith('/skate-scape/') ? `https://alisoglu.com${path}` : base + path;
      const response = await context.request.get(destination); assert.equal(response.status(), 200, href);
      if (fragment) assert.ok((await response.text()).includes(`id="${fragment}"`), `Missing fragment: ${href}`);
    }
    const sitemap = await (await context.request.get(base + '/sitemap.xml')).text();
    for (const path of sitePaths) assert.ok(sitemap.includes(`<loc>https://alisoglu.com${path}</loc>`), path);
    for (const path of retiredPaths) assert.ok(!sitemap.includes(`<loc>https://alisoglu.com${path}</loc>`), path);
  });
  await check('dedicated URLs select the right tool and retain it through reload and anchor changes', async () => {
    for (const tool of toolPages) {
      await page.goto(`${base}/tools/${tool.slug}/`);
      assert.equal(await page.locator('body').getAttribute('data-fileforge-tool'), tool.id);
      assert.equal(await page.locator(`.tool-nav a[aria-current]`).getAttribute('href'), `/tools/${tool.slug}/`);
      assert.equal(await page.locator('#tool-panel').getAttribute('aria-labelledby'), 'tool-title');
      await page.locator('#conversion-form button[type=submit]').click(); assert.match(await page.locator('#job-status').innerText(), /Choose a file/);
      await page.evaluate(() => { location.hash = 'faq-title'; }); await page.reload();
      assert.equal(await page.locator('#video-note').isVisible(), tool.id === 'video');
      assert.equal(await page.locator(`[data-options="${tool.id}"]`).isVisible(), tool.id !== 'merge');
    }
  });
  await check('dedicated image page produces a real PDF and retains the original studio deep links', async () => {
    await page.goto(base + '/tools/image-converter/#video');
    const image = await page.evaluate(async () => { const c = document.createElement('canvas'); c.width = 100; c.height = 50; const ctx = c.getContext('2d'); ctx.fillStyle = '#6045e9'; ctx.fillRect(0, 0, 100, 50); return Array.from(new Uint8Array(await (await new Promise(resolve => c.toBlob(resolve))).arrayBuffer())); });
    await page.locator('#files').setInputFiles({ name: 'example.png', mimeType: 'image/png', buffer: Buffer.from(image) });
    await page.locator('[name=format]').selectOption('pdf'); await page.locator('#conversion-form button[type=submit]').click();
    assert.equal((await resultPDF()).getPageCount(), 1);
    await page.goto(base + '/tools/fileforge/#organize'); assert.equal(await page.locator('#tab-organize').getAttribute('aria-selected'), 'true');
    await page.locator('#tab-organize').press('ArrowRight'); assert.equal(await page.locator('#tab-spreadsheet').getAttribute('aria-selected'), 'true');
  });
  await check('all advanced tool URLs initialize the right workspace and navigation', async () => {
    const advancedIds = { background: 'background', svg: 'trace', crop: 'crop', 'pdf-images': 'pdfimages' };
    for (const tool of advancedTools) {
      await page.goto(`${base}/tools/${tool.slug}/`);
      assert.equal(await page.locator('.tool-nav a[aria-current]').getAttribute('href'), `/tools/${tool.slug}/`);
      assert.equal(await page.locator('.tool-nav a').count(), toolPages.length + advancedTools.length + documentTools.length);
      if (tool.id === 'text') {
        assert.equal(await page.locator('body').getAttribute('data-ocr-tool'), 'text');
        assert.equal(await page.locator('#ocr-run').isDisabled(), true);
        assert.deepEqual(await page.locator('#ocr-language option').evaluateAll(options => options.map(option => option.value)), ['eng', 'deu', 'tur']);
        assert.equal(await page.locator('#ocr-sample').isVisible(), true);
      } else if (tool.id === 'screenshot') {
        assert.equal(await page.locator('body').getAttribute('data-advanced-tool'), 'screenshot');
        assert.equal(await page.locator('#screenshot-export').isDisabled(), true);
        assert.equal(await page.locator('#screenshot-input').isVisible(), true);
        assert.equal(await page.locator('#screenshot-sample').isVisible(), true);
      } else if (tool.id === 'scanner') {
        assert.equal(await page.locator('body').getAttribute('data-scanner-tool'), 'scanner');
        assert.equal(await page.locator('#scanner-run').isDisabled(), true);
        assert.equal(await page.locator('#scanner-input').isVisible(), true);
        assert.equal(await page.locator('#scanner-sample').isVisible(), true);
      } else if (tool.id === 'edit') {
        assert.equal(await page.locator('body').getAttribute('data-advanced-tool'), 'edit');
        assert.equal(await page.locator('#pe-input').isVisible(), true);
        assert.equal(await page.locator('#pe-sample').isVisible(), true);
        assert.equal(await page.locator('#pe-editor').isVisible(), false);
      } else if (tool.id === 'inspect') {
        assert.equal(await page.locator('body').getAttribute('data-advanced-tool'), 'inspect');
        assert.equal(await page.locator('#inspector-input').isVisible(), true);
        assert.equal(await page.locator('#inspector-sample').isVisible(), true);
        assert.equal(await page.locator('#inspector-result').isVisible(), false);
      } else if (['heic','compress','split','metadata'].includes(tool.id)) {
        assert.equal(await page.locator('body').getAttribute('data-finish-tool'), tool.id);
        assert.equal(await page.locator('#finish-run').isDisabled(), true);
        assert.equal(await page.locator('#finish-input').isVisible(), true);
      } else {
        assert.equal(await page.locator('body').getAttribute('data-advanced-tool'), advancedIds[tool.id]);
        assert.equal(await page.locator('#advanced-run').isDisabled(), true);
        assert.equal(await page.locator('#advanced-input').isVisible(), true);
        if (tool.id === 'background') assert.equal(await page.locator('#background-editor').isVisible(), false);
      }
      await page.reload();
      assert.equal(await page.locator('.tool-nav a[aria-current]').getAttribute('href'), `/tools/${tool.slug}/`);
    }
  });
  await check('dedicated organizer and spreadsheet routes export valid documents', async () => {
    const pdf = await PDFDocument.create(); pdf.addPage([300, 400]); pdf.addPage([500, 600]);
    await page.goto(base + '/tools/pdf-organizer/'); await page.locator('#files').setInputFiles({ name: 'example.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await pdf.save()) });
    await page.locator('#conversion-form button[type=submit]').click(); await page.locator('.page-card').last().waitFor();
    await page.locator('.page-card').first().getByRole('button', { name: /Rotate clockwise/ }).click();
    await page.locator('#conversion-form button[type=submit]').click(); const result = await resultPDF(); assert.equal(result.getPage(0).getRotation().angle, 90); assert.equal(result.getPageCount(), 2);
    await page.goto(base + '/tools/excel-to-pdf/'); await page.locator('#files').setInputFiles({ name: 'example.csv', mimeType: 'text/csv', buffer: Buffer.from('Item,Count\nBoards,2\nWheels,8') });
    await page.locator('#conversion-form button[type=submit]').click(); assert.equal((await resultPDF()).getPageCount(), 1);
  });
  await check('feedback stays local, escapes text, routes drafts correctly and clears stale previews', async () => {
    await page.goto(base + '/contact/');
    assert.equal(await page.locator('main a[href="mailto:umut@alisoglu.com"]').count(), 1);
    await page.locator('#feedback-title-input').fill('A test & an idea'); await page.locator('#feedback-details').fill('<script>alert("test")</script>\nSteps: open a tool.');
    for (const [project, repo] of [['website', 'umutalisoglu.github.io'], ['fileforge', 'fileforge'], ['repodock', 'repodock'], ['skate-scape', 'skate-scape']]) {
      await page.locator('#feedback-project').selectOption(project);
      assert.equal(await page.locator('#feedback-preview').isVisible(), false);
    await page.getByRole('button', { name: 'Preview my report' }).click();
      const url = new URL(await page.locator('#feedback-github').getAttribute('href'));
      assert.equal(url.pathname, `/UmutAlisoglu/${repo}/issues/new`); assert.equal(url.searchParams.get('title'), 'A test & an idea'); assert.match(url.searchParams.get('body'), /<script>/);
      const mail = new URL(await page.locator('#feedback-email').getAttribute('href'));
      assert.equal(mail.protocol, 'mailto:'); assert.equal(mail.pathname, 'umut@alisoglu.com'); assert.equal(mail.searchParams.get('subject'), 'A test & an idea'); assert.match(mail.searchParams.get('body'), /<script>/);
      assert.equal(await page.locator('#feedback-draft script').count(), 0);
    }
    await page.locator('#feedback-details').fill('Edited draft'); assert.equal(await page.locator('#feedback-preview').isVisible(), false); assert.equal(await page.locator('#feedback-github').getAttribute('href'), null); assert.equal(await page.locator('#feedback-email').getAttribute('href'), null);
    await page.reload(); assert.equal(await page.locator('#feedback-details').inputValue(), '');
    await page.locator('#feedback-title-input').fill('Unicode report');
    await page.locator('#feedback-details').fill('例'.repeat(1500));
    await page.getByRole('button', { name: 'Preview my report' }).click();
    assert.equal(await page.locator('#feedback-preview').isVisible(), false);
    assert.match(await page.locator('#feedback-details').evaluate(node => node.validationMessage), /too long/);
  });
  await check('homepage shortcuts and the idea machine work', async () => {
    await page.goto(base); assert.equal(await page.locator('header nav a[href="/tools/"]').count(), 1);
    assert.equal(await page.locator('.work-shortcuts a[href="/tools/"]').count(), 1);
    assert.equal(await page.locator('#work .row').count(), 4);
    for (const href of await page.locator('#work .row').evaluateAll(rows => rows.map(row => new URL(row.href).pathname))) assert.match(href, /^\/projects\//);
    await page.getByRole('link', { name: 'All projects →' }).click(); assert.equal(new URL(page.url()).pathname, '/projects/');
    assert.equal(await page.locator('header a[href="/games/"]').count(), 0);
    await page.goto(base); assert.equal(await page.locator('#prompt-form').count(), 0);
    await page.goto(base + '/idea-machine/'); await page.locator('#surprise-button').click(); assert.equal(await page.locator('#prompt-result').isVisible(), true);
  });
  await check('all pages fit desktop, tablet and narrow phones', async () => {
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      for (const path of sitePaths) {
        await page.goto(base + path);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${path} @ ${width}px`);
        if (width <= 680) await page.getByRole('button', { name: 'Menu', exact: true }).click();
        assert.equal(await page.getByRole('navigation').getByRole('link', { name: 'Tools', exact: true }).isVisible(), true);
        const brokenImages = await page.locator('img[src]').evaluateAll(images => images.filter(image => image.complete && !image.naturalWidth).map(image => image.src)); assert.deepEqual(brokenImages, [], path);
      }
    }
  });
  for (const [path, name, width] of [['/', 'hub-home', 1440], ['/', 'hub-home-mobile', 390], ['/tools/pdf-organizer/', 'hub-organizer', 1440], ['/projects/fileforge/', 'hub-fileforge', 1440], ['/projects/repodock/', 'hub-repodock', 1440], ['/games/', 'hub-games', 1440], ['/contact/', 'hub-contact-mobile', 390]]) {
    await page.setViewportSize({ width, height: 1000 }); await page.goto(base + path); await page.screenshot({ path: resolve(output, `${name}.png`), fullPage: true });
  }
  await check('navigation and page content remain available without JavaScript', async () => {
    const staticContext = await browser.newContext({ javaScriptEnabled: false }); const staticPage = await staticContext.newPage();
    await staticPage.goto(base + '/tools/pdf-organizer/'); assert.equal(await staticPage.locator('.tool-nav a').count(), toolPages.length + advancedTools.length + documentTools.length); assert.equal(await staticPage.locator('noscript').isVisible(), true);
    for (const tool of advancedTools) {
      await staticPage.goto(`${base}/tools/${tool.slug}/`);
      assert.equal(await staticPage.locator('.tool-nav a').count(), toolPages.length + advancedTools.length + documentTools.length);
      assert.equal(await staticPage.locator('noscript').isVisible(), true);
      assert.equal(await staticPage.locator('h1').count(), 1);
    }
    await staticPage.getByRole('navigation').getByRole('link', { name: 'Projects', exact: true }).click();
    assert.equal(await staticPage.locator('.project-directory-grid article').count(), 3);
    assert.equal(await staticPage.locator('#experiments .project-row').count(), 2);
    assert.equal(await staticPage.getByRole('link', { name: 'Try the browser tools' }).isVisible(), true);
    await staticPage.goto(base + '/contact/'); assert.equal(await staticPage.locator('#feedback-form').isVisible(), false); assert.equal(await staticPage.locator('main a[href="mailto:umut@alisoglu.com"]').isVisible(), true); await staticContext.close();
  });
  assert.deepEqual(errors, [], 'No browser errors'); assert.deepEqual(outbound, [], 'No uploads or external runtime requests');
  console.log('PASS privacy: all runtime requests are same-site GETs; no issues submitted');
} finally { await browser.close(); }
