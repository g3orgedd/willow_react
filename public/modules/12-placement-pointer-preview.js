// A single composited parent contains both the pointer and the full-size field.
// It never uses a tween, a native cursor bitmap, or an object-layer repaint.
let placementPointerPreview = null;

function stopPlacementPointerPreview() {
  const preview = placementPointerPreview;
  placementPointerPreview = null;
  if (!preview) return;
  preview.abort.abort();
  preview.resize.disconnect();
  preview.zoomObserver.disconnect();
  window.clearInterval(preview.timer);
  preview.element.remove();
  elCanvasHost.classList.remove("canvasHost--placementPreviewActive");
}

function setPlacementPointerPreviewVisible(preview, visible) {
  preview.element.hidden = !visible;
  elCanvasHost.classList.toggle("canvasHost--placementPreviewActive", visible);
}

function primePlacementPointerPreviewForCommit(request) {
  const preview = placementPointerPreview;
  if (!preview || preview.request !== request || preview.document !== state.xmlDoc) return;
  // Only an actual placement may populate the normal cache. This lets addField
  // use the prepared native bounds immediately, including at printable edges.
  const now = new Date();
  preview.items.forEach(({ field, nativeEntry }) => {
    if (!nativeEntry) return;
    const key = JSON.stringify(nativeEntry.request);
    if (getNativeTextCacheKey(field, makePreviewText(field, now)) !== key) return;
    if (!nativeTextPreviewCache.has(key)) nativeTextPreviewCache.set(key, nativeEntry);
  });
  while (nativeTextPreviewCache.size > NATIVE_TEXT_PREVIEW_CACHE_LIMIT) {
    nativeTextPreviewCache.delete(nativeTextPreviewCache.keys().next().value);
  }
}

function getPlacementPointerNativeOffset(item) {
  const entry = item.nativeEntry;
  if (!entry || item.field.block || item.field.fldType === 'ComplexText') return { x: 0, y: 0 };
  const quarterTurn = item.field.orientation === 90 || item.field.orientation === 270;
  return getNativeTextPreviewOffset(item.field, entry,
    mmToPx(entry.width * 100 / (quarterTurn ? entry.request.yRes : entry.request.xRes)),
    mmToPx(entry.height * 100 / (quarterTurn ? entry.request.xRes : entry.request.yRes)));
}

function positionPlacementPointerPreviewFields(preview, position) {
  const fields = preview.items;
  const stack = preview.request.kind === "textPresets";
  const stackHeight = mmToInternal(4 + Math.max(0, fields.length - 1) * 5);
  const stackY = stack ? Math.max(0, Math.min(getCanvasInternalHeight() - stackHeight, position.y)) : position.y;
  const area = getPrintableAreaBoundsInternal();
  fields.forEach((item, index) => {
    let x = position.x;
    let y = stackY + (stack ? mmToInternal(index * 5) : 0);
    if (elToggleSnap?.checked) {
      const step = Math.max(1, mmToInternal(SNAP_MM));
      x = Math.round(x / step) * step;
      y = Math.round(y / step) * step;
    }
    const field = item.field;
    field.geom.x = x; field.geom.y = y;
    if (field.printed && area.w > 0 && area.h > 0) {
      const offset = getPlacementPointerNativeOffset(item);
      const boundsX = x + mmToInternal(pxToMm(item.bounds.x + offset.x));
      const boundsY = y + mmToInternal(pxToMm(item.bounds.y + offset.y));
      const width = Math.max(1, mmToInternal(pxToMm(item.bounds.width)));
      const height = Math.max(1, mmToInternal(pxToMm(item.bounds.height)));
      field.geom.x = Math.max(Math.round(area.x), Math.round(x + constrainAxisDeltaInternal(0, boundsX, width, x, area.x, area.w)));
      field.geom.y = Math.max(Math.round(area.y), Math.round(y + constrainAxisDeltaInternal(0, boundsY, height, y, area.y, area.h)));
    }
  });
}

function updatePlacementPointerPreview(event) {
  const preview = placementPointerPreview;
  if (!preview) return;
  if (preview.document !== state.xmlDoc || pendingCanvasPlacement !== preview.request) {
    stopPlacementPointerPreview(); return;
  }
  if (event) {
    if (event.pointerType === "touch") {
      preview.pointer = null; setPlacementPointerPreviewVisible(preview, false); return;
    }
    preview.pointer = { clientX: event.clientX, clientY: event.clientY };
  }
  if (!preview.pointer || !preview.items.length || preview.artworkZoom !== zoomPct ||
      preview.artworkDpr !== (window.devicePixelRatio || 1) || isPanning || isSpaceDown || isMobilePanMode) {
    setPlacementPointerPreviewVisible(preview, false); return;
  }
  const rect = elCanvasHost.getBoundingClientRect();
  const pointerX = preview.pointer.clientX - rect.left;
  const pointerY = preview.pointer.clientY - rect.top;
  const localX = pointerX - stage.x();
  const localY = pointerY - stage.y();
  if (pointerX < 0 || pointerY < 0 || pointerX > rect.width || pointerY > rect.height ||
      localX < 0 || localY < 0 || localX > mmToPx(internalToMm(getCanvasInternalWidth())) ||
      localY > mmToPx(internalToMm(getCanvasInternalHeight()))) {
    setPlacementPointerPreviewVisible(preview, false); return;
  }
  positionPlacementPointerPreviewFields(preview, { x: mmToInternal(pxToMm(localX)), y: mmToInternal(pxToMm(localY)) });
  // Both the pointer marker and its image receive this same transform, in the
  // pointer event itself. There is no separate hardware cursor to trail behind.
  preview.element.style.transform = `translate3d(${pointerX}px, ${pointerY}px, 0)`;
  preview.items.forEach((item) => {
    const offset = getPlacementPointerNativeOffset(item);
    const origin = item.canvasOrigin || { x: 0, y: 0 };
    const x = stage.x() + mmToPx(internalToMm(item.field.geom.x)) + origin.x + offset.x - pointerX;
    const y = stage.y() + mmToPx(internalToMm(item.field.geom.y)) + origin.y + offset.y - pointerY;
    item.canvas.style.transform = `translate3d(${x}px, ${y}px, 0)`;
  });
  setPlacementPointerPreviewVisible(preview, true);
}

function getPlacementPointerPreviewKey(request, now) {
  return JSON.stringify([zoomPct, window.devicePixelRatio || 1,
    createPlacementPreviewDrafts(request).map((field) => [field.fldType, field.geom, field.text, field.data,
      field.barcode, makePreviewText(field, now), getNativeTextCacheKey(field, makePreviewText(field, now)),
      ...(field.block ? [field.block] : [])])]);
}

async function refreshPlacementPointerPreviewArtwork() {
  const preview = placementPointerPreview;
  if (!preview || pendingCanvasPlacement !== preview.request || state.xmlDoc !== preview.document) return;
  const now = new Date();
  const key = getPlacementPointerPreviewKey(preview.request, now);
  if (preview.key === key) { updatePlacementPointerPreview(); return; }
  preview.key = key;
  const generation = ++preview.generation;
  const artworkZoom = zoomPct;
  const artworkDpr = window.devicePixelRatio || 1;
  updatePlacementPointerPreview();
  try {
    const items = await preparePlacementPreviewFields(preview.request, now);
    if (placementPointerPreview !== preview || generation !== preview.generation || pendingCanvasPlacement !== preview.request ||
        state.xmlDoc !== preview.document) return;
    preview.items.forEach((item) => item.canvas.remove());
    preview.items = items;
    preview.artworkZoom = artworkZoom;
    preview.artworkDpr = artworkDpr;
    items.forEach((item) => {
      item.canvas.className = "placementPointerPreview__object";
      preview.element.prepend(item.canvas);
    });
    updatePlacementPointerPreview();
  } catch (error) {
    if (placementPointerPreview === preview && generation === preview.generation) {
      preview.key = null;
      setPlacementPointerPreviewVisible(preview, false);
      console.warn("Placement preview unavailable:", error);
    }
  }
}

function startPlacementPointerPreview() {
  stopPlacementPointerPreview();
  if (!pendingCanvasPlacement || !elCanvasHost || !stage) return;
  const element = document.createElement("div");
  element.className = "placementPointerPreview";
  element.setAttribute("aria-hidden", "true");
  element.hidden = true;
  const pointer = document.createElement("span");
  pointer.className = "placementPointerPreview__pointer";
  element.appendChild(pointer);
  elCanvasHost.appendChild(element);
  const abort = new AbortController();
  const options = { signal: abort.signal, passive: true };
  const hide = () => {
    if (!placementPointerPreview) return;
    placementPointerPreview.pointer = null;
    setPlacementPointerPreviewVisible(placementPointerPreview, false);
  };
  const resize = new ResizeObserver(() => updatePlacementPointerPreview());
  resize.observe(elCanvasHost);
  const zoomObserver = new MutationObserver(() => refreshPlacementPointerPreviewArtwork());
  if (elZoomLabel) zoomObserver.observe(elZoomLabel, { childList: true, characterData: true, subtree: true });
  placementPointerPreview = { element, abort, resize, zoomObserver, pointer: null, request: pendingCanvasPlacement,
    document: state.xmlDoc, items: [], key: null, generation: 0, timer: null };
  elCanvasHost.addEventListener("pointermove", updatePlacementPointerPreview, options);
  elCanvasHost.addEventListener("pointerenter", updatePlacementPointerPreview, options);
  elCanvasHost.addEventListener("pointerleave", hide, options);
  elCanvasHost.addEventListener("pointercancel", hide, options);
  elCanvasHost.addEventListener("pointerdown", (event) => { if (event.button !== 0 || event.pointerType === "touch") hide(); }, options);
  window.addEventListener("blur", hide, options);
  window.addEventListener("keydown", (event) => { if (event.code === "Space") hide(); }, options);
  window.addEventListener("resize", () => refreshPlacementPointerPreviewArtwork(), options);
  placementPointerPreview.timer = window.setInterval(refreshPlacementPointerPreviewArtwork, 1000);
  refreshPlacementPointerPreviewArtwork();
}

document.addEventListener("ciff:canvas-placement-started", startPlacementPointerPreview);
