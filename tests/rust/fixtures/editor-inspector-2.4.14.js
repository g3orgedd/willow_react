// Frozen pre-migration inspector builders; DOM and callbacks are differential oracles.
function buildCommonProps(f) {
  const wrap = document.createElement("div");
  wrap.className = "form";
  const isDataMatrix = f.fldType === "Barcode" && Boolean(f.barcode?.dataMatrix);

  appendInspectorItem(wrap, "basic", fieldRow(t("field.name"), createFieldNameInput(f)), { fullWidth: true });
  if (!isDataMatrix) {
    if (!["DateText", "OffsetDateText", "TimeText"].includes(f.fldType)) {
      appendInspectorItem(wrap, "basic", fieldRow(t("field.maxCharacters"), inputMaxCharacters(f.data?.maxChars, (value) => {
        if (f.data.maxChars === value) return;
        pushHistory();
        f.data.maxChars = value;
        renderUI();
      })), { fullWidth: true });
    }
    const typeControl = f.fldType === "FixedText"
      ? buildFixedTextEntryModeSelect(f)
      : inputText(f.fldType, () => {}, { disabled: true });
    appendInspectorItem(wrap, "basic", fieldRow(t("field.type"), typeControl), { fullWidth: true });
  }

  appendInspectorItem(wrap, "geometry", fieldRow(t("field.x"), inputNumber(internalToMm(f.geom.x), (v) => {
    pushHistory();
    setFieldPositionInternal(f, mmToInternal(v), f.geom.y);
    renderAll();
  })));
  appendInspectorItem(wrap, "geometry", fieldRow(t("field.y"), inputNumber(internalToMm(f.geom.y), (v) => {
    pushHistory();
    setFieldPositionInternal(f, f.geom.x, mmToInternal(v));
    renderAll();
  })));
  appendInspectorItem(wrap, "geometry", fieldRow(t("field.width"), inputNumber(internalToMm(f.geom.w), (v) => {
    pushHistory();
    f.geom.w = Math.max(1, mmToInternal(v));
    constrainCurrentFieldPositionsInternal([f], { forceFreshTextBounds: true });
    renderAll();
  }, { min: 0.01 })));
  appendInspectorItem(wrap, "geometry", fieldRow(t("field.height"), inputNumber(internalToMm(f.geom.h), (v) => {
    pushHistory();
    f.geom.h = Math.max(1, mmToInternal(v));
    constrainCurrentFieldPositionsInternal([f], { forceFreshTextBounds: true });
    renderAll();
  }, { min: 0.01 })));
  appendInspectorItem(wrap, "geometry", fieldRow(t("field.rotation"), selectOrientation(f.orientation, (v) => {
    pushHistory();
    f.orientation = v;
    constrainCurrentFieldPositionsInternal([f]);
    renderAll();
  })));
  return wrap;
}

function buildTextLikeProps(f) {
  const wrap = document.createElement("div");
  wrap.className = "form";
  appendTextFontControls(wrap, [f]);

  const displayValue = getFieldDisplayValue(f);
  const isDynamicPreviewField = f.fldType === "TimeText" || f.fldType === "DateText" || f.fldType === "OffsetDateText" || f.fldType === "CounterText";
  const valueInput = isDynamicPreviewField
    ? inputText(displayValue, () => {}, { readOnly: true })
    : createEditableTextFieldValueInput(f, displayValue);

  if (isDynamicPreviewField) {
    valueInput.dataset.dynamicPreviewValue = "1";
  } else {
    valueInput.dataset.fieldValueInput = "1";
    valueInput.dataset.fieldName = f.name;
  }
  const valueRow = fieldRow(t("field.value"), valueInput);
  appendInspectorItem(wrap, "content", valueRow, { fullWidth: true });
  const valueCount = document.createElement("span");
  valueCount.className = "fieldValueCharacterCount";
  const updateValueCount = () => {
    const count = Array.from(String(valueInput.value ?? "")).length;
    valueCount.textContent = `(${count})`;
    valueCount.setAttribute("aria-label", t("field.characterCount", { count }));
  };
  valueInput._updateCharacterCount = updateValueCount;
  valueInput.addEventListener("input", updateValueCount);
  valueInput.addEventListener("change", updateValueCount);
  updateValueCount();
  valueRow.querySelector("label")?.appendChild(valueCount);

  if (f.fldType === "CounterText") {
    const counter = f.data.counter ?? {};
    const noOfChars = Math.max(1, Math.round(parseCounterNumber(counter.noOfChars, 4) ?? 4));
    const maxValue = getCounterMaxValue(noOfChars);

    appendInspectorItem(wrap, "content", fieldRow(t("counter.digits"), inputNumber(noOfChars, (v) => {
      applyCounterFieldChange(f, (next) => {
        next.noOfChars = Math.max(1, Math.round(v));
      });
    }, { step: 1, integer: true, min: 1 })));

    appendInspectorItem(wrap, "content", fieldRow(t("counter.start"), inputNumber(parseCounterNumber(counter.startVal, 1) ?? 1, (v) => {
      applyCounterFieldChange(f, (next) => {
        next.startVal = String(Math.max(0, Math.round(v)));
      });
    }, { step: 1, integer: true, min: 0, max: maxValue })));

    appendInspectorItem(wrap, "content", fieldRow(t("counter.end"), inputNumber(parseCounterNumber(counter.endVal, maxValue) ?? maxValue, (v) => {
      applyCounterFieldChange(f, (next) => {
        next.endVal = String(Math.max(0, Math.round(v)));
      });
    }, { step: 1, integer: true, min: 0, max: maxValue })));

    appendInspectorItem(wrap, "content", fieldRow(t("counter.step"), inputNumber(parseCounterNumber(counter.stepSize, 1) ?? 1, (v) => {
      applyCounterFieldChange(f, (next) => {
        next.stepSize = Math.max(1, Math.round(v));
      });
    }, { step: 1, integer: true, min: 1 })));

    const note = document.createElement("div");
    note.className = "note";
    note.textContent = t("counter.maxValue", { digits: noOfChars, value: formatCounterValue(maxValue, noOfChars) });
    appendInspectorItem(wrap, "content", note, { fullWidth: true });

    appendInspectorItem(wrap, "text", fieldRow(t("field.fontSize"), inputNumber(getEffectiveTextPitch(f, 10), (v) => {
      pushHistory();
      applyTextPitchChange(f, v);
      refreshFieldCanvasPreview(f);
    }, { step: 1, integer: true, min: 1, live: true })));

    appendInspectorItem(wrap, "text", fieldRow(t("field.xMag"), inputNumber(f.text.xMag ?? 100, (v) => {
      pushHistory();
      f.text.xMag = clamp(X_MAG_MIN, X_MAG_MAX, Math.round(v));
      if (globalThis.glyphFonts?.render) f._nativeTextGeometryDirty = true;
      refreshFieldCanvasPreview(f);
    }, { step: 1, integer: true, min: X_MAG_MIN, max: X_MAG_MAX, live: true })));

    return wrap;
  }

  if (f.fldType === "DateText" || f.fldType === "TimeText" || f.fldType === "OffsetDateText") {
    let formatInput;

    if (f.fldType === "DateText" || f.fldType === "OffsetDateText") {
      const dateTypeValue = f.fldType === "OffsetDateText" ? "calculated" : "current";
      const dateTypeSelect = createMaterialSelect([
        { value: "current", label: t("field.currentDate") },
        { value: "calculated", label: t("field.calculatedDate") }
      ], dateTypeValue, (nextValue) => {
        const nextType = nextValue === "calculated" ? "OffsetDateText" : "DateText";
        if (nextType === f.fldType) return;
        pushHistory();
        f.fldType = nextType;
        f.data.dataType = guessDataType(nextType);
        if (nextType === "OffsetDateText") ensureCalculatedDateOffset(f);
        renderAll();
      });
      appendInspectorItem(wrap, "content", fieldRow(t("field.dateType"), dateTypeSelect), { fullWidth: true });
    }

    if (f.fldType === "TimeText") {
      formatInput = selectStringOptions(getTimeFormatPreset(f.data.defaultValue || ""), TIME_TEXT_FORMATS, (v) => {
        pushHistory();
        f.data.defaultValue = buildTimeTemplateFormat(v, getTimeSeparator(f.data.defaultValue || ""));
        refreshSelectedDynamicFieldPreview();
      });
    } else {
      formatInput = selectDateFormat(
        getDateFormatPreset(f.data.defaultValue || ""),
        f.data.dateLocale || inferDateLocale(f.fldType, f.data.defaultValue, f.calcData),
        (formatValue, locale) => {
          pushHistory();
          f.data.defaultValue = buildDateTemplateFormat(formatValue, getDateSeparator(f.data.defaultValue || ""));
          f.data.dateLocale = locale;
          refreshSelectedDynamicFieldPreview();
        }
      );
    }

    appendInspectorItem(wrap, "content", fieldRow(f.fldType === "TimeText" ? t("field.timeFormat") : t("field.dateFormat"), formatInput), { fullWidth: true });

    if (f.fldType === "TimeText") {
      appendInspectorItem(wrap, "content", fieldRow(t("field.separator"), selectTimeSeparator(getTimeSeparator(f.data.defaultValue || ""), (v) => {
        pushHistory();
        f.data.defaultValue = buildTimeTemplateFormat(getTimeFormatPreset(f.data.defaultValue || ""), v);
        refreshSelectedDynamicFieldPreview();
      })), { fullWidth: true });
    }

    if (f.fldType === "DateText" || f.fldType === "OffsetDateText") {
      appendInspectorItem(wrap, "content", fieldRow(t("field.separator"), selectDateSeparator(getDateSeparator(f.data.defaultValue || ""), (v) => {
        pushHistory();
        f.data.defaultValue = buildDateTemplateFormat(getDateFormatPreset(f.data.defaultValue || ""), v);
        refreshSelectedDynamicFieldPreview();
      })), { fullWidth: true });
    }

    if (f.fldType === "OffsetDateText") {
      appendInspectorItem(wrap, "content", fieldRow(t("field.offset"), selectOffsetName(f.data.offsetRef, (v) => {
        pushHistory();
        f.data.offsetRef = v || null;
        refreshSelectedDynamicFieldPreview();
      })), { fullWidth: true });
    }
  }

  appendInspectorItem(wrap, "text", fieldRow(t("field.fontSize"), inputNumber(getEffectiveTextPitch(f, 10), (v) => {
    pushHistory();
    applyTextPitchChange(f, v);
    refreshFieldCanvasPreview(f);
  }, { step: 1, integer: true, min: 1, live: true })));

  appendInspectorItem(wrap, "text", fieldRow(t("field.xMag"), inputNumber(f.text.xMag ?? 100, (v) => {
    pushHistory();
    f.text.xMag = clamp(X_MAG_MIN, X_MAG_MAX, Math.round(v));
    if (globalThis.glyphFonts?.render) f._nativeTextGeometryDirty = true;
    refreshFieldCanvasPreview(f);
  }, { step: 1, integer: true, min: X_MAG_MIN, max: X_MAG_MAX, live: true })));

  return wrap;
}

function buildBarcodeProps(f) {
  const wrap = document.createElement("div");
  wrap.className = "form";

  appendInspectorItem(wrap, "datamatrix", fieldRow(t("datamatrix.quietMargin"), inputNumber(f.barcode.quietMargin ?? 0, (v) => {
    const nextQuietMargin = Math.max(0, Math.round(v));
    if (f.barcode.quietMargin === nextQuietMargin) return;
    pushHistory();
    f.barcode.quietMargin = nextQuietMargin;
    syncDataMatrixGeomToModuleSize(f);
    constrainCurrentFieldPositionsInternal([f]);
    renderAll();
  })));

  appendInspectorItem(wrap, "datamatrix", fieldRow(t("datamatrix.symbolSize"), selectSymbolSize(f.barcode.dataMatrix.symbolSize, (v) => {
    const nextSymbolSize = normalizeDataMatrixSymbolSizeValue(v, "22X22");
    const nextComposition = getDataMatrixFieldComposition(f, nextSymbolSize);
    if (!ensureDataMatrixCompositionCompatible(f, nextComposition)) {
      renderUI();
      return;
    }
    const historySnapshot = snapshotState();
    if (!applyDataMatrixProfileSettings(f, nextSymbolSize, { notifyOnConflict: false })) {
      renderUI();
      return;
    }
    pushHistory(false, historySnapshot);
    constrainCurrentFieldPositionsInternal([f]);
    renderAll();
  })));

  appendInspectorItem(wrap, "datamatrix", fieldRow(t("datamatrix.moduleSize"), selectDataMatrixModuleSize(f.barcode.dataMatrix.moduleSize, (v) => {
    pushHistory();
    f.barcode.dataMatrix.moduleSize = normalizeDataMatrixModuleSizeValue(v);
    syncDataMatrixGeomToModuleSize(f);
    updateDataMatrixBcHFromSettings(f);
    constrainCurrentFieldPositionsInternal([f]);
    renderAll();
  })));

  return wrap;
}
