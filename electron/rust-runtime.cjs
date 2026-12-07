// Private native-process transport; business rules live in glyph-runtime.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const MAX_MESSAGE = 64 * 1024 * 1024;
// A 64 MiB library batch returns both before/after text; JSON also expands
// escaping and UTF-8. Requests retain their independent 64 MiB limit.
const MAX_RESPONSE = 256 * 1024 * 1024;

function createRustRuntime(options = {}) {
  const executable = options.executable || path.join(__dirname, '..', 'target', 'release', process.platform === 'win32' ? 'glyph-runtime.exe' : 'glyph-runtime');
  if (!fs.existsSync(executable)) throw new Error('Glyph Rust runtime is missing. Run npm run rust:build.');
  if (options.expectedSha256 && require('node:crypto').createHash('sha256').update(fs.readFileSync(executable)).digest('hex') !== options.expectedSha256) {
    throw new Error('Glyph Rust runtime integrity check failed.');
  }
  const args = options.versionsDirectory ? ['--versions-directory', path.resolve(options.versionsDirectory)] : [];
  const child = spawn(executable, args, { stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide: true });
  const pending = new Map();
  let nextId = 0, closed = false, buffer = '', stderr = '';
  function fail(error) {
    if (closed) return;
    closed = true;
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(error); }
    pending.clear();
    child.kill();
  }
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    buffer += chunk;
    if (Buffer.byteLength(buffer) > MAX_RESPONSE) return fail(new Error('Glyph Rust response exceeds size limit.'));
    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1);
      let response;
      try { response = JSON.parse(line); } catch { return fail(new Error('Invalid Glyph Rust response.')); }
      const request = pending.get(response.id);
      if (!request) return fail(new Error('Unexpected Glyph Rust response identifier.'));
      clearTimeout(request.timer); pending.delete(response.id);
      if (response.ok) {
        // JSON has no typed byte array. Restore the existing desktop IPC contract
        // before Electron structured-clones downloaded printer files.
        if (request.method === 'printer.downloadJob' && response.result) {
          response.result.data = Uint8Array.from(response.result.data);
        }
        request.resolve(response.result);
      }
      else request.reject(new Error(response.error || 'Glyph Rust request failed.'));
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4096); });
  child.on('error', fail);
  child.stdin.on('error', fail);
  child.on('exit', (code, signal) => fail(new Error(`Glyph Rust runtime exited (${code ?? signal}). ${stderr}`)));
  return {
    call(method, args = {}) {
      if (closed) return Promise.reject(new Error('Glyph Rust runtime is closed.'));
      if (pending.size >= 64) return Promise.reject(new Error('Glyph Rust request queue is full.'));
      const id = ++nextId;
      let message;
      try { message = JSON.stringify({ id, method, args }, (_key, value) => value instanceof Uint8Array ? Array.from(value) : value) + '\n'; }
      catch (error) { return Promise.reject(error); }
      if (Buffer.byteLength(message) > MAX_MESSAGE) return Promise.reject(new Error('Glyph Rust request exceeds size limit.'));
      return new Promise((resolve, reject) => {
        // Do not retry timed-out writes: the printer may have already applied them.
        const timer = setTimeout(() => fail(new Error('Glyph Rust request timed out; result is unknown.')), options.timeoutMs || 120000);
        pending.set(id, { resolve, reject, timer, method });
        child.stdin.write(message, error => { if (error) fail(error); });
      });
    },
    dispose() { fail(new Error('Glyph Rust runtime disposed.')); },
  };
}

function createLazyRustRuntime(options) {
  let runtime;
  let closed = false;
  return {
    async call(method, args) {
      if (closed) throw new Error('Glyph Rust runtime is closed.');
      runtime ??= createRustRuntime(options);
      return runtime.call(method, args);
    },
    dispose() {
      closed = true;
      runtime?.dispose();
    },
  };
}

module.exports = { createRustRuntime, createLazyRustRuntime };

function createRustTemplateLibrary(runtime, pickFolder) {
  const session = require('node:crypto').randomUUID();
  let busy = false, disposed = false, sessionUsed = false;
  const call = (method, request) => {
    if (disposed) return Promise.reject(new Error('Template library is closed.'));
    sessionUsed = true;
    return runtime.call('library.' + method, { session, request });
  };
  const exclusive = async fn => {
    if (disposed) throw new Error('Template library is closed.');
    if (busy) throw new Error('LIBRARY_BUSY');
    busy = true;
    try { return await fn(); } finally { busy = false; }
  };
  return {
    choose: () => exclusive(async () => call('choose', { path: await pickFolder() || null })),
    read: request => call('read', request),
    preview: request => exclusive(() => call('preview', request)),
    finalize: request => exclusive(() => call('finalize', request)),
    save: id => exclusive(async () => {
      // Validate the plan before opening a native destination picker.
      await call('validateSave', { id });
      return call('save', { id, path: await pickFolder() || null });
    }),
    async dispose() {
      if (disposed) return;
      disposed = true;
      if (sessionUsed) await runtime.call('library.release', { session }).catch(() => {});
    },
  };
}
module.exports.createRustTemplateLibrary = createRustTemplateLibrary;

function createRustFontService(options = {}) {
  const runtime = createRustRuntime(options);
  const cache = new Map(), pending = new Map();
  let catalog, queue = Promise.resolve(), disposed = false;
  return {
    list() {
      if (disposed) return Promise.reject(new Error('The native font renderer has been disposed.'));
      if (!catalog) catalog = runtime.call('fonts.list').then(async result => {
        // Keep ICU case conversion/collation at the system boundary. Filtering
        // and duplicate policy execute in the same Rust core as the preview.
        const rows = result.families.map(value => typeof value === 'string' ? { value, key: value.trim().toLowerCase() } : {});
        const families = await runtime.call('preview.fontCatalog', { rows });
        return { families: families.sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' })) };
      }).catch(error => { catalog = null; throw error; });
      return catalog;
    },
    render(input) {
      if (disposed) return Promise.reject(new Error('The native font renderer has been disposed.'));
      const key = JSON.stringify(input);
      if (cache.has(key)) return Promise.resolve(cache.get(key));
      if (pending.has(key)) return pending.get(key);
      const task = queue.then(() => {
        // The previous PowerShell JSON decoder replaced lone UTF-16 units with
        // U+FFFD before GDI. Preserve those exact raster/outline metrics here;
        // ClSt and CIFF writers separately retain the original code units.
        let request = input;
        if (input && typeof input.text === 'string' && !input.text.isWellFormed()) {
          request = { ...input, text: input.text.toWellFormed() };
        }
        return runtime.call('fonts.render', request);
      }).then(result => {
        cache.set(key, result);
        while (cache.size > 256) cache.delete(cache.keys().next().value);
        return result;
      });
      queue = task.catch(() => {});
      pending.set(key, task);
      task.then(() => pending.delete(key), () => pending.delete(key));
      return task;
    },
    dispose() { disposed = true; cache.clear(); runtime.dispose(); },
  };
}
module.exports.createRustFontService = createRustFontService;
