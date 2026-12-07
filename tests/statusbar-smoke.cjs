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
const output = path.join(__dirname, 'output', 'statusbar');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(os.tmpdir(), 'glyph-statusbar-' + process.pid));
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
  const text = id => evaluate(`document.getElementById(${JSON.stringify(id)}).textContent`);
  await test('single selection uses stable groups and two-decimal model geometry', async()=>{
    assert.equal(await text('statusSummary'),'Alpha');
    const geometry=await evaluate(`(()=>{const f=state.fields[0];return [f.geom.x,f.geom.y,f.geom.w,f.geom.h].map(v=>(v/100).toFixed(2))})()`);
    assert.deepEqual(await evaluate(`['statusX','statusY','statusWidth','statusHeight'].map(id=>document.getElementById(id).textContent)`),geometry);
    assert.equal(await evaluate(`document.querySelector('.statusbar').getBoundingClientRect().height`),34);
    assert.equal(await text('statusCursorX'),'—');
  });
  await test('pointer updates only cursor values without rebuilding status nodes', async()=>{
    const result=await evaluate(`(()=>{const bar=document.querySelector('.statusbar'),nodes=Array.from(bar.querySelectorAll('*'));const observer=new MutationObserver(()=>{});observer.observe(bar,{subtree:true,childList:true,attributes:true,characterData:true});for(let i=0;i<500;i++)updateStatusCursor({x:-i/7,y:i/3});const records=observer.takeRecords();observer.disconnect();const same=nodes.every((node,i)=>node===bar.querySelectorAll('*')[i]);return {same,count:records.length,onlyCursor:records.every(r=>['statusCursorX','statusCursorY'].includes(r.target.id))}})()`);
    assert.ok(result.same&&result.onlyCursor&&result.count>0,JSON.stringify(result));
    await evaluate('updateStatusCursor({x:-12.345,y:28})');assert.equal(await text('statusCursorX'),'-12.35');assert.equal(await text('statusCursorY'),'28.00');
  });
  await test('Konva pointer coordinates preserve negative values and world transforms', async()=>{
    await evaluate(`setZoom(150);stage.position({x:20,y:20});const r=elCanvasHost.getBoundingClientRect();stage.setPointersPositions({clientX:r.left+1,clientY:r.top+8});stage.fire('mousemove');true`);
    const expected=await evaluate(`[(1-20)/(MM_TO_PX_BASE*1.5),(8-20)/(MM_TO_PX_BASE*1.5)].map(v=>v.toFixed(2))`);
    assert.deepEqual([await text('statusCursorX'),await text('statusCursorY')],expected);
    await evaluate('setZoom(100);true');
  });
  await test('empty, multiple and mixed selections do not show one arbitrary object geometry',async()=>{
    await evaluate('setSelectedNames([]);renderAll();true');assert.equal(await text('statusSummary'),'No object selected');
    assert.equal(await evaluate(`document.getElementById('statusPosition').hidden&&document.getElementById('statusSize').hidden`),true);
    await evaluate(`setSelectedNames(['Alpha','Beta']);renderAll();true`);
    assert.equal(await text('statusSummary'),'2 objects selected');assert.equal(await evaluate(`document.getElementById('statusPosition').hidden&&!document.getElementById('statusSize').hidden`),true);
    await evaluate(`setSelectedNames(['Alpha','AlphaHidden']);renderAll();true`);assert.equal(await evaluate(`document.getElementById('statusSize').hidden`),true);
    await evaluate(`setSelectedNames(['Alpha']);renderAll();true`);
  });
  await test('informational rendering preserves document contents, history, dirty flag and selection',async()=>{
    const after=await evaluate('({snapshot:snapshotState(),fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo.length,redo:history.redo.length,dirty:getActiveTemplateTab().isDirty,selected:state.selectedName})');assert.deepEqual(after,before);
  });
  await test('warning follows existing printable/hardware validation and ignores hidden sources',async()=>{
    await evaluate(`globalThis.statusOriginalX=state.fields[0].geom.x;state.fields[0].geom.x=10000;updatePrintableValidation();renderStatusSelection();true`);
    assert.equal(await evaluate(`!document.getElementById('statusWarning').hidden && (getInvalidPrintableFieldNames().includes('Alpha')||getInvalidHardwareFieldNames().includes('Alpha'))`),true);
    await evaluate('state.fields[0].printed=false;updatePrintableValidation();renderStatusSelection();true');assert.equal(await evaluate(`document.getElementById('statusWarning').hidden`),true);
    await evaluate('state.fields[0].printed=true;state.fields[0].geom.x=statusOriginalX;renderAll();true');assert.equal(await evaluate(`document.getElementById('statusWarning').hidden`),true);
  });
  await test('native drag handlers, geometry edits and Undo/Redo refresh the groups',async()=>{
    const oldX=await text('statusX');
    await evaluate(`const f=state.fields[0],g=f._konva;elToggleSnap.checked=false;g.fire('dragstart',{evt:{button:0}});g.position({x:mmToPx(4),y:mmToPx(4)});g.fire('dragmove');g.fire('dragend');true`);
    assert.equal(await text('statusX'),'4.00');await evaluate('undo();true');assert.equal(await text('statusX'),oldX);await evaluate('redo();true');assert.equal(await text('statusX'),'4.00');
    await evaluate('pushHistory();state.fields[0].geom.w+=100;renderAll();true');
    assert.equal(await text('statusWidth'),await evaluate('(state.fields[0].geom.w/100).toFixed(2)'));
    await evaluate('undo();true');
  });
  await test('native transform completion updates size and position without stale geometry',async()=>{
    await evaluate(`transformer.fire('transformstart');state.fields[0]._konva.scale({x:1.1,y:1.1});transformer.fire('transformend');true`);
    await waitFor('nativeTextPreviewPending.size===0');await delay(150);
    assert.deepEqual(await evaluate(`['statusX','statusY','statusWidth','statusHeight'].map(id=>document.getElementById(id).textContent)`),await evaluate(`['x','y','w','h'].map(k=>(state.fields[0].geom[k]/100).toFixed(2))`));
  });
  await test('deleting a field clears status and Undo restores the current selection',async()=>{
    await evaluate(`setSelectedNames(['Beta']);renderAll();deleteSelected();true`);
    assert.equal(await text('statusSummary'),'No object selected');assert.equal(await evaluate(`document.getElementById('statusPosition').hidden && !state.fieldByName.has('Beta')`),true);
    await evaluate('undo();true');await waitFor('nativeTextPreviewPending.size===0');assert.equal(await text('statusSummary'),'Beta');
    await evaluate(`setSelectedNames(['Alpha']);renderAll();true`);
  });
  await test('placement instructions preserve nodes and restore the selection after cancellation',async()=>{
    await evaluate(`beginCanvasPlacement({kind:'field',fldType:'Text',toolButtonId:'addFixedText'});true`);
    assert.equal(await text('statusSummary'),await evaluate(`t('placement.hint')`));
    await key('Escape');assert.equal(await text('statusSummary'),'Alpha');
  });
  await evaluate(`setUiLanguage('ru',{force:true});updateStatusCursor({x:28,y:0});true`);
  await screenshot('selection-ru-light');
  await evaluate(`state.fields[0].name='Очень длинное имя объекта — Long object name '.repeat(12);state.fieldByName=new Map(state.fields.map(f=>[f.name,f]));setSelectedNames([state.fields[0].name]);renderAll();true`);
  for(const width of [1500,1280,1120,960,480,360])for(const language of ['ru','en'])for(const theme of ['light','dark']){
    await test(`layout ${width}px ${language} ${theme}`,async()=>{
      window.setContentSize(width,900);await evaluate(`setUiLanguage('${language}',{force:true});setUiTheme('${theme}');updateStatusCursor({x:-12.34,y:28});true`);await delay(300);
      const layout=await evaluate(`(()=>{const bar=document.querySelector('.statusbar'),cursor=document.getElementById('statusRight'),name=document.getElementById('statusSummary');const b=bar.getBoundingClientRect(),c=cursor.getBoundingClientRect(),n=name.getBoundingClientRect();return {height:b.height,fits:bar.scrollWidth<=bar.clientWidth&&document.documentElement.scrollWidth<=innerWidth&&c.right<=b.right&&c.left>=b.left&&n.right<=c.left,ellipsis:getComputedStyle(name).textOverflow,title:name.title,summary:name.textContent,placeholder:document.getElementById('statusCursorX').textContent,unit:document.querySelector('.statusbar__cursor .statusbar__unit').textContent}})()`);
      assert.equal(layout.height,width<=960?28:34);assert.ok(layout.fits,JSON.stringify(layout));assert.equal(layout.ellipsis,'ellipsis');assert.equal(layout.title,layout.summary);
      assert.equal(layout.placeholder,language==='ru'?'-12,34':'-12.34');assert.equal(layout.unit,language==='ru'?'мм':'mm');
      await screenshot(`${width}-${language}-${theme}`);
    });
  }
  await test('opening, switching and closing tabs reset cursor and never retain stale object details',async()=>{
    window.setContentSize(1500,900);await delay(250);
    const first=await evaluate('getActiveTemplateTab().id');const firstName=await text('statusSummary');
    await evaluate(`createTemplateInNewTab(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53.33,75),'Status second');true`);
    assert.equal(await text('statusSummary'),await evaluate(`t('status.nothingSelected')`));assert.equal(await text('statusCursorX'),'—');
    await evaluate(`updateStatusCursor({x:88,y:44});switchTemplateTab(${JSON.stringify(first)});true`);await waitFor('nativeTextPreviewPending.size===0');
    assert.equal(await text('statusSummary'),firstName);assert.equal(await text('statusCursorX'),'—');
    await evaluate('closeTemplateTabs(tabsState.tabs.map(t=>t.id));true');
    assert.equal(await text('statusSummary'),await evaluate(`t('status.noTemplate')`));assert.equal(await text('statusCursorX'),'—');
    assert.equal(await evaluate(`document.getElementById('statusPosition').hidden&&document.getElementById('statusSize').hidden`),true);
  });
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(output,label+'.json'),JSON.stringify({checks:results,errors},null,2));console.log(JSON.stringify({label,passed:results.length,output}));fonts.dispose();app.exit(0);
}).catch(error=>{console.error(error.stack);fs.writeFileSync(path.join(output,label+'-failure.json'),JSON.stringify({checks:results,error:error.stack},null,2));fonts.dispose();app.exit(1);});
