const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('live geometry updates reuse the inspector controls without editing the model', () => {
  const field = { name: 'Text', geom: { x: 100, y: 200, w: 50, h: 60 } };
  let selection = [field];
  const panel = () => ({ classList: { add() {}, remove() {} }, appendChild(child) { this.child = child; } });
  const props = panel();
  const objLayer = {};
  const buildGeometryInputs = (_fields, binding) => {
    Object.assign(binding, { xInput: {}, yInput: {}, widthInput: {}, heightInput: {} });
    return { x: binding.xInput, y: binding.yInput, w: binding.widthInput, h: binding.heightInput };
  };
  const context = vm.createContext({
    elPropsPanel: props, elPropsEmpty: panel(), elDmPanel: panel(), elDmEmpty: panel(), elBtnDelete: {},
    code128SourceEditor: null, syncInspectorShell() {}, internalToMm: value => value / 100,
    objLayer, INTERNAL_PER_MM: 100, pxToMm: value => value / 12,
    normalizeOrientation: value => value ?? 0,
    buildObjectInspectorProps: buildGeometryInputs,
    buildMultiSelectionInspectorProps: buildGeometryInputs,
  });
  const editor = read('public/modules/40-editor.js');
  vm.runInContext(editor.slice(editor.indexOf('function getFieldVisualSizeInternal'), editor.indexOf('function rotatePointAroundPivotInternal')), context);
  vm.runInContext(read('public/modules/30-rendering.js'), context);
  context.renderStatusSelection = () => {};
  context.getSelectedFields = () => selection.slice();
  context.renderSelectionPanels();
  const controls = props.child;
  context.updateInspectorGeometryPreview(field, { x: 125, y: 240, w: 300, h: 490 });
  assert.equal(props.child, controls);
  assert.deepEqual(controls, { x: { value: '1.25' }, y: { value: '2.4' }, w: { value: '3' }, h: { value: '4.9' } });
  assert.deepEqual(field.geom, { x: 100, y: 200, w: 50, h: 60 });

  field.geom.x = 345;
  context.renderSelectionPanels({ positionOnly: true });
  assert.equal(props.child, controls);
  assert.deepEqual(controls, { x: { value: '3.45' }, y: { value: '2' }, w: { value: '3' }, h: { value: '4.9' } });

  field.geom.w++;
  context.renderSelectionPanels({ positionOnly: true });
  assert.notEqual(props.child, controls, 'native size changes refresh the inspector');
  const second = { name: 'Second', orientation: 90, geom: { x: 600, y: 800, w: 100, h: 200 } };
  let box = { x: 24, y: 36, width: 12, height: 24 };
  field._konva = {
    getLayer: () => objLayer,
    getClientRect({ relativeTo, skipStroke, skipShadow }) {
      assert.equal(relativeTo, objLayer);
      assert.equal(skipStroke && skipShadow, true);
      return box;
    }
  };
  selection = [field, second];
  context.renderSelectionPanels({ positionOnly: true });
  const groupControls = props.child;
  context.renderSelectionPanels({ positionOnly: true });
  assert.equal(props.child, groupControls);
  assert.deepEqual(groupControls, { x: { value: '2' }, y: { value: '3' }, w: { value: '6' }, h: { value: '6' } });
  box = { x: 36, y: 48, width: 24, height: 12 };
  context.updateMultiSelectionGeometryPreview(selection);
  assert.equal(props.child, groupControls);
  assert.deepEqual(groupControls, { x: { value: '3' }, y: { value: '4' }, w: { value: '5' }, h: { value: '5' } });
  assert.deepEqual(field.geom, { x: 345, y: 200, w: 51, h: 60 });
  assert.deepEqual(second.geom, { x: 600, y: 800, w: 100, h: 200 });
  selection = [{ ...field }];
  context.renderSelectionPanels({ positionOnly: true });
  assert.notEqual(props.child, groupControls, 'restore controls bound to the current field');

  props.innerHTML = 'mounted';
  selection = [];
  context.renderSelectionPanels();
  assert.equal(props.innerHTML, '');
});

test('DataMatrix uses a single shape and keeps each rounded module and its ink bounds', () => {
  const context = vm.createContext({ console, setTimeout, clearTimeout, mmToPx: mm => mm * 5 });
  vm.runInContext(read('public/libs/konva.min.js'), context);
  vm.runInContext(read('public/modules/30-rendering.js'), context);
  context.buildDataMatrixPreview = () => ({ ok: true, matrix: [[1, 0, 1], [1, 1, 1]] });
  context.getDataMatrixEffectiveModuleSize = () => 0.5;
  context.getDataMatrixGeometryModuleSizeMm = mm => mm;
  const symbol = context.makeDataMatrixPreviewNode({ barcode: { quietMargin: 1 } }, 11, 9);
  assert.equal(Object.keys(context.Konva.shapes).length, 1);
  const ink = [];
  symbol.sceneFunc()({ _context: { fillRect: (...rect) => ink.push(rect) } });
  assert.deepEqual(ink, [[2, 2, 2.5, 3], [7, 2, 2.5, 3], [2, 5, 2.5, 2.5], [4, 5, 3, 2.5], [7, 5, 2.5, 2.5]]);
  assert.deepEqual({ ...symbol.getClientRect() }, { x: 2, y: 2, width: 7.5, height: 5.5 });
  symbol.destroy();
  assert.equal(Object.keys(context.Konva.shapes).length, 0);
});

test('real bundled Konva reuses parsed native contours without changing paths or another node', () => {
  const context = { console, setTimeout, clearTimeout };
  vm.createContext(context);
  vm.runInContext(read('public/libs/konva.min.js'), context);
  vm.runInContext(read('public/modules/04-native-text-preview.js'), context);
  const Path = context.Konva.Path;
  const parse = Path.parsePathData;
  let parses = 0;
  Path.parsePathData = function(data) { parses++; return parse.call(this, data); };
  const outline = 'M0 0 L10 0 Q12 4 10 8 L0 8 Z';
  const entry = { outlinePath: outline };
  const before = JSON.stringify(parse.call(Path, outline));
  const first = context.makeCachedNativeTextPath(entry, { data: outline, fill: '#000' });
  const length = first.getLength();
  for (const scale of [0.25, 0.75, 1, 1.333, 4]) {
    const next = context.makeCachedNativeTextPath(entry, { data: outline, fill: '#000', scaleX: scale, scaleY: scale });
    assert.equal(next.getClassName(), 'Path');
    assert.equal(next.data(), outline);
    assert.equal(next.getLength(), length);
    assert.equal(JSON.stringify(next.dataArray), before);
    assert.equal(next.scaleX(), scale);
  }
  assert.equal(parses, 1, 'zooming/rebuilding a known contour must not parse it again');
  first.data('M0 0 L3 4');
  assert.equal(first.getLength(), 5);
  const unchanged = context.makeCachedNativeTextPath(entry, { data: outline });
  assert.equal(unchanged.getLength(), length, 'editing one node must not poison the shared native outline');
  assert.equal(JSON.stringify(unchanged.dataArray), before);
  assert.equal(parses, 2);
});

function tickerRuntime(fields) {
  const intervals = [], events = [], rebuilt = [];
  const context = {
    state: { fields, selectedName: null, fieldByName: new Map(fields.map(field => [field.name, field])) },
    document: { visibilityState: 'visible', addEventListener: (event, callback) => events.push({ event, callback }) },
    window: { setInterval(callback) { intervals.push(callback); return intervals.length; } },
    objLayer: { batchDraw() {} }, console,
  };
  vm.createContext(context);
  vm.runInContext(read('public/modules/08-image-preview.js'), context);
  vm.runInContext(read('public/modules/30-rendering.js'), context);
  context.makePreviewText = field => field.preview;
  context.getDynamicFieldValue = field => field.preview;
  context.getPixelsPerMm = () => 12;
  context.getNativeTextCacheKey = (field, value) => JSON.stringify([field.text, value]);
  context.shouldRenderFieldOnCanvas = () => true;
  context.resolveCiffDataMatrixSegmentValues = field => field.values;
  context.makeNativeTextPreviewNode = () => ({});
  context.makeDataMatrixPreviewNode = () => ({});
  context.makeCode128PreviewNode = () => ({});
  context.trackNativeDynamicTextGeometry = () => false;
  context.updatePrintableValidation = () => {};
  context.syncPrintableAreaErrorsOnCanvas = () => {};
  context.refreshSelectionBoundsForField = () => {};
  context.rebuildFieldPreviewNode = field => {
    rebuilt.push(field.name);
    context.makePreviewNode(field, 100, 40);
    return true;
  };
  fields.forEach(field => context.makePreviewNode(field, 100, 40));
  return { context, intervals, events, rebuilt };
}
const text = () => ({ name: 'Clock', fldType: 'TimeText', printed: true,
  preview: '12:34', data: { defaultValue: 'HH:mm' }, text: { pitch: 10 }, geom: { w: 1000, h: 400 }, _konva: {} });
const barcode = () => ({ name: 'DM', fldType: 'Barcode', printed: true,
  barcode: { quietMargin: 0, dataMatrix: { symbolSize: '22X22', moduleSize: 0.5 } },
  values: ['~101', '00000000000000'], geom: { w: 1100, h: 1100 }, _konva: {} });

test('unchanged clock/date and static DataMatrix ticks preserve their existing preview nodes', () => {
  const clock = text(), dm = barcode();
  const { context, rebuilt } = tickerRuntime([clock, dm]);
  for (let i = 0; i < 12; i++) context.refreshCanvasPreviews(new Date(2026, 9, 22, 12, 34, i));
  assert.deepEqual(rebuilt, []);
  clock.preview = '12:35';
  context.refreshCanvasPreviews();
  assert.deepEqual(rebuilt, ['Clock']);
  context.refreshCanvasPreviews();
  assert.deepEqual(rebuilt, ['Clock']);
});

test('barcode source changes and symbol/module edits invalidate an unchanged-field preview', () => {
  const dm = barcode();
  const { context, rebuilt } = tickerRuntime([dm]);
  dm.values[1] = '12345678901234';
  context.refreshCanvasPreviews();
  dm.barcode.dataMatrix.symbolSize = '24X24';
  context.refreshCanvasPreviews();
  dm.barcode.dataMatrix.moduleSize = 0.6;
  context.refreshCanvasPreviews();
  context.refreshCanvasPreviews();
  assert.deepEqual(rebuilt, ['DM', 'DM', 'DM']);
});

test('live preview ticker is installed once, pauses hidden pages and catches up on visibility', () => {
  const { context, intervals, events } = tickerRuntime([]);
  let refreshed = 0;
  context.refreshSelectedDynamicFieldPreview = () => refreshed++;
  context.startDynamicFieldValueTicker();
  context.startDynamicFieldValueTicker();
  assert.equal(intervals.length, 1);
  assert.equal(events.length, 1);
  context.document.visibilityState = 'hidden';
  intervals[0]();
  events[0].callback();
  assert.equal(refreshed, 0);
  context.document.visibilityState = 'visible';
  events[0].callback();
  assert.equal(refreshed, 1);
});

test('Code 128 recalculates bars when the referenced value changes and keeps idle frames', () => {
  const field = { ...barcode(), name: 'Code', preview: 'AB1234', barcode: { code128: { mag: 250 } } };
  const { context, rebuilt } = tickerRuntime([field]);
  context.refreshCanvasPreviews();
  field.preview = 'AB4123';
  context.refreshCanvasPreviews();
  context.refreshCanvasPreviews();
  field.barcode.code128.mag = 500;
  context.refreshCanvasPreviews();
  assert.deepEqual(rebuilt, ['Code', 'Code']);
});

test('unchanged clocks retry a failed native preview after cooldown, while pending and native nodes stay intact', () => {
  const clock = text();
  const fallback = { _ciffPreviewTextStyle: { native: false } };
  clock._konva.findOne = () => fallback;
  const { context, rebuilt } = tickerRuntime([clock]);
  context.glyphFonts = { render() {} };
  vm.runInContext('const nativeTextPreviewPending = new Map(); const nativeTextPreviewFailures = new Map();', context);
  context.retryKey = context.getNativeTextCacheKey(clock, clock.preview);
  vm.runInContext('nativeTextPreviewFailures.set(retryKey, Date.now() + 100000);', context);
  context.refreshCanvasPreviews();
  assert.deepEqual(rebuilt, [], 'respect the native worker cooldown');
  vm.runInContext('nativeTextPreviewFailures.set(retryKey, Date.now() - 1);', context);
  context.refreshCanvasPreviews();
  assert.deepEqual(rebuilt, ['Clock'], 'retry even though HH:mm did not change');
  vm.runInContext('nativeTextPreviewPending.set(retryKey, Promise.resolve());', context);
  context.refreshCanvasPreviews();
  assert.equal(rebuilt.length, 1, 'do not rebuild while a retry is already pending');
  vm.runInContext('nativeTextPreviewPending.clear();', context);
  fallback._ciffPreviewTextStyle.native = true;
  context.refreshCanvasPreviews();
  assert.equal(rebuilt.length, 1, 'keep a successfully rendered native node');
});
