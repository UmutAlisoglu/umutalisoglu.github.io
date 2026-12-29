// The text Excel would show in a cell. SheetJS can't format dates such as dd.mm.yyyy: it reads the
// dot as fractions of a second, gives up and leaves the raw day number. Quoting the dot fixes that.
export function cellText(cell, XLSX, date1904 = false) {
  if (!cell) return '';
  if (cell.t === 'n' && cell.w === undefined && typeof cell.z === 'string') {
    const format = cell.z.replace(/"[^"]*"|\\.|\.(?!0)/g, part => part === '.' ? '"."' : part);
    try { return XLSX.SSF.format(format, cell.v, { date1904 }); } catch { /* shown as a plain number below */ }
  }
  return XLSX.utils.format_cell(cell);
}
