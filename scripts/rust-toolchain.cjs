const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');

function rustEnvironment() {
  const env = { ...process.env };
  // Windows environment keys are case-insensitive; a plain JS object is not.
  const pathKey = Object.keys(env).find(key => key.toLowerCase() === 'path');
  const inheritedPath = pathKey ? env[pathKey] : '';
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') delete env[key];
  env.PATH = inheritedPath;
  const localCargo = path.join(root, '.tools', 'cargo');
  if (fs.existsSync(path.join(localCargo, 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo'))) {
    env.CARGO_HOME = localCargo;
    env.RUSTUP_HOME = path.join(root, '.tools', 'rustup');
    env.PATH = path.join(localCargo, 'bin') + path.delimiter + (env.PATH || '');
  }
  if (process.platform === 'win32') {
    const sysroot = spawnSync('rustc', ['--print', 'sysroot'], { env, encoding: 'utf8', windowsHide: true });
    if (sysroot.status === 0) {
      const bundledTools = path.join(sysroot.stdout.trim(), 'lib', 'rustlib', 'x86_64-pc-windows-gnu', 'bin', 'self-contained');
      if (fs.existsSync(bundledTools)) env.PATH = bundledTools + path.delimiter + env.PATH;
    }
  }
  return env;
}

function runRust(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, env: rustEnvironment(), stdio: 'inherit', windowsHide: true, ...options });
  if (result.error) throw new Error(`Cannot run ${command}: ${result.error.message}. Install Rust using rustup first.`);
  if (result.status !== 0) throw new Error(`${command} exited with ${result.status}`);
  return result;
}

module.exports = { root, rustEnvironment, runRust };
if (require.main === module) {
  try { runRust('cargo', process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
