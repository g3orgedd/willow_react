/* Preserve field/node identities while Rust determines edits. */
(function(root) {
  'use strict';
  const call = (method, args) => root.glyphRust.call('editorActions.' + method, args);
  const model = field => ({ geom: field?.geom, orientation: normalizeOrientation(field?.orientation) });
  root.getFieldVisualSizeInternal = (field, orientation = field?.orientation) => call('visualSize', { field: model(field), orientation: normalizeOrientation(orientation) });
  root.getFieldVisualBoundsInternal = (field, orientation = field?.orientation) => call('visualBounds', { field: model(field), orientation: normalizeOrientation(orientation) });
  root.getFieldsVisualBoundsInternal = fields => call('groupBounds', { fields: fields.map(model) });
  root.rotatePointAroundPivotInternal = (point, pivot, angle) => call('rotatePoint', { point, pivot, angle: normalizeOrientation(angle) });
  root.getMultiRotationDelta = (_fields, target, mixed, first) => call('rotationDelta', { target, mixed, first });
  root.applyMultiFieldRotation = (fields, target, mixed, first) => {
    const changes = call('rotate', { fields: fields.map(model), target: normalizeOrientation(target), mixed, first });
    if (!changes) return false;
    fields.forEach((field, index) => { const { orientation, ...geom } = changes[index]; Object.assign(field.geom, geom); field.orientation = orientation; });
    constrainCurrentFieldPositionsInternal(fields);
    return true;
  };
  root.normalizeFontSizeValue = value => call('fontSize', { value: Number(value) });
  const measure = field => {
    if (root.glyphFonts?.render && typeof requestNativeTextPreview === 'function') {
      field._nativeTextGeometryDirty = true; requestNativeTextPreview(field, makePreviewText(field)); return;
    }
    if (field.block || field.fldType === 'ComplexText') return;
    field.geom.h = getClarisoftTextFieldHeightInternal(field.text.pitch);
    const bounds = typeof getFieldRenderedBoundsInternal === 'function' ? getFieldRenderedBoundsInternal(field, new Date(), { forceFresh: true }) : null;
    Object.assign(field.geom, call('textGeometry', { geom: field.geom, height: field.geom.h, bounds }));
  };
  root.applyTextPitchChange = (field, value) => {
    const pitch = normalizeFontSizeValue(value); if (!field?.text || !field?.geom || pitch == null) return null;
    field.text.pitch = pitch; measure(field); return pitch;
  };
  root.applyTextResizeTransform = (field, beforeText, scaleX, scaleY) => {
    if (!supportsFontSizeEditing(field) || !field.geom) return null;
    const basePitch = normalizeFontSizeValue(beforeText?.pitch ?? getEffectiveTextPitch(field, 10)); if (basePitch == null) return null;
    const baseXMag = Number.isFinite(Number(beforeText?.xMag)) ? Number(beforeText.xMag) : Number(field.text.xMag) || 100;
    const result = call('resize', { basePitch, baseXMag, scaleX: Number(scaleX), scaleY: Number(scaleY) });
    Object.assign(field.text, result); measure(field); return result;
  };
  const applyData = (field, result) => { Object.assign(field.data, result.data); field.calcData = result.calcData; synchronizeDependentDataMatrices(field.name); };
  root.applyFixedTextEntryMode = (field, mode) => {
    if (!field || field.fldType !== 'FixedText') return;
    applyData(field, call('entryMode', { data: field.data, mode, value: getStoredTextFieldValue(field), maxChars: field.data.maxChars == null ? null : Number(field.data.maxChars) }));
  };
  root.setEditableTextFieldValue = (field, raw) => {
    if (!field) return;
    applyData(field, call('editText', { data: field.data, fldType: field.fldType, value: String(raw ?? ''), user: isUserEnteredTextField(field) }));
  };
  const sourceSegments = field => field.barcode?.dataMatrix?.segments ?? field.data?.code128Segments;
  const fieldRefs = fields => fields.map(field => ({ name: field.name, fldType: field.fldType, geom: field.geom, printed: !!field.printed, offsetRef: field.data?.offsetRef,
    code128Source: (field.barcode?.code128 || field.barcode?.qr) && !field.data?.hasMultipleDataObjects && !field.data?.code128Segments ? field.data?.srcField : null,
    segments: sourceSegments(field)?.map(segment => ({ srcField: segment.srcField })) }));
  root.renameField = (field, next, input = null) => {
    if (!field) return;
    const previous = field.name;
    const plan = call('renameField', { fields: fieldRefs(state.fields), index: state.fields.indexOf(field), previous, next: next ?? '', selected: state.selectedNames, selectedName: state.selectedName });
    if (plan.status === 'empty' || plan.status === 'duplicate') { restoreRejectedFieldName(input, previous, t('dialog.fieldName.' + plan.status, { name: plan.name })); return; }
    if (plan.status === 'same') return;
    pushHistory(); field.name = plan.name; state.fieldByName.delete(previous); state.fieldByName.set(plan.name, field);
    state.selectedName = plan.selectedName; if (Array.isArray(state.selectedNames)) state.selectedNames = plan.selected;
    for (const i of plan.code128References || []) state.fields[i].data.srcField = plan.name;
    for (const [i,j] of plan.references) sourceSegments(state.fields[i])[j].srcField = plan.name;
    for (const i of plan.sync) {
      const dependent = state.fields[i];
      if (dependent.data?.code128Segments) dependent.data.srcField = dependent.data.code128Segments[0].srcField;
      else synchronizeDataMatrixEditorState(dependent);
    }
    renderAll();
  };
  root.getNextDateOffsetName = () => call('nextOffset', { offsets: state.dateOffsets });
  root.createDateOffset = (name = null, defaultOffset = null) => {
    const offset = call('createOffset', { name, default: defaultOffset, offsets: state.dateOffsets, current: getComputedDateOffsetCurrent({ default: defaultOffset || { y:0,m:0,d:0 } }) });
    state.dateOffsets.push(offset); state.dateOffsetsLoaded = true; state.dateOffsetsDirty = true; return offset;
  };
  root.renameDateOffset = (offset, raw) => {
    if (!offset) return false;
    const plan = call('renameOffset', { offsets: state.dateOffsets, index: state.dateOffsets.indexOf(offset), previous: offset.name, next: String(raw ?? ''), fields: fieldRefs(state.fields) });
    if (plan.status === 'empty') { alert('Offset name cannot be empty.'); return false; }
    if (plan.status === 'duplicate') { alert(`Offset "${plan.name}" already exists.`); return false; }
    if (plan.status === 'same') return true;
    offset.name = plan.name; state.dateOffsetsDirty = true;
    for (const i of plan.references) state.fields[i].data.offsetRef = plan.name;
    return true;
  };
  root.ensureCalculatedDateOffset = (field, options = {}) => {
    if (!field) return null;
    const result = call('ensureOffset', { offsets: state.dateOffsets, reference: field.data.offsetRef, createNew: !!options.createNew });
    if (result === null) return null;
    if (result !== 'create') return state.dateOffsets[result];
    const created = createDateOffset(); field.data.offsetRef = created.name; return created;
  };
  root.deleteSelected = () => {
    const names = getSelectedNames(); if (!names.length) return;
    const fields = state.fields, plan = call('delete', { names, fields: fieldRefs(fields) });
    pushHistory();
    for (const i of plan.code128References || []) setSingleBarcodeSource(fields[i], null, makePreviewText(fields[i]));
    const removed = new Set(names);
    for (const i of new Set(plan.references.map(([index]) => index))) {
      if (fields[i].data?.code128Segments) removeDeletedCode128Sources(fields[i], removed);
    }
    state.fields = plan.kept.map(index => fields[index]); for (const name of names) state.fieldByName.delete(name);
    for (const [i,j] of plan.references) {
      const dm = fields[i].barcode.dataMatrix;
      if (dm) { dm.segments[j].srcField = null; dm.structureDirty = true; }
    }
    for (const i of plan.sync) {
      if (fields[i].barcode?.dataMatrix) synchronizeDataMatrixEditorState(fields[i]);
    }
    setSelectedNames([]); renderAll();
    appLogger.action('FIELDS_DELETED', 'Выбранные поля удалены из шаблона.', { count:plan.removed.length, fields:plan.removed, remainingFieldCount:state.fields.length });
    appLogger.state('APPLICATION_STATE_AFTER_FIELD_DELETE', 'Состояние после удаления полей.');
  };
  root.GLYPH_RUST_ACTIONS_INSTALLED = true;
})(globalThis);
