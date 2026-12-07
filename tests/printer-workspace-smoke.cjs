// Isolated renderer smoke test. The fake bridge never opens a printer socket.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const arg = (name, fallback) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const output = path.resolve(root, arg('output', 'tests/output/printer-workspace'));
const protectedMode = true;
const url = protectedMode ? 'glyph://app/index.html' : arg('url', 'http://127.0.0.1:5193');
const label = arg('label', protectedMode ? 'protected' : 'source');
if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const tempRoot = fs.realpathSync(os.tmpdir());
  const testProfile = fs.mkdtempSync(path.join(tempRoot, 'glyph-printer-smoke-'));
  env.GLYPH_PRINTER_SMOKE_PROFILE = testProfile;
  const child = require('node:child_process').spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, encoding: 'utf8', timeout: 90000 });
  process.stdout.write(child.stdout || '');
  process.stderr.write(child.stderr || '');
  const relative = path.relative(tempRoot, path.resolve(testProfile));
  if (relative && !relative.startsWith('..') && !path.isAbsolute(relative) && path.basename(testProfile).startsWith('glyph-printer-smoke-')) {
    fs.rmSync(testProfile, { recursive: true, force: true, maxRetries: 3 });
  }
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}
const { app, BrowserWindow, protocol, net, ipcMain } = require('electron');
const { pathToFileURL } = require('node:url');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const fonts = createFontRendererService();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
ipcMain.handle('glyph:list-fonts', () => createFontCatalogService().list());
ipcMain.handle('glyph:render-font', (_event, request) => fonts.render(request));
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const profile = process.env.GLYPH_PRINTER_SMOKE_PROFILE || fs.mkdtempSync(path.join(os.tmpdir(), 'glyph-printer-smoke-'));
app.setPath('userData', path.join(profile, 'profile'));
fs.mkdirSync(output, { recursive: true });
const fixture = `<Params><Col id="" flags="7"><Col id="Print" flags="7"><Num id="Speed" flags="7" min="0" max="500">125</Num><Str id="JobName" flags="7" min="0" max="100">Example</Str><Sta id="Mode" flags="7" min="0" max="1" stateType="PrinterType">1</Sta><Evt id="Start" flags="7"/><Flg id="Outputs" flags="7">3</Flg><Num id="ReadOnly" flags="263" min="0">12</Num></Col><Col id="Network" flags="7"><Str id="IPAddress" flags="7" max="100">192.168.1.31</Str></Col></Col></Params>`;
const preload = path.join(profile, 'preload.cjs');
fs.writeFileSync(preload, `const {contextBridge,ipcRenderer}=require('electron'); let xml=${JSON.stringify(fixture)}; const calls=[]; const failures={read:null,apply:null}; let partial=false,empty=false,latency=0;
contextBridge.exposeInMainWorld('glyphFonts',{list:()=>ipcRenderer.invoke('glyph:list-fonts'),render:request=>ipcRenderer.invoke('glyph:render-font',request)});
contextBridge.exposeInMainWorld('glyphPrinter',{listJobs:async()=>({jobs:[]}),
 async readConfiguration(request){calls.push({method:'read',request});if(latency)await new Promise(resolve=>setTimeout(resolve,latency));if(failures.read)throw new Error(failures.read);return {xml};},
 async applyChanges(request){calls.push({method:'apply',request});if(latency)await new Promise(resolve=>setTimeout(resolve,latency));if(failures.apply)throw new Error(failures.apply); const parsed=new DOMParser().parseFromString(xml,'application/xml'); for(const c of request.changes){let parent=Array.from(parsed.documentElement.children).find(x=>x.localName==='Col'&&x.getAttribute('id')==='')||parsed.documentElement;for(const part of c.path){parent=Array.from(parent.children).find(x=>x.getAttribute('id')===part);if(!parent)throw new Error('Bad fake parameter path');}parent.textContent=c.value;}xml=new XMLSerializer().serializeToString(parsed);return {xml:empty?undefined:xml,applied:partial?0:request.changes.length};}
});contextBridge.exposeInMainWorld('glyphPrinterTest',{calls(){return JSON.parse(JSON.stringify(calls));},setSnapshot(value){xml=value;},snapshot(){return xml;},setFailure(kind,value){failures[kind]=value;},setPartial(value){partial=value;},setEmpty(value){empty=value;},setLatency(value){latency=value;}});`);
let window;
const results = [];
const check = async (name, fn) => { await fn(); results.push(name); console.log('PASS ' + name); };
const evaluate = source => window.webContents.executeJavaScript(source, true);
const waitFor = async expression => {
  for (let i = 0; i < 150; i++) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${expression}`);
};
const input = (selector, value) => evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)});const prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:input.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
const button = text => text==='Read' ? evaluate('document.querySelector(".printerConfig__refresh").click()') : evaluate(`Array.from(document.querySelectorAll('.printerConfig button')).find(x=>x.textContent.trim()===${JSON.stringify(text)}||x.getAttribute('aria-label')===${JSON.stringify(text)})?.click()`);
const importBackup = async (xml, filename) => {
  await evaluate(`(()=>{const input=document.querySelector('.printerConfig input[accept*=\"application/xml\"]');const transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(xml)}],${JSON.stringify(filename)},{type:'application/xml'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await waitFor(`document.querySelector('.printerConfig__snapshot')?.textContent.includes(${JSON.stringify(filename)})`);
};
const callCount = async method => (await evaluate('window.glyphPrinterTest.calls()')).filter(call => call.method === method).length;
const applyButton = `Array.from(document.querySelectorAll('.printerConfig button')).find(x=>x.textContent.includes('Apply changes to printer'))`;

const selectParam = async query => {
  await input('.printerConfig__search', query);
  await waitFor("document.querySelectorAll('.printerConfig__row').length>=1"); await evaluate("document.querySelector('.printerConfig__row').click()");
};
const selectSource = async kind => {
  const index = kind === 'printer' ? 0 : 1;
  await evaluate("document.querySelectorAll('.printerConfig__snapshot button')[" + index + "].click()");
  await waitFor("document.querySelectorAll('.printerConfig__snapshot button')[" + index + "].getAttribute('aria-pressed')==='true'");
};
const pendingCount = async expected => assert.equal(await evaluate("Number(document.querySelector('.printerConfig__footerState strong').dataset.pendingCount)"), expected);
const footerGeometry = () => evaluate(`(()=>{const card=document.querySelector('.printerConfig');void card.offsetHeight;card.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).forEach(a=>a.finish());const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height,left:r.left,right:r.right}};const count=document.querySelector('[data-pending-count]');return {card:rect('.printerConfig'),workspace:rect('.printerConfig__workspace'),parameters:rect('.printerConfig__parameters'),editor:rect('.printerConfig__editor'),dock:rect('.printerConfig__footerDock'),footer:rect('.printerConfig__footer'),count:{text:count.textContent,value:count.dataset.pendingCount,button:!!count.closest('button,[role=button]'),tabIndex:count.tabIndex},status:Array.from(document.querySelectorAll('.printerConfig__footerState .printerConfig__status,.printerConfig__footerState > .printerConfig__muted')).map(e=>e.textContent)};})()`);
const assertFooterStable = (before,after,context) => {
  for(const selector of ['card','workspace','parameters','editor','dock','footer'])for(const edge of ['top','bottom','height','left','right'])assert.ok(Math.abs(before[selector][edge]-after[selector][edge])<=.5,context+' '+selector+'.'+edge+' '+JSON.stringify({before,after}));
  assert.equal(after.count.button,false,context+' pending count is plain text');assert.equal(after.count.tabIndex,-1,context+' pending count is not focusable');
};
const downloadBackup = async name => {
  const filename = path.join(profile, name);
  const downloaded = new Promise((resolve, reject) => window.webContents.session.once('will-download', (_event, item) => {
    item.setSavePath(filename);
    item.once('done', (_done, state) => state === 'completed' ? resolve() : reject(new Error(state)));
  }));
  await evaluate('document.querySelector(".printerConfig__fileMenu summary").click()');await waitFor('document.querySelector("#printerConfigFileMenu").matches(":popover-open")');
  await button('Save XML backup'); await downloaded;
  assert.equal(await evaluate('document.querySelector(".printerConfig__fileMenu").open'), false);
  return fs.readFileSync(filename, 'utf8');
};

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function key(keyCode, modifiers = []) {
  keyCode=keyCode.replace(/^Arrow/,'');
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  if(keyCode==='Enter'||keyCode==='Space')window.webContents.sendInputEvent({type:'char',keyCode:keyCode==='Enter'?'\r':' ',modifiers});
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await delay(50);
}
async function menu(text) {
  if(text==='Printers'||text==='Принтеры') {
    await openPicker();
    await evaluate(`Array.from(document.querySelector('[popover]:popover-open').querySelectorAll('button')).find(button=>/^(Manage printers|Управление принтерами)/.test(button.textContent.trim())).click()`);
    await waitFor('!!document.querySelector(".printerTools__profiles")');return;
  }
  await evaluate('document.querySelector(".printerConfig__fileMenu summary").click()');await waitFor('document.querySelector("#printerConfigFileMenu").matches(":popover-open")');await button(text);
}
async function openPicker() {
  await evaluate(`(()=>{const button=document.querySelector('.printerConfig__printerPicker');if(button.getAttribute('aria-expanded')!=='true'){button.focus();button.click();}})()`);
  await waitFor(`document.querySelector('.printerConfig__printerPicker').getAttribute('aria-expanded')==='true'&&!!document.getElementById(document.querySelector('.printerConfig__printerPicker').getAttribute('aria-controls'))`);
  await delay(180);
}
async function pickerOpen() { return evaluate(`document.querySelector('.printerConfig__printerPicker').getAttribute('aria-expanded')==='true'`); }
async function closeTools() { await evaluate('document.querySelector(".printerTools .modal__close").click()'); await waitFor('!document.querySelector(".printerTools")'); }
async function selectProfile(name) { await openPicker();await evaluate(`(()=>{const list=document.getElementById(document.querySelector('.printerConfig__printerPicker').getAttribute('aria-controls'));Array.from(list.querySelectorAll('[role="option"]')).find(option=>option.querySelector('strong')?.textContent===${JSON.stringify(name)}).click();})()`);await waitFor(`document.querySelector('.printerConfig__printerPicker').getAttribute('aria-expanded')==='false'`);assert.equal(await evaluate('!!document.querySelector(".printerTools")'),false); }
async function openAddProfile() {
  await evaluate('document.querySelector(".printerTools__add").click()');
  await waitFor('document.querySelector("#printerProfileEditor").classList.contains("is-open")&&!document.querySelector("#printerProfileEditor").inert');
  await delay(260);
}
async function addProfile(name,host,port) { await openAddProfile();await input('.printerTools__form label:nth-child(1) input',name);await input('.printerTools__form label:nth-child(2) input',host);await input('.printerTools__form label:nth-child(3) input',String(port));await evaluate('document.querySelector(".printerTools__form").requestSubmit()');await waitFor(`Array.from(document.querySelectorAll('.printerTools__choose strong')).some(b=>b.textContent===${JSON.stringify(name)})`);await waitFor('!document.querySelector("#printerProfileEditor").classList.contains("is-open")');await delay(260); }
async function profileAction(name, action) {
  await evaluate(`Array.from(document.querySelectorAll('.printerTools__choose')).find(button=>button.querySelector('strong').textContent===${JSON.stringify(name)}).closest('.printerTools__profile').querySelector('button[aria-label^="'+${JSON.stringify(action)}+':"]').click()`);
}
async function profileGeometry() {
  return evaluate(`(()=>{
    const sheet=document.querySelector('.printerTools'),list=sheet.querySelector('.printerTools__list'),root=getComputedStyle(sheet),form=sheet.querySelector('form'),rect=e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height}},range=e=>{const r=document.createRange();r.selectNodeContents(e);return Array.from(r.getClientRects()).map(value=>({top:value.top,bottom:value.bottom,left:value.left,right:value.right}));};
    return {surfaceColor:root.color,list:rect(list),listOverflow:list.scrollWidth-list.clientWidth,form:rect(form),rows:Array.from(sheet.querySelectorAll('.printerTools__profile')).map(row=>{
      const choose=row.querySelector('.printerTools__choose'),name=choose.querySelector('strong'),address=choose.querySelector('small'),ns=getComputedStyle(name),as=getComputedStyle(address),cs=getComputedStyle(choose),rs=getComputedStyle(row),buttons=Array.from(row.querySelectorAll('button:not(.printerTools__choose)'));
      return {name:name.textContent,address:address.textContent,current:choose.getAttribute('aria-current'),row:rect(row),choose:rect(choose),nameBox:rect(name),addressBox:rect(address),nameText:range(name),addressText:range(address),nameColor:ns.color,nameSize:ns.fontSize,nameWeight:ns.fontWeight,addressSize:as.fontSize,chooseColor:cs.color,rowColor:rs.color,background:rs.backgroundColor,chooseOverflow:choose.scrollWidth-choose.clientWidth,buttons:buttons.map(button=>({...rect(button),background:getComputedStyle(button).backgroundColor})),radius:rs.borderTopLeftRadius};
    })};
  })()`);
}
function assertProfileGeometry(geometry, context) {
  assert.equal(geometry.listOverflow,0,context+' list remains inside dialog');
  assert.ok(geometry.rows.length>=2,context+' saved rows exist');
  const inside=(child,parent)=>child.left>=parent.left-.5&&child.right<=parent.right+.5&&child.top>=parent.top-.5&&child.bottom<=parent.bottom+.5;
  for(const [index,row] of geometry.rows.entries()){
    const label=context+' '+row.name;
    assert.ok(row.row.height>=64,label+' has room for two text lines');
    assert.ok(inside(row.choose,row.row)&&inside(row.nameBox,row.choose)&&inside(row.addressBox,row.choose),label+' metadata is contained');
    assert.ok(row.nameBox.bottom<=row.addressBox.top-.5,label+' name and address do not overlap');
    assert.ok(row.nameText.every(text=>inside(text,row.nameBox))&&row.addressText.every(text=>inside(text,row.addressBox)),label+' complete text fits without clipping');
    assert.equal(row.chooseOverflow,0,label+' long text does not create horizontal scrolling');
    assert.equal(row.nameSize,'16px',label+' uses normal name size');
    assert.equal(row.nameWeight,'500',label+' uses common medium weight');
    assert.equal(row.addressSize,'14px',label+' address remains readable');
    assert.equal(row.nameColor,geometry.surfaceColor,label+' name uses neutral surface text');
    for(const action of row.buttons){
      assert.ok(inside(action,row.row)&&action.left>=row.choose.right-.5,label+' actions stay beside metadata');
      assert.ok(Math.abs((action.top+action.bottom-row.row.top-row.row.bottom)/2)<=1,label+' actions are vertically centered');
      assert.equal(action.background,'rgba(0, 0, 0, 0)',label+' icon actions do not add separate filled tiles');
    }
    if(index)assert.ok(row.row.top-geometry.rows[index-1].row.bottom>=6,context+' rows have separate spacing');
  }
  const marked=geometry.rows.filter(row=>row.current==='true');
  assert.deepEqual(marked.map(row=>row.address),['127.0.0.3:3003'],context+' current state matches both host and port');
}
async function run() {
  protocol.handle('glyph',request=>{const relative=decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '')||'index.html',target=path.resolve(root,'dist',relative);if(!target.startsWith(path.join(root,'dist')+path.sep))throw new Error('Invalid asset path');return net.fetch(pathToFileURL(target).toString());});
  window=new BrowserWindow({show:false,width:1200,height:1000,webPreferences:{offscreen:true,preload,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  const errors=[];window.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
  await window.loadURL(url);window.webContents.debugger.attach('1.3');await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__');
  await evaluate('setUiLanguage("en",{force:true});document.querySelector("#btnPrinterConfig").click()');await waitFor('!!document.querySelector(".printerConfig")');
  await check('profiles save names and switching does not read or write a device',async()=>{
    await button('Read');await waitFor('!!document.querySelector("#printerParamValue")');await input('#printerParamValue','220');await pendingCount(1);
    const beforePickerCalls=await evaluate('JSON.stringify(window.glyphPrinterTest.calls())');
    await openPicker();
    assert.equal(await evaluate('document.querySelector(".printerConfig__printerPicker").getAttribute("aria-expanded")'),'true');
    assert.equal(await evaluate('document.querySelector(".printerConfig__printerPicker").getAttribute("aria-haspopup")'),'listbox');
    assert.equal(await evaluate('!!document.querySelector(".printerTools")'),false);
    assert.equal(await evaluate('document.querySelector("#printerAddressPopover").matches(":popover-open")'),false);
    await key('Escape');await waitFor(`document.querySelector('.printerConfig__printerPicker').getAttribute('aria-expanded')==='false'`);
    assert.equal(await evaluate('document.activeElement.classList.contains("printerConfig__printerPicker")'),true);
    await evaluate('document.querySelector(".printerConfig__endpointEdit").focus();document.querySelector(".printerConfig__endpointEdit").click()');
    await waitFor('document.querySelector("#printerAddressPopover").matches(":popover-open")');
    assert.equal(await evaluate('!!document.querySelector(".printerTools")'),false);
    assert.equal(await evaluate('document.querySelector(".printerConfig__printerPicker").getAttribute("aria-expanded")'),'false');
    await key('Escape');await waitFor('document.querySelector("#printerAddressPopover").getAttribute("aria-hidden")==="true"');
    await evaluate('document.querySelector("#printerAddressPopover").getAnimations().forEach(a=>a.finish())');
    assert.equal(await evaluate('document.activeElement.classList.contains("printerConfig__endpointEdit")'),true);
    assert.equal(await evaluate('JSON.stringify(window.glyphPrinterTest.calls())'),beforePickerCalls);
    assert.equal(await evaluate('document.querySelector("#printerParamValue").value'),'220');
    assert.equal(await evaluate('Array.from(document.querySelectorAll(".printerConfig__fileMenu button")).some(e=>/^(Printers|Принтеры)$/.test(e.textContent.trim()))'),false);
    await menu('Printers');await addProfile('Line 1','192.168.1.31',3001);await addProfile('Line 2','127.0.0.2',3002);
    await evaluate("setUiLanguage('ru',{force:true})");await delay(180);fs.writeFileSync(path.join(output,'profiles-normal-1200-light-ru.png'),(await window.webContents.capturePage()).toPNG());await evaluate("setUiLanguage('en',{force:true})");await delay(180);
    await evaluate('document.querySelector(".printerTools__add").focus()');await key('Tab');assert.equal(await evaluate('document.activeElement.classList.contains("modal__close")'),true);await key('Tab',['shift']);assert.equal(await evaluate('document.activeElement.classList.contains("printerTools__add")'),true);await closeTools();
    await evaluate("setUiLanguage('ru',{force:true})");await delay(180);await openPicker();
    await delay(500);await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    const previewStyle=await evaluate(`(()=>{const p=document.querySelector('#printerPickerPopover'),s=getComputedStyle(p);return {opacity:s.opacity,background:s.backgroundColor,animations:p.getAnimations().map(a=>a.playState),inert:p.inert,open:p.matches(':popover-open')};})()`);console.log('DROPDOWN PREVIEW STYLE',JSON.stringify(previewStyle));
    const previewRect=await evaluate(`(()=>{const trigger=document.querySelector('.printerConfig__endpointSummary').getBoundingClientRect(),popup=document.querySelector('#printerPickerPopover').getBoundingClientRect(),x=Math.max(0,Math.floor(Math.min(trigger.left,popup.left)-12)),y=Math.max(0,Math.floor(trigger.top-12));return{x,y,width:Math.min(innerWidth-x,Math.ceil(Math.max(trigger.right,popup.right)-x+12)),height:Math.min(innerHeight-y,Math.ceil(popup.bottom-y+12))}})()`);
    fs.writeFileSync(path.join(output,'printer-dropdown-preview.png'),(await window.webContents.capturePage(previewRect)).toPNG());
    await key('Escape');await evaluate("setUiLanguage('en',{force:true})");await delay(180);
    const reads=await callCount('read');
    await openPicker();assert.equal(await evaluate(`document.querySelector('[role="option"][aria-selected="true"] strong').textContent`),'Line 1');
    await key('Home');assert.equal(await evaluate(`document.activeElement.querySelector('strong')?.textContent`),'Line 1');
    await key('End');assert.equal(await evaluate(`document.activeElement.querySelector('strong')?.textContent`),'Line 2');
    await key('ArrowUp');assert.equal(await evaluate(`document.activeElement.querySelector('strong')?.textContent`),'Line 1');
    await key('Enter');await waitFor(`document.querySelector('.printerConfig__printerPicker').getAttribute('aria-expanded')==='false'`);
    assert.equal(await evaluate('document.activeElement.classList.contains("printerConfig__printerPicker")'),true);
    await key('ArrowDown');await waitFor(`document.querySelector('.printerConfig__printerPicker').getAttribute('aria-expanded')==='true'`);await key('Space');await waitFor(`document.querySelector('.printerConfig__printerPicker').getAttribute('aria-expanded')==='false'`);
    await key('ArrowDown');await waitFor(`document.querySelector('.printerConfig__printerPicker').getAttribute('aria-expanded')==='true'`);await key('Tab');assert.equal(await pickerOpen(),false);assert.equal(await evaluate('document.activeElement.classList.contains("printerConfig__endpointEdit")'),true);
    await openPicker();await evaluate('document.querySelector(".printerConfig__printerPicker").click()');await waitFor(`document.querySelector('.printerConfig__printerPicker').getAttribute('aria-expanded')==='false'`);
    await openPicker();
    const point=await evaluate(`(()=>{const r=document.querySelector('.printerConfig__search').getBoundingClientRect(),p=document.querySelector('#printerPickerPopover').getBoundingClientRect(),y=Math.round(r.top+r.height/2),x=[r.left+45,(r.left+r.right)/2,r.right-8].find(x=>!(x>=p.left&&x<=p.right&&y>=p.top&&y<=p.bottom));if(x===undefined)throw new Error('No exposed search input point beside picker popup');return{x:Math.round(x),y}})()`);
    window.webContents.sendInputEvent({type:'mouseMove',...point});window.webContents.sendInputEvent({type:'mouseDown',...point,button:'left',clickCount:1});window.webContents.sendInputEvent({type:'mouseUp',...point,button:'left',clickCount:1});await delay(180);
    assert.equal(await pickerOpen(),false);assert.equal(await evaluate('document.activeElement.classList.contains("printerConfig__search")'),true);
    assert.equal(await evaluate('JSON.stringify(window.glyphPrinterTest.calls())'),beforePickerCalls);
    await selectProfile('Line 2');assert.equal(await callCount('read'),reads);assert.equal(await callCount('apply'),0);
    assert.equal(await evaluate('document.querySelectorAll(".printerConfig__row").length'),0);
    assert.ok((await evaluate('document.querySelector(".printerConfig__endpointSummary").textContent')).includes('Line 2'));
  });
  await check('each endpoint retains its own edits and returning requires a fresh read before Apply',async()=>{
    await button('Read');await waitFor('!!document.querySelector("#printerParamValue")');await input('#printerParamValue','330');await pendingCount(1);
    await selectProfile('Line 1');await waitFor('!!document.querySelector("#printerParamValue")');assert.equal(await evaluate('document.querySelector("#printerParamValue").value'),'220');await pendingCount(1);
    assert.equal(await evaluate(applyButton+'.disabled'),true);
    await selectProfile('Line 2');assert.equal(await evaluate('document.querySelector("#printerParamValue").value'),'330');assert.equal(await callCount('apply'),0);
  });
  await check('editing, cancelling and deleting a saved printer stay local and preserve the active connection',async()=>{
    const calls=await evaluate('JSON.stringify(window.glyphPrinterTest.calls())');
    await menu('Printers');await addProfile('Temporary printer','127.0.0.9',3009);
    await profileAction('Temporary printer','Edit');await waitFor('document.querySelector(".printerTools__form input").value==="Temporary printer"');
    await input('.printerTools__form label:nth-child(1) input','Unsaved printer');await input('.printerTools__form label:nth-child(2) input','127.0.0.10');await evaluate('document.querySelector(".printerTools .modal__actions button[type=button]").click()');
    await waitFor('!document.querySelector("#printerProfileEditor").classList.contains("is-open")');await delay(260);
    assert.equal(await evaluate('document.querySelector("#printerProfileEditor").inert'),true);
    assert.equal(await evaluate('Array.from(document.querySelectorAll(".printerTools__choose strong")).some(e=>e.textContent==="Unsaved printer")'),false);
    await profileAction('Temporary printer','Edit');await waitFor('document.querySelector(".printerTools__form input").value==="Temporary printer"');await input('.printerTools__form label:nth-child(1) input','Edited printer');await input('.printerTools__form label:nth-child(2) input','127.0.0.10');await input('.printerTools__form label:nth-child(3) input','3010');
    await evaluate('document.querySelector(".printerTools__form").requestSubmit()');await waitFor('Array.from(document.querySelectorAll(".printerTools__choose strong")).some(e=>e.textContent==="Edited printer")');
    assert.equal(await evaluate('document.querySelector("#printerProfileEditor").classList.contains("is-open")'),false);
    assert.equal(await evaluate('Array.from(document.querySelectorAll(".printerTools__choose")).find(e=>e.querySelector("strong").textContent==="Edited printer").querySelector("small").textContent'),'127.0.0.10:3010');
    await profileAction('Edited printer','Edit');await waitFor('document.querySelector("#printerProfileEditor").classList.contains("is-open")');
    await profileAction('Edited printer','Delete');await waitFor('!Array.from(document.querySelectorAll(".printerTools__choose strong")).some(e=>e.textContent==="Edited printer")');
    assert.equal(await evaluate('document.querySelector("#printerProfileEditor").classList.contains("is-open")'),false);
    assert.equal(await evaluate('document.activeElement.classList.contains("printerTools__primary")'),true);await closeTools();
    assert.equal(await evaluate('JSON.stringify(window.glyphPrinterTest.calls())'),calls);
    assert.ok((await evaluate('document.querySelector(".printerConfig__endpointSummary").textContent')).includes('Line 2'));
  });
  await check('printer fields stay closed until editing and animate both directions without changing a device',async()=>{
    const calls=await evaluate('JSON.stringify(window.glyphPrinterTest.calls())');
    const cases=[];
    const snapshot=()=>evaluate(`(()=>{
      const editor=document.querySelector('#printerProfileEditor'),s=getComputedStyle(editor),r=editor.getBoundingClientRect(),sheet=editor.closest('.printerTools'),p=sheet.getBoundingClientRect(),form=editor.querySelector('form');
      return {open:editor.classList.contains('is-open'),height:r.height,opacity:parseFloat(s.opacity),inert:editor.inert,hidden:editor.getAttribute('aria-hidden'),name:form.querySelector('input').value,focusedName:document.activeElement===form.querySelector('input'),sheet:{left:p.left,right:p.right,bottom:p.bottom,width:innerWidth,height:innerHeight,overflow:sheet.scrollWidth-sheet.clientWidth},animations:editor.getAnimations({subtree:true}).filter(a=>a.playState==='running').length};
    })()`);
    // Use the native CSS transition timeline instead of wall-clock timing in a
    // hidden Electron window, whose first paint can be deferred by Chromium.
    const midpoint=()=>evaluate(`(async()=>{
      const editor=document.querySelector('#printerProfileEditor');void editor.getBoundingClientRect();
      const animations=editor.getAnimations().filter(a=>['grid-template-rows','opacity'].includes(a.transitionProperty));
      const properties=animations.map(a=>a.transitionProperty),running=animations.every(a=>a.playState==='running');
      await Promise.all(animations.map(a=>a.ready));
      for(const animation of animations){animation.pause();animation.currentTime=Number(animation.effect.getTiming().duration)/2;}
      return {properties,running};
    })()`);
    const resume=()=>evaluate(`document.querySelector('#printerProfileEditor').getAnimations().forEach(animation=>animation.play());void 0;`);
    for(const width of [1200,360])for(const theme of ['light','dark'])for(const language of ['ru','en']){
      window.setContentSize(width,width===360?720:1000);await evaluate(`setUiTheme(${JSON.stringify(theme)});setUiLanguage(${JSON.stringify(language)},{force:true})`);await delay(180);
      await menu(language==='ru'?'Принтеры':'Printers');await delay(260);
      const label=`${width}/${theme}/${language}`,closed=await snapshot();
      assert.ok(!closed.open&&closed.height<=1&&closed.opacity===0&&closed.inert&&closed.hidden==='true',label+' fields are absent initially: '+JSON.stringify(closed));
      await evaluate('document.querySelector("#printerProfileEditor input").focus()');
      assert.equal(await evaluate('document.activeElement.closest("#printerProfileEditor")===null'),true,label+' collapsed fields cannot receive focus');
      if(language==='ru')fs.writeFileSync(path.join(output,`profiles-editor-${width}-${theme}-closed.png`),(await window.webContents.capturePage()).toPNG());
      await profileAction('Line 2',language==='ru'?'Изменить':'Edit');const openingTimeline=await midpoint();const opening=await snapshot();await resume();await delay(260);const opened=await snapshot();
      assert.deepEqual(openingTimeline.properties.sort(),['grid-template-rows','opacity'],label+' both opening transitions exist');assert.ok(openingTimeline.running,label+' opening transitions are playing');
      assert.ok(opened.open&&!opened.inert&&opened.name==='Line 2'&&opened.focusedName,label+' edit opens selected values and focuses the name: '+JSON.stringify(opened));
      assert.ok(opening.height>closed.height+1&&opening.height<opened.height-1&&opening.opacity>0&&opening.opacity<1,label+' opening height and opacity interpolate: '+JSON.stringify({closed,opening,opened}));
      assert.ok(opened.sheet.left>=0&&opened.sheet.right<=opened.sheet.width&&opened.sheet.bottom<=opened.sheet.height&&opened.sheet.overflow===0,label+' opened editor stays inside the window');
      if(language==='ru')fs.writeFileSync(path.join(output,`profiles-editor-${width}-${theme}-open.png`),(await window.webContents.capturePage()).toPNG());
      await evaluate('document.querySelector(".printerTools .modal__actions button[type=button]").click()');const closingTimeline=await midpoint();const closing=await snapshot();await resume();await delay(260);const closedAgain=await snapshot();
      assert.deepEqual(closingTimeline.properties.sort(),['grid-template-rows','opacity'],label+' both closing transitions exist');assert.ok(closingTimeline.running,label+' closing transitions are playing');
      assert.ok(closing.height>closedAgain.height+1&&closing.height<opened.height-1&&closing.opacity>0&&closing.opacity<1,label+' closing height and opacity interpolate: '+JSON.stringify({opened,closing,closedAgain}));
      assert.ok(!closedAgain.open&&closedAgain.height<=1&&closedAgain.inert,label+' Cancel hides the form');
      await profileAction('Line 2',language==='ru'?'Изменить':'Edit');await snapshot();await delay(45);await profileAction('Line 2',language==='ru'?'Изменить':'Edit');await snapshot();await delay(35);await profileAction('Line 2',language==='ru'?'Изменить':'Edit');
      await evaluate(`(async()=>{const editor=document.querySelector('#printerProfileEditor');void editor.getBoundingClientRect();const animations=editor.getAnimations({subtree:true});await Promise.all(animations.map(a=>a.ready));for(const animation of animations)animation.finish();})()`);
      const reversed=await snapshot();assert.ok(reversed.open&&reversed.opacity===1&&reversed.animations===0,label+' rapid repeated edits settle open: '+JSON.stringify(reversed));
      await key('Escape');await delay(260);assert.equal((await snapshot()).open,false,label+' Escape cancels editing before closing management');assert.equal(await evaluate('!!document.querySelector(".printerTools__profiles")'),true);
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      await profileAction('Line 2',language==='ru'?'Изменить':'Edit');await delay(30);const reducedOpen=await snapshot();
      assert.ok(reducedOpen.open&&reducedOpen.opacity===1&&reducedOpen.animations===0,label+' reduced motion opens immediately');
      await key('Escape');await delay(30);const reducedClosed=await snapshot();assert.ok(!reducedClosed.open&&reducedClosed.height<=1&&reducedClosed.animations===0,label+' reduced motion closes immediately');
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});
      cases.push({width,theme,language,closed,openingTimeline,opening,opened,closingTimeline,closing,closedAgain,reversed,reducedOpen,reducedClosed});await closeTools();
    }
    assert.equal(await evaluate('JSON.stringify(window.glyphPrinterTest.calls())'),calls);
    fs.writeFileSync(path.join(output,'profile-editor-report.json'),JSON.stringify(cases,null,2));
    window.setContentSize(1200,1000);await evaluate("setUiLanguage('en',{force:true});setUiTheme('light')");await delay(180);
  });
  await check('archive settings only open a local copy; incompatible endpoints are ignored',async()=>{
    await menu('Printers');await addProfile('Line 3','127.0.0.3',3003);await closeTools();await selectProfile('Line 3');
    const backup=fixture.replace('>125</Num>','>200</Num>').replace('>Example</Str>','>Changed</Str>').replace('>12</Num>','>99</Num>');
    await evaluate(`window.dispatchEvent(new CustomEvent('glyph:printer-restore-settings',{detail:{xml:${JSON.stringify(backup)},name:'configuration.xml',endpoint:{host:'127.0.0.4',port:3003}}}))`);await delay(60);assert.equal(await evaluate('!!document.querySelector("#printerParamValue")'),false);
    await evaluate(`window.dispatchEvent(new CustomEvent('glyph:printer-restore-settings',{detail:{xml:${JSON.stringify(backup)},name:'configuration.xml',endpoint:{host:'127.0.0.3',port:3003}}}))`);await waitFor('document.querySelector(".printerConfig__snapshot").textContent.includes("configuration.xml")');
    assert.equal(await callCount('apply'),0);
  });
  await check('selected compatible parameters are staged against current rights, then written only by Apply',async()=>{
    await button('Restore parameters');await waitFor('!!document.querySelector(".printerConfig__restoreList")');
    assert.equal(await evaluate('document.activeElement.classList.contains("modal__close")'),true);
    assert.equal(await evaluate('document.querySelectorAll(".printerConfig__restoreOption input:disabled").length'),1);
    await delay(300);fs.writeFileSync(path.join(output,'restore-light.png'),(await window.webContents.capturePage()).toPNG());
    await evaluate('document.querySelectorAll(".printerConfig__restoreOption input:not(:disabled)").forEach(e=>e.click())');await button('Prepare · 2');await waitFor('!document.querySelector(".printerTools")');await pendingCount(2);assert.equal(await callCount('apply'),0);
    await button('Apply changes to printer');await waitFor('!document.querySelector(".printerConfig .modal__close").disabled');assert.equal(await callCount('apply'),1);await pendingCount(0);
    const calls=await evaluate('window.glyphPrinterTest.calls()'),request=calls.find(call=>call.method==='apply').request;assert.equal(request.changes.length,2);assert.ok(request.changes.every(change=>change.path.at(-1)!=='ReadOnly'));
  });
  await check('XML settings footer stays fixed through local edits and review without reading or writing',async()=>{
    await button('Read');await waitFor('!document.querySelector(".printerConfig .modal__close").disabled');await selectSource('backup');
    if(await evaluate('document.querySelector(".printerConfig__changesFilter").getAttribute("aria-pressed")==="true"'))await evaluate('document.querySelector(".printerConfig__changesFilter").click()');
    const calls=await evaluate('JSON.stringify(window.glyphPrinterTest.calls())'),cases=[];
    for(const width of [1200,360])for(const theme of ['light','dark'])for(const language of ['ru','en']){
      const context=width+'/'+theme+'/'+language;
      window.setContentSize(width,1000);await evaluate(`setUiTheme(${JSON.stringify(theme)});setUiLanguage(${JSON.stringify(language)},{force:true})`);await selectParam('Speed');await input('.printerConfig__search','');await delay(80);
      const original=await evaluate('document.querySelector("#printerParamValue").value'),clean=await footerGeometry();await pendingCount(0);assert.equal(clean.count.button,false);
      await input('#printerParamValue',String(Number(original)+1));await pendingCount(1);const dirty=await footerGeometry();assertFooterStable(clean,dirty,context+' first XML edit');
      await menu(language==='ru'?'Просмотр изменений':'Review changes');await waitFor('!!document.querySelector("#printerChangeReview")');const review=await footerGeometry();assertFooterStable(clean,review,context+' XML review');assert.equal(await evaluate('getComputedStyle(document.querySelector("#printerChangeReview")).position'),'absolute');await key('Escape');assert.equal(await evaluate('!!document.querySelector(".printerConfig")&&!document.querySelector("#printerChangeReview")'),true);
      await selectParam('JobName');const jobName=await evaluate('document.querySelector("#printerParamValue").value');await input('#printerParamValue',jobName+' local');await selectParam('Speed');await input('.printerConfig__search','');await pendingCount(2);const two=await footerGeometry();assertFooterStable(clean,two,context+' second XML edit');
      await input('.printerConfig__search','ReadOnly');assert.equal(await evaluate('document.querySelector("#printerParamValue").value'),String(Number(original)+1));assert.equal(await evaluate('Array.from(document.querySelectorAll(".printerConfig__editor > p")).some(e=>/hidden by the current view|скрыт текущим|local edits are preserved|локальные правки сохранены/i.test(e.textContent))'),false);await input('.printerConfig__search','');
      await evaluate('document.querySelector(".printerConfig__revert").click()');await pendingCount(1);const reset=await footerGeometry();assertFooterStable(clean,reset,context+' XML icon reset');
      await button(language==='ru'?'Отменить изменения':'Discard edits');await pendingCount(0);const discarded=await footerGeometry();assertFooterStable(clean,discarded,context+' XML discard');
      cases.push({width,theme,language,clean,dirty,review,two,reset,discarded});
      if(theme==='dark'&&language==='ru'){await input('#printerParamValue',String(Number(original)+1));await delay(260);fs.writeFileSync(path.join(output,'footer-xml-'+width+'.png'),(await window.webContents.capturePage()).toPNG());await button('Отменить изменения');}
    }
    assert.equal(await evaluate('JSON.stringify(window.glyphPrinterTest.calls())'),calls,'local XML edits and review never contact the printer');fs.writeFileSync(path.join(output,'footer-xml-report.json'),JSON.stringify(cases,null,2));window.setContentSize(1200,1000);await evaluate('setUiTheme("light");setUiLanguage("en",{force:true})');await input('.printerConfig__search','');await selectSource('printer');
  });
  await check('activity displays file results and keeps technical errors folded',async()=>{
    await evaluate("window.dispatchEvent(new CustomEvent('glyph:printer-operation',{detail:{action:'upload',status:'error',name:'Failed.ciff',endpoint:{host:'127.0.0.3',port:3003},detail:'Error invoking remote method upload: response timed out'}}))");await menu('Activity');
    assert.ok((await evaluate('document.querySelector(".printerTools").textContent')).includes('Failed.ciff'));
    assert.ok((await evaluate('document.querySelector(".printerTools").textContent')).includes('The printer did not respond'));
    assert.equal(await evaluate('document.querySelector(".printerTools__entry details").open'),false);
    await delay(300);fs.writeFileSync(path.join(output,'activity-light.png'),(await window.webContents.capturePage()).toPNG());await closeTools();
  });
  await check('profiles and activity reuse current dialog controls in both languages, themes and window sizes',async()=>{
    const longName='Контроль_'.repeat(10).slice(0,80),headerName='Активный_'.repeat(10).slice(0,80),otherPort='Other port';
    await menu('Printers');await addProfile(longName,'255.255.255.255',65535);await addProfile(otherPort,'127.0.0.3',3004);await profileAction('Line 3','Edit');await input('.printerTools__form label:nth-child(1) input',headerName);await evaluate('document.querySelector(".printerTools__form").requestSubmit()');await waitFor('!document.querySelector("#printerProfileEditor").classList.contains("is-open")');await closeTools();
    const geometryCases=[],pickerCases=[];
    for(const width of [1200,360]) for(const theme of ['light','dark']) for(const language of ['ru','en']) {
      window.setContentSize(width,width===360?720:1000);await evaluate(`setUiTheme(${JSON.stringify(theme)});setUiLanguage(${JSON.stringify(language)},{force:true})`);await delay(180);
      await evaluate('document.querySelector(".printerConfig").focus()');window.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await delay(180);
      const pickerGeometry=await evaluate(`(()=>{const group=document.querySelector('.printerConfig__endpointSummary'),picker=group.querySelector('.printerConfig__printerPicker'),edit=group.querySelector('.printerConfig__endpointEdit'),close=document.querySelector('.printerConfig__header > .modal__close'),rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}},s=getComputedStyle(picker),arrow=getComputedStyle(picker,'::after'),name=picker.querySelector('strong'),address=picker.querySelector('.printerConfig__endpointAddress');return {group:rect(group),picker:rect(picker),edit:rect(edit),close:rect(close),closeIcon:rect(close.querySelector('img')),editIcon:rect(edit.querySelector('.printerConfig__icon')),window:rect(document.querySelector('.printerConfig')),width:innerWidth,overflow:document.querySelector('.printerConfig').scrollWidth-document.querySelector('.printerConfig').clientWidth,headerIcons:picker.querySelectorAll('svg,img').length,count:Array.from(group.querySelectorAll('button')).filter(button=>!button.closest('[popover]')).length,pickerControl:picker.getAttribute('aria-controls'),editControl:edit.getAttribute('aria-controls'),border:s.borderTopWidth,background:s.backgroundColor,arrowWidth:parseFloat(arrow.width),name:name?rect(name):null,address:rect(address),nameSize:getComputedStyle(name).fontSize,addressSize:getComputedStyle(address).fontSize,nameLineHeight:getComputedStyle(name).lineHeight,addressLineHeight:getComputedStyle(address).lineHeight,nameOverflow:getComputedStyle(name).textOverflow,title:picker.title,nameText:name.textContent,addressText:address.textContent,editLabel:edit.getAttribute('aria-label')};})()`);
      assert.ok(pickerGeometry.count===2&&pickerGeometry.group.left>=0&&pickerGeometry.group.right<=pickerGeometry.width&&pickerGeometry.overflow===0&&pickerGeometry.picker.right<=pickerGeometry.edit.left+.5&&pickerGeometry.picker.height>=40&&pickerGeometry.picker.height<=44.5&&pickerGeometry.edit.width===pickerGeometry.close.width&&pickerGeometry.edit.height===pickerGeometry.close.height&&Math.abs((pickerGeometry.picker.top+pickerGeometry.picker.bottom-pickerGeometry.edit.top-pickerGeometry.edit.bottom)/2)<.5,JSON.stringify({width,theme,language,pickerGeometry}));
      assert.equal(pickerGeometry.pickerControl,'printerPickerList');assert.equal(pickerGeometry.editControl,'printerAddressPopover');assert.equal(pickerGeometry.headerIcons,0);assert.equal(pickerGeometry.arrowWidth,20);assert.equal(pickerGeometry.border,'0px');assert.equal(pickerGeometry.background,'rgba(0, 0, 0, 0)');assert.equal(pickerGeometry.nameSize,'16px');assert.equal(pickerGeometry.addressSize,pickerGeometry.nameSize);assert.equal(pickerGeometry.addressLineHeight,pickerGeometry.nameLineHeight);assert.equal(pickerGeometry.nameText,headerName);assert.equal(pickerGeometry.addressText,'127.0.0.3:3003');assert.ok(pickerGeometry.title.includes(headerName)&&pickerGeometry.title.includes('127.0.0.3:3003'));assert.equal(pickerGeometry.nameOverflow,'ellipsis');assert.equal(pickerGeometry.editLabel,language==='ru'?'Изменить IP и порт':'Change IP and port');assert.deepEqual([pickerGeometry.close.width,pickerGeometry.close.height,pickerGeometry.closeIcon.width,pickerGeometry.closeIcon.height],[40,40,18,18]);assert.ok(pickerGeometry.editIcon.width<=pickerGeometry.closeIcon.width&&pickerGeometry.editIcon.height<=pickerGeometry.closeIcon.height);
      assert.ok(pickerGeometry.name&&Math.abs((pickerGeometry.name.top+pickerGeometry.name.bottom-pickerGeometry.address.top-pickerGeometry.address.bottom)/2)<4,'name and address share one line');
      await openPicker();
      const popupGeometry=await evaluate(`(()=>{const popup=document.querySelector('#printerPickerPopover'),list=document.querySelector('#printerPickerList'),r=popup.getBoundingClientRect(),c=document.querySelector('.printerConfig').getBoundingClientRect(),b=document.querySelector('.printerConfig__printerPicker').getBoundingClientRect(),rect=e=>{const a=e.getBoundingClientRect();return {left:a.left,right:a.right,top:a.top,bottom:a.bottom,width:a.width,height:a.height}};return {window:rect(document.querySelector('.printerConfig')),popup:rect(popup),trigger:rect(document.querySelector('.printerConfig__printerPicker')),inside:r.left>=c.left&&r.right<=c.right&&r.top>=c.top&&r.bottom<=c.bottom,below:r.top>=b.bottom,overflow:popup.scrollWidth-popup.clientWidth,current:Array.from(list.querySelectorAll('[aria-selected="true"] small')).map(e=>e.textContent),options:list.querySelectorAll('[role="option"]').length,toolsOpen:!!document.querySelector('.printerTools'),role:list.getAttribute('role')};})()`);
      assert.ok(popupGeometry.inside&&popupGeometry.below&&popupGeometry.overflow===0&&!popupGeometry.toolsOpen&&popupGeometry.options===5,JSON.stringify({width,theme,language,popupGeometry}));assert.equal(popupGeometry.role,'listbox');assert.deepEqual(popupGeometry.current,['127.0.0.3:3003']);assert.deepEqual(popupGeometry.window,pickerGeometry.window,'opening the dropdown does not move the printer window');
      pickerCases.push({width,theme,language,pickerGeometry,popupGeometry});
      await delay(260);
      fs.writeFileSync(path.join(output,`printer-dropdown-${width}-${theme}-${language}.png`),(await window.webContents.capturePage()).toPNG());
      await key('Escape');await waitFor(`document.querySelector('.printerConfig__printerPicker').getAttribute('aria-expanded')==='false'`);assert.equal(await evaluate('document.activeElement.classList.contains("printerConfig__printerPicker")'),true);
      await delay(260);
      fs.writeFileSync(path.join(output,`printer-picker-${width}-${theme}-${language}.png`),(await window.webContents.capturePage()).toPNG());
      const reference=await evaluate(`(()=>{const style=selector=>{const s=getComputedStyle(document.querySelector(selector));return {radius:s.borderTopLeftRadius,border:s.borderTopWidth,padding:s.padding,font:s.fontFamily,fontSize:s.fontSize,background:s.backgroundColor,color:s.color,minHeight:s.minHeight}};return {primary:style('#btnConfirmConfirmation'),geometry:style('.printerJobs__toolbar > button'),input:style('#printerParamValue'),card:style('.printerConfig'),title:style('.printerConfig .modal__title'),details:style('.printerConfig__technical > summary')}})()`);
      for(const mode of ['profiles','activity']) {
        const context=`${mode} ${width} ${theme} ${language}`;
        await menu(mode==='profiles'?(language==='ru'?'Принтеры':'Printers'):(language==='ru'?'Журнал':'Activity'));await delay(180);
        if(mode==='profiles')await openAddProfile();
        window.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await delay(50);
        await evaluate(`document.querySelectorAll('.printerTools__profileActions button').forEach(button=>{void getComputedStyle(button).backgroundColor;button.getAnimations().forEach(animation=>animation.finish());});void 0;`);
        const current=await evaluate(`(()=>{const sheet=document.querySelector('.printerTools'),r=sheet.getBoundingClientRect(),style=e=>{const s=getComputedStyle(e);return {radius:s.borderTopLeftRadius,border:s.borderTopWidth,padding:s.padding,font:s.fontFamily,fontSize:s.fontSize,background:s.backgroundColor,color:s.color,minHeight:s.minHeight}},buttons=Array.from(sheet.querySelectorAll('button:not(.modal__close):not(.printerTools__choose)'));return {bounds:{left:r.left,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight,overflow:sheet.scrollWidth-sheet.clientWidth},card:style(sheet),title:style(sheet.querySelector('.modal__title')),buttons:buttons.map(style),fields:Array.from(sheet.querySelectorAll('input')).map(e=>({...style(e),height:e.getBoundingClientRect().height})),primary:sheet.querySelector('button[type=submit]')?style(sheet.querySelector('button[type=submit]')):null,actionHeight:sheet.querySelector('button[type=submit]')?.getBoundingClientRect().height,details:sheet.querySelector('summary')?style(sheet.querySelector('summary')):null}})()`);
        const b=current.bounds;assert.ok(b.left>=0&&b.right<=b.width&&b.bottom<=b.height&&b.overflow===0,context+' '+JSON.stringify(b));
        assert.equal(current.card.radius,reference.card.radius,context+' card radius');assert.equal(current.card.background,reference.card.background,context+' card surface');
        assert.equal(current.title.fontSize,reference.title.fontSize,context+' heading size');
        for(const buttonStyle of current.buttons) {
          for(const property of ['radius','border','font','fontSize','minHeight'])assert.equal(buttonStyle[property],reference.geometry[property],context+' button '+property);
        }
        if(mode==='profiles') {
          assert.equal(current.primary.background,reference.primary.background,context+' primary surface');assert.equal(current.primary.color,reference.primary.color,context+' primary color');
          for(const field of current.fields){for(const property of ['radius','border','padding','font','fontSize','background','color'])assert.equal(field[property],reference.input[property],context+' field '+property);assert.equal(field.height,current.actionHeight,context+' field/button height');}
          const geometry=await profileGeometry();assertProfileGeometry(geometry,context);geometryCases.push({width,theme,language,geometry});
          const long=geometry.rows.find(row=>row.name===longName);assert.equal(long.name.length,80,context+' covers maximum name length');assert.equal(long.address,'255.255.255.255:65535',context+' full maximum-length IPv4 and port remain available');
          assert.ok(long.row.height<=geometry.list.height+.5,context+' long profile can be viewed within the list viewport');
        } else { assert.equal(current.details.fontSize,reference.details.fontSize,context+' details size');assert.equal(current.details.color,reference.details.color,context+' details color'); }
        fs.writeFileSync(path.join(output,`${mode}-${width}-${theme}-${language}.png`),(await window.webContents.capturePage()).toPNG());
        if(mode==='profiles'&&width===360){
          await evaluate(`Array.from(document.querySelectorAll('.printerTools__choose strong')).find(e=>e.textContent===${JSON.stringify(longName)}).closest('.printerTools__profile').scrollIntoView({block:'nearest'})`);await delay(180);
          fs.writeFileSync(path.join(output,`profiles-long-${width}-${theme}-${language}.png`),(await window.webContents.capturePage()).toPNG());
        }
        await closeTools();
      }
    }
    fs.writeFileSync(path.join(output,'profiles-geometry-report.json'),JSON.stringify(geometryCases,null,2));
    fs.writeFileSync(path.join(output,'printer-picker-report.json'),JSON.stringify(pickerCases,null,2));
    await evaluate("setUiLanguage('en',{force:true})");await menu('Printers');await profileAction(longName,'Delete');await profileAction(otherPort,'Delete');await profileAction(headerName,'Edit');await input('.printerTools__form label:nth-child(1) input','Line 3');await evaluate('document.querySelector(".printerTools__form").requestSubmit()');await waitFor('!document.querySelector("#printerProfileEditor").classList.contains("is-open")');await closeTools();
  });
  await check('replacing a dirty backup uses a compact current dialog and Cancel preserves edits without applying',async()=>{
    await selectSource('backup');await evaluate("(()=>{const b=document.querySelector('.printerConfig__changesFilter');if(b.getAttribute('aria-pressed')==='true')b.click()})()");await selectParam('Speed');await input('#printerParamValue','240');await pendingCount(1);
    const applied=await callCount('apply');
    for(const theme of ['light','dark']) for(const language of ['ru','en']) {
      window.setContentSize(360,720);await evaluate(`setUiTheme(${JSON.stringify(theme)});setUiLanguage(${JSON.stringify(language)},{force:true})`);await delay(180);
      const reference=await evaluate("(()=>{const c=getComputedStyle(document.querySelector('.printerConfig')),t=getComputedStyle(document.querySelector('.printerConfig .modal__title')),b=getComputedStyle(document.querySelector('#btnConfirmConfirmation'));return {radius:c.borderRadius,title:t.fontSize,button:b.borderRadius}})()");
      await evaluate(`(()=>{const e=document.querySelector('.printerConfig input[accept*="application/xml"]'),d=new DataTransfer();d.items.add(new File([${JSON.stringify(fixture)}],'replacement.xml',{type:'application/xml'}));e.files=d.files;e.dispatchEvent(new Event('change',{bubbles:true}));})()`);await waitFor('!!document.querySelector(".printerConfig__replace")');await delay(180);
      const actual=await evaluate("(()=>{const e=document.querySelector('.printerConfig__replace'),r=e.getBoundingClientRect(),s=getComputedStyle(e),t=getComputedStyle(e.querySelector('.modal__title'));return {left:r.left,right:r.right,bottom:r.bottom,height:r.height,w:innerWidth,h:innerHeight,overflow:e.scrollWidth-e.clientWidth,radius:s.borderRadius,title:t.fontSize,buttons:Array.from(e.querySelectorAll('.modal__actions button')).map(b=>({radius:getComputedStyle(b).borderRadius,left:b.getBoundingClientRect().left,right:b.getBoundingClientRect().right}))}})()");
      const context=`replace ${theme} ${language}`;assert.ok(actual.left>=0&&actual.right<=actual.w&&actual.bottom<=actual.h&&actual.height<actual.h*.85&&actual.overflow===0,context+' '+JSON.stringify(actual));
      assert.equal(actual.radius,reference.radius,context+' radius');assert.equal(actual.title,reference.title,context+' title');for(const b of actual.buttons){assert.equal(b.radius,reference.button,context+' button');assert.ok(b.left>=actual.left&&b.right<=actual.right,context+' button bounds');}
      assert.equal(await callCount('apply'),applied);fs.writeFileSync(path.join(output,`replace-360-${theme}-${language}.png`),(await window.webContents.capturePage()).toPNG());
      await evaluate('document.querySelector(".printerConfig__replace .modal__actions button").click()');await waitFor('!document.querySelector(".printerConfig__replace")');assert.equal(await evaluate('document.querySelector("#printerParamValue").value'),'240');await pendingCount(1);
    }
  });
  await check('restore parameter sheet uses the same card, buttons and checkbox styling at 360px',async()=>{
    await evaluate("setUiLanguage('ru',{force:true});setUiTheme('dark')");await delay(180);
    const reference=await evaluate("(()=>{const c=getComputedStyle(document.querySelector('.printerConfig')),t=getComputedStyle(document.querySelector('.printerConfig .modal__title')),b=getComputedStyle(document.querySelector('#btnConfirmConfirmation')),k=getComputedStyle(document.querySelector('.printerJobs thead input.appCheckbox'));return {radius:c.borderRadius,title:t.fontSize,button:b.borderRadius,check:{width:k.width,height:k.height,appearance:k.appearance,borderRadius:k.borderRadius}}})()");
    const applied=await callCount('apply');await menu('Восстановить параметры');await waitFor('!!document.querySelector(".printerConfig__restoreList")');await delay(180);
    const actual=await evaluate("(()=>{const e=document.querySelector('.printerTools'),r=e.getBoundingClientRect(),s=getComputedStyle(e),t=getComputedStyle(e.querySelector('.modal__title')),k=getComputedStyle(e.querySelector('input.appCheckbox'));return {left:r.left,right:r.right,bottom:r.bottom,w:innerWidth,h:innerHeight,overflow:e.scrollWidth-e.clientWidth,radius:s.borderRadius,title:t.fontSize,buttons:Array.from(e.querySelectorAll('.modal__actions button')).map(b=>getComputedStyle(b).borderRadius),check:{width:k.width,height:k.height,appearance:k.appearance,borderRadius:k.borderRadius}}})()");
    assert.ok(actual.left>=0&&actual.right<=actual.w&&actual.bottom<=actual.h&&actual.overflow===0,JSON.stringify(actual));assert.equal(actual.radius,reference.radius);assert.equal(actual.title,reference.title);for(const radius of actual.buttons)assert.equal(radius,reference.button);assert.deepEqual(actual.check,reference.check);assert.equal(await callCount('apply'),applied);
    fs.writeFileSync(path.join(output,'restore-360-dark-ru.png'),(await window.webContents.capturePage()).toPNG());await closeTools();
  });
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,'report.json'),JSON.stringify({checks:results,calls:await evaluate('window.glyphPrinterTest.calls()'),physicalActions:0},null,2));console.log(JSON.stringify({passed:results.length,output}));window.destroy();
}
app.whenReady().then(run).then(()=>{fonts.dispose();app.exit(0);},error=>{console.error(error.stack);fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({error:error.stack,checks:results},null,2));fonts.dispose();app.exit(1);});
