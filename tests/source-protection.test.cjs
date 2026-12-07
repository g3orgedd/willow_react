const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const { protectJavaScript } = require('../scripts/source-protection.cjs');

const root = path.resolve(__dirname, '..');
const evidence = path.join(root, 'research/clst/implementation-2026-10-21');
const read = file => JSON.parse(fs.readFileSync(path.join(evidence, file), 'utf8'));
const fromUnits = values => String.fromCharCode(...(values ?? []));
const plain = value => JSON.parse(JSON.stringify(value));
const protectedSources = new Map();

function protectedSource(filename, target = 'browser') {
  const key = `${target}:${filename}`;
  if (!protectedSources.has(key)) {
    protectedSources.set(key, protectJavaScript(fs.readFileSync(filename, 'utf8'), path.relative(root, filename).replaceAll('\\', '/'), target));
  }
  return protectedSources.get(key);
}

function loadClstApi() {
  const context = vm.createContext({ glyphSystemTickCount: () => 0 });
  for (const file of ['encryption', 'tag-data', 'version-info']) {
    const filename = path.join(root, `public/modules/clst/${file}.js`);
    vm.runInContext(protectedSource(filename), context, { filename });
  }
  return vm.runInContext('({ encryptClStText, decryptClStText, randomClStIndexFromTick, buildClStVersionInfoDebugInfo, decodeClStVersionInfo })', context);
}

// Isolate the loader rather than replacing the process-wide fs API. The existing
// production harness executes complete files; only its module reads are changed.
function protectedRuntimeFactory() {
  const filename = path.join(__dirname, 'helpers/ciff-production-harness.cjs');
  const localRequire = createRequire(filename);
  const fileSystem = Object.create(fs);
  fileSystem.readFileSync = (file, encoding) => {
    if (typeof file === 'string' && file.startsWith(path.join(root, 'public', 'modules') + path.sep) && file.endsWith('.js')) {
      assert.equal(encoding, 'utf8');
      return protectedSource(file);
    }
    return fs.readFileSync(file, encoding);
  };
  const module = { exports: {} };
  const loader = vm.runInThisContext(`(function(require, module, exports, __filename, __dirname) {\n${fs.readFileSync(filename, 'utf8')}\n})`, { filename });
  loader(name => name === 'node:fs' ? fileSystem : localRequire(name), module, module.exports, filename, path.dirname(filename));
  return module.exports.createProductionCiffRuntime;
}

test('protected classic scripts preserve lexical globals, cross-file calls, Unicode, and preexisting globals', () => {
  const sourceA = `
    const sharedText = 'Привет\\0\\u001d\\ud800';
    class SharedValue { constructor(value) { this.value = value; } }
    function first(value) { const local = new SharedValue(sharedText + value); return local.value; }
    globalThis.initial = first('A');
  `;
  const sourceB = `
    function second(value) { return first(value) + sharedText + preexisting.value; }
    globalThis.following = second('B');
  `;
  const context = vm.createContext({ preexisting: { value: 'existing' } });
  vm.runInContext(protectJavaScript(sourceA, 'modules/test-first.js'), context);
  const before = context.initial;
  vm.runInContext(protectJavaScript(sourceB, 'modules/test-second.js'), context);
  assert.equal(context.initial, 'Привет\0\u001d\ud800A');
  assert.equal(context.following, 'Привет\0\u001d\ud800BПривет\0\u001d\ud800existing');
  assert.equal(vm.runInContext("first('A')", context), before, 'later helper declarations must not alter an earlier script');
  assert.equal(typeof context.first, 'function');
  assert.equal(context.preexisting.value, 'existing');
});

test('protected ClSt algorithms retain every independently captured native cipher and RNG result', () => {
  const api = loadClstApi();
  const captured = read('native-machine-cases.json');
  assert.equal(captured.cipher.length, 206);
  assert.equal(captured.randomIndex.length, 438);
  for (const [index, row] of captured.cipher.entries()) {
    assert.equal(api.encryptClStText(row.input, row.key), row.native, `cipher ${index}`);
    assert.equal(api.decryptClStText(row.native, row.key), row.input, `decrypt ${index}`);
  }
  for (const row of captured.randomIndex) {
    assert.equal(api.randomClStIndexFromTick(row.tick, row.bound), row.native);
  }
});

test('protected complete ClSt pipeline preserves actual COM tokens including UTF16 edge cases and collection boundaries', () => {
  const api = loadClstApi();
  const inputs = read('native-inputs.json');
  const cases = read('native-com-results.json').cases;
  assert.ok(cases.length > 0);
  for (const row of cases) {
    assert.equal(row.status, 'ok');
    const definition = inputs.find(input => input.name === row.name);
    const subImages = definition.subImages.map(() => ({ fields: [] }));
    for (const field of row.before) {
      subImages[field.subImageIndex - 1].fields.push({ name: field.name, calculatedData: fromUnits(field.calculatedDataUnits) });
    }
    const mask = api.decodeClStVersionInfo(row.nativeToken, { fieldCount: row.before.length }).maskHex;
    const result = api.buildClStVersionInfoDebugInfo({ dateOffsets: [], subImages }, new Date('2026-10-21T00:00:00Z'), { mask });
    assert.equal(result.clStVersionInfo, row.nativeToken, row.name);
  }
});

test('protected parser, rendering helpers, calculated data and serializer preserve all 43 native-validated save outputs byte for byte', () => {
  const createPlainRuntime = require('./helpers/ciff-production-harness.cjs').createProductionCiffRuntime;
  const createProtectedRuntime = protectedRuntimeFactory();
  const cases = read('save-pipeline-results.json').cases;
  const nativeCases = read('saved-native-validation.json').cases;
  assert.equal(cases.length, 43);
  for (const row of cases) {
    assert.equal(row.status, 'ok');
    const bytes = fs.readFileSync(path.join(evidence, path.win32.basename(row.file)));
    const outputs = [createPlainRuntime, createProtectedRuntime].map(create => {
      const runtime = create(bytes, { sourcePath: row.file, getTickCount: () => 0 });
      if (row.name === 'changed-control-data') {
        const raw = fromUnits(row.rawCalculatedData[0].units);
        runtime.state.fields[0].data.defaultValue = raw;
        runtime.state.fields[0].calcData = raw;
      }
      const output = runtime.save(new Date(row.now), { sourcePath: row.file, clstOptions: { mask: row.mask } });
      assert.equal(output.prepared.validation.ok, true, row.name);
      return output.bytes;
    });
    assert.deepEqual(outputs[1], outputs[0], row.name);
    const native = nativeCases.find(item => item.name === row.name);
    const token = outputs[1].subarray(2).toString('utf16le').match(/<ClStVersionInfo>([\s\S]*?)<\/ClStVersionInfo>/)?.[1];
    assert.equal(token, native.loadedToken, row.name);
  }
});

function exercisePreload(source) {
  const exposed = {};
  const calls = [];
  const context = vm.createContext({
    require(name) {
      assert.equal(name, 'electron', 'sandboxed preload may only require Electron');
      return {
        contextBridge: { exposeInMainWorld(name, api) { exposed[name] = api; } },
        ipcRenderer: {
          send(...args) { calls.push(['send', ...plain(args)]); },
          invoke(...args) { calls.push(['invoke', ...plain(args)]); return Promise.resolve('ok'); },
          sendSync(...args) { calls.push(['sendSync', ...plain(args)]); return 0x100000005; },
        },
      };
    },
  });
  vm.runInContext(source, context);
  exposed.glyphStartup.ready({ status: 'invalid' });
  exposed.glyphStartup.ready({ status: 'ready', language: 'ru', theme: 'dark', ignored: true });
  exposed.glyphStartup.ready({ status: 'error', language: 'en' });
  assert.equal(exposed.glyphSystemTickCount(), 5);
  void exposed.glyphFonts.list();
  void exposed.glyphFonts.render({ text: 'Привет\u001d', face: 'Arial', xRes: 1200, yRes: 600 });
  exposed.glyphLogger.log({ category: 'invalid', level: 'invalid', event: 'x'.repeat(180), message: 'y'.repeat(2100), source: 's'.repeat(170), timestamp: 'fixed', details: { nested: ['value', 1] } });
  void exposed.glyphLogger.getInfo();
  void exposed.glyphLogger.flush();
  for (const name of ['glyphStartup', 'glyphFonts', 'glyphLogger']) assert.equal(Object.isFrozen(exposed[name]), true);
  return { exposed: Object.keys(exposed), calls };
}

test('protected sandboxed preload preserves its exact public bridge and sanitized IPC payloads without extra dependencies', () => {
  const filename = path.join(root, 'electron/preload.cjs');
  assert.deepEqual(exercisePreload(protectedSource(filename, 'node')), exercisePreload(fs.readFileSync(filename, 'utf8')));
});

test('protected native font service preserves embedded PowerShell enumeration and request normalization', async () => {
  const filename = path.join(root, 'electron/fonts.cjs');
  const module = { exports: {} };
  const localRequire = createRequire(filename);
  vm.runInThisContext(`(function(require,module,exports,__dirname){${protectedSource(filename, 'node')}\n})`, { filename })(localRequire, module, module.exports, path.dirname(filename));
  const original = require(filename);
  const protectedApi = module.exports;
  assert.deepEqual(Object.keys(protectedApi).sort(), Object.keys(original).sort());
  const request = { text: 'Привет\u001d$(data)\"', face: 'Arial', pitch: 12, xRes: 1200, yRes: 600, charSpace: -10, italic: true };
  assert.deepEqual(protectedApi.normalizeRenderRequest(request), original.normalizeRenderRequest(request));
  assert.deepEqual(protectedApi.normalizeFontFamilies(['Arial', 'arial', '@Arial', 'Шрифт', 'System', 'bad\0font']), original.normalizeFontFamilies(['Arial', 'arial', '@Arial', 'Шрифт', 'System', 'bad\0font']));
  const run = async api => {
    let command;
    const service = api.createFontCatalogService({
      platform: 'win32', windowsDirectory: 'C:\\Windows',
      execFile(file, args, options, done) { command = { file, args, options }; done(null, '["Arial","Terminal"]'); },
    });
    assert.deepEqual(await service.list(), { families: ['Arial', 'Terminal'] });
    return command;
  };
  assert.deepEqual(await run(protectedApi), await run(original));
});

function exerciseMain(isPackaged, source) {
  const removed = [];
  const app = new EventEmitter();
  app.isPackaged = isPackaged;
  app.commandLine = { removeSwitch(option) { removed.push(option); } };
  app.whenReady = () => ({ then() {} });
  let window;
  class MockWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.webContents = new EventEmitter();
      this.webContents.setWindowOpenHandler = () => {};
      window = this;
    }
    loadURL(url) { this.loaded = url; }
    isDestroyed() { return false; }
    isMaximized() { return false; }
    isMinimized() { return false; }
    isFullScreen() { return false; }
    isFocused() { return false; }
    isVisible() { return false; }
    getOpacity() { return 1; }
    getBounds() { return { x: 0, y: 0, width: 1280, height: 800 }; }
    getContentBounds() { return this.getBounds(); }
  }
  const electron = {
    app, BrowserWindow: MockWindow, ipcMain: new EventEmitter(),
    nativeTheme: { shouldUseDarkColors: false },
    protocol: { registerSchemesAsPrivileged() {} }, net: {}, shell: {},
  };
  const context = vm.createContext({
    require(name) {
      if (name === 'electron') return electron;
      if (name === './logger.cjs' || name === './fonts.cjs') return {};
      return require(name);
    },
    __dirname: path.join(root, 'electron'),
    process: { platform: 'linux', argv: ['--dev-url=http://127.0.0.1:5173'], env: { VITE_DEV_SERVER_URL: 'https://external.invalid/' }, on() {} },
    console, performance: { now: () => 100 },
    setTimeout() { return { unref() {} }; }, clearTimeout() {},
  });
  vm.runInContext(source, context);
  vm.runInContext('createMainWindow()', context);
  return { removed, url: window.loaded, webPreferences: plain(window.options.webPreferences) };
}

test('protected packaged entrypoint rejects dev URL overrides and debug switches while keeping development access', () => {
  const filename = path.join(root, 'electron/main.cjs');
  for (const isPackaged of [false, true]) {
    const expected = exerciseMain(isPackaged, fs.readFileSync(filename, 'utf8'));
    const actual = exerciseMain(isPackaged, protectedSource(filename, 'node'));
    assert.deepEqual(actual, expected);
    assert.equal(actual.url, isPackaged ? 'glyph://app/index.html' : 'http://127.0.0.1:5173');
    assert.equal(actual.webPreferences.devTools, !isPackaged);
    assert.equal(actual.webPreferences.contextIsolation, true);
    assert.equal(actual.webPreferences.nodeIntegration, false);
    assert.equal(actual.webPreferences.sandbox, true);
    assert.deepEqual(actual.removed, isPackaged ? ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address'] : []);
  }
});
