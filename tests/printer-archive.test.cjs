const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');
const compiled = ts.transpileModule(fs.readFileSync(path.join(__dirname, '../src/utils/printerArchive.ts'), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const context = vm.createContext({ exports: {}, TextEncoder, TextDecoder, Uint8Array, DataView, Blob, DecompressionStream, crypto: webcrypto });
vm.runInContext(compiled, context);
const api = context.exports;
const source = { endpoint: { host: '192.168.1.31', port: 3001 }, createdAt: '2026-11-03T12:00:00.000Z', configuration: '<Params><Col id=""><Num id="A">1</Num></Col></Params>', jobs: [{ name: 'Шаблон.ciff', data: new Uint8Array([255,254,60,0,65,0,62,0]) }, { name: 'B.ciff', data: new Uint8Array([65,66,67]) }] };

test('backup round trip retains XML, endpoint and exact CIFF bytes including BOM', async () => {
  const zip = await api.createPrinterArchive(source), parsed = await api.parsePrinterArchive(zip);
  assert.equal(parsed.configuration, source.configuration); assert.equal(parsed.endpoint.host, source.endpoint.host);
  assert.equal(parsed.createdAt, source.createdAt);
  assert.deepEqual(Array.from(parsed.jobs, file => file.name), source.jobs.map(file => file.name));
  for (let index = 0; index < parsed.jobs.length; index++) assert.deepEqual(Buffer.from(parsed.jobs[index].data), Buffer.from(source.jobs[index].data));
});
test('selected template archive does not invent a settings file', async () => {
  const parsed = await api.parsePrinterArchive(await api.createPrinterArchive({ ...source, configuration: undefined, jobs: [source.jobs[1]] }));
  assert.equal(parsed.configuration, undefined); assert.equal(parsed.jobs.length, 1);
});
test('empty printer can still produce a settings backup', async () => {
  const parsed = await api.parsePrinterArchive(await api.createPrinterArchive({ ...source, jobs: [] }));
  assert.equal(parsed.jobs.length, 0); assert.equal(parsed.configuration, source.configuration);
});
test('truncation and changed payload are rejected before restore', async () => {
  const zip = await api.createPrinterArchive(source);
  await assert.rejects(api.parsePrinterArchive(zip.slice(0, -1)));
  const damaged = zip.slice(); damaged[damaged.indexOf(65)] ^= 1;
  await assert.rejects(api.parsePrinterArchive(damaged));
});
test('manifest verification rejects rewritten data even with a valid ZIP CRC', async () => {
  const files = await api.readPrinterZip(await api.createPrinterArchive(source));
  const target = files.find(file => file.name === 'jobs/B.ciff'); target.data[0] = 42;
  await assert.rejects(api.parsePrinterArchive(api.createStoredZip(files)));
});
test('unsafe Windows names and path traversal are rejected', () => {
  for (const name of ['../A.ciff', 'C:\\A.ciff', 'a/b.ciff', 'a:b.ciff', ' a.ciff', 'a.ciff ', '.hidden.ciff', 'a\0.ciff']) {
    assert.equal(api.validArchiveJobName(name), false, name);
    assert.throws(() => api.createStoredZip([{ name: 'jobs/' + name, data: new Uint8Array([1]) }]));
  }
  assert.throws(() => api.createStoredZip([{ name: 'unknown.txt', data: new Uint8Array([1]) }]));
});
test('case-insensitive duplicate files and inconsistent local names are rejected', async () => {
  assert.throws(() => api.createStoredZip([{ name: 'jobs/A.ciff', data: new Uint8Array([1]) }, { name: 'jobs/a.ciff', data: new Uint8Array([2]) }]));
  const zip = api.createStoredZip([{ name: 'jobs/A.ciff', data: new Uint8Array([1]) }]);
  zip[35] = 'B'.charCodeAt(0); await assert.rejects(api.readPrinterZip(zip));
});
test('oversized advertised content, encrypted entries and unsupported versions are rejected', async () => {
  const zip = await api.createPrinterArchive(source), files = await api.readPrinterZip(zip);
  const manifest = files.find(file => file.name === 'manifest.json'), parsed = JSON.parse(new TextDecoder().decode(manifest.data));
  parsed.version = 2; manifest.data = new TextEncoder().encode(JSON.stringify(parsed));
  await assert.rejects(api.parsePrinterArchive(api.createStoredZip(files)));
  const bomb = zip.slice(), v = new DataView(bomb.buffer); let directory = 0;
  while (v.getUint32(directory, true) !== 0x02014b50) directory++;
  v.setUint32(directory + 24, 0x40000000, true); await assert.rejects(api.readPrinterZip(bomb));
  const encrypted = zip.slice(), ev = new DataView(encrypted.buffer); ev.setUint16(directory + 8, 1, true);
  await assert.rejects(api.readPrinterZip(encrypted));
});
test('deflated CIFF entries are decoded with a strict advertised-size bound', async () => {
  const payload = new TextEncoder().encode('<ImageDesign>' + 'abc'.repeat(500) + '</ImageDesign>');
  const plain = api.createStoredZip([{ name: 'jobs/A.ciff', data: payload }]), pv = new DataView(plain.buffer);
  const nameLength = pv.getUint16(26, true), start = 30 + nameLength, oldCentral = start + payload.length;
  const compressed = require('node:zlib').deflateRawSync(payload);
  const header = Buffer.from(plain.slice(0, start)), central = Buffer.from(plain.slice(oldCentral, -22)), end = Buffer.from(plain.slice(-22));
  header.writeUInt16LE(8, 8); header.writeUInt32LE(compressed.length, 18);
  central.writeUInt16LE(8, 10); central.writeUInt32LE(compressed.length, 20); end.writeUInt32LE(start + compressed.length, 16);
  const zip = new Uint8Array(Buffer.concat([header, compressed, central, end]));
  assert.deepEqual(Buffer.from((await api.readPrinterZip(zip))[0].data), Buffer.from(payload));
  const cv = new DataView(zip.buffer); cv.setUint32(start + compressed.length + 24, 1, true); cv.setUint32(22, 1, true);
  await assert.rejects(api.readPrinterZip(zip));
});
