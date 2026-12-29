import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { PDFDocument, PDFRawStream } from 'pdf-lib';
import { encodeGrayJPEG, imageKind, jpegChannels, unfilterRows } from '../src/fileforge/pdf-photos.js';

const gray = (width, height) => Uint8Array.from({ length: width * height }, (_, i) => (Math.sin(i % width / 9) + Math.cos(Math.floor(i / width) / 7)) * 60 + 128);
test('greyscale JPEGs are valid one-channel files whose size follows quality', () => {
  const small = encodeGrayJPEG(gray(203, 117), 203, 117, .5), large = encodeGrayJPEG(gray(203, 117), 203, 117, .85);
  assert.equal(jpegChannels(small), 1); assert.ok(small.length < large.length);
  assert.deepEqual([...small.slice(-2)], [0xff, 0xd9]);
  if (process.env.GRAY_JPEG) writeFileSync(process.env.GRAY_JPEG, large);
});
test('PNG row filters are undone', () => {
  // Rows: none, sub, up, average, Paeth.
  const rows = [[0, 10, 20, 30], [1, 10, 10, 10], [2, 1, 1, 1], [3, 5, 5, 5], [4, 1, 1, 1]].flat();
  assert.deepEqual([...unfilterRows(Uint8Array.from(rows), 3, 5, 1)], [10, 20, 30, 10, 20, 30, 11, 21, 31, 10, 20, 30, 11, 21, 31]);
});
test('grey, RGB and profiled pictures can shrink; CMYK, masks and mislabelled ones are left alone', async () => {
  const { context } = await PDFDocument.create(), jpeg = encodeGrayJPEG(gray(16, 16), 16, 16, .8);
  const kind = (entries, bytes = jpeg) => imageKind(context, PDFRawStream.of(context.obj({ BitsPerComponent: 8, Filter: 'DCTDecode', ColorSpace: 'DeviceGray', ...entries }), bytes).dict, bytes);
  const profile = N => context.register(PDFRawStream.of(context.obj({ N }), new Uint8Array(4)));
  assert.deepEqual(kind({}), { format: 'jpeg', channels: 1 });
  assert.deepEqual(kind({ ColorSpace: ['ICCBased', profile(1)] }), { format: 'jpeg', channels: 1 });
  assert.deepEqual(kind({ Filter: 'FlateDecode', ColorSpace: ['ICCBased', profile(3)] }), { format: 'samples', channels: 3 });
  for (const entries of [{ ColorSpace: 'DeviceRGB' }, { ColorSpace: 'DeviceCMYK' }, { ColorSpace: ['ICCBased', profile(4)] }, { BitsPerComponent: 1 }, { ImageMask: true }, { Filter: 'JPXDecode' }]) assert.equal(kind(entries), null, JSON.stringify(entries));
});
