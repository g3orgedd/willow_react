// Real preload/IPC/service and protected renderer; controls are tested only
// against a localhost HTTP fixture. --live only reads the physical web screen.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict');
if(!process.versions.electron){const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;const r=require('node:child_process').spawnSync(require('electron'),[__filename,...process.argv.slice(2)],{env,windowsHide:true,stdio:'inherit',timeout:120000});if(r.error)throw r.error;process.exit(r.status??1);}
const {app,BrowserWindow,ipcMain,protocol,net}=require('electron');
const {pathToFileURL}=require('node:url');
const {createPrinterService}=require('../electron/printer.cjs');
const {createFontCatalogService,createFontRendererService}=require('../electron/fonts.cjs');
const root=path.resolve(__dirname,'..'),output=path.join(__dirname,'output/printer-web-monitor');fs.mkdirSync(output,{recursive:true});
app.disableHardwareAcceleration();app.setPath('userData',path.join(os.tmpdir(),'glyph-web-monitor-'+process.pid));
protocol.registerSchemesAsPrivileged([{scheme:'glyph',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true}}]);
let window,server,base,service,failing=false,reads=0,actions=0,expectedActions=0,configurationReads=0,listReads=0,external=[],webDelay=0;
const checks=[],errors=[],fonts=createFontRendererService();
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const evaluate=code=>window.webContents.executeJavaScript(code,true);
async function wait(code){for(let i=0;i<500;i++){if(await evaluate(code))return;await delay(25);}throw Error('Timeout: '+code);}
async function check(name,fn){await fn();checks.push(name);console.log('PASS '+name);}
async function button(text){await evaluate(`Array.from(document.querySelectorAll('.printerConfig button')).find(b=>b.textContent.trim()===${JSON.stringify(text)}||b.getAttribute('aria-label')===${JSON.stringify(text)}).click()`);await delay(70);}
async function input(selector,value){if(selector.startsWith('#printerAddress')){await evaluate("if(document.querySelector('.printerConfig__endpointEdit').getAttribute('aria-expanded')!=='true')document.querySelector('.printerConfig__endpointEdit').click()");await delay(30);}await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);await delay(60);}
async function saveAddress(){await evaluate("document.querySelector('#printerAddressPopover').requestSubmit()");await delay(60);await evaluate("document.querySelector('#printerAddressPopover').getAnimations().forEach(a=>a.finish())");}
async function loaded(){await wait("!!document.querySelector('.printerWebMonitor iframe')&&!document.querySelector('.printerWebMonitor__message')");}
const frame=()=>window.webContents.mainFrame.frames.find(f=>f.url.startsWith(base));
async function capture(name){await delay(250);fs.writeFileSync(path.join(output,name+'.png'),(await window.webContents.capturePage()).toPNG());}
async function settled(){await delay(40);await wait("!document.querySelector('.printerWebMonitor__viewer')?.dataset.transitioning && !document.querySelector('.printerWebMonitor__screen')?.getAnimations().some(a=>a.playState==='running')");}
async function clickMockControl(){
 const inner=await frame().executeJavaScript("(()=>{const r=document.querySelector('#action').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:innerWidth,h:innerHeight}})()");
 const outer=await evaluate("(()=>{const r=document.querySelector('.printerWebMonitor iframe').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()");
 const point={x:Math.round(outer.x+inner.x*outer.w/inner.w),y:Math.round(outer.y+inner.y*outer.h/inner.h)};
 await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',...point});await delay(80);
 await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',...point,button:'left',clickCount:1});await delay(30);
 await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',...point,button:'left',clickCount:1});
 expectedActions++;for(let i=0;i<80&&actions!==expectedActions;i++)await delay(25);
 if(actions!==expectedActions){console.log(JSON.stringify({inner,outer,point,hit:await evaluate(`document.elementFromPoint(${point.x},${point.y})?.outerHTML.slice(0,300)`),childHit:await frame().executeJavaScript(`document.elementFromPoint(${inner.x},${inner.y})?.outerHTML.slice(0,300)`)}));await capture('pointer-failure');}
 assert.equal(actions,expectedActions,'scaled iframe pointer must reach its actual control');
}
async function assertNativeFit(){
 const inner=await frame().executeJavaScript("(()=>{const r=document.querySelector('#CLARiTYBackground').getBoundingClientRect();return {w:innerWidth,h:innerHeight,screen:[r.width,r.height],initial:mockInitialViewport,resizes:resizeEvents}})()");
 assert.deepEqual(inner,{w:800,h:480,screen:[800,480],initial:[800,480],resizes:0});
 const outer=await evaluate("(()=>{const f=document.querySelector('.printerWebMonitor iframe').getBoundingClientRect(),s=document.querySelector('.printerWebMonitor__screen').getBoundingClientRect();return {fw:f.width,fh:f.height,sw:s.width,sh:s.height}})()");
 assert.ok(Math.abs(outer.fw-(outer.sw-2))<1&&Math.abs(outer.fh-(outer.sh-2))<1,JSON.stringify(outer));
}
async function run(){
 server=require('node:http').createServer((request,response)=>{
  reads++;
  if(failing){response.writeHead(503);response.end('Offline');return;}
  if(request.url==='/status.json'){response.setHeader('content-type','application/json');response.end(JSON.stringify({count:reads}));return;}
  if(request.url==='/action'){actions++;response.end('done');return;}
  response.setHeader('content-type','text/html');response.end(`<!doctype html><html><body onload="resizeScreen()" style="margin:0;overflow:hidden;background:#d4dbe2;font:20px Arial"><div id="CLARiTYBackground" style="position:absolute;left:0;top:0;width:800px;height:480px;transform-origin:0 0;background:#f7f8fa"><header style="position:absolute;left:0;top:0;width:800px;height:70px;display:grid;place-items:center;background:#61cbf4;font-size:38px">Printer web monitor</header><aside style="position:absolute;left:0;top:70px;width:100px;height:410px;background:#cdd4dc"></aside><main style="position:absolute;left:110px;top:90px"><h2>Live status</h2><p id="count">0</p></main><button id="action" style="position:absolute;left:640px;top:380px;width:140px;height:70px;font-size:20px" onclick="fetch('/action')">Local mock control</button></div><script>
  // Match the printer firmware: scale once at load; subsequent resize events do not rebuild its screen.
  window.resizeEvents=0;addEventListener('resize',()=>resizeEvents++);
  function resizeScreen(){window.mockInitialViewport=[innerWidth,innerHeight];document.querySelector('#CLARiTYBackground').style.transform='scale('+Math.min(innerWidth/800,innerHeight/480)+')';}
  setInterval(()=>fetch('/status.json').then(r=>r.json()).then(s=>document.getElementById('count').textContent=s.count).catch(()=>{}),100);
  </script></body></html>`);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port+'/';
 service=createPrinterService({webFetch:(url,options)=>net.fetch(url==='http://127.0.0.1/'?base:url,options)});
 const trusted=event=>assert.equal(event.senderFrame,event.sender.mainFrame);
 ipcMain.handle('glyph:printer-check-web-monitor',async(event,request)=>{trusted(event);if(webDelay)await delay(webDelay);const result=await service.checkWebMonitor(request);return {url:request.host==='127.0.0.1'?base:result.url};});
 ipcMain.handle('glyph:printer-read-configuration',(event)=>{trusted(event);configurationReads++;return {xml:'<Params><Col id=""><Str id="Name" flags="7">Printer</Str></Col></Params>'};});
 ipcMain.handle('glyph:printer-list-jobs',(event)=>{trusted(event);listReads++;return {jobs:[{name:'Cached.ciff',size:100}]};});
 for(const channel of ['upload-job','download-job','delete-job','apply-changes'])ipcMain.handle('glyph:printer-'+channel,()=>{throw Error('Unexpected printer write/file operation');});
 ipcMain.handle('glyph:list-fonts',()=>createFontCatalogService().list());ipcMain.handle('glyph:render-font',(_e,r)=>fonts.render(r));
 ipcMain.handle('glyph:get-log-info',()=>null);ipcMain.handle('glyph:flush-logs',()=>null);ipcMain.on('glyph:log',()=>{});ipcMain.on('glyph:get-system-tick-count',e=>{e.returnValue=10000;});
 protocol.handle('glyph',request=>{const url=new URL(request.url);const asset=path.resolve(root,'dist','.'+decodeURIComponent(url.pathname));assert.ok(asset.startsWith(path.join(root,'dist')+path.sep));return net.fetch(pathToFileURL(asset).toString());});
 // A composited, invisible window is needed for Chromium's cross-origin iframe
 // hit-test surfaces. Electron offscreen mode routes pointer input to the outer
 // iframe element rather than its out-of-process child.
 window=new BrowserWindow({show:true,opacity:0,skipTaskbar:true,focusable:false,width:1440,height:1000,webPreferences:{preload:path.join(root,'electron/preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false,disableHtmlFullscreenWindowResize:true,backgroundThrottling:false}});
 window.setIgnoreMouseEvents(true);
 window.webContents.on('console-message',e=>{if(e.level==='error'||e.level===3)errors.push(e.message);});
 window.webContents.setWindowOpenHandler(({url})=>{external.push(url);return {action:'deny'};});

 await window.loadURL('glyph://app/index.html');window.webContents.debugger.attach('1.3');await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});await wait('globalThis.__GLYPH_CIFF_RUNTIME_READY__&&textFontCatalog.ready');
 await evaluate("setUiLanguage('en',{force:true});setUiTheme('light');document.querySelector('#btnPrinterConfig').click()");
 await check('third tab exists and opening the printer does not contact the web monitor',async()=>{
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.printerConfig__views button')).map(b=>b.textContent)"),['Settings','Templates','Web monitor']);assert.equal(reads,0);
 });
 await input('#printerAddressHost','127.0.0.1');await input('#printerAddressPort','4000');await saveAddress();
 await check('web monitor uses HTTP independently of the configuration port',async()=>{
  await button('Web monitor');await loaded();
  assert.equal(await evaluate("!!document.querySelector('.printerWebMonitor input, .printerWebMonitor form')"),false);
  assert.equal(await evaluate("document.querySelector('.printerConfig__webExternal').getAttribute('href')"),'http://127.0.0.1/');
  assert.equal(configurationReads,0);assert.equal(listReads,0);assert.equal(actions,0);
  assert.deepEqual(await evaluate("(()=>{const f=document.querySelector('.printerWebMonitor iframe');return [f.getAttribute('width'),f.getAttribute('height')]})()"),['800','480']);
  assert.equal(await evaluate("document.querySelector('.printerConfig__webExternal').parentElement.classList.contains('printerWebMonitor__actions')"),true);assert.equal(await evaluate("!!document.querySelector('.printerWebMonitor__toolbar')"),false);
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.printerWebMonitor__actions')).borderBlockStartWidth"),'0px');
 await delay(250);assert.ok(Number(await frame().executeJavaScript("document.getElementById('count').textContent"))>0);
 });
 await check('Reload rotates its icon until the web interface has loaded',async()=>{
  webDelay=350;await button('Reload');
  await wait("document.querySelector('.printerConfig__refresh').getAttribute('aria-busy')==='true'");
  const before=await evaluate("(()=>{const s=getComputedStyle(document.querySelector('.printerConfig__refresh .printerConfig__icon'));return {name:s.animationName,transform:s.transform}})()");
  assert.match(before.name,/RefreshSpin/);await delay(70);
  assert.notEqual(await evaluate("getComputedStyle(document.querySelector('.printerConfig__refresh .printerConfig__icon')).transform"),before.transform);
  await loaded();await wait("document.querySelector('.printerConfig__refresh').getAttribute('aria-busy')==='false'");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.printerConfig__refresh .printerConfig__icon')).animationName"),'none');webDelay=0;
 });
 await check('embedded page has no Node, Glyph bridge or access to the editor document',async()=>{
  assert.deepEqual(await frame().executeJavaScript("(()=>{let parentAccess;try{parentAccess=!!parent.document}catch{parentAccess=false}return {node:typeof require,process:typeof process,bridge:typeof window.glyphPrinter,parentAccess}})()"),{node:'undefined',process:'undefined',bridge:'undefined',parentAccess:false});
  assert.equal(await evaluate("document.querySelector('.printerWebMonitor iframe').sandbox.contains('allow-top-navigation')"),false);
 });
 await check('printer controls remain interactive on a localhost mock only',async()=>{
  await settled();await clickMockControl();
  await evaluate("document.querySelector('.printerConfig__webExternal').click()");await delay(100);assert.deepEqual(external,['http://127.0.0.1/']);
 });
 await check('switching views stops HTTP polling and preserves settings drafts and the directory',async()=>{
  await button('Settings');await delay(180);const before=reads;await delay(250);assert.equal(reads,before);
  await input('#printerAddressPort','3001');await saveAddress();await button('Read settings');await wait("!!document.querySelector('#printerParamValue')");await input('#printerParamValue','Draft');
  await button('Web monitor');await loaded();await button('Settings');assert.equal(await evaluate("document.querySelector('#printerParamValue').value"),'Draft');
  await button('Templates');assert.equal(await evaluate("document.querySelector('.printerJobs tbody button').textContent"),'Cached.ciff');assert.equal(configurationReads,1);assert.equal(listReads,1);
 });
 const enterFullscreen=async()=>{await evaluate("document.querySelector('.printerWebMonitor__fullscreenButton').click()");await wait("document.fullscreenElement===document.querySelector('.printerWebMonitor__viewer') && document.querySelector('.printerWebMonitor__fullscreenButton').getAttribute('aria-pressed')==='true'");};
 await check('fullscreen expands only the viewer and exits without reloading the printer page',async()=>{
  await button('Web monitor');await loaded();await evaluate("globalThis.printerFullscreenFrame=document.querySelector('.printerWebMonitor iframe')");const origin=await frame().executeJavaScript('performance.timeOrigin');
  await enterFullscreen();const bounds=await evaluate("(()=>{const r=document.fullscreenElement.getBoundingClientRect();return {left:r.left,top:r.top,width:r.width,height:r.height,viewport:[innerWidth,innerHeight]}})()");assert.ok(bounds.left===0&&bounds.top===0&&bounds.width===bounds.viewport[0]&&bounds.height===bounds.viewport[1],JSON.stringify(bounds));
  assert.equal(await evaluate("document.querySelector('.printerWebMonitor iframe')===printerFullscreenFrame"),true);assert.equal(await frame().executeJavaScript('performance.timeOrigin'),origin);
  await capture('fullscreen-light');await evaluate("document.querySelector('.printerWebMonitor__fullscreenButton').click()");await wait('!document.fullscreenElement');assert.equal(await evaluate("!!document.querySelector('.printerConfig')"),true);assert.equal(await evaluate("document.querySelector('.printerWebMonitor iframe')===printerFullscreenFrame"),true);
 });
 await check('fullscreen Escape and Tab stay in the viewer and preserve the printer dialog',async()=>{
  await enterFullscreen();await evaluate("document.querySelector('.printerWebMonitor__fullscreenButton').focus()");window.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Tab'});await delay(80);assert.equal(await evaluate('document.fullscreenElement.contains(document.activeElement)'),true);
  await evaluate("document.querySelector('.printerWebMonitor__fullscreenButton').focus()");window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});await wait('!document.fullscreenElement');assert.equal(await evaluate("!!document.querySelector('.printerConfig')"),true);assert.equal(await evaluate("document.activeElement.classList.contains('printerWebMonitor__fullscreenButton')"),true);
 });
 await check('native Escape exits when focus is inside the embedded printer page',async()=>{
  await enterFullscreen();await frame().executeJavaScript("document.querySelector('#action').focus()");assert.equal(await evaluate("document.activeElement===document.querySelector('.printerWebMonitor iframe')"),true);
  window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});await wait('!document.fullscreenElement');assert.equal(await evaluate("!!document.querySelector('.printerConfig')"),true);assert.equal(actions,expectedActions);
 });
 await check('switching away from fullscreen releases it and preserves the settings draft',async()=>{
  await enterFullscreen();await button('Settings');await wait('!document.fullscreenElement');assert.equal(await evaluate("document.querySelector('#printerParamValue').value"),'Draft');await button('Web monitor');await loaded();assert.equal(await evaluate("document.querySelector('.printerWebMonitor__fullscreenButton').getAttribute('aria-pressed')"),'false');
 });
 await check('a rejected fullscreen request shows a retryable error without losing the page',async()=>{
  await evaluate("(()=>{document.querySelector('.printerWebMonitor__viewer').requestFullscreen=()=>Promise.reject(new Error('Mock fullscreen denial'));})()");await evaluate("document.querySelector('.printerWebMonitor__fullscreenButton').click()");await wait("!!document.querySelector('.printerWebMonitor__fullscreenError')");assert.equal(await evaluate('document.fullscreenElement'),null);assert.equal(await evaluate("document.querySelector('.printerWebMonitor__fullscreenButton').disabled"),false);assert.equal(await evaluate("!!document.querySelector('.printerWebMonitor iframe')"),true);
  await evaluate("delete document.querySelector('.printerWebMonitor__viewer').requestFullscreen");await enterFullscreen();await evaluate("document.querySelector('.printerWebMonitor__fullscreenButton').click()");await wait('!document.fullscreenElement');assert.equal(await evaluate("!!document.querySelector('.printerWebMonitor__fullscreenError')"),false);
 });
 await check('fullscreen animates the existing screen while its firmware viewport stays at 800 by 480',async()=>{
  await settled();await assertNativeFit();const origin=await frame().executeJavaScript('performance.timeOrigin');
  const before=await evaluate("(()=>{const r=document.querySelector('.printerWebMonitor__screen').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()");
  await evaluate("(()=>{globalThis.firstMonitorFlight=null;const s=document.querySelector('.printerWebMonitor__screen'),native=s.animate.bind(s);s.animate=(...args)=>{const a=native(...args);if(!firstMonitorFlight){a.pause();a.currentTime=0;const r=s.getBoundingClientRect();globalThis.firstMonitorFlight={x:r.x,y:r.y,w:r.width,h:r.height};a.play();}return a;};})()");
  await enterFullscreen();
  await wait("document.querySelector('.printerWebMonitor__screen').getAnimations().some(a=>a.playState==='running')");
  assert.equal(await evaluate("document.querySelector('.printerWebMonitor__screen').getAnimations().some(a=>a.effect.getKeyframes().some(k=>k.transform&&k.transform!=='none'))"),true);
  const first=await evaluate("firstMonitorFlight");await evaluate("delete document.querySelector('.printerWebMonitor__screen').animate");
  for(const key of ['x','y','w','h'])assert.ok(Math.abs(first[key]-before[key])<2,JSON.stringify({before,first}));
  await settled();await assertNativeFit();await clickMockControl();await capture('fullscreen-native-fit');
  await evaluate("document.querySelector('.printerWebMonitor__fullscreenButton').click()");await wait('!document.fullscreenElement');await settled();await assertNativeFit();await clickMockControl();
  assert.equal(await frame().executeJavaScript('performance.timeOrigin'),origin);
 });
 await check('rapid Escape and later operating-system resizes settle without reloading or cropping the printer screen',async()=>{
  const origin=await frame().executeJavaScript('performance.timeOrigin');
  for(let attempt=0;attempt<3;attempt++){
   await enterFullscreen();await evaluate('document.exitFullscreen()');await wait('!document.fullscreenElement');await settled();await assertNativeFit();
  }
  await enterFullscreen();
  for(const [width,height] of [[1920,1080],[1080,760],[1440,1000]]) {window.setContentSize(width,height);await settled();await assertNativeFit();}
  await evaluate("document.querySelector('.printerWebMonitor__fullscreenButton').click()");await wait('!document.fullscreenElement');await settled();await assertNativeFit();
  assert.equal(await frame().executeJavaScript('performance.timeOrigin'),origin);assert.equal(await evaluate("!!document.querySelector('.printerWebMonitor__viewer[data-transitioning]')"),false);
 });
 await check('reduced motion fits immediately without a fullscreen transition animation',async()=>{
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await delay(40);
  await enterFullscreen();await settled();await assertNativeFit();
  assert.equal(await evaluate("document.querySelector('.printerWebMonitor__screen').getAnimations().length"),0);
  await evaluate("document.querySelector('.printerWebMonitor__fullscreenButton').click()");await wait('!document.fullscreenElement');await settled();await assertNativeFit();
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
 });
 await check('failed HTTP check shows an error and Reload reconnects',async()=>{
  await button('Templates');failing=true;await button('Web monitor');await wait("!!document.querySelector('.printerWebMonitor__message.printerConfig__fieldError')");
  const errorMessage = () => evaluate(`(() => {
    const message = document.querySelector('.printerWebMonitor__message.printerConfig__fieldError');
    return { text: message.textContent, whitespace: getComputedStyle(message).whiteSpace };
  })()`);
  assert.deepEqual(await errorMessage(), { text: 'Could not load the printer web interface.\nCheck the address and connection, then click Reload.', whitespace: 'pre-line' });
  await evaluate("setUiLanguage('ru',{force:true})");
  await wait("document.querySelector('.printerWebMonitor__message')?.textContent.startsWith('Не удалось')");
  assert.deepEqual(await errorMessage(), { text: 'Не удалось загрузить веб-интерфейс принтера.\nПроверьте адрес и подключение, затем нажмите «Обновить».', whitespace: 'pre-line' });
  await evaluate("setUiLanguage('en',{force:true})");
  await wait("document.querySelector('.printerWebMonitor__message')?.textContent.startsWith('Could not')");
  assert.equal(await evaluate("!!document.querySelector('.printerWebMonitor iframe')"),false);
  await wait("document.querySelector('.printerConfig__refresh').getAttribute('aria-busy')==='false'");
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.printerConfig__refresh .printerConfig__icon')).animationName"),'none');
  failing=false;const before=reads;await button('Reload');await loaded();
  assert.ok(reads>before);assert.equal(actions,expectedActions);
 });
 await check('invalid address draft keeps the live monitor and saved endpoint intact',async()=>{
  const url=await evaluate("document.querySelector('.printerWebMonitor iframe').src");await input('#printerAddressHost','not-an-ip');await saveAddress();
  assert.equal(await evaluate("document.querySelector('#printerAddressHost').getAttribute('aria-invalid')"),'true');
  assert.equal(await evaluate("document.querySelector('.printerWebMonitor iframe').src"),url);
  assert.equal(await evaluate("document.querySelector('.printerConfig__endpointAddress').textContent"),'127.0.0.1:3001');
  await button('Cancel');await evaluate("document.querySelector('#printerAddressPopover').getAnimations().forEach(a=>a.finish())");await loaded();
 });
 for(const width of [1440,960,480,360])for(const theme of ['light','dark'])await check('monitor layout '+width+' '+theme,async()=>{
  window.setContentSize(width,width===480?560:950);await evaluate(`setUiTheme('${theme}');setUiLanguage('${width===960?'en':'ru'}',{force:true})`);await delay(160);
  const bounds=await evaluate("(()=>{const c=document.querySelector('.printerConfig'),f=document.querySelector('.printerWebMonitor iframe').getBoundingClientRect(),r=c.getBoundingClientRect();return {left:r.left,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight,overflow:c.scrollWidth-c.clientWidth,frameWidth:f.width,frameHeight:f.height}})()");
  assert.ok(bounds.left>=0&&bounds.right<=bounds.width&&bounds.bottom<=bounds.height&&bounds.overflow===0&&bounds.frameWidth>200&&bounds.frameHeight>=150,JSON.stringify(bounds));const geometry=await evaluate("(()=>{const pencil=document.querySelector('.printerConfig__endpointEdit').getBoundingClientRect(),f=document.querySelector('.printerWebMonitor iframe').getBoundingClientRect(),e=document.querySelector('.printerConfig__webExternal').getBoundingClientRect(),b=document.querySelector('.printerWebMonitor__fullscreenButton').getBoundingClientRect(),r=document.querySelector('.printerConfig').getBoundingClientRect();const a=document.querySelector('.printerWebMonitor__actions').getBoundingClientRect();return {ratio:f.width/f.height,rightAligned:Math.abs(b.right-a.right)<1,pencilWidth:pencil.width,pencilHeight:pencil.height,font:getComputedStyle(document.querySelector('.printerConfig__endpointAddress')).fontSize,editWidth:document.querySelector('.printerConfig__endpointEdit > .printerConfig__icon').getBoundingClientRect().width,editHeight:document.querySelector('.printerConfig__endpointEdit > .printerConfig__icon').getBoundingClientRect().height,under:e.top>=f.bottom&&b.top>=f.bottom,inside:e.left>=r.left&&b.left>=r.left&&e.right<=r.right&&b.right<=r.right&&e.bottom<=r.bottom&&b.bottom<=r.bottom}})()");assert.ok(geometry.pencilWidth===40&&geometry.pencilHeight===40&&geometry.editWidth===13&&geometry.editHeight===13&&geometry.font==='16px'&&geometry.under&&geometry.inside&&geometry.rightAligned&&Math.abs(geometry.ratio-800/480)<.005,JSON.stringify(geometry));await capture(width+'-'+theme);
 });
 if(process.argv.includes('--live'))await check('physical printer web screen loads and refreshes without clicking any controls',async()=>{
  window.setContentSize(1440,1000);await evaluate("setUiLanguage('ru',{force:true})");await input('#printerAddressHost','192.168.1.31');await saveAddress();await loaded();await delay(3500);
  const physical=window.webContents.mainFrame.frames.find(f=>f.url==='http://192.168.1.31/');assert.ok(physical);
  const state=await physical.executeJavaScript("({title:document.title,text:document.body.innerText,jquery:typeof jQuery,resources:performance.getEntriesByType('resource').length,bridge:typeof glyphPrinter})");
  const fitted=await physical.executeJavaScript("(()=>{const r=document.querySelector('#CLARiTYBackground').getBoundingClientRect();return {width:r.width,height:r.height,viewport:[innerWidth,innerHeight]}})()");assert.ok(Math.abs(fitted.width-fitted.viewport[0])<=2&&Math.abs(fitted.height-fitted.viewport[1])<=2,JSON.stringify(fitted));assert.deepEqual(fitted.viewport,[800,480]);assert.equal(state.title,'CLARiTY');assert.match(state.text,/ЗАДАНИЕ|Главный экран|РЕЖИМ/);assert.equal(state.jquery,'function');assert.equal(state.bridge,'undefined');assert.ok(state.resources>0);await capture('live-printer');
  const origin=await physical.executeJavaScript('performance.timeOrigin');
  for(let attempt=0;attempt<3;attempt++){
   await enterFullscreen();await settled();
   const full=await physical.executeJavaScript("(()=>{const r=document.querySelector('#CLARiTYBackground').getBoundingClientRect();return {width:r.width,height:r.height,viewport:[innerWidth,innerHeight]}})()");assert.deepEqual(full,fitted);
   if(attempt===0)await capture('live-printer-fullscreen');
   await evaluate("document.querySelector('.printerWebMonitor__fullscreenButton').click()");await wait('!document.fullscreenElement');await settled();
   const normal=await physical.executeJavaScript("(()=>{const r=document.querySelector('#CLARiTYBackground').getBoundingClientRect();return {width:r.width,height:r.height,viewport:[innerWidth,innerHeight]}})()");assert.deepEqual(normal,fitted);
  }
  assert.equal(await physical.executeJavaScript('performance.timeOrigin'),origin);await capture('live-printer-after-fullscreen');
 });
 await check('closing the window stops the web page; reopening reconnects',async()=>{
  await enterFullscreen();
  await evaluate("document.querySelector('.printerConfig .modal__close').click()");await wait("!document.querySelector('.printerConfig')");await wait('!document.fullscreenElement');await delay(200);const before=reads;await delay(250);assert.equal(reads,before);
  await evaluate("document.querySelector('#btnPrinterConfig').click()");await loaded();
 });
 assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks,reads,mockActions:actions,physicalActions:0,live:process.argv.includes('--live')},null,2));console.log(JSON.stringify({passed:checks.length,output}));
}
function finish(code){service?.dispose();fonts.dispose();window?.destroy();server?.closeAllConnections();server?.close();app.exit(code);}
app.whenReady().then(run).then(()=>finish(0),e=>{console.error(e.stack);fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({error:e.stack,checks,errors},null,2));finish(1);});
