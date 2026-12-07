// Isolated renderer smoke test. The fake bridge never opens a printer socket.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const arg = (name, fallback) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3) ?? fallback;
const output = path.resolve(root, arg('output', 'research/clarityconfig-20261024/ui-smoke'));
const url = arg('url', 'http://127.0.0.1:5186');
const label = arg('label', 'source');
if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const tempRoot = fs.realpathSync(os.tmpdir());
  const testProfile = fs.mkdtempSync(path.join(tempRoot, 'glyph-printer-smoke-'));
  env.GLYPH_PRINTER_SMOKE_PROFILE = testProfile;
  const child = require('node:child_process').spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, encoding: 'utf8', timeout: 90000 });
  process.stdout.write(child.stdout || '');
  process.stderr.write(child.stderr || '');
  const relative = path.relative(tempRoot, path.resolve(testProfile));
  if (relative && !relative.startsWith('..') && !path.isAbsolute(relative) && path.basename(testProfile).startsWith('glyph-printer-smoke-')) {
    fs.rmSync(testProfile, { recursive: true, force: true, maxRetries: 3 });
  }
  if (child.error) throw child.error;
  process.exit(child.status ?? 1);
}
const { app, BrowserWindow } = require('electron');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const profile = process.env.GLYPH_PRINTER_SMOKE_PROFILE || fs.mkdtempSync(path.join(os.tmpdir(), 'glyph-printer-smoke-'));
app.setPath('userData', path.join(profile, 'profile'));
fs.mkdirSync(output, { recursive: true });
const fixture = `<Params><Col id="" flags="7"><Col id="Print" flags="7"><Num id="Speed" flags="7" min="0" max="500">125</Num><Str id="JobName" flags="7" min="0" max="100">Example</Str><Sta id="Mode" flags="7" min="0" max="1" stateType="PrinterType">1</Sta><Evt id="Start" flags="7"/><Flg id="Outputs" flags="7">3</Flg><Num id="ReadOnly" flags="263" min="0">12</Num></Col><Col id="Network" flags="7"><Str id="IPAddress" flags="7" max="100">192.168.1.31</Str></Col></Col></Params>`;
const preload = path.join(profile, 'preload.cjs');
fs.writeFileSync(preload, `const {contextBridge}=require('electron'); let xml=${JSON.stringify(fixture)}; const calls=[]; const failures={read:null,apply:null}; let partial=false,empty=false,latency=0;
contextBridge.exposeInMainWorld('glyphPrinter',{
 async readConfiguration(request){calls.push({method:'read',request});if(latency)await new Promise(resolve=>setTimeout(resolve,latency));if(failures.read)throw new Error(failures.read);return {xml};},
 async applyChanges(request){calls.push({method:'apply',request});if(latency)await new Promise(resolve=>setTimeout(resolve,latency));if(failures.apply)throw new Error(failures.apply); const parsed=new DOMParser().parseFromString(xml,'application/xml'); for(const c of request.changes){let parent=Array.from(parsed.documentElement.children).find(x=>x.localName==='Col'&&x.getAttribute('id')==='')||parsed.documentElement;for(const part of c.path){parent=Array.from(parent.children).find(x=>x.getAttribute('id')===part);if(!parent)throw new Error('Bad fake parameter path');}parent.textContent=c.value;}xml=new XMLSerializer().serializeToString(parsed);return {xml:empty?undefined:xml,applied:partial?0:request.changes.length};}
});contextBridge.exposeInMainWorld('glyphPrinterTest',{calls(){return JSON.parse(JSON.stringify(calls));},setSnapshot(value){xml=value;},snapshot(){return xml;},setFailure(kind,value){failures[kind]=value;},setPartial(value){partial=value;},setEmpty(value){empty=value;},setLatency(value){latency=value;}});`);
let window;
const results = [];
const check = async (name, fn) => { await fn(); results.push(name); };
const evaluate = source => window.webContents.executeJavaScript(source, true);
const waitFor = async expression => {
  for (let i = 0; i < 150; i++) {
    if (await evaluate(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out: ${expression}`);
};
const input = (selector, value) => evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)});const prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:input.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
const button = text => evaluate(`Array.from(document.querySelectorAll('.printerConfig button')).find(x=>x.textContent.trim()===${JSON.stringify(text)}||x.getAttribute('aria-label')===${JSON.stringify(text)})?.click()`);
const importBackup = async (xml, filename) => {
  await evaluate(`(()=>{const input=document.querySelector('.printerConfig input[type=file]');const transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(xml)}],${JSON.stringify(filename)},{type:'application/xml'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await waitFor(`document.querySelector('.printerConfig__snapshot')?.textContent.includes(${JSON.stringify(filename)}) && document.querySelector('.printerConfig__status')?.textContent.includes('XML backup opened')`);
};
const callCount = async method => (await evaluate('window.glyphPrinterTest.calls()')).filter(call => call.method === method).length;
const applyButton = `Array.from(document.querySelectorAll('.printerConfig button')).find(x=>x.textContent.includes('Apply changes to printer'))`;

const selectParam = async query => {
  await input('.printerConfig__search', query);
  await waitFor("document.querySelectorAll('.printerConfig__row').length===1 && document.querySelector('.printerConfig__row').getAttribute('aria-pressed')==='true'");
};
const selectSource = async kind => {
  const index = kind === 'printer' ? 0 : 1;
  await evaluate("document.querySelectorAll('.printerConfig__snapshot button')[" + index + "].click()");
  await waitFor("document.querySelectorAll('.printerConfig__snapshot button')[" + index + "].getAttribute('aria-pressed')==='true'");
};
const pendingCount = async expected => assert.equal(await evaluate("Number(document.querySelector('.printerConfig__footerState strong').dataset.pendingCount)"), expected);
const downloadBackup = async name => {
  const filename = path.join(profile, name);
  const downloaded = new Promise((resolve, reject) => window.webContents.session.once('will-download', (_event, item) => {
    item.setSavePath(filename);
    item.once('done', (_done, state) => state === 'completed' ? resolve() : reject(new Error(state)));
  }));
  await button('Save XML backup'); await downloaded;
  return fs.readFileSync(filename, 'utf8');
};

async function run() {
  window = new BrowserWindow({ show: false, width: 1440, height: 1000, webPreferences: { preload, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  await window.loadURL(url);
  await waitFor(`Boolean(document.querySelector('#btnPrinterConfig')) && Boolean(globalThis.__GLYPH_CIFF_RUNTIME_READY__)`);
  await evaluate(`loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)', 'Intermittent', 20, 20))`);
  await check('open/focus/default endpoint', async () => {
    await evaluate("document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))");
    window.webContents.invalidate();
    await new Promise(resolve=>setTimeout(resolve,250));
    fs.writeFileSync(path.join(output,label+'-toolbar.png'),(await window.webContents.capturePage({x:0,y:0,width:1440,height:120})).toPNG());
    await evaluate(`document.querySelector('#btnPrinterConfig').focus();document.querySelector('#btnPrinterConfig').click()`);
    await waitFor(`Boolean(document.querySelector('.printerConfig'))`);
    assert.equal(await evaluate(`document.activeElement===document.querySelector('.printerConfig')`), true);
    assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.printerConfig__connection input')).map(x=>x.value)`), ['192.168.1.31', '3001']);
    assert.equal(await evaluate("document.querySelector('.printerConfig__header').textContent.includes('Glyph Studio')"),false);
    const sharedControls = await evaluate(`(()=>{
      const keys=['fontFamily','fontSize','fontWeight','lineHeight','borderRadius','borderTopWidth','borderTopStyle','paddingTop','paddingBottom','paddingLeft','paddingRight','backgroundColor','color','minHeight'];
      const style=selector=>{const s=getComputedStyle(document.querySelector(selector));return Object.fromEntries(keys.map(k=>[k,s[k]]));};
      return {
        input:{printer:style('.printerConfig__connection input'),reference:style('#newTemplateWidth')},
        primary:{printer:style('.printerConfig__footerActions .btn--primary'),reference:style('#btnConfirmTextField')},
        close:{printer:style('.printerConfig .modal__close'),reference:style('#btnCloseDataMatrixEditor')},
        toolbar:{printer:style('#btnPrinterConfig'),reference:style('#btnUndo')},
        toolbarRedo:{printer:style('#btnPrinterConfig'),reference:style('#btnRedo')}
      };
    })()`);
    fs.writeFileSync(path.join(output, label+'-shared-controls.json'),JSON.stringify(sharedControls,null,2));
    for(const [kind,pair] of Object.entries(sharedControls)) {
      const printer={...pair.printer},reference={...pair.reference};
      // The existing number field reserves right padding for its stepper.
      if(kind==='input'){delete printer.paddingRight;delete reference.paddingRight;}
      assert.deepEqual(printer,reference,kind+' must match the existing modal control');
    }
  });
  await check('read/tree/search/readonly events', async () => {
    await button('Read');
    await waitFor(`document.querySelectorAll('.printerConfig__row').length===7`);
    assert.equal((await evaluate('window.glyphPrinterTest.calls()'))[0].method, 'read');
    await input('.printerConfig__search', 'Outputs');
    await waitFor(`document.querySelectorAll('.printerConfig__row').length===1`);
    assert.equal(await evaluate(`document.querySelector('#printerParamValue').disabled`), true);
    await input('.printerConfig__search', '');
  });
  await check('native language XML provides state options', async () => {
    await evaluate("document.documentElement.lang='ru';document.querySelector('.printerConfig__fileMenu summary').click()");
    await waitFor("document.querySelector('.printerConfig__fileMenu').open && document.querySelector('.printerConfig__fileMenu .inspectorMenuItem').textContent.includes('Загрузить описания параметров')");
    await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    window.webContents.invalidate();await new Promise(resolve=>setTimeout(resolve,180));
    const menuArea=await evaluate("(()=>{const m=document.querySelector('.printerConfig__fileMenu .inspectorPopover').getBoundingClientRect();return{x:Math.max(0,Math.floor(m.left)-12),y:Math.max(0,Math.floor(m.top)-60),width:Math.ceil(m.width)+24,height:Math.ceil(m.height)+80};})()");
    fs.writeFileSync(path.join(output,label+'-file-menu.png'),(await window.webContents.capturePage(menuArea)).toPNG());
    await evaluate("document.querySelector('.printerConfig__fileMenu .inspectorMenuItem').focus()");
    window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
    window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
    await waitFor("!document.querySelector('.printerConfig__fileMenu').open && document.activeElement===document.querySelector('.printerConfig__fileMenu summary')");
    await evaluate("document.documentElement.lang='en'");
    const languageXml = '<Language xmlns="http://schemas.zipher.co.uk/languagefile.xsd"><Translations><StateType id="PrinterType"><S id="0" t="Intermittent"/><S id="1" t="Continuous"/></StateType></Translations></Language>';
    await evaluate(`(()=>{const input=document.querySelectorAll('.printerConfig input[type=file]')[1];const transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(languageXml)}],'en.lang.xml',{type:'application/xml'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await waitFor(`document.querySelector('.printerConfig__status').textContent.includes('Language descriptions loaded')`);
    await input('.printerConfig__search', 'Mode');
    await waitFor(`Boolean(document.querySelector('#printerParamValue option'))`);
    assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('#printerParamValue option')).map(x=>[x.value,x.textContent])`), [['0', 'Intermittent (0)'], ['1', 'Continuous (1)']]);
    await input('.printerConfig__search', '');
  });
  await check('backup export preserves snapshot values', async () => {
    const savedFile = path.join(profile, 'snapshot.xml');
    const downloaded = new Promise((resolve, reject) => window.webContents.session.once('will-download', (_event, item) => {
      item.setSavePath(savedFile);
      item.once('done', (_done, state) => state === 'completed' ? resolve() : reject(new Error(state)));
    }));
    await button('Save XML backup');
    await downloaded;
    assert.equal(fs.readFileSync(savedFile, 'utf8'), fixture);
  });
  await check('localization reacts to document language', async () => {
    await evaluate(`document.documentElement.lang='ru'`);
    await waitFor(`document.querySelector('#printerConfigTitle').textContent==='Настройки принтера'`);
    assert.equal(await evaluate(`document.querySelector('#btnPrinterConfig').getAttribute('aria-label')`), 'Настроить принтер');
    await evaluate(`document.documentElement.lang='en'`);
    await waitFor(`document.querySelector('#printerConfigTitle').textContent==='Printer configuration'`);
  });
  await check('Tab trap, ShiftTab trap, CtrlS blocked inside dialog', async () => {
    await evaluate(`globalThis.smokeControls=()=>Array.from(document.querySelector('.printerConfig').querySelectorAll('button:not(:disabled),input:not(:disabled):not([type="hidden"]),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]')).filter(x=>x.getClientRects().length&&!x.closest('details:not([open]) > :not(summary)'));smokeControls().at(-1).focus()`);
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
    await waitFor(`document.activeElement===smokeControls()[0]`);
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab', modifiers: ['shift'] });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab', modifiers: ['shift'] });
    await waitFor(`document.activeElement===smokeControls().at(-1)`);
    await evaluate(`document.querySelector('.printerConfig__search').focus()`);
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers: ['control'] });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'S', modifiers: ['control'] });
    assert.equal(await evaluate(`document.querySelector('#saveTemplateModal').classList.contains('hidden')`), true);
  });
  const writable = await evaluate(`document.querySelector('.printerConfig__row').click();!document.querySelector('#printerParamValue').disabled`);
  if (writable) await check('edit validation/diff/explicit apply', async () => {
    await input('#printerParamValue', '600');
    await waitFor(`document.querySelector('#printerParamValue').getAttribute('aria-invalid')==='true'`);
    await button('Review changes');
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('.printerConfig button')).find(x=>x.textContent.includes('Apply changes to printer')).disabled`), true);
    await input('#printerParamValue', '150');
    assert.equal((await evaluate(`window.glyphPrinterTest.calls()`)).filter(x => x.method === 'apply').length, 0);
    await button('Review changes');
    await waitFor(`Boolean(document.querySelector('.printerConfig__review'))`);
    assert.equal(await evaluate(`document.querySelector('.printerConfig__review').textContent.includes('125') && document.querySelector('.printerConfig__review').textContent.includes('150')`), true);
    await evaluate(`Array.from(document.querySelectorAll('.printerConfig button')).find(x=>x.textContent.includes('Apply changes to printer')).click()`);
    await waitFor(`document.querySelector('.printerConfig__status').textContent.includes('Changes applied')`);
    const calls = await evaluate(`window.glyphPrinterTest.calls()`);
    assert.equal(calls.filter(x => x.method === 'apply').length, 1);
    assert.deepEqual(calls.at(-1).request.changes[0], { path: ['Print', 'Speed'], type: 'Num', value: '150', previousValue: '125' });
  });
  else results.push('write controls disabled pending native permission proof');

  if (writable) {
    await check('navigation and source switching retain independent printer and XML drafts', async () => {
      await selectParam('Speed'); await input('#printerParamValue', '160');
      await selectParam('JobName'); await input('#printerParamValue', '  local name  ');
      await pendingCount(2);
      await input('.printerConfig__search', 'not-a-real-parameter');
      await waitFor("document.querySelectorAll('.printerConfig__row').length===0 && !document.querySelector('#printerParamValue')");
      await pendingCount(2);
      await selectParam('Speed');
      assert.equal(await evaluate("document.querySelector('#printerParamValue').value"), '160');
      const writes = await callCount('apply'), reads = await callCount('read');
      const longName = 'printer-settings-' + 'long-filename-'.repeat(9) + '.xml';
      await importBackup(fixture, longName); await selectParam('Speed');
      assert.equal(await evaluate("document.querySelector('[data-printer-value]').textContent"), '150');
      assert.equal(await evaluate("document.querySelector('[data-backup-value]').textContent"), '125');
      assert.equal(await evaluate("document.querySelector('.printerConfig__sourceName').title"), longName);
      await pendingCount(0); await input('#printerParamValue', '001'); await pendingCount(1);
      await selectSource('printer'); await pendingCount(2);
      assert.equal(await evaluate("document.querySelector('#printerParamValue').value"), '160');
      await selectSource('backup'); await pendingCount(1);
      assert.equal(await evaluate("document.querySelector('#printerParamValue').value"), '001');
      assert.equal(await callCount('apply'), writes); assert.equal(await callCount('read'), reads);
      const saved = await downloadBackup('edited-backup.xml');
      assert.ok(saved.includes('>001</Num>')); await pendingCount(1);
      assert.equal(await callCount('apply'), writes);
      await evaluate("(()=>{const i=document.querySelector('.printerConfig input[type=file]');const d=new DataTransfer();d.items.add(new File([" + JSON.stringify(fixture) + "],'replacement.xml',{type:'application/xml'}));i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()");
    });
    await check('replacement confirmation preserves edits on cancel and affects only its own source', async () => {
      await waitFor("Boolean(document.querySelector('[role=alertdialog]'))");
      assert.equal(await evaluate("document.activeElement.textContent"), 'Cancel');
      await button('Cancel'); await pendingCount(1);
      assert.equal(await evaluate("document.querySelector('#printerParamValue').value"), '001');
      // Trigger file input directly because the replacement intentionally waits for confirmation.
      await evaluate("(()=>{const i=document.querySelector('.printerConfig input[type=file]');const d=new DataTransfer();d.items.add(new File([" + JSON.stringify(fixture) + "],'replacement.xml',{type:'application/xml'}));i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("Boolean(document.querySelector('[role=alertdialog]'))");
      await button('Replace and discard edits');
      await waitFor("document.querySelector('.printerConfig__sourceName').textContent==='replacement.xml'");
      await pendingCount(0);

      await evaluate("(()=>{const i=document.querySelector('.printerConfig input[type=file]');const d=new DataTransfer();d.items.add(new File(['<Params><Col>'],'broken.xml',{type:'application/xml'}));i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await waitFor("document.querySelector('.printerConfig__status').textContent.includes('XML operation failed')");
      assert.equal(await evaluate("document.querySelector('.printerConfig__sourceName').textContent"),'replacement.xml');
      await selectSource('printer'); await selectParam('Speed'); await pendingCount(2);
      await button('Revert local edit'); await pendingCount(1);
      assert.equal(await evaluate("document.querySelector('#printerParamValue').value"), '150');
      await selectParam('JobName');
      assert.equal(await evaluate("document.querySelector('#printerParamValue').value"), '  local name  ');
      await button('Discard edits'); await pendingCount(0);
      await selectParam('Speed');
    });
    await check('close and reopen retain drafts without writing; failed apply and failed reread retain them too', async () => {
      await input('#printerParamValue', '160'); await pendingCount(1);
      const writes = await callCount('apply');
      window.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});
      window.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});
      await waitFor("!document.querySelector('.printerConfig')");
      await evaluate("document.querySelector('#btnPrinterConfig').click()");
      await waitFor("Boolean(document.querySelector('#printerParamValue'))");
      assert.equal(await evaluate("document.querySelector('#printerParamValue').value"), '160');
      await evaluate("window.glyphPrinterTest.setFailure('apply','Test rejection')");
      await evaluate(applyButton + '.click()');
      await waitFor("document.querySelector('.printerConfig__status').textContent.includes('Test rejection')");
      await pendingCount(1);
      assert.equal(await evaluate("document.querySelector('#printerParamValue').value"), '160');
      assert.equal(await evaluate(applyButton + '.disabled'), true);
      assert.equal(await callCount('apply'), writes + 1);
      await evaluate("window.glyphPrinterTest.setFailure('read','Test read failure')");
      await button('Read'); await waitFor("Boolean(document.querySelector('[role=alertdialog]'))");
      await button('Replace and discard edits');
      await waitFor("document.querySelector('.printerConfig__status').textContent.includes('Test read failure')");
      await pendingCount(1);
      assert.equal(await evaluate("document.querySelector('#printerParamValue').value"), '160');
      await evaluate("window.glyphPrinterTest.setFailure('read',null);window.glyphPrinterTest.setFailure('apply',null)");
      await button('Read'); await button('Replace and discard edits');
      await waitFor("document.querySelector('.printerConfig__status').textContent.includes('Configuration read from printer')");
      await pendingCount(0);
    });
    await check('unconfirmed partial result and failed readback never clear local changes or claim success', async () => {
      await selectParam('Speed'); await input('#printerParamValue', '155');
      await evaluate("window.glyphPrinterTest.setPartial(true)");
      await evaluate(applyButton + '.click()');
      await waitFor("document.querySelector('.printerConfig__status').textContent.includes('did not report completion')");
      await pendingCount(1);
      assert.equal(await evaluate(applyButton + '.disabled'), true);
      await evaluate("window.glyphPrinterTest.setPartial(false)");
      await button('Read'); await button('Replace and discard edits');
      await waitFor("document.querySelector('#printerParamValue').value==='155'"); await pendingCount(0);
      await input('#printerParamValue', '156');
      await evaluate("window.glyphPrinterTest.setEmpty(true);window.glyphPrinterTest.setFailure('read','Readback failed')");
      await evaluate(applyButton + '.click()');
      await waitFor("document.querySelector('.printerConfig__status').textContent.includes('reading the updated configuration failed')");
      await pendingCount(1);
      assert.equal(await evaluate("document.querySelector('#printerParamValue').value"), '156');
      await evaluate("window.glyphPrinterTest.setEmpty(false);window.glyphPrinterTest.setFailure('read',null)");
      await button('Read'); await button('Replace and discard edits');
      await waitFor("document.querySelector('#printerParamValue').value==='156'"); await pendingCount(0);
    });
  }

  if (writable) {

    await check('busy read and apply commands reject duplicate activation', async () => {
      await selectParam('Speed');await input('#printerParamValue','157');
      await evaluate("window.glyphPrinterTest.setLatency(150)");
      const writes=await callCount('apply');
      await evaluate(applyButton+'.click();'+applyButton+'.click()');
      assert.equal(await evaluate("document.querySelector('#printerParamValue').disabled"),true);
      await waitFor("document.querySelector('.printerConfig__status').textContent.includes('Changes applied')");
      assert.equal(await callCount('apply'),writes+1);await pendingCount(0);
      const reads=await callCount('read');
      await evaluate("document.querySelector('.printerConfig__connection button').click();document.querySelector('.printerConfig__connection button').click()");
      await waitFor("document.querySelector('.printerConfig__status').textContent.includes('Configuration read from printer')");
      assert.equal(await callCount('read'),reads+1);
      await evaluate("window.glyphPrinterTest.setLatency(0)");
    });
    await check('XML restore reads fresh state and applies only the selected parameter after review', async () => {
      // The backup differs in more than one value. Only Speed is selected for
      // restoration, and the device's current bounds must remain authoritative.
      const current = fixture.replace('max="500">125</Num>', 'max="200">150</Num>').replace('>Example</Str>', '>Current job</Str>');
      await evaluate(`window.glyphPrinterTest.setSnapshot(${JSON.stringify(current)})`);
      const readsBefore = await callCount('read');
      const appliesBefore = await callCount('apply');
      await importBackup(fixture, 'selected-restore.xml');
      assert.equal(await callCount('read'), readsBefore);
      assert.equal(await callCount('apply'), appliesBefore);
      await input('.printerConfig__search', 'Speed');
      await waitFor(`document.querySelectorAll('.printerConfig__row').length===1`);
      await button('Take value from backup');
      await waitFor(`Boolean(document.querySelector('.printerConfig__review')) && document.querySelector('.printerConfig__restoreSource')?.textContent.includes('selected-restore.xml')`);
      assert.equal(await callCount('read'), readsBefore + 1);
      assert.equal(await callCount('apply'), appliesBefore);
      assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll('.printerConfig__review tbody tr')).map(row=>Array.from(row.querySelectorAll('th,td')).map(cell=>cell.textContent))`), [['Print/Speed', '150', '125']]);
      assert.equal(await evaluate(`document.querySelector('.printerConfig__metadata').textContent.includes('200')`), true);
      const reviewBounds = await evaluate(`(()=>{const card=document.querySelector('.printerConfig').getBoundingClientRect();const review=document.querySelector('.printerConfig__review').getBoundingClientRect();const footer=document.querySelector('.printerConfig__footer').getBoundingClientRect();const source=document.querySelector('.printerConfig__restoreSource');return {cardBottom:card.bottom,reviewBottom:review.bottom,footerBottom:footer.bottom,sourceOverflows:source.scrollWidth>source.clientWidth+1};})()`);
      assert.ok(reviewBounds.reviewBottom <= reviewBounds.cardBottom && reviewBounds.footerBottom <= reviewBounds.cardBottom);
      assert.equal(reviewBounds.sourceOverflows, false);
      await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
      window.webContents.invalidate();
      fs.writeFileSync(path.join(output, `${label}-restore-review.png`), (await window.webContents.capturePage()).toPNG());
      window.setSize(960, 680);
      await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
      const compactReview = await evaluate(`(()=>{const card=document.querySelector('.printerConfig').getBoundingClientRect();const review=document.querySelector('.printerConfig__review').getBoundingClientRect();const footer=document.querySelector('.printerConfig__footer').getBoundingClientRect();const source=document.querySelector('.printerConfig__restoreSource');return {cardRight:card.right,cardBottom:card.bottom,reviewBottom:review.bottom,footerBottom:footer.bottom,w:innerWidth,h:innerHeight,sourceOverflows:source.scrollWidth>source.clientWidth+1};})()`);
      assert.ok(compactReview.cardRight <= compactReview.w && compactReview.cardBottom <= compactReview.h);
      assert.ok(compactReview.reviewBottom <= compactReview.cardBottom && compactReview.footerBottom <= compactReview.cardBottom);
      assert.equal(compactReview.sourceOverflows, false);
      window.webContents.invalidate();
      fs.writeFileSync(path.join(output, `${label}-restore-review-compact.png`), (await window.webContents.capturePage()).toPNG());
      window.setSize(1440, 1000);
      await evaluate(`${applyButton}.click()`);
      await waitFor(`document.querySelector('.printerConfig__status').textContent.includes('Parameter restored from backup and configuration refreshed.')`);
      const calls = await evaluate('window.glyphPrinterTest.calls()');
      assert.equal(calls.filter(call => call.method === 'apply').length, appliesBefore + 1);
      assert.deepEqual(calls.at(-1).request.changes, [{ path: ['Print', 'Speed'], type: 'Num', value: '125', previousValue: '150' }]);
      assert.equal(await evaluate(`Boolean(document.querySelector('.printerConfig__review'))`), false);
      assert.equal(await evaluate(`document.querySelector('.printerConfig__snapshot').textContent.includes('Printer')`), true);
      await input('.printerConfig__search', 'JobName');
      await waitFor(`document.querySelector('#printerParamValue')?.value==='Current job'`);
    });
    await check('matching XML restore reads current state without applying a change', async () => {
      await evaluate(`window.glyphPrinterTest.setSnapshot(${JSON.stringify(fixture)})`);
      await importBackup(fixture, 'matching-restore.xml');
      await input('.printerConfig__search', 'Speed');
      await waitFor(`document.querySelectorAll('.printerConfig__row').length===1`);
      const readsBefore = await callCount('read');
      const appliesBefore = await callCount('apply');
      await button('Take value from backup');
      await waitFor(`document.querySelector('.printerConfig__status').textContent.includes('The selected parameter already matches the backup.')`);
      assert.equal(await callCount('read'), readsBefore + 1);
      assert.equal(await callCount('apply'), appliesBefore);
      assert.equal(await evaluate(`Boolean(document.querySelector('.printerConfig__review'))`), false);
    });
    await check('fresh device readonly permission prevents restoration from a writable backup', async () => {
      const readonlyCurrent = fixture.replace('<Num id="Speed" flags="7" min="0" max="500">125', '<Num id="Speed" flags="263" min="0" max="500">150');
      await evaluate(`window.glyphPrinterTest.setSnapshot(${JSON.stringify(readonlyCurrent)})`);
      await importBackup(fixture, 'readonly-restore.xml');
      await input('.printerConfig__search', 'Speed');
      await waitFor(`document.querySelectorAll('.printerConfig__row').length===1`);
      const readsBefore = await callCount('read');
      const appliesBefore = await callCount('apply');
      await button('Take value from backup');
      await waitFor(`Boolean(document.querySelector('.printerConfig__settingsError [role=alert]'))`);
      assert.equal(await callCount('read'), readsBefore + 1);
      assert.equal(await callCount('apply'), appliesBefore);
      assert.equal(await evaluate(`Boolean(document.querySelector('.printerConfig__review'))`), false);
      assert.equal(await evaluate(`Boolean(${applyButton} && !${applyButton}.disabled)`), false);
    });
    await check('changing endpoint prevents applying a staged XML restoration to another printer', async () => {
      const current = fixture.replace('max="500">125</Num>', 'max="500">150</Num>');
      await evaluate(`window.glyphPrinterTest.setSnapshot(${JSON.stringify(current)})`);
      await importBackup(fixture, 'endpoint-restore.xml');
      await input('.printerConfig__search', 'Speed');
      await waitFor(`document.querySelectorAll('.printerConfig__row').length===1`);
      await button('Take value from backup');
      await waitFor(`Boolean(document.querySelector('.printerConfig__review'))`);
      const appliesBefore = await callCount('apply');
      await input('.printerConfig__connection input', '192.168.1.32');
      await waitFor(`!(${applyButton}) || ${applyButton}.disabled`);
      await evaluate(`${applyButton}?.click()`);
      assert.equal(await callCount('apply'), appliesBefore);
      await button('Discard edits');
      await input('.printerConfig__connection input', '192.168.1.31');
      await button('Read');
      await waitFor(`document.querySelector('.printerConfig__snapshot').textContent.includes('Printer') && document.querySelector('.printerConfig__status').textContent.includes('Configuration read from printer')`);
      await input('.printerConfig__search', '');
    });
  }
  const physicalSnapshot = path.join(root, 'research/clarityconfig-20261024/live/configuration-3001.xml');
  if (fs.existsSync(physicalSnapshot)) await check('physical snapshot 185 parameters, edits only through fake bridge', async () => {
    await evaluate(`window.glyphPrinterTest.setSnapshot(${JSON.stringify(fs.readFileSync(physicalSnapshot, 'utf8'))})`);
    await button('Read');
    await waitFor(`document.querySelectorAll('.printerConfig__row').length===185`);
    await input('.printerConfig__search', 'DefaultImageFontSize');
    await waitFor(`document.querySelectorAll('.printerConfig__row').length===1`);
    assert.equal(await evaluate(`document.querySelector('#printerParamValue').disabled`), false);
    const previous = await evaluate(`document.querySelector('#printerParamValue').value`);
    const next = previous === '8' ? '9' : '8';
    await input('#printerParamValue', next);
    await button('Review changes');
    await evaluate(`Array.from(document.querySelectorAll('.printerConfig button')).find(x=>x.textContent.includes('Apply changes to printer')).click()`);
    await waitFor(`document.querySelector('.printerConfig__status').textContent.includes('Changes applied')`);
    const calls = await evaluate(`window.glyphPrinterTest.calls()`);
    assert.deepEqual(calls.at(-1).request.changes[0], { path: ['UserInterfaces', 'CLARiTY', 'DefaultImageFontSize'], type: 'Num', value: next, previousValue: previous });
    await input('.printerConfig__search', '');
    await button('All parameters');
  });

  if (fs.existsSync(physicalSnapshot)) await check('185-parameter XML export and reopen preserve the full snapshot; tree expansion survives edits', async () => {
    const xml = await evaluate('window.glyphPrinterTest.snapshot()');
    const writes = await callCount('apply');
    const saved = await downloadBackup('configuration-185.xml');
    assert.equal(saved, xml.replace(/(<\?xml[^?]*encoding\s*=\s*)["'][^"']+["']/i, '$1"UTF-8"'));
    const { DOMParser } = require('@xmldom/xmldom');
    const document = new DOMParser().parseFromString(saved, 'application/xml');
    assert.equal(document.getElementsByTagName('*').length, 239);
    assert.equal(['Num','Str','Sta','Evt'].reduce((sum,tag)=>sum+document.getElementsByTagName(tag).length,0),185);
    await importBackup(saved, 'configuration-185.xml');
    await input('.printerConfig__search', '');
    assert.equal(await evaluate("document.querySelectorAll('.printerConfig__row').length"),185);
    await selectSource('printer');
    await evaluate("Array.from(document.querySelectorAll('.printerConfig__treeToggle')).find(b=>b.getAttribute('aria-label')==='Collapse System').click()");
    assert.equal(await evaluate("Boolean(document.querySelector('.printerConfig__groups button[title=\"System/TCPIP\"]'))"),false);
    await selectParam('DefaultImageFontSize');
    const previous = await evaluate("document.querySelector('#printerParamValue').value");
    await input('#printerParamValue', previous === '8' ? '9' : '8');
    assert.equal(await evaluate("Array.from(document.querySelectorAll('.printerConfig__treeToggle')).some(b=>b.getAttribute('aria-label')==='Expand System' && b.getAttribute('aria-expanded')==='false')"),true);
    await button('Discard edits'); await pendingCount(0);
    await evaluate("Array.from(document.querySelectorAll('.printerConfig__treeToggle')).find(b=>b.getAttribute('aria-label')==='Expand System').click()");
    assert.equal(await callCount('apply'),writes);
  });
  if (fs.existsSync(physicalSnapshot)) await check('tree hover covers the whole row; selection, expansion and focus remain independent', async () => {
    const writes=await callCount('apply');
    const group="document.querySelector('.printerConfig__group[title=\"System\"]')";
    const moveTo=async expression=>{
      const point=await evaluate(`(()=>{const r=(${expression}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
      window.webContents.sendInputEvent({type:'mouseMove',...point});
      await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    };
    const appearance=()=>evaluate(`(()=>{const g=${group},r=g.parentElement,t=r.querySelector('.printerConfig__treeToggle'),s=getComputedStyle(r);return{hover:r.matches(':hover'),background:s.backgroundColor,label:getComputedStyle(g).backgroundColor,toggle:getComputedStyle(t).backgroundColor,gap:parseFloat(s.marginBottom),nav:getComputedStyle(document.querySelector('.printerConfig__groups')).backgroundColor,center:getComputedStyle(document.querySelector('.printerConfig__parameters')).backgroundColor,editor:getComputedStyle(document.querySelector('.printerConfig__editor')).backgroundColor};})()`);
    const evidence=[];
    for(const theme of ['light','dark']){
      await evaluate(`document.documentElement.dataset.theme='${theme}';document.documentElement.style.colorScheme='${theme}';${group}.scrollIntoView({block:'nearest'})`);
      await moveTo(group);
      const hoveredLabel=await appearance();
      await moveTo(group+".parentElement.querySelector('.printerConfig__treeToggle')");
      const arrow=await appearance();
      assert.ok(hoveredLabel.hover && arrow.hover);assert.equal(hoveredLabel.background,arrow.background);
      assert.notEqual(hoveredLabel.background,'rgba(0, 0, 0, 0)');
      assert.equal(arrow.label,'rgba(0, 0, 0, 0)');assert.equal(arrow.toggle,arrow.label);
      assert.ok(arrow.gap>=4);assert.equal(arrow.nav,arrow.center);assert.equal(arrow.nav,arrow.editor);
      await evaluate(group+'.click()');
      await waitFor(group+".getAttribute('aria-current')==='true'");
      const selected=await appearance();
      await moveTo(group);
      assert.equal((await appearance()).background,selected.background);
      await evaluate(group+".parentElement.querySelector('.printerConfig__treeToggle').click()");
      assert.equal(await evaluate(group+".parentElement.querySelector('.printerConfig__treeToggle').getAttribute('aria-expanded')"),'false');
      assert.equal(await evaluate(group+".getAttribute('aria-current')"),'true');
      await evaluate(group+".parentElement.querySelector('.printerConfig__treeToggle').click()");
      await evaluate(group+'.focus()');
      const focus=await evaluate("(()=>{const b=document.activeElement,r=b.closest('.printerConfig__treeRow');return{visible:b.matches(':focus-visible'),outline:r&&getComputedStyle(r).outlineStyle};})()");
      assert.equal(await evaluate('document.activeElement==='+group),true);
      if(focus.visible)assert.equal(focus.outline,'solid');
      await evaluate("document.activeElement.blur()");
      window.webContents.invalidate();await new Promise(resolve=>setTimeout(resolve,180));
      const crop=await evaluate("(()=>{const r=document.querySelector('.printerConfig__groups').getBoundingClientRect();return{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.floor(r.width),height:Math.min(420,Math.floor(r.height))};})()");
      fs.writeFileSync(path.join(output,label+'-tree-'+theme+'.png'),(await window.webContents.capturePage(crop)).toPNG());
      evidence.push({theme,hoveredLabel,arrow,selected,focus});
      await button('All parameters');
    }
    fs.writeFileSync(path.join(output,label+'-tree.json'),JSON.stringify(evidence,null,2));
    assert.equal(await callCount('apply'),writes);
    await evaluate("document.documentElement.dataset.theme='light';document.documentElement.style.colorScheme='light'");
  });
  await check('column resize is keyboard-accessible and the footer remains visible at 125 and 150 percent zoom', async () => {
    await evaluate("document.querySelector('.printerConfig [role=separator]').focus()");
    const before = await evaluate("document.querySelector('.printerConfig__groups').getBoundingClientRect().width");
    window.webContents.sendInputEvent({type:'keyDown',keyCode:'Right'});
    window.webContents.sendInputEvent({type:'keyUp',keyCode:'Right'});
    await waitFor("document.querySelector('.printerConfig__groups').getBoundingClientRect().width>=" + (before + 9));
    // Force a wide user layout before reducing the viewport; the observer must
    // retain a usable central pane rather than creating horizontal overflow.
    for (const [index,key] of [[0,'Right'],[1,'Left']]) {
      await evaluate("document.querySelectorAll('.printerConfig [role=separator]')[" + index + "].focus()");
      for(let n=0;n<18;n++){
        window.webContents.sendInputEvent({type:'keyDown',keyCode:key});
        window.webContents.sendInputEvent({type:'keyUp',keyCode:key});
      }
    }
    await evaluate("document.documentElement.lang='ru';document.documentElement.dataset.theme='light';document.documentElement.style.colorScheme='light'");
    await selectParam(fs.existsSync(physicalSnapshot) ? 'ShowJobDescriptionOnJobList' : 'Speed');
    await input('#printerParamValue','0');
    const geometry=[];
    for(const [width,height,zoom] of [[1366,768,1],[1920,1080,1],[1366,768,1.25],[1366,768,1.5],[1920,1080,1.5]]){
      window.setSize(width,height);window.webContents.setZoomFactor(zoom);
      await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
      await new Promise(resolve=>setTimeout(resolve,120));
      const bounds=await evaluate("(()=>{const c=document.querySelector('.printerConfig'),f=document.querySelector('.printerConfig__footer'),w=document.querySelector('.printerConfig__workspace'),r=c.getBoundingClientRect(),b=f.getBoundingClientRect();return {right:r.right,bottom:r.bottom,footer:b.bottom,viewW:innerWidth,viewH:innerHeight,cardOverflow:c.scrollWidth>c.clientWidth+1,workspaceOverflow:w.scrollWidth>w.clientWidth+1};})()");
      assert.ok(bounds.right<=bounds.viewW+1 && bounds.bottom<=bounds.viewH+1 && bounds.footer<=bounds.bottom+1,JSON.stringify({width,height,zoom,bounds}));
      assert.equal(bounds.cardOverflow,false);assert.equal(bounds.workspaceOverflow,false);
      geometry.push({width,height,zoom,...bounds});
      window.webContents.invalidate();
      fs.writeFileSync(path.join(output,label+'-'+width+'x'+height+'-z'+Math.round(zoom*100)+'.png'),(await window.webContents.capturePage()).toPNG());
      if(zoom===1.5){
        const editorField=await evaluate("(()=>{const e=document.querySelector('.printerConfig__editor'),v=document.querySelector('#printerParamValue');v.scrollIntoView({block:'center'});const r=v.getBoundingClientRect(),c=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,editorTop:c.top,editorBottom:c.bottom,disabled:v.disabled};})()");
        assert.ok(!editorField.disabled && editorField.top>=editorField.editorTop-1 && editorField.bottom<=editorField.editorBottom+1,JSON.stringify(editorField));
        await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
        window.webContents.invalidate();
        await new Promise(resolve=>setTimeout(resolve,150));
        fs.writeFileSync(path.join(output,label+'-'+width+'x'+height+'-z150-editor-scroll.png'),(await window.webContents.capturePage()).toPNG());
        await evaluate("document.querySelector('.printerConfig__editor').scrollTop=0");
      }
    }
    fs.writeFileSync(path.join(output,label+'-geometry.json'),JSON.stringify(geometry,null,2));
    window.webContents.setZoomFactor(1);window.setSize(1440,1000);
    await evaluate("document.documentElement.lang='en'");
    for(const index of [0,1]){
      await evaluate("document.querySelectorAll('.printerConfig [role=separator]')["+index+"].focus()");
      window.webContents.sendInputEvent({type:'keyDown',keyCode:'Home'});
      window.webContents.sendInputEvent({type:'keyUp',keyCode:'Home'});
    }
    await waitFor("Math.abs(document.querySelector('.printerConfig__groups').getBoundingClientRect().width-document.querySelector('.printerConfig__editor').getBoundingClientRect().width)<=1");
    await evaluate("document.querySelector('.printerConfig__search').focus()");
  });

  await check('layout within viewport', async () => {
    const bounds = await evaluate(`(()=>{const c=document.querySelector('.printerConfig').getBoundingClientRect();const e=document.querySelector('.printerConfig__editor');return {x:c.x,y:c.y,right:c.right,bottom:c.bottom,w:innerWidth,h:innerHeight,editorOverflow:e.scrollWidth>e.clientWidth+1};})()`);
    assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.right <= bounds.w && bounds.bottom <= bounds.h);
    assert.equal(bounds.editorOverflow, false);
  });
  await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
  window.webContents.invalidate();
  await new Promise(resolve => setTimeout(resolve, 200));
  fs.writeFileSync(path.join(output, `${label}.png`), (await window.webContents.capturePage()).toPNG());
  await check('compact viewport and dark theme remain usable', async () => {
    window.setSize(960, 680);
    await evaluate(`document.documentElement.dataset.theme='dark';document.documentElement.style.colorScheme='dark'`);
    await evaluate(`new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    const bounds = await evaluate(`(()=>{const c=document.querySelector('.printerConfig').getBoundingClientRect();const f=document.querySelector('.printerConfig__footer').getBoundingClientRect();return {right:c.right,bottom:c.bottom,w:innerWidth,h:innerHeight,footer:f.bottom};})()`);
    assert.ok(bounds.right <= bounds.w && bounds.bottom <= bounds.h && bounds.footer <= bounds.bottom);
    window.webContents.invalidate();
    await new Promise(resolve => setTimeout(resolve, 200));
    fs.writeFileSync(path.join(output, `${label}-compact-dark.png`), (await window.webContents.capturePage()).toPNG());
  });
  await check('Escape closes and returns focus; editor CtrlS remains available', async () => {
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor(`!document.querySelector('.printerConfig')`);
    assert.equal(await evaluate(`document.activeElement===document.querySelector('#btnPrinterConfig')`), true);
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers: ['control'] });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'S', modifiers: ['control'] });
    await waitFor(`!document.querySelector('#saveTemplateModal').classList.contains('hidden') || !document.querySelector('#notificationModal').classList.contains('hidden')`);
  });
  window.destroy();
  // A second ordinary web renderer has no desktop bridge and still opens backups.
  window = new BrowserWindow({ show: false, width: 1200, height: 850, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  await window.loadURL(url);
  await waitFor(`Boolean(document.querySelector('#btnPrinterConfig')) && Boolean(globalThis.__GLYPH_CIFF_RUNTIME_READY__)`);
  await check('web fallback + XML import never writes', async () => {
    await evaluate(`document.querySelector('#btnPrinterConfig').click()`);
    await waitFor(`Boolean(document.querySelector('.printerConfig__message'))`);
    assert.equal(await evaluate(`Boolean(document.querySelector('.printerConfig__connection'))`), false);
    await evaluate(`(()=>{const input=document.querySelector('.printerConfig input[type=file]');const transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(fixture)}],'backup.xml',{type:'application/xml'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await waitFor(`document.querySelectorAll('.printerConfig__row').length===7`);
    assert.equal(await evaluate(`document.querySelector('.printerConfig__snapshot').textContent.includes('backup.xml')`), true);
    assert.equal(await evaluate(`Array.from(document.querySelectorAll('.printerConfig button')).some(button=>button.textContent==='Take value from backup'&&!button.disabled)`), false);
  });

  await check('browser XML editing saves raw leading zeros and reopens without any device bridge', async () => {
    await selectParam('Speed');await input('#printerParamValue','001');await pendingCount(1);
    const saved=await downloadBackup('browser-edited.xml');
    assert.ok(saved.includes('>001</Num>'));await pendingCount(1);
    assert.equal(await evaluate("typeof window.glyphPrinter"),'undefined');
    await evaluate("(()=>{const i=document.querySelector('.printerConfig input[type=file]');const d=new DataTransfer();d.items.add(new File(["+JSON.stringify(saved)+"],'browser-edited.xml',{type:'application/xml'}));i.files=d.files;i.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await waitFor("Boolean(document.querySelector('[role=alertdialog]'))");
    await button('Replace and discard edits');
    await waitFor("document.querySelector('.printerConfig__sourceName').textContent==='browser-edited.xml'");
    assert.equal(await evaluate("document.querySelector('#printerParamValue').value"),'001');await pendingCount(0);
    await selectParam('Mode');
    assert.equal(await evaluate("document.querySelector('#printerParamValue').tagName"),'INPUT');
    await selectParam('Outputs');
    assert.equal(await evaluate("document.querySelector('#printerParamValue').disabled"),true);
  });

  window.destroy();
  if(fs.existsSync(physicalSnapshot)) await check('reference viewport retains three panels and an accessible editor', async()=>{
    window=new BrowserWindow({show:false,useContentSize:true,width:704,height:800,webPreferences:{preload,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
    await window.loadURL(url);
    await waitFor("Boolean(document.querySelector('#btnPrinterConfig')) && Boolean(globalThis.__GLYPH_CIFF_RUNTIME_READY__)");
    await evaluate("document.documentElement.lang='ru';document.documentElement.dataset.theme='dark';document.documentElement.style.colorScheme='dark';window.glyphPrinterTest.setSnapshot("+JSON.stringify(fs.readFileSync(physicalSnapshot,'utf8'))+");document.querySelector('#btnPrinterConfig').click()");
    await button('Прочитать');await waitFor("document.querySelectorAll('.printerConfig__row').length===185");
    await selectParam('Number of Lines');await input('#printerParamValue','5');
    assert.equal(await evaluate("document.querySelector('#printerParamValue').getAttribute('aria-invalid')"),'false');
    await input('.printerConfig__search','');
    await evaluate("Array.from(document.querySelectorAll('.printerConfig__row')).find(b=>b.querySelector('.printerConfig__rowName').textContent.trim()==='Equipment Reference').click()");
    await waitFor("document.querySelector('#printerParamTitle').textContent==='Equipment Reference'");
    await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
    await evaluate("(()=>{const l=document.querySelector('.printerConfig__list'),r=l.querySelector('.is-selected');l.scrollTop+=r.getBoundingClientRect().top-l.getBoundingClientRect().top-60;document.activeElement.blur();Array.from(document.querySelectorAll('.printerConfig__treeToggle')).filter(b=>!b.getAttribute('aria-label').endsWith(' Imaging')).forEach(b=>b.click());})()");
    for(const [width,height] of [[704,800],[1100,900]]){
      window.setContentSize(width,height);
      await evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))");
      await evaluate("(()=>{const l=document.querySelector('.printerConfig__list'),r=l.querySelector('.is-selected');l.scrollTop+=r.getBoundingClientRect().top-l.getBoundingClientRect().top-60;})()");
      window.webContents.invalidate();await new Promise(resolve=>setTimeout(resolve,220));
      const bounds=await evaluate("(()=>{const c=document.querySelector('.printerConfig'),w=document.querySelector('.printerConfig__workspace'),n=document.querySelector('.printerConfig__groups'),e=document.querySelector('.printerConfig__editor'),v=document.querySelector('#printerParamValue'),f=document.querySelector('.printerConfig__footer');return{card:c.getBoundingClientRect().toJSON(),nav:n.getBoundingClientRect().toJSON(),editor:e.getBoundingClientRect().toJSON(),field:v.getBoundingClientRect().toJSON(),footer:f.getBoundingClientRect().toJSON(),viewW:innerWidth,viewH:innerHeight,overflow:w.scrollWidth>w.clientWidth+1};})()");
      assert.equal(bounds.overflow,false);assert.ok(bounds.card.right<=bounds.viewW && bounds.card.bottom<=bounds.viewH && bounds.field.bottom<=bounds.editor.bottom && bounds.footer.bottom<=bounds.card.bottom);
      assert.ok(Math.abs(bounds.nav.width-bounds.editor.width)<=1,JSON.stringify(bounds));
      fs.writeFileSync(path.join(output,label+'-reference-'+width+'x'+height+'.png'),(await window.webContents.capturePage()).toPNG());
      fs.writeFileSync(path.join(output,label+'-reference-'+width+'x'+height+'.json'),JSON.stringify(bounds,null,2));
    }
    const appearance=await evaluate("(()=>{const out={root:document.documentElement.outerHTML.slice(0,300)};for(const selector of ['.printerConfig','.printerConfig__connection button','.printerConfig__footerActions .btn--primary','.printerConfig__footerActions .btn--text','.printerConfig__reviewToggle']){const e=document.querySelector(selector),s=getComputedStyle(e);out[selector]={inline:e.getAttribute('style'),background:s.backgroundColor,color:s.color,field:s.getPropertyValue('--pc-field'),primary:s.getPropertyValue('--pc-primary'),opacity:s.opacity};}return out;})()");
    fs.writeFileSync(path.join(output,label+'-reference-appearance.json'),JSON.stringify(appearance,null,2));
    assert.equal(await callCount('apply'),0);
    window.destroy();
  });
  fs.writeFileSync(path.join(output, `${label}.json`), JSON.stringify({ url, writable, checks: results }, null, 2));
  const priorFailure = path.join(output, `${label}-failure.json`);
  if (fs.existsSync(priorFailure)) fs.unlinkSync(priorFailure);
  console.log(JSON.stringify({ label, checks: results.length, writable, output }));
}
app.whenReady().then(run).then(() => app.exit(0), error => {
  fs.writeFileSync(path.join(output, `${label}-failure.json`), JSON.stringify({ error: error.stack, checks: results }, null, 2));
  console.error(error);
  app.exit(1);
});
