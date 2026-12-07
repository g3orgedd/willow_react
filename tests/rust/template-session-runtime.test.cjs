const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createProductionCiffRuntime } = require('../helpers/ciff-production-harness.cjs');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
function sameText(actual, expected, message) {
  if (actual === expected) return;
  let index=0;while(index<actual.length&&actual[index]===expected[index])index++;
  assert.fail(`${message} at ${index}\nactual ${actual.slice(Math.max(0,index-80),index+200)}\nexpected ${expected.slice(Math.max(0,index-80),index+200)}`);
}
const baseBytes = fs.readFileSync(path.join(root, 'tests/fixtures/ciff/22x22_1_fixed.ciff'));
async function rust() {
  const context = vm.createContext({ WebAssembly, Response, TextEncoder, TextDecoder });
  vm.runInContext(read('public/modules/rust-core.js'), context);
  return context.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
}
function runtime(core, bytes = baseBytes) {
  const runtime = createProductionCiffRuntime(bytes), c = runtime.context;
  c.EMPTY_TEMPLATE_PRINT_MODES = ['Continuous', 'Intermittent'];
  c.structuredClone = plain;
  vm.runInContext(read('public/modules/70-template-tabs.js'), c);
  c.events = [];
  c.appLogger = Object.fromEntries(['log','state','action','error'].map(name => [name, (...args) => c.events.push([name, plain(args)])]));
  c.renderAll = () => c.events.push(['render']);
  c.updateUndoRedoButtons = () => c.events.push(['buttons']);
  c.getSelectedNames = () => c.state.selectedNames || [];
  c.setSelectedNames = (names, selectedName) => { c.state.selectedNames = names.slice(); c.state.selectedName = selectedName; };
  if (core) {
    c.glyphRust = core;
    for (const file of ['rust-save-adapter.js','rust-snapshot-adapter.js']) vm.runInContext(read('public/modules/' + file), c);
  }
  return runtime;
}
function tabsOf(c) { return plain(vm.runInContext('tabsState', c)); }
function setTabs(c, tabs, active = tabs[0]?.id ?? null) {
  c.inputTabs = plain(tabs); c.inputActive = active;
  vm.runInContext('tabsState={tabs:inputTabs,activeTabId:inputActive}', c);
}
function workflow(core, tabs, active) {
  const c = runtime(core).context;
  setTabs(c, tabs, active);
  c.captureActiveTemplateTab = () => c.getActiveTemplateTab();
  for (const name of ['hideTemplateTabTooltip','closeTemplateTabMenu','restoreEmptyTemplateWorkspace','persistTemplateTabsNow']) c[name] = (...args) => c.events.push([name, plain(args)]);
  c.restoreTemplateTabState = tab => { c.events.push(['restore', tab?.id]); return true; };
  c.openTemplateTabWarningModal = operation => { c.events.push(['warning', plain(operation)]); return true; };
  c.openSaveTemplateModal = () => { c.events.push(['save']); return c.openSaveResult !== false; };
  c.closeTemplateTabWarningModal = options => c.events.push(['hideWarning', plain(options)]);
  c.switchTemplateTab = id => {
    c.events.push(['switch', id]);
    if (c.switchResult === false) return false;
    c.switchId = id; vm.runInContext('tabsState.activeTabId=switchId', c); return true;
  };
  return c;
}
test('capturing a current tab keeps undo and redo snapshots without migrating the whole history', async () => {
  const core = await rust();
  const methods = [];
  const c = runtime({ call(method, args) {
    methods.push(method);
    return core.call(method, args);
  } }).context;
  c.captureCurrentTemplateView = () => ({});
  c.markActiveTemplateTabDirty = () => {};
  const savedFingerprint = c.createCurrentTemplateContentFingerprint();
  setTabs(c, [{ id: 'tab', savedFingerprint }]);
  c.pushHistory(true);
  for (let i = 0; i < 6; i++) {
    c.pushHistory();
    c.state.fields[0].geom.x += 1;
  }
  c.undo();
  const expectedHistory = plain(c.history);
  const expectedSnapshot = c.snapshotState();
  methods.length = 0;
  const tab = c.captureActiveTemplateTab();
  assert.equal(tab.isDirty, true);
  assert.equal(tab.templateState.editorSnapshot, expectedSnapshot);
  assert.deepEqual(plain(tab.templateState.history), expectedHistory);
  assert.equal(methods.includes('snapshot.attachState'), false);
  assert.equal(methods.filter(method => method === 'templateSession.snapshot').length, 1);
});
test('actual WASM snapshots, fingerprints and history retain byte order and undo/redo effects', async () => {
  const core = await rust(), a = runtime().context, b = runtime(core).context;
  for (const c of [a,b]) c.markActiveTemplateTabDirty = () => c.events.push(['dirty']);
  for (let index = 0; index < 120; index++) {
    for (const c of [a,b]) {
      const f = c.state.fields[0];
      f.orientation = ['90tail', 270, -90, '180', null, 0][index % 6];
      f._nativeTextGeometryDirty = index % 3 ? undefined : true;
      f._nativeTextFontDirty = index % 4 ? false : 'yes';
      f.data.unknown = { z: index / 13, a: index, 12: 1, 2: 3 };
      c.state.selectedNames = [f.name]; c.state.selectedName = f.name;
      c.state.showHiddenOnCanvas = index % 2 === 0;
    }
    sameText(b.snapshotState(), a.snapshotState(), 'snapshot ' + index);
    sameText(b.createCurrentTemplateContentFingerprint(), a.createCurrentTemplateContentFingerprint(), 'fingerprint ' + index);
  }
  for (const c of [a,b]) { c.events = []; c.pushHistory(true); }
  const historyArrays = [a.history.undo,b.history.undo];
  for (let index = 0; index < 8; index++) for (const c of [a,b]) {
    c.pushHistory(); c.state.fields[0].data.defaultValue = 'edit ' + index;
    c.state.fields[0].calcData = 'edit ' + index;
  }
  assert.equal(a.history.undo, historyArrays[0]); assert.equal(b.history.undo, historyArrays[1]);
  for (const action of ['undo','undo','redo','undo','undo','undo','redo','redo','redo','redo','redo','undo']) {
    a[action](); b[action]();
    sameText(b.snapshotState(), a.snapshotState(), action);
    assert.deepEqual(plain(b.history), plain(a.history), action);
  }
  assert.deepEqual(b.events, a.events);
  for (const c of [a,b]) { c.state.xmlDoc = null; }
  assert.equal(b.createCurrentTemplateContentFingerprint(), a.createCurrentTemplateContentFingerprint());
});
test('actual WASM tab titles, printer metadata and close-neighbor selection match the legacy editor', async () => {
  const core = await rust(), a = runtime().context, b = runtime(core).context;
  const tabs = [{ id:'a',title:'tabs.untitled' },{ id:'b',title:'tabs.untitled 2' },{ id:'c',title:'third' }];
  for (const c of [a,b]) setTabs(c,tabs,'b');
  for (const value of [undefined,null,'','  .xml  ','C:\\a\\Name.CIFF','/a/b/name.xml','name.txt','a\n/b.ciff','a/b\nc.xml',42,{},['a','b'],'\ufeff x.ciff\ufeff']) assert.equal(b.normalizeTemplateTabTitle(value),a.normalizeTemplateTabTitle(value),String(value));
  assert.equal(b.getNextUntitledTemplateTitle(),a.getNextUntitledTemplateTitle());
  for (const action of ['close','close-all','close-others','close-right','unknown']) for (const reference of ['a','b','c','missing',null]) assert.deepEqual(plain(b.getTemplateTabCloseIds(action,reference)),plain(a.getTemplateTabCloseIds(action,reference)));
  for (const active of ['a','b','c','missing',null]) for (let mask = 0; mask < 8; mask++) {
    const ids = tabs.filter((_, index) => mask & (1 << index)).map(tab => tab.id);
    assert.equal(b.getNextActiveTemplateTabIdAfterClose(tabs,active,new Set(ids)),a.getNextActiveTemplateTabIdAfterClose(tabs,active,new Set(ids)));
  }
  for (const designedFor of ['DataFlex 6330(53mm) - Continuous',' DataFlex 6320 (32,5 mm)- intermittent ','Unknown','x\n - Continuous','']) for (const printerModel of [undefined,'','Custom(12mm)']) for (const printMode of [undefined,'Continuous','INTERMITTENT','invalid']) {
    const input = {designedFor,printerModel,printMode}; assert.deepEqual(plain(b.getTopbarPrinterDetails(input)),plain(a.getTopbarPrinterDetails(input)),JSON.stringify(input));
  }
  for (const size of [null,0,5333,'1600',-1,'invalid',{},false]) for (const active of ['a','b']) {
    const tab = {id:'a',title:'meta',isDirty:1,templateState:{raw:{line2:'xml'},editorSnapshot:JSON.stringify({subImage:{workspaceWidth:size,maxWidth:800,width:900,workspaceHeight:size,maxHeight:0},fields:[{},{}],docMeta:{designedFor:'DataFlex (53mm) - Continuous'}})}};
    for (const c of [a,b]) { setTabs(c,[tab,{id:'b'}],active); c.state.subImage.workspaceWidth=size; }
    assert.deepEqual(plain(b.getTemplateTabMetadata(tab)),plain(a.getTemplateTabMetadata(tab)),String(size)+' '+active);
  }
});
test('actual WASM tab close transactions retain object identity, dirty warnings, selection and save queues', async () => {
  const core = await rust();
  const tabs = [{id:'a',title:'A',isDirty:false},{id:'b',title:'B',isDirty:true},{id:'c',title:'C',isDirty:true},{id:'d',title:'D',isDirty:false}];
  for (const active of ['a','b','d','missing']) for (const ids of [[],['missing'],['b'],['a','b'],['a','a','c','missing'],['a','b','c','d']]) for (const previous of [undefined,'c','missing']) {
    const a=workflow(null,tabs,active),b=workflow(core,tabs,active), retained=vm.runInContext('tabsState.tabs',b).slice();
    assert.equal(b.closeTemplateTabs(ids,{activeTabIdBeforeClose:previous}),a.closeTemplateTabs(ids,{activeTabIdBeforeClose:previous}));
    assert.deepEqual(tabsOf(b),tabsOf(a)); assert.deepEqual(b.events,a.events);
    for(const tab of vm.runInContext('tabsState.tabs',b)) assert.ok(retained.includes(tab),'retained tabs keep object identity');
  }
  for (const ids of [[],['a'],['b','b'],['a','b','missing']]) {
    const a=workflow(null,tabs,'a'),b=workflow(core,tabs,'a');
    assert.equal(b.requestCloseTemplateTabs(ids,{action:'close-all'}),a.requestCloseTemplateTabs(ids,{action:'close-all'}));
    assert.deepEqual(tabsOf(b),tabsOf(a)); assert.deepEqual(b.events,a.events);
  }
  for (const dirty of [[],['b'],['b','c'],['missing']]) for(const currentTabId of [null,'b']) for(const switchResult of [true,false]) for(const openSaveResult of [true,false]) {
    const contexts=[workflow(null,tabs,'a'),workflow(core,tabs,'a')];
    for(const c of contexts){c.operation={tabIds:['a','b','c'],dirtyTabIds:dirty,activeTabIdBeforeClose:'a',currentTabId};c.switchResult=switchResult;c.openSaveResult=openSaveResult;vm.runInContext('pendingSaveAndCloseTemplateTabs=operation',c);c.continueSaveAndCloseTemplateTabs();}
    const[a,b]=contexts;assert.deepEqual(plain(vm.runInContext('pendingSaveAndCloseTemplateTabs',b)),plain(vm.runInContext('pendingSaveAndCloseTemplateTabs',a)));assert.deepEqual(tabsOf(b),tabsOf(a));assert.deepEqual(b.events,a.events);
  }
  for(const pending of [null,{tabIds:['a','b','c'],activeTabIdBeforeClose:'c'}]){
    const contexts=[workflow(null,tabs,'a'),workflow(core,tabs,'a')];for(const c of contexts){c.pending=plain(pending);vm.runInContext('pendingCloseTemplateTabsOperation=pending',c);c.saveAndClosePendingTemplateTabs();}
    assert.deepEqual(plain(vm.runInContext('pendingSaveAndCloseTemplateTabs',contexts[1])),plain(vm.runInContext('pendingSaveAndCloseTemplateTabs',contexts[0])));assert.deepEqual(contexts[1].events,contexts[0].events);
  }
});
test('actual WASM persisted tab admission matches malformed records and historical source migrations', async () => {
  const core=await rust(), initial=runtime().context;
  const state={raw:{line1:initial.state.line1,line2:initial.state.line2},editorSnapshot:initial.snapshotState(),history:{undo:[],redo:[]}};
  for(const version of [1,2,3,4]) for(const activeTabId of ['a','missing',null]){
    const stored={version,activeTabId,tabs:[null,{}, {id:'bad',title:'bad',templateState:{}},{id:'a',title:'C:\\old\\A.CIFF',templateState:state,isDirty:0},{id:'b',title:' ',templateState:state,isDirty:1,templateId:'stable',savedFingerprint:'saved'}]};
    const contexts=[workflow(null,[]),workflow(core,[])];
    for(const c of contexts){c.localStorage={getItem:()=>JSON.stringify(stored)};c.restoreResult=c.restoreTemplateTabsFromStorage();}
    assert.equal(contexts[1].restoreResult,contexts[0].restoreResult);assert.deepEqual(tabsOf(contexts[1]),tabsOf(contexts[0]));assert.deepEqual(contexts[1].events,contexts[0].events);
  }
});
test('actual WASM save transaction, ClSt metadata policy and committed source indices match legacy CIFF fixtures', async () => {
  const core=await rust(),files=[];
  const walk=directory=>{for(const entry of fs.readdirSync(directory,{withFileTypes:true})){const filename=path.join(directory,entry.name);if(entry.isDirectory())walk(filename);else if(/\.ciff$/i.test(filename))files.push(filename);}};
  walk(path.join(root,'tests/fixtures'));walk(path.join(root,'research'));
  const now=new Date('2026-11-08T12:34:56Z');
  let checked=0;
  for(const filename of files){const bytes=fs.readFileSync(filename);let a,b;try{a=runtime(null,bytes).context;b=runtime(core,bytes).context;}catch{continue;}
    const options={clstOptions:{maskBytes:[1,2,3,4,5,6,7,8]}};
    let av,bv,ae,be;try{av=a.prepareCiffForSave(now,options);}catch(error){ae=error.message;}try{bv=b.prepareCiffForSave(now,options);}catch(error){be=error.message;}
    assert.equal(be,ae,path.basename(filename));if(ae)continue;
    for(const key of ['line1','line2','outputText','validation','draftStateSnapshot'])if(typeof av[key]==='string')sameText(bv[key],av[key],path.basename(filename)+' '+key);else assert.deepEqual(plain(bv[key]),plain(av[key]),path.basename(filename)+' '+key);
    assert.equal(b.commitPreparedCiffToState(bv),a.commitPreparedCiffToState(av));sameText(b.snapshotState(),a.snapshotState(),path.basename(filename)+' committed');
    checked++;
  }
  assert.ok(checked>=900);
  const a=runtime().context,b=runtime(core).context;
  for(const c of [a,b]){c.state.fields=[{name:'new',sourceName:null,barcode:{dataMatrix:{structureDirty:false,segments:[{sourceObjectIndex:9},{sourceObjectIndex:4}]}}},{name:'unchanged',sourceName:'old',barcode:{dataMatrix:{structureDirty:false,segments:[{sourceObjectIndex:9}]}}},{name:'changed',sourceName:'old',barcode:{dataMatrix:{structureDirty:true,segments:[{}]}}}];c.state.dateOffsets=[{name:'offset',sourceName:'old'}];}
  const field=b.state.fields[0],segment=field.barcode.dataMatrix.segments[0],offset=b.state.dateOffsets[0];
  for(const prepared of [null,{}, {line1:'xml'}, {line1:'<?xml version="1.0"?>',line2:'<ImageDesign/>'}])assert.equal(b.commitPreparedCiffToState(prepared),a.commitPreparedCiffToState(prepared));
  assert.equal(b.snapshotState(),a.snapshotState());assert.equal(b.state.fields[0],field);assert.equal(field.barcode.dataMatrix.segments[0],segment);assert.equal(b.state.dateOffsets[0],offset);
  for(const validation of [{},{structuralErrors:['X','Y'],invalidPrintableFieldNames:['F'],invalidHardwareFieldNames:['D']},{structuralErrors:'wrong'}])assert.equal(b.formatCiffCompatibilityErrors(validation),a.formatCiffCompatibilityErrors(validation));
});
test('save-time source slicing preserves UTF16 code units and prepared-value absence',async()=>{
  const core=await rust(),c=runtime().context;
  const fields=[{name:'S'},{name:'D',barcode:{dataMatrix:{segments:[{srcField:'S',startPos:1,noOfChars:1},{srcField:'missing'},{srcField:'S',startPos:0,noOfChars:3}]}}},{name:'T',data:{dataType:'5',srcField:'S',startPos:2,noOfChars:1}}];
  for(const value of ['a😀z','\ud800X','',null]){
    const units=value==null?null:{units:Array.from({length:value.length},(_,i)=>value.charCodeAt(i))};
    const result=plain(core.call('templateSession.applyCalculated',{fields,values:[units,null,null]}));
    const expected=fields.map((field,index)=>({setCalculated:index===0&&value!=null,segments:[],defaultUnits:null}));
    if(value!=null){for(const [index,segment]of fields[1].barcode.dataMatrix.segments.entries())if(segment.srcField==='S'){const selected=c.selectCiffSourceFieldData(value,segment);expected[1].segments.push({index,units:Array.from({length:selected.length},(_,i)=>selected.charCodeAt(i))});}const selected=c.selectCiffSourceFieldData(value,fields[2].data);expected[2].defaultUnits=Array.from({length:selected.length},(_,i)=>selected.charCodeAt(i));}
    assert.deepEqual(result,expected);
  }
});
test('large history and tab transitions send opaque references, preserving browser identities without serializing historical XML',async()=>{
  const core=await rust(),requests=[];
  const bridge={call(method,args){if(method.startsWith('templateSession.'))requests.push({method,bytes:JSON.stringify(args).length,hasHistoryXml:JSON.stringify(args).includes('historical-xml-marker')});return core.call(method,args);}};
  const c=runtime(bridge).context,large='historical-xml-marker'+'.'.repeat(1024*1024);
  c.markActiveTemplateTabDirty=()=>{};c.history.undo=Array(1200).fill(large);c.history.redo=Array(30).fill(large);
  const identity=c.history.undo;c.pushHistory(false,'new-snapshot');
  assert.equal(c.history.undo,identity);assert.equal(c.history.undo.length,1201);assert.equal(c.history.undo[1200],'new-snapshot');assert.equal(c.history.redo.length,0);
  setTabs(c,[{id:'a',title:'A',templateState:{editorSnapshot:large,history:{undo:[large]}}},{id:'b',title:'B',templateState:{editorSnapshot:large}}],'a');
  assert.deepEqual(plain(c.getTemplateTabCloseIds('close-others','a')),['b']);
  assert.equal(c.getNextUntitledTemplateTitle(),'tabs.untitled');
  assert.ok(requests.length>=3);assert.ok(requests.every(request=>request.bytes<20000&&!request.hasHistoryXml),JSON.stringify(requests));
});
test('ClSt save policy preserves explicit filename overrides, recognized metadata and unavailable CalculatedData failures',async()=>{
  const core=await rust(),a=runtime().context,b=runtime(core).context;
  const encrypted=a.state.docMeta.clStVersionInfo;
  for(const c of [a,b]){
    c.buildClStTemplateForSave=()=>({fields:[]});
    c.buildClStVersionInfoDebugInfo=(template,now,options)=>({clStVersionInfo:'generated',receivedOptions:options});
  }
  for(const include of [false,true])for(const original of [undefined,null,'',encrypted,'invalid'])for(const sourcePath of [undefined,null,'','C:\\new\\шаблон😀.ciff']){
    for(const c of [a,b])Object.assign(c.state.docMeta,{clStVersionInfo:encrypted,clStIncludeFileMetadata:include,sourceFileName:'C:\\old\\template.ciff'});
    const options={originalClStVersionInfo:original,sourcePath,clstOptions:{includeFileMetadata:false,sourcePath:'ignored',maskBytes:[1,2,3,4]}};
    assert.deepEqual(plain(b.resolveClStVersionInfoForSave('<ImageDesign/>',options)),plain(a.resolveClStVersionInfoForSave('<ImageDesign/>',options)));
  }
  for(const c of [a,b])c.buildClStVersionInfoDebugInfo=()=>({clStVersionInfo:null});
  assert.throws(()=>a.resolveClStVersionInfoForSave(''),/selected Field CalculatedData is unavailable/);
  assert.throws(()=>b.resolveClStVersionInfoForSave(''),/selected Field CalculatedData is unavailable/);
});
test('snapshots and fingerprints preserve lone UTF16 code units, transport-key collisions and undo restoration',async()=>{
  const core=await rust(),a=runtime().context,b=runtime(core).context;
  for(const value of ['\ud800','\udfff','head\ud800tail','\ud800😀\udfff','\0\n\t"\\\ud800']){
    for(const c of [a,b]){
      const field=c.state.fields.find(field=>field.fldType==='FixedText');
      field.data.defaultValue=value;field.calcData=value;
      field.data.extension={__glyphUtf16String:[1,2,3],__glyphUtf16String_:[4,5,6],nested:[value,{text:value}]};
    }
    const original=a.snapshotState();
    sameText(b.snapshotState(),original,'UTF16 snapshot');
    sameText(b.createCurrentTemplateContentFingerprint(),a.createCurrentTemplateContentFingerprint(),'UTF16 fingerprint');
    a.restoreFromSnapshot(original,{render:false});b.restoreFromSnapshot(original,{render:false});
    sameText(b.snapshotState(),a.snapshotState(),'UTF16 restored snapshot');
    sameText(b.createCurrentTemplateContentFingerprint(),a.createCurrentTemplateContentFingerprint(),'UTF16 restored fingerprint');
  }
});
