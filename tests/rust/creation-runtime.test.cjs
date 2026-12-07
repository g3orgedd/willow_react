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
function context(glyphRust) {
  let ctx; const run = vm.runInContext;
  vm.runInContext = (code, context, ...args) => { ctx = context; return run(code, context, ...args); };
  try { loadProductionGenerator(); } finally { vm.runInContext = run; }
  const input = source('50-inputs.js'); vm.runInContext(input.slice(input.indexOf('function normalizeTimeFormat')), ctx);
  vm.runInContext(`globalThis.editorState=state;globalThis.editorHistory=history;globalThis.presets=TEXT_FIELD_PRESETS;
    { const Clock=Date;Date=class extends Clock{constructor(...args){super(...(args.length?args:[2024,0,31,12,30]));}}; }`, ctx);
  ctx.events = []; ctx.height = 3000; ctx.width = 5333; ctx.rejectAllocation = false;
  ctx.getCanvasInternalWidth = () => ctx.width; ctx.getCanvasInternalHeight = () => ctx.height;
  ctx.getAutoHiddenFieldGeom = field => ctx.rejectAllocation ? null : { ...field.geom, x: 5500, y: ctx.editorState.fields.length * 500 };
  ctx.constrainFieldPositionInternal = (_field, x, y) => ({ x: Math.max(0, Math.min(5000, x)), y: Math.max(0, Math.min(2500, y)) });
  ctx.renderAll = () => ctx.events.push(['render']);
  ctx.pushHistory = () => { ctx.events.push(['history']); ctx.editorHistory.undo.push('snapshot'); };
  ctx.updateUndoRedoButtons = () => ctx.events.push(['undoButtons']);
  ctx.activateInspectorTab = name => ctx.events.push(['inspector', name]);
  ctx.selectField = name => { ctx.editorState.selectedName = name; ctx.events.push(['select', name]); };
  ctx.setSelectedNames = (names, primary) => { ctx.editorState.selectedNames = names; ctx.editorState.selectedName = primary ?? names[0] ?? null; ctx.events.push(['selection', plain(names), primary]); };
  ctx.openNotificationModal = (...args) => ctx.events.push(['notification', ...args]);
  ctx.appLogger.action = (...args) => ctx.events.push(['action', ...args]);
  ctx.appLogger.state = (...args) => ctx.events.push(['state', ...args]);
  if (glyphRust) {
    ctx.glyphRust = glyphRust;
    for (const name of ['rust-clst-adapter.js', 'rust-ciff-adapter.js', 'rust-editor-adapter.js', 'rust-dynamic-adapter.js', 'rust-dm-editor-adapter.js', 'rust-creation-adapter.js']) vm.runInContext(source(name), ctx);
  }
  return ctx;
}
function reset(ctx, fields = []) {
  const state = ctx.editorState;
  state.xmlDoc = {}; state.fields = plain(fields); state.fieldByName = new Map(state.fields.map(f => [f.name, f]));
  state.dateOffsets = []; state.dateOffsetsLoaded = false; state.dateOffsetsDirty = false; state.selectedNames = []; state.selectedName = null;
  state.validation = { invalidPrintableFieldNames: [], invalidHardwareFieldNames: [], structuralErrors: [] };
  ctx.events.length = 0; ctx.editorHistory.undo = []; ctx.rejectAllocation = false;
}
function snapshot(ctx) { const s=ctx.editorState; return plain({ fields:s.fields, offsets:s.dateOffsets, loaded:s.dateOffsetsLoaded, dirty:s.dateOffsetsDirty, selected:s.selectedNames, primary:s.selectedName, names:Array.from(s.fieldByName.keys()), validation:s.validation, history:ctx.editorHistory.undo, events:ctx.events }); }
test('Rust creation factories preserve full text/date/time models and font flags', async () => {
  const before=context(),after=context(await rust());
  for (const native of [false,true]) for (const config of [{},{name:'F',value:'АБ😀~',maxChars:13,printed:false},{name:'F',value:123,pitch:8,xMag:140,ln:1,userEntered:true},{name:'D',format:'yyyy/MMM/dd',separator:'-',locale:'ru',offsetRef:'old'},{name:'D',format:'bad',separator:'',locale:'en',geom:{x:1,y:2,w:3,h:4},staticAttr:null},{value:[1,null,'two'],pitch:3,parseAttr:'0',dataType:5}]) {
    before.glyphFonts=after.glyphFonts=native?{render(){}}:undefined;
    for (const method of ['createFixedTextField','createServerVariableField','createPrinterInputField','createCurrentDateField','createOffsetDateField','createCurrentTimeField']) assert.deepEqual(plain(after[method](config,'offset9')),plain(before[method](config,'offset9')),method+JSON.stringify(config));
  }
  for (const names of [[],['Field00','Field01'],['Field01','Field03'],['Field00','Field00','Field02'],[{name:'Field00'},'Field01'],[null,0,'Field99']]) assert.equal(after.getNextClarisoftFieldName(names),before.getNextClarisoftFieldName(names));
});
test('Rust direct creation preserves counter defaults, barcode recipes, offsets and rollback', async () => {
  const before=context(),after=context(await rust());
  for(const native of [false,true])for(const type of ['FixedText','DateText','TimeText','OffsetDateText','CounterText','Barcode'])for(const options of [{},{position:{x:-20,y:9000}},{symbolSize:'36x36',moduleSize:0.33,snValue:'0000000000000',position:{x:312.5,y:2.5}}]) {
    for(const ctx of [before,after]){reset(ctx);ctx.glyphFonts=native?{render(){}}:undefined;ctx.addField(type,options);}
    assert.deepEqual(snapshot(after),snapshot(before),type+JSON.stringify(options));
    if (type === 'FixedText') {
      const [field] = after.editorState.fields;
      assert.equal(field.calcData, 'DefaultText');
      assert.equal(field.data.defaultValue, 'DefaultText');
      assert.equal(field.geom.w, after.getClarisoftTextFieldWidthInternal('DefaultText', field.text.pitch, field.text.xMag));
    }
  }
  for(const failure of ['document','allocation']){
    for(const ctx of [before,after]){reset(ctx);if(failure==='document')ctx.editorState.xmlDoc=null;else ctx.rejectAllocation=true;ctx.addField('Barcode',{symbolSize:'22X22'});}
    assert.deepEqual(snapshot(after),snapshot(before),failure);
  }
  for(const ctx of [before,after]){reset(ctx);ctx.addField('Barcode',{symbolSize:'22X22'});ctx.addField('Barcode',{symbolSize:'36X36'});}
  assert.deepEqual(snapshot(after),snapshot(before),'composition conflict preserves the first DataMatrix');
});
test('Rust preset batches preserve catalog order, occupied names, stacking and selection', async () => {
  const before=context(),after=context(await rust());
  for(const height of [0,300,1500,7500])for(const count of [0,1,4,9]){
    const resolved=before.presets.slice(0,count).map(preset=>({preset:plain(preset),value:preset.value??preset.values?.[0]??''}));
    for(const ctx of [before,after]){reset(ctx,[{name:'GTIN',fldType:'FixedText',data:{},geom:{x:0,y:0,w:100,h:100}}]);ctx.height=height;ctx.result=ctx.addResolvedTextFieldPresetsAt(resolved,{x:200,y:6000});}
    assert.equal(after.result,before.result);assert.deepEqual(snapshot(after),snapshot(before),JSON.stringify({height,count}));
  }
  const checks=[{checked:true,disabled:false,dataset:{textPreset:'sn'}},{checked:true,disabled:false,dataset:{textPreset:'gtin'}},{checked:true,disabled:true,dataset:{textPreset:'team'}}];
  for(const ctx of [before,after])ctx.getTextFieldPresetCheckboxes=()=>checks;
  assert.deepEqual(plain(after.getSelectedTextFieldPresets()),plain(before.getSelectedTextFieldPresets()));
  assert.equal(after.getSelectedTextFieldPresets()[0],after.presets[0]);
});
test('Rust placement keeps geom identity, snapping, invalid positions and font presentation values',async()=>{
  const before=context(),after=context(await rust());
  for(const target of [null,{}, {x:null,y:null},{x:'bad',y:4},{x:-5,y:4000},{x:123.7,y:68.2}])for(const hasField of [false,true]){
    const a={x:100,y:200,w:1200,h:400},b={...a},fa=hasField?{geom:a}:null,fb=hasField?{geom:b}:null;
    assert.equal(after.applyNewFieldPlacementToGeom(a,target,fa),a);assert.equal(before.applyNewFieldPlacementToGeom(b,target,fb),b);assert.deepEqual(plain(a),plain(b));
  }
  for(const text of [null,{}, {bold:true}, {italic:true},{bold:true,italic:true}]){const field={fldType:'FixedText',text};assert.equal(after.getTextFieldFontStyle(field),before.getTextFieldFontStyle(field));assert.equal(after.supportsFontSizeEditing(field),before.supportsFontSizeEditing(field));}
  for(const pitches of [[],[1],[8,8],[3,10],['bad',null],[-1,0,NaN]]){const fields=pitches.map(pitch=>({text:{pitch},geom:{h:392}}));assert.deepEqual(plain(after.getMultiFontSizeValue(fields)),plain(before.getMultiFontSizeValue(fields)));}
});
