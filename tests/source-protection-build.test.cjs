const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { protectRenderer, verifyRenderer } = require('../scripts/source-protection.cjs');

function fixture(t, html = '<!doctype html><html><body></body></html>') {
  const temporaryRoot = fs.realpathSync(os.tmpdir());
  const workspace = fs.mkdtempSync(path.join(temporaryRoot, 'glyph-protection-test-'));
  const write = (name, contents) => {
    const target = path.join(workspace, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, contents);
  };
  t.after(() => {
    const relative = path.relative(temporaryRoot, path.resolve(workspace));
    assert.ok(relative.startsWith('glyph-protection-test-') && !relative.includes(path.sep));
    fs.rmSync(workspace, { recursive: true, force: true });
  });
  write('src/main.ts', 'export const releaseValue = 1;');
  write('public/modules/00-core.js', 'var CIFF_EDITOR_CORE_READY = true;');
  write('scripts/build.cjs', 'module.exports = {};');
  write('vite.config.ts', 'export default {};');
  write('package.json', '{}');
  write('package-lock.json', '{}');
  write('index.html', html);
  write('dist/index.html', html);
  write('dist/modules/00-core.js', 'var CIFF_EDITOR_CORE_READY = true;');
  write('dist/assets/main.js', 'function getReleaseValue(value) { return value + 1; } globalThis.releaseValue = getReleaseValue(1);');
  write('dist/styles.css', 'body { color: #ffffff; margin: 0px; }');
  return { workspace, output: path.join(workspace, 'dist'), write };
}

test('protected build verification rejects changed source, modified output, and extra packaged files', async (t) => {
  const { workspace, output, write } = fixture(t);
  await protectRenderer(workspace, output);
  const manifest = verifyRenderer(workspace);
  assert.ok(manifest.outputs['modules/00-core.js']);
  assert.ok(manifest.outputs['assets/main.js']);

  const scenarios = [
    ['source change', 'src/main.ts', 'export const releaseValue = 2;'],
    ['modified output', 'dist/modules/00-core.js', 'var CIFF_EDITOR_CORE_READY = false;'],
    ['extra output', 'dist/unexpected.js', 'var unprotected = true;'],
  ];
  for (const [name, filename, contents] of scenarios) {
    await t.test(name, () => {
      const absolute = path.join(workspace, filename);
      const previous = fs.existsSync(absolute) ? fs.readFileSync(absolute) : null;
      write(filename, contents);
      try {
        assert.throws(() => verifyRenderer(workspace), /stale or modified/);
      } finally {
        if (previous === null) fs.unlinkSync(absolute);
        else fs.writeFileSync(absolute, previous);
      }
      assert.deepEqual(verifyRenderer(workspace), manifest);
    });
  }
});

test('release processing rejects source maps and unhandled source or script extensions', async (t) => {
  for (const extension of ['map', 'ts', 'tsx', 'mjs', 'cjs', 'jsx']) {
    await t.test(`.${extension}`, async (subtest) => {
      const { workspace, output, write } = fixture(subtest);
      write(`dist/unprotected.${extension}`, extension === 'map' ? '{"sourcesContent":["original source"]}' : 'const source = true;');
      await assert.rejects(protectRenderer(workspace, output), /Source material found|Unsupported release script type/);
      assert.equal(fs.existsSync(path.join(workspace, '.release-protected/renderer-manifest.json')), false);
    });
  }
});

test('additional library scripts are protected while the established third-party file is preserved', async (t) => {
  const { workspace, output, write } = fixture(t);
  const custom = 'function readInternalValue(input) { const intermediate = input + "private"; return intermediate; } globalThis.libraryResult = readInternalValue("value:");';
  const thirdParty = '/*! Copyright third-party fixture */ globalThis.vendorLoaded = true;';
  write('dist/libs/custom-library.js', custom);
  write('dist/libs/konva.min.js', thirdParty);
  await protectRenderer(workspace, output);
  const processed = fs.readFileSync(path.join(output, 'libs/custom-library.js'), 'utf8');
  assert.notEqual(processed, custom);
  const context = vm.createContext({});
  vm.runInContext(processed, context);
  assert.equal(context.libraryResult, 'value:private');
  assert.equal(fs.readFileSync(path.join(output, 'libs/konva.min.js'), 'utf8'), thirdParty);
  assert.ok(verifyRenderer(workspace));
});

test('independently protected inline scripts preserve earlier function results after later scripts execute', async (t) => {
  const firstValues = Array.from({ length: 40 }, (_, index) => `first-${index}`);
  const laterValues = Array.from({ length: 40 }, (_, index) => `later-${index}`);
  const first = `function readFirst(index) { const values = ${JSON.stringify(firstValues)}; return values[index].toUpperCase(); } globalThis.firstBefore = readFirst(10);`;
  const later = `function readLater(index) { const values = ${JSON.stringify(laterValues)}; return values[index].toUpperCase(); } globalThis.laterBefore = readLater(10);`;
  const html = `<!doctype html><html><head><script>${first}</script><script src="/assets/main.js"></script><script>${later}</script></head><body></body></html>`;
  const { workspace, output } = fixture(t, html);
  await protectRenderer(workspace, output);
  const processed = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  const context = vm.createContext({});
  const scripts = [...processed.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  for (const [, attributes, code] of scripts) {
    if (!/\bsrc\s*=/.test(attributes)) vm.runInContext(code, context);
  }
  assert.equal(context.firstBefore, 'FIRST-10');
  assert.equal(context.laterBefore, 'LATER-10');
  assert.equal(vm.runInContext('readFirst(10)', context), context.firstBefore);
  assert.equal(vm.runInContext('readLater(10)', context), context.laterBefore);
  assert.match(processed, /<script src="\/assets\/main\.js"><\/script>/);
  assert.ok(verifyRenderer(workspace));
});
