const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createTemplateVersionStore } = require('../electron/template-versions.cjs');
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'glyph-versions-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return { dir, store: createTemplateVersionStore(dir) };
}
const request = { name: 'Тест.ciff', xml: '<?xml version="1.0"?><ImageDesign><Text>Тест</Text></ImageDesign>', reason: 'manual' };
test('versions persist exact Unicode XML and metadata across restart', async t => {
  const { dir, store } = await fixture(t);
  const saved = await store.save({ ...request, label: 'Проверено', endpoint: { host: '127.0.0.1', port: 3001 } });
  const restarted = createTemplateVersionStore(dir);
  assert.equal((await restarted.get(saved.id)).xml, request.xml);
  assert.equal((await restarted.list())[0].label, 'Проверено');
  await restarted.rename({ id: saved.id, label: 'До изменения' });
  assert.equal((await store.list())[0].label, 'До изменения');
});
test('concurrent snapshots are serialized and identical snapshots deduplicate', async t => {
  const { store } = await fixture(t);
  const [a, b] = await Promise.all([store.save(request), store.save(request)]);
  assert.equal(a.id, b.id);
  await Promise.all(Array.from({ length: 12 }, (_, i) => store.save({ ...request, xml: request.xml + i })));
  assert.equal((await store.list()).length, 13);
});
test('rejects traversal, invalid metadata and oversize XML without corrupting existing versions', async t => {
  const { store } = await fixture(t);
  await store.save(request);
  for (const id of ['../main.cjs', 'C:\\Windows\\file', '']) await assert.rejects(store.get(id));
  await assert.rejects(store.save({ ...request, xml: 'a'.repeat(8 * 1024 * 1024 + 1) }));
  await assert.rejects(store.save({ ...request, reason: 'unknown' }));
  await assert.rejects(store.save({ ...request, endpoint: { host: '127.0.0.1', port: -1 } }));
  assert.equal((await store.list()).length, 1);
});
test('detects corrupt XML and preserves corrupt index rather than resetting history', async t => {
  const { dir, store } = await fixture(t);
  const saved = await store.save(request);
  await fs.writeFile(path.join(dir, saved.id + '.xml'), 'changed');
  await assert.rejects(store.get(saved.id), /integrity/);
  await fs.writeFile(path.join(dir, 'index.json'), '{bad');
  await assert.rejects(store.save(request));
  assert.equal(await fs.readFile(path.join(dir, 'index.json'), 'utf8'), '{bad');
});
test('delete only removes requested version, exact XML remains available for other snapshots', async t => {
  const { store } = await fixture(t);
  const a = await store.save(request), b = await store.save({ ...request, label: 'Keep' });
  await store.remove(a.id);
  assert.equal((await store.list()).length, 1);
  assert.equal((await store.get(b.id)).xml, request.xml);
  await assert.rejects(store.get(a.id));
});
