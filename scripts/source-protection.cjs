const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const JavaScriptObfuscator = require('javascript-obfuscator');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PRIVATE_BUILD_DIR = '.release-protected';
const POLICY_VERSION = 1;
const hash = (data) => crypto.createHash('sha256').update(data).digest('hex');
const slash = (value) => value.split(path.sep).join('/');

function filesBelow(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Release inputs must not be symlinks: ${file}`);
    return entry.isDirectory() ? filesBelow(file) : [file];
  }).sort();
}

function protectJavaScript(source, relativePath, target = 'browser') {
  const identity = hash(relativePath).slice(0, 12);
  // Classic modules share globals (including lexical bindings), and the preload
  // runs in Electron's sandbox. Do not wrap scripts, rename their public API,
  // introduce eval, or add anti-debug timers. Prefix helpers to avoid collisions.
  const result = JavaScriptObfuscator.obfuscate(source, {
    target,
    compact: true,
    seed: parseInt(identity.slice(0, 8), 16) || 1,
    identifiersPrefix: `g${identity}_`,
    identifierNamesGenerator: 'hexadecimal',
    renameGlobals: false,
    renameProperties: false,
    ignoreImports: true,
    sourceMap: false,
    controlFlowFlattening: false,
    deadCodeInjection: false,
    debugProtection: false,
    debugProtectionInterval: 0,
    disableConsoleOutput: false,
    selfDefending: false,
    simplify: false,
    numbersToExpressions: false,
    splitStrings: false,
    stringArray: true,
    stringArrayThreshold: 0.35,
    stringArrayEncoding: [],
    stringArrayCallsTransform: false,
    stringArrayIndexShift: false,
    stringArrayRotate: false,
    stringArrayShuffle: true,
    stringArrayWrappersCount: 1,
    stringArrayWrappersChainedCalls: false,
    transformObjectKeys: false,
    unicodeEscapeSequence: false,
  });
  // Keep third-party license notices when a bundled chunk includes dependencies.
  const notices = (source.match(/\/\*[\s\S]*?\*\//g) || []).filter((comment) => /@license|@preserve|copyright|^\/\*!/i.test(comment));
  return [...notices, result.getObfuscatedCode(), ''].join('\n');
}

function inputHashes(workspace) {
  const inputs = ['src', 'public', 'scripts', 'index.html', 'vite.config.ts', 'package.json', 'package-lock.json'];
  return Object.fromEntries(inputs.flatMap((name) => {
    const file = path.join(workspace, name);
    return fs.statSync(file).isDirectory() ? filesBelow(file) : [file];
  }).map((file) => [slash(path.relative(workspace, file)), hash(fs.readFileSync(file))]));
}

function outputHashes(directory) {
  return Object.fromEntries(filesBelow(directory).map((file) => [slash(path.relative(directory, file)), hash(fs.readFileSync(file))]));
}

async function protectRenderer(workspace, outDir, protectedChunks = new Set()) {
  if (process.env.VITE_GLYPH_RUST === '1') require('./rust-production.cjs').prepareRenderer(workspace, outDir);
  const { transform } = require('esbuild');
  const transformed = [];
  for (const file of filesBelow(outDir)) {
    const relative = slash(path.relative(outDir, file));
    if (/\.(?:map|tsx?)$/i.test(relative)) throw new Error(`Source material found in renderer output: ${relative}`);
    if (/\.(?:mjs|cjs|jsx)$/i.test(relative)) throw new Error(`Unsupported release script type: ${relative}`);
    if (relative.endsWith('.js') && relative !== 'libs/konva.min.js') {
      if (!protectedChunks.has(relative)) {
        fs.writeFileSync(file, protectJavaScript(fs.readFileSync(file, 'utf8'), `dist/${relative}`));
      }
      transformed.push(relative);
    } else if (relative.endsWith('.css')) {
      const result = await transform(fs.readFileSync(file, 'utf8'), { loader: 'css', minify: true, legalComments: 'inline' });
      fs.writeFileSync(file, result.code);
    } else if (relative === 'index.html') {
      let inlineIndex = 0;
      const html = fs.readFileSync(file, 'utf8').replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (match, open, code, close) => {
        if (/\bsrc\s*=/.test(open) || !code.trim()) return match;
        return open + protectJavaScript(code, `dist/index.html:inline-${inlineIndex++}`).replace(/<\/script/gi, '<\\/script') + close;
      });
      fs.writeFileSync(file, html);
    }
  }
  if (!transformed.includes('modules/00-core.js') || !transformed.some((file) => file.startsWith('assets/'))) {
    throw new Error('Incomplete protected renderer build.');
  }
  const privateDir = path.join(workspace, PRIVATE_BUILD_DIR);
  fs.mkdirSync(privateDir, { recursive: true });
  fs.writeFileSync(path.join(privateDir, 'renderer-manifest.json'), JSON.stringify({
    policyVersion: POLICY_VERSION,
    obfuscatorVersion: JavaScriptObfuscator.version,
    inputs: inputHashes(workspace),
    outputs: outputHashes(outDir),
    transformed,
  }, null, 2) + '\n');
  console.log(`[source-protection] Protected ${transformed.length} renderer scripts; source maps disabled.`);
}

function verifyRenderer(workspace = PROJECT_ROOT) {
  const manifest = JSON.parse(fs.readFileSync(path.join(workspace, PRIVATE_BUILD_DIR, 'renderer-manifest.json'), 'utf8'));
  if (manifest.policyVersion !== POLICY_VERSION || manifest.obfuscatorVersion !== JavaScriptObfuscator.version ||
      JSON.stringify(manifest.inputs) !== JSON.stringify(inputHashes(workspace)) ||
      JSON.stringify(manifest.outputs) !== JSON.stringify(outputHashes(path.join(workspace, 'dist')))) {
    throw new Error('Protected renderer is stale or modified. Run npm run build before packaging.');
  }
  return manifest;
}

function stageElectron(workspace = PROJECT_ROOT) {
  const stage = path.resolve(workspace, PRIVATE_BUILD_DIR, 'electron');
  const relative = path.relative(path.resolve(workspace), stage);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Invalid protected staging directory.');
  // Check real parent paths before replacing generated output on Windows.
  fs.mkdirSync(path.dirname(stage), { recursive: true });
  if (fs.realpathSync(path.dirname(stage)) !== path.join(fs.realpathSync(workspace), PRIVATE_BUILD_DIR)) {
    throw new Error('Protected staging directory must be inside this workspace.');
  }
  if (fs.existsSync(stage) && fs.lstatSync(stage).isSymbolicLink()) throw new Error('Protected staging directory must not be a symlink.');
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage);
  const rustOnly = fs.existsSync(path.join(workspace, 'dist/native/rust-mode.json'));
  const names = rustOnly
    ? ['main.cjs', 'preload.cjs', 'logger.cjs', 'rust-runtime.cjs', 'rust-web-monitor.cjs']
    : ['main.cjs', 'preload.cjs', 'fonts.cjs', 'logger.cjs', 'printer.cjs', 'printer-protocol.cjs', 'printer-xml.cjs', 'printer-files.cjs', 'template-versions.cjs', 'template-library.cjs', 'rust-runtime.cjs', 'rust-web-monitor.cjs'];
  for (const name of names) {
    const source = fs.readFileSync(path.join(workspace, 'electron', name), 'utf8');
    fs.writeFileSync(path.join(stage, name), protectJavaScript(source, `electron/${name}`, 'node'));
  }
  fs.writeFileSync(path.join(stage, 'graphics.cjs'), protectJavaScript(fs.readFileSync(path.join(workspace, 'electron/graphics.cjs'), 'utf8'), 'electron/graphics.cjs', 'node'));
  // The reference edition retains its PowerShell worker. Rust production uses
  // the native GDI/Uniscribe implementation and does not package a second engine.
  if (!rustOnly) fs.copyFileSync(path.join(workspace, 'electron/font-renderer.ps1'), path.join(stage, 'font-renderer.ps1'));
  return stage;
}

function createSourceProtectionPlugin() {
  let config;
  let protectedChunks = new Set();
  return {
    name: 'glyph-release-source-protection',
    apply: 'build',
    enforce: 'post',
    configResolved(resolved) {
      config = resolved;
      if (config.build.sourcemap || config.build.minify === false) throw new Error('Release builds require minification and no source maps.');
    },
    renderChunk(code, chunk) {
      // Transform before Rollup computes content hashes, so browser caching and
      // generated import references describe the protected bytes.
      return { code: protectJavaScript(code, `renderer/${chunk.name}.js`), map: null };
    },
    generateBundle(_options, bundle) {
      // Only Rollup chunks passed through renderChunk. A copied public/assets
      // script still needs processing, even when it shares that directory.
      protectedChunks = new Set(Object.values(bundle).filter((entry) => entry.type === 'chunk').map((entry) => entry.fileName));
    },
    async closeBundle() {
      await protectRenderer(config.root, path.resolve(config.root, config.build.outDir), protectedChunks);
    },
  };
}

module.exports = { protectJavaScript, protectRenderer, verifyRenderer, stageElectron, createSourceProtectionPlugin, outputHashes };
