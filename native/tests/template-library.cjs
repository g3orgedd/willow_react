// Existing folder-library contract runs against the actual Rust transport.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../..');
const executable = process.env.GLYPH_RUST_BINARY || path.join(root, 'target/debug/glyph-runtime.exe');
const { createRustRuntime, createRustTemplateLibrary } = require(path.join(root, 'electron/rust-runtime.cjs'));
const { decodeText } = require(path.join(root, 'electron/printer-files.cjs'));
const originalLibrary = require(path.join(root, 'electron/template-library.cjs'));
const runtimes = [];
after(() => runtimes.forEach(runtime => runtime.dispose()));
function replaceFixedText(xml, find, replacement) {
  const child = spawnSync(executable, [], { windowsHide: true, encoding: 'utf8', input: JSON.stringify({ id: 1, method: 'library.replaceFixedText', args: { session: 'test', request: { xml, find, replacement } } }) + '\n' });
  assert.equal(child.status, 0, child.stderr);
  const result = JSON.parse(child.stdout.trim());
  if (!result.ok) throw new Error(result.error);
  return result.result;
}
function createTemplateLibrary(pickFolder) {
  const runtime = createRustRuntime({ executable }); runtimes.push(runtime);
  return createRustTemplateLibrary(runtime, pickFolder);
}
const filename = path.join(root, 'tests/template-library.test.cjs');
const requireOriginal = createRequire(filename);
const load = name => name === '../electron/template-library.cjs' ? { createTemplateLibrary, replaceFixedText } : requireOriginal(name);
vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', '__dirname', '__filename'], { filename })(load, path.dirname(filename), filename);

test('Rust library preserves literal replacement decisions across edge cases', async () => {
  const runtime = createRustRuntime({ executable }); runtimes.push(runtime);
  const plain = decodeText(fs.readFileSync(path.join(root, 'tests/fixtures/conservative/constant-text.ciff')));
  const variants = [plain,
    plain.replace('<CalcData><![CDATA[Use By]]></CalcData>', '<CalcData>different</CalcData>'),
    plain.replace('<MaxNoOfChars>6</MaxNoOfChars>', '<MaxNoOfChars>1</MaxNoOfChars>'),
    plain.replace('</Object>', '<FixedLen>6</FixedLen></Object>'),
    plain.replace('</Object>', '<Encryption/></Object>'),
    plain.replace('</Object>', '<SrcData/></Object>'),
    plain.replace('<DataType>0</DataType>', '<DataType>1</DataType>'),
    plain.replace('Static="1"', 'Static="0"'),
    plain.replace('<![CDATA[Use By]]>', 'Use By'),
    plain.replace('<![CDATA[Use By]]>', 'Use<!-- comment --> By'),
    plain.replace('</SubImage>', '<Vendor><SrcField SrcFieldName="Field00"/></Vendor></SubImage>'),
    plain.replace('<CalcData>', '<CalcData/><CalcData>'),
  ];
  let count = 0;
  for (const xml of variants) for (const [find, replacement] of [['Use By', 'А & Б'], ['Use', 'Put'], ['Use By', ']]>'], ['Use By', '😀'], ['Use By', 'Production date'], ['', 'Put'], ['Use', '\0'], ['none', 'x']]) {
    let expected, error;
    try { expected = originalLibrary.replaceFixedText(xml, find, replacement); } catch (e) { error = e; }
    const request = runtime.call('library.replaceFixedText', { session: 'oracle', request: { xml, find, replacement } });
    if (error) await assert.rejects(request, new RegExp(error.message)); else assert.deepEqual(await request, expected);
    count++;
  }
  assert.equal(count, 96);
});

test('native library sessions reject folder and plan identifiers from another sender', async () => {
  const runtime = createRustRuntime({ executable }); runtimes.push(runtime);
  const directory = path.join(root, 'tests/fixtures/conservative');
  const folder = await runtime.call('library.choose', { session: 'sender-a', request: { path: directory } });
  await assert.rejects(runtime.call('library.read', { session: 'sender-b', request: { id: folder.id, name: 'constant-text.ciff' } }), /LIBRARY_FOLDER/);
  const plan = await runtime.call('library.preview', { session: 'sender-a', request: { id: folder.id, names: ['constant-text.ciff'], find: 'Use', replacement: 'Put' } });
  await assert.rejects(runtime.call('library.finalize', { session: 'sender-b', request: { id: plan.id, versions: [] } }), /LIBRARY_PREVIEW/);
  await runtime.call('library.release', { session: 'sender-a' });
  await assert.rejects(runtime.call('library.read', { session: 'sender-a', request: { id: folder.id, name: 'constant-text.ciff' } }), /LIBRARY_FOLDER/);
});
