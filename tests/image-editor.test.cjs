const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function harness() {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) {
      const classes = new Set(id === 'imageModal' ? ['hidden'] : []);
      const events = new Map();
      elements.set(id, { id, value: '', checked: false, disabled: false, hidden: false, style: {}, dataset: {},
        classList: { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value) },
        addEventListener: (type, listener) => events.set(type, listener),
        dispatch: (type, event) => events.get(type)?.(event),
        click() { this.dispatch('click'); },
        setAttribute() {}, removeAttribute() {}, focus() {}, querySelector() { return null; } });
    }
    return elements.get(id);
  };
  const calls = { history: 0, render: 0, requests: [], rasters: [] };
  const context = { console, state: { xmlDoc: {}, fields: [], fieldByName: new Map(), subImage: {} },
    document: { getElementById: element, activeElement: { focus() {} }, body: element('body') },
    window: element('window'), isExternalFileDrag: event => event.dataTransfer.types.includes('Files'),
    t: key => key, clearPendingCanvasPlacement() {}, openNotificationModal() {},
    getCanvasInternalWidth: () => 3000, getCanvasInternalHeight: () => 4000, mmToInternal: value => Math.round(value * 100),
    pushHistory: () => calls.history++, renderAll: () => calls.render++, constrainCurrentFieldPositionsInternal() {},
    beginCanvasPlacement: request => calls.requests.push(request),
    prepareGraphicUpload: () => Promise.resolve({ sourcePath: '##ASCII##424D', dataUrl: 'data:image/png;base64,test', widthPixels: 120, heightPixels: 60, width: 1000, height: 500 }),
    prepareGraphicPreview: () => Promise.resolve({ image: {} }),
    makeGraphicPreviewNode: field => { calls.rasters.push(field); return { _glyphGraphicRaster: { toDataURL: () => field.calcData }, destroy() {} }; },
    getNextClarisoftFieldName: () => 'Field 1',
    createBaseField: config => ({ name: config.name, fldType: config.fldType, geom: config.geom, data: { defaultValue: config.value }, text: {}, _nativeTextGeometryDirty: true }),
  };
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/modules/42-image-editor.js'), 'utf8'), context);
  return { context, element, calls, run: code => vm.runInContext(code, context) };
}

test('the image area opens the picker and uses the same upload path for dropped files', async () => {
  const h = harness();
  const area = h.element('imageDropZone');
  const input = h.element('imageFile');
  const uploaded = [];
  const prepare = h.context.prepareGraphicUpload;
  h.context.prepareGraphicUpload = file => { uploaded.push(file); return prepare(); };
  let clicks = 0;
  input.addEventListener('click', () => clicks++);
  h.context.initImageEditor();
  h.context.openImageModal();
  area.click();
  assert.equal(clicks, 1);
  const picked = { name: 'chosen.png', size: 20 };
  input.files = [picked];
  input.value = 'C:\\fakepath\\chosen.png';
  input.dispatch('change');
  assert.equal(input.value, '');
  const dropped = { name: 'dropped.bmp', size: 30 };
  const event = {
    dataTransfer: { types: ['Files'], files: [dropped] },
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
  };
  area.dispatch('dragover', event);
  assert.equal(event.dataTransfer.dropEffect, 'copy');
  assert.equal(area.classList.contains('is-file-dragging'), true);
  area.dispatch('dragleave');
  assert.equal(area.classList.contains('is-file-dragging'), false);
  area.dispatch('dragenter', event);
  area.dispatch('drop', event);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(uploaded, [picked, dropped]);
  assert.equal(event.prevented && event.stopped, true);
  assert.equal(area.classList.contains('is-file-dragging'), false);
  assert.equal(h.element('imageFileName').textContent, dropped.name);
  assert.equal(h.element('btnConfirmImage').disabled, false);
  assert.equal(h.calls.history, 0);
  area.dispatch('dragenter', event);
  h.context.closeImageModal();
  assert.equal(area.classList.contains('is-file-dragging'), false);
  area.dispatch('drop', event);
  assert.deepEqual(uploaded, [picked, dropped]);
});

test('image import defers document mutation until placement and retains embedded source', async () => {
  const h = harness();
  h.context.openImageModal();
  await h.run("imageEditorFile = { name: 'logo.png', size: 20 }; updateImageEditorPreview(true)");
  assert.equal(h.element('imageWidth').value, '10.00');
  assert.equal(h.element('imageHeight').value, '5.00');
  assert.equal(h.calls.history, 0);
  h.context.confirmImageModal();
  assert.equal(h.calls.requests.length, 1);
  assert.equal(h.calls.requests[0].fldType, 'StaticGraphic');
  assert.equal(h.calls.requests[0].options.sourcePath, '##ASCII##424D');
  assert.equal(h.calls.requests[0].options.graphic.embedded, true);
  assert.equal(h.calls.history, 0);
});

test('latest threshold preview wins and closing the dialog discards pending work', async () => {
  const h = harness();
  const resolvers = [];
  h.context.prepareGraphicUpload = () => new Promise(resolve => resolvers.push(resolve));
  h.context.openImageModal();
  const first = h.run("imageEditorFile = { name: 'logo.png', size: 20 }; updateImageEditorPreview(true)");
  const second = h.context.updateImageEditorPreview(true);
  const prepared = value => ({ sourcePath: value, dataUrl: value, widthPixels: 20, heightPixels: 10, width: 200, height: 100 });
  resolvers[1](prepared('new'));
  await second;
  resolvers[0](prepared('stale'));
  await first;
  assert.equal(h.element('imagePreview').src, 'new');
  const third = h.context.updateImageEditorPreview();
  h.context.closeImageModal();
  resolvers[2](prepared('cancelled'));
  await third;
  assert.equal(h.run('imageEditorPrepared'), null);
  assert.equal(h.calls.history, 0);
  assert.equal(h.element('imageModal').classList.contains('hidden'), true);
});

test('replacement preserves identity, uses one undo step and rejects a changed document', async () => {
  const h = harness();
  const target = { fldType: 'StaticGraphic', data: { defaultValue: 'old.bmp' }, calcData: 'old.bmp', geom: { x: 12, y: 20, w: 800, h: 400 } };
  h.context.state.fields.push(target);
  h.context.openImageModal(target);
  await h.run("imageEditorFile = { name: 'logo.png', size: 20 }; updateImageEditorPreview(true)");
  assert.equal(h.element('imageWidth').value, '8.00');
  h.context.confirmImageModal();
  assert.equal(target.data.defaultValue, '##ASCII##424D');
  assert.equal(target.geom.x, 12);
  assert.equal(target.geom.w, 800);
  assert.equal(h.calls.history, 1);
  assert.equal(h.calls.render, 1);
  h.context.openImageModal(target);
  await h.run("imageEditorFile = { name: 'logo.png', size: 20 }; updateImageEditorPreview(true)");
  h.context.state.xmlDoc = {};
  h.context.confirmImageModal();
  assert.equal(h.calls.history, 1);
  assert.equal(h.element('imageModalError').textContent, 'image.documentChanged');
});

test('invalid or zero sizes cannot be confirmed; ratio changes do not mutate source dimensions', async () => {
  const h = harness();
  h.context.openImageModal();
  await h.run("imageEditorFile = { name: 'logo.png', size: 20 }; updateImageEditorPreview(true)");
  h.element('imageWidth').value = '20';
  h.context.updateImageEditorSize('width');
  assert.equal(h.element('imageHeight').value, '10.00');
  assert.equal(h.run('imageEditorPrepared.width'), 1000);
  h.element('imageWidth').value = '0';
  h.context.updateImageEditorSize('width');
  assert.equal(h.element('btnConfirmImage').disabled, true);
  h.context.confirmImageModal();
  assert.equal(h.calls.requests.length, 0);
});

test('legacy graphic factory cannot acquire text geometry behavior', () => {
  const h = harness();
  const field = h.context.createGraphicField({ sourcePath: '##ASCII##424D', width: 1200, height: 600 });
  assert.equal(field.fldType, 'StaticGraphic');
  assert.equal(field.text, null);
  assert.equal(field._nativeTextGeometryDirty, undefined);
  assert.equal(field.graphic.width, 1200);
  assert.equal(field.graphic.embedded, true);
  assert.equal(field.graphic.static, false);
});

test('dialog redraws the actual printer raster when dimensions or aspect mode change', async () => {
  const h = harness();
  h.context.openImageModal();
  await h.run("imageEditorFile = { name: 'logo.png', size: 20 }; updateImageEditorPreview(true)");
  assert.equal(h.calls.rasters.at(-1).geom.w, 1000);
  h.element('imageWidth').value = '20';
  h.context.updateImageEditorSize('width');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.calls.rasters.at(-1).geom.w, 2000);
  assert.equal(h.calls.rasters.at(-1).geom.h, 1000);
  h.element('imageKeepRatio').checked = false;
  await h.context.refreshImageEditorRaster();
  assert.equal(h.calls.rasters.at(-1).graphic.aspectRatio, 0);
  assert.equal(h.element('btnConfirmImage').disabled, false);
});
