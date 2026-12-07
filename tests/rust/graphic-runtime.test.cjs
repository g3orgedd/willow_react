const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createProductionCiffRuntime } = require('../helpers/ciff-production-harness.cjs');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'native/glyph-core/tests/fixtures/saturn-graphic.ciff'), 'utf8');
const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(source, 'utf16le')]);
const plain = value => JSON.parse(JSON.stringify(value));
async function rust() {
  const context = vm.createContext({ WebAssembly, Response, TextEncoder, TextDecoder });
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-core.js'), 'utf8'), context);
  return context.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
}

test('supplied StaticGraphic model and full CIFF save agree across legacy and WASM', async () => {
  const glyphRust = await rust();
  const old = createProductionCiffRuntime(bytes);
  const migrated = createProductionCiffRuntime(bytes);
  migrated.context.glyphRust = glyphRust;
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-ciff-adapter.js'), 'utf8'), migrated.context);
  migrated.context.parseFields(migrated.state.xmlDoc);
  const graphic = migrated.state.fields.at(-1);
  assert.deepEqual(plain(graphic), plain(old.state.fields.at(-1)));
  assert.equal(graphic.graphic.width, 2667);
  assert.equal(graphic.orientation, 270);
  assert.equal(graphic.text, null);
  const before = old.save(new Date('2026-11-13T18:00:00Z'), { clstOptions: { selectionMask: 0 } });
  const after = migrated.save(new Date('2026-11-13T18:00:00Z'), { clstOptions: { selectionMask: 0 } });
  assert.deepEqual(after.bytes, before.bytes);
  const originalGraphic = source.match(/<Field Name="Field01">[\s\S]*?<\/Field>/)[0];
  assert.ok(after.prepared.outputText.includes(originalGraphic), 'the supplied bitmap reference and all graphic metadata remain unchanged');
});

test('WASM creates an embedded image with native CIFF tags and restores legacy image tabs', async () => {
  const core = await rust();
  const options = { sourcePath: '##ASCII##424D', width: 1200, height: 600,
    graphic: { width: 2400, height: 1200, embedded: true, static: false } };
  const { field } = core.call('editorCreation.create', { fldType: 'StaticGraphic', options, existingNames: [] });
  const xml = core.call('ciff.fieldPatch.new', { block: '', field, calculatedData: field.calcData });
  assert.ok(xml.includes('<EmbeddedGfx/>'));
  assert.ok(xml.includes('<CLSID>{6AE09851-D80F-11D4-8DAE-0050DAFE8A9F}</CLSID>'));
  assert.ok(!xml.includes('<Text>'));
  const reloaded = core.call('ciff.parser.field', { xml });
  assert.equal(reloaded.graphic.embedded, true);
  const legacyField = { ...reloaded, text: { pitch: null, defaultPitch: 13 } };
  delete legacyField.graphic;
  const restored = core.call('snapshot.restore', { snapshot: JSON.stringify({ fields: [legacyField] }), line1: '', line2: xml, gridOptions: [1], gridMm: 1 });
  assert.deepEqual(plain(restored.state.fields[0].graphic), plain(reloaded.graphic));
  assert.equal(restored.state.fields[0].text, null);
});
