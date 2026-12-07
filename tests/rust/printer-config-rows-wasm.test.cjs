const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const modules = require('node:module');

test('configuration view contracts execute through the actual Rust WASM binary', async t => {
  const root = path.resolve(__dirname, '../..');
  const context = vm.createContext({ WebAssembly, Response, TextEncoder, TextDecoder });
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-core.js'), 'utf8'), context);
  const wasm = await context.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
  const filename = path.join(__dirname, 'printer-host-rules.test.cjs');
  const original = modules.createRequire(filename), pending = [];
  const collect = (title, action) => pending.push([title, action]);
  const transport = { spawnSync(_binary, _argv, options) {
    const request = JSON.parse(options.input); let response;
    try { response = { id: request.id, ok: true, result: wasm.call(request.method, request.args) }; }
    catch (error) { response = { id: request.id, ok: false, error: error.message }; }
    return { status: 0, stdout: JSON.stringify(response), stderr: '' };
  } };
  const load = name => name === 'node:child_process' ? transport : name === 'node:test' ? collect
    : name === 'node:module' ? { ...modules, createRequire(file) { const require = modules.createRequire(file); return name => name === 'node:test' ? collect : require(name); } }
      : original(name);
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', '__dirname', '__filename'], { filename })(load, __dirname, filename);
  const selected = pending.filter(([title]) => title.startsWith('native configuration rows'));
  assert.equal(selected.length, 1);
  for (const [title, action] of selected) await t.test(title, action);
});
