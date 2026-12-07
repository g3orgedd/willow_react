/* Editor DOM/event ownership remains here; rules and layout decisions are Rust. */
(function (root) {
  'use strict';
  if (!root.glyphRust) throw new Error('Glyph Rust editor UI rules are not initialized.');
  const call = (method, args) => (root.glyphRust.callUtf16 || root.glyphRust.call)('editorUi.' + method, args);
  const number = value => Number.isFinite(value) ? value : String(value);
  root.getInspectorFieldModel = field => call('fieldModel', { type: field?.fldType, hasMatrix: !!field?.barcode?.dataMatrix });
  root.getInspectorDateTypeEdit = (field, value) => call('dateTypeEdit', { type: field.fldType, value });
  root.normalizeInspectorNumericEdit = (value, kind, min = null, max = null) => {
    const result = call('numericEdit', { value: number(Number(value)), kind, min: number(Number(min)), max: number(Number(max)) });
    return result && typeof result === 'object' && result.__glyphEditorUiNumber != null ? Number(result.__glyphEditorUiNumber) : result;
  };
  root.getDataMatrixSegmentEditPlan = (count, action, index = -1, value = undefined) => call('segmentEdit', { count, action, index, value });
  root.appendTextFontControls = (wrap, fields) => {
    const targets = fields.filter(supportsFontSizeEditing);
    if (!targets.length) return;
    const faces = targets.map(getEffectiveTextFontFamily), styles = targets.map(getTextFieldFontStyle), available = getAvailableTextFontFamilies();
    const model = call('fontModel', { faces, styles, available, unavailable: faces.map(face => !isTextFontAvailable(face)) });
    const options = available.map(face => ({ value: face, label: face }));
    model.missing.forEach(index => { const face = faces[index]; options.push({ value: face, label: `${face} (${t('field.fontUnavailable')})` }); });
    if (model.mixedFace) options.unshift({ value: '', label: t('common.mixed') });
    const faceSelect = createMaterialSelect(options, model.face, face => {
      if (face && isTextFontAvailable(face)) applyTextFontChange(targets, { face });
    });
    faceSelect.dataset.fontFaceSelect = '1';
    appendInspectorItem(wrap, 'text', fieldRow(t('field.fontFamily'), faceSelect), { fullWidth: true });
    if (model.unavailable) {
      const note = document.createElement('div');
      note.className = 'note';
      note.textContent = t('field.fontUnavailablePreview');
      appendInspectorItem(wrap, 'text', note, { fullWidth: true });
    }
    const styleOptions = [
      { value: 'normal', label: t('field.fontRegular') }, { value: 'bold', label: t('field.fontBold') },
      { value: 'italic', label: t('field.fontItalic') }, { value: 'bold italic', label: t('field.fontBoldItalic') },
    ];
    if (model.mixedStyle) styleOptions.unshift({ value: '', label: t('common.mixed') });
    appendInspectorItem(wrap, 'text', fieldRow(t('field.fontStyle'), createMaterialSelect(styleOptions, model.style, style => {
      const change = call('fontStyleEdit', { style });
      if (change) applyTextFontChange(targets, change);
    })), { fullWidth: true });
  };
  root.getInspectorSectionPreferences = () => {
    if (inspectorSectionPreferences) return inspectorSectionPreferences;
    try {
      const stored = JSON.parse(window.localStorage?.getItem(INSPECTOR_SECTION_STORAGE_KEY) || '{}');
      inspectorSectionPreferences = new Map(call('preferences', { entries: Object.entries(stored || {}) }));
    } catch { inspectorSectionPreferences = new Map(); }
    return inspectorSectionPreferences;
  };
  root.buildInspectorSections = (...propertyGroups) => {
    const items = propertyGroups.filter(Boolean).flatMap(group => Array.from(group.children));
    const sections = call('sections', { names: items.map(item => item.dataset.inspectorGroup || 'basic'), order: INSPECTOR_PROPERTY_SECTION_ORDER });
    const sectionList = document.createElement('div');
    sectionList.className = 'inspectorSectionList';
    sections.forEach(({ name: sectionName, indices }) => {
      const section = document.createElement('section');
      section.className = `inspectorSection inspectorSection--${sectionName}`;
      const title = document.createElement('div');
      title.className = 'inspectorSection__title';
      title.textContent = t(`inspector.section.${sectionName}`);
      const grid = document.createElement('div');
      grid.className = 'inspectorSection__grid';
      indices.forEach(index => grid.appendChild(items[index]));
      section.appendChild(title);
      section.appendChild(grid);
      initializeInspectorSection(section, `object-${sectionName}`);
      sectionList.appendChild(section);
    });
    return sectionList;
  };
  root.selectField = (name, opts = {}) => {
    const plan = call('selection', { name, additive: !!opts.additive, toggle: !!opts.toggle,
      exists: state.fieldByName.has(name), selected: name && opts.additive ? getSelectedNames() : [] });
    if (plan.activate) activateInspectorTab('object');
    if (plan.set) {
      if (!name) setSelectedNames(plan.names);
      else setSelectedNames(plan.names, name);
    }
    renderSelectionPanels();
    renderFieldLists();
  };
  root.focusTemplateInspectionIssue = issue => {
    const field = state.fieldByName.get(issue?.field);
    const model = call('focusIssue', { issue: { subImage: !!issue?.subImage, code: issue?.code },
      hasDocument: !!state.xmlDoc, hasField: !!field, hasMatrix: !!field?.barcode?.dataMatrix });
    if (!model.eligible) return false;
    if (elInspectorPanel?.dataset.collapsed === 'true') setInspectorCollapsed(false);
    selectField(field.name);
    if (!field._konva && shouldRenderFieldOnCanvas(field)) renderObjects();
    renderUI();
    const section = elPropsPanel.querySelector(`.inspectorSection--${model.section}`);
    if (section) setInspectorSectionExpanded(section, true, false);
    requestAnimationFrame(() => {
      if (state.fieldByName.get(field.name) !== field || state.selectedName !== field.name) return;
      centerOnField(field);
      if (section?.getClientRects().length) section.scrollIntoView({ block: 'nearest' });
    });
    return true;
  };
  root.isCanvasEditableTextField = field => call('editable', { type: field?.fldType });
  root.synchronizeDependentDataMatrices = (sourceName = null) => {
    const fields = state.fields;
    if (sourceName) for (const field of fields) {
      if (linkedBarcodeUsesSource(field, sourceName)) synchronizeLinkedBarcodeValue(field);
    }
    const indices = call('dependents', { source: sourceName, fields: fields.map(field => ({
      hasMatrix: !!field.barcode?.dataMatrix,
      sources: sourceName && field.barcode?.dataMatrix ? field.barcode.dataMatrix.segments.map(segment => segment.srcField) : [],
    })) });
    indices.forEach(index => synchronizeDataMatrixEditorState(fields[index]));
  };
  root.positionCustomSelectMenu = selectEl => {
    const controlRoot = selectEl._customSelectRoot, button = selectEl._customSelectButton;
    if (!controlRoot || !button) return;
    const menu = getCustomSelectMenu(), rect = button.getBoundingClientRect(), viewport = window.visualViewport;
    const args = { rect: { left: number(rect.left), top: number(rect.top), bottom: number(rect.bottom), width: number(rect.width) },
      viewport: { left: number(viewport?.offsetLeft || 0), top: number(viewport?.offsetTop || 0),
        width: number(viewport?.width || window.innerWidth), height: number(viewport?.height || window.innerHeight) },
      requestedWidth: number(Number(selectEl.dataset.menuWidth)), centered: selectEl.id === 'precisionMoveStep' };
    const initial = call('menuWidth', args);
    menu.style.width = `${initial.width}px`;
    menu.style.maxHeight = `${initial.maxHeight}px`;
    args.preferredHeight = number(menu.offsetHeight);
    const height = call('menuHeight', args);
    menu.style.maxHeight = `${height.maxHeight}px`;
    args.renderedHeight = number(menu.offsetHeight);
    const position = call('menuPosition', args);
    menu.style.left = `${position.left}px`;
    menu.style.top = `${position.top}px`;
  };
  root.selectStringOptions = (value, options, onChange) => {
    const current = value ?? '';
    const model = call('stringOptions', { current, options });
    const list = [...(model.custom ? [current] : []), ...model.indices.map(index => options[index])];
    return createMaterialSelect(list.map(option => ({ value: option, label: option })), current, onChange);
  };
  root.getSupportedSeparatorValue = (value, options, fallback) => call('separatorValue', { value, options: options.map(option => option.value), fallback });
  root.getSeparatorLabelKey = value => call('separatorKey', { value });
  root.selectDateFormat = (value, locale, onChange) => {
    const model = call('dateOptions', { format: value || '', locale: locale || '', options: DATE_TEXT_FORMAT_OPTIONS.map(option => option.value) });
    const options = [...(model.custom ? [{ value: model.current, format: model.format, locale: model.locale, label: model.format }] : []),
      ...model.indices.map(index => DATE_TEXT_FORMAT_OPTIONS[index])];
    return createMaterialSelect(options, model.current, nextValue => {
      const selected = options.find(option => option.value === nextValue);
      onChange(selected?.format ?? model.format, selected?.locale ?? model.locale);
    });
  };
  root.syncTextFieldModalControls = () => {
    if (!elTextFieldModal) return;
    const presetMode = !!elTextFieldModePresets?.checked;
    const controls = TEXT_FIELD_PRESETS.map(preset => ({
      checkbox: elTextFieldModal.querySelector(`[data-text-preset="${preset.id}"]`), value: getTextFieldPresetValueControl(preset.id),
    }));
    const model = call('textModal', { presetMode, presets: TEXT_FIELD_PRESETS.map((preset, index) => ({
      exists: state.fieldByName.has(preset.name), checked: !!controls[index].checkbox?.checked,
      value: controls[index].value?.value, hasVariants: !!preset.values, defaultPreview: preset.values?.join(' / '),
    })) });
    const modeChanged = elTextFieldPresetList && elTextFieldPresetList.hidden === presetMode;
    const finishResize = modeChanged ? beginTextFieldModalResize() : () => {};
    if (elTextFieldPresetList) elTextFieldPresetList.hidden = !presetMode;
    const fixedHint = $('textFieldModeFixedDescription');
    if (fixedHint) fixedHint.hidden = presetMode;
    [elTextFieldModeFixed, elTextFieldModePresets].forEach(input => {
      input?.closest('.textFieldMode')?.classList.toggle('fieldFilter__button--active', !!input.checked);
    });
    TEXT_FIELD_PRESETS.forEach((preset, index) => {
      const { checkbox, value: valueControl } = controls[index], rowModel = model.rows[index];
      const row = elTextFieldModal.querySelector(`[data-text-preset-row="${preset.id}"]`);
      const status = elTextFieldModal.querySelector(`[data-text-preset-status="${preset.id}"]`);
      if (checkbox) { checkbox.disabled = rowModel.disabled; checkbox.checked = rowModel.checked; }
      row?.classList.toggle('is-disabled', rowModel.disabled);
      row?.setAttribute('aria-disabled', String(rowModel.disabled));
      if (status) status.textContent = rowModel.disabled ? t('dialog.textField.alreadyAdded') : '';
      if (valueControl) {
        const showVariant = rowModel.showVariant;
        const variantRow = elTextFieldModal.querySelector(`[data-text-preset-variant="${preset.id}"]`);
        if (variantRow) variantRow.hidden = !showVariant;
        if (!showVariant && valueControl._customSelectRoot?.classList.contains('is-open')) closeCustomSelect();
        valueControl.disabled = !showVariant;
        valueControl.required = showVariant;
        valueControl.setAttribute('aria-label', t('dialog.textField.valueFor', { name: preset.name }));
        if (typeof syncCustomSelectControl === 'function') syncCustomSelectControl(valueControl);
        valueControl._customSelectButton?.setAttribute('aria-required', String(showVariant));
        const preview = elTextFieldModal.querySelector(`[data-text-preset-preview="${preset.id}"]`);
        if (preview) { preview.textContent = rowModel.preview; preview.title = rowModel.preview; }
      }
    });
    const counter = $('textFieldSelectionCount');
    if (counter) {
      counter.hidden = !presetMode;
      counter.textContent = t('dialog.textField.selectedCount', { count: model.selectedCount });
    }
    setTextFieldPresetError();
    if (elBtnConfirmTextField) elBtnConfirmTextField.disabled = model.disabled;
    finishResize();
  };
  root.syncDataMatrixModalControls = () => {
    if (!elDataMatrixModal) return;
    const model = call('matrixModal', { symbolSize: elNewDataMatrixSymbolSize?.value ?? '', snValue: elNewDataMatrixSnValue?.value ?? '' });
    elDataMatrixModal.querySelectorAll('[data-dm-sn-length]').forEach(button => {
      const isActive = button.dataset.dmSnLength === model.snLength;
      button.classList.toggle('fieldFilter__button--active', isActive);
      button.setAttribute('aria-pressed', String(isActive));
    });
    if (elBtnConfirmDataMatrix) elBtnConfirmDataMatrix.disabled = model.disabled;
    setDataMatrixModalError();
  };
  root.GLYPH_RUST_EDITOR_UI_INSTALLED = true;
})(globalThis);
