const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'src/utils/printerArchive.ts'), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
function api(glyphRust) {
  const context = vm.createContext({ exports: {}, TextEncoder, TextDecoder, Uint8Array, DataView, Blob, DecompressionStream, crypto: webcrypto, btoa, atob, glyphRust });
  vm.runInContext(compiled, context); return context.exports;
}
async function wasm() {
  const context = vm.createContext({ WebAssembly, Response, TextEncoder, TextDecoder });
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-core.js'), 'utf8'), context);
  return context.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
}
const plain = value => JSON.parse(JSON.stringify(value));
const sample = { endpoint: { host: '127.0.0.1', port: 3001 }, createdAt: '2026-11-08T12:34:56.000Z',
  configuration: '<Params>Тест &amp; 😀</Params>', jobs: [{ name: 'Шаблон.ciff', data: new Uint8Array([255, 254, 60, 0, 65, 0, 62, 0]) }] };

test('Rust creates byte-identical ZIP backup and reads old archives with exact CIFF contents', async () => {
  const rust = api(await wasm()), legacy = api();
  for (const value of [sample, { ...sample, jobs: [] }, { ...sample, configuration: undefined }]) {
    const previous = await legacy.createPrinterArchive(value);
    const current = await rust.createPrinterArchive(value);
    assert.deepEqual(Buffer.from(current), Buffer.from(previous));
    assert.deepEqual(plain(await rust.parsePrinterArchive(previous)), plain(await legacy.parsePrinterArchive(current)));
  }
  for (const data of [new Uint8Array(), new TextEncoder().encode('Тест😀'), Uint8Array.from({ length: 4096 }, (_, i) => i & 255)]) {
    assert.equal(await rust.sha256(data), await legacy.sha256(data));
    assert.equal(rust.archiveCrc32(data), legacy.archiveCrc32(data));
  }
});
test('the entire existing archive contract executes against the Rust WASM functions', async t => {
  const glyphRust = await wasm();
  const originalVm = Object.create(vm);
  originalVm.createContext = globals => vm.createContext({ ...globals, glyphRust, btoa, atob });
  const filename = path.join(root, 'tests/printer-archive.test.cjs');
  const localRequire = require('node:module').createRequire(filename);
  const pending = [];
  const nestedTest = (name, fn) => pending.push([name, fn]);
  const load = name => name === 'node:vm' ? originalVm : name === 'node:test' ? nestedTest : localRequire(name);
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', '__dirname', '__filename'], { filename })(load, path.dirname(filename), filename);
  for (const [name, fn] of pending) await t.test(name, fn);
});
