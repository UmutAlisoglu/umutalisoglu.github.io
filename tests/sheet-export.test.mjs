import test from 'node:test';
import assert from 'node:assert/strict';
import { fitColumns, headerRow, wrapText } from '../src/fileforge/sheet-layout.js';
import { readStyles, tinted } from '../src/fileforge/sheet-style.js';

const measure = text => text.length;
test('cell text breaks between words and never loses a character', () => {
  assert.deepEqual(wrapText('Montage und Inbetriebnahme Schaltschrank', measure, 14), ['Montage und', 'Inbetriebnahme', 'Schaltschrank']);
  assert.deepEqual(wrapText('Donaudampfschiff', measure, 6), ['Donaud', 'ampfsc', 'hiff']);
  assert.deepEqual(wrapText('a\nb', measure, 6), ['a', 'b']);
  assert.throws(() => wrapText('x'.repeat(500), measure, 5), /too long/);
});
test('columns shrink to fit one page before they continue on the next', () => {
  assert.deepEqual(fitColumns([100, 100], 300), { scale: 1, widths: [100, 100], groups: [[0, 2]] });
  assert.deepEqual(fitColumns([200, 200], 300).groups, [[0, 2]]);
  const { groups, widths } = fitColumns(Array(80).fill(100), 700);
  assert.deepEqual(groups.flatMap(([start, end]) => Array.from({ length: end - start }, (_, i) => start + i)), Array.from({ length: 80 }, (_, i) => i));
  assert.ok(groups.every(([start, end]) => widths.slice(start, end).reduce((a, b) => a + b, 0) <= 700.01));
});
test('the repeated heading is the first row of bold or filled labels, not the title', () => {
  const cell = (text, bold) => ({ text, style: { bold } });
  assert.equal(headerRow([[cell('Angebot', true), cell('')], [cell('Pos', true), cell('Preis', true)], [cell('1'), cell('2')]]), 1);
  assert.equal(headerRow([[cell('a'), cell('b')]]), -1);
});
test('fonts, theme fills, borders and alignment are read from the workbook styles', () => {
  const [plain, fancy] = readStyles(`<styleSheet><fonts count="2"><font><sz val="11"/></font><font><b/><sz val="14"/><color rgb="FFFFFFFF"/></font></fonts><fills><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="solid"><fgColor theme="4" tint="0.5"/><bgColor indexed="64"/></patternFill></fill></fills><borders><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="medium"><color indexed="10"/></bottom></border></borders><cellStyleXfs><xf fontId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf fontId="1" fillId="1" borderId="1" applyAlignment="1"><alignment horizontal="center" wrapText="1"/></xf></cellXfs></styleSheet>`);
  assert.deepEqual([plain.bold, plain.fill, plain.border.bottom, plain.align], [false, null, null, null]);
  assert.deepEqual([fancy.bold, fancy.size, fancy.color, fancy.fill, fancy.align, fancy.wrap], [true, 14, 'FFFFFF', tinted('4472C4', .5), 'center', true]);
  assert.deepEqual(fancy.border.bottom, { width: 1, color: 'FF0000' }); assert.equal(fancy.border.left, null);
  assert.equal(tinted('808080', -.5), '404040');
});
