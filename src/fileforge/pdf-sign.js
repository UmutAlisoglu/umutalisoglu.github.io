const IMAGE_MAX_BYTES = 15 * 1024 * 1024;
const IMAGE_MAX_EDGE = 2400;
const ALLOWED_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function bytesToDataUrl(bytes, mime) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

function loadImageElement(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not decode this image file.')); };
    img.src = url;
  });
}

/**
 * Convert an uploaded PNG, JPEG, or WebP File into PDF-ready image bytes + dimensions.
 */
export async function fileToPdfImage(file) {
  if (!(file instanceof Blob)) throw new Error('Choose an image file.');
  const rawType = (file.type || '').toLowerCase();
  const ext = (file.name || '').split('.').pop().toLowerCase();
  const mime = rawType || (ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : (ext === 'jpg' || ext === 'jpeg') ? 'image/jpeg' : '');
  if (!ALLOWED_TYPES.has(mime)) throw new Error('Choose a PNG, JPG, or WebP image.');
  if (!file.size || file.size > IMAGE_MAX_BYTES) throw new Error('Image must be non-empty and up to 15 MB.');

  const img = await loadImageElement(file);
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) throw new Error('Image has zero dimensions.');

  const needsTranscode = mime === 'image/webp' || w > IMAGE_MAX_EDGE || h > IMAGE_MAX_EDGE;
  if (!needsTranscode) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { bytes, mime, width: w, height: h, dataUrl: bytesToDataUrl(bytes, mime) };
  }

  const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(w, h));
  const tw = Math.max(1, Math.round(w * scale));
  const th = Math.max(1, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, tw, th);
  const outMime = mime === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const blob = await new Promise(resolve => canvas.toBlob(resolve, outMime, 0.92));
  canvas.width = 1;
  canvas.height = 1;
  if (!blob) throw new Error('Could not process this image in the browser.');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { bytes, mime: outMime, width: tw, height: th, dataUrl: bytesToDataUrl(bytes, outMime) };
}

function cropCanvasToPng(source) {
  const w = source.width, h = source.height;
  const ctx = source.getContext('2d');
  const { data } = ctx.getImageData(0, 0, w, h);
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > 8) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const pad = 10;
  const x0 = Math.max(0, minX - pad), y0 = Math.max(0, minY - pad);
  const cw = Math.min(w - x0, maxX - x0 + 1 + pad);
  const ch = Math.min(h - y0, maxY - y0 + 1 + pad);
  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  out.getContext('2d').drawImage(source, x0, y0, cw, ch, 0, 0, cw, ch);
  return new Promise(resolve => out.toBlob(async blob => {
    out.width = 1;
    out.height = 1;
    if (!blob) { resolve(null); return; }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    resolve({ bytes, mime: 'image/png', width: cw, height: ch, dataUrl: bytesToDataUrl(bytes, 'image/png') });
  }, 'image/png'));
}

const SIGN_STYLES = [
  { id: 'serif', label: 'Classic Serif', font: 'italic 600 66px Georgia, "Times New Roman", serif' },
  { id: 'script', label: 'Signature Script', font: 'italic 500 68px "Segoe Script", "Brush Script MT", "Apple Chancery", Georgia, cursive' },
  { id: 'mono', label: 'Clean Mono', font: '500 54px "JetBrains Mono", "Courier New", monospace' },
];

/**
 * Native <dialog> signature creator supporting Draw, Type, and Upload tabs.
 */
export function createSignatureDialog({ onSave }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'pe-sign-dialog';
  dialog.setAttribute('aria-labelledby', 'pe-sign-title');
  dialog.innerHTML = `
    <div class="pe-sign-head">
      <div>
        <p class="eyebrow">SIGN PDF</p>
        <h2 id="pe-sign-title">Create your signature</h2>
      </div>
      <button type="button" class="pe-sign-close" data-sign-close aria-label="Close signature creator">×</button>
    </div>
    <div class="pe-sign-tabs" role="tablist" aria-label="Signature input method">
      <button type="button" role="tab" id="pe-sign-tab-draw" aria-selected="true" aria-controls="pe-sign-panel-draw" data-sign-tab="draw">Draw</button>
      <button type="button" role="tab" id="pe-sign-tab-type" aria-selected="false" aria-controls="pe-sign-panel-type" data-sign-tab="type">Type</button>
      <button type="button" role="tab" id="pe-sign-tab-upload" aria-selected="false" aria-controls="pe-sign-panel-upload" data-sign-tab="upload">Upload</button>
    </div>
    <div class="pe-sign-colors" role="group" aria-label="Ink colour">
      <span>Ink</span>
      <button type="button" class="pe-swatch is-active" data-sign-color="#111827" style="background:#111827" aria-label="Black ink" aria-pressed="true"></button>
      <button type="button" class="pe-swatch" data-sign-color="#1f3fb8" style="background:#1f3fb8" aria-label="Navy blue ink" aria-pressed="false"></button>
      <button type="button" class="pe-swatch" data-sign-color="#b91c1c" style="background:#b91c1c" aria-label="Red ink" aria-pressed="false"></button>
    </div>
    <section id="pe-sign-panel-draw" class="pe-sign-panel" role="tabpanel" aria-labelledby="pe-sign-tab-draw">
      <div class="pe-sign-pad-wrap">
        <canvas class="pe-sign-pad" width="640" height="220" aria-label="Draw signature pad"></canvas>
        <span class="pe-sign-baseline" aria-hidden="true"></span>
      </div>
      <div class="pe-sign-pad-bar">
        <label>Pen thickness <input type="range" min="1.5" max="6" step="0.5" value="3" data-sign-width></label>
        <button type="button" class="text-button" data-sign-clear>Clear pad</button>
      </div>
    </section>
    <section id="pe-sign-panel-type" class="pe-sign-panel" role="tabpanel" aria-labelledby="pe-sign-tab-type" hidden>
      <label class="pe-sign-field">Your name<input type="text" maxlength="60" placeholder="Type your full name" data-sign-text autocomplete="off"></label>
      <div class="pe-sign-style-row" role="radiogroup" aria-label="Signature style">
        ${SIGN_STYLES.map((s, i) => `<button type="button" class="pe-sign-style${i === 0 ? ' is-active' : ''}" data-sign-style="${s.id}" aria-pressed="${i === 0}">${s.label}</button>`).join('')}
      </div>
      <div class="pe-sign-pad-wrap"><canvas class="pe-sign-preview" width="640" height="170" aria-label="Typed signature preview"></canvas></div>
    </section>
    <section id="pe-sign-panel-upload" class="pe-sign-panel" role="tabpanel" aria-labelledby="pe-sign-tab-upload" hidden>
      <label class="pe-sign-upload">
        <strong>Choose a signature image</strong>
        <small>PNG with transparent background, JPG or WebP up to 15 MB.</small>
        <input type="file" accept="image/png,image/jpeg,image/webp" data-sign-file>
      </label>
      <div class="pe-sign-upload-preview" data-sign-upload-preview hidden><img alt="Uploaded signature preview"></div>
    </section>
    <p class="pe-sign-error" data-sign-error hidden role="status"></p>
    <div class="pe-sign-foot">
      <button type="button" class="button secondary" data-sign-close>Cancel</button>
      <button type="button" class="button primary" data-sign-save>Use signature →</button>
    </div>
  `;
  document.body.append(dialog);

  let tab = 'draw', ink = '#111827', styleId = 'serif', penWidth = 3, hasInk = false, uploaded = null;
  const pad = dialog.querySelector('.pe-sign-pad');
  const padCtx = pad.getContext('2d');
  const preview = dialog.querySelector('.pe-sign-preview');
  const prevCtx = preview.getContext('2d');
  const textInput = dialog.querySelector('[data-sign-text]');
  const errorEl = dialog.querySelector('[data-sign-error]');
  const colorsEl = dialog.querySelector('.pe-sign-colors');
  const showErr = msg => { errorEl.textContent = msg || ''; errorEl.hidden = !msg; };

  function renderTyped() {
    prevCtx.clearRect(0, 0, preview.width, preview.height);
    const val = textInput.value.trim();
    if (!val) return;
    const style = SIGN_STYLES.find(s => s.id === styleId) || SIGN_STYLES[0];
    prevCtx.save();
    prevCtx.fillStyle = ink;
    prevCtx.font = style.font;
    prevCtx.textBaseline = 'middle';
    const measured = prevCtx.measureText(val).width;
    const scale = measured > preview.width - 40 ? (preview.width - 40) / measured : 1;
    prevCtx.translate(24, preview.height / 2);
    prevCtx.scale(scale, scale);
    prevCtx.fillText(val, 0, 0);
    prevCtx.restore();
  }

  function setTab(next) {
    tab = next;
    showErr('');
    dialog.querySelectorAll('[data-sign-tab]').forEach(btn => btn.setAttribute('aria-selected', String(btn.dataset.signTab === next)));
    dialog.querySelectorAll('.pe-sign-panel').forEach(panel => { panel.hidden = panel.id !== `pe-sign-panel-${next}`; });
    colorsEl.hidden = next === 'upload';
    if (next === 'type') { renderTyped(); textInput.focus(); }
  }

  dialog.querySelectorAll('[data-sign-tab]').forEach(btn => btn.addEventListener('click', () => setTab(btn.dataset.signTab)));
  dialog.querySelectorAll('[data-sign-color]').forEach(btn => btn.addEventListener('click', () => {
    ink = btn.dataset.signColor;
    dialog.querySelectorAll('[data-sign-color]').forEach(b => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    renderTyped();
  }));
  dialog.querySelectorAll('[data-sign-style]').forEach(btn => btn.addEventListener('click', () => {
    styleId = btn.dataset.signStyle;
    dialog.querySelectorAll('[data-sign-style]').forEach(b => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    renderTyped();
  }));
  dialog.querySelector('[data-sign-width]').addEventListener('input', e => { penWidth = Number(e.target.value) || 3; });
  textInput.addEventListener('input', () => { showErr(''); renderTyped(); });

  // Draw pad with quadratic midpoint smoothing
  let drawing = false, pts = [];
  const toPadPoint = e => {
    const r = pad.getBoundingClientRect();
    return [(e.clientX - r.left) * (pad.width / r.width), (e.clientY - r.top) * (pad.height / r.height)];
  };
  pad.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    e.preventDefault();
    showErr('');
    drawing = true;
    hasInk = true;
    pad.setPointerCapture(e.pointerId);
    const pt = toPadPoint(e);
    pts = [pt];
    padCtx.fillStyle = ink;
    padCtx.beginPath();
    padCtx.arc(pt[0], pt[1], penWidth * 0.75, 0, Math.PI * 2);
    padCtx.fill();
  });
  pad.addEventListener('pointermove', e => {
    if (!drawing) return;
    const pt = toPadPoint(e);
    pts.push(pt);
    const n = pts.length;
    padCtx.strokeStyle = ink;
    padCtx.lineWidth = penWidth * 1.5;
    padCtx.lineCap = 'round';
    padCtx.lineJoin = 'round';
    padCtx.beginPath();
    if (n < 3) {
      padCtx.moveTo(pts[0][0], pts[0][1]);
      padCtx.lineTo(pt[0], pt[1]);
    } else {
      const p0 = pts[n - 3], p1 = pts[n - 2], p2 = pts[n - 1];
      const m1 = [(p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2];
      const m2 = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
      padCtx.moveTo(m1[0], m1[1]);
      padCtx.quadraticCurveTo(p1[0], p1[1], m2[0], m2[1]);
    }
    padCtx.stroke();
  });
  const endDraw = e => {
    if (!drawing) return;
    drawing = false;
    pts = [];
    if (pad.hasPointerCapture?.(e.pointerId)) pad.releasePointerCapture(e.pointerId);
  };
  pad.addEventListener('pointerup', endDraw);
  pad.addEventListener('pointercancel', endDraw);
  dialog.querySelector('[data-sign-clear]').addEventListener('click', () => {
    padCtx.clearRect(0, 0, pad.width, pad.height);
    hasInk = false;
    showErr('');
  });

  const fileInput = dialog.querySelector('[data-sign-file]');
  const uploadWrap = dialog.querySelector('[data-sign-upload-preview]');
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      showErr('');
      uploaded = await fileToPdfImage(file);
      uploadWrap.querySelector('img').src = uploaded.dataUrl;
      uploadWrap.hidden = false;
    } catch (err) {
      uploaded = null;
      uploadWrap.hidden = true;
      showErr(err.message || 'Could not load image.');
    }
  });

  dialog.querySelectorAll('[data-sign-close]').forEach(btn => btn.addEventListener('click', () => dialog.close()));
  dialog.querySelector('[data-sign-save]').addEventListener('click', async () => {
    showErr('');
    if (tab === 'draw') {
      if (!hasInk) { showErr('Draw your signature first, or switch to Type.'); return; }
      const asset = await cropCanvasToPng(pad);
      if (!asset) { showErr('Draw your signature first.'); return; }
      dialog.close();
      onSave({ ...asset, label: 'Drawn signature' });
    } else if (tab === 'type') {
      const name = textInput.value.trim();
      if (!name) { showErr('Type your name first.'); textInput.focus(); return; }
      renderTyped();
      const asset = await cropCanvasToPng(preview);
      if (!asset) { showErr('Could not render signature.'); return; }
      dialog.close();
      onSave({ ...asset, label: name });
    } else {
      if (!uploaded) { showErr('Choose a signature image first.'); return; }
      dialog.close();
      onSave({ ...uploaded, label: 'Image signature' });
    }
  });

  return {
    open(defaultTab = 'draw') {
      showErr('');
      setTab(defaultTab);
      if (!dialog.open) dialog.showModal();
    },
  };
}
