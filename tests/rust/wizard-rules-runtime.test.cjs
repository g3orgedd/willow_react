const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {loadProductionGenerator}=require('../../scripts/generate-glyph-reference-case.cjs');
const root=path.resolve(__dirname,'../..'),source=name=>fs.readFileSync(path.join(root,'public/modules',name),'utf8');
let ready;
function engine(){return ready ||= (async()=>{const ctx=vm.createContext({Response,TextEncoder,TextDecoder,WebAssembly});vm.runInContext(source('rust-core.js'),ctx);return ctx.createGlyphRust(fs.readFileSync(path.join(root,'public/native/glyph_core.wasm')));})();}
const plain=v=>JSON.parse(JSON.stringify(v));
function context(rust){let ctx;const run=vm.runInContext;vm.runInContext=(code,c,...args)=>{ctx=c;return run(code,c,...args);};try{loadProductionGenerator();}finally{vm.runInContext=run;}
  if(rust){ctx.glyphRust=rust;vm.runInContext(source('rust-wizard-adapter.js'),ctx);}else vm.runInContext(fs.readFileSync(path.join(__dirname,'fixtures/wizard-controls-2.4.13.js'),'utf8'),ctx);
  return ctx;
}
const keys=['productDate','expirationDate','party','team','rNum','packingDate','time'];
function runControls(ctx,draft,generations){
  const nodes=new Map(),events=[];
  const node=key=>{if(!nodes.has(key)){const v={hidden:false,disabled:false,checked:false,value:'',textContent:'',dataset:{},attributes:{},classes:{}};v.setAttribute=(k,x)=>{v.attributes[k]=x;};v.classList={toggle:(k,x)=>{v.classes[k]=x;}};v.closest=()=>node(key+'/choice');nodes.set(key,v);}return nodes.get(key);};
  for(const key of keys)node('[data-builder-field="'+key+'"]').checked=draft.fields[key].enabled;
  for(const [key,value]of Object.entries(generations))node('[data-builder-date-generation="'+key+'"]').value=value;
  const groups={'[data-builder-party-gtin]':['GTIN','GTIN2'],'[data-builder-party-weight]':['true','false'],'[data-builder-box-counter]':['true','false']};
  ctx.$=id=>node('#'+id);ctx.document.querySelector=selector=>selector.startsWith('[data-builder-date-generation=')&&!Object.keys(generations).some(k=>selector.includes('"'+k+'"'))?null:node(selector);
  ctx.document.querySelectorAll=selector=>(groups[selector]||[]).map(value=>{const v=node(selector+value);const key=selector.includes('gtin')?'builderPartyGtin':selector.includes('weight')?'builderPartyWeight':'builderBoxCounter';v.dataset[key]=value;return v;});
  ctx.readTemplateBuilderDraft=()=>structuredClone(draft);
  ctx.setTemplateBuilderRevealState=(element,open)=>{element.reveal=open;};
  ctx.syncCustomSelectControl=select=>events.push(select.value);
  ctx.syncTemplateBuilderConditionalControls();
  return plain({nodes:[...nodes].map(([key,v])=>[key,Object.fromEntries(Object.entries(v).filter(([k,v])=>typeof v!=='function'&&k!=='classList'))]).sort((a,b)=>a[0].localeCompare(b[0])),events});
}
test('wizard Rust preserves conditional visibility, selections, date resets, labels and counts against frozen DOM oracle',async()=>{
  const before=context(),after=context(await engine());
  for(const mode of ['','server-full','server-dm-printer-rest','party-code'])for(let mask=0;mask<128;mask++){
    const draft=plain(before.createDefaultTemplatePresetDraft());draft.dataSourceMode=mode;
    keys.forEach((key,index)=>{draft.fields[key].enabled=!!(mask&(1<<index));});
    draft.partyCode={gtinFieldName:mask&1?'GTIN':'GTIN2',withWeight:!!(mask&2),withBoxCounter:!!(mask&4)};
    const generations=mask%4===0?{}:{productDate:mask%3?'printer-current':'invalid',expirationDate:mask%2?'server':'printer-offset',packingDate:mask%2?'printer-offset':''};
    assert.deepEqual(runControls(after,draft,generations),runControls(before,draft,generations),mode+' '+mask);
  }
});
test('wizard Rust preserves step validation, physical limits and summary rendering side effects',async()=>{
  const before=context(),after=context(await engine());
  for(const step of [-1,0,1,2,3,4,5,6,'1'])for(const value of [0,-1,0.001,39.17,106.67,999,NaN,Infinity,-Infinity])for(const mode of ['','server-full','party-code']){
    const draft=plain(before.createDefaultTemplatePresetDraft());draft.creationKind=value?'empty':'';draft.dataSourceMode=mode;
    draft.base.widthMm=value;draft.base.heightMm=value;draft.dataMatrix.moduleSize=value;draft.dataMatrix.symbolSize=value===39.17?'invalid':'22X22';
    const run=ctx=>{let calls=0,reads=0;ctx.readTemplateBuilderDraft=()=>{reads++;return draft;};ctx.renderTemplateBuilderSummary=()=>{calls++;return{ok:value>0};};ctx.testStep=step;vm.runInContext('templateBuilderStep=testStep',ctx);return{value:ctx.getTemplateBuilderStepValidity(),calls,reads};};
    assert.deepEqual(run(after),run(before),String(step)+' '+String(value)+' '+mode);
  }
});
