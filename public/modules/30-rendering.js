// Read-only encoder used by template previews outside the active editor.
// Only the existing pure ECC200 routines are shared; editor state is untouched.
globalThis.renderTemplateInspectionDataMatrix = function(value, symbolSize) {
  try {
    const tokens = tokenizeDataMatrixValue(String(value ?? ""));
    const encoded = encodeDataMatrixAscii(tokens);
    const info = resolveDataMatrixSymbolInfo(symbolSize || "Auto", encoded.length);
    if (!info || encoded.length > info.dataCodewords) return null;
    preferDataMatrixC40Suffix(tokens, encoded, info.dataCodewords);
    return buildDataMatrixRenderMatrix(
      placeDataMatrixCodewords(finalizeDataMatrixCodewords(encoded, info.dataCodewords, info.errorCodewords), info.dataRows, info.dataCols), info
    );
  } catch { return null; }
};

// ---------- Rendering ----------
function encodeCode128(value) {
  const text = String(value ?? '');
  if (!text || /[^\x00-\x7f]/.test(text)) return null;
  const digits = new Uint32Array(text.length + 1);
  const textSet = new Array(text.length + 1);
  for (let i = text.length - 1; i >= 0; i--) {
    const n = text.charCodeAt(i);
    if (n >= 48 && n <= 57) digits[i] = digits[i + 1] + 1;
    textSet[i] = n < 32 ? 'A' : n >= 96 ? 'B' : textSet[i + 1];
  }
  let set = digits[0] >= 4 || (digits[0] === 2 && text.length === 2) ? 'C' : textSet[0] || 'B';
  const codewords = [set === 'C' ? 105 : set === 'B' ? 104 : 103];
  for (let i = 0; i < text.length;) {
    if (set === 'C') {
      if (digits[i] >= 2) {
        codewords.push(Number(text.slice(i, i + 2)));
        i += 2;
        continue;
      }
      set = textSet[i] || 'B';
      codewords.push(set === 'A' ? 101 : 100);
    } else if (digits[i] >= 4 && digits[i] % 2 === 0) {
      codewords.push(99);
      set = 'C';
      continue;
    }
    const n = text.charCodeAt(i);
    const required = n < 32 ? 'A' : n >= 96 ? 'B' : set;
    if (set !== required) {
      if (textSet[i + 1] !== required) codewords.push(98); // one character SHIFT
      else {
        codewords.push(required === 'A' ? 101 : 100);
        set = required;
      }
    }
    codewords.push(n < 32 ? n + 64 : n - 32);
    i++;
  }
  let checksum = codewords[0];
  for (let i = 1; i < codewords.length; i++) checksum = (checksum + i * codewords[i]) % 103;
  codewords.push(checksum, 106);
  // ISO/IEC 15417 symbol values, in alternating bar/space module widths.
  const CODE128_PATTERNS = (
    '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 ' +
    '221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
    '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
    '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
    '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 ' +
    '231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
    '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
    '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
    '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
    '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
    '114131 311141 411131 211412 211214 211232 2331112'
  ).split(' ');
  const runs = codewords.map(word => CODE128_PATTERNS[word]).join('');
  return { codewords, runs, modules: (codewords.length - 1) * 11 + 13 };
}

// Resolution is printer dots per 0.01 mm. Mag is expressed in micrometres.
function getCode128ModuleInternal(mag, resolution) {
  const dots = Math.max(1, Math.round(Number(mag ?? 1000) * resolution / 10));
  return dots / resolution;
}

function getCode128HorizontalLayout(mag, quietMargin, resolution, code128) {
  const moduleDots = Math.round(getCode128ModuleInternal(mag, resolution) * resolution);
  const gauge = Boolean(Number(code128.hGauge));
  // CLARiSOFT uses the continuous magnification for bearer thickness, before module dot rounding.
  const boxDots = Number(code128.bearerBox) ? Math.round(Number(mag ?? 1000) * resolution / 4) : 0;
  const sideDots = boxDots + (Number(quietMargin ?? 1) || gauge ? 10 * moduleDots : 0) + (gauge ? 4 * moduleDots : 0);
  return { moduleDots, boxDots, sideDots, gauge };
}

function measureCode128Width(value, mag, quietMargin = 1, resolution = typeof getNativeTextRenderResolution === 'function' ? getNativeTextRenderResolution().xRes : 0.12, code128 = {}) {
  const symbol = encodeCode128(value);
  if (!symbol || !(resolution > 0)) return null;
  const { moduleDots, sideDots } = getCode128HorizontalLayout(mag, quietMargin, resolution, code128);
  return Math.round((symbol.modules * moduleDots + 2 * sideDots) / resolution);
}

function getCode128CaptionMetrics(mag, resolution) {
  // Code 128 uses OCRB at 20 pt times Mag/1000, truncated before GDI conversion.
  const pitch = Math.max(1, Math.trunc(Number(mag ?? 1000) / 50));
  const font = Math.max(1, Math.round(pitch * Math.round(resolution * 2540) / 72));
  // OCRB's Win ascent and descent use 1446 and 337 units per 2048-unit em.
  const text = Math.max(1, Math.round(font * 1446 / 2048) + Math.round(font * 337 / 2048));
  const gap = Math.max(1, Math.round(Number(mag ?? 1000) * resolution * 0.033));
  return { font, text, gap };
}

function getCode128FieldAxes(orientation, resolution = typeof getNativeTextRenderResolution === 'function' ? getNativeTextRenderResolution() : {}) {
  const x = Number(resolution.xRes) || 0.12;
  const y = Number(resolution.yRes) || x;
  return orientation === 90 || orientation === 270 ? { along: y, across: x } : { along: x, across: y };
}

function getCode128BarHeightWithCaption(field) {
  const { across } = getCode128FieldAxes(field.orientation);
  const { text, gap } = getCode128CaptionMetrics(field.barcode.code128.mag, across);
  const captionDots = text + gap;
  const barDots = Math.round(field.geom.h * across) - captionDots;
  if (barDots < 1) return null;

  const barHeight = field.geom.h - Math.round(captionDots / across);
  // Rounding the caption to hundredths of a mm can put BcH on the wrong side of a printer dot.
  return barHeight + Math.sign(barDots - Math.round(barHeight * across));
}

function measureCode128Field(field, value, barcode = field.barcode) {
  const code = barcode.code128;
  const before = field.barcode.code128;
  const { along, across } = getCode128FieldAxes(field.orientation);
  let w = Number(code.manualEncoding) ? null : measureCode128Width(value, code.mag, barcode.quietMargin, along, code);
  if (!Number.isSafeInteger(w) || w <= 0 || w > 0x7fffffff) {
    // The symbol width is opaque for manual encoding, but the margins and sides can still be edited.
    const oldLayout = getCode128HorizontalLayout(before.mag, field.barcode.quietMargin, along, before);
    const nextLayout = getCode128HorizontalLayout(code.mag, barcode.quietMargin, along, code);
    const delta = Math.round(2 * (nextLayout.sideDots - oldLayout.sideDots) / along);
    w = Math.max(1, Math.min(0x7fffffff, field.geom.w + delta));
  }
  const oldCaption = getCode128CaptionMetrics(before.mag, across);
  const oldEstimate = Math.round((oldCaption.text + oldCaption.gap) / across);
  const wasVisible = Boolean(Number(before.hr?.displayed));
  const oldBars = field.barcode.bcH ?? Math.max(1, field.geom.h - (wasVisible ? oldEstimate : 0));
  const bars = barcode.bcH ?? oldBars;
  const caption = getCode128CaptionMetrics(code.mag, across);
  const savedCaption = wasVisible ? field.geom.h - oldBars : 0;
  const captionHeight = Number(code.hr?.displayed)
    ? (code.mag === before.mag && savedCaption > 0 ? savedCaption : Math.round((caption.text + caption.gap) / across)) : 0;
  return { w, h: Math.min(0x7fffffff, bars + captionHeight) };
}

// Coordinates are in printer-independent mm. The editor and document previews
// draw the same path, with the surrounding field's ordinary CIFF rotation.
function buildCode128Artwork(value, barcode, width, height, resolution = 0.12, crossResolution = resolution) {
  const settings = barcode.code128;
  if (Number(settings.manualEncoding)) return null;
  const symbol = encodeCode128(value);
  if (!symbol) return null;
  const { moduleDots, boxDots, sideDots, gauge } = getCode128HorizontalLayout(settings.mag, barcode.quietMargin, resolution, settings);
  const rasterWidth = symbol.modules * moduleDots + 2 * sideDots;
  let x = sideDots;
  const visibleText = Boolean(Number(settings.hr?.displayed));
  const caption = getCode128CaptionMetrics(settings.mag, crossResolution);
  const captionEstimate = (caption.text + caption.gap) / crossResolution / 100;
  const barHeight = Number(barcode.bcH) > 0 ? Number(barcode.bcH) / 100 : Math.max(0.01, height - (visibleText ? captionEstimate : 0));
  const captionHeight = visibleText ? (height > barHeight ? height - barHeight : captionEstimate) : 0;
  const position = String(settings.hr?.position ?? '').toLowerCase();
  const above = position === 'above';
  const paths = [];
  for (let i = 0; i < symbol.runs.length; i++) {
    const run = Number(symbol.runs[i]);
    if (i % 2 === 0) paths.push(`M${x / moduleDots} 0h${run}v1h-${run}z`);
    x += run * moduleDots;
  }
  const decorations = [];
  const rasterHeight = Math.round(barHeight * crossResolution * 100);
  const railDots = Math.min(rasterHeight, Math.round(Number(settings.mag ?? 1000) * crossResolution / 4));
  const addRect = (x, y, width, height) => { if (width > 0 && height > 0) decorations.push({ x, y, width, height }); };
  if (Number(settings.bearerBars) || Number(settings.bearerBox)) {
    addRect(0, 0, rasterWidth, railDots);
    addRect(0, rasterHeight - railDots, rasterWidth, railDots);
    addRect(0, 0, boxDots, rasterHeight);
    addRect(rasterWidth - boxDots, 0, boxDots, rasterHeight);
  }
  if (gauge) {
    const postHeight = Math.round(700 * crossResolution);
    const postY = Math.trunc((rasterHeight - postHeight) / 2);
    if (postY >= 1) {
      const crossY = Math.trunc((rasterHeight - moduleDots) / 2);
      const left = boxDots + moduleDots;
      const right = rasterWidth - boxDots - Math.trunc(3.5 * moduleDots);
      const outerPost = right + Math.trunc(1.5 * moduleDots);
      addRect(left, postY, moduleDots, postHeight);
      addRect(left + 2 * moduleDots, postY, moduleDots, postHeight);
      addRect(left + moduleDots, crossY, moduleDots, moduleDots);
      addRect(right, postY, moduleDots, postHeight);
      addRect(outerPost, postY, moduleDots, postHeight);
      addRect(outerPost - moduleDots, crossY, moduleDots, moduleDots);
    }
  }
  const dotWidth = 1 / (resolution * 100);
  const dotHeight = 1 / (crossResolution * 100);
  const captionScale = captionHeight / (caption.text + caption.gap);
  return { path: paths.join(''), unit: moduleDots * dotWidth, barHeight, barY: above ? captionHeight : 0, width,
    decorations, dotWidth, dotHeight, captionHeight, captionY: above ? 0 : barHeight,
    captionInset: above ? 0 : caption.gap * captionScale, captionFontSize: caption.font * captionScale,
    captionLineHeight: caption.text / caption.font, caption: visibleText ? String(value) : '', face: settings.hr?.face || 'OCRB' };
}

function makeCode128PreviewNode(field, wPx, hPx, now, value = makePreviewText(field, now)) {
  const scale = mmToPx(1);
  const { along, across } = getCode128FieldAxes(field.orientation);
  const art = buildCode128Artwork(value, field.barcode, wPx / scale, hPx / scale, along, across);
  const group = new Konva.Group({ name: 'PreviewValue', listening: false });
  if (!art) {
    group.add(new Konva.Text({ width: wPx, height: hPx, text: t('code128.previewUnavailable'),
      fill: '#a22020', fontSize: Math.min(hPx, mmToPx(2)), wrap: 'word', listening: false }));
    return group;
  }
  group.add(new Konva.Path({ data: art.path, y: art.barY * scale, scaleX: art.unit * scale,
    scaleY: art.barHeight * scale, fill: '#000', strokeWidth: 0, listening: false, perfectDrawEnabled: false }));
  for (const rect of art.decorations) {
    group.add(new Konva.Rect({ x: rect.x * art.dotWidth * scale, y: (art.barY + rect.y * art.dotHeight) * scale,
      width: rect.width * art.dotWidth * scale, height: rect.height * art.dotHeight * scale, fill: '#000', listening: false }));
  }
  if (art.captionHeight > 0 && art.caption) {
    group.add(new Konva.Text({ text: art.caption, x: 0, y: (art.captionY + art.captionInset) * scale, width: wPx,
      fontSize: art.captionFontSize * scale, lineHeight: art.captionLineHeight, fontFamily: art.face + ', monospace',
      align: 'center', wrap: 'none', fill: '#000', listening: false }));
  }
  return group;
}

function updateHiddenCanvasToggleButton() {
  const showHidden = !!state.showHiddenOnCanvas;
  const label = showHidden ? t("panel.hideHidden") : t("panel.showHidden");

  ["btnShowHiddenOnCanvas", "btnShowHiddenOnCanvasCollapsed"].forEach((id) => {
    const btn = $(id);
    if (!btn) return;
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
    btn.setAttribute("aria-pressed", String(showHidden));
    btn.toggle = true;
    btn.selected = showHidden;
  });
}

const MULTI_FIELD_DRAG_EVENT_NS = ".ciffMultiFieldDrag";
let multiFieldDragStartPointer = null;
let multiFieldDragState = null;
let transformerBackProxyDisabled = false;

function getPrintableAreaBoundsInternal() {
  return {
    x: 0,
    y: 0,
    w: getCanvasInternalWidth(),
    h: getCanvasInternalHeight()
  };
}

function getFieldNominalBoundsInternal(field) {
  const orientation = normalizeOrientation(field?.orientation);
  const x = Number(field?.geom?.x ?? 0);
  const y = Number(field?.geom?.y ?? 0);
  const w = Number(field?.geom?.w ?? 0);
  const h = Number(field?.geom?.h ?? 0);
  const isSideways = orientation === 90 || orientation === 270;

  return {
    x,
    y,
    w: isSideways ? h : w,
    h: isSideways ? w : h
  };
}

function getHardwareAreaBoundsInternal(options = {}) {
  const printerModel = options.printerModel ?? state?.docMeta?.printerModel;
  const capabilities = typeof getKnownPrinterCapabilities === "function"
    ? getKnownPrinterCapabilities(printerModel)
    : null;
  return {
    x: 0,
    y: 0,
    // Zero means unknown: file MaxImage* cannot prove a printer capability.
    w: Math.max(0, Number(options.maxWidth ?? capabilities?.maxImageWidth) || 0),
    h: Math.max(0, Number(options.maxHeight ?? capabilities?.maxImageHeight) || 0)
  };
}

const TEMPLATE_HARDWARE_LIMIT_ERROR_PREFIX = "Template size exceeds selected printer hardware limits:";

function getTemplateHardwareLimitStatus(options = {}) {
  const subImage = options.subImage || state?.subImage || {};
  const printerModel = options.printerModel ?? state?.docMeta?.printerModel;
  const capabilities = typeof getKnownPrinterCapabilities === "function"
    ? getKnownPrinterCapabilities(printerModel)
    : null;
  const width = Math.max(0, Number(options.width ?? subImage.workspaceWidth) || 0);
  const height = Math.max(0, Number(options.height ?? subImage.workspaceHeight) || 0);
  const maxWidth = Math.max(0, Number(options.maxWidth ?? capabilities?.maxImageWidth) || 0);
  const maxHeight = Math.max(0, Number(options.maxHeight ?? capabilities?.maxImageHeight) || 0);
  const widthExceeded = width > 0 && maxWidth > 0 && width > maxWidth;
  const heightExceeded = height > 0 && maxHeight > 0 && height > maxHeight;

  return {
    width,
    height,
    maxWidth,
    maxHeight,
    widthExceeded,
    heightExceeded,
    exceeded: widthExceeded || heightExceeded
  };
}

function getTemplateHardwareLimitValidationErrors(options = {}) {
  const status = getTemplateHardwareLimitStatus(options);
  if (!status.exceeded) return [];
  return [
    `${TEMPLATE_HARDWARE_LIMIT_ERROR_PREFIX} ` +
    `${internalToMm(status.width).toFixed(2)} x ${internalToMm(status.height).toFixed(2)} mm > ` +
    `${internalToMm(status.maxWidth).toFixed(2)} x ${internalToMm(status.maxHeight).toFixed(2)} mm.`
  ];
}

function validateTemplateSizeInsideHardware(options = {}) {
  const existingErrors = Array.isArray(state.validation?.structuralErrors)
    ? state.validation.structuralErrors.filter((error) => !String(error).startsWith(TEMPLATE_HARDWARE_LIMIT_ERROR_PREFIX))
    : [];
  state.validation = {
    ...(state.validation || {}),
    invalidPrintableFieldNames: state.validation?.invalidPrintableFieldNames || [],
    invalidHardwareFieldNames: state.validation?.invalidHardwareFieldNames || [],
    structuralErrors: [...existingErrors, ...getTemplateHardwareLimitValidationErrors(options)]
  };
  return state.validation;
}

function transformLocalBoundsForOrientationInternal(bounds, fieldWidth, fieldHeight, orientationValue) {
  const orientation = normalizeOrientation(orientationValue);
  const x = Number(bounds?.x ?? 0);
  const y = Number(bounds?.y ?? 0);
  const w = Math.max(0, Number(bounds?.w ?? 0));
  const h = Math.max(0, Number(bounds?.h ?? 0));
  const width = Math.max(0, Number(fieldWidth ?? 0));
  const height = Math.max(0, Number(fieldHeight ?? 0));

  if (orientation === 90) return { x: height - y - h, y: x, w: h, h: w };
  if (orientation === 180) return { x: width - x - w, y: height - y - h, w, h };
  if (orientation === 270) return { x: y, y: width - x - w, w: h, h: w };
  return { x, y, w, h };
}

function getTextFieldLocalRenderedBoundsInternal(field, now = new Date(), options = {}) {
  if (!field || !isTextSelectionBoundsField(field)) return null;

  try {
    const existingBounds = options.forceFresh ? null : field._konva?.findOne?.(".SelectionBounds");
    let rect = existingBounds
      ? {
          x: existingBounds.x(),
          y: existingBounds.y(),
          width: existingBounds.width(),
          height: existingBounds.height()
        }
      : null;

    if (!rect) {
      const wPx = mmToPx(internalToMm(field.geom?.w ?? 0));
      const hPx = mmToPx(internalToMm(field.geom?.h ?? 0));
      const previewNode = makePreviewNode(field, wPx, hPx, now);
      rect = getTextPreviewSelectionRect(previewNode, previewNode?._ciffPreviewTextStyle);
      previewNode?.destroy?.();
    }

    if (
      !Number.isFinite(rect?.x) ||
      !Number.isFinite(rect?.y) ||
      !Number.isFinite(rect?.width) ||
      !Number.isFinite(rect?.height) ||
      rect.width <= 0 ||
      rect.height <= 0
    ) {
      return null;
    }

    return {
      x: mmToInternal(pxToMm(rect.x)),
      y: mmToInternal(pxToMm(rect.y)),
      w: Math.max(1, mmToInternal(pxToMm(rect.width))),
      h: Math.max(1, mmToInternal(pxToMm(rect.height)))
    };
  } catch {
    return null;
  }
}

function getFieldRenderedBoundsInternal(field, now = new Date(), options = {}) {
  const nominal = getFieldNominalBoundsInternal(field);
  const localTextBounds = getTextFieldLocalRenderedBoundsInternal(field, now, options);
  if (!localTextBounds) return nominal;

  const oriented = transformLocalBoundsForOrientationInternal(
    localTextBounds,
    Number(field?.geom?.w ?? 0),
    Number(field?.geom?.h ?? 0),
    field?.orientation
  );
  return {
    x: Number(field?.geom?.x ?? 0) + oriented.x,
    y: Number(field?.geom?.y ?? 0) + oriented.y,
    w: oriented.w,
    h: oriented.h
  };
}

function isBoundsInsideArea(bounds, area) {
  const epsilon = 0.001;
  return bounds.x >= area.x - epsilon &&
    bounds.y >= area.y - epsilon &&
    bounds.x + bounds.w <= area.x + area.w + epsilon &&
    bounds.y + bounds.h <= area.y + area.h + epsilon;
}

function clampToRange(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function constrainAxisDeltaInternal(requestedDelta, boundsStart, boundsSize, originStart, areaStart, areaSize) {
  const minDelta = Math.max(areaStart - boundsStart, areaStart - originStart);
  const maxDelta = areaStart + areaSize - (boundsStart + boundsSize);
  if (boundsSize > areaSize || minDelta > maxDelta) return Math.round(minDelta);
  return Math.round(clampToRange(requestedDelta, minDelta, maxDelta));
}

function constrainFieldPositionInternal(field, xInternal, yInternal, area = getPrintableAreaBoundsInternal(), options = {}) {
  const requested = {
    x: Math.round(Number(xInternal) || 0),
    y: Math.round(Number(yInternal) || 0)
  };
  if (!field?.printed || !field?.geom || area.w <= 0 || area.h <= 0) return requested;

  const candidate = {
    ...field,
    geom: { ...field.geom, x: requested.x, y: requested.y }
  };
  const bounds = getFieldRenderedBoundsInternal(candidate, options.now || new Date(), {
    forceFresh: !!options.forceFreshTextBounds
  });
  const correctionX = constrainAxisDeltaInternal(0, bounds.x, bounds.w, requested.x, area.x, area.w);
  const correctionY = constrainAxisDeltaInternal(0, bounds.y, bounds.h, requested.y, area.y, area.h);

  return {
    x: Math.max(Math.round(area.x), Math.round(requested.x + correctionX)),
    y: Math.max(Math.round(area.y), Math.round(requested.y + correctionY))
  };
}

function getFieldsRenderedUnionInternal(fields, now = new Date(), options = {}) {
  const bounds = (fields || [])
    .filter((field) => field?.printed)
    .map((field) => getFieldRenderedBoundsInternal(field, now, options));
  if (!bounds.length) return null;

  const minX = Math.min(...bounds.map((box) => box.x));
  const minY = Math.min(...bounds.map((box) => box.y));
  const maxX = Math.max(...bounds.map((box) => box.x + box.w));
  const maxY = Math.max(...bounds.map((box) => box.y + box.h));
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function constrainFieldsMovementDeltaInternal(fields, dxInternal, dyInternal, area = getPrintableAreaBoundsInternal(), options = {}) {
  const requested = {
    x: Math.round(Number(dxInternal) || 0),
    y: Math.round(Number(dyInternal) || 0)
  };
  const printedFields = (fields || []).filter((field) => field?.printed && field?.geom);
  const bounds = getFieldsRenderedUnionInternal(printedFields, options.now || new Date(), {
    forceFresh: !!options.forceFreshTextBounds
  });
  if (!bounds || area.w <= 0 || area.h <= 0) return requested;

  const minOriginX = Math.min(...printedFields.map((field) => Number(field.geom.x) || 0));
  const minOriginY = Math.min(...printedFields.map((field) => Number(field.geom.y) || 0));

  return {
    x: constrainAxisDeltaInternal(requested.x, bounds.x, bounds.w, minOriginX, area.x, area.w),
    y: constrainAxisDeltaInternal(requested.y, bounds.y, bounds.h, minOriginY, area.y, area.h)
  };
}

function constrainCurrentFieldPositionsInternal(fields, options = {}) {
  const items = (fields || []).filter((field) => field?.geom);
  if (!items.length) return { x: 0, y: 0 };
  const area = options.area || getPrintableAreaBoundsInternal();
  const delta = constrainFieldsMovementDeltaInternal(items, 0, 0, area, options);
  if (delta.x === 0 && delta.y === 0) return delta;

  items.forEach((field) => {
    field.geom.x = Math.round(Number(field.geom.x || 0) + delta.x);
    field.geom.y = Math.round(Number(field.geom.y || 0) + delta.y);
  });
  return delta;
}

function getSourceDirectChildText(parent, tagName) {
  if (!parent) return "";
  const child = Array.from(parent.children || []).find((node) => node.tagName === tagName);
  return child?.textContent ?? "";
}

function getSourcePrintableGeometrySnapshot() {
  const subImage = state?.xmlDoc?.querySelector?.("SubImage");
  if (!subImage) return null;

  const directChildren = Array.from(subImage.children || []);
  const subHeader = directChildren.find((node) => node.tagName === "SubHeader") || null;
  const readInteger = (parent, tagName, fallback = 0) => {
    const value = Number.parseInt(String(getSourceDirectChildText(parent, tagName)).trim(), 10);
    return Number.isFinite(value) ? value : fallback;
  };
  const fields = directChildren
    .filter((node) => node.tagName === "Field")
    .map((node) => {
      const displayed = getSourceDirectChildText(node, "Displayed").trim();
      return {
        name: String(node.getAttribute?.("Name") ?? ""),
        printed: displayed !== "0",
        orientation: normalizeOrientation(getSourceDirectChildText(node, "Orientation")),
        geom: {
          x: readInteger(node, "X"),
          y: readInteger(node, "Y"),
          w: readInteger(node, "W"),
          h: readInteger(node, "H")
        }
      };
    });

  const width = readInteger(subHeader, "ImageWidth", null);
  const height = readInteger(subHeader, "ImageHeight", null);
  return {
    width,
    height,
    workspaceWidth: readInteger(subHeader, "MaxImageWidth", null) ?? width,
    workspaceHeight: readInteger(subHeader, "MaxImageHeight", null) ?? height,
    hasImageSize: Number.isFinite(width) && width >= 0 && Number.isFinite(height) && height >= 0,
    fields
  };
}

function getPrintableGeometrySourceDiff(fields = state?.fields) {
  const source = getSourcePrintableGeometrySnapshot();
  if (!source) {
    return {
      sourceAvailable: false,
      changed: true,
      reasons: ["source-unavailable"],
      sourceWidth: null,
      sourceHeight: null,
      hasSourceImageSize: false
    };
  }

  const currentFields = Array.isArray(fields) ? fields : [];
  const sourceByName = new Map(source.fields.map((field) => [field.name, field]));
  const currentBySourceName = new Map();
  const resolveCurrentSourceName = (field) => {
    if (field?.sourceName == null) return null;
    const originalSourceName = String(field.sourceName);
    if (sourceByName.has(originalSourceName)) return originalSourceName;
    const currentName = String(field.name ?? "");
    return sourceByName.has(currentName) ? currentName : originalSourceName;
  };
  currentFields.forEach((field) => {
    const sourceName = resolveCurrentSourceName(field);
    if (sourceName == null) return;
    const matches = currentBySourceName.get(sourceName) || [];
    matches.push(field);
    currentBySourceName.set(sourceName, matches);
  });

  const reasons = [];
  source.fields.forEach((sourceField) => {
    const matches = currentBySourceName.get(sourceField.name) || [];
    const currentField = matches[0] || null;
    if (matches.length > 1) reasons.push(`topology:duplicate:${sourceField.name}`);

    if (!currentField) {
      if (sourceField.printed) reasons.push(`topology:removed:${sourceField.name}`);
      return;
    }
    if (!!currentField.printed !== sourceField.printed) {
      reasons.push(`visibility:${sourceField.name}`);
      return;
    }
    if (!sourceField.printed) return;

    const currentOrientation = normalizeOrientation(currentField.orientation);
    if (currentOrientation !== sourceField.orientation) {
      reasons.push(`orientation:${sourceField.name}`);
    }
    const currentGeom = currentField.geom || {};
    if (["x", "y", "w", "h"].some((key) => Number(currentGeom[key]) !== sourceField.geom[key])) {
      reasons.push(`geometry:${sourceField.name}`);
    }
  });

  currentFields.forEach((field, index) => {
    if (!field?.printed) return;
    const sourceName = resolveCurrentSourceName(field);
    if (sourceName == null || !sourceByName.has(sourceName)) {
      reasons.push(`topology:added:${field.name || index}`);
    }
  });

  return {
    sourceAvailable: true,
    changed: reasons.length > 0,
    reasons,
    sourceWidth: source.width,
    sourceHeight: source.height,
    hasSourceImageSize: source.hasImageSize
  };
}

function hasPrintableGeometryChangedFromSourceXml(fields = state?.fields) {
  const diff = getPrintableGeometrySourceDiff(fields);
  return diff.sourceAvailable ? diff.changed : null;
}

function calculateImageBounds(fields) {
  const extents = (fields || [])
    // parseFieldNode maps an absent/non-zero Displayed tag to printed=true and
    // Displayed=0 to printed=false.  Only the former contributes to Image*.
    .filter((field) => field?.printed !== false && field?.geom)
    .map((field) => {
      const x = Number(field.geom.x);
      const y = Number(field.geom.y);
      const w = Number(field.geom.w);
      const h = Number(field.geom.h);
      if (![x, y, w, h].every(Number.isFinite)) return null;
      const orientation = normalizeOrientation(field.orientation);
      const isSideways = orientation === 90 || orientation === 270;
      // ClariSoft!00E61D8E adds 1000 before rotating RSS14..RSSLimited.
      // Apply only to a positively identified native barcode subtype.
      const barcodeType = field.fldType === "Barcode" ? field.barcode?.nativeType : null;
      const barcodeHeight = Number.isInteger(barcodeType) && barcodeType >= 10 && barcodeType <= 14 ? h + 1000 : h;
      return {
        right: x + (isSideways ? barcodeHeight : w),
        bottom: y + (isSideways ? w : barcodeHeight)
      };
    })
    .filter(Boolean);

  return {
    width: Math.max(0, ...extents.map((extent) => extent.right)),
    height: Math.max(0, ...extents.map((extent) => extent.bottom))
  };
}

// Kept as the internal compatibility name used by existing callers/tests.
// CIFF ImageWidth/ImageHeight must be derived from serialized field geometry,
// never from browser/Konva glyph measurement.
function calculateUsedImageSizeInternal(fields) {
  return calculateImageBounds(fields);
}

function syncUsedImageSizeFromPrintableFields(now = new Date(), options = {}) {
  if (!state?.subImage) return { width: 0, height: 0 };
  const sourceDiff = options.sourceDiff || getPrintableGeometrySourceDiff(state.fields);
  if (sourceDiff.sourceAvailable && !sourceDiff.changed && sourceDiff.hasSourceImageSize) {
    state.subImage.width = sourceDiff.sourceWidth;
    state.subImage.height = sourceDiff.sourceHeight;
    state.subImage.usedSizeDirty = false;
    return { width: state.subImage.width, height: state.subImage.height };
  }
  const size = calculateImageBounds(state.fields);
  state.subImage.width = size.width;
  state.subImage.height = size.height;
  // Native 00E2B99E expands MaxWidth only for the exact Line printer type.
  // No general head-size substitution or symmetric MaxHeight rule is implied.
  if (state.subImage.printerType === "Line" && Number.isFinite(state.subImage.maxWidth) && size.width > state.subImage.maxWidth) {
    state.subImage.maxWidth = size.width;
    state.subImage.workspaceWidth = size.width;
  }
  state.subImage.usedSizeDirty = false;
  return size;
}

function validatePrintableFieldsInsideArea(now = new Date(), options = {}) {
  const area = getPrintableAreaBoundsInternal();
  const invalidNames = [];
  const source = getSourcePrintableGeometrySnapshot();
  const sourceFields = new Map((source?.fields || []).map((field) => [field.name, field]));
  const sourceAreaUnchanged = source?.workspaceWidth === area.w && source?.workspaceHeight === area.h;

  if (state.xmlDoc && Number.isFinite(area.w) && area.w >= 0 && Number.isFinite(area.h) && area.h >= 0) {
    state.fields.forEach((field) => {
      if (!field.printed) return;
      if (isBoundsInsideArea(getFieldRenderedBoundsInternal(field, now, options), area)) return;
      // Valid ClariSoft files can retain off-area objects (e.g. registration
      // dots) in Image* bounds. Keep a lossless import saveable; a changed area,
      // newly visible object or geometry edit must still pass containment.
      const original = field.sourceName != null ? sourceFields.get(field.sourceName) : null;
      if (sourceAreaUnchanged && original?.printed &&
        !isBoundsInsideArea(getFieldNominalBoundsInternal(original), area) &&
        normalizeOrientation(field.orientation) === original.orientation &&
        ["x", "y", "w", "h"].every((key) => Number(field.geom?.[key]) === original.geom[key])) return;
      invalidNames.push(field.name);
    });
  }

  state.validation = {
    ...(state.validation || {}),
    invalidPrintableFieldNames: invalidNames,
    invalidHardwareFieldNames: state.validation?.invalidHardwareFieldNames || [],
    structuralErrors: state.validation?.structuralErrors || []
  };
  return state.validation;
}

function validateHardwareFieldsInsideArea(now = new Date(), options = {}) {
  const area = getHardwareAreaBoundsInternal(options);
  const invalidNames = [];

  if (state.xmlDoc && area.w > 0 && area.h > 0) {
    state.fields.forEach((field) => {
      // Hidden fields are editor-side data sources and are intentionally kept
      // in a selectable column outside the printer workspace.
      if (!field?.printed || !field?.geom) return;
      if (isBoundsInsideArea(getFieldRenderedBoundsInternal(field, now, options), area)) return;
      invalidNames.push(field.name);
    });
  }

  state.validation = {
    ...(state.validation || {}),
    invalidPrintableFieldNames: state.validation?.invalidPrintableFieldNames || [],
    invalidHardwareFieldNames: invalidNames,
    structuralErrors: state.validation?.structuralErrors || []
  };
  return state.validation;
}

function getInvalidPrintableFieldNames() {
  return state.validation?.invalidPrintableFieldNames ?? [];
}

function getInvalidHardwareFieldNames() {
  return state.validation?.invalidHardwareFieldNames ?? [];
}

function isInvalidPrintableField(field) {
  return !!field?.printed && getInvalidPrintableFieldNames().includes(field.name);
}

function renderPrintableValidationWarning() {
  const invalidNames = getInvalidPrintableFieldNames();
  const invalidHardwareNames = getInvalidHardwareFieldNames();
  const structuralErrors = state.validation?.structuralErrors || [];
  const hasInvalid = invalidNames.length > 0 || invalidHardwareNames.length > 0 || structuralErrors.length > 0;

  if (elBtnSave) {
    elBtnSave.disabled = hasInvalid;
    elBtnSave.setAttribute("aria-description", invalidHardwareNames.length
      ? "Move fields back inside the printer hardware limits before saving."
      : invalidNames.length
        ? "Move printable fields back inside the printable area before saving."
        : structuralErrors.length
          ? "Fix CIFF compatibility errors before saving."
          : "");
  }

  updateStatusWarning();
}

function updatePrintableValidation(now = new Date(), boundsOptions = { forceFresh: true }) {
  if (state.subImage?.usedSizeDirty) {
    const sourceDiff = getPrintableGeometrySourceDiff(state.fields);
    syncUsedImageSizeFromPrintableFields(now, { forceFresh: true, sourceDiff });
  }
  validatePrintableFieldsInsideArea(now, boundsOptions);
  validateHardwareFieldsInsideArea(now, boundsOptions);
  const result = validateTemplateSizeInsideHardware();
  renderPrintableValidationWarning();
  return result;
}

function renderAll() {
  renderGrid();
  renderObjects();
  renderFieldLists();
  renderSelectionPanels();
  renderHiddenEditor();
  renderOffsetsEditor();
  renderTemplateSizePanel();
  renderTemplateTargetPanel();
  updateHiddenCanvasToggleButton();
  renderRulers();
  renderUI();
}

function fitHiDPICanvas(canvas, bounds) {
  if (!canvas) return null;

  const dpr = window.devicePixelRatio || 1;
  const pixelWidth = Math.max(1, Math.ceil((bounds?.width ?? canvas.clientWidth) * dpr));
  const pixelHeight = Math.max(1, Math.ceil((bounds?.height ?? canvas.clientHeight) * dpr));
  const width = pixelWidth / dpr;
  const height = pixelHeight / dpr;

  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }
  // Keep the bitmap at its backing scale while the surrounding grid animates.
  // The viewport clips the excess until its next resize, without stretching ticks.
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, width, height };
}

function getRulerConfig() {
  const pxPerMm = getPixelsPerMm();
  if (pxPerMm >= 8) return { minorStep: 1, mediumStep: 5, labelStep: 10 };
  if (pxPerMm >= 4) return { minorStep: 2, mediumStep: 10, labelStep: 10 };
  return { minorStep: 5, mediumStep: 10, labelStep: 10 };
}

function getCssColorVar(name, fallback) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function colorWithAlpha(color, alpha) {
  const value = String(color || "").trim();
  const normalizedAlpha = Math.max(0, Math.min(1, alpha));

  if (value.startsWith("#")) {
    let hex = value.slice(1);
    if (hex.length === 3) {
      hex = hex.split("").map((char) => char + char).join("");
    }
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if ([r, g, b].every(Number.isFinite)) {
        return `rgba(${r}, ${g}, ${b}, ${normalizedAlpha})`;
      }
    }
  }

  const rgbMatch = value.match(/^rgba?\(([^)]+)\)$/i);
  if (rgbMatch) {
    const channels = rgbMatch[1].split(",").map((part) => Number(part.trim()));
    if (channels.length >= 3 && channels.slice(0, 3).every(Number.isFinite)) {
      return `rgba(${channels[0]}, ${channels[1]}, ${channels[2]}, ${normalizedAlpha})`;
    }
  }

  return value;
}

function getRulerTheme() {
  const surfaceContainerHighest = getCssColorVar("--md-sys-color-surface-container-highest", "#33353d");
  const workspaceBackground = getCssColorVar("--workspace-background", "#191b20");
  const outline = getCssColorVar("--md-sys-color-outline", "#8f909a");
  const outlineVariant = getCssColorVar("--md-sys-color-outline-variant", "#45464f");
  const onSurface = getCssColorVar("--md-sys-color-on-surface", "#e4e2e8");
  const onSurfaceVariant = getCssColorVar("--md-sys-color-on-surface-variant", "#c6c6d0");
  // Match the corner's CSS surface; resolve theme tokens before painting canvas.
  const background = `color-mix(in srgb, ${surfaceContainerHighest} 82%, ${workspaceBackground} 18%)`;

  return {
    backgroundStart: background,
    backgroundEnd: `color-mix(in srgb, ${background} 96%, black 4%)`,
    divider: colorWithAlpha(outlineVariant, 0.88),
    edgeHighlight: colorWithAlpha(onSurface, 0.05),
    tickMinor: colorWithAlpha(outline, 0.32),
    tickMedium: colorWithAlpha(outline, 0.46),
    tickMajor: colorWithAlpha(outline, 0.68),
    tickZero: colorWithAlpha(onSurface, 0.72),
    label: colorWithAlpha(onSurfaceVariant, 0.76),
    labelStrong: colorWithAlpha(onSurface, 0.82)
  };
}

function renderRulers() {
  if (!stage) return;

  // Inline canvas sizes must follow the host's grid track, not their old bitmap.
  const hostBounds = elCanvasHost.getBoundingClientRect();
  const top = fitHiDPICanvas(elRulerTop, { width: hostBounds.width, height: elRulerTop?.clientHeight });
  const left = fitHiDPICanvas(elRulerLeft, { width: elRulerLeft?.clientWidth, height: hostBounds.height });
  if (!top || !left) return;

  const cfg = getRulerConfig();
  const pxPerMm = getPixelsPerMm();
  const theme = getRulerTheme();

  drawTopRuler(top.ctx, top.width, top.height, cfg, pxPerMm, theme);
  drawLeftRuler(left.ctx, left.width, left.height, cfg, pxPerMm, theme);
}

function drawRulerSurface(ctx, width, height, theme, axis) {
  ctx.clearRect(0, 0, width, height);

  const surface = ctx.createLinearGradient(0, 0, axis === "x" ? 0 : width, axis === "x" ? height : 0);
  surface.addColorStop(0, theme.backgroundStart);
  surface.addColorStop(1, theme.backgroundEnd);
  ctx.fillStyle = surface;
  ctx.fillRect(0, 0, width, height);

  ctx.lineCap = "butt";
  ctx.strokeStyle = theme.edgeHighlight;
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (axis === "x") {
    ctx.moveTo(0, 0.5);
    ctx.lineTo(width, 0.5);
  } else {
    ctx.moveTo(0.5, 0);
    ctx.lineTo(0.5, height);
  }
  ctx.stroke();

  ctx.strokeStyle = theme.divider;
  ctx.beginPath();
  if (axis === "x") {
    ctx.moveTo(0, height - 0.5);
    ctx.lineTo(width, height - 0.5);
  } else {
    ctx.moveTo(width - 0.5, 0);
    ctx.lineTo(width - 0.5, height);
  }
  ctx.stroke();
}

function drawTopRuler(ctx, width, height, cfg, pxPerMm, theme) {
  drawRulerSurface(ctx, width, height, theme, "x");

  const startMm = Math.floor(pxToMm(-stage.x()) / cfg.minorStep) * cfg.minorStep;
  const endMm = Math.ceil(pxToMm(width - stage.x()) / cfg.minorStep) * cfg.minorStep;
  const majorTick = 12;
  const mediumTick = 8;
  const minorTick = 4;

  ctx.font = '500 10px "Geist", sans-serif';
  ctx.lineCap = "butt";
  ctx.textBaseline = "top";

  for (let mm = startMm; mm <= endMm; mm += cfg.minorStep) {
    const x = stage.x() + (mm * pxPerMm);
    if (x < -20 || x > width + 20) continue;

    const isMajor = mm % cfg.labelStep === 0;
    const isMedium = !isMajor && mm % cfg.mediumStep === 0;
    const isZero = mm === 0;
    const tickHeight = isMajor ? majorTick : (isMedium ? mediumTick : minorTick);
    const lineX = Math.round(x) + 0.5;

    ctx.strokeStyle = isZero ? theme.tickZero : (isMajor ? theme.tickMajor : (isMedium ? theme.tickMedium : theme.tickMinor));
    ctx.lineWidth = isMajor ? 1 : 0.75;
    ctx.beginPath();
    ctx.moveTo(lineX, height);
    ctx.lineTo(lineX, height - tickHeight);
    ctx.stroke();

    // Offscreen labels must not be clamped onto the first/last visible label.
    if (!isMajor || x < 0 || x > width) continue;

    const label = String(mm);
    const labelWidth = ctx.measureText(label).width;
    if (width <= labelWidth + 8) continue;

    const labelX = clamp(4, width - labelWidth - 4, x - (labelWidth / 2));
    ctx.fillStyle = isZero ? theme.labelStrong : theme.label;
    ctx.fillText(label, labelX, 4);
  }
}

function drawLeftRuler(ctx, width, height, cfg, pxPerMm, theme) {
  drawRulerSurface(ctx, width, height, theme, "y");

  const startMm = Math.floor(pxToMm(-stage.y()) / cfg.minorStep) * cfg.minorStep;
  const endMm = Math.ceil(pxToMm(height - stage.y()) / cfg.minorStep) * cfg.minorStep;
  const majorTick = 12;
  const mediumTick = 8;
  const minorTick = 4;
  const labelOffset = 10;

  ctx.font = '500 10px "Geist", sans-serif';
  ctx.lineCap = "butt";
  ctx.textBaseline = "middle";

  for (let mm = startMm; mm <= endMm; mm += cfg.minorStep) {
    const y = stage.y() + (mm * pxPerMm);
    if (y < -20 || y > height + 20) continue;

    const isMajor = mm % cfg.labelStep === 0;
    const isMedium = !isMajor && mm % cfg.mediumStep === 0;
    const isZero = mm === 0;
    const tickWidth = isMajor ? majorTick : (isMedium ? mediumTick : minorTick);
    const lineY = Math.round(y) + 0.5;

    ctx.strokeStyle = isZero ? theme.tickZero : (isMajor ? theme.tickMajor : (isMedium ? theme.tickMedium : theme.tickMinor));
    ctx.lineWidth = isMajor ? 1 : 0.75;
    ctx.beginPath();
    ctx.moveTo(width, lineY);
    ctx.lineTo(width - tickWidth, lineY);
    ctx.stroke();

    if (!isMajor || y < 0 || y > height) continue;

    const label = String(mm);
    const labelWidth = ctx.measureText(label).width;
    if (height <= labelWidth + 8) continue;

    const labelY = clamp((labelWidth / 2) + 4, height - (labelWidth / 2) - 4, y);
    ctx.save();
    ctx.translate(labelOffset, labelY);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillStyle = isZero ? theme.labelStrong : theme.label;
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }
}

function renderGrid() {
  gridLayer.destroyChildren();
  if (!state.xmlDoc) { gridLayer.draw(); return; }

  const wMm = internalToMm(getCanvasInternalWidth());
  const hMm = internalToMm(getCanvasInternalHeight());
  const wPx = mmToPx(wMm);
  const hPx = mmToPx(hMm);

  gridLayer.add(new Konva.Rect({
    x: 0, y: 0,
    width: wPx, height: hPx,
    fill: "white",
    stroke: "rgba(0,0,0,0.2)",
    strokeWidth: 1
  }));

  if (elToggleGrid.checked) {
    const gridMm = GRID_SIZE_OPTIONS.includes(Number(state.gridMm)) ? Number(state.gridMm) : GRID_MM;
    const stepPx = mmToPx(gridMm);
    const dotted = typeof showPrinterDots !== "undefined" && showPrinterDots;
    gridLayer.add(new Konva.Shape({
      width: wPx, height: hPx, listening: false,
      sceneFunc(context) {
        const ctx = context._context;
        const line = (x1, y1, x2, y2) => {
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        };
        ctx.lineWidth = 1;
        if (dotted) {
          ctx.strokeStyle = "#888";
          ctx.setLineDash([2, 3]);
          for (let x = stepPx; x < wPx; x += stepPx) line(Math.floor(x) + 0.5, 0, Math.floor(x) + 0.5, hPx);
          for (let y = stepPx; y < hPx; y += stepPx) line(0, Math.floor(y) + 0.5, wPx, Math.floor(y) + 0.5);
        } else {
          for (const [step, stroke] of [[stepPx / 2, "rgba(0,0,0,0.05)"], [stepPx, "rgba(0,0,0,0.10)"]]) {
            ctx.strokeStyle = stroke;
            // Separate strokes preserve the darker intersections of the translucent lines.
            for (let x = 0; x <= wPx; x += step) line(x, 0, x, hPx);
            for (let y = 0; y <= hPx; y += step) line(0, y, wPx, y);
          }
        }
      }
    }));
  }

  gridLayer.draw();
}

let renderedObjectDocument = null;
let pendingObjectRender = null;
let pendingCanvasFontCatalog = null;
let settledCanvasFontCatalog = null;

function isCanvasFieldDragInProgress() {
  return typeof Konva !== "undefined" && !!Konva.isDragging?.() && renderedObjectDocument === state.xmlDoc;
}

function deferNativeCanvasPaintDuringDrag() {
  if (!isCanvasFieldDragInProgress()) return false;
  pendingObjectRender ??= { document: state.xmlDoc, now: new Date() };
  return true;
}

function hasPendingNativeCanvasText(fields, now = new Date()) {
  const textFields = fields.filter(isTextSelectionBoundsField);
  if (!textFields.length) return false;
  // Local web connects its native bridge asynchronously. Do not paint the
  // calibrated browser text while that connection is still being decided.
  if (!globalThis.glyphFonts?.render && typeof textFontCatalog !== "undefined" &&
      textFontCatalog.promise && !textFontCatalog.ready && settledCanvasFontCatalog !== textFontCatalog.promise) {
    if (pendingCanvasFontCatalog !== textFontCatalog.promise) {
      pendingCanvasFontCatalog = textFontCatalog.promise;
      const catalog = pendingCanvasFontCatalog;
      const settled = () => { settledCanvasFontCatalog = catalog; scheduleNativeTextPreviewRefresh(); };
      catalog.then(settled, settled);
    }
    return true;
  }
  if (!globalThis.glyphFonts?.render || typeof requestNativeTextPreview !== "function" ||
      typeof nativeTextPreviewPending === "undefined") return false;
  let pending = false;
  textFields.forEach((field) => {
    trackNativeDynamicTextGeometry(field);
    const value = makePreviewText(field, now);
    const entry = requestNativeTextPreview(field, value);
    if (!entry && nativeTextPreviewPending.has(getNativeTextCacheKey(field, value))) pending = true;
  });
  return pending;
}

function renderObjects(movedFields, { zoomRatio = 1 } = {}) {
  // Native completions and clock ticks must not replace the nodes currently
  // owned by an active mouse/touch transform. transformend repaints the model.
  if (typeof isCanvasTransformInProgress === "function" && isCanvasTransformInProgress()) return;
  if (pendingObjectRender?.document !== state.xmlDoc) pendingObjectRender = null;
  // Keep one timestamp through an asynchronous paint, including clocks with
  // seconds: a slow native response must not chase a perpetually newer value.
  const now = pendingObjectRender?.now || new Date();
  if (zoomRatio !== 1 && renderedObjectDocument === state.xmlDoc) {
    // Zoom changes only the view. Keep the live groups and reproject even the
    // last completed artwork while a new native text preview is pending.
    for (const field of state.fields) {
      if (field._konva?.getLayer() === objLayer) rebuildFieldPreviewNode(field, now, zoomRatio);
    }
    objLayer.draw();
    return true;
  }
  const visible = state.xmlDoc ? state.fields.filter(shouldRenderFieldOnCanvas) : [];
  // Translating objects preserves the artwork and z-order of their neighbours.
  // Native text is the exception: its ink origin snaps to the printer-dot grid.
  if (movedFields && !pendingObjectRender && renderedObjectDocument === state.xmlDoc &&
      visible.length === objLayer.getChildren().length && visible.every(field => field._konva?.getLayer() === objLayer)) {
    for (const field of movedFields) {
      if (!field._konva) continue;
      field._konva.position(getFieldCanvasPosition(field));
      if (isTextSelectionBoundsField(field)) rebuildFieldPreviewNode(field, now);
    }
    updatePrintableValidation(now, { forceFresh: false });
    syncPrintableAreaErrorsOnCanvas();
    objLayer.batchDraw();
    return;
  }
  if (hasPendingNativeCanvasText(visible, now)) {
    pendingObjectRender = { document: state.xmlDoc, now };
    // Retain the last complete native frame for this document. A new document
    // starts with an empty object layer, never another document's fields.
    const retained = renderedObjectDocument === state.xmlDoc
      ? new Set(visible.map((field) => field._konva).filter(Boolean)) : new Set();
    objLayer.getChildren().slice().forEach((node) => { if (!retained.has(node)) node.destroy(); });
    objLayer.draw();
    return;
  }
  pendingObjectRender = null;
  objLayer.destroyChildren();
  state.fields.forEach((field) => {
    field._konva = null;
  });
  updatePrintableValidation();
  renderedObjectDocument = state.xmlDoc;
  if (!state.xmlDoc) { objLayer.draw(); return; }

  visible.forEach(f => {
    const g = makeFieldGroup(f, { selectionOnly: isSelectionOnlyHiddenField(f), now });
    f._konva = g;
    objLayer.add(g);
  });

  objLayer.draw();
}

function shouldRenderFieldOnCanvas(field) {
  return !!field && (
    field.printed ||
    state.showHiddenOnCanvas ||
    (isTextSelectionBoundsField(field) && isFieldSelected(field.name))
  );
}

function isSelectionOnlyHiddenField(field) {
  return !!field && isTextSelectionBoundsField(field) && !field.printed && !state.showHiddenOnCanvas && isFieldSelected(field.name);
}

function rememberMultiFieldDragStartPointer() {
  multiFieldDragStartPointer = getStageLocalPointerPosition();
}

function getUnionClientRect(nodes) {
  const boxes = nodes
    .filter((node) => node?.getLayer?.())
    .map((node) => node.getClientRect({ relativeTo: objLayer }))
    .filter((box) => Number.isFinite(box.x) && Number.isFinite(box.y) && box.width >= 0 && box.height >= 0);

  if (!boxes.length) return null;

  const minX = Math.min(...boxes.map((box) => box.x));
  const minY = Math.min(...boxes.map((box) => box.y));
  const maxX = Math.max(...boxes.map((box) => box.x + box.width));
  const maxY = Math.max(...boxes.map((box) => box.y + box.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function getMultiSelectionGeometryInternal(fields) {
  const members = fields.map((field) => {
    const node = field._konva;
    // Include selected fields that are currently hidden or awaiting a render.
    if (!node?.getLayer?.()) return field;
    const { x, y, width, height } = node.getClientRect({
      relativeTo: objLayer, skipStroke: true, skipShadow: true
    });
    if (![x, y, width, height].every(Number.isFinite)) return field;
    return {
      orientation: 0,
      geom: {
        x: pxToMm(x) * INTERNAL_PER_MM,
        y: pxToMm(y) * INTERNAL_PER_MM,
        w: pxToMm(width) * INTERNAL_PER_MM,
        h: pxToMm(height) * INTERNAL_PER_MM
      }
    };
  });
  const { x, y, w, h } = getFieldsVisualBoundsInternal(members);
  return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
}

function getMultiDragTargetBoxes(excludedNames) {
  return state.fields
    .map((field) => field._konva)
    .filter((node) => node && node.getLayer?.() && !excludedNames.has(node.name()))
    .map((node) => node.getClientRect({ relativeTo: objLayer }))
    .filter((box) => Number.isFinite(box.x) && Number.isFinite(box.y) && box.width > 0 && box.height > 0);
}

function resolveMultiDragDelta(rawDx, rawDy, dragState) {
  let dx = Number.isFinite(rawDx) ? rawDx : 0;
  let dy = Number.isFinite(rawDy) ? rawDy : 0;

  if (elToggleSnap.checked) {
    const snapped = snapPoint(dragState.bounds.x + dx, dragState.bounds.y + dy);
    dx = snapped.x - dragState.bounds.x;
    dy = snapped.y - dragState.bounds.y;
  }

  if (elToggleAlign?.checked) {
    const movingBox = {
      x: dragState.bounds.x + dx,
      y: dragState.bounds.y + dy,
      width: dragState.bounds.width,
      height: dragState.bounds.height
    };
    const targetBoxes = getMultiDragTargetBoxes(dragState.names);
    const snapX = findClosestAlignmentSnap(movingBox, targetBoxes, "x");
    const snapY = findClosestAlignmentSnap(movingBox, targetBoxes, "y");

    if (snapX) dx += snapX.delta;
    if (snapY) dy += snapY.delta;
    drawAlignmentGuides({
      x: snapX?.guide,
      y: snapY?.guide
    });
  } else {
    clearAlignmentGuides();
  }

  const { minDelta, maxDelta } = dragState;
  const x = Math.max(minDelta.x, Math.min(maxDelta.x, mmToInternal(pxToMm(dx))));
  const y = Math.max(minDelta.y, Math.min(maxDelta.y, mmToInternal(pxToMm(dy))));
  dx = mmToPx(internalToMm(x));
  dy = mmToPx(internalToMm(y));

  return { dx, dy };
}

function beginMultiFieldDrag(activeName = null) {
  if (isMobilePanMode || multiFieldDragState) return !!multiFieldDragState;

  const fields = getSelectedFields().filter((selectedField) => selectedField._konva?.getLayer?.());
  if (fields.length <= 1) return false;
  if (activeName && !fields.some((selectedField) => selectedField.name === activeName)) return false;

  const nodes = fields.map((selectedField) => selectedField._konva);
  const bounds = getUnionClientRect(nodes);
  if (!bounds) return false;

  const pointer = multiFieldDragStartPointer || getStageLocalPointerPosition();
  const positions = new Map();
  const internalPositions = new Map();

  fields.forEach((selectedField) => {
    positions.set(selectedField.name, {
      x: selectedField._konva.x(),
      y: selectedField._konva.y()
    });
    internalPositions.set(selectedField.name, {
      x: selectedField.geom.x,
      y: selectedField.geom.y
    });
  });

  multiFieldDragState = {
    names: new Set(fields.map((selectedField) => selectedField.name)),
    pointer,
    bounds,
    // The model and its measured ink stay at the start position until drop.
    // Clamp both ends once using the same movement rules as the final commit.
    minDelta: constrainFieldsMovementDeltaInternal(fields, Number.MIN_SAFE_INTEGER, Number.MIN_SAFE_INTEGER),
    maxDelta: constrainFieldsMovementDeltaInternal(fields, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER),
    positions,
    internalPositions,
    delta: { dx: 0, dy: 0 }
  };

  return true;
}

function applyMultiFieldDragMove() {
  const dragState = multiFieldDragState;
  if (!dragState) return false;

  const pointer = getStageLocalPointerPosition();
  const rawDx = pointer && dragState.pointer ? pointer.x - dragState.pointer.x : dragState.delta.dx;
  const rawDy = pointer && dragState.pointer ? pointer.y - dragState.pointer.y : dragState.delta.dy;
  const { dx, dy } = resolveMultiDragDelta(rawDx, rawDy, dragState);

  dragState.delta = { dx, dy };

  dragState.names.forEach((name) => {
    const field = state.fieldByName.get(name);
    const start = dragState.positions.get(name);
    if (!field?._konva || !start) return;
    field._konva.position({ x: start.x + dx, y: start.y + dy });
  });

  transformer?.forceUpdate?.();
  updateMultiSelectionGeometryPreview(getSelectedFields());
  objLayer.batchDraw();
  uiLayer.batchDraw();
  return true;
}

function finishMultiFieldDrag() {
  const dragState = multiFieldDragState;
  if (!dragState) return false;

  clearAlignmentGuides();

  const selectedFields = [...dragState.names]
    .map((name) => state.fieldByName.get(name))
    .filter(Boolean);
  const constrainedDelta = constrainFieldsMovementDeltaInternal(
    selectedFields,
    mmToInternal(pxToMm(dragState.delta.dx)),
    mmToInternal(pxToMm(dragState.delta.dy))
  );
  const dxInternal = constrainedDelta.x;
  const dyInternal = constrainedDelta.y;
  if (dxInternal === 0 && dyInternal === 0) {
    multiFieldDragState = null;
    multiFieldDragStartPointer = null;
    renderAfterFieldPositionChange(selectedFields);
    return false;
  }

  const before = [...dragState.names].map((name) => ({
    name,
    position: dragState.internalPositions.get(name)
  }));
  pushHistory();

  dragState.names.forEach((name) => {
    const field = state.fieldByName.get(name);
    const start = dragState.internalPositions.get(name);
    if (!field || !start) return;
    setFieldPositionInternal(field, start.x + dxInternal, start.y + dyInternal, { constrainPrintable: false });
  });

  multiFieldDragState = null;
  multiFieldDragStartPointer = null;

  renderAfterFieldPositionChange(selectedFields);
  appLogger.action("MULTIPLE_FIELDS_MOVED", "Пользователь переместил группу выбранных полей.", {
    fieldNames: [...dragState.names],
    before,
    deltaInternal: { x: dxInternal, y: dyInternal },
    deltaMillimeters: {
      x: Number(internalToMm(dxInternal).toFixed(2)),
      y: Number(internalToMm(dyInternal).toFixed(2))
    }
  });
  appLogger.state("APPLICATION_STATE_AFTER_GROUP_MOVE", "Состояние после группового перемещения полей.");
  return true;
}

function setFieldPositionInternal(field, xInternal, yInternal, options = {}) {
  if (!field?.geom) return false;
  const position = options.constrainPrintable === false
    ? {
        x: Math.round(Number(xInternal) || 0),
        y: Math.round(Number(yInternal) || 0)
      }
    : constrainFieldPositionInternal(field, xInternal, yInternal);
  field.geom.x = position.x;
  field.geom.y = position.y;
  return true;
}

function renderAfterFieldPositionChange(fields) {
  renderObjects(fields);
  renderUI();
  renderSelectionPanels({ positionOnly: true });
  renderTemplateSizePanel();
}

function moveSelectedFieldsByMm(dxMm, dyMm, options = {}) {
  const fields = getSelectedFields();
  if (!fields.length) return false;

  const requestedDx = mmToInternal(dxMm);
  const requestedDy = mmToInternal(dyMm);
  const constrainedDelta = constrainFieldsMovementDeltaInternal(fields, requestedDx, requestedDy);
  const dxInternal = constrainedDelta.x;
  const dyInternal = constrainedDelta.y;
  if (dxInternal === 0 && dyInternal === 0) return false;

  if (!options.skipHistory) pushHistory();

  fields.forEach((field) => {
    setFieldPositionInternal(field, field.geom.x + dxInternal, field.geom.y + dyInternal, { constrainPrintable: false });
  });

  renderAfterFieldPositionChange(fields);
  return true;
}

function disableTransformerNodeDragProxyForMultiSelection(nodes) {
  if (!transformer || nodes.length <= 1) return;

  const namespace = transformer._getEventNamespace?.();
  if (!namespace) return;

  nodes.forEach((node) => node.off(`dragstart.${namespace} dragmove.${namespace}`));
}

function syncTransformerBackProxyForSelection(nodes) {
  if (!transformer) return;

  const namespace = transformer._getEventNamespace?.();
  const back = transformer.findOne?.(".back");
  if (!namespace || !back) return;

  back.off(
    `mousedown${MULTI_FIELD_DRAG_EVENT_NS} touchstart${MULTI_FIELD_DRAG_EVENT_NS} ` +
    `dragstart${MULTI_FIELD_DRAG_EVENT_NS} dragmove${MULTI_FIELD_DRAG_EVENT_NS} dragend${MULTI_FIELD_DRAG_EVENT_NS}`
  );

  if (nodes.length <= 1) {
    if (transformerBackProxyDisabled) {
      transformer._proxyDrag?.(back);
      transformerBackProxyDisabled = false;
    }
    return;
  }

  if (!transformerBackProxyDisabled) {
    back.off(`dragstart.${namespace} dragmove.${namespace}`);
    transformerBackProxyDisabled = true;
  }

  back.on(`mousedown${MULTI_FIELD_DRAG_EVENT_NS} touchstart${MULTI_FIELD_DRAG_EVENT_NS}`, () => {
    rememberMultiFieldDragStartPointer();
  });
  back.on(`dragstart${MULTI_FIELD_DRAG_EVENT_NS}`, (e) => {
    e.cancelBubble = true;
    beginMultiFieldDrag();
  });
  back.on(`dragmove${MULTI_FIELD_DRAG_EVENT_NS}`, (e) => {
    e.cancelBubble = true;
    applyMultiFieldDragMove();
  });
  back.on(`dragend${MULTI_FIELD_DRAG_EVENT_NS}`, (e) => {
    e.cancelBubble = true;
    finishMultiFieldDrag();
  });
}

function constrainFieldGroupPositionToPrintableArea(field, group) {
  if (!field?.printed || !group) return false;
  const requestedX = mmToInternal(pxToMm(group.x()));
  const requestedY = mmToInternal(pxToMm(group.y()));
  const constrained = constrainFieldPositionInternal(field, requestedX, requestedY);
  if (constrained.x === requestedX && constrained.y === requestedY) return false;
  group.position({
    x: mmToPx(internalToMm(constrained.x)),
    y: mmToPx(internalToMm(constrained.y))
  });
  return true;
}

function installCanvasFieldDoubleClick(group, field) {
  const type = field?.fldType;
  const isDataMatrix = type === "Barcode" && !!field.barcode?.dataMatrix;
  const isCode128 = type === "Barcode" && !!field.barcode?.code128;
  const isQr = type === "Barcode" && !!field.barcode?.qr;
  const linkedCode128 = isCode128 && (Number(field.data?.dataType) === 5 || !!field.data?.srcField);
  const advancedEditor = isDataMatrix ? "datamatrix" : type === "OffsetDateText" ? "offsets"
    : linkedCode128 && canEditCode128Data(field) ? "code128" : null;
  if (!group || (!advancedEditor && !isCode128 && !isQr && type !== "FixedText" && type !== "ComplexText")) return false;

  group.on(isQr ? "dblclick dbltap" : "dblclick", (event) => {
    const button = event.evt?.button;
    if (isMobilePanMode || (button != null && button !== 0)) return;

    event.cancelBubble = true;
    event.evt?.preventDefault?.();
    const fixedDataMatrix = isDataMatrix && getFixedDataMatrixSegment(field);
    if (advancedEditor && !fixedDataMatrix) {
      setSelectedNames([field.name], field.name);
      openAdvancedEditorModal(advancedEditor, field.name);
    } else if (isCode128 || isQr || fixedDataMatrix) {
      activateInspectorTab("object");
      if ((isQr || fixedDataMatrix) && $("mobilePanelMenu")?.inert) $("mobilePanelMenuToggle")?.click();
      if (elInspectorPanel?.dataset.collapsed === "true") setInspectorCollapsed(false);
      selectField(field.name, { additive: false, toggle: false });
      focusInspectorBarcodeValue(isQr ? "[data-qr-control='value']"
        : fixedDataMatrix ? "[data-datamatrix-value]" : "[data-code128-value]");
    } else if (type === "ComplexText") {
      openTextBlockModal(field);
    } else {
      startCanvasTextFieldValueEditing(field);
    }
  });
  return true;
}

function focusInspectorBarcodeValue(selector) {
  const control = elPropsPanel.querySelector(selector);
  const section = control?.closest(".inspectorSection");
  if (section) setInspectorSectionExpanded(section, true);
  (control?._customSelectButton || control)?.focus({ preventScroll: true });
  control?.select?.();
}

function getFieldCanvasPosition(field) {
  const { x, y } = field.geom;
  if (isGraphicField(field)) {
    const resolution = getNativeTextRenderResolution();
    return { x: mmToPx(getNativeTextPositionDot(x, resolution.xRes * 10000) / resolution.xRes / 100),
      y: mmToPx(getNativeTextPositionDot(y, resolution.yRes * 10000) / resolution.yRes / 100) };
  }
  return { x: mmToPx(internalToMm(x)), y: mmToPx(internalToMm(y)) };
}

function makeFieldGroup(field, options = {}) {
  const { w, h } = field.geom;
  const wPx = mmToPx(internalToMm(w));
  const hPx = mmToPx(internalToMm(h));

  const isDM = field.fldType === "Barcode" && field.barcode?.dataMatrix;
  const isQR = field.fldType === "Barcode" && field.barcode?.qr;
  const isHidden = !field.printed;
  const selectionOnly = !!options.selectionOnly;
  const useHiddenTextBacking = isHidden && isTextSelectionBoundsField(field);
  const useTextInteractionBounds = isTextSelectionBoundsField(field);

  const group = new Konva.Group({ ...getFieldCanvasPosition(field), draggable: !isMobilePanMode, name: field.name });
  const content = new Konva.Group({ name: "PreviewContent" });

  const rect = new Konva.Rect({
    width: wPx,
    height: hPx,
    fill: isDM || isQR ? "transparent" : (isHidden ? "rgba(106,168,255,0.10)" : "rgba(0,0,0,0.001)"),
    stroke: isHidden ? "rgba(106,168,255,0.5)" : "transparent",
    // Keep the DataMatrix hit bounds while leaving the quiet zone blank.
    strokeWidth: isHidden || isDM ? 1 : 0,
    visible: !selectionOnly && !useHiddenTextBacking,
    listening: !selectionOnly && !useHiddenTextBacking && !useTextInteractionBounds
  });

  content.add(rect);
  const previewNode = makePreviewNode(field, wPx, hPx, options.now);
  if (selectionOnly) previewNode.visible?.(false);
  if (!selectionOnly && useHiddenTextBacking) {
    addHiddenTextBacking(content, previewNode, previewNode._ciffPreviewTextStyle);
  }
  content.add(previewNode);
  if (typeof paintTestDataFieldPreview === "function") {
    paintTestDataFieldPreview(field, content, previewNode, wPx, hPx, options.now);
  }
  let textSelectionBounds = null;
  if (isTextSelectionBoundsField(field)) {
    textSelectionBounds = addTextPreviewSelectionBounds(
      content,
      previewNode,
      previewNode._ciffPreviewTextStyle
    );
  }
  if (!selectionOnly && isInvalidPrintableField(field)) {
    addPrintableAreaError(content, textSelectionBounds, wPx, hPx);
  }
  applyFieldOrientation(content, wPx, hPx, field.orientation);

  group.add(content);
  installTextSelectionClientRect(group, field);

  const selectFieldFromCanvasEvent = (e, options = {}) => {
    e.cancelBubble = true;
    if (isMobilePanMode) return;
    const additive = !!e.evt?.shiftKey;
    selectField(field.name, { additive, toggle: additive, ...options });
    renderUI();
  };

  group.on("click tap", (event) => {
    if ((event.evt?.button ?? 0) === 0) selectFieldFromCanvasEvent(event);
  });
  installCanvasFieldDoubleClick(group, field);

  group.on("contextmenu", (event) => {
    if (selectionOnly || isMobilePanMode) return;
    event.cancelBubble = true;
    event.evt?.preventDefault?.();
    if (!isFieldSelected(field.name)) {
      selectField(field.name, { additive: false, toggle: false });
      renderUI();
    }
    openInspectorObjectMenuAt(event.evt?.clientX, event.evt?.clientY);
  });

  group.on("mousedown touchstart", () => {
    if (isMobilePanMode) return;
    if (!isFieldSelected(field.name) || getSelectedNames().length <= 1) return;
    rememberMultiFieldDragStartPointer();
  });

  group.on("dragstart", (e) => {
    if (!isMobilePanMode && !isFieldSelected(field.name)) {
      selectFieldFromCanvasEvent(e, { additive: false, toggle: false });
    }
    beginMultiFieldDrag(field.name);
  });

  const getDropPosition = () => {
    const { x, y } = pxGeomToInternal(group.x(), group.y(), rect.width(), rect.height());
    return constrainFieldPositionInternal(field, x, y);
  };

  group.on("dragmove", () => {
    if (multiFieldDragState?.names.has(field.name)) {
      applyMultiFieldDragMove();
      return;
    }

    if (elToggleSnap.checked) {
      const snapped = snapPoint(group.x(), group.y());
      group.position(snapped);
    }
    snapGroupToElementAlignment(group);
    constrainFieldGroupPositionToPrintableArea(field, group);
    updateInspectorGeometryPreview(field, getDropPosition());
  });

  group.on("dragend", () => {
    if (multiFieldDragState?.names.has(field.name)) {
      finishMultiFieldDrag();
      return;
    }

    clearAlignmentGuides();
    const previousPosition = { x: field.geom.x, y: field.geom.y };
    const nextPosition = getDropPosition();
    if (nextPosition.x === previousPosition.x && nextPosition.y === previousPosition.y) {
      renderAfterFieldPositionChange([field]);
      return;
    }

    pushHistory();
    setFieldPositionInternal(field, nextPosition.x, nextPosition.y, { constrainPrintable: false });
    renderAfterFieldPositionChange([field]);
    appLogger.action("FIELD_MOVED", "Пользователь переместил поле на шаблоне.", {
      fieldName: field.name,
      fieldType: field.fldType,
      beforeInternal: previousPosition,
      afterInternal: { x: field.geom.x, y: field.geom.y },
      afterMillimeters: {
        x: Number(internalToMm(field.geom.x).toFixed(2)),
        y: Number(internalToMm(field.geom.y).toFixed(2))
      }
    });
    appLogger.state("APPLICATION_STATE_AFTER_FIELD_MOVE", "Состояние после перемещения поля.");
  });

  return group;
}

const PREVIEW_TEXT_PROBE_FONT_SIZE = 100;
const PREVIEW_TEXT_MIN_FONT_SIZE = 1;
const PREVIEW_TEXT_FONT_MM_PER_PITCH = 0.33;
const PREVIEW_TEXT_CLARISOFT_OFFSET_X_MM = 0.42;
const PREVIEW_TEXT_CLARISOFT_OFFSET_Y_MM = 0.50;
const PREVIEW_TEXT_CLARISOFT_WIDTH_SCALE = 1.049;
const PREVIEW_TEXT_RIGHT_CLIP_GUARD_PX = 3;
const PREVIEW_TEXT_SELECTION_MIN_SIZE_PX = 4;
const PREVIEW_TEXT_CLIP_DEBUG = globalThis.CIFF_TEXT_PREVIEW_DEBUG === true || globalThis.CIFF_TEXT_CLIP_DEBUG === true;

function measurePreviewTextBounds(text, options) {
  const probe = new Konva.Text({
    x: 0,
    y: 0,
    text: String(text || "0"),
    fontSize: options.fontSize,
    fontFamily: options.fontFamily,
    fontStyle: options.fontStyle,
    lineHeight: options.lineHeight,
    letterSpacing: options.letterSpacing,
    padding: 0,
    wrap: "none",
    ellipsis: false,
    listening: false,
    perfectDrawEnabled: false
  });
  try {
    return probe.getClientRect({ skipShadow: true, skipStroke: true });
  } finally {
    probe.destroy();
  }
}

function clarisoftFontSizeToCanvasPx(pitch) {
  const normalizedPitch = Math.max(1, Number(pitch) || 10);
  return Math.max(PREVIEW_TEXT_MIN_FONT_SIZE, mmToPx(normalizedPitch * PREVIEW_TEXT_FONT_MM_PER_PITCH));
}

function logPreviewTextClipDebug(field, textValue, textStyle, wPx, hPx, node) {
  if (!PREVIEW_TEXT_CLIP_DEBUG || !field || field.fldType === "Barcode") return;

  console.debug("[text-clip-preview]", {
    field: field.name,
    textValue,
    sourceFieldWidth: field.geom?.w,
    convertedPreviewWidth: Number(wPx.toFixed(3)),
    convertedPreviewHeight: Number(hPx.toFixed(3)),
    finalKonvaTextWidth: Number(textStyle.width.toFixed(3)),
    measuredTextWidth: Number((textStyle.measuredTextBounds.width * textStyle.scaleX).toFixed(3)),
    finalFontSize: Number(textStyle.fontSize.toFixed(3)),
    fontFamily: textStyle.fontFamily,
    pixelsPerMm: Number(getPixelsPerMm().toFixed(3)),
    devicePixelRatio: window.devicePixelRatio || 1,
    estimatedCanvasDpi: Number((96 * (window.devicePixelRatio || 1)).toFixed(3)),
    zoomPct,
    stageScale: {
      x: stage?.scaleX?.() ?? 1,
      y: stage?.scaleY?.() ?? 1
    },
    nodeScale: {
      x: node?.scaleX?.() ?? 1,
      y: node?.scaleY?.() ?? 1
    },
    clipEnabled: false,
    wrap: "none",
    ellipsis: false,
    calculatedSafetyPadding: textStyle.rightClipGuardPx,
    clarisoftCalibration: {
      offsetXmm: PREVIEW_TEXT_CLARISOFT_OFFSET_X_MM,
      offsetYmm: PREVIEW_TEXT_CLARISOFT_OFFSET_Y_MM,
      widthScale: PREVIEW_TEXT_CLARISOFT_WIDTH_SCALE
    },
    fontSizeConversion: {
      sourcePitch: textStyle.sourcePitch,
      mmPerPitch: PREVIEW_TEXT_FONT_MM_PER_PITCH,
      sourceTextHeightMm: Number(internalToMm(field.geom?.h ?? 0).toFixed(3))
    }
  });
}

function getPreviewTextStyle(field, wPx, hPx, previewText = "") {
  const isDM = field.fldType === "Barcode" && field.barcode?.dataMatrix;
  if (isDM) {
    return {
      x: 6,
      y: 4,
      width: Math.max(0, wPx - 12),
      height: Math.max(0, hPx - 8),
      fontSize: Math.max(12, Math.min(22, hPx * 0.12)),
      lineHeight: 1,
      scaleX: 1
    };
  }

  const rawXMag = field.text?.xMag == null ? NaN : Number(field.text.xMag);
  const pitch = getEffectiveTextPitch(field, 10);
  const xMag = Number.isFinite(rawXMag) ? Math.max(1, rawXMag) : 100;
  const paddingX = Math.max(0.5, Math.min(1.25, hPx * 0.018));
  const availableWidth = Math.max(0, wPx - paddingX * 2);
  const availableHeight = Math.max(0, hPx);
  const scaleX = (xMag / 100) * PREVIEW_TEXT_CLARISOFT_WIDTH_SCALE;
  const scaleY = getTextVerticalMagnification(field);
  const letterSpacing = 0;
  const lineHeight = 1;
  const fontSize = clarisoftFontSizeToCanvasPx(pitch);
  const fontFamily = getTextCanvasFontFamily(field);
  const fontStyle = getTextCanvasFontStyle(field);
  const measuredTextBounds = measurePreviewTextBounds(previewText, {
    fontSize,
    fontFamily,
    fontStyle,
    lineHeight,
    letterSpacing
  });
  const baseWidth = availableWidth / Math.max(0.01, scaleX);
  // Konva.Text clips exactly at width; tiny sub-pixel differences at different
  // zoom levels can hide the last glyph. Keep this guard preview-only.
  const rightClipGuardPx = PREVIEW_TEXT_RIGHT_CLIP_GUARD_PX;
  const localClipGuardPx = rightClipGuardPx / Math.max(0.01, scaleX);
  const previewTextWidth = Math.ceil(Math.max(
    baseWidth + localClipGuardPx,
    measuredTextBounds.width + localClipGuardPx
  ));

  return {
    x: 0,
    y: 0,
    width: previewTextWidth,
    selfWidth: baseWidth,
    selfHeight: availableHeight,
    height: Math.max(availableHeight, fontSize * lineHeight + 2),
    fontSize,
    lineHeight,
    scaleX,
    scaleY,
    padding: 0,
    verticalAlign: "top",
    fontFamily,
    fontStyle,
    letterSpacing,
    paddingX,
    contentOffsetX: mmToPx(PREVIEW_TEXT_CLARISOFT_OFFSET_X_MM),
    contentOffsetY: mmToPx(PREVIEW_TEXT_CLARISOFT_OFFSET_Y_MM),
    measuredTextBounds,
    rightClipGuardPx,
    sourcePitch: pitch
  };
}

function alignTextPreviewNode(node, textStyle, wPx, hPx) {
  const rect = node.getClientRect({ skipShadow: true, skipStroke: true });
  const targetX = textStyle.paddingX + textStyle.contentOffsetX;
  const targetY = Math.max(0, (hPx - rect.height) / 2) + textStyle.contentOffsetY;
  node.x(node.x() + (targetX - rect.x));
  node.y(node.y() + (targetY - rect.y));
}

function isTextSelectionBoundsField(field) {
  return !!field && !isGraphicField(field) && !(field.fldType === "Barcode" && (field.barcode?.dataMatrix || field.barcode?.code128 || field.barcode?.qr));
}

function getTextPreviewSelectionRect(node, textStyle) {
  const measured = textStyle?.measuredTextBounds;
  const scaleX = Math.max(0.01, node?.scaleX?.() ?? textStyle?.scaleX ?? 1);
  const scaleY = Math.max(0.01, node?.scaleY?.() ?? 1);
  const textWidth = Math.max(1, Number(measured?.width ?? 0) * scaleX);
  const textHeight = Math.max(1, Number(measured?.height ?? textStyle?.fontSize ?? 0) * scaleY);
  const textX = (node?.x?.() ?? 0) + (Number(measured?.x ?? 0) * scaleX);
  const textY = (node?.y?.() ?? 0) + (Number(measured?.y ?? 0) * scaleY);

  return {
    x: textX,
    y: textY,
    width: Math.max(PREVIEW_TEXT_SELECTION_MIN_SIZE_PX, textWidth),
    height: Math.max(PREVIEW_TEXT_SELECTION_MIN_SIZE_PX, textHeight)
  };
}

function clearPreviewSelectionBounds(content) {
  const current = content?.findOne?.(".SelectionBounds");
  if (current) current.destroy();
}

function clearHiddenTextBacking(content) {
  const current = content?.findOne?.(".HiddenTextBacking");
  if (current) current.destroy();
}

function clearPrintableAreaError(content) {
  const current = content?.findOne?.(".PrintableAreaError");
  if (current) current.destroy();
}

function addPrintableAreaError(content, selectionBounds, fieldWidth, fieldHeight) {
  if (!content) return null;

  const bounds = selectionBounds
    ? {
        x: selectionBounds.x(),
        y: selectionBounds.y(),
        width: selectionBounds.width(),
        height: selectionBounds.height()
      }
    : { x: 0, y: 0, width: fieldWidth, height: fieldHeight };
  const error = new Konva.Rect({
    ...bounds,
    stroke: "#ff5449",
    strokeWidth: 2,
    dash: [6, 4],
    fill: "rgba(255, 84, 73, 0.06)",
    listening: false,
    strokeScaleEnabled: false,
    name: "PrintableAreaError"
  });
  content.add(error);
  return error;
}

function syncPrintableAreaErrorForField(field) {
  const content = field?._konva?.findOne?.(".PreviewContent");
  const rect = field?._konva?.findOne?.("Rect");
  if (!content || !rect) return false;

  clearPrintableAreaError(content);
  if (isSelectionOnlyHiddenField(field) || !isInvalidPrintableField(field)) return true;
  const selectionBounds = isTextSelectionBoundsField(field)
    ? content.findOne?.(".SelectionBounds")
    : null;
  addPrintableAreaError(content, selectionBounds, rect.width(), rect.height());
  return true;
}

function syncPrintableAreaErrorsOnCanvas() {
  state.fields.forEach((field) => syncPrintableAreaErrorForField(field));
}

function addHiddenTextBacking(content, node, textStyle) {
  if (!content || !node || !textStyle?.measuredTextBounds) return null;

  const rect = getTextPreviewSelectionRect(node, textStyle);
  const backing = new Konva.Rect({
    name: "HiddenTextBacking",
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    fill: "rgba(106,168,255,0.10)",
    stroke: "rgba(106,168,255,0.5)",
    strokeWidth: 1
  });
  content.add(backing);
  return backing;
}

function addTextPreviewSelectionBounds(content, node, textStyle) {
  if (!content || !node || !textStyle?.measuredTextBounds) return null;

  const rect = getTextPreviewSelectionRect(node, textStyle);
  const selectionBounds = new Konva.Rect({
    name: "SelectionBounds",
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    fill: "rgba(0,0,0,0.001)",
    listening: true,
    strokeWidth: 0
  });
  content.add(selectionBounds);
  return selectionBounds;
}

function installTextSelectionClientRect(group, field) {
  if (!isTextSelectionBoundsField(field) || group._ciffDefaultGetClientRect) return;

  group._ciffDefaultGetClientRect = group.getClientRect.bind(group);
  group.getClientRect = function(config = {}) {
    const selectionBounds = this.findOne?.(".SelectionBounds");
    if (!selectionBounds || !this._transformedRect) {
      return this._ciffDefaultGetClientRect(config);
    }

    const localRect = selectionBounds.getClientRect({
      relativeTo: this,
      skipShadow: true,
      skipStroke: true
    });

    if (!Number.isFinite(localRect.x) || !Number.isFinite(localRect.y) || localRect.width <= 0 || localRect.height <= 0) {
      return this._ciffDefaultGetClientRect(config);
    }

    if (config.skipTransform) return localRect;
    return this._transformedRect(localRect, config.relativeTo);
  };
}

const canvasPreviewRefreshKeys = new WeakMap();

function getCanvasPreviewRefreshKey(field, now = new Date()) {
  const geometry = [field.geom?.w, field.geom?.h, field.orientation, field.printed,
    typeof getPixelsPerMm === "function" ? getPixelsPerMm() : null];
  if (field.fldType !== "Barcode") geometry.push(field.geom?.x, field.geom?.y);
  if (isGraphicField(field)) return JSON.stringify([geometry, field.graphic, getGraphicSource(field)]);
  if (field.barcode?.code128 || field.barcode?.qr) return JSON.stringify([geometry, field.barcode, makePreviewText(field, now)]);
  if (field.fldType === "Barcode" && field.barcode?.dataMatrix) {
    const dm = field.barcode.dataMatrix;
    let tokens;
    try { tokens = getDataMatrixValueTokens(field, now); }
    catch (error) { tokens = { error: String(error?.message || error) }; }
    return JSON.stringify([geometry, dm.symbolSize, dm.moduleSize, field.barcode.quietMargin,
      tokens]);
  }
  const value = makePreviewText(field, now);
  return JSON.stringify([geometry, value, field.text, field.data?.defaultValue,
    field.data?.dateLocale, field.data?.offsetRef,
    typeof getNativeTextCacheKey === "function" ? getNativeTextCacheKey(field, value) : null]);
}

function makePreviewNode(field, wPx, hPx, now = new Date()) {
  canvasPreviewRefreshKeys.set(field, getCanvasPreviewRefreshKey(field, now));
  if (isGraphicField(field)) return makeGraphicPreviewNode(field, wPx, hPx);
  if (field.barcode?.code128) return makeCode128PreviewNode(field, wPx, hPx, now);
  if (field.barcode?.qr) return makeQrPreviewNode(field, wPx, hPx, now);
  const isDM = field.fldType === "Barcode" && field.barcode?.dataMatrix;
  if (isDM) return makeDataMatrixPreviewNode(field, wPx, hPx, now);

  trackNativeDynamicTextGeometry(field);
  return makeCanvasTextPreviewNode(field, wPx, hPx, makePreviewText(field, now));
}

function makeCanvasTextPreviewNode(field, wPx, hPx, previewText) {
  if (typeof makeNativeTextPreviewNode === 'function') {
    const nativeNode = makeNativeTextPreviewNode(field, previewText, wPx, hPx);
    if (nativeNode) return nativeNode;
  }
  if (field.fldType === 'ComplexText') return makeBrowserTextBlockPreviewNode(field, wPx, hPx, previewText);
  const textStyle = getPreviewTextStyle(field, wPx, hPx, previewText);
  const node = new Konva.Text({
    name: "PreviewValue",
    x: textStyle.x,
    y: textStyle.y,
    width: textStyle.width,
    height: textStyle.height,
    text: previewText,
    fontSize: textStyle.fontSize,
    fontFamily: textStyle.fontFamily,
    fontStyle: textStyle.fontStyle,
    lineHeight: textStyle.lineHeight,
    verticalAlign: textStyle.verticalAlign,
    padding: textStyle.padding,
    letterSpacing: textStyle.letterSpacing,
    scaleX: textStyle.scaleX,
    scaleY: textStyle.scaleY,
    fill: "#111",
    wrap: "none",
    ellipsis: false,
    listening: false,
    perfectDrawEnabled: false
  });
  alignTextPreviewNode(node, textStyle, wPx, hPx);
  node._ciffPreviewTextStyle = textStyle;
  node.getSelfRect = () => ({
    x: -(node.x() || 0) / Math.max(0.01, node.scaleX?.() ?? 1),
    y: -(node.y() || 0),
    width: wPx / Math.max(0.01, node.scaleX?.() ?? 1),
    height: hPx
  });
  logPreviewTextClipDebug(field, previewText, textStyle, wPx, hPx, node);
  return node;
}

// A portable fallback for environments without the Windows font service.
// Desktop uses the verified native block layout and its vector outlines.
function makeBrowserTextBlockPreviewNode(field, wPx, hPx, previewText) {
  const block = getTextBlockRenderSettings(field);
  const resolution = getNativeTextRenderResolution();
  const maxHeight = Math.max(1, Math.round(getEffectiveTextPitch(field, 10) * resolution.yRes * 10000 / 283 / (Number(field.text?.pitchResolution) || 1)));
  const minHeight = Math.min(maxHeight, Math.max(1, Math.round(block.minFontSize * resolution.yRes * 10000 / 283)));
  const pixelScale = mmToPx(1) / (resolution.yRes * 100);
  const node = new Konva.Text({
    name: 'PreviewValue', x: 0, y: 0, width: wPx, text: String(previewText).replace(/\r\n?/g, '\n'),
    fontSize: maxHeight * pixelScale, fontFamily: getTextCanvasFontFamily(field),
    fontStyle: getTextCanvasFontStyle(field), lineHeight: 1.15, padding: 0,
    align: ['left', 'center', 'right', 'justify'][block.justification] || 'left',
    wrap: 'word', fill: '#000', listening: false, perfectDrawEnabled: false,
  });
  for (let size = maxHeight; size > minHeight && node.height() > hPx; size--) node.fontSize((size - 1) * pixelScale);
  node.height(hPx);
  node._ciffPreviewTextStyle = { measuredTextBounds: { x: 0, y: 0, width: wPx, height: hPx } };
  node.getSelfRect = () => ({ x: 0, y: 0, width: wPx, height: hPx });
  return node;
}

function measureQrExtent(totalModules, moduleSize, resolution) {
  const dots = Math.max(1, Math.round(moduleSize * resolution));
  return Math.round(totalModules * dots / resolution);
}

// Resize truncates the native float conversion to CIFF hundredths. The module
// dropdown rounds the same dot width for display (e.g. 2 dots = 0.17 mm).
function getQrResizedModule(dots, resolution) {
  return Math.trunc(Math.fround(dots / Math.fround(resolution)));
}

function getQrModuleMenuValue(module, resolution) {
  const dots = Math.max(1, Math.round(module * resolution));
  return module === getQrResizedModule(dots, resolution) ? Math.round(dots / resolution) : module;
}

function getQrFieldSizeInternal(barcode, symbolSide, resolution = typeof getNativeTextRenderResolution === 'function' ? getNativeTextRenderResolution().xRes : 0.12) {
  const side = symbolSide ?? (17 + 4 * Number(barcode.qr.version));
  return measureQrExtent(side + (Number(barcode.quietMargin ?? 1) ? 8 : 0), Number(barcode.qr.moduleSize ?? 25), resolution);
}

function makeQrPreviewNode(field, wPx, hPx, now, value = makePreviewText(field, now)) {
  const artwork = buildQrArtwork(value, field.barcode);
  if (!artwork) return new Konva.Text({ name: 'PreviewValue', width: wPx, height: hPx,
    text: t('qr.invalid'), fill: '#9e211c', listening: false, ellipsis: true });
  const node = new Konva.Path({ name: 'PreviewValue', data: artwork.path,
    scaleX: wPx / artwork.total, scaleY: hPx / artwork.total,
    fill: '#000', listening: false, perfectDrawEnabled: false });
  // The three finder patterns touch all four sides of the symbol. Measuring
  // every path command again when Transformer follows a drag gives the same box.
  node.getSelfRect = () => ({ x: artwork.quiet, y: artwork.quiet, width: artwork.size, height: artwork.size });
  return node;
}

function makeDataMatrixPreviewNode(field, wPx, hPx, now = new Date(), tokens) {
  const preview = buildDataMatrixPreview(field, now, tokens);
  if (!preview.ok) return makeDataMatrixFallbackNode(field, wPx, hPx, preview.message);

  const matrix = preview.matrix;
  const rows = matrix.length;
  const cols = matrix[0]?.length || 0;
  const quietModules = getDataMatrixQuietZoneModules(field);
  const paddedRows = rows + quietModules * 2;
  const paddedCols = cols + quietModules * 2;
  const moduleSize = mmToPx(getDataMatrixGeometryModuleSizeMm(
    getDataMatrixEffectiveModuleSize(field, null, now)
  ));
  if (!Number.isFinite(moduleSize) || moduleSize <= 0) {
    return makeDataMatrixFallbackNode(field, wPx, hPx, "Preview too small");
  }

  const offsetX = (wPx - (moduleSize * paddedCols)) / 2 + (quietModules * moduleSize);
  const offsetY = (hPx - (moduleSize * paddedRows)) / 2 + (quietModules * moduleSize);
  const snapToPixels = moduleSize >= 1;

  const edges = (offset, count) => Array.from({ length: count + 1 }, (_, index) => {
    const value = offset + index * moduleSize;
    return snapToPixels ? Math.round(value) : value;
  });
  const xs = edges(offsetX, cols), ys = edges(offsetY, rows);
  const node = new Konva.Shape({
    name: "PreviewValue", listening: false, perfectDrawEnabled: false,
    sceneFunc(context) {
      const ctx = context._context;
      ctx.fillStyle = "#111";
      for (let row = 0; row < rows; row++) {
        const height = Math.max(moduleSize, ys[row + 1] - ys[row]);
        for (let col = 0; col < cols; col++) {
          if (matrix[row][col]) ctx.fillRect(xs[col], ys[row], Math.max(moduleSize, xs[col + 1] - xs[col]), height);
        }
      }
    }
  });
  // The ECC200 finder pattern reaches all four ink extents. Keep those bounds
  // for alignment and placement, including the last pixel-rounded module.
  node.getSelfRect = () => ({
    x: xs[0], y: ys[0],
    width: Math.max(xs[cols], xs[cols - 1] + moduleSize) - xs[0],
    height: Math.max(ys[rows], ys[rows - 1] + moduleSize) - ys[0]
  });
  return node;
}

function makeDataMatrixFallbackNode(field, wPx, hPx, message) {
  const textStyle = getPreviewTextStyle(field, wPx, hPx);
  const symbolSize = field.barcode?.dataMatrix?.symbolSize || "DM";
  const lines = [`DataMatrix ${symbolSize}`];
  if (message) lines.push(message);

  return new Konva.Text({
    name: "PreviewValue",
    x: textStyle.x,
    y: textStyle.y,
    width: textStyle.width,
    height: textStyle.height,
    text: lines.join("\n"),
    fontSize: textStyle.fontSize,
    lineHeight: textStyle.lineHeight,
    fill: "rgba(0,0,0,0.92)",
    ellipsis: true
  });
}

function parseDataMatrixModuleSizeValue(value, fallback = null) {
  const numericValue = Number.parseFloat(String(value ?? "").trim());
  if (!Number.isFinite(numericValue) || numericValue <= 0) return fallback;
  return numericValue > 5 ? numericValue / INTERNAL_PER_MM : numericValue;
}

function normalizeDataMatrixModuleSizeValue(value) {
  let size = parseDataMatrixModuleSizeValue(value, 0.5);
  size = clamp(DATA_MATRIX_MODULE_SIZES[0], DATA_MATRIX_MODULE_SIZES[DATA_MATRIX_MODULE_SIZES.length - 1], size);

  let nearest = DATA_MATRIX_MODULE_SIZES[0];
  let bestDistance = Math.abs(nearest - size);
  DATA_MATRIX_MODULE_SIZES.forEach((option) => {
    const distance = Math.abs(option - size);
    if (distance < bestDistance) {
      nearest = option;
      bestDistance = distance;
    }
  });

  return Number(nearest.toFixed(2));
}

function formatDataMatrixModuleSize(value) {
  return normalizeDataMatrixModuleSizeValue(value).toFixed(2);
}

function getDataMatrixModuleDotCount(value) {
  const moduleSizeMm = parseDataMatrixModuleSizeValue(value, null);
  if (!Number.isFinite(moduleSizeMm) || moduleSizeMm <= 0) return null;
  const optionIndex = DATA_MATRIX_MODULE_SIZES.findIndex(
    (option) => Math.abs(Number(option) - moduleSizeMm) < 0.000001
  );
  return optionIndex >= 0 ? optionIndex + 1 : null;
}

function getDataMatrixGeometryModuleSizeMm(value) {
  const moduleSizeMm = parseDataMatrixModuleSizeValue(value, null);
  if (!Number.isFinite(moduleSizeMm) || moduleSizeMm <= 0) return null;
  const dotCount = getDataMatrixModuleDotCount(moduleSizeMm);
  return dotCount == null ? moduleSizeMm : dotCount / 12;
}

function serializeDataMatrixModuleSize(value) {
  const moduleSizeMm = parseDataMatrixModuleSizeValue(value, 0.5);
  return String(Math.round(moduleSizeMm * INTERNAL_PER_MM));
}

function getDataMatrixQuietZoneModules(field = null) {
  const quietMargin = Number(field?.barcode?.quietMargin ?? 0);
  if (!Number.isFinite(quietMargin) || quietMargin <= 0) return 0;
  return Math.round(quietMargin);
}

function getDataMatrixEffectiveSymbolInfo(field, now = new Date()) {
  const dm = field.barcode?.dataMatrix;
  if (!dm) return null;
  const tokens = getDataMatrixValueTokens(field, now);
  const dataCodewords = encodeDataMatrixAscii(tokens);
  return resolveDataMatrixSymbolInfo(dm.symbolSize, dataCodewords.length)
    ?? parseDataMatrixSymbolDimensions(dm.symbolSize);
}

function getDataMatrixTotalModules(field, now = new Date()) {
  const symbolInfo = getDataMatrixEffectiveSymbolInfo(field, now);
  if (!symbolInfo) return null;

  const quietModules = getDataMatrixQuietZoneModules(field);
  return {
    cols: symbolInfo.symbolCols + (quietModules * 2),
    rows: symbolInfo.symbolRows + (quietModules * 2),
    symbolInfo
  };
}

function getDataMatrixFieldSizeMm(field, moduleSize = null, now = new Date()) {
  const totalModules = getDataMatrixTotalModules(field, now);
  if (!totalModules) return null;

  const moduleSizeMm = getDataMatrixEffectiveModuleSize(field, moduleSize, now);
  const geometryModuleSizeMm = getDataMatrixGeometryModuleSizeMm(moduleSizeMm);
  if (!Number.isFinite(geometryModuleSizeMm) || geometryModuleSizeMm <= 0) return null;
  return {
    w: totalModules.cols * geometryModuleSizeMm,
    h: totalModules.rows * geometryModuleSizeMm,
    moduleSize: moduleSizeMm,
    geometryModuleSize: geometryModuleSizeMm,
    moduleDots: getDataMatrixModuleDotCount(moduleSizeMm),
    symbolInfo: totalModules.symbolInfo
  };
}

function getDataMatrixModuleSizeFromGeom(field, now = new Date()) {
  const totalModules = getDataMatrixTotalModules(field, now);
  if (!totalModules) return null;

  const widthModule = totalModules.cols > 0 ? internalToMm(field?.geom?.w ?? 0) / totalModules.cols : null;
  const heightModule = totalModules.rows > 0 ? internalToMm(field?.geom?.h ?? 0) / totalModules.rows : null;
  const candidates = [widthModule, heightModule].filter((value) => Number.isFinite(value) && value > 0);
  if (!candidates.length) return null;

  return normalizeDataMatrixModuleSizeValue(candidates.reduce((sum, value) => sum + value, 0) / candidates.length);
}

function getDataMatrixEffectiveModuleSize(field, moduleSize = null, now = new Date()) {
  if (moduleSize != null && moduleSize !== "") {
    return parseDataMatrixModuleSizeValue(moduleSize, null);
  }

  const storedModuleSize = field?.barcode?.dataMatrix?.moduleSize;
  if (storedModuleSize != null && storedModuleSize !== "") {
    return parseDataMatrixModuleSizeValue(storedModuleSize, null);
  }

  return getDataMatrixModuleSizeFromGeom(field, now) ?? normalizeDataMatrixModuleSizeValue(0.5);
}

function parseDataMatrixSymbolDimensions(symbolSize) {
  const match = String(symbolSize ?? "")
    .trim()
    .toUpperCase()
    .match(/^(\d+)X(\d+)$/);
  if (!match) return null;

  const symbolRows = Number(match[1]);
  const symbolCols = Number(match[2]);
  if (
    !Number.isFinite(symbolRows) || symbolRows <= 0 ||
    !Number.isFinite(symbolCols) || symbolCols <= 0
  ) {
    return null;
  }

  return { name: `${symbolRows}X${symbolCols}`, symbolRows, symbolCols };
}

function calculateDataMatrixBcH(fieldOrSymbolSize, moduleSize = null, now = new Date()) {
  const isField = !!fieldOrSymbolSize && typeof fieldOrSymbolSize === "object";
  if (isField && (
    fieldOrSymbolSize.fldType !== "Barcode" ||
    !fieldOrSymbolSize.barcode?.dataMatrix
  )) {
    return null;
  }

  const symbolSize = isField
    ? fieldOrSymbolSize.barcode.dataMatrix.symbolSize
    : fieldOrSymbolSize;
  const explicitDimensions = parseDataMatrixSymbolDimensions(symbolSize);
  const symbolRows = explicitDimensions?.symbolRows
    ?? (isField ? getDataMatrixEffectiveSymbolInfo(fieldOrSymbolSize, now)?.symbolRows : null);
  const moduleSizeMm = isField
    ? getDataMatrixEffectiveModuleSize(fieldOrSymbolSize, moduleSize, now)
    : parseDataMatrixModuleSizeValue(moduleSize, null);
  if (!Number.isFinite(symbolRows) || symbolRows <= 0 || !Number.isFinite(moduleSizeMm) || moduleSizeMm <= 0) {
    return null;
  }

  return Math.round(symbolRows * moduleSizeMm * INTERNAL_PER_MM);
}

function updateDataMatrixBcHFromSettings(field, moduleSize = null, now = new Date()) {
  const bcH = calculateDataMatrixBcH(field, moduleSize, now);
  if (bcH != null) field.barcode.bcH = bcH;
  return bcH;
}

function syncDataMatrixGeomToModuleSize(field, now = new Date()) {
  const size = getDataMatrixFieldSizeMm(field, null, now);
  if (!size) return;

  field.barcode.dataMatrix.moduleSize = size.moduleSize;
  field.geom.w = mmToInternal(size.w);
  field.geom.h = mmToInternal(size.h);
}

function getNearestDataMatrixModuleSizeForGeom(field, wPx, hPx, now = new Date()) {
  const totalModules = getDataMatrixTotalModules(field, now);
  if (!totalModules) return getDataMatrixEffectiveModuleSize(field, null, now);

  const widthModule = pxToMm(wPx) / Math.max(1, totalModules.cols);
  const heightModule = pxToMm(hPx) / Math.max(1, totalModules.rows);
  return normalizeDataMatrixModuleSizeValue((widthModule + heightModule) / 2);
}

function getDataMatrixResizeMetrics(field, wPx, hPx, now = new Date()) {
  const moduleSize = getNearestDataMatrixModuleSizeForGeom(field, wPx, hPx, now);
  const size = getDataMatrixFieldSizeMm(field, moduleSize, now);
  if (!size) return null;

  return {
    moduleSize,
    widthPx: mmToPx(size.w),
    heightPx: mmToPx(size.h),
    bcH: calculateDataMatrixBcH(field, moduleSize, now)
  };
}

function normalizeDataMatrixSymbolSizeName(symbolSize) {
  return normalizeDataMatrixSymbolSizeValue(symbolSize, "Auto");
}

function resolveDataMatrixSymbolInfo(symbolSize, dataCodewordCount) {
  const normalized = normalizeDataMatrixSymbolSizeName(symbolSize);
  if (normalized === "Auto") {
    const selected = DATA_MATRIX_SYMBOLS.find((info) => dataCodewordCount <= info.dataCodewords) || DATA_MATRIX_SYMBOLS[DATA_MATRIX_SYMBOLS.length - 1];
    return DATA_MATRIX_SYMBOLS_BY_NAME.get(selected.name) || selected;
  }
  return DATA_MATRIX_SYMBOLS_BY_NAME.get(normalized) || null;
}

function buildDataMatrixPreview(field, now = new Date(), tokens) {
  const dm = field.barcode?.dataMatrix;
  if (!dm) return { ok: false, message: "No DataMatrix" };

  try {
    tokens ??= getDataMatrixValueTokens(field, now);
    const dataCodewords = encodeDataMatrixAscii(tokens);
    const symbolInfo = resolveDataMatrixSymbolInfo(dm.symbolSize, dataCodewords.length);

    if (!symbolInfo) {
      return { ok: false, message: `Unsupported ${dm.symbolSize || "Auto"}` };
    }
    if (dataCodewords.length > symbolInfo.dataCodewords) {
      return { ok: false, message: `Data too long for ${symbolInfo.name}` };
    }

    preferDataMatrixC40Suffix(tokens, dataCodewords, symbolInfo.dataCodewords);
    const codewords = finalizeDataMatrixCodewords(dataCodewords, symbolInfo.dataCodewords, symbolInfo.errorCodewords);
    const placement = placeDataMatrixCodewords(codewords, symbolInfo.dataRows, symbolInfo.dataCols);
    return {
      ok: true,
      matrix: buildDataMatrixRenderMatrix(placement, symbolInfo),
      symbolInfo
    };
  } catch (error) {
    return { ok: false, message: error?.message || "Preview error" };
  }
}

function getDataMatrixValueTokens(field, now = new Date(), calculatedData) {
  const values = typeof resolveCiffDataMatrixSegmentValues === "function"
    ? resolveCiffDataMatrixSegmentValues(field, now, { fieldByName: state.fieldByName, calculatedData })
    : getDataMatrixRuntimeSegmentValues(field, now, {
        fieldByName: state.fieldByName,
        resolveFieldValue: (sourceField) => getFieldDisplayValue(sourceField, now)
      });
  return Array.isArray(values)
    ? values.flatMap((value) => tokenizeDataMatrixValue(value))
    : [];
}

function tokenizeDataMatrixValue(value) {
  const text = String(value ?? "");
  const tokens = [];

  for (let i = 0; i < text.length; i++) {
    if (text[i] === "~") {
      if (text[i + 1] === "1") {
        tokens.push({ type: "fnc1" });
        i += 1;
        continue;
      }

      const decimalChunk = text.slice(i + 2, i + 5);
      if (text[i + 1] === "d" && /^\d{3}$/.test(decimalChunk)) {
        tokens.push({ type: "byte", value: Math.max(0, Math.min(255, Number(decimalChunk))) });
        i += 4;
        continue;
      }
    }

    const code = text.charCodeAt(i);
    tokens.push({ type: "byte", value: code <= 255 ? code : 63 });
  }

  return tokens;
}

function isDataMatrixDigitToken(token) {
  return token?.type === "byte" && token.value >= 48 && token.value <= 57;
}

function encodeDataMatrixAscii(tokens) {
  const codewords = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;

    if (token.type === "fnc1") {
      codewords.push(232);
      continue;
    }

    if (isDataMatrixDigitToken(token) && isDataMatrixDigitToken(tokens[i + 1])) {
      const pairValue = ((token.value - 48) * 10) + (tokens[i + 1].value - 48);
      codewords.push(130 + pairValue);
      i += 1;
      continue;
    }

    if (token.value > 127) {
      codewords.push(235);
      codewords.push(token.value - 127);
      continue;
    }

    codewords.push(token.value + 1);
  }

  return codewords;
}

// Native GS1 previews use C40 for these equal-length suffixes. The completed
// triples consume the same space as ASCII and leave the same padding positions.
function preferDataMatrixC40Suffix(tokens, ascii, capacity) {
  if (tokens[0]?.type !== "fnc1" || ascii.length >= capacity) return;
  let start = 1;
  while (isDataMatrixDigitToken(tokens[start]) && isDataMatrixDigitToken(tokens[start + 1])) start += 2;
  const pairs = (start - 1) / 2;
  const tail = tokens.slice(start);
  if (!pairs || tail.length < 6 || !tail.slice(0, 6).every(t =>
    t.type === "byte" && (isDataMatrixDigitToken(t) || (t.value >= 65 && t.value <= 90)))) return;
  const values = [];
  for (const t of tail) {
    if (t.type !== "byte") return;
    if (t.value >= 65 && t.value <= 90) values.push(t.value - 65 + 14);
    else if (isDataMatrixDigitToken(t)) values.push(t.value - 48 + 4);
    else if (t.value >= 97 && t.value <= 122) values.push(2, t.value - 96);
    else if (t.value === 29) values.push(0, 29);
    else return;
  }
  const prefix = 1 + pairs;
  if (values.length % 3 || prefix + 2 + values.length / 3 * 2 !== ascii.length) return;
  ascii.length = prefix;
  ascii.push(230);
  for (let i = 0; i < values.length; i += 3) {
    const word = 1600 * values[i] + 40 * values[i + 1] + values[i + 2] + 1;
    ascii.push(word >> 8, word & 255);
  }
  ascii.push(254);
}

function randomizeDataMatrix253State(codeword, position) {
  const pseudoRandom = ((149 * position) % 253) + 1;
  const randomized = codeword + pseudoRandom;
  return randomized <= 254 ? randomized : randomized - 254;
}

function finalizeDataMatrixCodewords(dataCodewords, dataCapacity, errorCount) {
  const padded = dataCodewords.slice();
  if (padded.length < dataCapacity) padded.push(129);
  while (padded.length < dataCapacity) {
    padded.push(randomizeDataMatrix253State(129, padded.length + 1));
  }
  return padded.concat(createDataMatrixErrorCodewords(padded, errorCount));
}

function ensureDataMatrixGaloisTables() {
  if (ensureDataMatrixGaloisTables.ready) return;

  const exp = new Array(512).fill(0);
  const log = new Array(256).fill(0);
  let value = 1;
  for (let i = 0; i < 255; i++) {
    exp[i] = value;
    log[value] = i;
    value <<= 1;
    if (value >= 256) value ^= 0x12D;
  }
  for (let i = 255; i < 512; i++) exp[i] = exp[i - 255];

  ensureDataMatrixGaloisTables.exp = exp;
  ensureDataMatrixGaloisTables.log = log;
  ensureDataMatrixGaloisTables.generators = new Map([[0, [1]]]);
  ensureDataMatrixGaloisTables.ready = true;
}

function dataMatrixGfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  ensureDataMatrixGaloisTables();
  const exp = ensureDataMatrixGaloisTables.exp;
  const log = ensureDataMatrixGaloisTables.log;
  return exp[log[a] + log[b]];
}

function getDataMatrixGeneratorPolynomial(degree) {
  ensureDataMatrixGaloisTables();
  const cache = ensureDataMatrixGaloisTables.generators;
  if (cache.has(degree)) return cache.get(degree);

  for (let d = 1; d <= degree; d++) {
    if (cache.has(d)) continue;
    const prev = cache.get(d - 1);
    const next = new Array(prev.length + 1).fill(0);
    const root = ensureDataMatrixGaloisTables.exp[d];
    for (let i = 0; i < prev.length; i++) {
      next[i] ^= prev[i];
      next[i + 1] ^= dataMatrixGfMul(prev[i], root);
    }
    cache.set(d, next);
  }

  return cache.get(degree);
}

function createDataMatrixErrorCodewords(dataCodewords, errorCount) {
  const generator = getDataMatrixGeneratorPolynomial(errorCount);
  const buffer = dataCodewords.concat(new Array(errorCount).fill(0));

  for (let i = 0; i < dataCodewords.length; i++) {
    const factor = buffer[i];
    if (factor === 0) continue;
    for (let j = 1; j < generator.length; j++) {
      buffer[i + j] ^= dataMatrixGfMul(generator[j], factor);
    }
  }

  return buffer.slice(dataCodewords.length);
}

function placeDataMatrixCodewords(codewords, numRows, numCols) {
  const bits = new Array(numRows * numCols).fill(-1);

  const indexFor = (row, col) => (row * numCols) + col;
  const hasBit = (col, row) => bits[indexFor(row, col)] >= 0;
  const setBit = (col, row, value) => { bits[indexFor(row, col)] = value ? 1 : 0; };

  const module = (row, col, pos, bit) => {
    if (row < 0) {
      row += numRows;
      col += 4 - ((numRows + 4) % 8);
    }
    if (col < 0) {
      col += numCols;
      row += 4 - ((numCols + 4) % 8);
    }
    const codeword = codewords[pos] ?? 0;
    setBit(col, row, (codeword & (1 << (8 - bit))) !== 0);
  };

  const utah = (row, col, pos) => {
    module(row - 2, col - 2, pos, 1);
    module(row - 2, col - 1, pos, 2);
    module(row - 1, col - 2, pos, 3);
    module(row - 1, col - 1, pos, 4);
    module(row - 1, col, pos, 5);
    module(row, col - 2, pos, 6);
    module(row, col - 1, pos, 7);
    module(row, col, pos, 8);
  };

  const corner1 = (pos) => {
    module(numRows - 1, 0, pos, 1);
    module(numRows - 1, 1, pos, 2);
    module(numRows - 1, 2, pos, 3);
    module(0, numCols - 2, pos, 4);
    module(0, numCols - 1, pos, 5);
    module(1, numCols - 1, pos, 6);
    module(2, numCols - 1, pos, 7);
    module(3, numCols - 1, pos, 8);
  };

  const corner2 = (pos) => {
    module(numRows - 3, 0, pos, 1);
    module(numRows - 2, 0, pos, 2);
    module(numRows - 1, 0, pos, 3);
    module(0, numCols - 4, pos, 4);
    module(0, numCols - 3, pos, 5);
    module(0, numCols - 2, pos, 6);
    module(0, numCols - 1, pos, 7);
    module(1, numCols - 1, pos, 8);
  };

  const corner3 = (pos) => {
    module(numRows - 3, 0, pos, 1);
    module(numRows - 2, 0, pos, 2);
    module(numRows - 1, 0, pos, 3);
    module(0, numCols - 2, pos, 4);
    module(0, numCols - 1, pos, 5);
    module(1, numCols - 1, pos, 6);
    module(2, numCols - 1, pos, 7);
    module(3, numCols - 1, pos, 8);
  };

  const corner4 = (pos) => {
    module(numRows - 1, 0, pos, 1);
    module(numRows - 1, numCols - 1, pos, 2);
    module(0, numCols - 3, pos, 3);
    module(0, numCols - 2, pos, 4);
    module(0, numCols - 1, pos, 5);
    module(1, numCols - 3, pos, 6);
    module(1, numCols - 2, pos, 7);
    module(1, numCols - 1, pos, 8);
  };

  let row = 4;
  let col = 0;
  let pos = 0;

  do {
    if (row === numRows && col === 0) corner1(pos++);
    if (row === numRows - 2 && col === 0 && (numCols % 4) !== 0) corner2(pos++);
    if (row === numRows - 2 && col === 0 && (numCols % 8) === 4) corner3(pos++);
    if (row === numRows + 4 && col === 2 && (numCols % 8) === 0) corner4(pos++);

    do {
      if (row < numRows && col >= 0 && !hasBit(col, row)) utah(row, col, pos++);
      row -= 2;
      col += 2;
    } while (row >= 0 && col < numCols);
    row += 1;
    col += 3;

    do {
      if (row >= 0 && col < numCols && !hasBit(col, row)) utah(row, col, pos++);
      row += 2;
      col -= 2;
    } while (row < numRows && col >= 0);
    row += 3;
    col += 1;
  } while (row < numRows || col < numCols);

  if (!hasBit(numCols - 1, numRows - 1)) {
    setBit(numCols - 1, numRows - 1, true);
    setBit(numCols - 2, numRows - 2, true);
  }

  return {
    bits,
    rows: numRows,
    cols: numCols,
    getBit(row, col) {
      return bits[indexFor(row, col)] === 1;
    }
  };
}

function buildDataMatrixRenderMatrix(placement, symbolInfo) {
  const matrix = [];

  for (let row = 0; row < symbolInfo.dataRows; row++) {
    if (row % symbolInfo.dataRegionRows === 0) {
      const topBorder = [];
      for (let col = 0; col < symbolInfo.symbolCols; col++) topBorder.push(col % 2 === 0 ? 1 : 0);
      matrix.push(topBorder);
    }

    const outputRow = [];
    for (let col = 0; col < symbolInfo.dataCols; col++) {
      if (col % symbolInfo.dataRegionCols === 0) outputRow.push(1);
      outputRow.push(placement.getBit(row, col) ? 1 : 0);
      if (col % symbolInfo.dataRegionCols === symbolInfo.dataRegionCols - 1) outputRow.push(row % 2 === 0 ? 1 : 0);
    }
    matrix.push(outputRow);

    if (row % symbolInfo.dataRegionRows === symbolInfo.dataRegionRows - 1) {
      matrix.push(new Array(symbolInfo.symbolCols).fill(1));
    }
  }

  return matrix;
}

function rebuildFieldPreviewNode(field, now = new Date(), zoomRatio = 1) {
  if (!field?._konva) return false;
  const zooming = zoomRatio !== 1;
  if (!zooming) {
    if (!shouldRenderFieldOnCanvas(field) || pendingObjectRender?.document === state.xmlDoc ||
        (typeof isCanvasTransformInProgress === "function" && isCanvasTransformInProgress())) return false;
    if (hasPendingNativeCanvasText([field], now)) {
      pendingObjectRender = { document: state.xmlDoc, now };
      return false;
    }
  }

  const group = field._konva;
  const content = group.findOne(".PreviewContent");
  const rect = group.findOne("Rect");
  if (!content || !rect) return false;
  const selectionOnly = zooming ? !field.printed && !state.showHiddenOnCanvas : isSelectionOnlyHiddenField(field);
  const useHiddenTextBacking = !field.printed && isTextSelectionBoundsField(field);

  const currentPreview = content.findOne(".PreviewValue");
  const paintedNativeText = zooming ? currentPreview?._ciffNativeTextEntry : null;
  if (zooming) {
    group.position({ x: group.x() * zoomRatio, y: group.y() * zoomRatio });
    rect.size({ width: rect.width() * zoomRatio, height: rect.height() * zoomRatio });
    applyFieldOrientation(content, rect.width(), rect.height(), field.orientation);
  }
  if (currentPreview) currentPreview.destroy();
  content.findOne(".TestDataPreview")?.destroy();
  clearPreviewSelectionBounds(content);
  clearHiddenTextBacking(content);
  clearPrintableAreaError(content);

  const previewNode = paintedNativeText
    ? createNativeTextPreviewNode(field, paintedNativeText, rect.width(), rect.height())
    : makePreviewNode(field, rect.width(), rect.height(), now);
  if (selectionOnly) previewNode.visible?.(false);
  if (!selectionOnly && useHiddenTextBacking) {
    addHiddenTextBacking(content, previewNode, previewNode._ciffPreviewTextStyle);
  }
  content.add(previewNode);
  if (typeof paintTestDataFieldPreview === "function") {
    paintTestDataFieldPreview(field, content, previewNode, rect.width(), rect.height(), now);
  }
  let textSelectionBounds = null;
  if (isTextSelectionBoundsField(field)) {
    textSelectionBounds = addTextPreviewSelectionBounds(
      content,
      previewNode,
      previewNode._ciffPreviewTextStyle
    );
  }
  if (!selectionOnly && isInvalidPrintableField(field)) {
    addPrintableAreaError(content, textSelectionBounds, rect.width(), rect.height());
  }
  return true;
}

function refreshSelectionBoundsForField(field) {
  if (!field || !isFieldSelected(field.name)) return;
  transformer?.forceUpdate?.();
  updateMultiSelectionGeometryPreview(getSelectedFields());
  uiLayer?.batchDraw();
}

function refreshFieldCanvasPreview(field, now = new Date()) {
  if (!rebuildFieldPreviewNode(field, now)) return;
  updatePrintableValidation(now);
  syncPrintableAreaErrorsOnCanvas();
  refreshSelectionBoundsForField(field);
  objLayer.batchDraw();
}

function shouldRetryNativeCanvasPreview(field, now) {
  if (isGraphicField(field) || field.fldType === "Barcode" || !globalThis.glyphFonts?.render ||
      typeof getNativeTextCacheKey !== "function" ||
      typeof nativeTextPreviewPending === "undefined" ||
      typeof nativeTextPreviewFailures === "undefined") return false;
  const preview = field._konva?.findOne?.(".PreviewValue");
  if (preview?._ciffPreviewTextStyle?.native) return false;
  const key = getNativeTextCacheKey(field, makePreviewText(field, now));
  return !nativeTextPreviewPending.has(key) && !(nativeTextPreviewFailures.get(key) > Date.now());
}

function refreshCanvasPreviews(now = new Date()) {
  if (isCanvasFieldDragInProgress()) return;
  let changed = false;
  const visibleFields = state.fields.filter((field) => field._konva && shouldRenderFieldOnCanvas(field));

  visibleFields.forEach((field) => {
    const needsRefresh = field.fldType === "TimeText" ||
      field.fldType === "DateText" ||
      field.fldType === "OffsetDateText" ||
      (field.fldType === "Barcode" && (field.barcode?.dataMatrix || field.barcode?.code128 || field.barcode?.qr));
    if (!needsRefresh) return;
    // A date, HH:mm clock or static DataMatrix need not destroy/recreate its
    // Konva children each second. Resolve source values first so referenced
    // clocks, user edits and dynamic barcode payloads still update on time.
    const refreshKey = getCanvasPreviewRefreshKey(field, now);
    if (canvasPreviewRefreshKeys.get(field) === refreshKey && !shouldRetryNativeCanvasPreview(field, now)) return;
    if (rebuildFieldPreviewNode(field, now)) {
      canvasPreviewRefreshKeys.set(field, refreshKey);
      changed = true;
      refreshSelectionBoundsForField(field);
    }
  });

  if (changed) {
    updatePrintableValidation(now);
    syncPrintableAreaErrorsOnCanvas();
    objLayer.batchDraw();
  }
}
function getTimeFormatTokens(value) {
  return normalizeTimeFormat(value).match(/HH|hh|h|mm|m|ss|s/g) || [];
}

function getTimeFormatPreset(value) {
  const tokens = getTimeFormatTokens(value);
  return tokens.length ? tokens.join(":") : "HH:mm";
}

function getTimeSeparator(value) {
  const normalized = normalizeTimeFormat(value);
  if (!normalized) return ":";

  const separatorChars = normalized.replace(/HH|hh|h|mm|m|ss|s/g, "");
  return separatorChars ? separatorChars[0] : "";
}

function buildTimeTemplateFormat(formatPreset, separator) {
  const tokens = getTimeFormatTokens(formatPreset);
  if (!tokens.length) return "";
  if (separator == null) separator = ":";
  if (separator === "") return tokens.join("");
  return tokens.join(`'${separator}'`);
}

function getDateFormatTokens(value) {
  return normalizeTimeFormat(value).match(/yyyy|yy|MMM|MM|dd/g) || [];
}

function getDateFormatPreset(value) {
  const tokens = getDateFormatTokens(value);
  return tokens.length ? tokens.join("/") : "dd/MM/yy";
}

function getDateSeparator(value) {
  const normalized = normalizeTimeFormat(value);
  if (!normalized) return ".";

  const separatorChars = normalized.replace(/yyyy|yy|MMM|MM|dd/g, "");
  const separator = separatorChars ? separatorChars[0] : "";
  return separator === "/" ? "." : separator;
}

function buildDateTemplateFormat(formatPreset, separator) {
  const tokens = getDateFormatTokens(formatPreset);
  if (!tokens.length) return "";
  if (separator == null) separator = ".";
  if (separator === "") return tokens.join("");
  return tokens.join(`'${separator}'`);
}

function applyDateOffsetDelta(baseDate, delta) {
  const date = new Date(baseDate);
  if (!delta) return date;

  const years = toInt(delta.y, 0);
  const months = toInt(delta.m, 0);
  const days = toInt(delta.d, 0);

  if (years) date.setFullYear(date.getFullYear() + years);
  if (months) date.setMonth(date.getMonth() + months);
  if (days) date.setDate(date.getDate() + days);

  return date;
}

function getComputedDateOffsetCurrent(offset, now = new Date()) {
  const date = applyDateOffsetDelta(now, offset?.default);
  return {
    d: date.getDate(),
    m: date.getMonth() + 1,
    y: date.getFullYear()
  };
}

function inferDateLocale(fldType, formatValue, calcData) {
  if (fldType !== "DateText" && fldType !== "OffsetDateText") return null;
  if (!/MMM/.test(normalizeTimeFormat(formatValue))) return "en";
  return /[\u0410-\u042f\u0430-\u044f\u0401\u0451]/u.test(calcData || "") ? "ru" : "en";
}

function getDateBaseValue(field, now = new Date()) {
  const date = new Date(now);
  if (field.fldType !== "OffsetDateText") return date;

  const offset = state.dateOffsets.find(o => o.name === field.data.offsetRef);
  return offset ? applyDateOffsetDelta(date, offset.default) : date;
}

function getTimeTextValue(field, now = new Date()) {
  const format = normalizeTimeFormat(field?.data?.defaultValue || buildTimeTemplateFormat("HH:mm", ":")) || "HH:mm";
  const hours24 = now.getHours();
  const hours12 = hours24 % 12 || 12;
  const minutes = now.getMinutes();
  const seconds = now.getSeconds();

  return format.replace(/HH|hh|h|mm|m|ss|s/g, (token) => {
    switch (token) {
      case "HH": return pad2(hours24);
      case "hh": return pad2(hours12);
      case "h": return String(hours12);
      case "mm": return pad2(minutes);
      case "m": return String(minutes);
      case "ss": return pad2(seconds);
      case "s": return String(seconds);
      default: return token;
    }
  });
}

function getDateTextValue(field, now = new Date()) {
  const format = normalizeTimeFormat(field?.data?.defaultValue || buildDateTemplateFormat("dd/MM/yy", ".")) || "dd.MM.yy";
  const date = getDateBaseValue(field, now);
  const locale = field?.data?.dateLocale === "ru" ? "ru" : "en";
  const months = DATE_MONTH_NAMES[locale] || DATE_MONTH_NAMES.en;
  const year = date.getFullYear();
  const month = date.getMonth();
  const day = date.getDate();

  return format.replace(/yyyy|yy|MMM|MM|dd/g, (token) => {
    switch (token) {
      case "dd": return pad2(day);
      case "MM": return pad2(month + 1);
      case "MMM": return months[month];
      case "yy": return String(year).slice(-2);
      case "yyyy": return String(year);
      default: return token;
    }
  });
}

function getDynamicFieldValue(field, now = new Date()) {
  if (field.fldType === "TimeText") return getTimeTextValue(field, now);
  if (field.fldType === "DateText" || field.fldType === "OffsetDateText") return getDateTextValue(field, now);
  return null;
}

function getFieldDisplayValue(field, now = new Date()) {
  const dynamicValue = getDynamicFieldValue(field, now);
  if (dynamicValue != null) return dynamicValue;
  return getStoredTextFieldValue(field);
}

function syncDynamicFieldCalcData(now = new Date()) {
  return;
}

function trackNativeDynamicTextGeometry(field) {
  if (!globalThis.glyphFonts?.render || !field?.text ||
      !["DateText", "OffsetDateText", "TimeText", "CounterText"].includes(field.fldType)) return false;
  const offset = field.fldType === "OffsetDateText"
    ? state.dateOffsets?.find((item) => item.name === field.data?.offsetRef)
    : null;
  // Track explicit editing configuration, not the live date/time value. A clock
  // tick must not rewrite the dimensions of an otherwise untouched imported CIFF.
  const signature = JSON.stringify({
    type: field.fldType,
    format: field.data?.defaultValue,
    locale: field.data?.dateLocale,
    offset: field.data?.offsetRef,
    delta: offset?.delta,
    counter: field.fldType === "CounterText" ? field.data?.counter : null,
  });
  const previous = field._nativeDynamicTextLayoutSignature;
  field._nativeDynamicTextLayoutSignature = signature;
  if (previous == null || previous === signature) return false;
  field._nativeTextGeometryDirty = true;
  if (state.subImage) state.subImage.usedSizeDirty = true;
  return true;
}

function refreshSelectedDynamicFieldPreview(now = new Date()) {
  const field = state.selectedName ? state.fieldByName.get(state.selectedName) : null;
  if (field) {
    trackNativeDynamicTextGeometry(field);
    const value = getDynamicFieldValue(field, now);
    if (value != null) {
      const valueInput = elPropsPanel.querySelector('[data-dynamic-preview-value="1"]');
      if (valueInput && document.activeElement !== valueInput) {
        valueInput.value = value;
      }
    }
  }

  refreshCanvasPreviews(now);
}

let dynamicFieldValueTicker = null;

function startDynamicFieldValueTicker() {
  if (dynamicFieldValueTicker !== null) return;
  const refresh = () => {
    if (document.visibilityState !== "hidden") refreshSelectedDynamicFieldPreview();
  };
  dynamicFieldValueTicker = window.setInterval(refresh, 1000);
  document.addEventListener?.("visibilitychange", refresh);
}

function makePreviewText(field, now = new Date(), options = {}) {
  const t = field.fldType;
  if (t === "Barcode" && field.barcode?.dataMatrix) {
    return `DataMatrix ${field.barcode.dataMatrix.symbolSize || "DM"}`;
  }
  // Canvas and native measurement must consume the same resolved text as
  // CalcData/ClSt: user input can remain shorter than its native FixedLen cell.
  // Keep getFieldDisplayValue/getStoredTextFieldValue raw for editable inputs.
  if (typeof resolveCiffCalculatedData === "function") {
    const value = resolveCiffCalculatedData(field, now, {
      fieldByName: state.fieldByName,
      resolveDynamicValue: getDynamicFieldValue,
      ...options
    });
    if (value != null) return value;
  }
  if (t === "TimeText") return getTimeTextValue(field, now);
  if (t === "DateText" || t === "OffsetDateText") return getDateTextValue(field, now);
  if (t === "CounterText") return field.calcData || field.data.defaultValue || "";
  return getStoredTextFieldValue(field);
}

function parseCounterNumber(value, fallback = null) {
  if (value == null || value === "") return fallback;
  const num = Number(String(value).trim());
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

function getCounterMaxValue(noOfChars) {
  const digits = Math.max(1, Math.round(parseCounterNumber(noOfChars, 1) ?? 1));
  return Number.parseInt("9".repeat(digits), 10);
}

function formatCounterValue(value, noOfChars) {
  const digits = Math.max(1, Math.round(parseCounterNumber(noOfChars, 1) ?? 1));
  const safeValue = Math.max(0, Math.trunc(parseCounterNumber(value, 0) ?? 0));
  return String(safeValue).padStart(digits, "0");
}

function normalizeCounterField(field, options = {}) {
  if (!field || field.fldType !== "CounterText") return;

  const preserveCurrent = options.preserveCurrent !== false;
  const counter = field.data.counter ?? (field.data.counter = {});
  const noOfChars = Math.max(1, Math.round(parseCounterNumber(counter.noOfChars, 4) ?? 4));
  const maxValue = getCounterMaxValue(noOfChars);
  const stepSize = Math.max(1, parseCounterNumber(counter.stepSize, 1) ?? 1);

  let startVal = parseCounterNumber(counter.startVal, null);
  if (startVal == null) {
    startVal = parseCounterNumber(field.calcData ?? field.data.defaultValue, 1) ?? 1;
  }
  startVal = clamp(0, maxValue, startVal);

  let endVal = parseCounterNumber(counter.endVal, maxValue);
  endVal = clamp(startVal, maxValue, endVal == null ? maxValue : endVal);
  endVal = startVal + Math.floor((endVal - startVal) / stepSize) * stepSize;
  endVal = clamp(startVal, maxValue, endVal);

  let currentValue = preserveCurrent
    ? parseCounterNumber(field.calcData ?? field.data.defaultValue, startVal)
    : startVal;
  currentValue = clamp(startVal, endVal, currentValue == null ? startVal : currentValue);
  currentValue = startVal + Math.floor((currentValue - startVal) / stepSize) * stepSize;
  currentValue = clamp(startVal, endVal, currentValue);

  counter.noOfChars = noOfChars;
  counter.significance = parseCounterNumber(counter.significance, 0) ?? 0;
  counter.startVal = String(startVal);
  counter.endVal = String(endVal);
  counter.stepSize = stepSize;
  counter.clrStCntType = counter.clrStCntType ?? "";

  field.data.dataType = 4;
  field.data.defaultValue = formatCounterValue(currentValue, noOfChars);
  field.calcData = field.data.defaultValue;
}

function applyCounterFieldChange(field, updater, options = {}) {
  if (!field || field.fldType !== "CounterText") return;
  trackNativeDynamicTextGeometry(field);
  pushHistory();
  updater(field.data.counter ?? (field.data.counter = {}));
  normalizeCounterField(field, { preserveCurrent: options.preserveCurrent ?? false });
  trackNativeDynamicTextGeometry(field);
  renderSelectionPanels();
  refreshFieldCanvasPreview(field);
}

function getSelectedNames() {
  const names = Array.isArray(state.selectedNames)
    ? state.selectedNames.filter((name) => state.fieldByName.has(name))
    : [];
  if (names.length) return names;
  if (state.selectedName && state.fieldByName.has(state.selectedName)) return [state.selectedName];
  return [];
}

function getSelectedFields() {
  return getSelectedNames().map((name) => state.fieldByName.get(name)).filter(Boolean);
}

function isFieldSelected(name) {
  return getSelectedNames().includes(name);
}

function setSelectedNames(names, primaryName = null) {
  const unique = [...new Set((names || []).filter((name) => state.fieldByName.has(name)))];
  state.selectedNames = unique;
  if (!unique.length) {
    state.selectedName = null;
    if (typeof schedulePersistActiveTemplateTab === "function") schedulePersistActiveTemplateTab();
    return;
  }
  state.selectedName = primaryName && unique.includes(primaryName)
    ? primaryName
    : unique[unique.length - 1];
  if (typeof schedulePersistActiveTemplateTab === "function") schedulePersistActiveTemplateTab();
}

function renderUI({ refreshTransformOnly = false } = {}) {
  if (typeof isCanvasTransformInProgress === "function" && isCanvasTransformInProgress()) return;
  const fields = getSelectedFields();
  if (refreshTransformOnly) {
    transformer.forceUpdate();
    updateMultiSelectionGeometryPreview(fields);
    uiLayer.draw();
    return;
  }
  transformer.nodes([]);
  const nodes = fields.map((field) => field._konva).filter(Boolean);
  if (nodes.length) {
    transformer.nodes(nodes);
    disableTransformerNodeDragProxyForMultiSelection(nodes);
  }
  syncTransformerBackProxyForSelection(nodes);
  updateMultiSelectionGeometryPreview(fields);
  uiLayer.draw();
  if (typeof syncPrecisionMoveControls === "function") syncPrecisionMoveControls();
  if (typeof syncPendingCanvasPlacementUI === "function") syncPendingCanvasPlacementUI();
}

function getFieldListPresentation(field) {
  if (field?.barcode?.qr) return { icon: "/resourses/Icons/qr_24dp.svg", label: t("tool.qr") };
  if (field?.barcode?.code128) return { icon: "/resourses/Icons/barcode_24dp.svg", label: t("tool.code128") };
  if (["StaticGraphic", "VariableGraphic", "EmbeddedGraphic"].includes(field?.fldType)) {
    return { icon: "/resourses/Icons/toolbox/image_24dp.svg", label: t("tool.image") };
  }
  if (field?.fldType === "Barcode" && field.barcode?.dataMatrix) {
    const symbolSize = String(field.barcode.dataMatrix.symbolSize || "").trim();
    const symbolMatch = symbolSize.match(/^(\d+)\s*[xX×]\s*(\d+)$/);
    const symbolLabel = symbolMatch ? `${symbolMatch[1]}×${symbolMatch[2]}` : symbolSize;
    return {
      icon: "/resourses/Icons/datamatrix_24dp.svg",
      label: symbolLabel ? `${t("tool.datamatrix")} · ${symbolLabel}` : t("tool.datamatrix")
    };
  }

  const presentationByType = {
    ComplexText: {
      icon: "/resourses/Icons/printer/description_24dp.svg",
      label: t("tool.textBlock")
    },
    FixedText: {
      icon: "/resourses/Icons/text_fields_24dp.svg",
      label: t(isUserEnteredTextField(field) ? "field.userEnteredText" : "field.fixedText")
    },
    DateText: {
      icon: "/resourses/Icons/calendar_month_24dp.svg",
      label: t("tool.date")
    },
    OffsetDateText: {
      icon: "/resourses/Icons/calendar_month_24dp.svg",
      label: t("field.offsetDate")
    },
    TimeText: {
      icon: "/resourses/Icons/clock_loader_24dp.svg",
      label: t("tool.time")
    },
    CounterText: {
      icon: "/resourses/Icons/decimal_increase_24dp.svg",
      label: t("tool.counter")
    }
  };

  return presentationByType[field?.fldType] || {
    icon: "/resourses/Icons/text_fields_24dp.svg",
    label: getFieldSubtypeLabel(field)
  };
}

function selectFieldFromList(field, visibleNames = [], event = null, options = {}) {
  if (event?.shiftKey) {
    const fallbackAnchor = visibleNames.includes(state.selectedName) ? state.selectedName : null;
    const anchorName = visibleNames.includes(fieldListSelectionAnchorName)
      ? fieldListSelectionAnchorName
      : fallbackAnchor;
    const anchorIndex = visibleNames.indexOf(anchorName);
    const targetIndex = visibleNames.indexOf(field.name);

    if (anchorIndex >= 0 && targetIndex >= 0) {
      const rangeStart = Math.min(anchorIndex, targetIndex);
      const rangeEnd = Math.max(anchorIndex, targetIndex);
      setSelectedNames(visibleNames.slice(rangeStart, rangeEnd + 1), field.name);
    } else {
      setSelectedNames([field.name], field.name);
      fieldListSelectionAnchorName = field.name;
    }
  } else {
    fieldListSelectionAnchorName = field.name;
    setSelectedNames([field.name], field.name);
  }

  activateInspectorTab("object");
  if (options.center !== false) centerOnField(field);
  renderAll();
}

function findFieldListMenuButton(fieldName) {
  return Array.from(elFieldsList.querySelectorAll("[data-field-menu]")).find((button) => (
    button.dataset.fieldMenu === fieldName
  )) || null;
}

function selectFieldForListMenu(field) {
  if (isFieldSelected(field.name)) return false;
  fieldListSelectionAnchorName = field.name;
  setSelectedNames([field.name], field.name);
  activateInspectorTab("object");
  renderAll();
  return true;
}

function renderFieldLists() {
  const q = (elSearch.value || "").trim().toLowerCase();
  const counts = {
    printed: state.fields.filter((field) => field.printed).length,
    hidden: state.fields.filter((field) => !field.printed).length
  };
  const matchesFilter = (field) => (
    (activeFieldFilter === "printed" && field.printed) ||
    (activeFieldFilter === "hidden" && !field.printed)
  );
  const filtered = state.fields.filter((field) => (
    matchesFilter(field) && (!q || field.name.toLowerCase().includes(q))
  ));

  document.querySelectorAll("[data-field-filter-count]").forEach((count) => {
    count.textContent = String(counts[count.dataset.fieldFilterCount] ?? 0);
  });
  elFieldFilterButtons.forEach((button) => {
    const isActive = button.dataset.fieldFilter === activeFieldFilter;
    button.classList.toggle("fieldFilter__button--active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
    button.setAttribute("aria-selected", String(isActive));
    button.tabIndex = isActive ? 0 : -1;
  });

  elFieldsList.innerHTML = "";
  if (q && !filtered.length) {
    const empty = document.createElement("div");
    empty.className = "note leftPanelSearch__empty";
    empty.setAttribute("role", "status");
    empty.textContent = t("panel.search.noResults");
    elFieldsList.appendChild(empty);
  }
  const visibleNames = filtered.map((field) => field.name);
  for (const field of filtered) elFieldsList.appendChild(makeListItem(field, visibleNames));
}

function makeListItem(field, visibleNames = []) {
  const selected = isFieldSelected(field.name);
  const presentation = getFieldListPresentation(field);
  const item = document.createElement("div");
  item.className = "listItem" + (isFieldSelected(field.name) ? " listItem--active" : "");
  item.setAttribute("role", "listitem");
  item.dataset.fieldName = field.name;

  const selectButton = document.createElement("button");
  selectButton.className = "listItem__select";
  selectButton.type = "button";
  selectButton.setAttribute("aria-label", `${field.name}, ${presentation.label}`);
  selectButton.setAttribute("aria-pressed", String(selected));

  const icon = document.createElement("img");
  icon.className = "buttonIcon listItem__icon";
  icon.src = presentation.icon;
  icon.alt = "";
  icon.setAttribute("aria-hidden", "true");

  const main = document.createElement("div");
  main.className = "listItem__main";

  const headline = document.createElement("div");
  headline.className = "listItem__headline";
  headline.textContent = field.name;

  const supporting = document.createElement("div");
  supporting.className = "listItem__supporting";
  supporting.textContent = presentation.label;

  const menuButton = document.createElement("button");
  menuButton.className = "btn btn--ghost listItem__menu";
  menuButton.type = "button";
  menuButton.dataset.fieldMenu = field.name;
  menuButton.setAttribute("aria-label", t("panel.objectActions", { name: field.name }));
  menuButton.setAttribute("aria-haspopup", "menu");
  menuButton.setAttribute("aria-expanded", "false");

  const menuIcon = document.createElement("img");
  menuIcon.className = "btnIcon";
  menuIcon.src = "/resourses/Icons/more_vert_24dp.svg";
  menuIcon.alt = "";
  menuIcon.setAttribute("aria-hidden", "true");
  menuButton.appendChild(menuIcon);

  main.appendChild(headline);
  main.appendChild(supporting);
  selectButton.appendChild(icon);
  selectButton.appendChild(main);
  item.appendChild(selectButton);
  item.appendChild(menuButton);

  selectButton.addEventListener("click", (event) => {
    selectFieldFromList(field, visibleNames, event);
  });
  menuButton.addEventListener("click", (event) => {
    event.stopPropagation();
    selectFieldForListMenu(field);
    const trigger = findFieldListMenuButton(field.name) || menuButton;
    openInspectorObjectMenuAt(null, null, trigger, trigger);
  });
  item.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    selectFieldForListMenu(field);
    const trigger = findFieldListMenuButton(field.name) || menuButton;
    openInspectorObjectMenuAt(event.clientX, event.clientY, trigger);
  });
  return item;
}

function centerOnField(field) {
  if (!field?._konva) return;
  const g = field._konva;
  const r = g.getClientRect({ relativeTo: objLayer });
  const host = elCanvasHost.getBoundingClientRect();
  const cx = (host.width / 2) - (r.x + r.width / 2) - stage.x();
  const cy = (host.height / 2) - (r.y + r.height / 2) - stage.y();
  stage.position(constrainStagePosition({ x: stage.x() + cx, y: stage.y() + cy }));
  stage.batchDraw();
  renderRulers();
}

let statusCursorPosition = null;
let statusNumberFormatter = null;
let statusNumberLanguage = null;

function getStatusElement(id) {
  return typeof document !== "undefined" ? document.getElementById?.(id) ?? null : null;
}

function setStatusText(id, text) {
  const element = getStatusElement(id);
  if (element && element.textContent !== text) element.textContent = text;
}

function formatStatusNumber(value) {
  if (!Number.isFinite(value)) return "—";
  const language = getCurrentUiLanguage();
  if (!statusNumberFormatter || statusNumberLanguage !== language) {
    statusNumberLanguage = language;
    statusNumberFormatter = new Intl.NumberFormat(language, {
      minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false
    });
  }
  return statusNumberFormatter.format(Math.abs(value) < 0.005 ? 0 : value);
}

function updateStatusCursor(position = null) {
  statusCursorPosition = position ? { x: position.x, y: position.y } : null;
  // Pointer movement updates only these two numbers, keeping all nodes stable.
  setStatusText("statusCursorX", formatStatusNumber(position?.x));
  setStatusText("statusCursorY", formatStatusNumber(position?.y));
}

function updateStatusWarning(fields = null) {
  const warning = getStatusElement("statusWarning");
  if (!warning) return;
  const invalid = new Set([
    ...(state.validation?.invalidPrintableFieldNames || []),
    ...(state.validation?.invalidHardwareFieldNames || [])
  ]);
  warning.hidden = !(fields || getSelectedFields()).some((field) => field.printed && invalid.has(field.name));
}

function renderStatusSelection(fields = null) {
  const summary = getStatusElement("statusSummary");
  if (!summary) return;
  const placing = typeof pendingCanvasPlacement !== "undefined" && !!pendingCanvasPlacement;
  const selected = state.xmlDoc && !placing ? fields || getSelectedFields() : [];
  const field = selected.length === 1 ? selected[0] : null;
  const presentation = field ? getFieldListPresentation(field) : null;
  const message = placing ? t("placement.hint") : field ? field.name : selected.length
    ? t("status.selectionCount", { count: selected.length })
    : t(state.xmlDoc ? "status.nothingSelected" : "status.noTemplate");
  setStatusText("statusSummary", message);
  summary.title = message;
  const icon = getStatusElement("statusObjectIcon");
  icon.hidden = !field;
  if (presentation) icon.setAttribute("src", presentation.icon);
  const type = getStatusElement("statusType");
  type.hidden = !field;
  setStatusText("statusType", presentation?.label || "");
  type.title = presentation?.label || "";
  getStatusElement("statusPosition").hidden = !field;
  setStatusText("statusX", formatStatusNumber(field ? internalToMm(field.geom.x) : NaN));
  setStatusText("statusY", formatStatusNumber(field ? internalToMm(field.geom.y) : NaN));
  // Mixed/hidden selections have no common printable rectangle. Reuse the
  // existing rendered union only when it represents the entire selection.
  const bounds = field?.geom || (selected.length > 1 && selected.every((item) => item.printed)
    ? getFieldsRenderedUnionInternal(selected) : null);
  getStatusElement("statusSize").hidden = !bounds;
  setStatusText("statusWidth", formatStatusNumber(bounds ? internalToMm(bounds.w) : NaN));
  setStatusText("statusHeight", formatStatusNumber(bounds ? internalToMm(bounds.h) : NaN));
  updateStatusWarning(selected);
  updateStatusCursor(statusCursorPosition);
}

let displayedInspector = null;

function updateInspectorGeometryInputs(inspector, geometry) {
  const values = [
    [inspector.xInput, geometry.x],
    [inspector.yInput, geometry.y],
    [inspector.widthInput, geometry.w],
    [inspector.heightInput, geometry.h]
  ];
  for (const [input, value] of values) {
    if (!input || value == null) continue;
    const displayValue = String(internalToMm(value));
    if (input.value !== displayValue) input.value = displayValue;
  }
}

function updateInspectorGeometryPreview(field, geometry) {
  const inspector = displayedInspector;
  if (inspector?.fields.length !== 1 || inspector.fields[0] !== field) return;
  updateInspectorGeometryInputs(inspector, geometry);
}

function updateMultiSelectionGeometryPreview(fields) {
  const inspector = displayedInspector;
  if (fields.length < 2 || inspector?.fields.length !== fields.length ||
      !fields.every((field, index) => field === inspector.fields[index])) return;
  updateInspectorGeometryInputs(inspector, getMultiSelectionGeometryInternal(fields));
}

function renderSelectionPanels({ positionOnly = false } = {}) {
  const selectedFields = getSelectedFields();
  const f = selectedFields.length === 1 ? selectedFields[0] : null;
  renderStatusSelection(selectedFields);
  // Moving a field leaves the font list, barcode options and action buttons intact.
  // A tab switch, a different selection or asynchronous text sizing needs a full refresh.
  if (positionOnly && displayedInspector?.fields.length === selectedFields.length &&
      selectedFields.every((field, index) => field === displayedInspector.fields[index]) &&
      (!f || (f.geom.w === displayedInspector.width && f.geom.h === displayedInspector.height))) {
    if (f) updateInspectorGeometryPreview(f, { x: f.geom.x, y: f.geom.y });
    else updateMultiSelectionGeometryPreview(selectedFields);
    return;
  }
  syncInspectorShell(selectedFields);
  const code128Editor = f && code128SourceEditor?.fieldName === f.name &&
    code128SourceEditor.tabId === getActiveTemplateTab()?.id && f.barcode?.code128 && canEditCode128Data(f);
  if (code128SourceEditor && !code128Editor) closeAdvancedEditorModal("code128");
  displayedInspector = null;

  if (!selectedFields.length) {
    elPropsEmpty.classList.remove("hidden");
    elPropsPanel.classList.add("hidden");
    elPropsPanel.innerHTML = "";
    elBtnDelete.disabled = true;

    elDmEmpty.classList.remove("hidden");
    elDmPanel.classList.add("hidden");
    elDmPanel.innerHTML = "";
    return;
  }

  elBtnDelete.disabled = false;
  displayedInspector = { fields: selectedFields, width: f?.geom.w, height: f?.geom.h };

  if (selectedFields.length > 1) {
    elPropsEmpty.classList.add("hidden");
    elPropsPanel.classList.remove("hidden");
    elPropsPanel.innerHTML = "";
    elPropsPanel.appendChild(buildMultiSelectionInspectorProps(selectedFields, displayedInspector));

    elDmEmpty.classList.remove("hidden");
    elDmPanel.classList.add("hidden");
    elDmPanel.innerHTML = "";

    return;
  }

  elPropsEmpty.classList.add("hidden");
  elPropsPanel.classList.remove("hidden");
  elPropsPanel.innerHTML = "";

  elPropsPanel.appendChild(buildObjectInspectorProps(f, displayedInspector));

  if (f.barcode?.dataMatrix || code128Editor) {
    const segmentScrollTop = elDmPanel.querySelector(".dmSegments__list")?.scrollTop ?? 0;
    $("dataMatrixEditorModalTitle").textContent = code128Editor ? "Code 128" : t("datamatrix.title");
    elDmEmpty.classList.add("hidden");
    elDmPanel.classList.remove("hidden");
    elDmPanel.innerHTML = "";
    elDmPanel.appendChild(code128Editor ? buildCode128CompositionPanel(f, code128SourceEditor) : buildDataMatrixPanel(f));
    elDmPanel.querySelector(".dmSegments__list").scrollTop = segmentScrollTop;
  } else {
    elDmEmpty.classList.remove("hidden");
    elDmPanel.classList.add("hidden");
    elDmPanel.innerHTML = "";
  }

}

function boundsOverlapWithGapInternal(a, b, gap = 0) {
  return a.x < b.x + b.w + gap &&
    a.x + a.w + gap > b.x &&
    a.y < b.y + b.h + gap &&
    a.y + a.h + gap > b.y;
}

function getHiddenFieldPlacementMetricsInternal(field, now = new Date()) {
  const candidate = {
    ...field,
    geom: { ...(field?.geom || {}), x: 0, y: 0 },
    _konva: null
  };
  const bounds = getFieldRenderedBoundsInternal(candidate, now, { forceFresh: true });
  return {
    offsetX: Number(bounds.x) || 0,
    offsetY: Number(bounds.y) || 0,
    w: Math.max(1, Math.ceil(Number(bounds.w) || 0)),
    h: Math.max(1, Math.ceil(Number(bounds.h) || 0))
  };
}

function getHiddenPlacementRegionsInternal(options = {}) {
  const imageWidth = Math.max(0, Number(options.imageWidth ?? state.subImage?.width) || 0);
  const imageHeight = Math.max(0, Number(options.imageHeight ?? state.subImage?.height) || 0);
  const hardware = getHardwareAreaBoundsInternal(options);
  const outerGap = Math.max(0, Number(options.outerGap ?? mmToInternal(1.5)) || 0);
  const regions = [];
  const rightX = Math.min(hardware.w, imageWidth + outerGap);
  const belowY = Math.min(hardware.h, imageHeight + outerGap);

  if (rightX < hardware.w) {
    regions.push({ id: "right", x: rightX, y: 0, w: hardware.w - rightX, h: hardware.h });
  }
  if (belowY < hardware.h) {
    regions.push({ id: "below", x: 0, y: belowY, w: hardware.w, h: hardware.h - belowY });
  }
  regions.push({ id: "hardware", ...hardware });
  return regions.filter((region, index, all) => region.w > 0 && region.h > 0 &&
    all.findIndex((candidate) => candidate.x === region.x && candidate.y === region.y && candidate.w === region.w && candidate.h === region.h) === index);
}

function findHiddenFieldPlacementInternal(field, occupiedFields = [], options = {}) {
  if (!field?.geom) return null;
  const now = options.now || new Date();
  const gap = Math.max(0, Number(options.gap ?? mmToInternal(1)) || 0);
  const metrics = getHiddenFieldPlacementMetricsInternal(field, now);
  const occupiedBounds = (occupiedFields || [])
    .filter((item) => item && item !== field && item.geom)
    .map((item) => getFieldRenderedBoundsInternal(item, now, { forceFresh: true }))
    .filter((bounds) => bounds && [bounds.x, bounds.y, bounds.w, bounds.h].every(Number.isFinite));

  for (const region of getHiddenPlacementRegionsInternal(options)) {
    if (metrics.w > region.w || metrics.h > region.h) continue;
    // Text selection bounds have a small positive inset relative to field.geom.
    // Seed the search so geom starts at the region origin instead of becoming
    // negative after the rendered-bounds offset is subtracted below.
    const xCandidates = new Set([region.x + Math.max(0, metrics.offsetX)]);
    const yCandidates = new Set([region.y + Math.max(0, metrics.offsetY)]);
    occupiedBounds.forEach((bounds) => {
      xCandidates.add(Math.round(bounds.x + bounds.w + gap));
      xCandidates.add(Math.round(bounds.x - metrics.w - gap));
      yCandidates.add(Math.round(bounds.y + bounds.h + gap));
      yCandidates.add(Math.round(bounds.y - metrics.h - gap));
    });
    const xs = [...xCandidates].filter((value) => value >= region.x && value + metrics.w <= region.x + region.w).sort((a, b) => a - b);
    const ys = [...yCandidates].filter((value) => value >= region.y && value + metrics.h <= region.y + region.h).sort((a, b) => a - b);

    for (const y of ys) {
      for (const x of xs) {
        const geomX = Math.round(x - metrics.offsetX);
        const geomY = Math.round(y - metrics.offsetY);
        if (geomX < 0 || geomY < 0) continue;
        const candidate = {
          ...field,
          geom: { ...field.geom, x: geomX, y: geomY },
          _konva: null
        };
        const bounds = getFieldRenderedBoundsInternal(candidate, now, { forceFresh: true });
        if (!isBoundsInsideArea(bounds, region)) continue;
        if (occupiedBounds.some((other) => boundsOverlapWithGapInternal(bounds, other, gap))) continue;
        return { ...field.geom, x: geomX, y: geomY };
      }
    }
  }
  return null;
}

function repackHiddenFieldsWithinHardwareBounds(fields, options = {}) {
  const allFields = (fields || []).filter((field) => field?.geom);
  const hardware = getHardwareAreaBoundsInternal(options);
  const requestedNames = options.fieldNames ? new Set(options.fieldNames) : null;
  const hiddenFields = allFields.filter((field) => {
    if (field.printed) return false;
    if (requestedNames && !requestedNames.has(field.name)) return false;
    if (options.forceAll) return true;
    return !isBoundsInsideArea(
      getFieldRenderedBoundsInternal(field, options.now || new Date(), { forceFresh: true }),
      hardware
    );
  });
  const targets = new Set(hiddenFields);
  const occupied = allFields.filter((field) => !targets.has(field));
  const failedFieldNames = [];
  let placedCount = 0;

  hiddenFields.forEach((field) => {
    const placement = findHiddenFieldPlacementInternal(field, occupied, options);
    if (!placement) {
      failedFieldNames.push(field.name);
      return;
    }
    field.geom = placement;
    field._konva = null;
    occupied.push(field);
    placedCount += 1;
  });

  return { placedCount, failedFieldNames };
}

function findHiddenFieldEditingPlacementInternal(field, occupiedFields = [], options = {}) {
  if (!field?.geom) return null;
  const now = options.now || new Date();
  const canvasWidth = Math.max(0, Number(
    options.canvasWidth ?? options.imageWidth ?? getCanvasInternalWidth()
  ) || 0);
  const columnGap = Math.max(1, Number(options.columnGap ?? mmToInternal(1.5)) || 0);
  const rowGap = Math.max(0, Number(options.rowGap ?? mmToInternal(1)) || 0);
  const columnX = Math.round(canvasWidth + columnGap);
  const columnTolerance = Math.max(1, Number(options.columnTolerance ?? mmToInternal(0.1)) || 0);
  const metrics = getHiddenFieldPlacementMetricsInternal(field, now);
  const columnBounds = (occupiedFields || [])
    .filter((item) => item && item !== field && !item.printed && item.geom)
    .filter((item) => Math.abs(Number(item.geom.x) - columnX) <= columnTolerance)
    .map((item) => getFieldRenderedBoundsInternal(item, now, { forceFresh: true }))
    .filter((bounds) => bounds && [bounds.x, bounds.y, bounds.w, bounds.h].every(Number.isFinite));
  const renderedTop = columnBounds.length
    ? Math.max(...columnBounds.map((bounds) => bounds.y + bounds.h)) + rowGap
    : Math.max(0, metrics.offsetY);

  return {
    ...field.geom,
    x: columnX,
    y: Math.max(0, Math.round(renderedTop - metrics.offsetY))
  };
}

function stackHiddenFieldsOutsideTemplate(fields, canvasWidthInternal, options = {}) {
  const columnGap = Math.max(1, Number(options.columnGap ?? mmToInternal(1.5)));
  const previousCanvasWidth = Number(options.previousCanvasWidthInternal);
  const previousColumnX = Number.isFinite(previousCanvasWidth) ? previousCanvasWidth + columnGap : null;
  const autoColumnTolerance = Math.max(1, Number(options.autoColumnTolerance ?? mmToInternal(0.1)));
  const targets = (fields || [])
    .filter((field) => field && !field.printed && field.geom)
    .filter((field) => !options.autoColumnOnly ||
      (previousColumnX != null && Math.abs(Number(field.geom.x) - previousColumnX) <= autoColumnTolerance));
  const targetSet = new Set(targets);
  const occupied = (fields || []).filter((field) => field?.geom && !targetSet.has(field));

  targets.forEach((field) => {
    field.geom = findHiddenFieldEditingPlacementInternal(field, occupied, {
      ...options,
      canvasWidth: Math.max(0, Number(canvasWidthInternal) || 0)
    });
    field._konva = null;
    occupied.push(field);
  });
  return targets.length;
}

function updateTemplateSize(widthMm, heightMm, options = {}) {
  if (!state.xmlDoc) return;

  const capabilities = getKnownPrinterCapabilities(state.docMeta.printerModel);
  const limitWidthInternal = capabilities?.maxImageWidth || Infinity;
  const limitHeightInternal = capabilities?.maxImageHeight || Infinity;
  const currentWidthInternal = state.subImage.workspaceWidth || getCanvasInternalWidth();
  const currentHeightInternal = state.subImage.workspaceHeight || getCanvasInternalHeight();
  const changedDimension = String(options.changedDimension ?? "both");
  const updatesWidth = changedDimension !== "height";
  const updatesHeight = changedDimension !== "width";
  const nextWidthMm = updatesWidth
    ? normalizeEmptyTemplateDimensionMm(widthMm, limitWidthInternal, currentWidthInternal)
    : internalToMm(currentWidthInternal);
  const nextHeightMm = updatesHeight
    ? normalizeEmptyTemplateDimensionMm(heightMm, limitHeightInternal, currentHeightInternal)
    : internalToMm(currentHeightInternal);
  const nextWidthInternal = updatesWidth
    ? Math.min(limitWidthInternal, mmToInternal(nextWidthMm))
    : currentWidthInternal;
  const nextHeightInternal = updatesHeight
    ? Math.min(limitHeightInternal, mmToInternal(nextHeightMm))
    : currentHeightInternal;

  if (nextWidthInternal === currentWidthInternal && nextHeightInternal === currentHeightInternal) return;

  pushHistory();
  const previousWidthInternal = currentWidthInternal;
  const widthChanged = nextWidthInternal !== previousWidthInternal;
  state.subImage.workspaceWidth = nextWidthInternal;
  state.subImage.workspaceHeight = nextHeightInternal;
  // Persist the configured area, independently of the used Image* bounds.
  state.subImage.maxWidth = nextWidthInternal;
  state.subImage.maxHeight = nextHeightInternal;
  if (widthChanged) {
    stackHiddenFieldsOutsideTemplate(state.fields, nextWidthInternal, {
      previousCanvasWidthInternal: previousWidthInternal,
      autoColumnOnly: true
    });
  }
  renderAll();
}

function getTemplateSizePanelModel() {
  const capabilities = getKnownPrinterCapabilities(state.docMeta.printerModel);
  const limitWidthInternal = capabilities?.maxImageWidth || 0;
  const limitHeightInternal = capabilities?.maxImageHeight || 0;
  const currentWidthInternal = state.subImage.workspaceWidth || getCanvasInternalWidth();
  const currentHeightInternal = state.subImage.workspaceHeight || getCanvasInternalHeight();

  return {
    currentWidthMm: Number(internalToMm(currentWidthInternal).toFixed(2)),
    currentHeightMm: Number(internalToMm(currentHeightInternal).toFixed(2)),
    maxWidthMm: limitWidthInternal > 0 ? Number(internalToMm(limitWidthInternal).toFixed(2)) : null,
    maxHeightMm: limitHeightInternal > 0 ? Number(internalToMm(limitHeightInternal).toFixed(2)) : null,
    limitStatus: getTemplateHardwareLimitStatus({
      width: currentWidthInternal,
      height: currentHeightInternal,
      maxWidth: limitWidthInternal,
      maxHeight: limitHeightInternal
    })
  };
}

function renderTemplateSizePanel() {
  if (!elTemplateSizePanel) return;
  elTemplateSizePanel.innerHTML = "";

  if (!state.xmlDoc) {
    const note = document.createElement("div");
    note.className = "muted";
    note.textContent = t("status.noTemplate");
    elTemplateSizePanel.appendChild(note);
    return;
  }

  const {
    currentWidthMm,
    currentHeightMm,
    maxWidthMm,
    maxHeightMm,
    limitStatus
  } = getTemplateSizePanelModel();

  const wrap = document.createElement("div");
  wrap.className = "inspectorSection__grid";
  wrap.appendChild(fieldRow(t("template.width"), inputNumber(currentWidthMm, (v) => updateTemplateSize(v, currentHeightMm, { changedDimension: "width" }), { min: 0.01, max: maxWidthMm, step: 0.01 })));
  wrap.appendChild(fieldRow(t("template.height"), inputNumber(currentHeightMm, (v) => updateTemplateSize(currentWidthMm, v, { changedDimension: "height" }), { min: 0.01, max: maxHeightMm, step: 0.01 })));

  const numberFormat = new Intl.NumberFormat(getCurrentUiLanguage(), {
    maximumFractionDigits: 2, useGrouping: false
  });
  const sizeRows = [
    ["template.sizeLimitLabel", maxWidthMm, maxHeightMm],
    ["template.sizeUsedLabel", currentWidthMm, currentHeightMm]
  ].map(([label, width, height]) => [
    t(label),
    t("template.sizeDimensions", {
      width: width == null ? "—" : numberFormat.format(width),
      height: height == null ? "—" : numberFormat.format(height)
    })
  ]);

  elTemplateSizePanel.appendChild(wrap);
  elTemplateSizePanel.appendChild(createInspectorSummary(sizeRows));
  if (limitStatus.exceeded) {
    const warning = document.createElement("div");
    warning.className = "note note--error";
    warning.textContent = t("template.sizeLimitExceeded", {
      width: currentWidthMm.toFixed(2),
      height: currentHeightMm.toFixed(2),
      maxWidth: maxWidthMm.toFixed(2),
      maxHeight: maxHeightMm.toFixed(2)
    });
    elTemplateSizePanel.appendChild(warning);
  }
}

function updateTemplateTarget(printerModel, printMode) {
  if (!state.xmlDoc) return;

  const currentPrinterModel = String(state.docMeta.printerModel ?? "").trim();
  const nextPrinterModel = String(printerModel ?? "").trim() || currentPrinterModel;
  const nextPrintMode = normalizePrintMode(printMode);
  const nextDesignedFor = nextPrinterModel
    ? buildDesignedForLabel(nextPrinterModel, nextPrintMode)
    : String(state.docMeta.designedFor ?? "").trim();
  const capabilities = getKnownPrinterCapabilities(nextPrinterModel);
  const targetChanged = nextPrinterModel !== currentPrinterModel;
  const hasValidMaxWidth = Number.isFinite(state.subImage.maxWidth) && state.subImage.maxWidth >= 0;
  const hasValidMaxHeight = Number.isFinite(state.subImage.maxHeight) && state.subImage.maxHeight >= 0;
  const hasValidXRes = Number.isFinite(Number(state.subImage.xRes)) && Number(state.subImage.xRes) > 0;
  const hardwareNeedsUpdate = !!capabilities && (
    targetChanged || !hasValidMaxWidth || !hasValidMaxHeight || !hasValidXRes
  );
  const currentWorkspaceWidth = state.subImage.workspaceWidth ?? getCanvasInternalWidth();
  const currentWorkspaceHeight = state.subImage.workspaceHeight ?? getCanvasInternalHeight();

  if (
    nextPrinterModel === currentPrinterModel &&
    nextPrintMode === normalizePrintMode(state.docMeta.printMode) &&
    nextDesignedFor === String(state.docMeta.designedFor ?? "").trim() &&
    !hardwareNeedsUpdate
  ) {
    return;
  }

  const usedSizeWasDirty = !!state.subImage.usedSizeDirty;
  pushHistory();
  state.subImage.usedSizeDirty = usedSizeWasDirty;
  if (!(Number(state.subImage.workspaceWidth) > 0) && currentWorkspaceWidth > 0) {
    state.subImage.workspaceWidth = currentWorkspaceWidth;
  }
  if (!(Number(state.subImage.workspaceHeight) > 0) && currentWorkspaceHeight > 0) {
    state.subImage.workspaceHeight = currentWorkspaceHeight;
  }
  state.docMeta.printerModel = nextPrinterModel;
  state.docMeta.printMode = nextPrintMode;
  state.docMeta.designedFor = nextDesignedFor;
  if (capabilities) {
    // Changing the head changes validation limits, not the document's size.
    if (!hasValidMaxWidth) state.subImage.maxWidth = currentWorkspaceWidth ?? capabilities.maxImageWidth;
    if (!hasValidMaxHeight) state.subImage.maxHeight = currentWorkspaceHeight ?? capabilities.maxImageHeight;
    if (targetChanged || !hasValidXRes) state.subImage.xRes = capabilities.xRes;
    if (targetChanged) {
      state.subImage.yRes = capabilities.yRes ?? capabilities.xRes;
      state.subImage.printerType = nextPrinterModel;
    }
  }
  renderAll();
}

function renderTemplateTargetPanel() {
  if (!elTemplateTargetPanel) return;
  elTemplateTargetPanel.innerHTML = "";

  if (!state.xmlDoc) {
    const note = document.createElement("div");
    note.className = "muted";
    note.textContent = t("status.noTemplate");
    elTemplateTargetPanel.appendChild(note);
    return;
  }

  const currentPrinterModel = String(state.docMeta.printerModel ?? "").trim();
  const currentPrintMode = normalizePrintMode(state.docMeta.printMode);

  const wrap = document.createElement("div");
  wrap.className = "inspectorSection__grid inspectorSection__grid--singleColumn";
  wrap.appendChild(fieldRow(
    t("template.printerModel"),
    createMaterialSelect(
      getPrinterModelSelectOptions(currentPrinterModel),
      currentPrinterModel,
      (value) => updateTemplateTarget(value, currentPrintMode)
    )
  ));
  wrap.appendChild(fieldRow(
    t("template.printMode"),
    createMaterialSelect(
      EMPTY_TEMPLATE_PRINT_MODES.map((mode) => ({ value: mode, label: mode })),
      currentPrintMode,
      (value) => updateTemplateTarget(currentPrinterModel, value)
    )
  ));

  elTemplateTargetPanel.appendChild(wrap);
}
