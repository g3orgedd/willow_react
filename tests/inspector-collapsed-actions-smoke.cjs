// Real Glyph renderer, isolated profile and font bridge; no printer operations.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const web = process.argv.find(value => value.startsWith('--web='))?.slice(6);
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const r = require('node:child_process').spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, stdio: 'inherit', timeout: 180000 });
  if (r.error) throw r.error;
  process.exit(r.status ?? 1);
}
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const fonts = createFontRendererService();
const label = web ? 'web' : 'protected';
const output = path.join(__dirname, 'output', 'inspector-collapsed-actions');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(os.tmpdir(), 'glyph-inspector-collapsed-actions-' + process.pid));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
let window;
const results = [], errors = [];
const evaluate = source => window.webContents.executeJavaScript(source, true);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(source) { for (let i = 0; i < 400; i++) { if (await evaluate(source)) return; await delay(25); } throw new Error('Timed out: ' + source); }
async function click(selector) { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await delay(40); }
async function key(keyCode, modifiers = []) {
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers }); await delay(60);
}
async function test(name, run) { await run(); results.push(name); console.log('PASS ' + name); }
async function screenshot(name) { await delay(200); fs.writeFileSync(path.join(output, label + '-' + name + '.png'), (await window.webContents.capturePage()).toPNG()); }
app.whenReady().then(async () => {
  ipcMain.handle('glyph:list-fonts', () => createFontCatalogService().list());
  ipcMain.handle('glyph:render-font', (_event, request) => fonts.render(request));
  ipcMain.handle('glyph:get-log-info', () => null); ipcMain.handle('glyph:flush-logs', () => null); ipcMain.on('glyph:log', () => {});
  ipcMain.on('glyph:get-system-tick-count', e => { e.returnValue = Math.trunc(os.uptime() * 1000) >>> 0; });
  protocol.handle('glyph', request => {
    const relative = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '') || 'index.html';
    const target = path.resolve(root, 'dist', relative);
    if (!target.startsWith(path.join(root, 'dist') + path.sep)) throw new Error('Invalid asset path');
    return net.fetch(pathToFileURL(target).toString());
  });
  window = new BrowserWindow({ show: false, width: 1500, height: 1000, webPreferences: { preload: path.join(root, 'electron/preload.cjs'), sandbox: true, contextIsolation: true, offscreen: true, backgroundThrottling: false } });
  window.webContents.on('console-message', e => { if (e.level === 'error') { errors.push(e.message); console.error(e.message); } });
  await window.loadURL(web || 'glyph://app/index.html');
  window.webContents.focus(); window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready');
  await evaluate(`loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53.33,75));
    state.fields=[['Alpha',true],['ALPHA-Two',true],['Beta',true],['AlphaHidden',false]].map(([name,printed],index)=>createBaseField({name,printed,value:'content-only-token',geom:{x:mmToInternal(printed?2:60),y:mmToInternal(2+index*7),w:mmToInternal(20),h:getClarisoftTextFieldHeightInternal(10)}}));
    state.fieldByName=new Map(state.fields.map(f=>[f.name,f]));setSelectedNames(['Alpha']);activeFieldFilter='printed';renderAll();true`);
  await waitFor('nativeTextPreviewPending.size===0'); await delay(150);
  await evaluate('pushHistory(true);markActiveTemplateTabSaved("search-test.ciff");true');
  const before = await evaluate('({snapshot:snapshotState(),fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo.length,redo:history.redo.length,dirty:getActiveTemplateTab().isDirty,selected:state.selectedName})');
  await evaluate(`globalThis.compactSettings=document.getElementById('btnInspectorAppSettingsCollapsed');globalThis.compactObjectMenu=document.getElementById('btnInspectorObjectMenuCollapsed');true`);
  async function sampleCollapse(actions) {
    return evaluate(`(async()=>{
      const inputs=Array.from(document.querySelectorAll('#inspectorBody .input'));${actions};const samples=[],start=performance.now();
      do{
        const panel=elInspectorPanel;
        const icons=[document.getElementById('inspectorCollapsedActions'),document.getElementById('inspectorCollapsedEditors')];
        const arrowStyle=getComputedStyle(elBtnInspectorExpand);
        const body=document.getElementById('inspectorBody'),bodyStyle=getComputedStyle(body),field=body.querySelector('.input').getBoundingClientRect();
        samples.push({width:panel.getBoundingClientRect().width,collapsed:panel.dataset.collapsed==='true',ready:panel.classList.contains('inspector--compactReady'),
          bodyOpacity:Number(bodyStyle.opacity),bodyVisible:bodyStyle.visibility==='visible'&&Number(bodyStyle.opacity)>0,
          bodyInert:body.inert,fieldX:field.x,fieldY:field.y,fieldWidth:field.width,
          sameFields:inputs.every((node,i)=>body.querySelectorAll('.input')[i]===node),
          arrowOpacity:Number(arrowStyle.opacity),leftOpacity:Number(getComputedStyle(elBtnExpandLeftPanel).opacity),
          arrowX:elBtnInspectorExpand.getBoundingClientRect().x,settingsX:compactSettings.getBoundingClientRect().x,
          controlsOpacity:Number(getComputedStyle(icons[0]).opacity),
          headerStable:elBtnInspectorAppSettings.parentElement.classList.contains('inspectorHeader__actions'),
          arrowVisible:arrowStyle.visibility==='visible'&&Number(arrowStyle.opacity)>0,
          visible:icons.some(e=>e.getClientRects().length&&getComputedStyle(e).visibility==='visible'&&Number(getComputedStyle(e).opacity)>0)});
        await new Promise(requestAnimationFrame);
      }while(performance.now()-start<550);
      return samples;
    })()`);
  }
  await test('arrow animates like the left panel while extra icons wait for the width transition', async()=>{
    const transitions=await evaluate(`['btnInspectorCollapse','btnCollapseLeftPanel','btnInspectorExpand','btnExpandLeftPanel'].map(id=>{const s=getComputedStyle(document.getElementById(id));return [s.transitionProperty,s.transitionDuration,s.transitionTimingFunction]})`);
    assert.deepEqual(transitions[0],transitions[1],'expanded arrow buttons share interaction transitions');
    assert.deepEqual(transitions[2],transitions[3],'compact arrow buttons share reveal transitions');
    const samples=await sampleCollapse('setInspectorCollapsed(true);setLeftPanelCollapsed(true,{focus:false})');
    assert.ok(samples.some(s=>s.width>60),'the normal width animation was sampled');
    assert.ok(samples.some(s=>s.width>60&&s.arrowVisible),'the arrow is visible during collapse');
    assert.ok(samples.every(s=>Math.abs(s.arrowOpacity-s.leftOpacity)<0.15),'both arrows share reveal timing');
    assert.ok(samples.every(s=>!s.visible||s.width<=53),JSON.stringify(samples));
    assert.ok(samples.every(s=>s.headerStable),'header controls never move between containers');
    assert.ok(Math.max(...samples.map(s=>s.arrowX))-Math.min(...samples.map(s=>s.arrowX))<0.5,'arrow stays anchored to the right edge');
    assert.ok(Math.max(...samples.map(s=>s.settingsX))-Math.min(...samples.map(s=>s.settingsX))<0.5,'compact controls stay anchored');
    assert.ok(samples.some(s=>s.controlsOpacity>0&&s.controlsOpacity<1),'compact controls fade in instead of popping');
    assert.ok(samples.at(-1).ready&&samples.at(-1).visible);
    const expanded=await sampleCollapse('setInspectorCollapsed(false);setLeftPanelCollapsed(false,{focus:false})');
    assert.ok(expanded.every(s=>Math.abs(s.arrowOpacity-s.leftOpacity)<0.15),'both arrows share fade-out timing');
    assert.ok(expanded.some(s=>s.controlsOpacity>0&&s.controlsOpacity<1),'compact controls fade out');
    assert.ok(Math.max(...expanded.map(s=>s.settingsX))-Math.min(...expanded.map(s=>s.settingsX))<0.5,'controls do not jump during expansion');
  });
  await test('inspector fields fade out and reveal only at full width without rebuilding or moving',async()=>{
    const scroll=await evaluate(`const body=document.getElementById('inspectorBody');body.scrollTop=100;body.scrollTop`);
    const collapsed=await sampleCollapse('setInspectorCollapsed(true)');
    assert.ok(collapsed.some(s=>s.bodyOpacity>0&&s.bodyOpacity<1));
    assert.ok(collapsed.every(s=>s.bodyInert&&s.sameFields));
    assert.equal(collapsed.at(-1).bodyOpacity,0);
    const expanded=await sampleCollapse('setInspectorCollapsed(false)');
    assert.ok(expanded.every(s=>!s.bodyVisible||s.width>=287),JSON.stringify(expanded));
    assert.ok(expanded.some(s=>s.bodyOpacity>0&&s.bodyOpacity<1));
    assert.ok(expanded.every(s=>s.sameFields));
    assert.ok(expanded.at(-1).bodyOpacity===1&&!expanded.at(-1).bodyInert);
    assert.ok(Math.max(...expanded.map(s=>s.fieldX))-Math.min(...expanded.map(s=>s.fieldX))<0.5);
    assert.ok(Math.max(...expanded.map(s=>s.fieldY))-Math.min(...expanded.map(s=>s.fieldY))<0.5);
    assert.ok(Math.max(...expanded.map(s=>s.fieldWidth))-Math.min(...expanded.map(s=>s.fieldWidth))<0.5);
    assert.equal(await evaluate(`document.getElementById('inspectorBody').scrollTop`),scroll);
    assert.equal(await evaluate(`document.querySelector('#inspectorBody .input').focus({preventScroll:true});document.activeElement===document.querySelector('#inspectorBody .input')`),true);
    await evaluate(`document.getElementById('inspectorBody').scrollTop=0;true`);
  });
  await test('rapid collapse reversals cannot reveal stale compact controls', async()=>{
    const cancelled=await sampleCollapse('setInspectorCollapsed(true);setTimeout(()=>setInspectorCollapsed(false),40)');
    assert.ok(cancelled.every(s=>!s.ready&&!s.visible));
    assert.ok(cancelled.at(-1).bodyOpacity===1&&!cancelled.at(-1).bodyInert);
    const reversed=await sampleCollapse('setInspectorCollapsed(true);setTimeout(()=>setInspectorCollapsed(false),40);setTimeout(()=>setInspectorCollapsed(true),80)');
    assert.ok(reversed.every(s=>!s.visible||(s.collapsed&&s.width<=53)),JSON.stringify(reversed));
    assert.ok(reversed.at(-1).ready&&reversed.at(-1).visible);
    assert.ok(reversed.at(-1).bodyOpacity===0&&reversed.at(-1).bodyInert);
    await evaluate('setInspectorCollapsed(false)');await delay(350);
  });
  await test('reduced motion reveals controls immediately without a timing delay', async()=>{
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    const result=await evaluate(`setInspectorCollapsed(true);({ready:elInspectorPanel.classList.contains('inspector--compactReady'),width:elInspectorPanel.getBoundingClientRect().width,hidden:document.getElementById('inspectorCollapsedActions').inert})`);
    assert.ok(result.ready&&result.width<=53&&!result.hidden,JSON.stringify(result));
    await evaluate('setInspectorCollapsed(false)');
    assert.equal(await evaluate(`!document.getElementById('inspectorBody').inert && getComputedStyle(document.getElementById('inspectorBody')).opacity==='1'`),true);
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});await delay(100);
  });
  await test('collapse exposes compact controls without moving the header buttons', async () => {
    await click('#btnInspectorCollapse');await delay(300);
    assert.equal(await evaluate(`document.activeElement===elBtnInspectorExpand && elInspectorExpanded.inert && !document.querySelector('#inspectorCollapsedActions').inert`),true);
    for(const id of ['btnInspectorAppSettingsCollapsed','btnInspectorObjectMenuCollapsed']) {
      assert.equal(await evaluate(`document.querySelectorAll('#${id}').length===1 && document.querySelector('#${id}').parentElement.id==='inspectorCollapsedActions'`),true);
    }
    const bounds=await evaluate(`(()=>{const panel=elInspectorPanel.getBoundingClientRect();const settings=compactSettings.getBoundingClientRect();const menu=compactObjectMenu.getBoundingClientRect();const arrow=elBtnInspectorExpand.getBoundingClientRect();return settings.left>=panel.left && settings.right<=panel.right && menu.bottom<=panel.bottom && menu.top>=settings.bottom && settings.top>=arrow.bottom && settings.top<=arrow.bottom+8 && !document.querySelector('#inspectorCollapsedLabel')})()`);
    assert.equal(bounds,true);await screenshot('light');
  });
  await test('settings opens from the compact button and Escape returns focus to it', async () => {
    await click('#btnInspectorAppSettingsCollapsed');
    assert.equal(await evaluate(`!elInspectorAppSettings.classList.contains('hidden') && document.activeElement===elInspectorAppSettings`),true);
    await key('Escape');
    assert.equal(await evaluate(`elInspectorAppSettings.classList.contains('hidden') && document.activeElement===compactSettings`),true);
  });
  await test('object actions open without expanding the panel and restore focus', async () => {
    await click('#btnInspectorObjectMenuCollapsed');
    assert.equal(await evaluate(`!elInspectorObjectMenu.classList.contains('hidden') && elInspectorPanel.dataset.collapsed==='true' && compactObjectMenu.getAttribute('aria-expanded')==='true'`),true);
    const fits=await evaluate(`(()=>{const r=elInspectorObjectMenu.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight})()`);assert.equal(fits,true);
    await key('Escape');assert.equal(await evaluate('document.activeElement===compactObjectMenu'),true);
    await evaluate(`setUiTheme('dark')`);await screenshot('dark');
  });
  await test('native pointer clicks toggle compact menus without closing and reopening them', async()=>{
    for(const [button,modal] of [['btnInspectorAppSettingsCollapsed','inspectorAppSettings'],['btnInspectorObjectMenuCollapsed','inspectorObjectMenu']]){
      const point=await evaluate(`(()=>{const r=document.getElementById('${button}').getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
      for(const hidden of [false,true]){
        window.webContents.sendInputEvent({type:'mouseMove',...point});
        window.webContents.sendInputEvent({type:'mouseDown',...point,button:'left',clickCount:1});
        window.webContents.sendInputEvent({type:'mouseUp',...point,button:'left',clickCount:1});await delay(60);
        assert.equal(await evaluate(`document.getElementById('${modal}').classList.contains('hidden')`),hidden);
      }
    }
  });
  await test('clearing selection hides only the object menu; expansion restores header order', async () => {
    await evaluate('setSelectedNames([]);renderAll();true');
    assert.equal(await evaluate(`elBtnInspectorObjectMenu.classList.contains('hidden') && !elBtnInspectorAppSettings.classList.contains('hidden')`),true);
    await click('#btnInspectorAppSettingsCollapsed');await click('#btnInspectorExpand');await delay(300);
    assert.equal(await evaluate(`elInspectorAppSettings.classList.contains('hidden')`),true);
    assert.deepEqual(await evaluate(`Array.from(document.querySelector('.inspectorHeader__actions').children).map(e=>e.id)`),['btnInspectorAppSettings','btnInspectorObjectMenu','btnInspectorCollapse']);
    assert.equal(await evaluate(`document.querySelector('#inspectorCollapsedActions').inert && document.activeElement===elBtnInspectorCollapse`),true);
    await evaluate(`setSelectedNames(['Alpha']);renderAll();true`);
  });
  await test('narrow viewports return controls to the mobile header and preserve collapse preference', async () => {
    await click('#btnInspectorCollapse');await click('#btnInspectorObjectMenuCollapsed');window.setContentSize(480,900);await delay(350);
    assert.equal(await evaluate(`elInspectorObjectMenu.classList.contains('hidden')`),true);
    assert.equal(await evaluate(`elInspectorPanel.dataset.collapsed==='false' && elBtnInspectorAppSettings.parentElement.classList.contains('inspectorHeader__actions')`),true);
    await click('#mobilePanelMenuToggle');await click('#btnInspectorAppSettings');
    assert.equal(await evaluate(`!elInspectorAppSettings.classList.contains('hidden')`),true);await key('Escape');
    await click('#mobilePanelMenuClose');window.setContentSize(1500,900);await delay(350);
    assert.equal(await evaluate(`elInspectorPanel.dataset.collapsed==='true' && compactSettings.parentElement.id==='inspectorCollapsedActions'`),true);
  });
  await test('bottom editor shortcuts fit the rail and open the existing dialogs', async () => {
    const editors=await evaluate(`Array.from(document.querySelectorAll('[data-inspector-editor-target]')).map(b=>{const r=b.getBoundingClientRect(),p=elInspectorPanel.getBoundingClientRect();return{id:b.id,disabled:b.disabled,visible:!b.closest('[inert]'),fits:r.left>=p.left&&r.right<=p.right&&r.bottom<=p.bottom,height:r.height,radius:getComputedStyle(b).borderRadius,label:b.getAttribute('aria-label')}})`);
    assert.equal(editors.length,3);assert.ok(editors.every(b=>b.visible&&b.fits&&b.height===36&&b.radius==='12px'&&b.label));
    assert.deepEqual(editors.map(b=>b.disabled),[false,false,false]);
    for(const [button,modal] of [['btnOpenOffsetsEditorCollapsed','offsetsEditorModal'],['btnOpenHiddenFieldsEditorCollapsed','hiddenFieldsEditorModal']]){
      await click('#'+button);assert.equal(await evaluate(`!document.querySelector('#${modal}').classList.contains('hidden') && elInspectorPanel.dataset.collapsed==='true'`),true);
      await key('Escape');assert.equal(await evaluate(`document.querySelector('#${modal}').classList.contains('hidden')`),true);
    }
    await click('#btnOpenDataMatrixEditorCollapsed');
    assert.equal(await evaluate(`!elDataMatrixEditorModal.classList.contains('hidden') && !elDmEmpty.classList.contains('hidden') && elDmPanel.classList.contains('hidden')`),true);
    await key('Escape');
    await evaluate(`setSelectedNames([]);renderAll();true`);
    await click('#btnOpenDataMatrixEditorCollapsed');
    assert.equal(await evaluate(`!elDataMatrixEditorModal.classList.contains('hidden') && !elDmEmpty.classList.contains('hidden')`),true);
    await key('Escape');await evaluate(`setSelectedNames(['Alpha']);renderAll();true`);
    await evaluate(`setUiLanguage('ru',{force:true})`);
    assert.equal(await evaluate(`document.querySelector('#btnOpenOffsetsEditorCollapsed').getAttribute('aria-label')`),'Редактор смещения даты');
    await screenshot('editors-ru');
  });
  await test('controls do not modify the document or undo history', async () => {
    const after=await evaluate('({snapshot:snapshotState(),fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo.length,redo:history.redo.length,dirty:getActiveTemplateTab().isDirty,selected:state.selectedName})');
    assert.deepEqual(after,before);
  });
  await test('DataMatrix shortcut enables for a single selected DataMatrix and opens its profile', async () => {
    const buffer=fs.readFileSync(path.join(root,'tests/fixtures/ciff/22x22_reference_270days.ciff'));
    const xml=buffer[0]===255&&buffer[1]===254?buffer.toString('utf16le'):buffer.toString('utf8');
    await evaluate(`loadXml(${JSON.stringify(xml)});setSelectedNames([state.fields.find(f=>f.fldType==='Barcode'&&f.barcode?.dataMatrix).name]);renderAll();true`);
    await waitFor('nativeTextPreviewPending.size===0');
    assert.equal(await evaluate(`document.querySelector('#btnOpenDataMatrixEditorCollapsed').disabled`),false);
    await click('#btnOpenDataMatrixEditorCollapsed');
    assert.equal(await evaluate(`!elDataMatrixEditorModal.classList.contains('hidden')`),true);await key('Escape');
    for(const selection of ['[]',`[state.fields.find(f=>f.fldType!=='Barcode').name]`]){
      await evaluate(`setSelectedNames(${selection});renderAll();true`);
      const unchanged=await evaluate('({fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo.length,redo:history.redo.length,dirty:getActiveTemplateTab().isDirty})');
      await click('#btnOpenDataMatrixEditorCollapsed');
      assert.equal(await evaluate(`!elDataMatrixEditorModal.classList.contains('hidden') && !elDmPanel.classList.contains('hidden') && state.selectedName===state.fields.find(f=>f.fldType==='Barcode'&&f.barcode?.dataMatrix).name`),true);
      assert.deepEqual(await evaluate('({fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo.length,redo:history.redo.length,dirty:getActiveTemplateTab().isDirty})'),unchanged);
      await key('Escape');
    }
    await screenshot('editors-datamatrix');
    await click('#btnInspectorExpand');await delay(300);
    assert.equal(await evaluate(`document.querySelector('#inspectorCollapsedEditors').inert && document.querySelector('#btnOpenDataMatrixEditor').parentElement.classList.contains('inspectorActionList')`),true);
    await click('#btnInspectorCollapse');
  });
  await test('DataMatrix shortcut remains enabled without a template and explains the requirement', async () => {
    await evaluate('state.xmlDoc=null;syncInspectorShell([]);true');
    assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('[data-inspector-editor-target]')).map(b=>b.disabled)`),[true,true,false]);
    await click('#btnOpenDataMatrixEditorCollapsed');
    assert.equal(await evaluate(`!elNotificationModal.classList.contains('hidden')`),true);
  });
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(output,label+'.json'),JSON.stringify({checks:results,errors},null,2));
  console.log(JSON.stringify({label,passed:results.length,output}));fonts.dispose();app.exit(0);
}).catch(error=>{console.error(error.stack);fs.writeFileSync(path.join(output,label+'-failure.json'),JSON.stringify({checks:results,error:error.stack},null,2));fonts.dispose();app.exit(1);});
