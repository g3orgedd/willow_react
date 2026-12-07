/* Renderer model bridge. DOM/Konva references and presentation effects stay here;
 * source comparison, selection, search and template changes execute in Rust. */
(function(root) {
  'use strict';
  const call = (method, args) => {
    const encoded = JSON.parse(JSON.stringify(args, (_key, value) => typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))
      ? { __glyphRendererNumber: Object.is(value, -0) ? '-0' : String(value) } : value));
    const result = root.glyphRust.callUtf16('rendererRules.' + method, encoded);
    return JSON.parse(JSON.stringify(result), (_key, value) => value && typeof value === 'object' && '__glyphRendererNumber' in value ? Number(value.__glyphRendererNumber) : value);
  };
  const fieldModel = field => field && ({ name: field.name, sourceName: field.sourceName, fldType: field.fldType,
    printed: field.printed, orientation: field.orientation, geom: field.geom, graphic: Boolean(field.graphic),
    barcode: field.barcode && { nativeType: field.barcode.nativeType, code128: Boolean(field.barcode.code128), qr: Boolean(field.barcode.qr), dataMatrix: field.barcode.dataMatrix && { symbolSize: field.barcode.dataMatrix.symbolSize } } });
  root.encodeCode128 = value => {
    const text = String(value ?? '');
    // Code 128 accepts ASCII only, including control codes and DEL.
    if (/[^\x00-\x7f]/.test(text)) return null;
    return root.glyphRust.call('code128.encode', { value: text });
  };
  root.getSourcePrintableGeometrySnapshot = () => {
    const subImage = state?.xmlDoc?.querySelector?.('SubImage');
    return call('source.snapshot', { source: subImage && { children: Array.from(subImage.children || [], node => ({ tag: node.tagName,
      name: node.getAttribute?.('Name'), children: Array.from(node.children || [], child => ({ tag: child.tagName, text: child.textContent })) })) } });
  };
  root.getPrintableGeometrySourceDiff = (fields = state?.fields) => call('source.diff', {
    source: root.getSourcePrintableGeometrySnapshot(), fields: Array.isArray(fields) ? fields.map(fieldModel) : fields,
  });
  root.hasPrintableGeometryChangedFromSourceXml = (fields = state?.fields) => {
    const result = root.getPrintableGeometrySourceDiff(fields);
    return result.sourceAvailable ? result.changed : null;
  };
  root.syncUsedImageSizeFromPrintableFields = (_now = new Date(), options = {}) => {
    const args = { subImage: state?.subImage, fields: (state?.fields || []).map(fieldModel), sourceDiff: options.sourceDiff };
    let result = call('source.usedSize', args);
    if (result.request === 'sourceDiff') result = call('source.usedSize', { ...args, sourceDiff: root.getPrintableGeometrySourceDiff(state.fields) });
    if (result.updates) Object.assign(state.subImage, result.updates);
    return result.size;
  };
  root.validateTemplateSizeInsideHardware = (options = {}) => {
    state.validation = call('source.hardwareValidation', { validation: state.validation, prefix: TEMPLATE_HARDWARE_LIMIT_ERROR_PREFIX,
      errors: getTemplateHardwareLimitValidationErrors(options) });
    return state.validation;
  };
  root.getHardwareAreaBoundsInternal = (options = {}) => call('template.hardwareArea', { maxWidth: options.maxWidth, maxHeight: options.maxHeight,
    capabilities: typeof getKnownPrinterCapabilities === 'function' ? getKnownPrinterCapabilities(options.printerModel ?? state?.docMeta?.printerModel) : null });

  // Indices retain native Map keys (and object references) across the JSON ABI.
  const selectionSnapshot = () => {
    const keys = Array.from(state.fieldByName.keys()), indices = new Map(keys.map((key, index) => [key, index]));
    return { keys, indices, args: { selected: Array.isArray(state.selectedNames) ? state.selectedNames.map(name => indices.get(name)) : null,
      primary: indices.get(state.selectedName), primaryValue: state.selectedName } };
  };
  root.getSelectedNames = () => {
    const snapshot = selectionSnapshot(); return call('selection.get', snapshot.args).map(index => snapshot.keys[index]);
  };
  root.getSelectedFields = () => root.getSelectedNames().map(name => state.fieldByName.get(name)).filter(Boolean);
  root.isFieldSelected = name => { const snapshot = selectionSnapshot(); return call('selection.has', { ...snapshot.args, name: snapshot.indices.get(name) }); };
  root.setSelectedNames = (names, primaryName = null) => {
    const snapshot = selectionSnapshot(), result = call('selection.set', { names: (names || []).map(name => snapshot.indices.get(name)),
      primary: snapshot.indices.get(primaryName), primaryValue: primaryName });
    state.selectedNames = result.names.map(index => snapshot.keys[index]); state.selectedName = result.primary == null ? null : snapshot.keys[result.primary];
    if (typeof schedulePersistActiveTemplateTab === 'function') schedulePersistActiveTemplateTab();
  };
  root.isTextSelectionBoundsField = field => call('selection.textBounds', { field: fieldModel(field) });
  root.shouldRenderFieldOnCanvas = field => call('selection.visibility', { field: fieldModel(field), showHidden: state.showHiddenOnCanvas,
    selected: root.isFieldSelected(field?.name) });
  root.isSelectionOnlyHiddenField = field => call('selection.visibility', { field: fieldModel(field), showHidden: state.showHiddenOnCanvas,
    selected: root.isFieldSelected(field?.name), selectionOnly: true });
  root.getFieldListPresentation = field => {
    const plan = call('selection.presentation', { field: field && { ...fieldModel(field), data: field.data } });
    if (plan.fallback) return { icon: plan.icon, label: getFieldSubtypeLabel(field) };
    const label = t(plan.key); return { icon: plan.icon, label: plan.suffix ? `${label} · ${plan.suffix}` : label };
  };
  root.selectFieldFromList = (field, visibleNames = [], event = null, options = {}) => {
    const plan = call('selection.list', { name: field.name, visible: visibleNames, shift: Boolean(event?.shiftKey),
      selectedName: state.selectedName, anchor: fieldListSelectionAnchorName });
    if (plan.changeAnchor && !event?.shiftKey) fieldListSelectionAnchorName = field.name;
    root.setSelectedNames(plan.names, field.name);
    if (plan.changeAnchor && event?.shiftKey) fieldListSelectionAnchorName = field.name;
    activateInspectorTab('object'); if (options.center !== false) centerOnField(field); renderAll();
  };
  root.selectFieldForListMenu = field => {
    if (!call('selection.menu', { selected: root.isFieldSelected(field.name) })) return false;
    fieldListSelectionAnchorName = field.name; root.setSelectedNames([field.name], field.name); activateInspectorTab('object'); renderAll(); return true;
  };
  root.renderFieldLists = () => {
    const args = { fields: state.fields.map(field => ({ printed: field.printed })), filter: activeFieldFilter, query: (elSearch.value || '').toLowerCase() };
    let plan = call('selection.rows', args);
    if (plan.request === 'nameKeys') plan = call('selection.rows', { ...args,
      nameKeys: Object.fromEntries(plan.indices.map(index => [index, state.fields[index].name.toLowerCase()])) });
    document.querySelectorAll('[data-field-filter-count]').forEach(count => { count.textContent = String(plan.counts[count.dataset.fieldFilterCount] ?? 0); });
    elFieldFilterButtons.forEach(button => {
      const active = button.dataset.fieldFilter === activeFieldFilter;
      button.classList.toggle('fieldFilter__button--active', active); button.setAttribute('aria-pressed', String(active));
      button.setAttribute('aria-selected', String(active)); button.tabIndex = active ? 0 : -1;
    });
    elFieldsList.innerHTML = '';
    if (plan.empty) { const empty = document.createElement('div'); empty.className = 'note leftPanelSearch__empty';
      empty.setAttribute('role', 'status'); empty.textContent = t('panel.search.noResults'); elFieldsList.appendChild(empty); }
    const filtered = plan.indices.map(index => state.fields[index]), visibleNames = filtered.map(field => field.name);
    for (const field of filtered) elFieldsList.appendChild(makeListItem(field, visibleNames));
  };
  const templateSnapshot = () => ({ subImage: state.subImage, docMeta: state.docMeta, canvasWidth: getCanvasInternalWidth(), canvasHeight: getCanvasInternalHeight() });
  root.getTemplateSizePanelModel = () => call('template.sizeModel', { ...templateSnapshot(), capabilities: getKnownPrinterCapabilities(state.docMeta.printerModel) });
  root.updateTemplateSize = (width, height, options = {}) => {
    const plan = call('template.resize', { ...templateSnapshot(), hasDocument: Boolean(state.xmlDoc), width, height,
      changedDimension: options.changedDimension, capabilities: getKnownPrinterCapabilities(state.docMeta.printerModel) });
    if (!plan) return;
    pushHistory(); Object.assign(state.subImage, plan.updates);
    if (plan.widthChanged) stackHiddenFieldsOutsideTemplate(state.fields, plan.updates.workspaceWidth, { previousCanvasWidthInternal: plan.previousWidth, autoColumnOnly: true });
    renderAll();
  };
  root.updateTemplateTarget = (printerModel, printMode) => {
    const input = { ...templateSnapshot(), hasDocument: Boolean(state.xmlDoc), printerModel, printMode, modes: EMPTY_TEMPLATE_PRINT_MODES };
    const identity = call('template.targetIdentity', input), plan = call('template.target', { ...input, identity, capabilities: getKnownPrinterCapabilities(identity.printerModel) });
    if (!plan) return;
    pushHistory(); Object.assign(state.subImage, plan.subImage); Object.assign(state.docMeta, plan.docMeta); renderAll();
  };
  root.GLYPH_RUST_RENDERER_RULES_INSTALLED = true;
})(globalThis);
