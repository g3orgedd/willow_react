const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root = path.resolve(__dirname, '../..');
const core = fs.readFileSync(path.join(root, 'public/modules/00-core.js'), 'utf8');
const editor = fs.readFileSync(path.join(root, 'public/modules/40-editor.js'), 'utf8');
const save = fs.readFileSync(path.join(root, 'public/modules/60-history-save.js'), 'utf8');
function declarations(source, names) {
  const ast = ts.createSourceFile('input.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  return ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text)).map(node => source.slice(node.pos, node.end)).join('\n');
}
function legacy() {
  const context = vm.createContext({ mmToInternal: value => Math.round(Number(value) * 100) });
  vm.runInContext(core.slice(0, core.indexOf('const DM_HELPER_NAMES')), context);
  vm.runInContext(declarations(save, ['guessDataType']), context);
  vm.runInContext(declarations(editor, ['createBaseField']), context);
  return context;
}
const plain = value => JSON.parse(JSON.stringify(value));
test('Rust field creation and pitch/geometry preserve the original model', async () => {
  const host = vm.createContext({ Response, TextEncoder, TextDecoder, WebAssembly });
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-core.js'), 'utf8'), host);
  const before = legacy(), after = legacy();
  after.glyphRust = await host.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-editor-adapter.js'), 'utf8'), after);
  for (const value of [undefined, null, '', 0, -3, 1, 2.5, 3, 8, 10, 13, 72, '08', '0x10', 'bad', [], [8], true, false, Infinity, NaN]) {
    assert.equal(after.normalizeTextPitchValue(value), before.normalizeTextPitchValue(value));
    assert.equal(after.getClarisoftTextFieldHeightInternal(value), before.getClarisoftTextFieldHeightInternal(value));
    for (const text of ['', '~101', 'ASCII', 'Тест', '😀😀']) for (const xMag of [0, 50, 100, 150, '125', null]) {
      assert.equal(after.getClarisoftTextFieldWidthInternal(text, value, xMag), before.getClarisoftTextFieldWidthInternal(text, value, xMag));
    }
  }
  for (const fonts of [false, true]) {
    before.glyphFonts = after.glyphFonts = fonts ? { render() {} } : undefined;
    for (const fldType of ['FixedText', 'DateText', 'TimeText', 'OffsetDateText', 'CounterText', 'Barcode']) {
      for (const config of [{}, { value: 'Тест😀~', pitch: 8 }, { userEntered: true, maxChars: 13, value: 'abc', xMag: 150 },
        { fixedLen: false, maxChars: 13, value: '', staticAttr: null, parseAttr: '1', referenceAttr: null },
        { geom: { x: 10, y: 20, w: 320, h: 450 }, ln: 1, printed: false, dateLocale: 'ru', srcData: { table: 'data' } }]) {
        const options = { ...config, fldType };
        assert.deepEqual(plain(after.createBaseField(options)), plain(before.createBaseField(options)), JSON.stringify(options));
      }
    }
  }
});
