import test from 'node:test';
import assert from 'node:assert/strict';
import { compactNumber, minifyContent, deflate, inflate } from '../src/fileforge/pdf-streams.js';

const enc = text => new TextEncoder().encode(text), dec = bytes => bytes && Buffer.from(bytes).toString('latin1');

test('numbers lose padding but keep visible precision and tiny scale factors', () => {
  assert.equal(compactNumber('123.456789'), '123.457');
  assert.equal(compactNumber('0.500000'), '.5');
  assert.equal(compactNumber('-0.000'), '0');
  assert.equal(compactNumber('0.0001234567'), '.0001234567');
  assert.equal(compactNumber('0.123456789'), '.123457');
  assert.equal(compactNumber('1200'), '1200');
});

test('content minifier keeps strings, names and dictionaries intact', () => {
  const out = dec(minifyContent(enc('q 1.000000 0 0 1.000000 0 0 cm\n/OC <</MCID 0 >> BDC BT /F1 12.0 Tf (A (b) \\) 2.50) Tj [ (A) -120.000 (B) ] TJ <48 65> Tj ET % note\nEMC Q')));
  assert.equal(out, 'q 1 0 0 1 0 0 cm/OC<</MCID 0>>BDC BT/F1 12 Tf(A (b) \\) 2.50)Tj[(A)-120(B)]TJ<4865>Tj ET\nEMC Q');
});

test('inline images are left alone', () => assert.equal(minifyContent(enc('q BI /W 1 /H 1 ID x EI Q 1.000 0 m')), null));

test('deflate round trip', async () => assert.equal(dec(await inflate(await deflate(enc('0 0 m 10 10 l S')))), '0 0 m 10 10 l S'));
