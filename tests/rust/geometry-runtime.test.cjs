const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const plain = value => JSON.parse(JSON.stringify(value));
async function engine() {
  const host = vm.createContext({ Response, TextEncoder, TextDecoder, WebAssembly });
  vm.runInContext(fs.readFileSync(path.join(root,'public/modules/rust-core.js'),'utf8'), host);
  return host.createGlyphRust(fs.readFileSync(path.join(root,'public/native/glyph_core.wasm')));
}
function context(glyphRust) {
  const ctx = vm.createContext({ glyphRust, ALIGNMENT_SNAP_THRESHOLD_PX:6, SNAP_MM:0.1, elToggleSnap:{checked:true},
    mmToPx:v=>v*12,pxToMm:v=>v/12,mmToInternal:v=>Math.round(v*100),
    normalizeOrientation:v=>[0,90,180,270].includes(Number(v))?Number(v):0 });
  vm.runInContext(fs.readFileSync(path.join(root,'public/modules/08-image-preview.js'),'utf8'),ctx);
  vm.runInContext(fs.readFileSync(path.join(root,'public/modules/30-rendering.js'),'utf8'),ctx);
  const inputs=fs.readFileSync(path.join(root,'public/modules/50-inputs.js'),'utf8');
  vm.runInContext(inputs.slice(0,inputs.indexOf('function clearAlignmentGuides')),ctx);
  if(glyphRust) vm.runInContext(fs.readFileSync(path.join(root,'public/modules/rust-geometry-adapter.js'),'utf8'),ctx);
  return ctx;
}
test('actual Rust geometry preserves rotations, movement limits, group offsets and snap ties',async()=>{
  const before=context(),after=context(await engine());
  for (const invalid of [NaN, Infinity, -Infinity, undefined]) for (const key of ['x','y','w','h']) {
    const bounds = { x:0, y:0, w:10, h:10, [key]:invalid }, area = { x:0, y:0, w:100, h:100 };
    assert.equal(after.isBoundsInsideArea(bounds, area), before.isBoundsInsideArea(bounds, area), 'non-finite bounds ' + key);
    assert.equal(after.isBoundsInsideArea(area, bounds), before.isBoundsInsideArea(area, bounds), 'non-finite area ' + key);
  }
  for(const orientation of [0,90,180,270]) for(const x of [-150.5,0,15,119.9999,1300]) for(const y of [-8.5,0,3,600]) {
    const fields=[{printed:true,orientation,geom:{x,y,w:400,h:100}},{printed:true,orientation:0,geom:{x:700,y:10,w:60,h:40}},{printed:false,geom:{x:-1000,y:-1000,w:50,h:40}}];
    const area={x:0,y:0,w:1200,h:500};
    for(const [method,args] of [
      ['getFieldNominalBoundsInternal',[fields[0]]],
      ['transformLocalBoundsForOrientationInternal',[{x:-12,y:25,w:100,h:40},400,100,orientation]],
      ['constrainFieldPositionInternal',[fields[0],x,y,area]],
      ['getFieldsRenderedUnionInternal',[fields]],
      ['constrainFieldsMovementDeltaInternal',[fields,x,y,area]],
      ['snapPoint',[x,y]],['pxGeomToInternal',[x,y,400,100]],
      ['findClosestAlignmentSnap',[{x,y,width:200,height:100},[{x:0,y:0,width:200,height:100},{x:240,y:100,width:80,height:20}],'x']],
      ['findClosestAlignmentSnap',[{x,y,width:200,height:100},[{x:0,y:0,width:200,height:100}],'y']],
    ]) assert.deepEqual(plain(after[method](...args)),plain(before[method](...args)),`${method} ${x} ${y} ${orientation}`);
  }
});
test('existing movement and printable bounds contracts with Rust geometry',async t=>{
  const glyphRust=await engine(),adapter=fs.readFileSync(path.join(root,'public/modules/rust-geometry-adapter.js'),'utf8');
  const wrapped=Object.create(vm);
  wrapped.runInContext=(source,ctx,options)=>{const result=vm.runInContext(source,ctx,options);if(source.includes('function constrainFieldsMovementDeltaInternal')){ctx.glyphRust=glyphRust;vm.runInContext(adapter,ctx);}return result;};
  const filename=path.join(root,'tests/field-geometry.test.cjs'),original=require('node:module').createRequire(filename),pending=[];
  const load=name=>name==='node:vm'?wrapped:name==='node:test'?(name,fn)=>pending.push([name,fn]):original(name);
  vm.compileFunction(fs.readFileSync(filename,'utf8'),['require','__dirname','__filename'],{filename})(load,path.dirname(filename),filename);
  for(const [name,fn]of pending) await t.test(name,fn);
});
