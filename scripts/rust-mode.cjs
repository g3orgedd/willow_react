// Start existing npm commands with the Rust engine explicitly enabled.
const { spawnSync } = require('node:child_process');
const { root } = require('./rust-toolchain.cjs');
if (!process.env.npm_execpath || !process.argv[2]) throw new Error('Run this command through npm.');
const result = spawnSync(process.execPath, [process.env.npm_execpath, 'run', process.argv[2]], {
  cwd: root, stdio: 'inherit', windowsHide: true, shell: false,
  env: { ...process.env, GLYPH_RUST_CORE: '1', VITE_GLYPH_RUST: '1' },
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
