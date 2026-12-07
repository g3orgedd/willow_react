const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

function loadPreview() {
  const updates = [], fontRequests = [], graphicRequests = [];
  const jsx = (type, props) => ({ type, props });
  const react = { useMemo: fn => fn(), useEffect: fn => fn(), useState: value => [value, next => updates.push(next)], useId: () => 'test', useRef: () => ({ current: null }) };
  const source = fs.readFileSync(path.join(__dirname, '../src/components/TemplateInspection.tsx'), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const context = { exports: {}, console, window: { glyphFonts: { render: async request => { fontRequests.push(request); return { dataUrl: 'font', width: 20, height: 10 }; } } },
    prepareGraphicPreview: async () => ({ image: {} }),
    makeGraphicPreviewNode: (field, width, height, options) => { graphicRequests.push({ field, options }); return { _glyphGraphicRaster: { width: 120, height: 60, toDataURL: () => 'data:image/png;base64,bitmap' }, destroy() {} }; },
    require: name => name === 'react' ? react : name === 'react/jsx-runtime' ? { jsx, jsxs: jsx, Fragment: 'fragment' }
      : name.includes('workspacePresentation') ? { previewTransform: () => '', previewFields: fields => fields.filter(field => field.printed), previewFontGeometry: () => ({ width: 1, height: 1, x: 0, y: 0 }) }
      : name.includes('templateInspection') ? { inspectionFontRequest: (_inspection, field) => ({ text: field.value }) } : {},
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(compiled + '\nexports.FieldPreview = FieldPreview; exports.usePreviewFonts = usePreviewFonts;', context);
  return { context, updates, fontRequests, graphicRequests };
}

const graphic = () => ({ name: 'Logo', type: 'StaticGraphic', value: '##ASCII##424D001122', printed: true, width: 10, height: 5, x: 0, y: 0, orientation: 0, subImage: 0, source: { querySelector: () => null } });

test('inspection graphic placeholder cannot render its embedded payload as text', () => {
  const h = loadPreview();
  const tree = h.context.exports.FieldPreview({ field: graphic(), language: 'en' });
  const serialized = JSON.stringify(tree);
  assert.ok(serialized.includes('Logo'));
  assert.ok(!serialized.includes('##ASCII##'));
  const bitmap = h.context.exports.FieldPreview({ field: graphic(), language: 'en', nativeImage: { url: 'data:image/png;base64,bitmap', width: 10, height: 5 } });
  assert.ok(JSON.stringify(bitmap).includes('data:image/png;base64,bitmap'));
  assert.ok(!JSON.stringify(bitmap).includes('##ASCII##'));
});

test('inspection uses graphic raster with inspected resolution and sends only text to font service', async () => {
  const h = loadPreview();
  const text = { ...graphic(), name: 'Text', type: 'FixedText', value: 'Hello' };
  h.context.exports.usePreviewFonts({ fields: [graphic(), text], xRes: .08, yRes: .12, model: 'Printer' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.fontRequests.length, 1);
  assert.equal(h.fontRequests[0].text, 'Hello');
  assert.equal(h.graphicRequests.length, 1);
  assert.equal(h.graphicRequests[0].options.resolution.xRes, .08);
  const result = h.updates.at(-1)['0/Logo'];
  assert.equal(result.url, 'data:image/png;base64,bitmap');
  assert.equal(result.width, 15);
  assert.equal(result.height, 5);
});
