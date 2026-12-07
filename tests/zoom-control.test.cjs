const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../public/modules/10-canvas-ui.js'), 'utf8');
const zoomFunctions = source.slice(source.indexOf('function syncZoomSliderUI()'), source.indexOf('function getPixelsPerMm()'));

function createHarness() {
  const attributes = new Map();
  const properties = new Map();
  const calls = [];
  const frames = new Map();
  let frameId = 0;
  let time = 0;
  const range = {
    min: '25', max: '400', value: '100',
    parentElement: { style: { setProperty: (key, value) => properties.set(key, value) } },
    setAttribute: (key, value) => attributes.set(key, value),
  };
  const context = vm.createContext({
    zoomPct: 100,
    stage: null,
    Konva: { isDragging: () => false },
    isCanvasTransformInProgress: () => false,
    isPanning: false,
    window: {},
    performance: { now: () => time },
    requestAnimationFrame(callback) { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame(id) { frames.delete(id); },
    elZoomRange: range,
    elZoomLabel: { textContent: '100%' },
    clamp: (min, max, value) => Math.max(min, Math.min(max, value)),
    renderGrid: () => calls.push('grid'),
    renderObjects: () => calls.push('objects'),
    renderRulers: () => calls.push('rulers'),
    renderUI: () => calls.push('ui'),
    schedulePersistActiveTemplateTab: () => calls.push('persist'),
  });
  vm.runInContext(zoomFunctions, context);
  function frame() {
    time += 1000 / 60;
    for (const [id, callback] of [...frames]) {
      frames.delete(id);
      callback(time);
    }
    return context.zoomPct;
  }
  return { context, range, attributes, properties, calls, frame };
}

test('zoom changes keep the native value, percentage, track position and render pipeline in sync', () => {
  const { context, range, attributes, properties, calls } = createHarness();
  for (const [value, fraction] of [[25, 0], [100, 0.2], [250, 0.6], [400, 1]]) {
    calls.length = 0;
    context.setZoom(value);
    assert.equal(context.zoomPct, value);
    assert.equal(range.value, String(value));
    assert.equal(context.elZoomLabel.textContent, `${value}%`);
    assert.equal(attributes.get('aria-valuetext'), `${value}%`);
    assert.equal(Number(properties.get('--zoom-slider-fraction')), fraction);
    assert.deepEqual(calls, ['grid', 'objects', 'rulers', 'ui', 'persist']);
  }
});

test('restoring slider presentation reads its current range without changing zoom or rendering', () => {
  const { context, range, attributes, properties, calls } = createHarness();
  range.value = '151';
  context.syncZoomSliderUI();
  assert.equal(attributes.get('aria-valuetext'), '151%');
  assert.equal(Number(properties.get('--zoom-slider-fraction')), (151 - 25) / 375);
  assert.equal(context.zoomPct, 100);
  assert.equal(range.value, '151');
  assert.deepEqual(calls, []);

  range.min = '100';
  range.max = '200';
  context.syncZoomSliderUI();
  assert.equal(Number(properties.get('--zoom-slider-fraction')), 0.51);
  range.max = range.min;
  context.syncZoomSliderUI();
  assert.equal(Number(properties.get('--zoom-slider-fraction')), 0);
});

test('a burst of slider values paints the latest zoom once per frame', () => {
  const { context, calls, frame } = createHarness();
  for (let pct = 101; pct <= 120; pct++) context.queueCanvasZoom(pct);
  assert.deepEqual(calls, []);
  assert.equal(frame(), 120);
  assert.deepEqual(calls, ['grid', 'objects', 'rulers', 'ui', 'persist']);
  frame();
  assert.equal(calls.length, 5);
});

test('Ctrl-wheel accumulates fine deltas, ignores horizontal scroll and animates a full step', () => {
  const { context, calls, frame } = createHarness();
  const wheel = (deltaY, ctrlKey = true) => {
    let prevented = false;
    context.handleCanvasZoomWheel({ ctrlKey, deltaMode: 0, deltaY, preventDefault() { prevented = true; } });
    return prevented;
  };
  assert.equal(wheel(-100, false), false);
  assert.equal(wheel(0), true);
  assert.equal(frame(), 100);
  assert.deepEqual(calls, []);
  for (let event = 0; event < 20; event++) wheel(-0.5);
  for (let i = 0; i < 15; i++) frame();
  assert.equal(context.zoomPct, 101);

  wheel(-100);
  const first = frame();
  assert.ok(first > 101 && first < 111, `wheel step painted directly at ${first}%`);
  const scales = [first, ...Array.from({ length: 15 }, frame)];
  assert.equal(scales.at(-1), 111);
  assert.ok(scales.every((pct, index) => index === 0 || pct >= scales[index - 1]));
});

test('an immediate zoom reset cancels an older request', () => {
  const { context, frame } = createHarness();
  context.queueCanvasZoom(200, true);
  frame();
  context.setZoom(100);
  assert.equal(frame(), 100);
});

test('a queued zoom waits until a canvas drag releases the current geometry', () => {
  const { context, calls, frame } = createHarness();
  context.Konva.isDragging = () => true;
  context.queueCanvasZoom(150);
  assert.equal(frame(), 100);
  assert.deepEqual(calls, []);
  context.Konva.isDragging = () => false;
  assert.equal(frame(), 150);
  assert.equal(calls.length, 5);
});
