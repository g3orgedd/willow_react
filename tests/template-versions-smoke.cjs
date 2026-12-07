const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [__filename], { env, windowsHide: true, stdio: 'inherit', timeout: 120000 });
  if (result.error) throw result.error; process.exit(result.status ?? 1);
}
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const { createTemplateVersionStore } = require('../electron/template-versions.cjs');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'glyph-versions-ui-'));
const output = path.join(root, 'tests/output/template-versions'); fs.mkdirSync(output, { recursive: true });
app.setPath('userData', profile); app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
let window; const checks = [], errors = [], fonts = createFontRendererService();
const store = createTemplateVersionStore(path.join(profile, 'versions'));
ipcMain.handle('glyph:get-log-info', () => null); ipcMain.handle('glyph:flush-logs', () => null); ipcMain.on('glyph:log', () => {});
ipcMain.on('glyph:get-system-tick-count', event => { event.returnValue = Math.floor(os.uptime() * 1000) >>> 0; });
for (const method of ['list', 'get', 'save', 'rename', 'remove']) ipcMain.handle('glyph:versions-' + method, (_event, request) => store[method](request));
ipcMain.handle('glyph:list-fonts', () => createFontCatalogService().list());
ipcMain.handle('glyph:render-font', (_event, request) => fonts.render(request));
const evaluate = code => window.webContents.executeJavaScript(code, true);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(code) { for (let i = 0; i < 200; i++) { if (await evaluate(code)) return; await delay(50); } throw new Error('Timed out: ' + code); }
async function check(name, action) { await action(); checks.push(name); console.log('PASS ' + name); }
async function button(label) {
  await evaluate(`Array.from(document.querySelectorAll('.templateVersions button')).find(button =>
    button.textContent.trim() === ${JSON.stringify(label)} || button.getAttribute('aria-label') === ${JSON.stringify(label)}
  ).click()`);
  await delay(70);
}
async function input(selector, value) { await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`); await delay(60); }
const snapshot = "JSON.stringify({tabs:getPrinterTemplateTabs(),fields:state.fields.map(f=>({name:f.name,x:f.x,y:f.y,w:f.w,h:f.h,data:f.data})),undo:state.history?.length,redo:state.redo?.length})";
async function openVersions() {
  await evaluate('document.querySelector("#btnTemplateVersions").click()');
  await waitFor('document.querySelector(".templateVersions")?.closest("dialog").open && !document.querySelector(".templateVersions__toolbar > button").disabled');
}
async function printerButtonStyles() {
  await evaluate('document.querySelector("#btnPrinterConfig").click()');
  await waitFor('!!document.querySelector(".printerConfig")');
  await evaluate("Array.from(document.querySelectorAll('.printerConfig__views button')).find(b=>/Templates|Шаблоны/.test(b.getAttribute('aria-label'))).click()");
  await waitFor('!document.querySelector(".printerJobs").hidden');
  await delay(180);
  const result = await evaluate(`(()=>{
    const style=selector=>{const s=getComputedStyle(document.querySelector(selector));return {radius:s.borderTopLeftRadius,border:s.borderTopWidth,minHeight:s.minHeight,padding:s.padding,font:s.font,fontFamily:s.fontFamily,fontSize:s.fontSize,background:s.backgroundColor,color:s.color,opacity:s.opacity}};
    const panel=selector=>{const s=getComputedStyle(document.querySelector(selector));return {radius:s.borderRadius,border:s.borderTop,background:s.backgroundColor}};
    return {tonal:style('.printerJobs__toolbar > button'),disabled:style('.printerJobs__receive > button:first-of-type'),compare:style('.printerJobs__previewActions > button'),
      table:panel('.printerJobs__table'),preview:panel('.printerJobs__preview')};
  })()`);
  await evaluate('document.querySelector(".printerConfig .modal__close").click()');
  await waitFor('!document.querySelector(".printerConfig")');
  return result;
}
async function run() {
  protocol.handle('glyph', request => net.fetch(pathToFileURL(path.join(root, 'dist', decodeURIComponent(new URL(request.url).pathname))).toString()));
  window = new BrowserWindow({ show: false, width: 1200, height: 1000, webPreferences: { offscreen: true, preload: path.join(root, 'electron/preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  window.webContents.on('console-message', event => { if (event.level === 'error') errors.push(event.message); });
  await window.loadURL('glyph://app/index.html');
  window.webContents.debugger.attach('1.3'); await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__');
  const data = fs.readFileSync(path.join(root, 'tests/fixtures/printer-readback/16x16_31-source.ciff'));
  const xml = data[0] === 0xff ? data.subarray(2).toString('utf16le') : data.toString('utf8');
  await evaluate(`setUiLanguage('ru',{force:true});openXmlInNewTemplateTab(${JSON.stringify(xml)},'Версии.ciff')`);
  await check('manual snapshot preserves active tab, dirty state, fields and history', async () => {
    const before = await evaluate(snapshot); await openVersions();
    await waitFor('document.querySelector(".templateVersions__preview .printerJobs__previewEmpty")?.textContent === "Выберите версию"');
    for (const theme of ['dark', 'light']) {
      const compare = await evaluate(`(() => {
        setUiTheme(${JSON.stringify(theme)});
        const button = document.querySelector('.templateVersions__preview .printerJobs__previewActions button');
        return { disabled: button.disabled, background: getComputedStyle(button).backgroundColor };
      })()`);
      assert.equal(compare.disabled, true);
      assert.equal(compare.background, 'rgba(0, 0, 0, 0)', `${theme} disabled Compare background`);
    }
    assert.equal(await evaluate('document.querySelector(".templateVersions__edit").disabled'), true);
    await button('Сохранить версию');
    await waitFor('document.querySelectorAll(".templateVersions__row").length===1 && !!document.querySelector(".templateInspection__sheet")');
    assert.equal(await evaluate(snapshot), before);
    assert.equal((await store.list()).length, 1);
  });
  await check('named versions persist and exact XML can be read by a new store instance', async () => {
    assert.equal(await evaluate('!!document.querySelector(".templateVersions__rename")'), false);
    await button('Переименовать');
    await waitFor('document.activeElement.matches(".templateVersions__rename input")');
    await input('.templateVersions__rename input', 'Проверено на линии');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' });
    window.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' });
    await waitFor('document.querySelector(".templateVersions__row strong")?.textContent === "Проверено на линии"');
    await waitFor('document.activeElement.matches(".templateVersions__edit")');
    const fresh = createTemplateVersionStore(path.join(profile, 'versions')), list = await fresh.list();
    assert.equal(list[0].label, 'Проверено на линии'); assert.ok((await fresh.get(list[0].id)).xml.includes('ImageDesign'));
    await button('Переименовать');
    await input('.templateVersions__rename input', 'Отменённое имя');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor('document.querySelector(".templateVersions")?.closest("dialog").open && !document.querySelector(".templateVersions__rename")');
    assert.equal((await fresh.list())[0].label, 'Проверено на линии');
  });
  await check('version controls fit both themes and languages and the rename editor fits inside the selected card', async () => {
    await evaluate('document.querySelector(".templateVersions .modal__close").click()');
    for (const width of [1200, 360]) for (const theme of ['light', 'dark']) for (const language of ['ru', 'en']) {
      window.setContentSize(width, width === 360 ? 720 : 1000);
      await evaluate(`setUiTheme(${JSON.stringify(theme)});setUiLanguage(${JSON.stringify(language)},{force:true})`);
      const reference = await printerButtonStyles();
      await openVersions();
      await evaluate('document.querySelector(".templateVersions__row").click()');
      await waitFor('!!document.querySelector(".templateVersions__edit:enabled") && document.querySelector(".templateVersions__preview svg")?.style.maxHeight === "none"');
      assert.equal(await evaluate('!!document.querySelector(".templateVersions__rename")'), false);
      await delay(180);
      const panes = await evaluate(`(() => {
        const table = document.querySelector('.templateVersions__list'), preview = document.querySelector('.templateVersions__preview');
        const surface = element => { const s = getComputedStyle(element); return { radius:s.borderRadius,border:s.borderTop,background:s.backgroundColor }; };
        const sheet = preview.querySelector('svg.templateInspection__sheet'), stage = sheet.parentElement.getBoundingClientRect(), paper = sheet.getBoundingClientRect();
        const meta = preview.querySelector('.templateInspection__meta').getBoundingClientRect();
        return { table: surface(table), preview: surface(preview), equal: Math.abs(table.offsetHeight - preview.offsetHeight) <= 1,
          fitted: paper.left >= stage.left && paper.right <= stage.right && paper.top >= stage.top && paper.bottom <= meta.top && paper.height > 100,
          ratio: Math.abs(paper.width / paper.height - sheet.viewBox.baseVal.width / sheet.viewBox.baseVal.height) };
      })()`);
      assert.deepEqual(panes.table, reference.table);
      assert.deepEqual(panes.preview, reference.preview);
      assert.ok(panes.fitted && panes.ratio < .01 && (width === 360 || panes.equal), JSON.stringify(panes));
      assert.ok(await evaluate(`(() => {
        const edit = document.querySelector('.templateVersions__edit');
        const open = edit.nextElementSibling;
        const pencil = edit.getBoundingClientRect(), openButton = open.getBoundingClientRect();
        return edit.parentElement.matches('.templateVersions > .modal__actions') && ['Открыть', 'Open'].includes(open.textContent)
          && pencil.width >= 40 && pencil.height === openButton.height && pencil.top === openButton.top && pencil.right < openButton.left;
      })()`), `${width}px ${theme} ${language}: rename sits next to open in the footer`);
      await evaluate('document.querySelector(".templateVersions__edit").click()');
      await waitFor('!!document.querySelector(".templateVersions__rename input")');
      await delay(180);
      const actual = await evaluate(`(()=>{
        const style=e=>{const s=getComputedStyle(e);return {radius:s.borderTopLeftRadius,border:s.borderTopWidth,minHeight:s.minHeight,padding:s.padding,font:s.font,fontFamily:s.fontFamily,fontSize:s.fontSize,background:s.backgroundColor,color:s.color,opacity:s.opacity}};
        const all=Array.from(document.querySelectorAll('.templateVersions .btn:not(.modal__close):not(.appSearchField__clear)'));
        const rename=document.querySelector('.templateVersions__rename button'),input=document.querySelector('.templateVersions__rename input'),b=rename.getBoundingClientRect(),i=input.getBoundingClientRect(),r=document.querySelector('.templateVersions').getBoundingClientRect();
        const card = rename.closest('tr').getBoundingClientRect();
        const cancel = document.querySelector('.templateVersions__rename button[type="button"]').getBoundingClientRect();
        return {save:style(document.querySelector('.templateVersions__toolbar > button')),compare:style(document.querySelector('.templateVersions__preview .printerJobs__previewActions button')),rename:style(rename),buttons:all.map(style),layout:{inputTop:i.top,inputRight:i.right,inputHeight:i.height,buttonTop:b.top,buttonLeft:b.left,buttonHeight:b.height,insideCard:i.left>=card.left&&cancel.right<=card.right,buttonOverflow:rename.scrollWidth-rename.clientWidth,dialogOverflow:document.querySelector('.templateVersions').scrollWidth-document.querySelector('.templateVersions').clientWidth,left:r.left,right:r.right,width:innerWidth}};
      })()`);
      const context = `${width}px ${theme} ${language}`;
      for (const style of actual.buttons) {
        assert.equal(style.radius, reference.tonal.radius, context + ' radius');
        assert.equal(style.border, reference.tonal.border, context + ' border');
        assert.equal(style.fontFamily, reference.tonal.fontFamily, context + ' font family');
      }
      assert.equal(actual.save.fontSize, reference.tonal.fontSize, context + ' toolbar font size');
      assert.equal(actual.compare.fontSize, reference.compare.fontSize, context + ' comparison font size');
      assert.equal(actual.save.background, reference.tonal.background, context + ' tonal surface');
      assert.equal(actual.save.color, reference.tonal.color, context + ' tonal color');
      assert.equal(actual.rename.background, reference.disabled.background, context + ' disabled surface');
      assert.equal(actual.rename.color, reference.disabled.color, context + ' disabled color');
      const geometry = actual.layout;
      assert.ok(Math.abs(geometry.inputTop - geometry.buttonTop) < 1 && Math.abs(geometry.inputHeight - geometry.buttonHeight) < 1 && geometry.buttonLeft >= geometry.inputRight, context + ': ' + JSON.stringify(geometry));
      assert.equal(geometry.insideCard, true, context + ' rename controls fit the selected card');
      assert.ok(geometry.buttonOverflow <= 1 && geometry.dialogOverflow === 0 && geometry.left >= 0 && geometry.right <= geometry.width, context + ' overflow: ' + JSON.stringify(geometry));
      await input('.templateVersions__rename input', 'Temporary name');
      await waitFor('document.querySelector(".templateVersions__rename button[type=submit]:enabled")?.matches(":enabled")');
      await delay(180);
      assert.ok(await evaluate(`(() => {
        const form = document.querySelector('.templateVersions__rename');
        const rowBackground = getComputedStyle(form.closest('tr')).backgroundColor;
        return Array.from(form.querySelectorAll('button')).every(button => {
          const style = getComputedStyle(button);
          return !button.disabled && !button.hasAttribute('title') && button.getAttribute('aria-label')
            && style.backgroundColor !== rowBackground && style.boxShadow !== 'none';
        });
      })()`), context + ' enabled rename controls have contrasting surfaces and accessible names without tooltips');
      if (width === 1200 && language === 'ru') fs.writeFileSync(path.join(output, `rename-${theme}.png`), (await window.webContents.capturePage()).toPNG());
      await evaluate('document.querySelector(".templateVersions__rename button[type=button]").click()');
      await waitFor('!document.querySelector(".templateVersions__rename")');
      fs.writeFileSync(path.join(output, `controls-${width}-${theme}-${language}.png`), (await window.webContents.capturePage()).toPNG());
      await evaluate('document.querySelector(".templateVersions .modal__close").click()');
    }
    window.setContentSize(1200, 1000); await evaluate("setUiTheme('light');setUiLanguage('ru',{force:true})"); await openVersions();
  });
  await check('snapshot comparison does not change either open document', async () => {
    await evaluate('document.querySelector(".templateVersions .modal__close").click()');
    await evaluate(`openXmlInNewTemplateTab(${JSON.stringify(xml.replace(/<X>(\d+)<\/X>/, '<X>200</X>'))},'Изменённый.ciff')`);
    const before = await evaluate(snapshot); await openVersions(); await evaluate('document.querySelector(".templateVersions__row").click()');
    await waitFor('!!document.querySelector(".templateInspection__sheet")'); await button('Сравнить с текущим');
    await waitFor('!!document.querySelector(".templateComparison")'); assert.equal(await evaluate(snapshot), before);
    assert.equal(await evaluate('document.querySelector(".templateVersions__preview .printerJobs__previewHeader > span").textContent'), 'Сравнение');
    await delay(180);
    fs.writeFileSync(path.join(output, 'compare-light.png'), (await window.webContents.capturePage()).toPNG());
    await button('Предпросмотр');
    await waitFor('!document.querySelector(".templateComparison") && !!document.querySelector(".templateVersions__preview svg.templateInspection__sheet")');
  });
  await check('opening a version creates a new tab and leaves existing documents untouched', async () => {
    const before = await evaluate('getPrinterTemplateTabs().length'); await button('Открыть');
    await waitFor('!document.querySelector(".templateVersions")');
    assert.equal(await evaluate('getPrinterTemplateTabs().length'), before + 1);
  });
  await check('version dialog fits narrow windows and Escape closes it', async () => {
    window.setContentSize(360, 720); await evaluate("setUiTheme('dark')"); await openVersions(); await evaluate('document.querySelector(".templateVersions__row").click()');
    await waitFor('!!document.querySelector(".templateInspection__sheet")'); await delay(200);
    const bounds = await evaluate("(()=>{const e=document.querySelector('.templateVersions'),r=e.getBoundingClientRect();return {left:r.left,right:r.right,bottom:r.bottom,w:innerWidth,h:innerHeight,overflow:e.scrollWidth-e.clientWidth}})()");
    assert.ok(bounds.left >= 0 && bounds.right <= bounds.w && bounds.bottom <= bounds.h && bounds.overflow === 0, JSON.stringify(bounds));
    fs.writeFileSync(path.join(output, 'versions-360-dark.png'), (await window.webContents.capturePage()).toPNG());
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor('!document.querySelector(".templateVersions")');
  });
  await check('a populated version table keeps metadata, independent scrolling, search and delete', async () => {
    for (let index = 1; index <= 10; index++) {
      await store.save({ xml, name: `Шаблон ${index}.ciff`, reason: index % 2 ? 'send' : 'replace', endpoint: { host: '192.168.1.31', port: 3001 } });
    }
    window.setContentSize(1200, 900);
    await evaluate("setUiTheme('light');setUiLanguage('ru',{force:true})");
    await openVersions();
    await waitFor('document.querySelectorAll(".templateVersions__list tbody tr").length === 11');
    await evaluate('document.querySelector(".templateVersions__row").click()');
    await waitFor('document.querySelector(".templateVersions__preview .templateInspection__meta strong")?.textContent === "Шаблон 10.ciff"');
    await delay(200);
    fs.writeFileSync(path.join(output, 'versions-printer-layout.png'), (await window.webContents.capturePage()).toPNG());
    assert.ok(await evaluate(`(() => {
      const list = document.querySelector('.templateVersions__list');
      return list.scrollHeight > list.clientHeight && getComputedStyle(list.querySelector('th')).position === 'sticky'
        && list.querySelector('.is-selected time').dateTime && list.querySelector('.is-selected .templateVersions__date small').title === '192.168.1.31:3001';
    })()`));
    await input('.templateVersions input[type=search]', 'Шаблон 10');
    await waitFor('document.querySelectorAll(".templateVersions__list tbody tr").length === 1');
    await button('Удалить'); await button('Отмена');
    assert.equal((await store.list()).length, 11);
    await button('Удалить'); await button('Удалить');
    await waitFor('!document.querySelector(".templateVersions__list tbody tr")');
    assert.equal((await store.list()).length, 10);
    await button('Закрыть');
  });
  assert.deepEqual(errors, []); fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({ checks, physicalActions: 0 }, null, 2));
  console.log(JSON.stringify({ passed: checks.length, output }));
}
app.whenReady().then(run).then(() => { window.destroy(); fonts.dispose(); app.exit(0); }, error => { console.error(error); fonts.dispose(); app.exit(1); });
