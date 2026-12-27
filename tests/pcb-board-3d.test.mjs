import test from 'node:test';
import assert from 'node:assert/strict';
import { boardGeometry, finishIds } from '../src/pcb-art/core.js';
import { BOARD_THICKNESS, boardMesh, materialMap, outlinePoints } from '../src/pcb-art/board-3d.js';

const triangles = ({ data, parts }, name) => {
  const [first, count] = parts[name], at = i => ({ p: [...data.subarray(i * 6, i * 6 + 3)], n: [...data.subarray(i * 6 + 3, i * 6 + 6)] });
  return Array.from({ length: count / 3 }, (_, i) => [0, 1, 2].map(j => at(first + i * 3 + j)));
};
const cross = ([a, b, c]) => {
  const u = b.p.map((v, i) => v - a.p[i]), w = c.p.map((v, i) => v - a.p[i]);
  return [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
};
const area = list => list.reduce((sum, triangle) => sum + Math.hypot(...cross(triangle)) / 2, 0);

test('3D board: faces cover the outline and every triangle faces outward', () => {
  const cases = [
    [{ width: 85, height: 55, shape: 'rectangle' }, 85 * 55],
    [{ width: 85, height: 55, shape: 'rounded', radius: 3 }, 85 * 55 - (4 - Math.PI) * 9],
    [{ width: 50, height: 50, shape: 'circle' }, Math.PI * 625],
  ];
  for (const [options, expected] of cases) {
    const mesh = boardMesh(boardGeometry({ ...options, mounting: { pattern: 'keyring', diameter: 4, inset: 5 } }));
    for (const side of ['front', 'back']) assert.ok(Math.abs(area(triangles(mesh, side)) / expected - 1) < 0.002, `${options.shape} ${side}`);
    for (const name of Object.keys(mesh.parts)) for (const triangle of triangles(mesh, name)) {
      const direction = cross(triangle); if (Math.hypot(...direction) < 1e-4) continue;
      assert.ok(direction.reduce((sum, v, i) => sum + v * triangle[0].n[i], 0) > 0, `${options.shape} ${name}`);
    }
    for (const [x, , z] of [...triangles(mesh, 'edge')].flat().map(v => v.p)) {
      assert.ok(Math.abs(x) <= options.width / 2 + 1e-4 && Math.abs(Math.abs(z) - BOARD_THICKNESS / 2) < 1e-4);
    }
  }
});

test('3D board: holes sit where the drill file puts them, and boards without holes have none', () => {
  const geometry = boardGeometry({ width: 85, height: 55, mounting: { pattern: 'keyring', diameter: 4, inset: 5 } });
  const points = triangles(boardMesh(geometry), 'barrels').flat().map(v => v.p);
  for (const [x, y] of points) assert.ok(Math.abs(Math.hypot(x, y - (55 / 2 - 5)) - 2) < 1e-3);
  assert.equal(boardMesh(boardGeometry({ width: 85, height: 55 })).parts.barrels[1], 0);
  assert.equal(outlinePoints({ width: 10, height: 10, shape: 'rectangle', radius: 0 }).length, 8);
});

test('3D board: each finish gets its own material', () => {
  const pixels = materialMap({ finish: Uint8Array.from([...finishIds.keys(), 255]) }, finishIds);
  const of = id => [...pixels.subarray(finishIds.indexOf(id) * 4, finishIds.indexOf(id) * 4 + 4)];
  assert.deepEqual(of('maskSubstrate'), [0, 0, 0, 0]);
  assert.deepEqual(of('maskCopper'), [255, 0, 0, 0]);
  assert.deepEqual(of('gold'), [255, 255, 0, 0]);
  assert.deepEqual(of('silk'), [0, 0, 255, 0]);
  assert.deepEqual(of('bare'), [0, 0, 0, 255]);
  assert.deepEqual([...pixels.subarray(-4)], [0, 0, 0, 0]);
});
