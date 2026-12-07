'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { createTemplateLibrary, replaceFixedText } = require('../electron/template-library.cjs');
const { decodeText, validateCiff } = require('../electron/printer-files.cjs');

const fixture = name => fs.readFile(path.join(__dirname, 'fixtures/conservative', name));

async function clStRuntime() {
  const context = vm.createContext({});
  for (const module of ['encryption', 'tag-data', 'version-info']) vm.runInContext(await fs.readFile(path.join(__dirname, '../public/modules/clst', module + '.js'), 'utf8'), context);
  return context;
}

test('batch text replacement patches only the two literal text values in a real CIFF', async () => {
  const before = decodeText(await fixture('constant-text.ciff'));
  const result = replaceFixedText(before, 'Use By', 'А & Б');
  assert.deepEqual(result.changes, [{ field: 'Field00', image: 1, before: 'Use By', after: 'А & Б' }]);
  assert.equal(result.xml, before.replaceAll('<![CDATA[Use By]]>', '<![CDATA[А & Б]]>'));
  assert.throws(() => replaceFixedText(before, 'Use By', 'Production date'), /LIBRARY_LENGTH/);
  assert.equal(replaceFixedText(before, 'Use By', 'Use By').xml, before);
  assert.equal(replaceFixedText(before, 'Use By', ']]>').xml.includes('<![CDATA[]]]]><![CDATA[>]]>'), true);
});

test('batch replacement skips referenced, external and variable fields', async () => {
  const external = decodeText(await fixture('external-text.ciff'));
  assert.equal(replaceFixedText(external, 'Description', 'Batch').xml, external);
  const plain = decodeText(await fixture('constant-text.ciff'));
  const referenced = plain.replace('</SubImage>', '<Vendor><SrcField SrcFieldName="Field00"/></Vendor></SubImage>');
  assert.equal(replaceFixedText(referenced, 'Use', 'Put').xml, referenced);
  const variable = plain.replace('</Object>', '<VarText><UserEnterData>Use By</UserEnterData></VarText></Object>');
  assert.equal(replaceFixedText(variable, 'Use', 'Put').xml, variable);
});

test('library isolates selected folders and saves reviewed copies without touching originals', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'glyph-template-library-')));
  const source = path.join(root, 'source');
  await fs.mkdir(source);
  const original = await fixture('constant-text.ciff');
  const first = 'Шаблон 1.ciff', second = 'Второй.ciff', broken = 'сломанный.ciff';
  const created = [path.join(source, first), path.join(source, second), path.join(source, broken), path.join(source, 'ignored.xml')];
  const directories = [source, root];
  t.after(async () => {
    await Promise.allSettled(created.map(file => fs.unlink(file)));
    for (const directory of directories) await fs.rmdir(directory);
  });
  await fs.writeFile(created[0], original);
  await fs.writeFile(created[1], original);
  await fs.writeFile(created[2], 'not a template');
  await fs.writeFile(created[3], original);
  const picks = [source, null, source, source];
  const library = createTemplateLibrary(async () => picks.shift());
  const folder = await library.choose();
  assert.deepEqual(folder.files.map(file => file.name).sort(), [first, second, broken].sort());
  assert.ok(folder.files.find(file => file.name === first).model);
  assert.ok(folder.files.find(file => file.name === broken).unreadable);
  assert.equal(await library.read({ id: folder.id, name: first }), decodeText(original));
  await assert.rejects(library.read({ id: 'other', name: first }), /LIBRARY_FOLDER/);
  await assert.rejects(library.read({ id: folder.id, name: '..\\outside.ciff' }), /LIBRARY_READ/);
  const result = await library.preview({ id: folder.id, names: [first, broken], find: 'Use', replacement: 'Put' });
  assert.equal(result.changes[0].fields[0].after, 'Put By');
  assert.deepEqual(result.skipped, [{ name: broken, reason: 'invalid' }]);
  await assert.rejects(library.save(result.id), /LIBRARY_PREVIEW/);
  assert.match(await library.read({ id: folder.id, name: first, previewId: result.id }), /Put By/);
  const clSt = await clStRuntime();
  const token = clSt.generateClStVersionInfo({ subImages: [{ fields: [{ calculatedData: 'Put By' }] }] }, new Date(), { mask: 1 });
  assert.deepEqual(await library.finalize({ id: result.id, versions: [{ name: first, token }] }), []);
  assert.equal(await library.save(result.id), null);
  for (let i = 0; i < 2; i++) {
    const saved = await library.save(result.id);
    assert.equal(saved.count, 1);
    assert.equal(path.dirname(saved.path), source);
    assert.ok(!directories.includes(saved.path));
    directories.unshift(saved.path);
    const output = path.join(saved.path, first);
    created.push(output);
    const data = await fs.readFile(output);
    assert.deepEqual([...data.subarray(0, 2)], [0xff, 0xfe]);
    const xml = validateCiff(data);
    assert.match(xml, /Put By/);
    const version = /<ClStVersionInfo>([^<]+)<\/ClStVersionInfo>/.exec(xml)[1];
    assert.equal(clSt.decodeClStVersionInfo(version, { dateOffsetCount: 0, subImageCount: 1, fieldCount: 1 }).tagData, 'Put By');
    assert.deepEqual(await fs.readFile(created[0]), original);
    assert.deepEqual(await fs.readFile(created[1]), original);
  }
});
