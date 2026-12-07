// Real Electron main/preload/IPC and real printer read. This script never edits
// a field, reviews changes or calls applyChanges.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const arg = (name, fallback) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const url = arg('url', 'http://127.0.0.1:5187');
const debugPort = Number(arg('debug-port', '5188'));
const output = path.join(root, 'research/clarityconfig-20261024/live-ui');
fs.mkdirSync(output, { recursive: true });
const tempRoot = fs.realpathSync(os.tmpdir());
const profile = fs.mkdtempSync(path.join(tempRoot, 'glyph-printer-live-ui-'));
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(require('electron'), [root, `--dev-url=${url}`, `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let stdout = '', stderr = '', socket;
child.stdout.on('data', data => stdout += data.toString());
child.stderr.on('data', data => stderr += data.toString());
const checks = [];
const pending = new Map();
let id = 0;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const call = (method, params = {}) => new Promise((resolve, reject) => {
  const key = ++id;
  const timeout = setTimeout(() => { pending.delete(key); reject(new Error(`CDP timed out: ${method}`)); }, 30000);
  pending.set(key, { resolve, reject, timeout });
  socket.send(JSON.stringify({ id: key, method, params }));
});
async function evaluate(expression) {
  const result = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result?.value;
}
async function waitFor(expression, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await evaluate(expression)) return; await pause(100); }
  throw new Error(`Timed out: ${expression}`);
}
async function run() {
  let target;
  for (let attempt = 0; attempt < 200; attempt++) {
    if (child.exitCode !== null) throw new Error(`Electron exited ${child.exitCode}: ${stderr}`);
    try {
      const tabs = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      target = tabs.find(tab => tab.type === 'page' && tab.url.startsWith(url));
      if (target) break;
    } catch { /* Wait for this owned Electron process to finish starting. */ }
    await pause(100);
  }
  if (!target) throw new Error('Owned Electron debug target not found.');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    const request = pending.get(message.id);
    if (request) { pending.delete(message.id); clearTimeout(request.timeout); message.error ? request.reject(new Error(JSON.stringify(message.error))) : request.resolve(message.result); }
  });
  await waitFor(`Boolean(globalThis.__GLYPH_CIFF_RUNTIME_READY__) && Boolean(window.glyphPrinter?.readConfiguration)`);
  checks.push('actual main/preload printer IPC available');
  await evaluate(`document.querySelector('#btnPrinterConfig').click()`);
  await waitFor(`Boolean(document.querySelector('.printerConfig'))`);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.printerConfig__connection input')).map(input=>input.value)`), ['192.168.1.31', '3001']);
  checks.push('actual UI defaults 192.168.1.31:3001');
  await evaluate(`document.querySelector('.printerConfig__connection button').click()`);
  await waitFor(`document.querySelectorAll('.printerConfig__row').length > 0 || Boolean(document.querySelector('.printerConfig__status .printerConfig__fieldError'))`, 30000);
  const error = await evaluate(`document.querySelector('.printerConfig__status .printerConfig__fieldError')?.textContent || ''`);
  assert.equal(error, '');
  const count = await evaluate(`document.querySelectorAll('.printerConfig__row').length`);
  assert.equal(count, 185);
  checks.push('actual IPC transport returns 185 device parameters');
  assert.equal(await evaluate(`Boolean(document.querySelector('.printerConfig__review'))`), false);
  assert.equal(await evaluate(`Array.from(document.querySelectorAll('.printerConfig button')).some(button=>button.textContent.includes('Apply changes to printer')||button.textContent.includes('Применить к принтеру'))`), false);
  checks.push('no pending edits, review or apply operation');
  await evaluate(`document.documentElement.lang='ru';new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  await waitFor(`document.querySelector('#printerConfigTitle').textContent==='Настройки принтера'`);
  const screenshot = await call('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(output, 'actual-ipc-printer-read.png'), Buffer.from(screenshot.data, 'base64'));
  const result = { url, endpoint: '192.168.1.31:3001', parameterCount: count, physicalWrites: 0, checks };
  fs.writeFileSync(path.join(output, 'actual-ipc-printer-read.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  // Close this test window normally so the application can flush its logger.
  await evaluate('window.close()').catch(() => {});
}
run().catch(error => {
  fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: error.stack, checks }, null, 2));
  console.error(error);
  process.exitCode = 1;
}).finally(async () => {
  socket?.close();
  for (const request of pending.values()) { clearTimeout(request.timeout); request.reject(new Error('Smoke finished.')); }
  pending.clear();
  if (child.exitCode === null) {
    const exited = new Promise(resolve => child.once('exit', resolve));
    await Promise.race([exited, pause(3000)]);
    if (child.exitCode === null) { child.kill(); await Promise.race([exited, pause(3000)]); }
  }
  fs.writeFileSync(path.join(output, 'electron.log'), stdout + '\n' + stderr);
  // Verify the absolute test profile stays in the explicitly chosen temp root.
  const resolved = path.resolve(profile);
  const relative = path.relative(tempRoot, resolved);
  if (relative && !relative.startsWith('..') && !path.isAbsolute(relative) && path.basename(resolved).startsWith('glyph-printer-live-ui-')) {
    try { fs.rmSync(resolved, { recursive: true, force: true }); } catch { /* A late Windows handle may retain this isolated profile. */ }
  }
});
