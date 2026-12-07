/* Image import owns browser files and dialog state. CIFF stores the resulting
 * graphic through the same field/history/placement pipeline as other objects. */
let imageEditorFile = null;
let imageEditorPrepared = null;
let imageEditorRequest = 0;
let imageEditorRasterRequest = 0;
let imageEditorTarget = null;
let imageEditorDocument = null;
let imageEditorReturnFocus = null;
let imageEditorBusy = false;
let imageEditorRasterReady = false;

function imageEditorElement(id) { return document.getElementById(id); }

function syncImageThresholdControl() {
  const input = imageEditorElement('imageThreshold');
  const value = Math.max(0, Math.min(255, Number(input.value) || 0));
  imageEditorElement('imageThresholdValue').textContent = String(value);
  input.setAttribute('aria-valuetext', String(value));
  input.parentElement?.style.setProperty('--zoom-slider-fraction', String(value / 255));
}

function setImageEditorFileLabel(value) {
  const label = imageEditorElement('imageFileName');
  if (label) { label.textContent = value; label.title = value; }
}

function setImageEditorDragActive(active) {
  const classes = imageEditorElement('imageDropZone').classList;
  if (active) classes.add('is-file-dragging');
  else classes.remove('is-file-dragging');
}

function selectImageEditorFile(file) {
  if (!file || imageEditorElement('imageModal').classList.contains('hidden')) return;
  imageEditorFile = file;
  setImageEditorFileLabel(file.name);
  imageEditorPrepared = null;
  imageEditorElement('imagePixelSize').textContent = '';
  return updateImageEditorPreview(true);
}

async function displayImageEditorRaster(raster, width, height, isCurrent) {
  const preview = imageEditorElement('imagePreview');
  // Fit the frame's physical aspect ratio even when printer dots are not square.
  const aspect = width / height;
  preview.style.width = `min(100cqw, ${100 * aspect}cqh)`;
  preview.style.aspectRatio = String(aspect);
  preview.src = raster.toDataURL('image/png');
  await preview.decode?.();
  if (!isCurrent()) return false;
  preview.hidden = false;
  imageEditorElement('imagePreviewEmpty').hidden = true;
  return true;
}

async function showExistingImageEditorPreview(field) {
  const request = imageEditorRequest;
  const current = () => request === imageEditorRequest && field === imageEditorTarget;
  try {
    const entry = await prepareGraphicPreview(field);
    if (!current()) return;
    if (!entry?.image) throw new Error(t('image.missing'));
    const node = makeGraphicPreviewNode(field, field.geom.w, field.geom.h);
    try {
      let raster = node._glyphGraphicRaster;
      if (!raster) throw new Error(t('image.invalidSize'));
      const angle = Number(field.orientation) || 0;
      const swapped = angle === 90 || angle === 270;
      if (angle) {
        const canvas = document.createElement('canvas');
        canvas.width = swapped ? raster.height : raster.width;
        canvas.height = swapped ? raster.width : raster.height;
        const context = canvas.getContext('2d');
        if (angle === 90) context.translate(canvas.width, 0);
        if (angle === 180) context.translate(canvas.width, canvas.height);
        if (angle === 270) context.translate(0, canvas.height);
        context.rotate(angle * Math.PI / 180);
        context.drawImage(raster, 0, 0);
        raster = canvas;
      }
      await displayImageEditorRaster(raster, swapped ? field.geom.h : field.geom.w, swapped ? field.geom.w : field.geom.h, current);
    } finally { node.destroy(); }
  } catch {
    if (current()) imageEditorElement('imageModalError').textContent = t('image.missingChoose');
  }
}

function syncImageEditorControls() {
  const width = Number(imageEditorElement('imageWidth')?.value);
  const height = Number(imageEditorElement('imageHeight')?.value);
  const ready = !!imageEditorPrepared && imageEditorRasterReady && !imageEditorBusy && Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0;
  imageEditorElement('btnConfirmImage').disabled = !ready;
  imageEditorElement('imageWidth').disabled = !imageEditorPrepared;
  imageEditorElement('imageHeight').disabled = !imageEditorPrepared;
  for (const id of ['imageThreshold', 'imageKeepRatio', 'imageInvert']) imageEditorElement(id).disabled = !imageEditorPrepared;
  for (const id of ['imageWidth', 'imageHeight']) {
    if (typeof syncCustomNumberControl === 'function') syncCustomNumberControl(imageEditorElement(id));
  }
}

function closeImageModal() {
  const modal = imageEditorElement('imageModal');
  if (!modal || modal.classList.contains('hidden')) return;
  imageEditorRequest++;
  imageEditorRasterRequest++;
  setImageEditorDragActive(false);
  modal.classList.add('hidden');
  modal.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('modal-open');
  imageEditorFile = null;
  imageEditorPrepared = null;
  imageEditorTarget = null;
  imageEditorDocument = null;
  imageEditorBusy = false;
  imageEditorRasterReady = false;
  imageEditorReturnFocus?.focus?.({ preventScroll: true });
}

function syncImageEditorModeLabels() {
  imageEditorElement('imageModalTitle').textContent = t(imageEditorTarget ? 'image.replace' : 'image.title');
  const confirm = imageEditorElement('btnConfirmImage');
  confirm.textContent = t(imageEditorTarget ? 'image.apply' : 'image.place');
  confirm.setAttribute('data-tooltip', t('image.confirmShortcut', { action: confirm.textContent }));
}

function syncImageEditorPixelSize(result) {
  imageEditorElement('imagePixelSize').textContent = result
    ? t('image.pixels', { width: result.widthPixels, height: result.heightPixels })
    : '';
}

function openImageModal(field = null) {
  if (!state.xmlDoc) { openNotificationModal(t('dialog.notification.openFileFirst')); return; }
  clearPendingCanvasPlacement();
  imageEditorRequest++;
  imageEditorRasterRequest++;
  imageEditorFile = null;
  imageEditorPrepared = null;
  imageEditorTarget = field?.fldType === 'StaticGraphic' ? field : null;
  imageEditorDocument = state.xmlDoc;
  imageEditorReturnFocus = document.activeElement;
  imageEditorBusy = false;
  imageEditorRasterReady = false;
  imageEditorElement('imageFile').value = '';
  imageEditorElement('imageWidth').value = '';
  imageEditorElement('imageHeight').value = '';
  imageEditorElement('imageThreshold').value = '128';
  syncImageThresholdControl();
  imageEditorElement('imageInvert').checked = false;
  imageEditorElement('imageKeepRatio').checked = true;
  imageEditorElement('imagePreview').hidden = true;
  imageEditorElement('imagePreview').removeAttribute('src');
  imageEditorElement('imagePreviewEmpty').hidden = false;
  imageEditorElement('imagePixelSize').textContent = '';
  setImageEditorFileLabel('');
  imageEditorElement('imageModalError').textContent = '';
  syncImageEditorModeLabels();
  syncImageEditorControls();
  const modal = imageEditorElement('imageModal');
  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
  modal.querySelector('.imageModal__content')?.scrollTo(0, 0);
  document.body.classList.add('modal-open');
  imageEditorElement('imageDropZone').focus({ preventScroll: true });
  if (imageEditorTarget) {
    imageEditorElement('imageWidth').value = (imageEditorTarget.geom.w / 100).toFixed(2);
    imageEditorElement('imageHeight').value = (imageEditorTarget.geom.h / 100).toFixed(2);
    showExistingImageEditorPreview(imageEditorTarget);
  }
}

async function updateImageEditorPreview(resetSize = false) {
  const token = ++imageEditorRequest;
  const file = imageEditorFile;
  const threshold = Number(imageEditorElement('imageThreshold').value);
  syncImageThresholdControl();
  imageEditorElement('imageModalError').textContent = '';
  if (!file) return;
  imageEditorBusy = true;
  syncImageEditorControls();
  try {
    if (file.size > 16 * 1024 * 1024) throw new Error(t('image.invalidFile'));
    const result = await prepareGraphicUpload(file, { threshold, invert: imageEditorElement('imageInvert').checked });
    if (token !== imageEditorRequest) return;
    imageEditorPrepared = result;
    syncImageEditorPixelSize(result);
    if (resetSize) {
      const scale = Math.min(1, getCanvasInternalWidth() / result.width, getCanvasInternalHeight() / result.height);
      const width = imageEditorTarget?.geom?.w ?? Math.max(1, Math.round(result.width * scale));
      const height = imageEditorTarget?.geom?.h ?? Math.max(1, Math.round(result.height * scale));
      imageEditorElement('imageWidth').value = (width / 100).toFixed(2);
      imageEditorElement('imageHeight').value = (height / 100).toFixed(2);
    }
    await refreshImageEditorRaster();
  } catch (error) {
    if (token !== imageEditorRequest) return;
    imageEditorPrepared = null;
    imageEditorElement('imagePreview').hidden = true;
    imageEditorElement('imagePreviewEmpty').hidden = false;
    imageEditorElement('imagePixelSize').textContent = '';
    imageEditorElement('imageModalError').textContent = `${t('image.failed')} ${error?.message || ''}`.trim();
  } finally {
    if (token === imageEditorRequest) { imageEditorBusy = false; syncImageEditorControls(); }
  }
}

function updateImageEditorSize(axis) {
  if (imageEditorPrepared && imageEditorElement('imageKeepRatio').checked) {
    const ratio = imageEditorPrepared.width / imageEditorPrepared.height;
    const value = Number(imageEditorElement(axis === 'width' ? 'imageWidth' : 'imageHeight').value);
    if (Number.isFinite(value) && value > 0) {
      imageEditorElement(axis === 'width' ? 'imageHeight' : 'imageWidth').value = Math.max(0.01, axis === 'width' ? value / ratio : value * ratio).toFixed(2);
    }
  }
  syncImageEditorControls();
  refreshImageEditorRaster().catch(showImageEditorRasterError);
}

function showImageEditorRasterError(error) {
  imageEditorElement('imageModalError').textContent = `${t('image.failed')} ${error?.message || ''}`.trim();
}

async function refreshImageEditorRaster() {
  const token = ++imageEditorRasterRequest;
  imageEditorRasterReady = false;
  syncImageEditorControls();
  const prepared = imageEditorPrepared;
  const width = mmToInternal(Number(imageEditorElement('imageWidth').value));
  const height = mmToInternal(Number(imageEditorElement('imageHeight').value));
  if (!prepared || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
  const request = imageEditorRequest;
  const field = { fldType: 'StaticGraphic', calcData: prepared.sourcePath, data: { defaultValue: prepared.sourcePath },
    orientation: 0, geom: { x: 0, y: 0, w: width, h: height }, graphic: { aspectRatio: imageEditorElement('imageKeepRatio').checked ? 1 : 0 } };
  const entry = await prepareGraphicPreview(field);
  if (token !== imageEditorRasterRequest || request !== imageEditorRequest || prepared !== imageEditorPrepared) return;
  if (!entry?.image) throw new Error(t('image.missing'));
  const node = makeGraphicPreviewNode(field, width, height);
  try {
    const raster = node._glyphGraphicRaster;
    if (!raster) throw new Error(t('image.invalidSize'));
    if (!await displayImageEditorRaster(raster, width, height, () => token === imageEditorRasterRequest && request === imageEditorRequest && prepared === imageEditorPrepared)) return;
    imageEditorRasterReady = true;
    syncImageEditorControls();
    imageEditorElement('imagePreviewEmpty').hidden = true;
    imageEditorElement('imageModalError').textContent = '';
  } finally { node.destroy(); }
}

function confirmImageModal() {
  if (!imageEditorPrepared || imageEditorBusy || imageEditorElement('btnConfirmImage').disabled) return;
  if (state.xmlDoc !== imageEditorDocument || (imageEditorTarget && !state.fields.includes(imageEditorTarget))) {
    imageEditorElement('imageModalError').textContent = t('image.documentChanged');
    return;
  }
  const prepared = imageEditorPrepared;
  const options = {
    sourcePath: prepared.sourcePath,
    width: mmToInternal(Number(imageEditorElement('imageWidth').value)),
    height: mmToInternal(Number(imageEditorElement('imageHeight').value)),
    graphic: { clsid: '{6AE09851-D80F-11D4-8DAE-0050DAFE8A9F}', width: prepared.width, height: prepared.height,
      static: false, embedded: true, aspectRatio: imageEditorElement('imageKeepRatio').checked ? 1 : 0, resizeFrame: 0, logoReferencePrinter: 0 }
  };
  const target = imageEditorTarget;
  closeImageModal();
  if (target) {
    pushHistory();
    target.calcData = options.sourcePath;
    target.data.defaultValue = options.sourcePath;
    target.graphic = options.graphic;
    target.geom.w = options.width;
    target.geom.h = options.height;
    if (state.subImage) state.subImage.usedSizeDirty = true;
    constrainCurrentFieldPositionsInternal([target]);
    renderAll();
  } else {
    beginCanvasPlacement({ kind: 'field', fldType: 'StaticGraphic', toolButtonId: 'addImage', options });
  }
}

function createGraphicField(options = {}) {
  const sourcePath = String(options.sourcePath || '');
  const field = createBaseField({ name: options.name || getNextClarisoftFieldName(state.fields.map(field => field.name)),
    fldType: 'StaticGraphic', value: sourcePath, dataType: 0,
    geom: { x: 0, y: 0, w: Math.max(1, Number(options.width) || 1), h: Math.max(1, Number(options.height) || 1) } });
  field.text = null;
  field.graphic = { clsid: '{6AE09851-D80F-11D4-8DAE-0050DAFE8A9F}', width: field.geom.w, height: field.geom.h,
    static: false, embedded: true, aspectRatio: 1, resizeFrame: 0, logoReferencePrinter: 0, ...options.graphic };
  delete field._nativeTextGeometryDirty;
  return field;
}

function addGraphicField(options = {}) {
  if (!state.xmlDoc || !options.sourcePath) return false;
  pushHistory();
  const field = createGraphicField(options);
  applyNewFieldPlacementToGeom(field.geom, options.position || { x: mmToInternal(2), y: mmToInternal(2) }, field);
  state.fields.push(field);
  state.fieldByName.set(field.name, field);
  if (state.subImage) state.subImage.usedSizeDirty = true;
  selectField(field.name);
  renderAll();
  return true;
}

function buildGraphicProps(field) {
  const wrap = document.createElement('div');
  wrap.className = 'form';
  if (field.fldType !== 'StaticGraphic') {
    appendInspectorItem(wrap, 'content', fieldRow(t('field.type'), inputText(t('tool.image'), () => {}, { readOnly: true })), { fullWidth: true });
    return wrap;
  }
  const actions = document.createElement('div');
  actions.className = 'inspectorActionList';
  const button = document.createElement('button');
  button.id = 'btnReplaceImage';
  button.className = 'btn btn--ghost btn--wide inspectorAction__button inspectorAction__button--compact';
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', 'imageModal');
  const icon = document.createElement('img');
  icon.className = 'buttonIcon';
  icon.src = '/resourses/Icons/toolbox/image_24dp.svg';
  icon.alt = '';
  icon.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.textContent = t('image.replace');
  button.append(icon, label);
  button.addEventListener('click', () => openImageModal(field));
  actions.appendChild(button);
  appendInspectorItem(wrap, 'content', actions, { fullWidth: true });
  return wrap;
}

function initImageEditor() {
  const modal = imageEditorElement('imageModal');
  if (!modal || modal.dataset.initialized === 'true') return;
  modal.dataset.initialized = 'true';
  imageEditorElement('addImage')?.addEventListener('click', () => openImageModal());
  const fileInput = imageEditorElement('imageFile');
  const dropZone = imageEditorElement('imageDropZone');
  dropZone.addEventListener('click', () => fileInput.click());
  for (const type of ['dragenter', 'dragover']) {
    dropZone.addEventListener(type, event => {
      if (!isExternalFileDrag(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setImageEditorDragActive(true);
    });
  }
  dropZone.addEventListener('dragleave', () => setImageEditorDragActive(false));
  dropZone.addEventListener('drop', event => {
    event.preventDefault();
    event.stopPropagation();
    setImageEditorDragActive(false);
    void selectImageEditorFile(event.dataTransfer?.files?.[0]);
  });
  window.addEventListener('blur', () => setImageEditorDragActive(false));
  for (const id of ['btnCloseImage', 'btnCancelImage']) imageEditorElement(id)?.addEventListener('click', closeImageModal);
  modal.querySelector('[data-image-modal-close]')?.addEventListener('click', closeImageModal);
  imageEditorElement('btnConfirmImage')?.addEventListener('click', confirmImageModal);
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    void selectImageEditorFile(file);
  });
  for (const id of ['imageThreshold', 'imageInvert']) imageEditorElement(id)?.addEventListener('input', () => updateImageEditorPreview());
  imageEditorElement('imageKeepRatio')?.addEventListener('input', () => refreshImageEditorRaster().catch(showImageEditorRasterError));
  for (const axis of ['width', 'height']) {
    const input = imageEditorElement(axis === 'width' ? 'imageWidth' : 'imageHeight');
    for (const event of ['input', 'change']) input?.addEventListener(event, () => updateImageEditorSize(axis));
  }
  globalThis.onUiLanguageChange?.(() => {
    if (modal.classList.contains('hidden')) return;
    syncImageEditorModeLabels();
    syncImageEditorPixelSize(imageEditorPrepared);
  });
  modal.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeImageModal(); return; }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      confirmImageModal();
      return;
    }
    if (event.key !== 'Tab') return;
    const elements = [...modal.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex="0"]')]
      .filter(element => element.tabIndex >= 0 && element.getClientRects().length);
    const first = elements[0], last = elements[elements.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
}

globalThis.initImageEditor = initImageEditor;
globalThis.openImageModal = openImageModal;
