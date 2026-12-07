/* Native/browser font measurements stay at the view boundary. Layout is Rust. */
(function(root) {
  'use strict';
  if (!root.glyphRust) throw new Error('Glyph Rust preset engine is not initialized.');
  const call = (method, args) => root.glyphRust.call(`preset.${method}`, args);
  const fieldsSnapshot = fields => fields.map(field => {
    const pitch = root.getEffectiveTextPitch(field, 10);
    return { name: field.name, printed: Boolean(field.printed), geom: field.geom, isDataMatrix: Boolean(field.barcode?.dataMatrix), pitch, height: root.getClarisoftTextFieldHeightInternal(pitch) };
  });
  root.presetBoundsOverlap = (a, b) => call('overlap', { a, b });
  root.getPresetLayoutOverflowFieldNames = (config, fields, geometry, pitches = {}) => call('overflow', {
    config, entries: fields.map(field => ({ name: field.name, printed: Boolean(field.printed),
      bounds: field.printed && geometry[field.name] ? root.getPresetFieldLayoutBounds(field, geometry[field.name], pitches[field.name]) : null })),
  });
  root.packPresetLayoutItems = (items, region, gap) => call('pack', { items: items.map(item => ({ name: item.field.name, w: item.w, h: item.h })), region, gap });
  root.createAdaptivePresetLayoutItem = (field, scale, basePitch) => {
    const pitch = Number.isFinite(Number(basePitch)) ? Number(basePitch) : root.getEffectiveTextPitch(field, 10);
    const nominal = call('itemNominal', { scale, basePitch: pitch });
    const bounds = root.getPresetFieldLayoutBounds(field, nominal.geom, nominal.pitch);
    return { field, pitch: nominal.pitch, ...call('itemMeasured', { nominal: nominal.geom, bounds }) };
  };
  root.calculateAdaptivePresetLayout = (config, fields, options) => {
    const dm = fields.find(field => field.barcode?.dataMatrix);
    const items = fields.filter(field => field.printed && field !== dm).map(field => {
      const item = root.createAdaptivePresetLayoutItem(field, options.scale, options.basePitches[field.name]);
      return { name: field.name, pitch: item.pitch, w: item.w, h: item.h };
    });
    const result = call('adaptiveLayouts', { config, fields: fieldsSnapshot(fields), items, scale: options.scale });
    for (const candidate of result.candidates) {
      candidate.overflowFieldNames = root.getPresetLayoutOverflowFieldNames(config, fields, candidate.geometryByFieldName, candidate.pitchByFieldName);
      if (!candidate.overflowFieldNames.length) return candidate;
    }
    return result.fallback;
  };
  root.calculatePresetLayout = (config, fields, options = {}) => {
    if (options.adaptive) return root.calculateAdaptivePresetLayout(config, fields, options);
    const result = call('normalLayout', { config, fields: fieldsSnapshot(fields) });
    result.overflowFieldNames = root.getPresetLayoutOverflowFieldNames(config, fields, result.geometryByFieldName, result.pitchByFieldName);
    return result;
  };
  const hiddenSnapshot = fields => fields.map(field => ({ printed: Boolean(field?.printed), geom: field?.geom }));
  root.findHiddenFieldEditingPlacementInternal = (field, occupiedFields = [], options = {}) => {
    if (!field?.geom) return null;
    const now = options.now || new Date();
    const occupied = (occupiedFields || []).filter(item => item && item !== field);
    const column = call('hiddenColumn', { fields: hiddenSnapshot(occupied),
      width: Number(options.canvasWidth ?? options.imageWidth ?? root.getCanvasInternalWidth()) || 0,
      gap: Number(options.columnGap ?? 150) || 0, tolerance: Number(options.columnTolerance ?? 10) || 0 });
    const metrics = root.getHiddenFieldPlacementMetricsInternal(field, now);
    const bounds = column.indices.map(index => root.getFieldRenderedBoundsInternal(occupied[index], now, { forceFresh: true }))
      .filter(value => value && [value.x, value.y, value.w, value.h].every(Number.isFinite));
    return call('hiddenPosition', { geom: field.geom, x: column.x, offsetY: metrics.offsetY, bounds, rowGap: Number(options.rowGap ?? 100) || 0 });
  };
  root.stackHiddenFieldsOutsideTemplate = (fields, width, options = {}) => {
    const all = fields || [];
    const targets = call('hiddenTargets', { fields: hiddenSnapshot(all), autoOnly: Boolean(options.autoColumnOnly),
      columnGap: Number(options.columnGap ?? 150), previousWidth: Number(options.previousCanvasWidthInternal), tolerance: Number(options.autoColumnTolerance ?? 10) }).map(index => all[index]);
    const set = new Set(targets), occupied = all.filter(field => field?.geom && !set.has(field));
    for (const field of targets) {
      field.geom = root.findHiddenFieldEditingPlacementInternal(field, occupied, { ...options, canvasWidth: Number(width) || 0 });
      field._konva = null;
      occupied.push(field);
    }
    return targets.length;
  };
  root.GLYPH_RUST_PRESET_INSTALLED = true;
})(globalThis);
