/* Host identity/state and canvas operations; graph and sample rules are Rust. */
(function(root) {
  'use strict';
  if (!root.glyphRust) throw new Error('Glyph Rust editor support is not initialized.');
  const call = (namespace, method, args) => (root.glyphRust.callUtf16 || root.glyphRust.call)(`${namespace}.${method}`, args);
  const snapshot = field => {
    const { name, fldType, printed, geom, orientation, ln, calcData, data, text, barcode, loggedField, graphic, block } = field;
    return { name, fldType, printed, geom, orientation, ln, calcData, data, text, barcode, loggedField, ...(graphic ? { graphic } : {}), ...(block ? { block } : {}) };
  };
  const lookup = (project = snapshot) => Array.from(state.fieldByName, ([name, field]) => [name, project(field)]);
  const fromUnits = units => {
    let value = '';
    for (let i = 0; i < units.length; i += 8192) value += String.fromCharCode(...units.slice(i, i + 8192));
    return value;
  };
  const toUnits = value => Array.from({ length: value.length }, (_, index) => value.charCodeAt(index));
  // Numeric unit arrays returned by describe/padding cannot be decoded by the
  // name transport. Supply their original BSTR input separately from names.
  // Empty strings remain empty: changing them to an object would alter the
  // stored-value fallback's JavaScript truthiness.
  const textUnits = value => typeof value === 'string' && value !== '' ? { units: toUnits(value) } : value;
  const testDataSnapshot = field => {
    if (/^(?:Static|Embedded)Graphic$/.test(field?.fldType || '')) return { name: field.name, fldType: field.fldType, data: {} };
    const model = snapshot(field);
    return { ...model, calcData: textUnits(model.calcData), data: { ...model.data,
      defaultValue: textUnits(model.data?.defaultValue), userEnterData: textUnits(model.data?.userEnterData),
      mask: textUnits(model.data?.mask), padChar: textUnits(model.data?.padChar), fixedLenPadChar: textUnits(model.data?.fixedLenPadChar),
    } };
  };
  root.getObjectSetEditorState = () => call('objectSets', 'state', { hasDocument: Boolean(state.xmlDoc), selected: getSelectedNames() });
  root.isSupportedObjectSetField = field => call('objectSets', 'supported', { field: field && snapshot(field) });
  root.mapObjectSetNames = (incoming, existing) => new Map(call('objectSets', 'mapNames', { incoming: Array.from(incoming), existing: Array.from(existing) }));
  root.captureObjectSet = () => call('objectSets', 'capture', {
    hasDocument: Boolean(state.xmlDoc), selected: getSelectedNames(), fields: state.fields.map(snapshot), lookup: lookup(), offsets: state.dateOffsets,
  });
  root.insertObjectSet = data => {
    let model = call('objectSets', 'prepareInsert', { hasDocument: Boolean(state.xmlDoc), data,
      existingFieldCount: state.fields.length, existingFieldNames: Array.from(state.fieldByName.keys()), existingOffsetNames: state.dateOffsets.map(offset => offset.name) });
    const area = getPrintableAreaBoundsInternal();
    const delta = constrainFieldsMovementDeltaInternal(model.fields, 0, 0, area, { forceFreshTextBounds: true });
    model = call('objectSets', 'placeInsert', { model, delta });
    const bounds = getFieldsRenderedUnionInternal(model.fields, new Date(), { forceFresh: true });
    call('objectSets', 'verifyInsert', { bounds, area });
    pushHistory();
    state.fields.push(...model.fields);
    for (const field of model.fields) state.fieldByName.set(field.name, field);
    state.dateOffsets.push(...model.offsets);
    Object.assign(state, model.flags);
    setSelectedNames(model.selected);
    renderAll();
  };
  root.getTestDataFieldKind = field => call('testData', 'kind', { field: testDataSnapshot(field) });
  root.getTemplateTestData = () => {
    if (!state.xmlDoc) return null;
    const model = call('testData', 'describe', { fields: state.fields.map(testDataSnapshot) });
    const fields = model.fields.map(({ valueUnits, ...field }) => ({ ...field, value: fromUnits(valueUnits) }));
    const draft = templateTestData?.document === state.xmlDoc ? templateTestData.draft : null;
    return { document: state.xmlDoc, dateTime: model.dateTime, fields, draft };
  };
  root.setTemplateTestData = draft => {
    if (draft == null) {
      if (!templateTestData) return;
      templateTestData = null;
      refreshTestDataCanvas();
      return;
    }
    if (!state.xmlDoc || draft.document !== state.xmlDoc) return;
    const date = new Date(draft.date), validDate = Number.isFinite(date.getTime());
    const inputs = Array.from(draft.values);
    const result = call('testData', 'values', { lookup: lookup(testDataSnapshot), validDate,
      inputs: inputs.map(([name, input]) => ({ name, isString: typeof input === 'string', value: typeof input === 'string' ? { units: toUnits(input) } : null })) });
    if (!result.active) return root.setTemplateTestData(null);
    const values = new Map(result.values.map(([name, units]) => [name, fromUnits(units)]));
    templateTestData = { document: state.xmlDoc, date: validDate ? date : null, values,
      draft: { date: validDate ? draft.date : '', values: result.acceptedIndices.map(index => inputs[index]) } };
    refreshTestDataCanvas();
  };
  root.GLYPH_RUST_EDITOR_SUPPORT_INSTALLED = true;
})(globalThis);
