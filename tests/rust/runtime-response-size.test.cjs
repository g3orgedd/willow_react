const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
test('library previews can cross the old response ceiling while requests stay bounded', async () => {
  const filename = path.resolve(__dirname, '../../electron/rust-runtime.cjs');
  const child = new EventEmitter();
  child.stdout = new EventEmitter(); child.stdout.setEncoding = () => {};
  child.stderr = new EventEmitter(); child.stderr.setEncoding = () => {};
  child.stdin = new EventEmitter(); child.kill = () => {};
  let requests = 0;
  child.stdin.write = (line, done) => {
    requests++; const request = JSON.parse(line);
    setImmediate(() => child.stdout.emit('data', JSON.stringify({ id: request.id, ok: true, result: { changes: 'x'.repeat(66 * 1024 * 1024) } }) + '\n'));
    done?.();
  };
  const module = { exports: {} }, original = require('node:module').createRequire(filename);
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', 'module', '__dirname'], { filename })(name => name === 'node:child_process' ? { spawn: () => child } : original(name), module, path.dirname(filename));
  const runtime = module.exports.createRustRuntime({ executable: process.execPath });
  try {
    const result = await runtime.call('library.preview', {});
    assert.equal(result.changes.length, 66 * 1024 * 1024);
    await assert.rejects(runtime.call('library.preview', { oversized: 'x'.repeat(65 * 1024 * 1024) }), /request exceeds size limit/);
    assert.equal(requests, 1);
  } finally { runtime.dispose(); }
});
