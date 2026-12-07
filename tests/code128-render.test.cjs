const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const runtime = vm.createContext({ setTimeout, clearTimeout, console, mmToPx: mm => mm * 12,
  getNativeTextRenderResolution: () => ({ xRes: .12, yRes: .12 }) });
for (const file of ['public/libs/konva.min.js', 'public/modules/30-rendering.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), runtime);
}

test('NOV_BA2 Code 128 matches each run of the CLARiSOFT printer raster and includes the mandatory checksum', () => {
  const native = JSON.parse(fs.readFileSync(path.join(root, 'research/code128-20261118/reference/native.json'), 'utf8').replace(/^\uFEFF/, ''));
  const unrotated = native.fields.find(field => field.rotation === 0);
  const encoded = runtime.encodeCode128(unrotated.data);
  assert.deepEqual(Array.from(encoded.codewords), [105, 5, 0, 1, 59, 38, 8, 29, 26, 11, 3, 64, 100, 20, 39, 18, 44, 53, 58, 99, 71, 0, 66, 106]);
  assert.equal(encoded.modules, 266);
  assert.deepEqual([30, ...Array.from(encoded.runs, width => Number(width) * 3), 30], unrotated.middleRowWhiteBlackRuns);
  assert.equal(runtime.measureCode128Width(unrotated.data, 250, null), 7150);
  assert.equal(runtime.measureCode128Width(unrotated.data, 250), 7150);
  assert.equal(runtime.measureCode128Width(unrotated.data, 250, 0), 6650);
  const barcode = { bcH: 1742, quietMargin: null, code128: { mag: 250, hr: { pitch: 20 } } };
  const node = runtime.makeCode128PreviewNode({ barcode, orientation: 270 }, 858, 209, new Date(), unrotated.data);
  assert.equal(node.getChildren().length, 1, 'The separately placed fs_lot text supplies the visible caption');
  const bars = node.getChildren()[0];
  assert.equal(bars.getClassName(), 'Path');
  assert.equal(bars.scaleX(), 3);
  assert.equal(bars.data().startsWith('M10 0h2v1h-2z'), true);
  assert.equal(Math.round(bars.scaleY()), unrotated.pixelHeight);
});

test('CLARiSOFT automatic subsets handle numeric islands, odd lengths, controls and literal tildes', () => {
  const cases = [
    ['12', [105, 12]], ['123', [104, 17, 18, 19]],
    ['AB1234CD', [104, 33, 34, 99, 12, 34, 100, 35, 36]],
    ['12345a', [105, 12, 34, 100, 21, 65]],
    ['ab12345cd', [104, 65, 66, 17, 99, 23, 45, 100, 67, 68]],
    ['AA\tBB', [103, 33, 33, 73, 34, 34]],
    ['a\tb', [104, 65, 98, 73, 66]],
    ['a\t\nb', [104, 65, 101, 73, 74, 98, 66]],
    ['~1123456', [104, 94, 17, 99, 12, 34, 56]],
  ];
  for (const [input, words] of cases) assert.deepEqual(Array.from(runtime.encodeCode128(input).codewords).slice(0, -2), words, input);
  assert.equal(runtime.encodeCode128(''), null);
  assert.equal(runtime.encodeCode128('кириллица'), null);
  assert.equal(runtime.measureCode128Width('12', 100), 550);
  assert.equal(runtime.measureCode128Width('12', 150), 1100);
  assert.equal(runtime.measureCode128Width('12', 250), 1650);
});

test('visible human-readable text follows HRDisplayed and HRPos and uses space in addition to BcH', () => {
  const barcode = { bcH: 1742, code128: { mag: 250, hr: { displayed: 1, position: 'Above' } } };
  const above = runtime.buildCode128Artwork('1234', barcode, 19.25, 19);
  assert.equal(above.caption, '1234');
  assert.equal(above.barHeight, 17.42);
  assert.equal(above.barY, above.captionHeight);
  assert.equal(above.captionY, 0);
  barcode.code128.hr.position = null;
  const below = runtime.buildCode128Artwork('1234', barcode, 19.25, 19);
  assert.equal(below.barY, 0);
  assert.equal(below.captionY, 17.42);
  barcode.code128.manualEncoding = 1;
  assert.equal(runtime.buildCode128Artwork('1234', barcode, 19.25, 19), null);
});

test('Code 128 dimensions and decoration coordinates match the DataFlex 6530 raster', () => {
  const value = '05000159380829261103644G2LUZ7100';
  const barcode = { bcH: 1742, quietMargin: 0, code128: { mag: 250 } };
  const field = { barcode, orientation: 0, geom: { w: 6650, h: 1742 } };
  const decorations = { ...barcode, code128: { ...barcode.code128, bearerBox: 1, hGauge: 1 } };
  assert.deepEqual({ ...runtime.measureCode128Field(field, value, decorations) }, { w: 7483, h: 1742 });
  const decorated = runtime.makeCode128PreviewNode({ ...field, barcode: decorations }, 898, 209, new Date(), value);
  assert.equal(decorated.getChildren()[0].x(), 0);
  const art = runtime.buildCode128Artwork(value, decorations, 74.83, 17.42);
  const shapes = art.decorations.map(rect => [rect.x, rect.y, rect.width, rect.height]);
  assert.deepEqual(Array.from(shapes), [
    [0, 0, 898, 8], [0, 201, 898, 8], [0, 0, 8, 209], [890, 0, 8, 209],
    [11, 62, 3, 84], [17, 62, 3, 84], [14, 103, 3, 3],
    [880, 62, 3, 84], [884, 62, 3, 84], [881, 103, 3, 3],
  ]);
  assert.equal(decorated.getChildren().length, 1 + shapes.length);
  const quietDisabled = { ...barcode, code128: { ...barcode.code128, bearerBars: 1 } };
  assert.equal(runtime.measureCode128Field(field, value, quietDisabled).w, 6650,
    'An imported bearer-bars setting still respects an explicit QuietMargin=0');
  assert.equal(runtime.buildCode128Artwork(value, { ...decorations, bcH: 300 }, 74.83, 3).decorations.length, 4,
    'The gauge signs disappear when the bars are too short');
});

test('Code 128 height edits reserve the saved caption space above the explicit bar height', () => {
  const barcode = { bcH: 1584, code128: { mag: 250, hr: { displayed: 1 } } };
  const field = { barcode, orientation: 270, geom: { w: 7150, h: 1742 } };
  const value = '05000159380829261103644G2LUZ7100';
  const size = runtime.measureCode128Field(field, value, { ...barcode, bcH: 2000 });
  assert.deepEqual({ ...size }, { w: 7150, h: 2158 });
  const art = runtime.buildCode128Artwork(value, barcode, 71.5, 17.42);
  assert.ok(art.captionInset > 0);
  assert.equal(art.caption, value);
  assert.equal(art.barHeight, 15.84);
  assert.equal(art.captionY + art.captionHeight, 17.42);
});

test('caption toggle keeps the same printer dot count on a Code 128 rounding boundary', () => {
  const field = { orientation: 270, geom: { h: 1704 }, barcode: { code128: { mag: 250 } } };
  const bars = runtime.getCode128BarHeightWithCaption(field);
  assert.equal(bars, 1545);
  assert.equal(Math.round(bars * .12) + 19, Math.round(field.geom.h * .12));
  field.geom.h = 158;
  assert.equal(runtime.getCode128BarHeightWithCaption(field), null);
});

test('test data draws the linked Code 128 sample on a separate layer and leaves the CIFF model intact', () => {
  const source = { name: 'fs_lot', fldType: 'FixedText', calcData: '12345', data: { dataType: 0, defaultValue: '12345' } };
  const code = { name: 'fs_batch_code', fldType: 'Barcode', calcData: '12345', orientation: 270,
    data: { dataType: 5, srcField: 'fs_lot' }, barcode: { code128: { mag: 250 }, bcH: 500 } };
  const state = { xmlDoc: {}, fields: [source, code], fieldByName: new Map([[source.name, source], [code.name, code]]) };
  const ctx = vm.createContext({ state, addEventListener() {}, isUserEnteredTextField: field => field === source,
    mmToPx: mm => mm * 12, getNativeTextRenderResolution: () => ({ xRes: .12, yRes: .12 }),
    getDynamicFieldValue: () => null, objLayer: { batchDraw() {} }, console, setTimeout, clearTimeout });
  for (const file of ['public/libs/konva.min.js', 'public/modules/clst/calculated-data.js', 'public/modules/30-rendering.js', 'public/modules/31-test-data.js']) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), ctx);
  }
  const before = JSON.stringify(code);
  const content = new ctx.Konva.Group();
  const original = ctx.makeCode128PreviewNode(code, 297, 60);
  content.add(original);
  ctx.setTemplateTestData({ document: state.xmlDoc, values: [['fs_lot', 'XYZ12345']] });
  ctx.paintTestDataFieldPreview(code, content, original, 297, 60);
  const sample = content.findOne('.TestDataPreview');
  assert.equal(original.opacity(), 0);
  assert.equal(sample.getChildren()[0].data(), ctx.buildCode128Artwork('XYZ12345', code.barcode, 24.75, 5).path);
  assert.notEqual(sample.getChildren()[0].data(), original.getChildren()[0].data());
  assert.equal(JSON.stringify(code), before);
});
