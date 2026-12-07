const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function metadataApi(activeId = 'active') {
  const filename = path.join(__dirname, '../public/modules/70-template-tabs.js');
  const source = fs.readFileSync(filename, 'utf8');
  const context = vm.createContext({
    state: { xmlDoc: {}, docMeta: { printerModel: 'DataFlex 6330(53mm)' }, subImage: { workspaceWidth: 1234, workspaceHeight: 5678, width: 99, height: 88, maxWidth: 7500 }, fields: [{}, {}] },
    tabsState: { activeTabId: activeId }, internalToMm: value => value / 100,
    EMPTY_TEMPLATE_PRINT_MODES: ['Continuous', 'Intermittent'],
  });
  vm.runInContext(source.slice(source.indexOf('function getTopbarPrinterDetails'), source.indexOf('function updateTopbarDocumentInfo')), context);
  vm.runInContext(source.slice(source.indexOf('function getTemplateTabMetadata'), source.indexOf('function getTemplateTabElement')), context);
  return context;
}

test('scheduled tab persistence waits through an inspector transition and supports an explicit flush', () => {
  const source = fs.readFileSync(path.join(__dirname, '../public/modules/70-template-tabs.js'), 'utf8');
  const timers = new Map();
  let now = 1000;
  let lastTimer = 0;
  let writes = 0;
  const context = vm.createContext({
    TEMPLATE_TAB_PERSIST_DELAY_MS: 40,
    templateTabRestoreInProgress: false,
    templateTabPersistTimer: null,
    templateTabPersistAfter: 0,
    tabsState: { activeTabId: 'active' },
    Date: { now: () => now },
    window: { setTimeout(callback, delay) {
      timers.set(++lastTimer, { callback, at: now + delay });
      return lastTimer;
    } },
    clearTimeout: id => timers.delete(id),
    captureActiveTemplateTab() {},
    renderTemplateTabs() {},
    writeTemplateTabsToStorage() { writes++; },
  });
  vm.runInContext(source.slice(source.indexOf('function persistTemplateTabsNow'), source.indexOf('function markActiveTemplateTabDirty')), context);

  context.schedulePersistActiveTemplateTab();
  context.schedulePersistActiveTemplateTab(160);
  now += 25;
  context.schedulePersistActiveTemplateTab();
  assert.deepEqual(Array.from(timers.values(), timer => timer.at), [1200]);
  assert.equal(writes, 0);
  context.persistTemplateTabsNow();
  assert.equal(timers.size, 0);
  assert.equal(writes, 1);
  context.schedulePersistActiveTemplateTab();
  assert.deepEqual(Array.from(timers.values(), timer => timer.at), [1065]);

  let dragging = true;
  context.Konva = { isDragging: () => dragging, isTransforming: () => false };
  const fireNext = () => {
    const [id, timer] = timers.entries().next().value;
    timers.delete(id);
    now = timer.at;
    timer.callback();
  };
  fireNext();
  assert.equal(writes, 1, 'a previous change must not serialize the tab during a canvas drag');
  dragging = false;
  fireNext();
  assert.equal(writes, 2, 'pending changes are automatically persisted after the drag');
  dragging = true;
  context.schedulePersistActiveTemplateTab();
  context.persistTemplateTabsNow();
  assert.equal(writes, 3, 'a forced flush still persists the tab during the gesture');
  assert.equal(timers.size, 0);
});

test('active tab tooltip uses live fields and physical workspace rather than stale snapshot or used bounds', () => {
  const api = metadataApi();
  const tab = { id: 'active', title: 'Full title', isDirty: true, templateState: { editorSnapshot: '{"fields":[]}' } };
  const before = JSON.stringify(api.state);
  const result = api.getTemplateTabMetadata(tab);
  assert.equal(result.widthMm, 12.34);
  assert.equal(result.heightMm, 56.78);
  assert.equal(result.objectCount, 2);
  assert.equal(result.printerModel, 'DataFlex 6330');
  assert.equal(result.isDirty, true);
  api.state.fields.push({});
  assert.equal(api.getTemplateTabMetadata(tab).objectCount, 3);
  api.state.fields.pop();
  assert.equal(JSON.stringify(api.state), before);
});

test('inactive tab tooltip uses only its own snapshot and retains literal zero dimensions', () => {
  const api = metadataApi();
  const editor = { docMeta: { designedFor: 'DataFlex 6320(32mm) - Continuous' }, subImage: { workspaceWidth: 0, workspaceHeight: 2400, maxWidth: 3200 }, fields: [{}] };
  const tab = { id: 'inactive', title: 'Other', isDirty: false, templateState: { raw: { line2: '<ImageDesign/>' }, editorSnapshot: JSON.stringify(editor) } };
  const before = JSON.stringify(tab);
  const result = api.getTemplateTabMetadata(tab);
  assert.equal(result.widthMm, 0);
  assert.equal(result.heightMm, 24);
  assert.equal(result.objectCount, 1);
  assert.equal(result.printerModel, 'DataFlex 6320');
  assert.equal(result.isDirty, false);
  assert.equal(JSON.stringify(tab), before);
});

test('tooltip dimension fallback matches canvas workspace precedence without printer defaults', () => {
  const api = metadataApi();
  api.state.subImage = { maxWidth: 3200, width: 222, height: 333 };
  assert.equal(api.getTemplateTabMetadata({ id: 'active' }).widthMm, 32);
  assert.equal(api.getTemplateTabMetadata({ id: 'active' }).heightMm, 3.33);
  api.state.subImage = { workspaceWidth: -1, maxWidth: 'bad' };
  assert.equal(api.getTemplateTabMetadata({ id: 'active' }).widthMm, null);
});

test('missing, malformed and null inactive snapshots show unknown metadata without reading the active document', () => {
  const api = metadataApi();
  for (const editorSnapshot of [undefined, '{broken', 'null', '{}']) {
    const result = api.getTemplateTabMetadata({ id: 'inactive', templateState: { raw: { line2: '<ImageDesign/>' }, editorSnapshot } });
    assert.equal(result.printerModel, '—');
    assert.equal(result.widthMm, null);
    assert.equal(result.heightMm, null);
    assert.equal(result.objectCount, 0);
  }
});

test('empty workspace does not present editor printer defaults as real template metadata', () => {
  const api = metadataApi();
  api.state.xmlDoc = null;
  for (const tab of [{ id: 'active' }, { id: 'inactive', templateState: { raw: {}, editorSnapshot: JSON.stringify(api.state) } }]) {
    const result = api.getTemplateTabMetadata(tab);
    assert.equal(result.printerModel, '—');
    assert.equal(result.widthMm, null);
    assert.equal(result.objectCount, 0);
  }
});
