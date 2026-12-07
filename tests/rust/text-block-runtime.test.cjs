const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createProductionCiffRuntime } = require('../helpers/ciff-production-harness.cjs');

const root = path.resolve(__dirname, '../..');
const source = fs.readFileSync(path.join(root, 'native/glyph-core/tests/fixtures/text-block.ciff'), 'utf8');
const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(source, 'utf16le')]);
const plain = value => JSON.parse(JSON.stringify(value));
async function rust() {
  const context = vm.createContext({ WebAssembly, Response, TextEncoder, TextDecoder });
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-core.js'), 'utf8'), context);
  return context.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
}
function upgraded(core) {
  const runtime = createProductionCiffRuntime(bytes);
  runtime.context.glyphRust = core;
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-ciff-adapter.js'), 'utf8'), runtime.context);
  runtime.context.parseFields(runtime.state.xmlDoc);
  return runtime;
}

test('supplied multiline block parses identically and full save retains the source field', async () => {
  const core = await rust();
  const legacy = createProductionCiffRuntime(bytes);
  const migrated = upgraded(core);
  assert.deepEqual(plain(migrated.state.fields), plain(legacy.state.fields));
  assert.equal(migrated.state.fields[0].block.width, 2000);
  assert.equal(migrated.state.fields[0].data.defaultValue, 'Block Field\n1\n2\n3\n4\n5');
  const options = { clstOptions: { selectionMask: 0 } };
  const now = new Date('2026-11-14T09:00:00Z');
  const oldSave = legacy.save(now, options);
  const rustSave = migrated.save(now, options);
  assert.deepEqual(rustSave.bytes, oldSave.bytes);
  const withoutClSt = value => value.replace(/<ClStVersionInfo>[\s\S]*?<\/ClStVersionInfo>/, '<ClStVersionInfo/>');
  assert.equal(withoutClSt(rustSave.bytes.subarray(2).toString('utf16le')), withoutClSt(source),
    'No-op full save preserves every byte-equivalent UTF-16 code unit, including CRLF, except generated ClSt');
  const fieldXml = source.match(/<Field Name="Field00">[\s\S]*?<\/Field>/)[0];
  assert.ok(rustSave.prepared.outputText.includes(fieldXml));
});

test('edited and newly created blocks retain identical XML across legacy and WASM serializers', async () => {
  const core = await rust();
  const legacy = createProductionCiffRuntime(bytes);
  const migrated = upgraded(core);
  for (const runtime of [legacy, migrated]) {
    const field = runtime.state.fields[0];
    field.data.defaultValue = field.calcData = 'Новый блок\nСтрока 2';
    field.block.justification = 'Right';
    field.block.hyphenation = 1;
    field.block.minFontSize = 6;
    field.block.width = field.geom.w = 1800;
    field.text.pitch = 12;
  }
  const a = legacy.context.patchExistingFieldBlockNonInvasive(source.match(/<Field Name="Field00">[\s\S]*?<\/Field>/)[0], legacy.state.fields[0]);
  const b = migrated.context.patchExistingFieldBlockNonInvasive(source.match(/<Field Name="Field00">[\s\S]*?<\/Field>/)[0], migrated.state.fields[0]);
  assert.equal(b, a);
  assert.match(b, /<BlkJustify>Right<\/BlkJustify><Hyphenation>1<\/Hyphenation>/);
  const field = core.call('editorCreation.create', { fldType: 'ComplexText', options: {
    value: 'Line 1\nLine 2', width: 1800, height: 1200, block: { minFontSize: 5, justification: 'Centre' }
  }, existingNames: ['Field00'], nativeFonts: true }).field;
  const oldXml = legacy.context.buildFieldXmlOneLine(plain(field));
  const rustXml = migrated.context.buildFieldXmlOneLine(plain(field));
  assert.equal(rustXml, oldXml);
  const reopened = core.call('ciff.parser.field', { xml: rustXml });
  assert.equal(reopened.fldType, 'ComplexText');
  assert.equal(reopened.data.defaultValue, 'Line 1\nLine 2');
  assert.equal(reopened.block.width, 1800);
  assert.equal(reopened.block.minFontSize, 5);
});
