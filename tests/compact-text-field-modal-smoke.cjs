const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const webUrl = process.argv.find(value => value.startsWith('--web='))?.slice(6);
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require(path.join(root, 'node_modules/electron')), [__filename, ...process.argv.slice(2)], {
    env, windowsHide: true, encoding: 'utf8', timeout: 120000,
  });
  process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const label = webUrl ? 'web' : 'protected';
const output = path.join(__dirname, 'output', 'compact-text-field-modal');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(app.getPath('temp'), 'glyph-compact-text-field-modal', label + '-' + process.pid));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
const fontRenderer = createFontRendererService();
let window;
const results = [];
const evaluate = script => window.webContents.executeJavaScript(script, true);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(expression) {
  for (let i = 0; i < 300; i++) { if (await evaluate(expression)) return; await delay(25); }
  throw new Error('Timed out: ' + expression);
}
async function settle() {
  await evaluate('Promise.all([...nativeTextPreviewPending.values()])');
  await waitFor('nativeTextPreviewPending.size===0');
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
}
async function fresh() {
  await evaluate("closeTextFieldModal();loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53,50));setZoom(100);openTextFieldModal()");
  await settle();
}
async function finishModeResize() {
  await evaluate(`Promise.all(elTextFieldModal.querySelector('.modal__card').getAnimations()
    .filter(animation=>animation.id==='text-field-mode-resize').map(animation=>animation.finished.catch(()=>{})))`);
}
async function catalog() {
  await evaluate("document.querySelector('label[for=\"textFieldModePresets\"]').click()");
  await finishModeResize();
}
async function click(id) { await evaluate(`document.querySelector('[data-text-preset-row="${id}"]').click()`); }
async function choose(id, value) {
  await evaluate(`getTextFieldPresetValueControl(${JSON.stringify(id)})._customSelectButton.click()`);
  await evaluate(`(()=>{const option=[...document.querySelectorAll('#customSelectMenu .customSelectOption')].find(option=>option.textContent===${JSON.stringify(value)});if(!option)throw new Error('Option missing');option.click()})()`);
}
async function capture(name) {
  await settle();
  await finishModeResize();
  fs.writeFileSync(path.join(output, label + '-' + name + '.png'), (await window.webContents.capturePage()).toPNG());
}
async function test(name, run) {
  try { const detail = await run(); results.push({ name, pass: true, detail }); console.log('PASS ' + name); }
  catch (error) { results.push({ name, pass: false, error: error.stack }); console.error('FAIL ' + name + ': ' + error.message); }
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
  await window.loadURL(webUrl || 'glyph://app/index.html');
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready && !!stage');
  await evaluate(`globalThis.__compactCommit=()=>{
    const rect=elCanvasHost.getBoundingClientRect();
    stage.setPointersPositions({clientX:rect.left+stage.x()+mmToPx(8),clientY:rect.top+stage.y()+mmToPx(10)});
    return tryCommitPendingCanvasPlacement({evt:{cancelable:true,preventDefault(){}}},'mouse');
  };true`);

  await test('mode resize expands and collapses smoothly using the shared 200 ms easing', async () => {
    await fresh();
    const detail = await evaluate(`(()=>{
      const card=elTextFieldModal.querySelector('.modal__card'),height=()=>card.getBoundingClientRect().height;
      const fixed=height();elTextFieldModePresets.click();
      const expand=card.getAnimations().find(a=>a.id==='text-field-mode-resize');
      if(!expand)throw new Error('Expansion animation missing');
      expand.pause();expand.currentTime=100;
      const mid=height(),footer=card.querySelector('.modal__actions').getBoundingClientRect();
      const inside=footer.bottom<=card.getBoundingClientRect().bottom;
      const timing=expand.effect.getTiming();expand.finish();const expanded=height();
      elTextFieldModeFixed.click();const collapse=card.getAnimations().find(a=>a.id==='text-field-mode-resize');
      if(!collapse)throw new Error('Collapse animation missing');
      collapse.pause();collapse.currentTime=100;const shrinking=height();collapse.finish();
      return{fixed,mid,expanded,shrinking,final:height(),inside,duration:timing.duration,easing:timing.easing};
    })()`);
    assert.equal(detail.duration,200);assert.equal(detail.easing,'ease');
    assert.ok(detail.mid>detail.fixed&&detail.mid<detail.expanded,JSON.stringify(detail));
    assert.ok(detail.shrinking>detail.fixed&&detail.shrinking<detail.expanded,JSON.stringify(detail));
    assert.equal(detail.final,detail.fixed);assert.equal(detail.inside,true);
    return detail;
  });
  await test('rapid reversals start at the visible size and close/reopen clears resize animations', async () => {
    await fresh();
    const detail = await evaluate(`(()=>{
      const card=elTextFieldModal.querySelector('.modal__card'),height=()=>card.getBoundingClientRect().height;
      const fixed=height();elTextFieldModePresets.click();
      const expand=card.getAnimations().find(a=>a.id==='text-field-mode-resize');
      expand.pause();expand.currentTime=75;const before=height();elTextFieldModeFixed.click();
      const reversal=card.getAnimations().filter(a=>a.id==='text-field-mode-resize');
      reversal[0].pause();reversal[0].currentTime=0;const after=height();
      elTextFieldModePresets.click();closeTextFieldModal();const active=card.getAnimations().filter(a=>a.id==='text-field-mode-resize').length;
      openTextFieldModal();return{fixed,before,after,count:reversal.length,active,reopened:height(),hidden:elTextFieldPresetList.hidden,inlineHeight:card.style.height};
    })()`);
    assert.ok(Math.abs(detail.before-detail.after)<1,JSON.stringify(detail));
    assert.equal(detail.count,1);assert.equal(detail.active,0);assert.equal(detail.hidden,true);
    assert.equal(detail.reopened,detail.fixed);assert.equal(detail.inlineHeight,'');return detail;
  });
  await test('reduced motion switches immediately without a resize animation', async () => {
    await fresh();
    const detail = await evaluate(`(()=>{
      const original=window.matchMedia;
      window.matchMedia=query=>query==='(prefers-reduced-motion: reduce)'?{matches:true}:original.call(window,query);
      try{elTextFieldModePresets.click();const card=elTextFieldModal.querySelector('.modal__card');
        const expanded=card.getBoundingClientRect().height,active=card.getAnimations().filter(a=>a.id==='text-field-mode-resize').length;
        elTextFieldModeFixed.click();return{active,expanded,fixed:card.getBoundingClientRect().height};
      }finally{window.matchMedia=original;}
    })()`);
    assert.equal(detail.active,0);assert.ok(detail.expanded>detail.fixed);return detail;
  });
  await test('SN/C3 fade out before removal and restore the preview without changing card height', async () => {
    await fresh(); await catalog();
    for (const id of ['sn','c3']) {
      await click(id);
      await evaluate(`Promise.all(document.querySelector('[data-text-preset-row="${id}"]').getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{})))`);
      const details = await evaluate(`(()=>{
        const card=document.querySelector('[data-text-preset-row="${id}"]'),row=card.querySelector('.textPresetCard__variantRow'),preview=card.querySelector('.textPresetCard__preview');
        const height=card.getBoundingClientRect().height;card.querySelector('input').click();getComputedStyle(row).opacity;
        const fades=card.getAnimations({subtree:true}).filter(animation=>animation.transitionProperty==='opacity');
        fades.forEach(animation=>{animation.pause();animation.currentTime=80;});
        const mid={opacity:Number(getComputedStyle(row).opacity),display:getComputedStyle(row).display,
          disabled:getTextFieldPresetValueControl('${id}').disabled,hidden:row.hidden,height:card.getBoundingClientRect().height};
        card.getAnimations({subtree:true}).forEach(animation=>animation.finish());
        return{height,mid,finalDisplay:getComputedStyle(row).display,previewOpacity:Number(getComputedStyle(preview).opacity),finalHeight:card.getBoundingClientRect().height};
      })()`);
      assert.ok(details.mid.opacity>0&&details.mid.opacity<1,JSON.stringify(details));
      assert.notEqual(details.mid.display,'none');assert.equal(details.mid.hidden,true);assert.equal(details.mid.disabled,true);
      assert.equal(details.mid.height,details.height);assert.equal(details.finalHeight,details.height);
      assert.equal(details.finalDisplay,'none');assert.equal(details.previewOpacity,1);
    }
  });
  await test('fixed mode is compact, hides the catalog and adds DefaultText', async () => {
    await fresh();
    assert.equal(await evaluate('elTextFieldPresetList.hidden&&!elBtnConfirmTextField.disabled&&document.getElementById("textFieldSelectionCount").hidden'), true);
    assert.ok(await evaluate('elTextFieldModal.querySelector(".modal__card").getBoundingClientRect().height<310'));
    await capture('fixed');
    await evaluate('elBtnConfirmTextField.click()');
    assert.equal(await evaluate('pendingCanvasPlacement.fldType'), 'FixedText');
    assert.equal(await evaluate('__compactCommit()'), true); await settle();
    assert.deepEqual(await evaluate('state.fields.map(field=>({type:field.fldType,value:getStoredTextFieldValue(field)}))'), [{ type: 'FixedText', value: 'DefaultText' }]);
  });
  await test('catalog groups follow printed properties and standard cards are 60–76 px', async () => {
    await fresh(); const before = await evaluate('snapshotState()'); await catalog();
    const details = await evaluate(`(()=>{
      const groups=[...document.querySelectorAll('.textPresetGroup')].map(group=>[...group.querySelectorAll('[data-text-preset]')].map(input=>input.dataset.textPreset));
      return {groups,expected:[true,false].map(printed=>TEXT_FIELD_PRESETS.filter(p=>p.printed===printed).map(p=>p.id)),
        heights:[...document.querySelectorAll('.textPresetCard')].map(card=>card.getBoundingClientRect().height),
        preview:{text:document.querySelector('[data-text-preset-preview="kripto2"]').textContent,
          title:document.querySelector('[data-text-preset-preview="kripto2"]').title,
          whiteSpace:getComputedStyle(document.querySelector('[data-text-preset-preview="kripto2"]')).whiteSpace}};
    })()`);
    assert.deepEqual(details.groups, details.expected);
    assert.equal(details.heights.length, 17); assert.ok(details.heights.every(height => height >= 60 && height <= 76), JSON.stringify(details.heights));
    assert.equal(details.preview.text, '0'.repeat(44)); assert.equal(details.preview.title, details.preview.text); assert.equal(details.preview.whiteSpace, 'nowrap');
    assert.equal(await evaluate('elBtnConfirmTextField.disabled&&elTextFieldPresetError.textContent===""&&document.getElementById("textFieldSelectionCount").textContent.endsWith("0")'), true);
    assert.equal(await evaluate('snapshotState()'), before);
    await capture('catalog'); return details;
  });
  await test('variants replace the preview, keep card height and preserve selected values', async () => {
    assert.equal(await evaluate('document.querySelector("[data-text-preset-variant=sn]").hidden'), true);
    await click('sn');
    assert.equal(await evaluate('!document.querySelector("[data-text-preset-variant=sn]").hidden&&elBtnConfirmTextField.disabled&&elTextFieldPresetError.textContent===""'), true);
    await evaluate(`Promise.all(document.querySelector('[data-text-preset-row=sn]').getAnimations({subtree:true}).map(animation=>animation.finished.catch(()=>{})))`);
    const geometry = await evaluate(`(()=>{
      const card=document.querySelector('[data-text-preset-row=sn]'),neighbor=document.querySelector('[data-text-preset-row=c1]');
      const button=getTextFieldPresetValueControl('sn')._customSelectButton;
      const r=button.getBoundingClientRect(),heading=card.querySelector('.textPresetCard__heading').getBoundingClientRect(),meta=card.querySelector('.textPresetCard__meta').getBoundingClientRect();
      return{height:card.getBoundingClientRect().height,neighbor:neighbor.getBoundingClientRect().height,
        aligned:Math.abs(r.left-heading.left)<1,between:r.top>=heading.bottom&&r.bottom<=meta.top,
        previewHidden:getComputedStyle(card.querySelector('.textPresetCard__preview')).display==='none'};
    })()`);
    assert.ok(Math.abs(geometry.height-geometry.neighbor)<1,JSON.stringify(geometry));
    assert.ok(geometry.height<=76,JSON.stringify(geometry));
    assert.equal(geometry.aligned,true);assert.equal(geometry.between,true);assert.equal(geometry.previewHidden,true);
    await choose('sn', '0000000000000');
    assert.equal(await evaluate('document.getElementById("textPreset-sn").checked&&!elBtnConfirmTextField.disabled'), true);
    await click('c3'); assert.equal(await evaluate('elBtnConfirmTextField.disabled'), true);
    await choose('c3', '~d02993');
    await click('sn'); await click('sn');
    assert.equal(await evaluate('getTextFieldPresetValueControl("sn").value'), '0000000000000');
    await evaluate('elTextFieldModeFixed.click()'); assert.equal(await evaluate('elTextFieldPresetList.hidden'), true);
    await catalog(); assert.equal(await evaluate('getTextFieldPresetValueControl("c3").value'), '~d02993');
    await evaluate('document.querySelector("[data-text-preset-row=c3]").scrollIntoView({block:"center"})');
    await capture('variants');
  });
  await test('multi-add preserves full values, ordering, 5 mm stacking, selection and one Undo/Redo step', async () => {
    await click('kripto2'); await click('product_date');
    const before = await evaluate('history.undo.length');
    await evaluate('elBtnConfirmTextField.click()');
    assert.deepEqual(await evaluate('pendingCanvasPlacement.resolved.map(item=>item.preset.name)'), ['KRIPTO2', 'SN', 'C3', 'PRODUCT_DATE']);
    assert.equal(await evaluate('state.fields.length'), 0);
    assert.equal(await evaluate('__compactCommit()'), true); await settle();
    const fields = await evaluate('state.fields.map(field=>({name:field.name,value:getStoredTextFieldValue(field),y:field.geom.y,max:field.data.maxChars,printed:field.printed}))');
    assert.deepEqual(fields.map(field => field.value), ['0'.repeat(44), '0'.repeat(13), '~d02993', '0000000000']);
    assert.deepEqual(fields.map(field => field.y), [1000, 1500, 2000, 2500]);
    assert.deepEqual(fields.map(field => field.max), [44, 13, 7, null]);
    assert.deepEqual(fields.map(field => field.printed), [false, false, false, true]);
    assert.equal(await evaluate('history.undo.length'), before + 1);
    assert.equal(await evaluate('getSelectedFields().length'), 4);
    await evaluate('undo()'); assert.equal(await evaluate('state.fields.length'), 0);
    await evaluate('redo()'); await settle();
    assert.deepEqual(await evaluate('state.fields.map(field=>getStoredTextFieldValue(field))'), fields.map(field => field.value));
  });
  await test('existing presets remain readable, neutral and disabled without disabling other presets', async () => {
    await evaluate('openTextFieldModal();elTextFieldModePresets.click()');
    const details = await evaluate(`(()=>{const row=document.querySelector('[data-text-preset-row="sn"]');
      return {disabled:document.getElementById('textPreset-sn').disabled,status:row.querySelector('.textPresetCard__status').textContent,
        color:getComputedStyle(row.querySelector('.textPresetCard__status')).color,error:getComputedStyle(elTextFieldPresetError).color,
        opacity:getComputedStyle(row).opacity,other:document.getElementById('textPreset-gtin').disabled};})()`);
    assert.equal(details.disabled, true); assert.equal(details.other, false); assert.equal(details.opacity, '1'); assert.notEqual(details.color, details.error);
    assert.ok(details.status === 'Already added' || details.status === 'Уже добавлено');
    await click('sn'); assert.equal(await evaluate('getSelectedTextFieldPresets().length'), 0);
    await capture('already-added');
  });
  await test('checkbox Enter/Space, segmented arrows and Escape keep native keyboard behavior', async () => {
    await fresh(); await catalog();
    await evaluate('document.getElementById("textPreset-gtin").focus()');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' }); window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
    await waitFor('document.getElementById("textPreset-gtin").checked');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' }); window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' });
    await waitFor('!document.getElementById("textPreset-gtin").checked');
    await evaluate('elTextFieldModePresets.focus()');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Left' }); window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Left' });
    await waitFor('elTextFieldModeFixed.checked&&elTextFieldPresetList.hidden');
    await catalog(); await click('sn'); await evaluate('getTextFieldPresetValueControl("sn")._customSelectButton.click()');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' }); window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    await waitFor('elTextFieldModal.classList.contains("hidden")');
    assert.equal(await evaluate('document.getElementById("customSelectMenu").hidden'), true);
  });

  await test('variant menus support keyboard focus, arrows, Enter, Space and Tab', async () => {
    await fresh(); await catalog(); await click('sn');
    const key = value => {
      window.webContents.sendInputEvent({ type: 'keyDown', keyCode: value });
      window.webContents.sendInputEvent({ type: 'keyUp', keyCode: value });
    };
    await evaluate('getTextFieldPresetValueControl("sn")._customSelectButton.focus()');
    key('Return'); await waitFor('!!document.activeElement.closest("#customSelectMenu")');
    key('Down'); await waitFor('document.activeElement.textContent==="000000"');
    key('Return'); await waitFor('getTextFieldPresetValueControl("sn").value==="000000"');
    assert.equal(await evaluate('document.activeElement===getTextFieldPresetValueControl("sn")._customSelectButton&&!elBtnConfirmTextField.disabled'), true);
    key('Down'); await waitFor('!!document.activeElement.closest("#customSelectMenu")');
    key('End'); await waitFor('document.activeElement.textContent==="0000000000000"');
    key('Space'); await waitFor('getTextFieldPresetValueControl("sn").value==="0000000000000"');
    key('Return'); await waitFor('!!document.activeElement.closest("#customSelectMenu")');
    key('Tab'); await waitFor('document.getElementById("customSelectMenu").hidden');
    assert.equal(await evaluate('document.activeElement.id'), 'textPreset-c1');
    assert.equal(await evaluate('document.getElementById("textPreset-sn").checked'), true);
  });
  await test('variant menu stays above the footer and within the viewport at 200% zoom', async () => {
    window.setSize(800, 600); window.webContents.setZoomFactor(2);
    await waitFor('innerWidth===400&&innerHeight===300'); await delay(120);
    await fresh(); await catalog(); await click('sn');
    await evaluate('getTextFieldPresetValueControl("sn")._customSelectButton.scrollIntoView({block:"center"})');
    await settle();
    await evaluate('getTextFieldPresetValueControl("sn")._customSelectButton.click()');
    await delay(160);
    const bounds = await evaluate(`(()=>{const menu=document.getElementById('customSelectMenu'),r=menu.getBoundingClientRect();
      return{top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:innerWidth,height:innerHeight,
        menuWidth:r.width,buttonWidth:getTextFieldPresetValueControl('sn')._customSelectButton.getBoundingClientRect().width,
        topmost:!!document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest('#customSelectMenu'),
        footerBottom:elTextFieldModal.querySelector('.modal__actions').getBoundingClientRect().bottom};})()`);
    assert.ok(bounds.top>=0&&bounds.bottom<=bounds.height&&bounds.left>=0&&bounds.right<=bounds.width,JSON.stringify(bounds));
    assert.equal(bounds.topmost,true,JSON.stringify(bounds)); assert.ok(bounds.footerBottom<=bounds.height);
    assert.ok(Math.abs(bounds.menuWidth-210)<1,JSON.stringify(bounds));assert.ok(Math.abs(bounds.buttonWidth-210)<1,JSON.stringify(bounds));
    await capture('menu-200');
    await evaluate('closeTextFieldModal()'); window.webContents.setZoomFactor(1); window.setSize(1600,1000);
    return bounds;
  });

  for (const config of [
    { width: 1600, height: 1000, zoom: 1 }, { width: 1600, height: 1000, zoom: 1.25 },
    { width: 1600, height: 1000, zoom: 1.5 }, { width: 1600, height: 1000, zoom: 2 },
    { width: 640, height: 900, zoom: 1 }, { width: 1000, height: 420, zoom: 1 },
    { width: 800, height: 600, zoom: 2 },
  ]) for (const language of ['en', 'ru']) for (const theme of ['light', 'dark']) {
    await test(`layout ${config.width}x${config.height} ${config.zoom * 100}% ${language} ${theme}`, async () => {
      window.setSize(config.width, config.height); window.webContents.setZoomFactor(config.zoom);
      await evaluate(`setUiLanguage(${JSON.stringify(language)});document.documentElement.dataset.theme=${JSON.stringify(theme)};true`);
      await fresh(); await catalog();
      const metrics = await evaluate(`(()=>{
        const card=elTextFieldModal.querySelector('.modal__card'),header=elTextFieldModal.querySelector('.modal__header'),footer=elTextFieldModal.querySelector('.modal__actions');
        const bounds=node=>{const r=node.getBoundingClientRect();return{top:r.top,bottom:r.bottom,left:r.left,right:r.right}};
        const before={header:bounds(header),footer:bounds(footer)};elTextFieldPresetList.scrollTop=elTextFieldPresetList.scrollHeight;
        return {viewport:{w:innerWidth,h:innerHeight},card:bounds(card),before,after:{header:bounds(header),footer:bounds(footer)},
          columns:getComputedStyle(elTextFieldModal.querySelector('.textPresetList')).gridTemplateColumns.split(' ').length,
          scrollable:elTextFieldPresetList.scrollHeight>elTextFieldPresetList.clientHeight,
          overflow:card.scrollWidth>card.clientWidth||elTextFieldPresetList.scrollWidth>elTextFieldPresetList.clientWidth,
          count:document.getElementById('textFieldSelectionCount').textContent,
          group:document.getElementById('textFieldGroupService').textContent};
      })()`);
      assert.ok(metrics.card.top >= 0 && metrics.card.bottom <= metrics.viewport.h + 1, JSON.stringify(metrics));
      assert.ok(metrics.before.header.top >= 0 && metrics.before.footer.bottom <= metrics.viewport.h + 1);
      assert.deepEqual(metrics.before, metrics.after); assert.equal(metrics.overflow, false);
      assert.equal(metrics.columns, metrics.viewport.w <= 720 ? 1 : 2);
      assert.equal(metrics.count, language === 'ru' ? 'Выбрано: 0' : 'Selected: 0');
      assert.equal(metrics.group, language === 'ru' ? 'Служебные поля' : 'Service fields');
      if ((config.width === 1600 && config.zoom === 1 && language === 'en' && theme === 'light') ||
          (config.width === 640 && language === 'ru' && theme === 'dark') ||
          (config.zoom === 2 && config.width === 800 && language === 'ru' && theme === 'light')) {
        await evaluate('elTextFieldPresetList.scrollTop=0'); await capture(`layout-${config.width}-${config.zoom}-${language}-${theme}`);
      }
      return metrics;
    });
  }
  fs.writeFileSync(path.join(output, label + '-results.json'), JSON.stringify(results, null, 2));
  const failed = results.filter(result => !result.pass);
  console.log(JSON.stringify({ label, passed: results.length - failed.length, failed: failed.length, output }));
  fontRenderer.dispose(); app.exit(failed.length ? 1 : 0);
}).catch(error => { console.error(error.stack); fontRenderer.dispose(); app.exit(1); });
