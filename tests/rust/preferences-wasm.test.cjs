// Execute the same preference contracts through the shipped WASM binary as well
// as the native process suite. Only the test's process transport is substituted.
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
test('all preference and browser version contracts execute inside actual Rust WASM', async t => {
  const context = vm.createContext({ WebAssembly, Response, TextEncoder, TextDecoder });
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-core.js'), 'utf8'), context);
  const wasm = await context.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
  const filename = path.join(__dirname, 'preferences.test.cjs');
  const original = require('node:module').createRequire(filename);
  const pending = [], after = [];
  const testTransport = { spawnSync(_binary, _argv, options) {
    const request = JSON.parse(options.input);
    let result;
    try { result = { id: request.id, ok: true, result: wasm.call(request.method, request.args) }; }
    catch (error) { result = { id: request.id, ok: false, error: error.message }; }
    return { status: 0, stdout: JSON.stringify(result), stderr: '' };
  } };
  const load = name => name === 'node:child_process' ? testTransport : name === 'node:test'
    ? { test: (title, action) => pending.push([title, action]), after: action => after.push(action) }
    : original(name);
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', '__dirname', '__filename'], { filename })(load, __dirname, filename);
  for (const [title, action] of pending) await t.test(title, action);
  for (const action of after) await action();
});
