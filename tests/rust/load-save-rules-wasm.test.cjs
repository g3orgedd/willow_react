const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
test('load/save geometry, repair and envelope contracts execute inside actual Rust WASM', async t => {
  const root = path.resolve(__dirname, '../..');
  const context = vm.createContext({ WebAssembly, Response, TextEncoder, TextDecoder });
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-core.js'), 'utf8'), context);
  const wasm = await context.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
  const filename = path.join(__dirname, 'load-save-rules.test.cjs');
  const original = require('node:module').createRequire(filename), pending = [], hooks = [];
  const transport = { spawnSync(_binary, _argv, options) {
    const request = JSON.parse(options.input); let response;
    try { response = { id: request.id, ok: true, result: wasm.call(request.method, request.args) }; }
    catch (error) { response = { id: request.id, ok: false, error: error.message }; }
    return { status: 0, stdout: JSON.stringify(response), stderr: '' };
  } };
  const load = name => name === 'node:child_process' ? transport : name === 'node:test'
    ? { test: (title, action) => pending.push([title, action]), after: action => hooks.push(action) } : original(name);
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', '__dirname', '__filename'], { filename })(load, __dirname, filename);
  for (const [title, action] of pending) await t.test(title, action);
  for (const action of hooks) await action();
});
