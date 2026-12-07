// Test data belongs to the canvas only. Save and printer capture keep using
// the original document, calculated data, dimensions and selection bounds.
let templateTestData = null;

function getTestDataFieldKind(field) {
  const data = field.data ?? {};
  if (data.srcField || data.srcData || data.encryption || data.hasMultipleDataObjects) return null;
  if (field.fldType === "CounterText") return "counter";
  return isUserEnteredTextField(field) ? "text" : null;
}

function getTemplateTestData() {
  if (!state.xmlDoc) return null;
  const fields = [];
  let dateTime = false;
  for (const field of state.fields) {
    const kind = getTestDataFieldKind(field);
    if (kind) fields.push({ name: field.name, kind, value: String(getStoredTextFieldValue(field)) });
    dateTime ||= canResolveCiffDynamicData(field) || (field.barcode?.dataMatrix?.segments ?? []).some(segment => {
      if (segment.srcField) return false;
      const fldType = { 1: "TimeText", 2: "DateText", 3: "OffsetDateText" }[segment.dataType];
      return fldType != null && canResolveCiffDynamicData({ fldType, data: segment });
    });
  }
  const draft = templateTestData?.document === state.xmlDoc ? templateTestData.draft : null;
  return { document: state.xmlDoc, dateTime, fields, draft };
}

function paintTestDataFieldPreview(field, content, original, width, height, now = new Date()) {
  const sample = templateTestData;
  if (!sample || sample.document !== state.xmlDoc || !original.visible()) return;
  const date = sample.date ?? now;
  let preview;
  if (field.barcode?.code128 || field.barcode?.qr) {
    const value = makePreviewText(field, date, { calculatedData: sample.values });
    if (value === makePreviewText(field, now)) return;
    const draw = field.barcode.qr ? makeQrPreviewNode : makeCode128PreviewNode;
    preview = draw(field, width, height, now, value);
  } else if (field.fldType === "Barcode" && field.barcode?.dataMatrix) {
    const tokens = getDataMatrixValueTokens(field, date, sample.values);
    if (JSON.stringify(tokens) === JSON.stringify(getDataMatrixValueTokens(field, now))) return;
    preview = makeDataMatrixPreviewNode(field, width, height, now, tokens);
  } else if (isTextSelectionBoundsField(field)) {
    const text = makePreviewText(field, date, { calculatedData: sample.values });
    if (text === makePreviewText(field, now)) return;
    // A native font result for a sample must never resize a live field.
    const sampleField = { ...field, _nativeTextGeometryDirty: false };
    if (text !== "") preview = makeCanvasTextPreviewNode(sampleField, width, height, text);
  } else return;
  original.opacity(0);
  if (!preview) return;
  preview.name("TestDataPreview");
  content.add(preview);
  preview.zIndex(original.zIndex() + 1);
}

function refreshTestDataCanvas() {
  const now = new Date();
  for (const field of state.fields) {
    const content = field._konva?.findOne(".PreviewContent");
    const original = content?.findOne(".PreviewValue");
    const rect = content?.findOne("Rect");
    if (!original || !rect) continue;
    content.findOne(".TestDataPreview")?.destroy();
    original.opacity(1);
    paintTestDataFieldPreview(field, content, original, rect.width(), rect.height(), now);
  }
  objLayer?.batchDraw();
}

function setTemplateTestData(draft) {
  if (draft == null) {
    if (!templateTestData) return;
    templateTestData = null;
    refreshTestDataCanvas();
    return;
  }
  if (!state.xmlDoc || draft.document !== state.xmlDoc) return;
  const date = new Date(draft.date);
  const values = new Map();
  const inputs = [];
  for (const [name, input] of draft.values) {
    const field = state.fieldByName.get(name);
    const kind = field && getTestDataFieldKind(field);
    if (!kind || typeof input !== "string" || input.length > 4096 || input.includes("\0")) continue;
    if (kind === "counter") {
      if (!/^\d*$/.test(input)) continue;
      const length = Math.min(4096, Math.max(0, Number(field.data.counter?.noOfChars) || 0));
      values.set(name, input === "" ? input : input.padStart(length, "0"));
    } else values.set(name, padCiffFixedLengthData(input, field.data));
    inputs.push([name, input]);
  }
  const sampleDate = Number.isFinite(date.getTime()) ? date : null;
  if (!sampleDate && !values.size) return setTemplateTestData(null);
  templateTestData = { document: state.xmlDoc, date: sampleDate, values, draft: { date: sampleDate ? draft.date : "", values: inputs } };
  refreshTestDataCanvas();
}

globalThis.addEventListener("glyph:test-data-read", event => event.detail(getTemplateTestData()));
globalThis.addEventListener("glyph:test-data-change", event => setTemplateTestData(event.detail));
globalThis.addEventListener("glyph:template-tabs-changed", () => {
  if (templateTestData && templateTestData.document !== state.xmlDoc) setTemplateTestData(null);
});
