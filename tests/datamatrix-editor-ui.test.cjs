const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Element {
  children = [];
  attributes = {};
  handlers = {};
  classes = new Set();
  classList = { add: (...names) => names.forEach(name => this.classes.add(name)) };
  appendChild(child) { this.children.push(child); return child; }
  prepend(child) { this.children.unshift(child); }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, handler) { this.handlers[name] = handler; }
  querySelectorAll() { return []; }
  click() { this.handlers.click(); }
}

function setup() {
  const selections = [], buttons = [], validated = [], history = [];
  let allowApply = true;
  let applyCount = 0;
  const field = { barcode: { dataMatrix: { appliedProfileId: '22X22', symbolSize: '22X22', segments: [] } } };
  const context = {
    document: { createElement: () => new Element() },
    state: { fields: [field] }, t: key => key,
    getDataMatrixAppliedProfileId: f => f.barcode.dataMatrix.appliedProfileId,
    getDataMatrixProfileOptions: () => [], getDataMatrixProfileLabel: value => value,
    getDataMatrixProfileErrors: (f, id) => { validated.push(id); return []; },
    createMaterialSelect: (options, value, onChange) => {
      const select = new Element();
      Object.assign(select, { value, change(next) { this.value = next; onChange(next); } });
      selections.push(select);
      return select;
    },
    createPanelActionButton: (type, label, onClick) => {
      const button = new Element();
      button.addEventListener('click', onClick); buttons.push(button); return button;
    },
    snapshotState: () => JSON.stringify(field),
    applyDataMatrixProfileSettings: (f, id) => {
      applyCount += 1;
      if (!allowApply) return false;
      f.barcode.dataMatrix.symbolSize = id; return true;
    },
    pushHistory: (initial, snapshot) => history.push(snapshot),
    constrainCurrentFieldPositionsInternal() {}, renderAll() {},
  };
  vm.createContext(context);
  const source = fs.readFileSync(path.join(__dirname, '..', 'public/modules/40-editor.js'), 'utf8');
  vm.runInContext(source.slice(source.indexOf('const dataMatrixProfileSelections'), source.indexOf('function renderHiddenEditor(')), context);
  const build = (target = field) => {
    context.buildDataMatrixPanel(target);
    return { select: selections.at(-1), apply: buttons.at(-2) };
  };
  return { field, build, validated, history, count: () => applyCount, failApply: () => { allowApply = false; } };
}

test('pending profile survives UI rebuilds without applying it or changing validation to the pending profile', () => {
  const api = setup();
  const before = JSON.stringify(api.field);
  api.build().select.change('36X36');
  assert.equal(api.build().select.value, '36X36');
  assert.equal(JSON.stringify(api.field), before);
  assert.deepEqual(api.validated, ['22X22', '22X22']);
  assert.equal(api.count(), 0);
  assert.equal(api.history.length, 0);
  const other = { barcode: { dataMatrix: { appliedProfileId: '22X22', segments: [] } } };
  assert.equal(api.build(other).select.value, '22X22', 'choices belong to one barcode');
  assert.equal(api.build(JSON.parse(before)).select.value, '22X22', 'restored history uses its own applied profile');
  api.build().select.change('');
  api.build().apply.click();
  assert.equal(api.build().select.value, '', 'an explicit empty choice survives a rebuild');
  assert.equal(api.count(), 0);
});

test('only Apply changes the profile; a rejected application retains the pending choice and creates no history', () => {
  const api = setup();
  const before = JSON.stringify(api.field);
  const panel = api.build();
  panel.select.change('36X36');
  panel.apply.click();
  assert.equal(api.count(), 1);
  assert.equal(api.field.barcode.dataMatrix.appliedProfileId, '36X36');
  assert.deepEqual(api.history, [before]);
  api.field.barcode.dataMatrix.appliedProfileId = '22X22';
  assert.equal(api.build().select.value, '22X22', 'successful application releases the pending choice');
  api.build().select.change('36X36');
  api.failApply();
  api.build().apply.click();
  assert.equal(api.build().select.value, '36X36');
  assert.equal(api.history.length, 1);
  assert.equal(api.field.barcode.dataMatrix.appliedProfileId, '22X22');
});
