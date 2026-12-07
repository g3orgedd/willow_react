// Chromium owns HTTP I/O; Rust owns the accepted endpoint and response policy.
const { createLazyRustRuntime } = require('./rust-runtime.cjs');

function createRustWebMonitorService(options = {}) {
  // Keep monitor checks independent of the serial printer-transfer process.
  const runtime = createLazyRustRuntime(options);
  let disposed = false, active = 0;
  return {
    async checkWebMonitor(request) {
      if (disposed) throw new Error('Printer service is closed.');
      active++;
      try {
        const plan = await runtime.call('printer.monitor.prepare', { host: request?.host });
        const response = await (options.webFetch || globalThis.fetch)(plan.url, {
          method: plan.method, redirect: plan.redirect, cache: plan.cache,
          signal: AbortSignal.timeout(plan.timeoutMs),
        });
        try {
          await runtime.call('printer.monitor.response', {
            ok: response.ok, status: response.status,
            frameOptions: response.headers.get('x-frame-options'),
          });
          return { url: plan.url };
        } finally { await response.body?.cancel(); }
      } finally {
        active--;
        if (disposed && active === 0) runtime.dispose();
      }
    },
    dispose() { disposed = true; if (active === 0) runtime.dispose(); },
  };
}

module.exports = { createRustWebMonitorService };
