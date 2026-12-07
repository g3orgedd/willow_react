const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const executable = process.env.GLYPH_RUST_BINARY || path.join(root, 'target/debug/glyph-runtime.exe');
const adapter = fs.readFileSync(path.join(root, 'public/modules/rust-validation-adapter.js'), 'utf8');
let calls = 0;
const glyphRust = { call(method, args) {
  calls++;
  const run = spawnSync(executable, [], { windowsHide: true, encoding: 'utf8', input: JSON.stringify({ id: 1, method, args }) + '\n', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  const reply = JSON.parse(run.stdout.trim());
  if (!reply.ok) throw new Error(reply.error);
  return reply.result;
} };
const nativeVm = { ...vm, runInContext(source, context, options) {
  const result = vm.runInContext(source, context, options);
  if (source.includes('function validateCiffCompatibility(patched, options = {})')) {
    context.glyphRust = glyphRust;
    vm.runInContext(adapter + '\ninstallGlyphRustValidation();', context);
  }
  return result;
} };
const filename = path.join(root, 'tests/ciff-save-compatibility.test.cjs');
const source = fs.readFileSync(filename, 'utf8');
const originalRequire = createRequire(filename);
const load = name => name === 'node:vm' ? nativeVm : originalRequire(name);
vm.compileFunction(source, ['require', '__dirname', '__filename'], { filename })(load, path.dirname(filename), filename);
const canonicalFile = path.join(root, 'tests/ciff-canonical-generation.test.cjs');
const canonicalRequire = createRequire(canonicalFile);
vm.compileFunction(fs.readFileSync(canonicalFile, 'utf8'), ['require', '__dirname', '__filename'], { filename: canonicalFile })(
  name => name === 'node:vm' ? nativeVm : canonicalRequire(name), path.dirname(canonicalFile), canonicalFile);

test('native compatibility diagnostics match the old engine across saved CIFF fixtures', () => {
  const setup = source.slice(0, source.indexOf("test('dirty DateOffsets")) + '\nreturn { loadSaveApi };';
  const legacy = vm.compileFunction(setup, ['require', '__dirname', '__filename'], { filename })(originalRequire, path.dirname(filename), filename);
  const native = vm.compileFunction(setup, ['require', '__dirname', '__filename'], { filename })(load, path.dirname(filename), filename);
  const { decodeText } = require(path.join(root, 'electron/printer-files.cjs'));
  const plain = value => JSON.parse(JSON.stringify(value));
  let count = 0;
  for (const folder of ['ciff', 'clarisoft', 'conservative', 'party', 'printer-readback']) {
    const directory = path.join(root, 'tests/fixtures', folder);
    for (const file of fs.readdirSync(directory).filter(name => name.toLowerCase().endsWith('.ciff'))) {
      const xml = decodeText(fs.readFileSync(path.join(directory, file)));
      const match = /^(<\?xml[^?]*\?>)\s*([\s\S]*)$/.exec(xml.trimStart());
      const patched = { line1: match?.[1] || '<?xml version="1.0" encoding="UTF-16"?>', line2: match?.[2] || xml };
      const a = legacy.loadSaveApi(), b = native.loadSaveApi();
      assert.deepEqual(plain(b.api.validateCiffCompatibility(patched)), plain(a.api.validateCiffCompatibility(patched)), folder + '/' + file);
      count++;
    }
  }
  assert.equal(count, 19);
});
after(() => assert.ok(calls > 30));
