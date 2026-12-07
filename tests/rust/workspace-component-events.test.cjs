const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript');
const { contracts, verifyHandlerOnlyChanges } = require('./workspace-component-contract.cjs');
const root = path.resolve(__dirname, '../..');
let pending;
const compiled = new Map();
const compile = file => {
  if (!compiled.has(file)) compiled.set(file, ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText);
  return compiled.get(file);
};
function engine() { return pending ||= (async () => { const c = vm.createContext({ WebAssembly, Response, TextEncoder, TextDecoder }); vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/rust-core.js'), 'utf8'), c); return c.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm'))); })(); }
async function helpers() {
  const core = await engine(), exports = {};
  const printer = { validPrinterEndpoint: value => core.call('preferences.validEndpoint', { value }), printerWebUrl: host => core.call('preferences.webUrl', { host }) };
  vm.runInNewContext(compile('src/utils/workspacePresentation.ts'), { exports, Map, glyphRust: core, require(name) { return name === './printerWorkspace' ? printer : {}; } });
  return { api: exports, printer };
}
function mount(file, name, props, initial, dependencies) {
  let index = 0, refIndex = 0, uuidCalls = 0; const states = initial.slice(), effects = [], exports = {};
  const jsx = (tag, props, key) => ({ tag: typeof tag === 'function' ? tag.name : tag, props: props || {}, key });
  const context = { exports, Map, URL, document: { documentElement: { lang: 'ru' } }, window: {}, crypto: { randomUUID() { uuidCalls++; return 'generated-id'; } }, require(module) {
    if (module === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'Fragment' };
    if (module === 'react') return { useEffect() {}, useLayoutEffect() {}, useRef() { return { current: dependencies.refs?.[refIndex++] ?? null }; }, useState(value) { const i = index++; if (!(i in states)) states[i] = typeof value === 'function' ? value() : value; return [states[i], next => { states[i] = typeof next === 'function' ? next(states[i]) : next; effects.push([i, states[i]]); }]; } };
    if (module === '../utils/workspacePresentation') return dependencies.api;
    if (module === '../utils/printerWorkspace') return { ...dependencies.printer, listPrinterOperations: () => [], savePrinterProfiles(value) { effects.push(['save', value]); return dependencies.storage !== false; } };
    if (module.endsWith('.css')) return {};
    const component = module.split('/').at(-1); return { [component]: component };
  } };
  vm.runInNewContext(compile(file), context); const tree = exports[name](props);
  return { tree, states, effects, uuids: () => uuidCalls };
}
function nodes(tree) { if (!tree || typeof tree !== 'object') return []; if (Array.isArray(tree)) return tree.flatMap(nodes); return [tree, ...nodes(tree.props?.children)]; }
function shape(value) {
  if (typeof value === 'function') return '<handler>';
  if (Array.isArray(value)) return Array.from(value, shape);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, key === 'ref' ? '<ref>' : shape(entry)]));
  return value;
}
const clone = value => structuredClone(value);

test('profile and test-data handler extraction retains the original full-source baseline and every other JSX byte', () => {
  const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, 'ui-baseline.json'), 'utf8').replace(/^\uFEFF/, ''));
  for (const file of Object.keys(contracts)) assert.ok(verifyHandlerOnlyChanges(file, baseline[file]));
});

test('Rust profile editor produces identical React trees, validation, UUID timing, persistence and retained identities', async () => {
  const dependencies = await helpers();
  const files = ['tests/rust/fixtures/PrinterWorkspaceTools-2.4.14.tsx', 'src/components/PrinterWorkspaceTools.tsx'];
  const drafts = [
    { name: ' Main ', host: ' 192.168.1.31 ', port: '03001' }, { name: '😀\ud800', host: '::1', port: '65535' },
    { name: '', host: '127.0.0.1', port: '1' }, { name: 'x'.repeat(81), host: '127.0.0.1', port: '1' },
    { name: 'ok', host: '192.168.001.1', port: '3' }, { name: 'ok', host: '127.0.0.1', port: '1e2' },
    { name: 'ok', host: '127.0.0.1', port: '65536' }, { name: '\ufeff' + '😀'.repeat(40) + '\ufeff', host: '127.0.0.1', port: '1' },
    { name: 'ok', host: '127.0.0.1', port: '1\n' }, { name: 'ok', host: '127.0.0.1', port: '1\u2028' },
  ];
  for (const draft of drafts) for (const editing of ['', 'same', 'missing']) for (const editorOpen of [false, true]) for (const count of [2, 40]) for (const storage of [false, true]) {
    const profiles = Array.from({ length: count }, (_, index) => ({ id: index < 2 ? 'same' : String(index), name: 'Printer ' + index, host: '127.0.0.1', port: 3001, webUrl: 'http://127.0.0.1/', opaque: { index } }));
    const initial = [[], editing, editorOpen, draft, ''];
    const runs = files.map(file => mount(file, 'PrinterWorkspaceTools', { mode: 'profiles', endpoint: { host: '127.0.0.1', port: 3001 }, profiles, russian: true, onProfiles() {}, onSelect() {}, onClose() {} }, initial, { ...dependencies, storage }));
    assert.deepEqual(shape(runs[1].tree), shape(runs[0].tree));
    const submits = runs.map(run => nodes(run.tree).find(node => node.tag === 'form' && node.props.id === 'printerProfileForm').props.onSubmit);
    const prevent = [0, 0]; submits.forEach((submit, index) => submit({ preventDefault() { prevent[index]++; } }));
    assert.deepEqual(clone(runs[1].effects), clone(runs[0].effects)); assert.deepEqual(prevent, [1, 1]); assert.equal(runs[1].uuids(), runs[0].uuids());
    for (const run of runs) {
      const saved = run.effects.find(entry => entry[0] === 'save')?.[1];
      if (saved) profiles.forEach((profile, index) => { if (!editing || profile.id !== editing) assert.equal(saved[index], profile); });
    }
  }
});

test('Rust profile removal preserves duplicate-id removal, storage failure and exact reset behavior', async () => {
  const dependencies = await helpers();
  const profiles = [{ id: 'a', name: 'A', host: '::1', port: 1, webUrl: 'http://[::1]/' }, { id: 'b', name: 'B', host: '::1', port: 1, webUrl: 'http://[::1]/' }];
  for (const editing of ['', 'a', 'b']) for (const storage of [false, true]) {
    const runs = ['tests/rust/fixtures/PrinterWorkspaceTools-2.4.14.tsx', 'src/components/PrinterWorkspaceTools.tsx'].map(file => mount(file, 'PrinterWorkspaceTools', { mode: 'profiles', endpoint: profiles[0], profiles, russian: false, onProfiles() {}, onSelect() {}, onClose() {} }, [[], editing, true, { name: '', host: '', port: '' }, ''], { ...dependencies, storage }));
    for (const run of runs) nodes(run.tree).find(node => node.tag === 'button' && node.props['aria-label'] === 'Delete: A').props.onClick();
    assert.deepEqual(clone(runs[1].effects), clone(runs[0].effects));
    assert.equal(runs[1].effects.find(entry => entry[0] === 'save')[1][0], profiles[1]);
  }
});

test('Rust test-data component keeps React trees, ASCII counter guard, Map ordering and baseline restoration', async () => {
  const dependencies = await helpers();
  const names = ['A', '😀\ud800', '\udc00', '__proto__'];
  for (const name of names) for (const kind of ['text', 'counter']) for (const value of ['', '0', '01234', '12.3', '-1', '١٢', 'abc', '\ud800', 'baseline', '\n', '1\n', '1\r\n', '1\u2029']) {
    const field = { name, kind, value: 'baseline' }, source = { document: {}, dateTime: true, fields: [field], draft: null };
    const previous = new Map([['hidden', 'retained'], [name, 'old'], ['last', 'end']]);
    const runs = ['tests/rust/fixtures/TemplateTestData-2.4.14.tsx', 'src/components/TemplateTestData.tsx'].map(file => mount(file, 'TemplateTestData', {}, [source, '2026-11-10T12:34', new Map(previous), true], dependencies));
    assert.deepEqual(shape(runs[1].tree), shape(runs[0].tree));
    for (const run of runs) nodes(run.tree).find(node => node.tag === 'input' && node.props.type === 'text').props.onChange({ target: { value } });
    assert.deepEqual(clone(runs[1].effects), clone(runs[0].effects));
    assert.deepEqual([...runs[1].states[2]], [...runs[0].states[2]]);
    assert.deepEqual([...previous], [['hidden', 'retained'], [name, 'old'], ['last', 'end']]);
  }
});

test('Rust endpoint editor preserves React trees, port validation, focus target and save/close behavior', async () => {
  const dependencies = await helpers();
  for (const hostValid of [false, true]) for (const open of [false, true]) for (const busy of [false, true]) for (const submitted of [false, true]) {
    for (const port of ['', '1', '65535', '65536', '0', '0003001', ' 3001 ', '1e2', '+1', '1\n', '1\r\n', '1\u2028', '9'.repeat(350)]) {
      const draft = { host: ' 127.0.0.1 ', port }, outputs = [[], []];
      const runs = ['tests/rust/fixtures/PrinterAddressPopover-2.4.14.tsx', 'src/components/PrinterAddressPopover.tsx'].map((file, index) => mount(file, 'PrinterAddressPopover', {
        open, endpoint: draft, anchor: { current: null }, russian: true, busy, validHost: () => hostValid,
        onSave: value => outputs[index].push(['save', value]), onClose: value => outputs[index].push(['close', value]),
      }, [draft, submitted], { ...dependencies, refs: [null, { focus() { outputs[index].push(['focus', 'host']); } }, { focus() { outputs[index].push(['focus', 'port']); } }] }));
      assert.deepEqual(shape(runs[1].tree), shape(runs[0].tree));
      runs.forEach((run, index) => run.tree.props.onSubmit({ preventDefault() { outputs[index].push(['prevent']); } }));
      assert.deepEqual(clone(runs[1].effects), clone(runs[0].effects));
      assert.deepEqual(clone(outputs[1]), clone(outputs[0]));
    }
  }
});

test('Rust test-data initial draft filtering preserves legacy duplicate-name order and UTF16 values', async () => {
  const { api } = await helpers();
  for (const dateTime of [false, true]) for (const draft of [null, { date: '2026-11-10T12:34', values: [['A', '1'], ['hidden', 'h'], ['😀\ud800', '\udc00'], ['A', '2']] }]) {
    const source = { dateTime, fields: [{ name: 'A' }, { name: '😀\ud800' }], draft };
    const expected = { date: dateTime ? draft?.date ?? '' : '', values: draft?.values.filter(([name]) => source.fields.some(field => field.name === name)) ?? [] };
    assert.deepEqual(clone(api.testDataInitial(source)), expected);
  }
});
