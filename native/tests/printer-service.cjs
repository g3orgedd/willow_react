// Run the existing localhost integration contract against the Rust process.
// The adapter preserves the legacy synchronous argument-validation boundary;
// every network request, protocol decision, write and readback runs in Rust.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRustRuntime } = require('../../electron/rust-runtime.cjs');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../..');
const binary = process.env.GLYPH_RUST_BINARY || path.join(root, 'target/debug/glyph-runtime.exe');
assert.ok(fs.existsSync(binary), 'Build glyph-runtime before running Rust printer service contracts.');
const legacy = require(path.join(root, 'electron/printer.cjs'));
const files = require(path.join(root, 'electron/printer-files.cjs'));

function createPrinterService(options = {}) {
  const native = createRustRuntime({ executable: binary });
  let disposed = false;
  function invoke(method, request) {
    if (disposed) return Promise.reject(new Error('Printer service is closed.'));
    return native.call('printer.' + method, { ...request, timeoutMs: options.timeoutMs || 2000 }).then(result => {
      if (method === 'downloadJob') assert.ok(result.data instanceof Uint8Array, 'Downloaded bytes must preserve the existing IPC byte-array contract.');
      return result;
    });
  }
  return {
    listJobs: request => invoke('listJobs', request),
    readConfiguration: request => invoke('readConfiguration', request),
    applyChanges: request => invoke('applyChanges', request),
    downloadJob(request) { files.jobName(request?.name); return invoke('downloadJob', request); },
    uploadJob(request) { files.jobName(request?.name); files.validateCiff(request?.data); return invoke('uploadJob', request); },
    deleteJob(request) { files.jobName(request?.name); if (request?.confirmed !== true) throw new Error('Confirm deletion of this printer template.'); return invoke('deleteJob', request); },
    dispose() { disposed = true; native.dispose(); },
  };
}
for (const file of ['printer-service.test.cjs', 'printer-files.test.cjs']) {
  const filename = path.join(root, 'tests', file); const requireOriginal = createRequire(filename);
  const source = fs.readFileSync(filename, 'utf8');
  const load = name => name === '../electron/printer.cjs' ? { createPrinterService, normalizeEndpoint: legacy.normalizeEndpoint } : requireOriginal(name);
  vm.compileFunction(source, ['require', '__dirname', '__filename'], { filename })(load, path.dirname(filename), filename);
}
