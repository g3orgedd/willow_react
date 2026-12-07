/* app.js - CIFF Editor (Videojet / Clarisoft) with LOSSLESS save (2-line, CRLF)
   Key changes for this save model:
   - Lossless save keeps original formatting and only patches specific parts.
   - Existing fields are patched non-invasively: no auto insert/remove of VarText, FixedLen, MaxNoOfChars, etc.
     (we only change them if they already exist in that field block)
   - DateOffsets do not trigger Header rebuild unless they were loaded and marked dirty.
   - Save output stays UTF-16LE + BOM + CRLF + 2 lines (+ final CRLF).
   - OffsetDate references are validated before saving; missing DateOffset blocks save.

   Libraries: Konva.js included in index.html
*/

const MM_TO_PX_BASE = 12;          // 1mm -> px at zoom=100%
const INTERNAL_PER_MM = 100;       // CIFF units: 0.01mm
const SNAP_MM = 0.10;              // snap step in mm
const GRID_MM = 1.0;               // grid step in mm
const GRID_SIZE_OPTIONS = [1, 3, 5, 10];
const DEFAULT_MOVE_STEP = 0.1;
const MOVE_STEP_OPTIONS = [0.1, 0.3, 0.5, 0.7, 1, 1.2, 1.5, 2, 2.5, 3, 5, 7, 10];

function normalizeMoveStep(value) {
  const step = Number(value);
  return MOVE_STEP_OPTIONS.includes(step) ? step : DEFAULT_MOVE_STEP;
}
const ALIGNMENT_SNAP_THRESHOLD_PX = 5;
const CLARISOFT_TEXT_FIELD_HEIGHT_MM_PER_PITCH = 0.4;
const CLARISOFT_TEXT_FIELD_HEIGHT_BY_PITCH = Object.freeze({
  3: 133,
  8: 325,
  10: 392
});
const CLARISOFT_TEXT_FIELD_WIDTH_PER_PITCH_CHARACTER = 19.167;
const CLARISOFT_TEXT_FIELD_TILDE_WIDTH_ADJUST_AT_PITCH_10 = 16;
function getClarisoftTextFieldHeightInternal(pitch, fallbackPitch = 10) {
  const normalized = normalizeTextPitchValue(pitch) ?? normalizeTextPitchValue(fallbackPitch) ?? 10;
  const verified = CLARISOFT_TEXT_FIELD_HEIGHT_BY_PITCH[normalized];
  if (verified != null) return verified;
  return Math.max(1, Math.round(normalized * CLARISOFT_TEXT_FIELD_HEIGHT_MM_PER_PITCH * INTERNAL_PER_MM));
}

function getClarisoftTextFieldWidthInternal(value, pitch = 10, xMag = 100) {
  const normalizedPitch = normalizeTextPitchValue(pitch) ?? 10;
  const normalizedXMag = Number.isFinite(Number(xMag)) && Number(xMag) > 0 ? Number(xMag) : 100;
  const characters = [...String(value ?? "")];
  if (!characters.length) return Math.max(1, Math.round(12 * INTERNAL_PER_MM));
  const tildeCount = characters.filter((character) => character === "~").length;
  const baseWidth = characters.length * normalizedPitch * CLARISOFT_TEXT_FIELD_WIDTH_PER_PITCH_CHARACTER;
  const tildeAdjustment = tildeCount * CLARISOFT_TEXT_FIELD_TILDE_WIDTH_ADJUST_AT_PITCH_10 * (normalizedPitch / 10);
  return Math.max(1, Math.round((baseWidth + tildeAdjustment) * (normalizedXMag / 100)));
}

function normalizeTextPitchValue(value) {
  if (value == null || value === "") return null;
  const next = Math.round(Number(value));
  return Number.isFinite(next) && next > 0 ? next : null;
}

function inferTextPitchFromFieldHeight(field) {
  const heightInternal = Number(field?.geom?.h);
  if (!Number.isFinite(heightInternal) || heightInternal <= 0) return null;
  const heightMm = heightInternal / INTERNAL_PER_MM;
  const pitch = Math.round(heightMm / CLARISOFT_TEXT_FIELD_HEIGHT_MM_PER_PITCH);
  return pitch > 0 ? pitch : null;
}

function getEffectiveTextPitch(field, fallback = 10) {
  const explicitPitch = normalizeTextPitchValue(field?.text?.pitch);
  const inferredPitch = inferTextPitchFromFieldHeight(field);
  if (explicitPitch == null) return normalizeTextPitchValue(field?.text?.defaultPitch) ?? inferredPitch ?? fallback;
  // An explicit CIFF Pitch is source data. Geometry is only an inference source
  // when the tag is absent; otherwise a no-op save could rewrite valid files.
  return explicitPitch;
}

const DM_HELPER_NAMES = Object.freeze({
  C1: "C1",
  GTIN: "GTIN",
  C2: "C2",
  SN: "SN",
  C3: "C3",
  KRIPTO: "KRIPTO",
  C4: "C4",
  KRIPTO2: "KRIPTO2"
});
const DM_LEGACY_HELPER_NAMES = Object.freeze({
  CYRILLIC_C1: "\u04211",
  CYRILLIC_C2: "\u04212",
  CYRILLIC_C3: "\u04213"
});

const DM_LEGACY_HELPER_ALIASES = Object.freeze({
  [DM_HELPER_NAMES.C1]: DM_LEGACY_HELPER_NAMES.CYRILLIC_C1,
  [DM_HELPER_NAMES.C2]: DM_LEGACY_HELPER_NAMES.CYRILLIC_C2,
  [DM_HELPER_NAMES.C3]: DM_LEGACY_HELPER_NAMES.CYRILLIC_C3
});

const DM_HELPER_SPECS = Object.freeze({
  [DM_HELPER_NAMES.C1]: Object.freeze({ mode: "fixed", defaultValue: "~101", maxChars: 4, editorMaxChars: 4, pitch: 10 }),
  [DM_HELPER_NAMES.GTIN]: Object.freeze({ mode: "user", defaultValue: "0".repeat(14), maxChars: 14, editorMaxChars: 14, pitch: 10 }),
  [DM_HELPER_NAMES.C2]: Object.freeze({ mode: "fixed", defaultValue: "21", maxChars: 2, editorMaxChars: 2, pitch: 10 }),
  [DM_HELPER_NAMES.SN]: Object.freeze({ mode: "user", defaultValue: "0".repeat(6), maxChars: 6, editorMaxChars: null, pitch: 10 }),
  [DM_HELPER_NAMES.C3]: Object.freeze({ mode: "fixed", defaultValue: "~d02993", maxChars: 7, editorMaxChars: 7, pitch: 10 }),
  [DM_HELPER_NAMES.KRIPTO]: Object.freeze({ mode: "user", defaultValue: "0".repeat(4), maxChars: 4, editorMaxChars: 4, pitch: 10 }),
  [DM_HELPER_NAMES.C4]: Object.freeze({ mode: "fixed", defaultValue: "~d02992", maxChars: 7, editorMaxChars: 7, pitch: 10 }),
  [DM_HELPER_NAMES.KRIPTO2]: Object.freeze({ mode: "user", defaultValue: "0".repeat(44), maxChars: 44, editorMaxChars: 44, pitch: 10 })
});

function getDataMatrixHelperMaxChars(name, value = null) {
  const spec = DM_HELPER_SPECS[name] || null;
  if (!spec) return null;
  if (name === DM_HELPER_NAMES.SN) {
    const selectedLength = String(value ?? "").length;
    if (selectedLength === 6 || selectedLength === 13) return selectedLength;
  }
  return spec.maxChars ?? null;
}

const PARTY_CODE_HELPER_SPECS = Object.freeze({
  C1: Object.freeze({ mode: "fixed", defaultValue: "~101", maxChars: 4, pitch: 10 }),
  GTIN: Object.freeze({ mode: "user", defaultValue: "0".repeat(14), maxChars: 14, pitch: 10 }),
  GTIN2: Object.freeze({ mode: "user", defaultValue: "0".repeat(14), maxChars: 14, pitch: 10 }),
  C2: Object.freeze({ mode: "fixed", defaultValue: "11", maxChars: 2, pitch: 10 }),
  PRODUCT_DATE: Object.freeze({ mode: "user", defaultValue: "000000", maxChars: 6, pitch: 10 }),
  C3: Object.freeze({ mode: "fixed", defaultValue: "10", maxChars: 2, pitch: 10 }),
  SN: Object.freeze({ mode: "user", defaultValue: "000000", maxChars: null, pitch: 10 }),
  C4: Object.freeze({ mode: "fixed", defaultValue: "21", maxChars: 2, pitch: 10 }),
  BOX_COUNTER: Object.freeze({ mode: "user", defaultValue: "00000", maxChars: 5, pitch: 10 }),
  C5: Object.freeze({ mode: "fixed", defaultValue: "3101", maxChars: 4, pitch: 10 }),
  WEIGHT: Object.freeze({ mode: "user", defaultValue: "000000", maxChars: 6, pitch: 10 })
});
const PARTY_CODE_COMPOSITIONS = Object.freeze({
  normal: Object.freeze({
    requiredSegments: Object.freeze(["C1", "GTIN2", "C2", "PRODUCT_DATE", "C3", "SN"]),
    fixedFields: Object.freeze({ C1: "~101", C2: "11", C3: "10" }),
    helperSpecs: PARTY_CODE_HELPER_SPECS
  }),
  "box-counter": Object.freeze({
    requiredSegments: Object.freeze(["C1", "GTIN2", "C2", "PRODUCT_DATE", "C3", "SN", "C4", "BOX_COUNTER"]),
    fixedFields: Object.freeze({ C1: "~101", C2: "11", C3: "10", C4: "21" }),
    helperSpecs: PARTY_CODE_HELPER_SPECS
  })
});

function getPartyCodeComposition(withBoxCounter = false, gtinFieldName = "GTIN2", withWeight = false) {
  const composition = PARTY_CODE_COMPOSITIONS[withBoxCounter ? "box-counter" : "normal"];
  if (gtinFieldName !== "GTIN" && !withWeight) return composition;
  const requiredSegments = composition.requiredSegments.flatMap((name) => withWeight && name === "C3" ? ["C5", "WEIGHT", name] : [name])
    .map((name) => name === "GTIN2" && gtinFieldName === "GTIN" ? "GTIN" : name);
  return { ...composition, requiredSegments,
    fixedFields: withWeight ? { ...composition.fixedFields, C5: "3101" } : composition.fixedFields };
}

const DM_COMPOSITIONS = {
  short: {
    requiredSegments: [DM_HELPER_NAMES.C1, DM_HELPER_NAMES.GTIN, DM_HELPER_NAMES.C2, DM_HELPER_NAMES.SN, DM_HELPER_NAMES.C3, DM_HELPER_NAMES.KRIPTO],
    fixedFields: { [DM_HELPER_NAMES.C1]: "~101", [DM_HELPER_NAMES.C2]: "21", [DM_HELPER_NAMES.C3]: "~d02993" },
    disallowedFields: [DM_HELPER_NAMES.C4, DM_HELPER_NAMES.KRIPTO2]
  },
  long: {
    requiredSegments: [DM_HELPER_NAMES.C1, DM_HELPER_NAMES.GTIN, DM_HELPER_NAMES.C2, DM_HELPER_NAMES.SN, DM_HELPER_NAMES.C3, DM_HELPER_NAMES.KRIPTO, DM_HELPER_NAMES.C4, DM_HELPER_NAMES.KRIPTO2],
    fixedFields: { [DM_HELPER_NAMES.C1]: "~101", [DM_HELPER_NAMES.C2]: "21", [DM_HELPER_NAMES.C3]: "~d02991", [DM_HELPER_NAMES.C4]: "~d02992" }
  },
  party: getPartyCodeComposition(false),
  "party-box": getPartyCodeComposition(true)
};
// Dimension profiles preserve an existing party recipe. Explicit party
// profiles choose its sources independently of the previous composition.
const DM_PROFILES = {
  "20X20": { ...DM_COMPOSITIONS.short, symbolSize: "20X20" },
  "22X22": { ...DM_COMPOSITIONS.short, symbolSize: "22X22" },
  "24X24": { ...DM_COMPOSITIONS.short, symbolSize: "24X24" },
  "36X36": { ...DM_COMPOSITIONS.long, symbolSize: "36X36" },
  ...Object.fromEntries(["GTIN2", "GTIN"].flatMap((gtinFieldName) => (
    [false, true].flatMap((withWeight) => [false, true].map((withBoxCounter) => [
      `party${withWeight ? "-weight" : ""}${withBoxCounter ? "-box" : ""}-${gtinFieldName.toLowerCase()}`,
      {
        symbolSize: withWeight ? "24X24" : "22X22",
        partyCode: { gtinFieldName, withWeight, withBoxCounter },
        labelKey: `datamatrix.profileParty${withWeight ? "Weight" : ""}${withBoxCounter ? "Box" : ""}`
      }
    ]))
  )))
};
const DM_HELPER_FIELD_NAMES = [...new Set(Object.values(DM_COMPOSITIONS).flatMap((profile) => [
  ...(profile.requiredSegments || []),
  ...(profile.disallowedFields || [])
]))];

const DATA_MATRIX_SYMBOLS = [
  {
    name: "14X14",
    symbolRows: 14,
    symbolCols: 14,
    dataRegionRows: 12,
    dataRegionCols: 12,
    regionRows: 1,
    regionCols: 1,
    dataCodewords: 8,
    errorCodewords: 10
  },
  {
    name: "16X16",
    symbolRows: 16,
    symbolCols: 16,
    dataRegionRows: 14,
    dataRegionCols: 14,
    regionRows: 1,
    regionCols: 1,
    dataCodewords: 12,
    errorCodewords: 12
  },
  {
    name: "18X18",
    symbolRows: 18,
    symbolCols: 18,
    dataRegionRows: 16,
    dataRegionCols: 16,
    regionRows: 1,
    regionCols: 1,
    dataCodewords: 18,
    errorCodewords: 14
  },
  {
    name: "20X20",
    symbolRows: 20,
    symbolCols: 20,
    dataRegionRows: 18,
    dataRegionCols: 18,
    regionRows: 1,
    regionCols: 1,
    dataCodewords: 22,
    errorCodewords: 18
  },
  {
    name: "22X22",
    symbolRows: 22,
    symbolCols: 22,
    dataRegionRows: 20,
    dataRegionCols: 20,
    regionRows: 1,
    regionCols: 1,
    dataCodewords: 30,
    errorCodewords: 20
  },
  {
    name: "24X24",
    symbolRows: 24,
    symbolCols: 24,
    dataRegionRows: 22,
    dataRegionCols: 22,
    regionRows: 1,
    regionCols: 1,
    dataCodewords: 36,
    errorCodewords: 24
  },
  {
    name: "26X26",
    symbolRows: 26,
    symbolCols: 26,
    dataRegionRows: 24,
    dataRegionCols: 24,
    regionRows: 1,
    regionCols: 1,
    dataCodewords: 44,
    errorCodewords: 28
  },
  {
    name: "32X32",
    symbolRows: 32,
    symbolCols: 32,
    dataRegionRows: 14,
    dataRegionCols: 14,
    regionRows: 2,
    regionCols: 2,
    dataCodewords: 62,
    errorCodewords: 36
  },
  {
    name: "36X36",
    symbolRows: 36,
    symbolCols: 36,
    dataRegionRows: 16,
    dataRegionCols: 16,
    regionRows: 2,
    regionCols: 2,
    dataCodewords: 86,
    errorCodewords: 42
  }
];
const DATA_MATRIX_SYMBOLS_BY_NAME = new Map(DATA_MATRIX_SYMBOLS.map((info) => [info.name, {
  ...info,
  dataRows: info.dataRegionRows * info.regionRows,
  dataCols: info.dataRegionCols * info.regionCols
}]));
const DATA_MATRIX_SYMBOL_SIZE_OPTIONS = [...DATA_MATRIX_SYMBOLS.map((info) => info.name), "Auto"];
const DATA_MATRIX_MODULE_SIZES = Array.from({ length: 60 }, (_, index) => Number((((index + 1) / 12)).toFixed(2)));
const ALLOWED_ORIENTATIONS = [0, 90, 180, 270];
const TIME_TEXT_FORMATS = ["HH:mm", "hh:mm", "h:mm", "HH:mm:ss", "h:m:s", "hh:mm:ss"];
const TEXT_SEPARATOR_OPTIONS = [
  { value: "", label: "\u0411\u0435\u0437 \u0441\u0435\u043f\u0430\u0440\u0430\u0442\u043e\u0440\u0430" },
  { value: " ", label: "\u041f\u0440\u043e\u0431\u0435\u043b ( )" },
  { value: ":", label: "\u0414\u0432\u043e\u0435\u0442\u043e\u0447\u0438\u0435 (:)" },
  { value: ".", label: "\u0422\u043e\u0447\u043a\u0430 (.)" },
  { value: ",", label: "\u0417\u0430\u043f\u044f\u0442\u0430\u044f (,)" },
  { value: "-", label: "\u0422\u0438\u0440\u0435 (-)" },
  { value: "\\", label: "\u041e\u0431\u0440\u0430\u0442\u043d\u044b\u0439 \u0441\u043b\u044d\u0448 (\\)" }
];
const TIME_SEPARATOR_OPTIONS = TEXT_SEPARATOR_OPTIONS;
const DATE_TEXT_FORMAT_OPTIONS = [
  { value: "dd/MMM::en", format: "dd/MMM", locale: "en", label: "dd/MMM (EN)" },
  { value: "dd/MM/yy::en", format: "dd/MM/yy", locale: "en", label: "dd/MM/yy" },
  { value: "dd/MM/yyyy::en", format: "dd/MM/yyyy", locale: "en", label: "dd/MM/yyyy" },
  { value: "dd/MMM/yyyy::en", format: "dd/MMM/yyyy", locale: "en", label: "dd/MMM/yyyy (EN)" },
  { value: "dd/MMM/yyyy::ru", format: "dd/MMM/yyyy", locale: "ru", label: "dd/MMM/yyyy (RU)" },
  { value: "MM/dd/yy::en", format: "MM/dd/yy", locale: "en", label: "MM/dd/yy" },
  { value: "MMM/yy::en", format: "MMM/yy", locale: "en", label: "MMM/yy (EN)" },
  { value: "MMM/yy::ru", format: "MMM/yy", locale: "ru", label: "MMM/yy (RU)" }
];
const DATE_SEPARATOR_OPTIONS = TEXT_SEPARATOR_OPTIONS;
const MONTH_NAMES = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  ru: ["\u044f\u043d\u0432", "\u0444\u0435\u0432", "\u043c\u0430\u0440", "\u0430\u043f\u0440", "\u043c\u0430\u0439", "\u0438\u044e\u043d", "\u0438\u044e\u043b", "\u0430\u0432\u0433", "\u0441\u0435\u043d", "\u043e\u043a\u0442", "\u043d\u043e\u044f", "\u0434\u0435\u043a"]
};
const DATE_MONTH_NAMES = MONTH_NAMES;

const EMPTY_TEMPLATE_PRINTER_MODELS = ["6530", "6420", "6330", "6320"];
const EMPTY_TEMPLATE_PRINT_MODES = ["Intermittent", "Continuous"];
const TEMPLATE_TARGET_PRINTER_MODELS = [
  "DataFlex 6530(53mm)",
  "DataFlex 6530(107mm)",
  "DataFlex 6420(53mm)",
  "DataFlex 6420(107mm)",
  "DataFlex 6330(32mm)",
  "DataFlex 6330(53mm)",
  "DataFlex 6320(32mm)",
  "DataFlex 6320(53mm)",
  "DataFlex 6230(32mm)",
  "DataFlex 6210(32mm)"
];
const PRINTER_MODEL_GROUP_WIDTHS = ["32", "53", "107"];
const TEMPLATE_32MM_MAX_IMAGE_WIDTH = 3200;
const TEMPLATE_107MM_MAX_IMAGE_WIDTH = 10667;
const DEFAULT_TEMPLATE_TARGET_PRINTER_MODEL = TEMPLATE_TARGET_PRINTER_MODELS[0];
const PRINTER_HEAD_CAPABILITIES = Object.freeze({
  "32mm": Object.freeze({ maxImageWidth: 3200, maxImageHeight: 7500, xRes: 0.12, yRes: 0.12, xResText: "0.120000" }),
  "53mm": Object.freeze({ maxImageWidth: 5333, maxImageHeight: 7500, xRes: 0.12, yRes: 0.12, xResText: "0.120000" }),
  "107mm": Object.freeze({ maxImageWidth: 10667, maxImageHeight: 7500, xRes: 0.12, yRes: 0.12, xResText: "0.120000" })
});
const PRINTER_CAPABILITIES = Object.freeze(Object.fromEntries(
  TEMPLATE_TARGET_PRINTER_MODELS.map((model) => {
    const head = model.match(/\((32|53|107)mm\)/i)?.[1];
    const capabilities = PRINTER_HEAD_CAPABILITIES[`${head}mm`];
    // Installed native mapping: 6230 -> Independence(32mm), 8 dots/mm in
    // both modes. Resolution belongs to the coder, not merely the head width.
    return [model, model === "DataFlex 6230(32mm)"
      ? Object.freeze({ ...capabilities, xRes: 0.08, yRes: 0.08, xResText: "0.080000" })
      : capabilities];
  })
));
const EMPTY_TEMPLATE_SUBIMAGE = {
  imageWidth: 5333,
  imageHeight: 7500,
  maxImageWidth: 5333,
  maxImageHeight: 7500,
  xRes: "0.120000",
  currentOrientation: 0
};

// ---------- State ----------
let state = {
  xmlDoc: null,
  xmlText: "",              // original text (as loaded)
  line1: "",                // xml declaration line (kept)
  line2: "",                // ImageDesign single line (kept)
  lineEnding: "\r\n",        // we'll always output CRLF

  docMeta: {
    version: null,
    units: 0,
    designedFor: "",
    clStVersionInfo: "",
    printerModel: DEFAULT_TEMPLATE_TARGET_PRINTER_MODEL,
    printMode: EMPTY_TEMPLATE_PRINT_MODES[0]
  },
  subImage: {
    imageReference: "1",
    width: 0,
    height: 0,
    maxWidth: 0,
    maxHeight: 0,
    workspaceWidth: 0,
    workspaceHeight: 0,
    xRes: 0.12,
    yRes: null,
    orientation: 0,
    usedSizeDirty: false
  },

  dateOffsets: [],          // parsed from Header DateOffset
  dateOffsetsLoaded: false,
  dateOffsetsDirty: false,

  fields: [],               // parsed from SubImage Field
  fieldByName: new Map(),

  selectedName: null,
  selectedNames: [],
  showHiddenOnCanvas: false,
  gridMm: GRID_MM,
  moveStep: DEFAULT_MOVE_STEP,

  validation: {
    invalidPrintableFieldNames: [],
    invalidHardwareFieldNames: [],
    structuralErrors: []
  }
};

function getTextEntryMode(field) {
  if (!field?.data) return "fixed";
  if (field.data.textEntryMode === "user" || field.data.textEntryMode === "fixed") return field.data.textEntryMode;
  if (field.data.hasVarText === true) return "user";
  if (field.data.hasVarText === false) return "fixed";
  if (
    field.fldType === "FixedText" &&
    field.data.staticAttr === "0" &&
    (((field.data.userEnterData ?? "") !== "") || ((field.data.mask ?? "") !== ""))
  ) {
    return "user";
  }
  return "fixed";
}

function isUserEnteredTextField(field) {
  return field?.fldType === "FixedText" && getTextEntryMode(field) === "user";
}

function getFieldSubtypeLabel(field) {
  if (!field) return "";
  if (field.fldType === "FixedText") {
    return isUserEnteredTextField(field) ? "UserEnteredText" : "FixedText";
  }
  return field.fldType || "";
}

function wantsVarTextStructure(field) {
  if (!field?.data) return false;
  if (field.fldType === "FixedText") return isUserEnteredTextField(field);
  return ((field.data.userEnterData ?? "") !== "") || ((field.data.mask ?? "") !== "");
}

function getStoredTextFieldValue(field) {
  if (!field) return "";
  if (isUserEnteredTextField(field)) {
    return field.data.userEnterData || field.data.defaultValue || field.calcData || "";
  }
  return field.calcData || field.data?.defaultValue || field.data?.userEnterData || "";
}

function canEditCode128Data(field) {
  const code = field.barcode?.code128;
  const data = field.data;
  return !!code && !Number(code.manualEncoding) && (!data.hasMultipleDataObjects || Array.isArray(data.code128Segments)) &&
    !data.srcData && !data.encryption &&
    !data.hasVarText && !data.fixedLen && !data.mask && !data.referenceAttr && !Number(data.parseAttr) &&
    [0, 5].includes(Number(data.dataType));
}

function getCode128SourceSegments(field) {
  const data = field.data;
  if (Array.isArray(data.code128Segments)) return data.code128Segments.filter(segment => segment.srcField);
  if (!data.srcField || data.hasMultipleDataObjects) return [];
  return [{ index: 0, sourceObjectIndex: field.sourceName == null ? null : 0, dataType: 5,
    srcField: data.srcField, defaultValue: data.defaultValue, startChar: data.startChar,
    noOfChars: data.noOfChars, selectMode: data.selectMode }];
}

function linkedBarcodeUsesSource(field, name) {
  if (field.barcode?.code128) return getCode128SourceSegments(field).some(segment => segment.srcField === name);
  return !!field.barcode?.qr && field.data?.srcField === name;
}

function getFieldFromLookup(fieldByName, name) {
  if (!fieldByName || !name) return null;
  if (typeof fieldByName.get === "function") return fieldByName.get(name) ?? null;
  if (Array.isArray(fieldByName)) return fieldByName.find((field) => field?.name === name) ?? null;
  return fieldByName[name] ?? null;
}

function getDataMatrixSegmentValue(segment, fieldByName = null) {
  const sourceField = getFieldFromLookup(fieldByName, segment?.srcField);
  if (sourceField) return String(getStoredTextFieldValue(sourceField));
  return String(segment?.defaultValue ?? "");
}

function buildDataMatrixCalcData(dmField, fieldByName = null) {
  const segments = dmField?.barcode?.dataMatrix?.segments;
  if (!Array.isArray(segments)) return "";
  return segments.map((segment) => getDataMatrixSegmentValue(segment, fieldByName)).join("");
}

function synchronizeDataMatrixDerivedState(dmField, fieldByName = null) {
  const dm = dmField?.barcode?.dataMatrix;
  if (!dm || !Array.isArray(dm.segments)) return false;

  let changed = false;
  dm.segments.forEach((segment, index) => {
    if (segment.index !== index) {
      segment.index = index;
      changed = true;
    }
    const nextDefault = getDataMatrixSegmentValue(segment, fieldByName);
    if (String(segment.defaultValue ?? "") !== nextDefault) {
      segment.defaultValue = nextDefault;
      changed = true;
    }
  });

  const nextCalcData = buildDataMatrixCalcData(dmField);
  if (String(dmField.calcData ?? "") !== nextCalcData) {
    dmField.calcData = nextCalcData;
    changed = true;
  }
  return changed;
}

function synchronizeAllDataMatrixDerivedState(fields, fieldByName = null) {
  const list = Array.isArray(fields) ? fields : [];
  const lookup = fieldByName || new Map(list.map((field) => [field.name, field]));
  let changed = false;
  list.forEach((field) => {
    if (synchronizeDataMatrixDerivedState(field, lookup)) changed = true;
  });
  return changed;
}

function validateDataMatrixDerivedState(dmField, fieldByName = null) {
  const dm = dmField?.barcode?.dataMatrix;
  if (!dm || !Array.isArray(dm.segments)) return [];
  const issues = [];
  dm.segments.forEach((segment, index) => {
    if (segment.index !== index) {
      issues.push({ code: "segment-index", index, actual: segment.index, expected: index });
    }
    if (segment.srcField) {
      const sourceField = getFieldFromLookup(fieldByName, segment.srcField);
      if (!sourceField) {
        issues.push({ code: "missing-source", index, sourceName: segment.srcField });
      } else {
        const expected = String(getStoredTextFieldValue(sourceField));
        const actual = String(segment.defaultValue ?? "");
        if (actual !== expected) issues.push({ code: "segment-default", index, sourceName: segment.srcField, actual, expected });
      }
    }
  });
  const expectedCalcData = buildDataMatrixCalcData(dmField, fieldByName);
  const actualCalcData = String(dmField.calcData ?? "");
  if (actualCalcData !== expectedCalcData) {
    issues.push({ code: "calc-data", actual: actualCalcData, expected: expectedCalcData });
  }
  return issues;
}

function getNextClarisoftFieldName(existingNames = []) {
  const names = new Set(Array.from(existingNames || [], (item) => String(item?.name ?? item ?? "")));
  let index = 0;
  while (names.has(`Field${String(index).padStart(2, "0")}`)) index += 1;
  return `Field${String(index).padStart(2, "0")}`;
}

function normalizeDataMatrixSymbolSizeValue(value, fallback = "Auto") {
  const raw = String(value ?? "").trim();
  if (!raw) return fallback;
  const normalized = raw.toUpperCase();
  if (normalized === "AUTO") return "Auto";
  return DATA_MATRIX_SYMBOLS_BY_NAME.get(normalized)?.name ?? normalized;
}

function getDataMatrixComposition(symbolSize) {
  const match = normalizeDataMatrixSymbolSizeValue(symbolSize, "Auto").match(/^(\d+)X(\d+)$/i);
  return match && Math.max(Number(match[1]), Number(match[2])) >= 32 ? "long" : "short";
}

function getDataMatrixFieldComposition(dmField, symbolSize = dmField?.barcode?.dataMatrix?.symbolSize) {
  const sources = new Set((dmField?.barcode?.dataMatrix?.segments || []).map((segment) => segment?.srcField));
  // Infer the recipe from its saved sources so it survives CIFF import without
  // private metadata. Legacy Party.ciff uses C5 for the final "21" helper.
  const partyGtin = sources.has("GTIN2") || (sources.has("GTIN") && !sources.has("KRIPTO") && !sources.has("KRIPTO2"));
  if (partyGtin && ["PRODUCT_DATE", "SN"].every((name) => sources.has(name))) {
    return sources.has("BOX_COUNTER") ? "party-box" : "party";
  }
  return getDataMatrixComposition(symbolSize);
}

// history (simple snapshot)
let history = { undo: [], redo: [] };

// ---------- UI refs ----------
const $ = (id) => document.getElementById(id);

const elFieldsList = $("fieldsList");
const elSearch = $("fieldSearch");
const elFieldFilterButtons = Array.from(document.querySelectorAll("[data-field-filter]"));
let activeFieldFilter = "printed";
let fieldListSelectionAnchorName = null;
const elLeftPanel = $("leftPanel");
const elLeftPanelExpanded = $("leftPanelExpanded");
const elLeftPanelCollapsedActions = $("leftPanelCollapsedActions");
const elLeftPanelSearch = $("leftPanelSearch");
const elLeftAddObjectPopover = $("leftAddObjectPopover");
const elBtnAddObjectCollapsed = $("btnAddObjectCollapsed");
const elBtnToggleFieldSearch = $("btnToggleFieldSearch");
const elBtnToggleFieldSearchCollapsed = $("btnToggleFieldSearchCollapsed");
const elBtnCloseFieldSearch = $("btnCloseFieldSearch");
const elBtnCollapseLeftPanel = $("btnCollapseLeftPanel");
const elBtnExpandLeftPanel = $("btnExpandLeftPanel");
const elPropsEmpty = $("propsEmpty");
const elPropsPanel = $("propsPanel");
const elBtnDelete = $("btnDelete");
const elInspectorPanel = $("inspectorPanel");
const elInspectorExpanded = $("inspectorExpanded");
const elInspectorTitle = $("inspectorTitle");
const elInspectorSubtitle = $("inspectorSubtitle");
const elInspectorNoTemplate = $("inspectorNoTemplate");
const elInspectorObjectContext = $("inspectorObjectContext");
const elInspectorTemplateContext = $("inspectorTemplateContext");
const elInspectorTemplateSections = $("inspectorTemplateSections");
const elObjectAdvancedSection = $("objectAdvancedSection");
const elBtnInspectorCollapse = $("btnInspectorCollapse");
const elBtnInspectorExpand = $("btnInspectorExpand");
const elBtnInspectorObjectMenu = $("btnInspectorObjectMenu");
const elInspectorObjectMenu = $("inspectorObjectMenu");
const elBtnInspectorTogglePrint = $("btnInspectorTogglePrint");
const elBtnInspectorAppSettings = $("btnInspectorAppSettings");
const elInspectorAppSettings = $("inspectorAppSettings");
const elTemplateSizePanel = $("templateSizePanel");
const elTemplateTargetPanel = $("templateTargetPanel");
const elBtnSave = $("btnSave");

const elDmEmpty = $("dmEmpty");
const elDmPanel = $("dmPanel");

const elHiddenEditor = $("hiddenEditor");
const elOffsetsEditor = $("offsetsEditor");

const elCanvasHost = $("canvasHost");
const elTemplateTabs = $("templateTabs");
const elTemplateTabsList = $("templateTabsList");
const elBtnTemplateTabsMenu = $("btnTemplateTabsMenu");
const elTemplateTabMenu = $("templateTabMenu");
const elBtnAddTemplateTab = $("btnAddTemplateTab");
const elRulerTop = $("rulerTop");
const elRulerLeft = $("rulerLeft");

const elToggleGrid = $("toggleGrid");
const elToggleSnap = $("toggleSnap");
const elToggleAlign = $("toggleAlign");
const elGridSizeSelect = $("gridSizeSelect");
const elBtnPanMode = $("btnPanMode");
const elZoomRange = $("zoomRange");
const elZoomLabel = $("zoomLabel");
const elNewTemplateModal = $("newTemplateModal");
const elNewTemplatePrinterModel = $("newTemplatePrinterModel");
const elNewTemplatePrintMode = $("newTemplatePrintMode");
const elNewTemplateWidth = $("newTemplateWidth");
const elNewTemplateHeight = $("newTemplateHeight");
const elDataMatrixModal = $("dataMatrixModal");
const elNewDataMatrixSymbolSize = $("newDataMatrixSymbolSize");
const elNewDataMatrixModuleSize = $("newDataMatrixModuleSize");
const elNewDataMatrixSnValue = $("newDataMatrixSnValue");
const elDataMatrixModalError = $("dataMatrixModalError");
const elBtnConfirmDataMatrix = $("btnConfirmDataMatrix");
const elSaveTemplateModal = $("saveTemplateModal");
const elSaveTemplateName = $("saveTemplateName");
const elTextFieldModal = $("textFieldModal");
const elTextFieldModeFixed = $("textFieldModeFixed");
const elTextFieldModePresets = $("textFieldModePresets");
const elTextFieldPresetList = $("textFieldPresetList");
const elTextFieldPresetError = $("textFieldPresetError");
const elBtnConfirmTextField = $("btnConfirmTextField");
const elCloseTabModal = $("closeTabModal");
const elCloseTabModalTitle = $("closeTabModalTitle");
const elCloseTabModalMessage = $("closeTabModalMessage");
const elBtnCancelCloseTab = $("btnCancelCloseTab");
const elBtnCloseTabWithoutSaving = $("btnCloseTabWithoutSaving");
const elBtnSaveAndCloseTab = $("btnSaveAndCloseTab");
const elConfirmationModal = $("confirmationModal");
const elConfirmationModalTitle = $("confirmationModalTitle");
const elConfirmationModalMessage = $("confirmationModalMessage");
const elBtnCancelConfirmation = $("btnCancelConfirmation");
const elBtnConfirmConfirmation = $("btnConfirmConfirmation");
const elNotificationModal = $("notificationModal");
const elNotificationModalTitle = $("notificationModalTitle");
const elNotificationModalMessage = $("notificationModalMessage");
const elBtnCloseNotification = $("btnCloseNotification");
const elDocumentationModal = $("documentationModal");
const elDocumentationModalTitle = $("documentationModalTitle");
const elFunctionalityDocument = $("functionalityDocument");
const elChangelogDocument = $("changelogDocument");
const elBtnCloseDocumentation = $("btnCloseDocumentation");
const elDataMatrixEditorModal = $("dataMatrixEditorModal");
const elOffsetsEditorModal = $("offsetsEditorModal");
const elHiddenFieldsEditorModal = $("hiddenFieldsEditorModal");
const elBtnCloseDataMatrixEditor = $("btnCloseDataMatrixEditor");
const elBtnCloseOffsetsEditor = $("btnCloseOffsetsEditor");
const elBtnCloseHiddenFieldsEditor = $("btnCloseHiddenFieldsEditor");
// ---------- Konva ----------
let stage, gridLayer, objLayer, uiLayer, transformer, selectionRect, alignmentGuideGroup;
let zoomPct = 100;
let isSpaceDown = false;
let isMobilePanMode = false;
let isPanning = false;
let panStart = null;
let isSelectionBoxActive = false;
let selectionStart = null;
let selectionBoxAdditive = false;
let pendingCanvasPlacement = null;
let suppressCanvasMouseUntil = 0;

function normalizePrintMode(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return EMPTY_TEMPLATE_PRINT_MODES.find((mode) => mode.toLowerCase() === raw) || EMPTY_TEMPLATE_PRINT_MODES[0];
}

function normalizePrinterModel(value) {
  return String(value ?? "").trim() || DEFAULT_TEMPLATE_TARGET_PRINTER_MODEL;
}

function formatPrinterModelDisplayLabel(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s*\(\s*(\d+(?:[.,]\d+)?)\s*mm\s*\)/gi, " ($1 mm)");
}

function getPrinterModelSelectOptions(currentValue = "") {
  const current = String(currentValue ?? "").trim();
  const knownModels = PRINTER_MODEL_GROUP_WIDTHS.flatMap((width) => (
    TEMPLATE_TARGET_PRINTER_MODELS.filter((model) => new RegExp(`\\(${width}mm\\)$`, "i").test(model))
  ));
  const models = current && !TEMPLATE_TARGET_PRINTER_MODELS.includes(current)
    ? [current, ...knownModels]
    : knownModels;

  return models.map((model) => {
    const isKnown = TEMPLATE_TARGET_PRINTER_MODELS.includes(model);
    const width = isKnown ? model.match(/\((32|53|107)mm\)$/i)?.[1] : null;
    return {
      value: model,
      label: formatPrinterModelDisplayLabel(model),
      ...(width ? {
        groupLabel: `${width} mm`,
        menuLabel: model.replace(/\s*\([^)]*\)\s*$/, "").trim()
      } : {})
    };
  });
}

function populateSelectOptions(selectEl, items, currentValue) {
  if (!selectEl) return;
  selectEl.innerHTML = "";
  const current = String(currentValue ?? "");
  const groups = new Map();

  items.forEach((item) => {
    const opt = document.createElement("option");
    const value = String(item.value ?? "");
    const label = String(item.label ?? value);
    const groupLabel = String(item.groupLabel ?? "").trim();
    const menuLabel = String(item.menuLabel ?? "").trim();
    opt.value = value;
    opt.textContent = label;
    if (menuLabel && menuLabel !== label) opt.dataset.menuLabel = menuLabel;
    if (value === current) opt.selected = true;

    if (!groupLabel) {
      selectEl.appendChild(opt);
      return;
    }

    let group = groups.get(groupLabel);
    if (!group) {
      group = document.createElement("optgroup");
      group.label = groupLabel;
      groups.set(groupLabel, group);
      selectEl.appendChild(group);
    }
    group.appendChild(opt);
  });

  selectEl.value = current;
}

function normalizeTemplateTargetPrinterModel(value) {
  const raw = String(value ?? "").trim();
  if (TEMPLATE_TARGET_PRINTER_MODELS.includes(raw)) return raw;
  if (EMPTY_TEMPLATE_PRINTER_MODELS.includes(raw)) return `DataFlex ${raw}(53mm)`;
  return DEFAULT_TEMPLATE_TARGET_PRINTER_MODEL;
}

function getPrinterCapabilities(printerModel) {
  const model = normalizePrinterModel(printerModel);
  if (PRINTER_CAPABILITIES[model]) return PRINTER_CAPABILITIES[model];
  const head = model.match(/\((32|53|107)mm\)/i)?.[1];
  return head ? PRINTER_HEAD_CAPABILITIES[`${head}mm`] ?? null : null;
}

function getKnownPrinterCapabilities(printerModel) {
  const model = String(printerModel ?? "").trim();
  return model ? PRINTER_CAPABILITIES[model] ?? null : null;
}

function getTemplateMaxImageWidthInternal(printerModel) {
  return getPrinterCapabilities(printerModel)?.maxImageWidth ?? EMPTY_TEMPLATE_SUBIMAGE.maxImageWidth;
}

function getTemplateMaxImageHeightInternal(printerModel) {
  return getPrinterCapabilities(printerModel)?.maxImageHeight ?? EMPTY_TEMPLATE_SUBIMAGE.maxImageHeight;
}

function applyPrinterCapabilitiesToSubImage(printerModel, subImage = state.subImage, options = {}) {
  const capabilities = options.allowHeadFallback
    ? getPrinterCapabilities(printerModel)
    : getKnownPrinterCapabilities(printerModel);
  if (!capabilities || !subImage) return null;
  // MaxImage* belongs to the document. The profile supplies only a fallback.
  const validDimension = value => value != null && value !== "" &&
    Number.isSafeInteger(Number(value)) && Number(value) >= 0;
  if (!validDimension(subImage.maxWidth)) {
    subImage.maxWidth = [subImage.workspaceWidth, subImage.width, capabilities.maxImageWidth]
      .find(validDimension) ?? null;
  }
  if (!validDimension(subImage.maxHeight)) {
    subImage.maxHeight = [subImage.workspaceHeight, subImage.height, capabilities.maxImageHeight]
      .find(validDimension) ?? null;
  }
  if (options.updateResolution || !(Number(subImage.xRes) > 0)) {
    subImage.xRes = capabilities.xRes;
  }
  if (options.updateResolution) subImage.yRes = capabilities.yRes ?? capabilities.xRes;
  return capabilities;
}

function buildDesignedForLabel(printerModel, printMode) {
  return `${normalizePrinterModel(printerModel)} - ${normalizePrintMode(printMode)}`;
}

function parseDesignedForMeta(designedFor) {
  const raw = String(designedFor ?? "").trim();
  const match = raw.match(/^(.*?)(?:\s*-\s*(Intermittent|Continuous))?$/i);
  const printerModel = normalizePrinterModel(match?.[1] || raw);
  const printMode = normalizePrintMode(match?.[2]);

  return {
    printerModel,
    printMode,
    designedFor: buildDesignedForLabel(printerModel, printMode)
  };
}

globalThis.CIFF_EDITOR_CORE_READY = true;

