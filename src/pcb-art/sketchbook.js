import { fabricationFiles } from './core.js';
import { zipSync, strToU8 } from 'fflate';

function exportSketchGerbers(cells, columns, rows) {
  // One canvas unit represents 0.1 mm. Each 1.3 mm pad has a 0.2 mm copper gap.
  const width = 840, height = 510;
  const copper = new Uint8Array(width * height);
  const opening = new Uint8Array(copper.length);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (!cells[row * columns + column]) continue;
      const left = 60 + column * 15, top = 64 + row * 15;
      for (let y = top; y < top + 13; y++) {
        copper.fill(1, y * width + left, y * width + left + 13);
        // Mask-defined pads leave 0.1 mm of mask over each copper edge.
        if (y > top && y < top + 12) opening.fill(1, y * width + left + 1, y * width + left + 12);
      }
    }
  }
  const holes = [2.6,81.4].flatMap(x => [2.6,48.4].map(y => ({x,y,d:1.6})));
  const geometry = {width:84,height:51,shape:'rounded',radius:1.2,holes};
  const notes = 'Copper Sketchbook\n84 x 51 mm decorative two-layer board, 1.2 mm corner radius. Four 1.6 mm non-plated holes. Artwork on the front. Blank back.\nBlue solder mask and ENIG finish approximate the preview. Colour and finish are order options. Inspect the layer alignment and holes in your board maker\'s viewer before ordering.\n';
  const {files} = fabricationFiles({width,height,copper,opening,silk:new Uint8Array(copper.length)},geometry,0.1,{name:'copper-sketch',notes});
  const entries = Object.entries(files).map(([name,text]) => [name,strToU8(text)]);
  return zipSync(Object.fromEntries(entries),{level:6});
};


const board=document.querySelector('#board'),ctx=board.getContext('2d');
const cols=48,rows=24,pitch=15,left=60,topY=64;
const pixels=new Uint8Array(cols*rows),history=[];
let cursor=[24,12],focused=false,stroke=null;
const undo=document.querySelector('#undo'),preset=document.querySelector('#preset');
function snapshot(){history.push({pixels:pixels.slice(),preset:preset.dataset.active});if(history.length>60)history.shift();undo.disabled=false}
function mark(x,y,value=1){if(x>=0&&x<cols&&y>=0&&y<rows)pixels[y*cols+x]=value}
function line(x,y,endX,endY,value=1){const steps=Math.max(Math.abs(endX-x),Math.abs(endY-y),1);for(let t=0;t<=steps;t++)mark(Math.round(x+(endX-x)*t/steps),Math.round(y+(endY-y)*t/steps),value)}
function loadPreset(name){
 pixels.fill(0);preset.dataset.active=name;
 if(name==='Mountain'){
  for(let x=2;x<46;x++){const y=Math.round(Math.min(20,7+Math.abs(x-16)*.87,10+Math.abs(x-34)*.83));mark(x,y);if(x%2===0)line(x,y+3,x,22)}
  for(let y=2;y<12;y++)for(let x=23;x<36;x++)if((x-29)**2+(y-6)**2<18)mark(x,y);
  [[5,3],[8,7],[20,3],[38,5],[42,8]].forEach(([x,y])=>mark(x,y));
 }
 if(name==='Wave')for(let k=0;k<4;k++)for(let x=2;x<46;x++)mark(x,Math.round(7+3*k+4*Math.sin(x/6+k/2)));
 draw()
}
function draw(){
 ctx.fillStyle='#2a56d6';ctx.fillRect(0,0,840,510);

 for(const x of [26,814])for(const y of [26,484]){ctx.beginPath();ctx.arc(x,y,8,0,Math.PI*2);ctx.fillStyle='#173aa0';ctx.fill()}
 for(let y=0;y<rows;y++)for(let x=0;x<cols;x++){
   const filled=pixels[y*cols+x];
   ctx.fillStyle=filled?'#ffc68f':'#4b72e4';
   if(filled)ctx.fillRect(left+x*pitch+1,topY+y*pitch+1,11,11);
   else ctx.fillRect(left+x*pitch+6,topY+y*pitch+6,2,2);
 }
 const blank=!pixels.some(Boolean);
 const save=document.querySelector('#save');
 save.disabled=blank;
 save.title=blank?'Draw a pixel to enable export':'Download fabrication layers and drill file';
 document.querySelector('#status').textContent=blank?'Draw a pixel to enable export.':'';
 if(focused){ctx.strokeStyle='white';ctx.lineWidth=3;ctx.strokeRect(left+cursor[0]*pitch-1,topY+cursor[1]*pitch-1,16,16)}
}
function position(e){const r=board.getBoundingClientRect();return [Math.floor(((e.clientX-r.left)*840/r.width-left)/pitch),Math.floor(((e.clientY-r.top)*510/r.height-topY)/pitch)]}
function inside([x,y]){return x>=0&&x<cols&&y>=0&&y<rows}
board.onpointerdown=e=>{const p=position(e);if(!inside(p)||stroke)return;board.setPointerCapture(e.pointerId);snapshot();stroke={id:e.pointerId,p,value:1-pixels[p[1]*cols+p[0]]};focused=false;mark(...p,stroke.value);draw()};
board.onpointermove=e=>{if(stroke?.id!==e.pointerId)return;const p=position(e);if(inside(p)){if(stroke.p)line(...stroke.p,...p,stroke.value);else mark(...p,stroke.value);stroke.p=p;draw()}else stroke.p=null};
board.onlostpointercapture=()=>stroke=null;
board.onfocus=()=>{focused=true;draw()};board.onblur=()=>{focused=false;draw()};
board.onkeydown=e=>{const moves={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};if(!moves[e.key]&&e.key!==' ')return;e.preventDefault();focused=true;if(e.key===' '){snapshot();pixels[cursor[1]*cols+cursor[0]]^=1}else{const [dx,dy]=moves[e.key];cursor=[Math.min(cols-1,Math.max(0,cursor[0]+dx)),Math.min(rows-1,Math.max(0,cursor[1]+dy))]}draw()};
preset.onchange=()=>{snapshot();loadPreset(preset.value)};
undo.onclick=()=>{const old=history.pop();if(!old)return;pixels.set(old.pixels);preset.value=preset.dataset.active=old.preset;undo.disabled=!history.length;draw()};
document.querySelector('#save').onclick=()=>{
  if (!pixels.some(Boolean)) return;
  const bytes=exportSketchGerbers(pixels,cols,rows);
  const url=URL.createObjectURL(new Blob([bytes],{type:'application/zip'}));
  const link=document.createElement('a');
  link.href=url;
  link.download='copper-sketch-gerbers.zip';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
  document.querySelector('#status').textContent='Exported the board layers, drill file and order notes.';
};
loadPreset('Mountain')
