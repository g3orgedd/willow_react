const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const ts = require('typescript');
const root = path.resolve(__dirname, '../..');
const binary = process.env.GLYPH_RUST_BINARY || path.join(root, 'target/debug/glyph-runtime.exe');
const adapter = fs.readFileSync(path.join(root, 'public/modules/rust-load-save-adapter.js'), 'utf8');
let calls = 0;
const glyphRust = { call(method, args) {
  calls++;
  const process = spawnSync(binary, [], { windowsHide: true, encoding: 'utf8', input: JSON.stringify({ id: 1, method, args }) + '\n', maxBuffer: 16 * 1024 * 1024 });
  assert.equal(process.status, 0, process.stderr);
  const response = JSON.parse(process.stdout.trim());
  if (!response.ok) throw new Error(response.error);
  return response.result;
} };
const plain = value => JSON.parse(JSON.stringify(value));
const caught = fn => { try { return { result: plain(fn()) }; } catch (error) { return { error: error.message }; } };
function context(native) {
  const ctx = vm.createContext({ document: { getElementById: () => null, querySelectorAll: () => [] } });
  for (const file of ['00-core.js', '20-xml-load.js', '60-history-save.js']) vm.runInContext(fs.readFileSync(path.join(root, 'public/modules', file), 'utf8'), ctx);
  if (native) { ctx.glyphRust = glyphRust; vm.runInContext(adapter, ctx); }
  return { context: ctx, state: vm.runInContext('state', ctx) };
}
test('load/save scalar rules exactly match legacy declarations, filenames and dimensional fallbacks', () => {
  const legacy = context(false).context, native = context(true).context;
  for (const value of [undefined, null, '', '0', 0, -0, 1, 1.2, -1, '000123', ' 42 ', '0x10', '1e2', '12.0', '9007199254740991', '9007199254740992', true, [], [12], {}, '\ufeff42', ' hmm ', 'DOTS', '1', '\u008542']) {
    for (const method of ['parseCiffDimensionUnits', 'parseCiffMeasurementUnits', 'sanitizeTemplateDownloadName', 'buildTemplateDownloadFilename']) assert.deepEqual(caught(() => native[method](value)), caught(() => legacy[method](value)), `${method}: ${JSON.stringify(value)}`);
  }
  for (const value of ['', 'x', '<?xml version="1.0"?>', '\ufeff  <?xml version="1.0" encoding=\'windows-1251\'?> ', '<?XML standalone="yes"?>', '<?xml version="1.0" encoding="UTF-8"?>', '<?xmlfoo?>', '<?xml encoding="a\'b"?>', '<?xml version="1.0"?bad?>']) assert.deepEqual(caught(() => native.normalizeCiffXmlDeclaration(value)), caught(() => legacy.normalizeCiffXmlDeclaration(value)), value);
  for (const value of [null, {}, { line1: 'x', line2: 'data\r\n<![CDATA[x\ny]]>' }, { line1: 'x\n', line2: 'data' }, { line1: 7, line2: true }]) assert.deepEqual(caught(() => native.buildCiffOutputText(value)), caught(() => legacy.buildCiffOutputText(value)));
  for (const value of ['  ..Тест/Шаблон:*.CIFF. ', 'x.xml', '... ', 'x\0\1y', 'one\t\n two', 'A\u0085B', 'two\ufeff words', 'a\\/:*?"<>|b', 'Имя😀']) for (const method of ['sanitizeTemplateDownloadName', 'buildTemplateDownloadFilename']) assert.equal(native[method](value), legacy[method](value));
});
test('profile repair and capability application preserve imported dimensions and mutate only selected keys', () => {
  const legacy = context(false), native = context(true);
  for (const printerModel of ['DataFlex 6330(53mm)', ' Videojet 9550 ', 'Vendor(53mm)', 'unknown', '']) {
    for (const subImage of [{ width: 2000, height: 3000, maxWidth: 0, maxHeight: 0, xRes: .24 }, { width: '22', height: 44, maxWidth: null, maxHeight: '', xRes: 0 }, { width: -1, height: undefined, workspaceWidth: '0033', workspaceHeight: 10, xRes: '0.120000' }, { width: 0, height: 0, maxWidth: 1.2, maxHeight: '0b11', xRes: Infinity }]) {
      for (const options of [{}, { updateResolution: true }, { allowHeadFallback: true }]) {
        const a = { ...subImage }, b = { ...subImage };
        assert.deepEqual(plain(native.context.applyPrinterCapabilitiesToSubImage(printerModel, b, options)), plain(legacy.context.applyPrinterCapabilitiesToSubImage(printerModel, a, options)));
        assert.deepEqual(b, a);
      }
      legacy.state.docMeta.printerModel = native.state.docMeta.printerModel = printerModel;
      legacy.state.subImage = { ...subImage }; native.state.subImage = { ...subImage };
      assert.deepEqual(plain(native.context.repairLoadedKnownPrinterProfile()), plain(legacy.context.repairLoadedKnownPrinterProfile()));
      assert.deepEqual(native.state.subImage, legacy.state.subImage);
      assert.deepEqual(plain(native.context.resolveTemplateWorkspaceDimensions(subImage, { maxImageWidth: 7500, maxImageHeight: 3200 })), plain(legacy.context.resolveTemplateWorkspaceDimensions(subImage, { maxImageWidth: 7500, maxImageHeight: 3200 })));
    }
  }
});
test('geometry load errors preserve unsupported-units precedence and optional dimension presence', () => {
  const old = context(false).context, current = context(true).context;
  for (const ctx of [old, current]) ctx.getDirectChildText = (node, tag) => node?.values?.[tag] ?? '';
  for (const units of ['', 'hmm', '0', 'dots', '1', 'weird']) for (const values of [[], [{ ImageWidth: '0', ImageHeight: '20' }], [{ ImageWidth: '20', ImageHeight: '20', MaxImageWidth: '' }], [{ ImageWidth: '1', ImageHeight: '2', MaxImageWidth: '0', MaxImageHeight: '0' }], [{ ImageWidth: '1.2', ImageHeight: '-1' }]]) {
    const headers = values.map(values => ({ values, querySelector: selector => { const tag = selector.split(' ').at(-1); return tag in values ? { textContent: values[tag] } : null; } }));
    const doc = { querySelector: () => ({ values: { Units: units } }), querySelectorAll: () => headers };
    assert.deepEqual(plain(current.getCiffGeometryLoadError(doc)), plain(old.getCiffGeometryLoadError(doc)));
  }
});
test('actual printer upload UI preflight rejects invalid batches before reading bytes and matches legacy boundaries', async () => {
  const source = ts.createSourceFile('PrinterJobsPanel.tsx', fs.readFileSync(path.join(root, 'src/components/PrinterJobsPanel.tsx'), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let upload;
  function visit(node) { if (ts.isFunctionDeclaration(node) && node.name?.text === 'uploadFiles') upload = node.getText(source); ts.forEachChild(node, visit); }
  visit(source); assert.ok(upload);
  const compiled = ts.transpileModule(upload, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const archive = vm.createContext({ exports: {}, TextEncoder, TextDecoder });
  vm.runInContext(ts.transpileModule(fs.readFileSync(path.join(root, 'src/utils/printerArchive.ts'), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, archive);
  async function run(rows, native) {
    let reads = 0, uploads = 0, pending;
    const ctx = vm.createContext({ window: { glyphRust: native ? glyphRust : undefined }, t: { invalid: 'invalid', invalidBatch: 'invalidBatch' },
      validArchiveJobName: archive.exports.validArchiveJobName, Uint8Array,
      run: (_status, action) => { pending = action(); }, startUploads: async items => { uploads = items.length; },
    });
    vm.runInContext(compiled, ctx);
    ctx.uploadFiles(rows.map(row => ({ ...row, arrayBuffer: async () => { reads++; return new ArrayBuffer(1); } })));
    let error = null; try { await pending; } catch (issue) { error = issue.message; }
    return { reads, uploads, error };
  }
  const mib = 1024 * 1024;
  for (const rows of [[], [{ name: 'File.ciff', size: 1 }], [{ name: 'File.ciff', size: 0 }], [{ name: 'File.ciff', size: 8 * mib }], [{ name: 'File.ciff', size: 8 * mib + 1 }], [{ name: '../File.ciff', size: 1 }], [{ name: 'File.ciff', size: 1 }, { name: 'FILE.ciff', size: 1 }],
    Array.from({ length: 1000 }, (_, i) => ({ name: `${i}.ciff`, size: 1 })), Array.from({ length: 1001 }, (_, i) => ({ name: `${i}.ciff`, size: 1 })),
    Array.from({ length: 16 }, (_, i) => ({ name: `${i}.ciff`, size: 8 * mib })), Array.from({ length: 17 }, (_, i) => ({ name: `${i}.ciff`, size: 8 * mib }))]) {
    assert.deepEqual(await run(rows, true), await run(rows, false));
  }
  for (const count of [0, 1000, 1001]) assert.equal(glyphRust.call('loadSaveRules.archiveCountValid', { count }), count <= 1000);
  for (const size of [0, 129 * mib, 129 * mib + 1]) assert.equal(glyphRust.call('loadSaveRules.archiveFileValid', { size }), size <= 129 * mib);
  for (const [total, received] of [[0, 8 * mib], [120 * mib, 8 * mib], [128 * mib, 1]]) assert.deepEqual(glyphRust.call('loadSaveRules.archiveProgress', { total, received }), { total: total + received, valid: total + received <= 128 * mib });
  assert.equal(glyphRust.call('loadSaveRules.uploadFilesError', { files: [{ name: 'I.ciff', nameKey: 'ı.ciff', size: 1 }, { name: 'ı.ciff', nameKey: 'ı.ciff', size: 1 }] }), 'invalid');
});
test('the complete production dimension suite executes with native load/save rules', async t => {
  const filename = path.join(root, 'tests/ciff-template-dimensions.test.cjs');
  const original = require('node:module').createRequire(filename), pending = [];
  const harness = original('./helpers/ciff-production-harness.cjs');
  const nativeHarness = { ...harness, createProductionCiffRuntime(...args) {
    const value = harness.createProductionCiffRuntime(...args); value.context.glyphRust = glyphRust; vm.runInContext(adapter, value.context); return value;
  } };
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', '__dirname', '__filename'], { filename })(name => name === './helpers/ciff-production-harness.cjs' ? nativeHarness : name === 'node:test' ? (title, action) => pending.push([title, action]) : original(name), path.dirname(filename), filename);
  for (const [title, action] of pending) await t.test(title, action);
});
after(() => assert.ok(calls > 150, `Expected actual Rust calls, got ${calls}.`));
