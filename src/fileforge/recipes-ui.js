import { formatBytes, isTextEditingTarget } from './shared.js';
import { LANGUAGES, LIMITS, describeStep, extensionOf, parseRecipe, parseStep, planFile, starters, stepTypes } from './recipes.js';
import './recipes.css';

const $ = selector => document.querySelector(selector);
const workspace = $('#recipe-workspace'), list = $('#recipe-steps'), nameField = $('#recipe-name');
const input = $('#recipe-input'), folderInput = $('#recipe-folder'), drop = $('#recipe-drop');
const storeKey = 'fileforge:recipes:v1';
const copy = value => structuredClone(value);
let recipe = copy(starters[0]), saved = [], files = [], active = null, preparing = false, outputURL = null, done = [];

const plural = (count, word) => `${count.toLocaleString('en-US')} ${word}${count === 1 ? '' : 's'}`;
const busy = () => Boolean(active) || preparing;
function element(tag, properties = {}, ...children) { const node = Object.assign(document.createElement(tag), properties); node.append(...children); return node; }
function report(message, error = false) { $('#recipe-status').textContent = message; $('#recipe-status').classList.toggle('is-error', error); }

try {
  const stored = JSON.parse(localStorage.getItem(storeKey));
  if (stored?.version === 1 && Array.isArray(stored.recipes)) saved = stored.recipes.map(parseRecipe).filter(Boolean).slice(0, LIMITS.saved);
} catch { /* Recipes still work without storage; they just cannot be kept. */ }
function store() {
  try {
    if (saved.length) localStorage.setItem(storeKey, JSON.stringify({ version: 1, recipes: saved })); else localStorage.removeItem(storeKey);
    return true;
  } catch { report('This browser blocked storage, so the recipe could not be saved. You can still run it.', true); return false; }
}
const same = (a, b) => JSON.stringify(parseRecipe(a)) === JSON.stringify(parseRecipe(b));

function clearResult() {
  $('#recipe-result').hidden = true; $('#recipe-download').removeAttribute('href'); $('#recipe-rows').replaceChildren(); done = [];
  if (outputURL) URL.revokeObjectURL(outputURL); outputURL = null;
}

function renderShelf() {
  const group = (target, recipes, removable) => target.replaceChildren(...recipes.map(item => {
    const open = element('button', { type: 'button', className: 'recipe-chip', disabled: busy(), title: item.steps.map(describeStep).join(', ') }, item.name);
    open.setAttribute('aria-pressed', String(same(item, recipe)));
    open.addEventListener('click', () => { recipe = copy(item); clearResult(); render(); report(`${item.name}: ${item.steps.map(describeStep).join(', ')}.`); });
    if (!removable) return open;
    const remove = element('button', { type: 'button', className: 'recipe-chip-remove', disabled: busy() }, '×');
    remove.setAttribute('aria-label', `Delete the saved recipe ${item.name}`);
    remove.addEventListener('click', () => { saved = saved.filter(other => other !== item); if (store()) report(`Deleted ${item.name} from this device.`); renderShelf(); renderSave(); nameField.focus(); });
    return element('span', { className: 'recipe-saved' }, open, remove);
  }));
  group($('#recipe-starters'), starters, false); group($('#recipe-saved'), saved, true);
  $('#recipe-saved-group').hidden = !saved.length;
}
function renderSave() {
  const existing = saved.find(item => item.name.toLowerCase() === nameField.value.trim().toLowerCase());
  const button = $('#recipe-save'), unchanged = Boolean(existing && same(existing, recipe));
  button.textContent = unchanged ? 'Saved' : existing ? 'Save changes' : 'Save recipe';
  button.disabled = busy() || unchanged || !parseRecipe(recipe);
}

function field(label, control) { return element('label', { className: 'recipe-field' }, element('span', {}, label), control); }
function choice(options, value, change) {
  const select = element('select', {}, ...options.map(([key, text]) => element('option', { value: key }, text)));
  select.value = value; select.addEventListener('change', () => change(select.value)); return select;
}
function controls(step) {
  const update = changes => {
    const next = parseStep({ ...step, ...changes });
    if (next) Object.assign(step, next);
    clearResult(); renderShelf(); renderSave(); renderPlan();
    return Boolean(next);
  };
  const number = (key, low, high, unit) => {
    const box = element('input', { type: 'number', min: low, max: high, step: 1, value: step[key], inputMode: 'numeric' });
    box.addEventListener('input', () => { box.setAttribute('aria-invalid', String(!update({ [key]: box.value }))); });
    box.addEventListener('change', () => { box.value = step[key]; box.removeAttribute('aria-invalid'); });
    return element('span', { className: 'recipe-number' }, box, unit);
  };
  if (step.type === 'resize') return [field('Longest side', number('edge', 16, 12000, 'px'))];
  if (step.type === 'convert') return [
    field('Format', choice([['jpg', 'JPG'], ['webp', 'WebP'], ['png', 'PNG'], ['pdf', 'PDF, one per photo']], step.format, format => { update({ format }); renderSteps(); })),
    ...(step.format === 'png' ? [] : [field('Quality', number('quality', 10, 100, '%'))]),
  ];
  if (step.type === 'search') return [field('Text language', choice(Object.entries(LANGUAGES), step.language, language => update({ language })))];
  if (step.type === 'compress') return [field('Strength', choice([['gentle', 'Gentle, clearer images'], ['balanced', 'Balanced'], ['small', 'Smallest file']], step.level, level => update({ level })))];
  if (step.type === 'rename') {
    const box = element('input', { type: 'text', maxLength: 80, value: step.pattern, autocomplete: 'off', spellcheck: false });
    box.addEventListener('input', () => { box.setAttribute('aria-invalid', String(!update({ pattern: box.value }))); });
    box.addEventListener('change', () => { box.value = step.pattern; box.removeAttribute('aria-invalid'); });
    return [field('New name', box)];
  }
  return [];
}
const notes = {
  resize: 'Smaller pictures are never enlarged.',
  convert: 'Transparent areas turn white in JPG and PDF.',
  clean: 'Keeps the pixels and the colours. HEIC photos become JPG.',
  search: 'Reads scanned pages and puts the words behind them, so you can search and copy. Pages that already have text are skipped.',
  compress: 'Shrinks photos inside the PDF and keeps the text.',
  rename: '{name} is the old name and {n} is a running number.',
};
function renderSteps(focus) {
  list.replaceChildren(...recipe.steps.map((step, index) => {
    const type = stepTypes[step.type], actions = element('div', { className: 'recipe-step-actions' });
    for (const [text, action, label] of [['↑', 'up', 'Move up'], ['↓', 'down', 'Move down'], ['×', 'remove', 'Remove']]) {
      const button = element('button', { type: 'button', disabled: action === 'up' && !index || action === 'down' && index === recipe.steps.length - 1 }, text);
      button.dataset.action = action; button.setAttribute('aria-label', `${label}: ${type.title}`);
      button.addEventListener('click', () => {
        if (action === 'remove') recipe.steps.splice(index, 1);
        else { const target = index + (action === 'up' ? -1 : 1); recipe.steps.splice(target, 0, ...recipe.steps.splice(index, 1)); renderStepsAfter({ index: target, action }); return; }
        renderStepsAfter({ index: Math.min(index, recipe.steps.length - 1), action });
      });
      actions.append(button);
    }
    const fields = controls(step), item = element('li', { className: 'recipe-step' },
      element('div', { className: 'recipe-step-head' }, element('h3', {}, type.title), actions),
      ...(fields.length ? [element('div', { className: 'recipe-fields' }, ...fields)] : []),
      element('p', { className: 'recipe-note' }, notes[step.type]), element('p', { className: 'recipe-reach' }));
    item.append(element('span', { className: 'recipe-fill', ariaHidden: 'true' }));
    return item;
  }));
  $('#recipe-no-steps').hidden = Boolean(recipe.steps.length);
  document.querySelectorAll('[data-add-step]').forEach(button => { button.disabled = busy() || recipe.steps.length >= LIMITS.steps; });
  renderPlan();
  if (focus) {
    const buttons = list.children[focus.index]?.querySelectorAll('button') || [];
    ([...buttons].find(button => button.dataset.action === focus.action && !button.disabled) || [...buttons].find(button => !button.disabled) || $('[data-add-step]')).focus();
  }
}
function renderStepsAfter(focus) { clearResult(); renderShelf(); renderSave(); renderSteps(focus); }

// The preview: how many files each step reaches, and what every file type turns into.
function renderPlan() {
  const plans = files.map(item => planFile(item.file.name, recipe.steps)), groups = new Map();
  [...list.children].forEach((item, index) => {
    const reached = plans.filter(plan => plan.applies[index]).length, line = item.querySelector('.recipe-reach');
    item.dataset.total = reached; item.style.setProperty('--done', reached ? (done[index] || 0) / reached : 0);
    item.classList.toggle('is-done', reached > 0 && done[index] === reached);
    item.classList.toggle('is-idle', Boolean(files.length) && !reached);
    line.textContent = !files.length ? '' : active || done.length ? `${done[index] || 0} of ${plural(reached, 'file')} done` : reached ? `${reached} of ${plural(files.length, 'file')}` : `No file reaches this step. It works on ${stepTypes[recipe.steps[index].type].needs}.`;
  });
  files.forEach(({ file }, index) => {
    const from = extensionOf(file.name).toUpperCase() || 'No type', to = plans[index].fits ? plans[index].extension.toUpperCase() || from : '';
    const key = `${from}>${to}`, group = groups.get(key) || { from, to, count: 0 }; group.count++; groups.set(key, group);
  });
  const fitting = plans.filter(plan => plan.fits).length;
  $('#recipe-plan').replaceChildren(...[...groups.values()].sort((a, b) => Boolean(b.to) - Boolean(a.to) || b.count - a.count).map(({ from, to, count }) =>
    element('li', { className: to ? '' : 'is-left-out' }, element('span', {}, `${count} × ${from}`), element('span', {}, to ? `→ ${to}` : 'left out, no step fits'))));
  $('#recipe-summary').textContent = files.length ? `${plural(files.length, 'file')} · ${formatBytes(files.reduce((sum, item) => sum + item.file.size, 0))}` : 'No files yet';
  $('#recipe-clear').hidden = !files.length;
  $('#recipe-run').disabled = busy() || !fitting;
  $('#recipe-run').textContent = fitting ? `Run on ${plural(fitting, 'file')}` : 'Run recipe';
  $('#recipe-reader-note').hidden = !recipe.steps.some((step, index) => step.type === 'search' && plans.some(plan => plan.applies[index]));
}
function render(focus) { nameField.value = recipe.name; renderShelf(); renderSave(); renderSteps(focus); lock(); }
function lock() {
  const working = busy();
  workspace.setAttribute('aria-busy', String(working));
  $('#recipe-build').disabled = working; input.disabled = folderInput.disabled = working;
  document.querySelectorAll('#recipe-choose-folder,#recipe-sample,#recipe-clear').forEach(button => { button.disabled = working; });
  $('#recipe-cancel').hidden = !active; $('#recipe-progress').hidden = !active;
}

function addFiles(added) {
  if (busy()) return;
  const wanted = added.filter(({ file, path }) => !/(^|\/)(\.|__MACOSX\/|Thumbs\.db$|desktop\.ini$)/i.test(path) && file);
  if (!wanted.length) { if (added.length) report('That folder has no files to work on.', true); return; }
  const known = new Set(files.map(({ path, file }) => `${path}|${file.size}|${file.lastModified}`));
  const next = [...files, ...wanted.filter(({ path, file }) => !known.has(`${path}|${file.size}|${file.lastModified}`))];
  if (next.length > LIMITS.files) { report(`Choose up to ${LIMITS.files} files at a time. This would be ${next.length.toLocaleString('en-US')}.`, true); return; }
  if (next.reduce((sum, item) => sum + item.file.size, 0) > LIMITS.total) { report(`Choose up to ${LIMITS.total / 1e9} GB at a time.`, true); return; }
  files = next.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true }));
  clearResult(); render(); report('Ready. Your original files stay as they are.');
}
const plain = chosen => [...chosen].map(file => ({ file, path: file.webkitRelativePath || file.name }));
async function walk(entry, found) {
  if (found.length > LIMITS.files) return;
  if (entry.isFile) { found.push({ file: await new Promise((resolve, reject) => entry.file(resolve, reject)), path: entry.fullPath.replace(/^\//, '') }); return; }
  const reader = entry.createReader();
  for (;;) {
    // The browser hands out a folder in portions of about 100 entries.
    const batch = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return;
    for (const child of batch) await walk(child, found);
  }
}
async function dropped(transfer) {
  if (busy()) return;
  // Entries are only readable during the event, so take them before waiting.
  const entries = [...transfer.items || []].map(item => item.webkitGetAsEntry?.()).filter(Boolean), direct = plain(transfer.files);
  if (!entries.some(entry => entry.isDirectory)) { addFiles(direct); return; }
  preparing = true; render(); report('Reading the folder…');
  const found = []; let failed = false;
  try { for (const entry of entries) await walk(entry, found); } catch { failed = true; } finally { preparing = false; render(); }
  if (failed) report('That folder could not be read. Try “Choose a folder”.', true); else addFiles(found);
}

function showResult({ results, blob, name, zip }) {
  const ready = results.filter(result => result.blob), failed = results.filter(result => result.error);
  const before = ready.reduce((sum, item) => sum + item.before, 0), after = ready.reduce((sum, item) => sum + item.after, 0);
  const removed = ready.filter(item => item.location === 'removed').length, kept = ready.filter(item => item.location === 'kept').length;
  const title = $('#recipe-result-title');
  title.textContent = !blob ? 'No file could be processed' : `${plural(ready.length, 'file')} ready`;
  const facts = [];
  if (blob) facts.push(`${formatBytes(before)} → ${formatBytes(after)}`);
  if (removed) facts.push(`location removed from ${plural(removed, 'photo')}`);
  if (kept) facts.push(`${plural(kept, 'photo')} still ${kept === 1 ? 'contains its' : 'contain their'} location, add “Remove GPS data” to change that`);
  if (failed.length) facts.push(`${plural(failed.length, 'file')} not included, see below`);
  $('#recipe-result-detail').textContent = facts.join(' · ');
  const change = item => { const part = Math.round((1 - item.after / item.before) * 100); return part > 0 ? `${part}% smaller` : part < 0 ? `${-part}% larger` : 'same size'; };
  $('#recipe-rows').replaceChildren(...[...failed, ...ready].map(item => element('li', { className: item.error ? 'is-failed' : '' },
    element('strong', {}, item.error ? item.path : item.output),
    element('span', {}, item.error || [`${formatBytes(item.before)} → ${formatBytes(item.after)}`, change(item), ...item.notes, ...(item.location === 'removed' ? ['location removed'] : item.location === 'kept' ? ['still has its location'] : [])].join(' · ')))));
  const link = $('#recipe-download'); link.hidden = !blob;
  if (blob) {
    outputURL = URL.createObjectURL(blob); link.href = outputURL;
    link.download = zip ? `${recipe.name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'recipe'}.zip` : name;
    link.textContent = `Download ${zip ? 'ZIP' : 'file'} · ${formatBytes(blob.size)}`;
  }
  $('#recipe-result').hidden = false; title.focus({ preventScroll: true });
  $('#recipe-result').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' });
}

async function run() {
  if (busy()) return;
  clearResult();
  const job = active = new AbortController(), steps = copy(recipe.steps); done = steps.map(() => 0);
  const progress = $('#recipe-progress'); progress.value = 0; render(); report('Starting…'); $('#recipe-cancel').focus();
  let outcome;
  try {
    const { runRecipe } = await import('./recipe-run.js'); job.signal.throwIfAborted();
    outcome = await runRecipe({
      files, steps, signal: job.signal, report: message => { if (!job.signal.aborted) report(message); },
      onStep: index => { done[index]++; renderPlan(); },
      onFile: (result, count, total) => { progress.value = count / total; report(`${count} of ${plural(total, 'file')} done`); },
    });
  } catch (error) {
    done = [];
    report(job.signal.aborted ? 'Cancelled. Nothing was saved and your files are unchanged.' : error.message || 'The recipe could not finish. Try fewer files.', !job.signal.aborted);
  } finally { active = null; render(); }
  if (outcome) { showResult(outcome); report(outcome.blob ? 'Done. Download the result before you close this tab.' : 'Done, but there is nothing to download.', !outcome.blob); }
  else $('#recipe-run').focus();
}

$('#recipe-add').append(...Object.entries(stepTypes).map(([type, { add, defaults }]) => {
  const button = element('button', { type: 'button', className: 'recipe-add-step' }, `+ ${add}`); button.dataset.addStep = type;
  button.addEventListener('click', () => {
    recipe.steps.push({ type, ...defaults }); renderStepsAfter();
    list.lastElementChild.querySelector('input,select,button:not(:disabled)')?.focus();
  });
  return button;
}));
nameField.addEventListener('input', () => { recipe.name = nameField.value; renderShelf(); renderSave(); });
$('#recipe-save').addEventListener('click', () => {
  const next = parseRecipe(recipe); if (!next) return;
  const index = saved.findIndex(item => item.name.toLowerCase() === next.name.toLowerCase());
  if (index < 0 && saved.length >= LIMITS.saved) { report(`You can keep up to ${LIMITS.saved} recipes. Delete one first.`, true); return; }
  const previous = saved; saved = index < 0 ? [...saved, next] : saved.with(index, next); recipe.name = next.name;
  if (store()) report(`Saved ${next.name} on this device. Only the steps are stored, never your files.`); else saved = previous;
  render();
});
input.addEventListener('change', () => { const chosen = plain(input.files); input.value = ''; addFiles(chosen); });
folderInput.addEventListener('change', () => { const chosen = plain(folderInput.files); folderInput.value = ''; addFiles(chosen); });
$('#recipe-choose-folder').hidden = !('webkitdirectory' in folderInput);
$('#recipe-choose-folder').addEventListener('click', () => folderInput.click());
drop.addEventListener('dragover', event => { event.preventDefault(); if (!busy()) drop.classList.add('dragging'); });
drop.addEventListener('dragleave', () => drop.classList.remove('dragging'));
drop.addEventListener('drop', event => { event.preventDefault(); drop.classList.remove('dragging'); void dropped(event.dataTransfer); });
document.addEventListener('paste', event => { const pasted = plain(event.clipboardData?.files || []); if (pasted.length && !isTextEditingTarget(event.target)) { event.preventDefault(); addFiles(pasted); } });
$('#recipe-clear').addEventListener('click', () => { files = []; clearResult(); render(); report('Cleared. Choose files or a folder.'); input.focus(); });
$('#recipe-sample').addEventListener('click', async () => {
  if (busy()) return;
  preparing = true; render(); report('Preparing two photos and a scanned page…');
  let sample, message;
  try { sample = await (await import('./recipe-sample.js')).sampleFolder(); } catch (error) { message = error.message; } finally { preparing = false; render(); }
  if (sample) { addFiles(sample); report('Sample folder ready: two photos with GPS data and one scanned page. Pick a recipe and run it.'); } else report(message, true);
});
$('#recipe-run').addEventListener('click', () => { void run(); });
$('#recipe-cancel').addEventListener('click', () => active?.abort());
window.addEventListener('pagehide', event => { if (!event.persisted) { active?.abort(); clearResult(); } });
render();
