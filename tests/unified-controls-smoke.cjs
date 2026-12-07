const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const webUrl = process.argv.find(value => value.startsWith('--web='))?.slice(6);
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require(path.join(root, 'node_modules/electron')), [__filename, ...process.argv.slice(2)], {
    env, windowsHide: true, stdio: 'inherit', timeout: 180000,
  });
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow, ipcMain, protocol, net, nativeTheme } = require('electron');
const { pathToFileURL } = require('node:url');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const label = webUrl ? 'web' : 'protected';
const output = path.join(__dirname, 'output', 'unified-controls');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(app.getPath('temp'), 'glyph-unified-controls', label + '-' + process.pid));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
const fontRenderer = createFontRendererService();
let window;
const results = [], errors = [];
const evaluate = script => window.webContents.executeJavaScript(script, true);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(expression) {
  for (let i=0;i<400;i++) { if(await evaluate(expression)) return; await delay(25); }
  throw new Error('Timed out: ' + expression);
}
async function settle() {
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  await evaluate('Promise.all(elNewTemplateModal.querySelector(".templateWizard").getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{})))');
}
async function click(selector) { await evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`); await settle(); }
async function hover(selector) {
  const point=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({type:'mouseMove',...point}); await delay(210);
}
async function pointerClick(selector) {
  await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'nearest'})`);
  await hover(selector);
  const point=await evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});
  window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});
  await settle();
}
async function key(keyCode, modifiers=[]) {
  window.webContents.sendInputEvent({type:'keyDown',keyCode,modifiers});
  window.webContents.sendInputEvent({type:'keyUp',keyCode,modifiers}); await settle();
}
async function fresh(step=3, source='party-code') {
  await evaluate('closeNewTemplateModal();openNewTemplateModal()'); await settle();
  await click('[data-builder-kind="preset-builder"]'); await click('#btnBuilderNext');
  if(step===1) return;
  await click('#btnBuilderNext'); await click(`[data-builder-source="${source}"]`); await click('#btnBuilderNext');
}
async function capture(name) {
  await delay(180);
  fs.writeFileSync(path.join(output,`${label}-${name}.png`),(await window.webContents.capturePage()).toPNG());
}
async function test(name,run) {
  const filter=process.argv.find(value=>value.startsWith('--filter='))?.slice(9);
  if(filter&&!name.includes(filter))return;
  try { const detail=await run();results.push({name,pass:true,detail});console.log('PASS '+name); }
  catch(error){results.push({name,pass:false,error:error.stack});console.error('FAIL '+name+': '+error.message);}
}
async function style(selector) {
  await evaluate(`Promise.all(document.querySelector(${JSON.stringify(selector)}).getAnimations().map(a=>a.finished.catch(()=>{})))`);
  return evaluate(`__controlStyle(${JSON.stringify(selector)})`);
}
const fieldBackground = () => evaluate(`(() => {
  const color = getComputedStyle(document.documentElement).getPropertyValue('--md-sys-color-surface-container-low');
  const probe = document.createElement('span');
  probe.style.backgroundColor = color;
  return probe.style.backgroundColor;
})()`);
app.whenReady().then(async()=>{
  ipcMain.handle('glyph:list-fonts',()=>createFontCatalogService().list());
  ipcMain.handle('glyph:render-font',(_event,request)=>fontRenderer.render(request));
  ipcMain.handle('glyph:get-log-info',()=>null); ipcMain.handle('glyph:flush-logs',()=>null);
  ipcMain.on('glyph:log',()=>{});
  ipcMain.on('glyph:get-system-tick-count',event=>{event.returnValue=Math.trunc(require('node:os').uptime()*1000)>>>0;});
  protocol.handle('glyph',request=>{
    const relative=decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '')||'index.html';
    const target=path.resolve(root,'dist',relative);
    if(!target.startsWith(path.join(root,'dist')+path.sep))throw new Error('Invalid asset path');
    return net.fetch(pathToFileURL(target).toString());
  });
  window=new BrowserWindow({show:false,width:1500,height:1000,webPreferences:{
    ...(webUrl?{}:{preload:path.join(root,'electron/preload.cjs')}),contextIsolation:true,sandbox:true,offscreen:true,backgroundThrottling:false,
  }});
  window.webContents.on('console-message',event=>{if(event.level>=2&&/Uncaught|Warning:|Failed to load resource/i.test(event.message))errors.push(event.message);});
  await window.loadURL(webUrl||'glyph://app/index.html');
  window.webContents.focus();
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready && !!stage');
  await evaluate(`globalThis.__controlStyle=selector=>{
    const node=document.querySelector(selector),s=getComputedStyle(node),r=node.getBoundingClientRect();
    return {height:r.height,width:r.width,x:r.x,y:r.y,right:r.right,bottom:r.bottom,border:s.borderTopWidth,borderStyle:s.borderTopStyle,
      borderColor:s.borderTopColor,radius:s.borderTopLeftRadius,background:s.backgroundColor,padding:s.paddingLeft,
      font:s.fontSize,weight:s.fontWeight,color:s.color,shadow:s.boxShadow,outline:s.outlineStyle,opacity:s.opacity};
  };setUiLanguage('ru');true`);
  const symbol='#builderSymbolSize + .customSelect__button',module='#builderModuleSize + .customSelect__button';
  await test('modal footer dividers match the wizard and require visible actions', async () => {
    const evidence = [];
    for (const theme of ['light', 'dark']) {
      await evaluate(`setUiTheme('${theme}'); openConfirmationModal('Удалить сохранённую версию шаблона?', 'Удалить версию?', { confirmLabel: 'Удалить' });`);
      const appearance = await evaluate(`(() => {
        const line = (element, pseudo) => {
          const css = getComputedStyle(element, pseudo);
          return [css.borderTopWidth, css.borderTopStyle, css.borderTopColor, getComputedStyle(element).paddingTop];
        };
        const footer = document.querySelector('.templateWizard__footer');
        const reference = line(footer, '::before');
        const groups = [...document.querySelectorAll('.modal__card > .modal__actions')]
          .map(element => line(element, element === footer ? '::before' : undefined));
        const buttons = [...footer.querySelectorAll('button:not([hidden])')];
        buttons.forEach(button => button.hidden = true);
        const empty = line(footer, '::before');
        buttons.forEach(button => button.hidden = false);
        return { reference, groups, empty, hiddenFieldsHasFooter: !!document.querySelector('#hiddenFieldsEditorModal .modal__actions') };
      })()`);
      assert.deepEqual(appearance.reference.slice(0, 2), ['1px', 'solid']);
      assert.equal(appearance.reference[3], '16px');
      assert.ok(appearance.groups.length >= 7);
      for (const group of appearance.groups) assert.deepEqual(group, appearance.reference);
      assert.equal(appearance.empty[0], '0px');
      assert.equal(appearance.hiddenFieldsHasFooter, false);
      await capture(`modal-divider-${theme}`);
      await evaluate('closeConfirmationModal(false)');
      evidence.push({ theme, ...appearance });
    }
    return evidence;
  });
  await test('repeat click closes a select and clears its focus; keyboard toggle retains focus',async()=>{
    await fresh(1);
    const mode='#newTemplatePrintMode + .customSelect__button';
    const before=await evaluate('$("newTemplatePrintMode").value');
    await pointerClick(mode);assert.equal(await evaluate('!$("customSelectMenu").hidden'),true);
    await pointerClick(mode);
    assert.equal(await evaluate('$("customSelectMenu").hidden && document.activeElement!==$("newTemplatePrintMode")._customSelectButton'),true);
    assert.equal(await evaluate('$("newTemplatePrintMode")._customSelectButton.matches(":focus")'),false);
    const closed=await style(mode);assert.equal(closed.shadow,'none');
    assert.notEqual(closed.borderColor,await evaluate('getComputedStyle(document.querySelector(".templateWizard__progressTrack li"),"::after").backgroundColor'));
    await evaluate('$("newTemplatePrintMode")._customSelectButton.focus()');await key('Space');await key('Escape');
    assert.equal(await evaluate('$("customSelectMenu").hidden && document.activeElement===$("newTemplatePrintMode")._customSelectButton'),true);
    await key('Space');await evaluate('$("newTemplatePrintMode")._customSelectButton.focus()');await key('Space');
    assert.equal(await evaluate('$("customSelectMenu").hidden && document.activeElement===$("newTemplatePrintMode")._customSelectButton'),true);
    assert.equal(await evaluate('$("newTemplatePrintMode").value'),before);
  });
  await test('opening and changing wizard steps focus the dialog without selecting a field or stealing later input focus',async()=>{
    await fresh(1);
    assert.equal(await evaluate('document.activeElement===elNewTemplateModal.querySelector(".templateWizard")'),true);
    assert.equal(await evaluate('[...elNewTemplateModal.querySelectorAll(".input,.select")].some(e=>e.matches(":focus"))'),false);
    await evaluate('$("newTemplateWidth").focus();$("newTemplateWidth").value="30.00";$("newTemplateWidth").dispatchEvent(new Event("change",{bubbles:true}))');
    await delay(100);assert.equal(await evaluate('document.activeElement===$("newTemplateWidth")'),true);
    await pointerClick('#btnBuilderNext');assert.equal(await evaluate('document.activeElement===elNewTemplateModal.querySelector(".templateWizard")'),true);
    await pointerClick('#btnBuilderBack');assert.equal(await evaluate('document.activeElement===elNewTemplateModal.querySelector(".templateWizard")'),true);
  });
  await test('mouse selection restores its trigger, another control receives focus, and blank clicks clear it',async()=>{
    await fresh(1);
    const printer='#newTemplatePrinterModel + .customSelect__button',mode='#newTemplatePrintMode + .customSelect__button';
    await pointerClick(printer);await pointerClick('#customSelectMenu .customSelectOption');
    assert.equal(await evaluate('document.activeElement===$("newTemplatePrinterModel")._customSelectButton'),true);
    await key('Tab');assert.equal(await evaluate('document.activeElement===$("newTemplatePrintMode")._customSelectButton'),true);
    await pointerClick('#newTemplateHeight');assert.equal(await evaluate('document.activeElement===$("newTemplateHeight")'),true);
    await pointerClick('#newTemplateTitle');assert.equal(await evaluate('document.activeElement===elNewTemplateModal.querySelector(".templateWizard")'),true);
    await pointerClick(mode);await pointerClick('#newTemplateTitle');
    assert.equal(await evaluate('$("customSelectMenu").hidden && document.activeElement===elNewTemplateModal.querySelector(".templateWizard")'),true);
    await pointerClick(printer);await pointerClick('#customSelectMenu [aria-selected="true"]');
    assert.equal(await evaluate('document.activeElement===$("newTemplatePrinterModel")._customSelectButton'),true);
    await pointerClick('#newTemplateTitle');
    await capture('wizard-neutral-focus');
  });
  await test('Tab visits each control once; select Tab/Escape and modal Escape return focus correctly',async()=>{
    await evaluate('closeNewTemplateModal();$("btnNewTemplate").focus();openNewTemplateModal()');await settle();
    await click('[data-builder-kind="preset-builder"]');await click('#btnBuilderNext');
    const count=await evaluate('getTemplateBuilderFocusableControls().length');
    for(let i=0;i<count;i++){
      await key('Tab');assert.equal(await evaluate(`document.activeElement===getTemplateBuilderFocusableControls()[${i}]`),true,`Tab ${i}`);
    }
    await key('Tab');assert.equal(await evaluate('document.activeElement===getTemplateBuilderFocusableControls()[0]'),true);
    await key('Tab',['shift']);assert.equal(await evaluate('document.activeElement===getTemplateBuilderFocusableControls().at(-1)'),true);
    await evaluate('$("newTemplatePrinterModel")._customSelectButton.focus()');await key('Space');await key('Tab');
    assert.equal(await evaluate('$("customSelectMenu").hidden && document.activeElement===$("newTemplatePrintMode")._customSelectButton'),true);
    await evaluate('$("newTemplatePrinterModel")._customSelectButton.focus()');await key('Space');await key('Tab',['shift']);
    assert.equal(await evaluate('document.activeElement.id==="btnCloseNewTemplate" && $("customSelectMenu").hidden'),true);
    await evaluate('$("newTemplatePrinterModel")._customSelectButton.focus()');await key('Space');await key('Escape');
    assert.equal(await evaluate('!elNewTemplateModal.classList.contains("hidden") && document.activeElement===$("newTemplatePrinterModel")._customSelectButton'),true);
    await key('Escape');assert.equal(await evaluate('elNewTemplateModal.classList.contains("hidden") && document.activeElement.id==="btnNewTemplate"'),true);
    await evaluate('openNewTemplateModal()');await settle();
    assert.equal(await evaluate('document.activeElement===elNewTemplateModal.querySelector(".templateWizard")'),true);
  });
  await test('select restoration respects a change handler that explicitly focuses another field',async()=>{
    await fresh(1);
    await evaluate('$("newTemplatePrinterModel").addEventListener("change",()=>$("newTemplateHeight").focus(),{once:true})');
    await pointerClick('#newTemplatePrinterModel + .customSelect__button');
    await pointerClick('#customSelectMenu .customSelectOption:not([aria-selected="true"])');
    assert.equal(await evaluate('document.activeElement===$("newTemplateHeight")'),true);
  });
  await test('mobile drawer and wizard do not process Tab twice',async()=>{
    window.setSize(480,760);
    await evaluate('closeNewTemplateModal()');await click('#mobilePanelMenuToggle');
    assert.equal(await evaluate('$("mobilePanelMenu").classList.contains("is-open")'),true);
    await fresh(1);await key('Tab');
    assert.equal(await evaluate('document.activeElement.id==="btnCloseNewTemplate"'),true);
    await key('Tab');assert.equal(await evaluate('document.activeElement===$("newTemplatePrinterModel")._customSelectButton'),true);
    await key('Space');await key('Tab');
    assert.equal(await evaluate('$("customSelectMenu").hidden && document.activeElement===$("newTemplatePrintMode")._customSelectButton'),true);
    await evaluate('closeNewTemplateModal()');await click('#mobilePanelMenuClose');
    window.setSize(1500,1000);
  });
  for(const theme of ['light','dark']){
    await evaluate(`setUiTheme('${theme}')`);
    await test(`step 3 shares neutral geometry with the segmented controls (${theme})`,async()=>{
      await fresh(); await hover('#newTemplateTitle'); await evaluate('document.activeElement.blur()'); await delay(180);
      const a=await style(symbol),b=await style(module),seg=await style('#builderPartyGtinRow .snLengthSelector');
      const background=await fieldBackground();
      assert.equal(seg.background,background);
      for(const row of ['#builderPartyOptions','#builderPartyWeightOptions']){
        assert.equal((await style(`${row} .snLengthSelector`)).background,background);
      }
      for(const item of [a,b]){
        assert.equal(item.height,44);assert.equal(item.radius,'12px');assert.equal(item.border,'1px');
        assert.equal(item.background,background);assert.equal(item.borderColor,seg.borderColor);assert.equal(item.font,'16px');
      }
      assert.equal(a.y,b.y);assert.equal(a.padding,b.padding);await capture(`${theme}-wizard-default`);return{a,b,seg};
    });
    await test(`hover, focus and open keep geometry stable and never fill the control blue (${theme})`,async()=>{
      await fresh(); await hover('#newTemplateTitle'); await evaluate('document.activeElement.blur()');await delay(180);
      const base=await style(module);await hover(module);const hovered=await style(module);
      assert.notEqual(hovered.background,base.background);assert.equal(hovered.height,base.height);assert.equal(hovered.width,base.width);
      await evaluate('$("builderSymbolSize")._customSelectButton.focus()');await key('Tab');
      const focused=await style(module);
      assert.equal(await evaluate('document.activeElement===$("builderModuleSize")._customSelectButton'),true,await evaluate('document.activeElement.outerHTML'));
      assert.equal(await evaluate('document.activeElement.matches(":focus")'),true,'CSS focus requires a focused renderer');
      assert.equal(focused.background,base.background,JSON.stringify(focused));
      assert.equal(focused.borderColor,await evaluate('getComputedStyle(document.querySelector(".templateWizard__progressTrack li"),"::after").backgroundColor'));
      assert.equal(focused.outline,'none');assert.equal(focused.shadow,'none');
      await key('Space');await delay(180);
      const opened=await style(module);assert.equal(opened.background,base.background);assert.equal(opened.height,base.height);
      assert.equal(opened.outline,'none');assert.equal(opened.shadow,'none');
      const selected='#customSelectMenu [aria-selected="true"]';
      await hover(selected);const choice=await style(selected);
      assert.equal(choice.background,await evaluate('getComputedStyle(document.querySelector("#builderPartyGtinRow .snLengthSelector"),"::before").backgroundColor'));
      assert.equal(choice.weight,'600');await capture(`${theme}-wizard-menu`);
      await key('Escape');assert.equal(await evaluate('$("customSelectMenu").hidden && !elNewTemplateModal.classList.contains("hidden")'),true);
      return{base,hovered,focused,opened,choice};
    });
    await test(`number entry, native stepper, readonly, disabled and invalid remain distinct (${theme})`,async()=>{
      await fresh(1);await evaluate('$("newTemplateWidth").value="30.00";$("newTemplateWidth").dispatchEvent(new Event("change",{bubbles:true}))');
      await pointerClick('#newTemplateWidth + .customNumber__controls .customNumber__button--up');
      assert.equal(await evaluate('$("newTemplateWidth").value'),'30.01');
      const plain=await style('#newTemplateWidth');
      const select=await style('#newTemplatePrinterModel + .customSelect__button');
      for(const key of ['height','radius','border','font','weight','padding'])assert.equal(plain[key],select[key],key);
      await evaluate('$("newTemplateWidth").readOnly=true;syncCustomNumberControl($("newTemplateWidth"))');
      const readonly=await style('#newTemplateWidth');assert.equal(readonly.borderStyle,'dashed');
      await click('#newTemplateWidth + .customNumber__controls .customNumber__button--up');
      assert.equal(await evaluate('$("newTemplateWidth").value'),'30.01');
      await evaluate('$("newTemplateWidth").readOnly=false;$("newTemplateWidth").disabled=true;syncCustomNumberControl($("newTemplateWidth"))');
      const disabled=await style('#newTemplateWidth');assert.notEqual(disabled.color,plain.color);
      await evaluate('$("newTemplateWidth").disabled=false;$("newTemplateWidth").setAttribute("aria-invalid","true");$("newTemplateWidth").focus();syncCustomNumberControl($("newTemplateWidth"))');
      const invalid=await style('#newTemplateWidth');assert.notEqual(invalid.borderColor,plain.borderColor);
      assert.equal(invalid.height,plain.height);assert.equal(invalid.border,'1px');
      await evaluate('$("newTemplateWidth").removeAttribute("aria-invalid");$("newTemplatePrinterModel").setAttribute("aria-invalid","true");$("newTemplatePrinterModel")._customSelectButton.focus()');await delay(180);
      const proxyError=await style('#newTemplatePrinterModel + .customSelect__button');assert.equal(proxyError.borderColor,invalid.borderColor);
      await evaluate('$("newTemplatePrinterModel").removeAttribute("aria-invalid")');return{plain,readonly,disabled,invalid,proxyError};
    });
  }
  await test('keyboard selection, outside click, Escape, long menus and option values remain intact',async()=>{
    await fresh(3,'server-full');await evaluate('$("builderModuleSize")._customSelectButton.focus()');await key('Space');
    const selectedBefore=await evaluate('$("builderModuleSize").value');await key('End');await key('Return');
    assert.notEqual(await evaluate('$("builderModuleSize").value'),selectedBefore);
    assert.equal(await evaluate('$("customSelectMenu").hidden'),true);
    await click(module);await delay(180);
    assert.equal(await evaluate('$("customSelectMenu").scrollHeight>$("customSelectMenu").clientHeight'),true);
    const point=await evaluate('(()=>{const r=$("newTemplateTitle").getBoundingClientRect();return{x:Math.round(r.x+10),y:Math.round(r.y+10)}})()');
    window.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});
    window.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});await settle();
    assert.equal(await evaluate('$("customSelectMenu").hidden'),true);
    return await evaluate('({symbols:[...$("builderSymbolSize").options].map(o=>o.value),modules:[...$("builderModuleSize").options].map(o=>o.value)})');
  });
  await test('shared controls in save and printer settings keep the same surface and height',async()=>{
    await evaluate('closeNewTemplateModal();loadXml(buildEmptyTemplateXml("DataFlex 6530(53mm)","Continuous",53.33,75));openSaveTemplateModal()');
    await delay(200);const save=await style('#saveTemplateName');assert.equal(save.height,44);assert.equal(save.radius,'12px');
    assert.equal(save.background,await fieldBackground());
    await evaluate('globalThis.__textareaProbe=document.createElement("textarea");__textareaProbe.className="textarea";__textareaProbe.setAttribute("aria-label","Textarea style probe");document.querySelector(".saveTemplateForm").appendChild(__textareaProbe)');
    const textarea=await style('.saveTemplateForm .textarea');assert.equal(textarea.radius,save.radius);assert.equal(textarea.border,save.border);assert.equal(textarea.background,save.background);assert.equal(textarea.font,save.font);
    await evaluate('__textareaProbe.remove()');
    await evaluate('closeSaveTemplateModal();window.dispatchEvent(new CustomEvent("glyph:open-printer"))');
    await waitFor('!!document.querySelector(".printerConfig")');
    const printer=await evaluate('[...document.querySelectorAll(".printerConfig .input,.printerConfig .select.customSelect__button")].filter(n=>n.getClientRects().length).map(n=>({height:n.getBoundingClientRect().height,bg:getComputedStyle(n).backgroundColor,radius:getComputedStyle(n).borderRadius}))');
    if(!webUrl)assert.ok(printer.length>0);assert.ok(printer.every(p=>p.height===44&&p.radius==='12px'&&p.bg===save.background));
    await click('.printerConfig .modal__close');return{save,textarea,printer};
  });
  for(const theme of ['light','dark'])for(const width of [1500,480,360])for(const language of ['ru','en']){
    await test(`responsive fields and menu ${width}px ${language} ${theme}`,async()=>{
      window.setSize(width,width===1500?1000:760);
      await evaluate(`setUiTheme('${theme}');setUiLanguage('${language}')`);await fresh();
      const controls=await evaluate('[...document.querySelectorAll("[data-builder-step=\\"3\\"] .customSelect__button")].map(n=>{const r=n.getBoundingClientRect(),v=n.querySelector(".customSelect__value").getBoundingClientRect();return{x:r.x,right:r.right,height:r.height,valueRight:v.right,arrowLeft:r.right-32}})');
      for(const c of controls){assert.ok(c.x>=0&&c.right<=width,JSON.stringify(c));assert.equal(c.height,44);assert.ok(c.valueRight<=c.arrowLeft,JSON.stringify(c));}
      await click(module);await delay(180);
      const menu=await style('#customSelectMenu');assert.ok(menu.x>=0&&menu.right<=width&&menu.y>=0&&menu.bottom<=760+(width===1500?240:0),JSON.stringify(menu));
      if(width===360&&language==='ru')await capture(`${theme}-360-menu`);await key('Escape');return{controls,menu};
    });
  }
  await test('system theme follows both OS palettes and reduced motion stops control animations',async()=>{
    window.setSize(1500,1000);
    for(const theme of ['light','dark']){nativeTheme.themeSource=theme;await evaluate('setUiTheme("system")');await waitFor(`document.documentElement.dataset.theme==='${theme}'`);await fresh();}
    try{
      await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
      await fresh();await click(module);
      assert.equal(await evaluate('getComputedStyle($("builderModuleSize")._customSelectButton).transitionDuration'),'0s');
      assert.equal(await evaluate('getComputedStyle($("builderModuleSize")._customSelectButton,"::after").transitionDuration'),'0s');
      assert.equal(await evaluate('getComputedStyle($("customSelectMenu")).animationName'),'none');
    }finally{await window.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});}
  });
  await test('no uncaught runtime errors or missing icons',async()=>{assert.deepEqual(errors,[]);});
  fs.writeFileSync(path.join(output,`${label}-results.json`),JSON.stringify(results,null,2));
  const failed=results.filter(r=>!r.pass);console.log(JSON.stringify({label,passed:results.length-failed.length,failed:failed.length,output}));
  fontRenderer.dispose();app.exit(failed.length?1:0);
}).catch(error=>{console.error(error.stack);fontRenderer.dispose();app.exit(1);});
