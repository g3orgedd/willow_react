const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function extractFunctionBlock(source, startMarker, endMarker, description) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  assert.ok(start >= 0 && end > start, `${description} must remain extractable`);
  return source.slice(start, end);
}

function loadCanvasEditingStarter(inputs) {
  const filename = path.join(__dirname, '..', 'public', 'modules', '40-editor.js');
  const source = fs.readFileSync(filename, 'utf8');
  const calls = [];
  const context = {
    elPropsPanel: {
      querySelectorAll: (selector) => {
        calls.push(['query', selector]);
        return inputs;
      },
    },
    selectField: (...args) => calls.push(['selectField', ...args]),
    renderUI: () => calls.push(['renderUI']),
  };
  context.globalThis = context;
  vm.createContext(context);
  const block = extractFunctionBlock(
    source,
    'function isCanvasEditableTextField',
    'function createPanelActionButton',
    'canvas text editing starter',
  );
  vm.runInContext(`${block}\nglobalThis.startCanvasTextFieldValueEditing = startCanvasTextFieldValueEditing;`, context, { filename });
  return { start: context.startCanvasTextFieldValueEditing, calls };
}

function loadCanvasEditingInstaller(extra = {}) {
  const filename = path.join(__dirname, '..', 'public', 'modules', '30-rendering.js');
  const source = fs.readFileSync(filename, 'utf8');
  const editorSource = fs.readFileSync(path.join(__dirname, '..', 'public', 'modules', '40-editor.js'), 'utf8');
  const starts = [];
  const profileActions = [];
  const context = {
    isMobilePanMode: false,
    startCanvasTextFieldValueEditing: (field) => starts.push(field),
    setSelectedNames: (names, primary) => profileActions.push(['select', Array.from(names), primary]),
    openAdvancedEditorModal: (...args) => profileActions.push(['open', ...args]),
    ...extra,
  };
  context.globalThis = context;
  vm.createContext(context);
  const block = extractFunctionBlock(
    source,
    'function installCanvasFieldDoubleClick',
    'function makeFieldGroup',
    'canvas double-click installer',
  );
  const fixedSegment = extractFunctionBlock(
    editorSource, 'function getFixedDataMatrixSegment', 'function dataMatrixValueFitsSymbol', 'fixed DataMatrix lookup',
  );
  vm.runInContext(fixedSegment + '\n' + block, context, { filename });
  return { install: context.installCanvasFieldDoubleClick, starts, profileActions };
}

function loadLiveTextValueInput(field) {
  const filename = path.join(__dirname, '..', 'public', 'modules', '40-editor.js');
  const source = fs.readFileSync(filename, 'utf8');
  const calls = [];
  const state = { subImage: { usedSizeDirty: false }, fieldByName: new Map([[field.name, field]]) };
  const listeners = new Map();
  const input = {
    value: '',
    removeAttribute(attribute) {
      assert.equal(attribute, 'maxlength');
      this.maxLength = -1;
    },
    addEventListener(type, listener) {
      const current = listeners.get(type) || [];
      current.push(listener);
      listeners.set(type, current);
    },
    emit(type) {
      for (const listener of listeners.get(type) || []) listener({ type, target: this });
    },
  };
  const context = {
    inputText: (value, onChange) => {
      input.value = String(value ?? '');
      input.addEventListener('change', () => onChange(input.value));
      return input;
    },
    getStoredTextFieldValue: (target) => target.value,
    pushHistory: () => calls.push(['history', field.value]),
    setEditableTextFieldValue: (target, value) => {
      calls.push(['set', value]);
      target.value = value;
    },
    state,
    schedulePersistActiveTemplateTab: () => calls.push(['persist']),
    renderObjects: () => {
      calls.push(['renderObjects', state.subImage.usedSizeDirty]);
      state.subImage.usedSizeDirty = false;
    },
    renderUI: () => calls.push(['renderUI']),
    MAX_CIFF_CHARACTERS: 0x7fffffff,
  };
  context.globalThis = context;
  vm.createContext(context);
  const block = extractFunctionBlock(
    source,
    'function createEditableTextFieldValueInput',
    'function createPanelActionButton',
    'live text value input',
  );
  const limitHelpers = extractFunctionBlock(source, 'function getFieldMaxCharacters', 'function buildMaxCharactersControl', 'text limits');
  vm.runInContext(`${limitHelpers}\n${block}\nglobalThis.createEditableTextFieldValueInput = createEditableTextFieldValueInput;`, context, { filename });
  return {
    input: context.createEditableTextFieldValueInput(field, field.value),
    calls,
    state,
  };
}

function createValueInput(fieldName, options = {}) {
  return {
    dataset: { fieldName },
    disabled: Boolean(options.disabled),
    readOnly: Boolean(options.readOnly),
    focusOptions: null,
    selectCount: 0,
    focus(nextOptions) {
      this.focusOptions = nextOptions;
    },
    select() {
      this.selectCount += 1;
    },
  };
}

test('double-click editing selects the current FixedText value input', () => {
  const otherInput = createValueInput('OtherField');
  const valueInput = createValueInput('Field00');
  const api = loadCanvasEditingStarter([otherInput, valueInput]);
  const field = { name: 'Field00', fldType: 'FixedText' };

  assert.equal(api.start(field), true);
  assert.deepEqual(
    JSON.parse(JSON.stringify(api.calls[0])),
    ['selectField', field.name, { additive: false, toggle: false }],
  );
  assert.deepEqual(api.calls[1], ['renderUI']);
  assert.deepEqual(api.calls[2], ['query', "[data-field-value-input='1']"]);
  assert.deepEqual(JSON.parse(JSON.stringify(valueInput.focusOptions)), { preventScroll: true });
  assert.equal(valueInput.selectCount, 1);
  assert.equal(otherInput.selectCount, 0);
});

test('computed text and DataMatrix values do not start direct editing', () => {
  const api = loadCanvasEditingStarter([]);

  assert.equal(api.start({ name: 'Date', fldType: 'DateText' }), false);
  assert.equal(api.start({ name: 'Code', fldType: 'Barcode' }), false);
  assert.deepEqual(api.calls, []);
});

test('canvas installer handles only primary-button double-clicks on FixedText', () => {
  const api = loadCanvasEditingInstaller();
  const handlers = new Map();
  const group = { on: (name, handler) => handlers.set(name, handler) };
  const field = { name: 'Field00', fldType: 'FixedText' };

  assert.equal(api.install(group, field), true);
  assert.equal(typeof handlers.get('dblclick'), 'function');

  let prevented = 0;
  const primaryEvent = {
    evt: { button: 0, preventDefault: () => { prevented += 1; } },
    cancelBubble: false,
  };
  handlers.get('dblclick')(primaryEvent);
  assert.equal(primaryEvent.cancelBubble, true);
  assert.equal(prevented, 1);
  assert.deepEqual(api.starts, [field]);

  handlers.get('dblclick')({ evt: { button: 2 }, cancelBubble: false });
  assert.deepEqual(api.starts, [field]);

  const dynamicGroup = { on: () => assert.fail('dynamic text must not register direct editing') };
  assert.equal(api.install(dynamicGroup, { name: 'Date', fldType: 'DateText' }), false);
});

test('a primary-button double-click selects the clicked DataMatrix before opening its profile', () => {
  const api = loadCanvasEditingInstaller();
  const handlers = new Map();
  const group = { on: (name, handler) => handlers.set(name, handler) };
  assert.equal(api.install(group, { name: 'Linear', fldType: 'Barcode', barcode: {} }), false);
  assert.equal(api.install(group, { name: 'Matrix', fldType: 'Barcode', barcode: { dataMatrix: {} } }), true);

  const doubleClick = handlers.get('dblclick');
  doubleClick({ evt: { button: 2 }, cancelBubble: false });
  assert.deepEqual(api.profileActions, []);
  doubleClick({ evt: { button: 0 }, cancelBubble: false });
  assert.deepEqual(api.profileActions, [['select', ['Matrix'], 'Matrix'], ['open', 'datamatrix', 'Matrix']]);
  assert.deepEqual(api.starts, []);
});

test('double-click editing focuses the fixed DataMatrix value in the inspector', () => {
  const field = { name: 'Matrix', fldType: 'Barcode', barcode: {
    dataMatrix: { segments: [{ dataType: 0, defaultValue: 'BOX-01' }] },
  } };
  const section = {};
  const valueInput = Object.assign(createValueInput(field.name), { closest: () => section });
  const actions = [];
  const api = loadCanvasEditingInstaller({
    $: () => null,
    elInspectorPanel: null,
    activateInspectorTab: tab => actions.push(['tab', tab]),
    selectField: name => actions.push(['select', name]),
    elPropsPanel: { querySelector: selector => selector === '[data-datamatrix-value]' ? valueInput : null },
    setInspectorSectionExpanded: (target, expanded) => actions.push(['section', target, expanded]),
  });
  const handlers = new Map();
  assert.equal(api.install({ on: (name, handler) => handlers.set(name, handler) }, field), true);
  handlers.get('dblclick')({ evt: { button: 0 } });

  assert.deepEqual(actions, [['tab', 'object'], ['select', field.name], ['section', section, true]]);
  assert.deepEqual(JSON.parse(JSON.stringify(valueInput.focusOptions)), { preventScroll: true });
  assert.equal(valueInput.selectCount, 1);
  assert.deepEqual(api.profileActions, []);
});

test('a primary-button double-click on a calculated date opens the date offset editor', () => {
  const api = loadCanvasEditingInstaller();
  const handlers = new Map();
  const group = { on: (name, handler) => handlers.set(name, handler) };

  assert.equal(api.install(group, { name: 'ExpiryDate', fldType: 'OffsetDateText' }), true);
  const doubleClick = handlers.get('dblclick');
  const secondaryClick = { evt: { button: 2 }, cancelBubble: false };
  doubleClick(secondaryClick);
  assert.equal(secondaryClick.cancelBubble, false);
  assert.deepEqual(api.profileActions, []);

  const primaryClick = { evt: { button: 0 }, cancelBubble: false };
  doubleClick(primaryClick);
  assert.equal(primaryClick.cancelBubble, true);
  assert.deepEqual(api.profileActions, [['select', ['ExpiryDate'], 'ExpiryDate'], ['open', 'offsets', 'ExpiryDate']]);
  assert.deepEqual(api.starts, []);
});

test('double-clicking a Code 128 edits literal text inline and opens composition for linked data', () => {
  for (const linked of [false, true]) {
    const actions = [];
    const control = {
      closest: () => 'content',
      focus: () => actions.push('focus value'),
      select: () => actions.push('select value'),
    };
    const api = loadCanvasEditingInstaller({
      canEditCode128Data: () => true,
      elInspectorPanel: { dataset: { collapsed: 'true' } },
      activateInspectorTab: tab => actions.push(tab), setInspectorCollapsed: collapsed => actions.push(collapsed),
      selectField: name => actions.push(name), elPropsPanel: { querySelector: selector => {
        assert.equal(selector, '[data-code128-value]'); return control;
      } }, setInspectorSectionExpanded: (section, expanded) => actions.push(section, expanded),
    });
    let doubleClick;
    const field = { name: 'fs_batch_code', fldType: 'Barcode', barcode: { code128: {} }, data: { dataType: linked ? 5 : 0 } };
    api.install({ on: (event, handler) => { assert.equal(event, 'dblclick'); doubleClick = handler; } }, field);
    doubleClick({ evt: { button: 0 } });
    assert.deepEqual(actions, linked ? [] : ['object', false, 'fs_batch_code', 'content', true, 'focus value', 'select value']);
    assert.deepEqual(api.profileActions, linked
      ? [['select', [field.name], field.name], ['open', 'code128', field.name]]
      : []);
  }
});

test('editable inspector values expose a stable canvas-editing hook', () => {
  const filename = path.join(__dirname, '..', 'public', 'modules', '40-editor.js');
  const source = fs.readFileSync(filename, 'utf8');
  const builder = extractFunctionBlock(source, 'function buildTextLikeProps', 'function buildBarcodeProps', 'text property builder');

  assert.match(builder, /valueInput\.dataset\.fieldValueInput = "1"/);
  assert.match(builder, /valueInput\.dataset\.fieldName = f\.name/);
  assert.match(builder, /const model = getInspectorFieldModel\(f\)/);
  assert.match(builder, /if \(model\.dynamic\)[\s\S]*?else/);
});

test('text value updates on every input event and records one history snapshot per edit session', () => {
  const field = { name: 'Field00', fldType: 'FixedText', value: 'OLD' };
  const api = loadLiveTextValueInput(field);

  for (const value of ['N', 'NE', 'NEW']) {
    api.input.value = value;
    api.input.emit('input');
    assert.equal(field.value, value);
  }

  assert.deepEqual(api.calls, [
    ['history', 'OLD'],
    ['set', 'N'], ['persist'], ['renderObjects', true], ['renderUI'],
    ['set', 'NE'], ['persist'], ['renderObjects', true], ['renderUI'],
    ['set', 'NEW'], ['persist'], ['renderObjects', true], ['renderUI'],
  ]);

  api.input.emit('change');
  assert.equal(api.calls.filter(([type]) => type === 'history').length, 1);
  assert.equal(api.calls.filter(([type]) => type === 'set').length, 3);

  api.input.value = 'NEXT';
  api.input.emit('input');
  assert.equal(field.value, 'NEXT');
  assert.deepEqual(api.calls.filter(([type]) => type === 'history'), [
    ['history', 'OLD'],
    ['history', 'NEW'],
  ]);
});

test('blur closes a live edit session and unchanged input creates no history or renders', () => {
  const field = { name: 'Field00', fldType: 'FixedText', value: 'SAME' };
  const api = loadLiveTextValueInput(field);

  api.input.emit('input');
  api.input.emit('blur');
  assert.deepEqual(api.calls, []);

  api.input.value = 'FIRST';
  api.input.emit('input');
  api.input.emit('blur');
  api.input.value = 'SECOND';
  api.input.emit('input');

  assert.equal(field.value, 'SECOND');
  assert.deepEqual(api.calls.filter(([type]) => type === 'history'), [
    ['history', 'SAME'],
    ['history', 'FIRST'],
  ]);
});

test('a change event without prior input still applies once and starts one history entry', () => {
  const field = { name: 'Field00', fldType: 'FixedText', value: 'OLD' };
  const api = loadLiveTextValueInput(field);

  api.input.value = 'PASTED';
  api.input.emit('change');
  api.input.emit('blur');

  assert.equal(field.value, 'PASTED');
  assert.deepEqual(api.calls, [
    ['history', 'OLD'],
    ['set', 'PASTED'],
    ['persist'],
    ['renderObjects', true],
    ['renderUI'],
  ]);
});

test('the character limit keeps imported text intact and later edits target the live saved field', () => {
  const field = { name: 'Field00', fldType: 'FixedText', value: 'Existing', data: { maxChars: 4 } };
  const api = loadLiveTextValueInput(field);
  assert.equal(api.input.maxLength, 4);
  assert.equal(api.input.value, 'Existing');

  const savedField = { ...field };
  api.state.fieldByName.set(field.name, savedField);
  api.input.value = 'New';
  api.input.emit('input');
  assert.equal(savedField.value, 'New');
  assert.equal(field.value, 'Existing');
});
