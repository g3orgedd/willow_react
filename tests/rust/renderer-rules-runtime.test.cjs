const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {loadProductionGenerator}=require('../../scripts/generate-glyph-reference-case.cjs');
const root=path.resolve(__dirname,'../..'),read=name=>fs.readFileSync(path.join(root,'public/modules',name),'utf8');
const clone=value=>structuredClone(value);
let ready;
function rust(){return ready||=(async()=>{const c=vm.createContext({Response,TextEncoder,TextDecoder,WebAssembly});vm.runInContext(read('rust-core.js'),c);return c.createGlyphRust(fs.readFileSync(path.join(root,'public/native/glyph_core.wasm')));})();}
function element(tag='div'){
  const active={};return {tagName:tag.toUpperCase(),children:[],attributes:{},style:{},dataset:{},value:'',textContent:'',className:'',tabIndex:0,
    addEventListener(){},querySelector(){return null;},querySelectorAll(){return[];},appendChild(child){this.children.push(child);return child;},
    setAttribute(name,value){this.attributes[name]=String(value);},getAttribute(name){return this.attributes[name]??null;},
    classList:{toggle(name,value){active[name]=value;},add(name){active[name]=true;},remove(name){delete active[name];}},active,
    set innerHTML(value){this.children=[];this.html=value;},get innerHTML(){return this.html||'';}};
}
function context(core){
  const elements=new Map(),buttons=['printed','hidden'].map(value=>Object.assign(element('button'),{dataset:{fieldFilter:value}}));
  const counts=['printed','hidden'].map(value=>Object.assign(element('span'),{dataset:{fieldFilterCount:value}}));
  const get=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};
  let c;const run=vm.runInContext;
  vm.runInContext=(source,ctx,...args)=>{if(!c){c=ctx;c.document.getElementById=get;c.document.querySelectorAll=selector=>selector==='[data-field-filter]'?buttons:selector==='[data-field-filter-count]'?counts:[];c.document.createElement=element;}return run(source,ctx,...args);};
  try{loadProductionGenerator();}finally{vm.runInContext=run;}
  vm.runInContext('globalThis.editorState=state;',c);
  c.elements=elements;c.buttons=buttons;c.counts=counts;c.events=[];c.canvasWidth=5300;c.canvasHeight=7500;
  c.getCanvasInternalWidth=()=>c.canvasWidth;c.getCanvasInternalHeight=()=>c.canvasHeight;
  c.capabilities={known:{maxImageWidth:5333,maxImageHeight:7500,xRes:.12,yRes:.08},small:{maxImageWidth:3200,maxImageHeight:7500,xRes:.08},zero:{maxImageWidth:0,maxImageHeight:0,xRes:.12}};
  c.getKnownPrinterCapabilities=name=>c.capabilities[name]??null;
  c.getAnchor=()=>vm.runInContext('fieldListSelectionAnchorName',c);
  c.setAnchor=value=>{c.nextAnchor=value;vm.runInContext('fieldListSelectionAnchorName=nextAnchor',c);};
  c.schedulePersistActiveTemplateTab=()=>c.events.push(['persist',clone(c.editorState.selectedNames),c.editorState.selectedName,c.getAnchor()]);
  c.pushHistory=()=>{c.events.push(['history']);if(c.historyMutatesDirty)c.editorState.subImage.usedSizeDirty='history';};
  c.renderAll=()=>c.events.push(['render']);c.activateInspectorTab=name=>c.events.push(['inspector',name]);c.centerOnField=field=>c.events.push(['center',field.name]);
  c.stackHiddenFieldsOutsideTemplate=(fields,width,options)=>{assert.equal(fields,c.editorState.fields);c.events.push(['stack',width,clone(options)]);for(const f of fields)if(!f.printed&&f.geom)f.geom.x=width+200;};
  c.makeListItem=(field,visibleNames)=>({field,visibleNames});
  if(core){c.glyphRust=core;vm.runInContext(read('rust-renderer-adapter.js'),c);}
  return c;
}
function state(c,fields=[]){const s=c.editorState;s.xmlDoc={querySelector:()=>null};s.fields=clone(fields);s.fieldByName=new Map(s.fields.map(f=>[f.name,f]));s.selectedNames=[];s.selectedName=null;s.docMeta={printerModel:'known',printMode:'Continuous',designedFor:'known - Continuous'};s.subImage={workspaceWidth:4000,workspaceHeight:3000,maxWidth:4000,maxHeight:3000,xRes:.12,yRes:.12,usedSizeDirty:false};s.validation={invalidPrintableFieldNames:[],invalidHardwareFieldNames:[],structuralErrors:[]};c.setAnchor(null);c.events.length=0;c.historyMutatesDirty=false;return s;}
function sourceNode(tag,values={},attrs={}){return {tagName:tag,children:Object.entries(values).map(([tagName,textContent])=>({tagName,textContent:String(textContent),children:[]})),getAttribute:name=>attrs[name]??null};}
function source(c,headers,fields){const node={children:[sourceNode('SubHeader',headers),...fields.map(f=>sourceNode('Field',f.tags,{Name:f.name}))]};c.editorState.xmlDoc={querySelector:selector=>selector==='SubImage'?node:null};}
const originals=[{name:'A',tags:{X:10,Y:20,W:100,H:200,Orientation:0}},{name:'H',tags:{X:500,Y:20,W:100,H:200,Displayed:0}},{name:'B',tags:{X:200,Y:300,W:300,H:400,Orientation:90}}];
function currentFields(){return[{name:'A',sourceName:'A',printed:true,geom:{x:10,y:20,w:100,h:200},orientation:0},{name:'H',sourceName:'H',printed:false,geom:{x:500,y:20,w:100,h:200},orientation:0},{name:'B',sourceName:'B',printed:true,geom:{x:200,y:300,w:300,h:400},orientation:90}];}
function model(c){return clone({fields:c.editorState.fields,subImage:c.editorState.subImage,docMeta:c.editorState.docMeta,events:c.events});}
test('Rust source geometry snapshots and topology diagnostics preserve parseInt, renames, duplicates and hidden fields',async()=>{
  const a=context(),b=context(await rust());
  for(const value of ['',0,-0,-12,' 42tail ','90junk','0x80','+123','1e3','Infinity','\ufeff-0\ufeff','9'.repeat(350)]){
    for(const c of [a,b]){state(c);source(c,{ImageWidth:value,ImageHeight:0,MaxImageWidth:value},[{name:'😀\ud800',tags:{X:value,Y:value,W:value,H:value,Orientation:value,Displayed:value}}]);}
    assert.deepEqual(clone(b.getSourcePrintableGeometrySnapshot()),clone(a.getSourcePrintableGeometrySnapshot()),String(value));
  }
  const mutations=[f=>f,f=>f.slice(1),f=>[...f,{...clone(f[0]),name:'copy'}],f=>{f[0].name='renamed';return f;},f=>{f[0].sourceName='missing';return f;},f=>{f[0].sourceName=null;return f;},f=>{f[0].printed=false;return f;},f=>{f[1].geom.x=999;return f;},f=>{f[1].printed=true;return f;},f=>{f[2].orientation='180tail';f[2].geom.w='301';return f;},f=>{delete f[0].geom.x;return f;},f=>[...f,{name:'',printed:true,geom:{x:0,y:0,w:1,h:1}}]];
  for(const mutate of mutations)for(const available of [false,true])for(const duplicate of [false,true]){
    for(const c of [a,b]){state(c,mutate(currentFields()));if(available)source(c,{ImageWidth:1234,ImageHeight:567,MaxImageWidth:5300,MaxImageHeight:7500},duplicate?[...originals,originals[0]]:originals);}
    assert.deepEqual(clone(b.getPrintableGeometrySourceDiff()),clone(a.getPrintableGeometrySourceDiff()));
    assert.equal(b.hasPrintableGeometryChangedFromSourceXml(),a.hasPrintableGeometryChangedFromSourceXml());
  }
});
test('Rust used-size rules preserve untouched source dimensions and exact Line/RSS behavior without replacing state identities',async()=>{
  const a=context(),b=context(await rust());
  for(const printerType of ['Line','line','known'])for(const maxWidth of [0,100,10000,'100',NaN,Infinity])for(const changed of [false,true]){
    const fields=currentFields();fields.push({name:'RSS',printed:true,fldType:'Barcode',barcode:{nativeType:10},geom:{x:100,y:200,w:300,h:400},orientation:90});
    for(const c of [a,b]){state(c,fields);source(c,{ImageWidth:1234,ImageHeight:567,MaxImageWidth:5300,MaxImageHeight:7500},originals);Object.assign(c.editorState.subImage,{printerType,maxWidth,usedSizeDirty:true});}
    const diff={sourceAvailable:true,changed,hasSourceImageSize:true,sourceWidth:1234,sourceHeight:567};
    const identity=b.editorState.subImage;
    assert.deepEqual(clone(b.syncUsedImageSizeFromPrintableFields(undefined,{sourceDiff:diff})),clone(a.syncUsedImageSizeFromPrintableFields(undefined,{sourceDiff:diff})));
    assert.deepEqual(model(b),model(a));assert.equal(b.editorState.subImage,identity);
  }
  for(const c of [a,b]){state(c,currentFields());c.editorState.subImage=null;}
  assert.deepEqual(clone(b.syncUsedImageSizeFromPrintableFields()),clone(a.syncUsedImageSizeFromPrintableFields()));
});
test('Rust selection rules retain Map key/field identities, duplicates, range anchor ordering and persistence effects',async()=>{
  const a=context(),b=context(await rust());
  const key={opaque:1},keys=['A','B','C','',0,false,null,undefined,NaN,key],records=keys.map((name,index)=>({name,index}));
  for(const selected of [[],['missing'],['A','A','B'],[NaN,key,undefined],null])for(const primary of ['A','missing',0,key]){
    for(const c of [a,b]){state(c);c.editorState.fieldByName=new Map(keys.map((key,index)=>[key,records[index]]));c.editorState.selectedNames=selected;c.editorState.selectedName=primary;}
    assert.deepEqual(Array.from(b.getSelectedNames()),Array.from(a.getSelectedNames()));assert.deepEqual(Array.from(b.getSelectedFields()),Array.from(a.getSelectedFields()));
    for(const name of keys)assert.equal(b.isFieldSelected(name),a.isFieldSelected(name));
    b.getSelectedFields().forEach(field=>assert.ok(records.includes(field)));
    for(const c of [a,b])c.setSelectedNames(['B','B',key,'missing',NaN],primary);
    assert.deepEqual(Array.from(b.editorState.selectedNames),Array.from(a.editorState.selectedNames));assert.equal(b.editorState.selectedName,a.editorState.selectedName);assert.deepEqual(b.events,a.events);
  }
  for(const shiftKey of [false,true])for(const anchor of [null,'A','B','missing'])for(const primary of [null,'B','missing'])for(const center of [false,true]){
    for(const c of [a,b]){state(c,currentFields());c.editorState.selectedName=primary;c.setAnchor(anchor);c.selectFieldFromList(c.editorState.fields[2],['A','H','B'],{shiftKey},{center});}
    assert.deepEqual(clone(b.events),clone(a.events));assert.deepEqual(clone(b.editorState.selectedNames),clone(a.editorState.selectedNames));assert.equal(b.getAnchor(),a.getAnchor());
    assert.equal(b.selectFieldForListMenu(b.editorState.fields[2]),a.selectFieldForListMenu(a.editorState.fields[2]));
  }
});
test('Rust field-list labels/search and canvas visibility preserve UTF16, locale folding and actual DOM rows',async()=>{
  const a=context(),b=context(await rust());
  const leftPanel = fs.readFileSync(path.join(root, 'src/components/LeftPanel.tsx'), 'utf8');
  const addImageIcon = leftPanel.match(/id="addImage"[^>]*>\s*<img[^>]+src="([^"]+)"/)?.[1];
  assert.ok(addImageIcon);
  for (const fldType of ['StaticGraphic', 'VariableGraphic', 'EmbeddedGraphic']) {
    const field = { fldType };
    const legacy = a.getFieldListPresentation(field);
    assert.equal(legacy.icon, addImageIcon);
    assert.deepEqual(clone(b.getFieldListPresentation(field)), clone(legacy));
  }
  for(const fldType of ['FixedText','DateText','OffsetDateText','TimeText','CounterText','Barcode','Graphic',undefined])for(const mode of ['fixed','user'])for(const symbolSize of ['22x22',' 036 X 036 ','22×22','AUTO','２２x２２','22\u0085x22','22\ufeffx22']){
    const f={name:'Field',fldType,data:{textEntryMode:mode},barcode:fldType==='Barcode'?{dataMatrix:{symbolSize}}:null};
    assert.deepEqual(clone(b.getFieldListPresentation(f)),clone(a.getFieldListPresentation(f)));
  }
  const fields=['ALPHA','альфа','ΟΣ','οσ','ος','İ','😀\ud800','Hidden'].map((name,index)=>({name,printed:index%3!==1,fldType:index%2?'Barcode':'FixedText',barcode:{dataMatrix:index%2?{}:null}}));
  for(const filter of ['printed','hidden','unknown'])for(const query of ['', '  ALP ','АЛЬ','ΟΣ','i\u0307','😀\ud800','missing']){
    for(const c of [a,b]){state(c,fields);c.nextFilter=filter;vm.runInContext('activeFieldFilter=nextFilter',c);c.elements.get('fieldSearch').value=query;c.renderFieldLists();}
    const snapshot=c=>({counts:c.counts.map(item=>item.textContent),buttons:c.buttons.map(button=>({active:button.active,attributes:button.attributes,tabIndex:button.tabIndex})),rows:c.elements.get('fieldsList').children.map(item=>item.field?{name:item.field.name,visible:clone(item.visibleNames)}:{className:item.className,text:item.textContent,attributes:item.attributes})});
    assert.deepEqual(snapshot(b),snapshot(a),JSON.stringify({filter,query}));
    for(const item of b.elements.get('fieldsList').children)if(item.field)assert.ok(b.editorState.fields.includes(item.field));
  }
  for(const c of [a,b])state(c,fields);
  for(const hidden of [false,true,'yes'])for(const field of [...fields,null]){
    for(const c of [a,b]){c.editorState.showHiddenOnCanvas=hidden;c.editorState.selectedNames=[field?.name];}
    assert.equal(b.shouldRenderFieldOnCanvas(field),a.shouldRenderFieldOnCanvas(field));assert.equal(b.isSelectionOnlyHiddenField(field),a.isSelectionOnlyHiddenField(field));assert.equal(b.isTextSelectionBoundsField(field),a.isTextSelectionBoundsField(field));
  }
});
test('Rust template sizing preserves decimal ties, one-axis changes, hidden stacking and hardware-limit models',async()=>{
  const a=context(),b=context(await rust());
  for(const printer of ['known','small','zero','missing'])for(const current of [4000,0,'4000',10000,NaN])for(const value of [0,1.005,2.675,53.339,-1,'bad',Infinity])for(const changedDimension of ['both','width','height']){
    for(const c of [a,b]){state(c,currentFields());c.editorState.docMeta.printerModel=printer;c.editorState.subImage.workspaceWidth=current;c.updateTemplateSize(value,28.125,{changedDimension});}
    assert.deepEqual(model(b),model(a),JSON.stringify({printer,current,value,changedDimension}));
    assert.deepEqual(clone(b.getTemplateSizePanelModel()),clone(a.getTemplateSizePanelModel()));
  }
});
test('Rust target changes keep workspace dimensions and dirty state while updating only missing capabilities',async()=>{
  const a=context(),b=context(await rust());
  for(const target of ['known','small','missing',' known ',''])for(const printMode of ['Continuous','Intermittent','invalid'])for(const width of [0,4000,'4000',NaN])for(const xRes of [.12,0,'bad']){
    for(const c of [a,b]){state(c,currentFields());Object.assign(c.editorState.subImage,{maxWidth:width,maxHeight:width,xRes,usedSizeDirty:'dirty'});c.historyMutatesDirty=true;c.updateTemplateTarget(target,printMode);}
    assert.deepEqual(model(b),model(a),JSON.stringify({target,printMode,width,xRes}));
  }
  for(const structuralErrors of [[],['before','Template size exceeds selected printer hardware limits: old','after'],'bad']){
    for(const c of [a,b]){state(c);c.editorState.subImage.workspaceWidth=6000;c.editorState.validation.structuralErrors=structuralErrors;}
    assert.deepEqual(clone(b.validateTemplateSizeInsideHardware()),clone(a.validateTemplateSizeInsideHardware()));
  }
});
