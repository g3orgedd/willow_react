// Production protected renderer: collapsed and expanded sidebar icon controls.
// Uses an isolated profile and font bridge; no physical printer operations.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const sourceCss = process.argv.includes('--source-css');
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
const output = path.join(__dirname, 'output/sidebar-rail-style');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(os.tmpdir(), 'glyph-sidebar-rail-style-' + process.pid));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
let window;
const checks = [], errors = [];
const references = new Map();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const evaluate = code => window.webContents.executeJavaScript(code, true);
async function waitFor(code) { for (let i = 0; i < 400; i++) { if (await evaluate(code)) return; await delay(25); } throw new Error('Timed out: ' + code); }
async function check(name, run) { await run(); checks.push(name); console.log('PASS ' + name); }
const selectors = [
  '#btnInspectorExpand', '#btnInspectorAppSettingsCollapsed', '#btnInspectorObjectMenuCollapsed',
  '#btnOpenOffsetsEditorCollapsed', '#btnOpenHiddenFieldsEditorCollapsed', '#btnOpenDataMatrixEditorCollapsed',
  '#btnToggleFieldSearchCollapsed', '#btnObjectSetsCollapsed', '#btnShowHiddenOnCanvasCollapsed', '#btnAddObjectCollapsed',
  '#fieldsList .listItem:not(.listItem--active) .listItem__select',
];
const dialogButtons = ['#btnTemplateLibrary', '#btnPrinterConfig', '#btnTemplateVersions'];
async function styles(selector) {
  return evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),s=getComputedStyle(e),r=e.getBoundingClientRect();return {background:s.backgroundColor,color:s.color,border:s.borderTopWidth+' '+s.borderTopStyle+' '+s.borderTopColor,radius:s.borderRadius,width:r.width,height:r.height,opacity:s.opacity,visible:s.visibility==='visible'&&r.width>0&&!e.closest('[inert]'),disabled:e.disabled,label:e.getAttribute('aria-label')}})()`);
}
async function assertPanelArrowSize(selector) {
  const { width, height } = await styles(`${selector} > img`);
  assert.deepEqual({ width, height }, { width: 22, height: 22 }, selector);
}
async function hover(selector) {
  if (!selector) { window.webContents.sendInputEvent({ type: 'mouseMove', x: 500, y: 1 }); }
  else {
    const point = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
    window.webContents.sendInputEvent({ type: 'mouseMove', ...point });
  }
  await delay(220);
}
function surface(s) { return { background: s.background, color: s.color, border: s.border, radius: s.radius }; }
function tones(s) { return { background: s.background, color: s.color, border: s.border }; }
const transparentTones = style => ({ ...tones(style), background: 'rgba(0, 0, 0, 0)' });
async function pointerClick(selector) {
  await hover(selector);
  const point = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
  window.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
  await delay(100);
}
async function input(selector, value) {
  await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await delay(250);
}
async function capture(name) { fs.writeFileSync(path.join(output, name + '.png'), (await window.webContents.capturePage()).toPNG()); }
app.whenReady().then(async () => {
  ipcMain.handle('glyph:list-fonts', () => createFontCatalogService().list());
  ipcMain.handle('glyph:render-font', (_event, request) => fonts.render(request));
  ipcMain.handle('glyph:get-log-info', () => null); ipcMain.handle('glyph:flush-logs', () => null); ipcMain.on('glyph:log', () => {});
  ipcMain.on('glyph:get-system-tick-count', e => { e.returnValue = Math.trunc(os.uptime() * 1000) >>> 0; });
  protocol.handle('glyph', request => {
    const target = path.resolve(root, 'dist', decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '') || 'index.html');
    assert.ok(target.startsWith(path.join(root, 'dist') + path.sep));
    return net.fetch(pathToFileURL(target).toString());
  });
  window = new BrowserWindow({ show: false, width: 1500, height: 1000, webPreferences: { preload: path.join(root, 'electron/preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
  window.webContents.on('console-message', e => { if (e.level === 'error') errors.push(e.message); });
  await window.loadURL('glyph://app/index.html');
  window.webContents.focus(); window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready');
  if (sourceCss) await window.webContents.insertCSS(fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8'));
  await evaluate(`setUiLanguage('ru',{force:true});loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53.33,75));
    state.fields=['Alpha','Beta','Gamma'].map((name,index)=>createBaseField({name,printed:true,value:'Rail style',geom:{x:mmToInternal(2),y:mmToInternal(2+index*7),w:mmToInternal(20),h:getClarisoftTextFieldHeightInternal(10)}}));
    state.fieldByName=new Map(state.fields.map(f=>[f.name,f]));setSelectedNames(['Alpha']);activeFieldFilter='printed';renderAll();setInspectorCollapsed(true);setLeftPanelCollapsed(true,{focus:false});true`);
  await waitFor(`elInspectorPanel.classList.contains('inspector--compactReady')&&elLeftPanel.classList.contains('leftPanel--compactReady')`);
  await waitFor('nativeTextPreviewPending.size===0');
  await delay(400);
  const before = await evaluate('({fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo.length,redo:history.redo.length,selected:state.selectedName})');
  for (const width of [1200, 1500]) {
    window.setContentSize(width, 1000); await delay(350);
    for (const theme of ['light', 'dark']) {
      await evaluate(`setUiTheme('${theme}')`); await hover(null);
      await check(`${width}px ${theme}: all compact controls share the left arrow surface and retain 36px geometry`, async () => {
        const reference = await styles('#btnExpandLeftPanel');
        references.set(`${width}-${theme}`, { normal: reference });
        await assertPanelArrowSize('#btnExpandLeftPanel');
        await assertPanelArrowSize('#btnInspectorExpand');
        assert.equal(reference.visible, true); assert.equal(reference.width, 36); assert.equal(reference.height, 36);
        for (const selector of selectors) {
          const actual = await styles(selector);
          assert.equal(actual.visible, true, selector); assert.equal(actual.disabled, false, selector);
          assert.equal(actual.width, 36, selector); assert.equal(actual.height, 36, selector); assert.ok(actual.label, selector);
          assert.deepEqual(surface(actual), surface(reference), selector);
        }
      });
      await check(`${width}px ${theme}: native pointer hover matches the left arrow on every compact control`, async () => {
        await hover('#btnExpandLeftPanel'); const reference = await styles('#btnExpandLeftPanel');
        references.get(`${width}-${theme}`).hover = reference;
        const normal = await (hover(null).then(() => styles('#btnExpandLeftPanel')));
        assert.notEqual(reference.background, normal.background);
        for (const selector of selectors) {
          await hover(selector); assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector)}).matches(':hover')`), true, selector);
          assert.deepEqual(surface(await styles(selector)), surface(reference), selector);
        }
        const hoveredRow = await styles('#fieldsList .listItem:not(.listItem--active):hover');
        assert.equal(hoveredRow.border, '1px solid rgba(0, 0, 0, 0)');
        assert.equal(hoveredRow.background, 'rgba(0, 0, 0, 0)');
        if (width === 1200 && theme === 'light') await capture('compact-object-hover');
      });
      await check(`${width}px ${theme}: selected fields and active search retain their distinct state`, async () => {
        await hover(null);
        const normal = await styles('#btnExpandLeftPanel'), selected = await styles('#fieldsList .listItem--active .listItem__select');
        assert.notEqual(selected.background, normal.background);
        await hover('#fieldsList .listItem--active .listItem__select');
        assert.equal((await styles('#fieldsList .listItem--active .listItem__select')).background, selected.background);
        await hover(null);
        await evaluate(`document.querySelector('#btnToggleFieldSearchCollapsed').classList.add('leftPanel__searchButton--active')`);
        await delay(220);
        assert.notEqual((await styles('#btnToggleFieldSearchCollapsed')).background, normal.background);
        await hover('#btnToggleFieldSearchCollapsed');
        assert.notEqual((await styles('#btnToggleFieldSearchCollapsed')).background, (await (hover('#btnExpandLeftPanel').then(() => styles('#btnExpandLeftPanel')))).background);
        await evaluate(`document.querySelector('#btnToggleFieldSearchCollapsed').classList.remove('leftPanel__searchButton--active')`);
        await hover(null);
      });
      await capture(`${theme}-${width}`);
    }
  }
  await check('hover and theme changes preserve template contents, selection and undo history', async () => {
    assert.deepEqual(await evaluate('({fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo.length,redo:history.redo.length,selected:state.selectedName})'), before);
  });
  await evaluate('setInspectorCollapsed(false);setLeftPanelCollapsed(false,{focus:false});true');
  await delay(400);
  await check('DataMatrix add icons match the neighboring tool icon color and scale', async () => {
    const icons = await evaluate(`(async () => {
      const selectors = ['#addDataMatrix img', '#addFixedText img', '[data-add-object-target="addDataMatrix"] img'];
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 120;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      return Promise.all(selectors.map(async selector => {
        const icon = document.querySelector(selector);
        await icon.decode();
        ctx.clearRect(0, 0, 120, 120);
        ctx.drawImage(icon, 0, 0, 120, 120);
        const pixels = ctx.getImageData(0, 0, 120, 120).data;
        const x = [], y = [];
        let color;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3] < 128) continue;
          x.push(i / 4 % 120); y.push(Math.floor(i / 4 / 120));
          if (pixels[i + 3] === 255) color = Array.from(pixels.slice(i, i + 3));
        }
        return { color, size: 1 + Math.max(Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)) };
      }));
    })()`);
    for (const index of [0, 2]) {
      assert.deepEqual(icons[index].color, icons[1].color);
      assert.ok(Math.abs(icons[index].size - icons[1].size) <= 1, JSON.stringify(icons));
    }
  });
  const sectionToggle = '#propsPanel .inspectorSection:first-child .inspectorSection__toggle';
  const expandedSelectors = [
    ['#btnToggleFieldSearch', 36, '12px'], ['#btnCollapseLeftPanel', 36, '12px'],
    ['#btnShowHiddenOnCanvas', 36, '12px'],
    ['#fieldsList .listItem--active .listItem__menu', 32, '12px'],
    ['#fieldsList .listItem:not(.listItem--active) .listItem__menu', 32, '12px'],
    ['#btnInspectorAppSettings', 36, '12px'], ['#btnInspectorObjectMenu', 36, '12px'],
    ['#btnInspectorCollapse', 36, '12px'],
    [sectionToggle, 32, '10px'],
  ];
  for (const width of [1200, 1500]) {
    window.setContentSize(width, 1000); await delay(350);
    for (const theme of ['light', 'dark']) {
      await evaluate(`setUiTheme('${theme}')`); await hover(null);
      const expected = references.get(`${width}-${theme}`);
      await check(`${width}px ${theme}: toolbar dialogs follow the history controls and share the sidebar icon style`, async () => {
        const arrow = await styles('#btnCollapseLeftPanel');
        const geometry = await evaluate(`(() => {
          const group = document.querySelector('.utilityGroup--dialogs');
          const history = document.querySelector('.utilityGroup--history');
          const divider = history.nextElementSibling;
          const reference = group.nextElementSibling;
          const left = history.getBoundingClientRect();
          const line = divider.getBoundingClientRect();
          const right = group.getBoundingClientRect();
          const referenceLine = reference.getBoundingClientRect();
          const icon = document.querySelector('#btnTemplateLibrary img');
          return {
            ids: Array.from(group.children, button => button.id),
            folderIcon: icon.src.endsWith('/folder_open_24dp.svg') && icon.naturalWidth > 0,
            separated: line.width === referenceLine.width && line.height === referenceLine.height &&
              getComputedStyle(divider).backgroundColor === getComputedStyle(reference).backgroundColor &&
              left.right < line.left && line.right < right.left
          };
        })()`);
        assert.deepEqual(geometry.ids, dialogButtons.map(selector => selector.slice(1)));
        assert.equal(geometry.folderIcon, true);
        assert.equal(geometry.separated, true);
        assert.equal((await styles('#btnUndo')).background, 'rgba(0, 0, 0, 0)');
        for (const selector of dialogButtons) {
          await hover(null);
          const button = await styles(selector);
          assert.equal(button.width, arrow.width, selector);
          assert.equal(button.height, arrow.height, selector);
          assert.ok(button.label, selector);
          assert.equal(await evaluate(`document.querySelector('${selector}').hasAttribute('title')`), false, selector);
          assert.deepEqual(surface(button), surface(expected.normal), selector);
          await hover(selector);
          assert.deepEqual(surface(await styles(selector)), surface(expected.hover), selector);
        }
        await hover(null);
        if (width === 1500) {
          const area = await evaluate(`(() => {
            const first = document.querySelector('#btnUndo').getBoundingClientRect();
            const last = document.querySelector('.utilityGroup--dialogs + .topbarDivider').getBoundingClientRect();
            const x = Math.floor(first.left) - 8;
            const y = Math.floor(first.top) - 8;
            return { x, y, width: Math.ceil(last.right) - x + 8, height: Math.ceil(first.bottom) - y + 8 };
          })()`);
          fs.writeFileSync(path.join(output, `toolbar-dialogs-${theme}.png`), (await window.webContents.capturePage(area)).toPNG());
        }
      });
      await check(`${width}px ${theme}: expanded sidebar icon controls share the arrow tones and retain their sizes`, async () => {
        await assertPanelArrowSize('#btnCollapseLeftPanel');
        await assertPanelArrowSize('#btnInspectorCollapse');
        for (const [selector, size, radius] of expandedSelectors) {
          const actual = await styles(selector);
          assert.equal(actual.visible, true, selector); assert.equal(actual.disabled, false, selector); assert.ok(actual.label, selector);
          assert.equal(actual.width, size, selector); assert.equal(actual.height, size, selector); assert.equal(actual.radius, radius, selector);
          const hoverOnly = selector === sectionToggle || selector.endsWith('.listItem__menu');
          assert.deepEqual(tones(actual), hoverOnly ? transparentTones(expected.normal) : tones(expected.normal), selector);
        }
      });
      await check(`${width}px ${theme}: object menu hover uses the tab close background`, async () => {
        const row = '#fieldsList .listItem:not(.listItem--active)';
        const restingRow = await styles(row);
        await hover(`${row} .listItem__select`);
        const hoveredRow = await styles(`${row}:hover`);
        assert.equal(hoveredRow.border, '1px solid rgba(0, 0, 0, 0)');
        assert.notEqual(hoveredRow.background, restingRow.background);
        const tabClose = '.templateTab.is-active .templateTab__close';
        await hover(tabClose);
        const menuHoverBackground = (await styles(`${tabClose}:hover`)).background;
        for (const [selector] of expandedSelectors) {
          await hover(selector); assert.equal(await evaluate(`document.querySelector(${JSON.stringify(selector)}).matches(':hover')`), true, selector);
          const expectedTones = tones(expected.hover);
          if (selector.endsWith('.listItem__menu')) expectedTones.background = menuHoverBackground;
          assert.deepEqual(tones(await styles(selector)), expectedTones, selector);
        }
        await hover(null);
        await evaluate('document.activeElement.blur()');
        window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
        window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
        await delay(100);
        for (const selector of ['#fieldsList .listItem--active .listItem__menu', sectionToggle]) {
          await evaluate(`document.querySelector('${selector}').focus()`);
          await delay(220);
          assert.equal(await evaluate(`document.querySelector('${selector}').matches(':focus-visible')`), true, selector);
          assert.equal((await styles(selector)).background, 'rgba(0, 0, 0, 0)', selector);
        }
        await evaluate('document.activeElement.blur()');
      });
      await check(`${width}px ${theme}: search stays active while its clear button uses the common icon style`, async () => {
        await pointerClick('#btnToggleFieldSearch'); await delay(250);
        assert.equal(await evaluate(`document.querySelector('#leftPanelSearch').classList.contains('leftPanelSearch--open')`), true);
        await input('#fieldSearch', 'Alpha'); await hover(null);
        assert.notEqual((await styles('#btnToggleFieldSearch')).background, expected.normal.background);
        const clear = await styles('#btnCloseFieldSearch');
        assert.equal(clear.visible, true); assert.equal(clear.width, 32); assert.equal(clear.height, 32); assert.equal(clear.radius, '12px');
        assert.deepEqual(tones(clear), tones(expected.normal));
        await hover('#btnCloseFieldSearch'); assert.deepEqual(tones(await styles('#btnCloseFieldSearch')), tones(expected.hover));
        await pointerClick('#btnCloseFieldSearch');
        assert.equal(await evaluate(`document.querySelector('#fieldSearch').value`), '');
        assert.equal(await evaluate(`document.querySelector('#btnCloseFieldSearch').hidden`), true);
        await pointerClick('#btnToggleFieldSearch'); await delay(250); await hover(null);
        assert.equal(await evaluate(`document.querySelector('#leftPanelSearch').classList.contains('leftPanelSearch--open')`), false);
        assert.deepEqual(tones(await styles('#btnToggleFieldSearch')), tones(expected.normal));
      });
      if (width === 1500) await check(`${theme}: expanded popup, visibility, disclosure and collapse actions retain their behavior`, async () => {
        for (const [trigger, popup, persistentTint] of [['#btnInspectorAppSettings', '#inspectorAppSettings', true], ['#btnInspectorObjectMenu', '#inspectorObjectMenu', true], ['#fieldsList .listItem--active .listItem__menu', '#inspectorObjectMenu', false]]) {
          await pointerClick(trigger); await hover(null);
          assert.equal(await evaluate(`document.querySelector('${popup}').classList.contains('hidden')`), false, trigger);
          assert.equal(await evaluate(`document.querySelector(${JSON.stringify(trigger)}).getAttribute('aria-expanded')`), 'true', trigger);
          assert.deepEqual(tones(await styles(trigger)), persistentTint ? tones(expected.hover) : transparentTones(expected.normal), trigger);
          window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
          window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' }); await delay(150); await hover(null);
          assert.equal(await evaluate(`document.querySelector('${popup}').classList.contains('hidden')`), true, trigger);
        }
        const visibility = await evaluate('state.showHiddenOnCanvas');
        await pointerClick('#btnShowHiddenOnCanvas');
        assert.equal(await evaluate('state.showHiddenOnCanvas'), !visibility);
        assert.equal(await evaluate(`document.querySelector('#btnShowHiddenOnCanvas').getAttribute('aria-pressed')`), String(!visibility));
        await pointerClick('#btnShowHiddenOnCanvas'); assert.equal(await evaluate('state.showHiddenOnCanvas'), visibility);
        const toggle = sectionToggle;
        const assertSectionGlyph = async expanded => {
          const strokes = await evaluate(`(() => {
            const button = document.querySelector('${toggle}');
            return ['::before', '::after'].map(part => {
              const { width, height, transform } = getComputedStyle(button, part);
              const matrix = transform === 'none' ? new DOMMatrixReadOnly() : new DOMMatrixReadOnly(transform);
              const rotation = Math.round(Math.atan2(matrix.b, matrix.a) * 180 / Math.PI);
              return { width, height, rotation };
            });
          })()`);
          assert.deepEqual(strokes, [
            { width: '12px', height: '2px', rotation: 0 },
            { width: '12px', height: '2px', rotation: expanded ? 0 : 90 },
          ]);
        };
        const open = await evaluate(`document.querySelector('${toggle}').getAttribute('aria-expanded')`);
        await assertSectionGlyph(open === 'true');
        await pointerClick(toggle); await delay(250); await hover(null);
        assert.equal(await evaluate(`document.querySelector('${toggle}').getAttribute('aria-expanded')`), open === 'true' ? 'false' : 'true');
        await assertSectionGlyph(open !== 'true');
        assert.deepEqual(tones(await styles(toggle)), transparentTones(expected.normal));
        await pointerClick(toggle); await delay(250);
        assert.equal(await evaluate(`document.querySelector('${toggle}').getAttribute('aria-expanded')`), open);
        await pointerClick('#btnCollapseLeftPanel'); await delay(350);
        assert.equal(await evaluate(`elLeftPanel.dataset.collapsed`), 'true');
        await pointerClick('#btnExpandLeftPanel'); await delay(350);
        assert.equal(await evaluate(`elLeftPanel.dataset.collapsed`), 'false');
        await pointerClick('#btnInspectorCollapse'); await delay(350);
        assert.equal(await evaluate(`elInspectorPanel.dataset.collapsed`), 'true');
        await pointerClick('#btnInspectorExpand'); await delay(350);
        assert.equal(await evaluate(`elInspectorPanel.dataset.collapsed`), 'false');
        await hover(null);
      });
      await capture(`expanded-${theme}-${width}`);
    }
  }
  await check('expanded sidebar icon interactions preserve template contents, selection and undo history', async () => {
    assert.deepEqual(await evaluate('({fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo.length,redo:history.redo.length,selected:state.selectedName})'), before);
  });
  await evaluate('setInspectorCollapsed(true);setLeftPanelCollapsed(true,{focus:false});true'); await delay(400);
  await check('disabled editor controls retain opacity and reject pointer actions without a template', async () => {
    await evaluate('state.xmlDoc=null;syncInspectorShell([]);true');
    for (const selector of ['#btnOpenOffsetsEditorCollapsed', '#btnOpenHiddenFieldsEditorCollapsed']) {
      const s = await styles(selector); assert.equal(s.disabled, true); assert.equal(s.opacity, '0.48');
      assert.equal(await evaluate(`getComputedStyle(document.querySelector('${selector}')).pointerEvents`), 'none');
    }
  });
  await check('360px layout keeps compact rails hidden and returns controls to mobile header', async () => {
    window.setContentSize(360, 900); await delay(350);
    for (const selector of ['#btnExpandLeftPanel', '#btnInspectorExpand', '#leftPanelCollapsedActions']) assert.equal(await evaluate(`getComputedStyle(document.querySelector('${selector}')).display`), 'none', selector);
    assert.equal(await evaluate(`document.querySelector('#btnInspectorAppSettings').parentElement.classList.contains('inspectorHeader__actions')`), true);
    const tools = await evaluate(`(() => {
      const group = document.querySelector('.utilityGroup--dialogs');
      const bounds = group.getBoundingClientRect();
      const history = document.querySelector('.utilityGroup--history').getBoundingClientRect();
      const buttons = Array.from(group.querySelectorAll('button'), button => button.getBoundingClientRect());
      return buttons.length === 3 && history.bottom <= bounds.top && buttons.every(button =>
        button.width === 44 && button.height === 44 && button.left >= 0 && button.right <= innerWidth
      );
    })()`);
    assert.equal(tools, true);
    await capture('mobile-360');
  });
  assert.equal(await evaluate('state.selectedName'), before.selected);
  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ sourceCss, passed: checks.length, checks, errors }, null, 2));
  console.log(JSON.stringify({ passed: checks.length, output })); fonts.dispose(); app.exit(0);
}).catch(async error => {
  console.error(error.stack);
  try { await capture('failure'); } catch {}
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ checks, error: error.stack, errors }, null, 2));
  fonts.dispose(); app.exit(1);
});
