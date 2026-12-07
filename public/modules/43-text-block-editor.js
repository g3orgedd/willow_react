/* Text Block dialog owns drafts and DOM only. A draft reaches the document
 * through normal placement or a single history transaction on Apply. */
let textBlockEditorTarget = null;
let textBlockEditorDocument = null;
let textBlockEditorReturnFocus = null;
let textBlockEditorInitial = null;
let textBlockEditorGeneration = 0;

function textBlockElement(id) { return document.getElementById(id); }
function normalizeTextBlockNewlines(value) { return String(value ?? '').replace(/\r\n?/g, '\n'); }
function textBlockPitchResolution() { return Math.max(1, Number(textBlockEditorTarget?.text?.pitchResolution) || 1); }

function readTextBlockControls() {
  return {
    value: textBlockElement('textBlockValue').value,
    width: mmToInternal(Number(textBlockElement('textBlockWidth').value)),
    height: mmToInternal(Number(textBlockElement('textBlockHeight').value)),
    pitch: Number(textBlockElement('textBlockPitch').value),
    face: textBlockElement('textBlockFont').value,
    style: textBlockElement('textBlockStyle').value,
    minFontSize: Number(textBlockElement('textBlockMinimum').value),
    justification: textBlockElement('textBlockAlignment').querySelector('input:checked')?.value ?? '',
    hyphenation: textBlockElement('textBlockHyphenation').checked
  };
}

function validateTextBlockControls(values) {
  const encoded = normalizeTextBlockNewlines(values.value).replace(/\n/g, '\r\n');
  if (encoded.length > 4096 || encoded.includes('\0')) return 'textBlock.invalidText';
  if (![values.width, values.height].every(value => Number.isFinite(value) && value >= 1)) return 'textBlock.invalidSize';
  const rawPitch = values.pitch * textBlockPitchResolution();
  if (!Number.isInteger(rawPitch) || rawPitch < 1 || rawPitch > 1000 ||
      !Number.isInteger(values.minFontSize) || values.minFontSize < 1 || values.minFontSize > values.pitch) return 'textBlock.invalidFont';
  return '';
}

function syncTextBlockDraftPresentation(values) {
  const { value, face, style, justification, minFontSize, hyphenation } = values;
  const editor = textBlockElement('textBlockValue');
  const alignment = textBlockElement('textBlockAlignment');
  const alignmentInputs = [...alignment.querySelectorAll('input')];
  const selectedIndex = alignmentInputs.findIndex(input => input.checked);
  alignmentInputs.forEach((input, index) => { input.tabIndex = index === Math.max(0, selectedIndex) ? 0 : -1; });
  alignment.style.setProperty('--inspector-segment-index', String(selectedIndex));
  editor.style.fontFamily = face ? `${CSS.escape(face)}, Arial, sans-serif` : 'Arial, sans-serif';
  editor.style.fontWeight = style.includes('bold') ? '700' : '400';
  editor.style.fontStyle = style.includes('italic') ? 'italic' : 'normal';
  editor.style.textAlign = { Left: 'left', Centre: 'center', Right: 'right', Full: 'justify' }[justification] ?? 'left';

  const paragraphs = value.trim();
  const counts = [
    ['Characters', [...value].length],
    ['Paragraphs', paragraphs ? paragraphs.split(/\n\s*\n/).length : 0],
    ['Lines', value ? value.split('\n').length : 0],
  ];
  const plurals = new Intl.PluralRules(getCurrentUiLanguage());
  for (const [label, count] of counts) {
    textBlockElement(`textBlock${label}`).textContent = String(count);
    textBlockElement(`textBlock${label}Label`).textContent = t(`textBlock.${label.toLowerCase()}.${plurals.select(count)}`);
  }
  textBlockElement('textBlockAdvancedSummary').textContent = t('textBlock.advancedSummary', {
    minimum: minFontSize || '—',
    wrap: t(hyphenation ? 'textBlock.wrapOn' : 'textBlock.wrapOff')
  });
}

function setTextBlockAdvanced(expanded) {
  textBlockElement('textBlockAdvanced').classList.toggle('is-collapsed', !expanded);
  textBlockElement('textBlockAdvancedToggle').setAttribute('aria-expanded', String(expanded));
  textBlockElement('textBlockAdvancedBody').inert = !expanded;
}

function syncTextBlockModeLabels() {
  textBlockElement('textBlockTitle').textContent = t(textBlockEditorTarget ? 'textBlock.edit' : 'textBlock.title');
  const confirm = textBlockElement('btnConfirmTextBlock');
  confirm.textContent = t(textBlockEditorTarget ? 'textBlock.apply' : 'textBlock.place');
  confirm.setAttribute('data-tooltip', t('textBlock.confirmShortcut', { action: confirm.textContent }));
}

function setTextBlockError(key = '') {
  const error = textBlockElement('textBlockError');
  error.dataset.errorKey = key;
  error.textContent = key ? t(key) : '';
}

function syncTextBlockControls(showError = false) {
  const values = readTextBlockControls();
  const maximum = Math.max(1, Number.isFinite(values.pitch) ? Math.floor(values.pitch) : 10);
  textBlockElement('textBlockMinimum').max = String(maximum);
  const error = validateTextBlockControls(values);
  textBlockElement('btnConfirmTextBlock').disabled = !!error;
  if (showError || !error) setTextBlockError(error);
  syncTextBlockDraftPresentation(values);
  for (const id of ['textBlockWidth', 'textBlockHeight', 'textBlockPitch', 'textBlockMinimum']) {
    if (typeof syncCustomNumberControl === 'function') syncCustomNumberControl(textBlockElement(id));
  }
  return !error;
}

function refreshTextBlockFontChoices(face) {
  const select = textBlockElement('textBlockFont');
  const families = typeof getAvailableTextFontFamilies === 'function' ? getAvailableTextFontFamilies() : ['Arial'];
  if (!families.includes(face)) families.unshift(face);
  select.replaceChildren(...families.map(name => {
    const option = document.createElement('option'); option.value = name; option.textContent = name; return option;
  }));
  select.value = face;
  if (typeof syncCustomSelectControl === 'function') syncCustomSelectControl(select);
}

function openTextBlockModal(field = null) {
  if (!state.xmlDoc) { openNotificationModal(t('dialog.notification.openFileFirst')); return; }
  clearPendingCanvasPlacement();
  const generation = ++textBlockEditorGeneration;
  textBlockEditorTarget = field?.fldType === 'ComplexText' ? field : null;
  textBlockEditorDocument = state.xmlDoc;
  textBlockEditorReturnFocus = document.activeElement;
  const target = textBlockEditorTarget;
  const face = target?.text?.face || 'Arial';
  textBlockElement('textBlockValue').value = normalizeTextBlockNewlines(target ? target.data?.defaultValue ?? target.calcData : 'Block Field');
  textBlockElement('textBlockWidth').value = ((target?.block?.width ?? target?.geom?.w ?? 2000) / 100).toFixed(2);
  textBlockElement('textBlockHeight').value = ((target?.block?.height ?? target?.geom?.h ?? 2000) / 100).toFixed(2);
  const pitchResolution = textBlockPitchResolution();
  const pitch = target ? (typeof getEffectiveTextPitch === 'function' ? getEffectiveTextPitch(target, 13) : target.text?.pitch ?? 13) : 10;
  textBlockElement('textBlockPitch').value = String(pitch / pitchResolution);
  textBlockElement('textBlockPitch').step = String(1 / pitchResolution);
  textBlockElement('textBlockPitch').min = String(1 / pitchResolution);
  textBlockElement('textBlockPitch').max = String(1000 / pitchResolution);
  textBlockElement('textBlockMinimum').value = String(target?.block?.minFontSize ?? 4);
  for (const input of textBlockElement('textBlockAlignment').querySelectorAll('input')) {
    input.checked = input.value === (target?.block?.justification || 'Left');
  }
  textBlockElement('textBlockHyphenation').checked = !!target?.block?.hyphenation;
  textBlockElement('textBlockStyle').value = [target?.text?.bold ? 'bold' : '', target?.text?.italic ? 'italic' : ''].filter(Boolean).join(' ') || 'normal';
  refreshTextBlockFontChoices(face);
  syncTextBlockModeLabels();
  setTextBlockAdvanced(false);
  setTextBlockError();
  textBlockEditorInitial = readTextBlockControls();
  syncTextBlockControls();
  const modal = textBlockElement('textBlockModal');
  modal.classList.remove('hidden'); modal.setAttribute('aria-hidden', 'false');
  modal.querySelector('.templateWizard__content')?.scrollTo(0, 0);
  document.body.classList.add('modal-open');
  if (typeof enhanceSelectControls === 'function') enhanceSelectControls(modal);
  const editor = textBlockElement('textBlockValue');
  editor.focus({ preventScroll: true });
  editor.setSelectionRange(0, 0);
  editor.scrollTop = 0;
  if (typeof initTextFontCatalog === 'function') Promise.resolve(initTextFontCatalog()).then(() => {
    if (generation === textBlockEditorGeneration) refreshTextBlockFontChoices(textBlockElement('textBlockFont').value || face);
  }).catch(() => {});
}

function closeTextBlockModal() {
  const modal = textBlockElement('textBlockModal');
  if (!modal || modal.classList.contains('hidden')) return;
  if (typeof activeCustomSelect !== 'undefined' && activeCustomSelect?.selectEl?.closest('#textBlockModal')) closeCustomSelect();
  textBlockEditorGeneration++;
  modal.classList.add('hidden'); modal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('modal-open');
  textBlockEditorTarget = null; textBlockEditorDocument = null; textBlockEditorInitial = null;
  textBlockEditorReturnFocus?.focus?.({ preventScroll: true });
}

function confirmTextBlockModal() {
  if (!syncTextBlockControls(true)) return;
  if (state.xmlDoc !== textBlockEditorDocument || (textBlockEditorTarget && !state.fields.includes(textBlockEditorTarget))) {
    setTextBlockError('textBlock.documentChanged'); return;
  }
  const values = readTextBlockControls(), initial = textBlockEditorInitial, target = textBlockEditorTarget;
  const changed = key => values[key] !== initial[key];
  if (target) {
    if (!Object.keys(values).some(changed)) { closeTextBlockModal(); return; }
    pushHistory();
    if (changed('value')) {
      target.data.defaultValue = values.value.replace(/\r?\n/g, '\r\n');
      target.calcData = target.data.defaultValue;
      if (target.data.hasVarText) target.data.userEnterData = target.data.defaultValue;
    }
    target.block ||= {};
    for (const key of ['width', 'height', 'minFontSize', 'justification']) if (changed(key)) target.block[key] = values[key];
    if (changed('hyphenation')) target.block.hyphenation = values.hyphenation ? 1 : 0;
    if (changed('width')) target.geom.w = values.width;
    if (changed('height')) target.geom.h = values.height;
    target.text ||= {};
    if (changed('face')) target.text.face = values.face;
    if (changed('pitch')) target.text.pitch = Math.round(values.pitch * textBlockPitchResolution());
    if (changed('style')) { target.text.bold = values.style.includes('bold'); target.text.italic = values.style.includes('italic'); }
    target._nativeTextFontDirty = true;
    target._nativeTextGeometryDirty = true;
    if (state.subImage) state.subImage.usedSizeDirty = true;
    if (typeof synchronizeDependentDataMatrices === 'function') synchronizeDependentDataMatrices(target.name);
    closeTextBlockModal();
    constrainCurrentFieldPositionsInternal([target]); renderAll();
  } else {
    const options = { value: values.value.replace(/\r?\n/g, '\r\n'), width: values.width, height: values.height,
      block: { width: values.width, height: values.height, minFontSize: values.minFontSize,
        justification: values.justification, hyphenation: values.hyphenation ? 1 : 0, compatibility: 0 },
      text: { face: values.face, pitch: values.pitch, bold: values.style.includes('bold'), italic: values.style.includes('italic') } };
    closeTextBlockModal();
    beginCanvasPlacement({ kind: 'field', fldType: 'ComplexText', toolButtonId: 'addTextBlock', options });
  }
}

function createTextBlockField(options = {}) {
  const width = Math.max(1, Number(options.width ?? options.block?.width) || 2000);
  const height = Math.max(1, Number(options.height ?? options.block?.height) || 2000);
  const field = createBaseField({ name: options.name || getNextClarisoftFieldName(state.fields.map(field => field.name)),
    fldType: 'ComplexText', value: String(options.value ?? 'Block Field'), dataType: 0, staticAttr: null, ln: 1,
    geom: { x: 0, y: 0, w: width, h: height }, pitch: options.text?.pitch ?? 10 });
  field.text = { ...field.text, ...options.text };
  field.block = { clsid: '{9A1D9CED-4EA5-11D5-8DAE-0050DAFE8A9F}', width, height,
    minFontSize: 4, compatibility: 0, justification: null, hyphenation: null, ...options.block };
  delete field._nativeTextGeometryDirty;
  return field;
}

function addTextBlockField(options = {}) {
  if (!state.xmlDoc) return false;
  pushHistory();
  const field = createTextBlockField(options);
  applyNewFieldPlacementToGeom(field.geom, options.position || { x: mmToInternal(2), y: mmToInternal(2) }, field);
  state.fields.push(field); state.fieldByName.set(field.name, field);
  if (state.subImage) state.subImage.usedSizeDirty = true;
  selectField(field.name); renderAll(); return true;
}

function buildTextBlockProps(field) {
  const wrap = document.createElement('div'); wrap.className = 'form';
  const actions = document.createElement('div'); actions.className = 'inspectorActionList';
  const button = document.createElement('button'); button.id = 'btnEditTextBlock';
  button.className = 'btn btn--ghost btn--wide inspectorAction__button inspectorAction__button--compact'; button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-controls', 'textBlockModal');
  const icon = document.createElement('img'); icon.className = 'buttonIcon';
  icon.src = '/resourses/Icons/printer/description_24dp.svg'; icon.alt = ''; icon.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span'); label.textContent = t('textBlock.edit');
  button.append(icon, label); button.addEventListener('click', () => openTextBlockModal(field));
  actions.appendChild(button); appendInspectorItem(wrap, 'content', actions, { fullWidth: true });
  return wrap;
}

function initTextBlockEditor() {
  const modal = textBlockElement('textBlockModal');
  if (!modal || modal.dataset.initialized === 'true') return;
  modal.dataset.initialized = 'true';
  textBlockElement('addTextBlock')?.addEventListener('click', () => openTextBlockModal());
  textBlockElement('btnCancelTextBlock')?.addEventListener('click', closeTextBlockModal);
  modal.querySelector('[data-text-block-close]')?.addEventListener('click', closeTextBlockModal);
  textBlockElement('btnConfirmTextBlock')?.addEventListener('click', confirmTextBlockModal);
  const advancedToggle = textBlockElement('textBlockAdvancedToggle');
  advancedToggle.addEventListener('click', () => setTextBlockAdvanced(advancedToggle.getAttribute('aria-expanded') !== 'true'));
  enhanceSelectControls(modal);
  for (const id of ['textBlockFont', 'textBlockStyle']) {
    textBlockElement(id)._customSelectButton?.setAttribute('aria-labelledby', `${id}Label`);
  }
  onUiLanguageChange(() => {
    if (modal.classList.contains('hidden')) return;
    syncTextBlockModeLabels();
    syncTextBlockDraftPresentation(readTextBlockControls());
    setTextBlockError(textBlockElement('textBlockError').dataset.errorKey);
    syncCustomSelectControl(textBlockElement('textBlockStyle'));
  });
  modal.addEventListener('input', () => syncTextBlockControls(true));
  modal.addEventListener('change', () => syncTextBlockControls(true));
  modal.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeTextBlockModal(); return; }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); confirmTextBlockModal(); return; }
    if (event.key !== 'Tab' || event.defaultPrevented) return;
    const controls = [...modal.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]')]
      .filter(element => element.tabIndex >= 0 && !element.closest('[inert]') && element.getClientRects().length);
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
}

globalThis.initTextBlockEditor = initTextBlockEditor;
globalThis.openTextBlockModal = openTextBlockModal;
