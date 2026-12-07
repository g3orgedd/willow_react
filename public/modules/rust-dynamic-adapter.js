/* Date objects provide local timezone/DST access. Formatting and calendar
 * operation choices run in Rust, including the standard ClSt callback. */
(function(root) {
  'use strict';
  if (!root.glyphRust) throw new Error('Glyph Rust dynamic fields are not initialized.');
  const call = (method, args) => root.glyphRust.call(`editorDynamic.${method}`, args);
  const raw = value => typeof value === 'string' ? { units: Array.from({ length: value.length }, (_, index) => value.charCodeAt(index)) } : typeof value === 'number' && !Number.isFinite(value) ? { number: String(value) } : value;
  const read = result => {
    let value = '';
    for (let at = 0; at < result.units.length; at += 8192) value += String.fromCharCode(...result.units.slice(at, at + 8192));
    return value;
  };
  const dateParts = date => ({ valid: Number.isFinite(date.getTime()), year: date.getFullYear(), month: date.getMonth() + 1, monthIndex: date.getMonth(), day: date.getDate(), hour: date.getHours(), minute: date.getMinutes(), second: date.getSeconds() });
  const snapshot = field => ({ fldType: field?.fldType, data: { defaultValue: raw(field?.data?.defaultValue), dateLocale: field?.data?.dateLocale, offsetRef: field?.data?.offsetRef } });
  root.normalizeTimeFormat = value => read(call('normalize', { value: raw(value) }));
  for (const [prefix,time] of [['Time',true],['Date',false]]) {
    root[`get${prefix}FormatTokens`] = value => call('tokens', { value: raw(value), time });
    root[`get${prefix}FormatPreset`] = value => read(call('preset', { value: raw(value), time }));
    root[`get${prefix}Separator`] = value => read(call('separator', { value: raw(value), time }));
    root[`build${prefix}TemplateFormat`] = (value, separator) => read(call('build', { value: raw(value), separator: raw(separator), time }));
  }
  root.applyDateOffsetDelta = (baseDate, delta) => {
    const date = new Date(baseDate);
    let step = 0;
    for (;;) {
      const result = call('offsetStep', { date: dateParts(date), delta, step });
      if (result.done) return date;
      date[result.method](result.value === null ? NaN : result.value);
      step = result.step;
    }
  };
  root.getComputedDateOffsetCurrent = (offset, now = new Date()) => {
    const date = root.applyDateOffsetDelta(now, offset?.default);
    return { d: date.getDate(), m: date.getMonth() + 1, y: date.getFullYear() };
  };
  root.getDateBaseValue = (field, now = new Date()) => {
    const delta = call('offsetForField', { field: snapshot(field), offsets: state.dateOffsets });
    return root.applyDateOffsetDelta(now, delta);
  };
  root.getTimeTextValue = (field, now = new Date()) => read(call('format', { field: snapshot(field), date: dateParts(now), time: true }));
  root.getDateTextValue = (field, now = new Date()) => read(call('format', { field: snapshot(field), date: dateParts(root.getDateBaseValue(field, now)), time: false }));
  const dynamic = { time: root.getTimeTextValue, date: root.getDateTextValue };
  root.getDynamicFieldValue = (field, now = new Date()) => {
    const kind = call('dynamicKind', { field: snapshot(field) });
    return kind == null ? null : dynamic[kind](field, now);
  };
  root.inferDateLocale = (fldType, formatValue, calcData) => call('inferLocale', { fldType, format: raw(formatValue), calculated: raw(calcData) });
  const textSnapshot = field => ({ fldType: field?.fldType, calcData: raw(field?.calcData), data: field?.data && {
    textEntryMode: field.data.textEntryMode, staticAttr: field.data.staticAttr, hasVarText: field.data.hasVarText,
    defaultValue: raw(field.data.defaultValue), userEnterData: raw(field.data.userEnterData), mask: raw(field.data.mask),
  } });
  for (const [name,method] of [['getTextEntryMode','entryMode'],['isUserEnteredTextField','isUser'],['getFieldSubtypeLabel','subtype'],['wantsVarTextStructure','wantsVarText']]) root[name] = field => call(method, { field: textSnapshot(field) });
  root.getStoredTextFieldValue = field => {
    const choice = call('storedChoice', { field: textSnapshot(field) });
    return choice == null ? '' : choice.slice(1).split('/').reduce((value, key) => value[key], field);
  };
  root.getFieldDisplayValue = (field, now = new Date()) => {
    const dynamic = root.getDynamicFieldValue(field, now);
    return dynamic == null ? root.getStoredTextFieldValue(field) : dynamic;
  };
  root.GLYPH_RUST_DYNAMIC_INSTALLED = true;
})(globalThis);
