/* Pure template-preset model, generator, layout and builder UI. */
const TEMPLATE_PRESET_FIELD_ORDER = [
  ["productDate", "PRODUCT_DATE"],
  ["expirationDate", "EXPIRATION_DATE"],
  ["party", "PARTY"],
  ["team", "TEAM"],
  ["rNum", "R_NUM"],
  ["packingDate", "PACKING_DATE"],
  ["time", "TIME"]
];
const TEMPLATE_PRESET_DATE_KEYS = ["productDate", "expirationDate", "packingDate"];
const TEMPLATE_PRESET_DEFAULT_PRINT_MODE = "Continuous";
const TEMPLATE_PRESET_PRINTER_FIELD_KEYS = new Set(["productDate", "expirationDate", "time"]);
const TEMPLATE_PRESET_MIN_TEXT_PITCH = 1;
const TEMPLATE_PRESET_LAYOUT_MARGIN_MM = 2;
const TEMPLATE_PRESET_LAYOUT_GAP_MM = 1;
const TEMPLATE_PRESET_MIN_FIELD_WIDTH_MM = 8;
const TEMPLATE_PRESET_ADAPTIVE_MIN_MARGIN_MM = 0.5;
const TEMPLATE_PRESET_ADAPTIVE_MIN_DM_GAP_MM = 0.25;
const TEMPLATE_PRESET_ADAPTIVE_FIELD_GAP_MM = 0.5;

function isTemplatePresetFieldAvailable(key, sourceMode) {
  return sourceMode === "server-dm-printer-rest"
    ? TEMPLATE_PRESET_PRINTER_FIELD_KEYS.has(key)
    : key !== "time";
}

function getTemplatePresetFieldName(key, sourceMode, fallbackName = "") {
  if (sourceMode === "server-dm-printer-rest") {
    if (key === "productDate") return "PROD_DATE";
    if (key === "expirationDate") return "EXP_DATE";
  }
  return fallbackName;
}

function createDefaultTemplatePresetDraft() {
  const printerModel = DEFAULT_TEMPLATE_TARGET_PRINTER_MODEL;
  const widthMm = internalToMm(getTemplateMaxImageWidthInternal(printerModel));
  const heightMm = internalToMm(getTemplateMaxImageHeightInternal(printerModel));
  const dateField = (generation, days = 0) => ({
    enabled: false,
    generation,
    format: "dd/MM/yy",
    separator: ".",
    locale: "en",
    offset: { years: 0, months: 0, days }
  });
  const textField = (value, maxChars) => ({
    enabled: false,
    generation: "printer-input",
    defaultValue: value,
    maxChars
  });
  return {
    version: 1,
    creationKind: null,
    base: { printerModel, printMode: TEMPLATE_PRESET_DEFAULT_PRINT_MODE, widthMm, heightMm },
    dataSourceMode: null,
    partyCode: { withBoxCounter: false, gtinFieldName: "GTIN", withWeight: false },
    dataMatrix: { symbolSize: "22X22", snValue: "000000", moduleSize: 0.5 },
    fields: {
      party: textField("00000000", null),
      team: textField("00", null),
      rNum: textField("000", null),
      productDate: dateField("printer-current"),
      expirationDate: dateField("printer-offset", 30),
      packingDate: dateField("printer-current"),
      time: { enabled: false, format: "HH:mm", separator: ":" }
    }
  };
}

function normalizeTemplatePresetDraft(raw = {}) {
  const defaults = createDefaultTemplatePresetDraft();
  const draft = {
    ...defaults,
    ...raw,
    base: { ...defaults.base, ...(raw.base || {}) },
    dataMatrix: { ...defaults.dataMatrix, ...(raw.dataMatrix || {}) },
    partyCode: {
      withBoxCounter: raw.partyCode?.withBoxCounter === true,
      withWeight: raw.partyCode?.withWeight === true,
      gtinFieldName: raw.partyCode?.gtinFieldName === "GTIN2" ? "GTIN2" : "GTIN"
    },
    fields: {}
  };
  Object.keys(defaults.fields).forEach((key) => {
    draft.fields[key] = {
      ...defaults.fields[key],
      ...(raw.fields?.[key] || {}),
      ...(defaults.fields[key].offset ? { offset: { ...defaults.fields[key].offset, ...(raw.fields?.[key]?.offset || {}) } } : {})
    };
  });
  draft.base.printerModel = normalizeTemplateTargetPrinterModel(draft.base.printerModel);
  draft.base.printMode = EMPTY_TEMPLATE_PRINT_MODES.includes(String(draft.base.printMode))
    ? String(draft.base.printMode) : TEMPLATE_PRESET_DEFAULT_PRINT_MODE;
  draft.base.widthMm = Number(draft.base.widthMm);
  draft.base.heightMm = Number(draft.base.heightMm);
  draft.dataMatrix.symbolSize = normalizeDataMatrixSymbolSizeValue(draft.dataMatrix.symbolSize, "");
  draft.dataMatrix.snValue = draft.dataSourceMode === "party-code"
    ? "000000"
    : draft.dataMatrix.snValue === "0000000000000" ? "0000000000000" : "000000";
  draft.dataMatrix.moduleSize = Number(draft.dataMatrix.moduleSize);
  if (draft.dataSourceMode === "server-full") {
    TEMPLATE_PRESET_DATE_KEYS.forEach((key) => { draft.fields[key].generation = "server"; });
    ["party", "team", "rNum"].forEach((key) => { draft.fields[key].generation = "server"; });
    draft.fields.time.enabled = false;
  } else if (draft.dataSourceMode === "server-dm-printer-rest") {
    ["party", "team", "rNum", "packingDate"].forEach((key) => { draft.fields[key].enabled = false; });
  }
  return draft;
}

function synchronizeTemplatePresetDraftPrinter(input, printerModel) {
  const draft = normalizeTemplatePresetDraft(input);
  const normalizedPrinterModel = normalizeTemplateTargetPrinterModel(printerModel);
  const maxWidthInternal = getTemplateMaxImageWidthInternal(normalizedPrinterModel);
  const maxHeightInternal = getTemplateMaxImageHeightInternal(normalizedPrinterModel);
  draft.base.printerModel = normalizedPrinterModel;
  draft.base.widthMm = Number(internalToMm(maxWidthInternal).toFixed(2));
  draft.base.heightMm = normalizeEmptyTemplateDimensionMm(
    draft.base.heightMm,
    maxHeightInternal,
    maxHeightInternal
  );
  return draft;
}

function createPresetIssue(code, field, severity = "error", details = null) {
  return { code, field, severity, messageKey: `builder.validation.${code}`, details };
}

function validateTemplatePresetDraft(input, options = {}) {
  const draft = normalizeTemplatePresetDraft(input);
  const issues = [];
  if (!["preset-builder", "empty"].includes(draft.creationKind)) issues.push(createPresetIssue("creationKindRequired", "creationKind"));
  if (!TEMPLATE_TARGET_PRINTER_MODELS.includes(draft.base.printerModel)) issues.push(createPresetIssue("printerRequired", "base.printerModel"));
  if (!EMPTY_TEMPLATE_PRINT_MODES.includes(draft.base.printMode)) issues.push(createPresetIssue("printModeRequired", "base.printMode"));
  const maxWidthMm = getTemplateMaxImageWidthInternal(draft.base.printerModel) / 100;
  const maxHeightMm = getTemplateMaxImageHeightInternal(draft.base.printerModel) / 100;
  if (!(draft.base.widthMm > 0 && draft.base.widthMm <= maxWidthMm)) issues.push(createPresetIssue("invalidWidth", "base.widthMm"));
  if (!(draft.base.heightMm > 0 && draft.base.heightMm <= maxHeightMm)) issues.push(createPresetIssue("invalidHeight", "base.heightMm"));
  if (draft.creationKind === "empty") return issues;
  if (!["server-full", "server-dm-printer-rest", "party-code"].includes(draft.dataSourceMode)) issues.push(createPresetIssue("sourceRequired", "dataSourceMode"));
  if (!DATA_MATRIX_SYMBOLS_BY_NAME.has(draft.dataMatrix.symbolSize)) issues.push(createPresetIssue("symbolRequired", "dataMatrix.symbolSize"));
  if (draft.dataSourceMode !== "party-code" && !["000000", "0000000000000"].includes(draft.dataMatrix.snValue)) issues.push(createPresetIssue("snRequired", "dataMatrix.snValue"));
  if (!(draft.dataMatrix.moduleSize > 0)) issues.push(createPresetIssue("invalidModuleSize", "dataMatrix.moduleSize"));
  TEMPLATE_PRESET_DATE_KEYS.forEach((key) => {
    const field = draft.fields[key];
    if (field.enabled && field.generation === "printer-offset") {
      const values = [field.offset?.years, field.offset?.months, field.offset?.days];
      if (values.some((value) => !Number.isFinite(Number(value)))) issues.push(createPresetIssue("offsetRequired", `fields.${key}.offset`));
    }
  });
  if (options.layout?.overflowFieldNames?.length) {
    issues.push(createPresetIssue("layoutOverflow", "layout", "error", options.layout.overflowFieldNames));
  }
  return issues;
}

function createPresetHelperField(name, value) {
  const spec = DM_HELPER_SPECS[name] || { mode: "fixed", maxChars: null, pitch: 10 };
  const factory = spec.mode === "user" ? createServerVariableField : createFixedTextField;
  const pitch = spec.pitch ?? 10;
  return factory({
    name,
    value,
    // This established recipe has Ln=1 in Clarisoft_test_1.ciff; the
    // ciff-reference-generation oracle test covers it. Generic text omits Ln.
    ln: 1,
    maxChars: getDataMatrixHelperMaxChars(name, value),
    printed: false,
    pitch,
    xMag: null,
    geom: {
      x: 0,
      y: 0,
      w: getClarisoftTextFieldWidthInternal(value, pitch),
      h: getClarisoftTextFieldHeightInternal(pitch)
    }
  });
}

function createDataMatrixHelperFields(config) {
  const composition = DM_COMPOSITIONS[getDataMatrixComposition(config.symbolSize)];
  const values = {
    ...composition.fixedFields,
    GTIN: "0".repeat(14),
    SN: config.snValue,
    KRIPTO: "0".repeat(4),
    KRIPTO2: "0".repeat(44)
  };
  return composition.requiredSegments.map((name) => createPresetHelperField(name, values[name] || ""));
}

function createPartyCodeHelperFields(withBoxCounter = false, gtinFieldName = "GTIN2", withWeight = false) {
  const composition = getPartyCodeComposition(withBoxCounter, gtinFieldName, withWeight);
  return composition.requiredSegments.map((name) => {
    const spec = composition.helperSpecs[name];
    const value = spec.defaultValue;
    const pitch = spec.pitch;
    const field = (spec.mode === "user" ? createPrinterInputField : createFixedTextField)({
      name, value, printed: false, ln: name === "BOX_COUNTER" ? null : 1, pitch,
      maxChars: spec.maxChars,
      xMag: 100,
      geom: { x: 0, y: 0, w: getClarisoftTextFieldWidthInternal(value, pitch), h: getClarisoftTextFieldHeightInternal(pitch) }
    });
    if (name === "SN") field.data.mask = "0-9,A-Z,a-z";
    return field;
  });
}

function createDataMatrixField(config, fieldMap, compositionOverride = null) {
  const composition = compositionOverride || DM_COMPOSITIONS[getDataMatrixComposition(config.symbolSize)];
  const segments = composition.requiredSegments.map((name, index) => ({
    index,
    srcField: name,
    defaultValue: getStoredTextFieldValue(fieldMap.get(name)),
    dataType: 5
  }));
  const field = createBaseField({
    name: getNextClarisoftFieldName(fieldMap.keys()),
    fldType: "Barcode",
    // Preserve the DataMatrix recipe signature checked against ClariSoft.
    ln: 1,
    printed: true,
    geom: { x: 0, y: 0, w: mmToInternal(12), h: mmToInternal(12) },
    barcode: {
      clsid: "{7A4AA4CF-F5CD-11D4-8DAE-0050DAFE8A9F}",
      quietMargin: 0,
      bcH: null,
      dataMatrix: { moduleSize: config.moduleSize, symbolSize: config.symbolSize, segments, structureDirty: true }
    }
  });
  synchronizeDataMatrixDerivedState(field, fieldMap);
  syncDataMatrixGeomToModuleSize(field);
  updateDataMatrixBcHFromSettings(field);
  return field;
}

function createPresetDateOffset(fieldName, offset) {
  const normalized = {
    y: Number(offset?.years) || 0,
    m: Number(offset?.months) || 0,
    d: Number(offset?.days) || 0
  };
  return {
    sourceName: null,
    name: `${fieldName}_OFFSET`,
    default: normalized,
    current: getComputedDateOffsetCurrent({ default: normalized })
  };
}

function createPresetAdditionalField(key, name, config, sourceMode, dateOffsets) {
  const catalog = FIELD_CATALOG[name];
  // Ln is explicit recipe configuration, as in Clarisoft_test_1.ciff and
  // 22x22_reference_270days.ciff, not a default of the general field factory.
  const recipeConfig = { name, printed: true, ln: 1 };
  if (key === "time") {
    return createCurrentTimeField({ ...recipeConfig, format: config.format, separator: config.separator });
  }
  if (TEMPLATE_PRESET_DATE_KEYS.includes(key) && sourceMode === "server-dm-printer-rest") {
    if (config.generation === "printer-offset") {
      const offset = createPresetDateOffset(name, config.offset);
      dateOffsets.push(offset);
      return createOffsetDateField({ ...recipeConfig, format: config.format, separator: config.separator, locale: config.locale }, offset.name);
    }
    if (config.generation === "printer-current") {
      return createCurrentDateField({ ...recipeConfig, format: config.format, separator: config.separator, locale: config.locale });
    }
  }
  const fieldConfig = { ...recipeConfig, value: catalog?.value || config.defaultValue || "", maxChars: config.maxChars ?? catalog?.maxChars };
  return sourceMode === "server-full"
    ? createServerVariableField(fieldConfig)
    : createPrinterInputField(fieldConfig);
}

function getPresetFieldLayoutBounds(field, geom, pitch = null) {
  const nominal = { x: geom.x, y: geom.y, w: geom.w, h: geom.h };
  if (field.barcode?.dataMatrix || typeof getFieldRenderedBoundsInternal !== "function") return nominal;
  try {
    const candidate = {
      ...field,
      geom: { ...geom },
      text: { ...(field.text || {}), ...(pitch == null ? {} : { pitch }) },
      _konva: null
    };
    const rendered = getFieldRenderedBoundsInternal(candidate, new Date(), { forceFresh: true });
    return rendered && [rendered.x, rendered.y, rendered.w, rendered.h].every(Number.isFinite)
      ? rendered
      : nominal;
  } catch {
    return nominal;
  }
}

function presetBoundsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function getPresetLayoutOverflowFieldNames(config, fields, geometryByFieldName, pitchByFieldName = {}) {
  const maxWidth = mmToInternal(config.widthMm);
  const maxHeight = mmToInternal(config.heightMm);
  const placed = fields
    .filter((field) => field.printed && geometryByFieldName[field.name])
    .map((field) => ({
      field,
      bounds: getPresetFieldLayoutBounds(field, geometryByFieldName[field.name], pitchByFieldName[field.name])
    }));
  const overflow = new Set();
  placed.forEach(({ field, bounds }) => {
    if (bounds.x < 0 || bounds.y < 0 || bounds.x + bounds.w > maxWidth || bounds.y + bounds.h > maxHeight) {
      overflow.add(field.name);
    }
  });
  for (let index = 0; index < placed.length; index += 1) {
    for (let otherIndex = index + 1; otherIndex < placed.length; otherIndex += 1) {
      if (!presetBoundsOverlap(placed[index].bounds, placed[otherIndex].bounds)) continue;
      overflow.add(placed[index].field.name);
      overflow.add(placed[otherIndex].field.name);
    }
  }
  fields.filter((field) => field.printed && !geometryByFieldName[field.name]).forEach((field) => overflow.add(field.name));
  return [...overflow];
}

function createAdaptivePresetLayoutItem(field, scale, basePitch) {
  const normalizedBasePitch = Number.isFinite(Number(basePitch))
    ? Number(basePitch)
    : getEffectiveTextPitch(field, 10);
  const pitch = Math.max(TEMPLATE_PRESET_MIN_TEXT_PITCH, Math.round(normalizedBasePitch * scale));
  const nominal = {
    x: 0,
    y: 0,
    w: Math.max(1, mmToInternal(TEMPLATE_PRESET_MIN_FIELD_WIDTH_MM * scale)),
    h: getClarisoftTextFieldHeightInternal(pitch)
  };
  const rendered = getPresetFieldLayoutBounds(field, nominal, pitch);
  const minX = Math.min(0, rendered.x);
  const minY = Math.min(0, rendered.y);
  const maxX = Math.max(nominal.w, rendered.x + rendered.w);
  const maxY = Math.max(nominal.h, rendered.y + rendered.h);
  return {
    field,
    pitch,
    w: Math.max(1, Math.ceil(maxX - minX)),
    h: Math.max(1, Math.ceil(maxY - minY))
  };
}

function packPresetLayoutItems(items, region, gap) {
  if (!items.length) return {};
  if (!region || region.w <= 0 || region.h <= 0) return null;
  const geometry = {};
  let x = region.x;
  let y = region.y;
  let rowHeight = 0;
  for (const item of items) {
    if (item.w > region.w || item.h > region.h) return null;
    if (x > region.x && x + item.w > region.x + region.w) {
      x = region.x;
      y += rowHeight + gap;
      rowHeight = 0;
    }
    if (y + item.h > region.y + region.h) return null;
    geometry[item.field.name] = { x, y, w: item.w, h: item.h };
    x += item.w + gap;
    rowHeight = Math.max(rowHeight, item.h);
  }
  return geometry;
}

function calculateAdaptivePresetLayout(config, fields, options) {
  const spacingScale = options.scale * options.scale;
  const margin = Math.max(
    mmToInternal(TEMPLATE_PRESET_ADAPTIVE_MIN_MARGIN_MM),
    Math.round(mmToInternal(TEMPLATE_PRESET_LAYOUT_MARGIN_MM) * spacingScale)
  );
  const dmGap = Math.max(
    mmToInternal(TEMPLATE_PRESET_ADAPTIVE_MIN_DM_GAP_MM),
    Math.round(mmToInternal(TEMPLATE_PRESET_LAYOUT_GAP_MM) * spacingScale)
  );
  const gap = Math.max(1, Math.round(mmToInternal(TEMPLATE_PRESET_ADAPTIVE_FIELD_GAP_MM) * options.scale));
  const maxWidth = mmToInternal(config.widthMm);
  const maxHeight = mmToInternal(config.heightMm);
  const dm = fields.find((field) => field.barcode?.dataMatrix);
  const hiddenFields = fields.filter((field) => !field.printed);
  const printedText = fields.filter((field) => field.printed && field !== dm);
  const fixedGeometry = {};
  const pitchByFieldName = {};
  const hiddenColumnX = maxWidth + mmToInternal(1.5);
  let hiddenY = mmToInternal(1);
  hiddenFields.forEach((field) => {
    fixedGeometry[field.name] = { ...field.geom, x: hiddenColumnX, y: hiddenY };
    hiddenY += field.geom.h + dmGap;
  });
  if (dm) fixedGeometry[dm.name] = { ...dm.geom, x: margin, y: margin };

  const items = printedText.map((field) => {
    const item = createAdaptivePresetLayoutItem(field, options.scale, options.basePitches[field.name]);
    pitchByFieldName[field.name] = item.pitch;
    return item;
  });
  const inner = {
    x: margin,
    y: margin,
    w: Math.max(0, maxWidth - margin * 2),
    h: Math.max(0, maxHeight - margin * 2)
  };
  const dmRight = dm ? margin + dm.geom.w + dmGap : margin;
  const dmBottom = dm ? margin + dm.geom.h + dmGap : margin;
  const decompositions = dm ? [
    [
      { x: dmRight, y: margin, w: Math.max(0, maxWidth - margin - dmRight), h: inner.h },
      { x: margin, y: dmBottom, w: Math.max(0, dm.geom.w), h: Math.max(0, maxHeight - margin - dmBottom) }
    ],
    [
      { x: margin, y: dmBottom, w: inner.w, h: Math.max(0, maxHeight - margin - dmBottom) },
      { x: dmRight, y: margin, w: Math.max(0, maxWidth - margin - dmRight), h: Math.max(0, dm.geom.h) }
    ]
  ] : [[inner, null]];

  for (const regions of decompositions) {
    for (let split = items.length; split >= 0; split -= 1) {
      const first = packPresetLayoutItems(items.slice(0, split), regions[0], gap);
      const second = packPresetLayoutItems(items.slice(split), regions[1], gap);
      if (!first || !second) continue;
      const geometryByFieldName = { ...fixedGeometry, ...first, ...second };
      const overflowFieldNames = getPresetLayoutOverflowFieldNames(config, fields, geometryByFieldName, pitchByFieldName);
      if (!overflowFieldNames.length) {
        return { geometryByFieldName, overflowFieldNames, pitchByFieldName, fieldScale: options.scale, adapted: true };
      }
    }
  }

  const fallbackOverflow = printedText.map((field) => field.name);
  if (dm && (margin + dm.geom.w > maxWidth || margin + dm.geom.h > maxHeight)) fallbackOverflow.unshift(dm.name);
  return {
    geometryByFieldName: fixedGeometry,
    overflowFieldNames: [...new Set(fallbackOverflow)],
    pitchByFieldName,
    fieldScale: options.scale,
    adapted: true
  };
}

function calculatePresetLayout(config, fields, options = {}) {
  if (options.adaptive) return calculateAdaptivePresetLayout(config, fields, options);
  const margin = mmToInternal(TEMPLATE_PRESET_LAYOUT_MARGIN_MM);
  const gap = mmToInternal(TEMPLATE_PRESET_LAYOUT_GAP_MM);
  const maxWidth = mmToInternal(config.widthMm);
  const maxHeight = mmToInternal(config.heightMm);
  const dm = fields.find((field) => field.barcode?.dataMatrix);
  const hiddenFields = fields.filter((field) => !field.printed);
  const printedText = fields.filter((field) => field.printed && field !== dm);
  const geometryByFieldName = {};
  const pitchByFieldName = {};
  const hiddenColumnX = maxWidth + mmToInternal(1.5);
  let hiddenY = mmToInternal(1);
  hiddenFields.forEach((field) => {
    geometryByFieldName[field.name] = { ...field.geom, x: hiddenColumnX, y: hiddenY };
    hiddenY += field.geom.h + gap;
  });
  if (dm) geometryByFieldName[dm.name] = { ...dm.geom, x: margin, y: margin };
  let x = dm ? margin + dm.geom.w + gap : margin;
  let y = margin;
  const stackWidth = Math.max(mmToInternal(12), maxWidth - x - margin);
  if (x + stackWidth > maxWidth && dm) {
    x = margin;
    y = margin + dm.geom.h + gap;
  }
  printedText.forEach((field) => {
    const pitch = getEffectiveTextPitch(field, 10);
    pitchByFieldName[field.name] = pitch;
    const h = getClarisoftTextFieldHeightInternal(pitch);
    const availableWidth = Math.max(1, Math.min(stackWidth, maxWidth - x - margin));
    const canonicalWidth = Math.max(1, Number(field.geom?.w) || availableWidth);
    const geom = { x, y, w: Math.min(canonicalWidth, availableWidth), h };
    geometryByFieldName[field.name] = geom;
    y += h + gap;
  });
  const overflowFieldNames = getPresetLayoutOverflowFieldNames(config, fields, geometryByFieldName, pitchByFieldName);
  return { geometryByFieldName, overflowFieldNames, pitchByFieldName, fieldScale: 1, adapted: false };
}

function fitFieldsIntoTemplate(config, fields) {
  const defaultLayout = calculatePresetLayout(config, fields);
  if (!defaultLayout.overflowFieldNames.length) return defaultLayout;
  const printedText = fields.filter((field) => field.printed && !field.barcode?.dataMatrix);
  if (!printedText.length) return defaultLayout;
  const basePitches = Object.fromEntries(printedText.map((field) => [field.name, getEffectiveTextPitch(field, 10)]));
  const maxPitch = Math.max(...Object.values(basePitches));
  let minimumLayout = defaultLayout;
  for (let pitch = maxPitch - 1; pitch >= TEMPLATE_PRESET_MIN_TEXT_PITCH; pitch -= 1) {
    const scale = pitch / maxPitch;
    const layout = calculatePresetLayout(config, fields, { adaptive: true, scale, basePitches });
    minimumLayout = layout;
    if (!layout.overflowFieldNames.length) return layout;
  }
  return minimumLayout;
}

function generateTemplatePreset(input) {
  const draft = normalizeTemplatePresetDraft(input);
  const initialIssues = validateTemplatePresetDraft(draft);
  if (initialIssues.some((issue) => issue.severity === "error")) {
    return { ok: false, draft, issues: initialIssues, warnings: [], fields: [], dateOffsets: [], layout: null, xml: "" };
  }
  const partyCode = draft.dataSourceMode === "party-code";
  const helperFields = partyCode
    ? createPartyCodeHelperFields(draft.partyCode.withBoxCounter, draft.partyCode.gtinFieldName, draft.partyCode.withWeight)
    : createDataMatrixHelperFields(draft.dataMatrix);
  const fieldMap = new Map(helperFields.map((field) => [field.name, field]));
  const dmField = createDataMatrixField(draft.dataMatrix, fieldMap, partyCode ? getPartyCodeComposition(draft.partyCode.withBoxCounter, draft.partyCode.gtinFieldName, draft.partyCode.withWeight) : null);
  if (partyCode && draft.fields.productDate.enabled) fieldMap.get("PRODUCT_DATE").printed = true;
  const dateOffsets = [];
  const additionalFields = TEMPLATE_PRESET_FIELD_ORDER
    .filter(([key]) => isTemplatePresetFieldAvailable(key, draft.dataSourceMode) && draft.fields[key]?.enabled && !(partyCode && key === "productDate"))
    .map(([key, name]) => createPresetAdditionalField(
      key,
      getTemplatePresetFieldName(key, draft.dataSourceMode, name),
      draft.fields[key],
      draft.dataSourceMode,
      dateOffsets
    ));
  const fields = [dmField, ...additionalFields, ...helperFields];
  const layout = fitFieldsIntoTemplate(draft.base, fields);
  fields.forEach((field) => {
    const geom = layout.geometryByFieldName[field.name];
    if (geom) field.geom = { ...geom };
    if (layout.pitchByFieldName?.[field.name] != null && field.text) field.text.pitch = layout.pitchByFieldName[field.name];
  });
  if (typeof stackHiddenFieldsOutsideTemplate === "function") {
    const placedCount = stackHiddenFieldsOutsideTemplate(fields, mmToInternal(draft.base.widthMm));
    const hiddenPacking = { placedCount, failedFieldNames: [] };
    layout.hiddenPacking = hiddenPacking;
  }
  const issues = validateTemplatePresetDraft(draft, { layout });
  const xml = buildEmptyTemplateXml(draft.base.printerModel, draft.base.printMode, draft.base.widthMm, draft.base.heightMm);
  return {
    ok: !issues.some((issue) => issue.severity === "error"),
    draft,
    issues,
    warnings: issues.filter((issue) => issue.severity === "warning"),
    fields,
    dateOffsets,
    layout,
    xml
  };
}

function commitGeneratedTemplatePreset(result, options = {}) {
  if (!result?.ok) return false;
  const missingOffsets = result.fields
    .filter((field) => field.fldType === "OffsetDateText")
    .filter((field) => !result.dateOffsets.some((offset) => offset.name === field.data.offsetRef));
  if (missingOffsets.length) return false;
  const tab = createTemplateInNewTab(result.xml, options.title || null, {
    markDirty: true,
    source: "preset-builder",
    reuseEmpty: options.reuseEmpty
  });
  if (!tab) return false;
  state.fields = result.fields.map((field) => ({ ...field, geom: { ...field.geom }, _konva: null }));
  state.fieldByName = new Map(state.fields.map((field) => [field.name, field]));
  state.dateOffsets = result.dateOffsets.map((offset) => ({ ...offset, default: { ...offset.default }, current: { ...offset.current } }));
  state.dateOffsetsLoaded = state.dateOffsets.length > 0;
  state.dateOffsetsDirty = state.dateOffsets.length > 0;
  const dm = state.fields.find((field) => field.barcode?.dataMatrix);
  setSelectedNames(dm ? [dm.name] : []);
  state.validation = { invalidPrintableFieldNames: [], invalidHardwareFieldNames: [], structuralErrors: [] };
  state.subImage.usedSizeDirty = true;
  if (typeof syncUsedImageSizeFromPrintableFields === "function") {
    syncUsedImageSizeFromPrintableFields(new Date(), { forceFresh: true });
  }
  pushHistory(true);
  renderAll();
  markActiveTemplateTabDirty();
  onTemplateLoadedIntoActiveTab({ markDirty: true, source: "preset-builder" });
  return true;
}

const BUILDER_COPY = {
  en: {
    choose: "Choose how to create a template.", base: "Template settings", source: "Data source", dm: "DataMatrix settings",
    fields: "Additional fields", summary: "Review and create", back: "Back", next: "Next", create: "Create", cancel: "Cancel",
    close: "Close", step: "Step {current} of {total}", progress: "Template creation progress",
    selectedFields: "Selected: {selected} of {total}", noFields: "None selected",
    offsetSummary: "Offset: {years} years, {months} months, {days} days", localeEn: "English", localeRu: "Russian", printerInput: "Printer input",
    invalidWidth: "Width must be greater than 0 and no more than {max} mm.",
    invalidHeight: "Height must be greater than 0 and no more than {max} mm.",
    printerRequired: "Select a printer model.", printModeRequired: "Select a print mode.",
    creationKindRequired: "Select how to create the template.", sourceRequired: "Select a data source.",
    symbolRequired: "Select a supported DataMatrix format.", snRequired: "Select an SN length of 6 or 13.",
    invalidModuleSize: "Select a valid module size.", offsetRequired: "Enter numeric values for the date offset.",
    empty: "Blank template", preset: "Template builder", server: "Server", printer: "Printer",
    overflow: "Objects do not fit: {names}. Increase the template size or reduce the field set.",
    required: "Complete the required settings before continuing.", composition: "Segments: {segments}",
    kindEmpty: "Blank template", kindEmptyDescription: "Create an empty template for manual editing.",
    kindPreset: "Template builder", kindPresetDescription: "Create a template with DataMatrix and fields.",
    sourceServerFull: "All data from server", sourceServerFullDescription: "DataMatrix and every selected variable field are supplied by the server.",
    sourcePrinterRest: "Only DataMatrix from server", sourcePrinterRestDescription: "The server supplies DataMatrix; dates, time and operator fields are generated on the printer.",
    sourcePartyCode: "Batch code", sourcePartyCodeDescription: "DataMatrix with GTIN or GTIN2, production date and batch number entered on the printer.",
    partyGtinField: "GTIN field",
    partyBoxCounter: "Box counter", partyCounterOff: "No counter", partyCounterOn: "With counter",
    partyWeight: "Weight", partyWeightOff: "Without weight", partyWeightOn: "With weight",
    partyWithCounter: "Batch code with box counter", partyWithoutCounter: "Batch code without box counter",
    partySerialNumber: "SN: no character limit, initial value 000000",
    fieldDateMode: "Date mode", dateCurrent: "Current date", dateCalculated: "Calculated date",
    fieldFormat: "Format", fieldSeparator: "Separator", offsetYears: "Years", offsetMonths: "Months", offsetDays: "Days",
    dmSymbol: "Code format", dmSn: "SN value", dmModuleSize: "Module size",
    fieldParty: "Party", fieldTeam: "Team", fieldProductDate: "Production date",
    fieldExpirationDate: "Expiration date", fieldRNum: "Device number", fieldPackingDate: "Packing date", fieldTime: "Time",
    summaryTemplate: "Template", summaryPrinter: "Printer", summaryPrintMode: "Print mode", summarySize: "Size",
    summaryDataMatrix: "DataMatrix", summaryCodeFormat: "Code format", summaryModuleSize: "Module size",
    summarySerialNumber: "Serial number", summaryDataSource: "Data source", summaryAdditionalFields: "Additional fields"
  },
  ru: {
    choose: "Выберите способ создания шаблона.", base: "Настройки шаблона", source: "Источник данных", dm: "Настройки DataMatrix",
    fields: "Дополнительные поля", summary: "Проверка и создание", back: "Назад", next: "Далее", create: "Создать", cancel: "Отмена",
    close: "Закрыть", step: "Шаг {current} из {total}", progress: "Прогресс создания шаблона",
    selectedFields: "Выбрано: {selected} из {total}", noFields: "Не выбраны",
    offsetSummary: "Смещение: {years} г., {months} мес., {days} дн.", localeEn: "Английский", localeRu: "Русский", printerInput: "Ввод на принтере",
    invalidWidth: "Ширина должна быть больше 0 и не превышать {max} мм.",
    invalidHeight: "Высота должна быть больше 0 и не превышать {max} мм.",
    printerRequired: "Выберите модель принтера.", printModeRequired: "Выберите режим печати.",
    creationKindRequired: "Выберите способ создания шаблона.", sourceRequired: "Выберите источник данных.",
    symbolRequired: "Выберите поддерживаемый формат DataMatrix.", snRequired: "Выберите длину SN: 6 или 13.",
    invalidModuleSize: "Выберите допустимый размер модуля.", offsetRequired: "Укажите числовые значения смещения даты.",
    empty: "Пустой шаблон", preset: "Конструктор", server: "Сервер", printer: "Принтер",
    overflow: "Не помещаются объекты: {names}. Увеличьте шаблон или сократите набор полей.",
    required: "Заполните обязательные настройки.", composition: "Сегменты: {segments}",
    kindEmpty: "Пустой шаблон", kindEmptyDescription: "Создать пустой шаблон для ручного редактирования.",
    kindPreset: "Конструктор шаблона", kindPresetDescription: "Создать шаблон с DataMatrix и готовыми полями.",
    sourceServerFull: "Все данные с сервера", sourceServerFullDescription: "DataMatrix и все выбранные переменные поля передаются сервером.",
    sourcePrinterRest: "Только DataMatrix с сервера", sourcePrinterRestDescription: "Сервер передаёт DataMatrix, а даты, время и операторские поля формируются принтером.",
    sourcePartyCode: "Партионный код", sourcePartyCodeDescription: "DataMatrix с GTIN или GTIN2, датой производства и номером партии, вводимыми на принтере.",
    partyGtinField: "Поле GTIN",
    partyBoxCounter: "Счётчик коробов", partyCounterOff: "Без счётчика", partyCounterOn: "Со счётчиком",
    partyWeight: "Вес", partyWeightOff: "Без веса", partyWeightOn: "С весом",
    partyWithCounter: "Партионный код со счётчиком коробов", partyWithoutCounter: "Партионный код без счётчика коробов",
    partySerialNumber: "SN: без ограничения символов, начальное значение 000000",
    fieldDateMode: "Режим даты", dateCurrent: "Текущая дата", dateCalculated: "Расчётная дата",
    fieldFormat: "Формат", fieldSeparator: "Сепаратор", offsetYears: "Годы", offsetMonths: "Месяцы", offsetDays: "Дни",
    dmSymbol: "Формат кода", dmSn: "Значение SN", dmModuleSize: "Размер модуля",
    fieldParty: "Партия", fieldTeam: "Смена", fieldProductDate: "Дата производства",
    fieldExpirationDate: "Срок годности", fieldRNum: "Номер устройства", fieldPackingDate: "Дата упаковки", fieldTime: "Время",
    summaryTemplate: "Шаблон", summaryPrinter: "Принтер", summaryPrintMode: "Режим печати", summarySize: "Размер",
    summaryDataMatrix: "DataMatrix", summaryCodeFormat: "Формат кода", summaryModuleSize: "Размер модуля",
    summarySerialNumber: "Серийный номер", summaryDataSource: "Источник данных", summaryAdditionalFields: "Дополнительные поля"
  }
};
const TEMPLATE_PRESET_FIELD_LABEL_KEYS = {
  party: "fieldParty",
  team: "fieldTeam",
  productDate: "fieldProductDate",
  expirationDate: "fieldExpirationDate",
  rNum: "fieldRNum",
  packingDate: "fieldPackingDate",
  time: "fieldTime"
};
const BUILDER_I18N_KEYS = {
  "builder.kind.empty": "kindEmpty",
  "builder.kind.emptyDescription": "kindEmptyDescription",
  "builder.kind.preset": "kindPreset",
  "builder.kind.presetDescription": "kindPresetDescription",
  "builder.source.serverFull": "sourceServerFull",
  "builder.source.serverFullDescription": "sourceServerFullDescription",
  "builder.source.printerRest": "sourcePrinterRest",
  "builder.source.printerRestDescription": "sourcePrinterRestDescription",
  "builder.source.partyCode": "sourcePartyCode",
  "builder.source.partyCodeDescription": "sourcePartyCodeDescription",
  "builder.party.gtinField": "partyGtinField",
  "builder.party.boxCounter": "partyBoxCounter",
  "builder.party.weight": "partyWeight",
  "builder.party.weightOff": "partyWeightOff",
  "builder.party.weightOn": "partyWeightOn",
  "builder.party.counterOff": "partyCounterOff",
  "builder.party.counterOn": "partyCounterOn",
  "builder.field.dateMode": "fieldDateMode",
  "builder.date.current": "dateCurrent",
  "builder.date.calculated": "dateCalculated",
  "builder.field.format": "fieldFormat",
  "builder.field.separator": "fieldSeparator",
  "builder.offset.years": "offsetYears",
  "builder.offset.months": "offsetMonths",
  "builder.offset.days": "offsetDays",
  "builder.dm.symbol": "dmSymbol",
  "builder.dm.sn": "dmSn",
  "builder.dm.moduleSize": "dmModuleSize"
};

let templateBuilderDraft = createDefaultTemplatePresetDraft();
let templateBuilderStep = 0;
let templateBuilderRenderedStep = null;

function writeTemplateBuilderBaseControls(base = templateBuilderDraft.base) {
  if (elNewTemplatePrinterModel) elNewTemplatePrinterModel.value = base.printerModel;
  if (elNewTemplatePrintMode) elNewTemplatePrintMode.value = base.printMode;
  if (elNewTemplateWidth) elNewTemplateWidth.value = Number(base.widthMm).toFixed(2);
  if (elNewTemplateHeight) elNewTemplateHeight.value = Number(base.heightMm).toFixed(2);
}

function synchronizeTemplateBuilderPrinterModel(printerModel = elNewTemplatePrinterModel?.value) {
  const currentDraft = readTemplateBuilderDraft();
  templateBuilderDraft = synchronizeTemplatePresetDraftPrinter(currentDraft, printerModel);
  writeTemplateBuilderBaseControls(templateBuilderDraft.base);
  return templateBuilderDraft;
}

function builderCopy(key, values = {}) {
  const lang = typeof getCurrentUiLanguage === "function" ? getCurrentUiLanguage() : "en";
  let text = BUILDER_COPY[lang]?.[key] || BUILDER_COPY.en[key] || key;
  Object.entries(values).forEach(([name, value]) => { text = text.replace(`{${name}}`, String(value)); });
  return text;
}

function readTemplateBuilderDraft() {
  const draft = templateBuilderDraft;
  draft.base = {
    printerModel: elNewTemplatePrinterModel?.value,
    printMode: elNewTemplatePrintMode?.value,
    widthMm: Number(elNewTemplateWidth?.value),
    heightMm: Number(elNewTemplateHeight?.value)
  };
  draft.dataMatrix = {
    symbolSize: $("builderSymbolSize")?.value,
    snValue: $("builderSnValue")?.value,
    moduleSize: Number($("builderModuleSize")?.value)
  };
  TEMPLATE_PRESET_FIELD_ORDER.forEach(([key]) => {
    draft.fields[key].enabled = !!document.querySelector(`[data-builder-field="${key}"]`)?.checked;
  });
  TEMPLATE_PRESET_DATE_KEYS.forEach((key) => {
    const generation = document.querySelector(`[data-builder-date-generation="${key}"]`)?.value;
    const formatValue = document.querySelector(`[data-builder-date-format="${key}"]`)?.value || "dd/MM/yy::en";
    const [format, locale] = formatValue.split("::");
    draft.fields[key] = {
      ...draft.fields[key],
      generation,
      format,
      locale: locale || "en",
      separator: document.querySelector(`[data-builder-date-separator="${key}"]`)?.value ?? ".",
      offset: {
        years: Number(document.querySelector(`[data-builder-offset-years="${key}"]`)?.value),
        months: Number(document.querySelector(`[data-builder-offset-months="${key}"]`)?.value),
        days: Number(document.querySelector(`[data-builder-offset-days="${key}"]`)?.value)
      }
    };
  });
  draft.fields.time.format = $("builderTimeFormat")?.value || "HH:mm";
  draft.fields.time.separator = $("builderTimeSeparator")?.value ?? ":";
  templateBuilderDraft = normalizeTemplatePresetDraft(draft);
  return templateBuilderDraft;
}

function syncTemplateBuilderSnLengthControl(snValue = $("builderSnValue")?.value) {
  const length = String(snValue) === "0000000000000" ? "13" : "6";
  document.querySelectorAll("[data-builder-sn-length]").forEach((button) => {
    const isActive = button.dataset.builderSnLength === length;
    button.classList.toggle("fieldFilter__button--active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
}

function setTemplateBuilderRevealState(element, expanded) {
  if (!element) return;
  element.hidden = false;
  element.classList.toggle("is-open", !!expanded);
  element.setAttribute("aria-hidden", String(!expanded));
  if ("inert" in element) element.inert = !expanded;
}

// View-independent policy. Rust replaces this oracle in the production build.
function getTemplateBuilderControlsModel(draft, generations) {
  const partyCode = draft.dataSourceMode === "party-code";
  const fields = Object.fromEntries(TEMPLATE_PRESET_FIELD_ORDER.map(([key]) => [key, {
    available: isTemplatePresetFieldAvailable(key, draft.dataSourceMode)
  }]));
  const dates = Object.fromEntries(TEMPLATE_PRESET_DATE_KEYS.map(key => {
    const enabled = !!draft.fields[key].enabled;
    const serverFull = draft.dataSourceMode === "server-full" || partyCode;
    const present = Object.hasOwn(generations, key);
    const generation = ["printer-current", "printer-offset"].includes(generations[key])
      ? generations[key] : key === "expirationDate" ? "printer-offset" : "printer-current";
    return [key, { generation, settingsVisible: enabled && !serverFull,
      offsetVisible: enabled && !serverFull && present && generation === "printer-offset" }];
  }));
  const available = TEMPLATE_PRESET_FIELD_ORDER.filter(([key]) => fields[key].available);
  return { partyCode, fields, dates, selected: available.filter(([key]) => draft.fields[key].enabled).length, total: available.length };
}

function syncTemplateBuilderConditionalControls() {
  const draft = readTemplateBuilderDraft();
  const generations = {};
  TEMPLATE_PRESET_DATE_KEYS.forEach(key => {
    const element = document.querySelector(`[data-builder-date-generation="${key}"]`);
    if (element) generations[key] = element.value;
  });
  const controls = getTemplateBuilderControlsModel(draft, generations);
  const partyCode = controls.partyCode;
  if ($("builderPartyGtinRow")) $("builderPartyGtinRow").hidden = !partyCode;
  document.querySelectorAll("[data-builder-party-gtin]").forEach((button) => {
    const isActive = button.dataset.builderPartyGtin === draft.partyCode.gtinFieldName;
    button.classList.toggle("fieldFilter__button--active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
  if ($("builderPartyOptions")) $("builderPartyOptions").hidden = !partyCode;
  if ($("builderPartyWeightOptions")) $("builderPartyWeightOptions").hidden = !partyCode;
  document.querySelectorAll("[data-builder-party-weight]").forEach((button) => {
    const isActive = (button.dataset.builderPartyWeight === "true") === draft.partyCode.withWeight;
    button.classList.toggle("fieldFilter__button--active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
  document.querySelectorAll("[data-builder-box-counter]").forEach((button) => {
    const isActive = (button.dataset.builderBoxCounter === "true") === draft.partyCode.withBoxCounter;
    button.classList.toggle("fieldFilter__button--active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
  if ($("builderSnLengthRow")) $("builderSnLengthRow").hidden = partyCode;
  TEMPLATE_PRESET_FIELD_ORDER.forEach(([key, defaultName]) => {
    const checkbox = document.querySelector(`[data-builder-field="${key}"]`);
    const choice = checkbox?.closest(".builderFieldChoice");
    const available = controls.fields[key].available;
    if (choice) choice.hidden = !available;
    if (checkbox) {
      checkbox.disabled = !available;
      if (!available) checkbox.checked = false;
    }
    const displayName = builderCopy(TEMPLATE_PRESET_FIELD_LABEL_KEYS[key] || defaultName);
    const label = document.querySelector(`[data-builder-field-label="${key}"]`);
    const settingsTitle = document.querySelector(`[data-builder-settings-title="${key}"]`);
    if (label) label.textContent = displayName;
    if (settingsTitle) settingsTitle.textContent = displayName;
  });
  TEMPLATE_PRESET_DATE_KEYS.forEach((key) => {
    const settings = document.querySelector(`[data-builder-settings="${key}"]`);
    const model = controls.dates[key];
    setTemplateBuilderRevealState(settings, model.settingsVisible);
    const generation = document.querySelector(`[data-builder-date-generation="${key}"]`);
    if (generation) {
      generation.disabled = false;
      if (generation.value !== model.generation) generation.value = model.generation;
      if (typeof syncCustomSelectControl === "function") syncCustomSelectControl(generation);
    }
    const offset = document.querySelector(`[data-builder-offset="${key}"]`);
    setTemplateBuilderRevealState(offset, model.offsetVisible);
  });
  const timeCheckbox = document.querySelector('[data-builder-field="time"]');
  const timeSettings = document.querySelector('[data-builder-settings="time"]');
  setTemplateBuilderRevealState(timeSettings, !!timeCheckbox?.checked && !timeCheckbox?.disabled);
  const fieldCount = $("builderFieldsCount");
  if (fieldCount) fieldCount.textContent = builderCopy("selectedFields", {
    selected: controls.selected,
    total: controls.total
  });
}

function escapeTemplateBuilderSummaryHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;"
  })[character]);
}

// Domain presentation decisions; Rust replaces this legacy oracle in production.
function getTemplateBuilderSummaryModel(draft) {
  const partyCode = draft.dataSourceMode === "party-code";
  const selected = TEMPLATE_PRESET_FIELD_ORDER.filter(([key]) => isTemplatePresetFieldAvailable(key, draft.dataSourceMode) && draft.fields[key].enabled).map(([key, name]) => {
    const field = draft.fields[key];
    let details;
    if (draft.dataSourceMode === "server-full") details = [{ key: "server" }];
    else if (partyCode) details = [{ key: "printerInput" }];
    else if (key === "time") details = [{ key: "printer" }, { text: field.format.replace(/:/g, field.separator) }];
    else {
      details = [{ key: field.generation === "printer-offset" ? "dateCalculated" : "dateCurrent" }, { text: field.format.replace(/\//g, field.separator) }];
      if (field.format.includes("MMM")) details.push({ key: field.locale === "ru" ? "localeRu" : "localeEn" });
      if (field.generation === "printer-offset") details.push({ key: "offsetSummary", values: field.offset });
    }
    return { key, label: TEMPLATE_PRESET_FIELD_LABEL_KEYS[key] || name, details };
  });
  return { partyCode, selected, symbolSize: String(draft.dataMatrix.symbolSize || "").replace(/X/i, " × "),
    sourceLabel: partyCode ? "sourcePartyCode" : draft.dataSourceMode === "server-full" ? "sourceServerFull" : "sourcePrinterRest",
    sourceDescription: partyCode ? "sourcePartyCodeDescription" : draft.dataSourceMode === "server-full" ? "sourceServerFullDescription" : "sourcePrinterRestDescription" };
}

function getTemplateBuilderStepModel(draft, step, kinds, sources, progress) {
  const titles = ["choose", "base", "source", "dm", "fields", "summary"];
  const stepCount = draft.creationKind === "empty" ? 1 : 5;
  const create = draft.creationKind === "empty" && step === 1 || step === 5;
  const choices = (values, selected, fallback) => values.map(value => ({ selected: value === selected, tabIndex: value === selected || (!selected && value === fallback) ? 0 : -1 }));
  return { title: titles[step], stepCount, hideProgress: step === 0, showProgressText: !!step, create,
    kinds: choices(kinds, draft.creationKind, "empty"), sources: choices(sources, draft.dataSourceMode, "server-full"),
    progress: progress.map(value => ({ hidden: value > stepCount, complete: value < step, current: value === step, title: titles[value] })) };
}

function getTemplateBuilderNavigationIndex(index, length, key, shift = false, tab = false) {
  if (tab) return index < 0 ? (shift ? length - 1 : 0) : (index + (shift ? -1 : 1) + length) % length;
  return key === "Home" ? 0 : key === "End" ? length - 1 : (index + (["ArrowDown", "ArrowRight"].includes(key) ? 1 : -1) + length) % length;
}

function renderTemplateBuilderSummary() {
  const draft = readTemplateBuilderDraft();
  const preview = generateTemplatePreset(draft);
  const summary = $("builderSummary");
  const validation = $("builderValidation");
  if (summary) {
    const model = getTemplateBuilderSummaryModel(draft);
    const selected = model.selected;
    const summaryText = escapeTemplateBuilderSummaryHtml;
    const symbolSize = model.symbolSize;
    const partyCode = model.partyCode;
    const sourceLabel = builderCopy(model.sourceLabel);
    const row = (label, value) => `<div class="builderSummary__row"><dt>${summaryText(label)}</dt><dd>${summaryText(value)}</dd></div>`;
    const fieldDetails = item => item.details.map(part => part.key ? builderCopy(part.key, part.values) : part.text).join(" · ");
    const additionalFields = `
      <section class="builderSummary__section">
        <h3 class="builderSummary__sectionTitle">${summaryText(builderCopy("summaryAdditionalFields"))}</h3>
        ${selected.length ? `<dl class="builderSummary__rows">${selected.map(item => row(builderCopy(item.label), fieldDetails(item))).join("")}</dl>` : `<div class="builderSummary__source">${summaryText(builderCopy("noFields"))}</div>`}
      </section>`;
    summary.innerHTML = `
      <section class="builderSummary__section">
        <h3 class="builderSummary__sectionTitle">${summaryText(builderCopy("summaryTemplate"))}</h3>
        <dl class="builderSummary__rows">
          <div class="builderSummary__row"><dt>${summaryText(builderCopy("summaryPrinter"))}</dt><dd>${summaryText(formatPrinterModelDisplayLabel(draft.base.printerModel))}</dd></div>
          <div class="builderSummary__row"><dt>${summaryText(builderCopy("summaryPrintMode"))}</dt><dd>${summaryText(draft.base.printMode)}</dd></div>
          <div class="builderSummary__row"><dt>${summaryText(builderCopy("summarySize"))}</dt><dd>${summaryText(`${draft.base.widthMm.toFixed(2)} × ${draft.base.heightMm.toFixed(2)} mm`)}</dd></div>
        </dl>
      </section>
      <section class="builderSummary__section">
        <h3 class="builderSummary__sectionTitle">${summaryText(builderCopy("summaryDataMatrix"))}</h3>
        <dl class="builderSummary__rows">
          <div class="builderSummary__row"><dt>${summaryText(builderCopy("summaryCodeFormat"))}</dt><dd>${summaryText(symbolSize)}</dd></div>
          <div class="builderSummary__row"><dt>${summaryText(builderCopy("summaryModuleSize"))}</dt><dd>${summaryText(formatDataMatrixModuleSize(draft.dataMatrix.moduleSize))}</dd></div>
          <div class="builderSummary__row"><dt>${summaryText(builderCopy("summarySerialNumber"))}</dt><dd>${summaryText(draft.dataSourceMode === "party-code" ? builderCopy("partySerialNumber") : `SN ${draft.dataMatrix.snValue.length}`)}</dd></div>
          ${partyCode ? [
            row(builderCopy("partyGtinField"), draft.partyCode.gtinFieldName),
            row(builderCopy("partyBoxCounter"), builderCopy(draft.partyCode.withBoxCounter ? "partyCounterOn" : "partyCounterOff")),
            row(builderCopy("partyWeight"), builderCopy(draft.partyCode.withWeight ? "partyWeightOn" : "partyWeightOff"))
          ].join("") : ""}
        </dl>
      </section>
      <section class="builderSummary__section">
        <h3 class="builderSummary__sectionTitle">${summaryText(builderCopy("summaryDataSource"))}</h3>
        <div class="builderSummary__source">${summaryText(sourceLabel)}</div>
        <p class="note">${summaryText(builderCopy(model.sourceDescription))}</p>
        ${draft.dataSourceMode === "party-code" ? `<p class="note">${summaryText(getPartyCodeComposition(draft.partyCode.withBoxCounter, draft.partyCode.gtinFieldName, draft.partyCode.withWeight).requiredSegments.join(" → "))}</p>` : ""}
      </section>
      ${additionalFields}`;
  }
  if (validation) {
    validation.textContent = preview.issues.filter((issue) => issue.severity === "error").map((issue) => (
      issue.code === "layoutOverflow"
        ? builderCopy("overflow", { names: issue.details.join(", ") })
        : builderCopy(issue.code, {
          max: (getTemplateMaxImageWidthInternal(draft.base.printerModel) / 100).toFixed(2),
          ...(issue.code === "invalidHeight" ? { max: (getTemplateMaxImageHeightInternal(draft.base.printerModel) / 100).toFixed(2) } : {})
        })
    )).join(" ");
  }
  return preview;
}

function getTemplateBuilderStepValidity() {
  const draft = readTemplateBuilderDraft();
  if (templateBuilderStep === 0) return !!draft.creationKind;
  if (templateBuilderStep === 1) {
    const maxWidthMm = getTemplateMaxImageWidthInternal(draft.base.printerModel) / 100;
    const maxHeightMm = getTemplateMaxImageHeightInternal(draft.base.printerModel) / 100;
    return draft.base.widthMm > 0 && draft.base.widthMm <= maxWidthMm && draft.base.heightMm > 0 && draft.base.heightMm <= maxHeightMm;
  }
  if (templateBuilderStep === 2) return !!draft.dataSourceMode;
  if (templateBuilderStep === 3) return DATA_MATRIX_SYMBOLS_BY_NAME.has(draft.dataMatrix.symbolSize) && draft.dataMatrix.moduleSize > 0;
  if (templateBuilderStep === 5) return renderTemplateBuilderSummary().ok;
  return true;
}

function cancelTemplateBuilderResize() {
  const card = elNewTemplateModal?.querySelector(".templateWizard");
  card?.getAnimations().filter((animation) => animation.id === "template-builder-resize")
    .forEach((animation) => animation.cancel());
}

function beginTemplateBuilderResize() {
  const card = elNewTemplateModal?.querySelector(".templateWizard");
  if (!card || elNewTemplateModal.classList.contains("hidden") || typeof card.animate !== "function") return () => {};
  // A rapid reversal starts at the height currently on screen.
  const previousHeight = card.getBoundingClientRect().height;
  cancelTemplateBuilderResize();
  if (!previousHeight || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  return () => {
    const nextHeight = card.getBoundingClientRect().height;
    if (Math.abs(nextHeight - previousHeight) < 0.5) return;
    const animation = card.animate(
      [{ height: `${previousHeight}px` }, { height: `${nextHeight}px` }],
      { duration: 200, easing: "ease" }
    );
    animation.id = "template-builder-resize";
  };
}

function getTemplateBuilderFocusableControls() {
  return Array.from(elNewTemplateModal.querySelectorAll("button, input, select, [tabindex]")).filter((element) => (
    !element.disabled && element.tabIndex >= 0 && element.getClientRects().length && !element.closest("[inert]")
  ));
}

function renderTemplateBuilderStep() {
  const stepChanged = templateBuilderRenderedStep !== templateBuilderStep;
  const finishResize = stepChanged ? beginTemplateBuilderResize() : () => {};
  templateBuilderRenderedStep = templateBuilderStep;
  if (typeof syncNewTemplatePrinterWidthLimit === "function") syncNewTemplatePrinterWidthLimit();
  const draft = readTemplateBuilderDraft();
  syncTemplateBuilderSnLengthControl(draft.dataMatrix.snValue);
  document.querySelectorAll("[data-builder-step]").forEach((element) => {
    element.hidden = Number(element.dataset.builderStep) !== templateBuilderStep;
  });
  const kinds = [...document.querySelectorAll("[data-builder-kind]")];
  const sources = [...document.querySelectorAll("[data-builder-source]")];
  const segments = [...($('templateBuilderSteps')?.querySelectorAll('[data-builder-progress-step]') || [])];
  const model = getTemplateBuilderStepModel(draft, templateBuilderStep, kinds.map(element => element.dataset.builderKind), sources.map(element => element.dataset.builderSource), segments.map(element => Number(element.dataset.builderProgressStep)));
  kinds.forEach((element, index) => {
    const isSelected = model.kinds[index].selected;
    element.classList.toggle("is-selected", isSelected);
    element.setAttribute("aria-checked", String(isSelected));
    element.tabIndex = model.kinds[index].tabIndex;
  });
  sources.forEach((element, index) => {
    const isSelected = model.sources[index].selected;
    element.classList.toggle("is-selected", isSelected);
    element.setAttribute("aria-checked", String(isSelected));
    element.tabIndex = model.sources[index].tabIndex;
  });
  document.querySelectorAll("[data-builder-i18n]").forEach((element) => {
    element.textContent = builderCopy(BUILDER_I18N_KEYS[element.dataset.builderI18n] || element.dataset.builderI18n);
  });
  document.querySelectorAll("[data-builder-i18n-option]").forEach((option) => {
    option.textContent = builderCopy(BUILDER_I18N_KEYS[option.dataset.builderI18nOption] || option.dataset.builderI18nOption);
    const select = option.closest("select");
    if (select && typeof syncCustomSelectControl === "function") syncCustomSelectControl(select);
  });
  if ($("templateBuilderSubtitle")) $("templateBuilderSubtitle").textContent = builderCopy(model.title);
  const stepCount = model.stepCount;
  if ($("templateBuilderProgress")) {
    $("templateBuilderProgress").hidden = model.hideProgress;
    $("templateBuilderProgress").textContent = model.showProgressText ? builderCopy("step", { current: templateBuilderStep, total: stepCount }) : "";
  }
  const progress = $("templateBuilderSteps");
  if (progress) {
    progress.hidden = model.hideProgress;
    progress.setAttribute("aria-label", builderCopy("progress"));
    segments.forEach((segment, index) => {
      const segmentModel = model.progress[index];
      const step = Number(segment.dataset.builderProgressStep);
      segment.hidden = segmentModel.hidden;
      segment.toggleAttribute("data-complete", segmentModel.complete);
      segment.setAttribute("aria-label", `${builderCopy("step", { current: step, total: stepCount })}: ${builderCopy(segmentModel.title)}`);
      if (segmentModel.current) segment.setAttribute("aria-current", "step");
      else segment.removeAttribute("aria-current");
    });
  }
  $("btnCloseNewTemplate")?.setAttribute("aria-label", builderCopy("close"));
  if ($("btnBuilderBack")) $("btnBuilderBack").hidden = model.hideProgress;
  const valid = getTemplateBuilderStepValidity();
  if ($("btnBuilderNext")) {
    $("btnBuilderNext").hidden = model.create;
    $("btnBuilderNext").disabled = !valid;
    $("btnBuilderNext").textContent = builderCopy("next");
  }
  if ($("btnCreateNewTemplate")) {
    $("btnCreateNewTemplate").hidden = !(model.create);
    $("btnCreateNewTemplate").disabled = !valid;
    $("btnCreateNewTemplate").textContent = builderCopy("create");
  }
  if ($("btnBuilderBack")) $("btnBuilderBack").textContent = builderCopy("back");
  if ($("btnCancelNewTemplate")) $("btnCancelNewTemplate").textContent = builderCopy("cancel");
  syncTemplateBuilderConditionalControls();
  // The shared selects render a button; keep its accessible name in sync with
  // the visible label, including after a language change.
  elNewTemplateModal?.querySelectorAll("select").forEach((select) => {
    const label = select.labels?.[0];
    const labelText = label?.querySelector(":scope > span")?.textContent || label?.textContent;
    if (labelText) select._customSelectButton?.setAttribute("aria-label", labelText.trim());
  });
  finishResize();
  if (stepChanged) {
    elNewTemplateModal?.querySelector(".templateWizard__content")?.scrollTo({ top: 0, behavior: "instant" });
    if (!elNewTemplateModal?.classList.contains("hidden")) {
      elNewTemplateModal?.querySelector(".templateWizard")?.focus({ preventScroll: true });
    }
  }
}

function resetTemplateBuilder() {
  templateBuilderDraft = createDefaultTemplatePresetDraft();
  templateBuilderStep = 0;
  templateBuilderRenderedStep = null;
  writeTemplateBuilderBaseControls(templateBuilderDraft.base);
  populateNewTemplateOptions();
  const symbolSelect = $("builderSymbolSize");
  if (symbolSelect) populateMaterialSelect(symbolSelect, DATA_MATRIX_SYMBOLS.map((item) => ({ value: item.name, label: item.name })), "22X22");
  if ($("builderSnValue")) $("builderSnValue").value = "000000";
  const moduleSizeSelect = $("builderModuleSize");
  if (moduleSizeSelect) {
    populateMaterialSelect(
      moduleSizeSelect,
      DATA_MATRIX_MODULE_SIZES.map((value) => {
        const formatted = formatDataMatrixModuleSize(value);
        return { value: formatted, label: formatted };
      }),
      "0.50"
    );
  }
  document.querySelectorAll("[data-builder-field]").forEach((checkbox) => { checkbox.checked = false; checkbox.disabled = false; });
  renderTemplateBuilderStep();
}

function getTemplateBuilderActionPlan(action, value, step, valid = true) {
  const updates = [], controls = [];
  if (action === "next" && !valid) return { render: false, updates, controls };
  if (action === "kind" || action === "source") updates.push({ path: [action === "kind" ? "creationKind" : "dataSourceMode"], value });
  if (action === "sn") controls.push({ id: "builderSnValue", value: value === "13" ? "0000000000000" : "000000" });
  if (action === "counter") updates.push({ path: ["partyCode", "withBoxCounter"], value: value === "true" });
  if (action === "gtin") updates.push({ path: ["partyCode", "gtinFieldName"], value });
  if (action === "weight") {
    updates.push({ path: ["partyCode", "withWeight"], value: value === "true" });
    if (value === "true") {
      updates.push({ path: ["dataMatrix", "symbolSize"], value: "24X24" });
      controls.push({ id: "builderSymbolSize", value: "24X24" });
    }
  }
  return { render: true, updates, controls, ...(action === "next" ? { step: step + 1 } : action === "back" ? { step: Math.max(0, step - 1) } : {}) };
}

function applyTemplateBuilderAction(action, value) {
  const plan = getTemplateBuilderActionPlan(action, value, templateBuilderStep, action === "next" ? getTemplateBuilderStepValidity() : true);
  if (!plan.render) return;
  for (const update of plan.updates) {
    const target = update.path.length === 1 ? templateBuilderDraft : templateBuilderDraft[update.path[0]];
    target[update.path.at(-1)] = update.value;
  }
  for (const control of plan.controls) { const element = $(control.id); if (element) element.value = control.value; }
  if (Object.hasOwn(plan, "step")) templateBuilderStep = plan.step;
  renderTemplateBuilderStep();
}

function initTemplatePresetBuilder() {
  const modal = elNewTemplateModal;
  if (!modal || modal.dataset.builderReady === "1") return;
  modal.dataset.builderReady = "1";
  modal.addEventListener("pointerdown", (event) => {
    const card = modal.querySelector(".templateWizard");
    if (!card?.contains(event.target)) return;
    const control = event.target.closest("button, input, select, textarea, label, a, [tabindex], [contenteditable]");
    if (!control || control === card) card.focus({ preventScroll: true });
  });
  $("btnCloseNewTemplate")?.addEventListener("click", closeNewTemplateModal);
  modal.querySelectorAll("[data-builder-kind]").forEach((button) => button.addEventListener("click", () => {
    applyTemplateBuilderAction("kind", button.dataset.builderKind);
  }));
  modal.querySelectorAll("[data-builder-source]").forEach((button) => button.addEventListener("click", () => {
    applyTemplateBuilderAction("source", button.dataset.builderSource);
  }));
  modal.querySelectorAll("[data-builder-sn-length]").forEach((button) => button.addEventListener("click", () => {
    const snValue = $("builderSnValue");
    if (!snValue) return;
    applyTemplateBuilderAction("sn", button.dataset.builderSnLength);
  }));
  modal.querySelectorAll("[data-builder-box-counter]").forEach((button) => button.addEventListener("click", () => {
    applyTemplateBuilderAction("counter", button.dataset.builderBoxCounter);
  }));
  modal.querySelectorAll("[data-builder-party-gtin]").forEach((button) => button.addEventListener("click", () => {
    applyTemplateBuilderAction("gtin", button.dataset.builderPartyGtin);
  }));
  modal.querySelectorAll("[data-builder-party-weight]").forEach((button) => button.addEventListener("click", () => {
    applyTemplateBuilderAction("weight", button.dataset.builderPartyWeight);
  }));
  modal.querySelectorAll("input, select").forEach((control) => control.addEventListener("change", () => {
    if (control === elNewTemplatePrinterModel) synchronizeTemplateBuilderPrinterModel(control.value);
    renderTemplateBuilderStep();
  }));
  $("btnBuilderNext")?.addEventListener("click", () => {
    applyTemplateBuilderAction("next");
  });
  $("btnBuilderBack")?.addEventListener("click", () => {
    applyTemplateBuilderAction("back");
  });
  modal.addEventListener("keydown", (event) => {
    if (["Enter", " ", "ArrowDown"].includes(event.key) && event.target.matches(".customSelect__button") && activeCustomSelect?.selectEl?.closest("#newTemplateModal")) {
      const menu = $("customSelectMenu");
      (menu?.querySelector('[aria-selected="true"]') || menu?.querySelector(".customSelectOption"))?.focus();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (modal.classList.contains("hidden")) return;
    const targetModal = event.target.closest(".modal");
    if (targetModal && targetModal !== modal) return;
    const select = typeof activeCustomSelect !== "undefined" && activeCustomSelect?.selectEl?.closest("#newTemplateModal")
      ? activeCustomSelect.selectEl : null;
    const inMenu = select && event.target.closest("#customSelectMenu");
    if (select && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeCustomSelect();
      select._customSelectButton?.focus();
      return;
    }
    if (inMenu && ["ArrowDown", "ArrowUp", "Home", "End", "Enter", " "].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Enter" || event.key === " ") {
        document.activeElement?.click();
        select._customSelectButton?.focus();
      } else {
        const options = Array.from($("customSelectMenu").querySelectorAll(".customSelectOption"));
        const index = options.indexOf(document.activeElement);
        const next = getTemplateBuilderNavigationIndex(index, options.length, event.key);
        options[next]?.focus();
      }
      return;
    }
    if (event.key === "Tab") {
      const origin = inMenu ? select._customSelectButton : document.activeElement;
      if (select) closeCustomSelect();
      const controls = getTemplateBuilderFocusableControls();
      const index = controls.indexOf(origin);
      const next = getTemplateBuilderNavigationIndex(index, controls.length, event.key, event.shiftKey, true);
      event.preventDefault();
      controls[next]?.focus();
    } else if (event.target.matches('[role="radio"]') && ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const options = Array.from(event.target.closest('[role="radiogroup"]').querySelectorAll('[role="radio"]'));
      const index = options.indexOf(event.target);
      const next = getTemplateBuilderNavigationIndex(index, options.length, event.key);
      options[next]?.click();
      options[next]?.focus();
    } else if (event.key === "Enter" && event.target.matches("input[data-builder-field]")) {
      event.preventDefault();
      event.target.click();
    }
  }, true);
  if (typeof onUiLanguageChange === "function") onUiLanguageChange(renderTemplateBuilderStep);
}

function createTemplateFromBuilderDialog() {
  if (!elNewTemplateModal || elNewTemplateModal.classList.contains("hidden") || elNewTemplateModal.dataset.creating === "1") return false;
  elNewTemplateModal.dataset.creating = "1";
  try {
    const draft = readTemplateBuilderDraft();
    if (draft.creationKind === "empty") {
      createNewTemplateFromDialog();
      return true;
    }
    const result = generateTemplatePreset(draft);
    if (!result.ok) {
      renderTemplateBuilderSummary();
      return false;
    }
    const committed = commitGeneratedTemplatePreset(result);
    if (committed) closeNewTemplateModal();
    return committed;
  } finally {
    delete elNewTemplateModal.dataset.creating;
  }
}

globalThis.createDefaultTemplatePresetDraft = createDefaultTemplatePresetDraft;
globalThis.normalizeTemplatePresetDraft = normalizeTemplatePresetDraft;
globalThis.synchronizeTemplatePresetDraftPrinter = synchronizeTemplatePresetDraftPrinter;
globalThis.validateTemplatePresetDraft = validateTemplatePresetDraft;
globalThis.generateTemplatePreset = generateTemplatePreset;
globalThis.calculatePresetLayout = calculatePresetLayout;
globalThis.fitFieldsIntoTemplate = fitFieldsIntoTemplate;
globalThis.commitGeneratedTemplatePreset = commitGeneratedTemplatePreset;
globalThis.createDataMatrixHelperFields = createDataMatrixHelperFields;
globalThis.createDataMatrixField = createDataMatrixField;
globalThis.initTemplatePresetBuilder = initTemplatePresetBuilder;
globalThis.resetTemplateBuilder = resetTemplateBuilder;
globalThis.createTemplateFromBuilderDialog = createTemplateFromBuilderDialog;
