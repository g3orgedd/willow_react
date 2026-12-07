// Snapshot and persisted-tab migrations execute synchronously in the same Rust
// engine as CIFF parsing. Host state objects keep their existing identities.
(function (root) {
  'use strict';
  root.installGlyphRustSnapshots = function installGlyphRustSnapshots() {
    if (!root.glyphRust || root.GLYPH_RUST_SNAPSHOTS_READY) return false;
    const call = (method, args) => {
      try { return root.glyphRust.call('snapshot.' + method, args); }
      catch (error) { if (error.message.startsWith('TypeError:')) throw new TypeError(error.message.slice(11)); if (error.message.startsWith('SyntaxError:')) throw new SyntaxError(error.message.slice(13)); throw error; }
    };
    const hasLoneSurrogate = value => {
      for (let index = 0; index < value.length; index++) {
        const unit = value.charCodeAt(index);
        if (unit >= 0xD800 && unit <= 0xDBFF) {
          const next = value.charCodeAt(++index);
          if (!(next >= 0xDC00 && next <= 0xDFFF)) return true;
        } else if (unit >= 0xDC00 && unit <= 0xDFFF) return true;
      }
      return false;
    };
    const wireUtf16 = value => {
      let needed = false;
      const keys = new Set();
      const inspect = value => {
        if (typeof value === 'string') needed ||= hasLoneSurrogate(value);
        else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { keys.add(key); inspect(item); }
      };
      inspect(value);
      if (!needed) return { value, marker: null };
      let marker = '__glyphUtf16String';
      while (keys.has(marker)) marker += '_';
      const encode = value => {
        if (typeof value === 'string' && hasLoneSurrogate(value)) return { [marker]: Array.from({ length: value.length }, (_, index) => value.charCodeAt(index)) };
        if (Array.isArray(value)) return value.map(encode);
        if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)]));
        return value;
      };
      return { value: encode(value), marker };
    };
    const unwireUtf16 = (value, marker) => {
      if (!marker || !value || typeof value !== 'object') return value;
      if (!Array.isArray(value) && Object.keys(value).length === 1 && Array.isArray(value[marker])) {
        let result = '';
        for (let index = 0; index < value[marker].length; index += 8192) result += String.fromCharCode(...value[marker].slice(index, index + 8192));
        return result;
      }
      if (Array.isArray(value)) return value.map(item => unwireUtf16(item, marker));
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unwireUtf16(item, marker)]));
    };
    const environment = () => ({ hasDom: typeof DOMParser === 'function', capabilities: typeof getKnownPrinterCapabilities === 'function' });
    root.getPersistedTemplateNumber = (xml, tag) => call('number', { xml, tag });
    root.getPersistedDesignedFor = xml => call('designedFor', { xml });
    root.getPrinterModelFromDesignedFor = value => call('modelName', { value });
    root.decodePersistedXmlAttribute = value => call('decodeAttribute', { value });
    root.getPersistedXmlAttribute = (xml, name) => call('attribute', { xml, name });
    root.collectPersistedNamedBlocks = (xml, tag) => new Map(call('namedBlocks', { xml, tag }));
    root.inferLegacySnapshotDataMatrixStructureDirty = (field, source) => call('dmDirty', { field, source });
    root.upgradeTemplateSnapshotXmlGeometry = (snapshot, raw) => {
      if (!snapshot || typeof snapshot !== 'object') return;
      const updated = call('upgradeGeometry', { snapshot, raw });
      if (snapshot.subImage && updated.subImage) Object.assign(snapshot.subImage, updated.subImage);
      if (snapshot.docMeta && updated.docMeta) Object.assign(snapshot.docMeta, updated.docMeta);
    };
    root.attachTemplateSnapshotSourceXml = (snapshot, raw) => snapshot === undefined ? undefined : call('attachSource', { snapshot, raw, ...environment() });
    root.attachTemplateStateSnapshotSources = state => state === undefined ? undefined : call('attachState', { state, ...environment() });
    root.migrateLegacyTemplateSnapshotDimensions = (snapshot, xml, { version = 3 } = {}) => snapshot === undefined
      ? { snapshot, changed: false } : call('dimensions', { snapshot, xml, version, ...environment() });
    root.migrateLegacyTemplateSnapshotCiffModel = (snapshot, xml) => snapshot === undefined
      ? { snapshot, changed: false } : call('model', { snapshot, xml });
    root.createPersistedTemplateFingerprint = state => call('fingerprint', { state });
    root.migrateLegacyTemplateStateDimensions = (state, { version = 3 } = {}) => call('state', { state, version, ...environment() });
    root.migrateStoredTemplateTabsPayload = stored => call('tabs', { stored, ...environment() });
    root.getNextClarisoftFieldName = (names = []) => call('nextFieldName', { names: Array.from(names || []) });
    root.inferRestoredDataMatrixStructureDirty = field => call('restoredDmDirty', { field, xml: state.line2 });
    root.restoreFromSnapshot = (snapshot, options = {}) => {
      const wire = typeof snapshot === 'string' && (/\\u[dD][89a-fA-F]/.test(snapshot) || hasLoneSurrogate(snapshot)) ? wireUtf16(JSON.parse(snapshot)) : { marker: null };
      const result = unwireUtf16(call('restore', { snapshot: wire.marker ? JSON.stringify(wire.value) : snapshot, line1: state.line1, line2: state.line2, gridMm: state.gridMm, gridOptions: GRID_SIZE_OPTIONS }), wire.marker);
      if (result.sourceChanged) {
        state.line1 = result.sourceXml.line1; state.line2 = result.sourceXml.line2;
        state.xmlText = `${state.line1}\n${state.line2}`;
        if (typeof DOMParser === 'function') state.xmlDoc = new DOMParser().parseFromString(state.xmlText, 'text/xml');
      }
      for (const key of ['docMeta','subImage','dateOffsets','dateOffsetsLoaded','dateOffsetsDirty','selectedName','selectedNames','showHiddenOnCanvas','gridMm','validation','fields']) state[key] = result.state[key];
      state.fieldByName = new Map(state.fields.map(field => [field.name, field]));
      setSelectedNames(state.selectedNames, state.selectedName);
      if (options.render !== false) { renderAll(); updateUndoRedoButtons(); }
    };
    // Only browser-owned references are removed at the transport boundary.
    // Snapshot projection, fingerprint ordering and session decisions are Rust.
    const session = (method, args) => root.glyphRust.call('templateSession.' + method, args);
    const editorModel = () => Object.fromEntries([
      'line1','line2','docMeta','subImage','dateOffsets','dateOffsetsLoaded','dateOffsetsDirty',
      'selectedName','showHiddenOnCanvas','gridMm','validation',
    ].map(key => [key, state[key]]).concat([['fields', state.fields.map(field =>
      Object.fromEntries(Object.entries(field).filter(([key]) => key !== '_konva' && key !== 'el'))
    )]]));
    root.snapshotState = () => {
      const wire = wireUtf16({ state: editorModel(), selectedNames: getSelectedNames() });
      return session('snapshot', { ...wire.value, utf16Marker: wire.marker });
    };
    root.createCurrentTemplateContentFingerprint = (captured = null) => {
      const snapshot = state.xmlDoc && state.line1 && state.line2 ? (captured ?? snapshotState()) : '';
      const wire = snapshot ? wireUtf16(JSON.parse(snapshot)) : { value: {}, marker: null };
      return session('fingerprint', {
        state: { line1: state.line1, line2: state.line2 }, hasDocument: !!state.xmlDoc,
        snapshotValue: wire.value, utf16Marker: wire.marker,
      });
    };
    const historyPlan = (action, snapshot, initial) => {
      // History entries are opaque host references here. Sending their indices
      // avoids copying every previous XML document across WASM on each edit.
      const entries = history.undo.concat(history.redo);
      const input = { action, initial, history: {
        undo: history.undo.map((_, index) => index),
        redo: history.redo.map((_, index) => history.undo.length + index),
      } };
      if (snapshot !== undefined) { input.snapshot = entries.length; entries.push(snapshot); }
      const result = session('history', input);
      if (result.history) for (const key of ['undo','redo']) result.history[key] = result.history[key].map(index => entries[index]);
      if (result.restore !== null && result.restore !== undefined) result.restore = entries[result.restore];
      return result;
    };
    root.pushHistory = (initial = false, snapshotOverride = null) => {
      const result = historyPlan('push', snapshotOverride ?? snapshotState(), initial);
      if (initial) history.undo = result.history.undo;
      else history.undo.splice(0, history.undo.length, ...result.history.undo);
      history.redo = result.history.redo;
      if (result.clearStructuralErrors && state.validation) state.validation = { ...state.validation, structuralErrors: [] };
      if (result.markUsedSizeDirty && state.subImage) state.subImage.usedSizeDirty = true;
      updateUndoRedoButtons();
      if (result.markDirty && typeof markActiveTemplateTabDirty === 'function') markActiveTemplateTabDirty();
      appLogger.log('application', 'HISTORY_SNAPSHOT_CREATED', initial
        ? 'Создан начальный снимок истории шаблона.' : 'Создан снимок истории перед изменением.', {
        initial, undoDepth: history.undo.length, redoDepth: history.redo.length,
        selectedNames: getSelectedNames(), fieldCount: state.fields.length,
      }, 'DEBUG', 'renderer-history');
    };
    const historyStep = action => {
      if (!historyPlan(action).enabled) return;
      const before = { undoDepth: history.undo.length, redoDepth: history.redo.length, selectedNames: getSelectedNames() };
      const result = historyPlan(action, snapshotState());
      history.undo.splice(0, history.undo.length, ...result.history.undo);
      history.redo.splice(0, history.redo.length, ...result.history.redo);
      restoreFromSnapshot(result.restore);
      if (typeof markActiveTemplateTabDirty === 'function') markActiveTemplateTabDirty();
      appLogger.action(action === 'undo' ? 'UNDO_COMPLETED' : 'REDO_COMPLETED', action === 'undo'
        ? 'Отменено последнее изменение шаблона.' : 'Повторено ранее отменённое изменение шаблона.', {
        before, after: { undoDepth: history.undo.length, redoDepth: history.redo.length, selectedNames: getSelectedNames() },
      });
      appLogger.state(action === 'undo' ? 'APPLICATION_STATE_AFTER_UNDO' : 'APPLICATION_STATE_AFTER_REDO',
        action === 'undo' ? 'Состояние после Undo.' : 'Состояние после Redo.');
    };
    root.undo = () => historyStep('undo');
    root.redo = () => historyStep('redo');
    const tabRefs = tabs => tabs.map(tab => ({ id: tab.id, title: tab.title, isDirty: tab.isDirty }));
    root.normalizeTemplateTabTitle = (value, fallback = t('tabs.untitled')) => session('title', { value, fallback });
    root.getNextUntitledTemplateTitle = () => session('nextTitle', { base: t('tabs.untitled'), tabs: tabRefs(tabsState.tabs) });
    root.getTopbarPrinterDetails = (docMeta = state.docMeta) => session('printerDetails', { meta: docMeta, printModes: EMPTY_TEMPLATE_PRINT_MODES });
    root.getTemplateTabMetadata = tab => session('metadata', {
      tab: { ...tabRefs([tab])[0], templateState: { raw: { line2: tab.templateState?.raw?.line2 }, editorSnapshot: tab.templateState?.editorSnapshot } },
      activeId: tabsState.activeTabId, hasDocument: !!state.xmlDoc,
      state: { docMeta: state.docMeta, subImage: state.subImage, fields: state.fields.map(() => null) }, printModes: EMPTY_TEMPLATE_PRINT_MODES,
    });
    root.getTemplateTabCloseIds = (action, referenceTabId, tabs = tabsState.tabs) => session('closeIds', { action, reference: referenceTabId, tabs: tabRefs(tabs) });
    root.getNextActiveTemplateTabIdAfterClose = (tabs, activeTabId, tabIds) => session('nextActive', { tabs: tabRefs(tabs), activeId: activeTabId, ids: Array.from(tabIds) });
    root.captureActiveTemplateTab = () => {
      if (templateTabRestoreInProgress) return null;
      const tab = getActiveTemplateTab();
      if (!tab) return null;
      const snapshot = snapshotState();
      tab.templateState = captureCurrentTemplateState(snapshot);
      tab.isDirty = session('dirty', { savedFingerprint: tab.savedFingerprint, fingerprint: createCurrentTemplateContentFingerprint(snapshot) });
      return tab;
    };
    root.requestCloseTemplateTabs = (tabIds, options = {}) => {
      captureActiveTemplateTab();
      const result = session('requestClose', { tabs: tabRefs(tabsState.tabs), activeId: tabsState.activeTabId, ids: Array.from(tabIds), options });
      if (!result.ok) return false;
      return result.hasDirty ? openTemplateTabWarningModal(result.operation) : closeTemplateTabs(result.operation.tabIds);
    };
    root.continueSaveAndCloseTemplateTabs = () => {
      const result = session('nextSave', { operation: pendingSaveAndCloseTemplateTabs, tabs: tabRefs(tabsState.tabs), activeId: tabsState.activeTabId });
      if (result.kind === 'idle') return;
      if (result.kind === 'close') {
        pendingSaveAndCloseTemplateTabs = null;
        closeTemplateTabs(result.ids, { activeTabIdBeforeClose: result.activeId });
        return;
      }
      if (result.switch && !switchTemplateTab(result.id)) { pendingSaveAndCloseTemplateTabs = null; return; }
      pendingSaveAndCloseTemplateTabs.currentTabId = result.id;
      if (!openSaveTemplateModal()) pendingSaveAndCloseTemplateTabs = null;
    };
    root.saveAndClosePendingTemplateTabs = () => {
      const queue = session('saveQueue', { operation: pendingCloseTemplateTabsOperation, tabs: tabRefs(tabsState.tabs) });
      if (!queue) return;
      closeTemplateTabWarningModal({ clearPending: false });
      pendingCloseTemplateTabsOperation = null;
      pendingSaveAndCloseTemplateTabs = queue;
      continueSaveAndCloseTemplateTabs();
    };
    root.closeTemplateTabs = (tabIds, options = {}) => {
      hideTemplateTabTooltip(); closeTemplateTabMenu(); captureActiveTemplateTab();
      const result = session('closePlan', { tabs: tabRefs(tabsState.tabs), activeId: tabsState.activeTabId, ids: Array.from(tabIds), options });
      if (!result.ok) return false;
      tabsState.tabs = result.retained.map(index => tabsState.tabs[index]);
      tabsState.activeTabId = result.nextActiveId;
      if (result.restoreEmpty) restoreEmptyTemplateWorkspace();
      else if (result.restoreActive) restoreTemplateTabState(getActiveTemplateTab());
      persistTemplateTabsNow({ capture: false });
      appLogger.action('TEMPLATE_TABS_CLOSED', 'Вкладки шаблонов закрыты.', {
        closed: result.closed, nextActiveTabId: tabsState.activeTabId, remainingTabCount: tabsState.tabs.length,
      });
      appLogger.state('APPLICATION_STATE_AFTER_TAB_CLOSE', 'Состояние после закрытия вкладок.');
      return true;
    };
    root.restoreTemplateTabsFromStorage = () => {
      try {
        const raw = root.localStorage?.getItem(TEMPLATE_TABS_STORAGE_KEY);
        if (!raw) return false;
        const result = session('restoreTabs', { stored: migrateStoredTemplateTabsPayload(JSON.parse(raw)), fallback: t('tabs.untitled') });
        if (!result.ok) return false;
        tabsState.tabs = result.tabs; tabsState.activeTabId = result.activeId;
        if (!result.tabs.length) { restoreEmptyTemplateWorkspace(); return true; }
        const restored = restoreTemplateTabState(getActiveTemplateTab());
        if (restored) appLogger.log('application', 'TEMPLATE_TABS_RESTORED', 'Вкладки восстановлены из локального хранилища.', {
          activeTabId: tabsState.activeTabId, tabCount: tabsState.tabs.length,
          tabs: tabsState.tabs.map(tab => ({ id: tab.id, title: tab.title, dirty: !!tab.isDirty })),
        });
        return restored;
      } catch (error) {
        console.warn('Unable to restore template tabs:', error);
        appLogger.error('TEMPLATE_TABS_RESTORE_FAILED', 'Не удалось восстановить вкладки из локального хранилища.', error);
        return false;
      }
    };
    root.GLYPH_RUST_SNAPSHOTS_READY = true;
    return true;
  };
  if (root.glyphRust) root.installGlyphRustSnapshots();
})(globalThis);
