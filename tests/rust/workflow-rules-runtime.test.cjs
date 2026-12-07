const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {loadProductionGenerator}=require('../../scripts/generate-glyph-reference-case.cjs');
const root=path.resolve(__dirname,'../..'),read=file=>fs.readFileSync(path.join(root,file),'utf8'),plain=v=>v===undefined?v:JSON.parse(JSON.stringify(v));
let engine;async function rust(){return engine||=(async()=>{const c=vm.createContext({Response,TextEncoder,TextDecoder,WebAssembly});vm.runInContext(read('public/modules/rust-core.js'),c);return c.createGlyphRust(fs.readFileSync(path.join(root,'public/native/glyph_core.wasm')));})();}
function element(){const attributes={},classes={},listeners={};return{attributes,classes,listeners,dataset:{},style:{},hidden:false,disabled:false,tabIndex:0,value:'',textContent:'',innerHTML:'',rect:{left:0,right:0,top:0,bottom:0,width:0,height:0},scrollLeft:0,scrollWidth:0,clientWidth:0,
  setAttribute(k,v){attributes[k]=String(v);},removeAttribute(k){delete attributes[k];},toggleAttribute(k,v){if(v)attributes[k]='';else delete attributes[k];},
  classList:{toggle(k,v){classes[k]=!!v;},add(k){classes[k]=true;},remove(k){delete classes[k];},contains(k){return !!classes[k];}},getBoundingClientRect(){return this.rect;},querySelector(){return null;},querySelectorAll(){return[];},closest(){return null;},getClientRects(){return[1];},getAnimations(){return[];},focus(){this.focused=true;},scrollTo(v){this.scrolled=v;},addEventListener(k,f){(listeners[k]||=[]).push(f);}};}
function context(core){const elements=new Map();const node=id=>{if(!elements.has(id))elements.set(id,element());return elements.get(id);};let c;const run=vm.runInContext;vm.runInContext=(source,ctx,...args)=>{if(!c){c=ctx;c.document.getElementById=node;c.document.addEventListener=(key,fn)=>(c.document.listeners[key]||=[]).push(fn);c.document.listeners={};}return run(source,ctx,...args);};try{loadProductionGenerator();}finally{vm.runInContext=run;}
 vm.runInContext(read('public/modules/70-template-tabs.js'),c);c.elements=elements;c.node=node;c.$=node;c.language='en';c.getCurrentUiLanguage=()=>c.language;c.t=(key,values)=>key+(values?JSON.stringify(values):'');
 c.getComputedStyle=()=>({columnGap:'8px'});c.window.innerWidth=1440;c.window.innerHeight=920;
 c.generateTemplatePreset=()=>({ok:true,issues:[]});c.beginTemplateBuilderResize=()=>()=>{};c.syncNewTemplatePrinterWidthLimit=()=>{};c.syncTemplateBuilderConditionalControls=()=>{};c.getTemplateBuilderStepValidity=()=>true;c.syncCustomSelectControl=()=>{};
 vm.runInContext('globalThis.editorState=state;globalThis.testHistory=history;',c);
 if(core){c.glyphRust=core;vm.runInContext(read('public/modules/rust-workflow-adapter.js'),c);}else vm.runInContext(read('tests/rust/fixtures/workflow-2.4.14.js'),c);
 return c;}
function set(c,name,value){c.inject=value;vm.runInContext(name+'=inject',c);}
function summary(c,draft,issues=[]){c.readTemplateBuilderDraft=()=>draft;c.generateTemplatePreset=()=>({ok:!issues.length,issues});c.renderTemplateBuilderSummary();return[c.node('builderSummary').innerHTML,c.node('builderValidation').textContent];}
test('workflow summary keeps exact legacy HTML and text for every field combination, language, source mode and literal replacement token',async()=>{
 const a=context(),b=context(await rust()),keys=['productDate','expirationDate','party','team','rNum','packingDate','time'];
 for(const lang of ['en','ru'])for(const mode of ['server-full','server-dm-printer-rest','party-code'])for(let mask=0;mask<128;mask++){
  const draft=plain(a.createDefaultTemplatePresetDraft());draft.dataSourceMode=mode;keys.forEach((key,i)=>{draft.fields[key].enabled=!!(mask&(1<<i));});
  for(const key of ['productDate','expirationDate','packingDate'])Object.assign(draft.fields[key],{format:mask%2?'dd/MMM/yyyy':'dd/MM/yy',separator:['.','-','$&','$$',"$`","$'",'😀\ud800'][mask%7],locale:mask%3?'en':'ru',generation:mask%2?'printer-offset':'printer-current',offset:{years:1,months:-2,days:3}});
  draft.fields.time.separator=[':','$&',"$'",'\udfff'][mask%4];draft.partyCode={withWeight:!!(mask&1),withBoxCounter:!!(mask&2),gtinFieldName:mask%2?'GTIN':'GTIN2'};
  for(const c of[a,b])c.language=lang;assert.deepEqual(summary(b,draft),summary(a,draft),lang+' '+mode+' '+mask);
 }
});
function step(c,draft,value){c.readTemplateBuilderDraft=()=>draft;set(c,'templateBuilderStep',value);set(c,'templateBuilderRenderedStep',value);
 const groups={'[data-builder-kind]':['empty','preset','other'],'[data-builder-source]':['server-full','server-dm-printer-rest','party-code','other'],'[data-builder-step]':[0,1,2,3,4,5],'[data-builder-sn-length]':['6','13']};
 const all=[];c.document.querySelectorAll=selector=>(groups[selector]||[]).map((value,i)=>{const n=element();n.dataset[selector==='[data-builder-kind]'?'builderKind':selector==='[data-builder-source]'?'builderSource':selector==='[data-builder-sn-length]'?'builderSnLength':'builderStep']=String(value);all.push(n);return n;});
 const progress=[0,1,2,3,4,5,6].map(v=>Object.assign(element(),{dataset:{builderProgressStep:String(v)}}));c.node('templateBuilderSteps').querySelectorAll=()=>progress;c.renderTemplateBuilderStep();
 const clean=n=>({attributes:n.attributes,classes:n.classes,hidden:n.hidden,disabled:n.disabled,tabIndex:n.tabIndex,textContent:n.textContent});
 return plain({choices:all.map(clean),progress:progress.map(clean),nodes:['templateBuilderSubtitle','templateBuilderProgress','templateBuilderSteps','btnCloseNewTemplate','btnBuilderBack','btnBuilderNext','btnCreateNewTemplate','btnCancelNewTemplate'].map(id=>[id,clean(c.node(id))])});}
test('workflow step policy preserves legacy buttons, progress, radio tabindex and accessibility values',async()=>{
 const a=context(),b=context(await rust());for(const value of [0,1,2,3,4,5,6,-1,'1'])for(const kind of ['',null,'empty','preset'])for(const mode of ['',null,'server-full','party-code']){
  const d=plain(a.createDefaultTemplatePresetDraft());d.creationKind=kind;d.dataSourceMode=mode;assert.deepEqual(step(b,d,value),step(a,d,value),String(value)+' '+kind+' '+mode);
 }
});
function tabState(c,tabs,active='a'){set(c,'tabsState',{tabs:structuredClone(tabs),activeTabId:active});}
test('workflow tab scrolling and menu placement preserve fractional, narrow and overflow geometry',async()=>{
 const a=context(),b=context(await rust());let random=7341;const rng=()=>((random=(random*1664525+1013904223)>>>0)/4294967296);
 for(let i=0;i<600;i++){
  const input={left:rng()*100-50,width:rng()*900,scroll:rng()*500,scrollWidth:rng()*1600,tabs:Array.from({length:i%8},()=>({left:rng()*900-300,width:rng()*230})),active:{left:rng()*900-300,right:rng()*1500},menu:{width:rng()*500,height:rng()*700},viewport:{width:rng()*1200,height:rng()*900},anchor:{type:i%2?'point':'element',x:rng()*1200,y:rng()*900,rect:{left:10,right:rng()*1000,top:rng()*800,bottom:rng()*1000}}};
  const run=c=>{const list=c.node('templateTabsList'),tail=element(),tabs=input.tabs.map(r=>Object.assign(element(),{rect:r})),active=Object.assign(element(),{rect:input.active});list.querySelector=selector=>selector.includes('scrollTail')?tail:active;list.querySelectorAll=()=>tabs;list.rect={left:input.left,right:input.left+input.width};list.clientWidth=input.width;list.scrollWidth=input.scrollWidth;list.scrollLeft=input.scroll;
   c.ensureActiveTemplateTabVisible();const visible=list.scrollLeft;list.scrollLeft=input.scroll;c.updateTemplateTabsScrollTail();c.snapTemplateTabsToNearestBoundary();
   c.node('templateTabMenu').rect=input.menu;c.window.innerWidth=input.viewport.width;c.window.innerHeight=input.viewport.height;c.positionTemplateTabMenu({...input.anchor,element:{getBoundingClientRect:()=>input.anchor.rect}});
   return{visible,snap:list.scrollLeft,tail:{hidden:tail.hidden,style:tail.style},menu:c.node('templateTabMenu').style};};assert.deepEqual(plain(run(b)),plain(run(a)),'geometry '+i);
 }
});
test('workflow close prompts, menus and topbar preserve tab order, duplicates, UTF16 titles and Russian plural rules',async()=>{
 const a=context(),b=context(await rust());for(const language of ['en','ru'])for(const count of [0,1,2,11,21,101])for(const source of ['context','toolbar']){
  const tabs=Array.from({length:Math.max(count,2)},(_,i)=>({id:String(i),title:i?'Title '+i:'\ud800 title 😀 ',isDirty:i<count}));const run=c=>{tabState(c,tabs,'0');c.language=language;set(c,'pendingCloseTemplateTabsOperation',{tabIds:tabs.map(t=>t.id)});set(c,'templateTabMenuState',{source,referenceTabId:'0'});
   const actions=['rename','close','close-others','close-right','close-all','unknown'],buttons=actions.map(action=>Object.assign(element(),{dataset:{templateTabAction:action}}));const menu=c.node('templateTabMenu');menu.querySelector=selector=>c.node(selector);menu.querySelectorAll=()=>buttons;c.updateTemplateTabMenuContent();c.updateCloseTemplateTabModalContent();c.getTopbarPrinterDetails=()=>({printerModel:'Videojet',headWidth:'53 mm',printMode:'Continuous'});c.updateTopbarDocumentInfo();
   return plain({buttons:buttons.map(b=>b.disabled),nodes:['closeTabModalTitle','closeTabModalMessage','btnSaveAndCloseTab','topbarDocumentTitle','topbarDocumentDirty','topbarDocumentMeta',...actions.map(a=>'[data-template-tab-menu-label="'+a+'"]')].map(id=>[id,c.node(id).textContent,c.node(id).attributes,c.node(id).hidden])});};assert.deepEqual(run(b),run(a));
 }
});
test('workflow keyboard index rules match frozen handler expressions including empty groups and reverse tab',async()=>{
 const core=await rust();const original=read('tests/rust/fixtures/workflow-2.4.14.js');const expressions=[...original.matchAll(/const next = ([\s\S]*?);/g)].map(m=>m[1]);assert.equal(expressions.length,3);
 for(const length of [0,1,2,8])for(const index of [-1,0,1,7])for(const key of ['Home','End','ArrowDown','ArrowRight','ArrowUp','ArrowLeft','Tab'])for(const shift of [false,true])for(const kind of [0,1,2]){
  if(kind===0&&key==='ArrowRight')continue;
  const expected=vm.runInNewContext(expressions[kind],{index,options:{length},controls:{length},event:{key,shiftKey:shift}}),wire=core.callUtf16('workflowRules.navigation',{index,length,key,shift,tab:kind===1}),actual=wire&&wire.__glyphWorkflowNumber?Number(wire.__glyphWorkflowNumber):wire;
  assert.equal(actual,expected,JSON.stringify({index,length,key,shift,kind}));
 }
});
test('workflow actions retain exact frozen click-handler mutations, control writes, guard order and object identity',async()=>{
 const a=context(),b=context(await rust()),mapping={kind:['[data-builder-kind]','builderKind'],source:['[data-builder-source]','builderSource'],sn:['[data-builder-sn-length]','builderSnLength'],counter:['[data-builder-box-counter]','builderBoxCounter'],gtin:['[data-builder-party-gtin]','builderPartyGtin'],weight:['[data-builder-party-weight]','builderPartyWeight']};
 for(const c of[a,b]){
  c.actionButtons=Object.fromEntries(Object.keys(mapping).map(key=>[key,element()]));c.node('newTemplateModal').querySelectorAll=selector=>Object.entries(mapping).filter(([,v])=>v[0]===selector).map(([key])=>c.actionButtons[key]);c.closeNewTemplateModal=()=>{};c.initTemplatePresetBuilder();
 }
 const defaults=plain(a.createDefaultTemplatePresetDraft());
 for(const action of [...Object.keys(mapping),'next','back'])for(const value of [undefined,null,'','true','false','13','6','GTIN2','party-code','preset-builder'])for(const initial of [0,1,5,-1,'1',null,NaN,-0])for(const valid of [false,true]){
  const run=c=>{const draft=structuredClone(defaults),party=draft.partyCode,dm=draft.dataMatrix;set(c,'templateBuilderDraft',draft);set(c,'templateBuilderStep',initial);let checks=0,renders=0;c.getTemplateBuilderStepValidity=()=>{checks++;return valid;};c.renderTemplateBuilderStep=()=>{renders++;};
   c.node('builderSnValue').value='prior-sn';c.node('builderSymbolSize').value='prior-symbol';
   const button=action==='next'?c.node('btnBuilderNext'):action==='back'?c.node('btnBuilderBack'):c.actionButtons[action];if(mapping[action])button.dataset[mapping[action][1]]=value;
   for(const fn of button.listeners.click||[])fn({});
   assert.equal(draft.partyCode,party);assert.equal(draft.dataMatrix,dm);
   return{draft:structuredClone(draft),step:vm.runInContext('templateBuilderStep',c),checks,renders,sn:c.node('builderSnValue').value,symbol:c.node('builderSymbolSize').value};};
  assert.deepEqual(run(b),run(a),JSON.stringify({action,value,initial,valid}));
 }
});
