import { PDFDocument, degrees, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import * as XLSX from 'xlsx';
import { cellText } from './cell-text.js';
import { decodeTextFile, resultName } from './shared.js';
import { fitColumns, headerRow, wrapText } from './sheet-layout.js';
import { workbookStyles } from './sheet-style.js';

const ink = rgb(0.14, 0.14, 0.18), muted = rgb(0.40, 0.39, 0.46);
const MAX_PAGES = 1500;
const status = (message, progress) => postMessage({ type: 'progress', message, progress });

async function merge(files) {
  const output = await PDFDocument.create();
  for (let i = 0; i < files.length; i++) {
    status(`Reading PDF ${i + 1} of ${files.length}…`, 5 + i / files.length * 80);
    let input;
    try { input = await PDFDocument.load(files[i].bytes); }
    catch { throw new Error(`“${files[i].name}” could not be opened. Use an unlocked, valid PDF.`); }
    if (output.getPageCount() + input.getPageCount() > MAX_PAGES) throw new Error(`Keep the merged document under ${MAX_PAGES} pages. Use the desktop app for larger jobs.`);
    for (const page of await output.copyPages(input, input.getPageIndices())) output.addPage(page);
  }
  if (!output.getPageCount()) throw new Error('These PDFs have no pages to merge.');
  status('Preparing your merged PDF…', 95);
  return { bytes: await output.save(), name: 'merged.pdf', type: 'application/pdf', detail: `${output.getPageCount()} pages, in your selected order.` };
}

async function organize(files, options) {
  const plan = options.pages;
  if (!Array.isArray(plan) || !plan.length || plan.length > 200) throw new Error('Select between 1 and 200 pages to export.');
  const output = await PDFDocument.create(), sources = new Map();
  for (let index = 0; index < plan.length; index++) {
    const { fileIndex, pageIndex, rotation } = plan[index];
    if (!Number.isInteger(fileIndex) || !files[fileIndex] || !Number.isInteger(pageIndex) || ![0, 90, 180, 270].includes(rotation)) throw new Error('The page selection is invalid. Reload your PDFs and try again.');
    if (!sources.has(fileIndex)) {
      try { sources.set(fileIndex, await PDFDocument.load(files[fileIndex].bytes)); }
      catch { throw new Error(`“${files[fileIndex].name}” could not be opened. Use an unlocked, valid PDF.`); }
    }
    const source = sources.get(fileIndex);
    if (pageIndex < 0 || pageIndex >= source.getPageCount()) throw new Error('A selected page is missing. Reload your PDFs.');
    const [page] = await output.copyPages(source, [pageIndex]);
    page.setRotation(degrees((page.getRotation().angle + rotation) % 360));
    output.addPage(page);
    status(`Preparing page ${index + 1} of ${plan.length}…`, 10 + (index + 1) / plan.length * 80);
  }
  return { bytes: await output.save(), name: files.length === 1 ? resultName(files[0].name, 'pdf', 'organized') : 'organized.pdf', type: 'application/pdf', detail: `${plan.length} page(s), in your chosen order and rotation. Check the exported copy before sharing.` };
}

const hexColor = hex => rgb(...[0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16) / 255));
const HEADER_FILL = 'E4E6EB', STRIPE_FILL = 'F6F7F9';

async function spreadsheet(files, options) {
  status('Reading your spreadsheet…', 8);
  let workbook, looks = null;
  const isCSV = /\.csv$/i.test(files[0].name);
  try {
    const bytes = new Uint8Array(files[0].bytes);
    // CSV cells stay exactly as written, so 1,50 and 01067 aren't reinterpreted as numbers.
    if (isCSV) workbook = XLSX.read(decodeTextFile(bytes).text.replace(/^\uFEFF/, ''), { type: 'string', raw: true });
    else {
      workbook = XLSX.read(bytes, { type: 'array', cellFormula: true, cellText: true, cellNF: true, sheetStubs: true, cellStyles: true });
      try { looks = workbookStyles(bytes); } catch { /* the table still exports, without its colours */ }
    }
  } catch { throw new Error('This spreadsheet could not be opened. Choose a valid XLSX or CSV file.'); }
  const document = await PDFDocument.create();
  document.registerFontkit(fontkit);
  const loadFont = async name => {
    const response = await fetch(new URL(`/fonts/${name}.ttf`, self.location.origin));
    if (!response.ok) throw new Error('The PDF font could not be loaded. Check your connection and try again.');
    return document.embedFont(await response.arrayBuffer(), { subset: true });
  };
  const regular = await loadFont('NotoSans-Regular'), bold = await loadFont('NotoSans-Bold').catch(() => regular);
  const unsupported = new Set(), supported = new Set(regular.getCharacterSet());
  const clean = value => Array.from(String(value)).map(character => {
    if ('\n\r\t'.includes(character)) return character === '\t' ? ' ' : character;
    if (supported.has(character.codePointAt(0))) return character;
    unsupported.add(character); return '□';
  }).join('');
  const advances = new Map([[regular, new Map()], [bold, new Map()]]);
  const measure = (text, font, size) => {
    const known = advances.get(font); let width = 0;
    for (const character of text) { if (!known.has(character)) known.set(character, font.widthOfTextAtSize(character, 1000) / 1000); width += known.get(character); }
    return width * size;
  };
  const [width, height] = options.orientation !== 'portrait' ? [841.89, 595.28] : [595.28, 841.89];
  const margin = 32, bottom = 36, available = width - margin * 2;
  let formulaWarning = false, sheetCount = 0, rowsTotal = 0, styledSheets = 0;
  const sheets = workbook.SheetNames.map((name, index) => ({ name, index })).filter(({ index }) => !workbook.Workbook?.Sheets?.[index]?.Hidden);
  if (!sheets.length) throw new Error('This workbook has no visible worksheets.');
  for (let sheetIndex = 0; sheetIndex < sheets.length; sheetIndex++) {
    const { name, index } = sheets[sheetIndex], sheet = workbook.Sheets[name];
    if (!sheet['!ref']) continue;
    const range = XLSX.utils.decode_range(sheet['!ref']), look = looks?.sheets[index], columnInfo = sheet['!cols'] || [], rowInfo = sheet['!rows'] || [];
    if (range.e.r - range.s.r + 1 > 10_000 || range.e.c - range.s.c + 1 > 80 || rowsTotal + range.e.r - range.s.r + 1 > 20_000) throw new Error('This sheet is too large for browser export. Limits: 10,000 rows and 80 columns per sheet, 20,000 rows total.');
    rowsTotal += range.e.r - range.s.r + 1;
    // Hidden rows and columns stay hidden, as they do when printing.
    let rowNumbers = [], columnNumbers = [];
    for (let row = range.s.r; row <= range.e.r; row++) if (!rowInfo[row]?.hidden) rowNumbers.push(row);
    for (let column = range.s.c; column <= range.e.c; column++) if (!columnInfo[column]?.hidden) columnNumbers.push(column);
    let rows = rowNumbers.map(row => columnNumbers.map(column => {
      const address = XLSX.utils.encode_cell({ r: row, c: column }), cell = sheet[address], style = looks?.styles[look?.cells[address]] || null;
      let text;
      if (cell?.f && (cell.v == null || cell.t === 'z')) { formulaWarning = true; text = clean(`=${cell.f}`); }
      else text = clean(cellText(cell, XLSX, !!workbook.Workbook?.WBProps?.date1904));
      return { text, style, align: style?.align || (cell?.t === 'n' ? 'right' : cell?.t === 'b' ? 'center' : 'left') };
    }));
    // Merged cells, in positions of the visible rows and columns.
    const spans = new Map(), covered = new Set();
    for (const merge of sheet['!merges'] || []) {
      const inRows = rowNumbers.flatMap((row, at) => row >= merge.s.r && row <= merge.e.r ? [at] : []), inColumns = columnNumbers.flatMap((column, at) => column >= merge.s.c && column <= merge.e.c ? [at] : []);
      if (!inRows.length || !inColumns.length) continue;
      const [top, left] = [inRows[0], inColumns[0]], end = { row: inRows.at(-1), column: inColumns.at(-1) };
      if (rowNumbers[top] !== merge.s.r || columnNumbers[left] !== merge.s.c) {
        const source = sheet[XLSX.utils.encode_cell(merge.s)];
        rows[top][left].text = clean(cellText(source, XLSX, !!workbook.Workbook?.WBProps?.date1904));
      }
      spans.set(`${top},${left}`, end);
      for (const row of inRows) for (const column of inColumns) if (row !== top || column !== left) covered.add(`${row},${column}`);
    }
    const visible = cell => cell.text || cell.style?.fill || Object.values(cell.style?.border || {}).some(Boolean);
    const lastRow = rows.findLastIndex(row => row.some(visible)), lastColumn = Math.max(-1, ...rows.map(row => row.findLastIndex(visible)));
    if (lastRow < 0) continue;
    rows = rows.slice(0, lastRow + 1).map(row => row.slice(0, lastColumn + 1)); columnNumbers = columnNumbers.slice(0, lastColumn + 1);
    // A sheet somebody formatted keeps its own look; a bare table gets a plain grey heading and stripes.
    const styled = spans.size > 0 || rows.some(row => row.some(({ style }) => style && (style.fill || style.bold || style.color && style.color !== '000000' || Object.values(style.border).some(Boolean))));
    sheetCount++; if (styled) styledSheets++;
    const header = styled ? headerRow(rows) : 0;
    const looksOf = (cell, row) => {
      const strong = cell.style?.bold || !styled && row === 0;
      return { font: strong ? bold : regular, size: (cell.style ? cell.style.size : 11) * .85, fill: cell.style?.fill || (styled ? null : row === 0 ? HEADER_FILL : row % 2 === 0 ? STRIPE_FILL : null), color: cell.style?.color || (styled ? '000000' : '24242E') };
    };
    // Excel measures columns in characters. Without a set width, a column fits its contents.
    const natural = columnNumbers.map((column, at) => {
      const set = columnInfo[column];
      if (set?.wch && !isCSV) return Math.max(8, set.wch * 5.6 + 5);
      let widest = styled ? (look?.defaultWidth || 10) * 5.6 : 28;
      rows.forEach((row, index) => { if (row[at].text && !spans.has(`${index},${at}`)) { const { font, size } = looksOf(row[at], index); widest = Math.max(widest, Math.min(210, Math.max(...row[at].text.split('\n').map(line => measure(line, font, size))) + 11)); } });
      return widest;
    });
    const { scale, widths, groups } = fitColumns(natural, available);
    const pad = 4 * scale;
    let printed = 0;
    for (let groupIndex = 0; groupIndex < groups.length; groupIndex++) {
      const [start, end] = groups[groupIndex];
      if (groups.length > 1 && !rows.some(row => row.slice(start, end).some(visible))) continue;
      const left = [margin]; for (let column = start; column < end; column++) left.push(left.at(-1) + widths[column]);
      // Prepare every row once: where its text goes, how it breaks and how tall the row gets.
      const prepared = rows.map((row, rowIndex) => {
        let tallest = 0;
        const cells = [];
        for (let column = start; column < end; column++) {
          const cell = row[column], key = `${rowIndex},${column}`;
          if (covered.has(key) && !(column === start && groupIndex)) continue;
          const span = spans.get(key), lastSpan = Math.min(end - 1, span?.column ?? column);
          const { font, size: natural, fill, color } = looksOf(cell, rowIndex), size = natural * scale;
          let room = left[lastSpan - start + 1] - left[column - start];
          // As in Excel, unwrapped text may run on over empty cells to its right.
          if (!span && !cell.style?.wrap && cell.align === 'left' && cell.text) {
            for (let next = column + 1; next < end && !row[next].text && !covered.has(`${rowIndex},${next}`) && measure(cell.text, font, size) > room - pad * 2; next++) room += widths[next];
          }
          const lines = cell.text ? wrapText(cell.text, line => measure(line, font, size), Math.max(4, room - pad * 2)) : [];
          const lineHeight = size * 1.3, needed = lines.length * lineHeight + pad * 1.6;
          if (!span || span.row === rowIndex) tallest = Math.max(tallest, needed);
          else tallest = Math.max(tallest, needed / (span.row - rowIndex + 1));
          cells.push({ x: left[column - start], width: left[lastSpan - start + 1] - left[column - start], room, lines, lineHeight, font, size, fill, color, align: cell.align, valign: cell.style?.valign || 'center', border: cell.style?.border || {}, lastRow: span?.row ?? rowIndex, column, lastSpan, rowIndex });
        }
        const given = rowInfo[rowNumbers[rowIndex]]?.hpt;
        return { cells, height: Math.max(tallest, (given || 15) * scale * (styled ? 1 : 1.1)) };
      });
      const top = height - (sheets.length > 1 ? 58 : margin), headerHeight = header >= 0 ? prepared[header].height : 0;
      let page, y, onPage = [];
      const flush = () => {
        const bottomOf = new Map(onPage.map(({ rowIndex, y, height }) => [rowIndex, y - height])), lowest = onPage.at(-1);
        const drawn = onPage.flatMap(({ row, y, height }) => row.cells.map(cell => {
          let reach = y - height;
          for (let below = cell.rowIndex + 1; below <= cell.lastRow; below++) if (bottomOf.has(below) && bottomOf.get(below) < reach) reach = bottomOf.get(below);
          if (cell.lastRow > cell.rowIndex && !bottomOf.has(cell.lastRow) && lowest && cell.rowIndex !== header) reach = lowest.y - lowest.height;
          return { ...cell, y, height: y - reach };
        }));
        for (const cell of drawn) if (cell.fill && cell.fill !== 'FFFFFF') page.drawRectangle({ x: cell.x, y: cell.y - cell.height, width: cell.width, height: cell.height, color: hexColor(cell.fill) });
        for (const cell of drawn) {
          const { x, y, width: w, height: h, border } = cell, line = (side, start, end) => { if (side) page.drawLine({ start, end, thickness: side.width * scale, color: hexColor(side.color) }); };
          line(border.top, { x, y }, { x: x + w, y }); line(border.bottom, { x, y: y - h }, { x: x + w, y: y - h });
          line(border.left, { x, y }, { x, y: y - h }); line(border.right, { x: x + w, y }, { x: x + w, y: y - h });
          const block = cell.lines.length * cell.lineHeight, slack = Math.max(0, h - block - pad * 1.6);
          const offset = pad * .8 + (cell.valign === 'top' ? 0 : cell.valign === 'center' ? slack / 2 : slack);
          cell.lines.forEach((text, index) => {
            if (!text) return;
            const wide = cell.align === 'left' ? 0 : measure(text, cell.font, cell.size);
            const at = cell.align === 'right' ? x + w - pad - wide : cell.align === 'center' ? x + (w - wide) / 2 : x + pad;
            page.drawText(text, { x: at, y: y - offset - cell.size * 1.02 - index * cell.lineHeight, size: cell.size, font: cell.font, color: hexColor(cell.color) });
          });
        }
        onPage = [];
      };
      const place = rowIndex => {
        let row = prepared[rowIndex];
        // Merged cells that began on an earlier page show their contents again.
        if (rowIndex !== header && !onPage.some(item => item.rowIndex !== header)) {
          const open = [...spans].flatMap(([key, span]) => { const from = Number(key.split(',')[0]); return from < rowIndex && span.row >= rowIndex ? prepared[from].cells.filter(cell => `${from},${cell.column}` === key) : []; });
          if (open.length) row = { ...row, cells: [...row.cells, ...open.map(cell => ({ ...cell, rowIndex }))] };
        }
        onPage.push({ row, rowIndex, y, height: row.height }); y -= row.height;
      };
      const newPage = () => {
        if (page) flush();
        if (document.getPageCount() >= MAX_PAGES) throw new Error(`This export exceeds ${MAX_PAGES} PDF pages. Export fewer sheets or use the desktop app.`);
        page = document.addPage([width, height]); y = top;
        if (sheets.length > 1) page.drawText(clean(name).slice(0, 60), { x: margin, y: height - 42, size: 13, font: bold, color: ink });
      };
      newPage();
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        if (y - prepared[rowIndex].height < bottom && onPage.length) {
          newPage();
          if (header >= 0 && rowIndex > header && headerHeight + prepared[rowIndex].height < top - bottom) place(header);
        }
        if (prepared[rowIndex].height > top - bottom) throw new Error('A spreadsheet row cannot fit on a PDF page. Shorten its cells.');
        place(rowIndex);
      }
      flush(); printed++;
    }
    if (!printed) sheetCount--;
    status(`Exported ${name}…`, 10 + (sheetIndex + 1) / sheets.length * 80);
  }
  if (!sheetCount) throw new Error('This spreadsheet has no data to export.');
  const pages = document.getPages();
  if (pages.length > 1) pages.forEach((page, index) => { const label = `${index + 1} / ${pages.length}`; page.drawText(label, { x: width - margin - measure(label, regular, 8), y: 18, size: 8, font: regular, color: muted }); });
  const warnings = [];
  if (styledSheets) warnings.push('Colours, font sizes, borders and column widths follow your spreadsheet.');
  if (formulaWarning) warnings.push('Some formulas had no saved result and are shown as formula text.');
  if (unsupported.size) warnings.push('Characters outside the PDF font’s coverage are shown as □.');
  return { bytes: await document.save(), name: resultName(files[0].name, 'pdf'), type: 'application/pdf', detail: `${sheetCount} visible sheet(s), ${document.getPageCount()} PDF pages. ${warnings.join(' ')}` };
}

self.onmessage = async ({ data }) => {
  try {
    const result = data.tool === 'merge' ? await merge(data.files) : data.tool === 'organize' ? await organize(data.files, data.options) : await spreadsheet(data.files, data.options);
    const bytes = new Uint8Array(result.bytes);
    postMessage({ type: 'result', result: { ...result, bytes: bytes.buffer } }, [bytes.buffer]);
  } catch (error) { postMessage({ type: 'error', message: error.message || 'This file could not be converted.' }); }
};
