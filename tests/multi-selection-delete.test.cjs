const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = name => fs.readFileSync(path.join(__dirname, '..', 'public', 'modules', name), 'utf8');
const editor = read('40-editor.js');
const rendering = read('30-rendering.js');
const historySource = read('60-history-save.js');
const plain = value => JSON.parse(JSON.stringify(value));

class Element {
  children = [];
  listeners = {};
  attributes = {};
  appendChild(child) { this.children.push(child); return child; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, handler) { this.listeners[name] = handler; }
  click() { this.listeners.click(); }
}

function field(name, fldType = 'FixedText', segments = null) {
  return {
    name, fldType, printed: true, orientation: 0,
    geom: { x: 100, y: 200, w: 300, h: 400 }, data: {},
    ...(segments ? { barcode: { dataMatrix: { segments, structureDirty: false } } } : {}),
  };
}

test('multi-selection delete button removes only the selected group and restores it with one Undo', () => {
  const fields = [
    field('Text'), field('Date', 'DateText'), field('Code', 'Barcode', [{ srcField: 'Text' }]),
    field('Keep'), field('LinkedCode', 'Barcode', [{ srcField: 'Text' }, { srcField: 'Keep' }]),
  ];
  const state = {
    fields, fieldByName: new Map(fields.map(item => [item.name, item])),
    selectedNames: ['Text', 'Date', 'Code'], selectedName: 'Code', gridMm: 1,
  };
  const history = { undo: [], redo: [] };
  const sections = new Element();
  const context = {
    state, history,
    document: { createElement: () => new Element() },
    t: (key, values) => values ? `${key} (${values.count})` : key,
    buildMultiSelectionProps: selected => selected,
    buildInspectorSections: selected => { assert.equal(selected.length, 3); return sections; },
    normalizeOrientation: value => value ?? 0,
    GRID_SIZE_OPTIONS: [1, 3, 5, 10],
    updateUndoRedoButtons() {}, renderAll() {}, synchronizeDataMatrixEditorState() {},
    appLogger: { log() {}, action() {}, state() {} },
  };
  vm.createContext(context);
  vm.runInContext([
    rendering.slice(rendering.indexOf('function getSelectedNames('), rendering.indexOf('function renderUI(')),
    historySource.slice(historySource.indexOf('function pushHistory('), historySource.indexOf('function inferRestoredDataMatrixStructureDirty(')),
    historySource.slice(historySource.indexOf('function undo('), historySource.indexOf('function updateUndoRedoButtons(')),
    editor.slice(editor.indexOf('function deleteSelected('), editor.indexOf('const FIELD_CATALOG')),
    editor.slice(editor.indexOf('function buildMultiSelectionInspectorProps('), editor.indexOf('function buildMultiSelectionProps(')),
  ].join('\n'), context);
  context.pushHistory(true);
  const before = plain(fields);
  const panel = context.buildMultiSelectionInspectorProps(context.getSelectedFields());
  const button = panel.children.find(child => child.id === 'btnDeleteSelection');
  assert.equal(panel.children[0], sections);
  assert.equal(button.type, 'button');
  assert.equal(button.children[1].textContent, 'object.deleteMultiple (3)');

  button.click();
  assert.deepEqual(Array.from(state.fieldByName.keys()), ['Keep', 'LinkedCode']);
  assert.deepEqual(plain(state.fields.map(item => item.name)), ['Keep', 'LinkedCode']);
  assert.deepEqual(plain(context.getSelectedNames()), []);
  assert.equal(history.undo.length, 2, 'one group deletion adds one snapshot');
  const linked = () => state.fieldByName.get('LinkedCode').barcode.dataMatrix;
  assert.deepEqual(plain(linked().segments), [{ srcField: null }, { srcField: 'Keep' }]);
  assert.equal(linked().structureDirty, true);

  context.undo();
  assert.deepEqual(plain(state.fields.map(({ _konva, sourceName, ...item }) => item)), before);
  assert.deepEqual(plain(context.getSelectedNames()), ['Text', 'Date', 'Code']);
  assert.equal(linked().structureDirty, false);
  assert.equal(history.undo.length, 1);

  context.redo();
  assert.deepEqual(Array.from(state.fieldByName.keys()), ['Keep', 'LinkedCode']);
  assert.deepEqual(plain(context.getSelectedNames()), []);
  assert.equal(linked().segments[0].srcField, null);
});
