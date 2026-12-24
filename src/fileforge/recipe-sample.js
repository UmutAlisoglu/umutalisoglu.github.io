import { PDFDocument } from 'pdf-lib';

const encode = (canvas, quality) => new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('This browser could not prepare the sample.')), 'image/jpeg', quality));

// A small EXIF block with a public place in Berlin, so the GPS step has something to remove.
function withLocation(jpeg) {
  const tiff = new Uint8Array(140), view = new DataView(tiff.buffer);
  const entry = (at, tag, type, count, value) => { view.setUint16(at, tag, true); view.setUint16(at + 2, type, true); view.setUint32(at + 4, count, true); view.setUint32(at + 8, value, true); };
  tiff.set([73, 73, 42, 0, 8]); view.setUint16(8, 1, true); entry(10, 0x8825, 4, 1, 26);
  view.setUint16(26, 4, true); entry(28, 1, 2, 2, 78); entry(40, 2, 5, 3, 92); entry(52, 3, 2, 2, 69); entry(64, 4, 5, 3, 116);
  [52, 30, 59, 13, 22, 40].forEach((value, index) => { view.setUint32(92 + index * 8, value, true); view.setUint32(96 + index * 8, 1, true); });
  const head = new Uint8Array([255, 225, 0, tiff.length + 8, 69, 120, 105, 102, 0, 0]);
  return new Blob([jpeg.slice(0, 2), head, tiff, jpeg.slice(2)], { type: 'image/jpeg' });
}

export async function sampleFolder() {
  const canvas = document.createElement('canvas'), context = canvas.getContext('2d');
  try {
    const response = await fetch('/assets/demos/headphones.png');
    if (!response.ok) throw new Error('The sample could not be loaded. Check your connection.');
    const picture = await createImageBitmap(await response.blob());
    const photos = [];
    for (const [name, colour] of [['desk.jpg', '#d9e3ee'], ['window.jpg', '#eadfce']]) {
      canvas.width = 3000; canvas.height = 2250; context.fillStyle = colour; context.fillRect(0, 0, 3000, 2250);
      const scale = Math.min(2600 / picture.width, 1950 / picture.height), width = picture.width * scale, height = picture.height * scale;
      context.drawImage(picture, (3000 - width) / 2, (2250 - height) / 2, width, height);
      photos.push([`Sample folder/Photos/${name}`, withLocation(await encode(canvas, .95)), 'image/jpeg']);
    }
    picture.close();
    // A page that was scanned slightly crooked: only pixels, no text.
    canvas.width = 1654; canvas.height = 2339; context.fillStyle = '#f7f5ef'; context.fillRect(0, 0, 1654, 2339);
    context.save(); context.rotate(.008); context.fillStyle = '#2b2b2b'; context.font = 'bold 58px Arial, sans-serif'; context.fillText('Invoice 2026-114', 170, 260);
    context.font = '34px Arial, sans-serif';
    ['Workshop chair, oak', 'Delivery to the second floor', 'Payment within fourteen days', '', 'Total amount: 248.50 EUR', '', 'Thank you for your order.'].forEach((line, index) => context.fillText(line, 170, 420 + index * 74));
    context.restore();
    const document_ = await PDFDocument.create(), page = document_.addPage([595.28, 841.89]);
    page.drawImage(await document_.embedJpg(await (await encode(canvas, .9)).arrayBuffer()), { x: 0, y: 0, width: 595.28, height: 841.89 });
    const files = [...photos, ['Sample folder/Scans/invoice.pdf', await document_.save(), 'application/pdf']];
    return files.map(([path, data, type]) => ({ path, file: new File([data], path.split('/').pop(), { type }) }));
  } finally { canvas.width = canvas.height = 1; }
}
