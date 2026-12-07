const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(fields, native = true) {
  const history = [];
  const calls = [];
  const context = {
    X_MAG_MIN: 3, X_MAG_MAX: 500,
    clamp: (min, max, value) => Math.max(min, Math.min(max, value)),
    inputNumber: (value, onChange, options) => ({ value, onChange, options, listeners: {},
      addEventListener(name, handler) { this.listeners[name] = handler; } }),
    pushHistory: () => history.push(JSON.parse(JSON.stringify(fields))),
    renderObjects: () => calls.push('objects'), renderUI: () => calls.push('ui'),
    t: key => key,
    ...(native ? { glyphFonts: { render() {} } } : {}),
  };
  const filename = path.join(__dirname, '..', 'public/modules/40-editor.js');
  const source = fs.readFileSync(filename, 'utf8');
  vm.createContext(context);
  vm.runInContext(source.slice(source.indexOf('function createMultiXMagInput'), source.indexOf('function getTextFieldFontStyle')), context, { filename });
  return { input: context.createMultiXMagInput(fields), history, calls };
}

const field = (xMag, fldType = 'FixedText') => ({
  fldType, text: { pitch: 10, xMag }, geom: { x: 100, y: 200, w: 300, h: 400 },
  data: { defaultValue: '000000' },
});

test('bulk XMag displays implicit 100 and does not insert explicit values on a no-op', () => {
  const fields = [field(null), field(100)];
  const { input, history, calls } = load(fields);
  assert.equal(input.value, '100');
  input.onChange(100);
  assert.equal(fields[0].text.xMag, null);
  assert.equal(history.length, 0);
  assert.deepEqual(calls, []);
});

test('bulk XMag unifies mixed values across text subtypes with one undo snapshot', () => {
  const fields = ['FixedText', 'DateText', 'TimeText', 'OffsetDateText', 'CounterText'].map((type, i) => field(i % 2 ? 80 : 100, type));
  const before = JSON.parse(JSON.stringify(fields));
  const { input, history, calls } = load(fields);
  assert.equal(input.value, '');
  assert.equal(input.placeholder, 'common.mixed');
  input.onChange(12);
  input.onChange(125);
  fields.forEach((target, i) => {
    assert.equal(target.text.xMag, 125);
    assert.equal(target._nativeTextGeometryDirty, true);
    assert.equal(target.text.pitch, before[i].text.pitch);
    assert.deepEqual(target.geom, before[i].geom, 'native measurements update geometry asynchronously');
    assert.deepEqual(target.data, before[i].data);
  });
  assert.deepEqual(history, [before]);
  assert.deepEqual(calls, ['objects', 'ui', 'objects', 'ui']);
  input.onChange(125);
  assert.equal(history.length, 1, 'change after live input must not add a duplicate undo entry');
  input.listeners.change();
  input.onChange(130);
  assert.equal(history.length, 2, 'a separate edit gets its own undo entry');
});

test('bulk XMag rounds percentages, clamps its range and rejects nonfinite input', () => {
  const fields = [field(100), field(100)];
  const { input, history } = load(fields);
  assert.equal(input.options.min, 3);
  assert.equal(input.options.max, 500);
  assert.equal(input.options.live, true);
  input.onChange(125.7);
  assert.equal(fields[0].text.xMag, 126);
  input.listeners.change();
  input.onChange(1);
  assert.equal(fields[0].text.xMag, 3);
  input.listeners.change();
  input.onChange(999);
  assert.equal(fields[0].text.xMag, 500);
  input.onChange(NaN);
  input.onChange(Infinity);
  assert.equal(fields[0].text.xMag, 500);
  assert.equal(history.length, 3);
});

test('bulk XMag works with browser text rendering as well', () => {
  const fields = [field(100), field(100)];
  const { input, history } = load(fields, false);
  input.onChange(90);
  assert.equal(history.length, 1);
  fields.forEach(target => {
    assert.equal(target.text.xMag, 90);
    assert.equal(target._nativeTextGeometryDirty, undefined);
  });
});
