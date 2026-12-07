const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
function setup() {
  const values = new Map(), events = []; let blocked = false;
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => { if (blocked) throw new Error('QuotaExceededError'); values.set(key, value); } };
  const context = vm.createContext({ exports: {}, localStorage: storage, URL, crypto: require('node:crypto').webcrypto, Event, CustomEvent, window: { dispatchEvent: event => events.push(event) } });
  const compiled = ts.transpileModule(fs.readFileSync(require('node:path').join(__dirname, '../src/utils/printerWorkspace.ts'), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInContext(compiled, context);
  return { api: context.exports, values, events, block: () => { blocked = true; } };
}
const endpoint = { host: '192.168.1.31', port: 3001 };
test('profiles reject malformed endpoints, corrupt entries and duplicate IDs; derive the web URL from the saved IP', () => {
  const { api, values } = setup();
  values.set('glyphXml.printerProfiles.v1', JSON.stringify([
    null, 3, false,
    { ...endpoint, id: 'one', name: 'Линия 1', webUrl: 'javascript:bad()' },
    { ...endpoint, id: 'one', name: 'Duplicate' },
    { ...endpoint, id: 'bad', name: '' }, { host: 'host/../../', port: 3001, id: 'url', name: 'Bad' },
    { host: '192.168.1.256', port: 3001, id: 'badip', name: 'Bad IP' },
  ]));
  assert.equal(api.listPrinterProfiles().length, 1);
  assert.equal(api.listPrinterProfiles()[0].webUrl, 'http://192.168.1.31/');
  assert.equal(api.validPrinterEndpoint({ host: '::1', port: 65535 }), true);
  assert.equal(api.validPrinterEndpoint({ ...endpoint, port: 0 }), false);
  assert.equal(api.validPrinterEndpoint({ ...endpoint, port: 1.5 }), false);
  assert.equal(api.validPrinterEndpoint({ ...endpoint, host: '01.2.3.4' }), false);
});
test('profiles survive a successful write and report quota failures without replacing the previous list', () => {
  const { api, block } = setup(), profile = { ...endpoint, id: 'one', name: 'Line 1', webUrl: 'http://192.168.1.31/' };
  assert.equal(api.savePrinterProfiles([profile]), true); block(); assert.equal(api.savePrinterProfiles([]), false);
  assert.equal(api.listPrinterProfiles()[0].name, 'Line 1');
});
test('printer catalogs are independent per IP and port, and invalid names never become cached jobs', () => {
  const { api, values } = setup(), other = { ...endpoint, port: 3002 };
  api.savePrinterCatalog(endpoint, [{ name: 'One.ciff', size: 20 }]); api.savePrinterCatalog(other, [{ name: 'Two.ciff', size: null }]);
  assert.equal(api.loadPrinterCatalog(endpoint)[0].name, 'One.ciff'); assert.equal(api.loadPrinterCatalog(other)[0].name, 'Two.ciff');
  values.set('glyphXml.printerCatalogs.v1', JSON.stringify({ [api.printerEndpointKey(endpoint)]: [{ name: '../Other.ciff', size: 20 }] }));
  assert.equal(api.loadPrinterCatalog(endpoint), undefined);
});
test('catalog storage retains at most twenty recent endpoints', () => {
  const { api, values } = setup();
  for (let i = 1; i <= 25; i++) api.savePrinterCatalog({ ...endpoint, port: i }, []);
  assert.equal(Object.keys(JSON.parse(values.get('glyphXml.printerCatalogs.v1'))).length, 20);
  assert.equal(api.loadPrinterCatalog({ ...endpoint, port: 1 }), undefined);
});
test('operations keep bounded results and reject unrecognized events without throwing', () => {
  const { api, events } = setup();
  for (let i = 0; i < 170; i++) api.acceptPrinterOperation({ action: 'upload', status: 'success', endpoint, name: `${i}.ciff`, detail: 'x'.repeat(4100) });
  assert.equal(api.listPrinterOperations().length, 150); assert.equal(api.listPrinterOperations()[0].name, '20.ciff');
  assert.equal(api.listPrinterOperations()[0].detail.length, 4000);
  assert.doesNotThrow(() => api.acceptPrinterOperation({ action: 'upload', status: 'error', endpoint, name: 123 }));
  api.acceptPrinterOperation({ action: 'unknown', status: 'success', endpoint }); assert.equal(api.listPrinterOperations().length, 150);
  assert.equal(events[0].type, 'glyph:printer-activity-changed'); api.clearPrinterOperations(); assert.equal(api.listPrinterOperations().length, 0);
});
test('corrupt preferences do not prevent the editor from starting', () => {
  const { api, values } = setup();
  for (const key of ['glyphXml.printerProfiles.v1', 'glyphXml.printerActivity.v1', 'glyphXml.printerCatalogs.v1']) values.set(key, '{');
  assert.equal(api.listPrinterProfiles().length, 0); assert.equal(api.listPrinterOperations().length, 0); assert.equal(api.loadPrinterCatalog(endpoint), undefined);
});
test('transport failures produce short localized messages and retain the full detail separately', () => {
  const { api } = setup(), detail = "Error invoking remote method 'glyph:printer-upload-job': Error: response timed out";
  assert.equal(api.formatPrinterError(detail, true), 'Принтер не ответил. Проверьте адрес и подключение.');
  assert.match(api.formatPrinterError('ECONNRESET', false), /connect/);
  assert.match(api.formatPrinterError('The file readback differs', true), /Проверка файла/);
  assert.match(api.formatPrinterError('Permission denied', true), /отклонил/);
});
