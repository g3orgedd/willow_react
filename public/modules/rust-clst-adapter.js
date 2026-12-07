// Browser/DOM boundary only. The ClSt cipher, RNG, filename envelope, source
// selection, padding and CalculatedData algorithms execute in glyph-core WASM.
// Load after the legacy declarations and before editor bootstrap performs work.
(function exposeRustClStAdapter(root) {
  "use strict";
  root.installGlyphRustClst = function installGlyphRustClst() {
  if (root.GLYPH_RUST_CLST_READY) return false;
  if (!globalThis.glyphRust || typeof globalThis.glyphRust.call !== "function") {
    throw new Error("The Rust ClSt engine has not been initialized.");
  }
  const call = (method, args) => globalThis.glyphRust.call(`clst.${method}`, args);
  const units = (value) => {
    const text = String(value ?? "");
    return Array.from({ length: text.length }, (_, index) => text.charCodeAt(index));
  };
  const fromUnits = (value) => {
    if (value == null) return null;
    const words = Array.isArray(value) ? value : value.units;
    let result = "";
    for (let index = 0; index < words.length; index += 8192) result += String.fromCharCode(...words.slice(index, index + 8192));
    return result;
  };
  const wire = (value) => {
    if (typeof value === "string") {
      // serde_json strings require Unicode scalar values; native CIFF BSTRs do
      // not. Preserve lone surrogates explicitly instead of replacing them.
      for (let i = 0; i < value.length; i += 1) {
        const unit = value.charCodeAt(i);
        if (unit >= 0xD800 && unit <= 0xDBFF) {
          const next = value.charCodeAt(++i);
          if (!(next >= 0xDC00 && next <= 0xDFFF)) return { units: units(value) };
        } else if (unit >= 0xDC00 && unit <= 0xDFFF) return { units: units(value) };
      }
      return value;
    }
    if (Array.isArray(value)) return value.map(wire);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, wire(item)]));
    return value;
  };
  const rawValue = (value) => value == null ? null : { units: units(value) };
  const nowParts = (now) => {
    if (!now || typeof now.getTime !== "function" || !Number.isFinite(now.getTime())) throw new Error("ClStVersionInfo generation requires a valid Date.");
    return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate(), hour: now.getHours(), minute: now.getMinutes(), second: now.getSeconds() };
  };
  const decodeTextFields = (info) => {
    info.tagData = fromUnits(info.tagDataUnits);
    info.fileMetadata = fromUnits(info.fileMetadataUnits);
    return info;
  };

  encryptClStText = (text, key) => call("encrypt", { textUnits: units(text), keyUnits: units(key) });
  decryptClStText = (text, key) => fromUnits(call("decrypt", { text: String(text ?? ""), keyUnits: units(key) }));
  isClStEncodedText = (text) => typeof text === "string" && call("isEncodedText", { text });
  // Instances retain only stream input at the host boundary. Reconstructing the
  // small network in Rust keeps independently created cipher instances isolated.
  CEncryption = class RustCEncryption {
    constructor(key, seed = 0x26E20115, useKeyInputs = false) {
      if (useKeyInputs) throw new Error("The confirmed ClSt CEncryption path uses useKeyInputs=false.");
      this.key = String(key ?? "").split("\0", 1)[0].slice(0, 14);
      this.seed = Number(seed) >>> 0;
      this.useKeyInputs = false;
      this._history = [];
      this.currentState = call("cipher", { keyUnits: units(this.key), seed: this.seed, textUnits: [] }).currentState;
    }
    encrypt(text) {
      const textUnits = units(text);
      const result = call("cipher", { keyUnits: units(this.key), seed: this.seed, historyUnits: this._history, textUnits });
      this._history.push(...textUnits);
      this.currentState = result.currentState;
      return result.value;
    }
    decrypt(text) {
      const result = call("cipher", { keyUnits: units(this.key), seed: this.seed, historyUnits: this._history, action: "decrypt", text: String(text ?? "") });
      this._history.push(...result.value.units);
      this.currentState = result.currentState;
      return fromUnits(result.value);
    }
    updateState(word) { this.encrypt(String.fromCharCode(Number(word) & 0xFFFF)); }
    encryptWord(word) {
      const plain = Number(word) & 0xFFFF;
      const result = call("cipher", { keyUnits: units(this.key), seed: this.seed, historyUnits: this._history, action: "word", word: plain });
      this._history.push(plain);
      this.currentState = result.currentState;
      return result.value;
    }
    encodeWord(word) { return call("encodeWord", { word: Number(word) & 0xFFFF }); }
  };
  globalThis.CEncryption = CEncryption;

  randomClStIndexFromTick = (tick, bound) => {
    if (!Number.isInteger(bound) || bound <= 0) throw new Error("ClSt random bound must be positive.");
    if (!Number.isFinite(Number(tick))) throw new Error("ClSt tick count must be finite.");
    return call("randomIndex", { tick: Number(tick) >>> 0, bound });
  };
  getClStSelectedFieldIndices = (mask) => call("selectedIndices", { mask: Number(mask) >>> 0 });
  validateClStSelectionMask = (mask, fieldCount) => call("validateMask", { mask, fieldCount });
  createClStSelectionMask = (fields, now = new Date(), options = {}) => {
    const fieldCount = Array.isArray(fields) ? fields.length : 0;
    const args = { fieldCount, draws: [] };
    if (options.mask != null) args.mask = options.mask;
    let tickIndex = 0;
    for (;;) {
      const request = call("selectionRequest", args);
      if (request.selection) return request.selection;
      let draw;
      if (typeof options.nextMod === "function") draw = options.nextMod(request.bound);
      else {
        let tick;
        if (Array.isArray(options.tickCounts)) {
          if (tickIndex >= options.tickCounts.length) throw new Error("Not enough ClSt tickCounts for native RNG calls.");
          tick = options.tickCounts[tickIndex++];
        } else tick = (typeof options.getTickCount === "function" ? options.getTickCount : getClStMonotonicTickCount)();
        draw = randomClStIndexFromTick(tick, request.bound);
      }
      if (!Number.isInteger(draw) || draw < 0 || draw >= request.bound) throw new Error("ClSt nextMod returned an invalid index.");
      args.draws.push(draw);
    }
  };
  buildClStStructureKey = (dateOffsetCount, subImageCount, fieldCount) => call("structureKey", {
    dateOffsetCount: clampClStStructureCount(dateOffsetCount), subImageCount: clampClStStructureCount(subImageCount), fieldCount: clampClStStructureCount(fieldCount),
  });
  splitClStWindowsPath = (sourcePath) => {
    const parts = call("splitPath", { sourcePathUnits: units(sourcePath) });
    return { name: fromUnits(parts.name), extension: fromUnits(parts.extension) };
  };
  normalizeClStFileMetadata = (sourcePath) => fromUnits(call("normalizeFileMetadata", { sourcePathUnits: units(sourcePath) }));
  clStFileMetadataMatchesSource = (fileMetadata, sourcePath) => call("fileMetadataMatchesSource", { fileMetadataUnits: units(fileMetadata), ...(sourcePath == null ? {} : { sourcePathUnits: units(sourcePath) }) });
  decodeClStVersionInfo = (value, options = {}) => decodeTextFields(call("decode", {
    value, fieldCount: options.fieldCount, dateOffsetCount: clampClStStructureCount(options.dateOffsetCount), subImageCount: clampClStStructureCount(options.subImageCount),
    ...((options.sourcePath ?? options.sourceName) == null ? {} : { sourcePathUnits: units(options.sourcePath ?? options.sourceName) }),
    requireFileNameMatch: Boolean(options.requireFileNameMatch),
  }));
  isValidClStVersionInfoSyntax = (value) => { try { decodeClStVersionInfo(value); return true; } catch { return false; } };
  recognizeClStFileMetadataMode = (value, sourcePath) => {
    try { return decodeClStVersionInfo(value, { sourcePath, requireFileNameMatch: true }).includeFileMetadata; } catch { return false; }
  };
  buildClStTagData = (fields, mask, now = new Date(), options = {}) => {
    const ordered = Array.isArray(fields) ? fields : [];
    const values = Array(ordered.length).fill(null);
    const resolver = typeof options.resolveTagData === "function" ? options.resolveTagData : resolveClstTagData;
    for (const index of getClStSelectedFieldIndices(mask)) {
      if (index >= ordered.length) continue;
      const value = resolver(ordered[index], now, options);
      if (value == null) return null;
      values[index] = rawValue(value);
    }
    return fromUnits(call("buildTagData", { fieldValues: values, mask: Number(mask) >>> 0 }));
  };
  buildClStVersionInfoDebugInfo = (template, now = new Date(), options = {}) => {
    const runtimeNow = getClStRuntimeNow(now);
    const structure = inspectClStTemplateStructure(template);
    const resolverOptions = { ...options, fieldByName: options.fieldByName ?? template?.fieldByName ?? null };
    const selection = createClStSelectionMask(structure.fields, runtimeNow, resolverOptions);
    const resolver = typeof options.resolveTagData === "function" ? options.resolveTagData : resolveClstTagData;
    const values = Array(structure.fields.length).fill(null);
    for (const index of selection.selectedFieldIndices) values[index] = rawValue(resolver(structure.fields[index], runtimeNow, resolverOptions));
    const sourcePath = options.sourcePath ?? options.sourceName ?? template?.sourcePath ?? template?.sourceName;
    const originalSource = options.originalSourcePath ?? options.originalSourceName ?? sourcePath;
    return decodeTextFields(call("generate", {
      fieldValues: values, dateOffsetCount: structure.dateOffsetCount, subImageCount: structure.subImageCount, selection,
      includeFileMetadata: options.includeFileMetadata ?? template?.includeFileMetadata,
      originalClStVersionInfo: options.originalClStVersionInfo ?? template?.clStVersionInfo ?? "",
      ...(sourcePath == null ? {} : { sourcePathUnits: units(sourcePath) }),
      ...(originalSource == null ? {} : { originalSourcePathUnits: units(originalSource) }),
    }));
  };
  generateClStVersionInfo = (template, now = new Date(), options = {}) => buildClStVersionInfoDebugInfo(template, now, options).clStVersionInfo;

  selectCiffSourceFieldData = (value, source = {}) => fromUnits(call("selectSource", { valueUnits: units(value), source: wire(source) }));
  padCiffFixedLengthData = (value, data = {}) => fromUnits(call("padFixed", { valueUnits: units(value), data: wire(data) }));
  resolveCiffFixedDataValue = (data, fallback = null) => fromUnits(call("resolveFixed", { data: wire(data), fallback: rawValue(fallback) }));
  canResolveCiffDynamicData = (field) => call("canResolveDynamic", { field: field ? fieldModel(field) : null });
  filterCiffCalculatedDataForXml = (value) => fromUnits(call("filterXml", { valueUnits: units(value) }));

  const fieldModel = (field) => {
    const model = {};
    for (const key of ["name", "fldType", "calcData", "calculatedData", "CalculatedData", "data"]) {
      if (Object.prototype.hasOwnProperty.call(field, key)) model[key] = wire(field[key]);
    }
    if (field.barcode?.dataMatrix) model.barcode = { dataMatrix: wire(field.barcode.dataMatrix) };
    return model;
  };
  function calculatedCall(method, ordered, now, options, prepare = false) {
    const fields = Array.from(ordered);
    const suppliedLookup = options.fieldByName ?? (prepare ? new Map(fields.map((field) => [field.name, field])) : getClStDefaultFieldLookup());
    let lookupEntries;
    if (suppliedLookup instanceof Map || typeof suppliedLookup?.entries === "function") lookupEntries = Array.from(suppliedLookup.entries());
    else if (Array.isArray(suppliedLookup)) {
      const first = new Map();
      for (const field of suppliedLookup) if (!first.has(field?.name)) first.set(field?.name, field);
      lookupEntries = Array.from(first);
    } else lookupEntries = Object.entries(suppliedLookup || {});
    for (const [, field] of lookupEntries) if (field && !fields.includes(field)) fields.push(field);
    const preparedEntries = [];
    const preparedSegmentEntries = [];
    fields.forEach((field, index) => {
      if (method === "resolveTagData" && options.calculatedData?.has && options.calculatedData?.get) {
        const prepared = options.calculatedData;
        if (prepared.has(field)) preparedEntries.push([index, rawValue(prepared.get(field))]);
        else if (field.name != null && prepared.has(field.name)) preparedEntries.push([index, rawValue(prepared.get(field.name))]);
      }
      const prepared = getCiffPreparedCalculatedData(field, options.calculatedData);
      if (prepared !== undefined) preparedEntries.push([index, rawValue(prepared)]);
      const segmentCache = options._ciffDataMatrixSegmentCache ?? options.calculatedData?.dataMatrixSegmentValues;
      if (segmentCache?.has(field)) preparedSegmentEntries.push([index, segmentCache.get(field)?.map(rawValue) ?? null]);
    });
    const dynamicResolver = options.resolveDynamicValue ?? (root.GLYPH_RUST_DYNAMIC_INSTALLED ? root.getDynamicFieldValue : null);
    const args = {
      fields: fields.map(fieldModel), index: 0, prepareCount: ordered.length, now: nowParts(now),
      dateOffsets: wire(typeof state !== "undefined" && Array.isArray(state?.dateOffsets) ? state.dateOffsets : []),
      lookupEntries: lookupEntries.filter(([name, field]) => typeof name === "string" && field).map(([name, field]) => [name, fields.indexOf(field)]),
      preparedEntries, preparedSegmentEntries, strictSource: options.strictSource === true,
      requestDynamic: typeof dynamicResolver === "function", dynamicEntries: [], dynamicSegmentEntries: [],
    };
    for (;;) {
      const result = call(method, args);
      if (!result?.request) return { result, fields };
      const request = result.request;
      const field = fields[request.index];
      if (request.kind === "field") args.dynamicEntries.push([request.index, rawValue(dynamicResolver(field, now))]);
      else {
        const segment = field.barcode.dataMatrix.segments[request.segment];
        const dynamicField = { fldType: { 1: "TimeText", 2: "DateText", 3: "OffsetDateText" }[Number(segment.dataType)], data: segment };
        args.dynamicSegmentEntries.push([request.index, request.segment, rawValue(dynamicResolver(dynamicField, now))]);
      }
    }
  }
  resolveCiffCalculatedData = (field, now = new Date(), options = {}) => {
    if (!field) return null;
    return fromUnits(calculatedCall("resolveCalculatedData", [field], now, options).result);
  };
  resolveClstTagData = (field, now = new Date(), options = {}) => {
    if (!field) return null;
    return fromUnits(calculatedCall("resolveTagData", [field], now, options).result);
  };
  resolveCiffDataMatrixSegmentValues = (field, now = new Date(), options = {}) => {
    if (!field) return null;
    const result = calculatedCall("resolveSegments", [field], now, options).result;
    return result == null ? null : result.map(fromUnits);
  };
  prepareCiffCalculatedData = (ordered, now = new Date(), options = {}) => {
    const source = Array.isArray(ordered) ? ordered : [];
    const { result, fields } = calculatedCall("prepareCalculatedData", source, now, options, true);
    const values = new Map(result.cacheValues.map(([index, value]) => [fields[index], fromUnits(value)]));
    const segments = new Map(result.segmentValues.map(([index, entries]) => [fields[index], entries == null ? null : entries.map(fromUnits)]));
    Object.defineProperty(values, "dataMatrixSegmentValues", { value: segments });
    return values;
  };
  globalThis.GLYPH_RUST_CLST_READY = true;
  return true;
  };
  root.installGlyphRustClst();
})(globalThis);
