import { fabricationProfiles, finishIds, legacyMounting, MOUNTING_DEFAULTS, MOUNTING_LIMITS, shapes } from './core.js';

// A small, versioned JSON header followed by the two lossless PNGs.
// The header stores lengths so readers can validate and slice without unpacking an archive.
const magic = new TextEncoder().encode('PCBART\n');
const version = 3;
const prefixSize = magic.length + 4;
const maxHeaderSize = 1024 * 1024;
const maxPngSize = 36 * 1024 * 1024;
export const PROJECT_IMAGE_LIMIT = 3000;
const pngHeader = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82];
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

const invalid = section => new Error(`This PCB Art Studio project has invalid ${section}.`);
function object(value, section) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid(section);
  return value;
}
function choice(value, choices, section) {
  if (!choices.includes(value)) throw invalid(section);
  return value;
}
function number(value, min, max, section) {
  if (!Number.isFinite(value) || value < min || value > max) throw invalid(section);
  return value;
}
function flag(value, section) {
  if (typeof value !== 'boolean') throw invalid(section);
  return value;
}
function string(value, max, section) {
  if (typeof value !== 'string' || value.length > max) throw invalid(section);
  return value;
}

function boardState(value, fileVersion) {
  const board = object(value, 'board settings'), section = 'board settings';
  const clean = {
    width: number(board.width, 5, 300, section),
    height: number(board.height, 5, 300, section),
    shape: choice(board.shape, shapes, section),
    radius: number(board.radius, 0, 150, section),
    preset: choice(board.preset, ['card', 'badge', 'coaster', 'bookmark', 'square', 'custom'], section),
    detail: choice(board.detail, [0.1, 0.15, 0.2, 0.3], section),
    mask: choice(board.mask, ['green', 'black', 'white', 'blue', 'red', 'purple', 'yellow'], section),
    surface: choice(board.surface, ['enig', 'hasl'], section),
    profile: choice(board.profile, Object.keys(fabricationProfiles), section),
  };
  if (fileVersion === 1) {
    return { ...clean, mounting: legacyMounting({ ...clean, holes: flag(board.holes, section) }) };
  }
  const mounting = object(board.mounting, 'mounting settings');
  return {
    ...clean,
    mounting: {
      pattern: choice(mounting.pattern, Object.keys(MOUNTING_DEFAULTS), 'hole pattern'),
      diameter: number(mounting.diameter, ...MOUNTING_LIMITS.diameter, 'hole diameter'),
      inset: number(mounting.inset, ...MOUNTING_LIMITS.inset, 'hole offset'),
    },
  };
}

function textState(value) {
  const item = object(value, 'text settings'), section = 'text settings';
  return {
    value: string(item.value, 80, section),
    size: number(item.size, 1.5, 20, section),
    finish: choice(item.finish, finishIds, section),
    font: choice(item.font, ['sans', 'heavy', 'light', 'serif', 'mono'], section),
    shape: choice(item.shape, ['straight', 'up', 'arcTop', 'arcBottom'], section),
    align: choice(item.align, ['left', 'center', 'right'], section),
    x: number(item.x, 0, 100, section),
    y: number(item.y, 0, 100, section),
  };
}

const strokeTools = ['brush', 'line', 'box', 'erase'];
const maxStrokes = 5000, maxStrokePoints = 20000;
function point(value, section) {
  if (!Array.isArray(value) || value.length !== 2) throw invalid(section);
  return [number(value[0], -50, 350, section), number(value[1], -50, 350, section)];
}
function strokeState(value) {
  const stroke = object(value, 'drawing'), section = 'drawing';
  const tool = choice(stroke.tool, strokeTools, section);
  if (!Array.isArray(stroke.points) || !stroke.points.length || stroke.points.length > maxStrokePoints) throw invalid(section);
  if ((tool === 'line' || tool === 'box') && stroke.points.length > 2) throw invalid(section);
  return {
    tool,
    finish: tool === 'erase' ? null : choice(stroke.finish, finishIds, section),
    size: number(stroke.size, 0.1, 10, section),
    points: stroke.points.map(item => point(item, section)),
  };
}

function sideState(value) {
  const side = object(value, 'side settings'), section = 'side settings';
  if (!Array.isArray(side.texts) || !Array.isArray(side.finishes)) throw invalid(section);
  const levels = choice(side.levels, [2, 3, 4, 5], section);
  if (side.finishes.length !== levels) throw invalid('tone finishes');
  return {
    name: string(side.name, 1024, section),
    fit: choice(side.fit, ['cover', 'contain'], section),
    zoom: number(side.zoom, 0.2, 6, section),
    offsetX: number(side.offsetX, -300, 300, section),
    offsetY: number(side.offsetY, -300, 300, section),
    levels,
    brightness: number(side.brightness, -0.5, 0.5, section),
    contrast: number(side.contrast, -0.5, 0.9, section),
    invert: flag(side.invert, section),
    dither: flag(side.dither, section),
    cleanup: flag(side.cleanup, section),
    autoLevels: flag(side.autoLevels, section),
    finishes: side.finishes.map(finish => choice(finish, finishIds, 'tone finishes')),
    texts: side.texts.map(textState),
    // Drawings arrived with project version 3; older files have none.
    strokes: side.strokes === undefined ? [] : strokeList(side.strokes),
  };
}

function strokeList(value) {
  if (!Array.isArray(value) || value.length > maxStrokes) throw invalid('drawing');
  return value.map(strokeState);
}

function projectState(value, fileVersion) {
  const project = object(value, 'settings');
  const sides = object(project.sides, 'side settings');
  return {
    board: boardState(project.board, fileVersion),
    editing: choice(project.editing, ['front', 'back'], 'active side'),
    show: choice(project.show, ['front', 'back', 'both'], 'preview settings'),
    view: choice(project.view, ['board', 'export', 'copper', 'mask', 'silk'], 'preview settings'),
    sides: { front: sideState(sides.front), back: sideState(sides.back) },
  };
}

async function verifyPng(blob) {
  if (!blob) return;
  if (blob.size < 33 || blob.size > maxPngSize) throw invalid('artwork size');
  const data = await blob.slice(0, 24).arrayBuffer();
  const bytes = new Uint8Array(data);
  if (!pngHeader.every((byte, index) => bytes[index] === byte)) throw invalid('artwork');
  const view = new DataView(data);
  for (const offset of [16, 20]) number(view.getUint32(offset), 1, PROJECT_IMAGE_LIMIT, 'artwork dimensions');
}

export async function writeProject(state, { front = null, back = null }) {
  const project = projectState(state, version);
  await Promise.all([verifyPng(front), verifyPng(back)]);
  const header = encoder.encode(JSON.stringify({ version, project, imageBytes: [front?.size ?? 0, back?.size ?? 0] }));
  if (header.length > maxHeaderSize) throw new Error('This board has too much text or drawing to save as a project.');
  const prefix = new Uint8Array(prefixSize);
  prefix.set(magic);
  new DataView(prefix.buffer).setUint32(magic.length, header.length, true);
  return new Blob([prefix, header, ...(front ? [front] : []), ...(back ? [back] : [])], { type: 'application/octet-stream' });
}

export async function readProject(file) {
  if (file.size < prefixSize || file.size > prefixSize + maxHeaderSize + 2 * maxPngSize) {
    throw invalid('file size');
  }
  const prefix = await file.slice(0, prefixSize).arrayBuffer();
  const bytes = new Uint8Array(prefix);
  if (!magic.every((byte, index) => bytes[index] === byte)) throw new Error('Choose a .pcbart file from PCB Art Studio.');
  const headerSize = new DataView(prefix).getUint32(magic.length, true);
  const firstImage = prefixSize + headerSize;
  if (!headerSize || headerSize > maxHeaderSize || firstImage > file.size) throw invalid('file header');
  let header;
  try {
    header = object(JSON.parse(decoder.decode(await file.slice(prefixSize, firstImage).arrayBuffer())), 'file header');
  } catch {
    throw invalid('file header');
  }
  if (![1, 2, version].includes(header.version)) throw new Error('This project was saved in a different project format version.');
  if (!Array.isArray(header.imageBytes) || header.imageBytes.length !== 2 ||
      header.imageBytes.some(size => !Number.isInteger(size) || size < 0 || size > maxPngSize)) throw invalid('artwork size');
  const [frontSize, backSize] = header.imageBytes;
  const secondImage = firstImage + frontSize;
  if (secondImage + backSize !== file.size) throw invalid('file length');
  const project = projectState(header.project, header.version);
  const front = frontSize ? file.slice(firstImage, secondImage, 'image/png') : null;
  const back = backSize ? file.slice(secondImage, file.size, 'image/png') : null;
  await Promise.all([verifyPng(front), verifyPng(back)]);
  return { project, images: { front, back } };
}
