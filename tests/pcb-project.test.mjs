import test from 'node:test';
import assert from 'node:assert/strict';
import { readProject, writeProject } from '../src/pcb-art/project-file.js';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAIAAAUAAYoz4wAAAAAASUVORK5CYII=', 'base64');
const source = new Blob([png], { type: 'image/png' });

function state() {
  const side = {
    name: 'Köln artwork.png', fit: 'contain', zoom: 1.37, offsetX: -2.24, offsetY: 12.5, levels: 2,
    brightness: 0.05, contrast: 0.3, invert: true, dither: false, cleanup: true, autoLevels: true,
    finishes: ['maskSubstrate', 'silk'],
    texts: [{ value: 'Düsseldorf', size: 4, finish: 'silk', font: 'serif', shape: 'arcTop', align: 'center', x: 50, y: 12 }],
    strokes: [
      { tool: 'brush', finish: 'gold', size: 0.8, points: [[10, 10], [12.5, 11.25], [15, 14]] },
      { tool: 'box', finish: 'bare', size: 1, points: [[20, 20], [30, 25]] },
      { tool: 'erase', finish: null, size: 2, points: [[11, 10]] },
    ],
  };
  return {
    board: {
      width: 80, height: 52, shape: 'rounded', radius: 4, preset: 'custom', detail: 0.1, mask: 'black', surface: 'enig', profile: 'jlcpcb',
      mounting: { pattern: 'keyring', diameter: 4.5, inset: 6.2 },
    },
    editing: 'back', show: 'both', view: 'export',
    sides: { front: side, back: { ...side, name: 'Plain, no artwork', texts: [], strokes: [] } },
  };
}

test('a saved project round-trips both sides and keeps original image bytes', async () => {
  const original = state();
  const file = await writeProject(original, { front: source });
  const { project, images } = await readProject(file);
  assert.deepEqual(project, original);
  assert.equal(images.front.type, 'image/png');
  assert.deepEqual(Buffer.from(await images.front.arrayBuffer()), png);
  assert.equal(images.back, null);
  const backOnly = await readProject(await writeProject(original, { back: source }));
  assert.equal(backOnly.images.front, null);
  assert.deepEqual(Buffer.from(await backOnly.images.back.arrayBuffer()), png);
});

test('a project rejects wrong formats, unsupported versions and truncated artwork', async () => {
  const saved = await writeProject(state(), { front: source });
  await assert.rejects(readProject(new Blob(['This is not a project'])), /Choose a .pcbart file/);
  await assert.rejects(readProject(saved.slice(0, -1)), /invalid file length/);
  const contents = Buffer.from(await saved.arrayBuffer());
  const versionOffset = contents.indexOf('"version":3') + '"version":'.length;
  contents[versionOffset] = '4'.charCodeAt(0);
  await assert.rejects(readProject(new Blob([contents])), /different project format version/);
});

test('version-one files keep the old corner layout and omit holes on unsupported legacy shapes', async () => {
  const project = state();
  delete project.board.mounting;
  project.board.holes = true;
  function oldFile() {
    const header = Buffer.from(JSON.stringify({ version: 1, project, imageBytes: [png.length, 0] }));
    const prefix = Buffer.alloc(11);
    prefix.write('PCBART\n');
    prefix.writeUInt32LE(header.length, 7);
    return new Blob([prefix, header, png]);
  }
  const rectangular = await readProject(oldFile());
  assert.deepEqual(rectangular.project.board.mounting, { pattern: 'corners', diameter: 3.2, inset: 4 });
  assert.deepEqual(Buffer.from(await rectangular.images.front.arrayBuffer()), png);
  project.board.shape = 'circle';
  const circular = await readProject(oldFile());
  assert.equal(circular.project.board.mounting.pattern, 'none');
});

test('a project caps image dimensions and validates artwork, board and text fields', async () => {
  const oversize = Buffer.from(png);
  oversize.writeUInt32BE(3001, 16);
  await assert.rejects(writeProject(state(), { front: new Blob([oversize]) }), /artwork dimensions/);
  await assert.rejects(writeProject(state(), { front: new Blob([new Uint8Array(40)]) }), /invalid artwork/);
  const unknown = state();
  unknown.board.profile = 'custom-url';
  await assert.rejects(writeProject(unknown, {}), /board settings/);
  const badText = state();
  badText.sides.front.texts[0].x = -1;
  await assert.rejects(writeProject(badText, {}), /text settings/);
});

test('version-two files open without a drawing, and broken drawings are refused', async () => {
  const project = state();
  for (const side of Object.values(project.sides)) delete side.strokes;
  const file = header => {
    const json = Buffer.from(JSON.stringify(header));
    const prefix = Buffer.alloc(11);
    prefix.write('PCBART\n');
    prefix.writeUInt32LE(json.length, 7);
    return new Blob([prefix, json, png]);
  };
  const opened = await readProject(file({ version: 2, project, imageBytes: [png.length, 0] }));
  assert.deepEqual(opened.project.sides.front.strokes, []);
  const broken = state();
  broken.sides.front.strokes = [{ tool: 'line', finish: 'silk', size: 1, points: [[0, 0], [1, 1], [2, 2]] }];
  await assert.rejects(writeProject(broken, { front: source }), /invalid drawing/);
  broken.sides.front.strokes = [{ tool: 'brush', finish: 'glitter', size: 1, points: [[0, 0]] }];
  await assert.rejects(writeProject(broken, { front: source }), /invalid drawing/);
});
