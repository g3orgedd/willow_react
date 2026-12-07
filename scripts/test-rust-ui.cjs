const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
require('./rust-build-integrity.cjs').verifyRenderer();
for (const args of [
  ['tests/rust/main-smoke.cjs'],
  ...['template-library', 'template-wizard', 'printer-jobs', 'template-versions', 'template-test-data', 'printer-hierarchy', 'printer-web-monitor', 'placement-pointer-preview']
    .map(suite => ['tests/rust/desktop-smoke.cjs', '--suite=' + suite, '--protected']),
]) {
  const result = spawnSync(process.execPath, args, { cwd: root, env: process.env, windowsHide: true, stdio: 'inherit', timeout: 300000 });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
