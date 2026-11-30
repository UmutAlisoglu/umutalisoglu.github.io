// Phones: "More FileForge tools" lists every tool (24+), which pushed the guide and FAQ far down.
// Show the first six (plus the current tool) and let people expand the rest.
const toolNav = document.querySelector('.dedicated-tool .tool-nav');
if (toolNav && matchMedia('(max-width: 650px)').matches) {
  const links = toolNav.querySelectorAll('a');
  if (links.length > 8) {
    toolNav.classList.add('is-collapsed');
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'tool-nav-more';
    more.setAttribute('aria-expanded', 'false');
    more.textContent = `Show all ${links.length} tools`;
    more.addEventListener('click', () => {
      const open = toolNav.classList.toggle('is-collapsed') === false;
      more.setAttribute('aria-expanded', String(open));
      more.textContent = open ? 'Show fewer tools' : `Show all ${links.length} tools`;
    });
    toolNav.append(more);
  }
}

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

// Interactive 3D PCB business card in the hero bench:
// pointer-driven perspective tilt, metallic sheen tracking, 180-degree front/back flip,
// and live solder-mask finish switching (cobalt, matte black, solder green, raw copper).
const bench = document.querySelector('[data-pcb-bench]');
if (bench) {
  const stage = bench.querySelector('[data-pcb-stage]');
  const card = bench.querySelector('[data-pcb-card]');
  const flipBtn = bench.querySelector('[data-pcb-flip]');
  const sideLabel = bench.querySelector('[data-pcb-side]');
  const finishButtons = [...bench.querySelectorAll('[data-pcb-finish]')];
  const finishMeta = bench.querySelector('[data-pcb-finish-meta]');
  const finishNotes = {
    blue: 'Blue mask · ENIG gold',
    black: 'Matte black · ENIG gold',
    green: 'Classic green · HASL',
    copper: 'Raw copper · Bare FR4',
  };

  let flipped = false;
  const setFlipped = next => {
    flipped = Boolean(next);
    bench.classList.toggle('is-flipped', flipped);
    if (flipBtn) flipBtn.setAttribute('aria-pressed', String(flipped));
    if (sideLabel) sideLabel.textContent = flipped ? 'Back · 6-turn NFC coil + NT3H2111' : 'Front · U1 pad + hatched copper pour';
  };

  const setFinish = name => {
    bench.dataset.finish = name;
    for (const btn of finishButtons) btn.setAttribute('aria-pressed', String(btn.dataset.pcbFinish === name));
    if (finishMeta && finishNotes[name]) finishMeta.textContent = finishNotes[name];
  };

  flipBtn?.addEventListener('click', () => setFlipped(!flipped));
  card?.addEventListener('click', () => setFlipped(!flipped));
  card?.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setFlipped(!flipped); }
  });
  for (const btn of finishButtons) {
    btn.addEventListener('click', () => setFinish(btn.dataset.pcbFinish));
  }

  // Keyboard shortcut "f" flips the card when not typing in an input.
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
    if (event.key.toLowerCase() === 'f') setFlipped(!flipped);
  });

  if (stage && !reducedMotion.matches) {
    const resetTilt = () => {
      stage.style.setProperty('--rx', '0deg');
      stage.style.setProperty('--ry', '0deg');
      stage.style.setProperty('--gx', '50%');
      stage.style.setProperty('--gy', '35%');
    };
    stage.addEventListener('pointermove', event => {
      if (event.pointerType !== 'mouse') return;
      const box = stage.getBoundingClientRect();
      const px = (event.clientX - box.left) / box.width;
      const py = (event.clientY - box.top) / box.height;
      const ry = (px - 0.5) * 20;
      const rx = (0.5 - py) * 16;
      stage.style.setProperty('--rx', `${rx.toFixed(2)}deg`);
      stage.style.setProperty('--ry', `${ry.toFixed(2)}deg`);
      stage.style.setProperty('--gx', `${Math.round(px * 100)}%`);
      stage.style.setProperty('--gy', `${Math.round(py * 100)}%`);
    });
    stage.addEventListener('pointerleave', resetTilt);
  }
}

// Interactive Repodock mini process toggle (gives a tactile feel of Repodock right on the page).
const repoDemo = document.querySelector('[data-repodock-demo]');
if (repoDemo) {
  const rows = [...repoDemo.querySelectorAll('[data-proc-row]')];
  for (const row of rows) {
    const btn = row.querySelector('[data-proc-toggle]');
    const state = row.querySelector('[data-proc-state]');
    const stats = row.querySelector('[data-proc-stats]');
    if (!btn) continue;
    btn.addEventListener('click', () => {
      const running = row.classList.toggle('is-running');
      btn.setAttribute('aria-pressed', String(running));
      btn.textContent = running ? 'Stop' : 'Run';
      if (state) state.textContent = running ? 'Running' : 'Stopped';
      if (stats) stats.textContent = running ? row.dataset.statsOn : row.dataset.statsOff;
    });
  }
}

// Interactive Skate Scape keycap strip: clicking or pressing W/A/S/D/Space/Q/E highlights the trick.
const skateHud = document.querySelector('[data-skate-hud]');
if (skateHud) {
  const keys = new Map([...skateHud.querySelectorAll('[data-skate-key]')].map(el => [el.dataset.skateKey, el]));
  const readout = skateHud.querySelector('[data-skate-readout]');
  const trigger = key => {
    const el = keys.get(key);
    if (!el) return;
    el.classList.add('is-pressed');
    if (readout) readout.textContent = el.dataset.trick;
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('is-pressed'), 220);
  };
  for (const [key, el] of keys) {
    el.addEventListener('click', () => trigger(key));
  }
  document.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
    const k = event.code === 'Space' ? 'space' : event.key.toLowerCase();
    if (!keys.has(k)) return;
    if (k === 'space' && !skateHud.matches(':hover')) return;
    trigger(k);
  });
}

// Subtle pointer-tracked surface sheen on dark showcase cards (GPU-only CSS vars, skipped on reduced motion).
if (!reducedMotion.matches && document.body.classList.contains('studio-dark')) {
  for (const surface of document.querySelectorAll('.premium-project, .skate-cinema')) {
    surface.addEventListener('pointermove', event => {
      if (event.pointerType !== 'mouse') return;
      const box = surface.getBoundingClientRect();
      surface.style.setProperty('--mx', `${Math.round(event.clientX - box.left)}px`);
      surface.style.setProperty('--my', `${Math.round(event.clientY - box.top)}px`);
    });
  }
}

// Picture-to-board drag slider (PCB Art Studio specimen).
for (const compare of document.querySelectorAll('[data-compare]')) {
  const range = compare.querySelector('.pcb-compare-range');
  if (!range) continue;
  const set = value => {
    compare.style.setProperty('--split', `${value}%`);
    compare.dataset.edge = value < 12 ? 'board' : value > 88 ? 'art' : '';
  };
  let touched = false;
  range.addEventListener('input', () => { touched = true; set(Number(range.value)); });
  set(Number(range.value));
  if (reducedMotion.matches || !('IntersectionObserver' in window)) continue;
  const sweep = () => {
    const keys = [[0, 50], [900, 82], [2000, 18], [2900, 50]], start = performance.now();
    const ease = t => t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
    const frame = now => {
      if (touched) return;
      const t = Math.max(1, now - start), i = keys.findIndex(([at]) => at > t);
      if (i < 1) { range.value = 50; set(50); return; }
      const [t0, v0] = keys[i - 1], [t1, v1] = keys[i], v = v0 + (v1 - v0) * ease((t - t0) / (t1 - t0));
      range.value = Math.round(v); set(v);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };
  const io = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) { io.disconnect(); setTimeout(sweep, 700); } }, { threshold: .6 });
  io.observe(compare);
}
