import { LEVELS, LIMITS, extensionOf, outputPaths, planFile } from './recipes.js';

const cancelled = () => new DOMException('Cancelled', 'AbortError');

// One worker, one question at a time.
function helper(create, signal) {
  let worker, pending;
  const settle = action => { const job = pending; pending = null; if (job) action(job); };
  const close = () => { worker?.terminate(); worker = null; settle(job => job.reject(cancelled())); };
  signal.addEventListener('abort', close, { once: true });
  return {
    close,
    ask(message, answer) {
      signal.throwIfAborted();
      if (!worker) {
        worker = create();
        worker.onerror = () => { worker?.terminate(); worker = null; settle(job => job.reject(new Error('The browser ran out of memory for this file.'))); };
      }
      worker.onmessage = ({ data }) => { const reply = answer(data); if (reply) settle(job => reply.error ? job.reject(new Error(reply.error)) : job.resolve(reply.result)); };
      return new Promise((resolve, reject) => { pending = { resolve, reject }; worker.postMessage(message); });
    },
  };
}
const ownAnswer = data => data;
// The HEIC and PDF compression engines are the ones behind their single-file tools.
const finishAnswer = data => data.type === 'progress' ? null : data.type === 'error' ? { error: data.message } : { result: data };
const recipeWorker = () => new Worker(new URL('./recipe.worker.js', import.meta.url), { type: 'module' });
const finishWorker = () => new Worker(new URL('./finish.worker.js', import.meta.url), { type: 'module' });

export async function makeSearchable(blob, layers, signal) {
  const worker = helper(recipeWorker, signal);
  try { return await worker.ask({ task: 'textLayer', blob, layers }, ownAnswer); } finally { worker.close(); }
}

function createReader(signal, report) {
  let engine, language, label = '', queue = Promise.resolve();
  async function read(blob, name, wanted) {
    const [{ createOCREngine }, { recognizePDF }] = await Promise.all([import('./ocr-engine.js'), import('./ocr-pdf.js')]);
    if (language !== wanted) { engine?.close(); engine = null; }
    return recognizePDF(blob, '', signal, async (image, index, total) => {
      label = `${name}: reading page ${index + 1} of ${total}`; report(label);
      if (!engine) {
        report('Loading the text reader…');
        engine = createOCREngine(signal, ({ status, progress = 0 }) => { if (status === 'recognizing text') report(`${label} · ${Math.round(progress * 100)}%`); });
        language = wanted; await engine.initialize(wanted, '3');
      }
      return engine.recognize(image, { text: true, blocks: true });
    }, () => {}, { maximum: LIMITS.pages, scansOnly: true });
  }
  return {
    // Reading text already uses the whole processor, so files take turns.
    read(...values) { const turn = queue.then(() => read(...values)); queue = turn.catch(() => {}); return turn; },
    close() { engine?.close(); },
  };
}

function checkSize(file) {
  const extension = extensionOf(file.name);
  const limit = extension === 'pdf' ? LIMITS.pdf : ['heic', 'heif'].includes(extension) ? LIMITS.heic : LIMITS.image;
  if (!file.size) throw new Error('This file is empty.');
  if (file.size > limit) throw new Error(`This file is larger than ${limit / 1e6} MB.`);
}

export async function runRecipe({ files, steps, signal, onFile, onStep, report }) {
  const jobs = files.map(({ file, path }) => ({ file, path, plan: planFile(file.name, steps) })).filter(job => job.plan.fits);
  const names = outputPaths(jobs.map(job => ({ path: job.path, extension: job.plan.extension, steps })));
  const reader = createReader(signal, report), helpers = [], results = new Array(jobs.length);
  const lanes = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1, (navigator.deviceMemory || 8) < 4 ? 1 : 3));
  let next = 0;

  async function process(job, own, finish) {
    const { file, plan } = job, notes = []; let blob = file, name = file.name, location = 'none';
    if (steps.some((step, index) => plan.applies[index] && step.type !== 'rename')) checkSize(file);
    for (let index = 0; index < steps.length; index++) {
      if (!plan.applies[index]) continue;
      const step = steps[index];
      if (['resize', 'convert', 'clean'].includes(step.type)) {
        // Hand neighbouring picture steps over together.
        const group = []; let end = index;
        for (; end < steps.length; end++) {
          if (steps[end].type === 'rename' || !plan.applies[end]) continue;
          if (!['resize', 'convert', 'clean'].includes(steps[end].type)) break;
          group.push(steps[end]);
        }
        let known = false;
        if (['heic', 'heif'].includes(extensionOf(name))) {
          known = (await own.ask({ task: 'locate', blob }, ownAnswer)).located;
          blob = (await finish.ask({ kind: 'heic', file: blob, options: { quality: '0.95' } }, finishAnswer)).blob; name = name.replace(/\.[^.]+$/, '.jpg');
        }
        const output = await own.ask({ task: 'image', blob, name, steps: group, known }, ownAnswer);
        blob = output.blob; location = output.location; notes.push(...output.detail);
        for (let done = index; done < end; done++) if (plan.applies[done] && steps[done].type !== 'rename') onStep(done);
        const converted = group.findLast(item => item.type === 'convert');
        if (converted) name = name.replace(/\.[^.]+$/, `.${converted.format}`);
        index = end - 1;
        continue;
      }
      if (step.type === 'search') {
        const found = await reader.read(blob, file.name, step.language);
        if (!found.pages) notes.push('already searchable');
        else {
          const layered = await own.ask({ task: 'textLayer', blob, layers: found.layers }, ownAnswer); blob = layered.blob;
          notes.push(layered.count ? `${layered.count.toLocaleString('en-US')} words on ${found.pages} ${found.pages === 1 ? 'page' : 'pages'}` : 'no readable text found');
        }
      }
      if (step.type === 'compress') {
        const output = await finish.ask({ kind: 'compress', file: blob, options: LEVELS[step.level] }, finishAnswer); blob = output.blob;
        if (output.suffix === 'original') notes.push('already compact');
      }
      onStep(index);
    }
    steps.forEach((step, index) => { if (step.type === 'rename') onStep(index); });
    return { blob, notes, location };
  }

  async function lane() {
    const own = helper(recipeWorker, signal), finish = helper(finishWorker, signal); helpers.push(own, finish);
    while (next < jobs.length) {
      const index = next++, job = jobs[index];
      signal.throwIfAborted();
      let outcome;
      try { outcome = await process(job, own, finish); }
      catch (error) { signal.throwIfAborted(); outcome = { error: error.message || 'This file could not be processed.' }; }
      results[index] = { path: job.path, output: names[index], before: job.file.size, after: outcome.blob?.size, ...outcome };
      onFile(results[index], results.filter(Boolean).length, jobs.length);
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(lanes, jobs.length) }, lane));
    const ready = results.filter(result => result.blob);
    if (!ready.length) return { results, blob: null };
    if (ready.length === 1) return { results, blob: ready[0].blob, name: ready[0].output.split('/').pop() };
    report('Packing the ZIP…');
    const { blob } = await helpers[0].ask({ task: 'pack', entries: ready.map(({ output, blob }) => ({ path: output, blob })) }, ownAnswer);
    return { results, blob, zip: true };
  } finally { reader.close(); helpers.forEach(item => item.close()); }
}
