// Regenerate independent DLL/reference vectors and JS differential snapshots.
// This script is a test oracle only. No production Rust path executes JavaScript.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../../..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const readJson = (name) => JSON.parse(read(name));
const units = (text) => text == null ? null : Array.from({ length: String(text).length }, (_, i) => String(text).charCodeAt(i));
const wire = (value) => {
  if (typeof value === 'string') {
    return value.isWellFormed() ? value : { units: units(value) };
  }
  if (Array.isArray(value)) return value.map(wire);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, wire(item)]));
  return value;
};
const globals = { glyphSystemTickCount: () => 0, state: { dateOffsets: [] } };
const ctx = vm.createContext(globals);
for (const name of ['calculated-data', 'encryption', 'tag-data', 'version-info']) {
  vm.runInContext(read(`public/modules/clst/${name}.js`), ctx);
}
const core = read('public/modules/00-core.js');
vm.runInContext(core.slice(core.indexOf('function getTextEntryMode('), core.indexOf('function getFieldFromLookup(')), ctx);
vm.runInContext(core.slice(core.indexOf('const MONTH_NAMES ='), core.indexOf('const EMPTY_TEMPLATE_PRINTER_MODELS')), ctx);
vm.runInContext(`function normalizeTimeFormat(value) { return String(value ?? '').replace(/'/g, ''); }
function pad2(value) { return String(value ?? 0).padStart(2, '0'); }
function toInt(v, fallback = 0) { if (v == null) return fallback; const n = parseInt(String(v).trim(), 10); return Number.isFinite(n) ? n : fallback; }`, ctx);
const rendering = read('public/modules/30-rendering.js');
vm.runInContext(rendering.slice(rendering.indexOf('function getTimeFormatTokens('), rendering.indexOf('function syncDynamicFieldCalcData(')), ctx);

const now = new Date(2026, 0, 31, 23, 4, 7);
const nowParts = {year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate(), hour: now.getHours(), minute: now.getMinutes(), second: now.getSeconds()};
const vectors = {
  provenance: {
    encryption: 'research/clst/native/oracle-comparison-cases.json; original DLL execution, 204 cases',
    compositions: 'research/clst/native/composition-results.json; independently executed original transform',
    optional: 'research/clst/optional/optional-composition-results.json; native transform and splitpath',
    calculatedData: 'production JavaScript differential snapshots plus original COM ResolveField references',
    sourceHashes: Object.fromEntries(['encryption', 'tag-data', 'version-info', 'calculated-data'].map((name) => [name, crypto.createHash('sha256').update(read(`public/modules/clst/${name}.js`)).digest('hex')])),
  },
  encryption: readJson('research/clst/native/oracle-comparison-cases.json').map((item) => ({ key: units(item.key), input: units(item.input), expected: item.native })),
  compositions: [], optional: [], paths: [], selections: [], calculatedData: [], primitives: [], dynamic: [],
};

for (const item of readJson('research/clst/native/composition-results.json').cases) {
  const count = Number(item.counterKey.slice(4));
  const fields = item.fieldValues || Array(count).fill('');
  if (!item.fieldValues && count) fields[0] = item.selectedPayload;
  vectors.compositions.push({args: {
    fieldValues: fields.map((value) => ({ units: units(value) })),
    dateOffsetCount: item.dateOffsetCount ?? Number(item.counterKey.slice(0, 2)),
    subImageCount: item.subImageCount ?? Number(item.counterKey.slice(2, 4)), mask: item.maskHex,
  }, expected: item.clStVersionInfo});
}
for (const item of readJson('research/clst/optional/optional-composition-results.json').cases) {
  vectors.optional.push({args: wire(item.input), expected: item.clStVersionInfo, fileMetadataUnits: units(item.fileMetadata)});
}
for (const line of read('research/clst/optional/splitpath-cases.jsonl').trim().split(/\r?\n/)) {
  const item = JSON.parse(line);
  vectors.paths.push({input: units(item.sourcePath), expected: units(item.metadataPlaintext)});
}
for (const count of [0, 1, 2, 3, 5, 31, 32, 33, 99, 120]) {
  for (const tick of [0, 1, 345, 0xffffffff, 0x80000000]) {
    const args = {fieldCount: count, tickCounts: [tick, tick, tick, tick]};
    vectors.selections.push({args, expected: ctx.createClStSelectionMask(Array(count).fill({}), now, args)});
  }
}

function calcCase(name, fields, options = {}) {
  ctx.state.dateOffsets = options.dateOffsets || [];
  const snapshot = ctx.prepareCiffCalculatedData(fields, now, {});
  const segmentValues = Array.from(snapshot.dataMatrixSegmentValues, ([field, values]) => [fields.indexOf(field), values == null ? null : values.map(units)]).sort((a, b) => a[0] - b[0]);
  vectors.calculatedData.push({ name, args: wire({ fields, now: nowParts, ...options }), values: fields.map((field) => units(snapshot.get(field))), segmentValues });
}
const nativeInputs = readJson('research/clst/implementation-2026-10-21/native-resolved-inputs.json');
const nativeResults = readJson('research/clst/implementation-2026-10-21/native-resolved-results.json').cases;
for (const input of nativeInputs) {
  const fields = input.fields.map((definition) => {
    const object = definition.objects[0]; const p = object.properties || {};
    return {name: definition.name, fldType: 'FixedText', data: {
      dataType: p.ClearStyleDataType ?? 0, defaultValue: p.DefaultData ?? '', staticAttr: object.static ? '1' : '0',
      hasVarText: object.type === 3, userEnterData: p.VariableTextUserEnteredData, fixedLen: p.FixedLength === 1,
      maxChars: p.MaximumCharacters, padChar: p.FixedLengthPadCharacter, padMode: p.FixedLengthPadMode,
      srcField: p.SourceFieldName, startChar: p.StartCharacter, noOfChars: p.NumberOfCharacters, selectMode: p.SelectMode,
    }};
  });
  calcCase(`native/${input.name}`, fields);
  const expected = nativeResults.find((value) => value.name === input.name);
  if (expected.status !== 'ok') throw Error(input.name);
  vectors.calculatedData.at(-1).values = fields.map((field) => expected.fields.find((item) => item.name === field.name).calculatedDataUnits || []);
}
calcCase('raw, unsupported, empty, prepared and cyclic', [
  {name:'RAW', fldType:'Graphic', calcData:'a\u0001b\0tail'},
  {name:'EMPTY', fldType:'External', calcData:''},
  {name:'PREPARED', fldType:'FixedText', calculatedData:'x\0y\ud83d'},
  {name:'UNKNOWN', fldType:'VendorType', data:{defaultValue:'not a resolved value'}},
  {name:'LOOP1', fldType:'FixedText', calcData:'SAVED1', data:{dataType:5,srcField:'LOOP2'}},
  {name:'LOOP2', fldType:'FixedText', calcData:'SAVED2', data:{dataType:5,srcField:'LOOP1'}},
]);
calcCase('DM ordering, sources, partial UTF16, fixed length', [
  {name:'DM', fldType:'Barcode', barcode:{dataMatrix:{segments:[
    {index:2,srcField:'SOURCE',startChar:1,noOfChars:2,selectMode:1,dataType:5,defaultValue:'old'},
    {index:0,dataType:0,staticAttr:'0',fixedLen:true,maxChars:5,padChar:'0',padMode:'Right',defaultValue:'AB'},
    {index:1,srcField:{name:'SOURCE',startChar:1,noOfChars:1},dataType:5},
    {index:3,srcField:'MISSING',defaultValue:'SAVED'},
  ]}}},
  {name:'SOURCE',fldType:'FixedText',calcData:'A😀BC'},
]);
calcCase('duplicate field names map to last occurrence', [
  {name:'X',fldType:'FixedText',calcData:'FIRST'},
  {name:'X',fldType:'FixedText',calcData:'LAST'},
  {name:'Y',fldType:'FixedText',data:{dataType:5,srcField:'X'}},
]);
calcCase('dynamic direct and DM same snapshot', [
  {name:'CLOCK',fldType:'TimeText',data:{dataType:1,defaultValue:"HH':'mm':'ss"}},
  {name:'DATE',fldType:'OffsetDateText',data:{dataType:3,defaultValue:"dd' 'MMM' 'yyyy",dateLocale:'ru',offsetRef:'DELTA'}},
  {name:'DM',fldType:'Barcode',barcode:{dataMatrix:{segments:[
    {index:0,srcField:'CLOCK'}, {index:1,srcField:'CLOCK'}, {index:2,dataType:2,defaultValue:'yyyy-MM-dd'},
  ]}}},
], {dateOffsets:[{name:'DELTA',default:{y:0,m:1,d:0}}]});

let seed = 0x9b31;
const rand = (max) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % max; };
const samples = ['', 'ABC', '12345', 'русский', 'A😀B', 'raw\u001dvalue', 'X\0Y'];
for (let i = 0; i < 160; i++) {
  const value = samples[rand(samples.length)];
  const fields = [
    {name:'A',fldType:'FixedText',calcData:value,data:{defaultValue:'fallback',staticAttr: rand(2) ? '0' : '1',fixedLen:!!rand(2),maxChars:rand(20),padChar:rand(2)?'0':32,padMode:rand(2),textEntryMode:rand(2)?'user':'fixed',userEnterData: rand(2)?value:''}},
    {name:'B',fldType:'FixedText',calcData:'stored',data:{dataType:5,srcField:{name:'A',startChar:rand(10),noOfChars:rand(12),selectMode:rand(2)}}},
    {name:'DM',fldType:'Barcode',barcode:{dataMatrix:{segments:[{index:1,srcField:'A'},{index:0,srcField:'B'},{index:2,dataType:0,defaultValue:'~d02993'}]}}},
  ];
  calcCase(`fuzz/${i}`, fields);
}
for (let i = 0; i < 200; i++) {
  const value = samples[rand(samples.length)];
  const source = {startChar:rand(20)-2,noOfChars:rand(15)-2,selectMode:rand(2)};
  vectors.primitives.push({method:'selectSource',args:wire({value,source}),expected:units(ctx.selectCiffSourceFieldData(value,source))});
  const data = {staticAttr:rand(3) ? '0':'1',fixedLen:!!rand(2),maxChars:rand(20),padChar:[32,0,'','😀','0'][rand(5)],padMode:rand(2)};
  vectors.primitives.push({method:'padFixed',args:wire({value,data}),expected:units(ctx.padCiffFixedLengthData(value,data))});
}
for (const kind of ['TimeText','DateText','OffsetDateText']) {
  const type = {TimeText:1,DateText:2,OffsetDateText:3}[kind];
  for (const format of ["HH':'mm':'ss", 'hh h m s', 'yyyy/MM/dd', 'dd MMM yy', "cl:jj''", 'constant', '']) {
    for (const locale of ['en','ru']) {
      const field = {fldType:kind,data:{dataType:type,defaultValue:format,dateLocale:locale,offsetRef:'DELTA'}};
      const dateOffsets = [{name:'DELTA',default:{y:0,m:1,d:-2}}]; ctx.state.dateOffsets = dateOffsets;
      vectors.dynamic.push({args:{field,now:nowParts,dateOffsets},eligible:ctx.canResolveCiffDynamicData(field),expected:units(ctx.getDynamicFieldValue(field,now))});
    }
  }
}
fs.mkdirSync(path.join(__dirname, 'fixtures'), {recursive:true});
fs.writeFileSync(path.join(__dirname, 'fixtures/clst-vectors.json'), JSON.stringify(wire(vectors))+'\n');
console.log(JSON.stringify(Object.fromEntries(Object.entries(vectors).filter(([,v])=>Array.isArray(v)).map(([k,v])=>[k,v.length]))));
