const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { buildSync } = require('esbuild');
const { coffee, bitmap, vectors } = require('./helpers/qr-raster-vectors.cjs');

const source = buildSync({
  entryPoints: [join(__dirname, '../src/domain/qrArtwork.ts')],
  bundle: true, write: false, format: 'cjs', platform: 'node',
}).outputFiles[0].text;
const runtime = { module: { exports: {} }, TextEncoder };
vm.runInNewContext(source, runtime);
const { buildQrArtwork } = runtime.module.exports;

test('QR versions, native mask selection, Unicode and numeric capacity match independent native rasters', () => {
  for (const [value, version, errorLevel, size, hash] of vectors) {
    const artwork = buildQrArtwork(value, { qr: { version, errorLevel } });
    assert.equal(artwork.size, size);
    assert.equal(artwork.quiet, 4);
    assert.equal(createHash('sha256').update(bitmap(artwork)).digest('hex'), hash);
  }
});

test('Auto chooses the smallest version, quiet off removes the border and mirror reverses each row', () => {
  const original = buildQrArtwork(coffee, { qr: {} });
  const mirrored = buildQrArtwork(coffee, { qr: { version: 4, mirror: 1 }, quietMargin: 0 });
  assert.equal(original.total, 41);
  assert.equal(mirrored.total, 33);
  const left = bitmap(original), right = bitmap(mirrored);
  for (let y = 0; y < 33; y++) {
    for (let x = 0; x < 33; x++) assert.equal(left[(y + 4) * 41 + x + 4], right[y * 33 + 32 - x]);
  }
});

test('fixed-version overflow, invalid settings and empty data provide no misleading symbol', () => {
  for (const [data, version, errorLevel] of [[coffee, 1, 3], ['9'.repeat(7090), 0, 0],
    ['', 4, 1], ['a\0b', 1, 3], ['hello', 41, 1], ['hello', 1, 4]]) {
    assert.equal(buildQrArtwork(data, { qr: { version, errorLevel } }), null);
  }
});

test('drag bounds match the bundled Konva path for mirrored and quiet-zone QR without rescanning its modules', () => {
  const context = vm.createContext({ console, setTimeout, clearTimeout, buildQrArtwork });
  vm.runInContext(readFileSync(join(__dirname, '../public/libs/konva.min.js'), 'utf8'), context);
  vm.runInContext(readFileSync(join(__dirname, '../public/modules/30-rendering.js'), 'utf8'), context);
  const { Path } = context.Konva;
  for (const quietMargin of [0, 1]) for (const mirror of [0, 1]) {
    const field = { barcode: { qr: { version: 4, mirror }, quietMargin } };
    const preview = context.makeQrPreviewNode(field, 98, 102, new Date(), coffee);
    const expected = Path.prototype.getSelfRect.call(preview);
    assert.deepEqual(preview.getSelfRect(), expected);
    assert.notEqual(preview.getSelfRect, Path.prototype.getSelfRect);
  }
});
