const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { root, runRust } = require('./rust-toolchain.cjs');
try {
  runRust('cargo', ['test', '--workspace', '--locked']);
  const tests = fs.readdirSync(path.join(root, 'tests/rust')).filter(file => file.endsWith('.test.cjs')).map(file => 'tests/rust/' + file);
  tests.push('native/tests/printer-service.cjs', 'native/tests/template-library.cjs', 'native/tests/printer-config.cjs', 'native/tests/ciff-validation.cjs', 'native/tests/ciff-save-metadata.cjs');
  const result = spawnSync(process.execPath, ['--test', ...tests], { cwd: root, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, GLYPH_RUST_BINARY: path.join(root, 'target/release', process.platform === 'win32' ? 'glyph-runtime.exe' : 'glyph-runtime') },
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} catch (error) { console.error(error.message); process.exitCode = 1; }
