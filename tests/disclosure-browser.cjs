// Native disclosure animation and keyboard regression; no printer bridge or sockets.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [__filename], { env, windowsHide: true, stdio: 'inherit', timeout: 45000 });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow, protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..');
const output = path.join(__dirname, 'output/disclosure');
fs.mkdirSync(output, { recursive: true });
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/PrinterConfigModal.css"><link rel="stylesheet" href="/PrinterWorkspaceTools.css"><style>body{margin:0;padding:24px;background:var(--md-sys-color-surface-container);color:var(--md-sys-color-on-surface)}main{max-width:620px;padding:20px;background:var(--md-sys-color-surface);border-radius:var(--app-radius-s)}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;margin:0 0 12px}#after{margin-top:12px}#body{padding-bottom:8px}</style></head><body><main class="appDialogControls"><details id="target" class="printerConfig__technical appDisclosure"><summary>Подробности</summary><div id="body"><pre id="message">Error invoking remote method: printer response timed out.
192.168.1.31:3001
This technical message remains available without moving focus or writing to the printer.</pre><button class="btn btn--tonal" id="inside">Копировать</button></div></details><button class="btn btn--text" id="after">Дальше</button></main></body></html>`;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let window;
const query = source => window.webContents.executeJavaScript(source, true).catch(error => { console.error('Renderer query failed:', source); throw error; });
const snapshot = () => query(`(()=>{const e=document.querySelector('#target'),s=e.querySelector('summary'),content=getComputedStyle(e,'::details-content'),arrow=getComputedStyle(s,'::before'),r=e.getBoundingClientRect();const matrix=new DOMMatrixReadOnly(arrow.transform);return {open:e.open,height:r.height,summaryHeight:s.getBoundingClientRect().height,contentHeight:parseFloat(content.height),opacity:parseFloat(content.opacity),visibility:content.contentVisibility,angle:Math.atan2(matrix.b,matrix.a)*180/Math.PI,mask:arrow.maskImage,listStyle:getComputedStyle(s).listStyleType,overflow:document.documentElement.scrollWidth-innerWidth,animations:e.getAnimations({subtree:true}).filter(a=>a.playState==='running').length};})()`);
async function settle() { await delay(280); }
async function toggle() { await query(`document.querySelector('#target > summary').click()`); }
async function key(code, character) {
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: code });
  if (character) window.webContents.sendInputEvent({ type: 'char', keyCode: character });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: code });
  await delay(30);
}
async function run() {
  protocol.handle('glyph', request => {
    const relative = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '');
    if (relative === 'disclosure.html') return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    const base = ['PrinterConfigModal.css', 'PrinterWorkspaceTools.css'].includes(relative) ? path.join(root, 'src/components') : path.join(root, 'public');
    const target = path.resolve(base, relative);
    if (!target.startsWith(base + path.sep)) throw new Error('Invalid test asset path');
    return net.fetch(pathToFileURL(target).toString());
  });
  window = new BrowserWindow({ show: false, width: 1200, height: 850, webPreferences: { offscreen: true, backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false } });
  window.webContents.on('console-message', event => { if (event.level === 'error') console.error('Renderer:', event.message); });
  await window.loadURL('glyph://app/disclosure.html');
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await query('document.fonts.ready.then(()=>true)');
  const support = await query(`({detailsContent:CSS.supports('selector(::details-content)'),interpolateSize:CSS.supports('interpolate-size','allow-keywords'),discreteTransition:CSS.supports('transition-behavior','allow-discrete'),agent:navigator.userAgent})`);
  assert.ok(support.detailsContent && support.interpolateSize && support.discreteTransition, 'installed Chromium supports native details animation');
  const cases = [];
  for (const width of [1200, 360]) for (const theme of ['light', 'dark']) for (const language of ['ru', 'en']) {
    window.setContentSize(width, 850);
    await query(`(()=>{document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.lang=${JSON.stringify(language)};document.querySelector('summary').textContent=${JSON.stringify(language === 'ru' ? 'Подробности' : 'Details')};document.querySelector('#target').open=false;})()`);
    await settle();
    const label = `${width}/${theme}/${language}`;
    const closed = await snapshot();
    assert.ok(!closed.open && closed.contentHeight === 0 && closed.opacity === 0, label + ' initially closed');
    assert.equal(closed.listStyle, 'none', label + ' browser triangle removed');
    assert.match(closed.mask, /keyboard_arrow_right\.svg/, label + ' existing app chevron reused');
    await toggle(); await delay(80); const opening = await snapshot(); await settle(); const opened = await snapshot();
    assert.ok(opening.height > closed.height + 1 && opening.height < opened.height - 1, label + ' opening height interpolates: ' + JSON.stringify({closed,opening,opened}));
    assert.ok(opening.angle > 1 && opening.angle < 89, label + ' arrow rotates progressively');
    assert.ok(opened.contentHeight > 60 && Math.abs(opened.angle - 90) < .1 && opened.opacity === 1 && opened.overflow === 0, label + ' full content visible at rest');
    if (language === 'ru') fs.writeFileSync(path.join(output, `details-${width}-${theme}-open.png`), (await window.webContents.capturePage()).toPNG());
    await toggle(); await delay(80); const closing = await snapshot(); await settle(); const closedAgain = await snapshot();
    assert.ok(closing.height > closedAgain.height + 1 && closing.height < opened.height - 1, label + ' closing height interpolates: ' + JSON.stringify({opened,closing,closedAgain}));
    assert.ok(closing.angle > 1 && closing.angle < 89 && closing.opacity > 0 && closing.opacity < 1, label + ' arrow and content fade on close');
    assert.ok(!closedAgain.open && closedAgain.contentHeight === 0 && Math.abs(closedAgain.angle) < .1, label + ' no residual content after close');
    await query(`document.querySelector('summary').focus()`); await key('Tab');
    assert.equal(await query('document.activeElement.id'), 'after', label + ' collapsed content is skipped by Tab');
    await query(`document.querySelector('summary').focus()`); await key('Enter', '\r'); await settle();
    assert.equal(await query('document.querySelector("#target").open'), true, label + ' Enter opens native details');
    await key('Space', ' '); await settle();
    assert.equal(await query('document.querySelector("#target").open'), false, label + ' Space closes native details');
    await toggle(); await delay(65); await toggle(); await delay(35); await toggle(); await settle();
    const reversed = await snapshot();
    assert.ok(reversed.open && reversed.opacity === 1 && Math.abs(reversed.angle - 90) < .1 && reversed.animations === 0, label + ' rapid reversals settle in latest requested state');
    await query(`document.querySelector('#message').textContent+=String.fromCharCode(10)+('LONG_TECHNICAL_MESSAGE_'.repeat(10))`); await settle();
    const dynamic = await snapshot();
    assert.ok(dynamic.height >= opened.height && dynamic.overflow === 0, label + ' dynamic long content fits without horizontal overflow');
    await query(`document.querySelector('#message').textContent=document.querySelector('#message').textContent.split(String.fromCharCode(10)+'LONG_TECHNICAL_MESSAGE_')[0]`);
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await toggle(); await delay(30); const reducedClosed = await snapshot();
    await toggle(); await delay(30); const reducedOpened = await snapshot();
    assert.ok(reducedClosed.contentHeight === 0 && reducedClosed.animations === 0 && Math.abs(reducedClosed.angle) < .1, label + ' reduced motion closes immediately');
    assert.ok(reducedOpened.open && reducedOpened.opacity === 1 && Math.abs(reducedOpened.angle - 90) < .1 && reducedOpened.animations === 0, label + ' reduced motion opens immediately');
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
    cases.push({width,theme,language,closed,opening,opened,closing,closedAgain,reversed,dynamic,reducedClosed,reducedOpened});
    console.log('PASS disclosure ' + label);
  }
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({ support, cases, physicalActions: 0 }, null, 2));
  console.log(JSON.stringify({ passed: cases.length, output }));
  window.destroy(); app.exit(0);
}
app.whenReady().then(run).catch(error => { console.error(error); fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({error:error.stack},null,2)); window?.destroy(); app.exit(1); });
