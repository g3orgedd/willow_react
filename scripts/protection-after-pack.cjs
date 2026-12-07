const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const asar = require('@electron/asar');
const { verifyRenderer, outputHashes } = require('./source-protection.cjs');

module.exports = async function afterPack(context) {
  const workspace = context.packager.projectDir;
  const manifest = verifyRenderer(workspace);
  const archive = path.join(context.appOutDir, 'resources', 'app.asar');
  const expected = {
    ...Object.fromEntries(Object.entries(manifest.outputs).map(([name, digest]) => [`dist/${name}`, digest])),
    ...Object.fromEntries(Object.entries(outputHashes(path.join(workspace, '.release-protected/electron'))).map(([name, digest]) => [`electron/${name}`, digest])),
  };
  const actual = asar.listPackage(archive).map((file) => file.replaceAll('\\', '/').replace(/^\//, ''))
    .filter((file) => !asar.statFile(archive, file.split('/').join(path.sep)).files);
  for (const file of actual) {
    if (file === 'package.json') continue;
    if (!Object.hasOwn(expected, file)) throw new Error(`Unexpected file in release archive: ${file}`);
    const digest = crypto.createHash('sha256').update(asar.extractFile(archive, file.split('/').join(path.sep))).digest('hex');
    if (digest !== expected[file]) throw new Error(`Unprotected or stale file in release archive: ${file}`);
    delete expected[file];
  }
  if (Object.keys(expected).length) throw new Error(`Missing release files: ${Object.keys(expected).join(', ')}`);
  if (fs.existsSync(path.join(context.appOutDir, 'resources/app'))) throw new Error('Unpacked application source found beside ASAR.');
  if (fs.existsSync(path.join(workspace, 'dist/native/rust-mode.json'))) {
    const engine = require('./rust-build-integrity.cjs').verifyRenderer(workspace);
    const binary = path.join(context.appOutDir, 'resources/native/glyph-runtime.exe');
    if (crypto.createHash('sha256').update(fs.readFileSync(binary)).digest('hex') !== engine.binarySha256) throw new Error('Packaged Rust runtime is missing or stale.');
  }
  console.log(`[source-protection] Verified ${actual.length} packaged files; no development sources or source maps.`);
};
