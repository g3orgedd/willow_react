const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../public/modules/30-rendering.js'), 'utf8');

function runtime() {
  let children = [], nextId = 0;
  const requests = [], pending = new Map(), ready = new Set(), built = [];
  const context = {
    state: { xmlDoc: {}, fields: [] }, glyphFonts: { render() {} }, nativeTextPreviewPending: pending,
    objLayer: {
      getChildren: () => children,
      destroyChildren() { children.slice().forEach(node => node.destroy()); },
      add(node) { children.push(node); }, draw() {}, batchDraw() {},
    },
    console, requestAnimationFrame() {},
    requestNativeTextPreview(field, value) {
      if (ready.has(value)) return {};
      if (!pending.has(value)) { pending.set(value, {}); requests.push(value); }
      return null;
    },
    getNativeTextCacheKey: (_field, value) => value,
    makePreviewText: field => field.preview,
    updatePrintableValidation() {},
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/modules/08-image-preview.js'), 'utf8'), context);
  vm.runInContext(source, context);
  context.makePreviewText = field => field.preview;
  context.updatePrintableValidation = () => {};
  context.trackNativeDynamicTextGeometry = () => {};
  context.shouldRenderFieldOnCanvas = () => true;
  context.isSelectionOnlyHiddenField = () => false;
  context.makeFieldGroup = (field, options) => {
    const node = { id: ++nextId, getLayer: () => context.objLayer, position(value) { this.origin = value; },
      destroy() { children = children.filter(item => item !== node); } };
    built.push({ field, options, node });
    return node;
  };
  function finish(value) { pending.delete(value); ready.add(value); }
  function add(name, type = 'FixedText') {
    const field = { name, preview: name, fldType: type, printed: true, geom: { x: 1000, y: 1000, w: 1200, h: 400 } };
    if (type === 'Barcode') field.barcode = { dataMatrix: {} };
    context.state.fields.push(field); return field;
  }
  return { context, requests, pending, ready, built, finish, add, nodes: () => children.slice() };
}

test('cold native fields wait together, without an intermediate browser-text frame', () => {
  const h = runtime(); h.add('A'); h.add('B');
  h.context.renderObjects();
  assert.deepEqual(h.requests, ['A', 'B'], 'request every field in parallel');
  assert.equal(h.built.length, 0);
  h.finish('A'); h.context.renderObjects();
  assert.equal(h.built.length, 0, 'do not paint a partial native/browser mix');
  h.finish('B'); h.context.renderObjects();
  assert.equal(h.nodes().length, 2);
  assert.ok(h.built.every(item => item.options.now instanceof vm.runInContext('Date', h.context)));
});

test('adding a field or remeasuring an evicted entry retains existing screen nodes and coordinates', () => {
  const h = runtime(), old = h.add('Old'); h.finish('Old'); h.context.renderObjects();
  const node = old._konva, geom = { ...old.geom };
  h.ready.clear(); h.add('New'); h.context.renderObjects();
  assert.deepEqual(h.requests, ['Old', 'New']);
  assert.deepEqual(h.nodes(), [node]);
  assert.equal(old._konva, node);
  assert.deepEqual(old.geom, geom);
  h.finish('Old'); h.finish('New'); h.context.renderObjects();
  assert.equal(h.nodes().length, 2);
  assert.deepEqual(old.geom, geom);
});

test('pending fonts never leave fields from another document or deleted objects visible', () => {
  const h = runtime(), old = h.add('Old'); h.finish('Old'); h.context.renderObjects();
  h.add('New'); h.context.state.fields = h.context.state.fields.filter(field => field !== old);
  h.context.renderObjects();
  assert.equal(h.nodes().length, 0, 'deleted fields disappear while a new field is waiting');
  h.finish('New'); h.context.renderObjects(); assert.equal(h.nodes().length, 1);
  h.context.state.xmlDoc = {}; h.ready.clear(); h.context.renderObjects();
  assert.equal(h.nodes().length, 0, 'switching documents clears the previous scene');
});

test('an in-flight dynamic update retains its existing node instead of painting fallback text', () => {
  const h = runtime(), clock = h.add('12:34:56', 'TimeText'); h.finish(clock.preview); h.context.renderObjects();
  const node = clock._konva;
  clock.preview = '12:34:57';
  assert.equal(h.context.rebuildFieldPreviewNode(clock), false);
  assert.equal(clock._konva, node);
  assert.deepEqual(h.nodes(), [node]);
  h.finish(clock.preview); h.context.renderObjects();
  assert.notEqual(clock._konva, node);
});

test('zoom reprojects the visible clock during pending native text without validating the model', () => {
  const h = runtime(), clock = h.add('12:34:56', 'TimeText');
  let validations = 0;
  h.context.updatePrintableValidation = () => validations++;
  h.finish(clock.preview);
  h.context.renderObjects();
  const group = clock._konva;
  const modelGeometry = { ...clock.geom };
  const oldEntry = { value: clock.preview };
  const rebuilt = [];
  let size = { width: 144, height: 48 };
  function preview(entry) {
    return { _ciffNativeTextEntry: entry, destroy() {} };
  }
  let currentPreview = preview(oldEntry);
  const content = {
    findOne: selector => selector === '.PreviewValue' ? currentPreview : undefined,
    add: node => { currentPreview = node; },
  };
  const rect = {
    width: () => size.width,
    height: () => size.height,
    size: value => { size = value; },
  };
  group.position({ x: 120, y: 120 });
  group.x = () => group.origin.x;
  group.y = () => group.origin.y;
  group.findOne = selector => selector === '.PreviewContent' ? content : rect;
  h.context.applyFieldOrientation = () => {};
  h.context.clearPreviewSelectionBounds = () => {};
  h.context.clearHiddenTextBacking = () => {};
  h.context.clearPrintableAreaError = () => {};
  h.context.addTextPreviewSelectionBounds = () => {};
  h.context.createNativeTextPreviewNode = (_field, entry, width, height) => {
    rebuilt.push({ entry, width, height });
    return preview(entry);
  };

  clock.preview = '12:34:57';
  assert.equal(h.context.rebuildFieldPreviewNode(clock), false);
  assert.deepEqual(h.requests, [clock.preview]);
  h.context.renderObjects(undefined, { zoomRatio: 1.5 });
  assert.deepEqual(h.nodes(), [group]);
  assert.equal(clock._konva, group);
  assert.deepEqual({ ...group.origin }, { x: 180, y: 180 });
  assert.deepEqual({ ...size }, { width: 216, height: 72 });
  assert.deepEqual(rebuilt, [{ entry: oldEntry, width: 216, height: 72 }]);
  assert.equal(h.pending.has(clock.preview), true);
  assert.deepEqual(h.requests, [clock.preview]);
  assert.equal(validations, 1);
  assert.deepEqual(clock.geom, modelGeometry);

  h.finish(clock.preview);
  h.context.renderObjects();
  assert.notEqual(clock._konva, group);
  assert.deepEqual(h.nodes(), [clock._konva]);
  assert.equal(validations, 2);
  assert.deepEqual(clock.geom, modelGeometry);
});

test('a slow native clock response completes its paint rather than chasing a newer second', () => {
  const h = runtime(), clock = h.add('Clock', 'TimeText');
  let second = 1;
  h.context.Date = class extends Date { constructor(...args) { super(...(args.length ? args : [second * 1000])); } };
  h.context.makePreviewText = (_field, now) => String(now.getTime() / 1000);
  h.context.renderObjects(); assert.deepEqual(h.requests, ['1']);
  second = 3; h.finish('1'); h.context.renderObjects();
  assert.equal(h.nodes().length, 1, 'the prepared frame is displayed even after the clock advanced');
  assert.deepEqual(h.requests, ['1']);
  h.context.renderObjects(); assert.deepEqual(h.requests, ['1', '3']);
  assert.equal(h.nodes()[0], clock._konva);
});

test('static browser text and genuine native failures still render without waiting', () => {
  const h = runtime(); h.add('Offline'); h.context.glyphFonts = undefined;
  h.context.renderObjects(); assert.equal(h.nodes().length, 1); assert.equal(h.requests.length, 0);
  h.context.glyphFonts = { render() {} };
  h.context.requestNativeTextPreview = () => null;
  h.context.renderObjects(); assert.equal(h.nodes().length, 1, 'cooldown/failed request has no pending promise');
});

test('a local bridge being discovered is awaited once and then schedules the prepared frame', async () => {
  const h = runtime(); h.add('A'); h.context.glyphFonts = undefined;
  let resolve, refreshed = 0;
  h.context.textFontCatalog = { ready: false, promise: new Promise(done => { resolve = done; }) };
  h.context.scheduleNativeTextPreviewRefresh = () => refreshed++;
  h.context.renderObjects(); h.context.renderObjects();
  assert.equal(h.nodes().length, 0);
  h.context.textFontCatalog.ready = true; resolve(); await Promise.resolve();
  assert.equal(refreshed, 1);
  h.context.renderObjects(); assert.equal(h.nodes().length, 1, 'unsupported native bridge uses the ordinary web renderer');
});

test('DataMatrix-only scenes do not wait for native fonts or browser font discovery', () => {
  const h = runtime(); h.add('DM', 'Barcode');
  h.context.textFontCatalog = { ready: false, promise: new Promise(() => {}) };
  h.context.renderObjects(); assert.equal(h.nodes().length, 1); assert.equal(h.requests.length, 0);
});

test('native refresh waits for an active transform to release its current nodes', () => {
  const h = runtime(), field = h.add('A'); h.finish('A'); h.context.renderObjects();
  const node = field._konva;
  let active = true;
  h.context.isCanvasTransformInProgress = () => active;
  h.add('B');
  h.context.renderObjects();
  assert.deepEqual(h.nodes(), [node]);
  assert.equal(h.requests.length, 0, 'the active scene is not rebuilt or remeasured');
  assert.equal(h.context.rebuildFieldPreviewNode(field), false);
  active = false; h.context.renderObjects();
  assert.deepEqual(h.requests, ['B']);
  h.finish('B'); h.context.renderObjects();
  assert.equal(h.nodes().length, 2);
  assert.notEqual(field._konva, node);
});

test('a position commit preserves scene order, moves the existing groups and updates only moved text cells', () => {
  const h = runtime();
  const barcode = h.add('DM', 'Barcode'), text = h.add('Text'), other = h.add('Other');
  h.finish('Text'); h.finish('Other'); h.context.renderObjects();
  const original = h.nodes(), rebuilt = [];
  h.context.mmToPx = mm => mm * 12;
  h.context.internalToMm = units => units / 100;
  h.context.rebuildFieldPreviewNode = field => rebuilt.push(field);
  h.context.syncPrintableAreaErrorsOnCanvas = () => {};
  text.geom.x = 1500; barcode.geom.y = 750;
  h.context.renderObjects([text, barcode]);
  assert.deepEqual(h.nodes(), original);
  assert.deepEqual(rebuilt, [text]);
  assert.equal(text._konva.origin.x, 180);
  assert.equal(barcode._konva.origin.y, 90);
  assert.equal(other._konva.origin, undefined);
});

test('a native paint settling during a drag is replayed after the pointer releases the node', () => {
  const h = runtime(), clock = h.add('12:34:56', 'TimeText');
  h.finish(clock.preview); h.context.renderObjects();
  const dragged = clock._konva;
  h.context.Konva = { isDragging: () => true };
  assert.equal(h.context.deferNativeCanvasPaintDuringDrag(), true);
  clock.preview = '12:34:57'; h.finish(clock.preview);
  h.context.refreshCanvasPreviews();
  assert.equal(clock._konva, dragged);
  h.context.Konva.isDragging = () => false;
  h.context.renderObjects([clock]);
  assert.notEqual(clock._konva, dragged);
  assert.equal(h.built.at(-1).field.preview, clock.preview);
});

test('failed font discovery releases the scene to ordinary browser rendering', async () => {
  const h = runtime(); h.add('A'); h.context.glyphFonts = undefined;
  let reject, refreshed = 0;
  h.context.textFontCatalog = { ready: false, promise: new Promise((_resolve, fail) => { reject = fail; }) };
  h.context.scheduleNativeTextPreviewRefresh = () => refreshed++;
  h.context.renderObjects(); assert.equal(h.nodes().length, 0);
  reject(new Error('Font catalog unavailable')); await Promise.resolve();
  assert.equal(refreshed, 1);
  h.context.renderObjects(); assert.equal(h.nodes().length, 1);
});
