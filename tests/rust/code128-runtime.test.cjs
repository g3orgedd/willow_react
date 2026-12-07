const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const root = join(__dirname, '../..');
const read = filename => readFileSync(join(root, filename), 'utf8');

function renderer(glyphRust) {
  const context = vm.createContext({ glyphRust, console, setTimeout, clearTimeout, mmToPx: mm => mm * 12,
    getNativeTextRenderResolution: () => ({ xRes: .12, yRes: .12 }) });
  vm.runInContext(read('public/libs/konva.min.js'), context);
  vm.runInContext(read('public/modules/30-rendering.js'), context);
  if (glyphRust) vm.runInContext(read('public/modules/rust-renderer-adapter.js'), context);
  return context;
}

let core;
test.before(async () => {
  const context = vm.createContext({ WebAssembly, Response, TextEncoder, TextDecoder });
  vm.runInContext(read('public/modules/rust-core.js'), context);
  core = await context.createGlyphRust(readFileSync(join(root, 'public/native/glyph_core.wasm')));
});

test('Rust Code 128 preview and measured width match the CLARiSOFT NOV_BA2 raster', () => {
  const calls = [];
  const rust = renderer({ call(method, args) {
    calls.push(method);
    return core.call(method, args);
  } });
  const reference = JSON.parse(read('research/code128-20261118/reference/native.json').replace(/^\uFEFF/, ''));
  const unrotated = reference.fields.find(field => field.rotation === 0);
  const { data: value, pixelWidth, pixelHeight } = unrotated;
  const encoded = rust.encodeCode128(value);
  assert.deepEqual(Array.from(encoded.codewords), [105, 5, 0, 1, 59, 38, 8, 29, 26, 11, 3, 64, 100, 20, 39, 18, 44, 53, 58, 99, 71, 0, 66, 106]);
  assert.deepEqual([30, ...Array.from(encoded.runs, width => Number(width) * 3), 30], unrotated.middleRowWhiteBlackRuns);
  assert.equal(rust.measureCode128Width(value, 250, null) * .12, pixelWidth);
  const barcode = { bcH: 1742, quietMargin: null, code128: { mag: 250 } };
  const node = rust.makeCode128PreviewNode({ barcode, orientation: 270 }, pixelWidth, pixelHeight, new Date(), value);
  const legacyNode = renderer().makeCode128PreviewNode({ barcode, orientation: 270 }, pixelWidth, pixelHeight, new Date(), value);
  assert.equal(node.toJSON(), legacyNode.toJSON());
  assert.deepEqual(calls, ['code128.encode', 'code128.encode', 'code128.encode']);
});

test('Code 128 WASM adapter preserves ASCII modes, control codes and invalid input handling', () => {
  const legacy = renderer();
  const rust = renderer(core);
  const ascii = Array.from({ length: 128 }, (_, code) => String.fromCharCode(code));
  const values = [
    null, undefined, '', 12, 0, 'Код', '📦', '\uD800', '\uDC00',
    'ab12345cd', 'a\t\nb', '12', '123', '~1123456',
    ...ascii,
    ...ascii.map(char => 'a1234' + char + '12345\tb'),
    '0123456789ABC\txyz'.repeat(30),
  ];
  for (const value of values) {
    assert.equal(JSON.stringify(rust.encodeCode128(value)), JSON.stringify(legacy.encodeCode128(value)), JSON.stringify(value));
  }
});
