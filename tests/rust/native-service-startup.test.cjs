const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createLazyRustRuntime, createRustTemplateLibrary } = require('../../electron/rust-runtime.cjs');
const { createRustWebMonitorService } = require('../../electron/rust-web-monitor.cjs');

test('opening and closing an unused native service does not access the executable', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'glyph-lazy-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const options = { executable: path.join(directory, 'missing'), expectedSha256: 'invalid' };
  const unused = createLazyRustRuntime(options);
  const monitor = createRustWebMonitorService(options);
  unused.dispose();
  monitor.dispose();
  await assert.rejects(unused.call('versions.list'), /closed/);
  await assert.rejects(monitor.checkWebMonitor({ host: '127.0.0.1' }), /closed/);

  const used = createLazyRustRuntime(options);
  t.after(() => used.dispose());
  await fs.writeFile(options.executable, 'changed before first use');
  await assert.rejects(used.call('versions.list'), /integrity/);
});

test('a destroyed library window cannot start a native session after its dialog returns', async () => {
  const calls = [];
  let finishDialog;
  const library = createRustTemplateLibrary(
    { call: async method => { calls.push(method); } },
    () => new Promise(resolve => { finishDialog = resolve; }),
  );
  const pending = library.choose();
  await library.dispose();
  finishDialog('example');
  await assert.rejects(pending, /closed/);
  assert.deepEqual(calls, []);
});

test('first native requests share their process and disposal rejects pending work', async t => {
  const runtime = createLazyRustRuntime();
  t.after(() => runtime.dispose());
  const directory = path.resolve(__dirname, '../fixtures/conservative');
  const library = createRustTemplateLibrary(runtime, async () => directory);
  const [folder, plan] = await Promise.all([
    library.choose(),
    runtime.call('printer.monitor.prepare', { host: '127.0.0.1' }),
  ]);
  assert.equal(plan.url, 'http://127.0.0.1/');
  assert.match(await library.read({ id: folder.id, name: 'constant-text.ciff' }), /ImageDesign/);
  await library.dispose();
  const pending = runtime.call('printer.monitor.prepare', { host: '127.0.0.1' });
  runtime.dispose();
  await assert.rejects(pending, /disposed/);
  await assert.rejects(runtime.call('versions.list'), /closed/);
});
