const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.resolve(__dirname,'../..');
const source=name=>fs.readFileSync(path.join(root,'public/modules',name),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));
async function rust(){const ctx=vm.createContext({Response,TextEncoder,TextDecoder,WebAssembly});vm.runInContext(source('rust-core.js'),ctx);return ctx.createGlyphRust(fs.readFileSync(path.join(root,'public/native/glyph_core.wasm')));}
function context(glyphRust){
  const ctx=vm.createContext({glyphRust,mmToInternal:v=>Math.round(v*100),constrainCurrentFieldPositionsInternal:()=>{},synchronizeDependentDataMatrices:()=>{},getFieldRenderedBoundsInternal:field=>({x:field.geom.x-2,y:field.geom.y-1,w:field.geom.w+8,h:field.geom.h+5}),requestNativeTextPreview:()=>{},makePreviewText:()=>''});
  vm.runInContext(source('00-core.js').split('const DM_HELPER_NAMES')[0],ctx);
  for(const name of ['00-core.js','60-history-save.js','40-editor.js']){const text=source(name),ast=ts.createSourceFile(name,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);vm.runInContext(ast.statements.filter(n=>ts.isFunctionDeclaration(n)).map(n=>text.slice(n.pos,n.end)).join('\n'),ctx);}
  ctx.synchronizeDependentDataMatrices=()=>{};
  ctx.synchronizeDataMatrixEditorState=()=>{};
  vm.runInContext('const X_MAG_MIN=3,X_MAG_MAX=500,ALLOWED_ORIENTATIONS=[0,90,180,270];',ctx);
  if(glyphRust){vm.runInContext(source('rust-editor-adapter.js'),ctx);vm.runInContext(source('rust-actions-adapter.js'),ctx);}
  return ctx;
}
test('Rust preserves multi-object rotation and font resize decisions including negative/fractional scales',async()=>{
  const before=context(),after=context(await rust());
  for(const orientation of [0,90,180,270])for(const target of [0,90,180,270])for(const mixed of [false,true]){
    const fields=[{orientation,geom:{x:-3,y:10,w:400,h:101}},{orientation:90,geom:{x:700,y:55,w:200,h:160}}];
    const a=plain(fields),b=plain(fields);
    assert.equal(after.applyMultiFieldRotation(a,target,mixed,orientation),before.applyMultiFieldRotation(b,target,mixed,orientation));assert.deepEqual(a,b);
  }
  for(const native of [false,true])for(const scaleX of [-2,0,0.01,0.3,1,2,8])for(const scaleY of [-1,0,0.5,1,3])for(const xMag of [null,0,3,100,500]){
    before.glyphFonts=after.glyphFonts=native?{render(){}}:undefined;
    const input={fldType:'FixedText',text:{pitch:13,xMag},geom:{x:10,y:20,w:350,h:520}};
    const a=plain(input),b=plain(input),previous={pitch:13,xMag};
    assert.deepEqual(plain(after.applyTextResizeTransform(a,previous,scaleX,scaleY)),plain(before.applyTextResizeTransform(b,previous,scaleX,scaleY)));assert.deepEqual(plain(a),plain(b));
  }
});
test('Rust text entry transitions preserve fixed/user structure and dependent source values',async()=>{
  const before=context(),after=context(await rust());
  for(const fldType of ['FixedText','CounterText','DateText'])for(const maxChars of [null,0,13,-1,'13','bad'])for(const mode of ['user','fixed','invalid']){
    const input={name:'Field00',fldType,data:{defaultValue:'old',userEnterData:'',maxChars,mask:'xx',hasVarText:false},calcData:'old'};
    const a=plain(input),b=plain(input);after.applyFixedTextEntryMode(a,mode);before.applyFixedTextEntryMode(b,mode);assert.deepEqual(plain(a),plain(b));
    for(const text of ['',0,null,'Новый😀~']){after.setEditableTextFieldValue(a,text);before.setEditableTextFieldValue(b,text);assert.deepEqual(plain(a),plain(b));}
  }
});

test('text block font changes preserve exact frame dimensions with and without native fonts',async()=>{
  for (const api of [context(), context(await rust())]) for (const native of [false, true]) {
    api.glyphFonts = native ? { render() {} } : undefined;
    const field = { fldType:'ComplexText', text:{pitch:10,xMag:100},
      block:{width:2001,height:1201}, geom:{x:225,y:142,w:2001,h:1201} };
    const geometry = plain(field.geom), block = plain(field.block);
    assert.equal(api.applyTextPitchChange(field, 14), 14);
    assert.deepEqual(plain(field.geom), geometry);
    assert.deepEqual(plain(field.block), block);
    api.applyTextResizeTransform(field, {pitch:14,xMag:100}, 1.2, 1.3);
    assert.deepEqual(plain(field.geom), geometry);
    assert.deepEqual(plain(field.block), block);
  }
});
test('Rust rename, deletion and date-offset edits preserve references, identity and rejected transactions',async()=>{
  const before=context(),after=context(await rust());
  function reset(ctx){
    const fields=[{name:'Source',fldType:'FixedText',printed:false,data:{},geom:{x:1,y:2,w:100,h:30}},
      {name:'Matrix',fldType:'Barcode',printed:true,data:{},geom:{x:2,y:2,w:200,h:200},barcode:{dataMatrix:{segments:[{srcField:'Source'},{srcField:'Other'}]}}},
      {name:'Date',fldType:'OffsetDateText',printed:true,data:{offsetRef:'offset0'},geom:{x:1,y:2,w:100,h:30}}];
    ctx.state={fields,fieldByName:new Map(fields.map(f=>[f.name,f])),selectedName:'Source',selectedNames:['Source','Date'],dateOffsets:[{name:'offset0',default:{y:0,m:0,d:5}}]};
    ctx.events=[];ctx.pushHistory=()=>ctx.events.push('history');ctx.renderAll=()=>ctx.events.push('render');ctx.alert=s=>ctx.events.push(s);
    ctx.restoreRejectedFieldName=(_input,name,error)=>ctx.events.push([name,error]);ctx.t=(key,args)=>key+(args?.name??'');
    ctx.getSelectedNames=()=>ctx.state.selectedNames;ctx.setSelectedNames=names=>{ctx.state.selectedNames=names;ctx.state.selectedName=names[0]??null;};
    ctx.appLogger={action:(...args)=>ctx.events.push(args),state:(...args)=>ctx.events.push(args)};
    ctx.getComputedDateOffsetCurrent=()=>({y:2026,m:11,d:8});
  }
  const snap=ctx=>plain({state:{...ctx.state,fieldByName:Array.from(ctx.state.fieldByName.keys())},events:ctx.events});
  for(const next of ['', ' Source ','Matrix','Other',' Новое имя ','\u0085Name\u0085','\ufeffName\u00a0']){
    reset(before);reset(after);before.renameField(before.state.fields[0],next);after.renameField(after.state.fields[0],next);assert.deepEqual(snap(after),snap(before),next);
  }
  for(const names of [[],['Source'],['Source','Date'],['missing'],['Matrix','Source']]){
    reset(before);reset(after);before.state.selectedNames=after.state.selectedNames=names;before.deleteSelected();after.deleteSelected();assert.deepEqual(snap(after),snap(before));
  }
  for(const next of ['', 'offset0', 'offset1', ' Имя ']){
    reset(before);reset(after);before.renameDateOffset(before.state.dateOffsets[0],next);after.renameDateOffset(after.state.dateOffsets[0],next);assert.deepEqual(snap(after),snap(before));
    assert.deepEqual(plain(after.createDateOffset(null,{y:'2x',m:-1,d:0})),plain(before.createDateOffset(null,{y:'2x',m:-1,d:0})));
    for(const reference of ['offset0','missing','']){before.state.fields[2].data.offsetRef=after.state.fields[2].data.offsetRef=reference;assert.deepEqual(plain(after.ensureCalculatedDateOffset(after.state.fields[2])),plain(before.ensureCalculatedDateOffset(before.state.fields[2])));}
    assert.deepEqual(snap(after),snap(before));
  }
});

test('Linked QR and Code 128 keep their source across rename and retain the resolved value after removal', async () => {
  for (const ctx of [context(), context(await rust())]) for (const subtype of ['qr', 'code128']) {
    const source = { name: 'Lot', fldType: 'FixedText', data: {}, geom: {}, calcData: 'ABC123' };
    const barcode = { name: 'Bars', fldType: 'Barcode', geom: {}, barcode: { [subtype]: {} },
      data: { dataType: 5, srcField: 'Lot', defaultValue: 'old' }, calcData: 'old' };
    ctx.state = { fields: [source, barcode], fieldByName: new Map([['Lot', source], ['Bars', barcode]]), selectedNames: ['Lot'] };
    ctx.pushHistory = ctx.renderAll = ctx.setSelectedNames = () => {};
    ctx.getSelectedNames = () => ctx.state.selectedNames;
    ctx.appLogger = { action() {}, state() {} };
    ctx.makePreviewText = field => ctx.state.fieldByName.get(field.data.srcField)?.calcData ?? field.calcData;
    ctx.renameField(source, 'Lot #2');
    assert.equal(barcode.data.srcField, 'Lot #2');
    ctx.deleteSelected();
    assert.equal(barcode.data.srcField, null);
    assert.equal(barcode.data.dataType, 0);
    assert.equal(barcode.calcData, 'ABC123');
    assert.equal(barcode.data.defaultValue, 'ABC123');
  }
});
