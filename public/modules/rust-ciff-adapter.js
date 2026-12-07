/* Compatibility boundary only; ECC200 and image-bound arithmetic run in Rust. */
(function (root) {
  'use strict';
  root.installGlyphRustCiff = function installGlyphRustCiff() {
    if (!root.glyphRust || root.GLYPH_RUST_CIFF_INSTALLED) return false;
    const call = (method, args) => (root.glyphRust.callUtf16 || root.glyphRust.call)(`ciff.${method}`, args);
    root.buildEmptyTemplateXml = function buildEmptyTemplateXml(printerModel, printMode, widthMm, heightMm) {
      return call('writer.emptyTemplate', { printerModel, printMode, widthMm, heightMm,
        clStVersionInfo: root.resolveClStVersionInfo({}),
      });
    };
    root.normalizeCounterField = function normalizeCounterField(field, options = {}) {
      if (!field || field.fldType !== 'CounterText') return;
      const model = call('counter.normalize', {
        field: { fldType: field.fldType, calcData: field.calcData, data: { counter: field.data.counter, defaultValue: field.data.defaultValue } },
        preserveCurrent: options.preserveCurrent !== false,
      });
      Object.assign(field.data.counter ?? (field.data.counter = {}), model.data.counter);
      field.data.dataType = model.data.dataType;
      field.data.defaultValue = model.data.defaultValue;
      field.calcData = model.calcData;
    };
    root.getCounterMaxValue = noOfChars => call('counter.maximum', { noOfChars }) ?? Infinity;
    root.formatCounterValue = (value, noOfChars) => call('counter.format', { value, noOfChars });
    root.parseCounterNumber = (value, fallback = null) => call('counter.parse', { value, fallback });
    const dmGeometry = (operation, field, moduleSize = null, now = new Date()) => {
      const args = { field: { name: field?.name, fldType: field?.fldType, geom: field?.geom,
        barcode: field?.barcode ? { quietMargin: field.barcode.quietMargin, bcH: field.barcode.bcH,
          dataMatrix: field.barcode.dataMatrix ? { moduleSize: field.barcode.dataMatrix.moduleSize, symbolSize: field.barcode.dataMatrix.symbolSize } : null } : null }, moduleSize };
      let value = call(`dmGeometry.${operation}`, args);
      if (value?.needsTokens) value = call(`dmGeometry.${operation}`, { ...args, tokens: root.getDataMatrixValueTokens(field, now) });
      return value;
    };
    for (const [name, operation] of [
      ['normalizeDataMatrixModuleSizeValue','normalize'],['formatDataMatrixModuleSize','format'],
      ['getDataMatrixModuleDotCount','dots'],['getDataMatrixGeometryModuleSizeMm','geometryModule'],
      ['serializeDataMatrixModuleSize','serialize'],['parseDataMatrixSymbolDimensions','dimensions'],
    ]) root[name] = value => call(`dmGeometry.${operation}`, { value });
    root.parseDataMatrixModuleSizeValue = (value, fallback = null) => call('dmGeometry.parse', { value, fallback });
    root.getDataMatrixQuietZoneModules = field => dmGeometry('quiet', field);
    for (const [name, operation] of [['getDataMatrixEffectiveSymbolInfo','symbol'],['getDataMatrixTotalModules','total'],['getDataMatrixModuleSizeFromGeom','inferred']]) {
      root[name] = (field, now = new Date()) => dmGeometry(operation, field, null, now);
    }
    root.getDataMatrixEffectiveModuleSize = (field, moduleSize = null, now = new Date()) => dmGeometry('effective', field, moduleSize, now);
    root.getDataMatrixFieldSizeMm = (field, moduleSize = null, now = new Date()) => dmGeometry('size', field, moduleSize, now);
    root.calculateDataMatrixBcH = (fieldOrSymbolSize, moduleSize = null, now = new Date()) => fieldOrSymbolSize && typeof fieldOrSymbolSize === 'object'
      ? dmGeometry('bch', fieldOrSymbolSize, moduleSize, now)
      : call('dataMatrixBcH', { symbol: String(fieldOrSymbolSize ?? ''), moduleSize: String(moduleSize ?? '') });
    root.resolveDataMatrixBcHForSave = (field, now = new Date(), moduleSize = null) => {
      const value = dmGeometry('resolveBcH', field, moduleSize, now);
      if (field.barcode.bcH == null) field.barcode.bcH = value;
      return value;
    };
    const parsedDocuments = new WeakMap();
    const serializeNode = node => {
      if (typeof state !== 'undefined' && node === state.xmlDoc && state.xmlText) return state.xmlText;
      return new XMLSerializer().serializeToString(node);
    };
    const parsedDocument = (doc, options) => {
      const source = serializeNode(doc);
      const cached = parsedDocuments.get(doc);
      const optionKey = options === undefined ? cached?.optionKey || '{}' : JSON.stringify(options);
      if (cached && cached.source === source && cached.optionKey === optionKey) return JSON.parse(cached.model);
      const result = call('parser.document', { xml: source, options: JSON.parse(optionKey) });
      parsedDocuments.set(doc, { source, optionKey, model: JSON.stringify(result) });
      return result;
    };
    root.parseHeader = function parseHeader(doc, options = {}) {
      const model = parsedDocument(doc, options);
      Object.assign(state.docMeta, model.docMeta);
      state.dateOffsets = model.dateOffsets;
      state.dateOffsetsLoaded = model.dateOffsetsLoaded;
      state.dateOffsetsDirty = model.dateOffsetsDirty;
    };
    root.parseSubHeader = function parseSubHeader(doc) {
      Object.assign(state.subImage, parsedDocument(doc).subImage);
    };
    root.parseFieldNode = function parseFieldNode(node) {
      return call('parser.field', { xml: serializeNode(node) });
    };
    root.parseDataMatrixSegments = function parseDataMatrixSegments(node) {
      return call('parser.segments', { xml: serializeNode(node) });
    };
    root.parseFields = function parseFields(doc) {
      state.fields = parsedDocument(doc).fields;
      state.fieldByName = new Map();
      for (const field of state.fields) {
        if (field.fldType === 'CounterText') root.normalizeCounterField(field, { preserveCurrent: true });
        state.fieldByName.set(field.name, field);
      }
    };
    const fieldSpec = (field, now, calculatedData, isNew = false) => {
      if (isNew && field.fldType === 'CounterText') root.normalizeCounterField(field, { preserveCurrent: true });
      const value = root.getCiffPreparedCalculatedData(field, calculatedData) ?? field.calcData ?? '';
      let moduleSize = null, bcH = null;
      if (field.fldType === 'Barcode' && field.barcode?.dataMatrix) {
        moduleSize = root.getDataMatrixEffectiveModuleSize(field, null, now);
        bcH = root.resolveDataMatrixBcHForSave(field, now, moduleSize);
      } else if (!isNew && field.fldType === 'CounterText') root.normalizeCounterField(field, { preserveCurrent: true });
      return {
        field: Object.fromEntries(['sourceName', 'name', 'fldType', 'printed', 'geom', 'ln', 'orientation', 'calcData', 'loggedField', 'data', 'text', 'barcode', 'graphic', 'block']
          .filter(key => field[key] !== undefined).map(key => [key, field[key]])),
        calculatedData: String(value), moduleSize, bcH,
      };
    };
    root.patchExistingFieldBlockNonInvasive = function patchExistingFieldBlockNonInvasive(block, field, now = new Date(), calculatedData = null) {
      return call('fieldPatch.existing', { block, ...fieldSpec(field, now, calculatedData) });
    };
    root.buildFieldXmlOneLine = function buildFieldXmlOneLine(field, now = new Date(), calculatedData = null) {
      return call('fieldPatch.new', { block: '', ...fieldSpec(field, now, calculatedData, true) });
    };
    root.patchFieldsLosslessV2 = function patchFieldsLosslessV2(block, now = new Date(), calculatedData = null) {
      const fields = state.fields.map(field => fieldSpec(field, now, calculatedData, field.sourceName == null));
      return call('fieldPatch.fields', { block, fields });
    };
    for (const [name, operation] of [
      ['buildCiffSrcFieldXml', 'srcField'], ['buildCiffFixedLenXml', 'fixedLen'],
      ['buildCiffObjectAttributesXml', 'objectAttributes'], ['buildCiffDefaultXml', 'default'],
      ['buildCiffVarTextXml', 'varText'], ['buildCiffNativeObjectPropertiesXml', 'nativeProperties'],
      ['buildSourceDataXml', 'srcData'], ['buildCiffDataMatrixObjectXml', 'dataMatrixObject'],
    ]) {
      root[name] = (data, index = 0) => call(`writer.${operation}`, { data: data ?? null, index });
    }
    root.tokenizeDataMatrixValue = function tokenizeDataMatrixValue(value) {
      const text = String(value ?? '');
      // JS charCodeAt operates on code units, including lone surrogates.
      const units = Array.from({ length: text.length }, (_, index) => text.charCodeAt(index));
      return call('dataMatrixTokens', { units });
    };
    root.encodeDataMatrixAscii = function encodeDataMatrixAscii(tokens) {
      return call('dataMatrixAscii', { tokens: tokens.filter(Boolean) });
    };
    root.buildDataMatrixPreview = function buildDataMatrixPreview(field, now = new Date(), tokens) {
      const dm = field.barcode?.dataMatrix;
      if (!dm) return { ok: false, message: 'No DataMatrix' };
      try {
        return call('dataMatrixPreview', {
          symbol: String(dm.symbolSize ?? ''),
          tokens: tokens ?? root.getDataMatrixValueTokens(field, now),
        });
      } catch (error) {
        return { ok: false, message: error?.message || 'Preview error' };
      }
    };
    root.calculateImageBounds = function calculateImageBounds(fields) {
      const portableFields = (fields || []).filter(field => field?.printed !== false && field?.geom)
        .map(field => ({
          printed: true,
          geom: Object.fromEntries(['x', 'y', 'w', 'h'].map(key => [key, Number(field.geom[key])])),
          orientation: root.normalizeOrientation(field.orientation),
          fldType: field.fldType === 'Barcode' ? 'Barcode' : '',
          barcode: { nativeType: Number.isInteger(field.barcode?.nativeType) ? field.barcode.nativeType : null },
        })).filter(field => Object.values(field.geom).every(Number.isFinite));
      return call('imageBounds', { fields: portableFields });
    };
    // Template-library/queue previews use the same native encoder as the editor.
    root.renderTemplateInspectionDataMatrix = function renderTemplateInspectionDataMatrix(value, symbolSize) {
      try {
        const result = call('dataMatrixPreview', {
          symbol: String(symbolSize || 'Auto'),
          tokens: root.tokenizeDataMatrixValue(value),
        });
        return result.ok ? result.matrix : null;
      } catch { return null; }
    };
    root.GLYPH_RUST_CIFF_INSTALLED = true;
    return true;
  };
  if (root.glyphRust) root.installGlyphRustCiff();
})(globalThis);
