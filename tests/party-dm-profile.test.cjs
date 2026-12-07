const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadPartyProfileApi() {
  const notifications = [];
  const context = {
    console,
    document: { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null },
    window: { clearInterval: () => {}, setInterval: () => 0 },
    mmToInternal: (value) => Math.round(Number(value) * 100),
    internalToMm: (value) => Number(value) / 100,
    getCanvasInternalWidth: () => 5333,
    getCanvasInternalHeight: () => 7500,
    findHiddenFieldEditingPlacementInternal: (field, occupied) => ({ ...field.geom, x: 5500, y: occupied.length * 500 }),
    guessDataType: (type) => type === 'Barcode' ? 5 : 0,
    normalizeOrientation: (value) => [0, 90, 180, 270].includes(Number(value)) ? Number(value) : 0,
    t: (key) => key,
    openNotificationModal: (...args) => notifications.push(args),
    refreshFieldCanvasPreview: () => {},
  };
  context.globalThis = context;
  vm.createContext(context);
  for (const filename of ['00-core.js', 'clst/tag-data.js', 'clst/calculated-data.js', '30-rendering.js', '40-editor.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public/modules', filename), 'utf8'), context, { filename });
  }
  vm.runInContext('findHiddenFieldEditingPlacementInternal = (field, occupied) => ({ ...field.geom, x: 5500, y: occupied.length * 500 });', context);
  const api = vm.runInContext(`({ state, DM_PROFILES, DM_COMPOSITIONS, DM_HELPER_SPECS, FIELD_CATALOG,
    getPartyCodeComposition, getDataMatrixFieldComposition, getDataMatrixComposition,
    createBaseField, createFixedTextField, createServerVariableField,
    applyDmProfile, applyDmComposition, applyDataMatrixProfileSettings, validateDmProfile,
    ensureDataMatrixCompositionCompatible, configureDataMatrixUserField,
    getDataMatrixProfileOptions, getDataMatrixProfileLabel, getDataMatrixAppliedProfileId,
    getDataMatrixProfileErrors, setEditableTextFieldValue, applyFixedTextEntryMode, synchronizeDataMatrixEditorState })`, context);
  return { ...api, notifications };
}

function createParty(api, withBoxCounter = false, legacy = false, name = 'Field00', gtinFieldName = 'GTIN2', withWeight = false) {
  const profile = api.getPartyCodeComposition(withBoxCounter, gtinFieldName, withWeight);
  const helpers = profile.requiredSegments.map((source) => {
    const spec = profile.helperSpecs[source];
    return (spec.mode === 'user' ? api.createServerVariableField : api.createFixedTextField)({
      name: legacy && source === 'C4' ? 'C5' : source,
      value: spec.defaultValue, maxChars: spec.maxChars, pitch: spec.pitch, printed: false,
    });
  });
  const barcode = api.createBaseField({ name, fldType: 'Barcode', barcode: { quietMargin: 0,
    dataMatrix: { symbolSize: '22X22', moduleSize: 0.42, segments: helpers.map((field, index) => ({
      index, srcField: field.name, defaultValue: field.data.defaultValue, dataType: 5,
    })) } } });
  api.state.fields = [barcode, ...helpers];
  api.state.fieldByName = new Map(api.state.fields.map((field) => [field.name, field]));
  api.synchronizeDataMatrixEditorState(barcode);
  return { barcode, helpers };
}

test('party recipes are independent of symbol dimensions and preserve standard marking constants', () => {
  const api = loadPartyProfileApi();
  assert.deepEqual(Array.from(api.getPartyCodeComposition().requiredSegments), ['C1', 'GTIN2', 'C2', 'PRODUCT_DATE', 'C3', 'SN']);
  assert.deepEqual(Array.from(api.getPartyCodeComposition(true).requiredSegments), ['C1', 'GTIN2', 'C2', 'PRODUCT_DATE', 'C3', 'SN', 'C4', 'BOX_COUNTER']);
  assert.equal(api.DM_COMPOSITIONS.short.fixedFields.C2, '21');
  assert.equal(api.DM_COMPOSITIONS.short.fixedFields.C3, '~d02993');
  assert.equal(api.DM_COMPOSITIONS.long.fixedFields.C4, '~d02992');
  assert.equal(api.DM_HELPER_SPECS.SN.maxChars, 6);
  assert.equal(api.getDataMatrixComposition('36X36'), 'long');
  const { barcode } = createParty(api);
  assert.equal(api.getDataMatrixFieldComposition(barcode, '36X36'), 'party');
});

for (const gtinFieldName of ['GTIN2', 'GTIN']) {
for (const withBoxCounter of [false, true]) {
  test(`changing party ${gtinFieldName} ${withBoxCounter ? 'with box counter' : 'without counter'} symbol keeps sources and user input limits`, () => {
    const api = loadPartyProfileApi();
    const { barcode, helpers } = createParty(api, withBoxCounter, false, 'Field00', gtinFieldName);
    const sourcesBefore = JSON.stringify(barcode.barcode.dataMatrix.segments);
    const helpersBefore = JSON.stringify(helpers);
    assert.equal(api.applyDataMatrixProfileSettings(barcode, '36X36'), true);
    assert.equal(barcode.barcode.dataMatrix.symbolSize, '36X36');
    assert.equal(JSON.stringify(barcode.barcode.dataMatrix.segments), sourcesBefore);
    assert.equal(JSON.stringify(helpers), helpersBefore);
    assert.equal(api.state.fieldByName.get('SN').data.maxChars, null);
    assert.equal(api.state.fieldByName.get('PRODUCT_DATE').data.maxChars, 6);
    assert.equal(api.state.fieldByName.has('KRIPTO'), false);
    assert.equal(api.state.fieldByName.has(gtinFieldName === 'GTIN' ? 'GTIN2' : 'GTIN'), false);
    assert.deepEqual(Array.from(api.validateDmProfile(barcode, '36X36')), []);
    if (withBoxCounter) assert.equal(api.state.fieldByName.get('BOX_COUNTER').data.maxChars, 5);
  });
}
}

test('reapplying the party composition preserves the selected GTIN source and marking constants', () => {
  for (const withBoxCounter of [false, true]) {
    const api = loadPartyProfileApi();
    const { barcode } = createParty(api, withBoxCounter, false, 'Field00', 'GTIN');
    const order = Array.from(barcode.barcode.dataMatrix.segments, segment => segment.srcField);
    const composition = withBoxCounter ? 'party-box' : 'party';
    assert.equal(api.getDataMatrixFieldComposition(barcode), composition);
    assert.equal(api.applyDmComposition(barcode, composition), true);
    assert.deepEqual(Array.from(barcode.barcode.dataMatrix.segments, segment => segment.srcField), order);
    assert.equal(api.state.fieldByName.has('GTIN2'), false);
    assert.equal(api.state.fieldByName.get('GTIN').data.maxChars, 14);
    assert.deepEqual(Array.from(api.validateDmProfile(barcode, '22X22')), []);
    assert.equal(api.DM_COMPOSITIONS.short.fixedFields.C2, '21');
    assert.equal(api.DM_COMPOSITIONS.short.fixedFields.C3, '~d02993');
  }
});

test('a marking code with an added production date retains its marking composition', () => {
  const api = loadPartyProfileApi();
  for (const [symbolSize, composition] of [['22X22', 'short'], ['36X36', 'long']]) {
    const sources = [...api.DM_COMPOSITIONS[composition].requiredSegments, 'PRODUCT_DATE'];
    const barcode = api.createBaseField({ name: 'Field00', fldType: 'Barcode', barcode: { dataMatrix: {
      symbolSize, segments: sources.map(srcField => ({ srcField })),
    } } });
    assert.equal(api.getDataMatrixFieldComposition(barcode), composition);
  }
});

test('imported Party C5 reference is accepted and remains unchanged when applying a symbol profile', () => {
  const api = loadPartyProfileApi();
  const { barcode } = createParty(api, true, true, 'C4');
  const before = JSON.stringify(api.state.fields);
  assert.deepEqual(Array.from(api.validateDmProfile(barcode, '22X22')), []);
  assert.equal(api.applyDmProfile(barcode, '36X36'), true);
  barcode.barcode.dataMatrix.symbolSize = '22X22';
  assert.equal(JSON.stringify(api.state.fields), before);
  assert.equal(barcode.barcode.dataMatrix.segments[6].srcField, 'C5');
});

test('editing or reconfiguring party SN keeps it unlimited and does not convert BOX_COUNTER into CounterText', () => {
  const api = loadPartyProfileApi();
  const { barcode } = createParty(api, true);
  const serial = api.state.fieldByName.get('SN');
  api.setEditableTextFieldValue(serial, 'AB12345678901234567890');
  api.applyFixedTextEntryMode(serial, 'user');
  assert.equal(serial.data.fixedLen, false, 'unlimited input must not become FixedLen=0');
  api.configureDataMatrixUserField('SN', '000000', 6);
  assert.equal(serial.data.maxChars, null);
  assert.equal(serial.data.editorMaxChars, null);
  assert.equal(serial.data.userEnterData, 'AB12345678901234567890');
  assert.equal(serial.data.fixedLen, false);
  assert.equal(api.state.fieldByName.get('BOX_COUNTER').fldType, 'FixedText');
  assert.equal(api.state.fieldByName.get('BOX_COUNTER').data.textEntryMode, 'user');
  assert.deepEqual(Array.from(api.validateDmProfile(barcode, '22X22')), []);
});

test('explicit party recipe creates missing helper fields with its own lengths and fixed values', () => {
  const api = loadPartyProfileApi();
  const barcode = api.createBaseField({ name: 'Field00', fldType: 'Barcode', barcode: { dataMatrix: {
    symbolSize: '22X22', segments: [], moduleSize: 0.42,
  } } });
  api.state.fields = [barcode];
  api.state.fieldByName = new Map([[barcode.name, barcode]]);
  assert.equal(api.applyDmComposition(barcode, 'party-box'), true);
  assert.equal(api.state.fieldByName.get('SN').data.maxChars, null);
  assert.equal(api.state.fieldByName.get('SN').data.defaultValue, '000000');
  assert.equal(api.state.fieldByName.get('SN').data.fixedLen, false);
  assert.equal(api.state.fieldByName.get('GTIN2').data.maxChars, 14);
  assert.equal(api.state.fieldByName.get('PRODUCT_DATE').data.maxChars, 6);
  assert.equal(api.state.fieldByName.get('BOX_COUNTER').data.maxChars, 5);
  assert.equal(api.state.fieldByName.get('C4').data.maxChars, 2);
  assert.equal(api.state.fieldByName.get('C4').data.defaultValue, '21');
  assert.equal(api.state.fieldByName.get('C2').data.defaultValue, '11');
  assert.equal(api.state.fieldByName.get('C2').data.maxChars, 2);
  assert.equal(api.state.fieldByName.get('C3').data.defaultValue, '10');
  assert.equal(api.state.fieldByName.get('C3').data.maxChars, 2);
  assert.deepEqual(Array.from(api.validateDmProfile(barcode, '22X22')), []);
});

test('party variants may share helpers, but conflicting marking recipes are rejected before mutation', () => {
  const api = loadPartyProfileApi();
  const { barcode } = createParty(api, true);
  const normal = api.createBaseField({ name: 'Field01', fldType: 'Barcode', barcode: { dataMatrix: {
    symbolSize: '36X36', segments: barcode.barcode.dataMatrix.segments.slice(0, 6).map((segment) => ({ ...segment })),
  } } });
  api.state.fields.push(normal);
  api.state.fieldByName.set(normal.name, normal);
  assert.equal(api.ensureDataMatrixCompositionCompatible(barcode, 'party-box'), true);
  assert.equal(api.ensureDataMatrixCompositionCompatible(normal, 'party'), true);
  const before = JSON.stringify(api.state.fields);
  assert.equal(api.applyDmComposition(barcode, 'short', { notifyOnConflict: false }), false);
  assert.equal(JSON.stringify(api.state.fields), before);
  assert.equal(api.ensureDataMatrixCompositionCompatible(null, 'long', { notifyOnConflict: false }), false);
});

test('a previous party recipe with C3=11 and C2=10 stays valid and unchanged on symbol resize', () => {
  const api = loadPartyProfileApi();
  const { barcode, helpers } = createParty(api, true);
  const previousName = name => name === 'C2' ? 'C3' : name === 'C3' ? 'C2' : name;
  helpers.forEach(field => { field.name = previousName(field.name); });
  barcode.barcode.dataMatrix.segments.forEach(segment => { segment.srcField = previousName(segment.srcField); });
  api.state.fieldByName = new Map(api.state.fields.map(field => [field.name, field]));
  api.state.fieldByName.get('C3').data.maxChars = 7;
  const serial = api.state.fieldByName.get('SN');
  serial.data.maxChars = 12;
  serial.data.fixedLen = true;
  serial.data.defaultValue = serial.data.userEnterData = serial.calcData = '0000000000';
  api.synchronizeDataMatrixEditorState(barcode);
  const beforeHelpers = JSON.stringify(helpers);
  const beforeSegments = JSON.stringify(barcode.barcode.dataMatrix.segments);
  assert.deepEqual(Array.from(api.validateDmProfile(barcode, '22X22')), []);
  assert.equal(api.applyDataMatrixProfileSettings(barcode, '36X36'), true);
  assert.equal(JSON.stringify(helpers), beforeHelpers);
  assert.equal(JSON.stringify(barcode.barcode.dataMatrix.segments), beforeSegments);
  assert.deepEqual(Array.from(api.validateDmProfile(barcode, '36X36')), []);
});

for (const box of [false, true]) test(`weighted party keeps its recipe when resizing and reapplying (box=${box})`, () => {
  const api = loadPartyProfileApi();
  const { barcode, helpers } = createParty(api, box, false, 'Field00', 'GTIN2', true);
  const before = JSON.stringify(helpers);
  const order = Array.from(barcode.barcode.dataMatrix.segments, segment => segment.srcField);
  assert.equal(api.applyDataMatrixProfileSettings(barcode, '36X36'), true);
  assert.equal(JSON.stringify(helpers), before);
  assert.equal(api.applyDmComposition(barcode, box ? 'party-box' : 'party'), true);
  assert.deepEqual(Array.from(barcode.barcode.dataMatrix.segments, segment => segment.srcField), order);
  assert.equal(api.state.fieldByName.get('C5').data.defaultValue, '3101');
  assert.equal(api.state.fieldByName.get('WEIGHT').data.maxChars, 6);
  assert.deepEqual(Array.from(api.validateDmProfile(barcode, '36X36')), []);
});

test('profile menu offers four dimensions and all eight party variants', () => {
  const api = loadPartyProfileApi();
  const options = Array.from(api.getDataMatrixProfileOptions());
  assert.equal(options.length, 13);
  assert.equal(new Set(options.map(option => option.value)).size, 13);
  assert.deepEqual(options.slice(1, 5).map(option => option.value), ['20X20', '22X22', '24X24', '36X36']);
  assert.equal(Object.values(api.DM_PROFILES).filter(profile => profile.partyCode).length, 8);
});

for (const gtin of ['GTIN2', 'GTIN']) for (const weight of [false, true]) for (const box of [false, true]) {
  const id = `party${weight ? '-weight' : ''}${box ? '-box' : ''}-${gtin.toLowerCase()}`;
  test(`${id} converts marking helpers to the selected party recipe`, () => {
    const api = loadPartyProfileApi();
    const barcode = api.createBaseField({ name: 'Field00', fldType: 'Barcode', barcode: { dataMatrix: {
      symbolSize: '36X36', segments: [], moduleSize: 0.5,
    } } });
    api.state.fields = [barcode];
    api.state.fieldByName = new Map([[barcode.name, barcode]]);
    assert.equal(api.applyDataMatrixProfileSettings(barcode, '36X36'), true);
    const serial = api.state.fieldByName.get('SN');
    api.setEditableTextFieldValue(serial, 'ABC12345678901234567890');
    assert.equal(api.applyDataMatrixProfileSettings(barcode, id), true);
    assert.equal(barcode.barcode.dataMatrix.symbolSize, weight ? '24X24' : '22X22');
    const recipe = api.getPartyCodeComposition(box, gtin, weight);
    assert.deepEqual(Array.from(barcode.barcode.dataMatrix.segments, segment => segment.srcField), Array.from(recipe.requiredSegments));
    for (const name of recipe.requiredSegments) {
      const field = api.state.fieldByName.get(name);
      const spec = recipe.helperSpecs[name];
      assert.equal(field.fldType, 'FixedText', name);
      assert.equal(field.data.maxChars, spec.maxChars, name);
      assert.equal(field.data.textEntryMode, spec.mode, name);
      assert.equal(field.data.hasVarText, spec.mode === 'user', name);
      assert.equal(field.data.fixedLen, spec.mode === 'user' && spec.maxChars != null, name);
      if (spec.mode === 'fixed') assert.equal(field.data.defaultValue, spec.defaultValue, name);
    }
    assert.equal(serial.data.userEnterData, 'ABC12345678901234567890');
    assert.deepEqual(Array.from(api.validateDmProfile(barcode, barcode.barcode.dataMatrix.symbolSize)), []);
  });
}

test('explicit party profiles can remove weight and counter and change GTIN source', () => {
  const api = loadPartyProfileApi();
  const { barcode } = createParty(api, true, false, 'Field00', 'GTIN', true);
  assert.equal(api.applyDataMatrixProfileSettings(barcode, 'party-gtin2'), true);
  assert.deepEqual(Array.from(barcode.barcode.dataMatrix.segments, segment => segment.srcField), ['C1', 'GTIN2', 'C2', 'PRODUCT_DATE', 'C3', 'SN']);
  assert.equal(api.state.fieldByName.get('WEIGHT').data.maxChars, 6, 'Unused source data is retained');
  assert.equal(barcode.barcode.dataMatrix.symbolSize, '22X22');
});

for (const symbol of ['20X20', '24X24']) test(`${symbol} changes party dimensions without migrating imported helpers`, () => {
  const api = loadPartyProfileApi();
  const { barcode, helpers } = createParty(api, true, false, 'Field00', 'GTIN', true);
  api.state.fieldByName.get('C5').data.defaultValue = '3103';
  api.synchronizeDataMatrixEditorState(barcode);
  const previousHelpers = JSON.stringify(helpers);
  const previousSegments = JSON.stringify(barcode.barcode.dataMatrix.segments);
  assert.equal(api.applyDataMatrixProfileSettings(barcode, symbol), true);
  assert.equal(barcode.barcode.dataMatrix.symbolSize, symbol);
  assert.equal(JSON.stringify(helpers), previousHelpers);
  assert.equal(JSON.stringify(barcode.barcode.dataMatrix.segments), previousSegments);
});

test('explicit party profile rejects a barcode occupying a required helper name without mutation', () => {
  const api = loadPartyProfileApi();
  const { barcode } = createParty(api, true, true, 'C4');
  const before = JSON.stringify(api.state.fields);
  assert.equal(api.applyDataMatrixProfileSettings(barcode, 'party-box-gtin2'), false);
  assert.equal(JSON.stringify(api.state.fields), before);
  assert.equal(api.notifications.length, 1);
});

test('explicit party profile cannot rewrite incompatible helpers shared by another party code', () => {
  const api = loadPartyProfileApi();
  const { barcode } = createParty(api, true);
  api.state.fieldByName.get('SN').data.maxChars = 12;
  const other = api.createBaseField({ name: 'Field01', fldType: 'Barcode', barcode: { dataMatrix: {
    symbolSize: '22X22', segments: barcode.barcode.dataMatrix.segments.map(segment => ({ ...segment })),
  } } });
  api.state.fields.push(other);
  api.state.fieldByName.set(other.name, other);
  const before = JSON.stringify(api.state.fields);
  assert.equal(api.applyDataMatrixProfileSettings(barcode, 'party-weight-box-gtin2'), false);
  assert.equal(JSON.stringify(api.state.fields), before);
  assert.equal(api.notifications.length, 1);
});

for (const gtin of ['GTIN2', 'GTIN']) for (const weight of [false, true]) for (const box of [false, true]) {
  test(`recognizes saved party profile ${gtin} weight=${weight} box=${box} without modifying fields`, () => {
    const api = loadPartyProfileApi();
    const { barcode } = createParty(api, box, false, 'Field00', gtin, weight);
    barcode.barcode.dataMatrix.symbolSize = weight ? '24X24' : '22X22';
    const before = JSON.stringify(api.state.fields);
    const id = `party${weight ? '-weight' : ''}${box ? '-box' : ''}-${gtin.toLowerCase()}`;
    assert.equal(api.getDataMatrixAppliedProfileId(barcode), id);
    assert.deepEqual(Array.from(api.getDataMatrixProfileErrors(barcode, id)), []);
    assert.equal(JSON.stringify(api.state.fields), before);
  });
}

test('remembered dimension profile takes precedence over an equally matching party recipe', () => {
  const api = loadPartyProfileApi();
  const { barcode } = createParty(api);
  barcode.barcode.dataMatrix.appliedProfileId = '22X22';
  assert.equal(api.getDataMatrixAppliedProfileId(barcode), '22X22');
  assert.equal(api.getDataMatrixProfileLabel('22X22'), '22X22');
  assert.deepEqual(Array.from(api.getDataMatrixProfileErrors(barcode, '22X22')), []);
});

test('remembered profile is retained while segment order, helper limits or dimensions no longer match', () => {
  const api = loadPartyProfileApi();
  const { barcode } = createParty(api, true, false, 'Field00', 'GTIN2', true);
  const dm = barcode.barcode.dataMatrix;
  dm.symbolSize = '24X24';
  dm.appliedProfileId = 'party-weight-box-gtin2';
  const checkMismatch = () => {
    assert.equal(api.getDataMatrixAppliedProfileId(barcode), dm.appliedProfileId);
    assert.ok(api.getDataMatrixProfileErrors(barcode, dm.appliedProfileId).length > 0);
  };
  [dm.segments[2], dm.segments[3]] = [dm.segments[3], dm.segments[2]];
  api.synchronizeDataMatrixEditorState(barcode);
  checkMismatch();
  [dm.segments[2], dm.segments[3]] = [dm.segments[3], dm.segments[2]];
  api.synchronizeDataMatrixEditorState(barcode);
  api.state.fieldByName.get('WEIGHT').data.maxChars = 7;
  checkMismatch();
  api.state.fieldByName.get('WEIGHT').data.maxChars = 6;
  dm.symbolSize = '20X20';
  checkMismatch();
  dm.symbolSize = '24X24';
  assert.deepEqual(Array.from(api.getDataMatrixProfileErrors(barcode, dm.appliedProfileId)), []);
});

test('each barcode retains its own profile identity and unrecognized data does not claim a matching profile', () => {
  const api = loadPartyProfileApi();
  const { barcode } = createParty(api);
  const other = api.createBaseField({ name: 'Field01', fldType: 'Barcode', barcode: { dataMatrix: {
    symbolSize: '22X22', segments: barcode.barcode.dataMatrix.segments.map(segment => ({ ...segment })),
    appliedProfileId: 'party-gtin2',
  } } });
  barcode.barcode.dataMatrix.appliedProfileId = '22X22';
  assert.equal(api.getDataMatrixAppliedProfileId(barcode), '22X22');
  assert.equal(api.getDataMatrixAppliedProfileId(other), 'party-gtin2');
  delete other.barcode.dataMatrix.appliedProfileId;
  other.barcode.dataMatrix.segments = [];
  assert.equal(api.getDataMatrixAppliedProfileId(other), '');
});
