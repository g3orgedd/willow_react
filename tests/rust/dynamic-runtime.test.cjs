const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname,'../..');
const read=name=>fs.readFileSync(path.join(root,'public/modules',name),'utf8');
const { loadProductionGenerator } = require('../../scripts/generate-glyph-reference-case.cjs');
const plain=value=>JSON.parse(JSON.stringify(value));
let ready;
function rust(){return ready ||= (async()=>{const host=vm.createContext({Response,TextEncoder,TextDecoder,WebAssembly});vm.runInContext(read('rust-core.js'),host);return host.createGlyphRust(fs.readFileSync(path.join(root,'public/native/glyph_core.wasm')));})();}
function context(glyphRust){let ctx;const run=vm.runInContext;vm.runInContext=(code,c,...rest)=>{ctx=c;return run(code,c,...rest);};try{loadProductionGenerator();}finally{vm.runInContext=run;}const input=read('50-inputs.js');vm.runInContext(input.slice(input.indexOf('function normalizeTimeFormat')),ctx);vm.runInContext('globalThis.editorState = state;',ctx);if(glyphRust){ctx.glyphRust=glyphRust;for(const file of ['rust-clst-adapter.js','rust-dynamic-adapter.js'])vm.runInContext(read(file),ctx);}return ctx;}
test('Rust date/time templates preserve token precedence, literals, separators and invalid UTF-16',async()=>{
  const before=context(),after=context(await rust());
  const formats=[null,undefined,'',0,1,NaN,Infinity,"HH':'mm':'ss",'hh:mm h:m:s','dd/MM/yyyy','yyyyMMdd','MMM yy','bad','HHHhhhhmmms','yyyyyyyyyyy',"dd'🙂'MM'\ud800'yyyy",'\0dd','русский dd MMM yyyy'];
  for(const value of formats){assert.equal(after.normalizeTimeFormat(value),before.normalizeTimeFormat(value));for(const prefix of ['Time','Date']){
    assert.deepEqual(plain(after[`get${prefix}FormatTokens`](value)),plain(before[`get${prefix}FormatTokens`](value)));
    for(const method of ['Preset','']){const name=method?`get${prefix}Format${method}`:`get${prefix}Separator`;assert.equal(after[name](value),before[name](value),name+' '+String(value));}
    for(const sep of [undefined,null,'','.',':','/',"'",'🙂','\ud800',0,Infinity])assert.equal(after[`build${prefix}TemplateFormat`](value,sep),before[`build${prefix}TemplateFormat`](value,sep));
  }}
});
test('Rust dynamic formatting and date offsets match host DST, leap days, invalid dates and operation ordering',async()=>{
  const before=context(),after=context(await rust()),previous=process.env.TZ,offsets=new Set();
  try{for(const zone of ['UTC','Europe/Moscow','America/New_York','Europe/Berlin','Australia/Lord_Howe']){
    process.env.TZ=zone;offsets.add(new Date(2024,5,1).getTimezoneOffset());
    const dates=[new Date(2024,0,31,23,59,58),new Date(2024,1,29,12,3,4),new Date(2024,2,10,1,30),new Date(2024,10,3,1,30),new Date(2024,2,31,1,30),new Date(2024,9,27,1,30),new Date(2024,9,6,1,45),new Date(NaN),new Date(-8640000000000000)];
    const deltas=[null,{}, {y:1,m:1,d:-2},{y:0,m:1,d:0},{d:1},{d:-1},{y:'1.9xyz',m:'-1e2',d:'  +3days'},{y:1e21,m:1e-7,d:NaN},{d:999999999}];
    for(const date of dates)for(const delta of deltas){
      const a=before.applyDateOffsetDelta(date,delta),b=after.applyDateOffsetDelta(date,delta);assert.ok(Object.is(b.getTime(),a.getTime()),JSON.stringify({zone,date,delta,b:b.toString(),a:a.toString()}));
      assert.deepEqual(plain(after.getComputedDateOffsetCurrent({default:delta},date)),plain(before.getComputedDateOffsetCurrent({default:delta},date)));
      for(const ctx of [before,after])ctx.editorState.dateOffsets=[{name:'OFFSET',default:delta}];
      for(const fldType of ['TimeText','DateText','OffsetDateText','FixedText'])for(const format of ['HH:mm:ss hh h m s','dd.MM.yyyy MMM yy',"dd'🙂'MM'\ud800'yyyy",'']){
        const field={fldType,data:{defaultValue:format,dateLocale:'ru',offsetRef:'OFFSET'}};
        for(const method of ['getDynamicFieldValue','getTimeTextValue','getDateTextValue'])assert.equal(after[method](field,date),before[method](field,date),`${zone} ${method} ${fldType} ${date} ${JSON.stringify(delta)} ${format}`);
      }
    }
  }assert.ok(offsets.size>=4,'TZ tests must actually use different host timezone offsets');}finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});
test('Rust text entry and stored value selection preserve source identities and builtin ClSt dynamic callbacks',async()=>{
  const before=context(),after=context(await rust());
  for(const fldType of ['FixedText','DateText','CounterText',''])for(const textEntryMode of ['user','fixed',''])for(const hasVarText of [undefined,false,true])for(const value of ['',0,5,false,null,'\ud800',{},['x']]){
    const field={fldType,calcData:'stored',data:{textEntryMode,hasVarText,staticAttr:'0',defaultValue:'default',userEnterData:value,mask:''}};
    for(const method of ['getTextEntryMode','isUserEnteredTextField','getFieldSubtypeLabel','wantsVarTextStructure'])assert.deepEqual(after[method](field),before[method](field));
    assert.equal(after.getStoredTextFieldValue(field),before.getStoredTextFieldValue(field));
  }
  for(const fldType of ['DateText','OffsetDateText','TimeText','FixedText'])for(const format of ['dd MMM yyyy','MMM','HH:mm',''])for(const calculated of ['January','Январь','Ё','ё','Ω'])assert.equal(after.inferDateLocale(fldType,format,calculated),before.inferDateLocale(fldType,format,calculated),JSON.stringify({fldType,format,calculated}));
  const now=new Date(2024,1,29,17,42,13),fields=[{name:'Date',fldType:'OffsetDateText',data:{dataType:3,defaultValue:'dd.MM.yyyy',offsetRef:'OFFSET'}}];
  for(const ctx of [before,after]){ctx.editorState.fields=fields;ctx.editorState.fieldByName=new Map(fields.map(f=>[f.name,f]));ctx.editorState.dateOffsets=[{name:'OFFSET',default:{y:1,m:1,d:2}}];}
  assert.equal(after.makePreviewText(fields[0],now),before.makePreviewText(fields[0],now));
});
test('Generated preset offsets use the same local Date boundary for skipped calendar days',async()=>{
  const before=context(),after=context(await rust()),previous=process.env.TZ;
  try{process.env.TZ='Pacific/Apia';
    for(const ctx of [before,after])vm.runInContext(`{ const RealDate = Date; Date = class extends RealDate { constructor(...args) { super(...(args.length ? args : [2011,11,29,12,0,0])); } }; }`,ctx);
    vm.runInContext(read('rust-preset-recipe-adapter.js'),after);
    for(const offset of [{days:1},{years:1,months:1,days:-1},{years:1e21},{days:999999999}])assert.deepEqual(plain(after.createPresetDateOffset('DATE',offset)),plain(before.createPresetDateOffset('DATE',offset)),JSON.stringify(offset));
    const field={name:'DATE',fldType:'OffsetDateText',data:{dataType:3,offsetRef:'OFFSET',defaultValue:'dd.MM.yyyy'}};
    for(const ctx of [before,after]){ctx.editorState.dateOffsets=[{name:'OFFSET',default:{d:1}}];ctx.editorState.fieldByName=new Map([['DATE',field]]);}
    const date=new Date(2011,11,29,12);assert.equal(after.prepareCiffCalculatedData([field],date).get(field),before.prepareCiffCalculatedData([field],date).get(field));
  }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});
