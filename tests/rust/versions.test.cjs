const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createRustRuntime } = require('../../electron/rust-runtime.cjs');
const { createTemplateVersionStore } = require('../../electron/template-versions.cjs');
const root = path.resolve(__dirname, '../..');
const executable = path.join(root, 'target/release', process.platform === 'win32' ? 'glyph-runtime.exe' : 'glyph-runtime');
const input = { name: 'Старый шаблон.ciff', xml: '<?xml version="1.0"?><ImageDesign><!-- exact -->\r\n<Text>Тест &amp; 😀</Text></ImageDesign>', reason: 'manual' };

async function setup(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'glyph-rust-versions-'));
  const rust = createRustRuntime({ executable, versionsDirectory: directory });
  t.after(async () => { rust.dispose(); await fs.rm(directory, { recursive: true, force: true }); });
  return { directory, rust, legacy: createTemplateVersionStore(directory) };
}
test('Rust opens legacy versions and legacy opens Rust versions byte for byte', async t => {
  const { rust, legacy } = await setup(t);
  const old = await legacy.save({ ...input, label: 'До переноса', endpoint: { host: 'localhost', port: 3001 } });
  assert.deepEqual(await rust.call('versions.get', old.id), await legacy.get(old.id));
  const added = await rust.call('versions.save', { ...input, label: 'После переноса' });
  assert.equal((await legacy.get(added.id)).xml, input.xml);
  assert.match(added.id, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.match(added.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  await rust.call('versions.rename', { id: old.id, label: 'Новое имя' });
  assert.equal((await legacy.get(old.id)).label, 'Новое имя');
  await legacy.rename({ id: added.id, label: 'Обратно' });
  assert.equal((await rust.call('versions.get', added.id)).label, 'Обратно');
  await rust.call('versions.remove', old.id);
  assert.deepEqual(await rust.call('versions.list'), await legacy.list());
});
test('concurrent native requests deduplicate and preserve store ordering', async t => {
  const { rust, legacy } = await setup(t);
  const results = await Promise.all(Array.from({ length: 20 }, () => rust.call('versions.save', input)));
  assert.equal(new Set(results.map(row => row.id)).size, 1);
  assert.equal((await legacy.list()).length, 1);
  const unique = await Promise.all(Array.from({ length: 10 }, (_, i) => rust.call('versions.save', { ...input, label: String(i) })));
  assert.deepEqual((await legacy.list()).slice(0, 10).map(row => row.id), unique.map(row => row.id).reverse());
});
test('invalid metadata, traversal, oversize and corrupt index never destroy existing data', async t => {
  const { directory, rust } = await setup(t);
  const saved = await rust.call('versions.save', input);
  for (const id of ['', '../index.json', 'C:\\Windows\\file']) await assert.rejects(rust.call('versions.get', id));
  for (const request of [
    { ...input, xml: 'x'.repeat(8 * 1024 * 1024 + 1) },
    { ...input, reason: 'unknown' }, { ...input, label: '😀'.repeat(51) },
    { ...input, name: '\0bad' }, { ...input, endpoint: { host: 'localhost', port: -1 } },
  ]) await assert.rejects(rust.call('versions.save', request));
  assert.equal((await rust.call('versions.get', saved.id)).xml, input.xml);
  await fs.writeFile(path.join(directory, saved.id + '.xml'), 'changed');
  await assert.rejects(rust.call('versions.get', saved.id), /integrity/);
  await fs.writeFile(path.join(directory, 'index.json'), '{bad');
  await assert.rejects(rust.call('versions.save', input));
  assert.equal(await fs.readFile(path.join(directory, 'index.json'), 'utf8'), '{bad');
});
test('native errors do not corrupt following requests; dispose rejects further calls', async t => {
  const { rust } = await setup(t);
  await assert.rejects(rust.call('unknown.operation'), /Unknown/);
  assert.deepEqual(await rust.call('versions.list'), []);
  rust.dispose();
  await assert.rejects(rust.call('versions.list'), /closed/);
});
