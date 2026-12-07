const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const { loadProductionGenerator } = require('../../scripts/generate-glyph-reference-case.cjs');
const source = name => fs.readFileSync(path.join(root, 'public/modules', name), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
let ready;
function rust() { return ready ||= (async () => { const host = vm.createContext({ Response, TextEncoder, TextDecoder, WebAssembly }); vm.runInContext(source('rust-core.js'), host); return host.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm'))); })(); }
function inputStub() {
  const handlers = new Map();
  return { className:'', type:'', value:'', step:'', min:'', max:'', placeholder:'',
    addEventListener(name, callback) { if (!handlers.has(name)) handlers.set(name, []); handlers.get(name).push(callback); },
    setAttribute() {},
    fire(name, value) { if (value !== undefined) this.value = value; for (const callback of handlers.get(name) || []) callback({ target: this }); },
    snapshot() { return { className:this.className, type:this.type, value:this.value, step:this.step, min:this.min, max:this.max, placeholder:this.placeholder }; }
  };
}
function context(glyphRust) {
  let ctx; const run = vm.runInContext;
  vm.runInContext = (code, context, ...args) => { ctx = context; return run(code, context, ...args); };
  try { loadProductionGenerator(); } finally { vm.runInContext = run; }
  vm.runInContext(source('50-inputs.js'), ctx);
  vm.runInContext('globalThis.editorState=state;', ctx);
  ctx.document.createElement = inputStub;
  ctx.scheduleEnhanceNumberControl = () => {};
  ctx.events = [];
  ctx.pushHistory = () => ctx.events.push(['history']);
  ctx.renderObjects = () => ctx.events.push(['objects']);
  ctx.renderUI = () => ctx.events.push(['ui']);
  ctx.renderSelectionPanels = () => ctx.events.push(['panels']);
  ctx.getEffectiveTextFontFamily = field => field.text?.face || 'Arial';
  ctx.applyTextPitchChange = (field, pitch) => { field.text.pitch = pitch; field.geom.h = pitch * 100; ctx.events.push(['pitch', field.name, pitch]); };
  if (glyphRust) {
    ctx.glyphRust = glyphRust;
    for (const name of ['rust-clst-adapter.js','rust-ciff-adapter.js','rust-editor-adapter.js','rust-dynamic-adapter.js','rust-dm-editor-adapter.js','rust-creation-adapter.js']) vm.runInContext(source(name), ctx);
  }
  return ctx;
}
function numberRun(ctx, initial, options, events) {
  const emitted = [], input = ctx.inputNumber(initial, value => emitted.push(value), options);
  const records = [{ input: input.snapshot(), emitted: emitted.slice() }];
  for (const [event, raw] of events) { input.fire(event, raw); records.push({ input:input.snapshot(), emitted:emitted.slice() }); }
  return records;
}
test('Rust number controls preserve live/commit validation, rounding, fallback and duplicate event semantics', async () => {
  const before=context(), after=context(await rust());
  const events = ['',' ','01','1.0','2.5','-2.5','-0.1','-0.5','-0','0','0x10','0b101','0o20','1e2','1e-2','bad','Infinity','inf','NaN','9007199254740991','4503599627370497','\ufeff7\ufeff'].flatMap(raw=>[['input',raw],['change',raw],['change',raw]]);
  for (const initial of [undefined,null,0,8,'bad',NaN,Infinity,-Infinity,-0]) for (const options of [{},{live:true},{live:true,integer:true},{live:true,min:3,max:500,integer:true},{live:true,min:'0',max:'10',step:2},{live:true,min:NaN,max:100},{live:true,min:0,max:-0},{live:true,min:-0,max:0},{live:true,min:-Infinity,max:Infinity},{live:true,min:Infinity,max:NaN}]) {
    assert.deepEqual(numberRun(after,initial,options,events),numberRun(before,initial,options,events),JSON.stringify({initial,options}));
  }
});
test('Rust maximum-character controls accept positive integers and restore the latest valid value', async()=>{
  const before=context(),after=context(await rust());
  for(const initial of [undefined,null,0,-0,13,'13',-1,1.5,9007199254740991,9007199254740992,NaN,Infinity,-Infinity])
    for(const max of [undefined,4096]){
    const run=ctx=>{ const emitted=[],input=ctx.inputMaxCharacters(initial,value=>emitted.push(value),max); const results=[{input:input.snapshot(),emitted:emitted.slice()}];
      for(const raw of ['', ' ', '13', '0x10', '0b11', '-1', '-0','1.2','bad','1e20','4097','2147483648','9007199254740991','9007199254740992','\ufeff7\ufeff']) { input.fire('change',raw);results.push({input:input.snapshot(),emitted:emitted.slice()}); } return results; };
    assert.deepEqual(run(after),run(before),String(initial));
  }
  const applied = [];
  const input = after.inputMaxCharacters(32, value => applied.push(value), 4096);
  for (const raw of ['16', '', '0', '-3', '4.5', '4097']) input.fire('change', raw);
  assert.deepEqual(applied, [16]);
  assert.equal(input.value, '16');
  assert.equal(input.min, '1');
  assert.equal(input.max, '4096');
});
function fields(values,key){return values.map((value,index)=>({name:`F${index}`,fldType:'FixedText',text:{[key]:value},geom:{x:0,y:0,w:500,h:392}}));}
function groupRun(ctx,method,sourceFields,native) {
  ctx.events.length=0;ctx.glyphFonts=native?{render(){}}:undefined;
  const targets=structuredClone(sourceFields), identities=targets.map(field=>field.text), input=ctx[method](targets);
  const records=[{input:input.snapshot(),fields:plain(targets),events:plain(ctx.events)}];
  for(const [event,raw] of [['input','100'],['change','100'],['input','12'],['input','13'],['change','13'],['input','14'],['blur'],['input','15'],['input','bad'],['change','bad'],['input','0'],['change','0'],['input','501'],['change','501']]) {
    input.fire(event,raw);records.push({input:input.snapshot(),fields:plain(targets),events:plain(ctx.events)});
    targets.forEach((field,index)=>assert.equal(field.text,identities[index]));
  }
  return records;
}
test('Rust group font controls preserve mixed states, edit-session history, dirty flags and text identities',async()=>{
  const before=context(),after=context(await rust());
  for(const native of [false,true]) {
    for(const values of [[10],[10,10],[8,12],[null,3],['10',10],[NaN,NaN]])assert.deepEqual(groupRun(after,'createMultiFontSizeInput',fields(values,'pitch'),native),groupRun(before,'createMultiFontSizeInput',fields(values,'pitch'),native),`pitch ${values}`);
    for(const values of [[100],[100,100],[20,200],[null,100],['100',100],[NaN,NaN],[Infinity,Infinity],[-0,0]])assert.deepEqual(groupRun(after,'createMultiXMagInput',fields(values,'xMag'),native),groupRun(before,'createMultiXMagInput',fields(values,'xMag'),native),`xMag ${values}`);
  }
});
test('Rust group font changes preserve target filtering, no-ops, source pitches and view effects',async()=>{
  const before=context(),after=context(await rust());
  const sourceFields=[{name:'A',fldType:'FixedText',text:{pitch:8,face:'Arial',bold:false},geom:{h:392}},{name:'B',fldType:'DateText',text:{face:'Tahoma',italic:true},geom:{h:392}},{name:'C',fldType:'Barcode',text:{pitch:20},geom:{h:392}},{name:'D',fldType:'Graphic',geom:{h:392}},{name:'E',fldType:'FixedText',text:{pitch:null,face:'Arial'},geom:{h:392}}];
  for(const native of [false,true])for(const change of [{},{bold:false},{italic:true},{bold:true,italic:false},{face:'Arial'},{face:'Tahoma'},{face:'',bold:1}])for(const source of [[],sourceFields.slice(2,4),sourceFields]) {
    const run=ctx=>{ctx.events.length=0;ctx.glyphFonts=native?{render(){}}:undefined;ctx.editorState.subImage={usedSizeDirty:false};const targets=structuredClone(source),identities=targets.map(field=>field.text);const result=ctx.applyTextFontChange(targets,change);targets.forEach((field,index)=>assert.equal(field.text,identities[index]));return plain({result,fields:targets,events:ctx.events,subImage:ctx.editorState.subImage});};
    assert.deepEqual(run(after),run(before),JSON.stringify({native,change}));
  }
});
