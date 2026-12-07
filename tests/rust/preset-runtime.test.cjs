const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const core = fs.readFileSync(path.join(root, 'public/modules/00-core.js'), 'utf8');
const preset = fs.readFileSync(path.join(root, 'public/modules/45-template-preset.js'), 'utf8');
function context(rendered) {
  const result = vm.createContext({ mmToInternal: value => Math.round(value * 100),
    getFieldRenderedBoundsInternal: rendered ? field => ({ x: field.geom.x - field.text.pitch / 3, y: field.geom.y - 10,
      w: field.geom.w + 17, h: field.geom.h + field.text.pitch }) : undefined,
  });
  vm.runInContext(core.slice(0, core.indexOf('const DM_HELPER_NAMES')), result);
  vm.runInContext(preset.slice(0, preset.indexOf('function commitGeneratedTemplatePreset')), result);
  return result;
}
const plain = value => JSON.parse(JSON.stringify(value));
test('Rust template placement preserves packing, overflow and adaptive pitch choices', async () => {
  const host = vm.createContext({ Response, TextEncoder, TextDecoder, WebAssembly });
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-core.js'), 'utf8'), host);
  const glyphRust = await host.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
  for (const rendered of [false, true]) {
    const before = context(rendered), after = context(rendered);
    after.glyphRust = glyphRust;
    vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-preset-adapter.js'), 'utf8'), after);
    for (const widthMm of [12, 16, 32, 53.33, 106.67]) for (const heightMm of [15, 30, 75]) for (const count of [0, 1, 4, 7]) {
      const config = { widthMm, heightMm };
      const fields = [
        { name: 'DM', printed: true, geom: { x: 0, y: 0, w: 1100, h: 1100 }, barcode: { dataMatrix: {} } },
        ...Array.from({ length: count }, (_, i) => ({ name: 'Text' + i, printed: true, text: { pitch: [3, 8, 10, 13][i % 4] }, geom: { x: 0, y: 0, w: 800 + i * 30, h: 392 } })),
        { name: 'Helper', printed: false, geom: { x: 0, y: 0, w: 400, h: 392 } },
      ];
      assert.deepEqual(plain(after.calculatePresetLayout(config, fields)), plain(before.calculatePresetLayout(config, fields)));
      const basePitches = Object.fromEntries(fields.filter(f => f.printed && !f.barcode).map(f => [f.name, f.text.pitch]));
      for (const scale of [1, 12 / 13, 0.75, 0.5, 1 / 13]) {
        const options = { adaptive: true, scale, basePitches };
        assert.deepEqual(plain(after.calculatePresetLayout(config, fields, options)), plain(before.calculatePresetLayout(config, fields, options)), JSON.stringify({ config, count, scale, rendered }));
      }
      assert.deepEqual(plain(after.fitFieldsIntoTemplate(config, fields)), plain(before.fitFieldsIntoTemplate(config, fields)));
    }
  }
});

test('existing field geometry contracts run with Rust hidden-field stacking', async t => {
  const host = vm.createContext({ Response, TextEncoder, TextDecoder, WebAssembly });
  vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-core.js'), 'utf8'), host);
  const glyphRust = await host.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
  const adapter = fs.readFileSync(path.join(root, 'public/modules/rust-preset-adapter.js'), 'utf8');
  const originalVm = Object.create(vm);
  originalVm.runInContext = (source, context, options) => {
    const result = vm.runInContext(source, context, options);
    if (source.includes('function stackHiddenFieldsOutsideTemplate')) {
      context.glyphRust = glyphRust; vm.runInContext(adapter, context);
    }
    return result;
  };
  const filename = path.join(root, 'tests/field-geometry.test.cjs');
  const originalRequire = require('node:module').createRequire(filename), pending = [];
  const load = name => name === 'node:vm' ? originalVm : name === 'node:test' ? (name, fn) => pending.push([name, fn]) : originalRequire(name);
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', '__dirname', '__filename'], { filename })(load, path.dirname(filename), filename);
  for (const [name, fn] of pending) await t.test(name, fn);
});
