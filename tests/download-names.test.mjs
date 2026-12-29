import test from 'node:test';
import assert from 'node:assert/strict';
import { resultName, downloadName, batchNames } from '../src/fileforge/shared.js';
test('results carry the visitor’s own file name, with a note only where it would clash with the original', () => {
  assert.equal(resultName('Angebot.xlsx','pdf'),'Angebot.pdf');
  assert.equal(resultName('photo.JPEG','jpg','converted'),'photo-converted.jpg');
  assert.equal(resultName('photo-converted.jpg','jpg','converted'),'photo-converted.jpg');
  assert.equal(resultName('clip.mov','mp4','compressed',true),'clip-compressed.mp4');
  assert.equal(resultName('portrait-fileforge-fileforge.png','pdf'),'portrait.pdf');
  assert.deepEqual(batchNames([{name:'portrait.png'},{name:'portrait-fileforge.png'},{name:'PORTRAIT.png'}],'jpg'),['portrait.jpg','portrait-2.jpg','PORTRAIT-3.jpg']);
});
test('custom download names keep the actual format and reject unsafe Windows stems',()=>{
  assert.equal(downloadName('My cropped photo','source.png'),'My cropped photo.png');
  assert.equal(downloadName('resume.v2','source.pdf'),'resume.v2.pdf');
  assert.equal(downloadName('..\\secret/report:*?','source.png'),'_secret_report___.png');
  assert.equal(downloadName('CON','source.webp'),'file_CON.webp');
  assert.equal(downloadName(' . . ','source.svg'),'source.svg');
  assert.equal(downloadName('Türkçe Größe','source.txt'),'Türkçe Größe.txt');
});
