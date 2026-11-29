import './pdf-editor.css';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/build/pdf.mjs';
import workerURL from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { EDIT_LIMIT, PAGE_LIMIT, buildEditedPdf, coverQuad, fromHex, groupTextItems, needsUnicode, ocrBlocksToSegments, replaceTextMatches, sampleColors, toHex } from './pdf-edit.js';
import { createSignatureDialog, fileToPdfImage } from './pdf-sign.js';
import { formatBytes } from './shared.js';
import { configureToolBridge, invalidateToolResult, publishToolBusy, publishToolResult, publishToolSelection } from './workspace-bridge.js';

GlobalWorkerOptions.workerSrc = workerURL;

const $ = selector => document.querySelector(selector);
const SVG_NS = 'http://www.w3.org/2000/svg';
const embedded = window.parent !== window && new URLSearchParams(location.search).get('workspace') === '1';

const input = $('#pe-input');
const drop = $('#pe-drop');
const status = $('#pe-status');
const canvas = $('#pe-canvas');
const vectorSvg = $('#pe-vector');
const overlay = $('#pe-overlay');
const formLayer = $('#pe-form-layer');
const stage = $('#pe-stage');
const thumbsPanel = $('#pe-thumbs-panel');
const thumbsList = $('#pe-thumbs');
const imgInput = $('#pe-img-input');
const findBar = $('#pe-find-bar');
const findInput = $('#pe-find-input');
const replaceInput = $('#pe-replace-input');
const findCase = $('#pe-find-case');
const findCount = $('#pe-find-count');
const ocrBar = $('#pe-ocr-bar');
const ocrLang = $('#pe-ocr-lang');
const ocrRunBtn = $('#pe-ocr-run');
const ocrCancelBtn = $('#pe-ocr-cancel');

const fields = {
  text: $('#pe-text'),
  font: $('#pe-font'),
  size: $('#pe-size'),
  bold: $('#pe-bold'),
  italic: $('#pe-italic'),
  color: $('#pe-color'),
  bg: $('#pe-bg'),
};

const objControls = {
  wrap: $('#pe-obj-fields'),
  kindLabel: $('#pe-obj-kind-label'),
  shapeWrap: $('#pe-obj-shape-wrap'),
  shape: $('#pe-obj-shape'),
  stampWrap: $('#pe-obj-stamp-wrap'),
  stamp: $('#pe-obj-stamp'),
  signSaved: $('#pe-sign-saved'),
  signList: $('#pe-sign-list'),
  colorWrap: $('#pe-obj-color-wrap'),
  swatches: $('#pe-obj-swatches'),
  color: $('#pe-obj-color'),
  fillWrap: $('#pe-obj-fill-wrap'),
  hasFill: $('#pe-obj-has-fill'),
  fill: $('#pe-obj-fill'),
  strokeWrap: $('#pe-obj-stroke-wrap'),
  stroke: $('#pe-obj-stroke'),
  opacityWrap: $('#pe-obj-opacity-wrap'),
  opacity: $('#pe-obj-opacity'),
  actions: $('#pe-obj-actions'),
};

const STACKS = {
  sans: 'Helvetica, Arial, sans-serif',
  serif: '"Times New Roman", Times, serif',
  mono: '"Courier New", Courier, monospace',
  unicode: '"Noto Sans", "Segoe UI", Arial, sans-serif',
};
const PDFJS = {
  fontExtraProperties: true,
  isEvalSupported: false,
  enableXfa: false,
  cMapUrl: '/vendor/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/vendor/pdfjs/standard_fonts/',
  wasmUrl: '/vendor/pdfjs/wasm/',
  iccUrl: '/vendor/pdfjs/iccs/',
};
const SWATCHES = ['#111827', '#1f3fb8', '#dc2626', '#166534', '#d97706', '#fef08a', '#ffffff'];

const toolDefaults = {
  highlight: { color: [254, 240, 138], opacity: 0.42 },
  draw: { color: [31, 63, 184], strokeWidth: 2.5, opacity: 1 },
  shape: { shape: 'rect', stroke: [31, 63, 184], fill: null, strokeWidth: 2.5, opacity: 1 },
  whiteout: { color: [255, 255, 255] },
  stamp: { stamp: 'check', color: [22, 101, 52] },
};

let file = null, bytes = null, pdf = null, pages = [], pageNo = 1, zoom = 1;
let edits = new Map(), formValues = new Map(), savedSignatures = [];
let uidCount = 0, addCount = 0, selected = null, tool = 'select';
let docTask = null, view = null, ratio = 1, pixels = null, renderToken = 0, thumbToken = 0, busy = false;
let segmentsBySource = new Map(), ocrSegmentsBySource = new Map(), editorInput = null, measure = null, loadToken = 0;
let undoStack = [], redoStack = [];
let pendingSignature = null, pendingImage = null;
let ocrJob = null, findMatches = [], findCursor = -1;

const allSegmentsFor = sourceIndex => {
  if (sourceIndex === null) return [];
  return [...(segmentsBySource.get(sourceIndex) || []), ...(ocrSegmentsBySource.get(sourceIndex) || [])];
};

if (embedded) $('#pe-download').textContent = 'Apply edits to workspace →';

const report = (text, error = false) => { status.textContent = text; status.classList.toggle('is-error', error); };
const isActive = e => {
  if (e.kind === 'add') return e.text.trim() !== '';
  if (e.kind === 'replace') return e.removed || e.text !== e.original || e.touched;
  return true;
};
const activeEdits = () => {
  syncEditPageIndices();
  return [...edits.values()].filter(isActive);
};
const currentPageEntry = () => pages[pageNo - 1] || null;

function syncEditPageIndices() {
  const indexByUid = new Map(pages.map((p, i) => [p.uid, i]));
  for (const edit of edits.values()) {
    if (edit.pageUid && indexByUid.has(edit.pageUid)) {
      edit.page = indexByUid.get(edit.pageUid);
    }
  }
}

function pageHasEdits(uid, idx) {
  for (const e of edits.values()) {
    if (isActive(e) && (e.pageUid === uid || (!e.pageUid && e.page === idx))) return true;
  }
  const op = pages[idx];
  return Boolean(op && (op.rotateDelta % 360 !== 0 || op.sourceIndex === null));
}

function pagesChanged() {
  if (!pdf) return false;
  if (pages.length !== pdf.numPages) return true;
  return pages.some((op, idx) => op.sourceIndex !== idx || ((op.rotateDelta || 0) % 360) !== 0);
}

function totalChangeCount() {
  const list = activeEdits();
  const pageCount = new Set(list.map(e => e.page)).size;
  let extra = formValues.size;
  if (pagesChanged()) extra += 1;
  return { count: list.length + extra, pages: Math.max(pageCount, extra ? 1 : 0), list };
}

function setBusy(value) {
  busy = value;
  $('#advanced-workspace').setAttribute('aria-busy', String(value));
  input.disabled = value;
  $('#pe-sample').disabled = value;
  publishToolBusy(value);
  updateSummary();
}

function updateSummary() {
  const { count, pages: editedPages } = totalChangeCount();
  $('#pe-summary').textContent = count ? `${count} change${count === 1 ? '' : 's'} on ${editedPages} page${editedPages === 1 ? '' : 's'}.` : 'No changes yet.';
  $('#pe-download').disabled = busy || !pdf || !count;
  $('#pe-undo').disabled = busy || !undoStack.length;
  $('#pe-redo').disabled = busy || !redoStack.length;
  updateThumbDots();
  updatePageActionButtons();
}

function updatePageActionButtons() {
  const count = pages.length;
  $('#pe-page-rotate').disabled = busy || !pdf;
  $('#pe-page-add').disabled = busy || !pdf || count >= PAGE_LIMIT;
  $('#pe-page-dup').disabled = busy || !pdf || count >= PAGE_LIMIT;
  $('#pe-page-up').disabled = busy || !pdf || pageNo <= 1;
  $('#pe-page-down').disabled = busy || !pdf || pageNo >= count;
  $('#pe-page-del').disabled = busy || !pdf || count <= 1;
}

function snapshotState() {
  return {
    pageNo,
    pages: pages.map(p => ({ ...p })),
    edits: [...edits.entries()].map(([k, e]) => [k, { ...e, points: e.points ? e.points.map(pt => [...pt]) : undefined }]),
    formValues: [...formValues.entries()],
  };
}

function pushUndo() {
  invalidateToolResult();
  undoStack.push(snapshotState());
  if (undoStack.length > 60) undoStack.shift();
  redoStack = [];
  updateSummary();
}

async function restoreSnapshot(snap) {
  select(null);
  const samePageView = snap.pageNo === pageNo
    && snap.pages.length === pages.length
    && snap.pages.every((p, i) => p.uid === pages[i].uid && p.sourceIndex === pages[i].sourceIndex && p.rotateDelta === pages[i].rotateDelta);
  const sameForm = snap.formValues.length === formValues.size
    && snap.formValues.every(([k, v]) => formValues.get(k) === v);
  pages = snap.pages.map(p => ({ ...p }));
  edits = new Map(snap.edits.map(([k, e]) => [k, { ...e, points: e.points ? e.points.map(pt => [...pt]) : undefined }]));
  formValues = new Map(snap.formValues);
  pageNo = Math.min(Math.max(1, snap.pageNo), pages.length);
  syncEditPageIndices();
  invalidateToolResult();
  $('#pe-page').max = String(pages.length);
  $('#pe-pages').textContent = `of ${pages.length}`;
  if (samePageView && sameForm) {
    const entry = currentPageEntry();
    buildOverlay(entry ? allSegmentsFor(entry.sourceIndex) : []);
    renderVectorLayer();
  } else {
    await renderThumbs();
    await showPage();
  }
  updateSummary();
}

async function undo() {
  if (busy || !undoStack.length) return;
  redoStack.push(snapshotState());
  const snap = undoStack.pop();
  await restoreSnapshot(snap);
  report('Undid last change.');
}

async function redo() {
  if (busy || !redoStack.length) return;
  undoStack.push(snapshotState());
  const snap = redoStack.pop();
  await restoreSnapshot(snap);
  report('Redid change.');
}

function stopOcr() {
  if (!ocrJob) return;
  ocrJob.controller.abort();
  ocrJob.engine?.close();
  ocrJob = null;
  ocrCancelBtn.hidden = true;
  ocrRunBtn.disabled = false;
  ocrLang.disabled = false;
}

function resetState() {
  stopOcr();
  loadToken++; renderToken++; thumbToken++;
  docTask?.destroy().catch(() => {});
  docTask = null; pdf = null; file = null; bytes = null;
  pages = []; edits = new Map(); formValues = new Map();
  segmentsBySource = new Map(); ocrSegmentsBySource = new Map(); selected = null;
  undoStack = []; redoStack = [];
  findMatches = []; findCursor = -1;
  findBar.hidden = true; $('#pe-tool-find').setAttribute('aria-expanded', 'false');
  ocrBar.hidden = true; $('#pe-tool-ocr').setAttribute('aria-expanded', 'false');
  findInput.value = ''; replaceInput.value = ''; findCount.textContent = '';
  view = null; pixels = null; pageNo = 1; zoom = 1; addCount = 0;
  pendingSignature = null; pendingImage = null;
  overlay.replaceChildren(); vectorSvg.replaceChildren(); formLayer.replaceChildren(); thumbsList.replaceChildren();
  editorInput = null;
  canvas.width = 1; canvas.height = 1;
  $('#pe-editor').hidden = true;
  $('#pe-clear').hidden = true;
  $('#pe-file').textContent = 'No file selected';
  $('#pe-flatten').checked = false;
  input.value = '';
  invalidateToolResult();
}

function clearAll(announce = true) {
  resetState();
  setTool('select', { silent: true });
  setBusy(false);
  publishToolSelection([]);
  if (announce) report('Cleared. The file and all edits have been released.');
}

async function choose(selectedFile) {
  if (!selectedFile || busy) return;
  resetState();
  if (selectedFile.size > EDIT_LIMIT) {
    report(`${selectedFile.name} is ${formatBytes(selectedFile.size)}. This tool opens PDFs up to 25 MB.`, true);
    return;
  }
  await open(selectedFile, new Uint8Array(await selectedFile.arrayBuffer()));
}

async function open(source, data) {
  const token = ++loadToken;
  setBusy(true);
  report(`Opening ${source.name}…`);
  try {
    if (!new TextDecoder('latin1').decode(data.subarray(0, 1024)).includes('%PDF-')) {
      throw Object.assign(new Error('bad'), { name: 'InvalidPDFException' });
    }
    const task = getDocument({ data: data.slice(), ...PDFJS });
    const doc = await task.promise;
    if (token !== loadToken) { void task.destroy().catch(() => {}); return; }
    if (doc.numPages > PAGE_LIMIT) {
      void task.destroy().catch(() => {});
      throw new Error(`This PDF has ${doc.numPages} pages. The editor opens up to ${PAGE_LIMIT}; split it first with Split PDF.`);
    }
    file = source; bytes = data; pdf = doc; docTask = task; pageNo = 1;
    pages = Array.from({ length: doc.numPages }, (_, i) => ({ uid: `p${++uidCount}`, sourceIndex: i, rotateDelta: 0, width: 595, height: 842 }));
    publishToolSelection([source instanceof File ? source : new File([data], source.name || 'document.pdf', { type: 'application/pdf' })]);
    $('#pe-file').textContent = `${source.name} · ${formatBytes(source.size ?? data.length)} · ${doc.numPages} page${doc.numPages === 1 ? '' : 's'}`;
    $('#pe-clear').hidden = false;
    $('#pe-editor').hidden = false;
    $('#pe-page').max = String(doc.numPages);
    $('#pe-pages').textContent = `of ${doc.numPages}`;
    setTool('select', { silent: true });
    await showPage();
    if (token !== loadToken) return;
    void renderThumbs();
    const count = allSegmentsFor(0).length;
    report(count ? 'Click any line to edit text, or pick a tool above to highlight, draw, sign or organize pages.' : 'No selectable text found on page 1. Use Recognize text (OCR) for scans, double-click anywhere to type, or pick a tool above.');
  } catch (error) {
    if (token !== loadToken) return;
    resetState();
    setBusy(false);
    if (error.name === 'PasswordException') report('That PDF is password-protected. Choose an unlocked copy.', true);
    else if (error.name === 'InvalidPDFException') report('That file could not be opened as a PDF.', true);
    else report(error.message || 'The PDF could not be opened.', true);
  } finally {
    if (token === loadToken) setBusy(false);
  }
}

// ---- Tool modes & properties inspector -----------------------------------------------------

const TOOL_BUTTONS = {
  select: '#pe-tool-select',
  add: '#pe-add',
  highlight: '#pe-tool-highlight',
  draw: '#pe-tool-draw',
  shape: '#pe-tool-shape',
  whiteout: '#pe-tool-whiteout',
  sign: '#pe-tool-sign',
  stamp: '#pe-tool-stamp',
};

function setTool(next, { silent = false } = {}) {
  tool = next;
  for (const [id, sel] of Object.entries(TOOL_BUTTONS)) {
    $(sel)?.setAttribute('aria-pressed', String(id === next));
  }
  overlay.classList.toggle('is-adding', next === 'add' || next === 'sign' || next === 'image' || next === 'stamp');
  overlay.classList.toggle('is-drawing', next === 'highlight' || next === 'draw' || next === 'shape' || next === 'whiteout');
  if (next !== 'select') select(null);
  showProps(selected);
  if (!silent) {
    const hints = {
      select: 'Select mode: click text to edit, or click any object to move, resize or style it.',
      add: 'Click anywhere on the page to place a new text box. Esc cancels.',
      highlight: 'Drag across text or an area to highlight it.',
      draw: 'Draw freehand with your mouse or finger.',
      shape: `Drag on the page to place a ${toolDefaults.shape.shape}.`,
      whiteout: 'Drag over sensitive text or graphics to cover with whiteout.',
      sign: pendingSignature ? 'Click on the page where you want to place your signature.' : 'Choose a saved signature or create a new one.',
      image: pendingImage ? 'Click on the page where you want to place your image.' : 'Choose an image file.',
      stamp: 'Click on the page to place your stamp.',
    };
    if (hints[next]) report(hints[next]);
  }
}

// ---- Page rendering, thumbnails & AcroForm widgets -----------------------------------------

function blankViewport(width, height, scale) {
  return {
    width: width * scale,
    height: height * scale,
    scale,
    transform: [scale, 0, 0, -scale, 0, height * scale],
    convertToPdfPoint: (vx, vy) => [vx / scale, height - vy / scale],
    convertToViewportPoint: (px, py) => [px * scale, (height - py) * scale],
  };
}

async function segmentsFor(page, sourceIndex) {
  if (sourceIndex === null) return [];
  if (!segmentsBySource.has(sourceIndex)) {
    const content = await page.getTextContent(), styles = {};
    for (const [name, css] of Object.entries(content.styles)) {
      styles[name] = { ...css };
      try {
        const font = page.commonObjs.get(name);
        styles[name].fontFamily = `${font.fallbackName || ''} ${font.name || ''} ${css.fontFamily || ''}`;
        styles[name].bold = Boolean(font.bold || font.black);
        styles[name].italic = Boolean(font.italic);
      } catch { /* fallback to cssFamily */ }
    }
    segmentsBySource.set(sourceIndex, groupTextItems(content.items, styles));
  }
  return segmentsBySource.get(sourceIndex);
}

async function renderFormWidgets(page, entry) {
  formLayer.replaceChildren();
  if (!page || entry.sourceIndex === null) return;
  let annotations = [];
  try { annotations = await page.getAnnotations(); } catch { return; }
  for (const ann of annotations) {
    if (ann.subtype !== 'Widget' || !ann.fieldName || !Array.isArray(ann.rect)) continue;
    if (ann.readOnly) continue;
    const [x0, y0, x1, y1] = ann.rect;
    const [vx0, vy0] = view.convertToViewportPoint(x0, y0);
    const [vx1, vy1] = view.convertToViewportPoint(x1, y1);
    const left = Math.min(vx0, vx1), top = Math.min(vy0, vy1);
    const width = Math.max(14, Math.abs(vx1 - vx0)), height = Math.max(14, Math.abs(vy1 - vy0));

    let el = null;
    if (ann.fieldType === 'Btn' && ann.checkBox) {
      el = document.createElement('input');
      el.type = 'checkbox';
      const checked = formValues.has(ann.fieldName) ? Boolean(formValues.get(ann.fieldName)) : Boolean(ann.fieldValue && ann.fieldValue !== 'Off');
      el.checked = checked;
      el.setAttribute('aria-label', ann.alternativeText || ann.fieldName);
      el.addEventListener('change', () => {
        pushUndo();
        formValues.set(ann.fieldName, el.checked);
        updateSummary();
      });
    } else if (ann.fieldType === 'Ch' && Array.isArray(ann.options)) {
      el = document.createElement('select');
      for (const opt of ann.options) {
        const option = document.createElement('option');
        option.value = opt.exportValue ?? opt.displayValue ?? '';
        option.textContent = opt.displayValue ?? opt.exportValue ?? '';
        el.append(option);
      }
      const val = formValues.has(ann.fieldName) ? formValues.get(ann.fieldName) : (Array.isArray(ann.fieldValue) ? ann.fieldValue[0] : ann.fieldValue);
      if (val != null) el.value = String(val);
      el.setAttribute('aria-label', ann.alternativeText || ann.fieldName);
      let formRecorded = false;
      el.addEventListener('focus', () => { formRecorded = false; });
      el.addEventListener('input', () => {
        if (!formRecorded) { pushUndo(); formRecorded = true; }
        formValues.set(ann.fieldName, el.value);
        updateSummary();
      });
    } else if (ann.fieldType === 'Tx') {
      el = ann.multiLine ? document.createElement('textarea') : document.createElement('input');
      if (!ann.multiLine) el.type = 'text';
      const val = formValues.has(ann.fieldName) ? formValues.get(ann.fieldName) : (ann.fieldValue || '');
      el.value = String(val);
      el.style.fontSize = `${Math.max(10, Math.min(18, height * 0.65))}px`;
      el.setAttribute('aria-label', ann.alternativeText || ann.fieldName);
      let formRecorded = false;
      el.addEventListener('focus', () => { formRecorded = false; });
      el.addEventListener('input', () => {
        if (!formRecorded) { pushUndo(); formRecorded = true; }
        formValues.set(ann.fieldName, el.value);
        updateSummary();
      });
    }
    if (!el) continue;
    el.className = 'pe-form-field';
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;
    formLayer.append(el);
  }
}

async function showPage(keep = false) {
  const token = ++renderToken;
  const keepKey = keep ? selected?.key : null;
  select(null);
  const entry = currentPageEntry();
  if (!entry) return;
  const available = Math.max(260, stage.getBoundingClientRect().width - 28);
  let css, segments = [], page = null;

  if (entry.sourceIndex === null) {
    const scale = Math.min(available / entry.width, 1.8) * zoom;
    ratio = Math.min(window.devicePixelRatio || 1, 2);
    css = blankViewport(entry.width, entry.height, scale);
    canvas.width = Math.ceil(css.width * ratio);
    canvas.height = Math.ceil(css.height * ratio);
    canvas.style.width = `${css.width}px`;
    canvas.style.height = `${css.height}px`;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  } else {
    page = await pdf.getPage(entry.sourceIndex + 1);
    const totalRot = ((page.rotate || 0) + (entry.rotateDelta || 0)) % 360;
    const base = page.getViewport({ scale: 1, rotation: totalRot });
    const scale = Math.min(available / base.width, 1.8) * zoom;
    ratio = Math.min(window.devicePixelRatio || 1, 2);
    css = page.getViewport({ scale, rotation: totalRot });
    const fine = page.getViewport({ scale: scale * ratio, rotation: totalRot });
    canvas.width = Math.ceil(fine.width);
    canvas.height = Math.ceil(fine.height);
    canvas.style.width = `${css.width}px`;
    canvas.style.height = `${css.height}px`;
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: fine }).promise;
    segments = await segmentsFor(page, entry.sourceIndex);
  }

  if (token !== renderToken) { page?.cleanup(); return; }
  view = css;
  pixels = null;
  overlay.style.width = `${css.width}px`;
  overlay.style.height = `${css.height}px`;
  formLayer.style.width = `${css.width}px`;
  formLayer.style.height = `${css.height}px`;
  vectorSvg.setAttribute('viewBox', `0 0 ${css.width} ${css.height}`);
  vectorSvg.style.width = `${css.width}px`;
  vectorSvg.style.height = `${css.height}px`;

  $('#pe-page').value = String(pageNo);
  $('#pe-zoom').textContent = `${Math.round(zoom * 100)}%`;
  $('#pe-prev').disabled = pageNo <= 1;
  $('#pe-next').disabled = pageNo >= pages.length;

  buildOverlay(allSegmentsFor(entry.sourceIndex));
  renderVectorLayer();
  if (page) {
    await renderFormWidgets(page, entry);
    page.cleanup();
  } else {
    formLayer.replaceChildren();
  }
  const showOcrPrompt = entry.sourceIndex !== null && allSegmentsFor(entry.sourceIndex).length === 0;
  ocrBar.hidden = !showOcrPrompt;
  $('#pe-tool-ocr').setAttribute('aria-expanded', String(!ocrBar.hidden));
  refreshFindHighlights();
  highlightActiveThumb();
  updatePageActionButtons();
  if (keepKey && edits.has(keepKey)) select(keepKey);
}

// ---- Thumbnails rail ------------------------------------------------------------------------

function updateThumbDots() {
  thumbsList.querySelectorAll('.pe-thumb').forEach((btn, idx) => {
    const op = pages[idx];
    const dot = btn.querySelector('.pe-thumb-dot');
    if (dot) dot.hidden = !op || !pageHasEdits(op.uid, idx);
  });
}

function highlightActiveThumb() {
  thumbsList.querySelectorAll('.pe-thumb').forEach((btn, idx) => {
    if (idx === pageNo - 1) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
}

async function renderThumbs() {
  const token = ++thumbToken;
  thumbsList.replaceChildren();
  if (!pdf) return;
  for (let i = 0; i < pages.length; i++) {
    const op = pages[i];
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pe-thumb';
    btn.setAttribute('role', 'listitem');
    btn.setAttribute('aria-label', `Go to page ${i + 1}`);
    if (i === pageNo - 1) btn.setAttribute('aria-current', 'page');
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 128;
    const num = document.createElement('span');
    num.className = 'pe-thumb-num';
    num.textContent = String(i + 1);
    const dot = document.createElement('span');
    dot.className = 'pe-thumb-dot';
    dot.hidden = !pageHasEdits(op.uid, i);
    btn.append(c, num, dot);
    btn.addEventListener('click', () => go(i + 1));
    thumbsList.append(btn);
  }
  for (let i = 0; i < pages.length; i++) {
    if (token !== thumbToken || !pdf) return;
    const op = pages[i];
    const btn = thumbsList.children[i];
    const c = btn?.querySelector('canvas');
    if (!c) continue;
    if (op.sourceIndex === null) {
      const scale = 96 / op.width;
      c.width = 96;
      c.height = Math.max(40, Math.round(op.height * scale));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
    } else {
      const page = await pdf.getPage(op.sourceIndex + 1);
      if (token !== thumbToken) { page.cleanup(); return; }
      const totalRot = ((page.rotate || 0) + (op.rotateDelta || 0)) % 360;
      const base = page.getViewport({ scale: 1, rotation: totalRot });
      const scale = 110 / base.width;
      const vp = page.getViewport({ scale, rotation: totalRot });
      c.width = Math.ceil(vp.width);
      c.height = Math.ceil(vp.height);
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      page.cleanup();
    }
  }
}

// ---- Page structure actions ----------------------------------------------------------------

async function rotateCurrentPage() {
  if (!pdf || busy) return;
  pushUndo();
  const entry = currentPageEntry();
  entry.rotateDelta = ((entry.rotateDelta || 0) + 90) % 360;
  await renderThumbs();
  await showPage();
  updateSummary();
  report(`Page ${pageNo} rotated 90° clockwise.`);
}

async function insertBlankPage() {
  if (!pdf || busy || pages.length >= PAGE_LIMIT) return;
  pushUndo();
  const entry = currentPageEntry();
  let width = 595, height = 842;
  if (entry?.sourceIndex !== null) {
    const p = await pdf.getPage(entry.sourceIndex + 1);
    const vp = p.getViewport({ scale: 1, rotation: ((p.rotate || 0) + (entry.rotateDelta || 0)) % 360 });
    width = vp.width; height = vp.height;
    p.cleanup();
  } else if (entry) {
    width = entry.width; height = entry.height;
  }
  pages.splice(pageNo, 0, { uid: `p${++uidCount}`, sourceIndex: null, rotateDelta: 0, width, height });
  pageNo += 1;
  syncEditPageIndices();
  $('#pe-page').max = String(pages.length);
  $('#pe-pages').textContent = `of ${pages.length}`;
  await renderThumbs();
  await showPage();
  updateSummary();
  report(`Inserted blank page at ${pageNo}.`);
}

async function duplicateCurrentPage() {
  if (!pdf || busy || pages.length >= PAGE_LIMIT) return;
  pushUndo();
  const entry = currentPageEntry();
  const clone = { ...entry, uid: `p${++uidCount}` };
  const idx = pageNo - 1;
  pages.splice(pageNo, 0, clone);
  for (const edit of [...edits.values()]) {
    if (edit.pageUid === entry.uid && isActive(edit)) {
      const key = `${clone.uid}:${++addCount}`;
      edits.set(key, {
        ...edit,
        key,
        pageUid: clone.uid,
        page: pageNo,
        points: edit.points ? edit.points.map(pt => [...pt]) : undefined,
      });
    }
  }
  pageNo += 1;
  syncEditPageIndices();
  $('#pe-page').max = String(pages.length);
  $('#pe-pages').textContent = `of ${pages.length}`;
  await renderThumbs();
  await showPage();
  updateSummary();
  report(`Duplicated page ${idx + 1}.`);
}

async function moveCurrentPage(delta) {
  const target = pageNo - 1 + delta;
  if (!pdf || busy || target < 0 || target >= pages.length) return;
  pushUndo();
  const idx = pageNo - 1;
  const [moved] = pages.splice(idx, 1);
  pages.splice(target, 0, moved);
  pageNo = target + 1;
  syncEditPageIndices();
  await renderThumbs();
  await showPage();
  updateSummary();
  report(`Moved page to position ${pageNo}.`);
}

async function deleteCurrentPage() {
  if (!pdf || busy || pages.length <= 1) return;
  pushUndo();
  const idx = pageNo - 1;
  const [removed] = pages.splice(idx, 1);
  for (const [k, e] of [...edits.entries()]) {
    if (e.pageUid === removed.uid) edits.delete(k);
  }
  pageNo = Math.min(pageNo, pages.length);
  syncEditPageIndices();
  $('#pe-page').max = String(pages.length);
  $('#pe-pages').textContent = `of ${pages.length}`;
  await renderThumbs();
  await showPage();
  updateSummary();
  report(`Deleted page ${idx + 1}. Undo restores it.`);
}

// ---- Geometry & SVG / overlay rendering ----------------------------------------------------

function pdfBoxToViewport(edit) {
  const x0 = edit.x, y0 = edit.y;
  const x1 = edit.x + (edit.width || 0), y1 = edit.y + (edit.height || 0);
  const [vx0, vy0] = view.convertToViewportPoint(x0, y0);
  const [vx1, vy1] = view.convertToViewportPoint(x1, y1);
  return {
    left: Math.min(vx0, vx1),
    top: Math.min(vy0, vy1),
    width: Math.max(4, Math.abs(vx1 - vx0)),
    height: Math.max(4, Math.abs(vy1 - vy0)),
  };
}

function viewportRectToPdf(left, top, width, height) {
  const [x0, y0] = view.convertToPdfPoint(left, top + height);
  const [x1, y1] = view.convertToPdfPoint(left + width, top);
  return {
    x: Math.min(x0, x1),
    y: Math.min(y0, y1),
    width: Math.max(2, Math.abs(x1 - x0)),
    height: Math.max(2, Math.abs(y1 - y0)),
  };
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) el.setAttribute(k, String(v));
  }
  return el;
}

function renderEditIntoSvg(edit, targetGroup, hlGroup) {
  if (edit.kind === 'highlight') {
    const box = pdfBoxToViewport(edit);
    hlGroup.append(svgEl('rect', {
      x: box.left, y: box.top, width: box.width, height: box.height, rx: 2,
      fill: toHex(edit.color), 'fill-opacity': edit.opacity ?? 0.42,
    }));
  } else if (edit.kind === 'whiteout') {
    const box = pdfBoxToViewport(edit);
    targetGroup.append(svgEl('rect', {
      x: box.left, y: box.top, width: box.width, height: box.height,
      fill: toHex(edit.color || [255, 255, 255]),
    }));
  } else if (edit.kind === 'shape') {
    const op = edit.opacity ?? 1;
    const sw = (edit.strokeWidth || 2.5) * view.scale;
    const stroke = edit.stroke ? toHex(edit.stroke) : 'none';
    const fill = edit.fill ? toHex(edit.fill) : 'none';
    if (edit.shape === 'line' || edit.shape === 'arrow') {
      const [x1, y1] = view.convertToViewportPoint(edit.x, edit.y);
      const [x2, y2] = view.convertToViewportPoint(edit.x2 ?? edit.x, edit.y2 ?? edit.y);
      const col = edit.stroke ? toHex(edit.stroke) : '#1f3fb8';
      targetGroup.append(svgEl('line', {
        x1, y1, x2, y2, stroke: col, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-opacity': op,
      }));
      if (edit.shape === 'arrow') {
        const ang = Math.atan2(y2 - y1, x2 - x1);
        const head = Math.max(8 * view.scale, sw * 4.2);
        const spread = 0.48;
        const hx1 = x2 - head * Math.cos(ang - spread), hy1 = y2 - head * Math.sin(ang - spread);
        const hx2 = x2 - head * Math.cos(ang + spread), hy2 = y2 - head * Math.sin(ang + spread);
        targetGroup.append(svgEl('polyline', {
          points: `${hx1},${hy1} ${x2},${y2} ${hx2},${hy2}`,
          fill: 'none', stroke: col, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-opacity': op,
        }));
      }
    } else if (edit.shape === 'ellipse') {
      const box = pdfBoxToViewport(edit);
      targetGroup.append(svgEl('ellipse', {
        cx: box.left + box.width / 2, cy: box.top + box.height / 2,
        rx: box.width / 2, ry: box.height / 2,
        stroke, 'stroke-width': edit.stroke ? sw : 0, fill, opacity: op,
      }));
    } else {
      const box = pdfBoxToViewport(edit);
      targetGroup.append(svgEl('rect', {
        x: box.left, y: box.top, width: box.width, height: box.height,
        stroke, 'stroke-width': edit.stroke ? sw : 0, fill, opacity: op,
      }));
    }
  } else if (edit.kind === 'draw' && Array.isArray(edit.points) && edit.points.length) {
    const col = toHex(edit.color || [17, 24, 39]);
    const sw = (edit.strokeWidth || 2.5) * view.scale;
    const op = edit.opacity ?? 1;
    const vpts = edit.points.map(([px, py]) => view.convertToViewportPoint(px, py));
    if (vpts.length === 1) {
      targetGroup.append(svgEl('circle', { cx: vpts[0][0], cy: vpts[0][1], r: sw / 2, fill: col, opacity: op }));
    } else {
      const d = vpts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
      targetGroup.append(svgEl('path', {
        d, fill: 'none', stroke: col, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-opacity': op,
      }));
    }
  } else if (edit.kind === 'stamp') {
    const box = pdfBoxToViewport(edit);
    const col = toHex(edit.color || [22, 101, 52]);
    const sw = Math.max(2, Math.min(box.width, box.height) * 0.14);
    if (edit.stamp === 'check') {
      const p1 = `${box.left + box.width * 0.15},${box.top + box.height * 0.55}`;
      const p2 = `${box.left + box.width * 0.42},${box.top + box.height * 0.82}`;
      const p3 = `${box.left + box.width * 0.88},${box.top + box.height * 0.18}`;
      targetGroup.append(svgEl('polyline', {
        points: `${p1} ${p2} ${p3}`, fill: 'none', stroke: col, 'stroke-width': sw, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      }));
    } else if (edit.stamp === 'cross') {
      const l = box.left + box.width * 0.18, r = box.left + box.width * 0.82;
      const t = box.top + box.height * 0.18, b = box.top + box.height * 0.82;
      targetGroup.append(svgEl('line', { x1: l, y1: t, x2: r, y2: b, stroke: col, 'stroke-width': sw, 'stroke-linecap': 'round' }));
      targetGroup.append(svgEl('line', { x1: l, y1: b, x2: r, y2: t, stroke: col, 'stroke-width': sw, 'stroke-linecap': 'round' }));
    } else if (edit.stamp === 'dot') {
      targetGroup.append(svgEl('circle', {
        cx: box.left + box.width / 2, cy: box.top + box.height / 2, r: Math.min(box.width, box.height) * 0.36, fill: col,
      }));
    } else {
      const g = svgEl('g');
      g.append(svgEl('rect', {
        x: box.left, y: box.top, width: box.width, height: box.height, rx: 4,
        stroke: col, 'stroke-width': 1.8 * view.scale, fill: col, 'fill-opacity': 0.08,
      }));
      const txt = svgEl('text', {
        x: box.left + box.width / 2, y: box.top + box.height / 2,
        fill: col, 'font-family': STACKS.sans, 'font-weight': '700',
        'font-size': Math.max(9, Math.min(18, edit.height * 0.48)) * view.scale,
        'text-anchor': 'middle', 'dominant-baseline': 'central',
      });
      txt.textContent = edit.text || 'APPROVED';
      g.append(txt);
      targetGroup.append(g);
    }
  }
}

function renderVectorLayer(liveDraft = null) {
  if (!view) return;
  vectorSvg.replaceChildren();
  const hlGroup = svgEl('g', { class: 'pe-hl-group' });
  const mainGroup = svgEl('g', { class: 'pe-main-group' });
  const entry = currentPageEntry();
  if (entry) {
    for (const edit of edits.values()) {
      if (edit.pageUid === entry.uid && !['replace', 'add', 'image', 'signature'].includes(edit.kind)) {
        renderEditIntoSvg(edit, mainGroup, hlGroup);
      }
    }
  }
  if (liveDraft) renderEditIntoSvg(liveDraft, mainGroup, hlGroup);
  vectorSvg.append(hlGroup, mainGroup);
}

// ---- Text overlay & interactive object boxes -----------------------------------------------

function measureWidth(text, edit, px) {
  measure ||= document.createElement('canvas').getContext('2d');
  measure.font = `${edit.italic ? 'italic ' : ''}${edit.bold ? 'bold ' : ''}${px}px ${STACKS[edit.family] || STACKS.sans}`;
  const lines = String(text).split('\n');
  return Math.max(...lines.map(l => measure.measureText(l).width), 0);
}

function place(el, edit) {
  const [a, b, c, d, e, f] = view.transform, co = Math.cos(edit.angle || 0), si = Math.sin(edit.angle || 0);
  const px = (edit.size || edit.fontSize) * view.scale;
  el.style.left = `${a * edit.x + c * edit.y + e}px`;
  el.style.top = `${b * edit.x + d * edit.y + f}px`;
  el.style.fontSize = `${px}px`;
  el.style.transform = `rotate(${Math.atan2(b * co + d * si, a * co + c * si)}rad) translateY(-0.87em)`;
}

function paint(el, edit, editing = false) {
  const px = (edit.size || edit.fontSize) * view.scale, original = edit.kind === 'replace' ? edit.width * view.scale : 0;
  el.style.fontFamily = STACKS[edit.family] || STACKS.sans;
  el.style.fontWeight = edit.bold ? '700' : '400';
  el.style.fontStyle = edit.italic ? 'italic' : 'normal';
  el.style.color = toHex(edit.color);
  if (edit.kind === 'replace') el.style.backgroundColor = toHex(edit.bg);
  el.style.width = `${Math.max(original, measureWidth(edit.text, edit, px) + (editing ? 10 : 2))}px`;
}

function label(edit) {
  if (edit.kind === 'add') return `Added text: ${edit.text || 'empty'}`;
  if (edit.kind === 'replace') return edit.removed ? `Removed text: ${edit.original}` : `Edit text: ${edit.text}`;
  return `${edit.kind} annotation`;
}

function buildOverlay(segments) {
  overlay.replaceChildren();
  editorInput = null;
  const entry = currentPageEntry();
  if (!entry) return;
  const fragment = document.createDocumentFragment();
  for (const seg of segments) {
    const key = `${entry.uid}:${seg.id}`, edit = edits.get(key);
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'pe-seg';
    el.dataset.key = key;
    if (edit && isActive(edit)) decorate(el, edit);
    else {
      const geometry = { x: seg.x, y: seg.y, angle: seg.angle, fontSize: seg.fontSize, size: seg.fontSize, width: seg.width, kind: 'replace', family: seg.family, bold: seg.bold, italic: seg.italic, text: seg.str, color: [0, 0, 0], bg: [255, 255, 255] };
      place(el, geometry);
      el.style.width = `${seg.width * view.scale}px`;
      el.textContent = seg.str;
      el.setAttribute('aria-label', `Edit text: ${seg.str}`);
    }
    el.addEventListener('click', () => {
      if (tool !== 'select') return;
      select(key, seg);
    });
    fragment.append(el);
  }
  for (const edit of edits.values()) {
    if (edit.pageUid !== entry.uid) continue;
    if (edit.kind === 'add') fragment.append(addButton(edit));
    else if (edit.kind !== 'replace') fragment.append(objectBox(edit));
  }
  overlay.append(fragment);
}

function decorate(el, edit) {
  place(el, edit);
  paint(el, edit);
  el.textContent = edit.removed ? '' : edit.text;
  el.classList.add('is-edited');
  el.classList.toggle('is-removed', Boolean(edit.removed));
  el.setAttribute('aria-label', label(edit));
}

function addButton(edit) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'pe-seg pe-added is-edited';
  el.dataset.key = edit.key;
  decorate(el, edit);
  let start = null;
  el.addEventListener('pointerdown', event => {
    if (event.button !== 0 || tool !== 'select') return;
    start = { cx: event.clientX, cy: event.clientY, x: edit.x, y: edit.y, moved: false };
    el.setPointerCapture(event.pointerId);
  });
  el.addEventListener('pointermove', event => {
    if (!start) return;
    const dx = event.clientX - start.cx, dy = event.clientY - start.cy;
    if (!start.moved && Math.hypot(dx, dy) < 4) return;
    if (!start.moved) { pushUndo(); start.moved = true; }
    const rect = overlay.getBoundingClientRect(), sx = start.cx - rect.left, sy = start.cy - rect.top;
    const [x0, y0] = view.convertToPdfPoint(sx, sy), [x1, y1] = view.convertToPdfPoint(sx + dx, sy + dy);
    edit.x = start.x + (x1 - x0);
    edit.y = start.y + (y1 - y0);
    place(el, edit);
  });
  el.addEventListener('pointerup', event => { if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId); });
  el.addEventListener('click', event => {
    if (tool !== 'select') return;
    if (start?.moved) { event.preventDefault(); start = null; updateSummary(); return; }
    start = null;
    select(edit.key);
  });
  el.addEventListener('keydown', event => nudge(event, edit, el));
  return el;
}

function objectBounds(edit) {
  if (edit.kind === 'draw') {
    const xs = edit.points.map(p => p[0]), ys = edit.points.map(p => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    return { x: minX - 4, y: minY - 4, width: Math.max(10, maxX - minX + 8), height: Math.max(10, maxY - minY + 8) };
  }
  if (edit.kind === 'shape' && (edit.shape === 'line' || edit.shape === 'arrow')) {
    const minX = Math.min(edit.x, edit.x2), maxX = Math.max(edit.x, edit.x2);
    const minY = Math.min(edit.y, edit.y2), maxY = Math.max(edit.y, edit.y2);
    return { x: minX - 4, y: minY - 4, width: Math.max(12, maxX - minX + 8), height: Math.max(12, maxY - minY + 8) };
  }
  return edit;
}

function positionObjectBox(el, edit) {
  const box = pdfBoxToViewport(objectBounds(edit));
  el.style.left = `${box.left}px`;
  el.style.top = `${box.top}px`;
  el.style.width = `${box.width}px`;
  el.style.height = `${box.height}px`;
  const img = el.querySelector('img');
  if (img) img.style.opacity = String(edit.opacity ?? 1);
}

function objectBox(edit) {
  const el = document.createElement('div');
  el.className = 'pe-obj';
  el.tabIndex = 0;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', `${edit.kind} object`);
  el.dataset.key = edit.key;
  if ((edit.kind === 'image' || edit.kind === 'signature') && edit.dataUrl) {
    const img = document.createElement('img');
    img.src = edit.dataUrl;
    img.alt = edit.kind === 'signature' ? 'Signature' : 'Inserted image';
    el.append(img);
  }
  const resize = document.createElement('button');
  resize.type = 'button';
  resize.className = 'pe-resize-handle';
  resize.setAttribute('aria-label', 'Resize object');
  el.append(resize);
  positionObjectBox(el, edit);

  let drag = null;
  el.addEventListener('pointerdown', event => {
    if (event.button !== 0 || tool !== 'select') return;
    if (event.target === resize) return;
    event.stopPropagation();
    select(edit.key);
    drag = {
      mode: 'move',
      cx: event.clientX, cy: event.clientY,
      x: edit.x, y: edit.y, x2: edit.x2, y2: edit.y2,
      points: edit.points ? edit.points.map(p => [...p]) : null,
      moved: false,
    };
    el.setPointerCapture(event.pointerId);
  });

  resize.addEventListener('pointerdown', event => {
    if (event.button !== 0 || tool !== 'select') return;
    event.stopPropagation();
    const box = pdfBoxToViewport(objectBounds(edit));
    drag = {
      mode: 'resize',
      cx: event.clientX, cy: event.clientY,
      left: box.left, top: box.top, width: box.width, height: box.height,
      origX: edit.x, origY: edit.y, origW: edit.width, origH: edit.height,
      origX2: edit.x2, origY2: edit.y2,
      aspect: (edit.kind === 'image' || edit.kind === 'signature') ? (edit.width / Math.max(1, edit.height)) : null,
      moved: false,
    };
    el.setPointerCapture(event.pointerId);
  });

  el.addEventListener('pointermove', event => {
    if (!drag) return;
    const dx = event.clientX - drag.cx, dy = event.clientY - drag.cy;
    if (!drag.moved && Math.hypot(dx, dy) < 3) return;
    if (!drag.moved) { pushUndo(); drag.moved = true; }
    if (drag.mode === 'move') {
      const rect = overlay.getBoundingClientRect(), sx = drag.cx - rect.left, sy = drag.cy - rect.top;
      const [x0, y0] = view.convertToPdfPoint(sx, sy), [x1, y1] = view.convertToPdfPoint(sx + dx, sy + dy);
      const pdx = x1 - x0, pdy = y1 - y0;
      if (drag.points) {
        edit.points = drag.points.map(([px, py]) => [px + pdx, py + pdy]);
      } else {
        edit.x = drag.x + pdx;
        edit.y = drag.y + pdy;
        if (edit.x2 !== undefined) edit.x2 = drag.x2 + pdx;
        if (edit.y2 !== undefined) edit.y2 = drag.y2 + pdy;
      }
    } else if (drag.mode === 'resize') {
      let nw = Math.max(14, drag.width + dx);
      let nh = Math.max(14, drag.height + dy);
      if (drag.aspect && !event.shiftKey) nh = nw / drag.aspect;
      if (edit.kind === 'shape' && (edit.shape === 'line' || edit.shape === 'arrow')) {
        const [px, py] = view.convertToPdfPoint(drag.left + nw, drag.top + nh);
        edit.x2 = px; edit.y2 = py;
      } else if (edit.kind !== 'draw') {
        const next = viewportRectToPdf(drag.left, drag.top, nw, nh);
        edit.x = next.x; edit.y = next.y; edit.width = next.width; edit.height = next.height;
      }
    }
    positionObjectBox(el, edit);
    renderVectorLayer();
  });

  const end = event => {
    if (el.hasPointerCapture?.(event.pointerId)) el.releasePointerCapture(event.pointerId);
    if (drag?.moved) updateSummary();
    drag = null;
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('click', event => { event.stopPropagation(); if (tool === 'select') select(edit.key); });
  el.addEventListener('keydown', event => {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      deleteEdit(edit.key);
    } else {
      nudge(event, edit, el);
    }
  });
  return el;
}

function nudge(event, edit, el) {
  if (edit.kind === 'replace' || !event.altKey || !event.key.startsWith('Arrow')) return;
  event.preventDefault();
  pushUndo();
  const step = event.shiftKey ? 10 : 1;
  const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
  const dy = event.key === 'ArrowUp' ? step : event.key === 'ArrowDown' ? -step : 0;
  if (edit.points) edit.points = edit.points.map(([px, py]) => [px + dx, py + dy]);
  else {
    edit.x += dx; edit.y += dy;
    if (edit.x2 !== undefined) edit.x2 += dx;
    if (edit.y2 !== undefined) edit.y2 += dy;
  }
  if (edit.kind === 'add') { place(el, edit); if (editorInput) place(editorInput, edit); }
  else { positionObjectBox(el, edit); renderVectorLayer(); }
  updateSummary();
}

// ---- Selection & contextual inspector -------------------------------------------------------

function sampleFor(seg) {
  if (!pixels) {
    const context = canvas.getContext('2d');
    pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  }
  const [a, b, c, d, e, f] = view.transform;
  const points = coverQuad(seg).map(([x, y]) => [(a * x + c * y + e) * ratio, (b * x + d * y + f) * ratio]);
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  return sampleColors(pixels, { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) });
}

function ensureEdit(seg) {
  const entry = currentPageEntry();
  const key = `${entry.uid}:${seg.id}`;
  let edit = edits.get(key);
  if (!edit) {
    const { bg, fg } = sampleFor(seg);
    edit = {
      key, kind: 'replace', pageUid: entry.uid, page: pageNo - 1,
      x: seg.x, y: seg.y, angle: seg.angle, width: seg.width, fontSize: seg.fontSize,
      original: seg.str, text: seg.str, removed: false, touched: false,
      family: seg.family, bold: seg.bold, italic: seg.italic,
      size: Math.round(seg.fontSize * 10) / 10, color: fg, bg,
    };
    edits.set(key, edit);
  }
  return edit;
}

function select(key, seg) {
  if (editorInput) { editorInput.remove(); editorInput = null; }
  overlay.querySelectorAll('.is-selected').forEach(el => el.classList.remove('is-selected'));
  if (!key) { selected = null; showProps(null); return; }

  const entry = currentPageEntry();
  const edit = edits.get(key) || ensureEdit(seg || allSegmentsFor(entry.sourceIndex).find(item => `${entry.uid}:${item.id}` === key));
  if (!edit) { selected = null; showProps(null); return; }
  selected = edit;
  const node = overlay.querySelector(`[data-key="${CSS.escape(key)}"]`);
  node?.classList.add('is-selected');

  if (edit.kind === 'replace' || edit.kind === 'add') {
    const el = document.createElement('input');
    el.type = 'text';
    el.className = 'pe-input';
    el.value = edit.text.replace(/\n/g, ' ');
    el.autocomplete = 'off';
    el.setAttribute('aria-label', 'Text for the selected line');
    place(el, edit);
    paint(el, edit, true);
    let recorded = false;
    el.addEventListener('input', () => {
      if (!recorded) { pushUndo(); recorded = true; }
      edit.text = el.value;
      edit.removed = false;
      changed(edit, el, { fromInput: true });
    });
    el.addEventListener('keydown', event => {
      nudge(event, edit, node || el);
      if (event.key === 'Escape' || event.key === 'Enter') {
        event.preventDefault();
        const key2 = edit.key;
        select(null);
        overlay.querySelector(`[data-key="${CSS.escape(key2)}"]`)?.focus();
      }
    });
    overlay.append(el);
    editorInput = el;
    el.focus();
    el.select();
  }
  showProps(edit);
}

function renderSwatches(activeHex) {
  objControls.swatches.replaceChildren();
  for (const hex of SWATCHES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `pe-swatch${hex.toLowerCase() === activeHex.toLowerCase() ? ' is-active' : ''}`;
    b.style.background = hex;
    b.setAttribute('aria-label', `Colour ${hex}`);
    b.addEventListener('click', () => applyObjectColor(hex));
    objControls.swatches.append(b);
  }
}

function renderSavedSignatureList() {
  objControls.signList.replaceChildren();
  for (const sig of savedSignatures) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pe-sign-chip';
    const img = document.createElement('img');
    img.src = sig.dataUrl;
    img.alt = sig.label;
    const span = document.createElement('span');
    span.textContent = 'Place →';
    btn.append(img, span);
    btn.addEventListener('click', () => {
      pendingSignature = sig;
      setTool('sign');
    });
    objControls.signList.append(btn);
  }
}

function showProps(edit) {
  const isText = edit && (edit.kind === 'replace' || edit.kind === 'add');
  const isObj = edit && !isText;
  const activeModeObj = !edit && ['highlight', 'draw', 'shape', 'whiteout', 'stamp', 'sign'].includes(tool);

  $('#pe-fields').hidden = !isText;
  objControls.wrap.hidden = !(isObj || activeModeObj);
  $('#pe-hint').hidden = Boolean(isText || isObj || activeModeObj);

  if (isText) {
    fields.text.value = edit.text;
    fields.font.value = edit.family;
    fields.size.value = String(edit.size);
    fields.bold.checked = edit.bold;
    fields.italic.checked = edit.italic;
    fields.color.value = toHex(edit.color);
    fields.bg.value = toHex(edit.bg || [255, 255, 255]);
    $('#pe-bg-label').hidden = edit.kind === 'add';
    $('#pe-revert').hidden = edit.kind === 'add';
    $('#pe-remove').textContent = edit.kind === 'add' ? 'Delete this text' : 'Remove text';
    fontNote(edit);
    return;
  }

  if (isObj || activeModeObj) {
    const kind = edit ? edit.kind : tool;
    const names = { highlight: 'Highlight', draw: 'Freehand ink', shape: 'Shape', whiteout: 'Whiteout cover', stamp: 'Stamp', sign: 'Signature', image: 'Image' };
    objControls.kindLabel.textContent = edit ? `Selected · ${names[kind] || kind}` : `Tool · ${names[kind] || kind}`;
    objControls.shapeWrap.hidden = kind !== 'shape';
    objControls.stampWrap.hidden = kind !== 'stamp';
    objControls.signSaved.hidden = kind !== 'sign';
    objControls.colorWrap.hidden = kind === 'image' || kind === 'signature';
    objControls.fillWrap.hidden = kind !== 'shape' || (edit ? edit.shape : toolDefaults.shape.shape) === 'line' || (edit ? edit.shape : toolDefaults.shape.shape) === 'arrow';
    objControls.strokeWrap.hidden = kind !== 'draw' && kind !== 'shape';
    objControls.opacityWrap.hidden = kind === 'whiteout' || kind === 'stamp' || kind === 'sign';
    objControls.actions.hidden = !edit;

    if (kind === 'sign') renderSavedSignatureList();
    if (kind === 'shape') objControls.shape.value = edit ? edit.shape : toolDefaults.shape.shape;
    if (kind === 'stamp') objControls.stamp.value = edit ? (edit.stamp === 'text' ? edit.text : edit.stamp) : (toolDefaults.stamp.stamp === 'text' ? toolDefaults.stamp.text : toolDefaults.stamp.stamp);

    const targetColor = edit
      ? toHex(edit.stroke || edit.color || [31, 63, 184])
      : toHex(toolDefaults[kind]?.stroke || toolDefaults[kind]?.color || [31, 63, 184]);
    objControls.color.value = targetColor;
    renderSwatches(targetColor);

    if (!objControls.fillWrap.hidden) {
      const fillArr = edit ? edit.fill : toolDefaults.shape.fill;
      objControls.hasFill.checked = Boolean(fillArr);
      objControls.fill.value = toHex(fillArr || [230, 237, 252]);
    }
    if (!objControls.strokeWrap.hidden) {
      objControls.stroke.value = String(edit ? (edit.strokeWidth || 2.5) : (toolDefaults[kind]?.strokeWidth || 2.5));
    }
    if (!objControls.opacityWrap.hidden) {
      objControls.opacity.value = String(edit ? (edit.opacity ?? 1) : (toolDefaults[kind]?.opacity ?? 1));
    }
  }
}

function fontNote(edit) {
  const note = $('#pe-font-note'), uni = needsUnicode(edit.text);
  note.hidden = !(uni || edit.family === 'unicode');
  note.textContent = uni ? 'These characters need Noto Sans, so this line is saved in that font in regular weight.' : 'Noto Sans is saved in regular weight.';
}

function changed(edit, source, { fromInput = false } = {}) {
  edit.touched = true;
  const button = overlay.querySelector(`[data-key="${CSS.escape(edit.key)}"]`);
  if (button) {
    if (isActive(edit)) decorate(button, edit);
    else button.classList.remove('is-edited', 'is-removed');
    button.classList.add('is-selected');
  }
  if (editorInput) {
    paint(editorInput, edit, true);
    place(editorInput, edit);
    if (!fromInput && editorInput.value !== edit.text) editorInput.value = edit.text.replace(/\n/g, ' ');
  }
  if (fromInput) fields.text.value = edit.text;
  else if (source !== fields.text) fields.text.value = edit.text;
  fontNote(edit);
  updateSummary();
}

function applyObjectColor(hex) {
  const rgb = fromHex(hex);
  objControls.color.value = hex;
  renderSwatches(hex);
  if (selected && selected.kind !== 'replace' && selected.kind !== 'add') {
    pushUndo();
    if (selected.kind === 'shape') selected.stroke = rgb;
    else selected.color = rgb;
    renderVectorLayer();
    updateSummary();
  } else if (toolDefaults[tool]) {
    if (tool === 'shape') toolDefaults.shape.stroke = rgb;
    else toolDefaults[tool].color = rgb;
  }
}

fields.text.addEventListener('input', () => {
  if (!selected) return;
  pushUndo();
  selected.text = fields.text.value;
  selected.removed = false;
  changed(selected, fields.text);
  if (editorInput) editorInput.value = selected.text.replace(/\n/g, ' ');
});
fields.font.addEventListener('change', () => { if (!selected) return; pushUndo(); selected.family = fields.font.value; changed(selected, fields.font); });
fields.size.addEventListener('input', () => {
  const value = Number(fields.size.value);
  if (!selected || !(value >= 4 && value <= 200)) return;
  pushUndo();
  selected.size = value;
  changed(selected, fields.size);
});
fields.bold.addEventListener('change', () => { if (!selected) return; pushUndo(); selected.bold = fields.bold.checked; changed(selected, fields.bold); });
fields.italic.addEventListener('change', () => { if (!selected) return; pushUndo(); selected.italic = fields.italic.checked; changed(selected, fields.italic); });
fields.color.addEventListener('input', () => { if (!selected) return; pushUndo(); selected.color = fromHex(fields.color.value); changed(selected, fields.color); });
fields.bg.addEventListener('input', () => { if (!selected) return; pushUndo(); selected.bg = fromHex(fields.bg.value, [255, 255, 255]); changed(selected, fields.bg); });

objControls.color.addEventListener('input', () => applyObjectColor(objControls.color.value));
objControls.shape.addEventListener('change', () => {
  const val = objControls.shape.value;
  if (selected && selected.kind === 'shape') {
    pushUndo();
    selected.shape = val;
    renderVectorLayer();
    showProps(selected);
    updateSummary();
  } else {
    toolDefaults.shape.shape = val;
    showProps(null);
  }
});
objControls.stamp.addEventListener('change', () => {
  const val = objControls.stamp.value;
  const applyStampSpec = target => {
    if (val === 'check' || val === 'cross' || val === 'dot') {
      target.stamp = val;
      delete target.text;
    } else if (val === 'date') {
      target.stamp = 'text';
      target.text = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
    } else {
      target.stamp = 'text';
      target.text = val;
    }
  };
  if (selected && selected.kind === 'stamp') {
    pushUndo();
    applyStampSpec(selected);
    if (selected.stamp === 'text') {
      selected.width = Math.max(82, selected.text.length * 10 + 18);
      selected.height = 28;
    } else {
      selected.width = 22; selected.height = 22;
    }
    const box = overlay.querySelector(`[data-key="${CSS.escape(selected.key)}"]`);
    if (box) positionObjectBox(box, selected);
    renderVectorLayer();
    updateSummary();
  } else {
    applyStampSpec(toolDefaults.stamp);
  }
});
objControls.hasFill.addEventListener('change', () => {
  const fillVal = objControls.hasFill.checked ? fromHex(objControls.fill.value, [230, 237, 252]) : null;
  if (selected && selected.kind === 'shape') {
    pushUndo();
    selected.fill = fillVal;
    renderVectorLayer();
    updateSummary();
  } else {
    toolDefaults.shape.fill = fillVal;
  }
});
objControls.fill.addEventListener('input', () => {
  const fillVal = fromHex(objControls.fill.value, [230, 237, 252]);
  if (selected && selected.kind === 'shape') {
    pushUndo();
    objControls.hasFill.checked = true;
    selected.fill = fillVal;
    renderVectorLayer();
    updateSummary();
  } else {
    objControls.hasFill.checked = true;
    toolDefaults.shape.fill = fillVal;
  }
});
objControls.stroke.addEventListener('input', () => {
  const sw = Number(objControls.stroke.value) || 2.5;
  if (selected && (selected.kind === 'draw' || selected.kind === 'shape')) {
    pushUndo();
    selected.strokeWidth = sw;
    renderVectorLayer();
    updateSummary();
  } else if (toolDefaults[tool]) {
    toolDefaults[tool].strokeWidth = sw;
  }
});
objControls.opacity.addEventListener('input', () => {
  const op = Number(objControls.opacity.value) || 1;
  if (selected && selected.kind !== 'replace' && selected.kind !== 'add') {
    pushUndo();
    selected.opacity = op;
    const box = overlay.querySelector(`[data-key="${CSS.escape(selected.key)}"]`);
    if (box) positionObjectBox(box, selected);
    renderVectorLayer();
    updateSummary();
  } else if (toolDefaults[tool]) {
    toolDefaults[tool].opacity = op;
  }
});

function deleteEdit(key) {
  const target = edits.get(key);
  if (!target) return;
  pushUndo();
  edits.delete(key);
  select(null);
  buildOverlay(allSegmentsFor(currentPageEntry().sourceIndex));
  renderVectorLayer();
  updateSummary();
  report('Removed object.');
}

$('#pe-obj-del').addEventListener('click', () => { if (selected) deleteEdit(selected.key); });
$('#pe-obj-dup').addEventListener('click', () => {
  if (!selected || selected.kind === 'replace' || selected.kind === 'add') return;
  pushUndo();
  const entry = currentPageEntry();
  const key = `${entry.uid}:${++addCount}`;
  const copy = {
    ...selected,
    key,
    x: selected.x + 16,
    y: selected.y - 16,
    x2: selected.x2 !== undefined ? selected.x2 + 16 : undefined,
    y2: selected.y2 !== undefined ? selected.y2 - 16 : undefined,
    points: selected.points ? selected.points.map(([px, py]) => [px + 16, py - 16]) : undefined,
  };
  edits.set(key, copy);
  overlay.append(objectBox(copy));
  renderVectorLayer();
  select(key);
  updateSummary();
});
$('#pe-obj-front').addEventListener('click', () => {
  if (!selected) return;
  pushUndo();
  const val = edits.get(selected.key);
  edits.delete(selected.key);
  edits.set(selected.key, val);
  buildOverlay(allSegmentsFor(currentPageEntry().sourceIndex));
  renderVectorLayer();
  select(selected.key);
});
$('#pe-obj-back').addEventListener('click', () => {
  if (!selected) return;
  pushUndo();
  const entries = [...edits.entries()].filter(([k]) => k !== selected.key);
  edits = new Map([[selected.key, selected], ...entries]);
  buildOverlay(allSegmentsFor(currentPageEntry().sourceIndex));
  renderVectorLayer();
  select(selected.key);
});

$('#pe-revert').addEventListener('click', () => {
  if (!selected || selected.kind !== 'replace') return;
  pushUndo();
  edits.delete(selected.key);
  const key = selected.key;
  selected = null;
  select(null);
  buildOverlay(allSegmentsFor(currentPageEntry().sourceIndex));
  updateSummary();
  report('Line restored to the original.');
  overlay.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
});

$('#pe-remove').addEventListener('click', () => {
  if (!selected) return;
  pushUndo();
  if (selected.kind === 'add') {
    edits.delete(selected.key);
    select(null);
    buildOverlay(allSegmentsFor(currentPageEntry().sourceIndex));
    updateSummary();
    report('Added text deleted.');
    return;
  }
  selected.removed = true;
  selected.text = '';
  selected.touched = true;
  const key = selected.key;
  select(null);
  buildOverlay(allSegmentsFor(currentPageEntry().sourceIndex));
  updateSummary();
  report('Line will be removed from the page.');
  overlay.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus();
});

// ---- Canvas click / drag tools (Add text, Highlight, Draw, Shape, Whiteout, Sign, Image, Stamp) ----

const signatureDialog = createSignatureDialog({
  onSave(asset) {
    const id = `sig${savedSignatures.length + 1}`;
    const sig = { id, ...asset };
    savedSignatures.push(sig);
    pendingSignature = sig;
    setTool('sign');
    report('Click on the page where you want to place your signature.');
  },
});

$('#pe-sign-new').addEventListener('click', () => signatureDialog.open('draw'));

for (const [id, sel] of Object.entries(TOOL_BUTTONS)) {
  $(sel)?.addEventListener('click', () => {
    if (!pdf) return;
    if (id === 'sign') {
      if (!savedSignatures.length) { signatureDialog.open('draw'); return; }
      pendingSignature ||= savedSignatures[savedSignatures.length - 1];
      setTool(tool === 'sign' ? 'select' : 'sign');
      return;
    }
    setTool(tool === id && id !== 'select' ? 'select' : id);
  });
}

$('#pe-tool-image').addEventListener('click', () => { if (pdf && !busy) imgInput.click(); });
imgInput.addEventListener('change', async () => {
  const f = imgInput.files?.[0];
  imgInput.value = '';
  if (!f || !pdf) return;
  try {
    pendingImage = await fileToPdfImage(f);
    setTool('image');
  } catch (err) {
    report(err.message || 'Could not load image.', true);
  }
});

function placeBoxAtCenter(kind, extra, widthPdf, heightPdf, clickEvent) {
  const entry = currentPageEntry();
  const rect = overlay.getBoundingClientRect();
  const [cx, cy] = view.convertToPdfPoint(clickEvent.clientX - rect.left, clickEvent.clientY - rect.top);
  const key = `${entry.uid}:${++addCount}`;
  const edit = {
    key, kind, pageUid: entry.uid, page: pageNo - 1,
    x: cx - widthPdf / 2, y: cy - heightPdf / 2,
    width: widthPdf, height: heightPdf,
    ...extra,
  };
  pushUndo();
  edits.set(key, edit);
  overlay.append(objectBox(edit));
  renderVectorLayer();
  setTool('select', { silent: true });
  select(key);
  updateSummary();
  return edit;
}

overlay.addEventListener('click', event => {
  if (!pdf || !view || event.target !== overlay) return;
  const entry = currentPageEntry();
  if (tool === 'select') {
    select(null);
    return;
  }
  if (tool === 'add') {
    const rect = overlay.getBoundingClientRect(), size = 14;
    const [x, y] = view.convertToPdfPoint(event.clientX - rect.left, event.clientY - rect.top);
    const edit = {
      key: `${entry.uid}:${++addCount}`, kind: 'add', pageUid: entry.uid, page: pageNo - 1,
      x, y: y - size * 0.3, angle: 0, original: '', text: 'New text',
      removed: false, touched: true, family: 'sans', bold: false, italic: false, size, color: [0, 0, 0],
    };
    pushUndo();
    edits.set(edit.key, edit);
    setTool('select', { silent: true });
    overlay.append(addButton(edit));
    select(edit.key);
    updateSummary();
    report('Type your text. Drag to move, or press Alt + arrow keys.');
    return;
  }
  if (tool === 'sign' && pendingSignature) {
    const maxW = 160;
    const scale = Math.min(1, maxW / pendingSignature.width);
    const w = Math.max(40, pendingSignature.width * scale);
    const h = Math.max(18, pendingSignature.height * scale);
    placeBoxAtCenter('signature', {
      bytes: pendingSignature.bytes, mime: pendingSignature.mime, dataUrl: pendingSignature.dataUrl, opacity: 1,
    }, w, h, event);
    report('Signature placed. Drag to move or pull the corner handle to resize.');
    return;
  }
  if (tool === 'image' && pendingImage) {
    const maxW = 190;
    const scale = Math.min(1, maxW / pendingImage.width);
    const w = Math.max(36, pendingImage.width * scale);
    const h = Math.max(24, pendingImage.height * scale);
    placeBoxAtCenter('image', {
      bytes: pendingImage.bytes, mime: pendingImage.mime, dataUrl: pendingImage.dataUrl, opacity: 1,
    }, w, h, event);
    pendingImage = null;
    report('Image placed. Drag to move or pull the corner handle to resize.');
    return;
  }
  if (tool === 'stamp') {
    const spec = toolDefaults.stamp;
    const isText = spec.stamp === 'text';
    const text = isText ? (spec.text || 'APPROVED') : undefined;
    const w = isText ? Math.max(82, text.length * 10 + 18) : 22;
    const h = isText ? 28 : 22;
    placeBoxAtCenter('stamp', { stamp: spec.stamp, text, color: [...spec.color] }, w, h, event);
    report('Stamp placed.');
  }
});

overlay.addEventListener('dblclick', event => {
  if (!pdf || !view || tool !== 'select' || event.target !== overlay) return;
  const entry = currentPageEntry();
  const rect = overlay.getBoundingClientRect(), size = 14;
  const [x, y] = view.convertToPdfPoint(event.clientX - rect.left, event.clientY - rect.top);
  const edit = {
    key: `${entry.uid}:${++addCount}`, kind: 'add', pageUid: entry.uid, page: pageNo - 1,
    x, y: y - size * 0.3, angle: 0, original: '', text: 'New text',
    removed: false, touched: true, family: 'sans', bold: false, italic: false, size, color: [0, 0, 0],
  };
  pushUndo();
  edits.set(edit.key, edit);
  overlay.append(addButton(edit));
  select(edit.key);
  updateSummary();
  report('Type your text. Drag to move, or press Alt + arrow keys.');
});

// Drag-to-create for Highlight, Draw, Shapes, Whiteout
let activeDrag = null;
overlay.addEventListener('pointerdown', event => {
  if (event.button !== 0 || !pdf || !view) return;
  if (!['highlight', 'draw', 'shape', 'whiteout'].includes(tool)) return;
  if (event.target !== overlay) return;
  event.preventDefault();
  const rect = overlay.getBoundingClientRect();
  const vx = event.clientX - rect.left, vy = event.clientY - rect.top;
  const [px, py] = view.convertToPdfPoint(vx, vy);
  overlay.setPointerCapture(event.pointerId);
  activeDrag = { tool, vx0: vx, vy0: vy, px0: px, py0: py, points: [[px, py]], draft: null };
});

overlay.addEventListener('pointermove', event => {
  if (!activeDrag || !view) return;
  const rect = overlay.getBoundingClientRect();
  const vx = Math.max(0, Math.min(view.width, event.clientX - rect.left));
  const vy = Math.max(0, Math.min(view.height, event.clientY - rect.top));
  const [px, py] = view.convertToPdfPoint(vx, vy);
  const entry = currentPageEntry();

  if (activeDrag.tool === 'draw') {
    const last = activeDrag.points[activeDrag.points.length - 1];
    if (Math.hypot(px - last[0], py - last[1]) >= 1.5) activeDrag.points.push([px, py]);
    activeDrag.draft = {
      kind: 'draw', pageUid: entry.uid, points: activeDrag.points,
      color: [...toolDefaults.draw.color], strokeWidth: toolDefaults.draw.strokeWidth, opacity: toolDefaults.draw.opacity,
    };
  } else if (activeDrag.tool === 'shape' && (toolDefaults.shape.shape === 'line' || toolDefaults.shape.shape === 'arrow')) {
    activeDrag.draft = {
      kind: 'shape', shape: toolDefaults.shape.shape, pageUid: entry.uid,
      x: activeDrag.px0, y: activeDrag.py0, x2: px, y2: py,
      stroke: [...toolDefaults.shape.stroke], fill: null,
      strokeWidth: toolDefaults.shape.strokeWidth, opacity: toolDefaults.shape.opacity,
    };
  } else {
    const left = Math.min(activeDrag.vx0, vx), top = Math.min(activeDrag.vy0, vy);
    const width = Math.max(4, Math.abs(vx - activeDrag.vx0)), height = Math.max(4, Math.abs(vy - activeDrag.vy0));
    const pdfRect = viewportRectToPdf(left, top, width, height);
    if (activeDrag.tool === 'highlight') {
      activeDrag.draft = { kind: 'highlight', pageUid: entry.uid, ...pdfRect, color: [...toolDefaults.highlight.color], opacity: toolDefaults.highlight.opacity };
    } else if (activeDrag.tool === 'whiteout') {
      activeDrag.draft = { kind: 'whiteout', pageUid: entry.uid, ...pdfRect, color: [...toolDefaults.whiteout.color] };
    } else {
      activeDrag.draft = {
        kind: 'shape', shape: toolDefaults.shape.shape, pageUid: entry.uid, ...pdfRect,
        stroke: [...toolDefaults.shape.stroke], fill: toolDefaults.shape.fill ? [...toolDefaults.shape.fill] : null,
        strokeWidth: toolDefaults.shape.strokeWidth, opacity: toolDefaults.shape.opacity,
      };
    }
  }
  renderVectorLayer(activeDrag.draft);
});

function finishDrag(event) {
  if (!activeDrag) return;
  if (overlay.hasPointerCapture?.(event.pointerId)) overlay.releasePointerCapture(event.pointerId);
  const draft = activeDrag.draft;
  activeDrag = null;
  if (!draft) { renderVectorLayer(); return; }
  const entry = currentPageEntry();
  const key = `${entry.uid}:${++addCount}`;
  const edit = { key, page: pageNo - 1, ...draft };
  pushUndo();
  edits.set(key, edit);
  overlay.append(objectBox(edit));
  renderVectorLayer();
  updateSummary();
}
overlay.addEventListener('pointerup', finishDrag);
overlay.addEventListener('pointercancel', finishDrag);

// ---- Keyboard shortcuts --------------------------------------------------------------------

document.addEventListener('keydown', event => {
  if (!pdf || busy) return;
  const tag = event.target?.tagName;
  const editingText = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target?.isContentEditable;
  if ((event.ctrlKey || event.metaKey) && !event.altKey) {
    const k = event.key.toLowerCase();
    if (k === 'f') { event.preventDefault(); toggleFindBar(true); return; }
    if (k === 'z' && !editingText) { event.preventDefault(); if (event.shiftKey) void redo(); else void undo(); return; }
    if (k === 'y' && !editingText) { event.preventDefault(); void redo(); return; }
  }
  if (event.key === 'Escape') {
    if (!findBar.hidden) { toggleFindBar(false); return; }
    if (tool !== 'select') { setTool('select'); return; }
    if (selected && !editingText) { select(null); return; }
  }
  if (editingText || event.ctrlKey || event.metaKey || event.altKey) return;
  const map = { v: 'select', t: 'add', h: 'highlight', d: 'draw', s: 'shape', w: 'whiteout' };
  const mapped = map[event.key.toLowerCase()];
  if (mapped) { event.preventDefault(); setTool(mapped); }
});

// ---- Navigation & zoom ---------------------------------------------------------------------

async function go(number) {
  if (!pdf || busy) return;
  const target = Math.min(Math.max(1, Math.round(number) || 1), pages.length);
  if (target === pageNo) { $('#pe-page').value = String(pageNo); return; }
  pageNo = target;
  setBusy(true);
  try { await showPage(); } finally { setBusy(false); }
  stage.scrollTop = 0;
}
$('#pe-prev').addEventListener('click', () => go(pageNo - 1));
$('#pe-next').addEventListener('click', () => go(pageNo + 1));
$('#pe-page').addEventListener('change', event => go(Number(event.target.value)));

async function setZoom(value) {
  if (!pdf || busy) return;
  zoom = Math.min(3, Math.max(0.5, value));
  setBusy(true);
  try { await showPage(true); } finally { setBusy(false); }
}
$('#pe-zoom-in').addEventListener('click', () => setZoom(zoom + 0.25));
$('#pe-zoom-out').addEventListener('click', () => setZoom(zoom - 0.25));
$('#pe-zoom').addEventListener('click', () => setZoom(1));
stage.addEventListener('wheel', event => {
  if (!event.ctrlKey || !pdf || busy) return;
  event.preventDefault();
  void setZoom(zoom + (event.deltaY < 0 ? 0.15 : -0.15));
}, { passive: false });

$('#pe-thumbs-toggle').addEventListener('click', () => {
  const open = thumbsPanel.hidden;
  thumbsPanel.hidden = !open;
  $('#pe-thumbs-toggle').setAttribute('aria-expanded', String(open));
});

$('#pe-page-rotate').addEventListener('click', () => void rotateCurrentPage());
$('#pe-page-add').addEventListener('click', () => void insertBlankPage());
$('#pe-page-dup').addEventListener('click', () => void duplicateCurrentPage());
$('#pe-page-up').addEventListener('click', () => void moveCurrentPage(-1));
$('#pe-page-down').addEventListener('click', () => void moveCurrentPage(1));
$('#pe-page-del').addEventListener('click', () => void deleteCurrentPage());

$('#pe-undo').addEventListener('click', () => void undo());
$('#pe-redo').addEventListener('click', () => void redo());

// ---- Find & Replace across pages -----------------------------------------------------------

function toggleFindBar(open) {
  const next = open === undefined ? findBar.hidden : open;
  findBar.hidden = !next;
  $('#pe-tool-find').setAttribute('aria-expanded', String(next));
  if (next) {
    void ensureAllSegmentsLoaded().then(() => { updateFindMatches(); findInput.focus(); findInput.select(); });
  } else {
    findMatches = []; findCursor = -1; findCount.textContent = '';
    refreshFindHighlights();
  }
}

async function ensureAllSegmentsLoaded() {
  if (!pdf) return;
  for (const op of pages) {
    if (op.sourceIndex !== null && !segmentsBySource.has(op.sourceIndex)) {
      const p = await pdf.getPage(op.sourceIndex + 1);
      await segmentsFor(p, op.sourceIndex);
      p.cleanup();
    }
  }
}

function collectFindMatches() {
  const query = findInput.value;
  if (!query || !pdf) return [];
  const caseSensitive = findCase.checked;
  const matches = [];
  for (let i = 0; i < pages.length; i++) {
    const op = pages[i];
    for (const seg of allSegmentsFor(op.sourceIndex)) {
      const key = `${op.uid}:${seg.id}`;
      const edit = edits.get(key);
      const text = edit ? (edit.removed ? '' : edit.text) : seg.str;
      if (replaceTextMatches(text, query, '', { caseSensitive }).count > 0) {
        matches.push({ pageIdx: i, pageUid: op.uid, key, seg, text });
      }
    }
    for (const edit of edits.values()) {
      if (edit.pageUid === op.uid && edit.kind === 'add' && isActive(edit)) {
        if (replaceTextMatches(edit.text, query, '', { caseSensitive }).count > 0) {
          matches.push({ pageIdx: i, pageUid: op.uid, key: edit.key, seg: null, text: edit.text });
        }
      }
    }
  }
  return matches;
}

function refreshFindHighlights() {
  const matchKeys = new Set(findMatches.filter(m => m.pageIdx === pageNo - 1).map(m => m.key));
  overlay.querySelectorAll('.pe-seg').forEach(el => el.classList.toggle('is-find-match', matchKeys.has(el.dataset.key)));
}

function updateFindMatches() {
  findMatches = collectFindMatches();
  if (!findInput.value) { findCount.textContent = ''; findCursor = -1; }
  else if (!findMatches.length) { findCount.textContent = '0 matches'; findCursor = -1; }
  else {
    if (findCursor < 0 || findCursor >= findMatches.length) findCursor = 0;
    findCount.textContent = `${findCursor + 1} of ${findMatches.length}`;
  }
  refreshFindHighlights();
}

async function jumpToMatch(index) {
  if (!findMatches.length) return;
  findCursor = (index + findMatches.length) % findMatches.length;
  const m = findMatches[findCursor];
  findCount.textContent = `${findCursor + 1} of ${findMatches.length}`;
  if (m.pageIdx + 1 !== pageNo) await go(m.pageIdx + 1);
  setTool('select', { silent: true });
  select(m.key, m.seg);
  refreshFindHighlights();
}

async function sampleColorsForPage(pageIdx, segs) {
  if (pageIdx === pageNo - 1) return new Map(segs.map(s => [s.id, sampleFor(s)]));
  const op = pages[pageIdx];
  const map = new Map();
  if (!op || op.sourceIndex === null) return map;
  const p = await pdf.getPage(op.sourceIndex + 1);
  const totalRot = ((p.rotate || 0) + (op.rotateDelta || 0)) % 360;
  const vp = p.getViewport({ scale: 1, rotation: totalRot });
  const off = document.createElement('canvas');
  off.width = Math.ceil(vp.width);
  off.height = Math.ceil(vp.height);
  const ctx = off.getContext('2d');
  await p.render({ canvasContext: ctx, viewport: vp }).promise;
  const img = ctx.getImageData(0, 0, off.width, off.height);
  const [a, b, c, d, e, f] = vp.transform;
  for (const seg of segs) {
    const pts = coverQuad(seg).map(([x, y]) => [a * x + c * y + e, b * x + d * y + f]);
    const xs = pts.map(pt => pt[0]), ys = pts.map(pt => pt[1]);
    map.set(seg.id, sampleColors(img, { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }));
  }
  off.width = 1; off.height = 1;
  p.cleanup();
  return map;
}

async function replaceCurrentMatch() {
  const query = findInput.value;
  if (!query || !pdf) return;
  await ensureAllSegmentsLoaded();
  if (!findMatches.length) updateFindMatches();
  if (!findMatches.length) return;
  if (findCursor < 0 || findCursor >= findMatches.length) findCursor = 0;
  const m = findMatches[findCursor];
  const replacement = replaceInput.value;
  const { text: nextText, count } = replaceTextMatches(m.text, query, replacement, { caseSensitive: findCase.checked });
  if (!count) return;
  if (m.pageIdx + 1 !== pageNo) await go(m.pageIdx + 1);
  pushUndo();
  const edit = edits.get(m.key) || ensureEdit(m.seg);
  edit.text = nextText;
  edit.removed = false;
  edit.touched = true;
  select(null);
  buildOverlay(allSegmentsFor(currentPageEntry().sourceIndex));
  updateSummary();
  updateFindMatches();
  report(`Replaced ${count} match${count === 1 ? '' : 'es'}.`);
}

async function replaceAllMatches() {
  const query = findInput.value;
  if (!query || !pdf) return;
  await ensureAllSegmentsLoaded();
  const matches = collectFindMatches();
  if (!matches.length) { updateFindMatches(); return; }
  const replacement = replaceInput.value;
  const caseSensitive = findCase.checked;
  const byPage = new Map();
  for (const m of matches) {
    if (!byPage.has(m.pageIdx)) byPage.set(m.pageIdx, []);
    byPage.get(m.pageIdx).push(m);
  }
  const colorSamples = new Map();
  for (const [pIdx, list] of byPage) {
    const segs = list.filter(m => m.seg && !edits.has(m.key)).map(m => m.seg);
    if (segs.length) colorSamples.set(pIdx, await sampleColorsForPage(pIdx, segs));
  }
  pushUndo();
  let total = 0;
  for (const m of matches) {
    const { text: nextText, count } = replaceTextMatches(m.text, query, replacement, { caseSensitive });
    if (!count) continue;
    total += count;
    let edit = edits.get(m.key);
    if (!edit && m.seg) {
      const sampled = colorSamples.get(m.pageIdx)?.get(m.seg.id) || { bg: [255, 255, 255], fg: [0, 0, 0] };
      edit = {
        key: m.key, kind: 'replace', pageUid: m.pageUid, page: m.pageIdx,
        x: m.seg.x, y: m.seg.y, angle: m.seg.angle, width: m.seg.width, fontSize: m.seg.fontSize,
        original: m.seg.str, text: m.seg.str, removed: false, touched: false,
        family: m.seg.family, bold: m.seg.bold, italic: m.seg.italic,
        size: Math.round(m.seg.fontSize * 10) / 10, color: sampled.fg, bg: sampled.bg,
      };
      edits.set(m.key, edit);
    }
    if (edit) {
      edit.text = nextText;
      edit.removed = false;
      edit.touched = true;
    }
  }
  select(null);
  buildOverlay(allSegmentsFor(currentPageEntry().sourceIndex));
  updateSummary();
  updateFindMatches();
  report(`Replaced ${total} occurrence${total === 1 ? '' : 's'} across ${byPage.size} page${byPage.size === 1 ? '' : 's'}.`);
}

$('#pe-tool-find').addEventListener('click', () => { if (pdf && !busy) toggleFindBar(); });
$('#pe-find-close').addEventListener('click', () => toggleFindBar(false));
findInput.addEventListener('input', () => { void ensureAllSegmentsLoaded().then(updateFindMatches); });
findCase.addEventListener('change', updateFindMatches);
$('#pe-find-next').addEventListener('click', () => void jumpToMatch(findCursor + 1));
$('#pe-find-prev').addEventListener('click', () => void jumpToMatch(findCursor - 1));
$('#pe-replace-one').addEventListener('click', () => void replaceCurrentMatch());
$('#pe-replace-all').addEventListener('click', () => void replaceAllMatches());

// ---- Local OCR for scanned / image-only pages ----------------------------------------------

async function runPageOcr() {
  const entry = currentPageEntry();
  if (!pdf || !entry || entry.sourceIndex === null || busy || ocrJob) return;
  const lang = ocrLang.value || 'eng';
  const job = { controller: new AbortController(), engine: null };
  ocrJob = job;
  ocrRunBtn.disabled = true;
  ocrLang.disabled = true;
  ocrCancelBtn.hidden = false;
  setBusy(true);
  let off = null;
  try {
    report('Preparing page image for local text recognition…');
    const page = await pdf.getPage(entry.sourceIndex + 1);
    const totalRot = ((page.rotate || 0) + (entry.rotateDelta || 0)) % 360;
    const base = page.getViewport({ scale: 1, rotation: totalRot });
    const scale = Math.min(2.5, 1800 / Math.max(base.width, base.height));
    const vp = page.getViewport({ scale, rotation: totalRot });
    off = document.createElement('canvas');
    off.width = Math.ceil(vp.width);
    off.height = Math.ceil(vp.height);
    await page.render({ canvasContext: off.getContext('2d'), viewport: vp }).promise;
    page.cleanup();
    const blob = await new Promise(resolve => off.toBlob(resolve, 'image/png'));
    const imgW = off.width, imgH = off.height;
    off.width = 1; off.height = 1;
    if (!blob) throw new Error('Could not render page image for OCR.');
    job.controller.signal.throwIfAborted();

    const { createOCREngine } = await import('./ocr-engine.js');
    job.controller.signal.throwIfAborted();
    job.engine = createOCREngine(job.controller.signal, ({ status: s, progress = 0 }) => {
      if (ocrJob !== job) return;
      if (s === 'recognizing text') report(`Recognizing text locally… ${Math.round(progress * 100)}%`);
      else report('Loading local text recognition engine…');
    });
    await job.engine.initialize(lang, '3');
    job.controller.signal.throwIfAborted();
    const result = await job.engine.recognize(blob, { text: true, blocks: true });
    job.controller.signal.throwIfAborted();

    const detected = ocrBlocksToSegments(result?.blocks, imgW, imgH, view);
    const existing = segmentsBySource.get(entry.sourceIndex) || [];
    const filtered = detected.filter(seg => !existing.some(ex =>
      Math.hypot(ex.x - seg.x, ex.y - seg.y) < Math.max(12, seg.fontSize) && ex.str.toLowerCase() === seg.str.toLowerCase()
    ));
    ocrSegmentsBySource.set(entry.sourceIndex, filtered);
    buildOverlay(allSegmentsFor(entry.sourceIndex));
    refreshFindHighlights();
    if (filtered.length) {
      ocrBar.hidden = true;
      $('#pe-tool-ocr').setAttribute('aria-expanded', 'false');
      report(`Recognized ${filtered.length} editable line${filtered.length === 1 ? '' : 's'} on page ${pageNo}. Click any line to change its words.`);
    } else {
      report('No readable text lines found on this page. Double-click anywhere to type instead.');
    }
  } catch (err) {
    if (err?.name === 'AbortError') report('Text recognition cancelled.');
    else report(err?.message || 'Local text recognition could not finish.', true);
  } finally {
    if (off) { off.width = 1; off.height = 1; }
    job.engine?.close();
    if (ocrJob === job) {
      ocrJob = null;
      ocrCancelBtn.hidden = true;
      ocrRunBtn.disabled = false;
      ocrLang.disabled = false;
    }
    setBusy(false);
  }
}

$('#pe-tool-ocr').addEventListener('click', () => {
  if (!pdf || busy) return;
  const open = ocrBar.hidden;
  ocrBar.hidden = !open;
  $('#pe-tool-ocr').setAttribute('aria-expanded', String(open));
});
ocrRunBtn.addEventListener('click', () => void runPageOcr());
ocrCancelBtn.addEventListener('click', () => stopOcr());

let resizeTimer = 0, lastWidth = stage.getBoundingClientRect().width;
new ResizeObserver(() => {
  const width = stage.getBoundingClientRect().width;
  if (!pdf || Math.abs(width - lastWidth) < 24) return;
  lastWidth = width;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (!busy) showPage(true).catch(() => {}); }, 200);
}).observe(stage);

// ---- Export ---------------------------------------------------------------------------------

async function rasterize(index, list) {
  const op = pages[index];
  const raster = document.createElement('canvas');
  let base, vp, page = null;
  if (op.sourceIndex === null) {
    base = blankViewport(op.width, op.height, 1);
    const scale = Math.min(3, 3200 / Math.max(op.width, op.height));
    vp = blankViewport(op.width, op.height, scale);
    raster.width = Math.ceil(vp.width);
    raster.height = Math.ceil(vp.height);
    const ctx = raster.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, raster.width, raster.height);
  } else {
    page = await pdf.getPage(op.sourceIndex + 1);
    const totalRot = ((page.rotate || 0) + (op.rotateDelta || 0)) % 360;
    base = page.getViewport({ scale: 1, rotation: totalRot });
    const scale = Math.min(3, 3200 / Math.max(base.width, base.height));
    vp = page.getViewport({ scale, rotation: totalRot });
    raster.width = Math.ceil(vp.width);
    raster.height = Math.ceil(vp.height);
    const context = raster.getContext('2d');
    await page.render({ canvasContext: context, viewport: vp }).promise;
  }

  const context = raster.getContext('2d');
  const [a, b, c, d, e, f] = vp.transform;
  for (const edit of list) {
    if (edit.kind === 'replace') {
      context.fillStyle = toHex(edit.bg);
      context.beginPath();
      coverQuad(edit).forEach(([x, y], i) => context[i ? 'lineTo' : 'moveTo'](a * x + c * y + e, b * x + d * y + f));
      context.closePath();
      context.fill();
    } else if (edit.kind === 'whiteout') {
      const p1 = [a * edit.x + c * edit.y + e, b * edit.x + d * edit.y + f];
      const p2 = [a * (edit.x + edit.width) + c * (edit.y + edit.height) + e, b * (edit.x + edit.width) + d * (edit.y + edit.height) + f];
      context.fillStyle = toHex(edit.color || [255, 255, 255]);
      context.fillRect(Math.min(p1[0], p2[0]), Math.min(p1[1], p2[1]), Math.abs(p2[0] - p1[0]), Math.abs(p2[1] - p1[1]));
    }
  }
  const blob = await new Promise(resolve => raster.toBlob(resolve, 'image/jpeg', 0.9));
  raster.width = 1; raster.height = 1;
  page?.cleanup();
  if (!blob) throw new Error('This browser could not flatten the page. Untick “Remove covered & whited-out text completely” and try again.');
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), width: base.width, height: base.height, transform: base.transform };
}

async function download() {
  if (!pdf || busy) return;
  const { count, list } = totalChangeCount();
  if (!count) { report('Nothing to save yet. Make a change first.'); return; }
  select(null);
  setBusy(true);
  try {
    const flat = new Map();
    if ($('#pe-flatten').checked) {
      for (const index of [...new Set(list.map(e => e.page))].sort((x, y) => x - y)) {
        report(`Flattening page ${index + 1}…`);
        flat.set(index, await rasterize(index, list.filter(e => e.page === index)));
      }
    }
    report('Writing the edited PDF…');
    const plain = list.map(e => ({ ...e }));
    const result = await buildEditedPdf(bytes, plain, {
      flat,
      pageOps: pages.map(({ sourceIndex, rotateDelta, width, height }) => ({ sourceIndex, rotateDelta, width, height })),
      formValues: formValues.size ? Object.fromEntries(formValues) : null,
      loadUnicodeFont: async () => {
        const response = await fetch('/fonts/NotoSans-Regular.ttf');
        if (!response.ok) throw new Error('The fallback font could not be loaded.');
        return new Uint8Array(await response.arrayBuffer());
      },
    });
    const name = `${(file?.name || 'document').replace(/\.pdf$/i, '').replace(/[^\w.\- ]+/g, '_') || 'document'}-edited.pdf`;
    const blob = new Blob([result.bytes], { type: 'application/pdf' });
    if (!embedded) {
      const url = URL.createObjectURL(blob);
      const link = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    }
    const detail = `${result.changed} change${result.changed === 1 ? '' : 's'} across ${pages.length} page${pages.length === 1 ? '' : 's'}`;
    publishToolResult({ blob, name, detail });
    report(`${embedded ? 'Prepared' : 'Saved'} ${name} (${formatBytes(result.bytes.length)}), ${detail}. ${flat.size ? 'Edited pages are now pictures, covered text is gone.' : 'The original text is only covered; tick “Remove covered & whited-out text completely” to delete it.'}${result.warnings.length ? ' ' + result.warnings.join(' ') : ''}`);
  } catch (error) {
    report(error.name === 'EncryptedPDFError' ? 'This PDF is encrypted and cannot be saved after editing. Choose an unlocked copy.' : (error.message || 'The edited PDF could not be written.'), true);
  } finally {
    setBusy(false);
  }
}
$('#pe-download').addEventListener('click', download);

// ---- Sample PDF -----------------------------------------------------------------------------

async function buildSample() {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const serif = await doc.embedFont(StandardFonts.TimesRoman);
  doc.setTitle('Sample invoice');
  doc.setAuthor('FileForge sample');
  const page = doc.addPage([595, 420]);
  page.drawRectangle({ x: 0, y: 340, width: 595, height: 80, color: rgb(0.89, 0.93, 0.99) });
  page.drawText('Invoice 2026-0042', { x: 40, y: 372, size: 24, font: bold, color: rgb(0.12, 0.25, 0.68) });
  page.drawText('Due in 14 days', { x: 430, y: 376, size: 11, font: regular, color: rgb(0.25, 0.3, 0.4) });
  const rows = [['Billed to: Alice Smith', 300], ['Date: 12 March 2026', 280], ['Design work, 4 hours at 80.00 EUR', 240], ['Hosting for one year', 220]];
  for (const [text, y] of rows) page.drawText(text, { x: 40, y, size: 13, font: regular, color: rgb(0.1, 0.1, 0.1) });
  page.drawText('320.00 EUR', { x: 440, y: 240, size: 13, font: regular });
  page.drawText('120.00 EUR', { x: 440, y: 220, size: 13, font: regular });
  page.drawText('Total due: 440.00 EUR', { x: 40, y: 170, size: 16, font: bold });
  page.drawText('Thank you for your business.', { x: 40, y: 110, size: 14, font: serif, color: rgb(0.2, 0.2, 0.2) });
  const second = doc.addPage([595, 420]);
  second.drawText('Payment terms', { x: 40, y: 360, size: 20, font: bold });
  second.drawText('Please pay within 14 days to the account on the first page.', { x: 40, y: 320, size: 13, font: regular });
  return doc.save();
}

$('#pe-sample').addEventListener('click', async () => {
  if (busy) return;
  resetState();
  setBusy(true);
  report('Building the sample…');
  try {
    const data = await buildSample();
    setBusy(false);
    await open(Object.assign(new Blob([data], { type: 'application/pdf' }), { name: 'sample-invoice.pdf' }), data);
  } catch (error) {
    setBusy(false);
    report(error.message || 'The sample could not be built.', true);
  }
});

input.addEventListener('change', () => choose(input.files[0]));
$('#pe-clear').addEventListener('click', () => clearAll());
for (const type of ['dragenter', 'dragover']) drop.addEventListener(type, event => { event.preventDefault(); drop.classList.add('dragging'); });
for (const type of ['dragleave', 'drop']) drop.addEventListener(type, event => { event.preventDefault(); drop.classList.remove('dragging'); });
drop.addEventListener('drop', event => { if (!input.disabled) choose(event.dataTransfer.files[0]); });

configureToolBridge({
  selectFiles: async files => { await choose(files[0]); },
  clear: async () => clearAll(false),
  busy: () => busy,
});

window.addEventListener('beforeunload', event => {
  if (totalChangeCount().count) {
    event.preventDefault();
    event.returnValue = '';
  }
});
