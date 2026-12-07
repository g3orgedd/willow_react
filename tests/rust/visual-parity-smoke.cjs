// Compare final Rust UI pixels to the previous packaged application, not a mock.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'../..');
if(!process.versions.electron){
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const result=require('node:child_process').spawnSync(require('electron'),[__filename,...process.argv.slice(2)],{env,stdio:'inherit',windowsHide:true,timeout:600000});
  if(result.error)throw result.error;process.exit(result.status??1);
}
const {app,BrowserWindow,ipcMain,protocol,net}=require('electron');
const {pathToFileURL}=require('node:url');
const {createRustFontService}=require('../../electron/rust-runtime.cjs');
const {createFontCatalogService,createFontRendererService}=require('../../electron/fonts.cjs');
const baseline=path.resolve(root,process.argv.find(v=>v.startsWith('--baseline='))?.slice(11)||'desktop-release-rust-preview-20261108-205837/win-unpacked/resources/app.asar/dist');
const output=path.join(root,'tests/output/rust/visual-parity');fs.mkdirSync(output,{recursive:true});
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'glyph-rust-visual-')));app.disableHardwareAcceleration();
app.on('window-all-closed',()=>{});
protocol.registerSchemesAsPrivileged([{scheme:'glyph',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const fixtureBytes=fs.readFileSync(path.join(root,'tests/fixtures/conservative/constant-text.ciff'));
const fixture=fixtureBytes.toString(fixtureBytes[0]===255&&fixtureBytes[1]===254?'utf16le':'utf8').replace(/^\uFEFF/,'');
const results=[],errors=[],services=[];
const selectedScenario=process.argv.find(value=>value.startsWith('--scenario='))?.slice(11);
async function wait(win,code){for(let i=0;i<400;i++){if(await win.webContents.executeJavaScript(code))return;await delay(25);}throw new Error('Timeout '+code+' '+JSON.stringify(errors));}
async function capture(host,theme,language,width,scenario){
  console.log('Capture '+[host,theme,language,width,scenario].join('/'));
  const win=new BrowserWindow({show:false,width,height:920,webPreferences:{preload:path.join(root,'electron/preload.cjs'),offscreen:true,sandbox:true,contextIsolation:true,backgroundThrottling:false}});
  const run=code=>win.webContents.executeJavaScript(code,true);
  win.webContents.on('console-message',event=>{if(event.level==='error')errors.push({host,scenario,message:event.message});});
  await win.loadURL('about:blank');
  win.webContents.debugger.attach('1.3');
  await win.webContents.debugger.sendCommand('Page.enable');
  await win.webContents.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument',{source:`localStorage.clear();{const NativeDate=Date;globalThis.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:[2026,10,8,12,30,0]));}static now(){return new NativeDate(2026,10,8,12,30,0).getTime();}};}`});
  await win.loadURL('glyph://'+host+'/index.html');
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  await wait(win,'Boolean(globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready && stage)');
  await run(`setUiLanguage(${JSON.stringify(language)},{force:true});setUiTheme(${JSON.stringify(theme)});true`);
  if(scenario==='editor')await run(`loadXml(${JSON.stringify(fixture)},{sourceName:'visual.ciff'});selectField(state.fields[0].name);renderAll();true`);
  if(scenario==='wizard')await run('openNewTemplateModal();true');
  if(scenario==='printer')await run('document.querySelector("#btnPrinterConfig").click();true');
  if(scenario==='text-modal'||scenario==='dm-modal')await run(`loadXml(${JSON.stringify(fixture)},{sourceName:'visual.ciff'});${scenario==='text-modal'?'openTextFieldModal':'openDataMatrixModal'}();true`);
  if(scenario==='test-data'){
    await run(`loadXml(${JSON.stringify(fixture)},{sourceName:'visual.ciff'});window.dispatchEvent(new CustomEvent('glyph:open-template-test-data'));true`);
    await wait(win,"Boolean(document.querySelector('dialog[open]'))");
  }
  if(scenario==='profiles'){
    await run('document.querySelector("#btnPrinterConfig").click();true');
    await wait(win,"Boolean(document.querySelector('.printerPickerMenu__manage'))");
    await run("document.querySelector('.printerPickerMenu__manage').click();true");
    await wait(win,"Boolean(document.querySelector('#printerProfilesDialog'))");
    await run("document.querySelector('.printerTools__add').click();true");
    await wait(win,"!document.querySelector('#printerProfileEditor').inert");
  }
  if(scenario==='wizard-fields'||scenario==='wizard-summary')await run(`openNewTemplateModal();
    document.querySelector('[data-builder-kind="preset-builder"]').click();
    document.querySelector('[data-builder-source="server-dm-printer-rest"]').click();
    elNewTemplateWidth.value='53';elNewTemplateHeight.value='50';
    for(const key of ['productDate','expirationDate','packingDate','time'])document.querySelector('[data-builder-field="'+key+'"]').checked=true;
    document.querySelector('[data-builder-date-generation="expirationDate"]').value='printer-offset';
    templateBuilderStep=${scenario==='wizard-summary'?5:4};renderTemplateBuilderStep();true`);
  if(scenario==='placement'){
    const started=await run("loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53,50));setZoom(100);beginCanvasPlacement({kind:'field',fldType:'Barcode',toolButtonId:'addDataMatrix',options:{symbolSize:'22X22',snValue:'000000'}})");
    assert.equal(started,true,host+' placement tool is accepted');
    await wait(win,'placementPointerPreview?.items.length === 1');
    await run("{const r=elCanvasHost.getBoundingClientRect();elCanvasHost.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX:r.left+stage.x()+mmToPx(12),clientY:r.top+stage.y()+mmToPx(12),pointerType:'mouse'}));}true");
    assert.equal(await run('Boolean(placementPointerPreview && !placementPointerPreview.element.hidden)'),true,'visible placement preview');
  }
  await wait(win,'nativeTextPreviewPending.size === 0');
  await run(`(async()=>{await document.fonts.ready;document.activeElement?.blur();for(let pass=0;pass<20;pass++){await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const active=document.getAnimations().filter(a=>a.playState!=='finished'&&Number.isFinite(a.effect?.getComputedTiming()?.endTime));if(!active.length)return;await Promise.allSettled(active.map(a=>a.finished));}throw new Error('Visual state still animating');})()`);
  // Native-font callbacks and blur can invalidate compositor layers after a DOM
  // frame. Require a stable image in each window, independently of the baseline.
  let image,previousBitmap,stable=0;
  for(let frame=0;frame<40;frame++){
    image=await win.webContents.capturePage();const bitmap=image.toBitmap();
    stable=previousBitmap?.equals(bitmap)?stable+1:0;
    if(stable>=2)break;
    previousBitmap=bitmap;await delay(50);
  }
  assert.ok(stable>=2,host+'/'+scenario+' did not settle to a stable image');
  const geometry=await run(`Array.from(document.querySelectorAll('body *')).flatMap(n=>{const r=n.getBoundingClientRect();if(!r.width||!r.height)return[];const s=getComputedStyle(n);return[{tag:n.tagName,rect:[r.x,r.y,r.width,r.height],style:Object.fromEntries(Array.from(s,k=>[k,s.getPropertyValue(k).replaceAll(location.origin,'glyph://app')])),before:getComputedStyle(n,'::before').cssText,after:getComputedStyle(n,'::after').cssText}];})`);
  fs.writeFileSync(path.join(output,[theme,language,width,scenario,host].join('-')+'.png'),image.toPNG());
  win.destroy();return{image,geometry};
}
app.whenReady().then(async()=>{
  const native=createRustFontService(),catalog=createFontCatalogService(),legacy=createFontRendererService();services.push(native,legacy);
  ipcMain.handle('glyph:list-fonts',event=>event.sender.getURL().includes('://previous/')?catalog.list():native.list());
  ipcMain.handle('glyph:render-font',(event,request)=>event.sender.getURL().includes('://previous/')?legacy.render(request):native.render(request));
  ipcMain.handle('glyph:get-log-info',()=>null);ipcMain.handle('glyph:flush-logs',()=>null);ipcMain.on('glyph:log',()=>{});
  ipcMain.on('glyph:get-system-tick-count',event=>{event.returnValue=123456;});
  protocol.handle('glyph',request=>{const url=new URL(request.url),directory=url.host==='previous'?baseline:path.join(root,'dist');const file=path.resolve(directory,'.'+decodeURIComponent(url.pathname));assert.ok(file.startsWith(directory+path.sep));return net.fetch(pathToFileURL(file).href);});
  try{
    for(const [theme,language,width]of [['light','ru',1440],['dark','ru',1440],['light','en',360],['dark','en',360]])for(const scenario of ['editor','wizard','printer','wizard-fields','wizard-summary','placement','text-modal','dm-modal','test-data','profiles']){
      if(selectedScenario && scenario!==selectedScenario)continue;
      const before=await capture('previous',theme,language,width,scenario),after=await capture('current',theme,language,width,scenario);
      const label=[theme,language,width,scenario].join('/');
      assert.deepEqual(after.geometry,before.geometry,label+' geometry/styles/animation rules');
      const a=before.image.toBitmap(),b=after.image.toBitmap();assert.equal(a.length,b.length,label+' dimensions');
      let pixels=0,maxChannelDelta=0,minX=Infinity,minY=Infinity,maxX=0,maxY=0;const imageWidth=before.image.getSize().width;
      for(let i=0;i<a.length;i+=4)if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2]||a[i+3]!==b[i+3]){pixels++;for(let k=0;k<4;k++)maxChannelDelta=Math.max(maxChannelDelta,Math.abs(a[i+k]-b[i+k]));const x=i/4%imageWidth,y=Math.floor(i/4/imageWidth);minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);}
      if(pixels)console.log('Difference bounds '+JSON.stringify({minX,minY,maxX,maxY}));
      // Chromium may quantize a composited rounded border one level differently
      // between windows. Styles/geometry above must still be exactly identical.
      results.push({label,differentPixels:pixels,totalPixels:a.length/4,maxChannelDelta});console.log(label+' pixel differences: '+pixels+', max channel delta: '+maxChannelDelta);
      assert.ok(maxChannelDelta<=2&&pixels<=a.length/4*0.0005,label+' exceeds rounded-edge rasterization tolerance');
    }
    assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({baseline,results},null,2)+'\n');
    if(fs.existsSync(path.join(output,'failure.json')))fs.unlinkSync(path.join(output,'failure.json'));
    console.log('PASS '+results.length+' exact geometry/computed-style comparisons; pixels within 2/255 edge tolerance');app.quit();
  }catch(error){console.error(error);fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({results,errors,error:String(error)},null,2));app.exit(1);}
}).catch(error=>{console.error(error);app.exit(1);});
app.on('will-quit',()=>services.forEach(service=>service.dispose?.()));
