const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { root } = require('./rust-toolchain.cjs');
require('./rust-build-integrity.cjs').verifyRenderer();
const pkg = require(path.join(root, 'package.json'));
const release = process.argv.includes('--release');
// Use a new destination, preserving all previous releases and user files.
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-');
const output = release ? `desktop-release-final-${pkg.version}-${stamp}` : `desktop-release-rust-preview-${stamp}`;
const config = { ...pkg.build, directories: { ...pkg.build.directories, output },
  artifactName: release ? '${productName} ${version}.${ext}' : 'Glyph Studio Rust Preview ${version}.${ext}',
  extraResources: [{ from: 'target/release/glyph-runtime.exe', to: 'native/glyph-runtime.exe' }],
  win: { ...pkg.build.win, target: release ? pkg.build.win.target : ['portable'] },
  ...(release ? { nsis: { ...pkg.build.nsis, artifactName: '${productName} Setup ${version}.${ext}' } } : {}),
};
fs.mkdirSync(path.join(root, '.tools'), { recursive: true });
const file = path.join(root, '.tools/rust-builder.json');
fs.writeFileSync(file, JSON.stringify(config, null, 2));
const result = spawnSync(process.execPath, [path.join(root, 'node_modules/electron-builder/cli.js'), '--win', '--publish', 'never', '--config', file], {
  cwd: root, stdio: 'inherit', windowsHide: true, env: process.env,
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
const outputDirectory = path.join(root, output);
const expectedArtifacts = release
  ? [`${pkg.build.productName} ${pkg.version}.exe`, `${pkg.build.productName} Setup ${pkg.version}.exe`]
  : [`Glyph Studio Rust Preview ${pkg.version}.exe`];
const artifacts = Object.fromEntries(expectedArtifacts.map(name => {
  const bytes = fs.readFileSync(path.join(outputDirectory, name));
  return [name, { bytes: bytes.length, sha256: require('node:crypto').createHash('sha256').update(bytes).digest('hex') }];
}));
fs.writeFileSync(path.join(outputDirectory, 'BUILD-INFO.json'), JSON.stringify({ version: pkg.version, engine: 'Rust native + WebAssembly',
  interface: 'Preserved React/Konva/Electron', createdAt: new Date().toISOString(), artifacts,
  rust: require('./rust-build-integrity.cjs').verifyRenderer(),
}, null, 2) + '\n');
fs.copyFileSync(path.join(root, '.release-protected/rust-production.json'), path.join(outputDirectory, 'RUST-MIGRATION.json'));
if (release) fs.copyFileSync(path.join(root, 'CHANGELOG.md'), path.join(outputDirectory, 'CHANGELOG.md'));
const validation = path.join(root, 'native/VALIDATION.json');
if (fs.existsSync(validation)) {
  const report = JSON.parse(fs.readFileSync(validation, 'utf8'));
  const matchesArtifacts = Object.entries(artifacts).every(([name, artifact]) => report.packaging?.artifacts?.[name]?.sha256 === artifact.sha256);
  if ((!release || matchesArtifacts) && report.version === pkg.version && report.engine.binarySha256 === require('./rust-build-integrity.cjs').verifyRenderer().binarySha256) {
    fs.copyFileSync(validation, path.join(outputDirectory, 'VALIDATION.json'));
  }
}
console.log(`${release ? 'Windows release' : 'Rust preview'}: ${path.join(root, output)}`);
