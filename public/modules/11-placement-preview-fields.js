// Placement drafts and their bitmaps are deliberately separate from the live
// document, the normal object renderer and its native geometry lifecycle.
function clearPlacementPreviewDraftFlags(field) {
  delete field._nativeTextGeometryDirty;
  delete field._nativeTextFontDirty;
  delete field._nativeDynamicTextLayoutSignature;
  field._konva = null;
  return field;
}

function getPlacementDataMatrixHelperValue(name, fallbackValue, forceValue = false) {
  const existing = state.fieldByName.get(name);
  const currentValue = existing ? getStoredTextFieldValue(existing) : "";
  const value = String(forceValue || !currentValue ? fallbackValue : currentValue);
  const partyHelper = state.fields.some((candidate) => (
    getDataMatrixFieldComposition(candidate).startsWith("party") &&
    candidate.barcode?.dataMatrix?.segments?.some((segment) => segment.srcField === name)
  ));
  const maxChars = existing?.sourceName != null || partyHelper
    ? existing?.data?.maxChars ?? null
    : getDataMatrixHelperMaxChars(name, value);
  // Model the values that addField will set, retaining imported source/padding
  // properties exactly as configureDataMatrixUserField does at commit time.
  const helper = {
    sourceName: existing?.sourceName ?? null,
    name,
    fldType: "FixedText",
    calcData: value,
    data: {
      ...(existing?.data || {}),
      dataType: 0,
      defaultValue: value,
      maxChars,
      fixedLen: maxChars != null,
      staticAttr: "0",
      parseAttr: null,
      hasVarText: true,
      textEntryMode: "user",
      userEnterData: value,
      mask: ""
    }
  };
  return typeof resolveCiffCalculatedData === "function"
    ? resolveCiffCalculatedData(helper, new Date(), { fieldByName: new Map() }) ?? value
    : value;
}

function createPlacementDataMatrixDraft(options = {}) {
  const symbolSize = normalizeDataMatrixSymbolSizeValue(options.symbolSize, "22X22");
  const snValue = options.snValue === "0000000000000" ? "0000000000000" : "000000";
  const composition = DM_COMPOSITIONS[getDataMatrixComposition(symbolSize)];
  const values = {
    ...composition.fixedFields,
    GTIN: getPlacementDataMatrixHelperValue("GTIN", "0".repeat(14)),
    SN: getPlacementDataMatrixHelperValue("SN", snValue, true),
    KRIPTO: getPlacementDataMatrixHelperValue("KRIPTO", "0".repeat(4)),
    KRIPTO2: getPlacementDataMatrixHelperValue("KRIPTO2", "0".repeat(44))
  };
  const field = clearPlacementPreviewDraftFlags(createBaseField({
    name: "__placement_datamatrix__",
    fldType: "Barcode",
    geom: { x: 0, y: 0, w: mmToInternal(12), h: mmToInternal(12) },
    ln: 1
  }));
  field.barcode = {
    clsid: "{7A4AA4CF-F5CD-11D4-8DAE-0050DAFE8A9F}",
    quietMargin: 0,
    bcH: null,
    dataMatrix: {
      moduleSize: 0.50,
      symbolSize,
      // Literal segments keep preparation independent of the live helper map.
      segments: composition.requiredSegments.map((name, index) => ({
        index, srcField: null, dataType: 0, defaultValue: String(values[name] ?? "")
      })),
      structureDirty: true
    }
  };
  syncDataMatrixGeomToModuleSize(field);
  updateDataMatrixBcHFromSettings(field);
  return field;
}

function createPlacementPreviewDrafts(request) {
  if (request?.kind === "textPresets") {
    return (request.resolved || [])
      .filter(({ preset }) => preset && !state.fieldByName.has(preset.name))
      .map(({ preset, value }, index) => {
        const text = String(value ?? "");
        const field = createBaseField({
          name: preset.name,
          fldType: "FixedText",
          value: text,
          printed: preset.printed,
          maxChars: getDataMatrixHelperMaxChars(preset.name, text) ?? preset.maxChars ?? null,
          pitch: 10,
          userEntered: preset.mode === "user",
          staticAttr: preset.mode === "user" ? "0" : null,
          geom: {
            x: 0,
            y: mmToInternal(index * 5),
            w: getClarisoftTextFieldWidthInternal(text, 10),
            h: getClarisoftTextFieldHeightInternal(10)
          }
        });
        return clearPlacementPreviewDraftFlags(field);
      });
  }
  if (request?.kind !== "field") return [];
  const fldType = request.fldType;
  if (fldType === "ComplexText") return [createTextBlockField({ ...request.options, name: "__placement_block__" })];
  if (fldType === "StaticGraphic") return [createGraphicField({ ...request.options, name: "__placement_image__" })];
  if (fldType === "Barcode" && request.options?.barcodeType === "QR") {
    const field = createQrField("__placement_qr__", request.options);
    if (!field) return [];
    field.geom.x = field.geom.y = 0;
    return [field];
  }
  if (fldType === "Barcode" && request.options?.barcodeType === "Code128") {
    const field = createCode128Field("__placement_code128__", request.options);
    field.geom.x = field.geom.y = 0;
    return [field];
  }
  if (fldType === "Barcode") return [createPlacementDataMatrixDraft(request.options)];
  if (!["FixedText", "DateText", "OffsetDateText", "TimeText", "CounterText"].includes(fldType)) return [];
  const field = clearPlacementPreviewDraftFlags(createBaseField({
    name: "__placement_text__",
    fldType,
    geom: { x: 0, y: 0, w: mmToInternal(12), h: mmToInternal(4) }
  }));
  if (fldType === "FixedText") {
    field.geom.w = getClarisoftTextFieldWidthInternal(DEFAULT_FIXED_TEXT, field.text.pitch, field.text.xMag);
    field.calcData = DEFAULT_FIXED_TEXT;
    field.data.defaultValue = DEFAULT_FIXED_TEXT;
  } else if (fldType === "DateText" || fldType === "OffsetDateText") {
    field.data.defaultValue = buildDateTemplateFormat("dd/MM/yy", ".");
    // A newly added offset is zero. No live date-offset record is needed.
    field.data.offsetRef = null;
  } else if (fldType === "TimeText") {
    field.data.defaultValue = buildTimeTemplateFormat("HH:mm", ":");
  } else if (fldType === "CounterText") {
    field.data.counter = {
      noOfChars: 4, significance: 0, startVal: "1", endVal: "9999", stepSize: 1, clrStCntType: ""
    };
    normalizeCounterField(field, { preserveCurrent: false });
  }
  return [field];
}

async function getPlacementNativeTextEntry(field, value) {
  if (!globalThis.glyphFonts?.render || typeof getNativeTextRequest !== "function") return null;
  try {
    const request = getNativeTextRequest(field, value);
    if (!request || !Number.isFinite(request.xRes) || request.xRes <= 0 ||
        !Number.isFinite(request.yRes) || request.yRes <= 0) return null;
    const key = JSON.stringify(request);
    const cached = typeof nativeTextPreviewCache !== "undefined" ? nativeTextPreviewCache.get(key) : null;
    if (cached) {
      const entry = { ...cached, request: { ...cached.request } };
      // A cached subclass closes over its original entry. Keep all preparation
      // local even when this preview is the first one to parse its outline.
      delete entry.pathConstructor;
      return entry;
    }
    const result = await globalThis.glyphFonts.render(request);
    if (!result || !Number.isFinite(result.width) || !Number.isFinite(result.height) ||
        result.width <= 0 || result.height <= 0) return null;
    let bitmap = result.image;
    if (typeof result.outlinePath !== "string" && !bitmap) {
      if (!result.dataUrl) return null;
      bitmap = new Image();
      bitmap.src = result.dataUrl;
      await bitmap.decode();
    }
    return { ...result, image: bitmap, request };
  } catch (_) {
    // Preparation failure must not touch the scene or its failure/cache state.
    return null;
  }
}

function makePlacementNativeTextNode(field, entry) {
  if (!field.block && field.fldType !== 'ComplexText') {
    field.geom.w = Math.max(1, Math.round(entry.width * 10000 / entry.request.xRes));
    field.geom.h = Math.max(1, Math.round(entry.height * 10000 / entry.request.yRes));
  }
  const width = mmToPx(entry.width * 100 / entry.request.xRes);
  const height = mmToPx(entry.height * 100 / entry.request.yRes);
  const vector = typeof entry.outlinePath === "string";
  const scaleX = vector ? width / entry.width : 1;
  const scaleY = vector ? height / entry.height : 1;
  const node = vector
    ? makeCachedNativeTextPath(entry, {
      name: "PlacementPreviewValue", data: entry.outlinePath, fill: "#000",
      x: 0, y: 0, scaleX, scaleY, listening: false, perfectDrawEnabled: false
    })
    : new Konva.Image({
      name: "PlacementPreviewValue", image: entry.image,
      x: 0, y: 0, width, height, listening: false, perfectDrawEnabled: false
    });
  if (vector && (field.block || field.fldType === 'ComplexText')) clipNativeTextBlockPath(node, entry);
  node._ciffPreviewTextStyle = {
    native: true,
    vector,
    fontFamily: entry.request.face,
    measuredTextBounds: { x: 0, y: 0, width: vector ? entry.width : width, height: vector ? entry.height : height },
    fontSize: vector ? entry.height : height,
    scaleX,
    scaleY
  };
  return node;
}

function makePlacementBrowserTextNode(field, value, width, height) {
  const style = getPreviewTextStyle(field, width, height, value);
  const node = new Konva.Text({
    name: "PlacementPreviewValue",
    x: style.x, y: style.y, width: style.width, height: style.height,
    text: value, fontSize: style.fontSize, fontFamily: style.fontFamily,
    fontStyle: style.fontStyle, lineHeight: style.lineHeight,
    verticalAlign: style.verticalAlign, padding: style.padding,
    letterSpacing: style.letterSpacing, scaleX: style.scaleX, scaleY: style.scaleY,
    fill: "#111", wrap: "none", ellipsis: false,
    listening: false, perfectDrawEnabled: false
  });
  alignTextPreviewNode(node, style, width, height);
  node._ciffPreviewTextStyle = style;
  return node;
}

function rasterizePlacementPreviewNode(field, node, nativeEntry) {
  const width = mmToPx(internalToMm(field.geom.w));
  const height = mmToPx(internalToMm(field.geom.h));
  const bounds = field.fldType === "Barcode" || field.fldType === "StaticGraphic" || field.fldType === "ComplexText" || field.block
    ? { x: 0, y: 0, width, height }
    : getTextPreviewSelectionRect(node, node._ciffPreviewTextStyle);
  const ink = node.getClientRect({ skipShadow: true, skipStroke: true });
  const padding = 2;
  const left = Math.floor(Math.min(bounds.x, ink.x) - padding);
  const top = Math.floor(Math.min(bounds.y, ink.y) - padding);
  const right = Math.ceil(Math.max(bounds.x + bounds.width, ink.x + ink.width) + padding);
  const bottom = Math.ceil(Math.max(bounds.y + bounds.height, ink.y + ink.height) + padding);
  const cssWidth = Math.max(1, right - left);
  const cssHeight = Math.max(1, bottom - top);
  const pixelRatio = Math.max(1, Number(globalThis.devicePixelRatio) || 1);
  try {
    const canvas = node.toCanvas({ x: left, y: top, width: cssWidth, height: cssHeight, pixelRatio });
    canvas.style.width = `${cssWidth}px`;
    canvas.style.height = `${cssHeight}px`;
    return {
      field,
      canvas,
      bounds,
      canvasOrigin: { x: left, y: top },
      ...(nativeEntry ? { nativeEntry } : {})
    };
  } finally {
    node.destroy();
  }
}

async function preparePlacementPreviewFields(request, now = new Date()) {
  const fields = createPlacementPreviewDrafts(request);
  if (!fields.length) return [];
  // Local web discovers native font support asynchronously. Freeze the sample
  // timestamp while waiting, just as a completed canvas frame does.
  if (fields.some((field) => field.fldType !== "Barcode" && field.fldType !== "StaticGraphic") &&
      !globalThis.glyphFonts?.render && typeof textFontCatalog !== "undefined" &&
      textFontCatalog.promise && !textFontCatalog.ready) {
    try { await textFontCatalog.promise; } catch (_) { /* Browser fallback below. */ }
  }
  return Promise.all(fields.map(async (field) => {
    if (field.fldType === "StaticGraphic") {
      requestGraphicPreview(field);
      const pending = graphicPreviewPending.get(getGraphicSource(field));
      if (pending) await pending;
      const node = makeGraphicPreviewNode(field, mmToPx(internalToMm(field.geom.w)), mmToPx(internalToMm(field.geom.h)));
      return rasterizePlacementPreviewNode(field, node, null);
    }
    if (field.fldType === "Barcode") {
      const draw = field.barcode?.code128 ? makeCode128PreviewNode : field.barcode?.qr ? makeQrPreviewNode : makeDataMatrixPreviewNode;
      const node = draw(
        field, mmToPx(internalToMm(field.geom.w)), mmToPx(internalToMm(field.geom.h)), now
      );
      return rasterizePlacementPreviewNode(field, node, null);
    }
    const value = makePreviewText(field, now);
    const entry = await getPlacementNativeTextEntry(field, value);
    const node = entry
      ? makePlacementNativeTextNode(field, entry)
      : makePlacementBrowserTextNode(
        field, value, mmToPx(internalToMm(field.geom.w)), mmToPx(internalToMm(field.geom.h))
      );
    return rasterizePlacementPreviewNode(field, node, entry);
  }));
}
