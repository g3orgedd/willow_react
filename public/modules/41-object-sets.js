const OBJECT_SET_TYPES = new Set(["FixedText", "ComplexText", "DateText", "OffsetDateText", "TimeText", "CounterText", "Barcode"]);

function getObjectSetEditorState() {
  return { canInsert: Boolean(state.xmlDoc), selectionCount: getSelectedNames().length };
}

function getObjectSetDataObjects(field) {
  return [field.data, ...(field.barcode?.dataMatrix?.segments ?? [])];
}

function isSupportedObjectSetField(field) {
  if (!field?.name || !field.data || !field.geom || !OBJECT_SET_TYPES.has(field.fldType)) return false;
  if (![field.geom.x, field.geom.y, field.geom.w, field.geom.h].every(Number.isFinite)) return false;
  if (field.fldType === 'ComplexText' && (!field.block || typeof field.block !== 'object' || Array.isArray(field.block))) return false;
  if (field.fldType === "Barcode" && !field.barcode?.code128 && !field.barcode?.qr) return Array.isArray(field.barcode?.dataMatrix?.segments);
  return !field.data.srcData && !field.data.hasMultipleDataObjects;
}

function captureObjectSet() {
  const selected = getSelectedNames();
  if (!state.xmlDoc || !selected.length) throw new Error("selection");
  const names = new Set(selected);
  const offsets = new Set();
  // Iteration over a Set includes newly discovered references, including transitive ones.
  for (const name of names) {
    const field = state.fieldByName.get(name);
    if (!field) throw new Error("reference");
    if (!isSupportedObjectSetField(field)) throw new Error("unsupported");
    for (const data of getObjectSetDataObjects(field)) {
      if (data.srcField) names.add(data.srcField);
      if (data.offsetRef) offsets.add(data.offsetRef);
    }
  }

  const dateOffsets = state.dateOffsets.filter(offset => offsets.has(offset.name));
  if (dateOffsets.length !== offsets.size) throw new Error("reference");
  const fields = state.fields.filter(field => names.has(field.name)).map(field => {
    const { name, fldType, printed, geom, orientation, ln, calcData, data, text, barcode, loggedField, graphic, block } = field;
    return { name, fldType, printed, geom, orientation, ln, calcData, data, text, barcode, loggedField, ...(graphic ? { graphic } : {}), ...(block ? { block } : {}) };
  });
  if (fields.length !== names.size) throw new Error("reference");
  return structuredClone({ fields, offsets: dateOffsets, selected });
}

function mapObjectSetNames(incoming, existing) {
  const occupied = new Set([...incoming, ...existing]);
  const names = new Map();
  for (const name of incoming) {
    let mapped = name;
    if (existing.has(name)) {
      let suffix = 2;
      while (occupied.has(`${name}_${suffix}`)) suffix++;
      mapped = `${name}_${suffix}`;
      occupied.add(mapped);
    }
    names.set(name, mapped);
  }
  return names;
}

function insertObjectSet(data) {
  if (!state.xmlDoc) throw new Error("template");
  const { fields, offsets, selected } = structuredClone(data);
  if (!fields.length || state.fields.length + fields.length > 2000 || !fields.every(isSupportedObjectSetField)) throw new Error("unsupported");
  const fieldNames = mapObjectSetNames(fields.map(field => field.name), new Set(state.fieldByName.keys()));
  const offsetNames = mapObjectSetNames(offsets.map(offset => offset.name), new Set(state.dateOffsets.map(offset => offset.name)));
  if (fieldNames.size !== fields.length || offsetNames.size !== offsets.length || !selected.length || selected.some(name => !fieldNames.has(name))) throw new Error("reference");

  for (const field of fields) {
    field.name = fieldNames.get(field.name);
    field.sourceName = null;
    field._konva = null;
    for (const source of getObjectSetDataObjects(field)) {
      if (source.srcField) {
        const mapped = fieldNames.get(source.srcField);
        if (!mapped) throw new Error("reference");
        source.srcField = mapped;
      }
      if (source.offsetRef) {
        const mapped = offsetNames.get(source.offsetRef);
        if (!mapped) throw new Error("reference");
        source.offsetRef = mapped;
      }
    }
  }
  for (const offset of offsets) {
    offset.name = offsetNames.get(offset.name);
    offset.sourceName = null;
  }

  const area = getPrintableAreaBoundsInternal();
  const delta = constrainFieldsMovementDeltaInternal(fields, 0, 0, area, { forceFreshTextBounds: true });
  for (const field of fields) {
    if (!field.printed) continue;
    field.geom.x += delta.x;
    field.geom.y += delta.y;
  }
  const bounds = getFieldsRenderedUnionInternal(fields, new Date(), { forceFresh: true });
  if (bounds && !isBoundsInsideArea(bounds, area)) throw new Error("size");

  pushHistory();
  state.fields.push(...fields);
  for (const field of fields) state.fieldByName.set(field.name, field);
  if (offsets.length) {
    state.dateOffsets.push(...offsets);
    state.dateOffsetsLoaded = true;
    state.dateOffsetsDirty = true;
  }
  setSelectedNames(selected.map(name => fieldNames.get(name)));
  renderAll();
}

globalThis.getObjectSetEditorState = getObjectSetEditorState;
globalThis.captureObjectSet = captureObjectSet;
globalThis.insertObjectSet = insertObjectSet;
