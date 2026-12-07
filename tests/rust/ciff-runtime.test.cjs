const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createProductionCiffRuntime, decodeCiffBytes } = require('../helpers/ciff-production-harness.cjs');

const root = path.resolve(__dirname, '../..');
const transport = fs.readFileSync(path.join(root, 'public/modules/rust-core.js'), 'utf8');
const adapter = fs.readFileSync(path.join(root, 'public/modules/rust-ciff-adapter.js'), 'utf8');
const rendererAdapter = fs.readFileSync(path.join(root, 'public/modules/rust-renderer-adapter.js'), 'utf8');
const wasm = path.join(root, 'public/native/glyph_core.wasm');
const coreSource = fs.readFileSync(path.join(root,'public/modules/00-core.js'),'utf8');
const productionSymbolTable = coreSource.slice(coreSource.indexOf('const DATA_MATRIX_SYMBOLS ='), coreSource.indexOf('const TIME_TEXT_FORMATS ='));
async function loadRust() {
  const context = vm.createContext({ WebAssembly, Response, TextEncoder, TextDecoder });
  vm.runInContext(transport, context);
  return context.createGlyphRust(fs.readFileSync(wasm));
}
const plain = value => JSON.parse(JSON.stringify(value));
function reparse(runtime, native) {
  // The old harness contains an abbreviated table. Parser parity must use the
  // real production symbols, including14/16/18/24/26/32, in both runtimes.
  vm.runInContext(productionSymbolTable, runtime.context);
  // Browser DOMParser performs XML end-of-line normalization before parsing.
  // The test comparator deliberately preserves source bytes, so normalize its
  // DOM input here while keeping state.xmlText/line2 lossless and untouched.
  runtime.state.xmlDoc = new runtime.context.DOMParser().parseFromString(runtime.state.xmlText.replace(/\r\n?/g,'\n'),'text/xml');
  const api = native ? runtime.context : runtime.parserApi;
  api.parseHeader(runtime.state.xmlDoc, {});
  api.parseSubHeader(runtime.state.xmlDoc);
  api.parseFields(runtime.state.xmlDoc);
  // Exercise migrated source-geometry and used-size rules in the actual save
  // path as well as comparing each function in the renderer's focused suite.
  if (native) vm.runInContext(rendererAdapter, runtime.context);
}

test('actual WASM adapter agrees with JS on the full ECC200 and bounds corpus', async () => {
  const glyphRust = await loadRust();
  const context = vm.createContext({ glyphRust, normalizeOrientation: value => [0,90,180,270].includes(parseInt(value)) ? parseInt(value) : 0 });
  vm.runInContext(adapter, context);
  assert.equal(context.GLYPH_RUST_CIFF_INSTALLED, true);
  const corpus = JSON.parse(fs.readFileSync(path.join(root, 'native/glyph-core/tests/fixtures/ciff-oracles.json')));
  for (const fixture of corpus.preview) {
    assert.deepEqual(plain(context.tokenizeDataMatrixValue(fixture.value)), fixture.tokens);
    assert.deepEqual(plain(context.encodeDataMatrixAscii(fixture.tokens)), fixture.ascii);
    assert.deepEqual(plain(context.buildDataMatrixPreview({ barcode: { dataMatrix: { symbolSize: fixture.symbol } } }, undefined, fixture.tokens)), fixture.result);
  }
  for (const fixture of corpus.bounds) assert.deepEqual(plain(context.calculateImageBounds(fixture.fields)), fixture.result);
  for (const fixture of corpus.writer) assert.equal(glyphRust.call(`ciff.writer.${fixture.operation}`, fixture), fixture.result);
  assert.deepEqual(plain(context.tokenizeDataMatrixValue('\ud800')), [{type:'byte',value:63}]);
  assert.equal(context.installGlyphRustCiff(), false, 'installation must be idempotent');
});

test('Code 128 artwork and ordered source edits agree on CIFF save and reopen in legacy and WASM', async () => {
  const glyphRust = await loadRust();
  const template = fs.readFileSync(path.join(root, 'research/code128-20261118/packaged-ui/roundtrip.ciff'), 'utf16le');
  const xml = template
    .replace(/<Field Name="fs_batch_code">.*?<\/Field>/s, field => field
      .replace('</Object></Data>', '</Object><!--keep--><Object Index="1" Custom="keep"><DataType>5</DataType><SrcField SrcFieldName="SecondSource"/></Object></Data>'))
    .replace(/<Field Name="fs_lot">.*?<\/Field>/s, field => {
      const source = value => field
        .replace(/<CalcData>.*?<\/CalcData>/s, `<CalcData>${value}</CalcData>`)
        .replace(/<Data>.*?<\/Data>/s, `<Data><Object Static="1"><DataType>0</DataType><Default>${value}</Default></Object></Data>`);
      return source('ABC-') + source('123').replace('Name="fs_lot"', 'Name="SecondSource"');
    });
  const open = (bytes, native) => {
    const runtime = createProductionCiffRuntime(bytes);
    runtime.encodedValues = [];
    if (native) {
      runtime.context.glyphRust = {
        ...glyphRust,
        call(method, args) {
          if (method === 'code128.encode') runtime.encodedValues.push(args.value);
          return glyphRust.call(method, args);
        },
      };
      vm.runInContext(adapter, runtime.context);
      runtime.context.installGlyphRustCiff();
    }
    reparse(runtime, native);
    return runtime;
  };
  const now = new Date('2026-11-26T12:00:00Z');
  const options = { clstOptions: { selectionMask: 0 } };
  const getCode = runtime => runtime.state.fieldByName.get('fs_batch_code');
  const getFieldXml = (saved, name) => saved.prepared.line2.match(new RegExp(`<Field Name="${name}">.*?</Field>`, 's'))[0];
  const save = runtime => {
    const saved = runtime.save(now, options);
    assert.ok(saved.prepared.validation.ok);
    const savedXml = decodeCiffBytes(saved.bytes);
    assert.ok(savedXml.startsWith('<?xml version="1.0" encoding="UTF-16"?>\r\n'));
    assert.ok(savedXml.endsWith('\r\n'));
    assert.match(savedXml, /<Header DesignedFor="DataFlex 6530\(53mm\) - Intermittent"><ClStVersionInfo>[^<]+<\/ClStVersionInfo>/);
    return saved;
  };
  const verifyArtwork = (runtime, expectedValue, codewords, width) => {
    const field = getCode(runtime);
    const { context } = runtime;
    const value = context.makePreviewText(field, now);
    assert.equal(value, expectedValue);
    assert.equal(context.resolveCiffCalculatedData(field, now), value);
    assert.equal(field.orientation, 270);
    assert.equal(field.barcode.bcH, 1742);
    const countBefore = runtime.encodedValues.length;
    const symbol = plain(context.encodeCode128(value));
    assert.deepEqual(symbol.codewords, codewords);
    const size = plain(context.measureCode128Field(field, value));
    assert.deepEqual(size, { w: width, h: 1742 });
    const { along, across } = context.getCode128FieldAxes(field.orientation);
    const artwork = plain(context.buildCode128Artwork(value, field.barcode, size.w / 100, size.h / 100, along, across));
    assert.ok(artwork.path);
    assert.deepEqual(runtime.encodedValues.slice(countBefore), context.glyphRust ? [value, value, value] : []);
    return { symbol, artwork };
  };
  const output = [];
  for (const native of [false, true]) {
    const unchanged = save(open(Buffer.from(xml, 'utf16le'), native));
    const baseline = open(unchanged.bytes, native);
    assert.deepEqual(save(baseline).bytes, unchanged.bytes);
    const before = verifyArtwork(baseline, 'ABC-123', [104, 33, 34, 35, 13, 17, 18, 19, 70, 106], 3300);
    const field = getCode(baseline);
    assert.deepEqual(plain(field.data.code128Segments.map(segment => segment.srcField)), ['fs_lot', 'SecondSource']);
    field.data.code128Segments.reverse().forEach((segment, index) => { segment.index = index; });
    field.data.code128StructureDirty = true;
    const reordered = save(baseline);
    const reorderedXml = getFieldXml(reordered, field.name);
    assert.match(reorderedXml, /<Object Custom="keep"><DataType>5<\/DataType><Default><!\[CDATA\[123\]\]><\/Default><SrcField SrcFieldName="SecondSource"\/>/);
    assert.match(reorderedXml, /<!--keep-->/);
    const reopened = open(reordered.bytes, native);
    assert.deepEqual(plain(getCode(reopened).data.code128Segments.map(segment => segment.srcField)), ['SecondSource', 'fs_lot']);
    assert.equal(getCode(reopened).calcData, '123ABC-');
    const afterReorder = verifyArtwork(reopened, '123ABC-', [104, 17, 18, 19, 33, 34, 35, 13, 96, 106], 3300);
    assert.notEqual(afterReorder.artwork.path, before.artwork.path);

    const source = reopened.state.fieldByName.get('SecondSource');
    source.calcData = source.data.defaultValue = '0123456789';
    const countBeforeSave = reopened.encodedValues.length;
    const edited = save(reopened);
    if (native) assert.ok(reopened.encodedValues.slice(countBeforeSave).includes('0123456789ABC-'));
    const editedXml = getFieldXml(edited, field.name);
    assert.match(editedXml, /<Object Custom="keep"><DataType>5<\/DataType><Default><!\[CDATA\[0123456789\]\]><\/Default><SrcField SrcFieldName="SecondSource"\/>/);
    assert.match(editedXml, /<!--keep-->/);
    assert.equal(editedXml.match(/<Barcode>.*?<\/Barcode>/s)[0], reorderedXml.match(/<Barcode>.*?<\/Barcode>/s)[0]);
    assert.equal(getFieldXml(edited, 'PRODUCT_DATE'), getFieldXml(unchanged, 'PRODUCT_DATE'));

    const editedReopened = open(edited.bytes, native);
    const editedCode = getCode(editedReopened);
    assert.equal(editedCode.calcData, '0123456789ABC-');
    assert.deepEqual(plain(editedCode.geom), { x: 2508, y: 258, w: 4125, h: 1742 });
    assert.deepEqual(plain(editedCode.data.code128Segments.map(segment => segment.srcField)), ['SecondSource', 'fs_lot']);
    const afterEdit = verifyArtwork(editedReopened, '0123456789ABC-', [105, 1, 23, 45, 67, 89, 100, 33, 34, 35, 13, 76, 106], 4125);
    assert.notEqual(afterEdit.artwork.path, afterReorder.artwork.path);
    output.push({ bytes: [unchanged.bytes, reordered.bytes, edited.bytes], artwork: [before, afterReorder, afterEdit] });
  }
  assert.deepEqual(output[1], output[0]);
});

test('QR settings and untouched CIFF content save identically in legacy and WASM', async () => {
  const glyphRust = await loadRust();
  const fixture = fs.readFileSync(path.join(root, 'research/ciff-fields/oracle/barcode-qr-extensions.ciff'));
  const extension = '<VendorData><![CDATA[keep\r\nthese lines]]></VendorData>';
  const xml = decodeCiffBytes(fixture)
    .replace('<Header/>', '<Header DesignedFor="DataFlex 6530(53mm) - Continuous"/>')
    .replace('<W>0</W><H>0</H>', '<W>1450</W><H>1450</H>')
    .replace('<BcH>2540</BcH>', '<BcH>1450</BcH>')
    .replace('<Data/>', '<CalcData>ABC</CalcData><Data><Object><DataType>0</DataType><Default>ABC</Default></Object></Data>')
    .replace('<QR>', '<QR Vendor="keep">' + extension);
  const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, 'utf16le')]);
  function open(input, native) {
    const runtime = createProductionCiffRuntime(input);
    if (native) {
      runtime.context.glyphRust = glyphRust;
      vm.runInContext(adapter, runtime.context);
      runtime.context.installGlyphRustCiff();
    }
    reparse(runtime, native);
    return runtime;
  }
  const now = new Date('2026-11-26T12:00:00Z');
  const options = { clstOptions: { selectionMask: 0 } };
  const outputs = [];
  for (const native of [false, true]) {
    const runtime = open(bytes, native);
    const unchanged = runtime.save(now, options);
    assert.ok(unchanged.prepared.validation.ok);
    const originalField = /<Field Name="Field00">.*?<\/Field>/s.exec(unchanged.prepared.line2)[0];
    assert.ok(originalField.includes('<QR Vendor="keep">' + extension));

    runtime.state.fieldByName.get('Field00').barcode.qr.mirror = 0;
    const edited = runtime.save(now, options);
    assert.ok(edited.prepared.validation.ok);
    const editedField = /<Field Name="Field00">.*?<\/Field>/s.exec(edited.prepared.line2)[0];
    assert.equal(editedField, originalField.replace('<QRMirror>1</QRMirror>', '<QRMirror>0</QRMirror>'));
    assert.deepEqual([...edited.bytes.subarray(0, 2)], [0xff, 0xfe]);
    const savedXml = edited.bytes.subarray(2).toString('utf16le');
    assert.ok(savedXml.startsWith('<?xml version="1.0" encoding="UTF-16"?>\r\n'));
    assert.ok(savedXml.endsWith('\r\n'));
    const reopened = open(edited.bytes, native).state.fieldByName.get('Field00');
    assert.equal(reopened.calcData, 'ABC');
    assert.deepEqual(plain(reopened.barcode.qr), { moduleSize: 50, version: 3, errorLevel: 2, mirror: 0 });
    outputs.push([unchanged.bytes, edited.bytes]);
  }
  assert.deepEqual(outputs[1], outputs[0]);
});

test('legacy CIFF save and generated matrices stay identical with the real Rust adapter', async () => {
  const glyphRust = await loadRust();
  const files = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes:true })) {
      const filename = path.join(directory,entry.name);
      if (entry.isDirectory()) visit(filename);
      else if (/\.ciff$/i.test(filename)) files.push(filename);
    }
  };
  for (const directory of ['ciff','clarisoft','conservative','party']) visit(path.join(root,'tests/fixtures',directory));
  assert.ok(files.length >= 10);
  for (const filename of files) {
    const bytes = fs.readFileSync(filename);
    const old = createProductionCiffRuntime(bytes);
    const migrated = createProductionCiffRuntime(bytes);
    migrated.context.glyphRust = glyphRust;
    vm.runInContext(adapter, migrated.context);
    migrated.context.installGlyphRustCiff();
    reparse(old, false);
    reparse(migrated, true);
    for (const key of ['docMeta','subImage','dateOffsets','fields']) assert.deepEqual(plain(migrated.state[key]),plain(old.state[key]),`${path.basename(filename)} parsed ${key}`);
    const now = new Date('2026-11-08T12:34:56Z');
    for (let index = 0; index < old.state.fields.length; index++) {
      assert.equal(migrated.context.buildFieldXmlOneLine(migrated.state.fields[index], now), old.context.buildFieldXmlOneLine(old.state.fields[index], now), `${path.basename(filename)} new field ${index}`);
    }
    // Fixed mask makes ClSt generation deterministic in both save paths.
    const options = {clstOptions:{selectionMask:0}};
    const before = old.save(now, options);
    const after = migrated.save(now, options);
    assert.deepEqual(plain(after.prepared.validation), plain(before.prepared.validation), path.basename(filename));
    assert.deepEqual(after.bytes, before.bytes, path.basename(filename));
  }
});

test('Rust parser and save round trip match every importable research CIFF', async () => {
  const glyphRust = await loadRust();
  const files=[];
  const visit=directory=>{for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const p=path.join(directory,entry.name);if(entry.isDirectory())visit(p);else if(/\.ciff$/i.test(p))files.push(p);}};
  visit(path.join(root,'research'));
  visit(path.join(root,'tests/fixtures'));
  let imported=0, rejected=0, saved=0;
  for(const filename of files){
    const bytes=fs.readFileSync(filename);
    let old,migrated;
    try{old=createProductionCiffRuntime(bytes);migrated=createProductionCiffRuntime(bytes);}catch{rejected++;continue;}
    migrated.context.glyphRust=glyphRust;
    vm.runInContext(adapter,migrated.context);
    reparse(old,false);
    reparse(migrated,true);
    for(const key of ['docMeta','subImage','dateOffsets','fields']) assert.deepEqual(plain(migrated.state[key]),plain(old.state[key]),`${path.relative(root,filename)} parsed ${key}`);
    imported++;
    const now=new Date('2026-11-08T12:34:56Z');
    const options={clstOptions:{selectionMask:0}};
    let before;
    try{before=old.save(now,options);}catch(error){assert.throws(()=>migrated.save(now,options),{message:error.message},path.relative(root,filename));continue;}
    const after=migrated.save(now,options);
    assert.deepEqual(plain(after.prepared.validation),plain(before.prepared.validation),`${path.relative(root,filename)} validation`);
    assert.deepEqual(after.bytes,before.bytes,`${path.relative(root,filename)} save bytes`);
    saved++;
  }
  assert.ok(imported>=800,`Expected full research corpus, imported=${imported}`);
  console.log(`CIFF research: ${imported} models, ${saved} saves, ${rejected} rejected source files`);
});

test('Rust counter normalization matches JS and retains live field/counter identities', async () => {
  const glyphRust=await loadRust();
  const oracle=vm.createContext({clamp:(min,max,value)=>Math.max(min,Math.min(max,value))});
  vm.runInContext(fs.readFileSync(path.join(root,'public/modules/30-rendering.js'),'utf8'),oracle);
  const native=vm.createContext({glyphRust});
  vm.runInContext(adapter,native);
  for(const noOfChars of [null,0,1,4,12,16,22,309]) for(const startVal of [null,'','0','1','0x10','-15','12.7','wrong']) for(const stepSize of [0,1,3]) for(const preserveCurrent of [true,false]) {
    const field={fldType:'CounterText',calcData:'00127',data:{defaultValue:'007',counter:{noOfChars,startVal,endVal:'65535',stepSize,significance:2,clrStCntType:'Up',future:'preserved'}}};
    const expected=structuredClone(field);
    oracle.normalizeCounterField(expected,{preserveCurrent});
    const actual=structuredClone(field);
    const data=actual.data,counter=actual.data.counter;
    // Real Konva nodes contain cycles; the transport must send only domain data.
    actual._konva={}; actual._konva.self=actual._konva;
    native.normalizeCounterField(actual,{preserveCurrent});
    assert.equal(actual.data,data);
    assert.equal(actual.data.counter,counter);
    delete actual._konva;
    assert.deepEqual(plain(actual),plain(expected),JSON.stringify({noOfChars,startVal,stepSize,preserveCurrent}));
  }
});

test('new empty templates retain exact printer capabilities, rounding and XML', async () => {
  const glyphRust=await loadRust();
  const helpers={document:{getElementById:()=>null,querySelectorAll:()=>[]},internalToMm:value=>value/100,mmToInternal:value=>Math.round(value*100),resolveClStVersionInfo:()=> 'TOKEN'};
  const oracle=vm.createContext(helpers);
  vm.runInContext(coreSource,oracle);
  vm.runInContext(fs.readFileSync(path.join(root,'public/modules/20-xml-load.js'),'utf8'),oracle);
  vm.runInContext(fs.readFileSync(path.join(root,'public/modules/60-history-save.js'),'utf8'),oracle);
  const native=vm.createContext({...helpers,glyphRust});vm.runInContext(adapter,native);
  const models=vm.runInContext('[...TEMPLATE_TARGET_PRINTER_MODELS,"6530","unknown"]',oracle);
  for(const model of models)for(const mode of ['Intermittent','Continuous','continuous'])for(const width of [undefined,null,0,0.001,1.005,2.675,106.67,999]){
    assert.equal(native.buildEmptyTemplateXml(model,mode,width,width),oracle.buildEmptyTemplateXml(model,mode,width,width),JSON.stringify({model,mode,width}));
  }
});

test('Rust field writer preserves opaque XML across edits, reorder, add and removal', async () => {
  const glyphRust=await loadRust();
  const files=['ciff/22x22_reference_270days.ciff','conservative/external-text.ciff','conservative/offset-date.ciff','party/Party.ciff','clarisoft/Clarisoft_test_1.ciff'];
  const edits=[
    state=>{for(const [i,f]of state.fields.entries()){f.name=`Edited_${i}`;f.geom.x+=13;f.geom.y+=17;f.orientation=90;f.printed=!f.printed;}},
    state=>{for(const f of state.fields){if(f.fldType!=='Barcode'){f.data.defaultValue='Changed]]> <& text';f.calcData='Changed\r\ntext';f.text.face='Times New Roman';f.text.pitch=8;f.text.bold=true;f.text.boldWeight='800';f.data.locale='RU-RU';f.data.calendar='2';}}},
    state=>{for(const f of state.fields){if(f.fldType==='FixedText'){f.data.textEntryMode='user';f.data.hasVarText=true;f.data.userEnterData='123456';f.data.mask='####';f.data.fixedLen=true;f.data.maxChars=16;}}},
    state=>{for(const f of state.fields){if(f.fldType==='FixedText'){f.data.textEntryMode='fixed';f.data.hasVarText=false;f.data.fixedLen=false;f.data.maxChars=null;f.data.srcData=null;}}},
    state=>{for(const f of state.fields){const dm=f.barcode?.dataMatrix;if(dm){dm.segments.reverse();dm.segments.forEach((s,i)=>s.index=i);dm.structureDirty=true;}}},
    state=>{for(const f of state.fields){const dm=f.barcode?.dataMatrix;if(dm){dm.segments.splice(1,1);dm.segments.push({index:dm.segments.length,sourceObjectIndex:null,dataType:0,defaultValue:'new data',fixedLen:false,srcField:null});dm.structureDirty=true;}}},
    state=>{if(state.fields.length){const f=structuredClone(state.fields[0]);f.sourceName=null;f.name='NEW_FIELD';f.geom.x+=100;state.fields.splice(1,0,f);state.fields.pop();}},
  ];
  for(const relative of files)for(const [editIndex,edit]of edits.entries()){
    const source=fs.readFileSync(path.join(root,'tests/fixtures',relative));
    const text=source.subarray(2).toString('utf16le').replace('<Object','<Object Future="opaque"').replace('</Object>','<!--keep--><Future><Default>Do not change</Default></Future></Object>');
    const bytes=Buffer.concat([Buffer.from([255,254]),Buffer.from(text,'utf16le')]);
    const old=createProductionCiffRuntime(bytes),migrated=createProductionCiffRuntime(bytes);migrated.context.glyphRust=glyphRust;vm.runInContext(adapter,migrated.context);
    reparse(old,false);reparse(migrated,true);edit(old.state);edit(migrated.state);
    for(const runtime of [old,migrated])runtime.state.fieldByName=new Map(runtime.state.fields.map(f=>[f.name,f]));
    const now=new Date('2026-11-08T12:34:56Z'), options={clstOptions:{selectionMask:0}};
    const before=old.save(now,options),after=migrated.save(now,options);
    assert.equal(after.prepared.line2,before.prepared.line2,`${relative} edit${editIndex}`);
    assert.deepEqual(plain(after.prepared.validation),plain(before.prepared.validation),`${relative} edit${editIndex}`);
  }
});

test('Rust DataMatrix module geometry matches JS, including lazy source resolution', async () => {
  const glyphRust=await loadRust();
  const helpers={document:{getElementById:()=>null,querySelectorAll:()=>[]},internalToMm:value=>value/100};
  const oracle=vm.createContext(helpers);vm.runInContext(coreSource,oracle);vm.runInContext(fs.readFileSync(path.join(root,'public/modules/30-rendering.js'),'utf8'),oracle);vm.runInContext(fs.readFileSync(path.join(root,'public/modules/60-history-save.js'),'utf8'),oracle);
  const native=vm.createContext({...helpers,glyphRust});vm.runInContext(adapter,native);
  let oracleCalls=0,nativeCalls=0;
  oracle.getDataMatrixValueTokens=()=>{oracleCalls++;return oracle.tokenizeDataMatrixValue('~1010460123456789021ABC~d02993ABCD');};
  native.getDataMatrixValueTokens=()=>{nativeCalls++;return native.tokenizeDataMatrixValue('~1010460123456789021ABC~d02993ABCD');};
  for(const symbolSize of ['14X14','16X16','22X22','36X36','Auto','8X18','bad',''])for(const moduleSize of [null,0.08,0.33,0.5,1,5,33,'bad'])for(const quietMargin of [null,0,1,2.4]){
    const field={name:'DM',fldType:'Barcode',geom:{x:0,y:0,w:1200,h:800},barcode:{quietMargin,bcH:null,dataMatrix:{symbolSize,moduleSize}}};
    for(const [name,args]of [
      ['getDataMatrixEffectiveSymbolInfo',[field]],['getDataMatrixTotalModules',[field]],['getDataMatrixModuleSizeFromGeom',[field]],
      ['getDataMatrixEffectiveModuleSize',[field]],['getDataMatrixFieldSizeMm',[field]],['calculateDataMatrixBcH',[field]],
      ['getDataMatrixEffectiveModuleSize',[field,0.17]],['getDataMatrixFieldSizeMm',[field,0.17]],
    ]){
      oracleCalls=nativeCalls=0;
      const expected=oracle[name](...args),actual=native[name](...args);
      assert.deepEqual(plain(actual),plain(expected),JSON.stringify({name,symbolSize,moduleSize,quietMargin}));
      assert.equal(nativeCalls === 0,oracleCalls === 0,`lazy ${name}`);
      assert.ok(nativeCalls <= oracleCalls, `A single native calculation reuses its frozen token snapshot: ${name}`);
    }
  }
});
