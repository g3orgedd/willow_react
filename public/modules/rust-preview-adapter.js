/* Font measurements and drawing stay in Chromium. Metric and calibration rules are Rust. */
(function (root) {
  'use strict';
  const call = (method, args) => (root.glyphRust.callUtf16 || root.glyphRust.call)('preview.' + method, args);
  const number = value => { const n = Number(value); return Number.isFinite(n) ? n : String(n); };
  root.getEffectiveTextFontFamily = field => call('face', { face: String(field?.text?.face ?? '') });
  root.getTextCanvasFontStyle = field => call('fontStyle', { italic: Boolean(field?.text?.italic), bold: Boolean(field?.text?.bold) });
  root.getTextVerticalMagnification = field => call('verticalMagnification', { value: number(field?.text?.yMag) });
  root.getNativeTextRenderResolution = () => {
    const caps = typeof getKnownPrinterCapabilities === 'function' ? getKnownPrinterCapabilities(state.docMeta?.printerModel) : null;
    return call('resolution', { capabilities: { xRes: number(caps?.xRes), yRes: number(caps?.yRes ?? caps?.xRes) },
      sourceX: number(state.subImage?.xRes), sourceY: number(state.subImage?.yRes) });
  };
  root.getNativeTextRequest = (field, value) => call('nativeRequest', {
    resolution: getNativeTextRenderResolution(), value: String(value ?? ''), face: getEffectiveTextFontFamily(field), pitch: getEffectiveTextPitch(field, 13),
    pitchResolution: number(field.text?.pitchResolution), bold: Boolean(field.text?.bold), italic: Boolean(field.text?.italic),
    xMag: number(field.text?.xMag), yMag: number(field.text?.yMag), charSpace: number(field.text?.charSpace),
    block: field.fldType === 'ComplexText' ? getTextBlockRenderSettings(field) : undefined,
  });
  root.syncNativeTextGeometry = (field, entry) => {
    const changes = call('syncGeometry', { dirty: Boolean(field?._nativeTextGeometryDirty), hasGeometry: Boolean(field?.geom),
      fontDirty: Boolean(field?._nativeTextFontDirty), hasFamily: field?.text?.family != null, hasTtSize: field?.text?.ttSize != null,
      entry: entry && { width: entry.width, height: entry.height, fontFamily: entry.fontFamily, trueType: Boolean(entry.trueType), request: entry.request } });
    if (!changes) return false;
    if (field.fldType !== 'ComplexText') { field.geom.w = changes.w; field.geom.h = changes.h; }
    if (Object.hasOwn(changes, 'family')) field.text.family = changes.family;
    if (Object.hasOwn(changes, 'ttSize')) field.text.ttSize = changes.ttSize;
    if (field._nativeTextFontDirty) delete field._nativeTextFontDirty;
    delete field._nativeTextGeometryDirty;
    if (state.subImage) state.subImage.usedSizeDirty = true;
    return true;
  };
  root.getNativeTextPositionDot = (coordinate, resolution) => call('positionDot', { coordinate: number(coordinate), resolution: number(resolution) });
  root.getNativeTextPreviewOffset = (field, entry, width, height, fieldWidth, fieldHeight) => call('offset', {
    geom: Object.fromEntries(['x','y','w','h'].map(key => [key, number(field.geom?.[key])])), orientation: field.orientation,
    request: entry.request, width, height, fieldWidth, fieldHeight, scale: mmToPx(1),
  });
  root.getRulerConfig = () => call('ruler', { scale: getPixelsPerMm() });
  root.clarisoftFontSizeToCanvasPx = pitch => call('fontSize', { pitch: number(pitch), scale: mmToPx(1) });
  root.getPreviewTextStyle = (field, width, height, previewText = '') => {
    const dataMatrix = Boolean(field.fldType === 'Barcode' && field.barcode?.dataMatrix);
    const pitch = dataMatrix ? undefined : getEffectiveTextPitch(field, 10);
    const plan = call('stylePlan', { width, height, dataMatrix, pitch, xMag: field.text?.xMag == null ? 'NaN' : number(field.text.xMag), yMag: number(field.text?.yMag),
      fontSize: dataMatrix ? undefined : clarisoftFontSizeToCanvasPx(pitch), fontFamily: dataMatrix ? undefined : getTextCanvasFontFamily(field),
      fontStyle: dataMatrix ? undefined : getTextCanvasFontStyle(field), scale: mmToPx(1) });
    if (plan.complete) return plan.style;
    return call('styleMeasured', { style: plan.style, measured: measurePreviewTextBounds(previewText, plan.style) });
  };
  root.getTextPreviewSelectionRect = (node, textStyle) => call('selectionRect', {
    scaleX: node?.scaleX?.() ?? textStyle?.scaleX ?? 1, scaleY: node?.scaleY?.() ?? 1,
    x: node?.x?.() ?? 0, y: node?.y?.() ?? 0, measuredX: number(textStyle?.measuredTextBounds?.x ?? 0),
    measuredY: number(textStyle?.measuredTextBounds?.y ?? 0), measuredWidth: number(textStyle?.measuredTextBounds?.width ?? 0),
    measuredHeight: number(textStyle?.measuredTextBounds?.height ?? textStyle?.fontSize ?? 0),
  });
  root.GLYPH_RUST_PREVIEW_INSTALLED = true;
})(globalThis);
