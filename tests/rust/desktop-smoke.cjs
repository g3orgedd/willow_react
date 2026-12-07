// Run the existing visual/interaction tests with the real native Rust services.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const suite = process.argv.find(arg => arg.startsWith('--suite='))?.slice(8) || 'printer-jobs';
if (!['printer-jobs', 'template-library', 'template-wizard', 'printer-hierarchy', 'printer-web-monitor', 'template-versions', 'template-test-data', 'placement-pointer-preview'].includes(suite)) throw new Error('Unknown Rust smoke suite.');
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, stdio: 'inherit', timeout: 300000 });
  if (result.error) throw result.error; process.exit(result.status ?? 1);
}
if (!fs.existsSync(path.join(root, 'dist/native/rust-mode.json'))) throw new Error('Build the Rust renderer before its UI tests.');
const { createRustRuntime, createRustTemplateLibrary, createRustFontService } = require('../../electron/rust-runtime.cjs');
const processes = [];
const runtime = () => { const value = createRustRuntime(); processes.push(value); return value; };
const filename = path.join(root, 'tests', `${suite}-smoke.cjs`);
const original = require('node:module').createRequire(filename);
const load = name => {
  if (name === '../electron/template-versions.cjs') return { ...original(name), createTemplateVersionStore: directory => {
    const native = createRustRuntime({ versionsDirectory: directory }); processes.push(native);
    return Object.fromEntries(['list', 'get', 'save', 'rename', 'remove'].map(method => [method, request => native.call('versions.' + method, request ?? {})]));
  }};
  if (name === '../electron/fonts.cjs') return { ...original(name),
    createFontCatalogService: () => { const service = createRustFontService(); processes.push(service); return service; },
    createFontRendererService: () => { const service = createRustFontService(); processes.push(service); return service; },
  };
  if (name === '../electron/printer.cjs') return { ...original(name), createPrinterService: (options = {}) => {
    const native = runtime();
    const web = require('../../electron/rust-web-monitor.cjs').createRustWebMonitorService(options);
    return Object.fromEntries(['listJobs', 'downloadJob', 'uploadJob', 'deleteJob', 'readConfiguration', 'applyChanges'].map(method =>
      [method, request => native.call('printer.' + method, { ...request, timeoutMs: options.timeoutMs || 15000 })]).concat([
        ['dispose', () => { native.dispose(); web.dispose(); }], ['checkWebMonitor', request => web.checkWebMonitor(request)],
      ]));
  }};
  if (name === '../electron/template-library.cjs') return { ...original(name), createTemplateLibrary: pick => createRustTemplateLibrary(runtime(), pick) };
  return original(name);
};
require('electron').app.on('will-quit', () => { for (const child of processes) child.dispose(); });
vm.compileFunction(fs.readFileSync(filename, 'utf8'), ['require', '__filename', '__dirname'], { filename })(load, filename, path.dirname(filename));
