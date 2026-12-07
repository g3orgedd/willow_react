const { app, BrowserWindow, net, protocol } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const ts = require('typescript');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '..');
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph-inspection', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
app.whenReady().then(async () => {
  // Node integration is confined to this isolated test window so TSX can be
  // mounted directly without changing production preload or permissions.
  const window = new BrowserWindow({ show: false, width: 700, height: 650, webPreferences: { sandbox: false, contextIsolation: false, nodeIntegration: true, offscreen: true } });
  try {
    protocol.handle('glyph-inspection', request => {
      const relative = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '');
      if (relative === 'inspection.html') return new Response('<!doctype html><html><body></body></html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
      const base = path.join(root, 'public'), target = path.resolve(base, relative);
      if (!target.startsWith(base + path.sep)) throw new Error('Invalid inspection asset path');
      return net.fetch(pathToFileURL(target).toString());
    });
    await window.loadURL('glyph-inspection://app/inspection.html');
    const compiled = ts.transpileModule(fs.readFileSync(path.join(root, 'src/utils/templateInspection.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    await window.webContents.executeJavaScript(`var exports={};\n${compiled}\nglobalThis.inspection=exports;void 0;`);
    const query = code => window.webContents.executeJavaScript(code);
    const read = filename => { const data = fs.readFileSync(path.join(root, filename)); return data[0] === 0xff && data[1] === 0xfe ? data.subarray(2).toString('utf16le') : data.toString('utf8'); };
    const original = read('tests/fixtures/printer-readback/16x16_31-source.ciff');
    const printer = read('tests/fixtures/printer-readback/16x16_31-printer.ciff');
    const after = read('tests/fixtures/printer-readback/16x16_31-printer-after.ciff');
    const party = read('tests/fixtures/party/Party_6.ciff');
    const base = '<ImageDesign><Header DesignedFor="DataFlex 6330(32mm) - Continuous"/><SubImage><SubHeader><ImageWidth>2000</ImageWidth><ImageHeight>1000</ImageHeight><MaxImageWidth>3200</MaxImageWidth><MaxImageHeight>2000</MaxImageHeight></SubHeader><Field Name="Text"><FldType>FixedText</FldType><X>100</X><Y>100</Y><W>500</W><H>200</H><Data><Object><Default>AB</Default></Object></Data><Text><Font><Pitch>10</Pitch><Face>Arial</Face></Font></Text></Field></SubImage></ImageDesign>';
    await query(`globalThis.fixture=${JSON.stringify(original)};globalThis.base=${JSON.stringify(base)};`);
    let count = 0;
    const check = (condition, label) => { assert.ok(condition, label); count++; };
    const summary = await query(`(()=>{const x=inspection.inspectTemplate(fixture);return {width:x.widthMm,height:x.heightMm,model:x.model,fields:x.fields.length,issues:x.issues}})()`);
    check(summary.width === 16 && summary.height === 16 && summary.fields === 7 && summary.model === 'DataFlex 6530(53mm)', 'CIFF physical area and model');
    check(!summary.issues.some(issue => issue.severity === 'error'), 'original user CIFF has no fatal preflight errors');
    check(!(await query(`inspection.validateTemplateForUpload(${JSON.stringify(party)})`)).some(issue => issue.severity === 'error'), 'party fixture remains uploadable');
    check((await query(`inspection.compareTemplates(${JSON.stringify(printer)},${JSON.stringify(after)})`)).length === 0, 'printer metadata does not count as a semantic change');
    check((await query(`inspection.compareTemplates(base,base.replace('<X>100</X>','<X>200</X>'))`)).some(item => item.property === 'position' && item.before === '1; 1' && item.after === '2; 1'), 'position difference');
    check((await query(`inspection.compareTemplates(base,base.replace('<Default>AB</Default>','<Default>CD</Default>'))`)).some(item => item.property === 'value'), 'text difference');
    check((await query(`inspection.compareTemplates(base,base.replace('<Pitch>10</Pitch>','<Pitch>12</Pitch>'))`)).some(item => item.property === 'font'), 'font difference');
    check((await query(`inspection.compareTemplates(base,base.replace('</Font>','<CharSpace>100</CharSpace></Font>'))`)).some(item => item.property.includes('CharSpace')), 'additional font settings difference');
    check((await query(`inspection.validateTemplateForUpload(base.replace('<W>500</W>','<W>5000</W>'))`)).some(item => item.code === 'bounds'), 'outside printable area blocked');
    check((await query(`inspection.inspectTemplate(base.replace('<H>200</H>','<H>4000</H>').replace('<X>100</X>','<Orientation>90</Orientation><X>100</X>')).issues`)).some(item => item.code === 'bounds'), 'quarter-turn geometry uses rotated bounds');
    check((await query(`inspection.validateTemplateForUpload(base.replace('<Default>AB</Default>','<Default>AB</Default><SrcField SrcFieldName="missing"/>'))`)).some(item => item.code === 'reference'), 'missing source blocked');
    check((await query(`inspection.validateTemplateForUpload(base.replace('<Default>AB</Default>','<Default>AB</Default><MaxNoOfChars>1</MaxNoOfChars>'))`)).some(item => item.code === 'length'), 'length blocked');
    check((await query(`inspection.validateTemplateForUpload('<!DOCTYPE ImageDesign [<!ENTITY x SYSTEM "file:///private">]>'+base)`)).some(item => item.code === 'xml'), 'DTD rejected');
    check(!(await query(`inspection.inspectTemplate(base.replace('<FldType>FixedText</FldType>','<FldType>Barcode</FldType>').replace('</Field>','<Barcode><DataMatrix><ModuleSize>50</ModuleSize><SymbolSize>22X22</SymbolSize></DataMatrix></Barcode></Field>')).issues`)).some(item => ['fnc1', 'gtin', 'separator'].includes(item.code)), 'arbitrary DataMatrix is not treated as GS1');
    const partyIssues = await query(`inspection.inspectTemplate(${JSON.stringify(party)}).issues`);
    check(!partyIssues.some(item => item.code === 'separator'), 'the Glyph batch and box counter boundary accepts no separator');
    const standardIssues = await query(`inspection.inspectTemplate(${JSON.stringify(party.replaceAll('BOX_COUNTER', 'SERIAL_NO'))}).issues`);
    check(standardIssues.some(item => item.code === 'separator' && item.severity === 'warning' && item.detail === '10') && !summary.issues.some(item => item.code === 'separator'), 'other GS1 codes still check for a missing separator at the actual boundary');
    const bytes = [...Buffer.from('\ufeff' + base, 'utf16le')];
    check(await query(`inspection.decodeTemplateBytes(new Uint8Array(${JSON.stringify(bytes)})) === base`), 'BOM UTF16 decode');
    await query(fs.readFileSync(path.join(root, 'public/modules/00-core.js'), 'utf8') + '\nvoid 0;');
    await query(fs.readFileSync(path.join(root, 'public/modules/clst/calculated-data.js'), 'utf8') + '\nvoid 0;');
    await query(fs.readFileSync(path.join(root, 'public/modules/30-rendering.js'), 'utf8') + '\nvoid 0;');
    await query(`(()=>{const Module=require('node:module'),fs=require('node:fs'),ts=require('typescript');Module._extensions['.css']=()=>{};for(const suffix of ['.ts','.tsx'])Module._extensions[suffix]=(module,filename)=>module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,filename);globalThis.React=require('react');globalThis.createRoot=require('react-dom/client').createRoot;globalThis.flushSync=require('react-dom').flushSync;globalThis.Views=require(${JSON.stringify(path.join(root, 'src/components/TemplateInspection.tsx'))});document.body.innerHTML='<div id="inspection-test"></div>';document.body.style.padding='20px';globalThis.viewRoot=createRoot(document.getElementById('inspection-test'));})()`);
    await window.webContents.insertCSS(fs.readFileSync(path.join(root, 'public/styles.css'), 'utf8'));
    await window.webContents.insertCSS(fs.readFileSync(path.join(root, 'src/components/TemplateInspection.css'), 'utf8'));
    await query(`document.documentElement.dataset.theme='light';globalThis.editorBefore=JSON.stringify(state);flushSync(()=>viewRoot.render(React.createElement(Views.TemplatePreview,{xml:fixture,name:'16x16_31.ciff',language:'ru'})));void 0;`);
    await query('document.fonts.ready.then(()=>true)');
    check(await query(`document.querySelectorAll('.templateInspection__sheet path').length===1 && document.querySelector('.templateInspection__meta').textContent.includes('16 × 16') && document.querySelector('.templateInspection__sheet path').getAttribute('d').includes('h1v1h-1z')`), 'preview renders genuine DataMatrix modules and physical dimensions');
    const output = path.join(__dirname, 'output/template-inspection'); fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'preview-light.png'), (await window.webContents.capturePage()).toPNG());
    await query(`flushSync(()=>viewRoot.render(React.createElement(Views.TemplateComparison,{leftXml:base,rightXml:base.replace('<Default>AB</Default>','<Default>CD</Default>').replace('<X>100</X>','<X>200</X>'),leftName:'На принтере',rightName:'Текущий шаблон',language:'ru'})));void 0;`);
    await query(`document.querySelector('.templateComparison__actions [aria-haspopup=dialog]').click();void 0;`);
    check(await query(`document.querySelectorAll('.templateComparison__previews svg').length===2 && document.querySelector('.templateDifferencesDialog').open && document.querySelector('.templateComparison tbody').textContent.includes('Значение') && document.querySelector('.templateComparison tbody').textContent.includes('Положение') && document.querySelector('ins').textContent==='CD'`), 'comparison opens text and position differences in a separate dialog');
    fs.writeFileSync(path.join(output, 'comparison-light.png'), (await window.webContents.capturePage()).toPNG());
    await query(`document.querySelector('.templateDifferencesDialog').close();void 0;`);
    await query(`document.querySelector('.templateComparison .fieldFilter__button:nth-child(2)').click();void 0;`);
    check(await query(`(()=>{const root=document.querySelector('.templateComparison__overlay'), svg=root.querySelector('svg'), oldBox=svg.querySelector('.templateComparison__before [data-field=Text] rect'), newBox=svg.querySelector('.templateComparison__after [data-field=Text] rect');return svg.viewBox.baseVal.width===32&&svg.viewBox.baseVal.height===20&&oldBox.getAttribute('x')==='1'&&newBox.getAttribute('x')==='2'&&root.querySelector('.templateComparison__legend').textContent.includes('На принтере');})()`), 'overlay aligns original and changed field on one millimetre coordinate space');
    check(await query(`(()=>{const oldLayer=document.querySelector('.templateComparison__overlay svg > g.templateComparison__before'),newLayer=document.querySelector('.templateComparison__overlay svg > g.templateComparison__after');return getComputedStyle(oldLayer).color!==getComputedStyle(newLayer).color&&document.querySelector('.templateComparison .fieldFilter__button:nth-child(2)').getAttribute('aria-pressed')==='true';})()`), 'overlay layers are distinguished by theme colors and the shared switch');
    await new Promise(resolve => setTimeout(resolve, 240));
    fs.writeFileSync(path.join(output, 'overlay-light.png'), (await window.webContents.capturePage()).toPNG());
    await query(`document.documentElement.dataset.theme='dark';void 0;`);
    fs.writeFileSync(path.join(output, 'overlay-dark.png'), (await window.webContents.capturePage()).toPNG());
    await query(`document.querySelector('.templateComparison .fieldFilter__button:first-child').click();void 0;`);
    check(await query(`document.querySelectorAll('.templateComparison__previews svg').length===2 && !document.querySelector('.templateComparison__overlay')`), 'switch returns to the existing separate previews');
    for (const file of ['PrinterConfigModal.css', 'PrinterJobsPanel.css', 'TemplateVersions.css']) await window.webContents.insertCSS(fs.readFileSync(path.join(root, 'src/components', file), 'utf8'));
    window.webContents.debugger.attach('1.3');
    await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
    const key = async (code, character) => {
      window.webContents.sendInputEvent({type:'keyDown',keyCode:code});
      if(character) window.webContents.sendInputEvent({type:'char',keyCode:character});
      window.webContents.sendInputEvent({type:'keyUp',keyCode:code});
      await new Promise(resolve=>setTimeout(resolve,60));
    };
    const pointer = async (x,y) => {
      window.webContents.sendInputEvent({type:'mouseMove',x,y});
      window.webContents.sendInputEvent({type:'mouseDown',x,y,button:'left',clickCount:1});
      window.webContents.sendInputEvent({type:'mouseUp',x,y,button:'left',clickCount:1});
      await new Promise(resolve=>setTimeout(resolve,60));
    };
    // Forty differences ensure the wide table exercises real vertical scrolling.
    await query(`(()=>{
      const doc=new DOMParser().parseFromString(base,'application/xml'),image=doc.querySelector('SubImage'),field=doc.querySelector('Field');
      field.remove();
      for(let i=0;i<20;i++){const copy=field.cloneNode(true);copy.setAttribute('Name','T'+i);copy.querySelector('X').textContent=String(100+i*50);copy.querySelector('Y').textContent=String(100+i*25);image.append(copy);}
      globalThis.dialogLeft=new XMLSerializer().serializeToString(doc);
      doc.querySelectorAll('Field').forEach((node,i)=>{node.querySelector('X').textContent=String(200+i*50);node.querySelector('Default').textContent='LONG_CURRENT_VALUE_0123456789_0123456789';});
      globalThis.dialogRight=new XMLSerializer().serializeToString(doc);
    })();void 0;`);
    const wideCases=[];
    for(const context of ['jobs','versions']) for(const width of [1200,360]) for(const theme of ['light','dark']) for(const language of ['ru','en']) {
      window.setContentSize(width,850);
      const host=context==='jobs'
        ? `<div class="modal"><div class="modal__card surface-card printerConfig"><section class="printerJobs"><div class="printerJobs__content"><div class="printerJobs__table"><table><thead><tr><th>CIFF</th><th>KB</th></tr></thead><tbody><tr><td>template.ciff</td><td>16</td></tr></tbody></table></div><aside class="printerJobs__preview" style="height:${width===360?300:400}px;align-self:start"><div class="printerJobs__previewHeader"><span>Comparison</span></div><div class="printerJobs__previewViewport" tabindex="0"><div id="inspection-test" class="printerJobs__previewContent"></div></div></aside></div></section><footer class="modal__actions height-test-footer"><button class="btn btn--text">Close</button></footer></div></div>`
        : '<dialog class="templateVersionsDialog"><div class="modal__card surface-card appDialogControls templateVersions"><div class="modal__topline"><div class="modal__title">Versions</div></div><div class="templateVersions__body" style="height:480px;flex:0 1 480px"><div class="templateVersions__list"><button class="templateVersions__row">Version</button></div><div id="inspection-test" class="templateVersions__preview" tabindex="0" style="height:400px"></div></div><footer class="modal__actions height-test-footer"><button class="btn btn--primary">Open</button></footer></div></dialog>';
      await query(`(()=>{
        flushSync(()=>viewRoot.unmount());document.body.style.padding='0';document.documentElement.dataset.theme=${JSON.stringify(theme)};document.documentElement.lang=${JSON.stringify(language)};document.body.innerHTML=${JSON.stringify(host)};
        globalThis.viewRoot=createRoot(document.getElementById('inspection-test'));
        flushSync(()=>viewRoot.render(React.createElement(Views.TemplateComparison,{leftXml:dialogLeft,rightXml:dialogRight,leftName:'Printer_Long_Template_Name_0123456789.ciff',rightName:'Current_Long_Template_Name_0123456789.ciff',language:${JSON.stringify(language)}})));
        document.querySelector('.templateVersionsDialog')?.showModal();
      })();void 0;`);
      await new Promise(resolve=>setTimeout(resolve,80));
      const inline=await query(`(()=>{
        const section=document.querySelector('.templateComparison'),pane=section.closest('.printerJobs__previewViewport,.templateVersions__preview'),previews=Array.from(section.querySelectorAll('.templateComparison__previews>.templateInspection')),r=previews.map(e=>e.getBoundingClientRect()),button=section.querySelector('.templateComparison__actions [aria-haspopup=dialog]').getBoundingClientRect(),dialog=section.querySelector('.templateDifferencesDialog');
        return {stacked:r[1].top>=r[0].bottom-.5,dialogClosed:!dialog.open,tableInvisible:section.querySelector('table').getBoundingClientRect().height===0,paneOverflow:pane.scrollWidth-pane.clientWidth,paneScrollable:pane.scrollHeight>pane.clientHeight,papers:previews.map(e=>{const svg=e.querySelector('svg'),s=svg.getBoundingClientRect(),v=svg.viewBox.baseVal;return {height:s.height,actual:s.width/s.height,expected:v.width/v.height};}),x:Math.round(button.x+button.width/2),y:Math.round(button.y+button.height/2)};
      })()`);
      const label=`${context}/${width}/${theme}/${language}`;
      assert.ok(inline.stacked&&inline.dialogClosed&&inline.tableInvisible&&inline.paneOverflow===0&&inline.paneScrollable,label+' inline comparison keeps full stacked previews without a narrow table: '+JSON.stringify(inline));
      assert.ok(inline.papers.every(p=>p.height>100&&Math.abs(p.actual-p.expected)<.03),label+' full previews keep their aspect');
      if(language==='ru') fs.writeFileSync(path.join(output,`comparison-wide-${context}-${width}-${theme}-previews.png`),(await window.webContents.capturePage()).toPNG());
      await pointer(inline.x,inline.y);
      const geometry=await query(`(()=>{
        const dialog=document.querySelector('.templateDifferencesDialog'),card=dialog.querySelector('.modal__card'),wrap=dialog.querySelector('.templateComparison__tableWrap'),table=wrap.querySelector('table'),r=card.getBoundingClientRect(),s=getComputedStyle(wrap),cells=Array.from(table.querySelectorAll('th,td')),first=getComputedStyle(cells[0]),last=getComputedStyle(table.querySelector('td:last-child'));
        const lines=e=>{const range=document.createRange();range.selectNodeContents(e);return new Set(Array.from(range.getClientRects()).map(r=>r.top.toFixed(1))).size;};
        return {open:dialog.open,modal:dialog.matches(':modal'),left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,viewportWidth:innerWidth,viewportHeight:innerHeight,cardOverflow:card.scrollWidth-card.clientWidth,wrapWidth:wrap.clientWidth,tableWidth:table.getBoundingClientRect().width,tableHeight:table.getBoundingClientRect().height,wrapHeight:wrap.clientHeight,scrollable:wrap.scrollHeight>wrap.clientHeight,rows:table.querySelectorAll('tbody tr').length,radius:s.borderTopLeftRadius,token:getComputedStyle(document.documentElement).getPropertyValue('--app-radius-s').trim(),alignA:first.textAlign,alignB:last.textAlign,whiteSpace:last.whiteSpace,layout:getComputedStyle(table).tableLayout,labelLines:Array.from(table.querySelectorAll('th')).slice(0,2).map(lines),propertyLines:Array.from(table.querySelectorAll('tbody td:nth-child(2)')).map(lines),fileHeaders:Array.from(table.querySelectorAll('.templateComparison__fileHeader')).map(e=>({title:e.title,text:e.textContent,whiteSpace:getComputedStyle(e).whiteSpace,textOverflow:getComputedStyle(e).textOverflow})),closeFocused:document.activeElement===dialog.querySelector('.modal__close')};
      })()`);
      assert.ok(geometry.open&&geometry.modal&&geometry.closeFocused,label+' native wide modal opens and receives focus: '+JSON.stringify(geometry));
      assert.ok(geometry.left>=0&&geometry.right<=geometry.viewportWidth+.5&&geometry.top>=0&&geometry.bottom<=geometry.viewportHeight+.5&&geometry.cardOverflow===0,label+' wide card fits the viewport: '+JSON.stringify(geometry));
      assert.ok(geometry.width>=(width===1200?950:300)&&geometry.tableWidth>=758&&geometry.wrapHeight>=238&&geometry.scrollable&&geometry.rows===40,label+' differences have a readable wide scroll area: '+JSON.stringify(geometry));
      assert.equal(geometry.radius,geometry.token,label+' common table radius');assert.equal(geometry.alignA,geometry.alignB,label+' common column alignment');assert.equal(geometry.layout,'fixed',label+' stable columns');assert.notEqual(geometry.whiteSpace,'nowrap',label+' values wrap');
      assert.ok(geometry.labelLines.every(n=>n===1)&&geometry.propertyLines.every(n=>n===1),label+' ordinary labels do not break into letters');
      assert.ok(geometry.fileHeaders.every(e=>e.text===e.title&&e.title.endsWith('.ciff')&&e.whiteSpace==='normal'&&e.textOverflow!=='ellipsis'),label+' full filename headings are retained');
      if(language==='ru') fs.writeFileSync(path.join(output,`comparison-wide-${context}-${width}-${theme}-table.png`),(await window.webContents.capturePage()).toPNG());
      await query(`document.querySelector('.templateComparison__tableWrap').focus();void 0;`);await key('End');await new Promise(resolve=>setTimeout(resolve,350));
      const end=await query(`(()=>{const wrap=document.querySelector('.templateComparison__tableWrap'),last=wrap.querySelector('tbody tr:last-child').getBoundingClientRect(),r=wrap.getBoundingClientRect();return {focused:document.activeElement===wrap,scrollTop:wrap.scrollTop,lastVisible:last.top>=r.top-.5&&last.bottom<=r.bottom+.5};})()`);
      assert.ok(end.focused&&end.scrollTop>0&&end.lastVisible,label+' End reaches the final difference: '+JSON.stringify(end));
      await key('Escape');
      const restored=await query(`!document.querySelector('.templateDifferencesDialog').open&&document.activeElement===document.querySelector('.templateComparison__actions [aria-haspopup=dialog]')`);
      assert.ok(restored,label+' Escape closes only the table and restores its trigger');
      if(context==='versions')assert.ok(await query(`document.querySelector('.templateVersionsDialog').open`),label+' outer Versions dialog stays open');
      await key('Enter','\r');assert.ok(await query(`document.querySelector('.templateDifferencesDialog').open`),label+' keyboard reopens differences');
      await pointer(8,8);assert.ok(await query(`!document.querySelector('.templateDifferencesDialog').open`),label+' backdrop closes differences');
      if (width === 360) {
        await query(`document.querySelector('.templateComparison .fieldFilter__button:nth-child(2)').click();void 0;`);
        assert.ok(await query(`(()=>{const section=document.querySelector('.templateComparison'),pane=section.closest('.printerJobs__previewViewport,.templateVersions__preview'),svg=section.querySelector('.templateComparison__overlay svg');return pane.scrollWidth===pane.clientWidth&&svg.getBoundingClientRect().width>0;})()`),label+' narrow overlay fits inside the existing preview');
      }
      wideCases.push({context,width,theme,language,inline,geometry,end,restored});
    }
    fs.writeFileSync(path.join(output,'wide-dialog-report.json'),JSON.stringify(wideCases,null,2));
    fs.writeFileSync(path.join(output,'layout-report.json'),JSON.stringify(wideCases,null,2));
    // React's dialog onClose/onCancel handlers bubble, unlike native close.
    // The real Versions window has these handlers and must remain open.
    await query(`(()=>{
      flushSync(()=>viewRoot.unmount());document.body.innerHTML='<div id="inspection-test"></div>';globalThis.outerCloses=0;globalThis.outerCancels=0;
      globalThis.viewRoot=createRoot(document.getElementById('inspection-test'));
      flushSync(()=>viewRoot.render(React.createElement('dialog',{className:'templateVersionsDialog',onClose:()=>outerCloses++,onCancel:()=>outerCancels++},React.createElement('div',{className:'modal__card surface-card appDialogControls templateVersions'},React.createElement(Views.TemplateComparison,{leftXml:base,rightXml:base.replace('<Default>AB</Default>','<Default>CD</Default>'),leftName:'Saved.ciff',rightName:'Current.ciff',language:'en'})))));
      document.querySelector('.templateVersionsDialog').showModal();document.querySelector('.templateComparison__actions [aria-haspopup=dialog]').click();
    })();void 0;`);
    await key('Escape');
    assert.ok(await query(`document.querySelector('.templateVersionsDialog').open&&!document.querySelector('.templateDifferencesDialog').open&&outerCloses===0&&outerCancels===0`),'Escape in the child never bubbles close/cancel to the real React Versions parent');
    await query(`document.querySelector('.templateComparison__actions [aria-haspopup=dialog]').click();document.querySelector('.templateDifferencesDialog .modal__close').click();void 0;`);
    await new Promise(resolve=>setTimeout(resolve,60));
    assert.ok(await query(`document.querySelector('.templateVersionsDialog').open&&!document.querySelector('.templateDifferencesDialog').open&&outerCloses===0&&outerCancels===0`),'Close button in the child never dismisses its React Versions parent');
    fs.writeFileSync(path.join(output,'nested-dialog-report.json'),JSON.stringify({escapePreservesVersions:true,closePreservesVersions:true},null,2));
    check(wideCases.length===16,'comparison differences use a wide native dialog in printer and version contexts, both themes/languages and widths');
    await query(`flushSync(()=>viewRoot.render(React.createElement(Views.TemplateChecks,{xml:base.replace('<W>500</W>','<W>5000</W>'),language:'ru'})));void 0;`);
    check(await query(`document.querySelector('.templateChecks__error').textContent.includes('За пределами шаблона')`), 'preflight UI shows a concise localized issue');
    check(await query(`JSON.stringify(state)===editorBefore`), 'all preview, compare and check views leave active editor untouched');
    console.log(`PASS ${count} inspection checks`);
    window.destroy(); app.exit(0);
  } catch (error) { console.error(error); window.destroy(); app.exit(1); }
});
