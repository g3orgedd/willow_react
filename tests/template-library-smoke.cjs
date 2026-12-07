'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { pathToFileURL } = require('node:url');

if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const child = require('node:child_process').spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, stdio: 'inherit', timeout: 90000 });
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}

const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { createTemplateLibrary } = require('../electron/template-library.cjs');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const { decodeText } = require('../electron/printer-files.cjs');
const root = path.resolve(__dirname, '..');
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'glyph-library-ui-'));
const inputFolder = path.join(profile, 'source');
const output = path.join(root, 'tests/output/template-library');
const devUrl = process.argv.find(argument => argument.startsWith('--web='))?.slice(6);
const fonts = createFontRendererService();
fs.mkdirSync(inputFolder); fs.mkdirSync(output, { recursive: true });
const original = fs.readFileSync(path.join(__dirname, 'fixtures/conservative/constant-text.ciff'));
const files = ['Alpha.ciff', 'Бета.ciff'];
for (const file of files) fs.writeFileSync(path.join(inputFolder, file), original);
const codeName = 'Шаблон с небольшим DataMatrix.ciff';
const codeXml = decodeText(fs.readFileSync(path.join(__dirname, 'fixtures/party/Party_7.ciff')))
  .replace('<MaxImageWidth>1500</MaxImageWidth>', '<MaxImageWidth>5333</MaxImageWidth>')
  .replace('<MaxImageHeight>1800</MaxImageHeight>', '<MaxImageHeight>7500</MaxImageHeight>');
const codeBytes = Buffer.from('\uFEFF' + codeXml, 'utf16le');
fs.writeFileSync(path.join(inputFolder, codeName), codeBytes);
const library = createTemplateLibrary(async () => inputFolder);

app.setPath('userData', profile); app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
for (const name of ['choose', 'read', 'preview', 'finalize', 'save']) ipcMain.handle('glyph:library-' + name, (_event, payload) => library[name](payload));
ipcMain.handle('glyph:list-fonts', () => createFontCatalogService().list());
ipcMain.handle('glyph:render-font', (_event, payload) => fonts.render(payload));
ipcMain.handle('glyph:get-log-info', () => null);
ipcMain.handle('glyph:flush-logs', () => null);
ipcMain.on('glyph:log', () => {});
ipcMain.on('glyph:get-system-tick-count', event => { event.returnValue = Math.floor(os.uptime() * 1000) >>> 0; });

let window;
const evaluate = code => window.webContents.executeJavaScript(code, true);
async function waitFor(expression) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 40));
  }
  throw new Error('Timed out: ' + expression);
}

const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
const fill = (selector, value) => evaluate(`(() => {
  const input = document.querySelector(${JSON.stringify(selector)});
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
  input.dispatchEvent(new Event('input', { bubbles: true }));
})()`);
async function pointer(selector, press = false, modifiers = 0) {
  const point = await evaluate(`(() => { const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }; })()`);
  const send = (type, options = {}) => window.webContents.debugger.sendCommand('Input.dispatchMouseEvent', { type, modifiers, ...point, ...options });
  await send('mouseMoved');
  if (press) {
    await send('mousePressed', { button: 'left', clickCount: 1 });
    await send('mouseReleased', { button: 'left', clickCount: 1 });
  }
}

async function run() {
  protocol.handle('glyph', request => net.fetch(pathToFileURL(path.join(root, 'dist', decodeURIComponent(new URL(request.url).pathname))).toString()));
  window = new BrowserWindow({ show: false, width: 1200, height: 1000, webPreferences: { offscreen: true, preload: path.join(root, 'electron/preload.cjs'), sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  window.webContents.debugger.attach('1.3');
  await window.loadURL(devUrl ?? 'glyph://app/index.html');
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && !!document.querySelector("#btnTemplateLibrary")');
  await evaluate('setUiLanguage("ru", { force: true }); createTemplateInNewTab(buildEmptyTemplateXml("DataFlex 6530(53mm)", "Continuous", 30, 30), "Открытый шаблон")');
  const existingId = await evaluate('getActiveTemplateTab().id');
  const existingXml = await evaluate(`captureTemplateTabForHistory(${JSON.stringify(existingId)}).xml`);
  await pointer('#btnTemplateLibrary');
  await waitFor('document.querySelector("#appTooltip:popover-open")?.textContent === "Библиотека шаблонов"');
  await pointer('#btnTemplateLibrary', true);
  await waitFor('document.querySelector(".templateLibrary")?.closest("dialog").open');
  await click('.templateLibrary__folder > .btn');
  await waitFor('document.querySelectorAll(".templateLibrary__row").length === 3');
  assert.deepEqual(await evaluate('(() => { const folder = document.querySelector(".templateLibrary__path"); return [folder.textContent, folder.title]; })()'), [path.basename(inputFolder), await fs.promises.realpath(inputFolder)]);
  await pointer('.templateLibrary__path');
  await waitFor('!!document.querySelector(".templateVersionsDialog #appTooltip:popover-open")');
  assert.equal(await evaluate('document.querySelector("#appTooltip").textContent'), await fs.promises.realpath(inputFolder));
  assert.equal(await evaluate('document.querySelector(".templateLibrary__path").title'), '');
  assert.equal(await evaluate(`(() => {
    const tooltip = document.querySelector('#appTooltip');
    const { left, right, top, bottom } = tooltip.getBoundingClientRect();
    return getComputedStyle(tooltip).borderRadius === '9px' && left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight;
  })()`), true);
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await waitFor('!document.querySelector("#appTooltip") && !!document.querySelector(".templateVersionsDialog:modal")');
  await pointer('.templateLibrary .modal__title');
  await waitFor('!!document.querySelector(".templateLibrary__path").title');
  assert.equal(await evaluate('document.querySelector(".templateLibrary__zoom").disabled'), true);
  await fill('.templateLibrary input[type=search]', 'бета');
  await waitFor('document.querySelectorAll(".templateLibrary__row").length === 1');
  await click('.templateLibrary__row');
  await waitFor('!!document.querySelector(".templateLibrary .templateInspection__sheet")');
  await fill('.templateLibrary input[type=search]', '');
  const filterPanel = 'document.querySelector("#templateLibraryFilters")';
  const filterButton = '.templateLibrary__filter';
  const modelButton = '#templateLibraryModel + .customSelect__button';
  const filterHeight = `${filterPanel}.getBoundingClientRect().height`;
  const animateReveal = async (panelExpression, trigger, open) => {
    await click(trigger);
    await waitFor(`${panelExpression}.inert === ${!open}`);
    const heights = await evaluate(`(() => {
      const panel = ${panelExpression};
      const animation = panel.getAnimations().find(animation => animation.transitionProperty === 'grid-template-rows');
      if (!animation) return null;
      animation.pause(); animation.currentTime = 110;
      const during = panel.getBoundingClientRect().height;
      animation.finish();
      return { during, end: panel.getBoundingClientRect().height, full: panel.querySelector('.templateLibrary__inputs').offsetHeight };
    })()`);
    assert.ok(heights && heights.during > 0 && heights.during < heights.full && heights.end === (open ? heights.full : 0), JSON.stringify(heights));
  };
  const animateFilters = open => animateReveal(filterPanel, filterButton, open);
  assert.equal(await evaluate(`${filterPanel}.inert && ${filterHeight} === 0`), true);
  await animateFilters(true);
  await evaluate(`document.querySelector(${JSON.stringify(modelButton)}).focus()`);
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Down' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Down' });
  await waitFor('document.activeElement.matches("#customSelectMenu [aria-selected=true]")');
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await waitFor('document.querySelector("#customSelectMenu").hidden && document.querySelector(".templateLibrary").closest("dialog").open');
  assert.equal(await evaluate(`document.activeElement.matches(${JSON.stringify(modelButton)})`), true);
  await fill('#templateLibraryFilters .input', '999');
  await waitFor('!document.querySelector(".templateLibrary__row")');
  await fill('#templateLibraryFilters .input', '53,33 x 75');
  await pointer(modelButton, true);
  await waitFor('!!document.querySelector("dialog #customSelectMenu:not([hidden])")');
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("#customSelectMenu .customSelectOption"), option => option.textContent)'), ['Все модели', 'DataFlex 6330(53mm)', 'DataFlex 6530(53mm)']);
  await new Promise(resolve => setTimeout(resolve, 200));
  fs.writeFileSync(path.join(output, 'model-filter-light.png'), (await window.webContents.capturePage()).toPNG());
  await pointer('#customSelectMenu .customSelectOption:last-child', true);
  await waitFor('document.querySelectorAll(".templateLibrary__row").length === 1');
  assert.equal(await evaluate('document.querySelector(".templateLibrary__row input").getAttribute("aria-label")'), codeName);
  await animateFilters(false);
  assert.equal(await evaluate('document.querySelectorAll(".templateLibrary__row").length'), 1);
  await animateFilters(true);
  assert.equal(await evaluate('document.querySelector("#templateLibraryFilters .input").value'), '53,33 x 75');
  await pointer(modelButton, true);
  await pointer('#customSelectMenu .customSelectOption:first-child', true);
  await waitFor('document.querySelectorAll(".templateLibrary__row").length === 3');
  await fill('#templateLibraryFilters .input', '');
  await animateFilters(false);

  window.setContentSize(972, 812);
  await click(`.templateLibrary__row:has(input[aria-label="${codeName}"])`);
  await waitFor('!!document.querySelector(".templateLibrary .templateInspection__sheet path[shape-rendering=crispEdges]")');
  const previewBounds = () => evaluate(`(() => {
    const sheet = document.querySelector('.templateLibrary .templateInspection__sheet');
    const frame = sheet.viewBox.baseVal;
    const paper = sheet.getBoundingClientRect();
    const stage = sheet.parentElement.getBoundingClientRect();
    const code = sheet.querySelector('path[shape-rendering=crispEdges]').getBoundingClientRect();
    return { box: [frame.x, frame.y, frame.width, frame.height], paperHeight: paper.height, codeWidth: code.width,
      fits: paper.left >= stage.left && paper.right <= stage.right && paper.top >= stage.top && paper.bottom <= stage.bottom,
      aspectError: Math.abs(paper.width / paper.height - frame.width / frame.height) };
  })()`);
  const full = await previewBounds();
  assert.deepEqual(full.box, [0, 0, Math.fround(53.33), 75]);
  assert.ok(full.paperHeight > 320 && full.fits && full.aspectError < .01, JSON.stringify(full));
  const zoomBackground = 'getComputedStyle(document.querySelector(".templateLibrary__zoom")).backgroundColor';
  const transparent = '"rgba(0, 0, 0, 0)"';
  await pointer('.templateLibrary .modal__title');
  await waitFor(`${zoomBackground} === ${transparent}`);
  await pointer('.templateLibrary__zoom');
  await waitFor(`${zoomBackground} !== ${transparent}`);
  await pointer('.templateLibrary .modal__title');
  await waitFor(`${zoomBackground} === ${transparent}`);
  await new Promise(resolve => setTimeout(resolve, 200));
  fs.writeFileSync(path.join(output, 'data-matrix-page.png'), (await window.webContents.capturePage()).toPNG());
  await click('.templateLibrary__zoom');
  await waitFor('document.querySelector(".templateLibrary__zoom").getAttribute("aria-pressed") === "true"');
  assert.equal(await evaluate(`${zoomBackground} === ${transparent}`), true);
  const enlarged = await previewBounds();
  assert.ok(enlarged.codeWidth > full.codeWidth * 3 && enlarged.fits && enlarged.aspectError < .01, JSON.stringify(enlarged));
  assert.ok(enlarged.box[0] >= 0 && enlarged.box[1] >= 0 && enlarged.box[0] + enlarged.box[2] <= full.box[2] && enlarged.box[1] + enlarged.box[3] <= full.box[3]);
  await new Promise(resolve => setTimeout(resolve, 200));
  fs.writeFileSync(path.join(output, 'data-matrix-enlarged.png'), (await window.webContents.capturePage()).toPNG());
  await click('.templateLibrary__zoom');
  await waitFor('document.querySelector(".templateLibrary__zoom").getAttribute("aria-pressed") === "false"');
  assert.deepEqual((await previewBounds()).box, full.box);

  const replacePanel = 'document.querySelector("#templateLibraryReplace")';
  const replaceText = '.templateLibrary__nav .fieldFilter button:nth-child(2)';
  const templates = '.templateLibrary__nav .fieldFilter button:first-child';
  assert.equal(await evaluate(`${replacePanel}.inert && ${replacePanel}.offsetHeight === 0`), true);
  await animateReveal(replacePanel, replaceText, true);
  await animateReveal(replacePanel, templates, false);
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await click(replaceText);
  await waitFor(`!${replacePanel}.inert && ${replacePanel}.offsetHeight > 0`);
  assert.equal(await evaluate(`${replacePanel}.getAnimations().length`), 0);
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
  const row = '.templateLibrary__row:has(input[aria-label="Alpha.ciff"])';
  await pointer(`${row} .templateLibrary__rowText`, true);
  await waitFor(`document.querySelector('${row} input').checked && document.querySelector('${row}').classList.contains('is-selected')`);
  await pointer(`${row} input`, true);
  await waitFor(`!document.querySelector('${row} input').checked`);
  await click('.templateLibrary__selectAll input');
  await fill('.templateLibrary form label:first-child input', 'Use');
  await fill('.templateLibrary form label:nth-child(2) input', 'Put');
  await click('.templateLibrary form button[type=submit]');
  await waitFor('document.querySelector(".templateLibrary__changes tbody td:last-child")?.textContent === "Put By"');
  await waitFor('!!document.querySelector(".templateLibrary .templateInspection__sheet")');

  for (const [width, theme, language] of [[1200, 'light', 'ru'], [1200, 'dark', 'en'], [800, 'light', 'ru'], [360, 'light', 'ru'], [360, 'dark', 'en']]) {
    window.setContentSize(width, width === 360 ? 800 : 1000);
    await evaluate(`setUiTheme(${JSON.stringify(theme)}); setUiLanguage(${JSON.stringify(language)}, { force: true });`);
    await new Promise(resolve => setTimeout(resolve, 200));
    const layout = await evaluate(`(() => {
      const modal = document.querySelector('.templateLibrary');
      const bounds = modal.getBoundingClientRect();
      const button = modal.querySelector('.modal__actions > button');
      const rows = Array.from(modal.querySelectorAll('.templateVersions__row'), row => row.getBoundingClientRect().height);
      const firstRow = modal.querySelector('.templateLibrary__row');
      const gap = firstRow.nextElementSibling.getBoundingClientRect().top - firstRow.getBoundingClientRect().bottom;
      const fields = Array.from(modal.querySelectorAll('form .input'), input => input.getBoundingClientRect());
      const heights = Array.from(modal.querySelectorAll('.input, .templateLibrary__filter, #templateLibraryModel + .customSelect__button, form > .btn, .templateLibrary__folder > .btn, .snLengthSelector, .templateLibrary__zoom, .modal__actions > .btn'),
        control => control.getBoundingClientRect().height);
      return { left: bounds.left, right: bounds.right, width: innerWidth, overflow: modal.scrollWidth - modal.clientWidth,
        radius: getComputedStyle(button).borderTopLeftRadius, rows, gap, heights, equalFields: Math.abs(fields[0].width - fields[1].width) < 1 && fields[0].bottom === fields[1].bottom };
    })()`);
    assert.ok(layout.left >= 0 && layout.right <= layout.width + 1 && layout.overflow <= 1, JSON.stringify(layout));
    assert.equal(layout.radius, '12px');
    assert.equal(layout.gap, 4);
    assert.ok(layout.equalFields && layout.rows.every(height => height === layout.rows[0]), JSON.stringify(layout));
    assert.ok(layout.heights.every(height => height === (width <= 960 ? 44 : 40)), JSON.stringify(layout));
    fs.writeFileSync(path.join(output, `${width}-${theme}-${language}.png`), (await window.webContents.capturePage()).toPNG());
  }

  await evaluate('document.querySelector(".templateLibrary .modal__actions button").scrollIntoView({ block: "end" })');
  assert.ok(await evaluate(`(() => {
    const card = document.querySelector('.templateLibrary');
    const save = card.querySelector('.modal__actions button').getBoundingClientRect();
    const changes = card.querySelector('.templateLibrary__changes').getBoundingClientRect();
    return card.scrollTop > 0 && changes.top >= card.getBoundingClientRect().top && save.bottom <= card.getBoundingClientRect().bottom;
  })()`));
  await click('.templateLibrary .modal__actions > button');
  await waitFor('!!document.querySelector(".templateLibrary__notice")');
  const destination = fs.readdirSync(inputFolder).find(name => name.startsWith('Glyph Studio-'));
  assert.ok(destination);
  assert.equal(fs.existsSync(path.join(inputFolder, destination, codeName)), false);
  assert.deepEqual(fs.readFileSync(path.join(inputFolder, codeName)), codeBytes);
  for (const file of files) {
    assert.deepEqual(fs.readFileSync(path.join(inputFolder, file)), original);
    assert.match(decodeText(fs.readFileSync(path.join(inputFolder, destination, file))), /Put By/);
  }
  window.setContentSize(1200, 1000);
  await evaluate('setUiTheme("light"); setUiLanguage("ru", { force: true })');
  await click('.templateLibrary__nav .fieldFilter button:first-child');
  const openButton = '.templateLibrary .modal__actions > button';
  const checkedNames = () => evaluate('Array.from(document.querySelectorAll(".templateLibrary__row input:checked"), input => input.getAttribute("aria-label"))');
  const folderOrder = await evaluate('Array.from(document.querySelectorAll(".templateLibrary__row input"), input => input.getAttribute("aria-label"))');
  assert.deepEqual(await checkedNames(), folderOrder);
  await click('.templateLibrary__selectAll input');
  await waitFor('!document.querySelector(".templateLibrary__row input:checked")');
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(openButton)}).disabled`), true);
  await pointer('.templateLibrary__row:first-child .templateLibrary__rowText', true);
  await waitFor('document.querySelector(".templateLibrary__row:first-child input").checked');
  await pointer('.templateLibrary__row:last-child .templateLibrary__rowText', true, 8);
  await waitFor('document.querySelectorAll(".templateLibrary__row input:checked").length === 3');
  assert.equal(await evaluate('getSelection().toString()'), '');
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(openButton)}).textContent`), 'Открыть (3)');
  await waitFor('document.querySelector(".templateLibrary .templateInspection__meta strong")?.textContent === document.querySelector(".templateLibrary__row:last-child input").getAttribute("aria-label")');
  await new Promise(resolve => setTimeout(resolve, 200));
  fs.writeFileSync(path.join(output, 'multiple-templates.png'), (await window.webContents.capturePage()).toPNG());
  await click('.templateLibrary__selectAll input');
  await waitFor('!document.querySelector(".templateLibrary__row input:checked")');
  await pointer('.templateLibrary__row:first-child input', true);
  await pointer('.templateLibrary__row:last-child input', true, 8);
  await waitFor('document.querySelectorAll(".templateLibrary__row input:checked").length === 3');
  await fill('.templateLibrary input[type=search]', 'Alpha');
  await waitFor('document.querySelectorAll(".templateLibrary__row").length === 1');
  await click('.templateLibrary__selectAll input');
  await fill('.templateLibrary input[type=search]', '');
  await waitFor('document.querySelectorAll(".templateLibrary__row").length === 3');
  assert.deepEqual(await checkedNames(), folderOrder.filter(name => name !== 'Alpha.ciff'));
  await click('.templateLibrary__selectAll input');
  await waitFor('document.querySelectorAll(".templateLibrary__row input:checked").length === 3');

  // A failed selection can be retried without duplicating successful tabs.
  const failedPath = path.join(inputFolder, codeName);
  fs.writeFileSync(failedPath, Buffer.from('\uFEFF' + codeXml.replace('</Header>', '<Units>dots</Units></Header>'), 'utf16le'));
  await click(openButton);
  await waitFor('document.querySelector(".templateLibrary [role=alert]")?.textContent.includes("Не удалось открыть")');
  assert.deepEqual(await checkedNames(), [codeName]);
  assert.equal(await evaluate('elNotificationModal.classList.contains("hidden")'), true);
  assert.deepEqual(await evaluate('getPrinterTemplateTabs().slice(1).map(tab => tab.name)'), folderOrder.filter(name => name !== codeName));
  assert.ok(await evaluate('state.fields.some(field => field.calcData === "Use By")'));
  fs.writeFileSync(failedPath, codeBytes);
  await click(openButton);
  await waitFor('!document.querySelector(".templateLibrary")');
  assert.deepEqual(await evaluate('getPrinterTemplateTabs().slice(1).map(tab => tab.name)'), [...folderOrder.filter(name => name !== codeName), codeName]);
  assert.equal(await evaluate(`captureTemplateTabForHistory(${JSON.stringify(existingId)}).xml`), existingXml);
  console.log('PASS filters, preview, checkbox and Shift selection, separate copies, opening selected tabs, partial failure and retry, and responsive layout.');
}

app.whenReady().then(run).then(() => { fonts.dispose(); app.exit(0); }, error => { console.error(error); fonts.dispose(); app.exit(1); });
