// Keeps the existing save transaction and UI state boundary while all metadata
// construction and XML source-range edits execute in Rust.
(function (root) {
  'use strict';
  root.installGlyphRustSaveMetadata = function installGlyphRustSaveMetadata() {
    if (!root.glyphRust || root.GLYPH_RUST_SAVE_METADATA_READY) return false;
    const call = (method, args) => (root.glyphRust.callUtf16 || root.glyphRust.call)('saveMetadata.' + method, args);
    const profiles = () => typeof PRINTER_CAPABILITIES === 'undefined' ? null : PRINTER_CAPABILITIES;
    const snapshot = () => ({ docMeta: state.docMeta, subImage: state.subImage, profiles: profiles() });
    root.getExactKnownPrinterCapabilitiesForSave = (printerModel = state.docMeta?.printerModel) =>
      call('exactCapabilities', { docMeta: { printerModel }, profiles: profiles() });
    root.normalizeKnownPrinterCapabilitiesForSave = () => {
      const result = call('normalizeCapabilities', snapshot());
      if (result.capabilities && state.subImage) Object.assign(state.subImage, result.subImage);
      return result.capabilities;
    };
    root.patchHeaderMetadataLossless = (xml, options = {}) => {
      const result = call('patchHeader', { xml, ...snapshot() });
      state.docMeta.designedFor = result.designedFor;
      return options.deferClSt ? result.xml : patchClStVersionInfoForSaveLossless(result.xml, options);
    };
    root.patchClStVersionInfoForSaveLossless = (xml, options = {}) => {
      const originalClStVersionInfo = call('readDocumentClst', { xml });
      const resolution = resolveClStVersionInfoForSave(xml, {
        now: options.now instanceof Date ? options.now : getFrozenSaveDate(options.now),
        designedFor: state.docMeta.designedFor, ...options, originalClStVersionInfo,
      });
      const result = resolution.shouldPatch ? call('patchDocumentClst', { xml, value: resolution.value }) : xml;
      state.docMeta.clStVersionInfo = resolution.value;
      state.docMeta.clStIncludeFileMetadata = resolution.includeFileMetadata;
      if (resolution.sourcePath) state.docMeta.sourceFileName = resolution.sourcePath;
      return result;
    };
    root.buildClStTemplateForSave = (xml, options = {}) => {
      const preparedValues = Object.create(null);
      for (const field of state.fields || []) if (options.calculatedData?.has(field)) preparedValues[field.name] = options.calculatedData.get(field);
      return call('buildClstTemplate', { xml, preparedValues });
    };
    root.readClStVersionInfoFromHeaderBlock = xml => call('readHeaderClst', { xml });
    root.patchClStVersionInfoLossless = (xml, value) => call('patchHeaderClst', { xml, value });
    root.patchSubImageReferenceLossless = xml => {
      const result = call('patchSubImageReference', { xml, ...snapshot() });
      state.subImage.imageReference = result.imageReference;
      return result.xml;
    };
    root.patchSubHeaderLossless = (xml, options = {}) => {
      const geometryChanged = typeof hasPrintableGeometryChangedFromSourceXml === 'function' && hasPrintableGeometryChangedFromSourceXml(state.fields) === true;
      if ((state.subImage?.usedSizeDirty || geometryChanged) && typeof syncUsedImageSizeFromPrintableFields === 'function') {
        syncUsedImageSizeFromPrintableFields(getFrozenSaveDate(options.now), { forceFresh: true });
      }
      return call('patchSubHeader', { xml, ...snapshot() });
    };
    root.patchImageMappingLossless = xml => call('patchImageMapping', { xml, sourceXml: state.line2, subImage: state.subImage });
    root.getRequiredSubHeaderValues = () => call('requiredSubHeader', snapshot());
    root.formatCiffXRes = value => call('formatResolution', { value });
    root.buildRequiredSubHeaderXml = () => call('buildSubHeader', snapshot());
    root.patchDateOffsetsLosslessV2 = xml => call('patchDateOffsets', { xml, dateOffsets: state.dateOffsets });
    root.patchExistingDateOffsetBlockLossless = (xml, offset) => call('patchExistingDateOffset', { xml, offset });
    root.normalizeDateOffsetDeltaForSave = value => call('normalizeDateDelta', { value });
    root.buildDateOffsetXml = offset => call('buildDateOffset', { offset });
    root.buildDefaultOffsetXml = value => call('buildDefaultOffset', { value });
    root.buildCurrentOffsetXml = value => call('buildCurrentOffset', { value });
    const session = (method, args) => (root.glyphRust.callUtf16 || root.glyphRust.call)('templateSession.' + method, args);
    const fieldModels = () => state.fields.map(field => Object.fromEntries(
      Object.entries(field).filter(([key]) => key !== '_konva' && key !== 'el')
    ));
    const utf16 = value => { const text = String(value); return { units: Array.from({ length: text.length }, (_, index) => text.charCodeAt(index)) }; };
    const fromUnits = units => {
      let value = '';
      for (let index = 0; index < units.length; index += 8192) value += String.fromCharCode(...units.slice(index, index + 8192));
      return value;
    };
    root.resolveClStVersionInfoForSave = (line2, options = {}) => {
      const template = buildClStTemplateForSave(line2, options);
      const policy = session('clstPolicy', { meta: state.docMeta, options: {
        originalClStVersionInfo: options.originalClStVersionInfo, sourcePath: options.sourcePath,
      } });
      const debugInfo = buildClStVersionInfoDebugInfo(template, options.now, { ...(options.clstOptions || {}), ...policy });
      // Debug tagData is a native BSTR and may end in a lone surrogate after
      // ClariSoft truncation. It stays an opaque host value in this policy call.
      return { ...session('resolveClst', { policy, debugInfo: { clStVersionInfo: debugInfo.clStVersionInfo } }), debugInfo };
    };
    root.formatCiffCompatibilityErrors = (validation = {}) => session('formatErrors', { validation });
    root.commitPreparedCiffToState = prepared => {
      if (!session('canCommit', { prepared: prepared && { line1: prepared.line1, line2: prepared.line2 } })) return false;
      if (prepared.draftStateSnapshot) restoreFromSnapshot(prepared.draftStateSnapshot, { render: false });
      const result = session('commitSave', { prepared: { line1: prepared.line1, line2: prepared.line2 }, state: {
        dateOffsets: state.dateOffsets, subImage: state.subImage, fields: fieldModels(),
      } }).state;
      for (const key of ['line1','line2','xmlText','lineEnding','dateOffsetsDirty']) state[key] = result[key];
      state.dateOffsets.forEach((offset, index) => { offset.sourceName = result.dateOffsets[index].sourceName; });
      if (state.subImage) state.subImage.usedSizeDirty = result.subImage.usedSizeDirty;
      state.fields.forEach((field, index) => {
        const next = result.fields[index]; field.sourceName = next.sourceName;
        if (Array.isArray(field.data?.code128Segments)) {
          field.data.code128StructureDirty = next.data.code128StructureDirty;
          field.data.code128Segments.forEach((segment, position) => {
            segment.sourceObjectIndex = next.data.code128Segments[position].sourceObjectIndex;
          });
        }
        if (field.barcode?.dataMatrix) {
          field.barcode.dataMatrix.structureDirty = next.barcode.dataMatrix.structureDirty;
          field.barcode.dataMatrix.segments.forEach((segment, position) => {
            if (Object.hasOwn(next.barcode.dataMatrix.segments[position], 'sourceObjectIndex')) segment.sourceObjectIndex = next.barcode.dataMatrix.segments[position].sourceObjectIndex;
          });
        }
      });
      if (typeof DOMParser === 'function') {
        const doc = new DOMParser().parseFromString(state.xmlText, 'text/xml');
        if (!doc.querySelector?.('parsererror')) state.xmlDoc = doc;
      }
      return true;
    };
    root.patchXmlLosslessV2PreviewMutating = (options = {}) => {
      const now = getFrozenSaveDate(options.now);
      if (!options.skipCapabilitySync) normalizeKnownPrinterCapabilitiesForSave();
      if (!options.skipDateOffsetSync) synchronizeDirtyDateOffsetCurrents(now);
      const calculatedData = prepareCiffCalculatedData(state.fields, now, { fieldByName: state.fieldByName });
      const values = state.fields.map(field => calculatedData.get(field));
      const patches = session('applyCalculated', { fields: fieldModels(), values: values.map(value => value == null ? null : utf16(value)) });
      state.fields.forEach((field, index) => {
        const patch = patches[index];
        if (patch.setCalculated) applyCiffCalculatedValue(field, values[index]);
        const segments = field.barcode?.dataMatrix?.segments ?? field.data.code128Segments;
        for (const segment of patch.segments) segments[segment.index].defaultValue = fromUnits(segment.units);
        if (patch.defaultUnits !== null) field.data.defaultValue = fromUnits(patch.defaultUnits);
      });
      const line1 = normalizeCiffXmlDeclaration(state.line1);
      let line2 = patchHeaderMetadataLossless(state.line2, { now, deferClSt: true });
      line2 = patchSubImageReferenceLossless(line2);
      line2 = patchSubHeaderLossless(line2, { now });
      line2 = patchImageMappingLossless(line2);
      if (session('patchOffsets', { state: { dateOffsetsLoaded: state.dateOffsetsLoaded, dateOffsetsDirty: state.dateOffsetsDirty } })) line2 = patchDateOffsetsLosslessV2(line2);
      line2 = patchFieldsLosslessV2(line2, now, calculatedData);
      line2 = patchClStVersionInfoForSaveLossless(line2, { ...options, now, calculatedData });
      return { line1, line2, calculatedData };
    };
    root.GLYPH_RUST_SAVE_METADATA_READY = true;
    return true;
  };
  if (root.glyphRust) root.installGlyphRustSaveMetadata();
})(globalThis);
