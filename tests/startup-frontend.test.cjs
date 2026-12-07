const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.join(__dirname, '..');
const tick = () => new Promise(resolve => setImmediate(resolve));

function loadTs(relative, context) {
  context.exports = {};
  vm.createContext(context);
  const source = ts.transpileModule(fs.readFileSync(path.join(root, relative), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInContext(source, context, { filename: relative });
  return context.exports;
}

test('script requests deduplicate while in flight and classic scripts keep ordered execution', async () => {
  const elements = [];
  const document = {
    querySelector() { return null; },
    createElement(tagName) {
      return { tagName, dataset: {}, listeners: {},
        addEventListener(name, callback) { this.listeners[name] = callback; },
        remove() { this.removed = true; },
      };
    },
    head: { appendChild(element) { elements.push(element); } },
  };
  const loader = loadTs('src/utils/loadScript.ts', { document });
  const first = loader.loadScriptOnce('/core.js');
  const same = loader.loadScriptOnce('/core.js');
  const next = loader.loadScriptOnce('/dependent.js');
  assert.equal(first, same);
  assert.equal(elements.length, 2, 'both fetches start before either request finishes');
  assert.deepEqual(elements.map(item => [item.src, item.async]), [['/core.js', false], ['/dependent.js', false]]);
  elements[0].listeners.load();
  elements[1].listeners.load();
  await Promise.all([first, next]);
  await loader.loadScriptOnce('/core.js');
  assert.equal(elements.length, 2);
});

test('failed script request rejects callers and can be retried', async () => {
  const elements = [];
  const loader = loadTs('src/utils/loadScript.ts', { document: {
    querySelector() { return null; }, head: { appendChild(element) { elements.push(element); } },
    createElement() { return { dataset: {}, listeners: {}, addEventListener(name, callback) { this.listeners[name] = callback; }, remove() { this.removed = true; } }; },
  } });
  const first = loader.loadScriptOnce('/missing.js');
  const rejected = assert.rejects(first, /Failed to load/);
  elements[0].listeners.error();
  await rejected;
  assert.equal(elements[0].removed, true);
  const retry = loader.loadScriptOnce('/missing.js');
  assert.equal(elements.length, 2);
  elements[1].listeners.load();
  await retry;
});

function bootstrap({ restored = false, fail = false, desktop = false, fields, showHiddenOnCanvas = false } = {}) {
  const calls = [];
  let fontsDone;
  const fonts = new Promise(resolve => { fontsDone = resolve; });
  const context = {
    console, Promise,
    initAppLogging() { calls.push('logging'); return new Promise(() => {}); },
    initTextFontCatalog() { calls.push('fonts'); return fonts; },
    initCanvas() { calls.push('canvas'); if (fail) throw Error('Canvas unavailable'); },
    initUI() { calls.push('ui'); }, initTemplateTabs() { calls.push('tabs'); },
    initImageEditor() {}, initTextBlockEditor() {},
    initTemplatePresetBuilder() { calls.push('presets'); },
    startDynamicFieldValueTicker() { calls.push('ticker'); },
    renderAll() { calls.push('render'); },
    appLogger: { state() { calls.push('ready'); } },
    state: { xmlDoc: restored ? {} : null,
      fields: fields ?? (restored ? [{ fldType: 'FixedText', printed: true }] : []), showHiddenOnCanvas },
    nativeTextPreviewPending: new Map(),
    glyphFonts: desktop ? { render() {} } : undefined,
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/90-bootstrap.js'), 'utf8'), context);
  return { context, calls, fontsDone };
}

test('empty editor initializes without waiting for logging IPC or installed font inventory', async () => {
  const { context, calls, fontsDone } = bootstrap();
  await context.__GLYPH_CIFF_BOOTSTRAP_PROMISE__;
  assert.deepEqual(calls, ['logging', 'fonts', 'canvas', 'ui', 'tabs', 'presets', 'ticker', 'render', 'ready']);
  fontsDone();
});

test('restored text waits for font service and native preview work before declaring ready', async () => {
  const { context, calls, fontsDone } = bootstrap({ restored: true });
  let previewDone;
  const pending = new Promise(resolve => { previewDone = resolve; });
  context.nativeTextPreviewPending.set('text', pending);
  let ready = false;
  context.__GLYPH_CIFF_BOOTSTRAP_PROMISE__.then(() => { ready = true; });
  await tick();
  assert.equal(ready, false);
  fontsDone();
  await tick();
  assert.equal(ready, false);
  context.nativeTextPreviewPending.delete('text');
  previewDone();
  await context.__GLYPH_CIFF_BOOTSTRAP_PROMISE__;
  assert.equal(calls.at(-1), 'ready');
});

test('bootstrap initialization failures propagate to the runtime instead of falsely reporting ready', async () => {
  const { context, calls, fontsDone } = bootstrap({ fail: true });
  await assert.rejects(context.__GLYPH_CIFF_BOOTSTRAP_PROMISE__, /Canvas unavailable/);
  assert.equal(calls.includes('ready'), false);
  fontsDone();
});

test('restored hidden text shown on canvas waits for its font service and native preview', async () => {
  const fields = [{ fldType: 'Barcode', printed: true }, { fldType: 'FixedText', printed: false }];
  const { context, calls, fontsDone } = bootstrap({ restored: true, fields, showHiddenOnCanvas: true });
  let previewDone;
  const pending = new Promise(resolve => { previewDone = resolve; });
  context.nativeTextPreviewPending.set('hidden-SN', pending);
  let ready = false;
  context.__GLYPH_CIFF_BOOTSTRAP_PROMISE__.then(() => { ready = true; });
  await tick();
  assert.equal(ready, false, 'visible hidden sources need the same native font service as printed text');
  fontsDone();
  await tick();
  assert.equal(ready, false, 'ready must still wait for the visible hidden text raster');
  context.nativeTextPreviewPending.delete('hidden-SN');
  previewDone();
  await context.__GLYPH_CIFF_BOOTSTRAP_PROMISE__;
  assert.equal(calls.at(-1), 'ready');
});

test('DataMatrix with hidden sources not shown on canvas does not wait on font inventory', async () => {
  const fields = [{ fldType: 'Barcode', printed: true }, { fldType: 'FixedText', printed: false }];
  const { context, calls, fontsDone } = bootstrap({ restored: true, fields, showHiddenOnCanvas: false });
  await context.__GLYPH_CIFF_BOOTSTRAP_PROMISE__;
  assert.equal(calls.at(-1), 'ready');
  assert.equal(calls.filter(call => call === 'render').length, 1, 'no unused native text preview pass is needed');
  fontsDone();
});

test('desktop native preview does not wait on a separate font inventory request', async () => {
  const { context, calls, fontsDone } = bootstrap({ restored: true, desktop: true });
  await context.__GLYPH_CIFF_BOOTSTRAP_PROMISE__;
  assert.equal(calls.at(-1), 'ready');
  fontsDone();
});

test('saved language, theme and panel preferences are resolved in the head before UI rendering', () => {
  const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/<script>([\s\S]+?)<\/script>/)[1];
  for (const language of ['ru', 'en']) {
    const values = new Map([['glyphXml.uiLanguage', language], ['glyphXml.uiTheme', 'dark'], ['glyphXml.leftPanelCollapsed', '1']]);
    const document = { documentElement: { dataset: {}, style: {} } };
    const context = { window: {}, document,
      localStorage: { getItem(key) { return values.get(key) ?? null; }, setItem(key, value) { values.set(key, value); } },
      sessionStorage: { getItem() { return '1'; } }, matchMedia() { return { matches: false }; },
    };
    vm.runInNewContext(source, context);
    assert.equal(document.documentElement.lang, language);
    assert.equal(document.documentElement.dataset.theme, 'dark');
    assert.equal(context.window.__GLYPH_UI_BOOT__.leftPanelCollapsed, true);
    assert.equal(context.window.__GLYPH_UI_BOOT__.inspectorCollapsed, true);
  }
});

test('restricted storage still produces a valid startup language and theme', () => {
  const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8').match(/<script>([\s\S]+?)<\/script>/)[1];
  const document = { documentElement: { dataset: {}, style: {} } };
  const context = { window: {}, document, matchMedia() { return { matches: true }; } };
  Object.defineProperty(context, 'localStorage', { get() { throw Error('Blocked'); } });
  vm.runInNewContext(source, context);
  assert.equal(document.documentElement.lang, 'en');
  assert.equal(document.documentElement.dataset.theme, 'dark');
});
