const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const webUrl = process.argv.find(value => value.startsWith('--web='))?.slice(6);
const baseline = process.argv.includes('--baseline');
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require(path.join(root, 'node_modules/electron')), [__filename, ...process.argv.slice(2)], { env, windowsHide: true, encoding: 'utf8', timeout: 120000 });
  process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
const label = (baseline ? 'baseline-' : 'fixed-') + (webUrl ? 'web' : 'protected');
const output = path.join(root, 'research/text-resize-artifacts-20261026');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(app.getPath('temp'), 'glyph-text-resize-' + process.pid));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);
const fontRenderer = createFontRendererService();
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let window;
const evaluate = script => window.webContents.executeJavaScript(script, true);
async function waitFor(expression) {
  for (let i=0;i<400;i++) { if (await evaluate(expression)) return; await delay(25); }
  throw new Error('Timed out: ' + expression);
}
async function frames() { await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))'); }
async function settle() {
  await evaluate('Promise.all([...nativeTextPreviewPending.values()])');
  await waitFor('nativeTextPreviewPending.size===0'); await frames();
}
async function capture(name) {
  fs.writeFileSync(path.join(output, label+'-'+name+'.png'), (await window.webContents.capturePage()).toPNG());
}
const metrics = `(()=>{const field=getSelectedFields()[0],group=field._konva,node=group.findOne('.PreviewValue'),rect=group.findOne('Rect');
  return{bounds:node.getClientRect({relativeTo:objLayer}),scale:{x:group.scaleX(),y:group.scaleY()},rect:{w:rect.width(),h:rect.height()},
    geom:{...field.geom},pitch:field.text?.pitch,xMag:field.text?.xMag,node:group._id,pending:nativeTextPreviewPending.size};})()`;
async function startResize(factor) {
  const points = await evaluate(`(()=>{
    const host=elCanvasHost.getBoundingClientRect(),anchor=transformer.findOne('.bottom-right').getAbsolutePosition(),box=transformer.getClientRect();
    const p={x:Math.round(host.left+anchor.x),y:Math.round(host.top+anchor.y)};
    const group=getSelectedFields()[0]._konva,b=group.getClientRect({relativeTo:stage});
    return{start:p,end:{x:Math.round(p.x-b.width*(1-${factor})),y:Math.round(p.y-b.height*(1-${factor}))}};
  })()`);
  window.webContents.sendInputEvent({type:'mouseMove',...points.start});
  window.webContents.sendInputEvent({type:'mouseDown',...points.start,button:'left',clickCount:1});
  await waitFor('!!transformerOperation');
  for(let step=1;step<=5;step++) {
    window.webContents.sendInputEvent({type:'mouseMove',x:Math.round(points.start.x+(points.end.x-points.start.x)*step/5),y:Math.round(points.start.y+(points.end.y-points.start.y)*step/5),button:'left'});
    await delay(12);
  }
  await frames();
  return points.end;
}
async function finishResize(point) {
  window.webContents.sendInputEvent({type:'mouseUp',...point,button:'left',clickCount:1});
  await waitFor('!transformerOperation'); await frames();
}
async function fresh(type='DateText',pitch=36) {
  await evaluate(`loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53,60));setZoom(100);elToggleSnap.checked=false;elToggleGrid.checked=false;
    addField(${JSON.stringify(type)},{position:{x:400,y:2200}});applyTextPitchChange(getSelectedFields()[0],${pitch});renderAll();`);
  await settle();
  await evaluate('nativeTextPreviewCache.clear()');
}
app.whenReady().then(async()=>{
  ipcMain.handle('glyph:list-fonts',()=>createFontCatalogService().list());
  ipcMain.handle('glyph:render-font',async(_event,request)=>{const result=await fontRenderer.render(request);await delay(250);return result;});
  ipcMain.handle('glyph:get-log-info',()=>null);ipcMain.handle('glyph:flush-logs',()=>null);ipcMain.on('glyph:log',()=>{});
  ipcMain.on('glyph:get-system-tick-count',event=>{event.returnValue=Math.trunc(require('node:os').uptime()*1000)>>>0;});
  protocol.handle('glyph',request=>{
    const relative=decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '')||'index.html',target=path.resolve(root,'dist',relative);
    if(!target.startsWith(path.join(root,'dist')+path.sep))throw new Error('Invalid asset path');
    return net.fetch(pathToFileURL(target).toString());
  });
  window=new BrowserWindow({show:false,width:1600,height:1000,webPreferences:{...(webUrl?{}:{preload:path.join(root,'electron/preload.cjs')}),contextIsolation:true,sandbox:true,offscreen:true,backgroundThrottling:false}});
  if(webUrl)window.webContents.session.webRequest.onBeforeRequest({urls:[new URL('/__glyph_fonts/render',webUrl).href]},(_details,callback)=>setTimeout(()=>callback({cancel:false}),250));
  await window.loadURL(webUrl||'glyph://app/index.html');
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__&&textFontCatalog.ready&&!!stage&&!!globalThis.glyphFonts?.render');
  await fresh();
  const initial=await evaluate(metrics),historyBefore=await evaluate('history.undo.length');
  const point=await startResize(0.62),dragged=await evaluate(metrics);await capture('dragged');
  await finishResize(point);
  const released=await evaluate(metrics);await capture('released-pending');
  await settle();const ready=await evaluate(metrics);await capture('ready');
  const result={initial,dragged,released,ready};
  fs.writeFileSync(path.join(output,label+'-results.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
  assert.ok(released.pending>0,'observe the delayed native response');
  if(baseline)assert.notDeepEqual(released.bounds,dragged.bounds,'baseline shows a displaced size immediately after release');
  else assert.deepEqual(released.bounds,dragged.bounds,'the last dragged text remains intact until the replacement is ready');
  assert.equal(await evaluate('history.undo.length'),historyBefore+1);
  assert.equal(ready.scale.x,1);assert.equal(ready.scale.y,1);
  assert.ok(Math.abs(ready.bounds.width-dragged.bounds.width)<dragged.bounds.width*0.08,'native rounding preserves the requested size');
  console.log('PASS '+label+' real mouse resize '+(baseline?'reproduces the old-size flash':'preserves the pending frame'));
  if(!baseline) {
    const details=[];
    for(const type of ['FixedText','TimeText','OffsetDateText','CounterText']) {
      await fresh(type,24);
      const history=await evaluate('history.undo.length'),end=await startResize(0.71),last=await evaluate(metrics);
      await finishResize(end);const waiting=await evaluate(metrics);
      assert.ok(waiting.pending>0,type+' has a delayed request');
      assert.deepEqual(waiting.bounds,last.bounds,type+' stays at the dragged size');
      await settle();const final=await evaluate(metrics);
      assert.equal(final.scale.x,1);assert.equal(final.scale.y,1);
      assert.equal(await evaluate('history.undo.length'),history+1);
      const pitch=final.pitch;await evaluate('undo()');await settle();
      assert.equal(await evaluate('getSelectedFields()[0].text.pitch'),24,type+' Undo');
      await evaluate('redo()');await settle();assert.equal(await evaluate('getSelectedFields()[0].text.pitch'),pitch,type+' Redo');
      details.push({type,last,waiting,final});console.log('PASS '+type+' pending pixels and Undo/Redo');
    }
    await fresh('DateText',31);
    const firstEnd=await startResize(0.73);await finishResize(firstEnd);
    assert.ok(await evaluate('nativeTextPreviewPending.size>0'));
    const secondEnd=await startResize(0.81),secondDrag=await evaluate(metrics);
    const expectedPitch=await evaluate(`(()=>{const previous=transformerOperation.before[0];return Math.max(1,Math.round(previous.text.pitch*getSelectedFields()[0]._konva.scaleY()/previous.scale.y));})()`);
    // Complete the previous native request while the next gesture still owns
    // the nodes; exercise the clock path and a full refresh as well.
    await settle();await evaluate('renderObjects();renderUI();refreshCanvasPreviews(new Date())');
    const afterCompletion=await evaluate(metrics);
    assert.equal(afterCompletion.node,secondDrag.node,'native completion must not replace the actively dragged node');
    assert.deepEqual(afterCompletion.bounds,secondDrag.bounds,'active artwork must not change under the cursor');
    assert.equal(await evaluate('transformer.isTransforming()'),true);
    await finishResize(secondEnd);const secondReleased=await evaluate(metrics);
    assert.deepEqual(secondReleased.bounds,secondDrag.bounds);
    assert.equal(secondReleased.pitch,expectedPitch,'the second gesture uses relative scale, not the retained absolute scale');
    await settle();const secondReady=await evaluate(metrics);
    assert.equal(secondReady.pitch,expectedPitch);assert.equal(secondReady.scale.x,1);assert.equal(secondReady.scale.y,1);
    details.push({rapid:{secondDrag,afterCompletion,secondReleased,secondReady,expectedPitch}});
    console.log('PASS rapid consecutive resize and native completion during an active gesture');
    await evaluate('undo()');await settle();
    const undoPitch=await evaluate('getSelectedFields()[0].text.pitch');
    assert.equal(undoPitch,secondDrag.pitch);
    await evaluate('redo()');await settle();assert.equal(await evaluate('getSelectedFields()[0].text.pitch'),expectedPitch);
    await fresh('Barcode');
    const barcodeHistory=await evaluate('history.undo.length'),barcodeEnd=await startResize(1.32);
    await finishResize(barcodeEnd);await settle();
    assert.equal(await evaluate('getSelectedFields()[0]._konva.scaleX()'),1);
    assert.ok(await evaluate('getSelectedFields()[0].barcode.dataMatrix.moduleSize>0'));
    assert.equal(await evaluate('history.undo.length'),barcodeHistory+1);
    console.log('PASS DataMatrix resize still snaps its module size and normalizes the new frame');
    await fresh('DateText',20);
    await evaluate(`addField('TimeText',{position:{x:400,y:4000}});applyTextPitchChange(getSelectedFields()[0],20);renderAll();`);
    await settle();
    await evaluate('setSelectedNames(state.fields.filter(field=>field.printed).map(field=>field.name));renderUI();nativeTextPreviewCache.clear()');
    const groupHistory=await evaluate('history.undo.length'),groupEnd=await startResize(0.6);
    const groupBounds=`getSelectedFields().map(field=>field._konva.findOne('.PreviewValue').getClientRect({relativeTo:objLayer}))`;
    const groupDragged=await evaluate(groupBounds);await finishResize(groupEnd);
    assert.ok(await evaluate('nativeTextPreviewPending.size>0'));
    assert.deepEqual(await evaluate(groupBounds),groupDragged,'all fields retain their dragged appearance together');
    await settle();assert.equal(await evaluate('history.undo.length'),groupHistory+1);
    assert.equal(await evaluate('getSelectedFields().every(field=>field._konva.scaleX()===1&&field._konva.scaleY()===1)'),true);
    console.log('PASS multiple selected texts keep one coherent pending frame and one Undo step');
    fs.writeFileSync(path.join(output,label+'-extended.json'),JSON.stringify(details,null,2));
  }
  fontRenderer.dispose();app.exit(0);
}).catch(error=>{console.error(error.stack);fontRenderer.dispose();app.exit(1);});
