// Protected renderer + production preload/IPC/service against a localhost printer.
// No connection to a physical printer and no physical writes.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const tcp = require('node:net');
const root = path.resolve(__dirname, '..');
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [__filename], { env, windowsHide: true, stdio: 'inherit', timeout: 120000 });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const { createPrinterService } = require('../electron/printer.cjs');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const files = require('../electron/printer-files.cjs'), p = require('../electron/printer-protocol.cjs');
const service = createPrinterService({ timeoutMs: 1500 }), fonts = createFontRendererService();
const output = path.join(__dirname, 'output/printer-jobs'); fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(os.tmpdir(), 'glyph-printer-jobs-' + process.pid));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
let window, server, port, fault = '', latency = 0;
const checks = [], errors = [], sockets = new Set(), calls = [];
const original = fs.readFileSync(path.join(root, 'tests/fixtures/party/Party_6.ciff'));
const jobs = new Map([['Party_6.ciff', original], ['Второй.ciff', original]]);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const evaluate = code => window.webContents.executeJavaScript(code, true);
async function waitFor(code) { if (code === idle) await delay(350); for (let i = 0; i < 400; i++) { if (await evaluate(code)) return; await delay(25); } throw new Error('Timed out: ' + code); }
async function check(name, action) { await action(); checks.push(name); console.log('PASS ' + name); }
async function click(selector) { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await delay(70); }
async function pointerClick(selector, modifiers = []) {
  await ensureAddress(selector);
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
  const point = await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({ type: 'mouseMove', ...point, modifiers });
  window.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1, modifiers });
  window.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1, modifiers });
  await delay(90);
}
async function button(text) { if (text === 'Read') return click('.printerConfig__refresh'); await evaluate(`Array.from(document.querySelectorAll('.printerConfig button')).filter(b=>b.getClientRects().length && !b.closest('[inert]')).find(b=>b.textContent.trim()===${JSON.stringify(text)}||b.getAttribute('aria-label')===${JSON.stringify(text)}).click()`); await delay(70); }
async function ensureAddress(selector) { if(!selector.startsWith('#printerAddress'))return; await evaluate("if(document.querySelector('.printerConfig__endpointEdit').getAttribute('aria-expanded')!=='true')document.querySelector('.printerConfig__endpointEdit').click()");await waitFor("document.querySelector('#printerAddressPopover').matches(':popover-open') && !document.querySelector('#printerAddressPopover').inert"); }
async function saveAddress(){await evaluate("document.querySelector('#printerAddressPopover').requestSubmit()");await delay(50);await evaluate("document.querySelector('#printerAddressPopover').getAnimations().forEach(a=>a.finish())");}
async function input(selector, value) { await ensureAddress(selector); await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`); await delay(50); }

const idle = "!document.querySelector('.printerConfig .modal__close').disabled";
const writes = () => calls.filter(call => call.kind === 'write').length;
async function capture(name) { await delay(300); fs.writeFileSync(path.join(output, name + '.png'), (await window.webContents.capturePage()).toPNG()); }
async function openJobs() { await click('#btnPrinterConfig'); await button('Templates'); }
async function upload(name) {
  await evaluate(`(()=>{const e=document.querySelector('.printerJobs input[type=file]'),d=new DataTransfer();d.items.add(new File([new Uint8Array(${JSON.stringify([...original])})],${JSON.stringify(name)}));e.files=d.files;e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await waitFor(idle);
}

async function run() {
  server = tcp.createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
    const decoder = p.createFrameDecoder(), assembler = p.createMessageAssembler();
    const reply = (data, sequence) => {
      const frames = [];
      for (let offset = 0, packet = 0; offset < data.length; offset += 512, packet++) {
        const payload = data.subarray(offset, offset + 512);
        frames.push(p.encodeFrame({ payload, sequence, packet, flags: 16 | (offset === 0 ? 1 : 0) | (offset + payload.length === data.length ? 2 : 0) }));
      }
      setTimeout(() => { if (!socket.destroyed) socket.write(Buffer.concat(frames)); }, latency);
    };
    socket.on('data', data => {
      try { for (const frame of decoder.push(data)) {
        if (frame.flags & 12) continue; socket.write(p.encodeAck(frame, { protocolVersion: 4 }));
        const message = assembler.push(frame); if (!message) continue;
        const { type, body } = p.decodeMessage(message.payload), sequence = message.sequence;
        if (type === 0x5001) { reply(p.encodeMessage(0x5002, Buffer.from('010007000a00040000000000', 'hex')), sequence); continue; }
        if (type === 0x5032) {
          const fileType = body.readUInt16LE(0), name = files.readString(body, 2, true).value;
          calls.push({ kind: fileType === 7 ? 'list' : 'read', name });
          if (fault === 'list' && fileType === 7) { socket.destroy(); continue; }
          if (fileType === 7) reply(files.encodeFileTransfer('DirectoryListing.xml', Buffer.from('<Folder Name="">' + [...jobs].map(([name, bytes]) => `<File Name="${name}" Size="${bytes.length}"/>`).join('') + '</Folder>'), 4, 7), sequence);
          else reply(jobs.has(name) ? files.encodeFileTransfer(name, jobs.get(name), 4) : p.encodeMessage(0x5005), sequence);
        } else if (type === 0x5031) {
          assert.equal(body.readUInt16LE(0), 1);
          const name = files.readString(body, 2, true).value;
          calls.push({ kind: 'delete', name });
          if (fault === 'delete' || fault === 'delete:' + name) reply(p.encodeMessage(0x500d, Buffer.from([30, 0])), sequence);
          else { jobs.delete(name); reply(p.encodeMessage(0), sequence); }
        } else if (type === 0x5033) {
          const result = files.decodeFileTransfer(message.payload); calls.push({ kind: 'write', name: result.name });
          if (fault === 'write') reply(p.encodeMessage(0x500d, Buffer.from([30, 0])), sequence);
          else {
            const data = fault === 'normalize-write'
              ? Buffer.from('\ufeff' + files.decodeText(result.data).replace('</Header>', '<LastDownloaded>46328.75</LastDownloaded></Header>'), 'utf16le') : result.data;
            jobs.set(result.name, data); reply(p.encodeMessage(0), sequence);
          }
        } else if ([0x5012, 0x5112].includes(type)) {
          calls.push({kind:'configuration'});
          reply(p.encodeXmlMessage('<Params><Col id=""><Str id="Name" flags="7">Printer</Str></Col></Params>', { unicode: true, response: true }), sequence);
        } else throw new Error('Unexpected printer command ' + type.toString(16));
      } } catch (error) { errors.push(error.message); socket.destroy(); }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); port = server.address().port;
  for (const [channel, method] of [['list-jobs', 'listJobs'], ['download-job', 'downloadJob'], ['upload-job', 'uploadJob'], ['delete-job', 'deleteJob'], ['read-configuration', 'readConfiguration'], ['apply-changes', 'applyChanges']]) {
    ipcMain.handle('glyph:printer-' + channel, (event, request) => {
      assert.equal(event.senderFrame, event.sender.mainFrame);
      assert.equal(new URL(event.senderFrame.url).origin, 'null');
      assert.equal(request.host, '127.0.0.1'); assert.equal(request.port, port);
      return service[method](request);
    });
  }
  ipcMain.handle('glyph:list-fonts', () => createFontCatalogService().list());
  ipcMain.handle('glyph:render-font', (_event, request) => fonts.render(request));
  const versions = require('../electron/template-versions.cjs').createTemplateVersionStore(path.join(app.getPath('userData'), 'template-versions'));
  for (const method of ['list', 'get', 'save', 'rename', 'remove']) ipcMain.handle('glyph:versions-' + method, (_event, request) => versions[method](request));
  ipcMain.handle('glyph:get-log-info', () => null); ipcMain.handle('glyph:flush-logs', () => null); ipcMain.on('glyph:log', () => {});
  ipcMain.on('glyph:get-system-tick-count', event => { event.returnValue = Math.floor(os.uptime() * 1000) >>> 0; });
  protocol.handle('glyph', request => {
    const asset = path.resolve(root, 'dist', decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '') || 'index.html');
    assert.ok(asset.startsWith(path.join(root, 'dist') + path.sep)); return net.fetch(pathToFileURL(asset).toString());
  });
  window = new BrowserWindow({ show: false, width: 1440, height: 1000, webPreferences: { preload: path.join(root, 'electron/preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, offscreen: true, backgroundThrottling: false } });
  window.webContents.on('console-message', event => { if (event.level === 'error' || event.level === 3) errors.push(event.message); });
  await window.loadURL('glyph://app/index.html');
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready');
  window.webContents.debugger.attach('1.3'); await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await evaluate("setUiLanguage('en',{force:true});setUiTheme('light');loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',32,24),{markDirty:true})");
  await check('opening Templates does not read or write without an explicit action', async () => {
    await openJobs(); assert.equal(calls.length, 0);
    assert.equal(await evaluate("document.activeElement===document.querySelector('.printerConfig')"), true);
    assert.equal(await evaluate("!document.querySelector('#printerAddressPopover').matches(':popover-open')"),true);
    assert.equal(await evaluate("document.querySelector('.printerConfig__views').classList.contains('fieldFilter')"),true);
    window.webContents.sendInputEvent({type:'keyDown',keyCode:'Tab',modifiers:['shift']});
    window.webContents.sendInputEvent({type:'keyUp',keyCode:'Tab',modifiers:['shift']});await delay(70);
    assert.equal(await evaluate("document.querySelector('.printerConfig').contains(document.activeElement) && document.activeElement!==document.querySelector('#printerAddressHost')"), true);
    await pointerClick('#printerAddressHost');
    assert.equal(await evaluate("document.activeElement===document.querySelector('#printerAddressHost')"), true);
    await input('#printerAddressHost', '127.0.0.1'); await input('#printerAddressPort', String(port));
    await saveAddress();await evaluate("document.querySelector('#printerConnectionForm').requestSubmit()");
    await waitFor("document.querySelectorAll('.printerJobs tbody tr').length===2"); await waitFor(idle);
    assert.equal(await evaluate("document.activeElement===document.querySelector('#printerAddressHost')"), false);
    assert.equal(writes(), 0);
  });
  await check('idle template table uses the space of the removed hint and duplicate count', async () => {
    assert.equal(await evaluate("!!document.querySelector('.printerJobs__hint')"),false);
    assert.equal(await evaluate("document.querySelector('.printerJobs__status').hidden"),true);
    const height=await evaluate("(async()=>{const status=document.querySelector('.printerJobs__status'),table=document.querySelector('.printerJobs__table'),expanded=table.getBoundingClientRect().height;status.hidden=false;await new Promise(requestAnimationFrame);const reserved=table.getBoundingClientRect().height;status.hidden=true;return {expanded,reserved};})()");
    assert.ok(height.expanded-height.reserved>=30,JSON.stringify(height));
  });
  const previewBounds = () => evaluate("(()=>{const p=document.querySelector('.printerJobs__preview').getBoundingClientRect(),t=document.querySelector('.printerJobs__table').getBoundingClientRect();return {preview:{left:p.left,top:p.top,width:p.width,height:p.height},table:{left:t.left,top:t.top,width:t.width,height:t.height}}})()");
  let emptyPreviewBounds;
  await check('preview panel is present before selection and has the same stable height as the directory', async () => {
    await waitFor("document.querySelector('.printerJobs__previewEmpty').textContent.includes('Select a template')");
    assert.equal(await evaluate("document.querySelector('.printerJobs__previewActions button').disabled"),true);
    emptyPreviewBounds = await previewBounds();
    assert.equal(emptyPreviewBounds.preview.height,emptyPreviewBounds.table.height);
    assert.ok(emptyPreviewBounds.preview.width>200 && emptyPreviewBounds.table.width>200);
    await capture('preview-empty-light');
  });
  await check('selection previews the template without writes or tab changes; downloaded CIFF bytes are exact', async () => {
    const beforeWrites = writes(), tabsBefore = await evaluate('JSON.stringify(tabsState)'); await input('.printerJobs__toolbar input', 'Party');
    assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody tr').length"), 1);
    await click('.printerJobs tbody button'); await delay(400); await waitFor(idle);
    await waitFor("!!document.querySelector('.printerJobs__preview .templateInspection__sheet')");
    assert.deepEqual(await previewBounds(),emptyPreviewBounds);
    assert.equal(writes(), beforeWrites); assert.equal(await evaluate('JSON.stringify(tabsState)'), tabsBefore);
    const destination = path.join(output, 'downloaded.ciff');
    const saved = new Promise((resolve, reject) => window.webContents.session.once('will-download', (_event, item) => { item.setSavePath(destination); item.once('done', (_e, state) => state === 'completed' ? resolve() : reject(new Error(state))); }));
    await button('Save'); await saved; assert.deepEqual(fs.readFileSync(destination), original);
  });
  await check('directory refresh keeps the table and preview geometry stable without a loading footer in both languages', async () => {
    const temporaryNames=Array.from({length:36},(_,index)=>`Party refresh ${String(index).padStart(2,'0')}.ciff`);
    temporaryNames.forEach(name=>jobs.set(name,original));
    await button('Read');await waitFor(idle);
    await waitFor("document.querySelector('.printerJobs__preview').getAttribute('aria-busy')==='false'");
    await waitFor("document.querySelector('.printerJobs__preview .templateInspection__meta strong')?.textContent==='Party_6.ciff'");
    const snapshots=[], beforeWrites=writes();
    const snapshot=()=>evaluate(`(()=>{
      const nodes={window:'.printerConfig',table:'.printerJobs__table',preview:'.printerJobs__preview',receive:'.printerJobs__receive',send:'.printerJobs__send'};
      const rects=Object.fromEntries(Object.entries(nodes).map(([name,selector])=>{const r=document.querySelector(selector).getBoundingClientRect();return [name,{top:r.top,left:r.left,width:r.width,height:r.height}]}));
      const status=document.querySelector('.printerJobs__status'),table=document.querySelector('.printerJobs__table');
      const button=document.querySelector('.printerConfig__refresh'),icon=button.querySelector('.printerConfig__icon'),style=getComputedStyle(icon);
      return {rects,statusHidden:status.hidden,statusText:status.textContent,query:document.querySelector('.printerJobs__toolbar input').value,selected:Array.from(document.querySelectorAll('.printerJobs tbody tr.is-selected button')).map(node=>node.textContent),scrollTop:table.scrollTop,maxScroll:table.scrollHeight-table.clientHeight,refresh:{busy:button.getAttribute('aria-busy'),animation:style.animationName,transform:style.transform}};
    })()`);
    for(const language of ['en','ru']){
      await evaluate(`setUiLanguage(${JSON.stringify(language)},{force:true})`);await delay(250);
      await evaluate("document.querySelector('.printerJobs__table').scrollTop=120");
      const before=await snapshot();
      assert.ok(before.maxScroll>120&&before.scrollTop===120,JSON.stringify(before));
      assert.equal(before.statusHidden,true);
      latency=350;
      try{
        if(language==='ru')await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        await click('.printerConfig__refresh');
        await waitFor("document.querySelector('.printerConfig .modal__close').disabled");
        const during=await snapshot();
        assert.equal(during.statusHidden,true,language+' does not reserve loading status space');
        assert.ok(!/Получение списка шаблонов|Reading template directory/.test(during.statusText),during.statusText);
        assert.equal(during.refresh.busy,'true',language+' exposes refreshing state');
        if(language==='en'){
          assert.match(during.refresh.animation,/printerConfigRefreshSpin/);
          await delay(60);const rotated=await snapshot();
          assert.notEqual(rotated.refresh.transform,during.refresh.transform,'refresh icon rotates while directory is loading');
        }else assert.equal(during.refresh.animation,'none','reduced motion retains loading state without rotation');
        fs.writeFileSync(path.join(output,`directory-refresh-${language}.png`),(await window.webContents.capturePage()).toPNG());
        await waitFor(idle);
        const after=await snapshot();
        assert.equal(after.statusHidden,true);
        assert.equal(after.refresh.busy,'false');assert.equal(after.refresh.animation,'none','refresh animation stops when loading completes');
        for(const phase of [during,after]){
          assert.equal(phase.query,before.query,language+' keeps the search query');
          assert.deepEqual(phase.selected,before.selected,language+' keeps the selection');
          assert.ok(Math.abs(phase.scrollTop-before.scrollTop)<=1,language+' keeps the directory scroll');
          for(const [name,rect] of Object.entries(before.rects))for(const [key,value] of Object.entries(rect)){
            assert.ok(Math.abs(phase.rects[name][key]-value)<=1.5,`${language} ${name}.${key} shifts during refresh: ${JSON.stringify({before:before.rects[name],actual:phase.rects[name]})}`);
          }
        }
        snapshots.push({language,before,during,after});
      }finally{latency=0;await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});}
    }
    fs.writeFileSync(path.join(output,'refresh-layout-report.json'),JSON.stringify(snapshots,null,2));
    assert.equal(writes(),beforeWrites);
    temporaryNames.forEach(name=>jobs.delete(name));
    await evaluate("setUiLanguage('en',{force:true})");await button('Read');await waitFor(idle);
    await waitFor("document.querySelector('.printerJobs__preview .templateInspection__meta strong')?.textContent==='Party_6.ciff'");
  });
  await check('rapid preview selections keep the latest template, leave selection enabled and coalesce slow reads', async () => {
    jobs.set('Preview slow.ciff',original); await input('.printerJobs__toolbar input',''); await button('Read'); await waitFor(idle);
    await waitFor("document.querySelector('.printerJobs__preview').getAttribute('aria-busy')==='false'");
    const beforeWrites=writes(), beforeTabs=await evaluate('JSON.stringify(tabsState)'), before=calls.length;
    latency=100;
    await evaluate("Array.from(document.querySelectorAll('.printerJobs tbody button')).find(b=>b.textContent==='Preview slow.ciff').click()");
    await waitFor("document.querySelector('.printerJobs__preview').getAttribute('aria-busy')==='true'");
    for(let i=0;i<100&&!calls.slice(before).some(call=>call.kind==='read'&&call.name==='Preview slow.ciff');i++)await delay(20);
    assert.ok(calls.slice(before).some(call=>call.kind==='read'&&call.name==='Preview slow.ciff'));
    assert.equal(await evaluate("Array.from(document.querySelectorAll('.printerJobs tbody button')).some(b=>b.disabled)"),false);
    await evaluate("Array.from(document.querySelectorAll('.printerJobs tbody button')).find(b=>b.textContent==='Второй.ciff').click()");
    await evaluate("Array.from(document.querySelectorAll('.printerJobs tbody button')).find(b=>b.textContent==='Party_6.ciff').click()");
    await evaluate("Array.from(document.querySelectorAll('.printerJobs tbody button')).find(b=>b.textContent==='Второй.ciff').click()");
    await waitFor("document.querySelector('.printerJobs__preview .templateInspection__meta strong')?.textContent==='Второй.ciff'");
    await delay(200); latency=0;
    assert.equal(calls.slice(before).filter(call=>call.kind==='read'&&call.name==='Preview slow.ciff').length,1);
    assert.equal(calls.slice(before).filter(call=>call.kind==='read'&&call.name==='Второй.ciff').length,1);
    assert.equal(writes(),beforeWrites); assert.equal(await evaluate('JSON.stringify(tabsState)'),beforeTabs);
    await click('.printerJobs thead input');
    await waitFor("document.querySelector('.printerJobs__previewEmpty')?.textContent.includes('Select one template')");
    assert.equal(await evaluate("!!document.querySelector('.printerJobs__preview .templateInspection')"),false);
    jobs.delete('Preview slow.ciff'); await button('Read'); await waitFor(idle);
    await evaluate("Array.from(document.querySelectorAll('.printerJobs tbody button')).find(b=>b.textContent==='Party_6.ciff').click()");
    await waitFor("document.querySelector('.printerJobs__preview .templateInspection__meta strong')?.textContent==='Party_6.ciff'");
  });
  await check('preview changes animate and reduced motion disables the transition', async () => {
    await evaluate("Array.from(document.querySelectorAll('.printerJobs tbody button')).find(b=>b.textContent==='Второй.ciff').click()");
    await waitFor("document.querySelector('.printerJobs__previewContent').getAnimations().some(a=>a.playState==='running')");
    await waitFor("document.querySelector('.printerJobs__preview .templateInspection__meta strong')?.textContent==='Второй.ciff'");
    await delay(180);
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await evaluate("Array.from(document.querySelectorAll('.printerJobs tbody button')).find(b=>b.textContent==='Party_6.ciff').click()");
    await waitFor("document.querySelector('.printerJobs__preview .templateInspection__meta strong')?.textContent==='Party_6.ciff'");
    assert.equal(await evaluate("document.querySelector('.printerJobs__previewContent').getAnimations().some(a=>a.playState==='running')"),false);
    await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});
    await capture('preview-selected-light');
  });
  await check('opening a received template creates a tab and preserves the dirty local document', async () => {
    const before = await evaluate("({id:getActiveTemplateTab().id,dirty:getActiveTemplateTab().isDirty,fingerprint:createCurrentTemplateContentFingerprint(),tabs:tabsState.tabs.length})");
    await button('Open'); await waitFor("!document.querySelector('.printerConfig')");
    assert.equal(await evaluate('tabsState.tabs.length'), before.tabs + 1);
    assert.equal(await evaluate('getActiveTemplateTab().isDirty'), false);
    const old = await evaluate(`(()=>{const tab=tabsState.tabs.find(t=>t.id===${JSON.stringify(before.id)});return {dirty:tab.isDirty,fingerprint:tab.currentFingerprint}})()`);
    assert.equal(old.dirty, before.dirty);
    await evaluate(`switchTemplateTab(${JSON.stringify(before.id)})`);
    assert.equal(await evaluate('createCurrentTemplateContentFingerprint()'), before.fingerprint);
  });
  await check('sending the current document uses validated UTF-16 CIFF without marking the tab saved', async () => {
    await evaluate("getActiveTemplateTab().title='Current';renderTemplateTabs()");
    await openJobs();
    const proof = "JSON.stringify({id:getActiveTemplateTab().id,dirty:getActiveTemplateTab().isDirty,saved:getActiveTemplateTab().savedFingerprint,fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})";
    const before = await evaluate(proof);
    latency = 120;
    await button('Send current template');
    await waitFor("!!document.querySelector('.printerJobs__progress[data-running=true]')");
    const running = await evaluate(`(() => {
      const track = document.querySelector('.printerJobs__progress');
      const toolbar = document.querySelector('.printerJobs__toolbar').getBoundingClientRect();
      const bounds = track.getBoundingClientRect();
      return { left: bounds.left, right: bounds.right, start: toolbar.left, end: toolbar.right,
        completed: track.getAttribute('aria-valuenow'), animation: getComputedStyle(track.lastElementChild, '::before').animationName };
    })()`);
    assert.equal(running.completed, '0');
    assert.equal(running.animation, 'printerJobsProgress');
    assert.ok(Math.abs(running.left - running.start) < 1 && Math.abs(running.right - running.end) < 1, JSON.stringify(running));
    await waitFor(idle); latency = 0;
    assert.equal(await evaluate("document.querySelector('.printerJobs__status').hidden"), true);
    assert.equal(await evaluate("document.querySelector('.printerJobs__progress').getAttribute('aria-valuenow')"), '1');
    assert.match(await evaluate("document.querySelector('.printerJobs__batch').textContent"), /Done 1\/1.*Current\.ciff/);
    await capture('upload-progress-done');
    await delay(3650);
    assert.equal(await evaluate("document.querySelector('.printerJobs__batchReveal').getAttribute('aria-hidden')"), 'false');
    await waitFor("document.querySelector('.printerJobs__batchReveal').getAnimations().some(animation => animation.transitionProperty === 'grid-template-rows')");
    await waitFor("document.querySelector('.printerJobs__batchReveal[aria-hidden=true]').getBoundingClientRect().height === 0");
    assert.equal(jobs.get('Current.ciff').readUInt16LE(0), 0xfeff);
    assert.equal(await evaluate(proof), before);
    files.validateCiff(jobs.get('Current.ciff'));
    assert.ok((await versions.list()).some(version => version.name === 'Current.ciff' && version.reason === 'send'));
  });
  await check('dropdown sends the dirty background tab without switching tabs or mutating editor state', async () => {
    await evaluate("globalThis.printerActiveId=tabsState.activeTabId;globalThis.printerOtherId=tabsState.tabs.find(t=>t.id!==printerActiveId).id;switchTemplateTab(printerOtherId);state.fields[0].geom.x+=25;pushHistory();getActiveTemplateTab().title='Background template';switchTemplateTab(printerActiveId);persistTemplateTabsNow();renderTemplateTabs();globalThis.printerExpected=prepareTemplateTabForPrinter(printerOtherId);globalThis.printerLiveState=state");
    const proof='JSON.stringify({tabs:tabsState,state:snapshotState(),fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo,view:captureCurrentTemplateView()})';
    const before=await evaluate(proof), callsBefore=calls.length;
    await click('.printerJobs__templatesTrigger');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.printerJobs__templatesMenu button')).map(b=>b.title)"), ['Background template.ciff']);
    assert.equal(await evaluate("!!document.querySelector('.printerJobs__templatesMenu .printerJobs__unsaved')"),true);
    await capture('template-dropdown-light');
    window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
    await waitFor("!document.querySelector('.printerJobs__templatesMenu')"); assert.equal(calls.length,callsBefore);
    assert.equal(await evaluate("document.activeElement===document.querySelector('.printerJobs__templatesTrigger')"),true);
    await click('.printerJobs__templatesTrigger'); await click('.printerJobs__templatesMenu button');await waitFor(idle);
    const expected=Buffer.from(await evaluate('Array.from(printerExpected.data)'));
    assert.equal(files.compareCiffReadback(expected,jobs.get('Background template.ciff')).matches,true);
    assert.equal(await evaluate(proof),before);assert.equal(await evaluate('state===printerLiveState'),true);
    assert.equal(await evaluate("document.querySelector('.printerJobs__activeTemplate strong').textContent"),'Current.ciff');
    assert.equal(await evaluate("(()=>{const tab=tabsState.tabs.find(t=>t.id===printerOtherId),saved=tab.templateState.editorSnapshot;try{tab.templateState.editorSnapshot='{}';prepareTemplateTabForPrinter(tab.id);return false}catch(e){return state===printerLiveState&&!templateTabRestoreInProgress}finally{tab.templateState.editorSnapshot=saved}})()"),true);
    assert.equal(await evaluate(proof),before);
    const writesBefore=writes();
    assert.equal(await evaluate("(()=>{try{prepareTemplateTabForPrinter('closed-id')}catch(e){return state===printerLiveState&&e.message.includes('closed')}})()"),true);
    assert.equal(writes(),writesBefore);
    jobs.delete('Background template.ciff'); await button('Read');await waitFor(idle);
  });
  await check('file upload and read-only comparison preserve cancellation and fresh confirmation', async () => {
    await upload('FromDisk.ciff'); assert.deepEqual(jobs.get('FromDisk.ciff'), original);
    const before = writes(); await upload('FromDisk.ciff'); await waitFor("!!document.querySelector('.printerJobs [role=alertdialog]')");
    assert.equal(writes(), before); await button('Cancel'); assert.equal(writes(), before);
    await upload('FromDisk.ciff'); await waitFor("!!document.querySelector('.printerJobs [role=alertdialog]')");
    const originalState = await evaluate('JSON.stringify({tabs:tabsState.tabs,fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})');
    const readStart = calls.length, versionCount = (await versions.list()).length;
    const moved = files.decodeText(original).replace('<X>150</X>', '<X>350</X>');
    jobs.set('FromDisk.ciff', Buffer.from('\ufeff' + moved, 'utf16le'));
    await button('Differences');
    await waitFor("!!document.querySelector('.printerJobs__conflictComparison[open] .templateComparison__table')");
    assert.deepEqual(calls.slice(readStart), [{kind:'read',name:'FromDisk.ciff'}]);
    assert.equal((await versions.list()).length, versionCount);
    assert.equal(writes(), before);
    assert.equal(await evaluate("document.querySelector('.printerJobs__conflictComparison [role=status]').textContent"), 'The file on the printer has changed.');
    await button('Overlay');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.printerJobs__conflictComparison svg [data-field=Field00] rect.templateComparison__fieldOutline'), node => node.getAttribute('x'))"), ['3.5','1.5']);
    await capture('replace-comparison-overlay');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor("!document.querySelector('.printerJobs__conflictComparison') && document.activeElement.textContent==='Differences'");
    assert.equal(await evaluate('JSON.stringify({tabs:tabsState.tabs,fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})'), originalState);
    await button('Replace'); await waitFor(idle);
    assert.equal(writes(), before);
    assert.equal(await evaluate("!!document.querySelector('.printerJobs [role=alertdialog]')"), true);
    await button('Differences');
    await waitFor("!!document.querySelector('.printerJobs__conflictComparison[open] .templateComparison__table')");
    assert.equal(await evaluate("!!document.querySelector('.printerJobs__conflictComparison [role=status]')"), false);
    await click('.printerJobs__conflictComparison .modal__close');
    await button('Replace'); await waitFor(idle); await waitFor("!document.querySelector('.printerJobs [role=alertdialog]')");
    assert.equal(writes(), before + 1); assert.deepEqual(jobs.get('FromDisk.ciff'), original);
    assert.ok((await versions.list()).some(version => version.name === 'FromDisk.ciff' && version.reason === 'replace'));
  });
  await check('native storage refusal shows the printer error code without retrying or changing local documents', async () => {
    const before = await evaluate('JSON.stringify({tabs:tabsState.tabs,fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})');
    const beforeWrites = writes(), beforeReads = calls.filter(call => call.kind === 'read').length;
    fault = 'write';
    await upload('Rejected.ciff'); fault = '';
    assert.equal(jobs.has('Rejected.ciff'), false);
    assert.equal(writes(), beforeWrites + 1);
    assert.equal(calls.filter(call => call.kind === 'read').length, beforeReads);
    const status = await evaluate("document.querySelector('.printerJobs__previewNotice').textContent");
    assert.match(status, /rejected.*code 30/i); assert.doesNotMatch(status, /timed out|interrupted/i);
    assert.equal(await evaluate('JSON.stringify({tabs:tabsState.tabs,fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})'), before);
  });
  await check('printer CIFF normalization is recorded in the journal with no duplicate success status', async () => {
    const before = await evaluate('JSON.stringify({tabs:tabsState.tabs,fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})');
    const beforeWrites = writes(); fault = 'normalize-write';
    await upload('Normalized.ciff'); fault = '';
    assert.equal(writes(), beforeWrites + 1);
    assert.equal(jobs.get('Normalized.ciff').equals(original), false);
    assert.equal(files.compareCiffReadback(original, jobs.get('Normalized.ciff')).matches, true);
    assert.equal(await evaluate("document.querySelector('.printerJobs__status').hidden"), true);
    const entry = await evaluate(`JSON.parse(localStorage.getItem('glyphXml.printerActivity.v1')).findLast(item => item.action === 'upload' && item.name === 'Normalized.ciff')`);
    assert.equal(entry.status, 'success');
    assert.match(entry.detail, /reserialized CIFF metadata/i);
    assert.equal(await evaluate("!!document.querySelector('.printerJobs__previewNotice')"), false);
    assert.equal(await evaluate("Array.from(document.querySelectorAll('.printerJobs tbody button')).some(b=>b.textContent==='Normalized.ciff')"), true);
    assert.equal(await evaluate('JSON.stringify({tabs:tabsState.tabs,fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})'), before);
    jobs.delete('Normalized.ciff'); await button('Read'); await waitFor(idle);
  });
  await check('delete requires confirmation; Cancel and Escape never send a delete', async () => {
    await evaluate("Array.from(document.querySelectorAll('.printerJobs tbody button')).find(b=>b.textContent==='FromDisk.ciff').click()");
    const before = calls.filter(call => call.kind === 'delete').length;
    await button('Delete');
    assert.equal(await evaluate("document.querySelector('.printerJobs [role=alertdialog]').textContent.includes('FromDisk.ciff')"), true);
    assert.equal(await evaluate("document.activeElement.textContent"), 'Cancel');
    await capture('delete-confirmation');
    const bounds=await evaluate("(()=>{const a=document.querySelector('.printerJobs [role=alertdialog]').getBoundingClientRect(),p=document.querySelector('.printerConfig').getBoundingClientRect();return {width:a.width,height:a.height,parentWidth:p.width,parentHeight:p.height}})()");
    assert.ok(bounds.width<=480 && bounds.height<400 && bounds.width<bounds.parentWidth && bounds.height<bounds.parentHeight/2, JSON.stringify(bounds));
    await button('Cancel'); assert.ok(jobs.has('FromDisk.ciff'));
    await button('Delete');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor("!document.querySelector('.printerJobs [role=alertdialog]')");
    assert.equal(calls.filter(call => call.kind === 'delete').length, before);
  });
  await check('printer refusal retains the selected template and shows an error', async () => {
    fault = 'delete'; await button('Delete'); await click('.printerJobs [role=alertdialog] .btn--danger'); await waitFor(idle); fault = '';
    assert.ok(jobs.has('FromDisk.ciff'));
    assert.equal(await evaluate("!!document.querySelector('.printerJobs__previewNotice')"), true);
    assert.equal(await evaluate("document.querySelector('.printerJobs tbody button[aria-pressed=true]').textContent"), 'FromDisk.ciff');
  });
  await check('confirmed deletion verifies the refreshed list and preserves local tabs', async () => {
    const before = await evaluate('JSON.stringify({tabs:tabsState.tabs,fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})');
    await button('Delete'); latency = 100;
    await evaluate("const b=document.querySelector('.printerJobs [role=alertdialog] .btn--danger');b.click();b.click()");
    await waitFor("document.querySelector('.printerConfig .modal__close').disabled");
    assert.equal(await evaluate("document.querySelector('.printerJobs [role=alertdialog] .btn--danger').disabled"), true);
    await waitFor(idle); latency = 0;
    assert.equal(jobs.has('FromDisk.ciff'), false);
    assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody tr').length"), jobs.size);
    assert.equal(await evaluate("document.querySelector('.printerJobs__status').textContent.includes('deleted')"), true);
    assert.equal(calls.filter(call => call.kind === 'delete' && call.name === 'FromDisk.ciff').length, 2); // one refusal + one confirmed deletion
    assert.equal(await evaluate('JSON.stringify({tabs:tabsState.tabs,fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})'), before);
  });
  await check('busy transfer blocks duplicate actions; directory errors retain files and never retry', async () => {
    latency = 120;
    await evaluate("document.querySelector('#printerConnectionForm').requestSubmit();document.querySelector('#printerConnectionForm').requestSubmit()");
    await waitFor("document.querySelector('.printerConfig .modal__close').disabled");
    assert.equal(await evaluate("Array.from(document.querySelectorAll('.printerJobs button:not(.appSearchField__clear)')).filter(b=>b.getClientRects().length&&!b.closest('[inert]')).every(b=>b.disabled)"), true);
    await waitFor(idle); latency = 0;
    const before = writes(); fault = 'list'; await button('Read'); await waitFor(idle); fault = '';
    assert.ok(await evaluate("document.querySelector('.printerJobs__previewNotice').textContent.length>0"));
    assert.equal(await evaluate("document.querySelector('.printerConfig__refresh').getAttribute('aria-busy')"),'false');
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.printerConfig__refresh .printerConfig__icon')).animationName"),'none','refresh animation stops after a failed directory read');
    assert.equal(writes(), before); assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody tr').length"), jobs.size);
    await button('Read'); await waitFor(idle);
  });
  await check('configuration still opens after switching between views', async () => {
    const listReads=calls.filter(call=>call.kind==='list').length;
    await button('Settings');
    await evaluate("document.querySelector('#printerAddressHost').focus();document.querySelector('#printerConnectionForm').requestSubmit()");
    await waitFor("!!document.querySelector('.printerConfig__row')"); await waitFor(idle);
    assert.equal(calls.filter(call=>call.kind==='list').length,listReads+1);
    assert.equal(await evaluate("document.querySelector('.printerJobs').hidden"),true);
    const before=calls.length;await button('Templates');
    assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody tr').length"),jobs.size);
    assert.equal(calls.length,before);
    assert.equal(await evaluate("document.activeElement===document.querySelector('#printerAddressHost')"),false);
  });
  await check('settings read updates cached templates; tabs preserve the list, filter, selection, filename and scroll', async () => {
    for(let i=0;i<32;i++)jobs.set('Cached '+String(i).padStart(2,'0')+'.ciff',original);
    await button('Settings');
    const reads=calls.filter(call=>call.kind==='list').length;
    await button('Read');await waitFor(idle);
    assert.equal(calls.filter(call=>call.kind==='list').length,reads+1);
    const before=calls.length;await button('Templates');assert.equal(calls.length,before);
    await input('.printerJobs__toolbar input','Cached');await click('.printerJobs thead input');
    await evaluate("globalThis.jobsTableBefore=document.querySelector('.printerJobs__table');jobsTableBefore.scrollTop=160");
    await button('Settings');
    await input('#printerParamValue','Local draft');await button('Templates');
    assert.equal(await evaluate("document.querySelector('.printerJobs__table')===jobsTableBefore"),true);
    assert.equal(await evaluate("document.querySelector('.printerJobs__table').scrollTop"),160);
    assert.equal(await evaluate("document.querySelector('.printerJobs__toolbar input').value"),'Cached');
    assert.equal(await evaluate("document.querySelector('.printerJobs__activeTemplate strong').textContent"),'Current.ciff');
    assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody input:checked').length"),32);
    await button('Settings');assert.equal(await evaluate("document.querySelector('#printerParamValue').value"),'Local draft');
    await input('#printerParamValue','Printer');await button('Templates');
    await click('.printerJobs__receive .btn--danger');window.setContentSize(1100,560);
    await delay(180);
    const bounds=await evaluate("(()=>{const c=document.querySelector('.printerJobs__confirm').getBoundingClientRect(),a=document.querySelector('.printerJobs__confirm .modal__actions').getBoundingClientRect(),l=document.querySelector('.printerJobs__deleteList');return {top:c.top,bottom:c.bottom,width:c.width,height:innerHeight,actionsBottom:a.bottom,listScrollable:l.scrollHeight>l.clientHeight}})()");
    assert.ok(bounds.top>=0&&bounds.bottom<=bounds.height&&bounds.width<=480&&bounds.actionsBottom<=bounds.bottom&&bounds.listScrollable,JSON.stringify(bounds));
    await capture('compact-confirmation-long-list');await button('Cancel');window.setContentSize(1440,1000);
    for(let i=0;i<32;i++)jobs.delete('Cached '+String(i).padStart(2,'0')+'.ciff');
    await button('Read');await waitFor(idle);await input('.printerJobs__toolbar input','');
  });
  await check('failed template listing retains read settings and the previous cache; a later read clears the warning', async () => {
    const size=jobs.size;fault='list';await button('Settings');await button('Read');await waitFor(idle);fault='';
    assert.equal(await evaluate("!!document.querySelector('.printerConfig__row')"),true);
    assert.match(await evaluate("document.querySelector('.printerConfig__settingsError [role=alert]').textContent"),/Settings were read/);
    await input('#printerParamValue','Local draft');
    assert.equal(await evaluate("document.querySelector('.printerConfig__footerActions .btn--primary').disabled"),false);
    await input('#printerParamValue','Printer');
    const before=calls.length;await button('Templates');assert.equal(calls.length,before);
    assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody tr').length"),size);
    await button('Read');await waitFor(idle);await button('Settings');
    assert.equal(await evaluate("!!document.querySelector('.printerConfig__settingsError [role=alert]')"),false);
    await button('Templates');
  });
  await check('both printer search fields reuse left-panel icons, clear control and Escape behavior', async () => {
    const before=calls.length;
    for(const view of ['Templates','Settings']) {
      await button(view);
      const slot=view==='Templates'?'.printerJobs__toolbar .appSearchField':'.printerConfig__filters .appSearchField';
      await input(slot+' input',view==='Templates'?'Party':'Name');
      await evaluate(`document.querySelector(${JSON.stringify(slot+' input')}).focus()`);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(slot+' button')}).hidden`),false);
      const common=await evaluate(`(()=>{const s=document.querySelector(${JSON.stringify(slot)}),r=document.querySelector('#leftPanelSearch'),c=r.querySelector('button'),old=c.hidden;c.hidden=false;
        const style=(e,keys)=>{const x=getComputedStyle(e);return Object.fromEntries(keys.map(k=>[k,x[k]]))};
        const keys=['width','height','padding','borderRadius','borderTopWidth','color'];
        const cancelHidden=Array.from(document.styleSheets).some(sheet=>Array.from(sheet.cssRules).some(rule=>rule.selectorText?.includes('.appSearchField input::-webkit-search-cancel-button')&&rule.style.display==='none'));
        const result={clear:style(s.querySelector('button'),keys),reference:style(c,keys),icon:s.querySelector('.panelSearchIcon').getAttribute('src'),referenceIcon:r.querySelector('.panelSearchIcon').getAttribute('src'),clearIcon:s.querySelector('button img').getAttribute('src'),referenceClear:r.querySelector('button img').getAttribute('src'),cancelHidden};c.hidden=old;return result})()`);
      assert.deepEqual(common.clear,common.reference);assert.equal(common.icon,common.referenceIcon);assert.equal(common.clearIcon,common.referenceClear);assert.equal(common.cancelHidden,true);
      await capture('search-'+view.toLowerCase());
      await click(slot+' button');assert.equal(await evaluate(`document.querySelector(${JSON.stringify(slot+' input')}).value`),'');
      assert.equal(await evaluate(`document.activeElement===document.querySelector(${JSON.stringify(slot+' input')})`),true);
      await input(slot+' input','x');await evaluate(`document.querySelector(${JSON.stringify(slot+' input')}).focus()`);
      window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});await delay(70);
      assert.equal(await evaluate(`document.querySelector(${JSON.stringify(slot+' input')}).value`),'');
      assert.equal(await evaluate("!!document.querySelector('.printerConfig')"),true);
    }
    assert.equal(calls.length,before);await button('Templates');
  });
  await check('closing retains the directory and switching endpoints restores only the matching cache', async () => {
    const before=calls.length;await click('.printerConfig .modal__close');await openJobs();
    assert.equal(calls.length,before);assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody tr').length"),jobs.size);
    assert.equal(await evaluate("document.activeElement===document.querySelector('#printerAddressHost')"),false);
    await input('#printerAddressHost','127.0.0.2');await saveAddress();
    assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody tr').length"),0);
    await input('#printerAddressHost','127.0.0.1');await saveAddress();
    assert.equal(calls.length,before);assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody tr').length"),jobs.size);
    await button('Read');await waitFor(idle);
  });
  await check('Shift + real left-click selects, shrinks and reverses a visible range without network commands', async () => {
    for (const suffix of ['A', 'B', 'C', 'D', 'E']) jobs.set('Range ' + suffix + '.ciff', original);
    await button('Read'); await waitFor(idle); await input('.printerJobs__toolbar input', 'Range');
    const before = calls.length;
    const names = () => evaluate("Array.from(document.querySelectorAll('.printerJobs tbody input:checked')).map(e=>e.closest('tr').querySelector('button').textContent)");
    await pointerClick('.printerJobs tbody tr:nth-child(2) button');
    await pointerClick('.printerJobs tbody tr:nth-child(5) button', ['shift']);
    assert.deepEqual(await names(), ['Range B.ciff', 'Range C.ciff', 'Range D.ciff', 'Range E.ciff']);
    await pointerClick('.printerJobs tbody tr:nth-child(3) button', ['shift']);
    assert.deepEqual(await names(), ['Range B.ciff', 'Range C.ciff']);
    await pointerClick('.printerJobs tbody tr:first-child button', ['shift']);
    assert.deepEqual(await names(), ['Range A.ciff', 'Range B.ciff']);
    await pointerClick('.printerJobs tbody tr:nth-child(4) button');
    assert.deepEqual(await names(), ['Range D.ciff']);
    assert.equal(calls.length, before);
  });
  await check('Shift also works on styled checkboxes; Space keeps checkbox keyboard control', async () => {
    const names = () => evaluate("Array.from(document.querySelectorAll('.printerJobs tbody input:checked')).map(e=>e.closest('tr').querySelector('button').textContent)");
    await pointerClick('.printerJobs tbody tr:first-child input');
    await pointerClick('.printerJobs tbody tr:nth-child(4) input', ['shift']);
    assert.deepEqual(await names(), ['Range A.ciff', 'Range B.ciff', 'Range C.ciff', 'Range D.ciff']);
    await pointerClick('.printerJobs tbody tr:nth-child(2) input', ['shift']);
    assert.deepEqual(await names(), ['Range A.ciff', 'Range B.ciff']);
    await evaluate("document.querySelector('.printerJobs tbody tr:nth-child(5) input').focus()");
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' }); await delay(90);
    assert.deepEqual(await names(), ['Range A.ciff', 'Range B.ciff', 'Range E.ciff']);
    await pointerClick('.printerJobs tbody tr:nth-child(3) button', ['shift']);
    assert.deepEqual(await names(), ['Range C.ciff', 'Range D.ciff', 'Range E.ciff']);
    assert.equal(await evaluate("document.querySelector('.printerJobs thead input').indeterminate"), true);
  });
  await check('filtered Shift ranges keep hidden marks and safely reset missing anchors', async () => {
    await input('.printerJobs__toolbar input', '');
    await pointerClick('.printerJobs tbody tr:first-child input'); // Party_6, outside the Range filter
    await input('.printerJobs__toolbar input', 'Range');
    await pointerClick('.printerJobs tbody tr:first-child button', ['shift']); // hidden anchor: add the clicked row
    await pointerClick('.printerJobs tbody tr:nth-child(3) button', ['shift']);
    await input('.printerJobs__toolbar input', '');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.printerJobs tbody input:checked')).map(e=>e.closest('tr').querySelector('button').textContent)"), ['Party_6.ciff', 'Range A.ciff', 'Range B.ciff', 'Range C.ciff']);
    await input('.printerJobs__toolbar input', 'Range');
    await pointerClick('.printerJobs tbody tr:nth-child(3) button'); // anchor C disappears on refresh
    jobs.delete('Range C.ciff'); await button('Read'); await waitFor(idle);
    await pointerClick('.printerJobs tbody tr:last-child button', ['shift']);
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.printerJobs tbody input:checked')).map(e=>e.closest('tr').querySelector('button').textContent)"), ['Range E.ciff']);
    for (const suffix of ['A', 'B', 'D', 'E']) jobs.delete('Range ' + suffix + '.ciff');
    await button('Read'); await waitFor(idle); await input('.printerJobs__toolbar input', '');
  });
  await check('multiple checkboxes and select-all affect matching rows, preserve hidden selections and remain local', async () => {
    for (const name of ['Batch A.ciff', 'Batch B.ciff', 'Batch C.ciff']) jobs.set(name, original);
    await button('Read'); await waitFor(idle);
    const before = calls.length;
    await input('.printerJobs__toolbar input', 'Batch'); await click('.printerJobs thead input[type=checkbox]');
    assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody input:checked').length"), 3);
    assert.equal(await evaluate("document.querySelector('.printerJobs__receive .btn--danger').textContent"), 'Delete');
    assert.equal(await evaluate("document.querySelector('.printerJobs__receive .btn--tonal').disabled"), true);
    assert.equal(await evaluate("document.querySelectorAll('.printerJobs__receive .btn--tonal')[1].disabled"), false);
    await input('.printerJobs__toolbar input', 'Batch A.'); await click('.printerJobs thead input');
    assert.equal(await evaluate("document.querySelector('[data-selection-label]').textContent"), 'Selected: 2');
    await input('.printerJobs__toolbar input', 'Batch');
    assert.equal(await evaluate("document.querySelector('.printerJobs thead input').indeterminate"), true);
    await click('.printerJobs thead input'); assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody input:checked').length"), 3);
    assert.equal(calls.length, before);
  });
  await check('bulk confirmation lists every selected file even when search hides them; Cancel and Escape send nothing', async () => {
    await input('.printerJobs__toolbar input', 'Batch A.');
    const before = calls.filter(call => call.kind === 'delete').length;
    await click('.printerJobs__receive .btn--danger');
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.printerJobs__deleteList li')).map(e=>e.textContent)"), ['Batch A.ciff', 'Batch B.ciff', 'Batch C.ciff']);
    await capture('bulk-delete-confirmation');
    window.setContentSize(360, 950); await evaluate("setUiTheme('dark')"); await capture('bulk-delete-confirmation-360-dark');
    await button('Cancel'); assert.equal(calls.filter(call => call.kind === 'delete').length, before);
    window.setContentSize(1440, 1000); await evaluate("setUiTheme('light')");
    await click('.printerJobs__receive .btn--danger');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor("!document.querySelector('.printerJobs [role=alertdialog]')");
    assert.equal(calls.filter(call => call.kind === 'delete').length, before);
    assert.equal(await evaluate("document.querySelector('[data-selection-label]').textContent"), 'Selected: 3');
  });
  await check('bulk deletion stops on the first refusal, reports partial results and retains unprocessed selections', async () => {
    const before = calls.filter(call => call.kind === 'delete').length;
    fault = 'delete:Batch B.ciff';
    await click('.printerJobs__receive .btn--danger'); await click('.printerJobs [role=alertdialog] .btn--danger'); await waitFor(idle); fault = '';
    assert.deepEqual(calls.filter(call => call.kind === 'delete').slice(before).map(call => call.name), ['Batch A.ciff', 'Batch B.ciff']);
    assert.equal(jobs.has('Batch A.ciff'), false); assert.ok(jobs.has('Batch B.ciff') && jobs.has('Batch C.ciff'));
    assert.match(await evaluate("document.querySelector('.printerJobs__previewNotice').textContent"), /Deleted: 1\/3.*Batch B\.ciff/);
    await input('.printerJobs__toolbar input', 'Batch');
    assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody input:checked').length"), 2);
    assert.equal(await evaluate("document.querySelector('[data-selection-label]').textContent"), 'Selected: 2');
  });
  await check('remaining selected files delete once each, busy blocks duplicates, and local documents survive', async () => {
    const proof = 'JSON.stringify({tabs:tabsState.tabs,fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})';
    const local = await evaluate(proof), before = calls.filter(call => call.kind === 'delete').length;
    latency = 80; await click('.printerJobs__receive .btn--danger');
    await evaluate("const confirm=document.querySelector('.printerJobs [role=alertdialog] .btn--danger');confirm.click();confirm.click()");
    await waitFor("document.querySelector('.printerConfig .modal__close').disabled");
    assert.equal(await evaluate("Array.from(document.querySelectorAll('.printerJobs input[type=checkbox]')).every(e=>e.disabled)"), true);
    await waitFor(idle); latency = 0;
    assert.deepEqual(calls.filter(call => call.kind === 'delete').slice(before).map(call => call.name), ['Batch B.ciff', 'Batch C.ciff']);
    assert.match(await evaluate("document.querySelector('.printerJobs__status').textContent"), /Deleted: 2\/2/);
    assert.equal(await evaluate("document.querySelector('.printerJobs__receive .btn--danger').disabled"), true);
    assert.equal(await evaluate(proof), local);
    assert.ok(jobs.has('Party_6.ciff') && jobs.has('Второй.ciff'));
    await input('.printerJobs__toolbar input', '');
  });
  await check('fresh directory removes vanished selections and row click restores single-file actions', async () => {
    await click('.printerJobs thead input');
    jobs.delete('Current.ciff'); await button('Read'); await waitFor(idle);
    assert.equal(await evaluate("document.querySelector('[data-selection-label]').textContent"), 'Selected: 2');
    await click('.printerJobs tbody button');
    assert.equal(await evaluate("document.querySelectorAll('.printerJobs tbody input:checked').length"), 1);
    assert.equal(await evaluate("Array.from(document.querySelectorAll('.printerJobs__receive .btn--tonal:not(.btn--danger)')).every(b=>!b.disabled)"), true);
  });
  const queueFiles = async names => evaluate(`(()=>{const input=document.querySelector('.printerJobs input[type=file]'),dt=new DataTransfer();for(const name of ${JSON.stringify(names)})dt.items.add(new File([new Uint8Array(${JSON.stringify([...original])})],name));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await check('multiple disk files send sequentially and each confirmed result is retained', async () => {
    const before = writes(); await queueFiles(['Queue A.ciff', 'Queue B.ciff']); await waitFor(idle);
    assert.deepEqual(calls.filter(call => call.kind === 'write').slice(before).map(call => call.name), ['Queue A.ciff', 'Queue B.ciff']);
    assert.equal(await evaluate("document.querySelector('.printerJobs__batch').textContent.includes('2/2')"), true);
    assert.equal(await evaluate("document.querySelectorAll('.printerJobs__outcomes li').length"), 2);
  });
  await check('a queue pauses on a conflict; Skip leaves the existing file and continues once', async () => {
    const before = writes(); await queueFiles(['Queue A.ciff', 'Queue C.ciff']);
    await waitFor("!!document.querySelector('.printerJobs [role=alertdialog]')"); assert.equal(writes(), before);
    await evaluate("setUiLanguage('ru',{force:true})");
    await waitFor("Array.from(document.querySelectorAll('.printerJobs__confirm .modal__actions button')).some(button => button.textContent === 'Отличия')");
    assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('.printerJobs__confirm .modal__actions button'), button => button.textContent)"), ['Отмена', 'Отличия', 'Пропустить', 'Заменить']);
    await capture('replace-actions-ru');
    await button('Пропустить'); await waitFor(idle);
    await evaluate("setUiLanguage('en',{force:true})");
    assert.deepEqual(calls.filter(call => call.kind === 'write').slice(before).map(call => call.name), ['Queue C.ciff']);
    assert.deepEqual(jobs.get('Queue A.ciff'), original);
  });
  await check('a rejected file stops the queue without retrying or starting the next upload', async () => {
    const before = writes(); fault = 'write'; await queueFiles(['Queue rejected.ciff', 'Queue not started.ciff']); await waitFor(idle); fault = '';
    assert.deepEqual(calls.filter(call => call.kind === 'write').slice(before).map(call => call.name), ['Queue rejected.ciff']);
    assert.equal(jobs.has('Queue not started.ciff'), false);
    assert.equal(await evaluate("!!document.querySelector('.printerJobs__previewNotice')"), true);
  });
  await check('Stop finishes the current transfer and never starts the remaining queued file', async () => {
    const before = writes(); latency = 100;
    await queueFiles(['Stop A.ciff', 'Stop B.ciff']);
    await waitFor("!!document.querySelector('.printerJobs__batch button')");
    await click('.printerJobs__batch button'); await waitFor(idle); latency = 0;
    assert.ok(writes() <= before + 1); assert.equal(jobs.has('Stop B.ciff'), false);
    assert.equal(await evaluate("document.querySelector('.printerJobs__batch').textContent.includes('Stopped')"), true);
  });
  let selectedArchive, fullArchive;
  const saveArchive = async (filename, action) => {
    const destination = path.join(output, filename);
    const saved = new Promise((resolve, reject) => window.webContents.session.once('will-download', (_event, item) => { item.setSavePath(destination); item.once('done', (_e, state) => state === 'completed' ? resolve() : reject(new Error(state))); }));
    await action(); await saved; await waitFor(idle); return fs.readFileSync(destination);
  };
  await check('Save with several selected templates creates a ZIP with exact bytes and manifest', async () => {
    await input('.printerJobs__toolbar input', 'Queue'); await click('.printerJobs tbody button'); await click('.printerJobs thead input');
    const before = writes(); selectedArchive = await saveArchive('selected-templates.zip', () => button('Save'));
    const zip = await require('unzipper').Open.buffer(selectedArchive), names = zip.files.map(file => file.path);
    assert.ok(names.includes('manifest.json')); assert.equal(names.includes('configuration.xml'), false);
    for (const file of zip.files.filter(file => file.path.startsWith('jobs/'))) assert.deepEqual(await file.buffer(), original);
    assert.equal(zip.files.filter(file => file.path.startsWith('jobs/')).length, 3); assert.equal(writes(), before);
  });
  await check('full backup includes settings and all templates, without writes', async () => {
    const before = writes();
    fullArchive = await saveArchive('printer-backup.zip', async () => { await click('.printerConfig__fileMenu summary'); await button('Create backup'); });
    const zip = await require('unzipper').Open.buffer(fullArchive);
    assert.ok(zip.files.some(file => file.path === 'configuration.xml'));
    assert.equal(zip.files.filter(file => file.path.startsWith('jobs/')).length, jobs.size);
    const manifest = JSON.parse((await zip.files.find(file => file.path === 'manifest.json').buffer()).toString());
    assert.equal(manifest.endpoint.host, '127.0.0.1'); assert.equal(manifest.endpoint.port, port); assert.equal(writes(), before);
  });
  const importArchive = async data => evaluate(`(()=>{const input=document.querySelector('.printerJobs input[accept=".zip"]'),dt=new DataTransfer();dt.items.add(new File([new Uint8Array(${JSON.stringify([...data])})],'backup.zip'));input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await check('restore validates the archive and lets the user choose templates before any writes', async () => {
    const before = writes(); await importArchive(selectedArchive); await waitFor(idle);
    assert.equal(await evaluate("document.querySelectorAll('.printerJobs__restoreList input:checked').length"), 4);
    assert.equal(writes(), before); await button('Cancel'); assert.equal(writes(), before);
    const corrupted = Buffer.from(selectedArchive); corrupted[0] = 0;
    await importArchive(corrupted); await waitFor(idle);
    assert.equal(await evaluate("!!document.querySelector('.printerJobs__restoreList')"), false);
    assert.equal(writes(), before);
  });
  await check('archive restore uses the common dialog controls and checkbox style in both languages and themes', async () => {
    const before = writes();
    for (const width of [1200, 360]) for (const theme of ['light', 'dark']) for (const language of ['ru', 'en']) {
      window.setContentSize(width, 900);
      window.webContents.sendInputEvent({type:'mouseMove',x:0,y:0});
      await evaluate(`setUiTheme(${JSON.stringify(theme)});setUiLanguage(${JSON.stringify(language)},{force:true})`);
      await delay(350); await waitFor(idle);
      const reference = await evaluate("(()=>{const e=document.querySelector('.printerJobs__sendActions > button:first-child'),s=getComputedStyle(e);return {radius:s.borderTopLeftRadius,border:s.borderTopWidth,font:s.fontFamily,fontSize:s.fontSize,background:s.backgroundColor,color:s.color}})()");
      await importArchive(fullArchive); await waitFor(idle); await delay(200);
      const styles = await evaluate(`(()=>{
        const card=document.querySelector('.printerJobs__confirm'),r=card.getBoundingClientRect(),primary=card.querySelector('.btn--primary'),reference=document.querySelector('.printerJobs__sendActions > button:first-child');
        const style=e=>{const s=getComputedStyle(e);return {radius:s.borderTopLeftRadius,border:s.borderTopWidth,font:s.fontFamily,fontSize:s.fontSize,background:s.backgroundColor,color:s.color}};
        const boxes=[...card.querySelectorAll('input[type=checkbox]')].map(style), boxReference=style(document.querySelector('.printerJobs tbody input'));
        return {overflow:card.scrollWidth-card.clientWidth,left:r.left,right:r.right,bottom:r.bottom,w:innerWidth,h:innerHeight,primary:style(primary),reference:style(reference),boxes,boxReference,
          buttonsFit:[...card.querySelectorAll('.modal__actions button')].every(b=>{const v=b.getBoundingClientRect();return v.left>=r.left&&v.right<=r.right&&v.bottom<=r.bottom})};
      })()`);
      const context = `${width}/${theme}/${language}`;
      assert.ok(styles.left>=0&&styles.right<=styles.w&&styles.bottom<=styles.h&&styles.overflow===0&&styles.buttonsFit,context+' '+JSON.stringify(styles));
      assert.deepEqual(styles.primary,reference,context+' primary button');
      for(const box of styles.boxes) { assert.equal(box.radius,styles.boxReference.radius,context+' checkbox radius'); assert.equal(box.border,styles.boxReference.border,context+' checkbox border'); }
      fs.writeFileSync(path.join(output,`archive-restore-${width}-${theme}-${language}.png`),(await window.webContents.capturePage()).toPNG());
      await click('.printerJobs__confirm .btn--text'); await waitFor('!document.querySelector(".printerJobs__confirm")');
      assert.equal(writes(),before);
    }
    window.setContentSize(1200,950); await evaluate("setUiTheme('light');setUiLanguage('en',{force:true})");
  });
  await check('restoring one checked template leaves unselected templates untouched', async () => {
    const before = writes(); jobs.delete('Queue B.ciff'); await importArchive(selectedArchive); await waitFor(idle);
    await evaluate("(()=>{const rows=document.querySelectorAll('.printerJobs__restoreList label');rows[0].querySelector('input').click();Array.from(rows).find(row=>row.textContent==='Queue B.ciff').querySelector('input').click()})()");
    await click('.printerJobs__confirm .btn--primary'); await waitFor(idle);
    assert.deepEqual(calls.filter(call => call.kind === 'write').slice(before).map(call => call.name), ['Queue B.ciff']);
    assert.deepEqual(jobs.get('Queue B.ciff'), original);
  });
  await check('settings restore opens a local copy for review and never applies automatically', async () => {
    const before = writes(); await importArchive(fullArchive); await waitFor(idle);
    await evaluate("(()=>{const inputs=document.querySelectorAll('.printerJobs__restoreList input');inputs[1].click();inputs[0].click()})()");
    await click('.printerJobs__confirm .btn--primary'); await waitFor(idle);
    assert.equal(writes(), before);
    await button('Templates');
    for (const name of ['Queue A.ciff','Queue B.ciff','Queue C.ciff','Stop A.ciff']) jobs.delete(name);
    await button('Read'); await waitFor(idle); await input('.printerJobs__toolbar input', ''); await click('.printerJobs tbody button');
  });
  await check('selected printer preview compares locally and template checks toggle without moving the window', async () => {
    await waitFor(idle); await waitFor('!!document.querySelector(".printerJobs__preview .templateInspection__sheet")');
    // Let the previous transfer's progress collapse before measuring the layout.
    await waitFor("(document.querySelector('.printerJobs__batchReveal')?.getBoundingClientRect().height ?? 0) === 0");
    const proof='JSON.stringify({tabs:tabsState.tabs,fingerprint:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})';
    const before = await evaluate(proof), count = writes(), network = calls.length;
    await button('Compare with current'); await waitFor('!!document.querySelector(".printerJobs__preview .templateComparison")');
    assert.equal(await evaluate(proof), before); assert.equal(writes(), count);
    await button('Preview'); await delay(300);
    const snapshots=[];
    const geometry=()=>evaluate("(()=>{const rect=e=>{const r=e.getBoundingClientRect();return {top:r.top,left:r.left,width:r.width,height:r.height}};return Object.fromEntries([['window','.printerConfig'],['directory','.printerJobs__table'],['preview','.printerJobs__preview'],['receive','.printerJobs__receive'],['send','.printerJobs__send']].map(([key,selector])=>[key,rect(document.querySelector(selector))]));})()");
    const stable=(baseline,actual,label)=>{for(const area of Object.keys(baseline))for(const property of Object.keys(baseline[area]))assert.ok(Math.abs(baseline[area][property]-actual[area][property])<1,label+' '+area+'/'+property+' '+JSON.stringify({baseline:baseline[area],actual:actual[area]}));};
    for(const width of [1440,360])for(const language of ['en','ru']){
      const theme=width===360?'dark':'light';window.setContentSize(width,950);
      await evaluate(`setUiLanguage(${JSON.stringify(language)},{force:true});setUiTheme(${JSON.stringify(theme)});document.querySelector('.printerJobs__checkTrigger').scrollIntoView({block:'nearest'});`);await delay(300);
      const baseline=await geometry(), label=width+'/'+theme+'/'+language;
      await click('.printerJobs__checkTrigger');await waitFor("document.querySelector('#printerTemplateCheckPopover').matches(':popover-open')");await delay(200);
      const opened=await geometry();stable(baseline,opened,label+' opening');
      const popover=await evaluate("(()=>{const e=document.querySelector('#printerTemplateCheckPopover'),r=e.getBoundingClientRect(),s=getComputedStyle(e);return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight,text:e.textContent,expanded:document.querySelector('.printerJobs__checkTrigger').getAttribute('aria-expanded'),role:e.getAttribute('role'),radius:s.borderTopLeftRadius,expectedRadius:getComputedStyle(document.querySelector('.printerConfig')).getPropertyValue('--app-radius-s').trim()}})()");
      assert.ok(popover.left>=0&&popover.right<=popover.width+.5&&popover.top>=0&&popover.bottom<=popover.height+.5,label+' '+JSON.stringify(popover));
      assert.equal(popover.expanded,'true');assert.equal(popover.role,'dialog');
      assert.match(popover.text,language==='ru'?/Размеры, поля и DataMatrix перед отправкой/:/Dimensions, fields and DataMatrix before sending/);
      assert.match(popover.text,language==='ru'?/Проверка шаблона/:/Template check/);
      await capture('template-check-'+width+'-'+language);
      await click('.printerJobs__checkTrigger');await waitFor("!document.querySelector('#printerTemplateCheckPopover').matches(':popover-open')");
      const closed=await geometry();stable(baseline,closed,label+' repeated click');
      assert.equal(await evaluate("document.querySelector('.printerJobs__checkTrigger').getAttribute('aria-expanded')"),'false');
      await click('.printerJobs__checkTrigger');await waitFor("document.querySelector('#printerTemplateCheckPopover').matches(':popover-open')");
      window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
      await waitFor("!document.querySelector('#printerTemplateCheckPopover').matches(':popover-open')");
      assert.equal(await evaluate("document.activeElement===document.querySelector('.printerJobs__checkTrigger')"),true);
      stable(baseline,await geometry(),label+' Escape');
      await click('.printerJobs__checkTrigger');await waitFor("document.querySelector('#printerTemplateCheckPopover').matches(':popover-open')");
      await evaluate("document.querySelector('.printerJobs__toolbar').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))");
      await waitFor("!document.querySelector('#printerTemplateCheckPopover').matches(':popover-open')");stable(baseline,await geometry(),label+' outside click');
      assert.equal(await evaluate(proof),before);assert.equal(calls.length,network);assert.equal(writes(),count);
      snapshots.push({width,theme,language,baseline,opened,closed,popover});
    }
    fs.writeFileSync(path.join(output,'check-popover-report.json'),JSON.stringify(snapshots,null,2));
    window.setContentSize(1440,1000);await evaluate("setUiLanguage('en',{force:true});setUiTheme('light')");await delay(300);
  });
  await check('preflight blocks invalid uploads and shows errors and warnings without a snapshot or network write', async () => {
    const count = writes(), versions = (await evaluate('glyphVersions.list()')).length;
    const xml = original[0] === 0xff ? original.toString('utf16le') : original.toString('utf8');
    const invalid = Buffer.from(xml.replace(/<MaxImageWidth>\d+<\/MaxImageWidth>/, '<MaxImageWidth>999999</MaxImageWidth>'), original[0] === 0xff ? 'utf16le' : 'utf8');
    await evaluate(`(()=>{const e=document.querySelector('.printerJobs input[type=file]'),d=new DataTransfer();d.items.add(new File([new Uint8Array(${JSON.stringify([...invalid])})],'Invalid.ciff'));e.files=d.files;e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await waitFor(idle); assert.equal(writes(), count);
    assert.equal((await evaluate('glyphVersions.list()')).length, versions);
    await waitFor("document.querySelector('#printerTemplateCheckPopover').matches(':popover-open')");
    assert.ok(await evaluate('!!document.querySelector("#printerTemplateCheckPopover .templateChecks__error")'));
    assert.ok(await evaluate('!!document.querySelector("#printerTemplateCheckPopover .templateChecks__warning")'));
    assert.equal(await evaluate('!!document.querySelector("#printerTemplateCheckPopover .templateChecks__issue")'), false);
    assert.match(await evaluate("document.querySelector('#printerTemplateCheckPopover').textContent"),/Invalid.ciff/);
    await capture('template-check-preflight-error');
    await click('.printerJobs__checkTrigger');await waitFor("!document.querySelector('#printerTemplateCheckPopover').matches(':popover-open')");
  });
  await check('Delete uses the same filled surface and hover as Open/Save, red text, and neutral disabled state', async () => {
    await delay(400); await waitFor(idle); await delay(200);
    const style = selector => evaluate(`(()=>{const s=getComputedStyle(document.querySelector(${JSON.stringify(selector)}));return {background:s.backgroundColor,color:s.color,radius:s.borderRadius,padding:s.padding,minHeight:s.minHeight,font:s.font}})()`);
    const del = '.printerJobs__receive .btn--danger', open = '.printerJobs__receive button:not(.btn--danger)';
    window.webContents.sendInputEvent({type:'mouseMove',x:0,y:0}); await delay(180);
    const normal = await style(del), reference = await style(open);
    const {color: red, ...geometry} = normal, {color: neutral, ...referenceGeometry} = reference;
    assert.deepEqual(geometry, referenceGeometry); assert.notEqual(red, neutral); assert.notEqual(normal.background, 'rgba(0, 0, 0, 0)');
    let deleteHoverBackground;
    for (const selector of [del, open]) {
      const point=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
      window.webContents.sendInputEvent({type:'mouseMove',...point}); await delay(200);
      if(selector===del) { const hover=await style(del); assert.equal(hover.color, red); deleteHoverBackground=hover.background; }
      else assert.equal((await style(open)).background, deleteHoverBackground);
    }
    await click('.printerJobs tbody input');
    await delay(200); // Compare the settled disabled state after the shared 160ms transition.
    const disabledDelete=await style(del), disabledOpen=await style(open);
    assert.deepEqual(disabledDelete, disabledOpen);
    await click('.printerJobs tbody input');
  });
  for (const width of [1440, 960, 480, 360]) for (const theme of ['light', 'dark']) await check(`layout ${width}px ${theme} RU/EN`, async () => {
    window.setContentSize(width, 950);
    window.webContents.sendInputEvent({type:'mouseMove',x:0,y:0});
    await evaluate(`setUiTheme(${JSON.stringify(theme)});setUiLanguage(${JSON.stringify(width === 960 ? 'en' : 'ru')},{force:true})`);
    await delay(300);
    const bounds = await evaluate("(()=>{const e=document.querySelector('.printerConfig'),r=e.getBoundingClientRect(),s=document.querySelector('.printerJobs');return {overflow:e.scrollWidth-e.clientWidth,left:r.left,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight,jobsOverflow:s.scrollWidth-s.clientWidth}})()");
    assert.ok(bounds.left >= 0 && bounds.right <= bounds.width && bounds.bottom <= bounds.height && bounds.overflow === 0 && bounds.jobsOverflow === 0, JSON.stringify(bounds));
    await waitFor("!!document.querySelector('.printerJobs__preview .templateInspection__sheet')");
    // Language changes replace the preview through an outgoing/incoming animation.
    // Measure settled layout, including the second animation scheduled on finish;
    // the separate transition check above verifies the animation itself.
    await evaluate(`(async()=>{
      const pending=()=>Array.from(document.querySelector('.printerJobs__previewContent').getAnimations({subtree:true}))
        .filter(animation=>(animation.playState==='running'||animation.pending)&&Number.isFinite(animation.effect?.getComputedTiming().endTime));
      for(let pass=0;pass<10;pass++){
        await Promise.all(pending().map(animation=>animation.finished.catch(()=>{})));
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        if(!pending().length)return;
      }
      throw new Error('Printer preview animations did not settle.');
    })()`);
    const previewFit = await evaluate("(()=>{const pane=document.querySelector('.printerJobs__previewViewport'),paper=pane.querySelector('svg.templateInspection__sheet'),meta=pane.querySelector('.templateInspection__meta'),p=pane.getBoundingClientRect(),s=paper.getBoundingClientRect(),m=meta.getBoundingClientRect(),v=paper.viewBox.baseVal,b=document.querySelector('.printerJobs__previewActions button').getBoundingClientRect();return {fit:s.left>=p.left&&s.right<=p.right&&s.top>=p.top&&s.bottom<=m.top&&m.bottom<=p.bottom+1,ratio:s.width/s.height,expected:v.width/v.height,buttonHeight:b.height}})()");
    assert.ok(previewFit.fit,JSON.stringify(previewFit));assert.ok(Math.abs(previewFit.ratio-previewFit.expected)<.01,JSON.stringify(previewFit));assert.equal(previewFit.buttonHeight,width<=960?44:40);
    const heights = await evaluate("(()=>{const t=document.querySelector('.printerJobs__toolbar'),s=document.querySelectorAll('.printerJobs__sendActions > button');return [[t.querySelector('input').getBoundingClientRect().height,t.querySelector('button:not(.appSearchField__clear)').getBoundingClientRect().height],[s[0].getBoundingClientRect().height,s[1].getBoundingClientRect().height]]})()");
    for (const [field, button] of heights) { assert.equal(field, button); assert.equal(field, width <= 960 ? 44 : 40); }
    await click('.printerJobs__templatesTrigger');
    assert.equal(await evaluate("(()=>{const m=document.querySelector('.printerJobs__templatesMenu').getBoundingClientRect(),arrow=document.querySelector('.printerJobs__templateArrow'),i=getComputedStyle(arrow),r=arrow.getBoundingClientRect(),trigger=document.querySelector('.printerJobs__templatesTrigger'),b=trigger.getBoundingClientRect(),p=getComputedStyle(trigger);return m.left>=0&&m.right<=innerWidth&&m.top>=0&&m.bottom<=innerHeight&&i.width==='18px'&&i.height==='18px'&&r.left>=b.left&&r.right<=b.right&&r.top>=b.top&&r.bottom<=b.bottom&&p.paddingLeft==='0px'})()"),true);
    if(width===360&&theme==='dark') await capture('template-dropdown-360-dark');
    await evaluate("document.querySelector('.printerJobs__templatesMenu').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");await delay(50);
    const controls = await evaluate(`(()=>{
      const reference=document.querySelector('.builderFieldChoice input'), before=reference.checked;
      const keys=['appearance','width','height','flexBasis','margin','borderTopWidth','backgroundColor','maskImage','maskSize','maskRepeat'];
      const style=e=>{const s=getComputedStyle(e);return Object.fromEntries(keys.map(k=>[k,s[k]]))};
      const checkboxes=Array.from(document.querySelectorAll('.printerJobs tbody input')).map(e=>{reference.checked=e.checked;return {actual:style(e),reference:style(reference)}});
      reference.checked=before;
      const sample=document.createElement('span');sample.style.color='var(--md-sys-color-error)';document.querySelector('.printerJobs').append(sample);const errorColor=getComputedStyle(sample).color;sample.remove();
      const header=getComputedStyle(document.querySelector('.printerJobs thead input'));
      return {checkboxes,mixed:header.maskImage,deleteColor:getComputedStyle(document.querySelector('.printerJobs__receive .btn--danger')).color,errorColor,labels:Array.from(document.querySelectorAll('.printerJobs__receive button')).map(e=>e.textContent)};
    })()`);
    for (const checkbox of controls.checkboxes) assert.deepEqual(checkbox.actual, checkbox.reference);
    assert.ok(controls.mixed.includes('check_box_outline_blank_24dp.svg') && controls.mixed.includes('remove_24dp.svg'));
    assert.equal(controls.deleteColor, controls.errorColor);
    assert.deepEqual(controls.labels, width===960 ? ['Open','Save','Delete'] : ['Открыть','Сохранить','Удалить']);
    await capture(`${width}-${theme}`);
  });
  await check('a check result opens the matching canvas object and property section', async () => {
    await click('.printerConfig__header .modal__close');
    window.setContentSize(1440, 1000);
    await evaluate(`setUiLanguage('en',{force:true});setUiTheme('light');
      createTemplateInNewTab(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',40,40),'Issue check');
      addField('Barcode',{symbolSize:'22X22'});setSelectedNames([]);renderAll();`);
    const name = await evaluate("state.fields.find(field => field.fldType === 'Barcode').name");
    const operationCount = calls.length;
    await openJobs(); await click('.printerJobs__checkTrigger');
    const issue = '#printerTemplateCheckPopover .templateChecks__issue';
    await waitFor(`!!document.querySelector(${JSON.stringify(issue)})`);
    assert.match(await evaluate(`document.querySelector(${JSON.stringify(issue)}).textContent`), /quiet zone/i);
    await capture('template-check-object-action');
    const before = await evaluate('JSON.stringify({content:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})');
    await evaluate(`document.querySelector(${JSON.stringify(issue)}).focus()`);
    await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {type:'keyDown', key:'Enter', code:'Enter', windowsVirtualKeyCode:13, text:'\r'});
    await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', {type:'keyUp', key:'Enter', code:'Enter', windowsVirtualKeyCode:13});
    await waitFor('!document.querySelector(".printerConfig")');
    assert.deepEqual(await evaluate('getSelectedNames()'), [name]);
    assert.equal(await evaluate('document.querySelector(".inspectorSection--datamatrix .inspectorSection__toggle").getAttribute("aria-expanded")'), 'true');
    assert.equal(await evaluate('JSON.stringify({content:createCurrentTemplateContentFingerprint(),undo:history.undo,redo:history.redo})'), before);
    assert.equal(calls.length, operationCount);
  });
  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(output, 'report.json'), JSON.stringify({ checks, calls, physicalWrites: 0 }, null, 2));
  console.log(JSON.stringify({ passed: checks.length, output }));
}
app.whenReady().then(run).then(() => finish(0), error => { console.error(error.stack); fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: error.stack, checks, calls, errors }, null, 2)); finish(1); });
function finish(code) { service.dispose(); fonts.dispose(); window?.destroy(); for (const socket of sockets) socket.destroy(); server?.close(); app.exit(code); }
