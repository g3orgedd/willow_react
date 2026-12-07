const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const fixtures = path.join(__dirname, 'fixtures', 'graphics');
const oracle = JSON.parse(fs.readFileSync(path.join(fixtures, 'oracle.json'), 'utf8'));
const modulePath = path.join(__dirname, '..', 'public', 'modules', '08-image-preview.js');
const context = vm.createContext({ Uint8Array, Uint8ClampedArray });
vm.runInContext(fs.readFileSync(modulePath, 'utf8'), context, { filename: modulePath });
const read = name => zlib.gunzipSync(fs.readFileSync(path.join(fixtures, name)));
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const ink = rgba => Buffer.from(Array.from({ length: rgba.length / 4 }, (_, i) => rgba[i * 4] === 0 ? 1 : 0));

test('CLARiSOFT color logo conversion matches every native printer pixel', () => {
  const rgba = new Uint8ClampedArray(read('saturn-icons.rgba.gz'));
  assert.equal(sha(rgba), oracle.source.rgbaSha256);
  context.applyGraphicMonochrome(rgba, oracle.source.width, oracle.source.height);
  const expected = read('saturn-icons-full.ink.gz');
  assert.equal(sha(expected), oracle.fullInkSha256);
  assert.deepEqual(ink(rgba), expected, '200000 original COM pixels, including the bottom-up diffusion pattern');
  for (let i = 0; i < rgba.length; i += 4) {
    assert.equal(rgba[i + 1], rgba[i]);
    assert.equal(rgba[i + 2], rgba[i]);
    assert.equal(rgba[i + 3], 255);
  }
});

for (const scenario of oracle.scenarios) {
  test(`CLARiSOFT rotation ${scenario.angle} and shrinking match native Draw exactly`, () => {
    const rgba = new Uint8ClampedArray(read('saturn-icons.rgba.gz'));
    context.applyGraphicMonochrome(rgba, oracle.source.width, oracle.source.height);
    const rotated = context.rotateGraphicMonochrome(ink(rgba), oracle.source.width, oracle.source.height, scenario.angle);
    const actual = context.resizeGraphicMonochrome(rotated.pixels, rotated.width, rotated.height, scenario.width, scenario.height);
    const expected = read(scenario.file);
    assert.equal(sha(expected), scenario.inkSha256);
    assert.deepEqual(Buffer.from(actual), expected, 'Oracle captured by original CLCSGraphicBasedField Draw, not a copy of the implementation');
  });
}

test('grayscale threshold includes 128 and inversion reverses printed ink', () => {
  for (const value of [0, 127, 128, 129, 255]) {
    for (const invert of [false, true]) {
      const rgba = new Uint8ClampedArray([value, value, value, 255]);
      context.applyGraphicMonochrome(rgba, 1, 1, 128, invert);
      const expected = (value <= 128) !== invert ? 0 : 255;
      assert.deepEqual(Array.from(rgba), [expected, expected, expected, 255]);
    }
  }
});

test('GDI BLACKONWHITE rounding and edge clipping agree with sparse native probes', () => {
  const mappings = [[0], [0], [1], [1], [2], [2], [3], [3], []];
  for (let x = 0; x < 9; x++) {
    const source = new Uint8Array(9); source[x] = 1;
    const actual = context.resizeGraphicMonochrome(source, 9, 1, 4, 1);
    assert.deepEqual(Array.from(actual, (v, i) => v ? i : -1).filter(i => i >= 0), mappings[x]);
  }
  for (const [x, expected] of [[80, 28], [240, 85]]) {
    const source = new Uint8Array(320); source[x] = 1;
    const actual = context.resizeGraphicMonochrome(source, 320, 1, 114, 1);
    assert.deepEqual(Array.from(actual, (v, i) => v ? i : -1).filter(i => i >= 0), [expected]);
  }
});

test('GDI enlargement repeats source pixels at native center-sampled positions', () => {
  const mappings = [[0, 1], [2, 3], [4, 5, 6], [7, 8]];
  for (let x = 0; x < 4; x++) {
    const source = new Uint8Array(4); source[x] = 1;
    const actual = context.resizeGraphicMonochrome(source, 4, 1, 9, 1);
    assert.deepEqual(Array.from(actual, (v, i) => v ? i : -1).filter(i => i >= 0), mappings[x]);
  }
});
