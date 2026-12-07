const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createProductionCiffRuntime } = require('../helpers/ciff-production-harness.cjs');
const root = path.resolve(__dirname, '../..');
const read = name => fs.readFileSync(path.join(root, 'public/modules', name), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const units = value => Array.from({ length: value.length }, (_, index) => value.charCodeAt(index));
const now = new Date('2026-11-08T12:30:00Z');
let ready;
function rust() { return ready ||= (async () => { const host = vm.createContext({ Response, TextEncoder, TextDecoder, WebAssembly }); vm.runInContext(read('rust-core.js'), host); return host.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm'))); })(); }
function fixture(value, startChar, noOfChars, selectMode = 0) {
  // Every input document contains only valid Unicode. A normal CIFF SrcField
  // selection can then split an astral character into either native UTF16 unit.
  const source = fs.readFileSync(path.join(root, 'tests/fixtures/conservative/constant-text.ciff')).toString('utf16le');
  const slice = `<Field Name="Slice"><FldType>FixedText</FldType><X>2683</X><Y>400</Y><W>100</W><H>325</H><CalcData><![CDATA[x]]></CalcData><Data><Object Reference=""><DataType>5</DataType><MaxNoOfChars>1</MaxNoOfChars><Default><![CDATA[]]></Default><SrcField SrcFieldName="Field00"><StartChar>${startChar}</StartChar><NoOfChars>${noOfChars}</NoOfChars><SelectMode>${selectMode}</SelectMode></SrcField></Object></Data><Text><Font><Pitch>8</Pitch></Font></Text></Field>`;
  return Buffer.from(source.replaceAll('Use By', value.replaceAll(']]>', ']]]]><![CDATA[>')).replace('</SubImage>', slice + '</SubImage>'), 'utf16le');
}
function runtime(bytes, core) {
  const c = createProductionCiffRuntime(bytes).context;
  c.structuredClone = plain;
  if (core) {
    c.glyphRust = core;
    for (const name of ['rust-clst-adapter.js','rust-ciff-adapter.js','rust-save-adapter.js','rust-snapshot-adapter.js','rust-validation-adapter.js','rust-load-save-adapter.js','rust-renderer-adapter.js']) vm.runInContext(read(name), c);
    // Both fixtures' stored rectangles lie within the source printable area.
    // Match the production harness's GDI measurement boundary while exercising
    // all Rust structural and source-value validation inside the save.
    c.validatePrintableFieldsInsideArea = () => ({ invalidPrintableFieldNames: [] });
    c.validateHardwareFieldsInsideArea = () => ({ invalidHardwareFieldNames: [] });
  }
  return c;
}
function values(c) {
  const calculated = c.prepareCiffCalculatedData(c.state.fields, now, { fieldByName: c.state.fieldByName });
  return { calculated, selected: c.state.fields.map(field => {
    assert.ok(calculated.has(field), 'Prepared values retain live field keys');
    return { name:field.name, units:units(calculated.get(field)) };
  }) };
}
test('actual full save preserves native UTF16 source selections, ClSt bytes, draft snapshots and commit', async () => {
  const core = await rust();
  const allPrivateUse = Array.from({length:0x1900},(_,index)=>String.fromCharCode(0xe000+index)).join('');
  for (const [value, startChar, noOfChars, selectMode] of [
    ['😀',0,1,0],['😀',1,1,0],['A😀B',1,1,0],['A😀B',2,1,0],['A😀B',1,2,0],['A😀B',0,0,0],
    ['A😀B',0,1,1],['A😀B',1,1,1],['\ue000\ue001😀\ue002',2,1,0],['\ue000\ue001😀\ue002',3,1,0],
    ['A😀]]>B',1,1,0],['A😀]]>B',2,1,0],
    [allPrivateUse+'😀',allPrivateUse.length,1,0],
  ]) {
    const bytes = fixture(value,startChar,noOfChars,selectMode), before=runtime(bytes), after=runtime(bytes,core);
    assert.deepEqual(plain(values(after).selected),plain(values(before).selected));
    const options={clstOptions:{maskBytes:[1,2,3,4,5,6,7,8]}};
    const expected=before.prepareCiffForSave(now,options),actual=after.prepareCiffForSave(now,options);
    assert.equal(expected.validation.ok,true,'Legacy oracle accepts this source-field template');
    assert.deepEqual(plain(actual.validation),plain(expected.validation));
    for (const key of ['line1','line2','outputText','draftStateSnapshot']) assert.equal(actual[key],expected[key],key + ' ' + JSON.stringify({value,startChar,noOfChars,selectMode}));
    assert.deepEqual(Buffer.from(new Uint8Array(after.encodeUtf16leWithBom(actual.outputText))),Buffer.from(new Uint8Array(before.encodeUtf16leWithBom(expected.outputText))));
    assert.equal(after.commitPreparedCiffToState(actual),before.commitPreparedCiffToState(expected));
    assert.equal(after.snapshotState(),before.snapshotState());
    assert.deepEqual(plain(values(after).selected),plain(values(before).selected));
  }
});
test('prepared native BSTR values also survive direct field writer and save-template entry points',async()=>{
  const core=await rust();
  for(const value of ['\ud83d','\ude00','\ue000\ud83d\ue001','a\ud83d\ude00\ude00']) {
    const bytes=fixture('😀',0,1),before=runtime(bytes),after=runtime(bytes,core);
    const a=before.state.fields[0],b=after.state.fields[0],av=new Map([[a,value]]),bv=new Map([[b,value]]);
    assert.equal(after.buildFieldXmlOneLine(b,now,bv),before.buildFieldXmlOneLine(a,now,av));
    assert.deepEqual(plain(after.buildClStTemplateForSave(after.state.line2,{calculatedData:bv})),plain(before.buildClStTemplateForSave(before.state.line2,{calculatedData:av})));
  }
});

test('native preview requests preserve the BSTR produced by supported source-field selections',async()=>{
  const core=await rust();
  for(const start of [0,1]){
    const bytes=fixture('😀',start,1),before=runtime(bytes),after=runtime(bytes,core);
    for(const c of [before,after])vm.runInContext(read('04-native-text-preview.js'),c);
    vm.runInContext(read('rust-preview-adapter.js'),after);
    const a=before.state.fields[1],b=after.state.fields[1],av=values(before).calculated.get(a),bv=values(after).calculated.get(b);
    assert.deepEqual(plain(after.getNativeTextRequest(b,bv)),plain(before.getNativeTextRequest(a,av)));
  }
});

test('native DataMatrix source validation compares sliced UTF16 values without replacement characters',async()=>{
  const core=await rust();
  for(const start of [0,1])for(const matches of [false,true]){
    const bytes=fixture('😀',start,1),before=runtime(bytes),after=runtime(bytes,core);
    // The invalid-default branch has no lone surrogate anywhere in the input:
    // its diagnostic acquires one only after Rust performs the source selection.
    for(const c of [before,after]){
      c.state.fields=c.state.fields.filter(field=>field.name==='Field00');
      c.state.fieldByName=new Map(c.state.fields.map(field=>[field.name,field]));
    }
    const selected='😀'.slice(start,start+1),stored=matches?selected:'incorrect';
    const xml=`<ImageDesign><SubImage><Field Name="Field00"><FldType>FixedText</FldType><CalcData><![CDATA[😀]]></CalcData></Field><Field Name="D"><FldType>Barcode</FldType><Data><Object><DataType>5</DataType><Default><![CDATA[${stored}]]></Default><SrcField SrcFieldName="Field00"><StartChar>${start}</StartChar><NoOfChars>1</NoOfChars></SrcField></Object></Data></Field></SubImage></ImageDesign>`;
    const a=[],b=[];
    before.validateDataMatrixSourceConsistency(xml,a,{calculatedData:values(before).calculated});
    after.validateDataMatrixSourceConsistency(xml,b,{calculatedData:values(after).calculated});
    assert.deepEqual(b,a,JSON.stringify({start,matches}));
    assert.equal(a.length,matches?0:1);
  }
});
