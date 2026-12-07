// Real renderer in an isolated profile; no printer or native save operations.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const web = process.argv.find(value => value.startsWith('--web='))?.slice(6);
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, stdio: 'inherit', timeout: 180000 });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const fonts = createFontRendererService();
const output = path.join(__dirname, 'output/template-tabs');
const label = web ? 'source' : 'protected';
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(os.tmpdir(), 'glyph-template-tabs-' + process.pid));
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
    const target = path.resolve(root, 'dist', relative);
    if (!target.startsWith(path.join(root, 'dist') + path.sep)) throw new Error('Invalid asset path');
    return net.fetch(pathToFileURL(target).toString());
  });
  window = new BrowserWindow({ show: false, width: 1500, height: 950, webPreferences: { preload: path.join(root, 'electron/preload.cjs'), sandbox: true, contextIsolation: true, offscreen: true, backgroundThrottling: false } });
  window.webContents.on('console-message', event => { if (event.level === 'error' || event.level === 3) errors.push(event.message); });
  await window.loadURL(web || 'glyph://app/index.html');
  window.webContents.focus(); window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready');
  await evaluate(`loadXml(buildEmptyTemplateXml('DataFlex 6330(53mm)','Continuous',32,24));
    state.fields=['Alpha','Hidden'].map((name,i)=>createBaseField({name,printed:i===0,value:'test',geom:{x:200,y:200+i*500,w:1000,h:300}}));
    state.fieldByName=new Map(state.fields.map(f=>[f.name,f]));renderAll();pushHistory(true);markActiveTemplateTabSaved('First.ciff');
    createTemplateInNewTab(buildEmptyTemplateXml('DataFlex 6320(32mm)','Continuous',16,20),'Second');true`);
  await delay(200);
  await test('inactive tooltip uses its own model, physical dimensions, fields and saved flag', async () => {
    await move(titleSelector(0)); await delay(200); assert.equal(await evaluate(tooltipVisible), false);
    await delay(280); assert.equal(await evaluate(tooltipVisible), true);
    const text = await evaluate('templateTabTooltipElement.textContent');
    assert.match(text, /First/); assert.match(text, /DataFlex 6330/); assert.match(text, /32 × 24 mm/); assert.match(text, /Objects2/); assert.match(text, /All changes saved/);
    assert.equal(await evaluate(`document.querySelector(${JSON.stringify(titleSelector(0))}).closest('button').getAttribute('aria-describedby')`), 'templateTabTooltip');
  });
  await test('active tooltip refreshes after live field and size edits without replacing tab nodes', async () => {
    await move(titleSelector(1)); await delay(450);
    await evaluate(`globalThis.testActiveNode=getTemplateTabElement(tabsState.activeTabId);state.fields.push(createBaseField({name:'Live',value:'x',geom:{x:100,y:100,w:300,h:300}}));state.fieldByName=new Map(state.fields.map(f=>[f.name,f]));state.subImage.workspaceWidth=1750;renderAll();markActiveTemplateTabDirty();true`);
    await delay(120); assert.equal(await evaluate('testActiveNode===getTemplateTabElement(tabsState.activeTabId)'), true);
    const text = await evaluate('templateTabTooltipElement.textContent'); assert.match(text, /17.5 × 20 mm/); assert.match(text, /Objects1/); assert.match(text, /Unsaved changes/);
  });
  await test('real double-click on inactive title survives activation and selects a sibling input', async () => {
    await mouseClick(titleSelector(0), 'left', 2);
    assert.equal(await evaluate(`!!templateTabRenameState && document.activeElement===templateTabRenameState.input && !templateTabRenameState.input.closest('button')`), true);
    assert.equal(await evaluate(`templateTabRenameState.input.selectionEnd-templateTabRenameState.input.selectionStart`), 5);
    assert.equal(await evaluate(tooltipVisible), false);
    await screenshot('inline-rename');
  });
  await waitFor('nativeTextPreviewPending.size===0'); await delay(150);
  await evaluate('markActiveTemplateTabSaved();true');
  const proof = await evaluate(documentProof);
  await test('rename survives persistence, preserves width, XML, history, ID and saved state', async () => {
    const width = await evaluate('templateTabRenameState.item.getBoundingClientRect().width');
    await evaluate(`globalThis.testRenameInput=templateTabRenameState.input;testRenameInput.value='Renamed.ciff';persistTemplateTabsNow();true`);
    assert.equal(await evaluate('testRenameInput===document.activeElement && testRenameInput.value'), 'Renamed.ciff');
    assert.equal(await evaluate('templateTabRenameState.item.getBoundingClientRect().width'), width);
    await key('Enter'); assert.equal(await evaluate('getActiveTemplateTabSaveName()'), 'Renamed');
    assert.equal(await evaluate(documentProof), proof);
    assert.equal(await evaluate(`JSON.parse(localStorage.getItem(TEMPLATE_TABS_STORAGE_KEY)).tabs[0].title`), 'Renamed');
  });
  await test('Escape cancels, Enter rejects whitespace, and invalid blur leaves the old name', async () => {
    await mouseClick(titleSelector(0), 'left', 2); await evaluate(`templateTabRenameState.input.value='Discard'`); await key('Escape');
    assert.equal(await evaluate('tabsState.tabs[0].title'), 'Renamed');
    await mouseClick(titleSelector(0), 'left', 2); await evaluate(`templateTabRenameState.input.value='  '`); await key('Enter');
    assert.equal(await evaluate(`templateTabRenameState.input.getAttribute('aria-invalid')`), 'true');
    await click('#btnTemplateTabsMenu'); assert.equal(await evaluate('tabsState.tabs[0].title'), 'Renamed'); await key('Escape');
  });
  await test('valid blur applies and uses existing path and extension normalization', async () => {
    await mouseClick(titleSelector(0), 'left', 2); await evaluate(`templateTabRenameState.input.value='folder/Blur.xml'`);
    await mouseClick('#btnTemplateTabsMenu'); assert.equal(await evaluate('tabsState.tabs[0].title'), 'Blur'); await key('Escape');
  });
  await test('Ctrl+S applies the inline label with English and Russian key values', async () => {
    await mouseClick(titleSelector(0), 'left', 2); await evaluate(`templateTabRenameState.input.value='Shortcut label'`); await key('S', ['control']);
    assert.equal(await evaluate(`!elSaveTemplateModal.classList.contains('hidden') && elSaveTemplateName.value`), 'Shortcut label');
    await click('#btnCancelSaveTemplate');
    await mouseClick(titleSelector(0), 'left', 2);
    await evaluate(`(() => {
      const input = templateTabRenameState.input;
      input.value = 'Русское имя';
      input.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', key: 'ы', ctrlKey: true, bubbles: true, cancelable: true }));
    })()`);
    assert.equal(await evaluate(`!elSaveTemplateModal.classList.contains('hidden') && elSaveTemplateName.value`), 'Русское имя');
    await click('#btnCancelSaveTemplate');
    await evaluate(`startTemplateTabRename(tabsState.tabs[0].id);templateTabRenameState.input.value='Blur';finishTemplateTabRename();true`);
  });
  await test('right-click rename targets the inactive tab without changing the active document', async () => {
    await mouseClick(titleSelector(1), 'right'); assert.equal(await evaluate('templateTabMenuState.referenceTabId===tabsState.tabs[1].id'), true);
    await screenshot('context-menu');
    await click('[data-template-tab-action="rename"]'); await evaluate(`templateTabRenameState.input.value='Inactive renamed'`); await key('Enter');
    assert.equal(await evaluate('tabsState.tabs[1].title'), 'Inactive renamed'); assert.equal(await evaluate('tabsState.activeTabId===tabsState.tabs[0].id'), true);
  });
  await test('menu keyboard navigation skips unavailable actions and Escape restores its tab focus', async () => {
    await evaluate(`getTemplateTabElement(tabsState.tabs[1].id).querySelector('.templateTab__activate').focus()`); await key('F10', ['shift']);
    assert.equal(await evaluate(menuVisible), true); await key('End'); assert.equal(await evaluate(`document.activeElement.dataset.templateTabAction`), 'close-all');
    await key('ArrowUp'); assert.equal(await evaluate(`document.activeElement.dataset.templateTabAction`), 'close-others');
    await key('Home'); assert.equal(await evaluate(`document.activeElement.dataset.templateTabAction`), 'rename'); await key('Escape');
    assert.equal(await evaluate(`document.activeElement===getTemplateTabElement(tabsState.tabs[1].id).querySelector('.templateTab__activate')`), true);
  });
  await test('keyboard tooltip is described without moving focus and hides on close-button focus', async () => {
    await delay(450); assert.equal(await evaluate(tooltipVisible), true);
    assert.equal(await evaluate(`document.activeElement===getTemplateTabElement(tabsState.tabs[1].id).querySelector('.templateTab__activate')`), true);
    await key('Tab'); assert.equal(await evaluate(tooltipVisible), false);
  });
  await test('close buttons stay visible with 16px icons and unchanged hit areas', async () => {
    await move('#btnAddTemplateTab'); await evaluate('document.activeElement.blur()'); await delay(200);
    const geometry = await evaluate(`Array.from(elTemplateTabsList.querySelectorAll('.templateTab')).map(n=>[n.offsetWidth,n.offsetHeight,n.querySelector('.templateTab__title').getBoundingClientRect().width])`);
    assert.equal(await evaluate(`getComputedStyle(getTemplateTabElement(tabsState.tabs[1].id).querySelector('.templateTab__close')).opacity`), '1');
    assert.equal(await evaluate(`getComputedStyle(getTemplateTabElement(tabsState.tabs[0].id).querySelector('.templateTab__close')).opacity`), '1');
    assert.deepEqual(await evaluate(`(()=>{const button=document.querySelector('.templateTab__close'),icon=button.querySelector('svg');return [button.offsetWidth,button.offsetHeight,icon.getBoundingClientRect().width,icon.getBoundingClientRect().height]})()`), [30,30,16,16]);
    await move(titleSelector(1)); await delay(180);
    assert.equal(await evaluate(`getComputedStyle(getTemplateTabElement(tabsState.tabs[1].id).querySelector('.templateTab__close')).opacity`), '1');
    assert.deepEqual(await evaluate(`Array.from(elTemplateTabsList.querySelectorAll('.templateTab')).map(n=>[n.offsetWidth,n.offsetHeight,n.querySelector('.templateTab__title').getBoundingClientRect().width])`), geometry);
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    assert.equal(await evaluate(`getComputedStyle(document.querySelector('.templateTab__close')).transitionDuration`), '0s');
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
  });
  await test('touch and no-hover devices retain visible close buttons', async () => {
    await move('#btnAddTemplateTab'); await evaluate('document.activeElement.blur()');
    await window.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true }); await delay(200);
    assert.equal(await evaluate(`matchMedia('(pointer: coarse)').matches || matchMedia('(hover: none)').matches`), true);
    assert.equal(await evaluate(`getComputedStyle(getTemplateTabElement(tabsState.tabs[1].id).querySelector('.templateTab__close')).opacity`), '1');
    await window.webContents.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: false });
  });
  await test('tooltip and menu dismiss on outside click, scrolling, resize and modal opening', async () => {
    for (const dismiss of [`elTemplateTabsList.dispatchEvent(new Event('scroll'))`, `window.dispatchEvent(new Event('resize'))`, `document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`]) {
      await mouseClick(titleSelector(1), 'right'); await evaluate(dismiss); assert.equal(await evaluate(menuVisible), false);
    }
    await move('#btnAddTemplateTab'); await move(titleSelector(0)); await delay(450); assert.equal(await evaluate(tooltipVisible), true);
    await evaluate('openNewTemplateModal();true'); await delay(30); assert.equal(await evaluate(tooltipVisible), false); await click('#btnCancelNewTemplate');
  });
  await test('close button does not activate an inactive dirty tab and Cancel preserves it', async () => {
    const active = await evaluate('tabsState.activeTabId'); await mouseClick(tabSelector(1)+' .templateTab__close');
    assert.equal(await evaluate('tabsState.activeTabId'), active); assert.equal(await evaluate(`!elCloseTabModal.classList.contains('hidden')`), true);
    await click('#btnCancelCloseTab'); assert.equal(await evaluate('tabsState.tabs.length'), 2);
  });
  await test('save-and-close cancellation keeps every remaining tab and stops the save sequence', async () => {
    await mouseClick(titleSelector(1), 'right'); await click('[data-template-tab-action="close"]'); await click('#btnSaveAndCloseTab');
    assert.equal(await evaluate(`!elSaveTemplateModal.classList.contains('hidden')`), true); await click('#btnCancelSaveTemplate');
    assert.equal(await evaluate('pendingSaveAndCloseTemplateTabs'), null); assert.equal(await evaluate('tabsState.tabs.length'), 2);
  });
  await test('rename and order survive editor reload', async () => {
    await evaluate('persistTemplateTabsNow();true'); const before = await evaluate('tabsState.tabs.map(t=>({id:t.id,title:t.title,isDirty:t.isDirty}))');
    const active = await evaluate('tabsState.activeTabId'); await window.webContents.reload(); await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready');
    assert.deepEqual(await evaluate('tabsState.tabs.map(t=>({id:t.id,title:t.title,isDirty:t.isDirty}))'), before); assert.equal(await evaluate('tabsState.activeTabId'), active);
  });
  await evaluate(`createTemplateInNewTab(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',30,30),'Third');true`); await delay(100);
  await test('bulk close confirms dirty tabs, Cancel stops, discard closes only the requested right side', async () => {
    await mouseClick(titleSelector(0), 'right'); await click('[data-template-tab-action="close-right"]');
    assert.equal(await evaluate('pendingCloseTemplateTabsOperation.tabIds.length'), 2);
    for (const [language, label] of [['ru', 'Сохранить все'], ['en', 'Save all']]) {
      await evaluate(`setUiLanguage('${language}', {force:true})`);
      assert.equal(await evaluate('elBtnSaveAndCloseTab.textContent'), label);
      const rows = await evaluate(`Array.from(document.querySelectorAll('.closeTabModal__actions button'), button => button.getBoundingClientRect().top)`);
      assert.equal(rows.length, 3);
      assert.ok(rows.every(row => row === rows[0]), `${language} close dialog actions wrap: ${rows}`);
      if (language === 'ru') await screenshot('bulk-close');
    }
    await click('#btnCancelCloseTab'); assert.equal(await evaluate('tabsState.tabs.length'), 3);
    await mouseClick(titleSelector(0), 'right'); await click('[data-template-tab-action="close-right"]'); await click('#btnCloseTabWithoutSaving');
    assert.equal(await evaluate('tabsState.tabs.length'), 1); assert.equal(await evaluate('getActiveTemplateTab().title'), 'Blur');
  });
  await test('bulk save advances one document at a time and cancellation keeps saved and unsaved tabs open', async () => {
    await evaluate(`createTemplateInNewTab(buildEmptyTemplateXml('DataFlex 6330(53mm)','Continuous',20,20),'Batch one');createTemplateInNewTab(buildEmptyTemplateXml('DataFlex 6320(32mm)','Continuous',16,16),'Batch two');requestCloseTemplateTabs(tabsState.tabs.slice(1).map(t=>t.id));true`);
    await click('#btnSaveAndCloseTab');
    assert.equal(await evaluate('getActiveTemplateTab().title'), 'Batch one');
    // Exercise the existing successful-save callback without writing a file.
    await evaluate('markActiveTemplateTabSaved();closeSaveTemplateModal({preservePendingTabClose:true});true'); await delay(80);
    assert.equal(await evaluate(`getActiveTemplateTab().title`), 'Batch two'); assert.equal(await evaluate('tabsState.tabs.length'), 3);
    await click('#btnCancelSaveTemplate'); assert.equal(await evaluate('pendingSaveAndCloseTemplateTabs'), null);
    assert.equal(await evaluate('tabsState.tabs.length'), 3); assert.deepEqual(await evaluate('tabsState.tabs.slice(1).map(t=>t.isDirty)'), [false,true]);
    await evaluate('requestCloseTemplateTabs(tabsState.tabs.slice(1).map(t=>t.id));true'); await click('#btnSaveAndCloseTab');
    await evaluate('markActiveTemplateTabSaved();closeSaveTemplateModal({preservePendingTabClose:true});true'); await delay(80);
    assert.equal(await evaluate('tabsState.tabs.length'), 1); assert.equal(await evaluate('getActiveTemplateTab().title'), 'Blur');
  });
  await test('plus button opens the wizard and the toolbar menu uses the selected option colors without changing font weight', async () => {
    await click('#btnAddTemplateTab'); assert.equal(await evaluate(`!elNewTemplateModal.classList.contains('hidden')`), true); await click('#btnCancelNewTemplate');
    await click('#btnTemplateTabsMenu'); assert.equal(await evaluate(menuVisible), true);
    assert.equal(await evaluate(`document.querySelectorAll('#btnTemplateTabsMenu').length===1 && document.querySelectorAll('#templateTabMenu').length===1`), true);
    await move('#btnTemplateTabsMenu');
    const normalWeight = await evaluate(`getComputedStyle(document.querySelector('#templateTabMenu [data-template-tab-action="rename"]')).fontWeight`);
    await move('#templateTabMenu [data-template-tab-action="rename"]');
    for (const theme of ['light', 'dark']) {
      await evaluate(`setUiTheme('${theme}')`); await delay(180);
      const { hovered, selected, weight } = await evaluate(`(() => {
        const reference = document.createElement('button');
        reference.className = 'customSelectOption';
        reference.setAttribute('aria-selected', 'true');
        reference.style.display = 'none';
        document.body.append(reference);
        const style = element => {
          const { backgroundColor, color, borderRadius } = getComputedStyle(element);
          return { backgroundColor, color, borderRadius };
        };
        const selected = style(reference);
        reference.remove();
        const item = document.querySelector('#templateTabMenu [data-template-tab-action="rename"]:hover');
        return { hovered: style(item), selected, weight: getComputedStyle(item).fontWeight };
      })()`);
      assert.deepEqual(hovered, selected);
      assert.equal(weight, normalWeight);
    }
    await evaluate('setUiTheme("light")'); await screenshot('tab-menu-highlight'); await key('Escape');
  });
  await evaluate(`for(let i=0;i<12;i++)tabsState.tabs.push(createTemplateTabRecord('Long tab '+i));persistTemplateTabsNow();true`);
  await test('drag-to-scroll suppresses click and tooltip; wheel and active-tab visibility still work', async () => {
    const start = await point(titleSelector(0));
    await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', clickCount: 1 });
    await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x: start.x-90, y: start.y, button: 'left', buttons: 1 });
    assert.equal(await evaluate('templateTabsDragState?.isDragging'), true); assert.equal(await evaluate(tooltipVisible), false);
    await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseReleased', x: start.x-90, y: start.y, button: 'left', clickCount: 1 }); await delay(100);
    assert.ok(await evaluate('elTemplateTabsList.scrollLeft>0')); assert.equal(await evaluate('tabsState.activeTabId===tabsState.tabs[0].id'), true);
    const list = await point('#templateTabsList');
    await window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseWheel', ...list, deltaX: 300, deltaY: 0 }); await delay(500);
    assert.ok(await evaluate('elTemplateTabsList.scrollLeft>0'));
    await evaluate('switchTemplateTab(tabsState.tabs.at(-1).id);true'); await delay(100);
    const visible = await evaluate(`(()=>{const a=getTemplateTabElement(tabsState.activeTabId).getBoundingClientRect(),r=elTemplateTabsList.getBoundingClientRect();return {active:[a.left,a.right],list:[r.left,r.right],scroll:elTemplateTabsList.scrollLeft,drag:templateTabsDragState}})()`);
    assert.ok(visible.active[0]>=visible.list[0]-1&&visible.active[1]<=visible.list[1]+1, JSON.stringify(visible));
  });
  await evaluate(`tabsState.tabs.at(-1).title='Длинное полное имя шаблона — Long full template name '.repeat(5);renderTemplateTabs();true`);
  for (const width of [1500, 960, 480, 360]) for (const theme of ['light', 'dark']) for (const language of ['ru', 'en']) {
    await test(`viewport ${width}px ${theme} ${language}`, async () => {
      window.setContentSize(width, 850); await evaluate(`setUiTheme('${theme}');setUiLanguage('${language}',{force:true});true`); await delay(250);
      const selector = '.templateTab.is-active .templateTab__title';
      const tabLayout = await evaluate(`(()=>{const tab=getTemplateTabElement(tabsState.activeTabId),title=tab.querySelector('.templateTab__title'),close=tab.querySelector('.templateTab__close'),icon=close.querySelector('svg');return {width:tab.getBoundingClientRect().width,truncated:title.scrollWidth>title.clientWidth,ellipsis:getComputedStyle(title).textOverflow,button:[close.offsetWidth,close.offsetHeight],icon:[icon.getBoundingClientRect().width,icon.getBoundingClientRect().height]}})()`);
      assert.ok(tabLayout.width<=200, JSON.stringify(tabLayout));
      assert.equal(tabLayout.truncated, true); assert.equal(tabLayout.ellipsis, 'ellipsis');
      assert.deepEqual(tabLayout.button, width<=960?[44,44]:[30,30]); assert.deepEqual(tabLayout.icon, [16,16]);
      await move('#btnAddTemplateTab'); await move(selector); await delay(450);
      assert.equal(await evaluate(tooltipVisible), true);
      assert.equal(await evaluate(`(()=>{const r=templateTabTooltipElement.getBoundingClientRect(),t=getTemplateTabElement(tabsState.activeTabId).getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=t.bottom&&r.bottom<=innerHeight})()`), true);
      assert.equal(await evaluate(`templateTabTooltipElement.querySelector('.templateTabTooltip__title').textContent===getActiveTemplateTab().title`), true);
      assert.equal(await evaluate(`templateTabTooltipElement.querySelector('dt').textContent`), language==='ru'?'Модель принтера':'Printer model');
      await screenshot(`tooltip-${width}-${theme}-${language}`);
      await mouseClick(selector, 'right');
      assert.equal(await evaluate(`(()=>{const r=elTemplateTabMenu.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()`), true);
      await key('Escape');
    });
  }
  await test('closing the last tab retains the existing empty-workspace behavior and cleans overlays', async () => {
    await evaluate(`requestCloseTemplateTabs(getTemplateTabCloseIds('close-others',tabsState.tabs.at(-1).id));true`);
    if (await evaluate(`!elCloseTabModal.classList.contains('hidden')`)) await click('#btnCloseTabWithoutSaving');
    assert.equal(await evaluate('tabsState.tabs.length'), 1);
    await evaluate('requestCloseTemplateTabs(tabsState.tabs.map(t=>t.id));true');
    if (await evaluate(`!elCloseTabModal.classList.contains('hidden')`)) await click('#btnCloseTabWithoutSaving');
    assert.equal(await evaluate('tabsState.tabs.length'), 0); assert.equal(await evaluate('state.xmlDoc'), null); assert.equal(await evaluate(tooltipVisible), false);
  });
  await test('object sets retain linked fields and offsets, persist, and insert as one undoable change', async () => {
    const popupOpen = 'document.getElementById("objectSetsPopover")';
    window.setContentSize(1440, 950);
    await evaluate(`setUiTheme('light');setUiLanguage('ru',{force:true});setLeftPanelCollapsed(false,{focus:false});
      createTemplateInNewTab(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',40,40),'Set source');
      createDateOffset('expiry',{d:10});
      const hidden = createBaseField({name:'Lot',value:'42',printed:false});
      const date = createOffsetDateField({name:'Expires',geom:{x:200,y:1800,w:1400,h:400}},'expiry');
      const code = createBaseField({name:'Code',fldType:'Barcode',geom:{x:200,y:200,w:1100,h:1100},barcode:{quietMargin:1,dataMatrix:{moduleSize:.5,symbolSize:'22X22',segments:[{index:0,dataType:5,srcField:'Lot',defaultValue:'42'}],structureDirty:true}}});
      state.fields.push(hidden,date,code);[hidden,date,code].forEach(field=>state.fieldByName.set(field.name,field));setSelectedNames(['Expires','Code']);renderAll();`);
    await delay(450);
    const before = await evaluate('createCurrentTemplateContentFingerprint()');
    await mouseClick('#btnObjectSets');
    await waitFor(popupOpen);
    assert.ok(await evaluate(`(() => {
      const trigger = document.getElementById('btnObjectSets');
      const popup = document.getElementById('objectSetsPopover');
      const settings = document.getElementById('inspectorAppSettings');
      const button = trigger.getBoundingClientRect(), box = popup.getBoundingClientRect();
      const counter = document.getElementById('addCounterText');
      const counterBox = counter.getBoundingClientRect();
      const style = getComputedStyle(popup), reference = getComputedStyle(settings);
      return !document.querySelector(':modal') && document.activeElement === popup
        && trigger.closest('.leftPanel__addSection') && counter.nextElementSibling === trigger
        && Math.abs(button.top - counterBox.top) < 1 && button.left > counterBox.right
        && trigger.textContent.trim() === 'Наборы' && trigger.getAttribute('aria-label') === 'Наборы объектов'
        && trigger.getAttribute('aria-expanded') === 'true' && Math.abs(box.left - button.left) < 1
        && Math.abs(box.bottom - (button.top - 6)) < 1
        && style.width === reference.width && style.backgroundColor === reference.backgroundColor
        && style.borderRadius === reference.borderRadius && style.boxShadow === reference.boxShadow;
    })()`));
    await mouseClick('#btnObjectSets');
    await waitFor('!' + popupOpen);
    assert.equal(await evaluate('document.getElementById("btnObjectSets").getAttribute("aria-expanded")'), 'false');
    await mouseClick('#btnObjectSets');
    const saveAction = '.objectSets .modal__actions button:first-child';
    const fillName = name => evaluate(`(() => { const input=document.querySelector('.objectSets__save input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(name)}); input.dispatchEvent(new Event('input',{bubbles:true})); })()`);
    const saveSet = async name => {
      assert.equal(await evaluate('!!document.querySelector(".objectSets__save")'), false);
      await click(saveAction);
      assert.equal(await evaluate('document.activeElement.matches(".objectSets__save input")'), true);
      await fillName(name);
      await click('.objectSets .modal__actions button[type=submit]');
      await waitFor('!document.querySelector(".objectSets__save")');
    };
    await saveSet('Партия');
    await saveSet('Маркировка');
    await click('.objectSets__row');
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".objectSets__count"), node => node.textContent)'), ['2 объекта','2 объекта']);
    assert.ok(await evaluate(`(() => {
      const actions = document.querySelector('.objectSets .modal__actions');
      const remove = actions.querySelector('.objectSets__delete');
      const insert = actions.querySelector('.btn--primary');
      const save = actions.querySelector('button');
      const left = remove.getBoundingClientRect(), right = insert.getBoundingClientRect();
      return !document.querySelector('.objectSets__list .objectSets__delete') && remove.getAttribute('aria-label') === 'Удалить «Партия»'
        && left.right < right.left && left.height === right.height && left.top === right.top && left.top === save.getBoundingClientRect().top;
    })()`));
    assert.equal(await evaluate('createCurrentTemplateContentFingerprint()'), before);
    await screenshot('object-sets-light');
    await click(saveAction);
    await fillName('Ещё один набор');
    await screenshot('object-sets-save');
    await key('Escape');
    await waitFor('!document.querySelector(".objectSets__save") && ' + popupOpen);
    assert.equal(await evaluate(`document.activeElement.matches(${JSON.stringify(saveAction)})`), true);
    await key('Escape');
    await waitFor('!' + popupOpen);
    assert.equal(await evaluate('document.activeElement.id'), 'btnObjectSets');
    await evaluate('persistTemplateTabsNow()');
    await window.webContents.reload();
    await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready');
    await evaluate('setUiTheme("dark")');
    await mouseClick('#btnObjectSets');
    await waitFor('document.querySelector(".objectSets__name")?.textContent === "Партия"');
    await click('.objectSets__row');
    await screenshot('object-sets-dark');
    const undo = await evaluate('history.undo.length');
    await click('.objectSets .btn--primary');
    await waitFor('!' + popupOpen);
    assert.deepEqual(await evaluate(`({names:state.fields.map(f=>f.name), selected:getSelectedNames(), source:state.fieldByName.get('Code_2').barcode.dataMatrix.segments[0].srcField, offset:state.fieldByName.get('Expires_2').data.offsetRef, undo:history.undo.length})`), {
      names: ['Lot','Expires','Code','Lot_2','Expires_2','Code_2'], selected: ['Expires_2','Code_2'], source: 'Lot_2', offset: 'expiry_2', undo: undo + 1,
    });
    const exported = await evaluate('captureTemplateTabForHistory(tabsState.activeTabId).xml');
    assert.match(exported, /SrcFieldName="Lot_2"/);
    assert.match(exported, /SrcOffset="expiry_2"/);
    await click('#btnUndo');
    assert.deepEqual(await evaluate('state.fields.map(f=>f.name)'), ['Lot','Expires','Code']);
    assert.deepEqual(await evaluate('state.dateOffsets.map(offset=>offset.name)'), ['expiry']);
    await mouseClick('#btnObjectSets');
    await mouseClick('#btnInspectorAppSettings');
    await waitFor('!' + popupOpen + ' && !document.getElementById("inspectorAppSettings").classList.contains("hidden")');
    await key('Escape');
    await evaluate('setLeftPanelCollapsed(true,{focus:false});true');
    await waitFor('document.getElementById("leftPanel").classList.contains("leftPanel--compactReady")');
    assert.ok(await evaluate(`(() => {
      const search = document.getElementById('btnToggleFieldSearchCollapsed');
      const button = document.getElementById('btnObjectSetsCollapsed');
      const eye = document.getElementById('btnShowHiddenOnCanvasCollapsed');
      const box = button.getBoundingClientRect(), searchBox = search.getBoundingClientRect(), eyeBox = eye.getBoundingClientRect();
      return search.nextElementSibling === button && button.nextElementSibling === eye
        && searchBox.bottom < box.top && box.bottom < eyeBox.top && searchBox.left === box.left && box.left === eyeBox.left
        && eye.contains(document.elementFromPoint(eyeBox.left + eyeBox.width / 2, eyeBox.top + eyeBox.height / 2))
        && eyeBox.bottom < document.querySelector('#fieldsList .listItem').getBoundingClientRect().top
        && box.width === searchBox.width && box.height === searchBox.height && button.tabIndex === 0
        && button.getAttribute('aria-label') === 'Наборы объектов' && button.title === 'Наборы объектов';
    })()`));
    await mouseClick('#btnAddObjectCollapsed');
    await waitFor('!document.getElementById("leftAddObjectPopover").classList.contains("hidden")');
    assert.equal(await evaluate('document.querySelector("#leftAddObjectPopover #btnObjectSetsCollapsed")'), null);
    await mouseClick('#btnObjectSetsCollapsed');
    await waitFor(popupOpen);
    assert.ok(await evaluate(`(() => {
      const button = document.getElementById('btnObjectSetsCollapsed');
      const rail = document.getElementById('leftPanel').getBoundingClientRect();
      const popup = document.getElementById('objectSetsPopover').getBoundingClientRect();
      return document.getElementById('leftAddObjectPopover').classList.contains('hidden')
        && popup.left === rail.right + 6 && popup.top === button.getBoundingClientRect().top
        && button.getAttribute('aria-expanded') === 'true';
    })()`));
    await screenshot('object-sets-collapsed');
    await key('Escape');
    await waitFor('!' + popupOpen);
    assert.equal(await evaluate('document.activeElement.id'), 'btnObjectSetsCollapsed');
    assert.equal(await evaluate('document.activeElement.getAttribute("aria-expanded")'), 'false');
    const eyePressed = await evaluate('document.getElementById("btnShowHiddenOnCanvasCollapsed").getAttribute("aria-pressed")');
    await mouseClick('#btnObjectSetsCollapsed');
    await waitFor(popupOpen);
    await mouseClick('#btnShowHiddenOnCanvasCollapsed');
    await waitFor('!' + popupOpen);
    assert.notEqual(await evaluate('document.getElementById("btnShowHiddenOnCanvasCollapsed").getAttribute("aria-pressed")'), eyePressed);
    await mouseClick('#btnShowHiddenOnCanvasCollapsed');
    await evaluate('setLeftPanelCollapsed(false,{focus:false});true');
    window.setContentSize(360, 760); await delay(300);
    await click('#mobilePanelMenuToggle');
    await waitFor('document.querySelector("#mobilePanelMenuToggle").getAttribute("aria-expanded") === "true"');
    await evaluate('document.querySelector("#btnObjectSets").scrollIntoView({block:"center"})');
    await mouseClick('#btnObjectSets');
    await waitFor(popupOpen);
    assert.ok(await evaluate(`(() => { const card=document.querySelector('.objectSets'); const box=card.getBoundingClientRect(); return box.left>=0 && box.right<=innerWidth && box.top>=0 && box.bottom<=innerHeight && card.scrollWidth===card.clientWidth; })()`));
    await screenshot('object-sets-mobile');
    await click('.objectSets__delete');
    assert.equal(await evaluate('document.querySelector(".objectSets__row.is-selected .objectSets__name").textContent'), 'Маркировка');
    await click('.objectSets__delete');
    assert.equal(await evaluate('document.querySelector(".objectSets__delete").disabled && !document.querySelector(".objectSets__row")'), true);
    await key('Escape');
    await waitFor('!' + popupOpen);
    assert.equal(await evaluate('document.getElementById("mobilePanelMenuToggle").getAttribute("aria-expanded")'), 'true');
  });
  assert.deepEqual(errors, []);
  fs.rmSync(path.join(output, label+'-failure.json'), { force: true });
  fs.writeFileSync(path.join(output, label+'.json'), JSON.stringify({ checks, errors }, null, 2));
  console.log(JSON.stringify({ label, passed: checks.length, output })); fonts.dispose(); app.exit(0);
}).catch(error => { console.error(error.stack); fs.writeFileSync(path.join(output, label+'-failure.json'), JSON.stringify({ checks, error: error.stack }, null, 2)); fonts.dispose(); app.exit(1); });
