const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript');
const root = path.resolve(__dirname, '../..'), read = file => fs.readFileSync(path.join(root, file), 'utf8');
const files = ['public/modules/00-core.js', 'public/modules/30-rendering.js', 'public/modules/40-editor.js', 'public/modules/50-inputs.js'];
const originals = new Map();
for (const file of files) {
  const source = read(file), ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  for (const node of ast.statements) if (ts.isFunctionDeclaration(node) && node.name) originals.set(node.name.text, source.slice(node.getStart(ast), node.end));
  for (const node of ast.statements) if (ts.isVariableStatement(node)) for (const declaration of node.declarationList.declarations) {
    if (['FIELD_CATALOG', 'TEXT_FIELD_PRESETS', 'INSPECTOR_PROPERTY_SECTION_ORDER'].includes(declaration.name.getText(ast))) originals.set(declaration.name.getText(ast), source.slice(node.getStart(ast), node.end));
  }
}
let ready;
function engine() { return ready ||= (async () => {
  const context = vm.createContext({ Response, TextEncoder, TextDecoder, WebAssembly });
  vm.runInContext(read('public/modules/rust-core.js'), context);
  return context.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
})(); }
const plain = value => JSON.parse(JSON.stringify(value));
function context(rust, names, globals = {}) {
  const c = vm.createContext({ ...globals, glyphRust: rust });
  for (const name of names) vm.runInContext(originals.get(name), c);
  if (rust) vm.runInContext(read('public/modules/rust-editor-ui-adapter.js'), c);
  return c;
}
function element(tag = 'div') {
  const node = { tag, children: [], dataset: {}, attributes: {}, active: {}, value: '', checked: false, disabled: false, hidden: false,
    textContent: '', title: '', className: '', appendChild(child) { this.children.push(child); },
    setAttribute(key, value) { this.attributes[key] = String(value); },
  };
  node.classList = { toggle: (key, value) => { node.active[key] = value; }, contains: key => !!node.active[key], add: key => { node.active[key] = true; } };
  return node;
}
test('editor select menu Rust preserves measurement phases and exact viewport placement', async () => {
  const core = await engine();
  for (const width of [4, 16, 120, 360, 720, 1440]) for (const height of [40, 200, 720])
    for (const y of [-20, 0, 72, 180, 650]) for (const requested of [undefined, '', '90', '179.75', 'Infinity', 'bad']) for (const centered of [false, true]) {
      const run = rust => {
        const events = [], style = new Proxy({}, { set(o, key, value) { o[key] = value; events.push([key, value]); return true; } });
        const menu = { style, get offsetHeight() { const result = Math.min(83.5, parseFloat(style.maxHeight)); events.push(['measure', result]); return result; } };
        const c = context(rust, ['positionCustomSelectMenu'], { getCustomSelectMenu: () => menu,
          window: { innerWidth: width + 60, innerHeight: height + 10, visualViewport: { width, height, offsetLeft: 3.25, offsetTop: 9.5 } } });
        c.positionCustomSelectMenu({ id: centered ? 'precisionMoveStep' : 'standard', _customSelectRoot: {},
          _customSelectButton: { getBoundingClientRect: () => ({ left: width - 32.25, top: y, bottom: y + 28.5, width: 97.25 }) }, dataset: { menuWidth: requested } });
        return events;
      };
      assert.deepEqual(run(core), run(), JSON.stringify({ width, height, y, requested, centered }));
    }
});
test('editor selection Rust preserves additive toggles, duplicates, stale names and opaque UTF16 names', async () => {
  const core = await engine();
  for (const selected of [[], ['A'], ['A', 'B', 'A'], ['\ud800', '😀', 'stale']]) for (const name of [null, '', 'A', 'B', 'stale', '\ud800', '😀']) for (const additive of [false, true]) for (const toggle of [false, true]) {
    const run = rust => {
      const events = [], c = context(rust, ['selectField'], { state: { fieldByName: new Map([['A', {}], ['B', {}], ['\ud800', {}]]) },
        getSelectedNames: () => selected.slice(), setSelectedNames: (...args) => events.push(['set', ...args]),
        activateInspectorTab: value => events.push(['tab', value]), renderSelectionPanels: () => events.push(['panels']), renderFieldLists: () => events.push(['lists']) });
      c.selectField(name, { additive, toggle }); return plain(events);
    };
    assert.deepEqual(run(core), run());
  }
});
test('editor inspector Rust groups identical node identities in stable section order', async () => {
  const core = await engine();
  for (const names of [[], ['geometry', 'basic', 'geometry'], ['custom', '', 'content', 'custom', '\ud800', 'text', 'datamatrix', 'another']]) {
    const run = rust => {
      const c = context(rust, ['INSPECTOR_PROPERTY_SECTION_ORDER', 'buildInspectorSections'], {
        document: { createElement: element }, t: key => key, initializeInspectorSection: (node, key) => { node.key = key; },
      });
      const nodes = names.map((name, index) => Object.assign(element(), { dataset: { inspectorGroup: name }, originalIndex: index }));
      const result = c.buildInspectorSections(null, { children: nodes.slice(0, 2) }, false, { children: nodes.slice(2) });
      for (const section of result.children) for (const child of section.children[1].children) assert.equal(child, nodes[child.originalIndex]);
      return plain(result);
    };
    assert.deepEqual(run(core), run());
  }
});
function modalContext(rust, mask, presetMode) {
  const nodes = new Map(), events = [], get = key => { if (!nodes.has(key)) nodes.set(key, element()); return nodes.get(key); };
  const modal = get('textFieldModal');
  modal.querySelector = selector => /data-text-preset-value|data-text-preset-preview|data-text-preset-variant/.test(selector) && !/"sn"|"c3"/.test(selector) ? null : get(selector);
  modal.querySelectorAll = selector => selector === '[data-text-preset]' ? presets.map(p => get(`[data-text-preset="${p.id}"]`)) : [];
  const globals = { elTextFieldModal: modal, elTextFieldModePresets: get('presets'), elTextFieldModeFixed: get('fixed'),
    elTextFieldPresetList: get('list'), elBtnConfirmTextField: get('confirm'), $: get, state: { fieldByName: new Map() },
    t: (key, values) => key + JSON.stringify(values || {}), beginTextFieldModalResize: () => { events.push('resize'); return () => events.push('finish'); },
    setTextFieldPresetError: () => events.push('error'), syncCustomSelectControl: control => events.push(['sync', control.value]), closeCustomSelect: () => events.push('close'),
  };
  const c = context(rust, ['FIELD_CATALOG', 'TEXT_FIELD_PRESETS', 'getTextFieldPresetValueControl', 'getTextFieldPresetCheckboxes', 'getSelectedTextFieldPresets', 'syncTextFieldModalControls'], globals);
  const presets = vm.runInContext('TEXT_FIELD_PRESETS', c);
  globals.elTextFieldModePresets.checked = presetMode; globals.elTextFieldModeFixed.checked = !presetMode;
  for (const input of [globals.elTextFieldModePresets, globals.elTextFieldModeFixed]) input.closest = () => get(input === globals.elTextFieldModePresets ? 'presetParent' : 'fixedParent');
  globals.elTextFieldPresetList.hidden = !!(mask & 1);
  presets.forEach((p, index) => {
    const checkbox = get(`[data-text-preset="${p.id}"]`); checkbox.dataset.textPreset = p.id; checkbox.checked = !!(mask & (1 << (index % 8))); checkbox.disabled = true;
    if ((mask + index) % 5 === 0) globals.state.fieldByName.set(p.name, {});
    if (p.values) {
      const value = get(`[data-text-preset-value="${p.id}"]`); value.value = mask % 3 ? p.values[mask % p.values.length] : '';
      value._customSelectRoot = element(); value._customSelectRoot.active['is-open'] = true; value._customSelectButton = element('button');
    }
  });
  return { c, nodes, events };
}
test('editor text modal Rust preserves checkbox, variant, count, animation and disabled states', async () => {
  const core = await engine();
  for (let mask = 0; mask < 256; mask++) for (const mode of [false, true]) {
    const run = rust => { const { c, nodes, events } = modalContext(rust, mask, mode); c.syncTextFieldModalControls(); return plain({ nodes: [...nodes].sort((a, b) => a[0].localeCompare(b[0])), events }); };
    assert.deepEqual(run(core), run(), `${mask} ${mode}`);
  }
});
test('editor DataMatrix modal Rust preserves serial-length button states and incomplete selection', async () => {
  const core = await engine();
  for (const symbol of ['', '22X22', 'Auto', 'imported']) for (const sn of ['', '000000', '0000000000000', 'custom', '\ud800']) {
    const run = rust => {
      const buttons = ['6', '13', 'extra'].map(value => Object.assign(element(), { dataset: { dmSnLength: value } }));
      const confirm = element(), events = [], c = context(rust, ['syncDataMatrixModalControls'], {
        elDataMatrixModal: { querySelectorAll: () => buttons }, elNewDataMatrixSymbolSize: { value: symbol }, elNewDataMatrixSnValue: { value: sn },
        elBtnConfirmDataMatrix: confirm, setDataMatrixModalError: () => events.push('error'),
      });
      c.syncDataMatrixModalControls(); return plain({ buttons, confirm, events });
    };
    assert.deepEqual(run(core), run());
  }
});
test('editor option Rust rules preserve custom imported formats, duplicate filtering, identities and callbacks', async () => {
  const core = await engine();
  for (const value of [undefined, '', 'new', 'x', '\ud800', '😀']) for (const locale of ['', 'ru', 'en', '\udc00']) {
    const options = [{ value: 'dd/MM/yy::en', format: 'dd/MM/yy', locale: 'en', label: 'default' }, { value: 'x::ru', format: 'x', locale: 'ru', label: 'x' }, { value: 'x::ru', format: 'duplicate', locale: 'duplicate' }];
    const run = rust => {
      const output = [], callbacks = [], c = context(rust, ['selectStringOptions', 'getSupportedSeparatorValue', 'getSeparatorLabelKey', 'selectDateFormat'], {
        DATE_TEXT_FORMAT_OPTIONS: options, createMaterialSelect: (items, current, onChange) => { output.push({ items, current }); for (const selected of [current, 'x::ru', 'missing']) onChange(selected); return items; },
      });
      const dates = c.selectDateFormat(value, locale, (...args) => callbacks.push(args));
      for (const option of dates) if (options.includes(option)) assert.equal(option, options.find(v => v.value === option.value));
      c.selectStringOptions(value, ['x', '', 'x', '😀', '\ud800', '😀'], (...args) => callbacks.push(args));
      for (const separator of ['', ' ', ':', '.', ',', '-', '\\', '\ud800', null, 2]) {
        output.push([c.getSupportedSeparatorValue(separator, [{ value: ':' }, { value: '' }], ':'), c.getSeparatorLabelKey(separator)]);
      }
      return plain({ output, callbacks });
    };
    assert.deepEqual(run(core), run());
  }
});
test('editor preferences and dependent DataMatrix rules preserve opaque names, field identity and order', async () => {
  const core = await engine();
  for (const source of [null, '', 'A', '\ud800', '😀', 'missing']) {
    const run = rust => {
      const fields = [{ name: 'text' }, { name: 'one', barcode: { dataMatrix: { segments: [{ srcField: 'A' }, { srcField: '\ud800' }] } } },
        { name: 'two', barcode: { dataMatrix: { segments: [{ srcField: '😀' }, { literal: 'A' }] } } }, { name: 'empty', barcode: { dataMatrix: { segments: [] } } }];
      const events = [], c = context(rust, ['synchronizeDependentDataMatrices', 'linkedBarcodeUsesSource',
        'getCode128SourceSegments', 'getInspectorSectionPreferences', 'isCanvasEditableTextField'], {
        state: { fields }, synchronizeDataMatrixEditorState: f => { assert.ok(fields.includes(f)); events.push(f.name); }, inspectorSectionPreferences: null,
        INSPECTOR_SECTION_STORAGE_KEY: 'test', window: { localStorage: { getItem: () => '{"true":true,"false":false,"str":"true","null":null,"nested":{},"\\ud800":true}' } },
      });
      c.synchronizeDependentDataMatrices(source);
      const preferences = c.getInspectorSectionPreferences(); assert.equal(c.getInspectorSectionPreferences(), preferences);
      return plain({ events, preferences: [...preferences], editable: [null, {}, { fldType: 'FixedText' }, { fldType: 'DateText' }].map(c.isCanvasEditableTextField) });
    };
    assert.deepEqual(run(core), run());
  }
});
test('editor inspector numeric edits preserve rounding, clamps, signed zero and nonfinite values', async () => {
  const core = await engine(), globals = { clamp: (min, max, value) => Math.max(min, Math.min(max, value)) };
  const before = context(null, ['normalizeInspectorNumericEdit'], globals), after = context(core, [], globals);
  for (const kind of ['dimension', 'xMag', 'counterValue', 'quietMargin', 'counterDigits', 'counterStep'])
    for (const value of [-Infinity, -100, -1.5, -0.5, -0.1, -0, 0, 0.49999999999999994, 0.5, 1.5, 3, 499.5, 500, 999, 1e21, 1e308, Infinity, NaN, '', null, '1.5']) {
      assert.equal(after.normalizeInspectorNumericEdit(value, kind, 3, 500), before.normalizeInspectorNumericEdit(value, kind, 3, 500), `${kind} ${String(value)}`);
    }
});
function inspectorContext(rust, type, value) {
  const controls = [], events = [], field = { name: 'F\ud800', fldType: type, geom: { x: 10, y: 20, w: 100, h: 30 }, orientation: 0, calcData: 'A😀\ud800',
    data: { defaultValue: 'yyyy', maxChars: 12, dateLocale: 'ru', counter: { noOfChars: 4, startVal: '1', endVal: '9999', stepSize: 1 } },
    text: { pitch: 10, xMag: 100 }, barcode: type === 'Barcode' ? { quietMargin: 1, dataMatrix: { symbolSize: '22X22', moduleSize: 0.5 } } : null };
  const create = tag => { const node = element(tag); node.addEventListener = () => {}; node.querySelector = () => element('label'); return node; };
  const input = (kind, v, onChange, options = {}) => { const node = create('input'); node.value = v; node.kind = kind; node.options = options; controls.push({ kind, value: v, options, onChange }); return node; };
  const globals = { document: { createElement: create }, t: (key, values) => key + JSON.stringify(values || {}), X_MAG_MIN: 3, X_MAG_MAX: 500,
    clamp: (min, max, v) => Math.max(min, Math.min(max, v)), appendTextFontControls: () => {}, getFieldDisplayValue: () => field.calcData,
    inputText: (v, fn, opts) => input('text', v, fn, opts), createEditableTextFieldValueInput: (_f, v) => input('value', v, () => {}),
    inputNumber: (v, fn, opts) => input('number', v, fn, opts), inputMaxCharacters: (v, fn) => input('maxChars', v, fn),
    buildMaxCharactersControl: f => globals.fieldRow(globals.t('field.maxCharacters'), input('maxChars', f.data.maxChars)),
    selectOrientation: (v, fn) => input('orientation', v, fn), createFieldNameInput: () => create('name'), buildFixedTextEntryModeSelect: () => create('mode'),
    appendInspectorItem: (wrap, group, node, options = {}) => { node.group = group; node.options = options; wrap.appendChild(node); },
    fieldRow: (label, node) => { const row = create('row'); row.label = label; row.appendChild(node); return row; },
    mmToInternal: v => Math.round(Number(v) * 100), internalToMm: v => Number(v) / 100,
    setFieldPositionInternal: (f, x, y) => { f.geom.x = x; f.geom.y = y; },
    pushHistory: () => events.push('history'), renderUI: () => events.push('ui'), renderAll: () => events.push('all'),
    constrainCurrentFieldPositionsInternal: () => events.push('constrain'), refreshFieldCanvasPreview: () => events.push('preview'),
    refreshSelectedDynamicFieldPreview: () => events.push('dynamic'), applyCounterFieldChange: (f, fn) => fn(f.data.counter),
    parseCounterNumber: (v, fallback) => v == null ? fallback : Math.trunc(Number(v)), getCounterMaxValue: n => Number('9'.repeat(n)),
    formatCounterValue: v => String(v), getEffectiveTextPitch: () => 10, applyTextPitchChange: (f, v) => { f.text.pitch = v; },
    createMaterialSelect: (items, current, fn) => input(items.some(item => item.value === 'source') ? 'barcodeType' : 'dateType', current, fn, { items }),
    selectStringOptions: (v, options, fn) => input('format', v, fn, { options }), selectDateFormat: (v, locale, fn) => input('dateFormat', v, fn, { locale }),
    selectTimeSeparator: (v, fn) => input('separator', v, fn), selectDateSeparator: (v, fn) => input('separator', v, fn), selectOffsetName: (v, fn) => input('offset', v, fn),
    TIME_TEXT_FORMATS: ['HH:mm'], getTimeFormatPreset: v => v, getDateFormatPreset: v => v, getTimeSeparator: () => ':', getDateSeparator: () => '.',
    buildTimeTemplateFormat: (v, sep) => String(v) + sep, buildDateTemplateFormat: (v, sep) => String(v) + sep, inferDateLocale: () => 'en',
    guessDataType: type => type === 'OffsetDateText' ? 3 : 2, ensureCalculatedDateOffset: f => { f.data.offsetRef = 'OFFSET'; events.push('offset'); },
    selectSymbolSize: (v, fn) => input('symbol', v, fn), selectDataMatrixModuleSize: (v, fn) => input('module', v, fn),
    normalizeDataMatrixSymbolSizeValue: v => String(v), getDataMatrixFieldComposition: () => 'short', ensureDataMatrixCompositionCompatible: () => true,
    snapshotState: () => ({}), applyDataMatrixProfileSettings: () => true, normalizeDataMatrixModuleSizeValue: v => Number(v),
    syncDataMatrixGeomToModuleSize: () => events.push('matrixGeom'), updateDataMatrixBcHFromSettings: () => events.push('bcH'),
  };
  // Compare against the frozen builders with the character-limit row represented
  // by its original slot and value in both versions.
  const names = ['getInspectorFieldModel', 'getInspectorDateTypeEdit', 'normalizeInspectorNumericEdit', 'buildCommonProps',
    'buildTextLikeProps', 'buildBarcodeProps', 'getFixedDataMatrixSegment', 'createInspectorSummary'];
  const c = context(null, names, globals);
  if (!rust) vm.runInContext(read('tests/rust/fixtures/editor-inspector-2.4.14.js'), c);
  else {
    c.glyphRust = rust; vm.runInContext(read('public/modules/rust-editor-ui-adapter.js'), c);
    // Keep host widget construction observable; its independent option-list
    // rules are already covered by the previous differential suite.
    for (const key of ['selectDateFormat', 'selectStringOptions', 'appendTextFontControls']) c[key] = globals[key];
  }
  const tree = [c.buildCommonProps(field), type === 'Barcode' ? c.buildBarcodeProps(field) : c.buildTextLikeProps(field)];
  if (['CounterText', 'DateText', 'OffsetDateText', 'TimeText'].includes(type)) {
    const control = controls.find(control => control.kind === 'text' && control.value === field.calcData);
    assert.equal(control.options.readOnly, true);
    if (!rust) {
      // Compare the shared labeled row with the preview card style applied.
      const row = tree[1].children.find(row => row.label === c.t('field.value'));
      const [preview] = row.children;
      preview.classList.add('inspectorPreviewValue');
    }
  }
  if (!rust) tree[0].children.find(row => row.label === c.t('field.rotation')).options = { fullWidth: true };
  if (!rust && type !== 'FixedText') {
    // The current inspector omits the frozen view's disabled Type row.
    tree[0].children = tree[0].children.filter(row => row.label !== c.t('field.type'));
  }
  if (rust && type === 'CounterText') {
    const summary = tree[1].children.find(row => row.className === 'inspectorSummary');
    assert.equal(summary.tag, 'dl');
    assert.equal(summary.group, 'content');
    assert.equal(summary.options.fullWidth, true);
    assert.deepEqual(summary.children.map(({ tag, textContent }) => [tag, textContent]), [
      ['dt', c.t('counter.digits')], ['dd', '4'],
      ['dt', c.t('counter.maxValue')], ['dd', '9999'],
    ]);
    // Compare the remaining markup and callbacks against the frozen builder.
    summary.tag = 'div';
    summary.className = 'note';
    summary.children = [];
    summary.textContent = c.t('counter.maxValue', { digits: 4, value: '9999' });
  }
  if (!rust && type === 'Barcode') {
    // Apply the requested inspector layout to the frozen markup oracle.
    // Its controls and edit callbacks keep their original contracts.
    const [quietMargin, symbolSize, moduleSize] = tree[1].children;
    quietMargin.options = { fullWidth: true };
    tree[1].children = [quietMargin, moduleSize, symbolSize];
  } else if (rust && type === 'Barcode') {
    const mode = tree[1].children.shift();
    assert.equal(mode.label, c.t('field.type'));
    assert.equal(mode.children[0].value, 'source');
    assert.deepEqual(plain(mode.children[0].options.items), [
      { value: 'fixed', label: c.t('code128.literal') }, { value: 'source', label: c.t('code128.source') },
    ]);
  }
  const initial = plain(tree);
  for (const control of controls) {
    if (control.kind === 'number') control.onChange(value);
    if (control.kind === 'orientation') control.onChange(90);
    if (control.kind === 'dateType') control.onChange(value < 0 ? 'calculated' : 'current');
  }
  return { tree: initial, field: plain(field), events };
}
test('editor inspector Rust preserves frozen markup and counter, date, geometry and barcode edit side effects', async () => {
  const core = await engine();
  for (const type of ['FixedText', 'ServerText', 'CounterText', 'DateText', 'TimeText', 'OffsetDateText', 'Barcode', 'ImportedUnknown'])
    for (const value of [-1.5, -0.5, 0, 1.5, 8, 501]) assert.deepEqual(inspectorContext(core, type, value), inspectorContext(null, type, value), `${type} ${value}`);
});

test('editor font aggregation Rust preserves mixed/unavailable choices, markup and target identities', async () => {
  const core = await engine();
  for (const faces of [[], ['Arial'], ['Arial', 'Arial'], ['Arial', 'arial'], ['Missing', 'Missing', 'Arial'], ['\ud800Font', '😀Font']])
    for (const styles of [['normal'], ['bold', 'italic'], ['bold italic', 'normal']]) for (const available of [['Arial', 'arial'], ['😀Font'], ['Arial', 'Arial', '\ud800Font']]) {
      const run = rust => {
        const fields = faces.map((face, i) => ({ text: { face, style: styles[i % styles.length] }, fldType: 'FixedText' }));
        fields.push({ fldType: 'Barcode', text: {} }, { fldType: 'NoText' });
        const selections = [], changes = [], globals = { supportsFontSizeEditing: f => !!f.text && f.fldType !== 'Barcode',
          getEffectiveTextFontFamily: f => f.text.face, getTextFieldFontStyle: f => f.text.style, getAvailableTextFontFamilies: () => available.slice(),
          isTextFontAvailable: face => available.some(v => v.toLocaleLowerCase() === String(face).toLocaleLowerCase()),
          t: key => key, document: { createElement: element },
          createMaterialSelect: (items, current, callback) => { selections.push({ items, current, callback }); return Object.assign(element('select'), { items, value: current }); },
          appendInspectorItem: (wrap, group, node, options) => { node.group = group; node.options = options; wrap.appendChild(node); },
          fieldRow: (label, control) => ({ label, control }), applyTextFontChange: (targets, change) => {
            assert.ok(targets.every(f => fields.includes(f))); assert.equal(targets.length, faces.length); changes.push({ indices: targets.map(f => fields.indexOf(f)), change });
          },
        };
        const c = context(rust, ['appendTextFontControls'], globals), wrap = element();
        c.appendTextFontControls(wrap, fields);
        for (const value of ['', 'Arial', 'arial', 'Missing', '\ud800Font', '😀Font']) selections[0]?.callback(value);
        for (const value of ['', 'normal', 'bold', 'italic', 'bold italic', 'imported-bold-italic']) selections[1]?.callback(value);
        return plain({ wrap, changes });
      };
      assert.deepEqual(run(core), run(), JSON.stringify({ faces, styles, available }));
    }
});

function matrixPanelContext(rust, count, operation, index, value) {
  const selectors = [], inputs = [], actions = [], buttons = [], events = [];
  const create = tag => {
    const node = element(tag); node.prepend = child => node.children.unshift(child); node.listeners = {};
    node.addEventListener = (event, callback) => { node.listeners[event] = callback; };
    node.querySelectorAll = selector => {
      if (selector !== 'button[data-act]') return [];
      const row = buttons.length;
      const items = ['up', 'down', 'del'].map(action => { const button = create('button'); button.dataset.act = action; button.row = row; return button; });
      buttons.push(items); return items;
    };
    return node;
  };
  const segments = Array.from({ length: count }, (_, i) => ({ index: i, srcField: i % 2 ? 'SOURCE\ud800' : null, defaultValue: '😀\udfff-' + i, unknownImported: { index: i } }));
  const original = segments.slice(), dm = { symbolSize: '22X22', segments }, field = { name: 'DM', fldType: 'Barcode', barcode: { dataMatrix: dm } };
  const globals = {
    state: { fields: [{ name: 'SOURCE\ud800' }, { name: '😀' }] }, document: { createElement: create }, dataMatrixProfileSelections: new WeakMap(),
    getDataMatrixAppliedProfileId: () => '', getDataMatrixProfileOptions: () => [], getDataMatrixProfileErrors: () => [], getDataMatrixProfileLabel: () => '',
    t: key => key, createMaterialSelect: (options, current, callback) => { const node = create('select'); node.options = options; node.value = current; selectors.push({ node, callback }); return node; },
    inputText: (current, callback) => { const node = create('input'); node.value = current; inputs.push({ node, callback }); return node; },
    createPanelActionButton: (tag, label, callback) => { const node = create('button'); node.label = label; actions.push({ node, callback }); return node; },
    labeledMini: (label, node) => ({ label, node }), pushHistory: () => events.push('history'), renderAll: () => events.push('render'),
    synchronizeDataMatrixEditorState: f => { assert.equal(f, field); events.push('synchronize'); }, refreshCanvasPreviews: () => events.push('preview'),
    normalizeDmSegments: matrix => { assert.equal(matrix, dm); matrix.segments.forEach((segment, i) => { segment.index = i; }); events.push('normalize'); },
    elDmPanel: { querySelector: () => null },
  };
  const c = context(null, ['getDataMatrixSegmentEditPlan', 'applyDataMatrixSegmentEdit', 'buildDataMatrixPanel', 'buildBarcodeSegmentPanel'], globals);
  if (!rust) vm.runInContext(read('tests/rust/fixtures/editor-panel-2.4.14.js'), c);
  else { c.glyphRust = rust; vm.runInContext(read('public/modules/rust-editor-ui-adapter.js'), c); }
  const tree = plain(c.buildDataMatrixPanel(field));
  if (operation === 'add') actions.find(action => action.node.label === 'datamatrix.addShort').callback();
  else if (operation === 'source') selectors[index + 1].callback(value);
  else if (operation === 'default') inputs[index].callback(value);
  else buttons[index].find(button => button.dataset.act === operation).listeners.click();
  assert.equal(dm.segments, segments, 'The live segments array must retain its identity');
  for (const segment of dm.segments) if (original.includes(segment)) assert.equal(segment.unknownImported, original.find(s => s === segment).unknownImported);
  return { tree, model: plain(dm), events, identityOrder: dm.segments.map(segment => original.indexOf(segment)) };
}
test('editor DataMatrix Rust mutations preserve frozen panel markup, segment identities, references and side effects', async () => {
  const core = await engine();
  for (const count of [0, 1, 2, 5]) {
    assert.deepEqual(matrixPanelContext(core, count, 'add'), matrixPanelContext(null, count, 'add'));
    for (let index = 0; index < count; index++) for (const operation of ['up', 'down', 'del', 'source', 'default'])
      for (const value of ['', 'opaque\ud800😀', '\0']) assert.deepEqual(matrixPanelContext(core, count, operation, index, value), matrixPanelContext(null, count, operation, index, value), `${count} ${index} ${operation} ${value}`);
  }
});

test('editor inspection focus Rust preserves target section, deferred identity checks and scroll effects', async () => {
  const core = await engine();
  for (const code of ['name', 'bounds', 'overlap', 'data', 'other']) for (const matrix of [false, true]) for (const stale of [false, true]) for (const subImage of [false, true]) {
    const run = rust => {
      const events = [], pending = [], field = { name: 'F\ud800', barcode: matrix ? { dataMatrix: {} } : null };
      const state = { fieldByName: new Map([[field.name, field]]), xmlDoc: {}, selectedName: null };
      const section = { getClientRects: () => [1], scrollIntoView: args => events.push(['scroll', args]) };
      const c = context(rust, ['focusTemplateInspectionIssue'], { state, elInspectorPanel: { dataset: { collapsed: 'true' } },
        setInspectorCollapsed: value => events.push(['collapse', value]), selectField: name => { state.selectedName = name; events.push(['select', name]); },
        shouldRenderFieldOnCanvas: () => true, renderObjects: () => events.push(['render']), renderUI: () => events.push(['ui']),
        elPropsPanel: { querySelector: selector => { events.push(['section', selector]); return section; } },
        setInspectorSectionExpanded: (target, ...args) => { assert.equal(target, section); events.push(['expand', ...args]); },
        requestAnimationFrame: callback => pending.push(callback), centerOnField: target => { assert.equal(target, field); events.push(['center']); },
      });
      c.selectField = name => { state.selectedName = name; events.push(['select', name]); };
      const result = c.focusTemplateInspectionIssue({ field: field.name, code, subImage });
      if (stale) state.fieldByName.set(field.name, { ...field });
      pending.forEach(callback => callback());
      return plain({ result, events });
    };
    assert.deepEqual(run(core), run());
  }
});

test('character-limit preview refresh waits for the reveal and ignores superseded transitions', async () => {
  const frames = [];
  const state = { xmlDoc: {} };
  let tabId = 'current';
  let refreshes = 0;
  const ctx = context(null, ['scheduleMaxCharactersPreviewRefresh'], {
    state, pendingMaxCharactersRefresh: null,
    getActiveTemplateTab: () => ({ id: tabId }),
    requestAnimationFrame: callback => frames.push(callback),
    scheduleNativeTextPreviewRefresh: () => refreshes++,
  });
  const createReveal = () => {
    const animation = { transitionProperty: 'height' };
    let finish;
    let cancel;
    animation.finished = new Promise((resolve, reject) => { finish = resolve; cancel = reject; });
    return { getAnimations: () => [animation], finish, cancel };
  };
  const first = createReveal();
  const latest = createReveal();
  ctx.scheduleMaxCharactersPreviewRefresh(first);
  frames.shift()();
  ctx.scheduleMaxCharactersPreviewRefresh(latest);
  first.cancel();
  frames.shift()();
  await Promise.resolve();
  assert.equal(refreshes, 0);
  state.xmlDoc = {}; // Saving replaces the XML object within the active tab.
  latest.finish();
  await Promise.resolve();
  assert.equal(refreshes, 1);

  const oldTab = createReveal();
  ctx.scheduleMaxCharactersPreviewRefresh(oldTab);
  frames.shift()();
  tabId = 'other';
  oldTab.finish();
  await Promise.resolve();
  assert.equal(refreshes, 1);

  ctx.scheduleMaxCharactersPreviewRefresh({ getAnimations: () => [] });
  frames.shift()();
  assert.equal(refreshes, 2);
});

test('Code 128 inspector validates values, opens composition, and maps magnification presets to CIFF units', async () => {
  const source = { name: 'Lot', fldType: 'FixedText', calcData: 'LOT-5' };
  const field = { name: 'Bars', fldType: 'Barcode', calcData: '1234', geom: { w: 360 },
    barcode: { code128: { mag: 250 }, quietMargin: 0 }, data: { dataType: 0, defaultValue: '1234' } };
  const state = { fields: [source, field], subImage: {}, fieldByName: new Map([['Lot', source]]) };
  const rows = new Map(), features = new Map(), measured = [];
  const parameterRows = [];
  const pickerControls = [], compositionValues = [], rowActions = [], modalEvents = [];
  const editor = { draft: false };
  let addSegment;
  let history = 0, constraints = 0;
  const input = (value, change, opts) => Object.assign(element(), { value, change, opts, addEventListener() {},
    setCustomValidity(error) { this.error = error; }, reportValidity() {} });
  const create = tag => Object.assign(element(tag), {
    addEventListener(name, handler) { this[name] = handler; },
    prepend(child) { this.children.unshift(child); },
    querySelector(selector) { return this.children.find(child => child.tag === selector); },
    querySelectorAll(selector) {
      if (selector !== 'button[data-act]') return [];
      const actions = ['up', 'down', 'del'].map(action => {
        const button = create('button'); button.dataset.act = action; return button;
      });
      rowActions.push(actions);
      return actions;
    }
  });
  const ctx = context(await engine(), ['buildCode128Props', 'appendCode128FeatureControls', 'inputCheckbox',
    'canEditCode128Data', 'getCode128SourceSegments', 'setSingleBarcodeSource', 'setCode128SourceSegments', 'synchronizeLinkedBarcodeValue',
    'measureEditableCode128', 'finishCode128Edit', 'buildCode128CompositionPanel', 'buildBarcodeSegmentPanel', 'focusBarcodeSegmentSource',
    'getDataMatrixSegmentEditPlan',
    'getCode128BarHeightWithCaption', 'getCode128FieldAxes', 'getCode128CaptionMetrics'], {
    state, document: { createElement: create }, t: key => key, inputNumber: input,
    $: id => {
      assert.equal(id, 'btnOpenDataMatrixEditor');
      return { cloneNode: deep => {
        assert.equal(deep, true);
        const button = create('button');
        button.className = 'btn btn--ghost btn--wide inspectorAction__button';
        button.appendChild(create('img'));
        button.appendChild(create('span'));
        return button;
      } };
    },
    inputText: (value, change, opts) => {
      const control = input(value, change, opts);
      if (opts?.readOnly) compositionValues.push(control);
      return control;
    },
    createMaterialSelect: (choices, value, change, opts) => {
      const control = Object.assign(input(value, change, opts), { choices });
      pickerControls.push(control);
      return control;
    },
    createPanelActionButton: (tag, label, click) => {
      const button = create(tag);
      button.textContent = label; button.addEventListener('click', click);
      if (label === 'datamatrix.addShort') addSegment = button;
      return button;
    },
    openAdvancedEditorModal: (...args) => {
      assert.equal(field.data.dataType, 5);
      modalEvents.push(args);
    },
    labeledMini: (label, node) => ({ label, node }), elDmPanel: { querySelector: () => null },
    fieldRow: (key, control) => Object.assign(element(), {key, control}),
    appendInspectorItem: (_wrap, group, row, options) => {
      _wrap.appendChild(row);
      if (_wrap.className === 'form') {
        assert.notEqual(group, 'humanReadable');
        if (group === 'barcodeFeatures') parameterRows.push(row);
      }
      const feature = row.dataset?.code128Feature;
      if (feature) {
        const control = row.querySelector('input');
        assert.equal(row.tag, 'label');
        assert.equal(control.attributes.role, 'switch');
        assert.equal(control.attributes['aria-label'], `code128.${feature}`);
        features.set(feature, control);
      }
      else if (row.className === 'code128Automatic') rows.set('autoCheckDigit', row);
      else if (row.id === 'btnOpenCode128Editor') {
        assert.equal(group, 'content');
        assert.equal(options.fullWidth, true);
        rows.set('code128.open', row);
      }
      else rows.set(row.key, row.control);
    },
    getNativeTextRenderResolution: () => ({ xRes: 0.08, yRes: 0.12 }),
    makePreviewText: f => f.data?.code128Segments
      ? f.data.code128Segments.map(segment => state.fieldByName.get(segment.srcField)?.calcData ?? segment.defaultValue).join('')
      : state.fieldByName.get(f.data?.srcField)?.calcData ?? f.calcData,
    selectCiffSourceFieldData: value => value,
    measureCode128Field: (_field, _value, barcode = _field.barcode) => ({ w: barcode.code128.bearerBox ? 750 : 700,
      h: _field.geom.h ?? 250 }),
    beginInspectorSwitchMotion: () => null,
    measureCode128Width: (value, mag, quiet, xRes) => {
      measured.push([value, mag, quiet, xRes]); return /^[ -~]+$/.test(value) ? 700 : null;
    }, pushHistory: () => history++, constrainCurrentFieldPositionsInternal: () => constraints++, renderAll() {},
    syncCustomSelectControl() {}, openNotificationModal() {}, requestAnimationFrame() {},
  });
  const inspect = () => {
    rows.clear(); features.clear(); pickerControls.length = 0; parameterRows.length = 0;
    ctx.buildCode128Props(field);
  };
  const composition = () => {
    pickerControls.length = 0; compositionValues.length = 0; rowActions.length = 0;
    const panel = ctx.buildCode128CompositionPanel(field, editor);
    const [segments] = panel.children;
    assert.equal(segments.className, 'dmSegments');
    assert.equal(segments.children[1].className, 'dmSegments__list');
    assert.ok(segments.children[1].children.every(row => row.className === 'dmSegmentItem'));
  };
  inspect();
  const mode = () => rows.get('field.type');
  assert.deepEqual(plain(mode().choices), [{ value: 'fixed', label: 'code128.literal' }, { value: 'source', label: 'code128.source' }]);
  assert.equal(mode().value, 'fixed');
  const value = rows.get('field.value');
  assert.equal(value.opts.readOnly, false);
  value.change('текст');
  assert.ok(value.error); assert.equal(history, 0); assert.equal(field.calcData, '1234');
  value.change('AB12');
  assert.equal(history, 1); assert.equal(field.calcData, 'AB12'); assert.equal(field.data.defaultValue, 'AB12');
  const magnification = rows.get('code128.magnification');
  const labels = '8.3 16.7 25.0 33.3 41.7 50.0 58.3 66.7 75.0 83.3 91.7 100.0 108.3 116.7 125.0 133.3 141.7 150.0 158.3 166.7 175.0 183.3 191.7 200.0 208.3'.split(' ');
  assert.deepEqual(Array.from(magnification.choices, option => option.label), labels);
  assert.deepEqual(Array.from(magnification.choices, option => option.value), labels.map(label => Math.round(Number(label) * 10)));
  assert.equal(magnification.value, 250);
  magnification.change('250');
  assert.equal(history, 1);
  magnification.change('500');
  assert.equal(field.barcode.code128.mag, 500); assert.equal(field.geom.w, 700);
  assert.deepEqual(measured.at(-1).slice(1), [500, 0, 0.08]);
  field.barcode.code128.mag = 375;
  inspect();
  const importedMag = rows.get('code128.magnification');
  assert.equal(importedMag.value, 375);
  assert.equal(importedMag.choices.find(option => option.value === 375).label, '37.5');
  field.barcode.code128.mag = null;
  inspect();
  assert.equal(rows.get('code128.magnification').value, 1000);
  assert.equal(field.barcode.code128.mag, null);
  mode().change('source');
  assert.deepEqual(modalEvents, [['code128', field.name]]);
  inspect();
  assert.equal(mode().value, 'source');
  mode().change('source');
  assert.equal(modalEvents.length, 1);
  assert.equal(rows.has('field.value'), false);
  assert.equal(pickerControls.length, 2, 'the inspector only contains the type and magnification pickers');
  const editorAction = rows.get('code128.open');
  assert.equal(editorAction.querySelector('span').textContent, 'code128.editComposition');
  editorAction.click();
  assert.deepEqual(modalEvents, [['code128', field.name], ['code128', field.name]]);
  assert.equal(field.calcData, 'AB12');
  composition();
  assert.equal(pickerControls.length, 0);
  const beforeDraft = history;
  addSegment.click();
  composition();
  assert.equal(addSegment.disabled, true);
  assert.equal(history, beforeDraft, 'adding an empty segment is a UI draft');
  assert.equal(pickerControls[0].value, '');
  assert.deepEqual(Array.from(pickerControls[0].choices, option => option.value), ['', 'Lot']);
  source.calcData = 'текст';
  pickerControls[0].change('Lot');
  assert.equal(pickerControls[0].value, '');
  assert.equal(field.calcData, 'AB12');
  source.calcData = 'LOT-5';
  pickerControls[0].change('Lot');
  assert.equal(field.data.srcField, 'Lot'); assert.equal(field.data.dataType, 5); assert.equal(field.calcData, 'LOT-5');
  composition();
  assert.equal(editor.draft, false);
  assert.equal(pickerControls[0].value, 'Lot');
  assert.deepEqual(Array.from(pickerControls[0].choices, option => option.value), ['Lot']);
  assert.equal(compositionValues[0].opts.readOnly, true);
  assert.equal(compositionValues[0].value, 'LOT-5');
  inspect();
  assert.equal(rows.has('field.value'), false);
  source.calcData = 'NEXT'; ctx.synchronizeLinkedBarcodeValue(field);
  assert.equal(field.calcData, 'NEXT'); assert.equal(field.data.defaultValue, 'NEXT');
  mode().change('fixed');
  assert.equal(modalEvents.length, 2);
  inspect();
  assert.equal(rows.get('field.value').value, 'NEXT');
  assert.equal(rows.get('field.value').opts.readOnly, false);
  assert.equal(field.data.srcField, null); assert.equal(field.data.dataType, 0); assert.equal(field.calcData, 'NEXT');

  state.fields = [field];
  state.fieldByName.clear();
  mode().change('source');
  inspect();
  assert.equal(rows.has('field.value'), false);
  composition();
  assert.equal(addSegment.disabled, true);
  assert.equal(pickerControls.length, 0);
  mode().change('fixed');
  inspect();
  assert.equal(rows.get('field.value').value, 'NEXT');

  const counter = { name: 'Count', fldType: 'CounterText', calcData: '37' };
  state.fields = [source, counter, field]; state.fieldByName.set(source.name, source); state.fieldByName.set(counter.name, counter);
  mode().change('source'); inspect();
  composition(); addSegment.click(); composition();
  pickerControls[0].change('Lot'); composition();
  addSegment.click(); composition();
  assert.equal(rowActions[0].find(button => button.dataset.act === 'down').disabled, true);
  assert.equal(rowActions[1].find(button => button.dataset.act === 'up').disabled, true);
  pickerControls[1].change('Count'); composition();
  assert.deepEqual(plain(field.data.code128Segments.map(segment => segment.srcField)), ['Lot', 'Count']);
  assert.equal(field.calcData, 'NEXT37');
  assert.deepEqual(compositionValues.map(control => control.value), ['NEXT', '37']);
  rowActions[1].find(button => button.dataset.act === 'up').click(); composition();
  assert.deepEqual(plain(field.data.code128Segments.map(segment => segment.srcField)), ['Count', 'Lot']);
  assert.equal(field.calcData, '37NEXT');
  source.calcData = 'UPDATED'; ctx.synchronizeLinkedBarcodeValue(field);
  assert.equal(field.calcData, '37UPDATED');
  rowActions[0].find(button => button.dataset.act === 'del').click(); composition();
  assert.equal(pickerControls[0].value, 'Lot');
  assert.equal(field.calcData, 'UPDATED');
  inspect();
  mode().change('fixed'); inspect();
  assert.equal(rows.get('field.value').value, 'UPDATED');
  rows.get('field.value').change('NEXT'); inspect();
  assert.equal(field.data.code128Segments[0].defaultValue, 'NEXT');

  field.barcode.code128.mag = 250;
  field.geom.h = 100;
  inspect();
  const beforeFeatures = history;
  const setFeature = (name, enabled) => {
    const control = features.get(name);
    control.checked = enabled;
    control.change();
    inspect();
  };
  assert.equal(features.has('checkDigit'), false);
  assert.equal(parameterRows[0].children[0].dataset.code128Feature, 'displayText');
  assert.equal(parameterRows[1], rows.get('autoCheckDigit'));
  assert.deepEqual(Array.from(rows.get('autoCheckDigit').children, node => node.textContent), ['code128.checkDigit', 'code128.automatic']);
  assert.equal(history, beforeFeatures);
  assert.equal(features.get('quietMargin').checked, false);
  assert.equal(features.get('displayText').disabled, true);
  setFeature('displayText', true);
  assert.equal(history, beforeFeatures);

  const originalGeometry = { x: 2508, y: 258, w: 7150, h: 1742 };
  Object.assign(field.geom, originalGeometry);
  field.barcode.bcH = originalGeometry.h;
  inspect();
  const beforeConstraints = constraints;
  setFeature('displayText', true);
  assert.equal(field.barcode.code128.hr.displayed, 1);
  assert.equal(field.barcode.bcH, 1584);
  assert.deepEqual(field.geom, originalGeometry);
  setFeature('displayText', false);
  assert.equal(field.barcode.code128.hr.displayed, 0);
  assert.equal(field.barcode.bcH, 1742);
  assert.deepEqual(field.geom, originalGeometry);
  assert.equal(constraints, beforeConstraints);
  setFeature('bearerBars', true);
  assert.equal(features.get('bearerBox').disabled, true);
  assert.equal(features.get('quietMargin').checked, true);
  assert.equal(features.get('quietMargin').disabled, true);
  assert.equal(field.barcode.quietMargin, 1);
  setFeature('bearerBox', true);
  assert.equal(history, beforeFeatures + 3);
  setFeature('bearerBars', false);
  assert.equal(features.get('bearerBox').disabled, false);
  assert.equal(features.get('quietMargin').disabled, false);
  setFeature('bearerBox', true);
  assert.equal(features.get('bearerBars').disabled, true);
  assert.equal(field.barcode.code128.bearerBars, 0);
  assert.equal(field.barcode.code128.bearerBox, 1);
  assert.equal(field.geom.w, 750);
  setFeature('hGauge', true);
  assert.equal(features.get('bearerBox').checked, true);
  assert.equal(features.get('quietMargin').checked, true);
  assert.equal(features.get('quietMargin').disabled, true);
  setFeature('quietMargin', false);
  assert.equal(history, beforeFeatures + 6);
  setFeature('hGauge', false);
  assert.equal(features.get('quietMargin').disabled, true);
  setFeature('bearerBox', false);
  assert.equal(features.get('quietMargin').checked, true);
  assert.equal(features.get('quietMargin').disabled, false);

  field.barcode.code128.manualEncoding = 1;
  inspect();
  assert.equal(rows.has('field.type'), false);
  assert.equal(rows.get('field.value').opts.readOnly, true);
});
