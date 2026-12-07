/* DOM/Konva measurements cross here; movement and alignment rules execute in Rust. */
(function(root) {
  'use strict';
  const call = (method, args) => root.glyphRust.call('editorGeometry.' + method, args);
  const fieldModel = field => ({ geom: field?.geom, orientation: normalizeOrientation(field?.orientation) });
  root.getFieldNominalBoundsInternal = field => call('nominal', { field: fieldModel(field) });
  root.transformLocalBoundsForOrientationInternal = (bounds, width, height, orientation) => call('oriented', { bounds, width: Number(width), height: Number(height), orientation: normalizeOrientation(orientation) });
  const comparisonBounds = bounds => Object.fromEntries(['x','y','w','h'].map(key => {
    const value = Number(bounds[key]); return [key, Number.isFinite(value) ? value : String(value)];
  }));
  root.isBoundsInsideArea = (bounds, area) => call('inside', { bounds: comparisonBounds(bounds), area: comparisonBounds(area) });
  root.clampToRange = (value, min, max) => call('clamp', { value, min, max });
  root.constrainAxisDeltaInternal = (requested, boundsStart, boundsSize, originStart, areaStart, areaSize) => call('axis', { requested, boundsStart, boundsSize, originStart, areaStart, areaSize });
  root.constrainFieldPositionInternal = (field, x, y, area = getPrintableAreaBoundsInternal(), options = {}) => {
    const requested = call('requested', { x: Number(x), y: Number(y) });
    if (!field?.printed || !field?.geom || area.w <= 0 || area.h <= 0) return requested;
    const candidate = { ...field, geom: { ...field.geom, ...requested } };
    const bounds = getFieldRenderedBoundsInternal(candidate, options.now || new Date(), { forceFresh: !!options.forceFreshTextBounds });
    return call('position', { requested, bounds, area });
  };
  root.getFieldsRenderedUnionInternal = (fields, now = new Date(), options = {}) => call('union', {
    bounds: (fields || []).filter(field => field?.printed).map(field => getFieldRenderedBoundsInternal(field, now, options)),
  });
  root.constrainFieldsMovementDeltaInternal = (fields, x, y, area = getPrintableAreaBoundsInternal(), options = {}) => {
    const printed = (fields || []).filter(field => field?.printed && field?.geom);
    return call('movement', { x: Number(x), y: Number(y), area, origins: printed.map(field => field.geom),
      bounds: printed.map(field => getFieldRenderedBoundsInternal(field, options.now || new Date(), { forceFresh: !!options.forceFreshTextBounds })) });
  };
  root.getAlignmentBoxPoints = (box, axis) => call('points', { box, axis });
  root.findClosestAlignmentSnap = (moving, targets, axis) => call('alignment', { moving, targets, axis, threshold: ALIGNMENT_SNAP_THRESHOLD_PX });
  root.snapPoint = (x, y) => call('snap', { x, y, step: mmToPx(SNAP_MM) });
  root.pxGeomToInternal = (x, y, w, h) => call('pxGeom', { x, y, w, h, scale: mmToPx(1), step: SNAP_MM, snap: elToggleSnap.checked });
  root.GLYPH_RUST_GEOMETRY_INSTALLED = true;
})(globalThis);
