// DOM text extraction and state identity stay at the host boundary. Load/save
// decisions, repairs, filename rules and output construction execute in Rust.
(function (root) {
  'use strict';
  root.installGlyphRustLoadSaveRules = function () {
    if (!root.glyphRust || root.GLYPH_RUST_LOAD_SAVE_READY) return false;
    const call = (method, args) => (root.glyphRust.callUtf16 || root.glyphRust.call)('loadSaveRules.' + method, args);
    const registry = printerModel => ({ printerModel,
      profiles: typeof PRINTER_CAPABILITIES === 'undefined' ? {} : PRINTER_CAPABILITIES,
      heads: typeof PRINTER_HEAD_CAPABILITIES === 'undefined' ? {} : PRINTER_HEAD_CAPABILITIES,
      defaultModel: typeof DEFAULT_TEMPLATE_TARGET_PRINTER_MODEL === 'undefined' ? '' : DEFAULT_TEMPLATE_TARGET_PRINTER_MODEL,
    });
    root.parseCiffDimensionUnits = value => call('dimension', { value });
    root.parseCiffMeasurementUnits = value => call('measurement', { value });
    root.resolveTemplateWorkspaceDimensions = (subImage, capabilities = null) => call('dimensions', { subImage, capabilities });
    root.getKnownPrinterCapabilities = printerModel => call('knownCapabilities', registry(printerModel));
    root.getPrinterCapabilities = printerModel => call('capabilities', registry(printerModel));
    root.repairLoadedKnownPrinterProfile = () => {
      const result = call('repair', { ...registry(state.docMeta?.printerModel), subImage: state.subImage,
        models: typeof TEMPLATE_TARGET_PRINTER_MODELS === 'undefined' ? [] : TEMPLATE_TARGET_PRINTER_MODELS });
      Object.assign(state.subImage, result.updates); return result.result;
    };
    root.applyPrinterCapabilitiesToSubImage = (printerModel, subImage = state.subImage, options = {}) => {
      const result = call('applyCapabilities', { ...registry(printerModel), subImage: subImage && {
        ...subImage, xRes: typeof subImage.xRes === 'number' && !Number.isFinite(subImage.xRes) ? String(subImage.xRes) : subImage.xRes,
      }, options });
      if (subImage) Object.assign(subImage, result.updates);
      return result.capabilities;
    };
    root.getCiffGeometryLoadError = doc => {
      const units = getDirectChildText(doc?.querySelector('ImageDesign > Header'), 'Units');
      const headers = [...(doc?.querySelectorAll('ImageDesign > SubImage > SubHeader') ?? [])].map(header => {
        const row = { ImageWidth: getDirectChildText(header, 'ImageWidth'), ImageHeight: getDirectChildText(header, 'ImageHeight') };
        for (const tag of ['MaxImageWidth', 'MaxImageHeight']) { const node = header.querySelector(`:scope > ${tag}`); if (node != null) row[tag] = node.textContent; }
        return row;
      });
      return call('geometryError', { units, headers });
    };
    root.normalizeCiffXmlDeclaration = value => call('normalizeDeclaration', { value });
    root.buildCiffOutputText = patched => call('outputText', { patched });
    root.sanitizeTemplateDownloadName = value => call('sanitizeName', { value });
    root.buildTemplateDownloadFilename = value => call('downloadName', { value });
    root.GLYPH_RUST_LOAD_SAVE_READY = true;
    return true;
  };
  if (root.glyphRust) root.installGlyphRustLoadSaveRules();
})(globalThis);
