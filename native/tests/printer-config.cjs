// Run the original TypeScript UI model contract with the Rust domain engine active.
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const executable = process.env.GLYPH_RUST_BINARY || path.join(root, 'target/debug/glyph-runtime.exe');
let calls = 0;
const glyphRust = { call(method, args) {
  calls++;
  const result = spawnSync(executable, [], { windowsHide: true, encoding: 'utf8', input: JSON.stringify({ id: 1, method, args }) + '\n', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  const response = JSON.parse(result.stdout.trim());
  if (!response.ok) throw new Error(response.error);
  return response.result;
} };
const filename = path.join(root, 'tests/printer-config-ui.test.cjs');
const requireOriginal = createRequire(filename);
const load = name => name === 'node:vm' ? { ...vm, createContext: globals => vm.createContext({ ...globals, glyphRust }) } : requireOriginal(name);
vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', '__dirname', '__filename'], { filename })(load, path.dirname(filename), filename);
require('node:test').after(() => assert.ok(calls > 100, 'The configuration contract must actually invoke Rust.'));
