// Run with a local Glyph dev server. --sample=<ciff> also checks an existing QR label.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require('electron'), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow } = require('electron');
const arg = name => process.argv.find(item => item.startsWith('--' + name + '='))?.slice(name.length + 3);
const sample = arg('sample'), screenshots = arg('screenshots');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'glyph-qr-ui-')));
app.disableHardwareAcceleration();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
app.whenReady().then(async () => {
  const window = new BrowserWindow({ show: false, width: 1440, height: 980, webPreferences: { offscreen: true, backgroundThrottling: false } });
  window.webContents.on('console-message', event => { if (event.level === 'error') console.error(event.message); });
  const run = script => window.webContents.executeJavaScript(script, true).catch(error => {
    throw new Error(script.slice(0, 100) + '\n' + error.message);
  });
  const wait = async script => {
    for (let i = 0; i < 400; i++) {
      if (await run(script)) return;
      await delay(50);
    }
    throw new Error('Timed out waiting for ' + script);
  };
  const key = async keyCode => {
    keyCode = keyCode.replace(/^Arrow/, '');
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode });
    await delay(40);
  };
  const shot = async name => {
    if (!screenshots) return;
    fs.mkdirSync(screenshots, { recursive: true });
    const image = await window.webContents.capturePage();
    fs.writeFileSync(path.join(screenshots, name + '.png'), image.toPNG());
  };
  await window.loadURL(arg('web') || 'http://127.0.0.1:5173');
  window.webContents.focus();
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  await wait('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready');
  await run(`globalThis.qrControl = name => elPropsPanel.querySelector('[data-qr-control="' + name + '"]');
    globalThis.qrSelected = () => state.fieldByName.get(state.selectedName);
    globalThis.qrChange = (name, value) => {
      const control = qrControl(name); control.value = value; control.dispatchEvent(new Event('change', { bubbles: true }));
    }; true`);
  if (sample) {
    const encoded = fs.readFileSync(sample).toString('base64');
    assert.ok(await run(`openTemplateFile(new File([Uint8Array.from(atob(${JSON.stringify(encoded)}), s => s.charCodeAt(0))], ${JSON.stringify(path.basename(sample))}))`));
    await run("const importedQr = state.fields.find(field => field.barcode?.qr); selectField(importedQr.name); true");
    const savedValue = await run('qrSelected().data.defaultValue');
    assert.equal(await run('qrControl("value").value'), savedValue);
    await wait("qrSelected()._konva?.find('Path').length > 0");
    await run("qrSelected()._konva.fire('dblclick',{evt:{button:0}}); true");
    assert.ok(await run('document.activeElement === qrControl("value")'));
    await wait('!nativeTextPreviewPending.size');
    await shot('import');
    await run("import('/src/utils/templateInspection.ts').then(module => { globalThis.checkQrUpload = module.validateTemplateForUpload; })");
    await run(`globalThis.probeQrXml = (xml, edit) => {
        const doc = new DOMParser().parseFromString(xml, 'application/xml'), qr = doc.querySelector('Barcode > QR').parentNode.parentNode;
        edit(doc, qr); return new XMLSerializer().serializeToString(doc);
      }; true`);
    assert.ok(await run('!checkQrUpload(state.xmlText).some(issue => issue.field === qrSelected().name && issue.severity === "error")'));
    assert.ok(await run(`checkQrUpload(probeQrXml(state.xmlText, (_doc, qr) => {
      qr.querySelector('Data > Object > Default').textContent = qr.querySelector('CalcData').textContent = 'x'.repeat(5000);
    })).some(issue => issue.code === 'qrCapacity')`));
    await run("selectField(null); $('printerDots').focus(); true");
    assert.ok(await run("document.activeElement === $('printerDots')"));
    const fingerprint = await run('createCurrentTemplateContentFingerprint()');
    const dots = await run('showPrinterDots');
    await key('Space');
    assert.equal(await run('showPrinterDots'), !dots);
    assert.equal(await run('localStorage.getItem("glyphXml.printerDots")'), dots ? '0' : '1');
    assert.equal(await run('createCurrentTemplateContentFingerprint()'), fingerprint);
    await key('Space');
    console.log('PASS imported QR displays its full payload, matrix and double-click editor');
  }
  await run("createTemplateInNewTab(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53.33,75), 'QR test'); setUiLanguage('en'); setZoom(100); $('addQr').click(); true");
  assert.equal(await run('pendingCanvasPlacement.options.barcodeType'), 'QR');
  await run(`const r = elCanvasHost.getBoundingClientRect();
    const p = {clientX:r.left + stage.x() + mmToPx(5), clientY:r.top + stage.y() + mmToPx(5)};
    elCanvasHost.dispatchEvent(new PointerEvent('pointermove', {bubbles:true, pointerType:'mouse', ...p}));
    stage.setPointersPositions(p); true`);
  await wait('placementPointerPreview?.items[0]?.field?.barcode?.qr');
  const expectedQrPixels = [[0, 0, 0, 0], [0, 0, 0, 255], [0, 0, 0, 0]];
  assert.deepEqual(await run(`(() => {
    const { canvas, canvasOrigin } = placementPointerPreview.items[0];
    const dpr = canvas.width / parseFloat(canvas.style.width);
    const ctx = canvas.getContext('2d');
    return [6, 13, 16].map(offset => Array.from(ctx.getImageData(
      Math.floor((offset - canvasOrigin.x) * dpr), Math.floor((offset - canvasOrigin.y) * dpr), 1, 1
    ).data));
  })()`), expectedQrPixels);
  assert.ok(await run("tryCommitPendingCanvasPlacement({evt:{cancelable:true,preventDefault(){}}},'mouse')"));
  await wait('qrControl("version")?._customSelectButton');
  assert.deepEqual(await run(`(() => {
    const node = qrSelected()._konva.findOne('.PreviewValue');
    const { x, y } = node.getAbsolutePosition();
    const ctx = node.toCanvas({ x, y, width: 123, height: 123, pixelRatio: 1 }).getContext('2d');
    return [6, 13, 16].map(offset => Array.from(ctx.getImageData(offset, offset, 1, 1).data));
  })()`), expectedQrPixels);
  assert.equal(await run('qrSelected().geom.w'), 1025);
  assert.deepEqual(await run('Array.from(qrControl("version").options, option => option.value)'), Array.from({ length: 41 }, (_, i) => String(i)));
  assert.deepEqual(await run('Array.from(qrControl("moduleSize").options, option => option.text)'), Array.from({ length: 60 }, (_, i) => ((i + 1) / 12).toFixed(2)));
  assert.deepEqual(await run('Array.from(qrControl("errorLevel").querySelectorAll("label"), option => option.textContent)'), ['7%','15%','25%','30%']);
  assert.equal(await run('qrControl("errorLevel").querySelector("input:checked").value'), '1');
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  });
  await run(`qrChange("value","Glyph 123"); qrChange("version","5"); qrControl("errorLevel").querySelector("input:checked").focus();
    elPropsPanel.addEventListener("change", () => {
      const animation = qrControl("errorLevel").getAnimations({ subtree: true }).find(item => item.effect.pseudoElement === "::before");
      globalThis.qrMotionDuration = animation?.effect.getTiming().duration ?? 0;
    }, { once: true }); true`);
  await key('ArrowRight');
  assert.equal(await run('qrMotionDuration'), 200);
  await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [] });
  assert.equal(await run('qrSelected().barcode.qr.errorLevel'), 2);
  assert.ok(await run('document.activeElement === qrControl("errorLevel").querySelector("input:checked")'));
  assert.deepEqual(await run('Array.from(qrControl("errorLevel").querySelectorAll("input"), radio => radio.tabIndex)'), [-1,-1,0,-1]);
  await run('qrChange("moduleSize","33"); qrControl("quietMargin").click(); qrControl("mirror").click(); true');
  const edited = await run('({qr:qrSelected().barcode.qr, quiet:qrSelected().barcode.quietMargin, value:qrSelected().calcData, geom:qrSelected().geom})');
  assert.deepEqual(edited.qr, { moduleSize: 33, version: 5, errorLevel: 2, mirror: 1 });
  assert.equal(edited.quiet, 0); assert.equal(edited.value, 'Glyph 123');
  assert.equal(edited.geom.w, edited.geom.h);
  await run('undo(); true'); assert.equal(await run('qrSelected().barcode.qr.mirror'), 0);
  await run('redo(); true'); assert.equal(await run('qrSelected().barcode.qr.mirror'), 1);
  await run(`qrChange("value","x".repeat(5000)); true`);
  assert.equal(await run('qrSelected().calcData'), edited.value);
  assert.equal(await run('qrControl("value").validity.customError'), true);
  await run('renderAll(); true');
  await wait('qrControl("version")._customSelectButton');
  await run('qrControl("version")._customSelectButton.focus()');
  await key('ArrowDown');
  assert.equal(await run('document.activeElement.getAttribute("aria-selected")'), 'true',
    await run('JSON.stringify({focus:document.activeElement.outerHTML.slice(0,200),open:!!activeCustomSelect})'));
  await key('ArrowDown');
  assert.equal(await run('document.activeElement.textContent'), '41 × 41');
  await key('Enter');
  assert.equal(await run('qrSelected().barcode.qr.version'), 6);
  await key('ArrowDown'); await key('Escape');
  assert.ok(await run('document.activeElement === qrControl("version")._customSelectButton'));
  console.log('PASS placement, 41 versions, 60 sizes, four correction levels, data validation, mirror, quiet zones, undo/redo and keyboard');
  await run('const editedName = state.selectedName; const savedQr = prepareCiffForSave(); if (!savedQr.validation.ok) throw Error(JSON.stringify(savedQr.validation)); loadXml(savedQr.outputText); selectField(editedName); true');
  assert.equal(await run('qrSelected().barcode.qr.version'), 6);
  assert.equal(await run('qrSelected().barcode.qr.errorLevel'), 2);
  assert.equal(await run('qrSelected().barcode.qr.mirror'), 1);
  assert.equal(await run('qrSelected().barcode.quietMargin'), 0);
  assert.equal(await run('qrSelected().calcData'), edited.value);
  const originalBarcodeHeight = await run('qrSelected().barcode.bcH');
  await run('qrChange("version",7); qrChange("moduleSize",17); true');
  assert.deepEqual(await run('[qrSelected().geom.w,qrSelected().geom.h,qrSelected().barcode.bcH]'), [750,750,originalBarcodeHeight]);
  await run('qrChange("moduleSize",25); transformer.fire("transformstart"); qrSelected()._konva.scale({x:2/3,y:2/3}); transformer.fire("transformend"); true');
  assert.deepEqual(await run('[qrSelected().geom.w,qrSelected().geom.h,qrSelected().barcode.bcH,qrSelected().barcode.qr.moduleSize]'),
    [750,750,720,16]);
  await run('const resizedQr = prepareCiffForSave(); loadXml(resizedQr.outputText); selectField(editedName); true');
  assert.deepEqual(await run('[qrControl("moduleSize").value, qrSelected().barcode.bcH, qrSelected().barcode.qr.moduleSize, qrSelected().geom.h]'),
    ['17',720,16,750]);
  await run('loadXml(savedQr.outputText); selectField(editedName); true');
  console.log('PASS fractional module selection and resize preserve native W/H, BcH and the displayed dot size after reopening');
  if (sample) {
    await run(`const linkedXml = probeQrXml(savedQr.outputText, (doc, qr) => {
      const field = new DOMParser().parseFromString('<Field Name="Lot"><FldType>FixedText</FldType><Displayed>0</Displayed><Data><Object><DataType>0</DataType><Default>LOT-74</Default></Object></Data></Field>', 'application/xml').documentElement;
      qr.parentNode.appendChild(doc.importNode(field,true));
      const object = qr.querySelector('Data > Object'); object.querySelector('DataType').textContent = '5';
      const ref = doc.createElement('SrcField'); ref.setAttribute('SrcFieldName','Lot'); object.appendChild(ref);
    }); loadXml(linkedXml); selectField(editedName); true`);
    assert.equal(await run('qrControl("value").readOnly'), true);
    assert.equal(await run('qrControl("value").value'), 'LOT-74');
    await run(`renameField(state.fieldByName.get('Lot'),'Lot_2'); true`);
    assert.ok(await run(`prepareCiffForSave().outputText.includes('SrcFieldName="Lot_2"')`));
    await run(`setSelectedNames(['Lot_2']); deleteSelected(); selectField(editedName); true`);
    assert.equal(await run('qrControl("value").value'), 'LOT-74');
    assert.equal(await run('qrControl("value").readOnly'), false);
    assert.equal(await run(`prepareCiffForSave().outputText.includes('SrcFieldName="Lot_2"')`), false);
    await run('loadXml(savedQr.outputText); selectField(editedName); true');
    console.log('PASS linked source rename/delete, upload checks and keyboard printer-dot toggle preserving document contents');
  }
  for (const [width, height] of [[1440, 980], [390, 844]]) {
    window.setContentSize(width, height);
    if (width < 960) {
      await wait("qrControl('version').closest('#mobilePanelMenu')");
      await run("$('mobilePanelMenuToggle').click(); true");
      await wait("!$('mobilePanelMenu').inert");
      await delay(240);
    }
    for (const [language, theme, label] of [['ru','dark','Версия'],['en','light','Version']]) {
      await run(`setUiLanguage('${language}'); setUiTheme('${theme}'); qrControl('version').scrollIntoView({block:'center'}); true`);
      await wait('qrControl("version")._customSelectButton');
      assert.equal(await run('qrControl("version")._customSelectButton.getAttribute("aria-label")'), label);
      assert.ok(await run('document.documentElement.scrollWidth <= innerWidth'));
      assert.ok(await run('!qrControl("version").closest("[inert]")'));
      await run('qrControl("errorLevel").querySelector("input:checked").focus(); true');
      await key('Tab');
      assert.ok(await run('!qrControl("errorLevel").contains(document.activeElement)'));
      await run("qrControl('version')._customSelectButton.click(); true");
      const bounds = await run('getCustomSelectMenu().getBoundingClientRect().toJSON()');
      assert.ok(bounds.width > 0 && bounds.left >= 0 && bounds.right <= width + 1);
      await delay(180);
      await shot(`qr-${width}-${theme}-${language}`);
      await key('Escape');
    }
  }
  console.log('PASS save/reopen, localization, light/dark controls and dropdown bounds at 1440px and 390px');
  app.exit(0);
}).catch(error => { console.error(error.stack || error); app.exit(1); });
