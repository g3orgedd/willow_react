/* Template recipes execute in Rust. This boundary supplies view measurements,
 * the local clock, and model snapshots; it never falls back to JS generation. */
(function(root) {
  'use strict';
  if (!root.glyphRust) throw new Error('Glyph Rust template recipes are not initialized.');
  // JSON's default NaN/Infinity -> null conversion changes draft validation.
  const encode = args => JSON.parse(JSON.stringify(args, (_key, value) => typeof value === 'number' && !Number.isFinite(value) ? { __glyphPresetNumber: String(value) } : value));
  const decode = result => JSON.parse(JSON.stringify(result), (_key, value) => value && typeof value === 'object' && '__glyphPresetNumber' in value ? Number(value.__glyphPresetNumber) : value);
  const call = (method, args = {}) => decode(root.glyphRust.call(`presetRecipe.${method}`, encode(args)));
  const nativeFonts = () => Boolean(root.glyphFonts?.render);
  const now = (date = new Date()) => {
    return { year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate(), hour: date.getHours(), minute: date.getMinutes(), second: date.getSeconds() };
  };
  const snapshot = field => ({ name: field?.name, fldType: field?.fldType, calcData: field?.calcData, data: field?.data });
  root.createDefaultTemplatePresetDraft = () => call('default');
  root.normalizeTemplatePresetDraft = (input = {}) => call('normalize', { input });
  root.synchronizeTemplatePresetDraftPrinter = (input, printerModel) => call('synchronizePrinter', { input, printerModel });
  root.createPresetIssue = (code, field, severity = 'error', details = null) => call('issue', { code, field, severity, details });
  root.validateTemplatePresetDraft = (input, options = {}) => call('validate', { input, layout: options.layout });
  root.isTemplatePresetFieldAvailable = (key, sourceMode) => call('fieldAvailable', { key, sourceMode });
  root.getTemplatePresetFieldName = (key, sourceMode, fallbackName = '') => call('fieldName', { key, sourceMode, fallbackName });
  root.getPartyCodeComposition = (withBoxCounter = false, gtinFieldName = 'GTIN2', withWeight = false) => call('partyComposition', { withBoxCounter, gtinFieldName, withWeight });
  root.createPresetHelperField = (name, value) => call('helper', { name, value, nativeFonts: nativeFonts() });
  root.createDataMatrixHelperFields = config => call('helpers', { config, nativeFonts: nativeFonts() });
  root.createPartyCodeHelperFields = (withBoxCounter = false, gtinFieldName = 'GTIN2', withWeight = false) => call('partyHelpers', { withBoxCounter, gtinFieldName, withWeight, nativeFonts: nativeFonts() });
  root.createDataMatrixField = (config, fieldMap, composition = null) => call('matrix', { config, fields: Array.from(fieldMap.values(), snapshot), composition, nativeFonts: nativeFonts() });
  root.createPresetDateOffset = (fieldName, offset) => {
    const date = new Date(), result = call('dateOffset', { fieldName, offset, now: now(date) });
    result.current = root.getComputedDateOffsetCurrent(result, date);
    return result;
  };
  root.createPresetAdditionalField = (key, name, config, sourceMode, dateOffsets) => {
    const date = new Date(), result = call('additional', { key, name, config, sourceMode, now: now(date), nativeFonts: nativeFonts() });
    if (result.offset) {
      result.offset.current = root.getComputedDateOffsetCurrent(result.offset, date);
      dateOffsets.push(result.offset);
    }
    return result.field;
  };
  root.generateTemplatePreset = input => {
    const date = new Date(), args = { input, now: now(date), nativeFonts: nativeFonts(), layouts: [], hasHiddenPacking: typeof root.stackHiddenFieldsOutsideTemplate === 'function' };
    for (;;) {
      const result = call('generate', args), request = result.request;
      if (!request) return result;
      switch (request.kind) {
        case 'dateCurrents': args.dateCurrents = request.offsets.map(offset => root.getComputedDateOffsetCurrent(offset, date)); break;
        case 'layout': args.layouts.push(root.calculatePresetLayout(request.config, request.fields, request.options)); break;
        case 'hiddenPacking': {
          const placedCount = root.stackHiddenFieldsOutsideTemplate(request.fields, request.canvasWidthInternal);
          args.hiddenPacking = { fields: request.fields, placedCount };
          break;
        }
        case 'emptyXml': {
          const base = request.base;
          args.xml = root.buildEmptyTemplateXml(base.printerModel, base.printMode, base.widthMm, base.heightMm);
          break;
        }
        default: throw new Error(`Unsupported Rust template host request: ${request.kind}`);
      }
    }
  };
  root.GLYPH_RUST_PRESET_RECIPE_INSTALLED = true;
})(globalThis);
