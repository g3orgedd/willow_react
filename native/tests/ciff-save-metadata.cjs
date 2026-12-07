const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { after } = require('node:test');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const executable = process.env.GLYPH_RUST_BINARY || path.join(root, 'target/debug/glyph-runtime.exe');
const adapters = ['rust-validation-adapter.js', 'rust-save-adapter.js'].map(name => fs.readFileSync(path.join(root, 'public/modules', name), 'utf8')).join('\n');
let calls = 0;
const glyphRust = { call(method, args) {
  if (method.startsWith('saveMetadata.')) calls++;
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
    vm.runInContext(adapters + '\ninstallGlyphRustValidation(); installGlyphRustSaveMetadata();', context);
  }
  return result;
} };
for (const file of ['ciff-save-compatibility.test.cjs', 'clst-save-snapshot.test.cjs', 'ciff-clst-version-info.test.cjs', 'ciff-conservative-roundtrip.test.cjs', 'ciff-ordered-structure.test.cjs', 'ciff-fixtures-regression.test.cjs']) {
  const filename = path.join(root, 'tests', file), original = createRequire(filename);
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', '__dirname', '__filename'], { filename })(name => name === 'node:vm' ? nativeVm : original(name), path.dirname(filename), filename);
}
after(() => assert.ok(calls > 80, `Expected actual native metadata calls, got ${calls}.`));
