const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const { loadProductionGenerator, createReferenceDraft, serializeGeneratedPreset } = require('../../scripts/generate-glyph-reference-case.cjs');
const plain = value => JSON.parse(JSON.stringify(value));
const source = name => fs.readFileSync(path.join(root, 'public/modules', name), 'utf8');
let ready;
function rust() {
  return ready ||= (async () => {
    const host = vm.createContext({ Response, TextEncoder, TextDecoder, WebAssembly });
    vm.runInContext(source('rust-core.js'), host);
    return host.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
  })();
}
function production(glyphRust) {
  let context;
  const run = vm.runInContext;
  vm.runInContext = (code, ctx, ...args) => { context = ctx; return run(code, ctx, ...args); };
  try { loadProductionGenerator(); } finally { vm.runInContext = run; }
  const inputSource = source('50-inputs.js');
  vm.runInContext(inputSource.slice(inputSource.indexOf('function normalizeTimeFormat')), context);
  vm.runInContext(`{ const OriginalDate = Date; Date = class extends OriginalDate { constructor(...args) { super(...(args.length ? args : [2024, 0, 31, 23, 41, 19])); } }; }`, context);
  if (glyphRust) {
    context.glyphRust = glyphRust;
    for (const name of ['rust-clst-adapter.js', 'rust-ciff-adapter.js', 'rust-editor-adapter.js', 'rust-dynamic-adapter.js', 'rust-preset-adapter.js', 'rust-preset-recipe-adapter.js']) vm.runInContext(source(name), context);
  }
  return context;
}
test('Rust preset recipes preserve complete models, offsets, layout and XML on every printer and symbol', async () => {
  const before = production(), after = production(await rust());
  const models = vm.runInContext('TEMPLATE_TARGET_PRINTER_MODELS', before);
  const sizes = ['14X14','16X16','18X18','20X20','22X22','24X24','26X26','32X32','36X36'];
  let index = 0;
  for (const printerModel of models) for (const dataSourceMode of ['server-full','server-dm-printer-rest','party-code']) for (const symbolSize of sizes) {
    const input = plain(before.createDefaultTemplatePresetDraft());
    Object.assign(input, { creationKind: 'preset-builder', dataSourceMode });
    input.base.printerModel = printerModel;
    input.base.widthMm = Math.min(input.base.widthMm, index % 3 ? 39.17 : 16);
    input.base.heightMm = index % 4 ? 28.92 : 15;
    Object.assign(input.dataMatrix, { symbolSize, moduleSize: [0.17,0.25,0.33,0.5][index % 4], snValue: index % 2 ? '0000000000000' : '000000' });
    input.partyCode = { withBoxCounter: Boolean(index & 1), withWeight: Boolean(index & 2), gtinFieldName: index & 4 ? 'GTIN2' : 'GTIN' };
    for (const [key, field] of Object.entries(input.fields)) {
      field.enabled = true;
      if (field.offset) field.offset = { years: 1, months: -1, days: key === 'expirationDate' ? 270 : 0 };
    }
    assert.deepEqual(plain(after.generateTemplatePreset(input)), plain(before.generateTemplatePreset(input)), `${printerModel} ${dataSourceMode} ${symbolSize} case ${index}`);
    index++;
  }
});
test('Rust draft normalization, validation and printer synchronization preserve edge cases', async () => {
  const before = production(), after = production(await rust());
  const inputs = [{}, { creationKind:'empty' }, { extra: 2, base:{ extra:'yes' }, fields:{ unknown:{ enabled:true }, party:{extra:8} } }];
  for (const value of [null,'',0,-1,2.675,'bad','10','0x10',0.001,106.67,999,NaN,Infinity,-Infinity]) {
    inputs.push({ creationKind:'preset-builder', dataSourceMode:'party-code', base:{widthMm:value,heightMm:value,printerModel:'6420',printMode:'bad'}, dataMatrix:{moduleSize:value,symbolSize:'auto'}, fields:{expirationDate:{enabled:true,offset:{days:value}}} });
  }
  for (const input of inputs) {
    for (const key of ['widthMm','heightMm']) assert.ok(Object.is(after.normalizeTemplatePresetDraft(input).base[key],before.normalizeTemplatePresetDraft(input).base[key]),'numeric draft '+key);
    for (const method of ['normalizeTemplatePresetDraft','validateTemplatePresetDraft','generateTemplatePreset']) assert.deepEqual(plain(after[method](input)), plain(before[method](input)), method+' '+JSON.stringify(input));
    for (const printer of ['6320','DataFlex 6530(107mm)','bad']) assert.deepEqual(plain(after.synchronizeTemplatePresetDraftPrinter(input,printer)), plain(before.synchronizeTemplatePresetDraftPrinter(input,printer)));
  }
});
test('Rust field helper factories, party composition and date format recipes match independent JS', async () => {
  const before = production(), after = production(await rust());
  for (const box of [false,true]) for(const gtin of ['GTIN','GTIN2','unknown']) for(const weight of [false,true]) {
    for(const method of ['getPartyCodeComposition','createPartyCodeHelperFields']) assert.deepEqual(plain(after[method](box,gtin,weight)),plain(before[method](box,gtin,weight)));
  }
  for (const name of ['C1','C2','C3','C4','SN','GTIN','KRIPTO','KRIPTO2','unknown']) for(const value of ['','a','000000','0000000000000','АБ😀~']) assert.deepEqual(plain(after.createPresetHelperField(name,value)),plain(before.createPresetHelperField(name,value)));
  for(const key of ['productDate','expirationDate','packingDate','party','time']) for(const generation of ['printer-current','printer-offset','server']) for(const format of ['dd/MM/yy','yyyyMMMdd','dd.MM.yyyy','HH:mm:ss',"dd'.'MM'.'yy",'bad','']) {
    const config = { generation,format,separator:'-',locale:'ru',defaultValue:'Пример',offset:{years:1,months:1,days:-2},maxChars:9 };
    const a=[],b=[];
    const expected = before.createPresetAdditionalField(key,key,config,'server-dm-printer-rest',a);
    const actual = after.createPresetAdditionalField(key,key,config,'server-dm-printer-rest',b);
    assert.deepEqual(plain(actual),plain(expected),key+' '+generation+' '+format);assert.deepEqual(plain(b),plain(a));
  }
});
test('Rust generated reference template serializes to identical legacy CIFF bytes', async () => {
  const before=production(),after=production(await rust()),draft=createReferenceDraft(before);
  assert.deepEqual(serializeGeneratedPreset(after,after.generateTemplatePreset(draft)),serializeGeneratedPreset(before,before.generateTemplatePreset(draft)));
});
test('Rust DataMatrix field recipes preserve module inference, BcH, long source lists and generated names', async () => {
  const before=production(),after=production(await rust());
  for (const symbolSize of ['Auto','14X14','22X22','32X32','36X36','8X18','bad']) for (const moduleSize of [null,'',0,0.08,0.17,0.5,1.33,5,50,'bad']) {
    const config={symbolSize,moduleSize,snValue:'0000000000000'};
    const helperFields=before.createDataMatrixHelperFields(config);
    helperFields.push({ name:'Field00',data:{defaultValue:'unused'},calcData:'unused' });
    const map=new Map(helperFields.map(field=>[field.name,field]));
    assert.deepEqual(plain(after.createDataMatrixField(config,map)),plain(before.createDataMatrixField(config,map)),JSON.stringify(config));
  }
});
