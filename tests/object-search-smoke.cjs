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
const output = path.join(__dirname, 'output', 'object-search');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(os.tmpdir(), 'glyph-object-search-' + process.pid));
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
async function query(value) { await evaluate(`elSearch.value=${JSON.stringify(value)};elSearch.dispatchEvent(new Event('input',{bubbles:true}));true`); }
const names = () => evaluate('Array.from(elFieldsList.querySelectorAll(".listItem")).map(e=>e.dataset.fieldName)');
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
  async function sampleLeftPanel(actions) {
    return evaluate(`(async()=>{${actions};const samples=[],start=performance.now();do{
      const panel=elLeftPanel,controls=elLeftPanelCollapsedActions,arrow=elBtnExpandLeftPanel;
      const style=getComputedStyle(controls),arrowStyle=getComputedStyle(arrow);
      samples.push({width:panel.getBoundingClientRect().width,ready:panel.classList.contains('leftPanel--compactReady'),
        opacity:Number(style.opacity),visible:style.visibility==='visible'&&Number(style.opacity)>0,
        arrowVisible:arrowStyle.visibility==='visible'&&Number(arrowStyle.opacity)>0,
        arrowX:arrow.getBoundingClientRect().x,searchX:elBtnToggleFieldSearchCollapsed.getBoundingClientRect().x});
      await new Promise(requestAnimationFrame);
    }while(performance.now()-start<550);return samples})()`);
  }
  await test('left controls stay anchored and fade only after collapse, then fade out on expansion',async()=>{
    const samples=await sampleLeftPanel('setLeftPanelCollapsed(true)');
    assert.ok(samples.some(s=>s.width>60&&s.arrowVisible));
    assert.ok(samples.every(s=>!s.visible||s.width<=57),JSON.stringify(samples));
    assert.ok(samples.some(s=>s.opacity>0&&s.opacity<1));
    assert.ok(Math.max(...samples.map(s=>s.arrowX))-Math.min(...samples.map(s=>s.arrowX))<0.5);
    assert.ok(Math.max(...samples.map(s=>s.searchX))-Math.min(...samples.map(s=>s.searchX))<0.5);
    assert.ok(samples.at(-1).ready&&samples.at(-1).visible);
    await click('#btnAddObjectCollapsed');assert.equal(await evaluate(`!elLeftAddObjectPopover.classList.contains('hidden')`),true);await key('Escape');
    await click('#btnShowHiddenOnCanvasCollapsed');await click('#btnShowHiddenOnCanvasCollapsed');
    const expanded=await sampleLeftPanel('setLeftPanelCollapsed(false)');
    assert.ok(expanded.some(s=>s.opacity>0&&s.opacity<1));assert.equal(expanded.at(-1).visible,false);
    assert.ok(Math.max(...expanded.map(s=>s.searchX))-Math.min(...expanded.map(s=>s.searchX))<0.5);
  });
  await test('left panel reversals and simultaneous right collapse do not reveal stale controls',async()=>{
    const cancelled=await sampleLeftPanel('setLeftPanelCollapsed(true);setTimeout(()=>setLeftPanelCollapsed(false),40)');
    assert.ok(cancelled.every(s=>!s.ready&&!s.visible));
    const samples=await sampleLeftPanel('setLeftPanelCollapsed(true);setInspectorCollapsed(true);setTimeout(()=>setLeftPanelCollapsed(false),40);setTimeout(()=>setLeftPanelCollapsed(true),80)');
    assert.ok(samples.every(s=>!s.visible||s.width<=57));assert.ok(samples.at(-1).ready&&samples.at(-1).visible);
    await evaluate('setLeftPanelCollapsed(false);setInspectorCollapsed(false)');await delay(350);
  });
  await test('left reduced motion immediately exposes accessible compact buttons',async()=>{
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await evaluate(`setLeftPanelCollapsed(true);elLeftPanel.classList.contains('leftPanel--compactReady')&&!elLeftPanelCollapsedActions.inert&&elBtnToggleFieldSearchCollapsed.tabIndex===0`),true);
    await evaluate('setLeftPanelCollapsed(false)');
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});await delay(100);
  });
  async function sampleObjectList(actions) {
    return evaluate(`(async()=>{
      const original=Array.from(elFieldsList.children);${actions};const samples=[],start=performance.now();
      do{const style=getComputedStyle(elFieldsList),icon=elFieldsList.querySelector('.listItem__icon').getBoundingClientRect();
        samples.push({width:elLeftPanel.getBoundingClientRect().width,compact:elLeftPanel.classList.contains('leftPanel--compactList'),
          opacity:Number(style.opacity),inert:elFieldsList.inert,x:icon.x,y:icon.y,
          sameNodes:original.every((node,i)=>elFieldsList.children[i]===node)});
        await new Promise(requestAnimationFrame);
      }while(performance.now()-start<650);return samples;
    })()`);
  }
  function assertHiddenLayoutChange(samples) {
    assert.ok(samples.every(s=>s.sameNodes),'animation keeps the existing object rows');
    for(let i=1;i<samples.length;i++)if(samples[i].compact!==samples[i-1].compact){
      assert.ok(Math.min(samples[i].opacity,samples[i-1].opacity)<0.01,'row layout changes only in the hidden phase');
    }
  }
  await test('object rows fade out, switch layout while hidden, and fade in without icon jumps',async()=>{
    const collapsed=await sampleObjectList('setLeftPanelCollapsed(true)');assertHiddenLayoutChange(collapsed);
    assert.ok(collapsed.some(s=>s.opacity>0&&s.opacity<1&&s.inert));
    assert.ok(collapsed.some(s=>s.opacity>0&&s.opacity<1&&s.compact&&!s.inert));
    assert.ok(collapsed.every(s=>!s.compact||s.width<=57));
    assert.ok(collapsed.at(-1).compact&&!collapsed.at(-1).inert&&collapsed.at(-1).opacity===1);
    const expanded=await sampleObjectList('setLeftPanelCollapsed(false)');assertHiddenLayoutChange(expanded);
    const compactFrames=expanded.filter(s=>s.compact&&s.opacity>0);
    assert.ok(Math.max(...compactFrames.map(s=>s.x))-Math.min(...compactFrames.map(s=>s.x))<0.5);
    assert.ok(Math.max(...compactFrames.map(s=>s.y))-Math.min(...compactFrames.map(s=>s.y))<0.5);
    assert.ok(!expanded.at(-1).compact&&!expanded.at(-1).inert&&expanded.at(-1).opacity===1);
  });
  await test('object list transition handles rapid reversal and leaves selection actions usable',async()=>{
    const reversed=await sampleObjectList('setLeftPanelCollapsed(true);setTimeout(()=>setLeftPanelCollapsed(false),40);setTimeout(()=>setLeftPanelCollapsed(true),80)');
    assertHiddenLayoutChange(reversed);assert.ok(reversed.at(-1).compact&&!reversed.at(-1).inert);
    await click('#fieldsList [data-field-name="Beta"] .listItem__select');assert.equal(await evaluate('state.selectedName'),'Beta');
    await click('#fieldsList [data-field-name="Alpha"] .listItem__select');
    await evaluate('setLeftPanelCollapsed(false)');await delay(450);
    assert.equal(await evaluate(`!elFieldsList.inert&&!elLeftPanel.classList.contains('leftPanel--compactList')`),true);
  });
  await test('opening focuses the field, reveals no clear button and marks the existing trigger', async () => {
    await click('#btnToggleFieldSearch');
    assert.equal(await evaluate('leftPanelSearchOpen && document.activeElement===elSearch && elBtnCloseFieldSearch.hidden && elBtnCloseFieldSearch.tabIndex===-1'), true);
    assert.equal(await evaluate('elBtnToggleFieldSearch.getAttribute("aria-expanded")'), 'true');
    await screenshot('empty');
  });
  await test('filtering retains trimmed case-insensitive name-only matching and category counts', async () => {
    await query('  ALpHa  ');assert.deepEqual(await names(), ['Alpha','ALPHA-Two']);
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("[data-field-filter-count]")).map(e=>e.textContent)'), ['3','1']);
    await query('content-only-token');assert.deepEqual(await names(), []);
    assert.equal(await evaluate('elFieldsList.querySelector("[role=status]").textContent'), 'No objects found');
    await query('alpha');await click('[data-field-filter="hidden"]');assert.deepEqual(await names(), ['AlphaHidden']);
    await query('Beta');assert.equal(await evaluate('!!elFieldsList.querySelector("[role=status]")'), true);
    await click('[data-field-filter="printed"]');assert.deepEqual(await names(), ['Beta']);
  });
  await test('clear cross only clears, whitespace is clearable, blur preserves the query', async () => {
    await query('   ');assert.equal(await evaluate('elBtnCloseFieldSearch.hidden'), false);
    await click('#btnCloseFieldSearch');assert.equal(await evaluate('leftPanelSearchOpen && elSearch.value==="" && document.activeElement===elSearch && elBtnCloseFieldSearch.hidden'), true);
    await query('alpha');await evaluate('elSearch.blur()');assert.deepEqual(await names(), ['Alpha','ALPHA-Two']);
    await screenshot('filled-blurred');
    await click('#btnCloseFieldSearch');assert.deepEqual(await names(), ['Alpha','ALPHA-Two','Beta']);
  });
  await test('keyboard skips a hidden cross and pointer hover uses a soft background', async () => {
    await key('Tab');assert.equal(await evaluate('document.activeElement.dataset.fieldFilter'), 'printed');
    await evaluate('elSearch.focus()');await query('Alpha');await key('Tab');
    assert.equal(await evaluate('document.activeElement===elBtnCloseFieldSearch && getComputedStyle(elBtnCloseFieldSearch).outlineStyle!=="none" && getComputedStyle(elBtnCloseFieldSearch).outlineOffset==="-2px"'),true);
    const target = await evaluate('(()=>{const b=elBtnCloseFieldSearch.getBoundingClientRect();return{x:Math.round(b.x+b.width/2),y:Math.round(b.y+b.height/2),background:getComputedStyle(elBtnCloseFieldSearch).backgroundColor};})()');
    assert.equal(target.background,'rgba(0, 0, 0, 0)');
    window.webContents.sendInputEvent({type:'mouseMove',x:target.x,y:target.y});await delay(200);
    assert.notEqual(await evaluate('getComputedStyle(elBtnCloseFieldSearch).backgroundColor'),target.background);
    window.webContents.sendInputEvent({type:'mouseDown',x:target.x,y:target.y,button:'left',clickCount:1});
    window.webContents.sendInputEvent({type:'mouseUp',x:target.x,y:target.y,button:'left',clickCount:1});await delay(60);
    assert.equal(await evaluate('leftPanelSearchOpen && !elSearch.value && document.activeElement===elSearch'),true);
    window.webContents.sendInputEvent({type:'mouseMove',x:500,y:50});
  });
  await test('Escape clears first and closes second, without reaching canvas or window shortcuts', async () => {
    await evaluate('globalThis.searchEscapes=0;window.addEventListener("keydown",e=>{if(e.key==="Escape")searchEscapes++})');
    await query('Beta');await evaluate('elSearch.focus()');await key('Escape');
    assert.equal(await evaluate('leftPanelSearchOpen && elSearch.value==="" && document.activeElement===elSearch'), true);
    await key('Escape');assert.equal(await evaluate('!leftPanelSearchOpen && document.activeElement===elBtnToggleFieldSearch && elLeftPanelSearch.inert'), true);
    assert.equal(await evaluate('searchEscapes'), 0);
  });
  await test('header close and panel collapse cannot leave a hidden active filter', async () => {
    await click('#btnToggleFieldSearch');await query('Beta');await click('#btnToggleFieldSearch');
    assert.equal(await evaluate('elSearch.value==="" && !leftPanelSearchOpen'), true);assert.equal((await names()).length, 3);
    await click('#btnToggleFieldSearch');await query('Beta');await click('#btnCollapseLeftPanel');
    assert.equal(await evaluate('elSearch.value==="" && !leftPanelSearchOpen'), true);
    await click('#btnToggleFieldSearchCollapsed');await waitFor('document.activeElement===elSearch');assert.equal(await evaluate('leftPanelSearchOpen'), true);
  });
  await test('IME composition is not filtered or cancelled by the search Escape handler', async () => {
    await query('Alpha');
    const ime = await evaluate(`(()=>{elSearch.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));elSearch.value='Beta';elSearch.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true}));
      const during=Array.from(elFieldsList.querySelectorAll('.listItem')).map(e=>e.dataset.fieldName);const event=new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true,isComposing:true});elSearch.dispatchEvent(event);
      const untouched=elSearch.value==='Beta'&&leftPanelSearchOpen&&!event.defaultPrevented;elSearch.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true}));return{during,untouched};})()`);
    assert.deepEqual(ime, {during:['Alpha','ALPHA-Two'],untouched:true});assert.deepEqual(await names(), ['Beta']);
    await click('#btnCloseFieldSearch');
  });
  await test('filter, clear, Escape and collapse preserve document, selection, canvas and history', async () => {
    const after = await evaluate('({snapshot:snapshotState(),fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo.length,redo:history.redo.length,dirty:getActiveTemplateTab().isDirty,selected:state.selectedName})');
    assert.deepEqual(after, before);
  });
  await test('selecting a result still opens its properties through the existing canvas/list action', async () => {
    await query('Beta');await click('#fieldsList .listItem__select');
    assert.equal(await evaluate('state.selectedName'), 'Beta');assert.equal(await evaluate('elSearch.value'), 'Beta');
    await click('#btnCloseFieldSearch');assert.equal(await evaluate('state.selectedName'), 'Beta');
  });
  await test('empty active category retains the ordinary empty state without search text', async () => {
    await evaluate('const hiddenField=state.fields.find(f=>!f.printed);globalThis.searchHiddenField=hiddenField;state.fields=state.fields.filter(f=>f!==hiddenField);state.fieldByName.delete(hiddenField.name);renderFieldLists()');
    await click('[data-field-filter="hidden"]');assert.equal(await evaluate('elFieldsList.children.length'), 0);
    await query('missing');assert.equal(await evaluate('!!elFieldsList.querySelector("[role=status]")'), true);
    await click('#btnCloseFieldSearch');await evaluate('state.fields.push(searchHiddenField);state.fieldByName.set(searchHiddenField.name,searchHiddenField);renderFieldLists()');
    await click('[data-field-filter="printed"]');
  });
  for (const width of [1500,1120,480,360]) for (const language of ['ru','en']) for (const theme of ['light','dark']) {
    await test(`layout ${width}px ${language} ${theme}`, async () => {
      window.setContentSize(width,900);await evaluate(`setUiTheme(${JSON.stringify(theme)});setUiLanguage(${JSON.stringify(language)},{force:true})`);await delay(230);
      if (width<=960 && !await evaluate('document.querySelector("#mobilePanelMenu").classList.contains("is-open")')) await click('#mobilePanelMenuToggle');
      if (!await evaluate('leftPanelSearchOpen')) await click('#btnToggleFieldSearch');
      await query('long-query-'.repeat(40));await evaluate('elSearch.focus()');await delay(180);
      const m = await evaluate(`(()=>{const e=elSearch,c=elBtnCloseFieldSearch,r=e.getBoundingClientRect(),b=c.getBoundingClientRect(),panel=document.querySelector('#leftPanel').getBoundingClientRect(),wrap=e.parentElement,reference=document.querySelector('#propsPanel .input');const s=getComputedStyle(e),ref=getComputedStyle(reference);return{radius:s.borderRadius,refRadius:ref.borderRadius,font:s.fontSize,refFont:ref.fontSize,height:r.height,width:r.width,clear:b.width,right:r.right,clearRight:b.right,clearTop:b.top,top:r.top,padding:s.paddingRight,panelRight:panel.right,panelLeft:panel.left,left:r.left,outline:s.outlineStyle,box:s.boxShadow,wrapBorder:getComputedStyle(wrap).borderTopWidth,overflow:wrap.scrollWidth>wrap.clientWidth,tabTop:document.querySelector('.leftPanel__filterRow').getBoundingClientRect().top,bottom:r.bottom,label:c.getAttribute('aria-label'),textLeft:s.paddingLeft};})()`);
      assert.equal(m.radius,m.refRadius);assert.equal(m.font,m.refFont);assert.equal(m.height,44);assert.equal(m.outline,'none');assert.equal(m.box,'none');assert.equal(m.wrapBorder,'0px');assert.ok(!m.overflow&&m.left>=m.panelLeft&&m.right<=m.panelRight&&m.tabTop>=m.bottom,JSON.stringify(m));
      assert.equal(m.clear,width<=960?44:32);assert.ok(m.clearRight<=m.right&&m.clearTop>=m.top);assert.ok(parseFloat(m.padding)>=m.clear);
      assert.equal(m.label,language==='ru'?'Очистить поиск':'Clear search');
      await query('Alpha');await screenshot(`${width}-${language}-${theme}-query`);
      const oldLeft=m.textLeft;await click('#btnCloseFieldSearch');assert.equal(await evaluate('getComputedStyle(elSearch).paddingLeft'),oldLeft);
      if(width===1500)await screenshot(`${width}-${language}-${theme}-empty`);
      if(width<=960){await query('Beta');await key('Escape');assert.equal(await evaluate('document.querySelector("#mobilePanelMenu").classList.contains("is-open") && leftPanelSearchOpen && elSearch.value===""'),true);await key('Escape');assert.equal(await evaluate('document.querySelector("#mobilePanelMenu").classList.contains("is-open") && !leftPanelSearchOpen'),true);}
    });
  }
  await test('reduced motion removes search transitions and touch keeps a 44px clear target', async () => {
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'},{name:'pointer',value:'coarse'}]});
    await click('#btnToggleFieldSearch');await query('Alpha');await delay(60);
    assert.equal(await evaluate('matchMedia("(prefers-reduced-motion: reduce)").matches'),true);
    assert.equal(await evaluate('getComputedStyle(elLeftPanelSearch).transitionDuration'),'0s');
    assert.equal(await evaluate('elBtnCloseFieldSearch.getBoundingClientRect().width'),44);
  });
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(output,label+'.json'),JSON.stringify({checks:results,errors},null,2));
  console.log(JSON.stringify({label,passed:results.length,output}));fonts.dispose();app.exit(0);
}).catch(error=>{console.error(error.stack);fs.writeFileSync(path.join(output,label+'-failure.json'),JSON.stringify({checks:results,error:error.stack},null,2));fonts.dispose();app.exit(1);});
