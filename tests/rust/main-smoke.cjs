// Exercise the real production main/preload/renderer without a physical printer.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), assert = require('node:assert/strict');
if (!process.versions.electron) {
  const env = { ...process.env, GLYPH_RUST_CORE: '1' }; delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawnSync(require('electron'), [__filename,...process.argv.slice(2)], { env, stdio:'inherit', windowsHide:true, timeout:120000 });
  if(child.error) throw child.error; process.exit(child.status ?? 1);
}
const {app,BrowserWindow}=require('electron');
app.disableHardwareAcceleration();
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'glyph-rust-main-'));
app.setPath('userData',profile);
// The test window remains hidden even when normal startup presentation completes.
BrowserWindow.prototype.show=function(){};
BrowserWindow.prototype.showInactive=function(){};
const errors=[];
app.on('browser-window-created',(_event,win)=>{
  win.webContents.on('console-message',(_event,level,message)=>{if(level===3) errors.push(message);});
  win.webContents.on('render-process-gone',(_event,details)=>errors.push(JSON.stringify(details)));
});
const packaged = process.argv.find(value => value.startsWith('--packaged='))?.slice(11);
if (packaged) {
  Object.defineProperty(process, 'resourcesPath', { value: path.resolve(packaged) });
  Object.defineProperty(app, 'isPackaged', { get: () => true });
}
require(packaged ? path.join(path.resolve(packaged),'app.asar/electron/main.cjs') : '../../electron/main.cjs');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
app.whenReady().then(async()=>{
  try {
    let win;
    for(let i=0;i<400;i++) {
      win=BrowserWindow.getAllWindows()[0];
      if(win && await win.webContents.executeJavaScript('Boolean(window.__GLYPH_CIFF_RUNTIME_READY__)').catch(()=>false))break;
      await delay(50);
    }
    assert.ok(win,'production main creates a window');
    const run=code=>win.webContents.executeJavaScript(code);
    assert.equal(await run('Boolean(window.__GLYPH_CIFF_RUNTIME_READY__)'),true, JSON.stringify(errors));
    assert.deepEqual(await run(`['CIFF','EDITOR','GEOMETRY','ACTIONS','PRESET','PRESET_RECIPE','EDITOR_SUPPORT'].map(name=>[name,Boolean(globalThis['GLYPH_RUST_'+name+'_INSTALLED'])])`),
      ['CIFF','EDITOR','GEOMETRY','ACTIONS','PRESET','PRESET_RECIPE','EDITOR_SUPPORT'].map(name=>[name,true]));
    assert.equal(await run('Boolean(GLYPH_RUST_VALIDATION_READY && GLYPH_RUST_SAVE_METADATA_READY && GLYPH_RUST_CLST_READY && GLYPH_RUST_DYNAMIC_INSTALLED && GLYPH_RUST_LOAD_SAVE_READY && GLYPH_RUST_SNAPSHOTS_READY && GLYPH_RUST_DM_EDITOR_READY && GLYPH_RUST_PREVIEW_INSTALLED && GLYPH_RUST_CREATION_INSTALLED)'),true);
    assert.equal(await run('Boolean(GLYPH_RUST_PLACEMENT_READY && GLYPH_RUST_RENDERER_RULES_INSTALLED && GLYPH_RUST_WIZARD_INSTALLED)'),true);
    assert.equal(await run('Boolean(GLYPH_RUST_CANVAS_INSTALLED && GLYPH_RUST_EDITOR_UI_INSTALLED && GLYPH_RUST_WORKFLOW_INSTALLED)'),true);
    assert.deepEqual(await run("glyphRust.call('workspaceRules.selectionRetain',{previous:['visible','old'],names:['visible']})"),['visible']);
    assert.ok(await run('(async()=>{const fonts=await glyphFonts.list();return Array.isArray(fonts)?fonts.length:fonts.families?.length})()')>20);
    const record=await run(`glyphVersions.save({name:'Rust smoke.ciff',xml:'<ImageDesign>Тест😀</ImageDesign>',reason:'manual',label:'Rust'})`);
    assert.equal(record.name,'Rust smoke.ciff');
    assert.equal(await run(`glyphVersions.get(${JSON.stringify(record.id)}).then(value=>value.xml)`),'<ImageDesign>Тест😀</ImageDesign>');
    assert.equal((await run('glyphVersions.list()')).length,1);
    await run(`glyphVersions.remove(${JSON.stringify(record.id)})`);
    assert.equal((await run('glyphVersions.list()')).length,0);
    if (process.platform === 'win32') {
      const layout = await run(`(() => {
        const header = document.querySelector('.windowTitleBar');
        const drag = header.querySelector('.windowTitleBar__drag');
        const controls = header.querySelector('.windowTitleBar__controls');
        return {
          title: drag.textContent,
          dragEnabled: getComputedStyle(drag).getPropertyValue('-webkit-app-region') === 'drag',
          controlsClickable: getComputedStyle(controls).getPropertyValue('-webkit-app-region') === 'no-drag',
          toolbarBelow: document.querySelector('.topbar').getBoundingClientRect().top >= header.getBoundingClientRect().bottom,
        };
      })()`);
      assert.deepEqual(layout, { title: 'Glyph Studio', dragEnabled: true, controlsClickable: true, toolbarBelow: true });
      const titleBarInsets = () => run(`(() => {
        const bar = document.querySelector('.windowTitleBar').getBoundingClientRect();
        const brand = document.querySelector('.windowTitleBar__drag img').getBoundingClientRect();
        const button = document.getElementById('btnWindowClose').getBoundingClientRect();
        return { top: button.top - bar.top, left: brand.left - bar.left, right: bar.right - button.right };
      })()`);
      const expectedInsets = { top: 4, left: 12, right: 12 };
      assert.deepEqual(await titleBarInsets(), expectedInsets, 'maximized title bar insets');
      win.webContents.debugger.attach('1.3');
      async function hover(selector) {
        const position = selector ? await run(`(() => {
          const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        })()`) : { x: 400, y: 15 };
        await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...position });
        await waitFor(() => run(selector
          ? `document.querySelector(${JSON.stringify(selector)}).matches(':hover')`
          : "!document.querySelector('.windowTitleBar__button:hover, #btnCollapseLeftPanel:hover')"),
        `Pointer state did not update for ${selector ?? 'the empty title bar'}`);
        await run(`(() => {
          for (const button of document.querySelectorAll('.windowTitleBar__button, #btnCollapseLeftPanel')) {
            void getComputedStyle(button).backgroundColor;
            for (const animation of button.getAnimations()) {
              if (animation instanceof CSSTransition) animation.finish();
            }
          }
        })()`);
      }
      const buttonStyle = selector => run(`(() => {
        const style = getComputedStyle(document.querySelector(${JSON.stringify(selector)}));
        return [style.width, style.height, style.borderRadius, style.backgroundColor, style.color, style.borderWidth];
      })()`);
      const sidebar = '#btnCollapseLeftPanel';
      const transparent = 'rgba(0, 0, 0, 0)';
      const compactStyle = (reference, background = reference[3]) => ['32px', '32px', '8px', background, ...reference.slice(4)];
      for (const theme of ['light', 'dark']) {
        await run(`setUiTheme(${JSON.stringify(theme)})`);
        await hover(null);
        assert.equal(await run(`(() => {
          const header = getComputedStyle(document.querySelector('.windowTitleBar'));
          return header.backgroundColor === getComputedStyle(document.body).backgroundColor
            && header.boxShadow === 'none' && header.borderBottomWidth === '0px';
        })()`), true);
        const restingStyle = await buttonStyle(sidebar);
        await hover(sidebar);
        const hoverStyle = await buttonStyle(sidebar);
        assert.notEqual(hoverStyle[3], restingStyle[3], 'the reference button has a hover state');
        for (const selector of ['#btnWindowMinimize', '#btnWindowMaximize', '#btnWindowClose']) {
          await hover(null);
          assert.deepEqual(await buttonStyle(selector), compactStyle(restingStyle, transparent), `${theme} ${selector}`);
          await hover(selector);
          assert.deepEqual(await buttonStyle(selector), compactStyle(hoverStyle), `${theme} ${selector} hover`);
        }
      }
      await hover(null);
      const click = id => run(`document.getElementById(${JSON.stringify(id)}).click()`);
      async function waitFor(check, message) {
        for (let attempt = 0; attempt < 100; attempt++) {
          if (await check()) return;
          await delay(25);
        }
        throw new Error(message);
      }
      const label = () => run("document.querySelector('#btnWindowMaximize').getAttribute('aria-label')");
      await run("setUiLanguage('ru', { force: true })");
      await waitFor(async () => win.isMaximized() && await label() === 'Восстановить', 'initial maximized state');
      await click('btnWindowMaximize');
      await waitFor(async () => !win.isMaximized() && await label() === 'Развернуть', 'restore button');
      assert.deepEqual(await titleBarInsets(), expectedInsets, 'restored title bar insets');
      await click('btnWindowMaximize');
      await waitFor(async () => win.isMaximized() && await label() === 'Восстановить', 'maximize button');

      const titleBarVisibility = () => run("getComputedStyle(document.querySelector('.windowTitleBar')).visibility");
      const windowControls = ['btnWindowMinimize', 'btnWindowMaximize', 'btnWindowClose'];
      const hitWindowControls = () => run(`${JSON.stringify(windowControls)}.map(id => {
        const button = document.getElementById(id);
        const rect = button.getBoundingClientRect();
        if (getComputedStyle(button).visibility !== 'visible' || button.disabled) return null;
        return document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.closest('button')?.id;
      })`);
      const toolbarTop = () => run("document.querySelector('.topbar').getBoundingClientRect().top");
      const initialToolbarTop = await toolbarTop();
      await run("loadXml(buildEmptyTemplateXml('DataFlex 6330(53mm)','Continuous',32,24)); true");
      const modals = [
        ['newTemplateModal', 'openNewTemplateModal()', 'closeNewTemplateModal()'],
        ['imageModal', 'openImageModal()', 'closeImageModal()'],
        ['textBlockModal', 'openTextBlockModal()', 'closeTextBlockModal()'],
        ['textFieldModal', 'openTextFieldModal()', 'closeTextFieldModal()'],
        ['dataMatrixModal', 'openDataMatrixModal()', 'closeDataMatrixModal()'],
        ['offsetsEditorModal', "openAdvancedEditorModal('offsets')", "closeAdvancedEditorModal('offsets')"],
        ['hiddenFieldsEditorModal', "openAdvancedEditorModal('hidden')", "closeAdvancedEditorModal('hidden')"],
        ['dataMatrixEditorModal', "openAdvancedEditorModal('datamatrix')", "closeAdvancedEditorModal('datamatrix')"],
      ];
      for (const theme of ['light', 'dark']) {
        await run(`setUiTheme('${theme}')`);
        for (const [id, open, close] of modals) {
          await run(open);
          assert.equal(await titleBarVisibility(), 'hidden', `${theme}: ${id} hides the title bar`);
          assert.deepEqual(await hitWindowControls(), windowControls, `${theme}: ${id} keeps the window controls clickable`);
          assert.equal(await run(`document.elementFromPoint(innerWidth / 2, 10)?.closest('.modal')?.id`), id);
          assert.equal(await toolbarTop(), initialToolbarTop, 'opening a modal does not move the toolbar');
          await run(close);
          assert.equal(await titleBarVisibility(), 'visible', `${theme}: ${id} restores the title bar`);
        }
      }
      await run("openImageModal(); openNotificationModal('Test notification'); closeImageModal();");
      assert.equal(await titleBarVisibility(), 'hidden', 'the remaining modal keeps the title bar hidden');
      assert.deepEqual(await hitWindowControls(), windowControls);
      await run('closeNotificationModal()');
      assert.equal(await titleBarVisibility(), 'visible');
      await click('btnPrinterConfig');
      await waitFor(() => run("!!document.querySelector('.printerConfigModal')"), 'printer settings modal opens');
      assert.equal(await titleBarVisibility(), 'hidden', 'printer settings hides the title bar');
      assert.deepEqual(await hitWindowControls(), windowControls);
      await run("document.querySelector('.printerConfigModal .modal__close').click()");
      await waitFor(async () => await titleBarVisibility() === 'visible', 'printer settings restores the title bar');
      await run('openImageModal()');
      await click('btnWindowMaximize');
      await waitFor(async () => !win.isMaximized() && await label() === 'Развернуть', 'restore with a CSS modal');
      await click('btnWindowMaximize');
      await waitFor(async () => win.isMaximized() && await label() === 'Восстановить', 'maximize with a CSS modal');
      await click('btnWindowMinimize');
      await waitFor(() => win.isMinimized(), 'minimize with a CSS modal');
      win.restore();
      await waitFor(() => !win.isMinimized(), 'restore from minimized with a CSS modal');
      assert.equal(await run("!document.getElementById('imageModal').classList.contains('hidden')"), true);
      await run('closeImageModal()');
      await click('btnTemplateVersions');
      await waitFor(() => run("!!document.querySelector('dialog:modal .windowTitleBar__controls:popover-open')"), 'title bar over the versions dialog');
      assert.equal(await titleBarVisibility(), 'hidden', 'native modal hides the title bar strip');
      assert.deepEqual(await titleBarInsets(), expectedInsets, 'title bar insets over a modal');
      assert.deepEqual((await buttonStyle('#btnWindowClose')).slice(0, 4), ['32px', '32px', '8px', transparent], 'transparent title bar buttons over a modal');
      assert.deepEqual(await hitWindowControls(), windowControls);
      await click('btnWindowMaximize');
      await waitFor(async () => !win.isMaximized() && await label() === 'Развернуть', 'window controls work with a modal dialog');
      await run("document.querySelector('.templateVersions .modal__close').click()");
      await waitFor(() => run("!!document.querySelector('.windowTitleBar #btnWindowMaximize')"), 'controls return to title bar after closing a modal');
      assert.equal(await titleBarVisibility(), 'visible');
      win.maximize();
      await waitFor(async () => await label() === 'Восстановить', 'native maximization updates the button');
      win.unmaximize();
      await waitFor(async () => await label() === 'Развернуть', 'native restore updates the button');
      await click('btnWindowMinimize');
      await waitFor(() => win.isMinimized(), 'minimize button');
      win.restore();
      await waitFor(() => !win.isMinimized(), 'restore from minimized');
      console.log('PASS compact Windows title bar in both themes, equal insets and native window actions');
    }
    assert.deepEqual(errors,[]);
    const output=path.resolve(__dirname,'../output/rust');fs.mkdirSync(output,{recursive:true});
    fs.writeFileSync(path.join(output,'production-main.png'),(await win.webContents.capturePage()).toPNG());
    if (process.platform === 'win32') {
      const closed = new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Close button did not close the window.')), 5000);
        win.once('closed', () => { clearTimeout(timer); resolve(); });
      });
      await run("openImageModal(); setTimeout(() => document.getElementById('btnWindowClose').click(), 100); true");
      await closed;
      console.log('PASS Windows title bar close button');
    }
    console.log('PASS production main, sandboxed preload, Rust WASM startup, native font catalog, native version roundtrip, clean console');
    app.quit();
  }catch(error){console.error(error);app.exit(1);}
});
