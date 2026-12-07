const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, stdio: 'inherit', timeout: 90000 });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}

const { app, BrowserWindow, ipcMain, net, protocol } = require('electron');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const root = path.resolve(__dirname, '..');
const output = path.join(__dirname, 'output', 'template-test-data');
const web = process.argv.find(arg => arg.startsWith('--web='))?.slice(6);
const label = web ? 'source' : 'protected';
const renderer = createFontRendererService();
const source = fs.readFileSync(path.join(__dirname, 'fixtures', 'party', 'Party_6.ciff'));
const fixture = source.toString(source[0] === 255 && source[1] === 254 ? 'utf16le' : 'utf8').replace(/^\uFEFF/, '');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'glyph-test-data-')));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

app.whenReady().then(async () => {
  ipcMain.handle('glyph:list-fonts', () => createFontCatalogService().list());
  ipcMain.handle('glyph:render-font', (_event, request) => renderer.render(request));
  ipcMain.handle('glyph:get-log-info', () => null);
  ipcMain.handle('glyph:flush-logs', () => null);
  ipcMain.on('glyph:log', () => {});
  ipcMain.on('glyph:get-system-tick-count', event => { event.returnValue = Math.trunc(os.uptime() * 1000) >>> 0; });
  protocol.handle('glyph', request => {
    const asset = path.resolve(root, 'dist', `.${decodeURIComponent(new URL(request.url).pathname)}`);
    assert.ok(asset.startsWith(path.join(root, 'dist') + path.sep));
    return net.fetch(pathToFileURL(asset).href);
  });
  const window = new BrowserWindow({ show: false, width: 1440, height: 920, webPreferences: { preload: path.join(root, 'electron/preload.cjs'), sandbox: true, contextIsolation: true, offscreen: true, backgroundThrottling: false } });
  const evaluate = code => window.webContents.executeJavaScript(code, true);
  async function waitFor(code) {
    for (let attempt = 0; attempt < 240; attempt++) {
      if (await evaluate(code)) return;
      await delay(25);
    }
    throw new Error(`Timed out: ${code}`);
  }
  const setInput = (name, value) => evaluate(`(() => {
    const label = [...document.querySelectorAll('#templateTestData label')].find(label => label.textContent === ${JSON.stringify(name)});
    const input = label.querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const capture = async name => {
    await delay(100);
    fs.writeFileSync(path.join(output, `${label}-${name}.png`), (await window.webContents.capturePage()).toPNG());
  };
  const ready = `state.fields.filter(field => ['DateText', 'CounterText', 'Barcode'].includes(field.fldType) && field._konva).length === 3 && !nativeTextPreviewPending.size && !pendingObjectRender && !nativeTextRefreshScheduled`;
  const content = `(() => {
    const Clock = Date, now = new Clock(2026, 10, 6, 9, 30);
    window.Date = class extends Clock { constructor(...args) { super(...(args.length ? args : [now])); } };
    try {
      const tab = getActiveTemplateTab();
      const stableXml = xml => xml.replace(/<ClStVersionInfo>[^<]*<\\/ClStVersionInfo>/, '');
      return {
        xml: stableXml(captureTemplateTabForHistory(tab.id).xml),
        printer: stableXml(new TextDecoder('utf-16le').decode(prepareTemplateTabForPrinter(tab.id).data)),
        fingerprint: createCurrentTemplateContentFingerprint(), undo: history.undo.length, redo: history.redo.length, dirty: tab.isDirty,
      };
    } finally { window.Date = Clock; }
  })()`;

  await window.loadURL(web || 'glyph://app/index.html');
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready');
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await evaluate(`openXmlInNewTemplateTab(${JSON.stringify(fixture)}, 'Party_6.ciff');
    setUiLanguage('ru', { force: true }); setUiTheme('light');
    updateTemplateSize(32, 24);
    addField('DateText', { position: { x: mmToInternal(16), y: mmToInternal(2) } });
    addField('CounterText', { position: { x: mmToInternal(16), y: mmToInternal(8) } });
    setInspectorCollapsed(true); true`);
  await waitFor(ready);
  const initial = await evaluate(content);
  const counter = await evaluate(`state.fields.find(field => field.fldType === 'CounterText').name`);
  await waitFor(`document.querySelector('#btnTemplateTestDataCollapsed').getBoundingClientRect().width > 0 && !document.querySelector('#inspectorCollapsedActions').inert`);
  await waitFor(`['#btnTemplateTestData', '#btnTemplateTestDataCollapsed'].every(selector => {
    const icon = document.querySelector(selector + ' img');
    return icon.src.endsWith('/data_table_24dp.svg') && icon.naturalWidth > 0;
  })`);
  assert.equal(await evaluate(`document.querySelector('#btnTemplateTestData span').textContent`), 'Тестовые данные полей');
  assert.equal(await evaluate(`document.querySelector('#btnTemplateTestDataCollapsed').getAttribute('aria-label')`), 'Тестовые данные полей');
  assert.equal(await evaluate(`document.querySelector('#btnTemplateTestDataCollapsed').hasAttribute('title')`), false);
  await evaluate(`document.querySelector('#btnTemplateTestDataCollapsed').click()`);
  const openCompact = async () => {
    await evaluate(`document.querySelector('#btnTemplateTestDataCollapsed').click()`);
    await waitFor(`!!document.querySelector('#templateTestData:modal input[type="datetime-local"]')`);
  };
  const apply = () => evaluate(`document.querySelector('#templateTestData button[type="submit"]').click()`);
  await waitFor(`!!document.querySelector('#templateTestData:modal input[type="datetime-local"]')`);
  assert.equal(await evaluate(`document.activeElement.type`), 'datetime-local');
  assert.equal(await evaluate(`document.querySelector('#templateTestData').getAttribute('aria-modal')`), 'true');
  assert.equal(await evaluate(`(() => {
    const current = getComputedStyle(document.querySelector('.templateTestData'));
    const reference = getComputedStyle(document.querySelector('.hiddenFieldsModal'));
    return ['backgroundColor', 'borderRadius', 'boxShadow', 'padding'].every(key => current[key] === reference[key]);
  })()`), true);
  await setInput('Дата и время', '2039-05-12T19:14:03');
  await setInput('SN', '587930');
  await setInput('WEIGHT', '543210');
  await setInput(counter, '87');
  assert.equal(await evaluate('templateTestData === null'), true);
  await capture('modal-1440-light');
  await apply();
  await waitFor(`!document.querySelector('#templateTestData[open]') && document.activeElement.id === 'btnTemplateTestDataCollapsed'`);
  await waitFor(`state.fields.filter(field => ['DateText', 'CounterText', 'Barcode'].includes(field.fldType) && field._konva?.findOne('.TestDataPreview')).length === 3 && !nativeTextPreviewPending.size`);
  assert.equal(await evaluate(`templateTestData.values.get(${JSON.stringify(counter)})`), '0087');
  assert.equal(await evaluate(`templateTestData.date.getFullYear()`), 2039);
  assert.equal(await evaluate(`state.fields.find(field => field.barcode?.dataMatrix)._konva.findOne('.PreviewValue').opacity()`), 0);
  const sampled = await evaluate(content);
  for (const key of Object.keys(initial)) {
    if (sampled[key] === initial[key]) continue;
    const before = String(initial[key]), after = String(sampled[key]);
    let offset = 0;
    while (offset < before.length && before[offset] === after[offset]) offset++;
    assert.fail(`${key} changed: ${before.slice(offset - 60, offset + 90)} → ${after.slice(offset - 60, offset + 90)}`);
  }
  await capture('applied-1440-light');
  await openCompact();
  assert.equal(await evaluate(`document.querySelector('#templateTestData input[type="datetime-local"]').value`), '2039-05-12T19:14:03');
  await setInput('SN', '111111');
  await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await waitFor(`!document.querySelector('#templateTestData[open]') && document.activeElement.id === 'btnTemplateTestDataCollapsed'`);
  assert.equal(await evaluate(`templateTestData.values.get('SN')`), '587930');
  await openCompact();
  await evaluate(`setUiLanguage('en', { force: true }); setUiTheme('dark');`);
  await waitFor(`document.querySelector('#templateTestDataTitle').textContent === 'Test data'`);
  await capture('modal-1440-dark');
  await evaluate(`document.querySelector('#templateTestData .modal__close').click()`);
  await waitFor(`!document.querySelector('#templateTestData[open]')`);
  window.setContentSize(360, 700);
  await delay(200);
  await evaluate(`document.querySelector('#mobilePanelMenuToggle').click();`);
  await waitFor(`document.querySelector('#btnTemplateTestData').closest('#mobilePanelMenu[aria-hidden="false"]')`);
  await evaluate(`if (document.querySelector('#templateAdvancedSection').dataset.inspectorCollapsed === 'true') document.querySelector('#templateAdvancedSection .inspectorSection__toggle').click(); document.querySelector('#btnTemplateTestData').click();`);
  await waitFor(`document.querySelector('#templateTestData:modal') && document.querySelector('#mobilePanelMenu').inert`);
  assert.ok(await evaluate(`(() => {
    const card = document.querySelector('.templateTestData'), bounds = card.getBoundingClientRect();
    const fields = card.querySelector('.templateTestData__fields'), actions = card.querySelector('.modal__actions').getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight && fields.scrollHeight > fields.clientHeight && actions.bottom < bounds.bottom;
  })()`));
  await capture('modal-360-dark');
  await evaluate(`document.querySelector('#templateTestData .btn--text:not(.modal__close)').click()`);
  assert.equal(await evaluate(`templateTestData.values.get('SN')`), '587930');
  await apply();
  await waitFor(`!document.querySelector('#templateTestData form') && document.activeElement.id === 'mobilePanelMenuToggle' && templateTestData === null && state.fields.every(field => !field._konva?.findOne('.TestDataPreview'))`);
  await evaluate(`document.querySelector('#mobilePanelMenuToggle').click();`);
  await waitFor(`document.querySelector('#btnTemplateTestData').closest('#mobilePanelMenu[aria-hidden="false"]')`);
  await evaluate(`document.querySelector('#btnTemplateTestData').click();`);
  await waitFor(`!!document.querySelector('#templateTestData:modal')`);
  await setInput('SN', '190012');
  await apply();
  await waitFor(`!document.querySelector('#templateTestData[open]') && templateTestData?.values.get('SN') === '190012'`);
  await evaluate(`createTemplateInNewTab(buildEmptyTemplateXml('DataFlex 6530(53mm)', 'Continuous', 32, 24), 'Other')`);
  await waitFor(`!document.querySelector('#templateTestData[open]') && templateTestData === null`);
  console.log('PASS modal style, apply, close and Escape, focus return, reset, tab switch, canvas and DataMatrix preview, save isolation and three layouts');
}).then(() => { renderer.dispose(); app.exit(0); }).catch(error => { console.error(error.stack); renderer.dispose(); app.exit(1); });
