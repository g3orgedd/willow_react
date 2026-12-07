const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createProductionCiffRuntime } = require('../helpers/ciff-production-harness.cjs');
const root = path.resolve(__dirname, '../..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const vectors = JSON.parse(read('native/glyph-core/tests/fixtures/clst-vectors.json'));
const adapter = read('public/modules/rust-clst-adapter.js');
const plain = value => JSON.parse(JSON.stringify(value));
const text = value => value == null ? null : String.fromCharCode(...value);
const words = value => value == null ? null : Array.from({length:value.length}, (_,i) => value.charCodeAt(i));
const unwire = value => value && typeof value === 'object' ? (value.units ? text(value.units) : Array.isArray(value) ? value.map(unwire) : Object.fromEntries(Object.entries(value).map(([key,item]) => [key,unwire(item)]))) : value;
async function rust() {
  const context = vm.createContext({WebAssembly, Response, TextEncoder, TextDecoder});
  vm.runInContext(read('public/modules/rust-core.js'), context);
  return context.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
}
async function runtime() {
  const context = vm.createContext({glyphRust:await rust(), glyphSystemTickCount:()=>0, state:{dateOffsets:[]}});
  for (const name of ['encryption','calculated-data','tag-data','version-info']) vm.runInContext(read(`public/modules/clst/${name}.js`), context);
  vm.runInContext(adapter,context);
  return context;
}

test('actual WASM ClSt adapter matches every DLL cipher vector and supports isolated incremental streams', async()=>{
  const context=await runtime();
  for(const vector of vectors.encryption) {
    assert.equal(context.encryptClStText(text(vector.input),text(vector.key)), vector.expected);
    assert.deepEqual(words(context.decryptClStText(vector.expected,text(vector.key))),vector.input);
  }
  const stream = new context.CEncryption('TagData');
  const encoded = stream.encrypt('first\0') + stream.encrypt('😀second');
  assert.equal(encoded,context.encryptClStText('first\0😀second','TagData'));
  const reverse = new context.CEncryption('TagData');
  assert.equal(reverse.decrypt(encoded.slice(0,18))+reverse.decrypt(encoded.slice(18)), 'first\0😀second');
  assert.throws(()=>new context.CEncryption('\0broken'),/non-empty/);
});

test('actual WASM ClSt adapter matches filename envelopes, selection and exact UTF16 truncation',async()=>{
  const context=await runtime();
  for(const category of ['compositions','optional']) for(const vector of vectors[category]) {
    const args=unwire(vector.args);
    const template={dateOffsetCount:args.dateOffsetCount,subImageCount:args.subImageCount,fields:args.fieldValues.map((calculatedData)=>({calculatedData}))};
    const generated=context.buildClStVersionInfoDebugInfo(template,new Date(),args);
    assert.equal(generated.clStVersionInfo,vector.expected);
    assert.equal(context.decodeClStVersionInfo(generated.clStVersionInfo).tagData,generated.tagData);
  }
  for(const vector of vectors.selections) {
    assert.deepEqual(plain(context.createClStSelectionMask(Array(vector.args.fieldCount).fill({}),new Date(),vector.args)), vector.expected);
  }
  const generated=context.generateClStVersionInfo({fields:[{calculatedData:'1'.repeat(19)},{calculatedData:'😀Z'}]},new Date(),{mask:3});
  assert.equal(context.decodeClStVersionInfo(generated).tagData.charCodeAt(19),0xD83D);
});

test('WASM preparation keeps Map/object identity, references, raw values and snapshot callbacks',async()=>{
  const context=await runtime();
  for(const vector of vectors.calculatedData) {
    const args=unwire(vector.args); context.state.dateOffsets=args.dateOffsets || [];
    const n=args.now, now=new Date(n.year,n.month-1,n.day,n.hour,n.minute,n.second);
    const snapshot=context.prepareCiffCalculatedData(args.fields,now);
    assert.deepEqual(args.fields.map(field=>words(snapshot.get(field))),vector.values,vector.name);
    const segments=Array.from(snapshot.dataMatrixSegmentValues,([field,values])=>[args.fields.indexOf(field),values?.map(words)??null]).sort((a,b)=>a[0]-b[0]);
    assert.deepEqual(plain(segments),vector.segmentValues,`${vector.name} segments`);
  }
  const clock={name:'CLOCK',fldType:'TimeText',data:{dataType:1,defaultValue:'HH:mm'}};
  const dm={name:'DM',fldType:'Barcode',barcode:{dataMatrix:{segments:[{srcField:'CLOCK'},{srcField:'CLOCK'}]}}};
  let calls=0;
  const snapshot=context.prepareCiffCalculatedData([dm,clock],new Date(),{resolveDynamicValue:()=>{calls++;return 'RAW\u001dTIME';}});
  assert.equal(calls,1);
  assert.equal(snapshot.get(dm),'RAW\u001dTIMERAW\u001dTIME');
  assert.equal(context.resolveCiffCalculatedData(clock,new Date(),{calculatedData:snapshot}),'RAW\u001dTIME');
  assert.equal(context.resolveClstTagData({fldType:'Unknown',calcData:'a\0b'}),'a\0b');
});

test('actual WASM ClSt adapter preserves all legacy fixture save bytes and validations',async()=>{
  const glyphRust=await rust(); const files=[];
  const visit=directory=>{for(const entry of fs.readdirSync(directory,{withFileTypes:true})) {const filename=path.join(directory,entry.name);if(entry.isDirectory())visit(filename);else if(/\.ciff$/i.test(filename))files.push(filename);}};
  for(const name of ['ciff','clarisoft','conservative','party'])visit(path.join(root,'tests/fixtures',name));
  for(const filename of files) {
    const bytes=fs.readFileSync(filename), before=createProductionCiffRuntime(bytes), after=createProductionCiffRuntime(bytes);
    after.context.glyphRust=glyphRust; vm.runInContext(adapter,after.context);
    const now=new Date('2026-11-08T12:34:56Z');
    const expected=before.save(now), actual=after.save(now);
    assert.deepEqual(plain(actual.prepared.validation),plain(expected.prepared.validation),path.basename(filename));
    assert.deepEqual(actual.bytes,expected.bytes,path.basename(filename));
  }
  assert.ok(files.length>=10);
});
