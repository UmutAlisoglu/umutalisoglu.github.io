import { PDFDocument, PDFName, PDFDict, TextRenderingMode, beginText, endText, popGraphicsState, pushGraphicsState, setCharacterSqueeze, setFontAndSize, setTextMatrix, setTextRenderingMode, showText } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';

// Write the words behind the page as invisible text. The page itself, its images
// and their quality stay exactly as they were.
export async function addTextLayer(bytes, layers, fontBytes) {
  let document;
  try { document = await PDFDocument.load(bytes, { updateMetadata: false }); }
  catch (error) { throw new Error(/encrypt/i.test(error.message) ? 'This PDF is password-protected. Use an unlocked copy.' : 'This PDF could not be read.'); }
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    if (object instanceof PDFDict && [object.get(PDFName.of('Type')), object.get(PDFName.of('FT'))].some(value => String(value) === '/Sig')) throw new Error('This PDF is signed. Adding text would break the signature.');
  }
  document.registerFontkit(fontkit);
  const font = await document.embedFont(fontBytes, { subset: true }), known = new Set(font.getCharacterSet());
  let count = 0;
  for (const { index, words } of layers) {
    const operators = [], page = document.getPage(index), key = words.length ? page.node.newFontDictionary('FileForge', font.ref) : null;
    for (const word of words) {
      const text = Array.from(word.text.normalize('NFC')).filter(character => known.has(character.codePointAt(0))).join('');
      const natural = text && font.widthOfTextAtSize(text, word.size);
      if (!natural || !(word.width > 0)) continue;
      const cos = Math.cos(word.angle), sin = Math.sin(word.angle);
      operators.push(setTextMatrix(cos, sin, -sin, cos, word.x, word.y), setFontAndSize(key, word.size), setCharacterSqueeze(Math.max(1, word.width / natural * 100)), showText(font.encodeText(`${text} `)));
      count++;
    }
    if (!operators.length) continue;
    page.pushOperators(pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible), ...operators, endText(), popGraphicsState());
  }
  if (!count) return { bytes: new Uint8Array(bytes), count };
  return { bytes: await document.save({ useObjectStreams: true, updateFieldAppearances: false }), count };
}
