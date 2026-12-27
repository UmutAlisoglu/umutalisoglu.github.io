// Clicks through the Repodock demo the way a visitor would. Start `npm run preview` first.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

const base = process.env.TEST_URL || 'http://127.0.0.1:8780';
const out = '.local/repodock-demo-check'; await mkdir(out, { recursive: true });
const browser = await chromium.launch(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : { channel: process.env.BROWSER_CHANNEL || 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const errors = [], outside = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(base)) outside.push(request.url()); });

  await page.goto(base + '/projects/repodock/');
  await page.getByRole('link', { name: 'Try it here' }).click();
  const demo = page.frameLocator('.app-demo iframe');
  const card = key => demo.locator(`.card[data-key="${key}"]`);
  const button = (key, name) => card(key).getByRole('button', { name, exact: true });
  const dialog = demo.locator('#dlg');
  const logs = (key, text) => card(key).locator('.log').filter({ hasText: text }).waitFor();
  const menu = async (key, item) => { await button(key, 'More actions').click(); await card(key).locator('.menu').getByText(item).click(); };
  await logs('mdn/beginner-html-site', 'Serving . at http://localhost:');
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}/open.png` });

  const game = 'UmutAlisoglu/skate-scape';
  await button(game, 'Run').click();
  await page.screenshot({ path: `${out}/confirm.png` });
  await dialog.getByRole('button', { name: 'Install and run' }).click();
  await logs(game, 'added 103 packages'); await logs(game, 'http://localhost:5173/');
  await button(game, 'Open in browser').click();
  await demo.locator('.demo-browser').getByText('See Skate Scape').waitFor();
  await page.screenshot({ path: `${out}/browser.png` });
  await demo.locator('.demo-browser').getByRole('button', { name: 'Close' }).click();
  await button(game, 'Stop').click(); await logs(game, 'Stopped.');
  console.log('PASS install, run, live log, browser window and stop.');

  const weather = 'example/weather-station';
  await button(weather, 'Run').click(); await dialog.getByRole('button', { name: 'Run', exact: true }).click();
  await logs(weather, "KeyError: 'WEATHER_API_KEY'"); await card(weather).getByText('Crashed (exit 1)').waitFor();
  await menu(weather, 'Environment (.env)...');
  await dialog.getByRole('button', { name: 'Start from .env.example' }).click(); await dialog.getByRole('button', { name: 'Save' }).click();
  await button(weather, 'Run').click(); await logs(weather, 'Berlin:');
  await button(weather, 'Open in browser').click(); await demo.locator('.demo-browser').getByRole('button', { name: 'Close' }).click();
  await logs(weather, 'GET / 200');
  console.log('PASS a crash, its .env fix and a page view in the log.');

  const glow = 'charmbracelet/glow';
  await button(glow, 'Install Go').click(); await dialog.getByRole('button', { name: 'Install', exact: true }).click();
  await card(glow).getByText("Needs Go, which isn't installed.").waitFor({ state: 'detached' });
  await button(glow, 'Run').click(); await dialog.getByRole('button', { name: 'Run', exact: true }).click();
  await button(glow, 'Run in a terminal window').click(); await logs(glow, 'Running in its own terminal window.');
  await button('UmutAlisoglu/fileforge', 'Update').click();
  await card('UmutAlisoglu/fileforge').getByText('2 new commits').waitFor({ state: 'detached' });
  await demo.locator('#add-input').fill('https://github.com/1j01/jspaint'); await demo.locator('#add-btn').click();
  await button('1j01/jspaint', 'Run').waitFor();
  await demo.locator('#add-input').fill('someone/else'); await demo.locator('#add-btn').click();
  await demo.locator('#toast.bad').filter({ hasText: "isn't connected to GitHub" }).waitFor();
  await demo.locator('#stop-all').click(); await dialog.getByRole('button', { name: 'Stop all' }).click();
  await demo.locator('#stop-all').waitFor({ state: 'hidden' });
  for (const [key, item, title] of [[glow, 'Project settings...', `${glow} settings`], [game, 'Free up space...', `Free up space in ${game}`]]) {
    await menu(key, item); await dialog.getByText(title).waitFor(); await dialog.getByRole('button', { name: 'Cancel' }).click();
  }
  await menu(glow, 'Delete...'); await dialog.getByRole('button', { name: 'Delete', exact: true }).click(); await card(glow).waitFor({ state: 'detached' });
  console.log('PASS missing tool, terminal program, update, add, stop all, settings, clean and delete.');

  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  phone.on('pageerror', error => errors.push(error.message));
  await phone.goto(base + '/projects/repodock/');
  await phone.locator('.app-demo').scrollIntoViewIfNeeded();
  const small = phone.frameLocator('.app-demo iframe');
  await small.locator('.card').first().waitFor();
  assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'page fits a phone');
  assert.ok(await small.locator('html').evaluate(root => root.scrollWidth <= root.clientWidth), 'demo fits a phone');
  await small.locator(`.card[data-key="${game}"]`).getByRole('button', { name: 'Run', exact: true }).tap();
  await small.locator('#dlg').getByRole('button', { name: 'Install and run' }).waitFor();
  await phone.locator('.app-demo iframe').evaluate(frame => frame.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await phone.screenshot({ path: `${out}/phone-confirm.png` });
  await small.locator('#dlg').getByRole('button', { name: 'Install and run' }).tap();
  await small.locator(`.card[data-key="${game}"] .log`).filter({ hasText: '5173' }).waitFor();
  assert.ok(await small.locator('#scroll').evaluate(area => area.scrollWidth <= area.clientWidth), 'an open log fits a phone');
  await phone.screenshot({ path: `${out}/phone.png` });
  assert.deepEqual(errors, []); assert.deepEqual(outside, []);
  console.log('PASS phone layout, no JavaScript errors and no requests to other sites.');
} finally { await browser.close(); }
