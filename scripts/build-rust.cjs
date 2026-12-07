const fs = require('node:fs');
const path = require('node:path');
const { root, runRust } = require('./rust-toolchain.cjs');

try {
  const integrity = require('./rust-build-integrity.cjs');
  const startingInputs = JSON.stringify(integrity.inputs());
  const wasmOnly = process.argv.includes('--wasm-only');
  const nativeOnly = process.argv.includes('--native-only');
  if (!wasmOnly) runRust('cargo', ['build', '--locked', '--release', '-p', 'glyph-runtime']);
  if (!nativeOnly) {
    runRust('rustup', ['target', 'add', 'wasm32-unknown-unknown']);
    runRust('cargo', ['build', '--locked', '--release', '-p', 'glyph-core', '--target', 'wasm32-unknown-unknown']);
    fs.mkdirSync(path.join(root, 'public', 'native'), { recursive: true });
    fs.copyFileSync(path.join(root, 'target', 'wasm32-unknown-unknown', 'release', 'glyph_core.wasm'), path.join(root, 'public', 'native', 'glyph_core.wasm'));
  }
  if (startingInputs !== JSON.stringify(integrity.inputs())) throw new Error('Rust sources changed during compilation. Rebuild after edits are complete.');
  if (!wasmOnly && !nativeOnly) integrity.record();
} catch (error) { console.error(error.message); process.exitCode = 1; }
