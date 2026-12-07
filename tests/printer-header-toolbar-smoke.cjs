// Protected-renderer checks for the printer header and section toolbar.
// Fake bridge only; no physical printer is contacted.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const output = path.join(__dirname, 'output/printer-header-toolbar');
const baselineMode = process.argv.includes('--baseline');
fs.mkdirSync(output, { recursive: true });
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, encoding: 'utf8', timeout: 180000 });
  process.stdout.write(child.stdout || ''); process.stderr.write(child.stderr || '');
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const fonts = createFontRendererService();
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'glyph-printer-header-'));
app.setPath('userData', path.join(profile, 'profile'));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const fixture = '<Params><Col id=""><Col id="System"><Num id="Speed" flags="7" min="0" max="500">125</Num></Col></Col></Params>';
const preload = path.join(profile, 'preload.cjs');
fs.writeFileSync(preload, `const {contextBridge,ipcRenderer}=require('electron');const calls=[];let latency=0;contextBridge.exposeInMainWorld('glyphFonts',{list:()=>ipcRenderer.invoke('glyph:list-fonts'),render:r=>ipcRenderer.invoke('glyph:render-font',r)});contextBridge.exposeInMainWorld('glyphPrinter',{async readConfiguration(r){calls.push({method:'read',request:r});if(latency)await new Promise(x=>setTimeout(x,latency));return {xml:${JSON.stringify(fixture)}}},async listJobs(r){calls.push({method:'list',request:r});if(latency)await new Promise(x=>setTimeout(x,latency));return {jobs:Array.from({length:73},(_,i)=>({name:'Template_'+i+'.ciff',size:14000+i}))}},async checkWebMonitor(r){calls.push({method:'web',request:r});return {url:'http://127.0.0.1/'}}});contextBridge.exposeInMainWorld('glyphHeaderTest',{calls:()=>JSON.parse(JSON.stringify(calls)),setLatency:n=>{latency=n}});`);
let window;
const checks = [], errors = [];
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const evaluate = script => window.webContents.executeJavaScript(script, true);
const waitFor = async script => { for (let i=0;i<200;i++) { if(await evaluate(script)) return; await delay(40); } throw new Error('Timed out: '+script); };
const check = async (name, run) => { await run(); checks.push(name); console.log('PASS '+name); };
const settle = async () => { await evaluate(`(()=>{void document.body.offsetHeight;document.querySelector('.printerConfig')?.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).forEach(a=>a.finish());return true})()`); await delay(40); };
async function closeMetrics() { return evaluate(`(()=>{const b=document.querySelector('.printerConfig__header .modal__close'),i=b.querySelector('img');const get=e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return {width:r.width,height:r.height,minWidth:s.minWidth,minHeight:s.minHeight,padding:s.padding,border:s.border,borderRadius:s.borderRadius,background:s.backgroundColor,color:s.color,filter:s.filter,transform:s.transform,objectFit:s.objectFit}};return {button:get(b),icon:get(i),src:i.getAttribute('src')}})()`); }
async function capture(name, crop=false) {
  let rect;
  if(crop) rect=await evaluate(`(()=>{const h=document.querySelector('.printerConfig__header').getBoundingClientRect(),n=document.querySelector('.printerConfig__navigation').getBoundingClientRect();return {x:Math.floor(h.left),y:Math.floor(h.top),width:Math.ceil(h.width),height:Math.ceil(n.bottom-h.top)}})()`);
  fs.writeFileSync(path.join(output,name+'.png'),(await window.webContents.capturePage(rect)).toPNG());
}
async function key(keyCode, modifiers=[]) { window.webContents.sendInputEvent({type:'keyDown',keyCode,modifiers});if(keyCode==='Enter')window.webContents.sendInputEvent({type:'char',keyCode:'\r',modifiers});window.webContents.sendInputEvent({type:'keyUp',keyCode,modifiers}); await delay(70); }
async function click(selector) { const point=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);window.webContents.sendInputEvent({type:'mouseMove',...point});window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});await delay(80); }
const calls = () => evaluate('window.glyphHeaderTest.calls()');
async function geometry() { return evaluate(`(()=>{const card=document.querySelector('.printerConfig'),p=document.querySelector('.printerConfig__printerPicker'),n=document.querySelector('.printerPicker__value > strong'),a=document.querySelector('.printerConfig__endpointAddress');const rect=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height}};const control=e=>{const s=getComputedStyle(e);return{...rect(e),bg:s.backgroundColor,border:s.border,borderRadius:s.borderRadius,color:s.color,display:s.display,text:e.textContent.trim(),aria:e.getAttribute('aria-label'),title:e.title}};return{card:rect(card),overflow:card.scrollWidth-card.clientWidth,header:rect(document.querySelector('.printerConfig__header')),title:rect(document.querySelector('#printerConfigTitle')),picker:control(p),name:n?{...rect(n),font:getComputedStyle(n).fontSize,line:getComputedStyle(n).lineHeight,text:n.textContent}:null,address:{...rect(a),font:getComputedStyle(a).fontSize,line:getComputedStyle(a).lineHeight,text:a.textContent,overflow:a.scrollWidth-a.clientWidth},pencil:control(document.querySelector('.printerConfig__endpointEdit')),close:control(document.querySelector('.printerConfig__header .modal__close')),nav:rect(document.querySelector('.printerConfig__navigation')),views:rect(document.querySelector('.printerConfig__views')),segments:Array.from(document.querySelectorAll('.printerConfig__views > button')).map(control),refresh:control(document.querySelector('.printerConfig__refresh')),more:control(document.querySelector('.printerConfig__fileMenu > summary')),fields:document.querySelectorAll('.printerConfig__header input').length}})()`); }
const overlaps = (a,b) => Math.min(a.right,b.right)-Math.max(a.left,b.left)>.5 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>.5;
function validGeometry(g, width) {
  assert.ok(g.overflow<=1,'card overflow '+JSON.stringify(g));
  for(const [name,r] of Object.entries({title:g.title,picker:g.picker,pencil:g.pencil,close:g.close,views:g.views,refresh:g.refresh,more:g.more})) { assert.ok(r.left>=g.card.left-.5&&r.right<=g.card.right+.5,name+' outside card '+JSON.stringify(g));assert.ok(r.width>0&&r.height>0,name+' empty'); }
  for(const pair of [[g.title,g.picker],[g.title,g.pencil],[g.title,g.close],[g.picker,g.pencil],[g.picker,g.close],[g.pencil,g.close],[g.views,g.refresh],[g.views,g.more],[g.refresh,g.more]])assert.equal(overlaps(...pair),false,'controls overlap '+JSON.stringify(g));
  assert.equal(g.fields,0);assert.equal(g.address.font,'16px');assert.ok(g.address.overflow<=1,'address clipped');
  assert.equal(g.pencil.bg,g.close.bg,'pencil keeps the existing text-action surface');
  if(g.name){assert.equal(g.name.font,g.address.font);assert.equal(g.name.line,g.address.line);assert.ok(Math.abs(g.name.bottom-g.address.bottom)<=.5,'name/address baseline');}
  assert.equal(g.refresh.text,'');assert.equal(g.more.text,'');assert.ok(g.refresh.aria);assert.equal(g.refresh.title,g.refresh.aria);assert.ok(g.more.aria);
  for(const edge of ['width','height']){assert.equal(g.refresh[edge],g.close[edge]);assert.equal(g.more[edge],g.close[edge])}
  for(const key of ['bg','border','borderRadius','color'])assert.equal(g.refresh[key],g.more[key],'action variant '+key);
  assert.equal(g.refresh.bg,'rgba(0, 0, 0, 0)','toolbar actions are transparent at rest');
  for(const segment of g.segments)assert.ok(Math.abs(segment.width-g.segments[0].width)<=.5,'equal tabs');
  if(width===1440){
    for(const control of [g.picker,g.pencil,g.close])assert.ok(Math.abs(control.y+control.height/2-(g.title.y+g.title.height/2))<=.5,'header aligned');
    assert.ok(g.title.right<=g.picker.left,'title left, controls right');
    assert.ok(Math.abs((g.refresh.top+g.refresh.bottom-g.views.top-g.views.bottom)/2)<=.5,'toolbar actions are vertically centered beside the tabs');
    assert.ok(Math.abs(g.refresh.left-g.views.right-8)<=.5,'tab to refresh gap8');assert.ok(Math.abs(g.more.left-g.refresh.right-8)<=.5,'action gap8');
    assert.ok(Math.abs(g.nav.left+24-g.views.left)<=.5,'left inset');assert.ok(Math.abs(g.nav.right-24-g.more.right)<=.5,'right inset');
  }
}
async function run() {
  ipcMain.handle('glyph:list-fonts',()=>createFontCatalogService().list());
  ipcMain.handle('glyph:render-font',(_e,r)=>fonts.render(r));
  protocol.handle('glyph',request=>{const target=path.resolve(root,'dist',decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '')||'index.html');assert.ok(target.startsWith(path.join(root,'dist')+path.sep));return net.fetch(pathToFileURL(target).toString());});
  let webLoads=0;protocol.handle('http',()=>{webLoads++;return new Response('<!doctype html><html><body>Printer monitor</body></html>',{headers:{'content-type':'text/html'}})});
  window=new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{offscreen:true,preload,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  window.webContents.on('console-message',e=>{if(e.level==='error')errors.push(e.message)});
  await window.loadURL('glyph://app/index.html');
  window.webContents.focus();window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__');
  await evaluate(`setUiLanguage('ru',{force:true});document.querySelector('#btnPrinterConfig').click();true`);
  await waitFor("!!document.querySelector('.printerConfig')");
  if(baselineMode) {
    const cases=[];
    for(const width of [1440,720,360]) { window.setContentSize(width,1000);for(const theme of ['light','dark']) { await evaluate(`setUiTheme('${theme}')`);await settle();window.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await delay(200);cases.push({width,theme,close:await closeMetrics()}); }}
    fs.writeFileSync(path.join(output,'baseline-close.json'),JSON.stringify({assetSha256:crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'public/resourses/Icons/close_24dp.svg'))).digest('hex'),cases},null,2));
    console.log('Captured unchanged close baseline: '+cases.length+' cases');return;
  }
  const baseline=JSON.parse(fs.readFileSync(path.join(output,'baseline-close.json'),'utf8'));
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'public/resourses/Icons/close_24dp.svg'))).digest('hex'),baseline.assetSha256,'close SVG byte exact');
  await evaluate(`document.querySelector('.printerConfig__header .modal__close').click();localStorage.setItem('glyphXml.printerProfiles.v1',JSON.stringify([{id:'header-a',name:'СТП',host:'192.168.1.31',port:3001},{id:'header-long',name:'Принтер с очень длинным названием производственной линии и участка маркировки',host:'255.255.255.255',port:65535}]));true`);
  await new Promise(resolve=>{window.webContents.once('did-finish-load',resolve);window.reload()});await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__');
  await evaluate(`setUiLanguage('ru',{force:true});document.querySelector('#btnPrinterConfig').click();true`);await waitFor("!!document.querySelector('.printerConfig')");
  await check('opening printer window and header controls does not read settings or list jobs',async()=>{assert.deepEqual(await calls(),[]);assert.equal(await evaluate("document.querySelector('.printerConfig__views .fieldFilter__count')"),null)});
  await check('icon-only settings refresh preserves one read, directory load, loading state and current tab',async()=>{
    await evaluate('window.glyphHeaderTest.setLatency(260)');await click('.printerConfig__refresh');
    await waitFor("document.querySelector('.printerConfig__refresh').getAttribute('aria-busy')==='true'");
    await settle();
    assert.equal(await evaluate("document.querySelector('.printerConfig__refresh').disabled"),true);
    assert.deepEqual(await evaluate(`(()=>{const read=getComputedStyle(document.querySelector('.printerConfig__refresh')),menu=getComputedStyle(document.querySelector('.printerConfig__fileMenu > summary'));return [read.backgroundColor,read.color]})()`),await evaluate(`(()=>{const s=getComputedStyle(document.querySelector('.printerConfig__fileMenu > summary'));return[s.backgroundColor,s.color]})()`),'disabled actions share component colors');
    assert.equal((await geometry()).refresh.bg,'rgba(0, 0, 0, 0)','disabled actions stay transparent');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.printerConfig__refresh .printerConfig__icon')).animationName"),'printerConfigRefreshSpin');
    await waitFor("document.querySelector('.printerConfig__views .fieldFilter__count')?.textContent==='73'");
    await waitFor("document.querySelector('.printerConfig__refresh').getAttribute('aria-busy')==='false'");
    await evaluate('window.glyphHeaderTest.setLatency(0)');
    assert.deepEqual((await calls()).map(x=>x.method),['read','list']);assert.equal(await evaluate("document.querySelector('.printerConfig__views > button:first-child').getAttribute('aria-pressed')"),'true');
  });
  const cases=[];
  for(const width of [1440,720,360]) { window.setContentSize(width,1000);for(const theme of ['light','dark'])for(const language of ['ru','en']) {
    await evaluate(`setUiTheme('${theme}');setUiLanguage('${language}',{force:true});true`);window.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await delay(220);await settle();
    await check(`${width}px ${theme}/${language}: header and toolbar fit, equal tabs, matching action buttons and unchanged close`,async()=>{
      const g=await geometry();validGeometry(g,width);assert.deepEqual(await closeMetrics(),baseline.cases.find(c=>c.width===width&&c.theme===theme).close,'close unchanged');cases.push({width,theme,language,...g});
      assert.equal(g.name.text,'СТП');assert.equal(g.address.text,'192.168.1.31:3001');
      assert.ok(Math.abs(g.name.left-g.picker.left-17)<=.5,'printer name matches the visible chevron inset');
      const pencil = await evaluate(`(async () => {
        const image = document.querySelector('.printerConfig__endpointEdit img');
        await image.decode();
        const asset = await fetch(image.src).then(response => response.text());
        const documentWithIcon = new DOMParser().parseFromString(asset, 'image/svg+xml');
        const svg = document.importNode(documentWithIcon.documentElement, true);
        svg.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none';
        document.body.appendChild(svg);
        const bounds = svg.querySelector('path').getBBox();
        const viewBox = svg.viewBox.baseVal;
        const rect = image.getBoundingClientRect();
        svg.remove();
        return {
          source: image.getAttribute('src'),
          visibleWidth: bounds.width / viewBox.width * rect.width,
          visibleHeight: bounds.height / viewBox.height * rect.height
        };
      })()`);
      assert.equal(pencil.source, '/resourses/Icons/edit_24dp.svg');
      assert.ok(pencil.visibleWidth<=10.6&&pencil.visibleHeight<=10.6,'pencil no larger than unchanged close contours '+JSON.stringify(pencil));
    });
    if(language==='ru') { await capture(`header-${theme}-${width}`,true);if(width===1440)await capture(`window-${theme}-${width}`); }
  }}
  window.setContentSize(1440,1000);await evaluate("setUiTheme('light');setUiLanguage('ru',{force:true})");await settle();
  for(const theme of ['light','dark'])await check(`${theme}: native hover retains the shared toolbar variant and text-action pencil surface`,async()=>{
    await evaluate(`setUiTheme('${theme}')`);const hover=async selector=>{const point=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);window.webContents.sendInputEvent({type:'mouseMove',...point});await delay(190);await settle();return evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),s=getComputedStyle(e);return{hover:e.matches(':hover'),background:s.backgroundColor,color:s.color,borderWidth:s.borderTopWidth,borderStyle:s.borderTopStyle,borderColor:s.borderTopWidth==='0px'?null:s.borderTopColor}})()`)};
    const refreshHover=await hover('.printerConfig__refresh');
    assert.equal(refreshHover.hover,true);
    assert.notEqual(refreshHover.background,'rgba(0, 0, 0, 0)');
    assert.deepEqual(refreshHover,await hover('.printerConfig__fileMenu > summary'));
    assert.deepEqual(await hover('.printerConfig__endpointEdit'),await hover('.printerConfig__header .modal__close'));
    window.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await delay(190);
  });
  await evaluate("setUiTheme('light')");await settle();
  const unchangedCalls=JSON.stringify(await calls());
  await check('pencil directly opens the existing IP/port popover and Escape returns focus without reading',async()=>{
    await click('.printerConfig__endpointEdit');await waitFor("document.querySelector('#printerAddressPopover').matches(':popover-open')");
    assert.equal(await evaluate("document.querySelector('#printerAddressHost').value"),'192.168.1.31');assert.equal(await evaluate("document.querySelector('#printerAddressPort').value"),'3001');
    await key('Escape');await waitFor("!document.querySelector('#printerAddressPopover').matches(':popover-open')");assert.equal(await evaluate("document.activeElement===document.querySelector('.printerConfig__endpointEdit')"),true);assert.equal(JSON.stringify(await calls()),unchangedCalls);
  });
  await check('printer picker keyboard navigation selects actual long profile without reading, keeps full address and title',async()=>{
    await evaluate("document.querySelector('.printerConfig__printerPicker').focus()");await key('Down');await waitFor("document.querySelector('#printerPickerPopover').matches(':popover-open')");await key('Down');await key('Enter');
    await waitFor("document.querySelector('.printerConfig__endpointAddress').textContent==='255.255.255.255:65535'");
    for(const width of [1440,720,360]) {window.setContentSize(width,1000);window.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await settle();await delay(240);const g=await geometry();validGeometry(g,width);assert.ok(g.picker.title.includes('Принтер с очень длинным'));cases.push({width,long:true,...g});await capture('long-header-'+width,true);}
    assert.equal(JSON.stringify(await calls()),unchangedCalls);
    window.setContentSize(1440,1000);await settle();await click('.printerConfig__printerPicker');await waitFor("document.querySelector('#printerPickerPopover').matches(':popover-open')");await key('Home');await key('Enter');await waitFor("document.querySelector('.printerConfig__endpointAddress').textContent==='192.168.1.31:3001'");
  });
  await check('existing More menu stays outside tabs and retains settings commands',async()=>{
    await click('.printerConfig__fileMenu > summary');await waitFor("document.querySelector('#printerConfigFileMenu').matches(':popover-open')");
    window.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await delay(190);await settle();
    assert.equal((await geometry()).more.bg,'rgba(0, 0, 0, 0)','the open menu does not keep the trigger filled');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('#printerConfigFileMenu > button')).map(b=>b.textContent.trim())"),['Открыть XML','Сохранить копию','Загрузить описания','Журнал']);
    assert.equal(await evaluate("document.querySelector('.printerConfig__views > button:first-child').getAttribute('aria-pressed')"),'true');await key('Escape');
  });
  await check('template tab count persists, icon refresh lists once and does not switch sections',async()=>{
    const before=await calls();await click('.printerConfig__views > button:nth-child(2)');await waitFor("document.querySelector('.printerConfig__views > button:nth-child(2)').getAttribute('aria-pressed')==='true'");
    assert.equal(await evaluate("document.querySelector('.printerConfig__views .fieldFilter__count').textContent"),'73');assert.deepEqual(await calls(),before);
    assert.equal(await evaluate("document.querySelector('.printerConfig__refresh').getAttribute('aria-label')"),'Обновить список');await click('.printerConfig__refresh');await waitFor(`window.glyphHeaderTest.calls().length===${before.length+1}`);assert.equal((await calls()).at(-1).method,'list');await waitFor("document.querySelector('.printerConfig__refresh').getAttribute('aria-busy')==='false'");assert.equal(await evaluate("document.querySelector('.printerConfig__views > button:nth-child(2)').getAttribute('aria-pressed')"),'true');
  });
  await check('web tab icon reloads only the monitor and never reads settings or directory',async()=>{
    const before=JSON.stringify((await calls()).filter(c=>c.method!=='web'));await click('.printerConfig__views > button:nth-child(3)');await waitFor("document.querySelector('.printerConfig__refresh').getAttribute('aria-label')==='Обновить'");await waitFor("!!document.querySelector('.printerWebMonitor__frame')&&document.querySelector('.printerConfig__refresh').getAttribute('aria-busy')==='false'");const loads=webLoads;assert.ok(loads>0,'mock monitor loaded');await click('.printerConfig__refresh');for(let i=0;i<100&&webLoads===loads;i++)await delay(20);assert.equal(webLoads,loads+1);assert.equal(JSON.stringify((await calls()).filter(c=>c.method!=='web')),before);assert.equal(await evaluate("document.querySelector('.printerConfig__views > button:nth-child(3)').getAttribute('aria-pressed')"),'true');await click('.printerConfig__views > button:first-child');
  });
  await check('header close remains operational and no physical or mutation bridge exists',async()=>{await click('.printerConfig__header .modal__close');await waitFor("!document.querySelector('.printerConfig')");assert.ok((await calls()).every(c=>['read','list','web'].includes(c.method)));assert.deepEqual(errors,[])});
  fs.writeFileSync(path.join(output,'geometry.json'),JSON.stringify(cases,null,2));
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:checks.length,checks,calls:await calls(),webLoads,errors,physicalActions:0},null,2));
  console.log(JSON.stringify({passed:checks.length,output}));
}
app.whenReady().then(run).then(()=>{fonts.dispose();window?.destroy();app.exit(0)},async error=>{console.error(error.stack);let layout;try{layout=await geometry();await capture('failure')}catch{}fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({error:error.stack,checks,errors,geometry:layout},null,2));fonts.dispose();app.exit(1)});
