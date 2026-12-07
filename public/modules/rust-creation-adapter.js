/* Rust creation recipes; DOM controls, history, identities and view effects
 * remain here. Existing profile and geometry bridges execute their Rust rules. */
(function(root) {
  'use strict';
  if (!root.glyphRust) throw new Error('Glyph Rust field creation is not initialized.');
  const call = (method, args) => root.glyphRust.call(`editorCreation.${method}`, args);
  const controlCall = (method, args) => {
    const encoded = JSON.parse(JSON.stringify(args, (_key,value) => typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0)) ? { __glyphControlNumber: Object.is(value, -0) ? '-0' : String(value) } : value));
    return JSON.parse(JSON.stringify(call(`controls.${method}`, encoded)), (_key,value) => value && typeof value === 'object' && '__glyphControlNumber' in value ? Number(value.__glyphControlNumber) : value);
  };
  const nativeFonts = () => Boolean(root.glyphFonts?.render);
  const numeric = value => value == null ? value : Number.isFinite(Number(value)) ? Number(value) : String(Number(value));
  const position = value => value && { x: numeric(value.x), y: numeric(value.y) };
  for (const [name, kind] of [['createFixedTextField','fixed'],['createServerVariableField','server'],['createPrinterInputField','input'],['createCurrentDateField','date'],['createOffsetDateField','offset'],['createCurrentTimeField','time']]) {
    root[name] = (config = {}, offsetName) => call('factory', { config, offsetName, kind, nativeFonts: nativeFonts() });
  }
  root.getNextClarisoftFieldName = (names = []) => call('nextName', { names: Array.from(names || [], item => item?.name ?? item ?? '') });
  root.getTextFieldFontStyle = field => call('fontStyle', { field: { text: field.text } });
  root.supportsFontSizeEditing = field => call('fontSizeSupport', { field: { fldType: field?.fldType, text: field?.text } });
  root.getMultiFontSizeValue = fields => call('multiPitch', { fields: fields.map(field => ({ text: field?.text, geom: field?.geom })) });
  root.getSelectedTextFieldPresets = () => call('selectedPresets', { presets: TEXT_FIELD_PRESETS,
    checkboxes: getTextFieldPresetCheckboxes().map(checkbox => ({ checked: checkbox.checked, disabled: checkbox.disabled, id: checkbox.dataset.textPreset })) }).map(index => TEXT_FIELD_PRESETS[index]);
  root.createTextFieldFromPreset = (preset, value, stackIndex, target = null) => {
    const field = call('textPreset', { preset, value, stackIndex, position: target, specs: DM_HELPER_SPECS, nativeFonts: nativeFonts() });
    root.applyNewFieldPlacementToGeom(field.geom, { x: field.geom.x, y: field.geom.y }, field);
    return field;
  };
  root.applyNewFieldPlacementToGeom = (geom, target, field = null) => {
    const requested = call('placement', { geom, position: position(target), hasField: Boolean(field), snap: Boolean(elToggleSnap?.checked),
      snapMm: SNAP_MM, width: getCanvasInternalWidth(), height: getCanvasInternalHeight() });
    if (requested) Object.assign(geom, field ? constrainFieldPositionInternal(field, requested.x, requested.y) : requested);
    return geom;
  };
  root.addSelectedTextFieldPresets = () => {
    const resolved = root.getSelectedTextFieldPresets().map(preset => ({ preset, value: resolveTextFieldPresetValue(preset) }));
    if (!call('selectionReady', { resolved, existingNames: Array.from(state.fieldByName.keys()) })) { syncTextFieldModalControls(); return false; }
    closeTextFieldModal(); beginCanvasPlacement({ kind: 'textPresets', resolved, toolButtonId: 'addFixedText' }); return true;
  };
  root.addResolvedTextFieldPresetsAt = (resolved, target) => {
    const plan = call('batch', { resolved, position: target, height: getCanvasInternalHeight(), existingNames: Array.from(state.fieldByName.keys()) });
    if (!plan.indices.length) return false;
    pushHistory();
    const fields = plan.indices.map((index, stackIndex) => root.createTextFieldFromPreset(resolved[index].preset, resolved[index].value, stackIndex, plan.position));
    for (const field of fields) { state.fields.push(field); state.fieldByName.set(field.name, field); }
    const names = fields.map(field => field.name); setSelectedNames(names, names[names.length - 1]);
    activateInspectorTab('object'); renderAll();
    appLogger.action('TEXT_PRESET_FIELDS_ADDED', 'Группа готовых текстовых полей добавлена в шаблон.', { count: fields.length,
      fields: fields.map(field => ({ name: field.name, type: field.fldType, printed: !!field.printed, geometry: { ...field.geom } })) });
    appLogger.state('APPLICATION_STATE_AFTER_FIELDS_ADDED', 'Состояние после добавления готовых текстовых полей.'); return true;
  };
  root.commitCanvasPlacement = (request, target) => {
    const kind = call('commitKind', { request, hasPosition: Boolean(target) });
    if (kind === 'field') { root.addField(request.fldType, { ...(request.options || {}), position: target }); return true; }
    if (kind === 'textPresets') return root.addResolvedTextFieldPresetsAt(request.resolved, target);
    return false;
  };
  root.addField = (fldType, options = {}) => {
    if (fldType === "Barcode" && options.barcodeType === "Code128") options = getCode128CreationOptions(options);
    if (fldType === "Barcode" && options.barcodeType === "QR") {
      options = getQrCreationOptions(options);
      if (!options) { openNotificationModal(t("qr.invalid")); return; }
    }
    const preflight = call('preflight', { fldType, options, hasDocument: Boolean(state.xmlDoc) });
    if (preflight.documentRequired) { openNotificationModal(t('dialog.notification.openFileFirst')); return; }
    if (preflight.composition && !ensureDataMatrixCompositionCompatible(null, preflight.composition)) return;
    pushHistory();
    const insertionIndex = state.fields.length;
    const plan = call('create', { fldType, options, existingNames: state.fields.map(field => field.name), nativeFonts: nativeFonts() });
    const field = plan.field;
    if (plan.createOffset) ensureCalculatedDateOffset(field, { createNew: true });
    if (plan.composition) {
      if (!applyDmComposition(field, plan.composition, { purgeDisallowedFields: false, notifyOnConflict: false })) { history.undo.pop(); updateUndoRedoButtons(); return; }
      for (const helper of plan.helpers) configureDataMatrixUserField(...helper);
      synchronizeDataMatrixEditorState(field); syncDataMatrixGeomToModuleSize(field); updateDataMatrixBcHFromSettings(field);
    }
    root.applyNewFieldPlacementToGeom(field.geom, options.position, field);
    state.fields.splice(insertionIndex, 0, field); state.fieldByName.set(field.name, field);
    if (plan.composition) synchronizeDataMatrixEditorState(field);
    selectField(field.name); renderAll();
    appLogger.action('FIELD_ADDED', 'Новое поле добавлено в шаблон.', call('audit', { field: { name: field.name, fldType: field.fldType, printed: field.printed, geom: field.geom, orientation: field.orientation, barcode: field.barcode }, position: options.position || null, count: state.fields.length }));
    appLogger.state('APPLICATION_STATE_AFTER_FIELD_ADDED', 'Состояние после добавления поля.', { fieldName: field.name });
  };
  root.inputNumber = (value, onChange, opts = {}) => {
    const input = document.createElement('input'); input.className = 'input'; input.type = 'number'; input.step = String(opts.step ?? 0.01);
    if (opts.min != null) input.min = String(opts.min); if (opts.max != null) input.max = String(opts.max); input.value = String(value ?? 0);
    let last = null;
    const emit = commit => {
      const result = controlCall('numberInput', { raw: input.value, initial: value, options: opts, last, commit });
      if (result.emit) last = result.value;
      if ('display' in result) input.value = result.display;
      if (result.emit) onChange(result.value);
    };
    if (opts.live) input.addEventListener('input', () => emit(false));
    input.addEventListener('change', () => emit(true)); scheduleEnhanceNumberControl(input); return input;
  };
  root.inputMaxCharacters = (value, onChange, max = MAX_CIFF_CHARACTERS) => {
    let current = value;
    const input = inputText(controlCall('maxCharacters', { initial: current, initialize: true }), raw => {
      const result = controlCall('maxCharacters', { initial: current, raw, max });
      input.value = result.display;
      if (result.accepted) {
        current = result.value;
        onChange(current);
      }
    }, { type: 'number' });
    input.min = '1';
    input.max = String(max);
    input.step = '1';
    input.inputMode = 'numeric';
    return input;
  };
  const fontModels = fields => fields.map(field => ({ fldType: field.fldType, text: field.text, geom: field.geom }));
  root.createMultiFontSizeInput = fields => {
    const current = root.getMultiFontSizeValue(fields);
    let last = current.mixed ? null : current.value;
    const input = root.inputNumber(current.value ?? 1, value => {
      const next = controlCall('pitchEdit', { value, last, fields: fontModels(fields) });
      if (next == null) return;
      last = next; input.value = String(next); pushHistory(); fields.forEach(field => applyTextPitchChange(field, next)); renderObjects(); renderUI();
    }, { step: 1, integer: true, min: 1, live: true });
    input.value = current.mixed || current.value == null ? '' : String(current.value); if (current.mixed) input.placeholder = t('common.mixed'); return input;
  };
  root.createMultiXMagInput = fields => {
    const current = controlCall('xMag', { initialize: true, fields: fontModels(fields) }); let started = false;
    const input = root.inputNumber(current.value, value => {
      const next = controlCall('xMag', { value, fields: fontModels(fields) }); if (next == null) return;
      if (!started) { pushHistory(); started = true; }
      fields.forEach(field => { field.text.xMag = next; if (root.glyphFonts?.render) field._nativeTextGeometryDirty = true; }); renderObjects(); renderUI();
    }, { step: 1, integer: true, min: X_MAG_MIN, max: X_MAG_MAX, live: true });
    input.value = current.mixed ? '' : String(current.value); if (current.mixed) input.placeholder = t('common.mixed');
    input.addEventListener('change', () => { started = false; }); input.addEventListener('blur', () => { started = false; }); return input;
  };
  root.applyTextFontChange = (fields, change) => {
    const plan = controlCall('fontChange', { fields: fields.map(field => ({ fldType: field.fldType, text: field.text, face: supportsFontSizeEditing(field) ? getEffectiveTextFontFamily(field) : null })), change, nativeFonts: nativeFonts() });
    if (!plan.changed) return false;
    pushHistory();
    for (const item of plan.targets) {
      const field = fields[item.index]; if (item.fontDirty) field._nativeTextFontDirty = true;
      Object.assign(field.text, change); const pitch = field.text.pitch; applyTextPitchChange(field, getEffectiveTextPitch(field, 13)); field.text.pitch = pitch;
    }
    if (state.subImage) state.subImage.usedSizeDirty = true; renderObjects(); renderUI(); renderSelectionPanels(); return true;
  };
  root.GLYPH_RUST_CREATION_INSTALLED = true;
})(globalThis);
