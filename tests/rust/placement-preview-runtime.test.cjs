const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {loadProductionGenerator}=require('../../scripts/generate-glyph-reference-case.cjs');
const root=path.resolve(__dirname,'../..'),source=name=>fs.readFileSync(path.join(root,'public/modules',name),'utf8');
const plain=value=>value===undefined?undefined:JSON.parse(JSON.stringify(value));
let ready;
function rust(){return ready||=(async()=>{const c=vm.createContext({WebAssembly,Response,TextEncoder,TextDecoder});vm.runInContext(source('rust-core.js'),c);return c.createGlyphRust(fs.readFileSync(path.join(root,'public/native/glyph_core.wasm')));})();}
function node(){return{style:{},classList:{add(){},remove(){},toggle(){}},addEventListener(){},appendChild(){},prepend(){},remove(){},setAttribute(){},querySelector(){return null},querySelectorAll(){return[]},dataset:{}};}
function context(core){
  let c;const elements=new Map(),run=vm.runInContext;
  vm.runInContext=(code,ctx,...rest)=>{c=ctx;ctx.document.getElementById=id=>{if(!elements.has(id))elements.set(id,node());return elements.get(id);};return run(code,ctx,...rest);};
  try{loadProductionGenerator();}finally{vm.runInContext=run;}
  c.document.addEventListener=()=>{};c.elements=elements;c.scale=12;c.width=5333;c.height=7500;c.area={x:0,y:0,w:5333,h:7500};c.events=[];
  c.mmToPx=value=>value*c.scale;c.pxToMm=value=>value/c.scale;
  c.getCanvasInternalWidth=()=>c.width;c.getCanvasInternalHeight=()=>c.height;c.getPrintableAreaBoundsInternal=()=>c.area;
  c.getEffectiveTextFontFamily=field=>field.text?.face||'Arial';c.devicePixelRatio=1;c.window.devicePixelRatio=1;
  elements.get('canvasHost').getBoundingClientRect=()=>{c.rectReads++;return c.rect;};
  c.rect={left:20,top:30,width:1000,height:900};c.rectReads=0;c.stageValue={x:5,y:9};
  c.Image=class{constructor(){this.style={};}async decode(){c.events.push(['decode',this.src]);if(c.decodeFail)throw Error('decode failed');}};
  class Shape{constructor(options){this.options=options;this.ink={x:0,y:0,width:20,height:30};this.canvas=node();}getClientRect(){return this.ink;}toCanvas(options){this.canvas.options=options;if(c.canvasFail)throw Error('canvas failed');return this.canvas;}destroy(){this.destroyed=true;}}
  c.Konva={Image:class extends Shape{},Path:class extends Shape{},Text:class extends Shape{}};
  vm.runInContext(source('04-native-text-preview.js'),c);
  vm.runInContext(source('11-placement-preview-fields.js'),c);vm.runInContext(source('12-placement-pointer-preview.js'),c);
  const inputs=source('50-inputs.js');vm.runInContext(inputs.slice(inputs.indexOf('function normalizeTimeFormat')),c);
  vm.runInContext(`globalThis.editorState=state;globalThis.previewCache=nativeTextPreviewCache;globalThis.presets=TEXT_FIELD_PRESETS;
    stage={x:()=>stageValue.x,y:()=>stageValue.y};
    {const Clock=Date;Date=class extends Clock{constructor(...args){super(...(args.length?args:[2026,10,8,14,25,19]));}};}`,c);
  if(core){c.glyphRust=core;vm.runInContext(source('rust-placement-adapter.js'),c);}
  c.editorState.xmlDoc={};c.editorState.fields=[];c.editorState.fieldByName=new Map();
  return c;
}
function fields(c,value){c.editorState.fields=plain(value);c.editorState.fieldByName=new Map(c.editorState.fields.map(field=>[field.name,field]));}
function helper(name,value,extra={}){return {sourceName:null,name,fldType:'FixedText',calcData:value,data:{dataType:0,defaultValue:value,hasVarText:true,textEntryMode:'user',userEnterData:value,...extra}};}
function preview(c,options={}){
  const entry={width:31,height:18,request:{xRes:1200,yRes:1800,face:'Arial'}};
  const items=Array.from({length:options.count??3},(_,index)=>({
    field:{name:'F'+index,fldType:index%2?'Barcode':'FixedText',printed:index!==2,orientation:options.orientation??0,geom:{x:0,y:0,w:1300+index*97,h:400+index*13}},
    bounds:{x:-1.25+index,y:-0.75,width:81.25+index*5,height:32.5},canvasOrigin:{x:-3,y:-2},
    nativeEntry:index%2?null:plain(entry),canvas:node(),
  }));
  const request={kind:options.stack?'textPresets':'field'};
  return{request,document:c.editorState.xmlDoc,items,element:node(),pointer:null,artworkZoom:100,artworkDpr:1,abort:{abort(){}},resize:{disconnect(){}},zoomObserver:{disconnect(){}},timer:0};
}
function installPreview(c,p){c.injectedPreview=p;vm.runInContext('placementPointerPreview=injectedPreview;pendingCanvasPlacement=injectedPreview.request;zoomPct=100;isPanning=false;isSpaceDown=false;isMobilePanMode=false;',c);}
function view(p){return{geom:p.items.map(item=>item.field.geom),pointer:p.pointer,transform:p.element.style.transform,hidden:p.element.hidden,canvases:p.items.map(item=>item.canvas.style.transform)};}
test('placement drafts retain complete field models, imported helper rules and detached state',async()=>{
  const a=context(),b=context(await rust());let checks=0;
  for(const native of [false,true])for(const kind of ['FixedText','DateText','OffsetDateText','TimeText','CounterText','Barcode','unknown'])for(const symbolSize of [undefined,'22X22','36x36','Auto','16X48']){
    const request={kind:'field',fldType:kind,options:{symbolSize,snValue:'0000000000000'}};
    for(const c of [a,b])c.glyphFonts=native?{render(){}}:undefined;
    const drafts = b.createPlacementPreviewDrafts(request);
    assert.deepEqual(plain(drafts),plain(a.createPlacementPreviewDrafts(request)),JSON.stringify(request));checks++;
    if (kind === 'FixedText') assert.equal(drafts[0].data.defaultValue, 'DefaultText');
  }
  const states=[[],[helper('GTIN','123'),helper('SN','9999999999999'),helper('KRIPTO','X')],
    [{...helper('GTIN','12',{maxChars:19,padChar:'x',padMode:'Right',srcField:'Preserved'}),sourceName:'original'}],
    [helper('SN','x',{maxChars:14,padChar:'.'}),{name:'Party',fldType:'Barcode',barcode:{dataMatrix:{symbolSize:'32X32',segments:[{srcField:'PRODUCT_DATE'},{srcField:'SN'},{srcField:'GTIN'}]}}}],
    [{...helper('GTIN','\ud83d😀',{maxChars:9,padChar:'😀',padMode:'Right'}),sourceName:'imported'},helper('KRIPTO','\ue000')],
    [helper('GTIN','12345678901~d0'),helper('KRIPTO2','x\0tail')],
    [{...helper('\ud800','stored😀',{maxChars:12,padChar:'.'}),sourceName:'old'},helper('other','untouched',{'\udfff':'extension'})],
    [helper('GTIN','calc-only',{defaultValue:'',userEnterData:''}),{name:'SN',fldType:'FixedText',calcData:'old-default'},helper('KRIPTO','calc-priority',{textEntryMode:'fixed',hasVarText:false,defaultValue:'stale',userEnterData:'stale'})],
    ...['srcData','encryption','hasMultipleDataObjects'].map(key=>[
      {...helper('GTIN','12\0old',{maxChars:19,padChar:'.',padMode:'Right',[key]:true}),sourceName:'imported'},
      {...helper('SN','old',{maxChars:13,padChar:'.',padMode:'Right',[key]:true}),sourceName:'imported'},
    ])];
  for(const state of states){fields(a,state);fields(b,state);const before=plain(b.editorState.fields),map=b.editorState.fieldByName;
    for(const name of ['GTIN','SN','KRIPTO','KRIPTO2','unknown','\ud800'])for(const fallback of [undefined,null,'','000000','0000000000000','😀','\ud800'])for(const force of [false,true]){
      assert.equal(b.getPlacementDataMatrixHelperValue(name,fallback,force),a.getPlacementDataMatrixHelperValue(name,fallback,force),JSON.stringify({state,name,fallback,force}));checks++;
    }
    for(const symbolSize of ['Auto','22X22','36X36'])assert.deepEqual(plain(b.createPlacementDataMatrixDraft({symbolSize})),plain(a.createPlacementDataMatrixDraft({symbolSize})),symbolSize);
    assert.deepEqual(plain(b.editorState.fields),before);assert.equal(b.editorState.fieldByName,map);
  }
  const resolved=a.presets.slice(0,8).map((preset,index)=>({preset:plain(preset),value:['A😀~','\ud800😀',null,15,{x:1}][index%5]}));resolved.splice(2,0,{preset:null,value:'ignore'});
  fields(a,[helper('GTIN','old')]);fields(b,[helper('GTIN','old')]);
  assert.deepEqual(plain(b.createPlacementPreviewDrafts({kind:'textPresets',resolved})),plain(a.createPlacementPreviewDrafts({kind:'textPresets',resolved})));
  for(const request of [undefined,null,{}, {kind:'textPresets'}, {kind:'other'}])assert.deepEqual(plain(b.createPlacementPreviewDrafts(request)),plain(a.createPlacementPreviewDrafts(request)));
  const draft={geom:{x:1},_konva:{node:true},_nativeTextGeometryDirty:true,_nativeTextFontDirty:true,_nativeDynamicTextLayoutSignature:'x',extra:{keep:true}},identity=draft.extra;
  assert.equal(b.clearPlacementPreviewDraftFlags(draft),draft);assert.equal(draft.extra,identity);assert.deepEqual(draft,{geom:{x:1},_konva:null,extra:{keep:true}});
  assert.ok(checks>400);
});
test('placement pointer stacking, snapping, native dot offsets and printable-edge clamps match exactly',async()=>{
  const a=context(),b=context(await rust());let checks=0;
  for(const scale of [0.6,2.4,7.25,12,18])for(const orientation of [0,90,180,270,'90'])for(const stack of [false,true])for(const snap of [false,true])for(const target of [{x:0,y:0},{x:-12.5,y:7000},{x:5300,y:7499},{x:22.5,y:33.5},{x:1000.125,y:2500.875}]){
    for(const c of [a,b]){c.scale=scale;c.elements.get('toggleSnap').checked=snap;}
    const first=preview(a,{orientation,stack}),second=preview(b,{orientation,stack});const identity=second.items.map(item=>item.field.geom);
    a.positionPlacementPointerPreviewFields(first,target);b.positionPlacementPointerPreviewFields(second,target);
    assert.deepEqual(plain(second.items.map(item=>item.field.geom)),plain(first.items.map(item=>item.field.geom)),JSON.stringify({scale,orientation,stack,snap,target}));
    second.items.forEach((item,index)=>assert.equal(item.field.geom,identity[index]));
    for(let index=0;index<first.items.length;index++)assert.deepEqual(plain(b.getPlacementPointerNativeOffset(second.items[index])),plain(a.getPlacementPointerNativeOffset(first.items[index])));
    checks++;
  }
  assert.equal(checks,500);
});
test('pointer event plans preserve visibility, stale-document cancellation, coordinates and DOM state',async()=>{
  const a=context(),b=context(await rust());
  for(const stack of [false,true])for(const mode of ['normal','touch','outside','panning','space','mobile','zoom','dpr','no-items','document','request']){
    const left=preview(a,{stack,count:mode==='no-items'?0:3}),right=preview(b,{stack,count:mode==='no-items'?0:3});installPreview(a,left);installPreview(b,right);
    for(const c of [a,b]){c.rectReads=0;if(mode==='document')c.editorState.xmlDoc={};if(mode==='request')vm.runInContext('pendingCanvasPlacement={}',c);if(mode==='panning')vm.runInContext('isPanning=true',c);if(mode==='space')vm.runInContext('isSpaceDown=true',c);if(mode==='mobile')vm.runInContext('isMobilePanMode=true',c);if(mode==='zoom')vm.runInContext('zoomPct=125',c);if(mode==='dpr')c.window.devicePixelRatio=2;else c.window.devicePixelRatio=1;}
    const event={pointerType:mode==='touch'?'touch':'mouse',clientX:mode==='outside'?2000:224.25,clientY:186.5};
    a.updatePlacementPointerPreview(event);b.updatePlacementPointerPreview(event);
    assert.deepEqual(plain(view(right)),plain(view(left)),stack+' '+mode);assert.equal(b.rectReads,a.rectReads);
    assert.equal(vm.runInContext('placementPointerPreview===null',b),vm.runInContext('placementPointerPreview===null',a));
    if(mode==='normal'){const identity=right.pointer;a.updatePlacementPointerPreview();b.updatePlacementPointerPreview();assert.equal(right.pointer,identity);assert.deepEqual(plain(view(right)),plain(view(left)));}
  }
});
test('native preview preparation preserves cache entry/image identity and failure isolation',async()=>{
  const a=context(),b=context(await rust()),field={geom:{x:0,y:0,w:100,h:100},text:{pitch:10}};
  for(const result of [null,{}, {width:0,height:1}, {width:4,height:5,outlinePath:''}, {width:4,height:5,image:{pixels:true}}, {width:4,height:5,dataUrl:'data:image/png;base64,x'}]){
    for(const c of [a,b]){c.previewCache.clear();c.events=[];c.glyphFonts={render:async()=>result};}
    const av=await a.getPlacementNativeTextEntry(field,'text'),bv=await b.getPlacementNativeTextEntry(field,'text');assert.deepEqual(plain(bv),plain(av));assert.deepEqual(b.events,a.events);
    if(result?.image)assert.equal(bv.image,result.image);
  }
  for(const c of [a,b]){const request=c.getNativeTextRequest(field,'cached');const image={pixels:'cache'};c.cached={width:1,height:2,image,request,pathConstructor:function Cached(){},parsedPath:{commands:[]}};c.previewCache.set(JSON.stringify(request),c.cached);c.glyphFonts={render:async()=>{throw Error('must not render cached entry')}};}
  const av=await a.getPlacementNativeTextEntry(field,'cached'),bv=await b.getPlacementNativeTextEntry(field,'cached');assert.deepEqual(plain(bv),plain(av));assert.notEqual(bv,b.cached);assert.notEqual(bv.request,b.cached.request);assert.equal(bv.image,b.cached.image);assert.equal(bv.parsedPath,b.cached.parsedPath);assert.ok(!Object.hasOwn(bv,'pathConstructor'));assert.ok(Object.hasOwn(b.cached,'pathConstructor'));
  b.glyphFonts={render:async()=>{throw Error('unavailable')}};assert.equal(await b.getPlacementNativeTextEntry(field,'uncached'),null);
});
test('native bitmap/vector dimensions and raster bounds keep identical drawing options and object references',async()=>{
  const a=context(),b=context(await rust());
  for(const vector of [false,true])for(const scale of [0.8,12,24])for(const dims of [[31,18,1200,1200],[25.5,19.25,1200,1800],[1,1,2400,900]]){
    a.scale=b.scale=scale;const entry={width:dims[0],height:dims[1],request:{xRes:dims[2],yRes:dims[3],face:'Arial'},image:{data:'pixels'},...(vector?{outlinePath:'M0 0L1 1Z'}:{})};
    const af={geom:{x:10,y:20,w:0,h:0}},bf=plain(af),identity=bf.geom;
    const an=a.makePlacementNativeTextNode(af,entry),bn=b.makePlacementNativeTextNode(bf,entry);
    assert.deepEqual(plain(bf),plain(af));assert.equal(bf.geom,identity);assert.deepEqual(plain(bn.options),plain(an.options));assert.deepEqual(plain(bn._ciffPreviewTextStyle),plain(an._ciffPreviewTextStyle));if(!vector)assert.equal(bn.options.image,entry.image);
    for(const c of [a,b])c.getTextPreviewSelectionRect=()=>({x:-0.7,y:1.2,width:15.125,height:33.5});
    an.ink=bn.ink={x:-4.5,y:-2.1,width:28.2,height:22.5};
    const av=a.rasterizePlacementPreviewNode(af,an,entry),bv=b.rasterizePlacementPreviewNode(bf,bn,entry);assert.deepEqual(plain(bv),plain(av));assert.equal(bv.field,bf);assert.equal(bv.nativeEntry,entry);assert.ok(an.destroyed&&bn.destroyed);
  }
  for(const c of [a,b])c.canvasFail=true;
  for(const c of [a,b]){const field={fldType:'Barcode',geom:{w:100,h:100}},node=new c.Konva.Image({});assert.throws(()=>c.rasterizePlacementPreviewNode(field,node,null),/canvas failed/);assert.ok(node.destroyed);}
});

test('text block placement clips vector overflow and retains the unrounded model frame', async()=>{
  for (const c of [context(), context(await rust())]) {
    c.Konva.Path.prototype.sceneFunc = function(callback) { if (callback) this.draw = callback; return this.draw; };
    c.Konva.Path.prototype._sceneFunc = function(context) { context.commands.push('draw'); };
    const field = {fldType:'ComplexText',block:{width:2001,height:1201},geom:{x:225,y:142,w:2001,h:1201}};
    const entry = {width:240,height:144,request:{xRes:1200,yRes:1200,face:'Arial'},outlinePath:'M0 0L1000 1000Z'};
    const node = c.makePlacementNativeTextNode(field,entry);
    assert.deepEqual(plain(field.geom),{x:225,y:142,w:2001,h:1201});
    assert.deepEqual(plain(node.getSelfRect()),{x:0,y:0,width:240,height:144});
    const commands = [];
    node.sceneFunc().call(node,{commands,save(){commands.push('save')},beginPath(){commands.push('begin')},
      rect(...args){commands.push(['rect',...args])},clip(){commands.push('clip')},restore(){commands.push('restore')}});
    assert.deepEqual(commands,['save','begin',['rect',0,0,240,144],'clip','draw','restore']);
  }
});
test('preview keys preserve timestamp text and cache commit admission preserves imported references and FIFO limit',async()=>{
  const a=context(),b=context(await rust()),now=new Date('2026-11-08T12:34:56Z');
  for(const kind of ['FixedText','DateText','TimeText','CounterText','Barcode'])for(const scale of [1,12]){
    a.scale=b.scale=scale;for(const c of [a,b])c.glyphFonts={render(){}};
    assert.equal(b.getPlacementPointerPreviewKey({kind:'field',fldType:kind,options:{symbolSize:'22X22'}},now),a.getPlacementPointerPreviewKey({kind:'field',fldType:kind,options:{symbolSize:'22X22'}},now));
  }
  for(const count of [0,255,256,260]){
    const results=[];
    for(const c of [a,b]){c.previewCache.clear();for(let index=0;index<count;index++)c.previewCache.set('old'+index,{index});const p=preview(c);installPreview(c,p);p.items.forEach((item,index)=>{item.field=c.createPlacementPreviewDrafts({kind:'field',fldType:'FixedText'})[0];item.nativeEntry={width:1,height:2,request:c.getNativeTextRequest(item.field,item.field.data.defaultValue)};if(index===1)item.nativeEntry.request.text='stale';});c.primePlacementPointerPreviewForCommit(p.request);results.push(plain(Array.from(c.previewCache)));assert.equal(c.previewCache.get(JSON.stringify(p.items[0].nativeEntry.request)),p.items[0].nativeEntry);}
    assert.deepEqual(results[1],results[0]);
  }
});
