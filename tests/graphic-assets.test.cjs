const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const {readGraphic} = require('../electron/graphics.cjs');

function context() {
  const value={Uint8Array,DataView,Map,WeakMap,Set,btoa,atob,console};
  vm.createContext(value);
  vm.runInContext(require('node:fs').readFileSync(path.join(__dirname,'../public/modules/08-image-preview.js'),'utf8'),value);
  return value;
}
test('1-bit BMP encoding preserves top/bottom rows, bit order, palette and DWORD padding',async()=>{
  const api=context();
  const pixels=new Uint8ClampedArray(9*2*4).fill(255);
  for(const [x,y] of [[0,0],[8,0],[4,1]]) pixels[(y*9+x)*4]=0;
  const bytes=api.encodeGraphicBmp({width:9,height:2,getContext:()=>({getImageData:()=>({data:pixels})})});
  assert.equal(bytes.length,70);
  const view=new DataView(bytes.buffer);assert.equal(view.getUint32(10,true),62);
  assert.equal(view.getInt32(18,true),9);assert.equal(view.getInt32(22,true),2);
  assert.equal(bytes[62],0xf7);assert.equal(bytes[63],0x80);
  assert.equal(bytes[66],0x7f);assert.equal(bytes[67],0);
  const source='##ASCII##'+Buffer.from(bytes).toString('hex').toUpperCase();
  const asset=await api.requestGraphicAsset(source);
  assert.deepEqual(Buffer.from(asset.dataUrl.split(',')[1],'base64'),Buffer.from(bytes));
});
test('embedded image decoder rejects truncated, odd, non-BMP and invalid hexadecimal payloads',async()=>{
  const api=context();
  for(const value of ['##ASCII##','##ASCII##0','##ASCII##GG','##ASCII##0011'])await assert.rejects(api.requestGraphicAsset(value));
});
test('local bridge limits reading to actual local image files',async t=>{
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'glyph-graphics-'));
  t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const api=context();const pixels=new Uint8ClampedArray(4).fill(255);
  const bytes=api.encodeGraphicBmp({width:1,height:1,getContext:()=>({getImageData:()=>({data:pixels})})});
  const file=path.join(directory,'image.bmp');await fs.writeFile(file,bytes);
  assert.match((await readGraphic({sourcePath:file})).dataUrl,/^data:image\/bmp;base64,Qk/);
  const fake=path.join(directory,'text.png');await fs.writeFile(fake,'not an image');
  await assert.rejects(readGraphic({sourcePath:fake}),/Unsupported image/);
  for(const invalid of ['relative.bmp','https://example.com/image.bmp','\\\\server\\share\\image.bmp',path.join(directory,'text.txt')]){
    await assert.rejects(readGraphic({sourcePath:invalid}),/local BMP/);
  }
});
