const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const read = name => fs.readFileSync(path.join(root,'public/modules',name),'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
let ready;
function rust(){return ready ||= (async()=>{const host=vm.createContext({Response,TextEncoder,TextDecoder,WebAssembly});vm.runInContext(read('rust-core.js'),host);return host.createGlyphRust(fs.readFileSync(path.join(root,'public/native/glyph_core.wasm')));})();}
function context(glyphRust){
  const ctx=vm.createContext({console,structuredClone,addEventListener(){},glyphRust,
    getSelectedNames(){return ctx.selected;},setSelectedNames(names){ctx.selected=names;},pushHistory(){ctx.historyCount++;},renderAll(){ctx.renderCount++;},
    getPrintableAreaBoundsInternal:()=>({x:0,y:0,w:1000,h:1000}),constrainFieldsMovementDeltaInternal:()=>({x:2,y:3}),
    getFieldsRenderedUnionInternal:()=>ctx.bounds,isBoundsInsideArea:(b,a)=>b.x>=a.x-.001&&b.y>=a.y-.001&&b.x+b.w<=a.x+a.w+.001&&b.y+b.h<=a.y+a.h+.001,
    selected:[],historyCount:0,renderCount:0,refreshCount:0,bounds:{x:2,y:3,w:100,h:100},
  });
  const core = read('00-core.js');vm.runInContext(core.slice(0,core.indexOf('const $ =')),ctx);
  for(const name of ['clst/calculated-data.js','31-test-data.js','41-object-sets.js'])vm.runInContext(read(name),ctx);
  vm.runInContext('refreshTestDataCanvas = () => { globalThis.refreshCount++; }; globalThis.editorState = state;',ctx);
  if(glyphRust)vm.runInContext(read('rust-editor-support-adapter.js'),ctx);
  return ctx;
}
function field(name,extra={}){return {name,fldType:'FixedText',printed:true,geom:{x:0,y:0,w:100,h:20},orientation:0,ln:null,calcData:'123',data:{defaultValue:'123',userEnterData:'123',textEntryMode:'user',staticAttr:'0'},text:{pitch:10},barcode:null,...extra};}
function load(ctx,fields,offsets=[]){const state=ctx.editorState;state.xmlDoc={document:true};state.fields=structuredClone(fields);state.fieldByName=new Map(state.fields.map(f=>[f.name,f]));state.dateOffsets=structuredClone(offsets);ctx.selected=[];ctx.historyCount=ctx.renderCount=0;return state;}
function invoke(ctx,method,...args){try{return {value:plain(ctx[method](...args)??null)};}catch(error){return {error:error.message};}}
test('Rust object-set dependency closure and collision names match original and preserve detached snapshots',async()=>{
  const before=context(),after=context(await rust());
  const fields=[field('A',{data:{srcField:'B',offsetRef:'OFFSET'}}),field('B',{data:{srcField:'C'}}),field('C',{data:{srcField:'A'}}),field('DM',{fldType:'Barcode',barcode:{dataMatrix:{segments:[{srcField:'A',offsetRef:'OFFSET'}]}}})];
  for(const change of [null,'missing','unsupported','offset','duplicate','geom']){
    const data=structuredClone(fields),offsets=[{name:'OFFSET',default:{d:2,m:0,y:0}}];
    if(change==='missing')data[1].data.srcField='missing';if(change==='unsupported')data[1].data.srcData={};if(change==='offset')offsets.length=0;if(change==='duplicate')data.push(structuredClone(data[1]));if(change==='geom')data[1].geom.w='1';
    load(before,data,offsets);load(after,data,offsets);before.selected=after.selected=['DM'];
    assert.deepEqual(invoke(after,'captureObjectSet'),invoke(before,'captureObjectSet'),change);
  }
  for(const incoming of [[],['A','B'],['A','A_2','A_3'],['3','1','2'],['A','A']])for(const existing of [[],['A'],['A','B','A_2','A_3'],['3','2']])assert.deepEqual(plain(Array.from(after.mapObjectSetNames(incoming,new Set(existing)))),plain(Array.from(before.mapObjectSetNames(incoming,new Set(existing)))));
  load(after,fields,[{name:'OFFSET'}]);after.selected=['DM'];const capture=after.captureObjectSet();capture.fields[0].data.srcField='changed';assert.equal(after.editorState.fields[0].data.srcField,'B');
});
test('Rust object-set insertion preserves renaming, references, geometry and atomic rejection',async()=>{
  const before=context(),after=context(await rust());
  const incoming={fields:[field('A',{data:{srcField:'B',offsetRef:'Offset'}}),field('B',{printed:false}),field('A_2')],offsets:[{name:'Offset',sourceName:'old',default:{d:1}}],selected:['A','B']};
  for(const change of [null,'reference','duplicate','empty','unsupported','large','outside','no-template']){
    const data=structuredClone(incoming);if(change==='reference')data.fields[0].data.srcField='missing';if(change==='duplicate')data.fields[1].name='A';if(change==='empty')data.selected=[];if(change==='unsupported')data.fields[1].fldType='Bitmap';
    for(const ctx of [before,after]){load(ctx,change==='large'?Array.from({length:1999},(_,i)=>field('F'+i)):[field('A'),field('A_3')],[{name:'Offset'}]);ctx.bounds=change==='outside'?{x:0,y:0,w:1002,h:1}:{x:2,y:3,w:100,h:100};if(change==='no-template')ctx.editorState.xmlDoc=null;}
    assert.deepEqual(invoke(after,'insertObjectSet',data),invoke(before,'insertObjectSet',data),change);
    for(const key of ['fields','dateOffsets','dateOffsetsLoaded','dateOffsetsDirty'])assert.deepEqual(plain(after.editorState[key]),plain(before.editorState[key]),`${change} ${key}`);
    assert.deepEqual(plain(after.selected),plain(before.selected));assert.equal(after.historyCount,before.historyCount);assert.equal(after.renderCount,before.renderCount);
    assert.equal(data.fields[0].name,'A');
  }
});

test('Code 128 object sets include the source and remap its name on insertion', async () => {
  const bars = field('Bars', { fldType: 'Barcode', data: { dataType: 5, srcField: 'Lot' },
    barcode: { code128: { mag: 250 }, bcH: 1742 }, text: null });
  for (const ctx of [context(), context(await rust())]) {
    const state = load(ctx, [field('Lot'), bars]);
    ctx.selected = ['Bars'];
    const capture = ctx.captureObjectSet();
    assert.deepEqual(Array.from(capture.fields, f => f.name), ['Lot', 'Bars']);
    ctx.insertObjectSet(capture);
    assert.equal(state.fieldByName.get('Bars_2').data.srcField, 'Lot_2');
    assert.equal(state.fieldByName.get('Bars_2').barcode.code128.mag, 250);
    state.fieldByName.get('Bars_2').data.hasMultipleDataObjects = true;
    assert.throws(() => ctx.captureObjectSet(), /unsupported/);
  }
});

test('text block object sets capture, insert with new names, save and reopen all frame properties',async()=>{
  const core = await rust();
  const {createProductionCiffRuntime} = require('../helpers/ciff-production-harness.cjs');
  const xml = fs.readFileSync(path.join(root,'native/glyph-core/tests/fixtures/text-block.ciff'),'utf8');
  const bytes = Buffer.concat([Buffer.from([255,254]),Buffer.from(xml,'utf16le')]);
  const sourceField = core.call('ciff.parser.field',{xml:xml.match(/<Field Name="Field00">[\s\S]*?<\/Field>/)[0]});
  const captures=[];
  for (const c of [context(), context(core)]) {
    load(c,[sourceField]); c.selected=['Field00'];
    const captured=c.captureObjectSet();
    assert.deepEqual(plain(captured.fields[0].block),plain(sourceField.block));
    captured.fields[0].block.width=1801;
    captured.fields[0].geom.w=1801;
    assert.equal(c.editorState.fields[0].block.width,2000,'capture must be detached');
    c.insertObjectSet(captured);
    const inserted=c.editorState.fields.find(f=>f.name==='Field00_2');
    assert.ok(inserted);
    assert.equal(inserted.sourceName,null);
    assert.equal(inserted.block.width,1801);
    assert.equal(inserted.data.defaultValue,'Block Field\n1\n2\n3\n4\n5');
    const runtime=createProductionCiffRuntime(bytes);
    const serialized=runtime.context.buildFieldXmlOneLine(plain(inserted));
    assert.match(serialized,/<CLSID>\{9A1D9CED-4EA5-11D5-8DAE-0050DAFE8A9F\}<\/CLSID>/);
    const reopened=core.call('ciff.parser.field',{xml:serialized});
    assert.deepEqual(plain(reopened.block),plain(inserted.block));
    assert.equal(reopened.data.defaultValue,inserted.data.defaultValue);
    captures.push(plain(inserted));
  }
  assert.deepEqual(captures[1],captures[0]);
});
test('Rust canvas test-data classification and samples preserve UTF-16, fixed padding and document isolation',async()=>{
  const before=context(),after=context(await rust());
  const fields=[field('user',{data:{textEntryMode:'user',defaultValue:'abc',fixedLen:true,staticAttr:'0',maxChars:6}}),field('counter',{fldType:'CounterText',data:{counter:{noOfChars:5}}}),field('source',{data:{srcField:'user'}}),field('static',{data:{textEntryMode:'fixed'}}),field('dynamic',{fldType:'DateText',data:{dataType:2,defaultValue:"dd'.'MM'.'yy"}}),field('barcode',{fldType:'Barcode',barcode:{dataMatrix:{segments:[{dataType:1,defaultValue:'HH:mm'}]}}}),field('3'),field('1')];
  load(before,fields);load(after,fields);
  const describe=ctx=>{const data=ctx.getTemplateTestData();assert.equal(data.document,ctx.editorState.xmlDoc);return plain({...data,document:null});};assert.deepEqual(describe(after),describe(before));
  const samples=[['user','ab'],['counter','12'],['counter',''],['counter','12x'],['source','abc'],['static','abc'],['user','x\0z'],['user','x'.repeat(4097)],['missing','abc'],['user',5],['user','😀\ud800'],['3','three'],['1','one'],['counter','999999']];
  for(const date of ['', 'invalid','2039-05-12T19:14:03'])for(let i=0;i<samples.length;i++){
    for(const ctx of [before,after])ctx.setTemplateTestData({document:ctx.editorState.xmlDoc,date,values:samples.slice(i)});
    const sample=ctx=>vm.runInContext('templateTestData && ({ values:Array.from(templateTestData.values),date:templateTestData.date?.toISOString()??null,draft:templateTestData.draft })',ctx);
    assert.deepEqual(plain(sample(after)),plain(sample(before)),`${date} sample${i}`);assert.equal(after.refreshCount,before.refreshCount);
    assert.deepEqual(plain(after.editorState.fields),fields);
  }
  for(const ctx of [before,after]){const saved=ctx.getTemplateTestData().draft;ctx.setTemplateTestData({document:{other:true},date:'2000-01-01',values:[['user','bad']]});assert.equal(ctx.getTemplateTestData().draft,saved);ctx.setTemplateTestData(null);assert.equal(ctx.getTemplateTestData().draft,null);}
});

test('Rust object sets preserve lone UTF16 names, transitive references, collision suffixes and saturated-BMP values',async()=>{
  const before=context(),after=context(await rust());
  const saturated=Array.from({length:65536},(_,i)=>String.fromCharCode(i)).join('');
  for(const value of ['A\ud800😀\udfff\0B',saturated]){
    const fields=[field('\ud800',{calcData:value,data:{srcField:'😀',offsetRef:'OFFSET\udfff',defaultValue:value}}),
      field('😀',{calcData:'\udfff',data:{defaultValue:'\udfff',srcField:'3'}}),field('3'),
      field('DM\udfff',{fldType:'Barcode',barcode:{dataMatrix:{segments:[{srcField:'\ud800'}]}}})];
    const offsets=[{name:'OFFSET\udfff',default:{d:2,m:0,y:0}}];
    for(const c of [before,after]){load(c,fields,offsets);c.selected=['DM\udfff'];}
    const expected=before.captureObjectSet(),actual=after.captureObjectSet();
    assert.deepEqual(plain(actual),plain(expected));
    for(const c of [before,after])load(c,[field('\ud800'),field('\ud800_2'),field('😀'),field('3')],offsets);
    before.insertObjectSet(expected);after.insertObjectSet(actual);
    for(const key of ['fields','dateOffsets','dateOffsetsLoaded','dateOffsetsDirty'])assert.deepEqual(plain(after.editorState[key]),plain(before.editorState[key]),key);
    assert.deepEqual(plain(after.selected),plain(before.selected));
    assert.equal(after.editorState.fields.find(f=>f.name==='\ud800_3').data.defaultValue,value);
  }
});

test('Rust canvas test data preserves stored-value fallback and UTF16 padding with opaque field names',async()=>{
  const before=context(),after=context(await rust());
  for(const stored of ['', '\ud800', '😀\ud800\udfff', 'A\0\ud800B'])for(const pad of ['\ud800','\udfff','😀','']){
    const fields=[field('USER\ud800',{calcData:stored,data:{textEntryMode:'user',userEnterData:'',defaultValue:stored,staticAttr:'0',fixedLen:true,maxChars:6,padChar:pad}}),
      field('FALLBACK\udfff',{calcData:'\udc00😀',data:{staticAttr:'0',mask:'\ud800',userEnterData:stored,defaultValue:'',fixedLen:true,maxChars:7,fixedLenPadChar:pad,padMode:'Right'}}),
      field('COUNTER😀',{fldType:'CounterText',calcData:stored,data:{counter:{noOfChars:5}}})];
    for(const c of [before,after])load(c,fields);
    const describe=c=>{const result=c.getTemplateTestData();assert.equal(result.document,c.editorState.xmlDoc);return plain({...result,document:null});};
    assert.deepEqual(describe(after),describe(before),'describe '+JSON.stringify([stored,pad]));
    for(const value of ['A','\ud800','😀','', '3']){
      for(const c of [before,after])c.setTemplateTestData({document:c.editorState.xmlDoc,date:'',values:[['USER\ud800',value],['FALLBACK\udfff',value],['COUNTER😀',value]]});
      const sample=c=>vm.runInContext('templateTestData && ({values:Array.from(templateTestData.values),draft:templateTestData.draft})',c);
      assert.deepEqual(plain(sample(after)),plain(sample(before)),JSON.stringify([stored,pad,value]));
      assert.deepEqual(plain(after.editorState.fields),fields);
    }
  }
});
