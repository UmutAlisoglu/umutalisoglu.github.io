// Turn the reader's pixel boxes into PDF positions. The page's own viewport does
// the conversion, so rotated, cropped and scaled pages need no special cases.
export function placeWords(blocks, viewport) {
  const words = [];
  for (const line of (blocks || []).flatMap(block => block.paragraphs || []).flatMap(paragraph => paragraph.lines || [])) {
    const { x0, y0, x1, y1 } = line.baseline || {};
    const slope = x1 > x0 ? (y1 - y0) / (x1 - x0) : 0;
    const height = Math.max(...(line.words || []).map(word => word.bbox.y1 - word.bbox.y0), 0);
    for (const { text, confidence, bbox } of line.words || []) {
      if (!text?.trim() || confidence < 20 || bbox.x1 <= bbox.x0) continue;
      const base = x => x1 > x0 ? y0 + slope * (x - x0) : bbox.y1;
      const start = viewport.convertToPdfPoint(bbox.x0, base(bbox.x0)), end = viewport.convertToPdfPoint(bbox.x1, base(bbox.x1));
      const top = viewport.convertToPdfPoint(bbox.x0, base(bbox.x0) - height);
      words.push({ text: text.trim(), x: start[0], y: start[1], angle: Math.atan2(end[1] - start[1], end[0] - start[0]), width: Math.hypot(end[0] - start[0], end[1] - start[1]), size: Math.hypot(top[0] - start[0], top[1] - start[1]) });
    }
  }
  return words;
}
