const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');

test('inspection DataMatrix uses ECC200 without touching the active editor', () => {
  const context = { console, document: { getElementById: () => null, querySelectorAll: () => [], querySelector: () => null }, window: { clearInterval() {}, setInterval: () => 0 } };
  context.globalThis = context; vm.createContext(context);
  for (const filename of ['00-core.js', '30-rendering.js']) vm.runInContext(fs.readFileSync(path.join(root, 'public/modules', filename), 'utf8'), context);
  const state = vm.runInContext('JSON.stringify(state)', context);
  const matrix = context.renderTemplateInspectionDataMatrix('~1010000000000000021000000~d029930000', '22X22');
  assert.equal(matrix.length, 22); assert.equal(matrix[0].length, 22);
  assert.ok(matrix.every(row => row[0] === 1));
  assert.ok(matrix.at(-1).every(bit => bit === 1));
  assert.equal(context.renderTemplateInspectionDataMatrix('A'.repeat(300), '14X14'), null);
  assert.equal(vm.runInContext('JSON.stringify(state)', context), state);
});

test('browser XML inspection, semantic comparison and preflight fixtures', { timeout: 45000 }, () => {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [path.join(__dirname, 'template-inspection-browser.cjs')], { cwd: root, env, windowsHide: true, encoding: 'utf8', timeout: 40000 });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /PASS 25 inspection checks/);
});
