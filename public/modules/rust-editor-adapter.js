/* UI model boundary; creation defaults and source-preserving text geometry are Rust. */
(function (root) {
  'use strict';
  if (!root.glyphRust) throw new Error('Glyph Rust editor engine is not initialized.');
  const call = (method, args) => root.glyphRust.call(`editor.${method}`, args);
  const numeric = value => value == null || value === '' ? null : Number(value);
  root.normalizeTextPitchValue = value => call('normalizePitch', { value: numeric(value) });
  root.getClarisoftTextFieldHeightInternal = (pitch, fallback = 10) => call('textHeight', { pitch: numeric(pitch), fallback: numeric(fallback) });
  root.getClarisoftTextFieldWidthInternal = (value, pitch = 10, xMag = 100) => call('textWidth', { value: String(value ?? ''), pitch: numeric(pitch), xMag: Number(xMag) });
  root.inferTextPitchFromFieldHeight = field => call('inferPitch', { field: { geom: field?.geom } });
  root.getEffectiveTextPitch = (field, fallback = 10) => call('effectivePitch', {
    field: { geom: field?.geom, text: { pitch: numeric(field?.text?.pitch), defaultPitch: numeric(field?.text?.defaultPitch) } }, fallback,
  });
  root.createBaseField = (config = {}) => call('baseField', {
    config: { ...config, value: String(config.value ?? ''), pitch: numeric(config.pitch) }, nativeFonts: Boolean(root.glyphFonts?.render),
  });
  root.GLYPH_RUST_EDITOR_INSTALLED = true;
})(globalThis);
