// Compare geometry, all standard computed styles and rendered pixels against saved styles.
// Usage: node tests/style-equivalence-smoke.cjs --baseline=C:/path/to/saved-css
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const webUrl = process.argv.find(value => value.startsWith('--web='))?.slice(6);
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require(path.join(root, 'node_modules/electron')), [__filename, ...process.argv.slice(2)], {
    env, windowsHide: true, stdio: 'inherit', timeout: 900000,
  });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow, ipcMain, protocol, net, nativeTheme } = require('electron');
const { pathToFileURL } = require('node:url');
const { createFontCatalogService, createFontRendererService } = require(path.join(root,'electron/fonts.cjs'));
const label = webUrl ? 'web' : 'protected';
const output = path.join(root,'tests/output/style-review');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(app.getPath('temp'), 'glyph-unified-controls', label + '-' + process.pid));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
const fontRenderer = createFontRendererService();
let window;
const results = [], errors = [];
const evaluate = script => window.webContents.executeJavaScript(script, true);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(expression) {
  for (let i=0;i<400;i++) { if(await evaluate(expression)) return; await delay(25); }
  throw new Error('Timed out: ' + expression);
}
async function settle() {
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  await evaluate('Promise.all(elNewTemplateModal.querySelector(".templateWizard").getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{})))');
}
async function click(selector) { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await settle(); }
async function hover(selector) {
  const point=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({type:'mouseMove',...point}); await delay(210);
}
async function pointerClick(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
  await hover(selector);
  const point=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});
  window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
  await settle();
}
async function key(keyCode, modifiers=[]) {
  window.webContents.sendInputEvent({type:'keyDown',keyCode,modifiers});
  window.webContents.sendInputEvent({type:'keyUp',keyCode,modifiers}); await settle();
}
async function fresh(step=3, source='party-code') {
  await evaluate('closeNewTemplateModal();openNewTemplateModal()'); await settle();
  await click('[data-builder-kind="preset-builder"]'); await click('#btnBuilderNext');
  if(step===1) return;
  await click('#btnBuilderNext'); await click(`[data-builder-source="${source}"]`); await click('#btnBuilderNext');
}
async function capture(name) {
  await delay(180);
  fs.writeFileSync(path.join(output,`${label}-${name}.png`),(await window.webContents.capturePage()).toPNG());
}
async function test(name,run) {
  const filter=process.argv.find(value=>value.startsWith('--filter='))?.slice(9);
  if(filter&&!name.includes(filter))return;
  try { const detail=await run();results.push({name,pass:true,detail});console.log('PASS '+name); }
  catch(error){results.push({name,pass:false,error:error.stack});console.error('FAIL '+name+': '+error.message);}
}
async function style(selector) {
  await evaluate(`Promise.all(document.querySelector(${JSON.stringify(selector)}).getAnimations().map(a=>a.finished.catch(()=>{})))`);
  return evaluate(`__controlStyle(${JSON.stringify(selector)})`);
}
app.whenReady().then(async()=>{
  ipcMain.handle('glyph:list-fonts',()=>createFontCatalogService().list());
  ipcMain.handle('glyph:render-font',(_event,request)=>fontRenderer.render(request));
  ipcMain.handle('glyph:get-log-info',()=>null); ipcMain.handle('glyph:flush-logs',()=>null);
  ipcMain.on('glyph:log',()=>{});
  ipcMain.on('glyph:get-system-tick-count',event=>{event.returnValue=Math.trunc(require('node:os').uptime()*1000)>>>0;});
  protocol.handle('glyph',request=>{
    const relative=decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '')||'index.html';
    const target=path.resolve(root,'dist',relative);
    if(!target.startsWith(path.join(root,'dist')+path.sep))throw new Error('Invalid asset path');
    return net.fetch(pathToFileURL(target).toString());
  });
  window=new BrowserWindow({show:false,width:1500,height:1000,webPreferences:{
    ...(webUrl?{}:{preload:path.join(root,'electron/preload.cjs')}),contextIsolation:true,sandbox:true,offscreen:true,backgroundThrottling:false,
  }});
  window.webContents.on('console-message',event=>{if(event.level>=2&&/Uncaught|Warning:|Failed to load resource/i.test(event.message))errors.push(event.message);});
  await window.loadURL(webUrl||'glyph://app/index.html');
  window.webContents.focus();
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready && !!stage');
  await evaluate(`globalThis.__controlStyle=selector=>{
    const node=document.querySelector(selector),s=getComputedStyle(node),r=node.getBoundingClientRect();
    return {height:r.height,width:r.width,x:r.x,y:r.y,right:r.right,bottom:r.bottom,border:s.borderTopWidth,borderStyle:s.borderTopStyle,
      borderColor:s.borderTopColor,radius:s.borderTopLeftRadius,background:s.backgroundColor,padding:s.paddingLeft,
      font:s.fontSize,weight:s.fontWeight,color:s.color,shadow:s.boxShadow,outline:s.outlineStyle,opacity:s.opacity};
  };setUiLanguage('ru');true`);
  const symbol='#builderSymbolSize + .customSelect__button',module='#builderModuleSize + .customSelect__button';

  const baselineArg = process.argv.find(value => value.startsWith('--baseline='))?.slice(11);
  if (!baselineArg) throw new Error('Pass --baseline=<folder containing the original styles.css and PrinterConfigModal.css>');
  const baseline = path.resolve(baselineArg);
  const oldCss=[fs.readFileSync(path.join(baseline,'styles.css'),'utf8'),fs.readFileSync(path.join(baseline,'PrinterConfigModal.css'),'utf8')];
  const newCss=[fs.readFileSync(path.join(root,'public/styles.css'),'utf8'),fs.readFileSync(path.join(root,'src/components/PrinterConfigModal.css'),'utf8')];
  await evaluate('('+function(){
    const main=document.querySelector('link[href="/styles.css"]'),printer=[...document.querySelectorAll('link[rel="stylesheet"]')].find(e=>e!==main);
    for(const [id,link]of [['review-main',main],['review-printer',printer]]){const s=document.createElement('style');s.id=id;link.replaceWith(s);}
    // Keep blinking carets from changing screenshot pixels between samples.
    const s=document.createElement('style');s.textContent='* { caret-color: transparent !important; }';document.head.append(s);
    globalThis.reviewSnapshot=()=>{
      const all=[...document.querySelectorAll('body *')].filter(e=>e.getClientRects().length&&e.tagName!=='STYLE');
      return all.map((e,index)=>{
        const read=pseudo=>{const c=getComputedStyle(e,pseudo);return Object.fromEntries([...c].filter(p=>!p.startsWith('--')).map(p=>[p,c.getPropertyValue(p)]));};
        const r=e.getBoundingClientRect(),style=read(null),beforeContent=getComputedStyle(e,'::before').content,afterContent=getComputedStyle(e,'::after').content;
        return {node:e.tagName+'#'+e.id+'.'+String(e.className),rect:[r.x,r.y,r.width,r.height,e.scrollWidth,e.scrollHeight],style,
          before:beforeContent==='none'?null:read('::before'),after:afterContent==='none'?null:read('::after')};
      });
    };
    globalThis.reviewCompare=(old,next)=>{
      const differences=[];
      if(old.length!==next.length)return [{nodes:[old.length,next.length]}];
      for(let i=0;i<old.length;i++){
        const a=old[i],b=next[i];if(a.node!==b.node||JSON.stringify(a.rect)!==JSON.stringify(b.rect))differences.push({node:a.node,rect:[a.rect,b.rect],next:b.node});
        for(const scope of ['style','before','after']){
          if(!a[scope]!==!b[scope]){differences.push({node:a.node,scope,content:[a[scope]?.content,b[scope]?.content]});continue;}
          for(const prop of Object.keys(a[scope]||{}))if(a[scope][prop]!==b[scope][prop])differences.push({node:a.node,scope,prop,old:a[scope][prop],next:b[scope][prop]});
        }
      }
      return differences.slice(0,30);
    };
  }.toString()+')()');
  const install=async css=>{await evaluate('document.getElementById("review-main").textContent='+JSON.stringify(css[0])+';document.getElementById("review-printer").textContent='+JSON.stringify(css[1])+';true');await evaluate('document.fonts.ready.then(()=>true)');await delay(280);};
  await install(newCss);
  const rows=[];
  async function compare(name,pixels=false){
    await settle();await install(oldCss);await evaluate('globalThis.reviewBefore=reviewSnapshot();true');
    const oldImage=pixels?await window.webContents.capturePage():null;
    await install(newCss);const differences=await evaluate('reviewCompare(reviewBefore,reviewSnapshot())');
    const newImage=pixels?await window.webContents.capturePage():null;
    const equal=pixels?oldImage.toBitmap().equals(newImage.toBitmap()):null;
    let maxChannelDelta=0,changedChannels=0;if(pixels&&!equal){const a=oldImage.toBitmap(),b=newImage.toBitmap();for(let i=0;i<a.length;i++){const d=Math.abs(a[i]-b[i]);if(d)changedChannels++;maxChannelDelta=Math.max(maxChannelDelta,d);}}
    const row={name,nodes:await evaluate('reviewBefore.length'),differences,pixelsEqual:equal,maxChannelDelta,changedChannels};rows.push(row);
    if(differences.length||maxChannelDelta>4){console.log('DIFF '+name+' '+JSON.stringify(differences.slice(0,3))+' pixels delta='+maxChannelDelta);if(pixels){fs.writeFileSync(path.join(output,name+'-before.png'),oldImage.toPNG());fs.writeFileSync(path.join(output,name+'-after.png'),newImage.toPNG());}}
    else if(pixels&&name.includes('1500-light'))fs.writeFileSync(path.join(output,name+'.png'),newImage.toPNG());
  }
  const fixture='<Params><Col id="" flags="7"><Col id="Print" flags="7"><Num id="Speed" flags="7" min="0" max="500">125</Num><Str id="JobName" flags="7" min="0" max="100">Example</Str><Sta id="Mode" flags="7" min="0" max="1" stateType="PrinterType">1</Sta><Evt id="Start" flags="7"/><Num id="ReadOnly" flags="263" min="0">12</Num></Col></Col></Params>';
  const importXml=()=>evaluate('(()=>{const i=document.querySelector(".printerConfig input[type=file]"),d=new DataTransfer();d.items.add(new File(['+JSON.stringify(fixture)+'],"review.xml",{type:"application/xml"}));i.files=d.files;i.dispatchEvent(new Event("change",{bubbles:true}));})()');
  for(const width of [1500,1120,960,800,620,560,440,360])for(const theme of ['light','dark']){
    if(theme==='dark'&&width!==1500&&width!==360)continue;
    const full=width===1500||width===360;
    window.setSize(width,width===620?560:900);await evaluate('setUiTheme('+JSON.stringify(theme)+');setUiLanguage("ru");loadXml(buildEmptyTemplateXml("DataFlex 6530(53mm)","Continuous",53.33,75))');
    const label=width+'-'+theme;
    await compare(label+'-workspace',true);
    if(width===1500){await evaluate('setLeftPanelCollapsed(true);setInspectorCollapsed(true)');await delay(450);await compare(label+'-collapsed',true);await evaluate('setLeftPanelCollapsed(false);setInspectorCollapsed(false)');await delay(450);}
    await evaluate('openInspectorAppSettings()');await compare(label+'-settings');await evaluate('closeInspectorAppSettings()');
    await evaluate('addField("FixedText");addField("Barcode",{symbolSize:"22X22",moduleSize:0.5})');await waitFor('nativeTextPreviewPending.size===0');
    await compare(label+'-objects',true);
    for(const [name,open,close]of [
      ['save','openSaveTemplateModal()','closeSaveTemplateModal()'],
      ['datamatrix','openDataMatrixModal()','closeDataMatrixModal()'],
      ['text','openTextFieldModal()','closeTextFieldModal()'],
      ['notification','openNotificationModal("Проверка уведомления")','closeNotificationModal()'],
      ['confirmation','openConfirmationModal("Подтверждение действия","Проверка")','closeConfirmationModal(false)'],
      ['documentation','openDocumentationModal("functionality")','closeDocumentationModal()'],
      ['dm-editor','openAdvancedEditorModal("datamatrix")','closeAdvancedEditorModal("datamatrix")'],
      ['offsets','openAdvancedEditorModal("offsets")','closeAdvancedEditorModal("offsets")'],
      ['hidden','openAdvancedEditorModal("hidden")','closeAdvancedEditorModal("hidden")']
    ]){
      if(!full&&!['datamatrix','text','dm-editor'].includes(name))continue;
      await evaluate(open);await compare(label+'-'+name,width===1500||width===360);
      if(name==='datamatrix'){await click('#newDataMatrixModuleSize + .customSelect__button');await compare(label+'-select-open');await evaluate('closeCustomSelect()');}
      if(name==='text'){await click('#textFieldModePresets');await delay(300);await compare(label+'-text-presets',true);}
      await evaluate(close);
    }
    await evaluate('openNewTemplateModal()');if(full)await compare(label+'-wizard-choice');await click('[data-builder-kind="preset-builder"]');await click('#btnBuilderNext');
    if(full)await compare(label+'-wizard-base');await click('#btnBuilderNext');if(full)await compare(label+'-wizard-source');await click('[data-builder-source="party-code"]');await click('#btnBuilderNext');
    await compare(label+'-wizard-dm',true);if(full){await click('#btnBuilderNext');await compare(label+'-wizard-fields');await click('#btnBuilderNext');await compare(label+'-wizard-summary',true);}await evaluate('closeNewTemplateModal()');
    await evaluate('window.dispatchEvent(new CustomEvent("glyph:open-printer"))');await waitFor('!!document.querySelector(".printerConfig")');await compare(label+'-printer-empty',true);
    await evaluate('document.querySelector(".printerConfig__footerActions .btn--text").click()');
    await importXml();await waitFor('!!document.querySelector(".printerConfig__row")');await compare(label+'-printer-loaded',true);
    await evaluate('document.querySelector(".printerConfig__fileMenu").open=true');await compare(label+'-printer-menu');await evaluate('document.querySelector(".printerConfig__fileMenu").open=false');
    await evaluate('Array.from(document.querySelectorAll(".printerConfig__row")).find(e=>e.textContent.includes("Speed")).click()');await waitFor('!!document.querySelector("#printerParamValue")');await compare(label+'-printer-value');
    await evaluate('(()=>{const e=document.querySelector("#printerParamValue");e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(e,"9999");e.dispatchEvent(new Event("input",{bubbles:true}));})()');await compare(label+'-printer-invalid');
    await click('.printerConfig__reviewToggle');await compare(label+'-printer-review');
    await importXml();await waitFor('!!document.querySelector(".printerConfig__replace")');await compare(label+'-printer-replace',true);await click('.printerConfig__replace .modal__close');
    await evaluate('document.querySelector(".printerConfig__footerActions .btn--text").click()');
    await click('.printerConfig > .modal__header .modal__close');await waitFor('!document.querySelector(".printerConfig")');
    console.log('PASS comparison profile '+label+'; total '+rows.length);
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify({rows},null,2));
  }
  console.log('RESULT '+rows.length+' comparisons; '+rows.filter(r=>r.differences.length).length+' computed differences; '+rows.filter(r=>r.maxChannelDelta>4).length+' pixel differences above raster tolerance 4/255');
  await evaluate('Promise.all([...nativeTextPreviewPending.values()]).then(()=>true)');fontRenderer.dispose();app.exit(rows.some(r=>r.differences.length||r.maxChannelDelta>4)?1:0);
}).catch(error=>{console.error(error.stack);fontRenderer.dispose();app.exit(1);});
