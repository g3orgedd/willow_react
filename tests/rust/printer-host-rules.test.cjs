// Exercise real native Rust with the unchanged JS contracts as a differential oracle.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const net = require('node:net');
const http = require('node:http');
const { createRequire } = require('node:module');
const { spawnSync } = require('node:child_process');
const ts = require('typescript');
const root = path.resolve(__dirname, '../..');
const executable = process.env.GLYPH_RUST_BINARY || path.join(root, 'target/debug/glyph-runtime.exe');
const { createRustRuntime } = require('../../electron/rust-runtime.cjs');
const { createRustWebMonitorService } = require('../../electron/rust-web-monitor.cjs');
const { createPrinterService: createLegacyPrinterService } = require('../../electron/printer.cjs');
const plain = value => JSON.parse(JSON.stringify(value));

// Original WebMonitor tests, with the service implementation replaced only.
const original = path.join(root, 'tests/printer-web-monitor.test.cjs');
const originalRequire = createRequire(original);
vm.compileFunction(fs.readFileSync(original, 'utf8'), ['require', '__dirname'], { filename: original })(
  name => name === '../electron/printer.cjs'
    ? { createPrinterService: options => createRustWebMonitorService({ ...options, executable }) }
    : originalRequire(name), path.dirname(original));

test('native WebMonitor matches literal-IP spelling, scoped IPv6 and legacy status/header policy', async () => {
  const runtime = createRustRuntime({ executable });
  try {
    for (const host of [
      '0.0.0.0', '255.255.255.255', '192.168.1.31', '192.168.01.1', '127.1', '0x7f000001',
      '::', '::1', '2001:0DB8:0000::0001', '::ffff:192.168.1.1', '::ffff:192.168.01.1',
      'fe80::1%eth0', 'fe80::1%1', '::1%a-b.c', '::1%', '::1%a_b', '::1%é', '::1%a/b',
      '[::1]', '\n::1', '::1\n', '::1%a b', 'localhost', '', undefined, null, 42,
    ]) {
      if (typeof host === 'string' && net.isIP(host)) {
        const plan = await runtime.call('printer.monitor.prepare', { host });
        assert.deepEqual(plan, { url: `http://${host.includes(':') ? '[' + host + ']' : host}/`, method: 'GET', redirect: 'error', cache: 'no-store', timeoutMs: 5000 });
      } else await assert.rejects(runtime.call('printer.monitor.prepare', { host }), /valid printer IP/);
    }
    for (const [ok, status, frameOptions] of [
      [true, 200, null], [true, 204, ''], [false, 301, 'DENY'], [false, 503, null],
      [true, 200, ' deny '], [true, 200, '\ufeffsAmEoRiGiN\ufeff'], [true, 200, '\u0085DENY\u0085'],
      [true, 200, 'DENY, SAMEORIGIN'], [true, 200, 'ALLOWALL'],
    ]) {
      let cancelled = 0;
      const webFetch = async () => ({ ok, status, headers: { get: () => frameOptions }, body: { cancel: async () => { cancelled++; } } });
      const legacy = createLegacyPrinterService({ webFetch });
      const native = createRustWebMonitorService({ executable, webFetch });
      const outcome = async service => { try { return await service.checkWebMonitor({ host: '127.0.0.1' }); } catch (error) { return { error: error.message }; } };
      try { assert.deepEqual(await outcome(native), await outcome(legacy)); assert.equal(cancelled, 2); }
      finally { legacy.dispose(); native.dispose(); }
    }
  } finally { runtime.dispose(); }
});

test('native WebMonitor lets already-started checks finish after disposal like the legacy service', async () => {
  for (const factory of [createLegacyPrinterService, options => createRustWebMonitorService({ ...options, executable })]) {
    let finish, entered;
    const started = new Promise(resolve => { entered = resolve; });
    const service = factory({ webFetch: () => { entered(); return new Promise(resolve => { finish = resolve; }); } });
    const pending = service.checkWebMonitor({ host: '127.0.0.1' });
    await started; service.dispose();
    await assert.rejects(service.checkWebMonitor({ host: '127.0.0.1' }), /closed/);
    finish(new Response('<html/>'));
    assert.deepEqual(await pending, { url: 'http://127.0.0.1/' });
  }
});

test('native WebMonitor keeps real localhost fetch cancellation and redirect rejection without retries', async () => {
  const requests = [];
  let status = 200;
  const server = http.createServer((request, response) => {
    requests.push(request.url);
    response.writeHead(status, status === 302 ? { location: '/redirected' } : {});
    response.end('<html>local mock</html>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const service = createRustWebMonitorService({ executable, webFetch: (url, options) => {
    assert.equal(url, 'http://127.0.0.1/');
    return fetch(`http://127.0.0.1:${port}/`, options);
  } });
  try {
    assert.deepEqual(await service.checkWebMonitor({ host: '127.0.0.1', port: 3001 }), { url: 'http://127.0.0.1/' });
    status = 503;
    await assert.rejects(service.checkWebMonitor({ host: '127.0.0.1' }), /HTTP 503/);
    status = 302;
    await assert.rejects(service.checkWebMonitor({ host: '127.0.0.1' }), /fetch failed/);
    assert.deepEqual(requests, ['/', '/', '/']);
  } finally { service.dispose(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('native configuration rows preserve locale search, draft semantics, collapse and source identities', () => {
  const source = ts.transpileModule(fs.readFileSync(path.join(root, 'src/utils/printerConfig.ts'), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const calls = [];
  const glyphRust = { call(method, args) {
    calls.push(method);
    const result = spawnSync(executable, [], { windowsHide: true, encoding: 'utf8', input: JSON.stringify({ id: 1, method, args }) + '\n' });
    assert.equal(result.status, 0, result.stderr);
    const response = JSON.parse(result.stdout);
    if (!response.ok) throw new Error(response.error);
    return response.result;
  } };
  function api(engine) {
    const context = vm.createContext({ exports: {}, glyphRust: engine });
    vm.runInContext(source, context);
    return context.exports;
  }
  const legacy = api(undefined), native = api(glyphRust);
  const param = (path, value, type = 'Str') => {
    const key = JSON.stringify(path), p = { key, path, type, value, attributes: { stateType: 'Mode' }, hasChildren: false };
    return { kind: 'parameter', key, path, param: p };
  };
  const group = (path, children) => ({ kind: 'group', key: JSON.stringify(path), path, children });
  const first = param(['A', 'Mode'], 'A', 'Sta');
  const nested = param(['A', 'Nested', 'Word'], 'ΟΣ İ КИРИЛЛИЦА');
  const empty = param(['B', 'Empty'], '');
  const tree = [param(['Before'], '001'), group(['A'], [first, group(['A', 'Nested'], [nested])]), group(['B'], [empty]), group(['Empty'], [])];
  const nodes = new Set();
  const visit = list => list.forEach(node => { nodes.add(node); if (node.kind === 'group') visit(node.children); }); visit(tree);
  const language = { labels: { Mode: 'РЕЖИМ', Word: 'ΛΈΞΗ' }, states: { Mode: [{ value: 'A', label: 'PHASE ΟΣ' }, { value: 'a', label: 'distinct' }, { value: 'B', label: '' }] } };
  const before = JSON.stringify(tree);
  for (const query of ['', 'mode', 'phase ος', 'режим', 'ος', 'İ', '001', 'missing', '\ufeffРЕЖИМ\ufeff', '\u0085РЕЖИМ']) {
    for (const onlyChanges of [false, true]) {
      const options = { query, onlyChanges, drafts: { [first.key]: 'a', [empty.key]: ' ' }, collapsed: new Set([JSON.stringify(['A'])]), filteredCollapsed: new Set([JSON.stringify(['A', 'Nested'])]), language };
      const actual = native.getPrinterConfigRows(tree, options);
      assert.deepEqual(plain(actual), plain(legacy.getPrinterConfigRows(tree, options)), JSON.stringify({ query, onlyChanges }));
      for (const row of actual) { assert.ok(nodes.has(row.node)); if (row.node.kind === 'parameter') assert.equal(row.node.param, [...nodes].find(node => node === row.node).param); }
      assert.equal(options.collapsed.size, 1);
    }
  }
  for (const value of ['A', 'a', 'B', '', 'unknown']) assert.equal(native.getPrinterParamDisplayValue(first.param, value, language), legacy.getPrinterParamDisplayValue(first.param, value, language));
  assert.equal(JSON.stringify(tree), before);
  assert.equal(calls.filter(method => method === 'printer.config.rows').length, 20);
  assert.equal(calls.filter(method => method === 'printer.config.displayValue').length, 5);
});
