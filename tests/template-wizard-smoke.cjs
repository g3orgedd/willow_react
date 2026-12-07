const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const webUrl = process.argv.find(value => value.startsWith('--web='))?.slice(6);
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require(path.join(root, 'node_modules/electron')), [__filename, ...process.argv.slice(2)], {
    env, windowsHide: true, stdio: 'inherit', timeout: 240000,
  });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const label = webUrl ? 'web' : 'protected';
const output = path.join(__dirname, 'output', 'template-wizard');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(app.getPath('temp'), 'glyph-template-wizard', label + '-' + process.pid));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
const fontRenderer = createFontRendererService();
let window;
const results = [], errors = [];
const evaluate = script => window.webContents.executeJavaScript(script, true);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(expression) {
  for (let i = 0; i < 400; i++) { if (await evaluate(expression)) return; await delay(25); }
  throw new Error('Timed out: ' + expression);
}
async function settle() {
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  await evaluate('Promise.all(elNewTemplateModal.querySelector(".modal__card").getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{})))');
}
async function click(selector) { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await settle(); }
async function change(selector, value) {
  await evaluate(`(()=>{const control=document.querySelector(${JSON.stringify(selector)});control.value=${JSON.stringify(String(value))};control.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await settle();
}
async function fresh() {
  await evaluate('closeNewTemplateModal();$("btnNewTemplate").focus();$("btnNewTemplate").click()');
  await settle();
}
async function next() { await click('#btnBuilderNext'); }
async function flow(source) {
  await fresh(); await click('[data-builder-kind="preset-builder"]'); await next(); await next();
  await click(`[data-builder-source="${source}"]`); await next();
}
async function key(keyCode, modifiers = []) {
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  await settle();
}
async function capture(name) {
  await settle();
  fs.writeFileSync(path.join(output, `${label}-${name}.png`), (await window.webContents.capturePage()).toPNG());
}
async function test(name, run) {
  try { const detail = await run(); results.push({ name, pass: true, detail }); console.log('PASS ' + name); }
  catch (error) { results.push({ name, pass: false, error: error.stack }); console.error('FAIL ' + name + ': ' + error.message); }
}
const metricsScript = `(()=>{
  const card=elNewTemplateModal.querySelector('.modal__card'),content=card.querySelector('.templateWizard__content');
  const footer=card.querySelector('.templateWizard__footer'),active=card.querySelector('[data-builder-step]:not([hidden])');
  const c=card.getBoundingClientRect(),f=footer.getBoundingClientRect();
  const divider=getComputedStyle(footer,'::before');
  const inlineBounds=element=>{const {left,right}=element.getBoundingClientRect();return{left,right};};
  return{step:templateBuilderStep,width:innerWidth,height:innerHeight,card:{x:c.x,y:c.y,width:c.width,height:c.height,right:c.right,bottom:c.bottom},
    footer:{top:f.top,bottom:f.bottom},contentHeight:content.clientHeight,scrollHeight:content.scrollHeight,
    horizontalOverflow:content.scrollWidth-content.clientWidth,unused:content.clientHeight-active.offsetHeight,
    counter:$('templateBuilderProgress').textContent,segments:card.querySelectorAll('[data-builder-progress-step]:not([hidden])').length,
    current:card.querySelector('[aria-current="step"]')?.dataset.builderProgressStep,
    stepMeta:inlineBounds(card.querySelector('.templateWizard__stepMeta')),progress:inlineBounds($('templateBuilderSteps')),
    divider:{left:f.left+parseFloat(divider.left),right:f.right-parseFloat(divider.right)},
    inputs:[...active.querySelectorAll('input:not([type=hidden]),.customSelect__button')].filter(e=>e.getClientRects().length).map(e=>({
      id:e.id||e.getAttribute('aria-label'),...inlineBounds(e)}))};
})()`;
function assertLayout(m) {
  assert.ok(m.card.x >= -1 && m.card.y >= -1 && m.card.right <= m.width + 1 && m.card.bottom <= m.height + 1, JSON.stringify(m));
  assert.ok(m.footer.bottom <= m.card.bottom && m.footer.top >= m.card.y, JSON.stringify(m));
  assert.ok(m.horizontalOverflow <= 1, JSON.stringify(m));
  assert.ok(m.inputs.every(input => input.left >= m.card.x && input.right <= m.card.right + 1), JSON.stringify(m));
  if (m.step) assert.equal(m.current, String(m.step));
  if (m.step === 1) {
    assert.equal(m.inputs.length, 4);
    const fields = {
      left: Math.min(...m.inputs.map(input => input.left)),
      right: Math.max(...m.inputs.map(input => input.right)),
    };
    for (const [name, bounds] of Object.entries({ stepMeta: m.stepMeta, progress: m.progress, divider: m.divider })) {
      assert.ok(Math.abs(bounds.left - fields.left) < 0.01, `${name} left edge should align with the fields`);
      assert.ok(Math.abs(bounds.right - fields.right) < 0.01, `${name} right edge should align with the fields`);
    }
  }
}
app.whenReady().then(async () => {
  ipcMain.handle('glyph:list-fonts', () => createFontCatalogService().list());
  ipcMain.handle('glyph:render-font', (_event, request) => fontRenderer.render(request));
  ipcMain.handle('glyph:get-log-info', () => null);
  ipcMain.handle('glyph:flush-logs', () => null);
  ipcMain.on('glyph:log', () => {});
  ipcMain.on('glyph:get-system-tick-count', event => { event.returnValue = Math.trunc(require('node:os').uptime() * 1000) >>> 0; });
  protocol.handle('glyph', request => {
    const relative = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '') || 'index.html';
    const target = path.resolve(root, 'dist', relative);
    if (!target.startsWith(path.join(root, 'dist') + path.sep)) throw new Error('Invalid asset path');
    return net.fetch(pathToFileURL(target).toString());
  });
  window = new BrowserWindow({ show: false, width: 1600, height: 1000, webPreferences: {
    ...(webUrl ? {} : { preload: path.join(root, 'electron/preload.cjs') }), contextIsolation: true, sandbox: true,
    offscreen: true, backgroundThrottling: false,
  } });
  window.webContents.on('console-message', event => { if (event.level >= 2 && /Uncaught|Warning:|React.*warning/i.test(event.message)) errors.push(event.message); });
  await window.loadURL(webUrl || 'glyph://app/index.html');
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready && !!stage');
  await evaluate('setUiLanguage("ru");document.documentElement.dataset.theme="light"');

  await test('step height animates in both directions with the footer inside the card', async () => {
    await flow('party-code');
    const detail = await evaluate(`(()=>{
      const card=elNewTemplateModal.querySelector('.templateWizard'),height=()=>card.getBoundingClientRect().height;
      const initial=height();$('btnBuilderNext').click();
      const collapse=card.getAnimations().find(a=>a.id==='template-builder-resize');
      if(!collapse)throw new Error('Missing collapse animation');
      collapse.pause();collapse.currentTime=100;const shrinking=height();
      const inside=card.querySelector('.templateWizard__footer').getBoundingClientRect().bottom<=card.getBoundingClientRect().bottom;
      const timing=collapse.effect.getTiming();collapse.finish();const short=height();
      $('btnBuilderBack').click();const expand=card.getAnimations().find(a=>a.id==='template-builder-resize');
      expand.pause();expand.currentTime=100;const growing=height();expand.finish();
      return{initial,shrinking,short,growing,final:height(),inside,duration:timing.duration,easing:timing.easing};
    })()`);
    assert.ok(detail.short<detail.shrinking&&detail.shrinking<detail.initial,JSON.stringify(detail));
    assert.ok(detail.short<detail.growing&&detail.growing<detail.initial,JSON.stringify(detail));
    assert.equal(detail.final,detail.initial);assert.equal(detail.inside,true);
    assert.equal(detail.duration,200);assert.equal(detail.easing,'ease');return detail;
  });

  await test('rapid step reversal starts at the visible height and closing clears the resize', async () => {
    await flow('party-code');
    const detail = await evaluate(`(()=>{
      const card=elNewTemplateModal.querySelector('.templateWizard'),height=()=>card.getBoundingClientRect().height;
      $('btnBuilderNext').click();const first=card.getAnimations().find(a=>a.id==='template-builder-resize');
      first.pause();first.currentTime=80;const before=height();$('btnBuilderBack').click();
      const animations=card.getAnimations().filter(a=>a.id==='template-builder-resize');
      animations[0].pause();animations[0].currentTime=0;const after=height();
      closeNewTemplateModal();const remaining=card.getAnimations().filter(a=>a.id==='template-builder-resize').length;
      openNewTemplateModal();return{before,after,count:animations.length,remaining,inlineHeight:card.style.height};
    })()`);
    assert.ok(Math.abs(detail.before-detail.after)<1,JSON.stringify(detail));
    assert.equal(detail.count,1);assert.equal(detail.remaining,0);assert.equal(detail.inlineHeight,'');return detail;
  });

  await test('Create opens a compact unnumbered choice; empty branch has one real step and creates an empty document once', async () => {
    await fresh();
    assert.equal(await evaluate('$("btnBuilderNext").disabled && $("templateBuilderSteps").hidden && $("templateBuilderProgress").hidden'), true);
    const choice = await evaluate(metricsScript); assertLayout(choice); assert.ok(choice.unused < 12 && choice.card.height < 450, JSON.stringify(choice));
    await capture('choose');
    await click('[data-builder-kind="empty"]'); await next();
    const base = await evaluate(metricsScript); assertLayout(base); assert.equal(base.segments, 1); assert.equal(base.counter, 'Шаг 1 из 1');
    assert.equal(await evaluate('$("btnBuilderNext").hidden && !$("btnCreateNewTemplate").hidden'), true);
    const columns = await evaluate('(()=>{const a=$("newTemplatePrinterModel")._customSelectButton.getBoundingClientRect(),b=$("newTemplatePrintMode")._customSelectButton.getBoundingClientRect();return{sameRow:a.top===b.top,separate:b.left>a.right}})()');
    assert.deepEqual(columns, { sameRow: true, separate: true }); await capture('base');
    await click('#btnCreateNewTemplate');
    assert.equal(await evaluate('elNewTemplateModal.classList.contains("hidden") && state.fields.length===0 && !!state.xmlDoc'), true);
    assert.equal(await evaluate('createTemplateFromBuilderDialog()'), false);
    return { choice, base };
  });

  await test('all printer heads retain their dimensions, modes, dynamic hints and shared number arrows', async () => {
    await fresh(); await click('[data-builder-kind="empty"]'); await next();
    const models = await evaluate('[...$("newTemplatePrinterModel").options].map(option=>option.value)');
    const checked = [];
    for (const model of models) {
      await change('#newTemplatePrinterModel', model);
      const detail = await evaluate('({model:$("newTemplatePrinterModel").value,width:Number($("newTemplateWidth").value),max:Number($("newTemplateWidth").max),expected:getTemplateMaxImageWidthInternal($("newTemplatePrinterModel").value)/100,hint:$("builderSizeHint").textContent,number:!!$("newTemplateWidth")._customNumberRoot})');
      assert.equal(detail.width, detail.expected); assert.equal(detail.max, detail.expected); assert.ok(detail.hint.includes(detail.expected.toFixed(2))); assert.equal(detail.number, true); checked.push(detail);
    }
    await change('#newTemplatePrintMode', 'Intermittent');
    assert.equal(await evaluate('readTemplateBuilderDraft().base.printMode'), 'Intermittent'); return checked;
  });

  await test('server DataMatrix SN, format, module and selected fields survive Back/Next; summary reflects the draft', async () => {
    await flow('server-full'); await change('#builderSymbolSize', '36X36'); await change('#builderModuleSize', '0.42');
    await click('[data-builder-sn-length="13"]'); await next();
    await click('[data-builder-field="party"]'); await click('[data-builder-field="productDate"]');
    assert.equal(await evaluate('$("builderFieldsCount").textContent'), 'Выбрано: 2 из 6');
    await click('#btnBuilderBack');
    assert.deepEqual(await evaluate('readTemplateBuilderDraft().dataMatrix'), { symbolSize: '36X36', snValue: '0000000000000', moduleSize: 0.42 });
    await next(); assert.equal(await evaluate('document.querySelector("[data-builder-field=party]").checked'), true);
    await next();
    const text = await evaluate('$("builderSummary").textContent');
    for (const value of ['36 × 36', '0.42', 'SN 13', 'Партия', 'Дата производства', 'Все данные с сервера']) assert.ok(text.includes(value), text);
    assert.equal(await evaluate('$("btnCreateNewTemplate").disabled'), false); await capture('server-summary');
    await click('#btnCreateNewTemplate');
    const created = await evaluate('({symbol:state.fields.find(f=>f.barcode?.dataMatrix).barcode.dataMatrix.symbolSize,sn:state.fields.find(f=>f.name==="SN").data.defaultValue,fields:state.fields.map(f=>f.name)})');
    assert.equal(created.symbol, '36X36'); assert.equal(created.sn.length, 13); assert.ok(created.fields.includes('PARTY') && created.fields.includes('PRODUCT_DATE')); return created;
  });

  await test('printer-generated date/time details are retained and review includes formats and offsets', async () => {
    await flow('server-dm-printer-rest'); await next();
    for (const field of ['productDate', 'expirationDate', 'time']) await click(`[data-builder-field="${field}"]`);
    assert.equal(await evaluate('$("builderFieldsCount").textContent'), 'Выбрано: 3 из 3');
    await change('[data-builder-date-format="expirationDate"]', 'dd/MMM/yyyy::ru');
    await evaluate('document.querySelector("[data-builder-offset-days=expirationDate]").focus()');
    await change('[data-builder-offset-days="expirationDate"]', 270);
    assert.equal(await evaluate('document.activeElement===document.querySelector("[data-builder-offset-days=expirationDate]")'), true);
    await click('[data-builder-field="expirationDate"]'); await click('[data-builder-field="expirationDate"]');
    assert.equal(await evaluate('document.querySelector("[data-builder-offset-days=expirationDate]").value'), '270');
    await change('#builderTimeFormat', 'HH:mm:ss');
    await capture('printer-fields'); await next();
    const text = await evaluate('$("builderSummary").textContent');
    for (const value of ['Расчётная дата', '270', 'dd.MMM.yyyy', 'Русский', 'HH:mm:ss', 'Только DataMatrix с сервера']) assert.ok(text.includes(value), text);
    await click('#btnBuilderBack');
    assert.equal(await evaluate('document.querySelector("[data-builder-offset-days=expirationDate]").value'), '270');
    await next(); await click('#btnCreateNewTemplate');
    const fields = await evaluate('state.fields.map(field=>({name:field.name,type:field.fldType}))');
    assert.ok(fields.some(field=>field.name==='EXP_DATE' && field.type==='OffsetDateText')); assert.ok(fields.some(field=>field.name==='TIME')); return fields;
  });

  await test('all batch GTIN/counter/weight combinations have accurate review and unchanged segment recipes', async () => {
    const checked = [];
    for (const gtin of ['GTIN', 'GTIN2']) for (const counter of [false, true]) for (const weight of [false, true]) {
      await flow('party-code');
      await click(`[data-builder-party-gtin="${gtin}"]`); await click(`[data-builder-box-counter="${counter}"]`); await click(`[data-builder-party-weight="${weight}"]`);
      assert.equal(await evaluate('$("builderSnLengthRow").hidden'), true);
      if (weight) assert.equal(await evaluate('$("builderSymbolSize").value'), '24X24');
      if (gtin==='GTIN2' && counter && weight) await capture('batch-dm');
      await next(); await next();
      const detail = await evaluate(`(()=>{const draft=readTemplateBuilderDraft(),expected=getPartyCodeComposition(${counter},${JSON.stringify(gtin)},${weight}).requiredSegments,preview=generateTemplatePreset(draft);return{summary:$('builderSummary').textContent,expected,actual:preview.fields.find(field=>field.barcode?.dataMatrix).barcode.dataMatrix.segments.map(segment=>segment.srcField)}})()`);
      assert.deepEqual(detail.actual, detail.expected);
      for (const value of [gtin, counter?'Со счётчиком':'Без счётчика', weight?'С весом':'Без веса', 'Не выбраны']) assert.ok(detail.summary.includes(value), detail.summary);
      if (gtin==='GTIN2' && counter && weight) await capture('batch-summary');
      await click('#btnCreateNewTemplate');
      assert.deepEqual(await evaluate('state.fields.find(field=>field.barcode?.dataMatrix).barcode.dataMatrix.segments.map(segment=>segment.srcField)'), detail.expected);
      checked.push({ gtin, counter, weight, segments: detail.actual });
    }
    await flow('party-code'); await next(); await click('[data-builder-field="party"]'); await next();
    assert.equal(await evaluate('$("builderSummary").textContent.includes("Ввод на принтере")'), true);
    return checked;
  });

  await test('source-specific options stay conditional and selection counters follow the available fields', async () => {
    await flow('party-code'); await click('[data-builder-party-gtin="GTIN2"]');
    for (const source of ['server-full', 'server-dm-printer-rest', 'party-code']) {
      await click('#btnBuilderBack'); await click(`[data-builder-source="${source}"]`); await next();
      const party = source==='party-code';
      assert.equal(await evaluate('!$("builderPartyWeightOptions").hidden && !$("builderPartyGtinRow").hidden && !$("builderPartyOptions").hidden'), party);
      assert.equal(await evaluate('!$("builderSnLengthRow").hidden'), !party);
    }
    assert.equal(await evaluate('readTemplateBuilderDraft().partyCode.gtinFieldName'), 'GTIN2');
  });

  await test('invalid configurations show a specific error and cannot create; valid review can recover', async () => {
    await flow('server-full'); await change('#newTemplateWidth', 1); await change('#newTemplateHeight', 1); await next(); await next();
    assert.equal(await evaluate('$("btnCreateNewTemplate").disabled'), true);
    assert.ok((await evaluate('$("builderValidation").textContent')).includes('Не помещаются объекты'));
    assert.equal(await evaluate('createTemplateFromBuilderDialog()'), false);
    assert.equal(await evaluate('!elNewTemplateModal.classList.contains("hidden")'), true);
    await change('#newTemplateWidth', 53.33); await change('#newTemplateHeight', 75);
    assert.equal(await evaluate('$("btnCreateNewTemplate").disabled'), false);
  });

  await test('keyboard radio choice, focus trap, dropdown portal, checkbox Enter/Space and Escape return focus', async () => {
    await fresh(); await key('Tab'); await key('Tab'); await key('Down');
    assert.equal(await evaluate('readTemplateBuilderDraft().creationKind'), 'preset-builder');
    await next();
    await evaluate('$("newTemplatePrinterModel")._customSelectButton.focus()'); await key('Space');
    assert.equal(await evaluate('!!document.activeElement.closest("#customSelectMenu")'), true);
    await key('End'); await key('Return');
    assert.equal(await evaluate('document.activeElement===$("newTemplatePrinterModel")._customSelectButton'), true);
    await key('Space'); await key('Escape');
    assert.equal(await evaluate('!elNewTemplateModal.classList.contains("hidden") && $("customSelectMenu").hidden'), true);
    await evaluate('getTemplateBuilderFocusableControls().at(-1).focus()'); await key('Tab');
    assert.equal(await evaluate('document.activeElement===getTemplateBuilderFocusableControls()[0]'), true);
    await key('Tab', ['shift']); assert.equal(await evaluate('document.activeElement===getTemplateBuilderFocusableControls().at(-1)'), true);
    await next(); await click('[data-builder-source="server-full"]'); await next(); await next();
    await evaluate('document.querySelector("[data-builder-field=party]").focus()'); await key('Return');
    assert.equal(await evaluate('document.querySelector("[data-builder-field=party]").checked'), true);
    await key('Space'); assert.equal(await evaluate('document.querySelector("[data-builder-field=party]").checked'), false);
    await key('Escape'); assert.equal(await evaluate('elNewTemplateModal.classList.contains("hidden") && document.activeElement.id==="btnNewTemplate"'), true);
    await fresh(); await click('#btnCloseNewTemplate'); assert.equal(await evaluate('document.activeElement.id'), 'btnNewTemplate');
  });

  await test('reduced motion reveals date controls without transitions or unnecessary space', async () => {
    window.webContents.debugger.attach('1.3');
    try {
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await flow('server-dm-printer-rest'); await next(); await click('[data-builder-field="expirationDate"]');
      assert.equal(await evaluate('elNewTemplateModal.querySelector(".templateWizard").getAnimations().filter(a=>a.id==="template-builder-resize").length'),0);
      const detail=await evaluate('(()=>{const settings=document.querySelector("[data-builder-settings=expirationDate]");return{reduced:matchMedia("(prefers-reduced-motion: reduce)").matches,transition:getComputedStyle(settings).transitionDuration,offset:document.querySelector("[data-builder-offset=expirationDate]").getBoundingClientRect().height}})()');
      assert.equal(detail.reduced,true); assert.equal(detail.transition,'0s'); assert.ok(detail.offset>40); return detail;
    } finally {
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
      window.webContents.debugger.detach();
    }
  });

  const configs = [
    { width:1600, height:1000, zoom:1 }, { width:1000, height:760, zoom:1.25 },
    { width:1000, height:760, zoom:1.5 }, { width:1000, height:760, zoom:2 },
    { width:640, height:640, zoom:1 }, { width:390, height:700, zoom:1 },
    { width:800, height:600, zoom:2 },
  ];
  for (const config of configs) for (const language of ['en','ru']) for (const theme of ['light','dark']) {
    await test(`all steps fit ${config.width}x${config.height} ${config.zoom*100}% ${language} ${theme}`, async () => {
      window.setSize(config.width, config.height); window.webContents.setZoomFactor(config.zoom);
      await evaluate(`setUiLanguage('${language}');document.documentElement.dataset.theme='${theme}'`);
      await fresh(); const metrics = [];
      for (let step=0;step<=5;step++) {
        if (step===0) await click('[data-builder-kind="preset-builder"]');
        if (step===2) await click('[data-builder-source="server-dm-printer-rest"]');
        if (step===4) for (const field of ['productDate','expirationDate','time']) await click(`[data-builder-field="${field}"]`);
        const m = await evaluate(metricsScript); assertLayout(m); metrics.push(m);
        if (m.scrollHeight>m.contentHeight) {
          const bottom = await evaluate(`(()=>{const content=elNewTemplateModal.querySelector('.templateWizard__content');content.scrollTop=content.scrollHeight;const active=document.querySelector('[data-builder-step="${step}"]');return{last:active.getBoundingClientRect().bottom,bottom:content.getBoundingClientRect().bottom}})()`);
          assert.ok(bottom.last<=bottom.bottom+1,JSON.stringify(bottom));
        }
        if (config.width===390 && language==='ru' && theme==='light' && step===4) await capture('mobile-fields');
        if (config.zoom===2 && config.width===800 && language==='ru' && theme==='dark' && step===5) await capture('200-percent-summary');
        if (step<5) await next();
      }
      return metrics;
    });
  }
  await test('runtime reports no React warnings or uncaught console errors', async () => { assert.deepEqual(errors,[]); });
  fs.writeFileSync(path.join(output, `${label}-results.json`), JSON.stringify(results,null,2));
  const failed=results.filter(result=>!result.pass);
  console.log(JSON.stringify({label,passed:results.length-failed.length,failed:failed.length,output}));
  fontRenderer.dispose(); app.exit(failed.length?1:0);
}).catch(error=>{console.error(error.stack);fontRenderer.dispose();app.exit(1);});
