// Works out where the cells of one worksheet go on PDF pages. Pure arithmetic: the worker
// passes a way to measure text and does the drawing.

/** Breaks text into lines, between words where possible. Never drops a character. */
export function wrapText(text, measure, width, maxLines = 60) {
  const lines = [];
  for (const paragraph of String(text).replace(/\r\n?/g, '\n').split('\n')) {
    let line = '';
    for (const word of paragraph.split(/(?<=[\s-])/)) {
      if (!line || measure((line + word).trimEnd()) <= width) line += word;
      else { lines.push(line.trimEnd()); line = word; }
      while (line.length > 1 && measure(line.trimEnd()) > width) {
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut)) > width) cut--;
        lines.push(line.slice(0, cut)); line = line.slice(cut);
      }
    }
    lines.push(line.trimEnd());
  }
  if (lines.length > maxLines) throw new Error('A spreadsheet cell is too long to fit on a PDF page. Shorten it or use the desktop app.');
  return lines;
}

/**
 * Splits columns (widths in points) over pages. The sheet shrinks to fit the page width, but not
 * below `smallest`; if that isn't enough, columns continue on further pages.
 */
export function fitColumns(widths, available, smallest = 0.6) {
  const total = widths.reduce((sum, width) => sum + width, 0);
  const scale = Math.min(1, Math.max(smallest, available / total)), groups = [];
  let start = 0, used = 0;
  const scaled = widths.map(width => Math.min(available, width * scale));
  scaled.forEach((width, index) => {
    if (index > start && used + width > available + .01) { groups.push([start, index]); start = index; used = 0; }
    used += width;
  });
  groups.push([start, widths.length]);
  return { scale, widths: scaled, groups };
}

/** The row to repeat on each page: the first one with several cells that are all bold or filled. */
export function headerRow(rows) {
  for (let index = 0; index < Math.min(rows.length, 30); index++) {
    const used = rows[index].filter(cell => cell.text);
    if (used.length > 1 && used.every(cell => cell.style?.bold || cell.style?.fill)) return index;
  }
  return -1;
}
