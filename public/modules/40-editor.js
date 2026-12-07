// ---------- Properties builders ----------
const PRINT_SWITCH_ANIMATION_MS = 220;
const X_MAG_MIN = 3;
const X_MAG_MAX = 500;
const MAX_CIFF_CHARACTERS = 0x7fffffff;
const MAX_MEASURED_TEXT_CHARACTERS = 4096;

function inputMaxCharacters(value, onChange, max = MAX_CIFF_CHARACTERS) {
  let currentValue = Number.isSafeInteger(value) && value > 0 ? String(value) : "";
  const input = inputText(currentValue, (rawValue) => {
    const nextValue = Number(rawValue.trim());
    if (!Number.isSafeInteger(nextValue) || nextValue < 1 || nextValue > max) {
      input.value = currentValue;
      return;
    }
    currentValue = input.value = String(nextValue);
    onChange(nextValue);
  }, { type: "number" });

  input.min = "1";
  input.max = String(max);
  input.step = "1";
  input.inputMode = "numeric";
  return input;
}

function getFieldVisualSizeInternal(field, orientationValue = field?.orientation) {
  const orientation = normalizeOrientation(orientationValue);
  const w = Number(field?.geom?.w ?? 0);
  const h = Number(field?.geom?.h ?? 0);
  return (orientation === 90 || orientation === 270)
    ? { w: h, h: w }
    : { w, h };
}

function getFieldVisualBoundsInternal(field, orientationValue = field?.orientation) {
  const size = getFieldVisualSizeInternal(field, orientationValue);
  const x = Number(field?.geom?.x ?? 0);
  const y = Number(field?.geom?.y ?? 0);
  return {
    x,
    y,
    w: size.w,
    h: size.h,
    cx: x + size.w / 2,
    cy: y + size.h / 2
  };
}

function getFieldsVisualBoundsInternal(fields) {
  const bounds = fields.map((field) => getFieldVisualBoundsInternal(field));
  const minX = Math.min(...bounds.map((box) => box.x));
  const minY = Math.min(...bounds.map((box) => box.y));
  const maxX = Math.max(...bounds.map((box) => box.x + box.w));
  const maxY = Math.max(...bounds.map((box) => box.y + box.h));
  return {
    x: minX,
    y: minY,
    w: maxX - minX,
    h: maxY - minY,
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2
  };
}

function rotatePointAroundPivotInternal(point, pivot, deltaRotation) {
  const dx = point.x - pivot.x;
  const dy = point.y - pivot.y;
  const angle = normalizeOrientation(deltaRotation);

  if (angle === 90) return { x: pivot.x - dy, y: pivot.y + dx };
  if (angle === 180) return { x: pivot.x - dx, y: pivot.y - dy };
  if (angle === 270) return { x: pivot.x + dy, y: pivot.y - dx };
  return { x: point.x, y: point.y };
}

function getMultiRotationDelta(fields, targetRotation, hasMixedRotation, firstRotation) {
  if (hasMixedRotation) return targetRotation;
  const delta = ((targetRotation - firstRotation) % 360 + 360) % 360;
  return ALLOWED_ORIENTATIONS.includes(delta) ? delta : 0;
}

function applyMultiFieldRotation(fields, targetRotation, hasMixedRotation, firstRotation) {
  if (!fields.length) return false;

  const normalizedTarget = normalizeOrientation(targetRotation);
  const deltaRotation = getMultiRotationDelta(fields, normalizedTarget, hasMixedRotation, firstRotation);
  const shouldUpdateOrientation = fields.some((field) => normalizeOrientation(field.orientation) !== normalizedTarget);
  if (deltaRotation === 0 && !shouldUpdateOrientation) return false;

  const groupBounds = getFieldsVisualBoundsInternal(fields);
  const pivot = { x: groupBounds.cx, y: groupBounds.cy };

  fields.forEach((field) => {
    const currentBounds = getFieldVisualBoundsInternal(field);
    const rotatedCenter = rotatePointAroundPivotInternal(
      { x: currentBounds.cx, y: currentBounds.cy },
      pivot,
      deltaRotation
    );
    const nextSize = getFieldVisualSizeInternal(field, normalizedTarget);

    field.geom.x = Math.round(rotatedCenter.x - nextSize.w / 2);
    field.geom.y = Math.round(rotatedCenter.y - nextSize.h / 2);
    field.orientation = normalizedTarget;
  });

  constrainCurrentFieldPositionsInternal(fields);

  return true;
}

function supportsFontSizeEditing(field) {
  return !!field?.text && field.fldType !== "Barcode";
}

function normalizeFontSizeValue(value) {
  const next = Math.round(Number(value));
  return Number.isFinite(next) ? Math.max(1, next) : null;
}

function applyTextPitchChange(field, value) {
  const pitch = normalizeFontSizeValue(value);
  if (!field?.text || !field?.geom || pitch == null) return null;
  field.text.pitch = pitch;
  if (globalThis.glyphFonts?.render && typeof requestNativeTextPreview === 'function') {
    field._nativeTextGeometryDirty = true;
    requestNativeTextPreview(field, makePreviewText(field));
    return pitch;
  }
  if (field.block || field.fldType === 'ComplexText') return pitch;
  field.geom.h = typeof getClarisoftTextFieldHeightInternal === "function"
    ? getClarisoftTextFieldHeightInternal(pitch)
    : Math.max(1, mmToInternal(pitch * CLARISOFT_TEXT_FIELD_HEIGHT_MM_PER_PITCH));
  if (typeof getFieldRenderedBoundsInternal === "function") {
    const bounds = getFieldRenderedBoundsInternal(field, new Date(), { forceFresh: true });
    if (bounds && [bounds.x, bounds.y, bounds.w, bounds.h].every(Number.isFinite)) {
      field.geom.w = Math.max(1, Math.ceil(bounds.x + bounds.w - field.geom.x));
      field.geom.h = Math.max(field.geom.h, Math.ceil(bounds.y + bounds.h - field.geom.y));
    }
  }
  return pitch;
}

function applyTextResizeTransform(field, beforeText, scaleX, scaleY) {
  if (!supportsFontSizeEditing(field) || !field.geom) return null;
  const basePitch = normalizeFontSizeValue(beforeText?.pitch ?? getEffectiveTextPitch(field, 10));
  if (basePitch == null) return null;
  const baseXMag = Number.isFinite(Number(beforeText?.xMag))
    ? Number(beforeText.xMag)
    : (Number(field.text.xMag) || 100);
  const normalizedScaleX = Math.max(0.01, Math.abs(Number(scaleX) || 1));
  const normalizedScaleY = Math.max(0.01, Math.abs(Number(scaleY) || 1));
  const pitch = Math.max(1, Math.round(basePitch * normalizedScaleY));
  const xMag = clamp(X_MAG_MIN, X_MAG_MAX, Math.round(baseXMag * normalizedScaleX / normalizedScaleY));

  field.text.pitch = pitch;
  field.text.xMag = xMag;
  if (globalThis.glyphFonts?.render && typeof requestNativeTextPreview === 'function') {
    field._nativeTextGeometryDirty = true;
    requestNativeTextPreview(field, makePreviewText(field));
    return { pitch, xMag };
  }
  if (field.block || field.fldType === 'ComplexText') return { pitch, xMag };
  field.geom.h = typeof getClarisoftTextFieldHeightInternal === "function"
    ? getClarisoftTextFieldHeightInternal(pitch)
    : Math.max(1, mmToInternal(pitch * CLARISOFT_TEXT_FIELD_HEIGHT_MM_PER_PITCH));
  if (typeof getFieldRenderedBoundsInternal === "function") {
    const bounds = getFieldRenderedBoundsInternal(field, new Date(), { forceFresh: true });
    if (bounds && [bounds.x, bounds.y, bounds.w, bounds.h].every(Number.isFinite)) {
      field.geom.w = Math.max(1, Math.ceil(bounds.x + bounds.w - field.geom.x));
      field.geom.h = Math.max(field.geom.h, Math.ceil(bounds.y + bounds.h - field.geom.y));
    }
  }
  return { pitch, xMag };
}

function getMultiFontSizeValue(fields) {
  const sizes = fields
    .map((field) => normalizeFontSizeValue(getEffectiveTextPitch(field, 10)))
    .filter((value) => value != null);
  const firstSize = sizes[0] ?? null;
  return {
    value: firstSize,
    mixed: sizes.some((size) => size !== firstSize)
  };
}

function createMultiFontSizeInput(fields) {
  const current = getMultiFontSizeValue(fields);
  const inp = inputNumber(current.value ?? 1, (nextValue) => {
    const nextSize = normalizeFontSizeValue(nextValue);
    if (nextSize == null) return;
    if (lastEmitted === nextSize && fields.every((field) => normalizeFontSizeValue(getEffectiveTextPitch(field, 10)) === nextSize)) return;

    lastEmitted = nextSize;
    inp.value = String(nextSize);
    pushHistory();
    fields.forEach((field) => applyTextPitchChange(field, nextSize));
    renderObjects();
    renderUI();
  }, { step: 1, integer: true, min: 1, live: true });
  inp.value = current.mixed || current.value == null ? "" : String(current.value);
  if (current.mixed) inp.placeholder = t("common.mixed");

  let lastEmitted = current.mixed ? null : current.value;
  return inp;
}

function createMultiXMagInput(fields) {
  const values = fields.map((field) => field.text.xMag ?? 100);
  const mixed = values.some((value) => value !== values[0]);
  let editSessionStarted = false;
  const input = inputNumber(values[0], (value) => {
    if (!Number.isFinite(value)) return;
    const nextXMag = clamp(X_MAG_MIN, X_MAG_MAX, Math.round(value));
    if (fields.every((field) => (field.text.xMag ?? 100) === nextXMag)) return;

    if (!editSessionStarted) {
      pushHistory();
      editSessionStarted = true;
    }
    fields.forEach((field) => {
      field.text.xMag = nextXMag;
      if (globalThis.glyphFonts?.render) field._nativeTextGeometryDirty = true;
    });
    renderObjects();
    renderUI();
  }, { step: 1, integer: true, min: X_MAG_MIN, max: X_MAG_MAX, live: true });
  input.value = mixed ? "" : String(values[0]);
  if (mixed) input.placeholder = t("common.mixed");
  input.addEventListener("change", () => { editSessionStarted = false; });
  input.addEventListener("blur", () => { editSessionStarted = false; });
  return input;
}

function getTextFieldFontStyle(field) {
  return field.text?.bold ? (field.text.italic ? 'bold italic' : 'bold') : (field.text?.italic ? 'italic' : 'normal');
}

function applyTextFontChange(fields, change) {
  const targets = fields.filter(supportsFontSizeEditing);
  if (!targets.length) return false;
  const changed = targets.some((field) => Object.entries(change).some(([key, value]) => {
    const current = key === 'face' ? getEffectiveTextFontFamily(field) : Boolean(field.text[key]);
    return current !== value;
  }));
  if (!changed) return false;
  pushHistory();
  targets.forEach((field) => {
    if (change.face && getEffectiveTextFontFamily(field) !== change.face && globalThis.glyphFonts?.render) {
      field._nativeTextFontDirty = true;
    }
    Object.assign(field.text, change);
    const storedPitch = field.text.pitch;
    applyTextPitchChange(field, getEffectiveTextPitch(field, 13));
    field.text.pitch = storedPitch;
  });
  if (state.subImage) state.subImage.usedSizeDirty = true;
  renderObjects();
  renderUI();
  renderSelectionPanels();
  return true;
}

function appendTextFontControls(wrap, fields) {
  const targets = fields.filter(supportsFontSizeEditing);
  if (!targets.length) return;
  const faces = targets.map(getEffectiveTextFontFamily);
  const mixedFace = faces.some((face) => face !== faces[0]);
  const options = getAvailableTextFontFamilies().map((face) => ({ value: face, label: face }));
  faces.forEach((face) => {
    if (!options.some((option) => option.value === face)) {
      options.push({ value: face, label: `${face} (${t('field.fontUnavailable')})` });
    }
  });
  if (mixedFace) options.unshift({ value: '', label: t('common.mixed') });
  const faceSelect = createMaterialSelect(options, mixedFace ? '' : faces[0], (face) => {
    if (face && isTextFontAvailable(face)) applyTextFontChange(targets, { face });
  });
  faceSelect.dataset.fontFaceSelect = '1';
  appendInspectorItem(wrap, 'text', fieldRow(t('field.fontFamily'), faceSelect), { fullWidth: true });
  if (faces.some((face) => !isTextFontAvailable(face))) {
    const note = document.createElement('div');
    note.className = 'note';
    note.textContent = t('field.fontUnavailablePreview');
    appendInspectorItem(wrap, 'text', note, { fullWidth: true });
  }
  const styles = targets.map(getTextFieldFontStyle);
  const mixedStyle = styles.some((style) => style !== styles[0]);
  const styleOptions = [
    { value: 'normal', label: t('field.fontRegular') },
    { value: 'bold', label: t('field.fontBold') },
    { value: 'italic', label: t('field.fontItalic') },
    { value: 'bold italic', label: t('field.fontBoldItalic') },
  ];
  if (mixedStyle) styleOptions.unshift({ value: '', label: t('common.mixed') });
  appendInspectorItem(wrap, 'text', fieldRow(t('field.fontStyle'), createMaterialSelect(
    styleOptions, mixedStyle ? '' : styles[0], (style) => {
      if (style) applyTextFontChange(targets, { bold: style.includes('bold'), italic: style.includes('italic') });
    }
  )), { fullWidth: true });
}

const INSPECTOR_PROPERTY_SECTION_ORDER = ["basic", "geometry", "content", "text", "datamatrix", "barcodeFeatures"];
const INSPECTOR_SECTION_STORAGE_KEY = "glyphXml.inspectorSectionsCollapsed";
let inspectorSectionPreferences = null;

function getInspectorSectionPreferences() {
  if (inspectorSectionPreferences) return inspectorSectionPreferences;
  try {
    const stored = JSON.parse(window.localStorage?.getItem(INSPECTOR_SECTION_STORAGE_KEY) || "{}");
    inspectorSectionPreferences = new Map(Object.entries(stored || {}).filter(([, value]) => typeof value === "boolean"));
  } catch {
    inspectorSectionPreferences = new Map();
  }
  return inspectorSectionPreferences;
}

function setInspectorSectionExpanded(section, expanded, persist = true) {
  const toggle = section.querySelector(".inspectorSection__toggle");
  const body = section.querySelector(".inspectorSection__body");
  const title = section.querySelector(".inspectorSection__title");
  if (!toggle || !body || !title) return;
  if (!expanded && body.contains(document.activeElement)) toggle.focus({ preventScroll: true });
  if (!expanded && typeof activeCustomSelect !== "undefined" && body.contains(activeCustomSelect?.selectEl)) closeCustomSelect();
  section.classList.toggle("is-collapsed", !expanded);
  toggle.setAttribute("aria-expanded", String(expanded));
  toggle.setAttribute("aria-label", t(expanded ? "inspector.collapseSection" : "inspector.expandSection", { section: title.textContent }));
  body.inert = !expanded;
  body.setAttribute("aria-hidden", String(!expanded));
  if (persist) {
    const preferences = getInspectorSectionPreferences();
    preferences.set(section.dataset.inspectorSectionKey, !expanded);
    try {
      window.localStorage?.setItem(INSPECTOR_SECTION_STORAGE_KEY, JSON.stringify(Object.fromEntries(preferences)));
    } catch {
      // Keep the in-memory preference when browser storage is unavailable.
    }
  }
}

function initializeInspectorSection(section, key) {
  if (section.dataset.inspectorSectionKey) return;
  const title = section.querySelector(":scope > .inspectorSection__title");
  if (!title) return;
  section.dataset.inspectorSectionKey = key;

  const header = document.createElement("div");
  header.className = "inspectorSection__header";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "inspectorSection__toggle";
  const bodyId = `inspector-section-${key}-body`;
  toggle.setAttribute("aria-controls", bodyId);
  const reveal = document.createElement("div");
  reveal.className = "inspectorSection__reveal";
  const body = document.createElement("div");
  body.className = "inspectorSection__body";
  body.id = bodyId;
  Array.from(section.children).filter((child) => child !== title).forEach((child) => body.appendChild(child));
  header.appendChild(title);
  header.appendChild(toggle);
  reveal.appendChild(body);
  section.appendChild(header);
  section.appendChild(reveal);
  toggle.addEventListener("click", () => setInspectorSectionExpanded(section, toggle.getAttribute("aria-expanded") !== "true"));
  const collapsed = getInspectorSectionPreferences().get(key) ?? (section.dataset.inspectorCollapsed === "true");
  setInspectorSectionExpanded(section, !collapsed, false);
}

function initInspectorSections() {
  document.querySelectorAll("#inspectorPanel .inspectorSection").forEach((section) => initializeInspectorSection(section, section.id));
  if (typeof onUiLanguageChange === "function") {
    onUiLanguageChange(() => {
      document.querySelectorAll("#inspectorPanel .inspectorSection[data-inspector-section-key]").forEach((section) => {
        setInspectorSectionExpanded(section, !section.classList.contains("is-collapsed"), false);
      });
    });
  }
}

function markInspectorItem(element, group, options = {}) {
  if (!element) return element;
  element.dataset.inspectorGroup = group;
  if (options.fullWidth) element.classList.add("fieldRow--fullWidth");
  return element;
}

function appendInspectorItem(container, group, element, options = {}) {
  container.appendChild(markInspectorItem(element, group, options));
  return element;
}

function buildInspectorSections(...propertyGroups) {
  const itemsBySection = new Map();
  propertyGroups.filter(Boolean).forEach((group) => {
    Array.from(group.children).forEach((item) => {
      const sectionName = item.dataset.inspectorGroup || "basic";
      if (!itemsBySection.has(sectionName)) itemsBySection.set(sectionName, []);
      itemsBySection.get(sectionName).push(item);
    });
  });

  const sectionList = document.createElement("div");
  sectionList.className = "inspectorSectionList";
  const sectionNames = [
    ...INSPECTOR_PROPERTY_SECTION_ORDER,
    ...Array.from(itemsBySection.keys()).filter((name) => !INSPECTOR_PROPERTY_SECTION_ORDER.includes(name))
  ];

  sectionNames.forEach((sectionName) => {
    const items = itemsBySection.get(sectionName);
    if (!items?.length) return;

    const section = document.createElement("section");
    section.className = `inspectorSection inspectorSection--${sectionName}`;

    const title = document.createElement("div");
    title.className = "inspectorSection__title";
    title.textContent = t(`inspector.section.${sectionName}`);

    const grid = document.createElement("div");
    grid.className = "inspectorSection__grid";
    items.forEach((item) => grid.appendChild(item));

    section.appendChild(title);
    section.appendChild(grid);
    initializeInspectorSection(section, `object-${sectionName}`);
    sectionList.appendChild(section);
  });

  return sectionList;
}

function buildObjectInspectorProps(field, geometryInputs) {
  const typeProps = field.fldType === "ComplexText" ? buildTextBlockProps(field)
    : typeof isGraphicField === "function" && isGraphicField(field) ? buildGraphicProps(field)
    : field.barcode?.qr ? buildQrProps(field)
    : field.barcode?.code128 ? buildCode128Props(field)
    : field.fldType === "Barcode" && field.barcode?.dataMatrix
    ? buildBarcodeProps(field)
    : buildTextLikeProps(field);
  return buildInspectorSections(buildCommonProps(field, geometryInputs), typeProps);
}

function focusTemplateInspectionIssue(issue) {
  if (issue?.subImage || issue?.code === "name") return false;
  const field = state.fieldByName.get(issue?.field);
  if (!state.xmlDoc || !field) return false;

  if (elInspectorPanel?.dataset.collapsed === "true") setInspectorCollapsed(false);
  selectField(field.name);
  if (!field._konva && shouldRenderFieldOnCanvas(field)) renderObjects();
  renderUI();

  const sectionName = issue.code === "bounds" || issue.code === "overlap" ? "geometry"
    : field.barcode?.dataMatrix ? "datamatrix" : "content";
  const section = elPropsPanel.querySelector(`.inspectorSection--${sectionName}`);
  if (section) setInspectorSectionExpanded(section, true, false);
  requestAnimationFrame(() => {
    if (state.fieldByName.get(field.name) !== field || state.selectedName !== field.name) return;
    centerOnField(field);
    if (section?.getClientRects().length) section.scrollIntoView({ block: "nearest" });
  });
  return true;
}

globalThis.focusTemplateInspectionIssue = focusTemplateInspectionIssue;

function buildMultiSelectionInspectorProps(fields, geometryInputs) {
  const wrap = document.createElement("div");
  wrap.className = "inspectorActionList";
  wrap.appendChild(buildInspectorSections(buildMultiSelectionProps(fields, geometryInputs)));

  const hasPrinted = fields.some((field) => field.printed);
  const printButton = document.createElement("button");
  printButton.id = "btnToggleSelectionPrint";
  printButton.type = "button";
  printButton.className = "btn btn--ghost btn--wide inspectorAction__button inspectorAction__button--compact";

  const printIcon = document.createElement("img");
  printIcon.className = "buttonIcon";
  printIcon.src = hasPrinted ? "/resourses/Icons/visibility_off_24dp.svg" : "/resourses/Icons/visibility_24dp.svg";
  printIcon.alt = "";
  const printLabel = document.createElement("span");
  printLabel.textContent = t(hasPrinted ? "object.disablePrinting" : "object.enablePrinting");
  printButton.appendChild(printIcon);
  printButton.appendChild(printLabel);
  printButton.addEventListener("click", () => {
    const wasFocused = document.activeElement === printButton;
    if (toggleSelectedFieldsPrintOutput() && wasFocused) {
      $("btnToggleSelectionPrint")?.focus({ preventScroll: true });
    }
  });
  wrap.appendChild(printButton);

  const deleteButton = document.createElement("button");
  deleteButton.id = "btnDeleteSelection";
  deleteButton.type = "button";
  deleteButton.className = "btn btn--ghost btn--danger btn--wide inspectorAction__button inspectorAction__button--compact";

  const icon = document.createElement("span");
  icon.className = "inspectorMenuItem__icon inspectorMenuItem__icon--delete";
  icon.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  label.textContent = t("object.deleteMultiple", { count: fields.length });
  deleteButton.appendChild(icon);
  deleteButton.appendChild(label);
  deleteButton.addEventListener("click", deleteSelected);
  wrap.appendChild(deleteButton);
  return wrap;
}

function buildMultiSelectionProps(fields, geometryInputs) {
  const wrap = document.createElement("div");
  wrap.className = "form";

  const fontFields = fields.filter(supportsFontSizeEditing);
  const { x, y, w, h } = getMultiSelectionGeometryInternal(fields);
  for (const [key, label, value] of [
    ["xInput", "field.x", x],
    ["yInput", "field.y", y],
    ["widthInput", "field.width", w],
    ["heightInput", "field.height", h]
  ]) {
    const input = inputText(internalToMm(value), () => {}, { readOnly: true });
    input.classList.add("inspectorPreviewValue");
    if (geometryInputs) geometryInputs[key] = input;
    appendInspectorItem(wrap, "geometry", fieldRow(t(label), input));
  }

  const firstRotation = normalizeOrientation(fields[0]?.orientation);
  const hasMixedRotation = fields.some((field) => normalizeOrientation(field.orientation) !== firstRotation);

  appendInspectorItem(wrap, "geometry", fieldRow(t("field.rotation"), selectOrientation(firstRotation, (nextRotation) => {
    pushHistory();
    if (!applyMultiFieldRotation(fields, nextRotation, hasMixedRotation, firstRotation)) return;
    renderObjects();
    renderUI();
    renderSelectionPanels();
  }, { mixed: hasMixedRotation })), { fullWidth: true });

  if (fontFields.length) {
    appendTextFontControls(wrap, fontFields);
    const fontInputs = document.createElement("div");
    fontInputs.className = "inspectorSection__grid inspectorSection__grid--twoColumns";
    fontInputs.appendChild(fieldRow(t("field.fontSize"), createMultiFontSizeInput(fontFields)));
    fontInputs.appendChild(fieldRow(t("field.xMag"), createMultiXMagInput(fontFields)));
    appendInspectorItem(wrap, "text", fontInputs, { fullWidth: true });
  }

  return wrap;
}

function getInspectorFieldModel(field) {
  const type = field?.fldType;
  const matrix = type === "Barcode" && Boolean(field?.barcode?.dataMatrix);
  const date = type === "DateText" || type === "OffsetDateText";
  const time = type === "TimeText";
  return { matrix, maxCharacters: !matrix && !date && !time, fixed: type === "FixedText",
    counter: type === "CounterText", dynamic: date || time || type === "CounterText", dateTime: date || time,
    date, time, offset: type === "OffsetDateText", dateType: type === "OffsetDateText" ? "calculated" : "current" };
}

function getInspectorDateTypeEdit(field, value) {
  const type = value === "calculated" ? "OffsetDateText" : "DateText";
  return { type, changed: field.fldType !== type, offset: type === "OffsetDateText" };
}

function normalizeInspectorNumericEdit(value, kind, min = null, max = null) {
  if (kind === "dimension") return Math.max(1, value);
  if (kind === "xMag") return clamp(min, max, Math.round(value));
  if (kind === "counterValue") return String(Math.max(0, Math.round(value)));
  if (kind === "quietMargin") return Math.max(0, Math.round(value));
  return Math.max(1, Math.round(value));
}

function getFieldMaxCharacters(field) {
  const value = field.data?.maxChars;
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

function applyTextValueMaxCharacters(input, field) {
  const limit = getFieldMaxCharacters(field);
  if (limit != null && limit <= MAX_CIFF_CHARACTERS) input.maxLength = limit;
  else input.removeAttribute("maxlength");
}

let pendingMaxCharactersRefresh = null;

function scheduleMaxCharactersPreviewRefresh(reveal) {
  const request = { tabId: getActiveTemplateTab()?.id, document: state.xmlDoc };
  pendingMaxCharactersRefresh = request;
  const refresh = () => {
    if (pendingMaxCharactersRefresh !== request) return;
    pendingMaxCharactersRefresh = null;
    const sameTemplate = request.tabId == null ? state.xmlDoc === request.document : getActiveTemplateTab()?.id === request.tabId;
    if (sameTemplate) scheduleNativeTextPreviewRefresh();
  };
  requestAnimationFrame(() => {
    if (pendingMaxCharactersRefresh !== request) return;
    const transition = reveal.getAnimations().find(animation => animation.transitionProperty === "height");
    if (transition) transition.finished.then(refresh, refresh);
    else refresh();
  });
}

function buildMaxCharactersControl(field) {
  const currentLimit = getFieldMaxCharacters(field);
  const paddedText = field.fldType === "FixedText" && field.data.fixedLen && String(field.data.staticAttr) === "0";
  // Fixed-length data can be padded all the way to the limit before native text measurement.
  const max = paddedText ? MAX_MEASURED_TEXT_CHARACTERS : MAX_CIFF_CHARACTERS;
  const defaultLimit = 32;
  const previous = field.data.previousMaxChars;
  const initialValue = currentLimit ?? (Number.isSafeInteger(previous) && previous > 0 && previous <= max ? previous : defaultLimit);

  const commit = (limit) => {
    const target = state.fieldByName.get(field.name);
    if (!target) return;
    const previousLimit = getFieldMaxCharacters(target);
    if (previousLimit === limit) return;
    const affectsPadding = paddedText && (target.data.dataType == null || Number(target.data.dataType) === 0);
    const previewOptions = { fieldByName: new Map() };
    const previousText = affectsPadding && (previousLimit ?? 0) <= max ? makePreviewText(target, undefined, previewOptions) : null;
    pushHistory();
    if (limit == null) target.data.previousMaxChars = previousLimit;
    target.data.maxChars = limit;

    const valueInput = elPropsPanel.querySelector("[data-field-value-input='1']");
    if (valueInput?.dataset.fieldName === target.name) applyTextValueMaxCharacters(valueInput, target);
    if (!target.printed && elHiddenFieldsEditorModal?.getAttribute("aria-hidden") === "false") renderHiddenEditor();
    if (affectsPadding && previousText !== makePreviewText(target, undefined, previewOptions)) {
      if (globalThis.glyphFonts?.render) target._nativeTextGeometryDirty = true;
      synchronizeDependentDataMatrices(target.name);
      scheduleMaxCharactersPreviewRefresh(reveal);
    }
  };

  const row = document.createElement("div");
  row.className = "inspectorMaxCharacters";
  const card = document.createElement("div");
  card.className = "inspectorSwitchCard";
  const reveal = document.createElement("div");
  reveal.className = "inspectorMaxCharacters__reveal";
  reveal.id = "inspectorMaxCharactersValue";
  const number = inputMaxCharacters(initialValue, commit, max);
  number.classList.add("inspectorMaxCharacters__input");
  number.setAttribute("aria-label", t("field.maxCharactersValue"));
  reveal.appendChild(number);
  scheduleEnhanceNumberControl(number);

  const syncVisibility = (enabled) => {
    number.disabled = !enabled;
    syncCustomNumberControl(number);
    reveal.setAttribute("aria-hidden", String(!enabled));
  };
  const toggle = inputCheckbox(currentLimit != null, (enabled) => {
    syncVisibility(enabled);
    if (enabled) {
      if (Number(number.value) > max) number.value = String(defaultLimit);
      number.dispatchEvent(new Event("change"));
    } else {
      commit(null);
    }
    const transition = reveal.getAnimations().find(animation => animation.transitionProperty === "height");
    if (transition) {
      // Capturing the tab serializes its undo history and writes it to localStorage.
      const remaining = transition.effect.getComputedTiming().endTime - (transition.currentTime ?? 0);
      schedulePersistActiveTemplateTab(remaining);
    }
  }, { label: t("field.maxCharacters"), ariaLabel: t("field.maxCharactersToggle") });
  toggle.classList.add("inspectorSwitch");
  const checkbox = toggle.querySelector("input");
  checkbox.setAttribute("role", "switch");
  checkbox.setAttribute("aria-controls", reveal.id);
  card.appendChild(toggle);
  row.appendChild(card);
  row.appendChild(reveal);
  syncVisibility(currentLimit != null);
  return row;
}

function buildCommonProps(f, geometryInputs) {
  const wrap = document.createElement("div");
  wrap.className = "form";
  const model = getInspectorFieldModel(f);

  appendInspectorItem(wrap, "basic", fieldRow(t("field.name"), createFieldNameInput(f)), { fullWidth: true });
  if (!model.matrix && !f.barcode?.code128 && !f.barcode?.qr) {
    if (f.fldType !== "ComplexText" && model.maxCharacters && !(typeof isGraphicField === "function" && isGraphicField(f))) {
      appendInspectorItem(wrap, "basic", buildMaxCharactersControl(f), { fullWidth: true });
    }
    if (model.fixed) {
      appendInspectorItem(wrap, "basic", fieldRow(t("field.type"), buildFixedTextEntryModeSelect(f)), { fullWidth: true });
    }
  }

  const xInput = inputNumber(internalToMm(f.geom.x), (v) => {
    pushHistory();
    setFieldPositionInternal(f, mmToInternal(v), f.geom.y);
    renderAll();
  });
  const yInput = inputNumber(internalToMm(f.geom.y), (v) => {
    pushHistory();
    setFieldPositionInternal(f, f.geom.x, mmToInternal(v));
    renderAll();
  });
  appendInspectorItem(wrap, "geometry", fieldRow(t("field.x"), xInput));
  appendInspectorItem(wrap, "geometry", fieldRow(t("field.y"), yInput));
  const widthInput = f.barcode?.code128 || f.barcode?.qr ? inputText(internalToMm(f.geom.w), () => {}, { disabled: true }) : inputNumber(internalToMm(f.geom.w), (v) => {
    pushHistory();
    f.geom.w = normalizeInspectorNumericEdit(mmToInternal(v), "dimension");
    if (f.fldType === "ComplexText" && f.block) f.block.width = f.geom.w;
    constrainCurrentFieldPositionsInternal([f], { forceFreshTextBounds: true });
    renderAll();
  }, { min: 0.01 });
  appendInspectorItem(wrap, "geometry", fieldRow(t("field.width"), widthInput));
  const bars = f.barcode?.code128;
  const barHeight = bars ? (f.barcode.bcH ?? f.geom.h) : f.geom.h;
  const heightInput = f.barcode?.qr ? inputText(internalToMm(barHeight), () => {}, { disabled: true }) : inputNumber(internalToMm(barHeight), (v) => {
    const height = normalizeInspectorNumericEdit(mmToInternal(v), "dimension");
    if (bars && height === barHeight) return;
    pushHistory();
    if (bars) {
      Object.assign(f.geom, measureCode128Field(f, makePreviewText(f), { ...f.barcode, bcH: height }));
      f.barcode.bcH = height;
      if (state.subImage) state.subImage.usedSizeDirty = true;
    } else {
      f.geom.h = height;
    }
    if (f.fldType === "ComplexText" && f.block) f.block.height = f.geom.h;
    constrainCurrentFieldPositionsInternal([f], { forceFreshTextBounds: true });
    renderAll();
  }, bars ? { min: 0.01, max: 21474836.47 } : { min: 0.01 });
  if (geometryInputs) Object.assign(geometryInputs, { xInput, yInput, widthInput, heightInput });
  appendInspectorItem(wrap, "geometry", fieldRow(t(bars ? "code128.barHeight" : "field.height"), heightInput));
  appendInspectorItem(wrap, "geometry", fieldRow(t("field.rotation"), selectOrientation(f.orientation, (v) => {
    pushHistory();
    f.orientation = v;
    if (bars) {
      Object.assign(f.geom, measureCode128Field(f, makePreviewText(f)));
      if (state.subImage) state.subImage.usedSizeDirty = true;
    }
    constrainCurrentFieldPositionsInternal([f]);
    renderAll();
  })), { fullWidth: true });
  return wrap;
}

function createFieldNameInput(field) {
  let input = null;
  input = inputText(field.name, (value) => renameField(field, value, input));
  return input;
}

function buildFixedTextEntryModeSelect(field) {
  const currentMode = getTextEntryMode(field);
  return createMaterialSelect([
    { value: "fixed", label: t("field.fixedText") },
    { value: "user", label: t("field.userEnteredText") }
  ], currentMode, (nextValue) => {
    pushHistory();
    applyFixedTextEntryMode(field, nextValue);
    renderAll();
  });
}

function applyFixedTextEntryMode(field, nextModeRaw) {
  if (!field || field.fldType !== "FixedText") return;
  const nextMode = nextModeRaw === "user" ? "user" : "fixed";
  const currentValue = getStoredTextFieldValue(field);

  field.data.textEntryMode = nextMode;
  field.data.hasVarText = nextMode === "user";
  const maxChars = Number(field.data.maxChars);
  field.data.fixedLen = nextMode === "user" && field.data.maxChars != null && Number.isSafeInteger(maxChars) && maxChars >= 0;
  field.data.defaultValue = currentValue;
  field.calcData = currentValue;

  if (nextMode === "user") {
    field.data.staticAttr = "0";
    field.data.userEnterData = currentValue;
    synchronizeDependentDataMatrices(field.name);
    return;
  }

  field.data.staticAttr = null;
  field.data.userEnterData = "";
  field.data.mask = "";
  synchronizeDependentDataMatrices(field.name);
}

function setEditableTextFieldValue(field, nextValueRaw) {
  if (!field) return;
  const nextValue = String(nextValueRaw ?? "");

  if (field.fldType !== "FixedText") {
    field.data.userEnterData = nextValue;
    field.data.defaultValue = field.data.defaultValue || nextValue;
    field.calcData = nextValue;
    synchronizeDependentDataMatrices(field.name);
    return;
  }

  field.data.defaultValue = nextValue;
  field.calcData = nextValue;

  if (isUserEnteredTextField(field)) {
    field.data.textEntryMode = "user";
    field.data.hasVarText = true;
    field.data.staticAttr = "0";
    field.data.userEnterData = nextValue;
    synchronizeDependentDataMatrices(field.name);
    return;
  }

  field.data.textEntryMode = "fixed";
  field.data.hasVarText = false;
  field.data.staticAttr = null;
  field.data.userEnterData = "";
  synchronizeDependentDataMatrices(field.name);
}

function synchronizeDependentDataMatrices(sourceName = null) {
  state.fields.forEach((candidate) => {
    if (sourceName && linkedBarcodeUsesSource(candidate, sourceName)) {
      synchronizeLinkedBarcodeValue(candidate);
    }
    const dm = candidate.barcode?.dataMatrix;
    if (!dm) return;
    if (sourceName && !dm.segments.some((segment) => segment.srcField === sourceName)) return;
    synchronizeDataMatrixEditorState(candidate);
  });
}

function synchronizeLinkedBarcodeValue(field) {
  if (field.data.hasMultipleDataObjects && !Array.isArray(field.data.code128Segments)) return;
  const value = makePreviewText(field);
  if (field.calcData === value) return;
  field.calcData = field.data.defaultValue = value;
  if (field.barcode.qr) {
    if (Number(field.barcode.qr.version) !== 0) return;
    const art = buildQrArtwork(value, field.barcode);
    if (!art) return;
    field.geom.w = field.geom.h = field.barcode.bcH = getQrFieldSizeInternal(field.barcode, art.size);
  } else Object.assign(field.geom, measureCode128Field(field, value));
  if (state.subImage) state.subImage.usedSizeDirty = true;
}

function setSingleBarcodeSource(field, sourceName, value) {
  if (Array.isArray(field.data.code128Segments)) {
    const { sourceObjectIndex } = field.data.code128Segments[0];
    field.data.code128Segments = [{ index: 0, sourceObjectIndex, dataType: sourceName ? 5 : 0,
      srcField: sourceName || null, defaultValue: value, startChar: null, noOfChars: null, selectMode: null }];
    field.data.code128StructureDirty = true;
    field.data.hasMultipleDataObjects = false;
  }
  Object.assign(field.data, {
    dataType: sourceName ? 5 : 0, srcField: sourceName || null,
    startChar: null, noOfChars: null, selectMode: null, defaultValue: value
  });
  field.calcData = value;
}

function setCode128SourceSegments(field, segments, value) {
  if (!segments.length) {
    setSingleBarcodeSource(field, null, value);
    return;
  }
  Object.assign(field.data, {
    code128Segments: segments.map((segment, index) => ({ ...segment, index })),
    code128StructureDirty: true,
    hasMultipleDataObjects: segments.length > 1,
    dataType: 5, srcField: segments[0].srcField, defaultValue: value
  });
  field.calcData = value;
}

function removeDeletedCode128Sources(field, removed) {
  const segments = getCode128SourceSegments(field);
  const remaining = segments.filter(segment => !removed.has(segment.srcField));
  if (remaining.length === segments.length) return;
  setCode128SourceSegments(field, remaining, makePreviewText(field));
  if (remaining.length) synchronizeLinkedBarcodeValue(field);
}

function beginInspectorSwitchMotion(attribute) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;

  // The inspector rebuild replaces the switch nodes. Read their visible state first.
  const readStyle = element => {
    const { backgroundColor, transform } = getComputedStyle(element);
    return { backgroundColor, transform };
  };
  const parts = [".checkboxField__switch", ".checkboxField__handle"];
  const previous = Array.from(elPropsPanel.querySelectorAll(`[${attribute}]`)).flatMap(label =>
    parts.map(part => ({
      selector: `[${attribute}="${label.getAttribute(attribute)}"] ${part}`,
      style: readStyle(label.querySelector(part))
    }))
  );
  return () => {
    for (const { selector, style } of previous) {
      const element = elPropsPanel.querySelector(selector);
      if (!element) continue;
      const nextStyle = readStyle(element);
      if (style.backgroundColor === nextStyle.backgroundColor && style.transform === nextStyle.transform) continue;
      element.animate([style, nextStyle], { duration: 160, easing: "cubic-bezier(.2, 0, 0, 1)" });
    }
  };
}

function appendCode128FeatureControls(wrap, field, value, finish) {
  const { barcode } = field;
  const code = barcode.code128;
  const hasBox = Boolean(Number(code.bearerBox));
  const hasBars = !hasBox && Boolean(Number(code.bearerBars));
  const hasGauges = Boolean(Number(code.hGauge));
  const hasDecoration = hasBars || hasBox || hasGauges;
  const captionVisible = Boolean(Number(code.hr?.displayed));
  const barHeightWithCaption = getCode128BarHeightWithCaption(field);
  const features = document.createElement("div");
  features.className = "inspectorSwitchCard";
  const caption = document.createElement("div");
  caption.className = "inspectorSwitchCard";
  const addSwitch = (card, name, checked, disabled = false) => {
    const label = inputCheckbox(checked, enabled => {
      if (disabled || checked === enabled) return;

      const flag = Number(enabled);
      const nextCode = { ...code };
      const nextBarcode = { ...barcode, code128: nextCode };
      const togglesCaption = name === "displayText";
      if (togglesCaption) {
        nextCode.hr = { ...code.hr, displayed: flag };
        nextBarcode.bcH = enabled ? barHeightWithCaption : field.geom.h;
      } else if (name === "quietMargin") nextBarcode.quietMargin = flag;
      else nextCode[name] = flag;

      if (name === "bearerBars" && Number(code.bearerBox)) nextCode.bearerBox = 0;
      if (name === "bearerBox" && Number(code.bearerBars)) nextCode.bearerBars = 0;
      const changesDecoration = name === "bearerBars" || name === "bearerBox" || name === "hGauge";
      // Preserve imported quiet margins until a decoration is edited.
      if (changesDecoration && !Number(nextBarcode.quietMargin ?? 1)) {
        nextBarcode.quietMargin = 1;
      }

      const geometry = togglesCaption ? null : measureCode128Field(field, value, nextBarcode);
      const restoreFocus = input === document.activeElement;
      const animateSwitches = beginInspectorSwitchMotion("data-code128-feature");
      pushHistory();
      field.barcode = nextBarcode;
      if (geometry) finish(geometry);
      else renderAll();
      animateSwitches?.();
      if (restoreFocus) {
        elPropsPanel.querySelector(`[data-code128-feature="${name}"] input`)?.focus({ preventScroll: true });
      }
    }, { label: t(`code128.${name}`), disabled });
    label.classList.add("inspectorSwitch");
    label.dataset.code128Feature = name;
    const input = label.querySelector("input");
    input.setAttribute("role", "switch");
    appendInspectorItem(card, "barcodeFeatures", label, { fullWidth: true });
  };

  appendInspectorItem(wrap, "barcodeFeatures", caption, { fullWidth: true });
  addSwitch(caption, "displayText", captionVisible, !captionVisible && barHeightWithCaption === null);
  const automatic = document.createElement("dl");
  automatic.className = "code128Automatic";
  const term = document.createElement("dt");
  term.textContent = t("code128.checkDigit");
  const setting = document.createElement("dd");
  setting.textContent = t("code128.automatic");
  automatic.appendChild(term);
  automatic.appendChild(setting);
  appendInspectorItem(wrap, "barcodeFeatures", automatic, { fullWidth: true });
  appendInspectorItem(wrap, "barcodeFeatures", features, { fullWidth: true });
  addSwitch(features, "bearerBars", hasBars, hasBox);
  addSwitch(features, "bearerBox", hasBox, hasBars);
  addSwitch(features, "hGauge", hasGauges);
  addSwitch(features, "quietMargin", hasDecoration || Boolean(Number(barcode.quietMargin ?? 1)), hasDecoration);
}

function buildQrProps(field) {
  const wrap = document.createElement("div");
  wrap.className = "form";
  const barcode = field.barcode, qr = barcode.qr, data = field.data;
  const value = makePreviewText(field);
  const editable = !data.hasMultipleDataObjects && !data.srcField && !data.srcData && !data.encryption &&
    !data.hasVarText && !data.fixedLen && !data.mask && !data.referenceAttr && !Number(data.parseAttr) && Number(data.dataType) === 0;
  const commit = (name, next) => {
    const text = name === "value" ? next : value;
    const nextBarcode = name === "quietMargin" ? { ...barcode, quietMargin: next }
      : name === "value" ? barcode : { ...barcode, qr: { ...qr, [name]: next } };
    const art = text.length && !/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(text) && buildQrArtwork(text, nextBarcode);
    if (!art) return false;

    pushHistory();
    field.barcode = nextBarcode;
    if (name === "value") field.calcData = data.defaultValue = text;
    const side = getQrFieldSizeInternal(nextBarcode, art.size);
    if (name === "version" || name === "moduleSize" || name === "quietMargin" || Number(qr.version) === 0) {
      if (field.geom.w !== side || field.geom.h !== side) {
        // The QR property page updates its own settings. The barcode Height
        // property (BcH) is independent and is assigned by canvas Resize.
        field.geom.w = field.geom.h = side;
        if (state.subImage) state.subImage.usedSizeDirty = true;
        constrainCurrentFieldPositionsInternal([field]);
      }
    }
    renderAll();
    return true;
  };
  const focusControl = name => {
    const selector = `[data-qr-control="${name}"]`;
    const control = elPropsPanel.querySelector(name === "errorLevel" ? `${selector} input:checked` : selector);
    if (control?.tagName === "SELECT") enhanceSelectControl(control);
    (control?._customSelectButton || control)?.focus({ preventScroll: true });
  };
  const input = inputText(value, next => {
    if (!editable || next === value) return;
    if (!commit("value", next)) {
      input.setCustomValidity(t("qr.invalid"));
      input.reportValidity();
    }
  }, { readOnly: !editable });
  input.dataset.qrControl = "value";
  input.addEventListener("input", () => input.setCustomValidity(""));
  appendInspectorItem(wrap, "content", fieldRow(t("field.value"), input), { fullWidth: true });

  const addSelect = (name, label, options, current = qr[name]) => {
    if (!options.some(option => option.value === current)) options.unshift({ value: current, label: String(current) });
    const select = createMaterialSelect(options, current, selected => {
      if (Number(selected) === current) return;
      if (commit(name, Number(selected))) focusControl(name);
      else {
        select.value = String(current);
        syncCustomSelectControl(select);
        openNotificationModal(t("qr.invalid"), undefined, { onClose: () => focusControl(name) });
      }
    }, { navigateOptions: true });
    select.dataset.qrControl = name;
    appendInspectorItem(wrap, "barcodeFeatures", fieldRow(t(label), select), { fullWidth: true });
  };
  const versions = [{ value: 0, label: t("qr.auto") }];
  for (let version = 1; version <= 40; version++) {
    const side = 17 + 4 * version;
    versions.push({ value: version, label: `${side} × ${side}` });
  }
  addSelect("version", "qr.version", versions);
  const modules = DATA_MATRIX_MODULE_SIZES.map(mm => ({ value: Math.round(mm * 100), label: mm.toFixed(2) }));
  const selectedModule = getQrModuleMenuValue(qr.moduleSize, getNativeTextRenderResolution().xRes);
  if (!modules.some(option => option.value === selectedModule)) {
    modules.push({ value: selectedModule, label: (selectedModule / 100).toFixed(2) });
    modules.sort((a, b) => a.value - b.value);
  }
  addSelect("moduleSize", "qr.moduleSize", modules, selectedModule);
  const correction = document.createElement("div");
  correction.className = "snLengthSelector inspectorSegmentedSelector qrCorrectionSelector";
  correction.dataset.qrControl = "errorLevel";
  correction.setAttribute("role", "radiogroup");
  const currentLevel = qr.errorLevel ?? 1;
  correction.style.setProperty("--inspector-segment-index", currentLevel);
  ["7%", "15%", "25%", "30%"].forEach((percent, level) => {
    const segment = document.createElement("label");
    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "qrErrorLevel";
    radio.value = String(level);
    radio.checked = level === currentLevel;
    // The mobile inspector enumerates tab stops when trapping focus.
    radio.tabIndex = radio.checked ? 0 : -1;
    radio.setAttribute("aria-label", `${"LMQH"[level]} · ${percent}`);
    radio.addEventListener("change", () => {
      // A successful edit rebuilds the inspector. Continue from the old
      // indicator's visible position, including during a rapid second edit.
      const previousTransform = getComputedStyle(correction, "::before").transform;
      if (commit("errorLevel", level)) {
        animateInspectorSegmentSelection(elPropsPanel.querySelector(".qrCorrectionSelector"), previousTransform);
        focusControl("errorLevel");
      } else {
        correction.querySelector(`input[value="${currentLevel}"]`).checked = true;
        openNotificationModal(t("qr.invalid"), undefined, { onClose: () => focusControl("errorLevel") });
      }
    });
    const label = document.createElement("span");
    label.textContent = percent;
    segment.append(radio, label);
    correction.appendChild(segment);
  });
  appendInspectorItem(wrap, "barcodeFeatures", fieldRow(t("qr.correction"), correction), { fullWidth: true });
  const switches = document.createElement("div");
  switches.className = "inspectorSwitchCard";
  appendInspectorItem(wrap, "barcodeFeatures", switches, { fullWidth: true });
  for (const [name, checked, key] of [
    ["quietMargin", !!Number(barcode.quietMargin ?? 1), "code128.quietMargin"],
    ["mirror", !!Number(qr.mirror), "qr.mirror"]
  ]) {
    const label = inputCheckbox(checked, enabled => {
      const animateSwitches = beginInspectorSwitchMotion("data-qr-switch");
      if (!commit(name, Number(enabled))) {
        toggle.checked = checked;
        openNotificationModal(t("qr.invalid"), undefined, { onClose: () => focusControl(name) });
      } else {
        animateSwitches?.();
        focusControl(name);
      }
    }, { label: t(key) });
    label.classList.add("inspectorSwitch");
    label.dataset.qrSwitch = name;
    const toggle = label.querySelector("input");
    toggle.setAttribute("role", "switch");
    toggle.dataset.qrControl = name;
    appendInspectorItem(switches, "barcodeFeatures", label, { fullWidth: true });
  }
  return wrap;
}

function measureEditableCode128(field, text, moduleWidth = field.barcode.code128.mag ?? 1000) {
  const resolution = getNativeTextRenderResolution();
  const axis = field.orientation === 90 || field.orientation === 270 ? resolution.yRes : resolution.xRes;
  const nextCode = { ...field.barcode.code128, mag: moduleWidth };
  const width = measureCode128Width(text, moduleWidth, field.barcode.quietMargin, axis, nextCode);
  if (!Number.isSafeInteger(width) || width <= 0 || width > 0x7fffffff) return null;
  return measureCode128Field(field, text, { ...field.barcode, code128: nextCode });
}

function finishCode128Edit(field, geometry) {
  Object.assign(field.geom, geometry);
  if (state.subImage) state.subImage.usedSizeDirty = true;
  constrainCurrentFieldPositionsInternal([field]);
  renderAll();
}

function buildCode128Props(field) {
  const wrap = document.createElement("div");
  wrap.className = "form";
  const data = field.data;
  const code = field.barcode.code128;
  const manual = !!Number(code.manualEncoding);
  const editable = canEditCode128Data(field);
  const sourceMode = Number(data.dataType) === 5 || !!data.srcField;
  const value = makePreviewText(field);
  const mag = code.mag ?? 1000;
  const finish = geometry => finishCode128Edit(field, geometry);

  if (editable) {
    const mode = sourceMode ? "source" : "fixed";
    const modeSelect = createMaterialSelect([
      { value: "fixed", label: t("code128.literal") },
      { value: "source", label: t("code128.source") }
    ], mode, selected => {
      if (selected === mode) return;
      pushHistory();
      if (selected === "source") {
        data.dataType = 5;
        openAdvancedEditorModal("code128", field.name);
        return;
      }
      setSingleBarcodeSource(field, null, makePreviewText(field));
      renderAll();
    }, { navigateOptions: true });
    modeSelect.dataset.code128Mode = "1";
    appendInspectorItem(wrap, "basic", fieldRow(t("field.type"), modeSelect), { fullWidth: true });
  }

  if (editable && sourceMode) {
    const action = $("btnOpenDataMatrixEditor").cloneNode(true);
    action.id = "btnOpenCode128Editor";
    action.querySelector("img").src = "/resourses/Icons/barcode_24dp.svg";
    action.querySelector("span").textContent = t("code128.editComposition");
    action.addEventListener("click", () => openAdvancedEditorModal("code128", field.name));
    appendInspectorItem(wrap, "content", action, { fullWidth: true });
  } else {
    const valueInput = inputText(value, next => {
      if (!editable || next === value) return;
      // CIFF XML 1.0 cannot carry these controls in a literal Default value.
      const geometry = /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(next) ? null : measureEditableCode128(field, next);
      if (!geometry) {
        valueInput.setCustomValidity(t("code128.invalid"));
        valueInput.reportValidity();
        return;
      }
      pushHistory();
      field.calcData = data.defaultValue = next;
      if (Array.isArray(data.code128Segments)) data.code128Segments[0].defaultValue = next;
      finish(geometry);
    }, { readOnly: !editable });
    valueInput.dataset.code128Value = "1";
    if (Number.isInteger(data.maxChars) && data.maxChars > 0) valueInput.maxLength = data.maxChars;
    valueInput.addEventListener("input", () => valueInput.setCustomValidity(""));
    appendInspectorItem(wrap, "content", fieldRow(t("field.value"), valueInput), { fullWidth: true });
  }

  appendCode128FeatureControls(wrap, field, value, finish);

  if (manual) {
    const note = document.createElement("div");
    note.className = "note";
    note.textContent = t("code128.manual");
    appendInspectorItem(wrap, "content", note, { fullWidth: true });
    return wrap;
  }
  // CLARiSOFT displays one decimal percent. CIFF stores 25.0% as Mag=250.
  const magnifications = [
    83, 167, 250, 333, 417, 500, 583, 667, 750, 833, 917, 1000, 1083,
    1167, 1250, 1333, 1417, 1500, 1583, 1667, 1750, 1833, 1917, 2000, 2083
  ];
  if (!magnifications.includes(mag)) {
    magnifications.push(mag);
    magnifications.sort((a, b) => a - b);
  }
  const magOptions = magnifications.map(value => ({ value, label: (value / 10).toFixed(1) }));
  const magSelect = createMaterialSelect(magOptions, mag, selected => {
    const moduleWidth = Number(selected);
    if (moduleWidth === mag) return;
    const geometry = measureEditableCode128(field, value, moduleWidth);
    if (!geometry) {
      magSelect.value = String(mag);
      syncCustomSelectControl(magSelect);
      openNotificationModal(t("code128.invalid"));
      return;
    }
    pushHistory();
    code.mag = moduleWidth;
    finish(geometry);
  });
  appendInspectorItem(wrap, "geometry", fieldRow(t("code128.magnification"), magSelect));
  return wrap;
}

function synchronizeDataMatrixEditorState(field, now = new Date()) {
  const changed = synchronizeDataMatrixDerivedState(field, state.fieldByName);
  if (normalizeDataMatrixSymbolSizeValue(field?.barcode?.dataMatrix?.symbolSize) === "Auto") {
    syncDataMatrixGeomToModuleSize(field, now);
  }
  return changed;
}

function isCanvasEditableTextField(field) {
  return field?.fldType === "FixedText";
}

function startCanvasTextFieldValueEditing(field) {
  if (!isCanvasEditableTextField(field)) return false;

  // A double click follows two regular click events, each of which rebuilds
  // the inspector. Select the field first, then resolve the current input.
  selectField(field.name, { additive: false, toggle: false });
  renderUI();

  const valueInput = Array.from(
    elPropsPanel?.querySelectorAll?.("[data-field-value-input='1']") ?? []
  ).find((input) => input.dataset.fieldName === field.name);
  if (!valueInput || valueInput.disabled || valueInput.readOnly) return false;

  const contentSection = valueInput.closest?.(".inspectorSection");
  if (contentSection?.classList.contains("is-collapsed")) setInspectorSectionExpanded(contentSection, true);

  valueInput.focus({ preventScroll: true });
  valueInput.select();
  return true;
}

function createEditableTextFieldValueInput(field, displayValue) {
  let editSessionStarted = false;

  const applyValue = (nextValueRaw) => {
    const target = state.fieldByName.get(field.name);
    if (!target) return false;
    const nextValue = String(nextValueRaw ?? "");
    if (nextValue === String(getStoredTextFieldValue(target))) return false;

    if (!editSessionStarted) {
      pushHistory();
      editSessionStarted = true;
    }

    setEditableTextFieldValue(target, nextValue);
    if (globalThis.glyphFonts?.render) target._nativeTextGeometryDirty = true;
    if (state.subImage) state.subImage.usedSizeDirty = true;
    if (typeof schedulePersistActiveTemplateTab === "function") schedulePersistActiveTemplateTab();
    // Keep the inspector DOM intact so focus, caret position and IME
    // composition survive while Konva and dependent DataMatrices refresh.
    renderObjects();
    renderUI();
    return true;
  };

  const input = inputText(displayValue, (nextValue) => {
    applyValue(nextValue);
    editSessionStarted = false;
  });
  applyTextValueMaxCharacters(input, field);
  input.addEventListener("input", () => applyValue(input.value));
  input.addEventListener("blur", () => {
    editSessionStarted = false;
  });
  return input;
}

function createPanelActionButton(tagName, label, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn btn--small";
  if (tagName === "md-filled-tonal-button") btn.classList.add("btn--tonal");
  else if (tagName === "md-text-button") btn.classList.add("btn--text");
  else if (tagName === "md-outlined-button") btn.classList.add("btn--ghost");
  btn.textContent = label;
  btn.addEventListener("click", onClick);
  return btn;
}

function buildTextLikeProps(f) {
  const wrap = document.createElement("div");
  wrap.className = "form";
  appendTextFontControls(wrap, [f]);

  const displayValue = getFieldDisplayValue(f);
  const model = getInspectorFieldModel(f);

  if (model.dynamic) {
    const preview = inputText(displayValue, () => {}, { readOnly: true });
    preview.classList.add("inspectorPreviewValue");
    preview.dataset.dynamicPreviewValue = "1";
    appendInspectorItem(wrap, "content", fieldRow(t("field.value"), preview), { fullWidth: true });
  } else {
    const valueInput = createEditableTextFieldValueInput(f, displayValue);
    valueInput.dataset.fieldValueInput = "1";
    valueInput.dataset.fieldName = f.name;
    const valueRow = fieldRow(t("field.value"), valueInput);
    appendInspectorItem(wrap, "content", valueRow, { fullWidth: true });
    const valueCount = document.createElement("span");
    valueCount.className = "fieldValueCharacterCount";
    const updateValueCount = () => {
      const count = Array.from(String(valueInput.value ?? "")).length;
      valueCount.textContent = `(${count})`;
      valueCount.setAttribute("aria-label", t("field.characterCount", { count }));
    };
    valueInput.addEventListener("input", updateValueCount);
    valueInput.addEventListener("change", updateValueCount);
    updateValueCount();
    valueRow.querySelector("label")?.appendChild(valueCount);
  }

  if (model.counter) {
    const counter = f.data.counter ?? {};
    const noOfChars = normalizeInspectorNumericEdit(parseCounterNumber(counter.noOfChars, 4) ?? 4, "counterDigits");
    const maxValue = getCounterMaxValue(noOfChars);

    appendInspectorItem(wrap, "content", fieldRow(t("counter.digits"), inputNumber(noOfChars, (v) => {
      applyCounterFieldChange(f, (next) => {
        next.noOfChars = normalizeInspectorNumericEdit(v, "counterDigits");
      });
    }, { step: 1, integer: true, min: 1 })));

    appendInspectorItem(wrap, "content", fieldRow(t("counter.start"), inputNumber(parseCounterNumber(counter.startVal, 1) ?? 1, (v) => {
      applyCounterFieldChange(f, (next) => {
        next.startVal = normalizeInspectorNumericEdit(v, "counterValue");
      });
    }, { step: 1, integer: true, min: 0, max: maxValue })));

    appendInspectorItem(wrap, "content", fieldRow(t("counter.end"), inputNumber(parseCounterNumber(counter.endVal, maxValue) ?? maxValue, (v) => {
      applyCounterFieldChange(f, (next) => {
        next.endVal = normalizeInspectorNumericEdit(v, "counterValue");
      });
    }, { step: 1, integer: true, min: 0, max: maxValue })));

    appendInspectorItem(wrap, "content", fieldRow(t("counter.step"), inputNumber(parseCounterNumber(counter.stepSize, 1) ?? 1, (v) => {
      applyCounterFieldChange(f, (next) => {
        next.stepSize = normalizeInspectorNumericEdit(v, "counterStep");
      });
    }, { step: 1, integer: true, min: 1 })));

    const summary = createInspectorSummary([
      [t("counter.digits"), String(noOfChars)],
      [t("counter.maxValue"), formatCounterValue(maxValue, noOfChars)]
    ]);
    appendInspectorItem(wrap, "content", summary, { fullWidth: true });

    appendInspectorItem(wrap, "text", fieldRow(t("field.fontSize"), inputNumber(getEffectiveTextPitch(f, 10), (v) => {
      pushHistory();
      applyTextPitchChange(f, v);
      refreshFieldCanvasPreview(f);
    }, { step: 1, integer: true, min: 1, live: true })));

    appendInspectorItem(wrap, "text", fieldRow(t("field.xMag"), inputNumber(f.text.xMag ?? 100, (v) => {
      pushHistory();
      f.text.xMag = normalizeInspectorNumericEdit(v, "xMag", X_MAG_MIN, X_MAG_MAX);
      if (globalThis.glyphFonts?.render) f._nativeTextGeometryDirty = true;
      refreshFieldCanvasPreview(f);
    }, { step: 1, integer: true, min: X_MAG_MIN, max: X_MAG_MAX, live: true })));

    return wrap;
  }

  if (model.dateTime) {
    let formatInput;

    if (model.date) {
      const dateTypeValue = model.dateType;
      const dateTypeSelect = createMaterialSelect([
        { value: "current", label: t("field.currentDate") },
        { value: "calculated", label: t("field.calculatedDate") }
      ], dateTypeValue, (nextValue) => {
        const edit = getInspectorDateTypeEdit(f, nextValue);
        if (!edit.changed) return;
        pushHistory();
        f.fldType = edit.type;
        f.data.dataType = guessDataType(edit.type);
        if (edit.offset) ensureCalculatedDateOffset(f);
        renderAll();
      });
      appendInspectorItem(wrap, "content", fieldRow(t("field.dateType"), dateTypeSelect), { fullWidth: true });
    }

    if (model.time) {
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

    appendInspectorItem(wrap, "content", fieldRow(model.time ? t("field.timeFormat") : t("field.dateFormat"), formatInput), { fullWidth: true });

    if (model.time) {
      appendInspectorItem(wrap, "content", fieldRow(t("field.separator"), selectTimeSeparator(getTimeSeparator(f.data.defaultValue || ""), (v) => {
        pushHistory();
        f.data.defaultValue = buildTimeTemplateFormat(getTimeFormatPreset(f.data.defaultValue || ""), v);
        refreshSelectedDynamicFieldPreview();
      })), { fullWidth: true });
    }

    if (model.date) {
      appendInspectorItem(wrap, "content", fieldRow(t("field.separator"), selectDateSeparator(getDateSeparator(f.data.defaultValue || ""), (v) => {
        pushHistory();
        f.data.defaultValue = buildDateTemplateFormat(getDateFormatPreset(f.data.defaultValue || ""), v);
        refreshSelectedDynamicFieldPreview();
      })), { fullWidth: true });
    }

    if (model.offset) {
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
    f.text.xMag = normalizeInspectorNumericEdit(v, "xMag", X_MAG_MIN, X_MAG_MAX);
    if (globalThis.glyphFonts?.render) f._nativeTextGeometryDirty = true;
    refreshFieldCanvasPreview(f);
  }, { step: 1, integer: true, min: X_MAG_MIN, max: X_MAG_MAX, live: true })));

  return wrap;
}

function getFixedDataMatrixSegment(field) {
  const segments = field.barcode?.dataMatrix?.segments;
  if (segments?.length !== 1) return null;
  const [segment] = segments;
  return Number(segment?.dataType ?? 5) === 0 && !segment.srcField && !segment.offsetRef &&
    !segment.hasVarText && String(segment.staticAttr) !== "0" && !segment.encryption ? segment : null;
}

function dataMatrixValueFitsSymbol(value, symbolSize) {
  return buildDataMatrixPreview({ barcode: { dataMatrix: { symbolSize } } },
    undefined, tokenizeDataMatrixValue(value)).ok;
}

function getFixedDataMatrixValueError(value, symbolSize) {
  // The DataMatrix encoder consumes single-byte characters and CIFF uses XML 1.0.
  if (!value || /[\x00-\x08\x0b\x0c\x0e-\x1f\u0100-\uffff]/.test(value)) {
    return t("datamatrix.fixedValueCharacters");
  }
  return dataMatrixValueFitsSymbol(value, symbolSize) ? "" : t("datamatrix.fixedValueCapacity", { size: symbolSize });
}

function finishDataMatrixValueEdit(field, modeChanged = false, now = new Date()) {
  const { w, h } = field.geom;
  synchronizeDataMatrixEditorState(field, now);
  const resized = w !== field.geom.w || h !== field.geom.h;
  if (resized) {
    updateDataMatrixBcHFromSettings(field, null, now);
    constrainCurrentFieldPositionsInternal([field]);
  }
  if (modeChanged || resized) renderAll();
  else refreshCanvasPreviews(now);
}

function buildBarcodeProps(f) {
  const wrap = document.createElement("div");
  wrap.className = "form";
  const dm = f.barcode.dataMatrix;
  const fixedSegment = getFixedDataMatrixSegment(f);
  const mode = fixedSegment ? "fixed" : "source";
  const modeSelect = createMaterialSelect([
    { value: "fixed", label: t("code128.literal") },
    { value: "source", label: t("code128.source") }
  ], mode, selected => {
    if (selected === mode) return;
    if (selected === "source") {
      openAdvancedEditorModal("datamatrix", f.name);
      return;
    }

    const now = new Date();
    const value = resolveCiffCalculatedData(f, now, { fieldByName: state.fieldByName }) ?? "";
    pushHistory();
    dm.segments = [{ index: 0, sourceObjectIndex: null, dataType: 0, srcField: null, defaultValue: value }];
    dm.structureDirty = true;
    dm.appliedProfileId = null;
    dataMatrixProfileSelections.delete(f);
    finishDataMatrixValueEdit(f, true, now);
    focusInspectorBarcodeValue("[data-datamatrix-value]");
  }, { navigateOptions: true });
  modeSelect.dataset.datamatrixMode = "1";
  appendInspectorItem(wrap, "basic", fieldRow(t("field.type"), modeSelect), { fullWidth: true });

  if (fixedSegment) {
    const valueInput = inputText(fixedSegment.defaultValue, next => {
      if (next === fixedSegment.defaultValue) return;
      const error = getFixedDataMatrixValueError(next, dm.symbolSize);
      if (error) {
        valueInput.setCustomValidity(error);
        valueInput.reportValidity();
        return;
      }
      pushHistory();
      fixedSegment.defaultValue = next;
      finishDataMatrixValueEdit(f);
    });
    valueInput.dataset.datamatrixValue = "1";
    valueInput.addEventListener("input", () => valueInput.setCustomValidity(""));
    appendInspectorItem(wrap, "content", fieldRow(t("field.value"), valueInput), { fullWidth: true });
  }

  appendInspectorItem(wrap, "datamatrix", fieldRow(t("datamatrix.quietMargin"), inputNumber(f.barcode.quietMargin ?? 0, (v) => {
    const nextQuietMargin = normalizeInspectorNumericEdit(v, "quietMargin");
    if (f.barcode.quietMargin === nextQuietMargin) return;
    pushHistory();
    f.barcode.quietMargin = nextQuietMargin;
    syncDataMatrixGeomToModuleSize(f);
    constrainCurrentFieldPositionsInternal([f]);
    renderAll();
  })), { fullWidth: true });

  appendInspectorItem(wrap, "datamatrix", fieldRow(t("datamatrix.moduleSize"), selectDataMatrixModuleSize(dm.moduleSize, (v) => {
    pushHistory();
    dm.moduleSize = normalizeDataMatrixModuleSizeValue(v);
    syncDataMatrixGeomToModuleSize(f);
    updateDataMatrixBcHFromSettings(f);
    constrainCurrentFieldPositionsInternal([f]);
    renderAll();
  })));

  const symbolSelect = selectSymbolSize(dm.symbolSize, (v) => {
    const nextSymbolSize = normalizeDataMatrixSymbolSizeValue(v, "22X22");
    if (fixedSegment) {
      if (nextSymbolSize === dm.symbolSize) return;
      if (!dataMatrixValueFitsSymbol(fixedSegment.defaultValue, nextSymbolSize)) {
        symbolSelect.value = dm.symbolSize;
        syncCustomSelectControl(symbolSelect);
        openNotificationModal(t("datamatrix.fixedValueCapacity", { size: nextSymbolSize }));
        return;
      }
      pushHistory();
      dm.symbolSize = nextSymbolSize;
      syncDataMatrixGeomToModuleSize(f);
      updateDataMatrixBcHFromSettings(f);
    } else {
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
    }
    constrainCurrentFieldPositionsInternal([f]);
    renderAll();
  });
  appendInspectorItem(wrap, "datamatrix", fieldRow(t("datamatrix.symbolSize"), symbolSelect));

  return wrap;
}

function getDataMatrixProfileLabel(profileId) {
  const profile = DM_PROFILES[profileId];
  if (!profile) return "";
  return profile.labelKey ? t(profile.labelKey, { gtin: profile.partyCode.gtinFieldName }) : profile.symbolSize;
}

function getDataMatrixProfileErrors(field, profileId) {
  const dm = field?.barcode?.dataMatrix;
  const profile = DM_PROFILES[profileId];
  const errors = validateDmProfile(field, dm?.symbolSize);
  if (!dm || !profile) return errors;
  if (dm.symbolSize !== profile.symbolSize) errors.push(t("datamatrix.profileSizeMismatch", { size: profile.symbolSize }));
  if (profile.partyCode) {
    const { withBoxCounter, gtinFieldName, withWeight } = profile.partyCode;
    const recipe = getPartyCodeComposition(withBoxCounter, gtinFieldName, withWeight);
    if (dm.segments.length !== recipe.requiredSegments.length || recipe.requiredSegments.some((name, index) => dm.segments[index]?.srcField !== name)) {
      errors.push(t("datamatrix.profileSegmentsMismatch"));
    }
    recipe.requiredSegments.forEach((name) => {
      const helper = state.fieldByName.get(name);
      const spec = recipe.helperSpecs[name];
      if (!helper || helper.fldType !== "FixedText" || getTextEntryMode(helper) !== spec.mode
        || helper.data.maxChars !== spec.maxChars || helper.data.fixedLen !== (spec.mode === "user" && spec.maxChars != null)
        || (spec.mode === "fixed" && getStoredTextFieldValue(helper) !== spec.defaultValue)) {
        errors.push(t("datamatrix.profileFieldMismatch", { name }));
      }
    });
  }
  return [...new Set(errors)];
}

function getDataMatrixAppliedProfileId(field) {
  const dm = field?.barcode?.dataMatrix;
  if (!dm) return "";
  if (DM_PROFILES[dm.appliedProfileId]) return dm.appliedProfileId;
  // CIFF has no Glyph profile identifier. Recognize matching saved recipes
  // without adding private tags or changing imported fields.
  const candidates = Object.entries(DM_PROFILES).filter(([, profile]) => profile.symbolSize === dm.symbolSize);
  candidates.sort(([, a], [, b]) => Number(Boolean(b.partyCode)) - Number(Boolean(a.partyCode)));
  return candidates.find(([id]) => getDataMatrixProfileErrors(field, id).length === 0)?.[0] || "";
}

function getDataMatrixProfileOptions() {
  return [
    { value: "", label: t("common.none") },
    ...Object.entries(DM_PROFILES).map(([value, profile]) => ({
      value,
      label: getDataMatrixProfileLabel(value),
      groupLabel: profile.partyCode
        ? t("datamatrix.profilePartyGroup", { gtin: profile.partyCode.gtinFieldName })
        : t("datamatrix.profileDimensions")
    }))
  ];
}

function getDataMatrixSegmentEditPlan(count, action, index = -1, value = undefined) {
  const order = Array.from({ length: count }, (_, i) => i);
  if (action === "add") return { append: { index: count, srcField: null, defaultValue: "", dataType: 5 } };
  if (action === "del") { order.splice(index, 1); return { order }; }
  if (action === "up" && index > 0 && index < count) { [order[index - 1], order[index]] = [order[index], order[index - 1]]; return { order }; }
  if (action === "down" && index >= 0 && index < count - 1) { [order[index + 1], order[index]] = [order[index], order[index + 1]]; return { order }; }
  if (action === "source") return { patch: { srcField: value || null } };
  if (action === "default") return { patch: { defaultValue: value } };
  return {};
}

function applyDataMatrixSegmentEdit(dm, action, index = -1, value = undefined, segment = null) {
  const plan = getDataMatrixSegmentEditPlan(dm.segments.length, action, index, value);
  if (plan.append) dm.segments.push(plan.append);
  if (plan.order) {
    const ordered = plan.order.map(index => dm.segments[index]);
    ordered.forEach((segment, index) => { dm.segments[index] = segment; });
    dm.segments.length = ordered.length;
  }
  if (plan.patch) Object.assign(segment || dm.segments[index], plan.patch);
}

// A pending profile choice belongs to the UI, not to the serialized CIFF model.
const dataMatrixProfileSelections = new WeakMap();

function buildDataMatrixPanel(f) {
  const dm = f.barcode.dataMatrix;
  const appliedProfileId = getDataMatrixAppliedProfileId(f);
  const wrap = document.createElement("div");
  wrap.className = "dmEditor";

  const profileSection = document.createElement("section");
  profileSection.className = "dmEditor__profileSection";
  const profileTitle = document.createElement("h3");
  profileTitle.className = "dmEditor__sectionTitle";
  profileTitle.textContent = t("datamatrix.profile");
  const profileRow = document.createElement("div");
  profileRow.className = "dmEditor__profileRow";

  const selectedProfileId = dataMatrixProfileSelections.has(f) ? dataMatrixProfileSelections.get(f) : appliedProfileId;
  const profileSelect = createMaterialSelect(getDataMatrixProfileOptions(), selectedProfileId, (value) => {
    dataMatrixProfileSelections.set(f, value);
  });
  profileSelect.setAttribute("aria-label", t("datamatrix.profile"));
  profileRow.appendChild(profileSelect);

  const applyBtn = createPanelActionButton("md-filled-tonal-button", t("datamatrix.applyShort"), () => {
    const p = profileSelect.value;
    if (!p) return;
    const historySnapshot = snapshotState();
    if (!applyDataMatrixProfileSettings(f, p)) return;
    dm.appliedProfileId = p;
    dataMatrixProfileSelections.delete(f);
    pushHistory(false, historySnapshot);
    constrainCurrentFieldPositionsInternal([f]);
    renderAll();
  });
  applyBtn.classList.add("dmEditor__applyButton");
  applyBtn.setAttribute("aria-label", t("datamatrix.applyProfile"));
  profileRow.appendChild(applyBtn);
  profileSection.appendChild(profileTitle);
  profileSection.appendChild(profileRow);
  wrap.appendChild(profileSection);

  const val = getDataMatrixProfileErrors(f, appliedProfileId);
  const status = document.createElement("div");
  status.className = `dmValidationStatus dmValidationStatus--${val.length ? "error" : "ok"}`;
  status.setAttribute("role", "status");
  const statusIcon = document.createElement("span");
  statusIcon.className = "dmValidationStatus__icon";
  statusIcon.setAttribute("aria-hidden", "true");
  statusIcon.textContent = val.length ? "!" : "";
  const vbody = document.createElement("div");
  vbody.className = "dmValidationStatus__message";
  const profileLabel = getDataMatrixProfileLabel(appliedProfileId);
  vbody.textContent = appliedProfileId
    ? [t(val.length ? "datamatrix.validationProfileMismatch" : "datamatrix.validationProfileOk", { profile: profileLabel }), ...val].join("\n")
    : val.length ? val.join("\n") : t("datamatrix.validationOk");
  status.appendChild(statusIcon);
  status.appendChild(vbody);
  profileSection.appendChild(status);

  wrap.appendChild(buildBarcodeSegmentPanel(dm.segments, {
    sourceFields: state.fields,
    edit(action, index, value, segment) {
      pushHistory();
      applyDataMatrixSegmentEdit(dm, action, index, value, segment);
      if (action === "source" && value && Number(segment.dataType) === 0) segment.dataType = 5;
      if (action !== "source" && action !== "default") normalizeDmSegments(dm);
      if (action !== "default") dm.structureDirty = true;
      synchronizeDataMatrixEditorState(f);
      if (action === "default") refreshCanvasPreviews();
      else renderAll();
    }
  }));
  return wrap;
}

function focusBarcodeSegmentSource(index) {
  const select = elDmPanel.querySelector(".dmSegments__list")?.children[index]?.querySelector("select");
  if (select) {
    enhanceSelectControl(select);
    select._customSelectButton?.focus({ preventScroll: true });
  } else elDmPanel.querySelector(".dmSegments__addButton")?.focus({ preventScroll: true });
}

function buildCode128CompositionPanel(field, editor) {
  const wrap = document.createElement("div");
  wrap.className = "dmEditor";
  const segments = getCode128SourceSegments(field);
  const sourceFields = state.fields.filter(candidate =>
    candidate !== field && ["FixedText", "CounterText", "DateText", "TimeText", "OffsetDateText"].includes(candidate.fldType));
  const now = new Date();
  const getValue = segment => {
    const source = state.fieldByName.get(segment.srcField);
    return source ? selectCiffSourceFieldData(makePreviewText(source, now), segment) : segment.defaultValue;
  };
  const draft = editor.draft ? { index: segments.length, srcField: null, sourceObjectIndex: null, dataType: 5, defaultValue: "" } : null;
  wrap.appendChild(buildBarcodeSegmentPanel(draft ? [...segments, draft] : segments, {
    sourceFields, getValue, draft, canAdd: sourceFields.length > 0 && !draft,
    edit(action, index, value) {
      if (action === "add" || (action === "del" && index === draft?.index)) {
        editor.draft = action === "add";
        renderAll();
        return;
      }
      const plan = getDataMatrixSegmentEditPlan(segments.length, action, index, value);
      const next = plan.order ? plan.order.map(position => segments[position]) : segments.slice();
      if (action === "source") {
        const previous = segments[index] ?? draft;
        if (!value || previous.srcField === value || !sourceFields.some(source => source.name === value)) return false;
        next[index] = { ...previous, ...plan.patch, startChar: null, noOfChars: null, selectMode: null };
      }
      const ordered = next.map((segment, position) => ({ ...segment, index: position }));
      const preview = ordered.length
        ? makePreviewText({ ...field, data: { ...field.data, code128Segments: ordered } }, now)
        : makePreviewText(field, now);
      const geometry = measureEditableCode128(field, preview);
      if (!geometry) {
        openNotificationModal(t("code128.invalid"), undefined, { onClose: () => focusBarcodeSegmentSource(index) });
        return false;
      }
      pushHistory();
      if (action === "source" && index === draft?.index) editor.draft = false;
      if (ordered.length === 1 && !Array.isArray(field.data.code128Segments)) {
        setSingleBarcodeSource(field, ordered[0].srcField, preview);
      } else setCode128SourceSegments(field, ordered, preview);
      finishCode128Edit(field, geometry);
    }
  }));
  if (!sourceFields.length && !segments.length) {
    const empty = document.createElement("div");
    empty.className = "muted";
    empty.textContent = t("code128.noSources");
    wrap.appendChild(empty);
  }
  return wrap;
}

function buildBarcodeSegmentPanel(segments, { sourceFields, edit, getValue, draft, canAdd = true }) {
  const segSection = document.createElement("section");
  segSection.className = "dmSegments";

  const segHead = document.createElement("div");
  segHead.className = "dmSegments__header";
  const segTitle = document.createElement("h3");
  segTitle.className = "dmEditor__sectionTitle";
  segTitle.textContent = `${t("datamatrix.segments")} (${segments.length})`;
  segTitle.setAttribute("aria-live", "polite");
  const segAddBtn = createPanelActionButton("md-filled-tonal-button", t("datamatrix.addShort"), () => {
    edit("add");
    const segmentList = elDmPanel.querySelector(".dmSegments__list");
    if (segmentList) {
      if (getValue) focusBarcodeSegmentSource(segmentList.children.length - 1);
      else segmentList.querySelector(".dmSegmentItem:last-child .dmSegmentItem__defaultInput")?.focus({ preventScroll: true });
      segmentList.scrollTo({
        top: segmentList.scrollHeight,
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
      });
    }
  });
  segAddBtn.classList.add("dmSegments__addButton");
  segAddBtn.setAttribute("aria-label", t("datamatrix.addSegment"));
  if (!canAdd) segAddBtn.disabled = true;
  const addIcon = document.createElement("img");
  addIcon.className = "iconButton__icon";
  addIcon.src = "./resourses/Icons/add_24dp.svg";
  addIcon.alt = "";
  addIcon.setAttribute("aria-hidden", "true");
  segAddBtn.prepend(addIcon);
  segHead.appendChild(segTitle);
  segHead.appendChild(segAddBtn);
  segSection.appendChild(segHead);

  const segWrap = document.createElement("div");
  segWrap.className = "dmSegments__list";

  segments.forEach((s, idx) => {
    const row = document.createElement("div");
    row.className = "dmSegmentItem";
    row.innerHTML = `
      <div class="dmSegmentItem__head">
        <div class="dmSegmentItem__index">#${idx}</div>
        <div class="dmSegmentItem__actions">
          <div class="dmSegmentItem__reorder">
            <button class="btn btn--ghost dmSegmentItem__action" type="button" data-act="up">
              <img class="topbarAction__icon" src="./resourses/Icons/arrow_upward_24dp.svg" alt="" aria-hidden="true"/>
            </button>
            <button class="btn btn--ghost dmSegmentItem__action" type="button" data-act="down">
              <img class="topbarAction__icon" src="./resourses/Icons/arrow_downward_24dp.svg" alt="" aria-hidden="true"/>
            </button>
          </div>
          <button class="btn btn--ghost dmSegmentItem__action" type="button" data-act="del">
            <img class="topbarAction__icon" src="./resourses/Icons/delete_24dp.svg" alt="" aria-hidden="true"/>
          </button>
        </div>
      </div>
    `;

    const grid = document.createElement("div");
    grid.className = "dmSegmentItem__grid";

    const sourceOptions = sourceFields.map(field => ({ value: field.name, label: field.name }));
    if (!getValue || !s.srcField) {
      sourceOptions.unshift({ value: "", label: t(getValue ? "code128.chooseSource" : "common.none") });
    } else if (!sourceOptions.some(option => option.value === s.srcField)) {
      sourceOptions.push({ value: s.srcField, label: s.srcField });
    }
    const srcSel = createMaterialSelect(sourceOptions, s.srcField ?? "", nextValue => {
      if (edit("source", idx, nextValue, s) === false) {
        srcSel.value = s.srcField ?? "";
        syncCustomSelectControl(srcSel);
      } else if (getValue) focusBarcodeSegmentSource(idx);
    }, getValue ? { navigateOptions: true } : undefined);
    const defInp = inputText((getValue ? getValue(s) : s.defaultValue) || "",
      nextValue => { if (!getValue) edit("default", idx, nextValue, s); }, { readOnly: Boolean(getValue) });
    const sourceLabel = getValue ? t("code128.source") : "SrcFieldName";
    const valueLabel = getValue ? t("field.value") : "Default";

    srcSel.setAttribute("aria-label", `${sourceLabel} #${idx}`);
    defInp.setAttribute("aria-label", `${valueLabel} #${idx}`);
    defInp.classList.add("dmSegmentItem__defaultInput");
    grid.appendChild(labeledMini(sourceLabel, srcSel));
    grid.appendChild(labeledMini(valueLabel, defInp));
    row.appendChild(grid);

    row.querySelectorAll("button[data-act]").forEach((b) => {
      const actionLabels = {
        up: "datamatrix.moveSegmentUp",
        down: "datamatrix.moveSegmentDown",
        del: "datamatrix.deleteSegment"
      };
      b.setAttribute("aria-label", t(actionLabels[b.dataset.act]));
      b.disabled = (b.dataset.act === "up" && (idx === 0 || s === draft)) ||
        (b.dataset.act === "down" && idx >= segments.length - (draft ? 2 : 1));
      b.addEventListener("click", () => {
        const act = b.dataset.act;
        if (edit(act, idx) === false) return;
        if (act === "up" || act === "down") {
          const segmentList = elDmPanel.querySelector(".dmSegments__list");
          const movedRow = segmentList?.children[idx + (act === "up" ? -1 : 1)];
          if (movedRow) {
            movedRow.querySelector(`[data-act="${act}"]`)?.focus({ preventScroll: true });
            const listBounds = segmentList.getBoundingClientRect();
            const rowBounds = movedRow.getBoundingClientRect();
            let offset = 0;
            if (rowBounds.top < listBounds.top + 4 || rowBounds.height > segmentList.clientHeight - 8) {
              offset = rowBounds.top - listBounds.top - 4;
            } else if (rowBounds.bottom > listBounds.top + segmentList.clientHeight - 4) {
              offset = rowBounds.bottom - listBounds.top - segmentList.clientHeight + 4;
            }
            if (offset) segmentList.scrollTo({
              top: segmentList.scrollTop + offset,
              behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"
            });
          }
        } else if (getValue) focusBarcodeSegmentSource(Math.min(idx, segments.length - 2));
      });
    });

    segWrap.appendChild(row);
  });

  segSection.appendChild(segWrap);
  return segSection;
}

function renderHiddenEditor() {
  const count = document.getElementById("hiddenFieldsCount");
  if (!state.xmlDoc) {
    if (count) count.textContent = "0";
    elHiddenEditor.innerHTML = "";
    return;
  }

  const hidden = state.fields.filter((f) => !f.printed);
  if (count) count.textContent = String(hidden.length);
  elHiddenEditor.innerHTML = "";

  if (hidden.length === 0) {
    const empty = document.createElement("div");
    empty.className = "muted hiddenFieldsEditor__empty";
    empty.textContent = t("hiddenFields.empty");
    elHiddenEditor.appendChild(empty);
    return;
  }

  hidden.forEach((f) => {
    const item = document.createElement("div");
    item.className = "hiddenFieldItem";

    const head = document.createElement("div");
    head.className = "hiddenFieldItem__header";
    const info = document.createElement("div");
    info.className = "hiddenFieldItem__identity";
    const title = document.createElement("div");
    title.className = "hiddenFieldItem__title";
    title.textContent = f.name;
    const meta = document.createElement("div");
    meta.className = "hiddenFieldItem__meta";
    meta.textContent = getFieldListPresentation(f).label;
    meta.title = getFieldSubtypeLabel(f);
    info.appendChild(title);
    info.appendChild(meta);

    const selectBtn = createPanelActionButton("md-filled-tonal-button", t("common.select"), () => {
      selectField(f.name);
      renderAll();
    });
    selectBtn.classList.add("hiddenFieldItem__select");
    selectBtn.setAttribute("aria-label", `${t("common.select")}: ${f.name}`);

    head.appendChild(info);
    head.appendChild(selectBtn);

    const graphic = typeof isGraphicField === "function" && isGraphicField(f);
    const inpVal = graphic ? inputText(t("tool.image"), () => {}, { readOnly: true }) : inputText(getStoredTextFieldValue(f), (nextValue) => {
      pushHistory();
      setEditableTextFieldValue(f, nextValue);
      refreshCanvasPreviews();
    });

    if (f.fldType === "FixedText") applyTextValueMaxCharacters(inpVal, f);
    inpVal.setAttribute("aria-label", `${t("field.value")}: ${f.name}`);
    const value = labeledMini(t("field.value"), inpVal);
    value.classList.add("hiddenFieldItem__value");

    item.appendChild(head);
    item.appendChild(value);
    elHiddenEditor.appendChild(item);
  });
}

function beginDateOffsetsModalResize() {
  const card = elOffsetsEditor.closest(".dateOffsetsModal");
  if (!card || typeof card.animate !== "function") return () => {};

  // Start from the visible size even if the previous resize is still running.
  const previousHeight = card.getBoundingClientRect().height;
  card.getAnimations().filter((animation) => animation.id === "date-offsets-resize")
    .forEach((animation) => animation.cancel());
  if (!previousHeight || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};

  return () => {
    const nextHeight = card.getBoundingClientRect().height;
    if (Math.abs(nextHeight - previousHeight) < 0.5) return;
    const animation = card.animate(
      [{ height: `${previousHeight}px` }, { height: `${nextHeight}px` }],
      { duration: 200, easing: "ease" }
    );
    animation.id = "date-offsets-resize";
  };
}

function renderOffsetsEditor() {
  const finishResize = beginDateOffsetsModalResize();
  const count = document.getElementById("dateOffsetsCount");
  if (count) count.textContent = String(state.xmlDoc ? state.dateOffsets.length : 0);
  if (!state.xmlDoc) { elOffsetsEditor.innerHTML = ""; return; }
  elOffsetsEditor.innerHTML = "";

  if (!state.dateOffsetsLoaded && state.dateOffsets.length === 0) {
    const note = document.createElement("div");
    note.className = "muted dateOffsetsEditor__empty";
    note.textContent = t("offsets.empty");
    elOffsetsEditor.appendChild(note);
    finishResize();
    return;
  }

  const linkedOffsetName = state.fieldByName.get(offsetsEditorFieldName)?.data?.offsetRef;
  const linkedOffset = linkedOffsetName ? state.dateOffsets.find((offset) => offset.name === linkedOffsetName) : null;
  state.dateOffsets.forEach((o, idx) => {
    const item = document.createElement("div");
    item.className = "dateOffsetItem";
    if (o === linkedOffset) item.setAttribute("aria-current", "true");

    const head = document.createElement("div");
    head.className = "dateOffsetItem__header";
    const nameInput = inputText(o.name, (value) => {
      if (value === o.name) return;
      pushHistory();
      if (!renameDateOffset(o, value)) {
        renderOffsetsEditor();
        renderSelectionPanels();
        return;
      }
      renderAll();
    });
    nameInput.classList.add("dateOffsetItem__name");
    nameInput.setAttribute("aria-label", t("offsets.name"));

    const delBtn = createPanelActionButton("md-outlined-button", "", () => {
      pushHistory();
      state.dateOffsets.splice(idx, 1);
      state.dateOffsetsDirty = true;
      renderOffsetsEditor();
      renderSelectionPanels();
      refreshCanvasPreviews();
    });
    delBtn.classList.add("dateOffsetItem__delete");
    delBtn.setAttribute("aria-label", `${t("offsets.delete")}: ${o.name}`);
    const deleteIcon = document.createElement("img");
    deleteIcon.className = "iconButton__icon";
    deleteIcon.src = "./resourses/Icons/delete_24dp.svg";
    deleteIcon.alt = "";
    deleteIcon.setAttribute("aria-hidden", "true");
    delBtn.appendChild(deleteIcon);

    head.appendChild(nameInput);
    head.appendChild(delBtn);
    item.appendChild(head);

    const grid = document.createElement("div");
    grid.className = "dateOffsetItem__grid";

    const inY = mkNum(o.default.y ?? 0, (v) => {
      pushHistory();
      o.default.y = Math.round(v);
      o.current = getComputedDateOffsetCurrent(o);
      state.dateOffsetsDirty = true;
      renderOffsetsEditor();
      renderSelectionPanels();
      refreshCanvasPreviews();
    });
    const inM = mkNum(o.default.m ?? 0, (v) => {
      pushHistory();
      o.default.m = Math.round(v);
      o.current = getComputedDateOffsetCurrent(o);
      state.dateOffsetsDirty = true;
      renderOffsetsEditor();
      renderSelectionPanels();
      refreshCanvasPreviews();
    });
    const inD = mkNum(o.default.d ?? 0, (v) => {
      pushHistory();
      o.default.d = Math.round(v);
      o.current = getComputedDateOffsetCurrent(o);
      state.dateOffsetsDirty = true;
      renderOffsetsEditor();
      renderSelectionPanels();
      refreshCanvasPreviews();
    });

    grid.appendChild(labeledMini(t("offsets.year"), inY));
    grid.appendChild(labeledMini(t("offsets.month"), inM));
    grid.appendChild(labeledMini(t("offsets.day"), inD));

    item.appendChild(grid);

    const current = getComputedDateOffsetCurrent(o);
    const result = document.createElement("div");
    result.className = "dateOffsetItem__result";
    const resultLabel = document.createElement("span");
    resultLabel.className = "dateOffsetItem__resultLabel";
    resultLabel.textContent = t("offsets.calculatedDate");
    const calendarIcon = document.createElement("img");
    calendarIcon.className = "iconButton__icon";
    calendarIcon.src = "./resourses/Icons/calendar_month_24dp.svg";
    calendarIcon.alt = "";
    calendarIcon.setAttribute("aria-hidden", "true");
    resultLabel.prepend(calendarIcon);
    const resultValue = document.createElement("span");
    resultValue.className = "dateOffsetItem__resultValue";
    resultValue.textContent = `${pad2(current.d)}.${pad2(current.m)}.${String(current.y)}`;
    result.appendChild(resultLabel);
    result.appendChild(resultValue);
    item.appendChild(result);

    elOffsetsEditor.appendChild(item);
  });
  finishResize();
}

// ---------- Selection / ops ----------
function selectField(name, opts = {}) {
  const additive = !!opts.additive;
  const toggle = !!opts.toggle;

  if (!name) {
    if (!additive) setSelectedNames([]);
    renderSelectionPanels();
    renderFieldLists();
    return;
  }

  if (state.fieldByName.has(name)) activateInspectorTab("object");

  if (!additive) {
    setSelectedNames([name], name);
    renderSelectionPanels();
    renderFieldLists();
    return;
  }

  let names = getSelectedNames();
  if (toggle && names.includes(name)) names = names.filter((item) => item !== name);
  else if (!names.includes(name)) names.push(name);

  setSelectedNames(names, name);
  renderSelectionPanels();
  renderFieldLists();
}

function restoreRejectedFieldName(input, previousName, message) {
  if (!input) {
    renderSelectionPanels();
    openNotificationModal(message);
    return;
  }

  input.value = previousName;

  // Let the change event finish before moving focus into the application modal.
  window.setTimeout(() => {
    openNotificationModal(message, t("dialog.notification.title"), {
      onClose: () => {
        if (!input.isConnected) return;
        input.focus({ preventScroll: true });
        input.select();
      }
    });
  }, 0);
}

function renameField(field, nextNameRaw, input = null) {
  if (!field) return;

  const prevName = field.name;
  const nextName = (nextNameRaw ?? "").trim();

  if (!nextName) {
    restoreRejectedFieldName(input, prevName, t("dialog.fieldName.empty"));
    return;
  }
  if (nextName === prevName) return;

  const hasConflict = state.fields.some(f => f !== field && f.name === nextName);
  if (hasConflict) {
    restoreRejectedFieldName(input, prevName, t("dialog.fieldName.duplicate", { name: nextName }));
    return;
  }

  pushHistory();

  field.name = nextName;

  state.fieldByName.delete(prevName);
  state.fieldByName.set(nextName, field);

  if (state.selectedName === prevName) state.selectedName = nextName;
  if (Array.isArray(state.selectedNames)) {
    state.selectedNames = state.selectedNames.map((name) => name === prevName ? nextName : name);
  }

  state.fields.forEach(f => {
    if (Array.isArray(f.data.code128Segments)) {
      for (const segment of f.data.code128Segments) {
        if (segment.srcField === prevName) segment.srcField = nextName;
      }
    }
    if ((f.barcode?.code128 || f.barcode?.qr) && f.data.srcField === prevName &&
        (!f.data.hasMultipleDataObjects || Array.isArray(f.data.code128Segments))) f.data.srcField = nextName;
    const dm = f.barcode?.dataMatrix;
    if (!dm) return;
    dm.segments.forEach(s => {
      if (s.srcField === prevName) {
        s.srcField = nextName;
      }
    });
    synchronizeDataMatrixEditorState(f);
  });

  renderAll();
}

function getNextDateOffsetName() {
  const existing = new Set(state.dateOffsets.map((offset) => offset.name));
  let index = 0;
  while (existing.has(`offset${index}`)) index += 1;
  return `offset${index}`;
}

function createDateOffset(name = null, defaultOffset = null) {
  const nextName = name || getNextDateOffsetName();
  const offset = {
    sourceName: null,
    name: nextName,
    default: {
      y: toInt(defaultOffset?.y, 0),
      m: toInt(defaultOffset?.m, 0),
      d: toInt(defaultOffset?.d, 0)
    },
    current: getComputedDateOffsetCurrent({ default: defaultOffset || { y: 0, m: 0, d: 0 } })
  };

  state.dateOffsets.push(offset);
  state.dateOffsetsLoaded = true;
  state.dateOffsetsDirty = true;
  return offset;
}

function renameDateOffset(offset, nextNameRaw) {
  if (!offset) return false;

  const prevName = offset.name;
  const nextName = String(nextNameRaw ?? "").trim();

  if (!nextName) {
    alert("Offset name cannot be empty.");
    return false;
  }
  if (nextName === prevName) return true;

  const hasConflict = state.dateOffsets.some((item) => item !== offset && item.name === nextName);
  if (hasConflict) {
    alert(`Offset "${nextName}" already exists.`);
    return false;
  }

  offset.name = nextName;
  state.dateOffsetsDirty = true;

  state.fields.forEach((field) => {
    if (field.fldType !== "OffsetDateText") return;
    if (field.data.offsetRef === prevName) field.data.offsetRef = nextName;
  });

  return true;
}

function ensureCalculatedDateOffset(field, options = {}) {
  if (!field) return null;

  if (options.createNew) {
    const created = createDateOffset();
    field.data.offsetRef = created.name;
    return created;
  }

  const existing = state.dateOffsets.find((offset) => offset.name === field.data.offsetRef);
  if (existing) return existing;
  // Never silently bind an unresolved named reference to an unrelated offset.
  if (field.data.offsetRef) return null;

  const created = createDateOffset();
  field.data.offsetRef = created.name;
  return created;
}

function deleteSelected() {
  const names = getSelectedNames();
  if (!names.length) return;
  const removedFields = names
    .map((name) => state.fieldByName.get(name))
    .filter(Boolean)
    .map((field) => ({
      name: field.name,
      type: field.fldType,
      printed: !!field.printed,
      geometry: { ...field.geom }
    }));

  pushHistory();

  const removed = new Set(names);
  for (const field of state.fields) {
    if (removed.has(field.name)) continue;
    if (Array.isArray(field.data.code128Segments)) {
      removeDeletedCode128Sources(field, removed);
    } else if ((field.barcode?.code128 || field.barcode?.qr) && !field.data.hasMultipleDataObjects && removed.has(field.data.srcField)) {
      setSingleBarcodeSource(field, null, makePreviewText(field));
    }
  }
  state.fields = state.fields.filter((field) => !removed.has(field.name));
  names.forEach((name) => state.fieldByName.delete(name));

  // clear references in DM segments
  state.fields.forEach((field) => {
    const dm = field.barcode?.dataMatrix;
    if (!dm) return;
    dm.segments.forEach((segment) => {
      if (removed.has(segment.srcField)) {
        segment.srcField = null;
        dm.structureDirty = true;
      }
    });
    synchronizeDataMatrixEditorState(field);
  });

  setSelectedNames([]);
  renderAll();
  appLogger.action("FIELDS_DELETED", "Выбранные поля удалены из шаблона.", {
    count: removedFields.length,
    fields: removedFields,
    remainingFieldCount: state.fields.length
  });
  appLogger.state("APPLICATION_STATE_AFTER_FIELD_DELETE", "Состояние после удаления полей.");
}

const FIELD_CATALOG = {
  GTIN: { id: "gtin", name: "GTIN", value: "00000000000000", mode: "user", maxChars: 14, printed: false },
  GTIN2: { id: "gtin2", name: "GTIN2", value: "00000000000000", mode: "user", maxChars: 14, printed: false },
  BOX_COUNTER: { id: "box_counter", name: "BOX_COUNTER", value: "00000", mode: "user", maxChars: 5, printed: false },
  WEIGHT: { id: "weight", name: "WEIGHT", value: "000000", mode: "user", maxChars: 6, printed: false },
  KRIPTO: { id: "kripto", name: "KRIPTO", value: "0000", mode: "user", maxChars: 4, printed: false },
  KRIPTO2: { id: "kripto2", name: "KRIPTO2", value: "0".repeat(44), mode: "user", maxChars: 44, printed: false },
  SN: { id: "sn", name: "SN", values: ["000000", "0000000000000"], mode: "user", maxChars: null, printed: false },
  C1: { id: "c1", name: "C1", value: "~101", mode: "fixed", maxChars: 4, printed: false },
  C2: { id: "c2", name: "C2", value: "21", mode: "fixed", maxChars: 2, printed: false },
  C3: { id: "c3", name: "C3", values: ["~d02991", "~d02993"], mode: "fixed", maxChars: 7, printed: false },
  C4: { id: "c4", name: "C4", value: "~d02992", mode: "fixed", maxChars: 7, printed: false },
  PRODUCT_DATE: { id: "product_date", name: "PRODUCT_DATE", value: "0000000000", mode: "user", maxChars: null, printed: true },
  PACKING_DATE: { id: "packing_date", name: "PACKING_DATE", value: "0000000000", mode: "user", maxChars: null, printed: true },
  EXPIRATION_DATE: { id: "expiration_date", name: "EXPIRATION_DATE", value: "0000000000", mode: "user", maxChars: null, printed: true },
  PARTY: { id: "party", name: "PARTY", value: "00000000", mode: "user", maxChars: null, printed: true },
  R_NUM: { id: "r_num", name: "R_NUM", value: "000", mode: "user", maxChars: null, printed: true },
  TEAM: { id: "team", name: "TEAM", value: "00", mode: "user", maxChars: null, printed: true },
  TIME: { id: "time", name: "TIME", value: "", mode: "printer-time", maxChars: null, printed: true }
};
const TEXT_FIELD_PRESETS = Object.values(FIELD_CATALOG).filter((preset) => preset.id !== "time");

function getTextFieldPresetCheckboxes() {
  if (!elTextFieldModal) return [];
  return Array.from(elTextFieldModal.querySelectorAll("[data-text-preset]"));
}

function getTextFieldPresetValueControl(presetId) {
  return elTextFieldModal?.querySelector(`[data-text-preset-value="${presetId}"]`) ?? null;
}

function getSelectedTextFieldPresets() {
  const selectedIds = new Set(getTextFieldPresetCheckboxes()
    .filter((checkbox) => checkbox.checked && !checkbox.disabled)
    .map((checkbox) => checkbox.dataset.textPreset));
  // Group presentation must not change the existing placement order.
  return TEXT_FIELD_PRESETS.filter((preset) => selectedIds.has(preset.id));
}

function setTextFieldPresetError(message = "") {
  if (elTextFieldPresetError) elTextFieldPresetError.textContent = message;
}

function cancelTextFieldModalResize() {
  const card = elTextFieldModal?.querySelector(".modal__card--text-field");
  card?.getAnimations().filter((animation) => animation.id === "text-field-mode-resize")
    .forEach((animation) => animation.cancel());
}

function beginTextFieldModalResize() {
  const card = elTextFieldModal?.querySelector(".modal__card--text-field");
  if (!card || elTextFieldModal.classList.contains("hidden") || typeof card.animate !== "function") return () => {};
  // Read the current visible height before cancelling a rapid mode reversal.
  const previousHeight = card.getBoundingClientRect().height;
  cancelTextFieldModalResize();
  if (!previousHeight || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};
  return () => {
    const nextHeight = card.getBoundingClientRect().height;
    if (Math.abs(nextHeight - previousHeight) < 0.5) return;
    const animation = card.animate(
      [{ height: `${previousHeight}px` }, { height: `${nextHeight}px` }],
      { duration: 200, easing: "ease" }
    );
    animation.id = "text-field-mode-resize";
  };
}

function syncTextFieldModalControls() {
  if (!elTextFieldModal) return;
  const presetMode = !!elTextFieldModePresets?.checked;
  const modeChanged = elTextFieldPresetList && elTextFieldPresetList.hidden === presetMode;
  const finishResize = modeChanged ? beginTextFieldModalResize() : () => {};
  if (elTextFieldPresetList) elTextFieldPresetList.hidden = !presetMode;
  const fixedHint = $("textFieldModeFixedDescription");
  if (fixedHint) fixedHint.hidden = presetMode;
  [elTextFieldModeFixed, elTextFieldModePresets].forEach((input) => {
    input?.closest(".textFieldMode")?.classList.toggle("fieldFilter__button--active", !!input.checked);
  });

  TEXT_FIELD_PRESETS.forEach((preset) => {
    const checkbox = elTextFieldModal.querySelector(`[data-text-preset="${preset.id}"]`);
    const row = elTextFieldModal.querySelector(`[data-text-preset-row="${preset.id}"]`);
    const status = elTextFieldModal.querySelector(`[data-text-preset-status="${preset.id}"]`);
    const alreadyExists = state.fieldByName.has(preset.name);

    if (checkbox) {
      checkbox.disabled = alreadyExists;
      if (alreadyExists) checkbox.checked = false;
    }
    row?.classList.toggle("is-disabled", alreadyExists);
    row?.setAttribute("aria-disabled", String(alreadyExists));
    if (status) status.textContent = alreadyExists ? t("dialog.textField.alreadyAdded") : "";

    const valueControl = getTextFieldPresetValueControl(preset.id);
    if (valueControl) {
      const showVariant = presetMode && !!checkbox?.checked && !alreadyExists;
      const variantRow = elTextFieldModal.querySelector(`[data-text-preset-variant="${preset.id}"]`);
      if (variantRow) variantRow.hidden = !showVariant;
      if (!showVariant && valueControl._customSelectRoot?.classList.contains("is-open")) closeCustomSelect();
      valueControl.disabled = !showVariant;
      valueControl.required = showVariant;
      valueControl.setAttribute("aria-label", t("dialog.textField.valueFor", { name: preset.name }));
      if (typeof syncCustomSelectControl === "function") syncCustomSelectControl(valueControl);
      valueControl._customSelectButton?.setAttribute("aria-required", String(showVariant));
      const preview = elTextFieldModal.querySelector(`[data-text-preset-preview="${preset.id}"]`);
      if (preview) {
        const value = valueControl.value || preset.values.join(" / ");
        preview.textContent = value;
        preview.title = value;
      }
    }
  });

  const selected = getSelectedTextFieldPresets();
  const counter = $("textFieldSelectionCount");
  if (counter) {
    counter.hidden = !presetMode;
    counter.textContent = t("dialog.textField.selectedCount", { count: selected.length });
  }
  const missingVariant = selected.find((preset) => preset.values && !getTextFieldPresetValueControl(preset.id)?.value);
  // No selection or a pending variant is a normal, incomplete choice. The
  // count, select placeholder and disabled Add button already explain it.
  setTextFieldPresetError();
  if (elBtnConfirmTextField) elBtnConfirmTextField.disabled = presetMode && (!selected.length || !!missingVariant);
  finishResize();
}

function openTextFieldModal() {
  if (!state.xmlDoc) {
    openNotificationModal(t("dialog.notification.openFileFirst"));
    return;
  }
  if (!elTextFieldModal) return;
  clearPendingCanvasPlacement();

  if (elTextFieldModeFixed) elTextFieldModeFixed.checked = true;
  if (elTextFieldModePresets) elTextFieldModePresets.checked = false;
  getTextFieldPresetCheckboxes().forEach((checkbox) => {
    checkbox.checked = false;
  });
  TEXT_FIELD_PRESETS.forEach((preset) => {
    const valueControl = getTextFieldPresetValueControl(preset.id);
    if (valueControl) valueControl.value = "";
  });

  if (elTextFieldPresetList) elTextFieldPresetList.scrollTop = 0;
  syncTextFieldModalControls();
  elTextFieldModal.classList.remove("hidden");
  elTextFieldModal.setAttribute("aria-hidden", "false");
  document.body.classList.add("modal-open");
  window.setTimeout(() => elTextFieldModeFixed?.focus(), 0);
}

function closeTextFieldModal() {
  if (!elTextFieldModal) return;
  cancelTextFieldModalResize();
  if (elTextFieldModal.querySelector(".customSelect.is-open")) closeCustomSelect();
  elTextFieldModal.classList.add("hidden");
  elTextFieldModal.setAttribute("aria-hidden", "true");
  document.body.classList.remove("modal-open");
  setTextFieldPresetError();
}

function resolveTextFieldPresetValue(preset) {
  if (!preset?.values) return String(preset?.value ?? "");
  return String(getTextFieldPresetValueControl(preset.id)?.value ?? "");
}

const DEFAULT_FIXED_TEXT = "DefaultText";

function createBaseField(config = {}) {
  const fldType = config.fldType || "FixedText";
  const pitch = normalizeTextPitchValue(config.pitch) ?? 10;
  const defaultValue = String(config.value ?? "");
  const defaultGeom = {
    x: mmToInternal(2),
    y: mmToInternal(2),
    w: getClarisoftTextFieldWidthInternal(defaultValue, pitch, config.xMag),
    h: getClarisoftTextFieldHeightInternal(pitch)
  };
  return {
    sourceName: null,
    name: config.name || "Field",
    fldType,
    printed: config.printed !== false,
    geom: config.geom ? { ...config.geom } : defaultGeom,
    ln: config.ln ?? null,
    orientation: 0,
    calcData: defaultValue,
    data: {
      dataType: config.dataType ?? guessDataType(fldType),
      defaultValue,
      maxChars: config.maxChars ?? null,
      // ClariSoft fixtures distinguish user-entered fixed-length data from
      // static text that merely has MaxNoOfChars. Never infer FixedLen from
      // MaxNoOfChars alone.
      fixedLen: config.fixedLen ?? (!!config.userEntered && config.maxChars != null),
      staticAttr: config.staticAttr !== undefined ? config.staticAttr : (fldType === "FixedText" ? null : "0"),
      parseAttr: config.parseAttr !== undefined ? config.parseAttr : (["DateText", "TimeText", "OffsetDateText"].includes(fldType) ? "1" : null),
      referenceAttr: config.referenceAttr !== undefined ? config.referenceAttr : "",
      srcData: config.srcData ? { ...config.srcData } : null,
      hasVarText: !!config.userEntered,
      textEntryMode: fldType === "FixedText" ? (config.userEntered ? "user" : "fixed") : null,
      userEnterData: config.userEntered ? defaultValue : "",
      mask: "",
      offsetRef: config.offsetRef || null,
      dateLocale: config.dateLocale ?? (["DateText", "OffsetDateText"].includes(fldType) ? "en" : null),
      counter: { noOfChars: null, significance: 0, startVal: null, endVal: null, stepSize: null, clrStCntType: "" }
    },
    text: { pitch, xMag: config.xMag ?? null },
    barcode: config.barcode || null,
    ...(globalThis.glyphFonts?.render && fldType !== 'Barcode' ? { _nativeTextGeometryDirty: true } : {}),
    _konva: null
  };
}

function createFixedTextField(config = {}) {
  return createBaseField({ ...config, fldType: "FixedText", userEntered: false });
}

function createServerVariableField(config = {}) {
  return createBaseField({ ...config, fldType: "FixedText", userEntered: true, staticAttr: "0" });
}

function createPrinterInputField(config = {}) {
  return createServerVariableField(config);
}

function createCurrentDateField(config = {}) {
  return createBaseField({ ...config, fldType: "DateText", value: buildDateTemplateFormat(config.format || "dd/MM/yy", config.separator ?? "."), dateLocale: config.locale || "en" });
}

function createOffsetDateField(config = {}, offsetName) {
  return createBaseField({ ...config, fldType: "OffsetDateText", value: buildDateTemplateFormat(config.format || "dd/MM/yy", config.separator ?? "."), dateLocale: config.locale || "en", offsetRef: offsetName });
}

function createCurrentTimeField(config = {}) {
  return createBaseField({ ...config, fldType: "TimeText", value: buildTimeTemplateFormat(config.format || "HH:mm", config.separator ?? ":") });
}

function createTextFieldFromPreset(preset, value, stackIndex, position = null) {
  const isUserEntered = preset.mode === "user";
  const maxChars = getDataMatrixHelperMaxChars(preset.name, value) ?? preset.maxChars ?? null;
  const pitch = 10;
  const geom = {
    x: position?.x ?? mmToInternal(2),
    y: (position?.y ?? mmToInternal(2)) + mmToInternal(stackIndex * 5),
    w: getClarisoftTextFieldWidthInternal(value, pitch),
    h: getClarisoftTextFieldHeightInternal(pitch)
  };
  const field = (isUserEntered ? createServerVariableField : createFixedTextField)({
    name: preset.name, value, printed: preset.printed, maxChars, pitch, geom
  });
  applyNewFieldPlacementToGeom(field.geom, { x: geom.x, y: geom.y }, field);
  return field;
}

function addSelectedTextFieldPresets() {
  const selected = getSelectedTextFieldPresets();
  if (!selected.length) {
    syncTextFieldModalControls();
    return false;
  }

  const resolved = selected.map((preset) => ({ preset, value: resolveTextFieldPresetValue(preset) }));
  const missingVariant = resolved.find(({ preset, value }) => preset.values && !value);
  if (missingVariant) {
    syncTextFieldModalControls();
    return false;
  }

  const creatable = resolved.filter(({ preset }) => !state.fieldByName.has(preset.name));
  if (!creatable.length) {
    syncTextFieldModalControls();
    return false;
  }

  closeTextFieldModal();
  beginCanvasPlacement({
    kind: "textPresets",
    resolved,
    toolButtonId: "addFixedText"
  });
  return true;
}

function addResolvedTextFieldPresetsAt(resolved, position) {
  const creatable = (resolved || []).filter(({ preset }) => !state.fieldByName.has(preset.name));
  if (!creatable.length) return false;

  const stackHeight = mmToInternal(4 + Math.max(0, creatable.length - 1) * 5);
  const stackPosition = {
    x: position.x,
    y: Math.max(0, Math.min(getCanvasInternalHeight() - stackHeight, position.y))
  };
  pushHistory();
  const createdFields = creatable.map(({ preset, value }, index) => (
    createTextFieldFromPreset(preset, value, index, stackPosition)
  ));
  createdFields.forEach((field) => {
    state.fields.push(field);
    state.fieldByName.set(field.name, field);
  });

  const createdNames = createdFields.map((field) => field.name);
  setSelectedNames(createdNames, createdNames[createdNames.length - 1]);
  if (createdNames.length) activateInspectorTab("object");
  renderAll();
  appLogger.action("TEXT_PRESET_FIELDS_ADDED", "Группа готовых текстовых полей добавлена в шаблон.", {
    count: createdFields.length,
    fields: createdFields.map((field) => ({
      name: field.name,
      type: field.fldType,
      printed: !!field.printed,
      geometry: { ...field.geom }
    }))
  });
  appLogger.state("APPLICATION_STATE_AFTER_FIELDS_ADDED", "Состояние после добавления готовых текстовых полей.");
  return true;
}

function confirmTextFieldModal() {
  if (elTextFieldModeFixed?.checked) {
    closeTextFieldModal();
    beginCanvasPlacement({
      kind: "field",
      fldType: "FixedText",
      toolButtonId: "addFixedText"
    });
    return;
  }
  addSelectedTextFieldPresets();
}

function isLargeDataMatrixSymbolSize(symbolSize) {
  return getDataMatrixComposition(symbolSize) === "long";
}

function setDataMatrixModalError(message = "") {
  if (elDataMatrixModalError) elDataMatrixModalError.textContent = message;
}

function syncDataMatrixModalControls() {
  if (!elDataMatrixModal) return;
  const symbolSize = elNewDataMatrixSymbolSize?.value ?? "";
  const snValue = elNewDataMatrixSnValue?.value ?? "";
  const snLength = String(snValue) === "0000000000000" ? "13" : "6";
  elDataMatrixModal.querySelectorAll("[data-dm-sn-length]").forEach((button) => {
    const isActive = button.dataset.dmSnLength === snLength;
    button.classList.toggle("fieldFilter__button--active", isActive);
    button.setAttribute("aria-pressed", String(isActive));
  });
  if (elBtnConfirmDataMatrix) elBtnConfirmDataMatrix.disabled = !symbolSize || !snValue;
  setDataMatrixModalError();
}

function openDataMatrixModal() {
  if (!state.xmlDoc) {
    openNotificationModal(t("dialog.notification.openFileFirst"));
    return;
  }
  if (!elDataMatrixModal) return;
  clearPendingCanvasPlacement();

  if (elNewDataMatrixSymbolSize) {
    elNewDataMatrixSymbolSize.value = "";
    syncCustomSelectControl(elNewDataMatrixSymbolSize);
  }
  if (elNewDataMatrixModuleSize) {
    populateMaterialSelect(
      elNewDataMatrixModuleSize,
      DATA_MATRIX_MODULE_SIZES.map((value) => {
        const formatted = formatDataMatrixModuleSize(value);
        return { value: formatted, label: formatted };
      }),
      "0.50"
    );
  }
  if (elNewDataMatrixSnValue) {
    elNewDataMatrixSnValue.value = "000000";
  }
  syncDataMatrixModalControls();
  elDataMatrixModal.classList.remove("hidden");
  elDataMatrixModal.setAttribute("aria-hidden", "false");
  document.body.classList.add("modal-open");
  elDataMatrixModal.querySelector(".modal__card")?.focus({ preventScroll: true });
}

function closeDataMatrixModal() {
  if (!elDataMatrixModal) return;
  if (activeCustomSelect?.selectEl?.closest("#dataMatrixModal")) closeCustomSelect();
  elDataMatrixModal.classList.add("hidden");
  elDataMatrixModal.setAttribute("aria-hidden", "true");
  document.body.classList.remove("modal-open");
  setDataMatrixModalError();
}

function confirmDataMatrixModal() {
  const symbolSize = elNewDataMatrixSymbolSize?.value ?? "";
  const snValue = elNewDataMatrixSnValue?.value ?? "";
  const moduleSize = normalizeDataMatrixModuleSizeValue(elNewDataMatrixModuleSize?.value);
  if (!symbolSize || !snValue) {
    setDataMatrixModalError(t("dialog.dataMatrix.selectionRequired"));
    return;
  }

  closeDataMatrixModal();
  beginCanvasPlacement({
    kind: "field",
    fldType: "Barcode",
    options: { symbolSize, snValue, moduleSize },
    toolButtonId: "addDataMatrix"
  });
}

function configureDataMatrixUserField(name, fallbackValue, maxChars, options = {}) {
  ensureFieldExists(name, null);
  const field = state.fieldByName.get(name);
  if (!field) return null;
  const spec = DM_HELPER_SPECS[name] || null;

  const currentValue = getStoredTextFieldValue(field);
  const nextValue = options.forceValue || !currentValue ? String(fallbackValue) : currentValue;
  field.printed = false;
  field.fldType = "FixedText";
  field.calcData = nextValue;
  field.data.dataType = 0;
  field.data.defaultValue = nextValue;
  const partyHelper = state.fields.some((candidate) => (
    getDataMatrixFieldComposition(candidate).startsWith("party")
    && candidate.barcode?.dataMatrix?.segments?.some((segment) => segment.srcField === name)
  ));
  if (field.sourceName == null && !partyHelper) field.data.maxChars = getDataMatrixHelperMaxChars(name, nextValue);
  field.data.editorMaxChars = partyHelper ? (field.data.maxChars ?? null) : (maxChars ?? spec?.editorMaxChars ?? null);
  field.data.fixedLen = field.data.maxChars != null;
  field.data.staticAttr = "0";
  field.data.parseAttr = null;
  field.data.hasVarText = true;
  field.data.textEntryMode = "user";
  field.data.userEnterData = nextValue;
  field.data.mask = "";
  synchronizeDependentDataMatrices(name);
  return field;
}

function applyNewFieldPlacementToGeom(geom, position, field = null) {
  if (!geom || !position) return geom;

  let x = Number(position.x);
  let y = Number(position.y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return geom;

  if (elToggleSnap?.checked) {
    const snapStep = Math.max(1, mmToInternal(SNAP_MM));
    x = Math.round(x / snapStep) * snapStep;
    y = Math.round(y / snapStep) * snapStep;
  }

  if (field) {
    const constrained = constrainFieldPositionInternal(field, x, y);
    geom.x = constrained.x;
    geom.y = constrained.y;
    return geom;
  }

  const maxX = Math.max(0, getCanvasInternalWidth() - geom.w);
  const maxY = Math.max(0, getCanvasInternalHeight() - geom.h);
  geom.x = Math.max(0, Math.min(maxX, x));
  geom.y = Math.max(0, Math.min(maxY, y));
  return geom;
}

function commitCanvasPlacement(request, position) {
  if (!request || !position) return false;
  if (request.kind === "field") {
    addField(request.fldType, { ...(request.options || {}), position });
    return true;
  }
  if (request.kind === "textPresets") {
    return addResolvedTextFieldPresetsAt(request.resolved, position);
  }
  return false;
}

function getCode128CreationOptions(options = {}) {
  const value = String(options.value ?? "12345678");
  const mag = Number(options.mag ?? 250);
  const xRes = typeof getNativeTextRenderResolution === "function" ? getNativeTextRenderResolution().xRes : undefined;
  const width = measureCode128Width(value, mag, options.quietMargin, xRes);
  return { ...options, value, mag, width, bcH: Number(options.bcH ?? 1000) };
}

function createCode128Field(name, options) {
  const {value, mag, width, bcH, quietMargin, srcField} = getCode128CreationOptions(options);
  const field = createBaseField({name, fldType: "Barcode", value, geom: {x: 200, y: 200, w: width, h: bcH}, ln: 1,
    dataType: srcField ? 5 : 0, staticAttr: null});
  field.data.srcField = srcField ?? null;
  field.text = null;
  field.barcode = {
    clsid: "{43C2458C-D5B0-11D4-800A-005004D10645}", nativeType: 1, dataMatrix: null,
    quietMargin: quietMargin ?? null, bcH,
    code128: {mag, checkDigit: 1, manualEncoding: null, bearerBars: null, bearerBox: null, hGauge: null, bearerSize: null, qmSize: null,
      hr: {displayed: null, position: null, printCheckDigit: null, face: null, family: null, pitch: null}},
  };
  return field;
}

function getQrCreationOptions(options = {}) {
  const value = String(options.value ?? "12345678");
  const qr = {
    moduleSize: options.moduleSize ?? 25, version: options.version ?? 4,
    errorLevel: options.errorLevel ?? 1, mirror: options.mirror ?? 0,
  };
  const barcode = { qr, quietMargin: options.quietMargin ?? null };
  if (!Number.isInteger(qr.version) || qr.version < 0 || qr.version > 40 || ![0, 1, 2, 3].includes(qr.errorLevel) ||
      !Number.isInteger(qr.moduleSize) || qr.moduleSize < 1 || qr.moduleSize > 500 ||
      ![0, 1].includes(qr.mirror) || ![0, 1, null].includes(barcode.quietMargin) ||
      /[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/.test(value)) return null;
  const art = buildQrArtwork(value, barcode);
  if (!art) return null;
  const width = getQrFieldSizeInternal(barcode, art.size);
  return { ...options, ...qr, value, width };
}

function createQrField(name, options) {
  const measured = getQrCreationOptions(options);
  if (!measured) return null;
  const { value, width, moduleSize, version, errorLevel, mirror, quietMargin } = measured;
  const field = createBaseField({
    name, fldType: "Barcode", value, dataType: 0, staticAttr: null, ln: 1,
    geom: { x: 200, y: 200, w: width, h: width },
  });
  field.text = null;
  field.barcode = {
    clsid: "{7A4AA4CF-F5CD-11D4-8DAE-0050DAFE8A9F}", nativeType: 18, dataMatrix: null,
    bcH: width, quietMargin: quietMargin ?? null, qr: { moduleSize, version, errorLevel, mirror },
  };
  return field;
}

function addField(fldType, options = {}) {
  if (fldType === "StaticGraphic") return addGraphicField(options);
  if (fldType === "ComplexText") return addTextBlockField(options);
  if (!state.xmlDoc) {
    openNotificationModal(t("dialog.notification.openFileFirst"));
    return;
  }

  const code128 = fldType === "Barcode" && options.barcodeType === "Code128";
  const qr = fldType === "Barcode" && options.barcodeType === "QR";
  const dataMatrix = fldType === "Barcode" && !code128 && !qr;
  if (dataMatrix) {
    const requestedSymbolSize = normalizeDataMatrixSymbolSizeValue(options.symbolSize, "22X22");
    if (!ensureDataMatrixCompositionCompatible(null, getDataMatrixComposition(requestedSymbolSize))) return;
  }

  const existingNames = state.fields.map(f => f.name);
  const name = getNextClarisoftFieldName(existingNames);
  const insertionIndex = state.fields.length;

  const geom = { x: mmToInternal(2), y: mmToInternal(2), w: mmToInternal(12), h: mmToInternal(4) };
  if (fldType === "Barcode") { geom.w = mmToInternal(12); geom.h = mmToInternal(12); }

  const field = qr ? createQrField(name, options) : code128 ? createCode128Field(name, options)
    : createBaseField({ name, fldType, geom, ln: fldType === "Barcode" ? 1 : null });
  if (!field) { openNotificationModal(t("qr.invalid")); return; }
  pushHistory();
  if (fldType === "CounterText") {
    field.data.counter = { noOfChars: 4, significance: 0, startVal: "1", endVal: "9999", stepSize: 1, clrStCntType: "" };
  }

  if (fldType === "FixedText") {
    field.geom.w = getClarisoftTextFieldWidthInternal(DEFAULT_FIXED_TEXT, field.text.pitch, field.text.xMag);
    field.calcData = DEFAULT_FIXED_TEXT;
    field.data.defaultValue = DEFAULT_FIXED_TEXT;
  }
  if (fldType === "DateText") { field.data.defaultValue = buildDateTemplateFormat("dd/MM/yy", "."); }
  if (fldType === "OffsetDateText") {
    field.data.defaultValue = buildDateTemplateFormat("dd/MM/yy", ".");
    ensureCalculatedDateOffset(field, { createNew: true });
  }
  if (fldType === "TimeText") { field.data.defaultValue = buildTimeTemplateFormat("HH:mm", ":"); }
  if (fldType === "CounterText") normalizeCounterField(field, { preserveCurrent: false });

  if (dataMatrix) {
    const symbolSize = normalizeDataMatrixSymbolSizeValue(options.symbolSize, "22X22");
    const snValue = options.snValue === "0000000000000" ? "0000000000000" : "000000";
    const composition = getDataMatrixComposition(symbolSize);
    field.barcode = {
      clsid: "{7A4AA4CF-F5CD-11D4-8DAE-0050DAFE8A9F}",
      quietMargin: 0,
      bcH: null,
      dataMatrix: { moduleSize: normalizeDataMatrixModuleSizeValue(options.moduleSize), symbolSize, segments: [], structureDirty: true }
    };
    if (!applyDmComposition(field, composition, {
      purgeDisallowedFields: false,
      notifyOnConflict: false
    })) {
      history.undo.pop();
      updateUndoRedoButtons();
      return;
    }
    field.barcode.dataMatrix.symbolSize = symbolSize;

    configureDataMatrixUserField("GTIN", "0".repeat(14), 14);
    configureDataMatrixUserField("SN", snValue, snValue.length, { forceValue: true });
    configureDataMatrixUserField("KRIPTO", "0".repeat(4), 4);
    if (composition === "long") configureDataMatrixUserField("KRIPTO2", "0".repeat(44), 44);

    synchronizeDataMatrixEditorState(field);
    syncDataMatrixGeomToModuleSize(field);
    updateDataMatrixBcHFromSettings(field);
  }

  applyNewFieldPlacementToGeom(field.geom, options.position, field);
  state.fields.splice(insertionIndex, 0, field);
  state.fieldByName.set(field.name, field);
  if (field.barcode?.dataMatrix) synchronizeDataMatrixEditorState(field);

  selectField(field.name);
  renderAll();
  appLogger.action("FIELD_ADDED", "Новое поле добавлено в шаблон.", {
    field: {
      name: field.name,
      type: field.fldType,
      printed: !!field.printed,
      geometryInternal: { ...field.geom },
      geometryMillimeters: {
        x: Number(internalToMm(field.geom.x).toFixed(2)),
        y: Number(internalToMm(field.geom.y).toFixed(2)),
        width: Number(internalToMm(field.geom.w).toFixed(2)),
        height: Number(internalToMm(field.geom.h).toFixed(2))
      },
      orientation: field.orientation,
      dataMatrix: field.barcode?.dataMatrix ? {
        symbolSize: field.barcode.dataMatrix.symbolSize,
        moduleSize: field.barcode.dataMatrix.moduleSize,
        segmentSources: field.barcode.dataMatrix.segments.map((segment) => segment.srcField)
      } : null
    },
    requestedPosition: options.position || null,
    totalFieldCount: state.fields.length
  });
  appLogger.state("APPLICATION_STATE_AFTER_FIELD_ADDED", "Состояние после добавления поля.", {
    fieldName: field.name
  });
}

// ---------- DM profile apply/validate ----------
function applyDmProfile(dmField, profileName, options = {}) {
  if (!dmField?.barcode?.dataMatrix) return false;
  const profile = DM_PROFILES[profileName];
  const symbolSize = normalizeDataMatrixSymbolSizeValue(profile?.symbolSize || profileName, dmField.barcode.dataMatrix.symbolSize || "22X22");
  if (profile?.partyCode) {
    const composition = profile.partyCode.withBoxCounter ? "party-box" : "party";
    if (!applyDmComposition(dmField, composition, { ...options, partyCode: profile.partyCode })) return false;
    dmField.barcode.dataMatrix.symbolSize = symbolSize;
    return true;
  }
  const composition = getDataMatrixFieldComposition(dmField, symbolSize);
  if (composition === "party" || composition === "party-box") {
    if (!ensureDataMatrixCompositionCompatible(dmField, composition, options)) return false;
    // Symbol size is independent of a batch-code recipe. Preserve imported
    // helpers, order, lengths and legacy C5 references rather than rebuilding.
    dmField.barcode.dataMatrix.symbolSize = symbolSize;
    return true;
  }
  if (!applyDmComposition(dmField, composition, options)) return false;
  if (dmField?.barcode?.dataMatrix) dmField.barcode.dataMatrix.symbolSize = symbolSize;
  return true;
}

function applyDataMatrixProfileSettings(dmField, profileName, options = {}) {
  if (!applyDmProfile(dmField, profileName, options)) return false;
  syncDataMatrixGeomToModuleSize(dmField);
  updateDataMatrixBcHFromSettings(dmField);
  return true;
}

function applyDmComposition(dmField, compositionName, options = {}) {
  let profile = DM_COMPOSITIONS[compositionName];
  if (!profile) return false;
  const dm = dmField.barcode?.dataMatrix;
  if (!dm) return false;
  if (["party", "party-box"].includes(compositionName)) {
    const gtin = options.partyCode?.gtinFieldName || (dm.segments.some((segment) => segment.srcField === "GTIN") && !dm.segments.some((segment) => segment.srcField === "GTIN2") ? "GTIN" : "GTIN2");
    const withWeight = options.partyCode?.withWeight ?? dm.segments.some((segment) => segment.srcField === "WEIGHT");
    profile = getPartyCodeComposition(compositionName === "party-box", gtin, withWeight);
  }
  const actualSymbolSize = dm.symbolSize;

  // Canonical short and long recipes share helper names, but C3 has a
  // different fixed value. Allowing both compositions to mutate the same
  // helper bundle would silently invalidate whichever DataMatrix was updated
  // first. Until CIFF evidence defines a canonical per-barcode helper naming
  // scheme, reject that ambiguous edit before touching any shared state.
  if (!ensureDataMatrixCompositionCompatible(dmField, compositionName, {
    ...options, helperProfile: options.partyCode ? profile : null
  })) return false;
  const barcodeNameCollision = profile.requiredSegments.find((name) => state.fieldByName.get(name)?.fldType === "Barcode");
  if (barcodeNameCollision) {
    if (options.notifyOnConflict !== false) openNotificationModal(t("datamatrix.profileFieldConflict", { name: barcodeNameCollision }));
    return false;
  }

  const namesBefore = new Set(state.fields.map((field) => field.name));
  const reusableLegacyNames = new Set(profile.requiredSegments.filter((canonicalName) => {
    const legacyName = DM_LEGACY_HELPER_ALIASES[canonicalName];
    return legacyName && !state.fieldByName.has(canonicalName) && state.fieldByName.has(legacyName);
  }));
  const unavailableNames = profile.requiredSegments.filter((fname) => {
    if (reusableLegacyNames.has(fname)) return false;
    return !ensureFieldExists(fname, profile.fixedFields?.[fname] ?? null, { spec: profile.helperSpecs?.[fname] });
  });
  if (unavailableNames.length) {
    const newlyCreatedNames = state.fields
      .filter((field) => !namesBefore.has(field.name))
      .map((field) => field.name);
    purgeFieldsFromTemplate(newlyCreatedNames);
    openNotificationModal(
      t("dialog.hiddenFieldSpace.message", { names: unavailableNames.join(", ") }),
      t("dialog.hiddenFieldSpace.title")
    );
    return false;
  }

  // Perform legacy alias migration only after every other required helper has
  // been allocated successfully. A SrcFieldName-only rename can be patched
  // non-invasively, so unrelated imported DataMatrix blocks stay lossless.
  if (reusableLegacyNames.size) migrateLegacyDataMatrixHelperNames(profile);

  if (profile.disallowedFields?.length) {
    dm.segments = dm.segments.filter(s => !profile.disallowedFields.includes(s.srcField));
    if (options.purgeDisallowedFields !== false) {
      const referencedByOtherDataMatrices = new Set();
      state.fields.forEach((field) => {
        if (field === dmField) return;
        field.barcode?.dataMatrix?.segments?.forEach((segment) => {
          if (segment.srcField) referencedByOtherDataMatrices.add(segment.srcField);
        });
      });
      purgeFieldsFromTemplate(
        profile.disallowedFields.filter((name) => !referencedByOtherDataMatrices.has(name))
      );
    }
  }

  const newSegs = [];
  profile.requiredSegments.forEach((fname, idx) => {
    const existing = dm.segments.find(s => s.srcField === fname);
    newSegs.push(existing ? { ...existing } : {
      index: idx,
      srcField: fname,
      defaultValue: state.fieldByName.get(fname)?.data.defaultValue ?? "",
      dataType: 5
    });
  });

  dm.segments = newSegs;
  normalizeDmSegments(dm);
  dm.structureDirty = true;

  if (profile.fixedFields) {
    Object.entries(profile.fixedFields).forEach(([fname, value]) => {
      const f = state.fieldByName.get(fname);
      if (!f) return;
      if (globalThis.glyphFonts?.render && getStoredTextFieldValue(f) !== value) f._nativeTextGeometryDirty = true;
      f.printed = false;
      f.fldType = "FixedText";
      f.data.dataType = 0;
      f.data.defaultValue = value;
      f.data.hasVarText = false;
      f.data.textEntryMode = "fixed";
      f.data.staticAttr = null;
      f.data.userEnterData = "";
      f.data.mask = "";
      f.calcData = value;
      if (profile.helperSpecs?.[fname]) {
        f.data.maxChars = profile.helperSpecs[fname].maxChars;
        f.data.fixedLen = false;
      }
    });
  }
  if (options.partyCode) {
    profile.requiredSegments.forEach((name) => {
      const field = state.fieldByName.get(name);
      const spec = profile.helperSpecs[name];
      const value = spec.mode === "fixed" ? spec.defaultValue
        : (field.fldType === "FixedText" ? getStoredTextFieldValue(field) : "") || spec.defaultValue;
      if (globalThis.glyphFonts?.render && (field.fldType !== "FixedText" || getStoredTextFieldValue(field) !== value)) field._nativeTextGeometryDirty = true;
      field.fldType = "FixedText";
      field.calcData = value;
      Object.assign(field.data, {
        dataType: 0, defaultValue: value, maxChars: spec.maxChars, editorMaxChars: spec.maxChars,
        fixedLen: spec.mode === "user" && spec.maxChars != null,
        textEntryMode: spec.mode, hasVarText: spec.mode === "user",
        staticAttr: spec.mode === "user" ? "0" : null, parseAttr: null, offsetRef: null,
        userEnterData: spec.mode === "user" ? value : "",
        mask: spec.mode === "user" && name === "SN" ? "0-9,A-Z,a-z" : ""
      });
    });
  }
  dm.symbolSize = actualSymbolSize;
  synchronizeDataMatrixEditorState(dmField);
  return true;
}

function getConflictingDataMatrixFields(dmField, compositionName, options = {}) {
  return state.fields.filter((field) => {
    if (field === dmField || !field?.barcode?.dataMatrix) return false;
    const otherComposition = getDataMatrixFieldComposition(field);
    if (["party", "party-box"].includes(otherComposition) && ["party", "party-box"].includes(compositionName)) {
      return field.barcode.dataMatrix.segments.some((segment) => {
        const spec = options.helperProfile?.helperSpecs?.[segment.srcField];
        if (!spec || !options.helperProfile.requiredSegments.includes(segment.srcField)) return false;
        const helper = state.fieldByName.get(segment.srcField);
        return helper && (helper.fldType !== "FixedText" || helper.data.maxChars !== spec.maxChars
          || getTextEntryMode(helper) !== spec.mode
          || helper.data.hasVarText !== (spec.mode === "user")
          || helper.data.fixedLen !== (spec.mode === "user" && spec.maxChars != null)
          || (spec.mode === "fixed" && getStoredTextFieldValue(helper) !== spec.defaultValue));
      });
    }
    return otherComposition !== compositionName;
  });
}

function ensureDataMatrixCompositionCompatible(dmField, compositionName, options = {}) {
  const conflictingDataMatrices = getConflictingDataMatrixFields(dmField, compositionName, options);
  if (conflictingDataMatrices.length) {
    if (options.notifyOnConflict !== false) {
      openNotificationModal(
        t("dialog.dataMatrix.compositionConflictMessage", {
          names: conflictingDataMatrices.map((field) => field.name).join(", ")
        }),
        t("dialog.dataMatrix.compositionConflictTitle")
      );
    }
    return false;
  }
  return true;
}

function migrateLegacyDataMatrixHelperNames(profile) {
  const aliasesToMigrate = profile?.requiredSegments
    ?.map((canonicalName) => ({ canonicalName, legacyName: DM_LEGACY_HELPER_ALIASES[canonicalName] }))
    .filter(({ canonicalName, legacyName }) => (
      legacyName && !state.fieldByName.has(canonicalName) && state.fieldByName.has(legacyName)
    )) ?? [];
  if (!aliasesToMigrate.length) return false;

  const aliasMap = new Map(aliasesToMigrate.map(({ legacyName, canonicalName }) => [legacyName, canonicalName]));
  aliasesToMigrate.forEach(({ legacyName, canonicalName }) => {
    const legacyField = state.fieldByName.get(legacyName);
    legacyField.name = canonicalName;
    state.fieldByName.delete(legacyName);
    state.fieldByName.set(canonicalName, legacyField);
  });
  if (aliasMap.has(state.selectedName)) state.selectedName = aliasMap.get(state.selectedName);
  if (Array.isArray(state.selectedNames)) {
    state.selectedNames = state.selectedNames.map((name) => aliasMap.get(name) ?? name);
  }

  state.fields.forEach((field) => {
    const dataMatrix = field.barcode?.dataMatrix;
    if (!dataMatrix) return;
    let changed = false;
    dataMatrix.segments.forEach((segment) => {
      const canonicalName = aliasMap.get(segment.srcField);
      if (!canonicalName) return;
      segment.srcField = canonicalName;
      changed = true;
    });
    if (changed) synchronizeDataMatrixEditorState(field);
  });
  return true;
}

function validateDmProfile(dmField, symbolSize) {
  const composition = getDataMatrixFieldComposition(dmField, symbolSize);
  let p = DM_COMPOSITIONS[composition];
  if (!p) return [];
  const dm = dmField.barcode?.dataMatrix;
  if (!dm) return ["No DataMatrix node."];
  if (["party", "party-box"].includes(composition)) {
    const gtin = dm.segments.some((segment) => segment.srcField === "GTIN") && !dm.segments.some((segment) => segment.srcField === "GTIN2") ? "GTIN" : "GTIN2";
    p = getPartyCodeComposition(composition === "party-box", gtin, dm.segments.some((segment) => segment.srcField === "WEIGHT"));
    const weightPrefix = state.fieldByName.get("C5");
    if (dm.segments.some((segment) => segment.srcField === "WEIGHT") && weightPrefix?.sourceName != null && weightPrefix.data.defaultValue === "3103") {
      p = { ...p, fixedFields: { ...p.fixedFields, C5: "3103" } };
    }
  }
  if (["party", "party-box"].includes(composition)) {
    const names = dm.segments.map((segment) => segment.srcField);
    const dateIndex = names.indexOf("PRODUCT_DATE");
    if (names.indexOf("C3") >= 0 && names.indexOf("C3") < dateIndex && names.indexOf("C2") > dateIndex) {
      // Existing CIFF documents use the previous C3=11/C2=10 names. Opening
      // or changing the symbol size must keep their original references valid.
      p = { ...p, fixedFields: { ...p.fixedFields, C2: "10", C3: "11" } };
    }
  }
  if (composition === "party-box" && !dm.segments.some((segment) => segment.srcField === "WEIGHT") && !dm.segments.some((segment) => segment.srcField === "C4") && dm.segments.some((segment) => segment.srcField === "C5")) {
    // The user-provided original calls the barcode C4 and its final helper C5.
    // Accept that reference in place without renaming the imported document.
    p = { ...p, requiredSegments: p.requiredSegments.map((name) => name === "C4" ? "C5" : name),
      fixedFields: Object.fromEntries(Object.entries(p.fixedFields).map(([name, value]) => [name === "C4" ? "C5" : name, value])) };
  }

  const errors = [];
  for (const s of p.requiredSegments) if (!dm.segments.find(x => x.srcField === s)) errors.push(`Missing segment SrcFieldName="${s}"`);
  if (p.disallowedFields) for (const s of p.disallowedFields) if (dm.segments.find(x => x.srcField === s)) errors.push(`Disallowed segment "${s}" for ${symbolSize}`);
  if (p.fixedFields) {
    for (const [fname, value] of Object.entries(p.fixedFields)) {
      const f = state.fieldByName.get(fname);
      if (!f) { errors.push(`Missing fixed field "${fname}"`); continue; }
      if ((f.data.defaultValue ?? "") !== value) errors.push(`Field "${fname}" must be "${value}", got "${f.data.defaultValue ?? ""}"`);
  }
}
  validateDataMatrixDerivedState(dmField, state.fieldByName).forEach((issue) => {
    if (issue.code === "missing-source") errors.push(`Missing segment SrcFieldName="${issue.sourceName}"`);
    if (issue.code === "segment-default") errors.push(`Segment "${issue.sourceName}" Default must be "${issue.expected}", got "${issue.actual}"`);
    if (issue.code === "segment-index") errors.push(`Segment #${issue.index} has Index="${issue.actual}", expected "${issue.expected}"`);
    if (issue.code === "calc-data") errors.push(`DataMatrix CalcData must be "${issue.expected}", got "${issue.actual}"`);
  });
  return errors;
}

function purgeFieldsFromTemplate(names) {
  const namesToRemove = [...new Set((names || []).filter((name) => (
    !!name && state.fieldByName.has(name)
  )))];
  if (!namesToRemove.length) return;

  const removed = new Set(namesToRemove);
  state.fields = state.fields.filter(f => !removed.has(f.name));
  namesToRemove.forEach(name => state.fieldByName.delete(name));

  state.fields.forEach(f => {
    const dm = f.barcode?.dataMatrix;
    if (!dm) return;
    const retainedSegments = dm.segments.filter(s => !removed.has(s.srcField));
    if (retainedSegments.length === dm.segments.length) return;
    dm.segments = retainedSegments;
    normalizeDmSegments(dm);
    dm.structureDirty = true;
    synchronizeDataMatrixEditorState(f);
  });

  if (state.selectedName && removed.has(state.selectedName)) state.selectedName = null;
  if (Array.isArray(state.selectedNames)) {
    state.selectedNames = state.selectedNames.filter((name) => !removed.has(name));
  }
  setSelectedNames(state.selectedNames, state.selectedName);
}

function getAutoHiddenFieldGeom(field = null) {
  const fallbackGeom = { x: 0, y: 0, w: mmToInternal(10), h: getClarisoftTextFieldHeightInternal(10) };
  const candidate = field || {
    name: "__AUTO_HIDDEN__",
    fldType: "FixedText",
    printed: false,
    orientation: 0,
    geom: fallbackGeom,
    calcData: "",
    data: { defaultValue: "", userEnterData: "", textEntryMode: "fixed" },
    text: { pitch: 10, xMag: null },
    barcode: null,
    _konva: null
  };
  if (typeof findHiddenFieldEditingPlacementInternal !== "function") return null;
  return findHiddenFieldEditingPlacementInternal(candidate, state.fields, {
    canvasWidth: getCanvasInternalWidth()
  });
}

function ensureFieldExists(name, fixedValueOrNull, options = {}) {
  if (state.fieldByName.has(name)) return true;

  const spec = options.spec || DM_HELPER_SPECS[name] || FIELD_CATALOG[name] || { mode: fixedValueOrNull == null ? "user" : "fixed", defaultValue: "", maxChars: null, pitch: 10 };
  const autoValue = String(fixedValueOrNull ?? spec.defaultValue ?? spec.value ?? "");
  const pitch = spec.pitch ?? 10;
  const geom = {
    x: 0,
    y: 0,
    w: getClarisoftTextFieldWidthInternal(autoValue, pitch),
    h: getClarisoftTextFieldHeightInternal(pitch)
  };
  const factory = spec.mode === "user" ? createServerVariableField : createFixedTextField;
  const f = factory({
    name,
    ln: 1, // Established DataMatrix helper recipe; generic text keeps Ln optional.
    value: autoValue,
    printed: false,
    maxChars: options.spec ? (spec.maxChars ?? null) : (getDataMatrixHelperMaxChars(name, autoValue) ?? spec.maxChars ?? null),
    pitch,
    xMag: null,
    geom
  });
  f.data.editorMaxChars = spec.editorMaxChars ?? null;

  const placementGeom = getAutoHiddenFieldGeom(f);
  if (!placementGeom) {
    const errorCode = `hidden-field-space:${name}`;
    state.validation = {
      ...(state.validation || {}),
      invalidPrintableFieldNames: state.validation?.invalidPrintableFieldNames || [],
      invalidHardwareFieldNames: state.validation?.invalidHardwareFieldNames || [],
      structuralErrors: [...new Set([...(state.validation?.structuralErrors || []), errorCode])]
    };
    return false;
  }
  f.geom = placementGeom;
  if (state.validation?.structuralErrors) {
    state.validation.structuralErrors = state.validation.structuralErrors
      .filter((error) => error !== `hidden-field-space:${name}`);
  }

  state.fields.push(f);
  state.fieldByName.set(name, f);
  return true;
}

function normalizeDmSegments(dm) {
  dm.segments = dm.segments.filter(Boolean);
  dm.segments.forEach((s, i) => s.index = i);
}

globalThis.FIELD_CATALOG = FIELD_CATALOG;
globalThis.createBaseField = createBaseField;
globalThis.createFixedTextField = createFixedTextField;
globalThis.createServerVariableField = createServerVariableField;
globalThis.createPrinterInputField = createPrinterInputField;
globalThis.createCurrentDateField = createCurrentDateField;
globalThis.createOffsetDateField = createOffsetDateField;
globalThis.createCurrentTimeField = createCurrentTimeField;
globalThis.applyTextPitchChange = applyTextPitchChange;
globalThis.applyTextResizeTransform = applyTextResizeTransform;
globalThis.applyDmComposition = applyDmComposition;
