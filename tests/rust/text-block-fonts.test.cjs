const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const zlib=require('node:zlib');
const {createRustRuntime}=require('../../electron/rust-runtime.cjs');
const fixtures=path.join(__dirname,'../fixtures/text-block');
// Decode the frozen 1bpp native oracle and the RGBA runtime raster without
// converting through a browser, interpolating pixels, or comparing PNG bytes.
function mask(bytes) {
  let width,height,depth,color,palette;const chunks=[];
  for(let offset=8;offset<bytes.length;) {
    const size=bytes.readUInt32BE(offset),type=bytes.toString('ascii',offset+4,offset+8),data=bytes.subarray(offset+8,offset+8+size);
    if(type==='IHDR'){width=data.readUInt32BE(0);height=data.readUInt32BE(4);depth=data[8];color=data[9];assert.equal(data[12],0);}
    if(type==='PLTE')palette=data;
    if(type==='IDAT')chunks.push(data);
    offset+=size+12;
  }
  assert.ok((color===3&&depth===1)||(color===6&&depth===8));
  const stride=color===6?width*4:Math.ceil(width/8),bpp=color===6?4:1;
  const encoded=zlib.inflateSync(Buffer.concat(chunks)),raw=Buffer.alloc(stride*height);
  const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
  for(let y=0;y<height;y++)for(let x=0;x<stride;x++) {
    const filter=encoded[y*(stride+1)],a=x>=bpp?raw[y*stride+x-bpp]:0,b=y?raw[(y-1)*stride+x]:0,c=y&&x>=bpp?raw[(y-1)*stride+x-bpp]:0;
    raw[y*stride+x]=(encoded[y*(stride+1)+1+x]+[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][filter])&255;
  }
  const pixels=Buffer.alloc(width*height);
  for(let y=0;y<height;y++)for(let x=0;x<width;x++) {
    if(color===6){const i=y*stride+x*4;pixels[y*width+x]=raw[i+3]>0&&raw[i]<128?1:0;}
    else {const index=(raw[y*stride+(x>>3)]>>(7-(x&7)))&1;pixels[y*width+x]=palette[index*3]<128?1:0;}
  }
  return {width,height,pixels};
}
function rotate(source,angle) {
  if(!angle)return source;
  const width=angle===180?source.width:source.height,height=angle===180?source.height:source.width,pixels=Buffer.alloc(width*height);
  for(let y=0;y<source.height;y++)for(let x=0;x<source.width;x++) {
    const dx=angle===90?source.height-y-1:angle===180?source.width-x-1:y;
    const dy=angle===90?x:angle===180?source.height-y-1:source.width-x-1;
    pixels[dy*width+dx]=source.pixels[y*source.width+x];
  }
  return {width,height,pixels};
}
test('ComplexText matches the installed CLARiSOFT block oracle at every printer pixel',{skip:process.platform!=='win32'},async(t)=>{
  const runtime=createRustRuntime();t.after(()=>runtime.dispose());
  const cases=JSON.parse(fs.readFileSync(path.join(fixtures,'cases.json'),'utf8').replace(/^\uFEFF/,''));
  for(const c of cases) {
    const result=await runtime.call('fonts.render',{text:c.text,face:c.face||'Arial',pitch:c.pitch,bold:!!c.bold,italic:!!c.italic,xMag:c.xmag||100,
      xRes:1200,yRes:1200,block:{width:c.w,height:c.h,minFontSize:c.min,justification:c.justify,hyphenation:!!c.hyph}});
    const expected=mask(fs.readFileSync(path.join(fixtures,c.name+'.png'))),actual=rotate(mask(Buffer.from(result.dataUrl.split(',')[1],'base64')),c.angle||0);
    assert.deepEqual(actual,expected,c.name);
    assert.equal(result.width,Math.floor(Math.fround(c.w*Math.fround(.12))+.5)),assert.equal(result.height,Math.floor(Math.fround(c.h*Math.fround(.12))+.5));
    if(c.name==='sample'){assert.equal(result.actualFontHeight,35);assert.equal(result.fontHeight,40);assert.equal(result.layoutHeight,240);assert.equal(result.overflow,false);assert.ok(result.outlinePath.length>100);}
    if(c.name==='min-overflow')assert.equal(result.overflow,true);
    if(!result.trueType)assert.equal(result.outlinePath,null);
  }
  assert.equal(cases.length,23);
});
test('Text block dimensions are validated and the renderer survives rejected requests',{skip:process.platform!=='win32'},async(t)=>{
 const runtime=createRustRuntime();t.after(()=>runtime.dispose());
 for(const block of [[],{width:0},{height:-1},{width:2000000},{minFontSize:0},{justification:4},{width:1000000,height:1000000}])
  await assert.rejects(runtime.call('fonts.render',{text:'Block',block}));
 const result=await runtime.call('fonts.render',{text:'Block',block:{width:1200,height:1500}});
 assert.equal(result.width,144);assert.equal(result.height,180);
});
