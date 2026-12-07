const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const binary = process.env.GLYPH_RUST_BINARY || path.join(root, 'target/debug/glyph-runtime.exe');
let calls = 0;
const glyphRust = { call(method, args) {
  calls++;
  const process = spawnSync(binary, [], { windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, input: JSON.stringify({ id: 1, method, args }) + '\n' });
  assert.equal(process.status, 0, process.stderr);
  const response = JSON.parse(process.stdout.trim());
  if (!response.ok) throw new Error(response.error);
  return response.result;
} };
const plain = value => JSON.parse(JSON.stringify(value));
function moduleApi(file, native = true) {
  const values = new Map(), events = []; let uuid = 0;
  class FixedDate extends Date { constructor(...args) { super(...(args.length ? args : ['2026-11-08T12:00:00.000Z'])); } static now() { return 1794139200000; } }
  const context = vm.createContext({ exports: {}, glyphRust: native ? glyphRust : undefined, URL, Blob, Event, CustomEvent, Error, Date: FixedDate,
    crypto: { randomUUID: () => 'uuid-' + ++uuid }, window: { dispatchEvent: event => events.push(event.type) },
    localStorage: { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) },
  });
  const compiled = ts.transpileModule(fs.readFileSync(path.join(root, 'src/utils', file), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInContext(compiled, context); return { api: context.exports, values, events };
}
test('the existing printer workspace contracts execute through Rust', async t => {
  const filename = path.join(root, 'tests/printer-workspace.test.cjs'), original = require('node:module').createRequire(filename);
  const nativeVm = { ...vm, createContext: globals => vm.createContext({ ...globals, glyphRust }) };
  const pending = [];
  vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', '__dirname', '__filename'], { filename })(name => name === 'node:vm' ? nativeVm : name === 'node:test' ? (title, action) => pending.push([title, action]) : original(name), path.dirname(filename), filename);
  for (const [title, action] of pending) await t.test(title, action);
});
test('endpoint and localized-error decisions match existing IPv4/IPv6 and Unicode contracts', () => {
  const old = moduleApi('printerWorkspace.ts', false).api, current = moduleApi('printerWorkspace.ts').api;
  for (const host of ['127.0.0.1', '0.0.0.0', '255.255.255.255', '256.0.0.1', '01.2.3.4', '1.2.3', '127.1', '0x7f.0.0.1', '::1', '::', '2001:db8::1', '::ffff:192.168.1.1', '::ffff:192.168.01.1', '[::1]', 'fe80::1%eth0', ' 1.2.3.4', 'localhost', '', '1:2:3:4:5:6:7:8', '1:2:3:4:5:6:7:8:9']) {
    for (const port of [0, 1, 3001, 65535, 65536, 1.5, '3001', null]) assert.equal(current.validPrinterEndpoint({ host, port }), old.validPrinterEndpoint({ host, port }), `${host}:${port}`);
  }
  for (const detail of ['ETIMEDOUT', 'response timed out', 'TIME OUT', 'ECONNRESET', 'unreachable', 'readback differs', 'content is DIFFERENT', 'Permission denied', 'read-only', 'Error invoking remote method xyz', 'Error:   Тест', 'Текст'.repeat(150)]) {
    for (const russian of [false, true]) assert.equal(current.formatPrinterError(detail, russian), old.formatPrinterError(detail, russian));
  }
});
test('browser version storage preserves old records, deduplication, exact XML, labels and event behavior', async () => {
  const left = moduleApi('templateVersions.ts', false), right = moduleApi('templateVersions.ts');
  const request = { name: 'Шаблон.ciff', xml: '<?xml version="1.0"?><ImageDesign>Тест😀</ImageDesign>', reason: 'manual', endpoint: { host: '::1', port: 3001 } };
  for (const target of [left, right]) {
    const saved = await target.api.recordTemplateVersion(request);
    assert.equal(saved.bytes, Buffer.byteLength(request.xml));
    assert.equal((await target.api.recordTemplateVersion(request)).id, saved.id);
    assert.equal(target.events.length, 1);
    await target.api.renameTemplateVersion(saved.id, 'До замены');
    assert.equal((await target.api.getTemplateVersion(saved.id)).xml, request.xml);
    assert.equal((await target.api.listTemplateVersions())[0].label, 'До замены');
    assert.equal('xml' in (await target.api.listTemplateVersions())[0], false);
    // Existing browser storage accepts extra metadata and keeps it across edits.
    const raw = JSON.parse(target.values.get('glyphXml.templateVersions.v1')); raw[0].legacy = { flag: true };
    target.values.set('glyphXml.templateVersions.v1', JSON.stringify(raw));
    await target.api.renameTemplateVersion('missing', 'unchanged');
    assert.deepEqual(plain((await target.api.getTemplateVersion(saved.id)).legacy), { flag: true });
    await target.api.removeTemplateVersion(saved.id);
    await assert.rejects(target.api.getTemplateVersion(saved.id), /Version not found/);
    assert.deepEqual(plain(await target.api.listTemplateVersions()), []);
  }
  assert.deepEqual(left.events, right.events);
});
test('browser version capacity, corrupt storage and localized failures preserve previous storage', async () => {
  const { api, values } = moduleApi('templateVersions.ts');
  const key = 'glyphXml.templateVersions.v1';
  const records = Array.from({ length: 100 }, (_, i) => ({ id: 'id-' + i, name: 'n', xml: '<x/>', reason: 'send' }));
  values.set(key, JSON.stringify(records));
  const before = values.get(key);
  await assert.rejects(api.recordTemplateVersion({ name: 'new', xml: '<x/>', reason: 'manual' }), /full/);
  assert.equal(values.get(key), before);
  assert.equal((await api.recordTemplateVersion({ name: 'n', xml: '<x/>', reason: 'send' })).id, 'id-0');
  for (const raw of ['{}', '[null]', '[{"id":"x","xml":8,"name":"n"}]']) {
    values.set(key, raw); await assert.rejects(api.listTemplateVersions(), /Invalid version storage/); assert.equal(values.get(key), raw);
  }
  const legacy = moduleApi('templateVersions.ts', false).api;
  for (const message of ['quota exceeded', 'integrity', 'Invalid version storage.', 'invalid version index', 'unknown']) for (const ru of [true, false]) assert.equal(api.versionError(new Error(message), ru), legacy.versionError(new Error(message), ru));
});
after(() => assert.ok(calls > 500, `Expected real Rust preference calls, got ${calls}.`));
