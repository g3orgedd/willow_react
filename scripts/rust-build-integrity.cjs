const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { root } = require('./rust-toolchain.cjs');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function files(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Rust build inputs must not be symlinks.');
    return entry.isDirectory() ? files(file) : [file];
  }).sort();
}
function inputs(workspace = root) {
  return Object.fromEntries([
    'Cargo.toml', 'Cargo.lock', '.cargo/config.toml',
    ...files(path.join(workspace, 'native')).map(file => path.relative(workspace, file)),
  ].filter(file => /\.(rs|toml|lock)$/.test(file)).map(file => [file.replaceAll('\\', '/'), hash(path.join(workspace, file))]));
}
function record() {
  const binary = path.join(root, 'target/release', process.platform === 'win32' ? 'glyph-runtime.exe' : 'glyph-runtime');
  const manifest = { protocol: 1, inputs: inputs(), binarySha256: hash(binary), wasmSha256: hash(path.join(root, 'public/native/glyph_core.wasm')) };
  fs.writeFileSync(path.join(root, 'public/native/build-info.json'), JSON.stringify(manifest, null, 2) + '\n');
}
function verify(workspace = root) {
  const manifest = JSON.parse(fs.readFileSync(path.join(workspace, 'public/native/build-info.json')));
  const binary = path.join(workspace, 'target/release', process.platform === 'win32' ? 'glyph-runtime.exe' : 'glyph-runtime');
  if (JSON.stringify(manifest.inputs) !== JSON.stringify(inputs(workspace)) || manifest.binarySha256 !== hash(binary) || manifest.wasmSha256 !== hash(path.join(workspace, 'public/native/glyph_core.wasm'))) {
    throw new Error('Rust engine is stale or modified. Run npm run rust:build.');
  }
  return manifest;
}
function verifyRenderer(workspace = root) {
  const manifest = verify(workspace);
  const directory = path.join(workspace, 'dist/native');
  const marker = JSON.parse(fs.readFileSync(path.join(directory, 'rust-mode.json')));
  const bundled = JSON.parse(fs.readFileSync(path.join(directory, 'build-info.json')));
  if (!marker || JSON.stringify(bundled) !== JSON.stringify(manifest) || hash(path.join(directory, 'glyph_core.wasm')) !== manifest.wasmSha256) {
    throw new Error('Rust renderer is stale or modified. Run npm run build:rust.');
  }
  return manifest;
}
module.exports = { record, verify, verifyRenderer, inputs };
