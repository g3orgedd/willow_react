// DOM/GDI reads and mutable editor state are boundary operations. CIFF
// compatibility rules, containment and ordered diagnostics execute in Rust.
(function (root) {
  'use strict';
  root.installGlyphRustValidation = function installGlyphRustValidation() {
    if (!root.glyphRust || root.GLYPH_RUST_VALIDATION_READY) return false;
    const call = (method, args) => (root.glyphRust.callUtf16 || root.glyphRust.call)('validation.' + method, args);
    const add = (errors, values) => { for (const value of values) if (value && !errors.includes(value)) errors.push(value); };
    function fieldSnapshot(options = {}) {
      const fields = state.fields || [], modelByName = Object.create(null), sourceValues = Object.create(null);
      const preparedValues = Object.create(null), segmentValues = Object.create(null);
      if (state.fieldByName?.entries) for (const [name, field] of state.fieldByName) {
        modelByName[name] = field;
        if (options.calculatedData?.has(field)) sourceValues[name] = options.calculatedData.get(field);
      }
      const models = new Map(fields.map(field => [field.name, field]));
      for (const [name, field] of Object.entries(modelByName)) models.set(name, field);
      for (const [name, field] of models) {
        if (options.calculatedData?.has(field)) preparedValues[name] = options.calculatedData.get(field);
        if (field?.barcode?.dataMatrix) segmentValues[name] = resolveCiffDataMatrixSegmentValues(field, options.now, {
          fieldByName: state.fieldByName, calculatedData: options.calculatedData,
        });
      }
      return { fields, modelByName, sourceValues, preparedValues, segmentValues };
    }
    const hardwareOptions = (options = {}) => {
      const subImage = options.subImage || state?.subImage || {};
      const printerModel = options.printerModel ?? state?.docMeta?.printerModel;
      const capabilities = typeof getKnownPrinterCapabilities === 'function' ? getKnownPrinterCapabilities(printerModel) : null;
      return { width: options.width ?? subImage.workspaceWidth, height: options.height ?? subImage.workspaceHeight,
        maxWidth: options.maxWidth ?? capabilities?.maxImageWidth, maxHeight: options.maxHeight ?? capabilities?.maxImageHeight };
    };
    if (typeof getTemplateHardwareLimitStatus === 'function') {
      root.getTemplateHardwareLimitStatus = (options = {}) => call('hardwareStatus', hardwareOptions(options));
      root.getTemplateHardwareLimitValidationErrors = (options = {}) => call('hardwareErrors', hardwareOptions(options));
    }
    if (typeof getFieldRenderedBoundsInternal === 'function' && typeof getPrintableAreaBoundsInternal === 'function') {
      const boundsSnapshot = bounds => bounds && Object.fromEntries(['x', 'y', 'w', 'h'].map(key => [key,
        typeof bounds[key] === 'number' && !Number.isFinite(bounds[key]) ? String(bounds[key]) : bounds[key]]));
      const validateBounds = (hardware, now, options) => {
        const fields = state.fields || [];
        const result = call(hardware ? 'hardwareBounds' : 'printableBounds', {
          hasDocument: Boolean(state.xmlDoc),
          fields: fields.map(field => field && ({ name: field.name, sourceName: field.sourceName,
            printed: field.printed, orientation: field.orientation, geom: field.geom })),
          area: boundsSnapshot(hardware ? getHardwareAreaBoundsInternal(options) : getPrintableAreaBoundsInternal()),
          source: hardware ? null : getSourcePrintableGeometrySnapshot(),
          renderedBounds: fields.map(field => field?.printed && field?.geom ? boundsSnapshot(getFieldRenderedBoundsInternal(field, now, options)) : null),
        });
        const key = hardware ? 'invalidHardwareFieldNames' : 'invalidPrintableFieldNames';
        state.validation = { ...(state.validation || {}),
          invalidPrintableFieldNames: state.validation?.invalidPrintableFieldNames || [],
          invalidHardwareFieldNames: state.validation?.invalidHardwareFieldNames || [],
          structuralErrors: state.validation?.structuralErrors || [], [key]: result };
        return state.validation;
      };
      root.validatePrintableFieldsInsideArea = (now = new Date(), options = {}) => validateBounds(false, now, options);
      root.validateHardwareFieldsInsideArea = (now = new Date(), options = {}) => validateBounds(true, now, options);
    }
    root.isValidCalendarDateParts = value => call('calendarDate', { y: Number(value?.y), m: Number(value?.m), d: Number(value?.d) });
    root.validateSubHeaderCompatibility = (xml, errors) => {
      const result = call('subheader', { xml, allowedOrientations: typeof ALLOWED_ORIENTATIONS === 'undefined' ? undefined : ALLOWED_ORIENTATIONS });
      add(errors, result.errors);
      for (const key of Object.keys(result.dimensions)) if (result.dimensions[key] === null) result.dimensions[key] = NaN;
      return result.dimensions;
    };
    root.validateImageMappingCompatibility = (xml, imageReference, errors) => add(errors, call('imageMapping', { xml, imageReference }));
    root.validateDateOffsetCompatibility = (xml, errors) => add(errors, call('dateOffsets', { xml }));
    root.validateDataMatrixSourceConsistency = (xml, errors, options = {}) => add(errors, call('dataMatrix', { xml, ...fieldSnapshot(options) }));
    root.validateDataMatrixSourceReferences = root.validateDataMatrixSourceConsistency;
    root.validateCiffCompatibility = function validateCiffCompatibility(patched, options = {}) {
      const now = getFrozenSaveDate(options.now), line1 = String(patched?.line1 ?? ''), line2 = String(patched?.line2 ?? '');
      const hardwareAvailable = typeof validateHardwareFieldsInsideArea === 'function';
      const printableResult = typeof validatePrintableFieldsInsideArea === 'function' ? validatePrintableFieldsInsideArea(now, { forceFresh: true }) : null;
      const hardwareResult = hardwareAvailable ? validateHardwareFieldsInsideArea(now, { forceFresh: true }) : null;
      const names = (result, key) => Array.isArray(result) ? result : Array.isArray(result?.[key]) ? result[key] : state.validation?.[key] || [];
      const validation = call('ciff', { line1, line2, docUnits: state.docMeta?.units,
        xmlParseError: getCiffXmlParseError(line1, line2),
        allowedOrientations: typeof ALLOWED_ORIENTATIONS === 'undefined' ? undefined : ALLOWED_ORIENTATIONS,
        ...fieldSnapshot({ ...options, now }),
        hardwareErrors: typeof getTemplateHardwareLimitValidationErrors === 'function' ? getTemplateHardwareLimitValidationErrors() : [],
        hardwareValidationAvailable: hardwareAvailable,
        invalidPrintableFieldNames: names(printableResult, 'invalidPrintableFieldNames'),
        invalidHardwareFieldNames: names(hardwareResult, 'invalidHardwareFieldNames'),
      });
      state.validation = { ...(state.validation || {}), invalidPrintableFieldNames: validation.invalidPrintableFieldNames,
        invalidHardwareFieldNames: validation.invalidHardwareFieldNames, structuralErrors: validation.structuralErrors };
      return validation;
    };
    root.GLYPH_RUST_VALIDATION_READY = true;
    return true;
  };
  if (root.glyphRust) root.installGlyphRustValidation();
})(globalThis);
