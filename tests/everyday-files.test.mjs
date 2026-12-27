import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { cellText } from '../src/fileforge/cell-text.js';
import { parseCSV } from '../src/fileforge/document-data.js';
import { decodeTextFile, workingSize } from '../src/fileforge/shared.js';

test('dates with dots are shown as dates, not as day numbers', () => {
  const text = (z, v) => cellText({ t: 'n', v, z }, XLSX);
  assert.equal(text('dd.mm.yyyy', 46053), '31.01.2026');
  assert.equal(text('dd.mm.yyyy hh:mm', 46053.5), '31.01.2026 12:00');
  assert.equal(text('dd\\.mm\\.yyyy;@', 46053), '31.01.2026');
  assert.equal(cellText({ t: 'n', v: 0.256, w: '25.6%', z: '0.0%' }, XLSX), '25.6%');
  assert.equal(cellText(undefined, XLSX), ''); assert.equal(cellText({ t: 'z', v: 0 }, XLSX), '');
});
test('CSV files with semicolons or tabs split into columns; commas still win when they lead', () => {
  assert.deepEqual(parseCSV('Name;Betrag;Ort\r\n"Ay;şe";12,50;İzmir\r\n'), [{ Name: 'Ay;şe', Betrag: '12,50', Ort: 'İzmir' }]);
  assert.deepEqual(parseCSV('a\tb\n1\t2'), [{ a: '1', b: '2' }]);
  assert.deepEqual(parseCSV('sep=;\r\nName;x,y\r\n1;2'), [{ Name: '1', 'x,y': '2' }]);
  assert.deepEqual(parseCSV('"a;b;c",d\n1,2'), [{ 'a;b;c': '1', d: '2' }]);
  assert.deepEqual(parseCSV('one\nx'), [{ one: 'x' }]);
});
test('text files that are not UTF-8 stay readable', () => {
  assert.deepEqual(decodeTextFile(Buffer.from('München', 'latin1')), { text: 'München', guessed: true });
  assert.deepEqual(decodeTextFile(Buffer.from('\uFEFFMünchen', 'utf16le')), { text: 'München', guessed: false });
  assert.deepEqual(decodeTextFile(Buffer.from('\uFEFFİzmir')), { text: 'İzmir', guessed: false });
});
test('a 12-megapixel phone photo is used as it is and larger ones are reduced', () => {
  assert.deepEqual(workingSize(4032, 3024), { width: 4032, height: 3024 });
  const { width, height } = workingSize(8064, 6048); assert.ok(width * height <= 12_600_000 && width * height > 12_500_000);
  assert.ok(Math.abs(width / height - 4 / 3) < .001);
});
