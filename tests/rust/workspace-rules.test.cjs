const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const ts = require('typescript');
const root = path.resolve(__dirname, '../..');
const binary = process.env.GLYPH_RUST_BINARY || path.join(root, 'target/release/glyph-runtime.exe');
const plain = value => JSON.parse(JSON.stringify(value));
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const calls = new Set();
let ready;

// Reuse the shipped UTF16 transport unchanged, with native Rust behind the byte
// boundary. The companion suite runs these same contracts inside real WASM.
async function engine() {
  return ready ||= (async () => {
    const memory = new WebAssembly.Memory({ initial: 16 });
    const ensure = length => { if (length > memory.buffer.byteLength) memory.grow(Math.ceil((length - memory.buffer.byteLength) / 65536)); };
    const exports = { memory, glyph_alloc(length) { ensure(length + 16); return 8; }, glyph_dealloc() {}, glyph_call(pointer, length) {
      const request = JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, pointer, length)));
      calls.add(request.method);
      const native = spawnSync(binary, [], { windowsHide: true, encoding: 'utf8', input: JSON.stringify({ id: 1, ...request }) + '\n', maxBuffer: 16 * 1024 * 1024 });
      assert.equal(native.status, 0, native.stderr);
      const result = new TextEncoder().encode(native.stdout.trim()), output = pointer + length + 8;
      ensure(output + result.length); new Uint8Array(memory.buffer, output, result.length).set(result);
      return BigInt(result.length) << 32n | BigInt(output);
    } };
    const context = vm.createContext({ WebAssembly: { instantiate: async () => ({ instance: { exports } }) }, Response, TextEncoder, TextDecoder });
    vm.runInContext(read('public/modules/rust-core.js'), context);
    return context.createGlyphRust(new Uint8Array());
  })();
}
function load(engine) {
  const compile = (name, dependencies = {}) => {
    const context = vm.createContext({ exports: {}, glyphRust: engine, require: name => {
      assert.ok(Object.hasOwn(dependencies, name), name); return dependencies[name];
    } });
    vm.runInContext(ts.transpileModule(read(name), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText, context, { filename: name });
    return context.exports;
  };
  return compile('src/utils/workspaceRules.ts', { './printerConfig': compile('src/utils/printerConfig.ts') });
}
async function apis() { return { before: load(undefined), after: load(await engine()) }; }

test('library filters preserve model dedup order, localized search, size notation and original file identities', async () => {
  const { before, after } = await apis();
  const files = [
    { name: ' First.ciff ', model: ' DataFlex 2 ', width: 12.5, height: 18 },
    { name: 'КИРИЛЛИЦА.ciff', model: 'dataflex 2', width: 12.5, height: 18, unreadable: true },
    { name: 'ΟΣ.ciff', model: '\ufeffDataFlex 10\ufeff', width: 40, height: 30 },
    { name: 'İ.ciff', model: '', width: null, height: 8 },
    { name: 'Emoji😀.ciff', model: 'Model😀', width: 0, height: 0 },
    { name: 'Lone\ud800.ciff', model: 'Model\ud800', width: -2, height: 5 },
  ];
  assert.deepEqual(plain(after.libraryModelOptions(files)), plain(before.libraryModelOptions(files)));
  const queries = ['', '  first ', 'кириллица', 'ος', 'İ', '\ud83d', '\ude00', '\ud800', '\ufeff', '\u0085'];
  const sizes = ['', '12,5 x 18', '12.5х18', '40 × 30', '\u0085', '0x0'];
  for (let index = 0; index < 36; index++) {
    const args = [files, queries[index % queries.length], ['', 'dataflex 2', 'model😀'][index % 3], sizes[index % sizes.length], [' First.ciff ', 'missing']];
    const actual = after.libraryView(...args);
    assert.deepEqual(plain(actual), plain(before.libraryView(...args)), JSON.stringify(args.slice(1)));
    for (const item of [...actual.visible, ...actual.selectable]) assert.ok(files.includes(item));
  }
  const halfMatch = after.libraryView(files, '\ud83d', '', '', []).visible;
  assert.equal(halfMatch.length, 1); assert.equal(halfMatch[0], files[4]);
});

// Captured component logic, independent of the new SelectionPlan abstraction.
function originalSelection(mode, visible, anchor, name, shift, toggle, previous) {
  if (mode === 'library') {
    if (shift) {
      const start = visible.indexOf(anchor), end = visible.indexOf(name);
      if (start >= 0 && end >= 0) return { anchor, selected: [...new Set([...previous, ...visible.slice(Math.min(start, end), Math.max(start, end) + 1)])] };
    }
    return { anchor: name, selected: !previous.includes(name) ? [...previous, name] : shift ? previous : previous.filter(item => item !== name) };
  }
  const start = visible.indexOf(anchor), end = visible.indexOf(name);
  if (shift && start >= 0 && end >= 0) return { anchor, selected: [...previous.filter(item => !visible.includes(item)), ...visible.slice(Math.min(start, end), Math.max(start, end) + 1)] };
  return { anchor: name, selected: shift ? [...new Set([...previous, name])] : toggle ? previous.includes(name) ? previous.filter(item => item !== name) : [...previous, name] : [name] };
}
test('library and printer Shift selection preserve their different range policies and hidden selections', async () => {
  const { after } = await apis();
  const lists = [['A', 'B', 'C', 'D'], ['B', 'D'], [], ['', '😀', '\ud800']];
  for (let index = 0; index < 96; index++) {
    const mode = index % 2 ? 'jobs' : 'library', visible = lists[Math.floor(index / 2) % lists.length];
    const anchor = ['B', 'missing', null, '', 'D'][Math.floor(index / 3) % 5];
    const name = ['A', 'B', 'D', '😀', '\ud800', 'missing'][index % 6];
    const shift = Boolean(index % 3), toggle = Boolean(index % 4);
    const previous = [['hidden', 'B', 'D'], ['B', 'B'], [], ['😀', '\ud800']][Math.floor(index / 5) % 4];
    const plan = after.selectionPlan(mode, visible, anchor, name, shift, toggle);
    const selected = after.applySelection(previous, plan), expected = originalSelection(mode, visible, anchor, name, shift, toggle, previous);
    assert.deepEqual(plain({ anchor: plan.anchor, selected }), expected, JSON.stringify({ mode, visible, anchor, name, shift, toggle, previous }));
    if (expected.selected === previous) assert.equal(selected, previous, 'no-op selection retains React state identity');
  }
});

test('job view, select-all, retained selections and restore plans preserve order and byte-array identity', async () => {
  const { before, after } = await apis();
  const jobs = [{ name: 'A😀.ciff', data: new Uint8Array([1]) }, { name: 'B.ciff', data: new Uint8Array([2]) }, { name: '\ud800.ciff', data: new Uint8Array([3]) }];
  for (const query of ['', 'a', ' A', '\ud83d', '\ude00', '\ud800', 'missing']) {
    const actual = after.jobsView(jobs, query, ['B.ciff', 'hidden']);
    assert.deepEqual(plain(actual), plain(before.jobsView(jobs, query, ['B.ciff', 'hidden'])));
    for (const item of actual.visible) assert.ok(jobs.includes(item));
  }
  for (const previous of [[], ['hidden', 'B.ciff'], ['B.ciff', 'B.ciff']]) {
    for (const all of [false, true]) assert.deepEqual(plain(after.toggleAllSelection(previous, ['B.ciff', 'A😀.ciff'], all)), plain(before.toggleAllSelection(previous, ['B.ciff', 'A😀.ciff'], all)));
    assert.deepEqual(plain(after.retainSelection(previous, jobs)), plain(before.retainSelection(previous, jobs)));
  }
  const selected = after.selectedItems(jobs, new Set(['\ud800.ciff', 'A😀.ciff']));
  assert.equal(selected[0], jobs[0]); assert.equal(selected[1], jobs[2]); assert.equal(selected[0].data, jobs[0].data);
});

test('library finalization preserves skipped order, exclusions and active preview choice', async () => {
  const { before, after } = await apis();
  const changes = [{ name: 'A', fields: ['opaque'] }, { name: 'B' }, { name: '\ud800' }];
  for (const active of ['A', 'B', 'missing', '\ud800']) for (const rejected of [[], ['A'], ['A', 'B', '\ud800']]) {
    const args = [changes, [{ name: 'B', reason: 'geometry' }], rejected, active];
    const actual = after.finalizedLibraryPlan(...args);
    assert.deepEqual(plain(actual), plain(before.finalizedLibraryPlan(...args)));
    for (const item of actual.changes) assert.ok(changes.includes(item));
  }
});

const param = (key, type, value, attributes = {}) => ({ key, type, value, path: ['System', key], attributes: { flags: '2', ...attributes }, hasChildren: false });
test('configuration changes and application plans preserve validation, baselines and every write guard', async () => {
  const { before, after } = await apis();
  const params = [param('Speed', 'Num', '10', { min: '0', max: '100', interval: '5' }), param('Label', 'Str', 'old', { min: '1', max: '2' }), param('Mode', 'Sta', '0', { stateType: 'Mode' })];
  const configuration = { params }, language = { labels: {}, states: { Mode: [{ value: '0', label: 'Off' }, { value: '1', label: 'On' }] } };
  for (const drafts of [{}, { Speed: '15', Label: '😀', Mode: '1' }, { Speed: '12', Label: 'long', Mode: '2' }, { Label: '\ud800', unknown: 'ignored' }, { Label: '\0' }]) {
    const actual = after.configurationChanges(configuration, drafts, language);
    assert.deepEqual(plain(actual), plain(before.configurationChanges(configuration, drafts, language)));
    for (const change of actual) assert.ok(params.includes(change.param));
    const base = { bridge: true, sourceKind: 'printer', hasLive: true, liveTarget: '127.0.0.1:3001', target: '127.0.0.1:3001', liveTrusted: true, busy: false, replacing: false };
    const states = [base, ...Object.entries({ bridge: false, sourceKind: 'backup', hasLive: false, liveTarget: 'other', liveTrusted: false, busy: true, replacing: true }).map(([key, value]) => ({ ...base, [key]: value }))];
    for (const state of states) assert.deepEqual(plain(after.configurationApplyPlan(actual, state)), plain(before.configurationApplyPlan(actual, state)));
  }
  // Fill every permitted BMP transport placeholder: a lone unit is then mapped
  // to a supplementary scalar, but its original Str length must remain one.
  const occupied = Array.from({ length: 65536 }, (_, unit) => unit).filter(unit => unit < 0xd800 || unit > 0xdfff).map(unit => String.fromCharCode(unit)).join('');
  const dense = { params: [param('Occupied', 'Str', occupied), param('One', 'Str', '', { max: '1' })] };
  assert.deepEqual(plain(after.configurationChanges(dense, { One: '\ud800' })), plain(before.configurationChanges(dense, { One: '\ud800' })));
});

test('configuration draft update and restore merge preserve own keys, source values and unchanged inputs', async () => {
  const { before, after } = await apis();
  const previous = { keep: 'unchanged', edit: 'draft', '\ud800': 'old' }, snapshot = JSON.stringify(previous);
  for (const value of ['base', '', '\ud800', '😀']) assert.deepEqual(plain(after.updateConfigurationDraft(previous, { key: 'edit', value: 'base' }, value)), plain(before.updateConfigurationDraft(previous, { key: 'edit', value: 'base' }, value)));
  for (const key of [undefined, 'edit', 'missing', '\ud800']) assert.deepEqual(plain(after.mergeConfigurationDrafts(previous, { edit: 'restored', extra: '\ud800' }, key)), plain(before.mergeConfigurationDrafts(previous, { edit: 'restored', extra: '\ud800' }, key)));
  assert.equal(JSON.stringify(previous), snapshot);
});

test('version search and rename eligibility retain exact whitespace, optional labels and record identity', async () => {
  const { before, after } = await apis();
  const records = [{ id: 'a', name: 'First😀', label: '', endpoint: { host: '127.0.0.1' } }, { id: 'b', name: 'КИРИЛЛИЦА', label: 'Saved' }, { id: 'c', name: '\ud800' }];
  for (const query of ['', '127.', ' saved', 'кириллица', '\ud83d', '\ude00', '\ud800', 'missing']) {
    for (const selected of ['a', 'c', 'missing']) {
      const args = [records, query, selected, { id: selected, label: '' }];
      const actual = after.versionsView(...args);
      assert.deepEqual(plain(actual), plain(before.versionsView(...args)));
      if (actual.record) assert.ok(records.includes(actual.record));
      for (const item of actual.visible) assert.ok(records.includes(item));
    }
  }
  assert.equal(after.versionsView(records, '', 'a', { id: 'a', label: '\ud800' }).canRename, true);
});

test.after(() => assert.equal(calls.size, 14, 'every native workspace operation is actually invoked'));
