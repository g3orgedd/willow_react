const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript');
const root = path.resolve(__dirname,'../..');
const copy = value => structuredClone(value);
async function engine() {
  const ctx=vm.createContext({Response,TextEncoder,TextDecoder,WebAssembly});
  vm.runInContext(fs.readFileSync(path.join(root,'public/modules/rust-core.js'),'utf8'),ctx);
  return ctx.createGlyphRust(fs.readFileSync(path.join(root,'public/native/glyph_core.wasm')));
}
const functions=['normalizeMoveStep','getMoveStepDelta','snapCanvasRotationDegrees','getCanvasRotatedFieldResult','constrainStagePosition',
  'getCanvasInternalWidth','getCanvasInternalHeight','getUsedImageInternalWidth','getUsedImageInternalHeight',
  'normalizeEmptyTemplateDimensionMm','rectsIntersect','getUnionClientRect','boundsOverlapWithGapInternal',
  'getHiddenFieldPlacementMetricsInternal','getHiddenPlacementRegionsInternal','findHiddenFieldPlacementInternal',
  'normalizePrintMode','normalizePrinterModel','normalizeTemplateTargetPrinterModel','formatPrinterModelDisplayLabel','getPrinterModelSelectOptions','readFileSmart'];
function context(glyphRust) {
  const log=[], measures=[];
  const ctx=vm.createContext({glyphRust,TextDecoder,Uint8Array,Date,log,measures,state:{subImage:{}},objLayer:{},
    INTERNAL_PER_MM:100,ALLOWED_ORIENTATIONS:[0,90,180,270],MOVE_STEP_OPTIONS:[.1,.3,.5,.7,1,1.2,1.5,2,2.5,3,5,7,10],DEFAULT_MOVE_STEP:.1,
    EMPTY_TEMPLATE_PRINT_MODES:['Intermittent','Continuous'],EMPTY_TEMPLATE_PRINTER_MODELS:['6530','6420','6330','6320'],
    PRINTER_MODEL_GROUP_WIDTHS:['32','53','107'],DEFAULT_TEMPLATE_TARGET_PRINTER_MODEL:'DataFlex 6530(53mm)',
    TEMPLATE_TARGET_PRINTER_MODELS:['DataFlex 6530(53mm)','DataFlex 6530(107mm)','DataFlex 6420(53mm)','DataFlex 6420(107mm)','DataFlex 6330(32mm)','DataFlex 6330(53mm)','DataFlex 6320(32mm)','DataFlex 6320(53mm)','DataFlex 6230(32mm)','DataFlex 6210(32mm)'],
    internalToMm:v=>v/100,mmToInternal:v=>Math.round(v*100),appLogger:{file:(...args)=>log.push(args)},
    stage:{width:()=>900,height:()=>600},
    mmToPx:v=>v*12,pxToMm:v=>v/12,getPixelsPerMm:()=>12,normalizeOrientation:v=>[0,90,180,270].includes(Number(v))?Number(v):0,
    getHardwareAreaBoundsInternal:options=>({x:0,y:0,w:options.maxWidth??5333,h:options.maxHeight??7500}),
    getFieldRenderedBoundsInternal:(field,now,options)=>{
      const g=field.geom,offset=field.offset||{x:0,y:0};
      measures.push([g.x,g.y,options.forceFresh,field._konva]);
      // Fresh text metrics can vary with position. A candidate must be remeasured.
      return{x:g.x+offset.x,y:g.y+offset.y,w:g.w+(field.variable&&g.x>100?17:0),h:g.h};
    },
    isBoundsInsideArea:(b,a)=>b.x>=a.x-.001&&b.y>=a.y-.001&&b.x+b.w<=a.x+a.w+.001&&b.y+b.h<=a.y+a.h+.001,
  });
  let source='';
  for(const file of ['00-core.js','10-canvas-ui.js','20-xml-load.js','30-rendering.js']) {
    const text=fs.readFileSync(path.join(root,'public/modules',file),'utf8'),ast=ts.createSourceFile(file,text,99,true,1);
    for(const node of ast.statements)if(ts.isFunctionDeclaration(node)&&functions.includes(node.name.text))source+=node.getText(ast)+'\n';
  }
  vm.runInContext(source,ctx);
  if(glyphRust)vm.runInContext(fs.readFileSync(path.join(root,'public/modules/rust-canvas-adapter.js'),'utf8'),ctx);
  return ctx;
}
test('actual WASM canvas dimensions, rotations, pan and template limits match original rules',async()=>{
  const before=context(),after=context(await engine());
  const values=[undefined,null,'',0,-0,-.001,-.5,45,135,225,315,359.99,360,-720,NaN,Infinity,-Infinity,'53.33','0x20','bad',true,[],[12]];
  for(const value of values){
    for(const name of ['normalizeMoveStep','snapCanvasRotationDegrees'])assert.deepEqual(after[name](value),before[name](value),name+' '+String(value));
    for(const key of ['width','height'])for(const prefix of ['workspace','max','']){
      const property=prefix?prefix+key[0].toUpperCase()+key.slice(1):key;
      before.state.subImage=after.state.subImage={[property]:value,width:325,height:750};
      before.state.subImage[property]=value;
      for(const name of ['getCanvasInternalWidth','getCanvasInternalHeight','getUsedImageInternalWidth','getUsedImageInternalHeight'])assert.deepEqual(after[name](),before[name](),name+' '+String(value));
    }
    assert.deepEqual(copy(after.constrainStagePosition({x:value,y:value})),copy(before.constrainStagePosition({x:value,y:value})));
    for(const max of [0,3200,5333,10667,Infinity])assert.deepEqual(after.normalizeEmptyTemplateDimensionMm(value,max,5333),before.normalizeEmptyTemplateDimensionMm(value,max,5333));
    before.state.moveStep=after.state.moveStep=value;
    for(const direction of ['left','right','up','down',''])assert.deepEqual(copy(after.getMoveStepDelta(direction)),copy(before.getMoveStepDelta(direction)));
  }
  for(const n of [1.005,1.015,2.675,53.335,106.675])assert.equal(after.normalizeEmptyTemplateDimensionMm(n,20000,5333),before.normalizeEmptyTemplateDimensionMm(n,20000,5333));
});
test('pan stops at 200 mm horizontally and 150 mm vertically at every zoom',async()=>{
  for (const runtime of [context(),context(await engine())]) {
    for (const scale of [3,6,12,24,48]) for (const [width,height] of [[900,600],[1600,900],[2800,1800]]) {
      runtime.stage = { width:()=>width, height:()=>height };
      runtime.mmToPx = value => value*scale;
      runtime.getPixelsPerMm = () => scale;
      const minX = Math.min(20,width-200*scale), minY = Math.min(20,height-150*scale);
      for (const value of [-1e8,-2400,-900,0,20,900,NaN,Infinity]) {
        const finite = Number.isFinite(value) ? value : 20;
        assert.deepEqual(copy(runtime.constrainStagePosition({x:value,y:value})), {
          x:Math.max(minX,Math.min(20,finite)),y:Math.max(minY,Math.min(20,finite)),
        });
      }
    }
  }
});

test('actual WASM hidden placement preserves search order, fresh text bounds, and hardware gaps',async()=>{
  const before=context(),after=context(await engine());
  let seed=1973;const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2**32;};
  for(let i=0;i<160;i++){
    const field={name:'hidden',geom:{x:42,y:17,w:Math.ceil(random()*400),h:Math.ceil(random()*200)},offset:{x:(i%3)*.5,y:(i%4)*-.5},variable:i%2===0};
    const occupied=Array.from({length:i%9},()=>({geom:{x:Math.floor(random()*1000),y:Math.floor(random()*900),w:Math.ceil(random()*150),h:Math.ceil(random()*200)}}));
    occupied.push(field);
    const options={imageWidth:500,imageHeight:400,maxWidth:i%7===0?0:1000,maxHeight:900,gap:[0,10,50][i%3],outerGap:[0,150][i%2]};
    before.measures.length=after.measures.length=0;
    assert.deepEqual(copy(after.getHiddenPlacementRegionsInternal(options)),copy(before.getHiddenPlacementRegionsInternal(options)));
    assert.deepEqual(copy(after.findHiddenFieldPlacementInternal(field,occupied,options)),copy(before.findHiddenFieldPlacementInternal(field,occupied,options)),String(i));
    assert.deepEqual(copy(after.measures),copy(before.measures),'same fresh measurement order '+i);
  }
});
test('printer model labels/options preserve unknown names, legacy aliases and UTF16',async()=>{
  const before=context(),after=context(await engine());
  for(const value of ['',null,undefined,6530,' 6530 ','DataFlex 6330(32mm)','Custom ( 12,5 mm )',' a(53MM) b(107mm)','\ud800Name (53mm)','A\uFEFF(53 mm)','\u0085x (53mm)','(\u008553mm)','(\uFEFF53mm)','Intermittent',' CONTINUOUS ']){
    for(const name of ['normalizePrintMode','normalizePrinterModel','normalizeTemplateTargetPrinterModel','formatPrinterModelDisplayLabel','getPrinterModelSelectOptions'])assert.deepEqual(copy(after[name](value)),copy(before[name](value)),name+' '+String(value));
  }
});
test('rotated Konva corners retain orientation and internal-unit rounding',async()=>{
  const before=context(),after=context(await engine());
  for(const orientation of [0,90,180,270])for(const rotation of [-450,-45,0,45,135,270,360])for(const scale of [.5,1,1.5]){
    const field={orientation,geom:{x:10,y:3,w:325,h:127}};
    const group={rotation:()=>rotation,getTransform:()=>({point:p=>({x:(p.x-p.y)*scale+10.5,y:(p.x+p.y)*scale-3.25})})};
    assert.deepEqual(copy(after.getCanvasRotatedFieldResult(field,group)),copy(before.getCanvasRotatedFieldResult(field,group)));
  }
});
test('file read keeps BOM/heuristic decoder, odd bytes and identical log fields',async()=>{
  const before=context(),after=context(await engine());
  const utf16=Buffer.from('Старый шаблон\ud800\u0000'.repeat(30),'utf16le');
  const be=Buffer.from(utf16);be.swap16();
  const variants=[Buffer.alloc(0),Buffer.from('<xml/>'),Buffer.from([0xff]),Buffer.from([0xfe,0xff,0,65,0]),Buffer.concat([Buffer.from([255,254]),utf16]),Buffer.concat([Buffer.from([254,255]),be]),utf16,Buffer.from([0xe2,0x28,0xa1]),Buffer.alloc(101),Buffer.alloc(103)];
  for(const bytes of variants){
    const file={name:'old.ciff',size:bytes.length,type:'',lastModified:100,arrayBuffer:async()=>Uint8Array.from(bytes).buffer};
    assert.equal(await after.readFileSmart(file),await before.readFileSmart(file));
    assert.deepEqual(copy(after.log),copy(before.log));
  }
});
test('client rectangle unions and intersections preserve zero-size and invalid boxes',async()=>{
  const before=context(),after=context(await engine());
  for(const value of [undefined,null,'12',[],[4],-0,0,-1,3.25,Infinity,-Infinity,NaN]){
    const boxes=[{x:value,y:value,width:3,height:5},{x:1,y:2,width:value,height:0}];
    const nodes=boxes.map(b=>({getLayer:()=>true,getClientRect:()=>b}));
    assert.deepEqual(copy(after.getUnionClientRect(nodes)),copy(before.getUnionClientRect(nodes)));
    assert.equal(after.rectsIntersect(...boxes),before.rectsIntersect(...boxes));
  }
});
