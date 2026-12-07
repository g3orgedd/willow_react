const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript');
const root = path.resolve(__dirname, '../..');
const before = require('./fixtures/workspace-presentation-2.4.14.cjs');
let pending;
function engine() {
  return pending ||= (async () => {
    const context = vm.createContext({ WebAssembly, Response, TextEncoder, TextDecoder });
    vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-core.js'), 'utf8'), context);
    return context.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
  })();
}
async function subject() {
  const core = await engine(), calls = new Set(), exports = {};
  const source = ts.transpileModule(fs.readFileSync(path.join(root, 'src/utils/workspacePresentation.ts'), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const context = vm.createContext({ exports, glyphRust: { callUtf16(method, args) { calls.add(method); return core.callUtf16(method, args); } }, require(name) {
    if (name === './printerWorkspace') return {};
    assert.equal(name, './templateInspection');
    return { fieldBounds(field) { return core.call('inspection.bounds', { field }); } };
  } });
  vm.runInContext(source, context);
  return { ...exports, calls };
}
const clone = value => structuredClone(value);
function field(changes = {}) { return { x: 1.25, y: 2.55, width: 10, height: 8, orientation: 0, quiet: 1, name: 'A', subImage: 0, printed: true, type: 'FixedText', value: 'Abc', ...changes }; }

test('inspection Rust placement preserves original SVG transform, clipping, padding and f32 printer dot geometry', async () => {
  const api = await subject();
  const coordinates = [0, -0, 1 / 24, -.125, -12, 1.4999999999, .00001, 5300, Infinity, -Infinity, NaN];
  for (const orientation of [0, 90, 180, 270, 45, -90]) for (const x of coordinates) {
    const f = field({ x, y: -x / 3, orientation });
    assert.equal(api.previewTransform(f), before.fieldTransform(f));
    for (const [xRes, yRes] of [[1200, 1200], [800, 1200], [1200, 800], [0, 1200], [333, 777]]) for (const [width, height] of [[10, 12], [0, 0]]) {
      const font = { width, height }, request = { xRes, yRes };
      assert.deepEqual(clone(api.previewFontGeometry(f, font, request)), before.fontGeometry(f, font, request), JSON.stringify({ f, font, request }));
    }
  }
  const samples = [[], [field()], [field({ x: -100 })], [field({ x: 12, y: 9, width: 500, height: 600 })], [field({ width: 0, height: 0 })],
    ...coordinates.map(x => [field({ x, y: x, orientation: 90 }), field({ x: 25, y: 15, orientation: 270 })])];
  for (const fields of samples) for (const [width, height] of [[53, 75], [1, 1], [0, 75], [NaN, 75]]) {
    assert.deepEqual(clone(api.previewPrintedViewBox(fields, width, height)), before.printedViewBox(fields, width, height));
  }
  for (const method of ['transform', 'fontGeometry', 'printedViewBox']) assert.ok(api.calls.has('workspacePresentation.' + method));
});

test('inspection Rust matrix path keeps fractional margins, empty rows and original occupied-module order', async () => {
  const api = await subject();
  for (const matrix of [[], [[]], [[true, false], [0, 1]], [[1, 0, 2], [true]], [[NaN, Infinity, -0]]]) {
    for (const quiet of [-2, -0, 0, .5, 1, 2, NaN, Infinity]) {
      const f = field({ quiet });
      assert.deepEqual(clone(api.previewMatrix(f, matrix)), before.matrix(f, matrix));
    }
  }
  assert.ok(api.calls.has('workspacePresentation.matrix'));
});

test('inspection Rust field selection retains object and DOM identities, ordering and 150-font limit', async () => {
  const api = await subject();
  const fields = Array.from({ length: 900 }, (_, index) => field({ name: '😀\ud800-' + index, value: index % 13 ? '\udc00' : '', printed: index % 7 !== 0, type: index % 11 ? 'FixedText' : 'Barcode', symbol: index % 17 ? undefined : '12x12', subImage: index % 19 ? 0 : 1, source: { opaque: Symbol(index) } }));
  for (const mode of ['fonts', 'printed']) {
    const expected = mode === 'fonts' ? fields.filter(field => field.printed && !field.symbol && field.type !== 'Barcode' && field.value).slice(0, 150) : fields.filter(field => field.printed && field.subImage === 0);
    const actual = api.previewFields(fields, mode);
    assert.equal(actual.length, expected.length);
    actual.forEach((entry, index) => assert.equal(entry, expected[index]));
  }
  assert.ok(api.calls.has('workspacePresentation.fields'));
});

function legacyOperation(kind, state) {
  const events = [], changed = { length: state.changes || 0 };
  const context = { events, endpoint: { host: '127.0.0.1', port: '3001' }, operation: { current: state.running }, endpointValid: state.valid,
    bridge: state.bridge ? { async readConfiguration() { events.push('read'); return { xml: '<Config/>' }; } } : undefined,
    printerChanges: changed, backupChanges: changed, liveCurrent: state.liveCurrent,
    backup: state.backup ? { configuration: {}, name: 'backup.xml' } : undefined,
    savedParam: state.savedParam ? { key: 'A' } : undefined, selectedParam: state.selectedParam ? {} : undefined,
    live: state.current ? { configuration: {} } : undefined, language: undefined,
    document: { activeElement: null }, HTMLElement: class {}, replaceOpener: { current: null },
    t: { stale: 'stale' }, localStorage: { setItem() {} }, ADDRESS_KEY: 'fixture',
    setReplaceAction(value) { if (value) events.push('replace'); }, setBusy(value) { if (value) events.push('started'); },
    setError(value) { if (value?.message === 'stale') events.push('stale'); },
    installLive() { return {}; }, async readPrinterXmlFile() { return '<Config/>'; }, parsePrinterConfiguration() { return {}; }, parsePrinterLanguage() { return {}; },
    previewPrinterRestore() { return { entries: [] }; }, stagePrinterRestore() { return {}; }, mergeConfigurationDrafts() { return {}; },
  };
  for (const name of ['setNotice', 'setPrinterDrafts', 'setSourceKind', 'setReview', 'setRestoreSource', 'report', 'setLiveTrusted', 'setLanguage', 'setBackup', 'setBackupDrafts', 'setSelected', 'setSearch', 'setOnlyChanges', 'setRestorePreview', 'setRestoreKeys']) context[name] = () => {};
  const scope = vm.createContext(context), name = { read: 'readConfiguration', import: 'importXml', restore: 'restoreSelectedParameter', restoreMany: 'prepareRestoreMany' }[kind];
  vm.runInContext(before.operationFunctions[name], scope);
  const args = kind === 'read' ? [state.confirmed] : kind === 'import' ? [state.hasFile ? { name: 'backup.xml' } : undefined, state.descriptions, state.confirmed] : [];
  return scope[name](...args).then(() => events);
}

test('printer Rust operation gates match frozen original async handlers, including stale restore and unsaved draft protection', async () => {
  const api = await subject();
  const keys = ['bridge', 'running', 'valid', 'confirmed', 'descriptions', 'hasFile', 'backup', 'savedParam', 'selectedParam', 'liveCurrent', 'current'];
  for (const kind of ['read', 'import', 'restore', 'restoreMany']) for (let bits = 0; bits < 2048; bits += 7) {
    const state = { changes: bits % 3, ...Object.fromEntries(keys.map((key, index) => [key, Boolean(bits & 1 << index)])) };
    const actual = api.configurationOperation(kind, state), events = await legacyOperation(kind, state);
    const outcome = !actual.allowed ? [] : actual.replace ? ['replace'] : actual.stale ? ['stale'] : ['started'];
    assert.deepEqual(events.filter(event => event !== 'read'), outcome, JSON.stringify({ kind, state }));
    if (outcome[0] === 'started' && (kind === 'restore' || kind === 'restoreMany')) assert.equal(events.includes('read'), actual.read);
  }
  assert.ok(api.calls.has('workspacePresentation.configurationOperation'));
});

test('printer Rust status and jobs presentation preserve original precedence and stale-preview rules', async () => {
  const api = await subject();
  for (const busy of [null, 'read', 'apply', 'import', 'restore', 'jobs']) for (let bits = 0; bits < 128; bits++) {
    const state = { busy, error: Boolean(bits & 1), errorScope: bits & 1 ? ['jobs', 'apply', 'read', 'restore', 'export'][bits % 5] : undefined,
      notice: ['loaded', 'xmlLoaded', 'saved', 'restored', ''][bits % 5], invalid: Boolean(bits & 2), xmlPrimary: Boolean(bits & 4), bridge: Boolean(bits & 8), liveCurrent: Boolean(bits & 16), live: Boolean(bits & 32), changes: bits & 64 ? 1 : 0 };
    assert.deepEqual(clone(api.configurationStatus(state)), before.configStatus(state));
  }
  for (let bits = 0; bits < 512; bits++) for (const currentKey of [undefined, 'old', '😀\ud800']) {
    const state = { busy: Boolean(bits & 1), valid: Boolean(bits & 2), conflict: Boolean(bits & 4), deleteCount: bits & 8 ? 2 : 0, archive: Boolean(bits & 16),
      previewKey: '😀\ud800', currentKey, xml: Boolean(bits & 32), previewError: bits & 64 ? 'Ошибка \udc00' : '', error: bits & 128 ? 'error' : '', refreshFailed: Boolean(bits & 256),
      batch: bits % 3 ? { stopped: Boolean(bits & 1), completed: bits % 6, total: 3 } : undefined };
    assert.deepEqual(clone(api.jobsPresentation(state)), before.jobsStatus(state));
  }
  for (const method of ['configurationStatus', 'jobs']) assert.ok(api.calls.has('workspacePresentation.' + method));
});

test('Rust saved endpoint shape and defaults preserve original JSON/UTF16/Number behavior through the real component entry point', async () => {
  const api = await subject();
  const source = fs.readFileSync(path.join(root, 'src/components/PrinterConfigModal.tsx'), 'utf8');
  const ast = ts.createSourceFile('modal.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const node = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'initialEndpoint');
  const current = ts.transpileModule(node.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const raws = [null, '', 'null', '{}', '[]', 'true', '123', '"value"', '{broken}',
    '{"host":"localhost","port":3001}', '{"host":" 192.168.1.31 ","port":-0}', '{"host":"::1","port":-1}',
    '{"host":"\\ud800","port":1}', '{"host":"\\udc00","port":1}', '{"host":"😀","port":1e21}',
    '{"host":"old","port":12.5}', '{"host":"old","port":1e999}', '{"host":"old","port":"3001"}',
    '{"host":"old","port":9007199254740993}', '{"host":"old","port":1e-999}', '{"host":null,"port":3001}',
    '{"host":"x","port":{"__glyphPresentationNumber":"3001"}}'];
  for (const raw of raws) for (const throws of [false, true]) {
    const host = { localStorage: { getItem() { if (throws) throw Error('Unavailable storage'); return raw; } }, ADDRESS_KEY: 'test', initialPrinterEndpoint: api.initialPrinterEndpoint };
    const a = vm.createContext(host), b = vm.createContext({ ...host });
    vm.runInContext(before.endpointFunctions.initialEndpoint, a); vm.runInContext(current, b);
    assert.deepEqual(clone(b.initialEndpoint()), clone(a.initialEndpoint()), String(raw));
  }
  assert.ok(api.calls.has('workspacePresentation.initialEndpoint'));
});

test('Rust IP/port form predicates match the original component while keeping browser IPv6 URL parsing', async () => {
  const api = await subject();
  const source = fs.readFileSync(path.join(root, 'src/components/PrinterConfigModal.tsx'), 'utf8');
  const ast = ts.createSourceFile('modal.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const node = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'isIpAddress');
  const current = ts.transpileModule(node.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const a = vm.createContext({ URL }), b = vm.createContext({ URL, printerIpPlan: api.printerIpPlan });
  vm.runInContext(before.endpointFunctions.isIpAddress, a); vm.runInContext(current, b);
  const hosts = ['', 'localhost', '192.168.1.31', '255.255.255.255', '256.0.0.1', '1.2.3', '1.2.3.4.5', '01.2.3.4', '+1.2.3.4', '1.2.3.000', '0.0.0.0', ' 1.2.3.4 ', '1.2.3.4\n',
    '::1', '::', '2001:db8::1', '::ffff:192.168.1.31', '::ffff:192.168.001.31', 'fe80::1%eth0', '[::1]', '::1\n', '::1\t', '::1\r\n', '\ud800', '::\udc00', '1::2::3'];
  for (const host of hosts) assert.equal(b.isIpAddress(host), a.isIpAddress(host), JSON.stringify(host));
  for (let value = 0; value < 300; value++) for (const suffix of ['', '\n', '\r', '\u2028']) {
    const host = `192.168.1.${value}${suffix}`;
    assert.equal(b.isIpAddress(host), a.isIpAddress(host), JSON.stringify(host));
  }
  for (const value of ['', '1', '0', '65535', '65536', '-1', '+1', '0x10', '1e2', '0003001', ' 3001 ', '1\n', '1\r', '1\r\n', '1\u2028', '1\u2029', '١٢', '9'.repeat(350)]) {
    assert.equal(api.validPrinterPort(value), /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535, JSON.stringify(value));
  }
  for (const method of ['ipPlan', 'validPort']) assert.ok(api.calls.has('workspacePresentation.' + method));
});
