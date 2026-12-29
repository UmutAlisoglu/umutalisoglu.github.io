import { strFromU8, unzipSync } from 'fflate';

// SheetJS reads the values in a workbook; this reads how the cells look (fonts, fills, borders,
// alignment, theme colours), so the PDF can resemble the sheet. Workers have no XML parser, but
// these files are machine-written, so matching their few simple tags is enough. Anything
// unexpected just leaves a cell plain.
const DEFAULT_THEME = ['FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31', 'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72'];
const INDEXED = ['000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080', '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF', '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF', '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99', '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696', '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333'];

const attribute = (tag, key) => new RegExp(`\\s${key}="([^"]*)"`).exec(tag)?.[1];
const section = (xml, tag) => new RegExp(`<${tag}[\\s>][\\s\\S]*?</${tag}>`).exec(xml)?.[0] || '';
const inside = xml => xml.replace(/^<[^>]*>/, '');
/** Every direct <tag .../> or <tag ...>...</tag>, in order. */
const each = (xml, tag) => xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?(?:/>|(?<!/)>[\\s\\S]*?</${tag}>)`, 'g')) || [];
const on = tag => Boolean(tag) && !/\sval="(?:0|false|none)"/.test(tag);

/** An Excel tint makes a colour lighter (above 0) or darker (below 0). */
export function tinted(hex, tint = 0) {
  if (!tint) return hex;
  return [0, 2, 4].map(at => { const value = parseInt(hex.slice(at, at + 2), 16); return Math.round(tint > 0 ? value + (255 - value) * Math.min(1, tint) : value * (1 + Math.max(-1, tint))).toString(16).padStart(2, '0'); }).join('').toUpperCase();
}
function colour(tag, theme) {
  if (!tag) return null;
  const rgb = attribute(tag, 'rgb'), index = attribute(tag, 'theme'), indexed = attribute(tag, 'indexed');
  const base = /^[0-9a-f]{6,8}$/i.test(rgb || '') ? rgb.slice(-6).toUpperCase() : index !== undefined ? theme[Number(index)] : indexed !== undefined ? INDEXED[Number(indexed)] : null;
  return base ? tinted(base, Number(attribute(tag, 'tint')) || 0) : null;
}
function readTheme(xml) {
  const scheme = section(xml, 'a:clrScheme');
  // Cells number the theme as light 1, dark 1, light 2, dark 2, while the file lists dark first.
  return ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map((key, index) => {
    const part = section(scheme, `a:${key}`);
    return (/(?:srgbClr\s+val|lastClr)="([0-9a-fA-F]{6})"/.exec(part)?.[1] || DEFAULT_THEME[index]).toUpperCase();
  });
}

export function readStyles(xml, themeXML = '') {
  const theme = readTheme(themeXML);
  const fonts = each(section(xml, 'fonts'), 'font').map(font => ({
    bold: on(/<b(?:\s[^>]*)?\/?>/.exec(font)?.[0]), size: Number(attribute(/<sz\s[^>]*>/.exec(font)?.[0] || '', 'val')) || 11, color: colour(/<color\s[^>]*>/.exec(font)?.[0], theme),
  }));
  const fills = each(section(xml, 'fills'), 'fill').map(fill => attribute(/<patternFill[^>]*>/.exec(fill)?.[0] || '', 'patternType') === 'solid' ? colour(/<fgColor\s[^>]*>/.exec(fill)?.[0], theme) : null);
  const borders = each(section(xml, 'borders'), 'border').map(border => Object.fromEntries(['left', 'right', 'top', 'bottom'].map(side => {
    const part = new RegExp(`<${side}\\s[^>]*?(?:/>|(?<!/)>[\\s\\S]*?</${side}>)`).exec(border)?.[0] || '', style = attribute(part.split('>')[0] + ' ', 'style');
    return [side, style && style !== 'none' ? { width: { medium: 1, thick: 1.6, double: 1, mediumDashed: 1 }[style] || .5, color: colour(/<color\s[^>]*>/.exec(part)?.[0], theme) || '000000' } : null];
  })));
  return each(inside(section(xml, 'cellXfs')), 'xf').map(xf => {
    const open = /^<xf[^>]*>/.exec(xf)[0], align = /<alignment[^>]*>/.exec(xf)?.[0] || '', font = fonts[Number(attribute(open, 'fontId'))] || {};
    return {
      bold: Boolean(font.bold), size: font.size || 11, color: font.color || null, fill: fills[Number(attribute(open, 'fillId'))] || null, border: borders[Number(attribute(open, 'borderId'))] || {},
      align: { center: 'center', centerContinuous: 'center', right: 'right', left: 'left' }[attribute(align, 'horizontal')] || null, valign: { center: 'center', top: 'top' }[attribute(align, 'vertical')] || 'bottom', wrap: attribute(align, 'wrapText') === '1',
    };
  });
}

/** { styles, sheets: { [sheet position]: { cells: { A1: style index }, defaultWidth } } }, or null for other formats. */
export function workbookStyles(bytes) {
  const wanted = /^xl\/(?:styles\.xml|workbook\.xml|_rels\/workbook\.xml\.rels|theme\/theme1\.xml|worksheets\/[^/]+\.xml)$/;
  let total = 0;
  const files = unzipSync(bytes, { filter: file => wanted.test(file.name) && (total += file.originalSize) < 150e6 });
  const text = path => files[path] ? strFromU8(files[path]) : '';
  if (!files['xl/styles.xml'] || !files['xl/workbook.xml']) return null;
  const styles = readStyles(text('xl/styles.xml'), text('xl/theme/theme1.xml')), targets = {}, sheets = {};
  for (const tag of text('xl/_rels/workbook.xml.rels').match(/<Relationship\s[^>]*>/g) || []) targets[attribute(tag, 'Id')] = attribute(tag, 'Target').replace(/^\/?(?:xl\/)?/, 'xl/');
  (text('xl/workbook.xml').match(/<sheet\s[^>]*>/g) || []).forEach((tag, index) => {
    const xml = text(targets[attribute(tag, 'r:id')]), cells = {};
    for (const match of xml.matchAll(/<c\s[^>]*>/g)) { const style = attribute(match[0], 's'), at = attribute(match[0], 'r'); if (style && style !== '0' && at) cells[at] = Number(style); }
    sheets[index] = { cells, defaultWidth: Number(attribute(/<sheetFormatPr[^>]*>/.exec(xml)?.[0] || '', 'defaultColWidth')) || 10 };
  });
  return { styles, sheets };
}
