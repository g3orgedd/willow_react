// Isolated renderer smoke test. The fake bridge never opens a printer socket.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const arg = (name, fallback) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const output = path.resolve(root, arg('output', 'tests/output/printer-hierarchy'));
const protectedMode = process.argv.includes('--protected');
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
fs.writeFileSync(preload, `const {contextBridge,ipcRenderer}=require('electron'); let xml=${JSON.stringify(fixture)}, jobs=[]; const calls=[]; const failures={read:null,apply:null,list:null}; let partial=false,empty=false,latency=0;
contextBridge.exposeInMainWorld('glyphFonts',{list:()=>ipcRenderer.invoke('glyph:list-fonts'),render:request=>ipcRenderer.invoke('glyph:render-font',request)});
contextBridge.exposeInMainWorld('glyphPrinter',{listJobs:async()=>{if(failures.list)throw new Error(failures.list);return {jobs};},
 async readConfiguration(request){calls.push({method:'read',request});if(latency)await new Promise(resolve=>setTimeout(resolve,latency));if(failures.read)throw new Error(failures.read);return {xml};},
 async applyChanges(request){calls.push({method:'apply',request});if(latency)await new Promise(resolve=>setTimeout(resolve,latency));if(failures.apply)throw new Error(failures.apply); const parsed=new DOMParser().parseFromString(xml,'application/xml'); for(const c of request.changes){let parent=Array.from(parsed.documentElement.children).find(x=>x.localName==='Col'&&x.getAttribute('id')==='')||parsed.documentElement;for(const part of c.path){parent=Array.from(parent.children).find(x=>x.getAttribute('id')===part);if(!parent)throw new Error('Bad fake parameter path');}parent.textContent=c.value;}xml=new XMLSerializer().serializeToString(parsed);return {xml:empty?undefined:xml,applied:partial?0:request.changes.length};}
});contextBridge.exposeInMainWorld('glyphPrinterTest',{calls(){return JSON.parse(JSON.stringify(calls));},setSnapshot(value){xml=value;},snapshot(){return xml;},setJobs(value){jobs=value;},setFailure(kind,value){failures[kind]=value;},setPartial(value){partial=value;},setEmpty(value){empty=value;},setLatency(value){latency=value;}});`);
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
const reviewChanges = async () => {
  await evaluate('document.querySelector(".printerConfig__fileMenu summary").click()');
  await waitFor('document.querySelector("#printerConfigFileMenu").matches(":popover-open")');
  await evaluate('document.querySelector("#printerConfigFileMenu button[aria-controls=printerChangeReview]").click()');
  await waitFor('!!document.querySelector("#printerChangeReview")');
};
const footerGeometry = () => evaluate(`(()=>{const card=document.querySelector('.printerConfig');void card.offsetHeight;card.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).forEach(a=>a.finish());const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height,left:r.left,right:r.right}};const count=document.querySelector('[data-pending-count]');return {card:rect('.printerConfig'),workspace:rect('.printerConfig__workspace'),parameters:rect('.printerConfig__parameters'),editor:rect('.printerConfig__editor'),dock:rect('.printerConfig__footerDock'),footer:rect('.printerConfig__footer'),count:{text:count.textContent,value:count.dataset.pendingCount,button:!!count.closest('button,[role=button]'),tabIndex:count.tabIndex,lineHeight:getComputedStyle(count).lineHeight},status:Array.from(document.querySelectorAll('.printerConfig__footerState .printerConfig__status,.printerConfig__footerState > .printerConfig__muted')).map(e=>e.textContent)};})()`);
const assertFooterStable = (before,after,context) => {
  for(const selector of ['card','workspace','parameters','editor','dock','footer'])for(const edge of ['top','bottom','height','left','right'])assert.ok(Math.abs(before[selector][edge]-after[selector][edge])<=.5,context+' '+selector+'.'+edge+' '+JSON.stringify({before,after}));
  assert.equal(after.count.button,false,context+' pending count is plain text');
  assert.equal(after.count.tabIndex,-1,context+' pending count is not focusable');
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
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await delay(50);
}
async function run() {
  if (protectedMode) protocol.handle('glyph', request => {
    const relative = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '') || 'index.html';
    const target = path.resolve(root, 'dist', relative);
    if (!target.startsWith(path.join(root, 'dist') + path.sep)) throw new Error('Invalid asset path');
    return net.fetch(pathToFileURL(target).toString());
  });
  window = new BrowserWindow({ show: false, width: 1440, height: 1000, webPreferences: { offscreen: true, preload, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  const errors = [];
  window.webContents.on('console-message', event => { if (event.level === 'error') { errors.push(event.message); console.error(event.message); } });
  await window.loadURL(url);
  window.webContents.focus(); window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__');
  await evaluate('setUiLanguage("en");document.querySelector("#btnPrinterConfig").click()');
  await waitFor('!!document.querySelector(".printerConfig")');
  const xml = '<Params><Col id=""><Col id="System"><Col id="TCPIP"><Str id="IPAddress" flags="7" max="100">192.168.1.31</Str><Col id="IOReset"><Str id="IPAddress" flags="7">0.0.0.0</Str></Col><Str id="SubnetMask" flags="7">255.255.255.255</Str><Str id="Empty" flags="7"></Str><Str id="Raw" flags="7"> 001 </Str><Str id="Multiline" flags="7">First\nSecond</Str><Sta id="EncoderMode" flags="7" min="0" max="1" stateType="Encoder">0</Sta><Num id="ReadOnly" flags="263">12</Num><Evt id="Start" flags="7"/></Col></Col></Col></Params>';
  const selectPath = async path => {
    const value = JSON.stringify(path);
    await evaluate('Array.from(document.querySelectorAll("[data-param-key]")).find(e=>e.dataset.paramKey===' + JSON.stringify(value) + ')?.click()');
    await waitFor('document.querySelector(".printerConfig__path").textContent===' + JSON.stringify(path.join(' / ')));
  };
  const group = name => 'Array.from(document.querySelectorAll(".printerConfig__groupRow")).find(e=>e.querySelector(".printerConfig__rowName").textContent===' + JSON.stringify(name) + ')';
  const toggleChanges = () => evaluate('document.querySelector(".printerConfig__changesFilter").click()');
  await check('first read has one footer status and an error in the empty settings area', async () => {
    const footerBounds = () => evaluate(`(() => {
      const { top, height } = document.querySelector('.printerConfig__footer').getBoundingClientRect();
      return { top, height };
    })()`);
    await evaluate('setUiLanguage("ru", {force:true}); window.glyphPrinterTest.setFailure("read", "response timed out"); window.glyphPrinterTest.setLatency(600)');
    await waitFor('document.documentElement.lang === "ru"');
    const idleFooter = await footerBounds();
    await button('Read');
    await waitFor('document.querySelector(".printerConfig__refresh").getAttribute("aria-busy") === "true"');
    const loadingText = await evaluate('document.querySelector(".printerConfig__footer").innerText');
    assert.equal(loadingText.split('Чтение…').length - 1, 1);
    assert.deepEqual(await footerBounds(), idleFooter);
    await waitFor('!!document.querySelector(".printerConfig__empty [role=alert]")');
    assert.match(await evaluate('document.querySelector(".printerConfig__empty [role=alert]").textContent'), /Принтер не ответил/);
    assert.equal(await evaluate('!!document.querySelector(".printerConfig__footer .printerConfig__fieldError")'), false);
    assert.deepEqual(await footerBounds(), idleFooter);
    await delay(180);
    fs.writeFileSync(path.join(output, label + '-read-error.png'), (await window.webContents.capturePage()).toPNG());
    await evaluate('document.querySelector(".printerConfig__empty .printerConfig__errorDetails summary").click()');
    assert.equal(await evaluate('document.querySelector(".printerConfig__empty details[open] pre").textContent'), 'response timed out');
    assert.deepEqual(await footerBounds(), idleFooter);
    await evaluate('window.glyphPrinterTest.setFailure("read", null); window.glyphPrinterTest.setLatency(0); setUiLanguage("en", {force:true})');
  });
  await check('read loads one hierarchy in XML order, without separate navigation', async () => {
    await evaluate('window.glyphPrinterTest.setSnapshot(' + JSON.stringify(xml) + ')');await button('Read');
    await waitFor('document.querySelectorAll(".printerConfig__row").length===9');
    assert.equal(await evaluate('!!document.querySelector(".printerConfig__settingsError")'), false);
    assert.equal(await evaluate('!!document.querySelector(".printerConfig__groups")'), false);
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".printerConfig__treeRow .printerConfig__rowName")).map(e=>e.textContent)'), ['System','TCPIP','IPAddress','IOReset','IPAddress','SubnetMask','Empty','Raw','Multiline','EncoderMode','ReadOnly','Start']);
    assert.equal(await callCount('apply'), 0);
  });
  await check('directory errors replace the empty preview and leave the table and footer in place', async () => {
    await evaluate('setUiLanguage("ru", {force:true}); window.glyphPrinterTest.setJobs([{name:"Example.ciff",size:1024}])');
    await button('Шаблоны');
    await button('Read');
    await waitFor('document.querySelector(".printerJobs tbody button")?.textContent === "Example.ciff"');
    await delay(250);
    const geometry = () => evaluate(`['.printerJobs__table','.printerJobs__preview','.printerJobs__send'].map(selector => document.querySelector(selector).getBoundingClientRect().toJSON())`);
    const before = await geometry();
    await evaluate('window.glyphPrinterTest.setFailure("list", "response timed out")');
    await button('Read');
    await waitFor('!!document.querySelector(".printerJobs__preview [role=alert]")');
    const notice = await evaluate(`(() => {
      const message = document.querySelector('.printerJobs__preview [role=alert]');
      return { text: message.textContent, whitespace: getComputedStyle(message).whiteSpace };
    })()`);
    assert.deepEqual(notice, { text: 'Принтер не ответил.\nПроверьте адрес и подключение.', whitespace: 'pre-line' });
    assert.equal(await evaluate('document.querySelector(".printerJobs__status").hidden'), true);
    assert.equal(await evaluate('document.querySelector(".printerJobs tbody button").textContent'), 'Example.ciff');
    assert.deepEqual(await geometry(), before);
    await delay(180);
    fs.writeFileSync(path.join(output, label + '-jobs-error.png'), (await window.webContents.capturePage()).toPNG());
    await evaluate('document.querySelector(".printerJobs__preview details summary").click()');
    assert.equal(await evaluate('document.querySelector(".printerJobs__preview details[open] pre").textContent'), 'response timed out');
    assert.deepEqual(await geometry(), before);
    await evaluate('window.glyphPrinterTest.setFailure("list", null); window.glyphPrinterTest.setJobs([])');
    await button('Read');
    await waitFor('!!document.querySelector(".printerJobs__previewEmpty") && !document.querySelector(".printerJobs__preview [role=alert]") && !document.querySelector(".printerJobs tbody tr")');
    await button('Настройки');
    await evaluate('setUiLanguage("en", {force:true})');
  });
  await check('source stays in the footer while saved printers and address editing have separate controls', async () => {
    const calls=await evaluate('window.glyphPrinterTest.calls().length');
    assert.equal(await evaluate('document.querySelectorAll(".printerConfig__sourceBar").length'),0);
    assert.equal(await evaluate('!!document.querySelector(".printerConfig__footerState .printerConfig__snapshot .printerConfig__sourceName")'),true);
    assert.equal(await evaluate('document.querySelector(".printerConfig__sourceName").textContent'),'Printer');
    await evaluate('document.querySelector(".printerConfig__printerPicker").focus();document.querySelector(".printerConfig__printerPicker").click()');await waitFor('document.querySelector("#printerPickerPopover").matches(":popover-open")');assert.equal(await evaluate('!!document.querySelector(".printerTools")'),false);await evaluate('document.querySelector(".printerPickerMenu__manage").click()');await waitFor('!!document.querySelector(".printerTools__profiles")');
    assert.equal(await evaluate('document.querySelector("#printerAddressPopover").matches(":popover-open")'),false);
    await evaluate('document.querySelector(".printerTools__add").click()');await waitFor('document.querySelector("#printerProfileEditor").classList.contains("is-open")');
    await input('.printerTools__form label:nth-child(1) input','СТП');await evaluate('document.querySelector(".printerTools__form").requestSubmit()');await waitFor('Array.from(document.querySelectorAll(".printerTools__choose strong")).some(e=>e.textContent==="СТП")');
    await evaluate('document.querySelector(".printerTools .modal__close").click()');await waitFor('!document.querySelector(".printerTools")');
    await evaluate('document.querySelector(".printerConfig").focus()');window.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await delay(180);
    const identity=await evaluate(`(()=>{const b=document.querySelector('.printerConfig__printerPicker'),r=b.getBoundingClientRect(),e=document.querySelector('.printerConfig__endpointEdit'),er=e.getBoundingClientRect(),name=b.querySelector('strong'),address=b.querySelector('.printerConfig__endpointAddress'),s=getComputedStyle(b),close=document.querySelector('.printerConfig__header > .modal__close'),cr=close.getBoundingClientRect(),ci=close.querySelector('img'),cir=ci.getBoundingClientRect(),editIcon=e.querySelector('.printerConfig__icon').getBoundingClientRect(),title=document.querySelector('#printerConfigTitle').getBoundingClientRect();return {buttons:Array.from(document.querySelectorAll('.printerConfig__endpointSummary button')).filter(button=>!button.closest('[popover]')).length,height:r.height,editWidth:er.width,editHeight:er.height,editLabel:e.getAttribute('aria-label'),editTitle:e.title,chevronWidth:parseFloat(getComputedStyle(b,'::after').width),aligned:Math.abs((r.top+r.bottom-er.top-er.bottom)/2)<.5,noOverlap:r.right<=er.left+.5&&er.right<=cr.left+.5&&title.right<=r.left+.5,headerIcons:b.querySelectorAll('svg,img').length,nameSize:getComputedStyle(name).fontSize,nameWeight:getComputedStyle(name).fontWeight,addressSize:getComputedStyle(address).fontSize,nameLineHeight:getComputedStyle(name).lineHeight,addressLineHeight:getComputedStyle(address).lineHeight,nameInside:name.getBoundingClientRect().bottom<=r.bottom,addressInside:address.getBoundingClientRect().bottom<=r.bottom,sameLine:Math.abs((name.getBoundingClientRect().top+name.getBoundingClientRect().bottom-address.getBoundingClientRect().top-address.getBoundingClientRect().bottom)/2)<4,border:s.borderTopWidth,background:s.backgroundColor,controls:b.getAttribute('aria-controls'),editControls:e.getAttribute('aria-controls'),close:{width:cr.width,height:cr.height,iconWidth:cir.width,iconHeight:cir.height,src:ci.getAttribute('src'),transform:getComputedStyle(ci).transform},editIcon:{width:editIcon.width,height:editIcon.height}};})()`);
    assert.equal(identity.buttons,2);assert.ok(identity.height>=40&&identity.height<=44.5&&identity.nameInside&&identity.addressInside&&identity.sameLine&&identity.aligned&&identity.noOverlap,JSON.stringify(identity));assert.equal(identity.nameSize,'16px');assert.equal(identity.nameWeight,'500');assert.equal(identity.addressSize,'16px');assert.equal(identity.nameLineHeight,identity.addressLineHeight);assert.equal(identity.controls,'printerPickerList');assert.equal(identity.editControls,'printerAddressPopover');assert.equal(identity.headerIcons,0);assert.equal(identity.chevronWidth,20);assert.equal(identity.border,'0px');assert.equal(identity.background,'rgba(0, 0, 0, 0)');assert.equal(identity.editLabel,'Change IP and port');assert.equal(identity.editTitle,identity.editLabel);assert.deepEqual(identity.close,{width:40,height:40,iconWidth:18,iconHeight:18,src:'/resourses/Icons/close_24dp.svg',transform:'none'});assert.equal(identity.editWidth,identity.close.width);assert.equal(identity.editHeight,identity.close.height);assert.ok(identity.editIcon.width<=identity.close.iconWidth&&identity.editIcon.height<=identity.close.iconHeight,JSON.stringify(identity));
    assert.equal(await evaluate('window.glyphPrinterTest.calls().length'),calls);
    await delay(180);
    fs.writeFileSync(path.join(output,label+'-identity-source.png'),(await window.webContents.capturePage()).toPNG());
  });
  await check('XML actions moved beside Read and the menu remains keyboard accessible without reading', async () => {
    assert.equal(await evaluate('document.querySelectorAll(".printerConfig__sourceBar .printerConfig__fileMenu").length'), 0);
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".printerConfig__fileMenu button")).map(x=>x.textContent)'), ['Open XML', 'Save XML backup', 'Load descriptions', 'Activity']);
    const calls=await evaluate('window.glyphPrinterTest.calls().length');
    await evaluate('document.querySelector(".printerConfig__fileMenu summary").click()');await waitFor('document.querySelector("#printerConfigFileMenu").matches(":popover-open")');
    assert.equal(await evaluate('window.glyphPrinterTest.calls().length'),calls);await key('End');assert.equal(await evaluate('document.activeElement.textContent'),'Activity');await key('Home');assert.equal(await evaluate('document.activeElement.textContent'),'Open XML');
    await key('Escape');assert.equal(await evaluate('document.querySelector(".printerConfig__fileMenu").open'),false);assert.equal(await evaluate('!!document.querySelector(".printerConfig")'),true);assert.equal(await evaluate('document.activeElement.tagName'),'SUMMARY');
    await evaluate('document.querySelector(".printerConfig__fileMenu summary").click()');await waitFor('document.querySelector("#printerConfigFileMenu").matches(":popover-open")');
    const opened = await evaluate(`(()=>{const menu=document.querySelector('.printerConfig__fileMenu'),input=document.querySelector('.printerConfig input[accept*="application/xml"]');let clicked=false;const intercept=e=>{e.preventDefault();clicked=true;};input.addEventListener('click',intercept);menu.querySelector('button').click();input.removeEventListener('click',intercept);return {clicked,closed:!menu.open};})()`);
    assert.deepEqual(opened, { clicked: true, closed: true });
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".printerConfig__separator"),"::after").backgroundColor'), 'rgba(0, 0, 0, 0)');
  });
  await check('printer header reuses the close control and equal sections with accessible icon actions', async () => {
    const calls=await evaluate('JSON.stringify(window.glyphPrinterTest.calls())'),cases=[];
    for(const width of [1440,360])for(const theme of ['light','dark'])for(const language of ['ru','en']){
      window.setContentSize(width,1000);await evaluate(`setUiTheme(${JSON.stringify(theme)});setUiLanguage(${JSON.stringify(language)},{force:true});document.querySelector('.printerConfig').focus()`);window.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});await delay(180);
      const views=[];
      for(const [view,label,command] of language==='ru'?[['settings','Настройки','Прочитать настройки'],['jobs','Шаблоны','Обновить список'],['web','Веб-монитор','Обновить']]:[['settings','Settings','Read settings'],['jobs','Templates','Refresh list'],['web','Web monitor','Reload']]){
        await button(label);await delay(40);
        const geometry=await evaluate(`(()=>{const card=document.querySelector('.printerConfig'),rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}},style=e=>{const s=getComputedStyle(e);return {radius:s.borderRadius,border:s.borderWidth,background:s.backgroundColor,color:s.color}},tabs=document.querySelector('.printerConfig__views'),refresh=document.querySelector('.printerConfig__refresh'),more=document.querySelector('.printerConfig__fileMenu summary'),title=document.querySelector('#printerConfigTitle'),picker=document.querySelector('.printerConfig__printerPicker'),edit=document.querySelector('.printerConfig__endpointEdit'),close=document.querySelector('.printerConfig__header > .modal__close'),icon=close.querySelector('img');void card.offsetHeight;card.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).forEach(a=>a.finish());return {card:rect(card),title:rect(title),picker:rect(picker),edit:rect(edit),close:rect(close),closeIcon:{...rect(icon),src:icon.getAttribute('src'),transform:getComputedStyle(icon).transform},editIcon:rect(edit.querySelector('.printerConfig__icon')),editLabel:edit.getAttribute('aria-label'),editTitle:edit.title,sections:rect(tabs),segments:Array.from(tabs.querySelectorAll('button')).map(e=>({...rect(e),label:e.getAttribute('aria-label'),pressed:e.getAttribute('aria-pressed')})),refresh:{...rect(refresh),text:refresh.textContent.trim(),label:refresh.getAttribute('aria-label'),title:refresh.title,style:style(refresh),insideSections:tabs.contains(refresh),icons:refresh.querySelectorAll('.printerConfig__icon').length},more:{...rect(more),text:more.textContent.trim(),label:more.getAttribute('aria-label'),title:more.title,style:style(more),insideSections:tabs.contains(more)},count:tabs.querySelector('.fieldFilter__count')?.textContent,overflow:card.scrollWidth-card.clientWidth};})()`);
        const context=width+'/'+theme+'/'+language+'/'+view,g=geometry;
        assert.equal(g.overflow,0,context+' '+JSON.stringify(g));assert.equal(g.refresh.text,'');assert.equal(g.more.text,'');assert.equal(g.refresh.label,command);assert.equal(g.refresh.title,command);assert.ok(g.more.label&&g.more.title===g.more.label,context+' menu has its localized tooltip');assert.equal(g.refresh.icons,1);assert.equal(g.refresh.insideSections,false);assert.equal(g.more.insideSections,false);assert.deepEqual(g.refresh.style,g.more.style,context+' action styles match');assert.deepEqual([g.refresh.width,g.refresh.height,g.more.width,g.more.height],[g.close.width,g.close.height,g.close.width,g.close.height],context+' icon actions match the close button');assert.equal(g.segments.length,3);assert.ok(Math.max(...g.segments.map(s=>s.width))-Math.min(...g.segments.map(s=>s.width))<1,context+' segments have equal width');assert.deepEqual(g.segments.filter(s=>s.pressed==='true').map(s=>s.label),[label]);assert.equal(g.count,'0',context+' counter uses the empty fake directory');assert.ok(g.picker.right<=g.edit.left+.5&&(g.edit.right<=g.close.left+.5||g.edit.top>=g.close.bottom-.5||g.edit.bottom<=g.close.top+.5),context+' selector, edit and close do not overlap');assert.equal(g.editLabel,language==='ru'?'Изменить IP и порт':'Change IP and port');assert.equal(g.editTitle,g.editLabel);assert.deepEqual([g.close.width,g.close.height,g.closeIcon.width,g.closeIcon.height,g.closeIcon.src,g.closeIcon.transform],[40,40,18,18,'/resourses/Icons/close_24dp.svg','none'],context+' close control is unchanged');assert.ok(g.editIcon.width<=g.closeIcon.width&&g.editIcon.height<=g.closeIcon.height,context+' pencil follows the close icon scale');
        if(width>720){assert.ok(g.title.right<=g.picker.left+.5&&Math.abs((g.title.top+g.title.bottom-g.picker.top-g.picker.bottom)/2)<1,context+' header is one centered row');assert.ok(Math.abs(g.refresh.left-g.sections.right-8)<1&&Math.abs(g.more.left-g.refresh.right-8)<1&&Math.abs((g.sections.top+g.sections.bottom-g.more.top-g.more.bottom)/2)<1,context+' actions follow the full-width sections');}
        else assert.ok(g.sections.right<=g.refresh.left+.5||g.sections.bottom<=g.refresh.top+.5,context+' narrow section control does not overlap actions');
        if (view !== 'web') {
          const toolbarSelector = view === 'settings' ? '.printerConfig__filters' : '.printerJobs__toolbar';
          const heights = await evaluate(`(() => {
            const toolbar = document.querySelector(${JSON.stringify(toolbarSelector)});
            return [toolbar.querySelector('input[type="search"]'), toolbar.querySelector(':scope > button')]
              .map(control => control.getBoundingClientRect().height);
          })()`);
          const expectedHeight = width <= 960 ? 44 : 40;
          assert.deepEqual(heights, [expectedHeight, expectedHeight], context + ' shared toolbar heights');
          geometry.toolbarHeights = heights;
        }
        views.push({view,geometry});
      }
      await button(language==='ru'?'Настройки':'Settings');await delay(260);fs.writeFileSync(path.join(output,label+'-header-'+width+'-'+theme+'-'+language+'.png'),(await window.webContents.capturePage()).toPNG());cases.push({width,theme,language,views});
    }
    assert.equal(await evaluate('JSON.stringify(window.glyphPrinterTest.calls())'),calls,'switching sections and inspecting controls does not read or write the printer');fs.writeFileSync(path.join(output,label+'-header-report.json'),JSON.stringify(cases,null,2));window.setContentSize(1440,1000);await evaluate('setUiTheme("light");setUiLanguage("en",{force:true})');
  });
  await check('changes button combines search, stable geometry, empty results, keyboard and read without losing its state', async () => {
    const calls=await evaluate('window.glyphPrinterTest.calls().length');
    await input('.printerConfig__search','IPAddress');
    const geometry=await evaluate("(()=>{window.printerFilter=document.querySelector('.printerConfig__changesFilter');return ['.printerConfig__searchField','.printerConfig__changesFilter'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.x,r.y,r.width,r.height]})})()");
    await evaluate('printerFilter.focus()');await key('Space');
    assert.equal(await evaluate("printerFilter.getAttribute('aria-pressed')"),'true');assert.equal(await evaluate('document.activeElement===printerFilter'),true);assert.notEqual(await evaluate('getComputedStyle(printerFilter).boxShadow'),'none');assert.equal(await evaluate("document.querySelectorAll('.printerConfig__row').length"),0);
    assert.equal(await evaluate("document.querySelector('.printerConfig__search').value"),'IPAddress');
    assert.deepEqual(await evaluate("['.printerConfig__searchField','.printerConfig__changesFilter'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.x,r.y,r.width,r.height]})"),geometry);
    await input('.printerConfig__search','ReadOnly');assert.equal(await evaluate("printerFilter.getAttribute('aria-pressed')"),'true');await evaluate('printerFilter.focus()');window.webContents.sendInputEvent({type:'keyDown',keyCode:'Enter'});window.webContents.sendInputEvent({type:'char',keyCode:'Enter'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Enter'});await delay(50);
    assert.equal(await evaluate("printerFilter.getAttribute('aria-pressed')"),'false');assert.equal(await evaluate("document.querySelectorAll('.printerConfig__row').length"),1);assert.equal(await evaluate('window.glyphPrinterTest.calls().length'),calls);
    await toggleChanges();await button('Templates');await button('Settings');assert.equal(await evaluate("document.querySelector('.printerConfig__changesFilter').getAttribute('aria-pressed')"),'true');
    const reads=await callCount('read');await button('Read');await waitFor('!document.querySelector(".printerConfig .modal__close").disabled');assert.equal(await callCount('read'),reads+1);
    assert.equal(await evaluate("document.querySelector('.printerConfig__changesFilter').getAttribute('aria-pressed')"),'true');assert.equal(await evaluate("document.querySelector('.printerConfig__search').value"),'ReadOnly');
    await toggleChanges();await input('.printerConfig__search','');
  });
  const addressOpen = async () => { await evaluate("document.querySelector('.printerConfig__endpointEdit').click()");await waitFor("document.querySelector('#printerAddressPopover').getAttribute('aria-hidden')==='false'");await evaluate("document.querySelector('#printerAddressPopover').getAnimations().forEach(a=>a.finish())"); };
  const addressClose = async () => { await key('Escape');await evaluate("document.querySelector('#printerAddressPopover').getAnimations().forEach(a=>a.finish())"); };
  const addressGeometry = () => evaluate("['.printerConfig__navigation','.printerConfig__workspace'].map(s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.x,r.y,r.width,r.height]})");
  await check('address popover focuses its draft without moving the dialog or reading the printer', async () => {
    const geometry=await addressGeometry(),calls=await evaluate('window.glyphPrinterTest.calls().length');
    await addressOpen();assert.equal(await evaluate("document.activeElement.id"),'printerAddressHost');assert.equal(await evaluate("document.querySelector('.printerConfig__endpointEdit').getAttribute('aria-label')"),'Change IP and port');
    assert.equal(await evaluate("document.querySelectorAll('.printerConfig__connection').length"),0);
    assert.deepEqual(await addressGeometry(),geometry);
    await input('#printerAddressHost','192.168.1.99');await input('#printerAddressPort','4000');
    assert.equal(await evaluate("document.querySelector('.printerConfig__endpointAddress').textContent"),'192.168.1.31:3001');
    assert.equal(await evaluate('window.glyphPrinterTest.calls().length'),calls);
    await addressClose();assert.equal(await evaluate('document.activeElement.getAttribute("aria-controls")'),'printerAddressPopover');
    await addressOpen();assert.equal(await evaluate("document.querySelector('#printerAddressHost').value"),'192.168.1.31');await addressClose();
  });
  await check('invalid address and port stay in the popover with accessible errors and stable layout', async () => {
    const geometry=await addressGeometry();await addressOpen();await input('#printerAddressHost','bad-host');await input('#printerAddressPort','0');
    await evaluate("document.querySelector('#printerAddressPopover').requestSubmit()");await waitFor("!!document.querySelector('#printerAddressHostError')");
    assert.equal(await evaluate('document.activeElement.id'),'printerAddressHost');assert.deepEqual(await addressGeometry(),geometry);
    await input('#printerAddressHost','255.255.255.255');await input('#printerAddressPort','65536');await evaluate("document.querySelector('#printerAddressPopover').requestSubmit()");
    assert.equal(await evaluate('document.activeElement.id'),'printerAddressPort');await key('Tab');assert.equal(await evaluate('document.activeElement.textContent'),'Cancel');
    assert.deepEqual(await addressGeometry(),geometry);await addressClose();assert.equal(await evaluate("!!document.querySelector('.printerConfig')"),true);
  });
  await check('address save commits both fields and preference atomically without a network operation', async () => {
    const calls=await evaluate('window.glyphPrinterTest.calls().length');await addressOpen();await input('#printerAddressHost','::1');await input('#printerAddressPort','65535');
    await evaluate("document.querySelector('#printerAddressPort').focus()");await key('Enter');
    await waitFor("document.querySelector('.printerConfig__endpointAddress').textContent==='::1:65535'");
    assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('glyphXml.printerEndpoint'))"),{host:'::1',port:65535});
    assert.equal(await evaluate('window.glyphPrinterTest.calls().length'),calls);assert.equal(await evaluate('document.activeElement.getAttribute("aria-controls")'),'printerAddressPopover');
    await addressOpen();await input('#printerAddressHost','192.168.1.31');await input('#printerAddressPort','3001');await button('Save');
    await evaluate("document.querySelector('#printerAddressPopover').getAnimations().forEach(a=>a.finish())");
    assert.equal(await evaluate('window.glyphPrinterTest.calls().length'),calls);
  });
  // Returning to a saved endpoint preserves its snapshot but requires a fresh read before writes.
  await button('Read'); await waitFor('!document.querySelector(".printerConfig .modal__close").disabled');
  await check('outside click cancels the draft and keeps the clicked input focus', async () => {
    await addressOpen();await input('#printerAddressHost','192.168.1.99');
    const point=await evaluate("(()=>{const r=document.querySelector('.printerConfig__search').getBoundingClientRect();return {x:Math.round(r.left+8),y:Math.round(r.top+r.height/2)}})()");
    window.webContents.sendInputEvent({type:'mouseMove',...point});window.webContents.sendInputEvent({type:'mouseDown',...point,button:'left',clickCount:1});window.webContents.sendInputEvent({type:'mouseUp',...point,button:'left',clickCount:1});await delay(70);
    assert.equal(await evaluate("document.querySelector('.printerConfig__endpointEdit').getAttribute('aria-expanded')"),'false');assert.equal(await evaluate("document.activeElement.classList.contains('printerConfig__search')"),true);
    await evaluate("document.querySelector('#printerAddressPopover').getAnimations().forEach(a=>a.finish())");
    await addressOpen();assert.equal(await evaluate("document.querySelector('#printerAddressHost').value"),'192.168.1.31');
    await evaluate("document.querySelector('.printerConfig__endpointEdit').click()");await evaluate("document.querySelector('#printerAddressPopover').getAnimations().forEach(a=>a.finish())");
  });
  await check('popover remains inside the dialog across themes, resizing, zoom and rapid toggles', async () => {
    for(const width of [1440,480,360])for(const theme of ['light','dark']){
      window.setContentSize(width,width===480?560:950);await evaluate('setUiTheme('+JSON.stringify(theme)+',{force:true});setUiLanguage("ru",{force:true})');await addressOpen();await input('#printerAddressHost','255.255.255.255');await input('#printerAddressPort','65535');await delay(180);assert.equal(await evaluate('document.documentElement.dataset.theme'),theme);assert.equal(await evaluate("getComputedStyle(document.querySelector('#printerAddressPopover')).opacity"),'1');
      const b=await evaluate("(()=>{const r=document.querySelector('#printerAddressPopover').getBoundingClientRect(),c=document.querySelector('.printerConfig').getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,card:[c.left,c.right,c.top,c.bottom],overflow:document.querySelector('.printerConfig').scrollWidth-document.querySelector('.printerConfig').clientWidth}})()");
      assert.ok(b.left>=b.card[0] && b.right<=b.card[1] && b.top>=b.card[2] && b.bottom<=b.card[3] && b.overflow===0,JSON.stringify(b));
      fs.writeFileSync(path.join(output,label+'-address-'+width+'-'+theme+'.png'),(await window.webContents.capturePage()).toPNG());await addressClose();
    }
    await addressOpen();window.setContentSize(480,560);await delay(80);assert.equal(await evaluate("(()=>{const r=document.querySelector('#printerAddressPopover').getBoundingClientRect();return r.right<=innerWidth && r.bottom<=innerHeight})()"),true);window.webContents.setZoomFactor(1.25);await delay(150);const zoomBounds=await evaluate("(()=>{const r=document.querySelector('#printerAddressPopover').getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight}})()");assert.ok(zoomBounds.left>=0&&zoomBounds.right<=zoomBounds.width&&zoomBounds.top>=0&&zoomBounds.bottom<=zoomBounds.height,JSON.stringify(zoomBounds));await addressClose();window.webContents.setZoomFactor(1);
    for(let i=0;i<3;i++){await addressOpen();await addressClose();}
    await addressOpen();await input('#printerAddressHost','192.168.1.88');await evaluate("document.querySelector('.printerConfig .modal__close').click()");await waitFor("!document.querySelector('.printerConfig')");await evaluate("document.querySelector('#btnPrinterConfig').click()");await waitFor("!!document.querySelector('.printerConfig')");
    assert.equal(await evaluate("document.querySelector('.printerConfig__endpointEdit').getAttribute('aria-expanded')"),'false');await addressOpen();assert.equal(await evaluate("document.querySelector('#printerAddressHost').value"),'192.168.1.31');await addressClose();window.setContentSize(1440,1000);await evaluate('setUiLanguage("en",{force:true});setUiTheme("light",{force:true})');await delay(50);
  });
  await check('same names in distinct branches keep independent selection and drafts', async () => {
    await selectPath(['System','TCPIP','IPAddress']);await input('#printerParamValue', '192.168.1.32');
    await selectPath(['System','TCPIP','IOReset','IPAddress']);assert.equal(await evaluate('document.querySelector("#printerParamValue").value'), '0.0.0.0');
    await input('#printerParamValue', '001');await pendingCount(2);
    await selectPath(['System','TCPIP','IPAddress']);assert.equal(await evaluate('document.querySelector("#printerParamValue").value'), '192.168.1.32');
    assert.equal(await callCount('apply'), 0);
  });
  await check('filter retains selected editor, draft and caret when rows disappear', async () => {
    await input('.printerConfig__search', 'ReadOnly');
    assert.equal(await evaluate('document.querySelector("#printerParamValue").value'), '192.168.1.32');
    assert.equal(await evaluate('document.querySelectorAll(".printerConfig__row").length'), 1);
    assert.equal(await evaluate('Array.from(document.querySelectorAll(".printerConfig__editor > p")).some(e=>/hidden by the current view|скрыт текущим|local edits are preserved|локальные правки сохранены/i.test(e.textContent))'),false);
    await input('.printerConfig__search', '');await toggleChanges();
    assert.equal(await evaluate('document.querySelectorAll(".printerConfig__row").length'), 2);
    await evaluate('document.querySelector("#printerParamValue").focus();document.querySelector("#printerParamValue").setSelectionRange(3,3)');
    await input('#printerParamValue', '192.168.1.31');await pendingCount(1);
    assert.equal(await evaluate('document.activeElement.id'), 'printerParamValue');
    assert.equal(await evaluate('document.querySelectorAll(".printerConfig__row").length'), 1);
    await toggleChanges();
  });
  await check('collapse, filter autoexpansion, keyboard and local edits do not send writes', async () => {
    await evaluate(group('System') + '.click()');assert.equal(await evaluate('document.querySelectorAll(".printerConfig__row").length'), 0);
    await input('.printerConfig__search', '0.0.0.0');assert.equal(await evaluate('document.querySelectorAll(".printerConfig__row").length'), 1);
    await input('.printerConfig__search', '');assert.equal(await evaluate('document.querySelectorAll(".printerConfig__row").length'), 0);
    await evaluate(group('System') + '.focus()');await key('Right');
    assert.equal(await evaluate('document.querySelectorAll(".printerConfig__row").length'), 9);
    await key('Down');assert.equal(await evaluate('document.activeElement.querySelector(".printerConfig__rowName").textContent'), 'TCPIP');
    await key('Right');await key('Enter');
    assert.equal(await evaluate('document.querySelector("#printerParamValue").value'), '192.168.1.31');
    await button('Discard edits');await pendingCount(0);assert.equal(await callCount('apply'), 0);
  });
  await check('live settings footer stays fixed through local edits, reset, discard and floating review', async () => {
    const calls=await evaluate('JSON.stringify(window.glyphPrinterTest.calls())'),cases=[];
    for(const width of [1440,360])for(const theme of ['light','dark'])for(const language of ['ru','en']){
      const context=width+'/'+theme+'/'+language;
      window.setContentSize(width,1000);await evaluate('setUiTheme('+JSON.stringify(theme)+');setUiLanguage('+JSON.stringify(language)+',{force:true})');await input('.printerConfig__search','');await selectPath(['System','TCPIP','Raw']);await delay(80);
      const clean=await footerGeometry();await pendingCount(0);assert.equal(clean.count.button,false);
      await evaluate('document.querySelector(".printerConfig__fileMenu summary").click()');await waitFor('document.querySelector("#printerConfigFileMenu").matches(":popover-open")');assert.equal(await evaluate('!!document.querySelector("#printerConfigFileMenu button[aria-controls=printerChangeReview]")'),false);await key('Escape');
      await input('#printerParamValue',' 0002 ');await pendingCount(1);const dirty=await footerGeometry();assertFooterStable(clean,dirty,context+' first edit');
      await reviewChanges();const review=await footerGeometry();assertFooterStable(clean,review,context+' review');assert.equal(await evaluate('getComputedStyle(document.querySelector("#printerChangeReview")).position'),'absolute');await key('Escape');assert.equal(await evaluate('!!document.querySelector(".printerConfig")&&!document.querySelector("#printerChangeReview")'),true);
      await selectPath(['System','TCPIP','IPAddress']);await input('#printerParamValue','192.168.1.32');await selectPath(['System','TCPIP','Raw']);await pendingCount(2);const two=await footerGeometry();assertFooterStable(clean,two,context+' second edit');
      await evaluate('document.querySelector(".printerConfig__revert").click()');await pendingCount(1);const reset=await footerGeometry();assertFooterStable(clean,reset,context+' icon reset');
      await button(language==='ru'?'Отменить изменения':'Discard edits');await pendingCount(0);const discarded=await footerGeometry();assertFooterStable(clean,discarded,context+' discard');
      cases.push({width,theme,language,clean,dirty,review,two,reset,discarded});
      if(theme==='light'&&language==='ru'){await input('#printerParamValue',' 0002 ');await delay(260);fs.writeFileSync(path.join(output,label+'-footer-live-'+width+'.png'),(await window.webContents.capturePage()).toPNG());await button('Отменить изменения');}
    }
    assert.equal(await evaluate('JSON.stringify(window.glyphPrinterTest.calls())'),calls,'editing and review do not read or write the printer');fs.writeFileSync(path.join(output,label+'-footer-live.json'),JSON.stringify(cases,null,2));window.setContentSize(1440,1000);await evaluate('setUiTheme("light");setUiLanguage("en",{force:true})');await input('.printerConfig__search','');
  });
  await check('empty strings, leading zeros and whitespace survive edit, copy and reopen', async () => {
    await selectPath(['System','TCPIP','Empty']);assert.equal(await evaluate('document.querySelector("#printerParamValue").value'), '');
    await selectPath(['System','TCPIP','Raw']);assert.equal(await evaluate('document.querySelector("#printerParamValue").value'), ' 001 ');
    await input('#printerParamValue', ' 0002 ');const saved = await downloadBackup('raw.xml');assert.ok(saved.includes('> 0002 </Str>'));assert.equal(await callCount('apply'), 0);
    await importBackup(saved, 'raw.xml');await selectPath(['System','TCPIP','Raw']);assert.equal(await evaluate('document.querySelector("#printerParamValue").value'), ' 0002 ');
    await selectSource('printer');await button('Discard edits');
  });
  await check('schema enum reuses Glyph select, keyboard and menu survive local rendering', async () => {
    const language = '<Language><StateType id="Encoder"><S id="0" t="Quadrature"/><S id="1" t="Single Phase"/></StateType></Language>';
    await evaluate('(()=>{const i=document.querySelectorAll(".printerConfig input[type=file][accept*=xml]")[1],d=new DataTransfer();d.items.add(new File([' + JSON.stringify(language) + '],"language.xml"));i.files=d.files;i.dispatchEvent(new Event("change",{bubbles:true}));})()');
    await selectPath(['System','TCPIP','EncoderMode']);await waitFor('!!document.querySelector("#printerParamValue + .customSelect__button")');
    await evaluate('document.querySelector("#printerParamValue + .customSelect__button").focus()');await key('Down');await key('Down');await key('Return');
    assert.equal(await evaluate('document.querySelector("#printerParamValue").value'), '1');await pendingCount(1);
    await evaluate('document.querySelector("#printerParamValue + .customSelect__button").click()');
    assert.equal(await evaluate('document.querySelector("#customSelectMenu").hidden'), false);
    await evaluate('document.querySelector(".printerConfig__changesFilter").click()');
    assert.equal(await evaluate('document.querySelector("#customSelectMenu").hidden'), false);
    await delay(220);fs.writeFileSync(path.join(output,label+'-enum-menu.png'),(await window.webContents.capturePage()).toPNG());
    await key('Escape');assert.equal(await evaluate('!!document.querySelector(".printerConfig")'), true);
    await toggleChanges();await button('Discard edits');
  });
  await check('metadata keeps readonly and unknown controls disabled; multiline values retained', async () => {
    await selectPath(['System','TCPIP','ReadOnly']);assert.equal(await evaluate('document.querySelector("#printerParamValue").disabled'), true);
    await selectPath(['System','TCPIP','Start']);assert.equal(await evaluate('document.querySelector("#printerParamValue").disabled'), true);
    await selectPath(['System','TCPIP','Multiline']);assert.equal(await evaluate('document.querySelector("#printerParamValue").tagName'), 'TEXTAREA');
    await selectPath(['System','TCPIP','Raw']);assert.equal(await evaluate('document.querySelector("#printerParamValue").tagName'), 'INPUT');
  });
  await check('parameter editor keeps only useful labels and an accessible icon reset beside every field type', async () => {
    const calls=await evaluate('JSON.stringify(window.glyphPrinterTest.calls())');
    const cases=[];
    for(const width of [1200,360])for(const theme of ['light','dark'])for(const uiLanguage of ['ru','en']){
      window.setContentSize(width,1000);await evaluate('setUiTheme('+JSON.stringify(theme)+');setUiLanguage('+JSON.stringify(uiLanguage)+',{force:true})');await delay(100);
      await input('.printerConfig__search','');
      if(await evaluate('document.querySelector(".printerConfig__changesFilter").getAttribute("aria-pressed")==="true"'))await toggleChanges();
      for(const name of ['Raw','EncoderMode','Multiline','ReadOnly']){
        await selectPath(['System','TCPIP',name]);
        await evaluate('document.querySelector(".printerConfig__editor").scrollIntoView({block:"nearest"})');
        // This snapshot checks final field geometry; button resize animation has its own timeline checks.
        await evaluate('(()=>{const card=document.querySelector(".printerConfig");void card.offsetHeight;card.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect.getComputedTiming().endTime)).forEach(a=>a.finish());})()');
        const geometry=await evaluate('(()=>{const editor=document.querySelector(".printerConfig__editor"),input=document.querySelector("#printerParamValue"),control=input._customSelectButton||input,revert=Array.from(editor.querySelectorAll("button")).find(button=>button.getAttribute("aria-label")==='+JSON.stringify(uiLanguage==='ru'?'Вернуть исходное':'Revert local edit')+'),r=control.getBoundingClientRect(),b=revert.getBoundingClientRect(),constraints=editor.querySelector("#printerParamConstraints"),state=editor.querySelector(".printerConfig__parameterState"),card=editor.closest(".printerConfig");return {kind:input.tagName,value:input.value,field:{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height},reset:{left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height,disabled:revert.disabled,label:revert.getAttribute("aria-label"),title:revert.title,text:revert.textContent.trim(),icons:revert.querySelectorAll("img,svg").length},source:editor.querySelector("[data-printer-value]").previousElementSibling?.textContent||editor.querySelector("[data-printer-value]").parentElement.querySelector("dt").textContent,caption:!!editor.querySelector(".printerConfig__editorCaption"),sendHint:!!editor.querySelector("#printerParamSendHint"),constraints:constraints?{text:constraints.textContent,size:getComputedStyle(constraints).fontSize}:null,stateSize:getComputedStyle(state).fontSize,described:Array.from(editor.querySelectorAll("[aria-describedby]")).flatMap(node=>(node.getAttribute("aria-describedby")||"").split(/\\s+/).filter(Boolean)).map(id=>({id,present:!!document.getElementById(id)})),overflow:card.scrollWidth-card.clientWidth};})()');
        const context=width+'/'+theme+'/'+uiLanguage+'/'+name;
        if(geometry.overflow){const overflow=await evaluate(`(()=>{const card=document.querySelector('.printerConfig'),r=card.getBoundingClientRect();return {card:{left:r.left,right:r.right,width:r.width,clientWidth:card.clientWidth,scrollWidth:card.scrollWidth},nodes:Array.from(card.querySelectorAll('*')).map(e=>{const b=e.getBoundingClientRect(),s=getComputedStyle(e);return {tag:e.tagName,class:e.className,text:e.textContent.trim().slice(0,100),left:b.left,right:b.right,width:b.width,clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,whiteSpace:s.whiteSpace,display:s.display,flex:s.flex,minWidth:s.minWidth,maxWidth:s.maxWidth,padding:s.padding}}).filter(e=>e.right>r.right-1||e.left<r.left+1||e.scrollWidth>e.clientWidth+1)}})()`);fs.writeFileSync(path.join(output,label+'-overflow.json'),JSON.stringify({context,geometry,overflow},null,2));await delay(260);fs.writeFileSync(path.join(output,label+'-overflow.png'),(await window.webContents.capturePage()).toPNG());}
        assert.equal(geometry.caption,false,context+' redundant caption removed');assert.equal(geometry.sendHint,false,context+' permanent send hint removed');
        assert.equal(geometry.source,uiLanguage==='ru'?'Значение в принтере':'Value in printer',context+' printer value label');
        assert.ok(geometry.described.every(item=>item.present)&&geometry.described.every(item=>item.id!=='printerParamSendHint'),context+' field has no orphaned descriptions: '+JSON.stringify(geometry.described));
        assert.equal(geometry.reset.text,'',context+' reset is icon only');assert.equal(geometry.reset.icons,1,context+' reset reuses the application icon');assert.equal(geometry.reset.title,geometry.reset.label,context+' reset has an accessible name and tooltip');
        assert.ok(Math.abs(geometry.reset.width-44)<1&&Math.abs(geometry.reset.height-44)<1&&geometry.field.width>40&&geometry.reset.left>=geometry.field.right&&Math.abs(geometry.reset.top-geometry.field.top)<1&&geometry.overflow===0,context+' reset follows the field: '+JSON.stringify(geometry));
        if(geometry.kind!=='TEXTAREA')assert.ok(Math.abs(geometry.field.height-geometry.reset.height)<1,context+' field and reset have equal height');
        if(geometry.constraints){assert.equal(geometry.constraints.size,geometry.stateSize,context+' constraints match the state text');assert.equal(geometry.constraints.size,'13px',context+' metadata uses the common size');}
        if(name==='EncoderMode')assert.ok(geometry.constraints.text.includes('1'),context+' maximum remains visible');
        if(name==='ReadOnly')assert.equal(geometry.reset.disabled,true,context+' read-only values cannot be reset');
        else {
          assert.equal(geometry.reset.disabled,true,context+' unchanged value starts with disabled reset');
          if(name==='EncoderMode')await evaluate('document.querySelector("#printerParamValue")._customSelectButton.click();document.querySelector("#customSelectMenu .customSelectOption[aria-selected=false]").click()');
          else await input('#printerParamValue',geometry.value+(name==='Multiline'?'\nThird':' changed'));
          await waitFor('!Array.from(document.querySelectorAll(".printerConfig__editor button")).find(button=>button.getAttribute("aria-label")==='+JSON.stringify(geometry.reset.label)+').disabled');
          await evaluate('Array.from(document.querySelectorAll(".printerConfig__editor button")).find(button=>button.getAttribute("aria-label")==='+JSON.stringify(geometry.reset.label)+').focus({preventScroll:true})');
          window.webContents.sendInputEvent({type:'keyDown',keyCode:'Enter'});window.webContents.sendInputEvent({type:'char',keyCode:'\r'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Enter'});
          await waitFor('document.querySelector("#printerParamValue").value==='+JSON.stringify(geometry.value));
          assert.equal(await evaluate('Array.from(document.querySelectorAll(".printerConfig__editor button")).find(button=>button.getAttribute("aria-label")==='+JSON.stringify(geometry.reset.label)+').disabled'),true,context+' keyboard reset returns to the original value');
        }
        cases.push({width,theme,language:uiLanguage,name,geometry});
        if(name==='EncoderMode'&&uiLanguage==='ru'){
          await delay(260);const suffix=width+'-'+theme;
          fs.writeFileSync(path.join(output,label+'-parameter-editor-'+suffix+'.png'),(await window.webContents.capturePage()).toPNG());
          if(width===360){
            await evaluate('document.querySelector(".printerConfig__valueMeta").scrollIntoView({block:"nearest"})');await delay(260);
            const visible=await evaluate('(()=>{const editor=document.querySelector(".printerConfig__editor").getBoundingClientRect(),field=document.querySelector("#printerParamValue")._customSelectButton.getBoundingClientRect(),reset=document.querySelector(".printerConfig__revert").getBoundingClientRect(),meta=document.querySelector(".printerConfig__valueMeta").getBoundingClientRect();return {rowVisible:field.top>=editor.top-.5&&reset.top>=editor.top-.5&&field.bottom<=editor.bottom+.5&&reset.bottom<=editor.bottom+.5,metaVisible:meta.bottom<=editor.bottom+.5}})()');
            assert.ok(visible.rowVisible&&visible.metaVisible,'narrow editor exposes field, reset and metadata by ordinary scrolling: '+JSON.stringify(visible));
            fs.writeFileSync(path.join(output,label+'-parameter-editor-'+suffix+'-control.png'),(await window.webContents.capturePage()).toPNG());
          }
        }
      }
    }
    assert.equal(await evaluate('JSON.stringify(window.glyphPrinterTest.calls())'),calls,'local resets never contact the printer');
    fs.writeFileSync(path.join(output,label+'-parameter-editor.json'),JSON.stringify(cases,null,2));
    window.setContentSize(1440,1000);await evaluate('setUiTheme("light");setUiLanguage("en",{force:true})');await input('.printerConfig__search','');await selectPath(['System','TCPIP','Raw']);await pendingCount(0);
  });
  await check('explicit apply sends only the selected full path and verifies the snapshot', async () => {
    await selectPath(['System','TCPIP','IOReset','IPAddress']);await input('#printerParamValue', '10.0.0.1');await reviewChanges();
    assert.ok(await evaluate('!!document.querySelector(".printerConfig__review")'));
    await button('Apply changes to printer');await waitFor('document.querySelector(".printerConfig__footerState strong").dataset.pendingCount==="0"');
    const calls = await evaluate('window.glyphPrinterTest.calls()');assert.deepEqual(calls.at(-1).request.changes, [{path:['System','TCPIP','IOReset','IPAddress'],type:'Str',value:'10.0.0.1',previousValue:'0.0.0.0'}]);
    assert.equal(await evaluate('document.querySelector("[data-printer-value]").textContent'), '10.0.0.1');
  });
  await check('failed and partial applies retain drafts and block repeated write', async () => {
    await input('#printerParamValue', '10.0.0.2');await evaluate('window.glyphPrinterTest.setFailure("apply","offline")');
    await button('Apply changes to printer');await waitFor('document.querySelector(".printerConfig > .printerConfig__settingsError [role=alert]")?.textContent.includes("offline")');await pendingCount(1);
    fs.writeFileSync(path.join(output,label+'-error.png'),(await window.webContents.capturePage()).toPNG());
    assert.equal(await evaluate(applyButton + '.disabled'), true);assert.equal(await evaluate('document.querySelector("#printerParamValue").value'), '10.0.0.2');
    await evaluate('window.glyphPrinterTest.setFailure("apply",null)');await button('Read');await waitFor('!!document.querySelector(".printerConfig__replace")');
    await button('Cancel');await pendingCount(1);await button('Read');await button('Replace and discard edits');await waitFor('document.querySelector(".printerConfig__footerState strong").dataset.pendingCount==="0"');
    await input('#printerParamValue', '10.0.0.3');await evaluate('window.glyphPrinterTest.setPartial(true)');await button('Apply changes to printer');
    await waitFor('document.querySelector(".printerConfig__settingsError [role=alert]")?.textContent.includes("every change")');await pendingCount(1);
    assert.equal(await evaluate(applyButton + '.disabled'), true);await button('Discard edits');await evaluate('window.glyphPrinterTest.setPartial(false)');
  });
  const physical = fs.readFileSync(path.join(root,'research/clarityconfig-20261024/live/configuration-3001.xml'),'utf8');
  await check('real 185-parameter fixture exports intact through fake bridge only', async () => {
    await evaluate('window.glyphPrinterTest.setSnapshot(' + JSON.stringify(physical) + ')');await button('Read');
    await waitFor('document.querySelectorAll(".printerConfig__row").length===185');
    const saved = await downloadBackup('real.xml');assert.equal(saved, physical.replace(/(<\?xml[^?]*encoding\s*=\s*)["'][^"']+["']/i, '$1"UTF-8"'));
    const writes = await callCount('apply');await selectParam('DefaultImageFontSize');
    assert.equal(await evaluate('document.querySelector("#printerParamValue").disabled'), false);
    const originalValue=await evaluate('document.querySelector("#printerParamValue").value');
    await input('#printerParamValue',originalValue==='8'?'9':'8');
    const numberControl=await evaluate('(()=>{const input=document.querySelector("#printerParamValue"),reset=Array.from(document.querySelectorAll(".printerConfig__editor button")).find(button=>button.getAttribute("aria-label")==="Revert local edit"),a=input.getBoundingClientRect(),b=reset.getBoundingClientRect();return {kind:input.tagName,disabled:reset.disabled,text:reset.textContent.trim(),left:b.left,inputRight:a.right,aligned:Math.abs(a.top-b.top)<1,height:a.height,resetHeight:b.height}})()');
    assert.ok(numberControl.kind==='INPUT'&&!numberControl.disabled&&numberControl.text===''&&numberControl.left>=numberControl.inputRight&&numberControl.aligned&&numberControl.height===numberControl.resetHeight,JSON.stringify(numberControl));
    await button('Revert local edit');await pendingCount(0);assert.equal(await evaluate('document.querySelector("#printerParamValue").value'),originalValue);
    await input('.printerConfig__search', '');assert.equal(await callCount('apply'), writes);
  });
  await check('selection and focus bounds exclude indentation and keep the value edge aligned', async () => {
    for (const path of [['System','TCPIP','DCP'], ['System','TCPIP','IPAddress'], ['System','TCPIP','IOReset','IPAddress']]) {
      await selectPath(path);
      const bounds = await evaluate('(()=>{const row=document.querySelector(".printerConfig__row.is-selected"),tree=row.closest(".printerConfig__tree"),name=row.querySelector(".printerConfig__rowName");row.focus({preventScroll:true});const r=row.getBoundingClientRect(),t=tree.getBoundingClientRect(),n=name.getBoundingClientRect();return {inset:r.left-t.left,textInset:n.left-r.left,right:r.right,treeRight:t.right,focus:document.activeElement===row,marker:getComputedStyle(row,"::before").left};})()');
      assert.equal(bounds.inset,(path.length-1)*12+22);assert.equal(bounds.textInset,10);
      assert.equal(bounds.right,bounds.treeRight);assert.equal(bounds.marker,'0px');assert.equal(bounds.focus,true);
    }
    fs.writeFileSync(path.join(output,label+'-selection-bounds.png'),(await window.webContents.capturePage()).toPNG());
  });
  await check('taking an XML value stages the same full path without an implicit write', async () => {
    const altered = await evaluate('(()=>{const d=new DOMParser().parseFromString('+JSON.stringify(physical)+',"application/xml");const p=Array.from(d.getElementsByTagName("Num")).find(e=>e.getAttribute("id")==="DefaultImageFontSize");p.textContent=p.textContent==="8"?"9":"8";return new XMLSerializer().serializeToString(d)})()');
    await importBackup(altered, 'restore.xml');await selectParam('DefaultImageFontSize');
    const writes = await callCount('apply'), reads = await callCount('read');
    const saved = await evaluate('document.querySelector("#printerParamValue").value');
    await button('Take value from backup');await waitFor('document.querySelector(".printerConfig__footerState strong").dataset.pendingCount==="1"');
    assert.equal(await callCount('apply'), writes);assert.equal(await callCount('read'), reads + 1);
    assert.equal(await evaluate('document.querySelector("#printerParamValue").value'), saved);
    await button('Revert local edit');await pendingCount(0);await input('.printerConfig__search', '');
  });
  await check('busy read blocks duplicate activation and preserves the selected full key', async () => {
    const reads = await callCount('read');await delay(250);await evaluate('window.glyphPrinterTest.setLatency(600)');
    const idle = await evaluate(`(()=>{const button=document.querySelector('.printerConfig__refresh'),r=button.getBoundingClientRect();return {width:r.width,height:r.height,text:button.textContent.trim(),label:button.getAttribute('aria-label'),title:button.title};})()`);
    assert.equal(idle.text,'');assert.equal(idle.label,'Read settings');assert.equal(idle.title,idle.label);
    await button('Read');await evaluate('document.querySelector("#printerConnectionForm").requestSubmit()');
    const loading=await evaluate(`(()=>{const button=document.querySelector('.printerConfig__refresh'),r=button.getBoundingClientRect();return {width:r.width,height:r.height,text:button.textContent.trim(),label:button.getAttribute('aria-label'),title:button.title,sizingAnimations:button.getAnimations().filter(a=>a.effect.getKeyframes().some(f=>f.width||f.height)).length};})()`);
    assert.deepEqual(loading,{...idle,sizingAnimations:0},'icon-only refresh retains its accessible label and geometry while reading');
    const spin=await evaluate(`(()=>{const icon=document.querySelector('.printerConfig__refresh .printerConfig__icon'),animation=icon.getAnimations()[0];if(animation)animation.currentTime=200;return {busy:document.querySelector('.printerConfig__refresh').getAttribute('aria-busy'),name:getComputedStyle(icon).animationName,transform:getComputedStyle(icon).transform};})()`);
    assert.equal(spin.busy,'true');assert.equal(spin.name,'printerConfigRefreshSpin');assert.notEqual(spin.transform,'none');
    assert.equal(await evaluate('document.querySelector(".printerConfig .modal__close").disabled'), true);
    fs.writeFileSync(path.join(output,label+'-loading.png'),(await window.webContents.capturePage()).toPNG());
    await waitFor('!document.querySelector(".printerConfig .modal__close").disabled');
    assert.equal(await callCount('read'), reads + 1);await evaluate('window.glyphPrinterTest.setLatency(0)');
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".printerConfig__refresh .printerConfig__icon")).animationName'),'none');
    const restored=await evaluate(`(()=>{const button=document.querySelector('.printerConfig__refresh'),r=button.getBoundingClientRect();return {width:r.width,height:r.height,text:button.textContent.trim(),label:button.getAttribute('aria-label'),title:button.title};})()`);
    assert.deepEqual(restored,idle);
  });
  await check('reduced motion keeps the icon-only refresh fixed and stops spinner animation', async () => {
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await addressOpen();assert.equal(await evaluate("document.querySelector('#printerAddressPopover').getAnimations().length"),0);await key('Escape');assert.equal(await evaluate("document.querySelector('#printerAddressPopover').matches(':popover-open')"),false);
    await evaluate('window.glyphPrinterTest.setLatency(300)');await button('Read');
    assert.equal(await evaluate('document.querySelector(".printerConfig__refresh").getAnimations().filter(a=>a.effect.getKeyframes().some(f=>f.width||f.height)).length'),0);
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".printerConfig__refresh .printerConfig__icon")).animationName'),'none');
    await waitFor('!document.querySelector(".printerConfig .modal__close").disabled');
    await evaluate('window.glyphPrinterTest.setLatency(0)');
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});
  });
  for (const width of [1440,1000,720,480,360]) for (const theme of ['light','dark']) {
    await check('responsive hierarchy '+width+'px '+theme, async () => {
      window.setContentSize(width,width===720?560:900);await evaluate('setUiTheme('+JSON.stringify(theme)+');setUiLanguage("ru",{force:true})');await delay(180);
      const m = await evaluate('(()=>{const c=document.querySelector(".printerConfig"),r=c.getBoundingClientRect(),w=document.querySelector(".printerConfig__workspace").getBoundingClientRect(),p=document.querySelector(".printerConfig__parameters").getBoundingClientRect(),e=document.querySelector(".printerConfig__editor").getBoundingClientRect(),f=document.querySelector(".printerConfig__footer").getBoundingClientRect(),h=document.querySelector("#printerConfigTitle").getBoundingClientRect();return {left:r.left,right:r.right,bottom:r.bottom,footer:f.bottom,width:innerWidth,height:innerHeight,overflow:c.scrollWidth-c.clientWidth,side:p.right<=e.left,stack:e.top>=p.bottom,workspace:w.height,titleTop:h.top,cardTop:r.top}})()');
      assert.ok(m.left>=0&&m.right<=m.width&&m.bottom<=m.height&&m.footer<=m.bottom&&m.overflow===0,JSON.stringify(m));assert.ok(width>720?m.side:m.stack,JSON.stringify(m));
      await evaluate('document.querySelector(".printerConfig__fileMenu summary").click()');await waitFor('document.querySelector("#printerConfigFileMenu").matches(":popover-open")');
      const menuBounds=await evaluate("(()=>{const r=document.querySelector('#printerConfigFileMenu').getBoundingClientRect(),a=document.querySelector('.printerConfig__refresh').getBoundingClientRect(),b=document.querySelector('.printerConfig__fileMenu summary').getBoundingClientRect(),f=document.querySelector('.printerConfig__changesFilter').getBoundingClientRect(),s=document.querySelector('.printerConfig__searchField').getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight,gap:b.left-a.right,centers:Math.abs((a.top+a.bottom)/2-(b.top+b.bottom)/2),filterHeight:f.height,searchHeight:s.height}})()");
      assert.ok(menuBounds.left>=0&&menuBounds.right<=menuBounds.width&&menuBounds.top>=0&&menuBounds.bottom<=menuBounds.height&&Math.abs(menuBounds.gap-8)<1&&menuBounds.centers<1&&menuBounds.filterHeight===menuBounds.searchHeight,JSON.stringify(menuBounds));
      await delay(80);fs.writeFileSync(path.join(output,label+'-menu-'+width+'-'+theme+'.png'),(await window.webContents.capturePage()).toPNG());await key('Escape');
      assert.ok(m.workspace>100,JSON.stringify(m));fs.writeFileSync(path.join(output,label+'-'+width+'-'+theme+'.png'),(await window.webContents.capturePage()).toPNG());
      assert.ok(m.titleTop>=m.cardTop, 'title must stay visible after resizing or restoring focus');
    });
  }
  await check('menu and changes filter fit at 125 percent zoom and reduced motion', async () => {
    window.webContents.setZoomFactor(1.25);await delay(180);await evaluate('document.querySelector(".printerConfig__fileMenu summary").click()');await waitFor('document.querySelector("#printerConfigFileMenu").matches(":popover-open")');
    const bounds=await evaluate("(()=>{const m=document.querySelector('#printerConfigFileMenu').getBoundingClientRect(),f=document.querySelector('.printerConfig__changesFilter').getBoundingClientRect(),s=document.querySelector('.printerConfig__searchField').getBoundingClientRect();return {left:m.left,right:m.right,top:m.top,bottom:m.bottom,width:innerWidth,height:innerHeight,stack:f.top>=s.bottom,filterRight:f.right,searchRight:s.right}})()");
    assert.ok(bounds.left>=0&&bounds.right<=bounds.width&&bounds.top>=0&&bounds.bottom<=bounds.height&&bounds.stack&&Math.abs(bounds.filterRight-bounds.searchRight)<1,JSON.stringify(bounds));await key('Escape');
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.printerConfig__changesFilter')).transitionDuration"),'0s');
    const calls=await evaluate('window.glyphPrinterTest.calls().length');await toggleChanges();await toggleChanges();assert.equal(await evaluate('window.glyphPrinterTest.calls().length'),calls);
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});window.webContents.setZoomFactor(1);
  });
  await check('XML-only browser uses the same hierarchy and saves raw values without a device bridge', async () => {
    window.destroy();
    const browserPreload = path.join(profile, 'browser-preload.cjs');
    fs.writeFileSync(browserPreload,fs.readFileSync(preload,'utf8').replace("exposeInMainWorld('glyphPrinter',", "exposeInMainWorld('unusedPrinterMock',"));
    window = new BrowserWindow({show:false,width:1100,height:900,webPreferences:{preload:browserPreload,sandbox:true,contextIsolation:true}});
    window.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
    await window.loadURL(url);await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__');
    await evaluate('setUiLanguage("en",{force:true});document.querySelector("#btnPrinterConfig").click()');
    await waitFor('!!document.querySelector(".printerConfig")');assert.equal(await evaluate('!!document.querySelector(".printerConfig__connection")'), false);
    await importBackup(xml,'browser.xml');await selectParam('Raw');await input('#printerParamValue',' 0003 ');
    const saved=await downloadBackup('browser-edited.xml');assert.ok(saved.includes('> 0003 </Str>'));
    assert.equal(await callCount('apply'),0);assert.equal(await callCount('read'),0);
  });
  assert.deepEqual(errors,[]);fs.writeFileSync(path.join(output,label+'.json'),JSON.stringify({checks:results,calls:await evaluate('window.glyphPrinterTest.calls()')},null,2));console.log(JSON.stringify({passed:results.length,output}));
  window.destroy();
}
app.whenReady().then(run).then(()=>{fonts.dispose();app.exit(0);}, error=>{console.error(error.stack);fs.writeFileSync(path.join(output,label+'-failure.json'),JSON.stringify({error:error.stack,checks:results},null,2));fonts.dispose();app.exit(1);});
