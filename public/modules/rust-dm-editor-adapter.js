// Rust owns DataMatrix recipes and validation. This adapter applies model
// changes to live objects and performs placement, notifications and rendering.
(function (root) {
  'use strict';
  root.installGlyphRustDataMatrixEditor = function installGlyphRustDataMatrixEditor() {
    if (!root.glyphRust || root.GLYPH_RUST_DM_EDITOR_READY) return false;
    const call = (method, args) => root.glyphRust.call('dmEditor.' + method, args);
    const model = value => value == null ? value : JSON.parse(JSON.stringify(value, (key, item) => key === '_konva' || key === 'el' ? undefined : item));
    const lookup = source => {
      if (!source) return {};
      if (Array.isArray(source)) { const result = {}; for (const field of source) if (field && !(field.name in result)) result[field.name] = model(field); return result; }
      return Object.fromEntries(Array.from(typeof source.entries === 'function' ? source.entries() : Object.entries(source), ([name, field]) => [name, model(field)]));
    };
    const apply = (field, value, replaceSegments = false) => {
      for (const [key, item] of Object.entries(value)) {
        if (key === 'data' && field.data && item) Object.assign(field.data, item);
        else if (key === 'barcode' && field.barcode && item) {
          const { dataMatrix, ...barcode } = item; Object.assign(field.barcode, barcode);
          if (dataMatrix && field.barcode.dataMatrix) {
            const { segments, ...settings } = dataMatrix; Object.assign(field.barcode.dataMatrix, settings);
            if (segments) {
              const previous = field.barcode.dataMatrix.segments;
              if (!replaceSegments && previous?.length === segments.length) segments.forEach((segment, i) => Object.assign(previous[i], segment));
              else field.barcode.dataMatrix.segments = segments;
            }
          } else field.barcode.dataMatrix = dataMatrix;
        } else if (key !== '_konva') field[key] = item;
      }
    };
    const snapshot = field => ({ fields: state.fields.map(model), target: state.fields.indexOf(field), field: model(field),
      compositions: DM_COMPOSITIONS, profiles: DM_PROFILES, aliases: DM_LEGACY_HELPER_ALIASES, nativeFonts: Boolean(root.glyphFonts?.render) });
    root.normalizeDataMatrixSymbolSizeValue = (value, fallback = 'Auto') => call('symbol', { value, fallback });
    root.getDataMatrixComposition = symbol => call('composition', { symbol });
    root.getDataMatrixFieldComposition = (field, symbol = field?.barcode?.dataMatrix?.symbolSize) => call('fieldComposition', { field: model(field), symbol });
    root.getDataMatrixSegmentValue = (segment, fields = null) => call('segmentValue', { segment, lookup: lookup(fields) });
    root.buildDataMatrixCalcData = (field, fields = null) => call('calc', { field: model(field), lookup: lookup(fields) });
    root.synchronizeDataMatrixDerivedState = (field, fields = null) => {
      const result = call('sync', { field: model(field), lookup: lookup(fields) });
      if (result.changed) apply(field, result.field);
      return result.changed;
    };
    root.synchronizeAllDataMatrixDerivedState = (fields, fieldByName = null) => {
      const list = Array.isArray(fields) ? fields : [], byName = fieldByName || new Map(list.map(field => [field.name, field]));
      let changed = false; for (const field of list) if (root.synchronizeDataMatrixDerivedState(field, byName)) changed = true; return changed;
    };
    root.validateDataMatrixDerivedState = (field, fields = null) => call('validate', { field: model(field), lookup: lookup(fields) });
    root.normalizeDmSegments = dm => {
      const previous = dm.segments.filter(Boolean), result = call('normalizeSegments', { segments: dm.segments });
      dm.segments = result.map((value, index) => Object.assign(previous[index], value));
    };
    root.getConflictingDataMatrixFields = (field, composition, options = {}) => call('conflicts', {
      ...snapshot(field), composition, profile: options.helperProfile }).map(index => state.fields[index]);
    const showConflicts = (fields, options) => {
      if (options.notifyOnConflict !== false) openNotificationModal(t('dialog.dataMatrix.compositionConflictMessage', { names: fields.map(field => field.name).join(', ') }), t('dialog.dataMatrix.compositionConflictTitle'));
    };
    root.ensureDataMatrixCompositionCompatible = (field, composition, options = {}) => {
      const conflicts = root.getConflictingDataMatrixFields(field, composition, options);
      if (!conflicts.length) return true; showConflicts(conflicts, options); return false;
    };
    root.migrateLegacyDataMatrixHelperNames = profile => {
      const result = call('aliases', { ...snapshot(null), profile });
      const aliases = new Map(Object.entries(result.aliases)); if (!aliases.size) return false;
      result.fields.forEach((value, index) => apply(state.fields[index], value));
      for (const [oldName, name] of aliases) { const field = state.fieldByName.get(oldName); state.fieldByName.delete(oldName); state.fieldByName.set(name, field); }
      if (aliases.has(state.selectedName)) state.selectedName = aliases.get(state.selectedName);
      if (Array.isArray(state.selectedNames)) state.selectedNames = state.selectedNames.map(name => aliases.get(name) ?? name);
      result.synchronize.forEach(index => synchronizeDataMatrixEditorState(state.fields[index])); return true;
    };
    root.purgeFieldsFromTemplate = names => {
      const original = state.fields, result = call('purge', { fields: original.map(model), names, selectedName: state.selectedName, selectedNames: state.selectedNames });
      if (!result.changed) return;
      state.fields = result.retained.map(({ index, field }) => { apply(original[index], field); return original[index]; });
      const retained = new Set(state.fields);
      for (const field of original) if (!retained.has(field)) state.fieldByName.delete(field.name);
      result.synchronize.forEach(index => synchronizeDataMatrixEditorState(original[index]));
      state.selectedName = result.selectedName; if (Array.isArray(state.selectedNames)) state.selectedNames = result.selectedNames;
      setSelectedNames(state.selectedNames, state.selectedName);
    };
    const perform = (field, request, options) => {
      const plan = call('plan', { ...snapshot(field), ...request, options });
      if (!plan.ok) {
        if (plan.conflicts) showConflicts(plan.conflicts.map(index => state.fields[index]), options);
        if (plan.collision && options.notifyOnConflict !== false) openNotificationModal(t('datamatrix.profileFieldConflict', { name: plan.collision }));
        return false;
      }
      if (plan.preserve) { field.barcode.dataMatrix.symbolSize = plan.symbol; return true; }
      const namesBefore = new Set(state.fields.map(field => field.name));
      const unavailable = plan.allocate.filter(item => !ensureFieldExists(item.name, item.fixedValue, { spec: item.spec })).map(item => item.name);
      if (unavailable.length) {
        root.purgeFieldsFromTemplate(state.fields.filter(field => !namesBefore.has(field.name)).map(field => field.name));
        openNotificationModal(t('dialog.hiddenFieldSpace.message', { names: unavailable.join(', ') }), t('dialog.hiddenFieldSpace.title')); return false;
      }
      root.migrateLegacyDataMatrixHelperNames(plan.profile);
      if (plan.options.purgeDisallowedFields !== false) root.purgeFieldsFromTemplate(call('purgeForComposition', { ...snapshot(field), profile: plan.profile }));
      const current = snapshot(field);
      if (current.target < 0) { current.target = current.fields.length; current.fields.push(model(field)); }
      const result = call('commit', { ...current, aliases: {}, profile: plan.profile, options: plan.options });
      result.fields.forEach((value, index) => { const target = index === current.target ? field : state.fields[index]; apply(target, value, target === field); });
      synchronizeDataMatrixEditorState(field);
      if (plan.symbol !== null) field.barcode.dataMatrix.symbolSize = plan.symbol;
      return true;
    };
    root.applyDmComposition = (field, composition, options = {}) => perform(field, { mode: 'composition', composition }, options);
    root.applyDmProfile = (field, profileName, options = {}) => perform(field, { mode: 'profile', profileName }, options);
    root.applyDataMatrixProfileSettings = (field, profileName, options = {}) => {
      if (!root.applyDmProfile(field, profileName, options)) return false;
      syncDataMatrixGeomToModuleSize(field); updateDataMatrixBcHFromSettings(field); return true;
    };
    root.validateDmProfile = (field, symbol) => call('profileErrors', { ...snapshot(field), symbol, lookup: lookup(state.fieldByName) });
    root.getDataMatrixProfileErrors = (field, profileId) => [...new Set(call('selectedProfileErrors', { ...snapshot(field), profileId,
      lookup: lookup(state.fieldByName) }).map(issue => issue.literal ?? t(issue.key, issue.params)))];
    root.getDataMatrixAppliedProfileId = field => call('appliedProfile', { ...snapshot(field), lookup: lookup(state.fieldByName) });
    root.getDataMatrixHelperMaxChars = (name, value = null) => call('helperMax', { name, value, specs: DM_HELPER_SPECS });
    root.ensureFieldExists = (name, fixedValue, options = {}) => {
      const plan = call('helperPlan', { name, fixedValue, spec: options.spec, specs: DM_HELPER_SPECS, catalog: FIELD_CATALOG, exists: state.fieldByName.has(name) });
      if (plan.exists) return true;
      const field = (plan.mode === 'user' ? createServerVariableField : createFixedTextField)(plan.config);
      field.data.editorMaxChars = plan.editorMaxChars;
      const geom = getAutoHiddenFieldGeom(field);
      if (!geom || state.validation?.structuralErrors) state.validation = call('helperPlacement', { validation: state.validation, name, success: Boolean(geom) });
      if (!geom) return false;
      field.geom = geom; state.fields.push(field); state.fieldByName.set(name, field); return true;
    };
    root.configureDataMatrixUserField = (name, fallbackValue, maxChars, options = {}) => {
      root.ensureFieldExists(name, null); const field = state.fieldByName.get(name); if (!field) return null;
      apply(field, call('configureUser', { field: model(field), fields: state.fields.map(model), specs: DM_HELPER_SPECS, name, fallbackValue, maxChars, options }));
      synchronizeDependentDataMatrices(name); return field;
    };
    root.GLYPH_RUST_DM_EDITOR_READY = true;
    return true;
  };
  if (root.glyphRust) root.installGlyphRustDataMatrixEditor();
})(globalThis);
