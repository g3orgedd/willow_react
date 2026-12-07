const test = require('node:test');
const assert = require('node:assert/strict');
const { createPrinterService } = require('../electron/printer.cjs');

test('web monitor checks HTTP port 80 independently of the configuration port', async () => {
  const calls = [];
  const service = createPrinterService({ webFetch: async (url, options) => {
    calls.push({ url, options }); return new Response('<html/>', { headers: { 'content-type': 'text/html' } });
  } });
  try {
    assert.deepEqual(await service.checkWebMonitor({ host: '192.168.1.31', port: 3001 }), { url: 'http://192.168.1.31/' });
    assert.deepEqual(await service.checkWebMonitor({ host: '::1' }), { url: 'http://[::1]/' });
    assert.equal(calls.length, 2);
    for (const { options } of calls) { assert.equal(options.method, 'GET'); assert.equal(options.redirect, 'error'); assert.equal(options.cache, 'no-store'); assert.ok(options.signal instanceof AbortSignal); }
  } finally { service.dispose(); }
});

test('only literal IP addresses can reach the monitor HTTP transport', async () => {
  let calls = 0;
  const service = createPrinterService({ webFetch: () => { calls++; } });
  try {
    for (const host of ['http://192.168.1.31', '192.168.1.31:3001', '192.168.1.31/path', 'localhost', 'user@192.168.1.31', '', undefined]) await assert.rejects(service.checkWebMonitor({ host }));
    assert.equal(calls, 0);
  } finally { service.dispose(); }
});

for (const [status, headers] of [[503, {}], [401, {}], [200, {'x-frame-options': 'DENY'}], [200, {'x-frame-options': 'SAMEORIGIN'}]]) {
  test('unavailable or non-embeddable monitor is reported without retry: ' + status + JSON.stringify(headers), async () => {
    let calls = 0;
    const service = createPrinterService({ webFetch: async () => { calls++; return new Response('unavailable', { status, headers }); } });
    try { await assert.rejects(service.checkWebMonitor({ host: '127.0.0.1' }), /HTTP|embedding/); assert.equal(calls, 1); }
    finally { service.dispose(); }
  });
}

test('network failures and timeouts are propagated without claiming a loaded page', async () => {
  const service = createPrinterService({ webFetch: async () => { throw new Error('network timeout'); } });
  await assert.rejects(service.checkWebMonitor({ host: '127.0.0.1' }), /timeout/);
  service.dispose(); await assert.rejects(service.checkWebMonitor({ host: '127.0.0.1' }), /closed/);
});
