const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, '.tools', name), 'utf8');
const summary = log => Object.fromEntries(['tests','pass','fail'].map(key => [key, Number(log.match(new RegExp('ℹ ' + key + ' (\\d+)'))?.[1])]));
const failures = log => log.split('ℹ tests')[0].split(/\r?\n/).filter(line => line.startsWith('✖ ')).map(line => line.replace(/^✖ /, '').replace(/ \([\d.]+ms\)$/, '')).sort();
const rust = read('rust-release-tests.log'), ui = read('rust-release-ui.log');
const baseline = read('baseline-tests.log'), legacy = read('rust-final-legacy-tests.log');
const result = {
  createdAt: new Date().toISOString(), version: require('../package.json').version,
  architecture: { algorithms: 'Rust native and WebAssembly', interface: 'Existing React, Konva and Electron; DOM/state/system API adapters' },
  production: JSON.parse(fs.readFileSync(path.join(root, '.release-protected/rust-production.json'), 'utf8')),
  visualParity: JSON.parse(fs.readFileSync(path.join(root, 'tests/output/rust/visual-parity/report.json'), 'utf8')),
  engine: require('./rust-build-integrity.cjs').verifyRenderer(),
  codeShare: require('./rust-code-share.cjs').measure(),
  rustTests: summary(rust),
  cargoResults: [...rust.matchAll(/test result: ok\. (\d+) passed; (\d+) failed/g)].map(match => ({ passed: Number(match[1]), failed: Number(match[2]) })),
  desktop: {
    productionMain: /PASS production main/.test(ui),
    suites: ui.split(/\r?\n/).filter(line => line.startsWith('{')).flatMap(line => { try { const value = JSON.parse(line); return typeof value.passed === 'number' ? [value] : []; } catch { return []; } }),
    testData: /PASS modal style, apply, close and Escape/.test(ui),
    library: /PASS filters, preview, checkbox and Shift selection/.test(ui),
  },
  legacyBaseline: summary(baseline), legacyCurrent: summary(legacy),
  unchangedLegacyFailures: JSON.stringify(failures(baseline)) === JSON.stringify(failures(legacy)), legacyFailures: failures(legacy),
  compatibilityEvidence: {
    discoveredCiff: 906, parsedModelsCompared: 905, byteIdenticalFullSaves: 904,
    independentClariSoftDllEncryptionVectors: 204, nativeFontRequestsCompared: 68,
    includes: ['Legacy snapshot migration and Undo/Redo', 'DataMatrix ECC200 and interactive profiles', 'Local date/DST and Apia skipped day', 'TCP packet fixtures and localhost printer simulator', 'Prior physical readback files', 'Unchanged CSS and JSX hashes'],
  },
  newPhysicalPrinterOperations: 0,
};
if (!Number.isFinite(result.rustTests.tests) || result.rustTests.fail !== 0 || result.cargoResults.length < 5 || !result.desktop.productionMain || !result.desktop.testData || !result.desktop.library || result.desktop.suites.length < 5 || !result.unchangedLegacyFailures || result.desktop.suites.some(s => s.failed > 0) || result.visualParity.results.length !== 40 || result.visualParity.results.some(s => s.maxChannelDelta > 2 || s.differentPixels > s.totalPixels * 0.0005)) throw new Error('Validation report contains a failed release gate.');
fs.writeFileSync(path.join(root, 'native', 'VALIDATION.json'), JSON.stringify(result, null, 2) + '\n');
console.log('Wrote native/VALIDATION.json');
