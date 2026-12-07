// Real renderer in an isolated profile; no printer or native save operations.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const manual = process.argv.includes('--manual');
const web = process.argv.find(value => value.startsWith('--web='))?.slice(6);
const archive = process.argv.find(value => value.startsWith('--archive='))?.slice(10);
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: !manual, stdio: 'inherit', timeout: manual ? undefined : 180000 });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const fonts = createFontRendererService();
const output = path.join(__dirname, 'output/focus-visibility');
const label = web ? 'source' : archive ? 'packaged' : 'protected';
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(os.tmpdir(), 'glyph-focus-visibility-' + process.pid));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
let window;
const checks = [], errors = [];
const evaluate = source => window.webContents.executeJavaScript(source, true);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(source) {
  for (let i = 0; i < 400; i++) { if (await evaluate(source)) return; await delay(25); }
  throw new Error('Timed out: ' + source);
}
async function test(name, run) { await run(); checks.push(name); console.log('PASS ' + name); }
async function click(selector) { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await delay(60); }
async function key(keyCode, modifiers = []) {
  keyCode = keyCode.replace(/^Arrow/, '');
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  if (keyCode === 'Enter') window.webContents.sendInputEvent({ type: 'char', keyCode: '\r', modifiers });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await delay(60);
}
async function point(selector) {
  return evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
}
async function move(selector) {
  await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...await point(selector) });
}
async function mouseClick(selector, button = 'left', clickCount = 1) {
  const position = await point(selector);
  for (let count = 1; count <= clickCount; count++) {
    await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...position, button, clickCount: count });
    await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', ...position, button, clickCount: count });
  }
  await delay(70);
}
async function screenshot(name) { await delay(180); fs.writeFileSync(path.join(output, `${label}-${name}.png`), (await window.webContents.capturePage()).toPNG()); }
const tabSelector = index => `.templateTab:nth-child(${index + 1})`;
const titleSelector = index => tabSelector(index) + ' .templateTab__title';
const tooltipVisible = `!!document.querySelector('#templateTabTooltip:not(.hidden)')`;
const menuVisible = `!elTemplateTabMenu.classList.contains('hidden')`;
const documentProof = `JSON.stringify({snapshot:snapshotState(),fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo,dirty:getActiveTemplateTab().isDirty,id:getActiveTemplateTab().id})`;
app.whenReady().then(async () => {
  ipcMain.handle('glyph:list-fonts', () => createFontCatalogService().list());
  ipcMain.handle('glyph:render-font', (_event, request) => fonts.render(request));
  ipcMain.handle('glyph:get-log-info', () => null); ipcMain.handle('glyph:flush-logs', () => null); ipcMain.on('glyph:log', () => {});
  ipcMain.on('glyph:get-system-tick-count', e => { e.returnValue = Math.trunc(os.uptime() * 1000) >>> 0; });
  protocol.handle('glyph', request => {
    const relative = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '') || 'index.html';
    const assetRoot = archive ? path.join(path.resolve(archive), 'dist') : path.join(root, 'dist');
    const target = path.resolve(assetRoot, relative);
    if (!target.startsWith(assetRoot + path.sep)) throw new Error('Invalid asset path');
    return net.fetch(pathToFileURL(target).toString());
  });
  window = new BrowserWindow({ title: 'Glyph Focus QA', show: manual, width: 1500, height: 950, webPreferences: { preload: path.join(root, 'electron/preload.cjs'), sandbox: true, contextIsolation: true, offscreen: !manual, backgroundThrottling: false } });
  window.webContents.on('console-message', event => { if (event.level === 'error' || event.level === 3) errors.push(event.message); });
  await window.loadURL(web || 'glyph://app/index.html');
  window.webContents.focus(); window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready');
  await evaluate(`setUiLanguage('ru',{force:true});setUiTheme('light');loadXml(buildEmptyTemplateXml('DataFlex 6330(53mm)','Continuous',32,24));
    state.fields=['Alpha','Beta','Hidden'].map((name,i)=>createBaseField({name,printed:i<2,value:'Test',geom:{x:200,y:200+i*500,w:1000,h:300}}));
    state.fieldByName=new Map(state.fields.map(f=>[f.name,f]));renderAll();true`);
  await waitFor('nativeTextPreviewPending.size===0');
  await evaluate(`pushHistory(true);markActiveTemplateTabSaved('Focus QA');document.title='Glyph Focus QA';true`);
  if (manual) { window.show();window.focus();console.log('Manual QA window ready; isolated profile.'); return; }

  const controls=['#btnNewTemplate','#btnToggleFieldSearch','#btnCollapseLeftPanel','#btnInspectorCollapse','#btnInspectorAppSettings','#btnPrinterConfig','.templateTab__activate','.inspectorSection__toggle','.listItem__select','.listItem__menu','.fieldFilter__button','#zoomOut'];
  const before = await evaluate(documentProof);
  for(const selector of controls) {
    await test(`pointer then Escape has no ring: ${selector}`,async()=>{
      await mouseClick(selector); await key('Escape'); await delay(250);
      const active=await evaluate(`(()=>{const a=document.activeElement,s=getComputedStyle(a);return {tag:a.tagName,id:a.id,outline:s.outlineStyle,width:s.outlineWidth,marked:a.hasAttribute('data-pointer-focus')}})()`);
      // Search opens a genuine text editor; Escape closes/clears it through its
      // existing handler. Other controls keep DOM focus without a mouse ring.
      assert.ok(active.outline==='none'||active.width==='0px',JSON.stringify(active));
      await key('Tab');
      assert.equal(await evaluate(`document.activeElement.hasAttribute('data-pointer-focus')`),false);
      // Restore panel layouts/search without changing document content.
      await evaluate(`closeNewTemplateModal();closeInspectorAppSettings({restoreFocus:false});closeInspectorObjectMenu({restoreFocus:false});setLeftPanelSearchOpen(false,{restoreFocus:false});leftPanelCollapsedPreference=false;inspectorCollapsedPreference=false;applyLeftPanelCollapsedState();applyInspectorCollapsedState();true`);
      await delay(300);
    });
  }
  await test('Tab, arrows and Escape keep keyboard interaction without a ring',async()=>{
    await mouseClick('#zoomOut'); await key('Tab');
    const focus=await evaluate(`({id:document.activeElement.id,outline:getComputedStyle(document.activeElement).outlineStyle,width:getComputedStyle(document.activeElement).outlineWidth})`);
    assert.equal(focus.id,'zoomRange');assert.equal(focus.outline,'none',JSON.stringify(focus));
    const value=await evaluate(`Number(document.activeElement.value)`);
    await key('Right');assert.ok(await evaluate(`Number(document.activeElement.value)`)>value);
    assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineStyle`),'none');
    await key('Escape');assert.equal(await evaluate(`document.activeElement.id`),focus.id);
    assert.equal(await evaluate(`document.activeElement.hasAttribute('data-pointer-focus')`),false);
    await screenshot('keyboard');
  });
  await test('mouse and keyboard menus navigate and return focus without rings',async()=>{
    await mouseClick('#btnTemplateTabsMenu'); await key('Escape');
    assert.equal(await evaluate(`document.activeElement.id`),'btnTemplateTabsMenu');
    assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineStyle`),'none');
    await key('Enter');
    assert.equal(await evaluate(`!elTemplateTabMenu.classList.contains('hidden')`),true);
    await key('Down');assert.equal(await evaluate(`document.activeElement.dataset.templateTabAction`),'close');
    assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineStyle`),'none');
    await key('Home');assert.equal(await evaluate(`document.activeElement.dataset.templateTabAction`),'rename');
    await key('End');assert.equal(await evaluate(`document.activeElement.dataset.templateTabAction`),'close-all');
    assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineStyle`),'none');
    await key('Escape');
    assert.equal(await evaluate(`document.activeElement.id`),'btnTemplateTabsMenu');
    assert.equal(await evaluate(`document.activeElement.hasAttribute('data-pointer-focus')`),false);
    assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineStyle`),'none');
  });
  await test('text editors retain focus styling and Escape cancellation',async()=>{
    await mouseClick('.templateTab__title','left',2);
    assert.equal(await evaluate(`document.activeElement.className`),'templateTab__rename');
    assert.equal(await evaluate(`document.activeElement.hasAttribute('data-no-focus-ring')`),false);
    assert.equal(await evaluate(`document.activeElement.hasAttribute('data-pointer-focus')`),false);
    assert.notEqual(await evaluate(`getComputedStyle(document.activeElement).outlineStyle`),'none');
    await key('Escape');assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineStyle`),'none');
  });
  for(const theme of ['light','dark']) {
    await evaluate(`setUiTheme('${theme}');true`);
    await mouseClick('.listItem__select'); await key('Escape');
    assert.equal(await evaluate(`getComputedStyle(document.activeElement).outlineStyle`),'none');
    await screenshot('pointer-'+theme);
  }
  await test('focus changes preserve XML, history, dirty and active document',async()=>{
    const first=JSON.parse(before),last=JSON.parse(await evaluate(documentProof));
    // Selection is intentionally changed by the object-row click.
    for(const proof of [first,last]){const snapshot=JSON.parse(proof.snapshot);delete snapshot.selectedName;delete snapshot.selectedNames;proof.snapshot=JSON.stringify(snapshot);}
    assert.deepEqual(last,first);
  });
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(output,label+'.json'),JSON.stringify({checks,errors},null,2));
  console.log(JSON.stringify({label,passed:checks.length,output}));fonts.dispose();app.exit(0);
}).catch(error=>{console.error(error.stack);fonts.dispose();app.exit(1);});
