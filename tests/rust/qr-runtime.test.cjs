const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('esbuild');
const { coffee, bitmap, vectors } = require('../helpers/qr-raster-vectors.cjs');

const root = join(__dirname, '../..');
const bridge = buildSync({
  entryPoints: [join(root, 'src/domain/qrArtwork.ts')],
  bundle: true, write: false, format: 'cjs', platform: 'node',
}).outputFiles[0].text;

function loadArtwork(glyphRust) {
  const context = { module: { exports: {} }, TextEncoder, glyphRust };
  vm.runInNewContext(bridge, context);
  return context.module.exports.buildQrArtwork;
}

let core;
test.before(async () => {
  const context = vm.createContext({ WebAssembly, Response, TextEncoder, TextDecoder });
  vm.runInContext(readFileSync(join(root, 'public/modules/rust-core.js'), 'utf8'), context);
  core = await context.createGlyphRust(readFileSync(join(root, 'public/native/glyph_core.wasm')));
});

test('QR artwork through the renderer bridge matches each CLARiSOFT reference raster', () => {
  const methods = [];
  const artwork = loadArtwork({ call(method, args) {
    methods.push(method);
    return core.call(method, args);
  } });
  for (const [value, version, errorLevel, size, hash] of vectors) {
    const actual = artwork(value, { qr: { version, errorLevel } });
    assert.equal(actual.size, size);
    assert.equal(actual.quiet, 4);
    assert.equal(createHash('sha256').update(bitmap(actual)).digest('hex'), hash);
  }
  assert.deepEqual(methods, vectors.map(() => 'qr.artwork'));
});

test('QR byte encoding, version groups, mirroring and capacity match the reference implementation', () => {
  const legacy = loadArtwork();
  const wasm = loadArtwork(core);
  for (const [value, version, errorLevel] of [
    [coffee, 0, 1],
    ['A12345678901234567Ж😀\uD800Z\uDC00', 0, 2],
    ...[9, 10, 26, 27].map(version => ['12ÅB12345678901234567a'.repeat(3), version, 0]),
    ['9'.repeat(7089), 40, 0],
    ['9'.repeat(7090), 40, 0],
    ['12'.repeat(42), 1, 3],
    ['a\0b', 1, 1],
    ['', 0, 1],
  ]) {
    const barcode = { qr: { version, errorLevel, mirror: 1 }, quietMargin: 0 };
    const expected = legacy(value, barcode);
    assert.deepEqual(JSON.parse(JSON.stringify(wasm(value, barcode))), JSON.parse(JSON.stringify(expected)));
    if (!/[\uD800-\uDFFF]/u.test(value)) {
      assert.equal(core.call('qr.fits', { value, version, errorLevel }), expected !== null);
    }
  }
});

test('Rust inspection reports QR overflow on the subimage using the oversized linked value', () => {
  function image(reference, value) {
    return `<SubImage ImageReference="${reference}">
      <SubHeader><ImageWidth>4000</ImageWidth><ImageHeight>4000</ImageHeight></SubHeader>
      <Field Name="Source"><FldType>FixedText</FldType><Displayed>0</Displayed>
        <Data><Object><DataType>0</DataType><Default>${value}</Default></Object></Data></Field>
      <Field Name="QR"><FldType>Barcode</FldType><W>725</W><H>725</H><CalcData>stale</CalcData>
        <Data><Object><DataType>5</DataType><SrcField SrcFieldName="Source"/></Object></Data>
        <Barcode><QR><QRVersion>1</QRVersion><QRErrorLevel>H</QRErrorLevel></QR></Barcode></Field>
    </SubImage>`;
  }
  const xml = `<ImageDesign><Header/>${image(1, '12')}${image(2, 'x'.repeat(100))}</ImageDesign>`;
  const issues = options => JSON.parse(JSON.stringify(core.call('inspection.inspect', {
    xml, calculate: true, ...options,
  }).issues.filter(issue => issue.code === 'qrCapacity')));
  const expected = [{ severity: 'error', code: 'qrCapacity', field: 'QR', subImage: 1 }];
  assert.deepEqual(issues({ encode: true }), expected);
  assert.deepEqual(issues({ encode: false, encodeQr: true }), expected);
  assert.deepEqual(issues({ encode: true, encodeQr: false }), []);
});
