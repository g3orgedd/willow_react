const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const webUrl = process.argv.find(value => value.startsWith('--web='))?.slice(6);
const inspectUi = process.argv.includes('--inspect-ui');
const label = webUrl ? 'web' : 'protected';
const output = path.join(__dirname, 'output', 'placement-pointer-preview');
if (!process.versions.electron) {
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
  const result = require('node:child_process').spawnSync(require(path.join(root, 'node_modules/electron')), [__filename, ...process.argv.slice(2)], {
    env, windowsHide: true, encoding: 'utf8', stdio: inspectUi ? 'inherit' : 'pipe', timeout: inspectUi ? undefined : 180000,
  });
  process.stdout.write(result.stdout || ''); process.stderr.write(result.stderr || '');
  if (result.error) throw result.error;
  process.exit(result.status ?? 1);
}
const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const { pathToFileURL } = require('node:url');
const { createFontCatalogService, createFontRendererService } = require('../electron/fonts.cjs');
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', path.join(app.getPath('temp'), 'glyph-placement-preview-smoke', label + '-' + process.pid));
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([{ scheme: 'glyph', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true,
} }]);
const fontRenderer = createFontRendererService();
const results = [];
let window;
const evaluate = script => window.webContents.executeJavaScript(script, true);
const delay = duration => new Promise(resolve => setTimeout(resolve, duration));
async function waitFor(expression) {
  for (let i = 0; i < 400; i++) {
    if (await evaluate(expression)) return;
    await delay(25);
  }
  throw new Error('Timed out: ' + expression);
}
async function settle() {
  await evaluate('Promise.all([...nativeTextPreviewPending.values()])');
  await waitFor('nativeTextPreviewPending.size===0');
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
}
async function test(name, run) {
  try {
    const detail = await run();
    results.push({ name, pass: true, ...(detail === undefined ? {} : { detail }) });
    console.log('PASS ' + name);
  } catch (error) {
    results.push({ name, pass: false, error: error.stack });
    console.error('FAIL ' + name + ': ' + error.message);
  } finally {
    await evaluate('clearPendingCanvasPlacement();isPanning=false;isSpaceDown=false;isMobilePanMode=false;elToggleSnap.checked=false;').catch(() => {});
  }
}
async function begin(request, count = 1) {
  await evaluate(`beginCanvasPlacement(${JSON.stringify(request)})`);
  await waitFor(`placementPointerPreview?.items.length===${count}`);
}
async function move(x, y, pointerType = 'mouse') {
  return evaluate(`__previewMove(${x},${y},${JSON.stringify(pointerType)})`);
}
function assertPointer(point, message) {
  const coordinates = value => value.match(/-?[\d.]+(?=px)/g).map(Number);
  const actual = coordinates(point.transform), expected = coordinates(point.expected);
  assert.equal(actual.length, expected.length);
  assert.ok(actual.every((coordinate, index) => Math.abs(coordinate - expected[index]) < 0.001), message || 'pointer transform matches the event synchronously');
}
async function capture(name) {
  await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  assert.equal(await evaluate('!!placementPointerPreview&&!placementPointerPreview.element.hidden'), true, 'preview must be visible before visual capture');
  fs.writeFileSync(path.join(output, label + '-' + name + '.png'), (await window.webContents.capturePage()).toPNG());
  assert.equal(await evaluate('!!placementPointerPreview&&!placementPointerPreview.element.hidden'), true, 'preview must remain visible after visual capture');
}
const fieldRequest = (fldType, options) => ({ kind: 'field', fldType, toolButtonId: {
  FixedText: 'addFixedText', DateText: 'addDateText', OffsetDateText: 'addOffsetDateText',
  TimeText: 'addTimeText', CounterText: 'addCounterText', Barcode: 'addDataMatrix',
}[fldType], ...(options ? { options } : {}) });
const types = ['FixedText', 'DateText', 'OffsetDateText', 'TimeText', 'CounterText', 'Barcode'];
app.whenReady().then(async () => {
  ipcMain.handle('glyph:list-fonts', () => createFontCatalogService().list());
  ipcMain.handle('glyph:render-font', async (_event, request) => {
    const result = await fontRenderer.render(request); await delay(80); return result;
  });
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
  window = new BrowserWindow({ show: false, title: 'Placement preview QA', width: 1600, height: 1100, webPreferences: {
    ...(webUrl ? {} : { preload: path.join(root, 'electron/preload.cjs') }), contextIsolation: true, sandbox: true,
    offscreen: !inspectUi, backgroundThrottling: false,
  } });
  window.webContents.on('console-message', event => { if (event.level >= 2 && event.message.includes('Placement preview')) console.error(event.message); });
  await window.loadURL(webUrl || 'glyph://app/index.html');
  await waitFor('globalThis.__GLYPH_CIFF_RUNTIME_READY__ && textFontCatalog.ready && !!stage && typeof startPlacementPointerPreview === "function"');
  await waitFor('Boolean(globalThis.glyphFonts?.render)');
  await evaluate(`loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53,50));setZoom(100);
    addField('FixedText',{position:{x:1000,y:1000}});elToggleSnap.checked=false;`);
  await settle();
  await evaluate(`
    globalThis.__previewBaseline=snapshotState();
    globalThis.__previewSnapshot=()=>{
      const canvas=objLayer.getCanvas()._canvas;
      const bytes=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
      let hash=2166136261;for(let i=0;i<bytes.length;i++)hash=Math.imul(hash^bytes[i],16777619)>>>0;
      return {document:snapshotState(),history:JSON.stringify(history),map:[...state.fieldByName.keys()],
        nodes:objLayer.getChildren().map(node=>node._id),pixels:hash,
        native:[...nativeTextPreviewCache].map(([key,entry])=>[key,Object.keys(entry),entry.width,entry.height]),
        pending:[...nativeTextPreviewPending.keys()],failures:[...nativeTextPreviewFailures.keys()]};
    };
    globalThis.__previewMove=(x,y,pointerType='mouse')=>{
      const rect=elCanvasHost.getBoundingClientRect();
      const clientX=rect.left+stage.x()+mmToPx(x),clientY=rect.top+stage.y()+mmToPx(y);
      elCanvasHost.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,clientX,clientY,pointerType}));
      const preview=placementPointerPreview;
      return preview?{hidden:preview.element.hidden,transform:preview.element.style.transform,
        expected:'translate3d('+(clientX-rect.left)+'px, '+(clientY-rect.top)+'px, 0px)',
        cursor:getComputedStyle(elCanvasHost).cursor,geometry:preview.items.map(item=>({...item.field.geom})),
        dimensions:preview.items.map(item=>({width:item.canvas.width,cssWidth:parseFloat(item.canvas.style.width),
          height:item.canvas.height,cssHeight:parseFloat(item.canvas.style.height)}))}:null;
    };
    globalThis.__previewCommit=(x,y,inputType='mouse')=>{
      const rect=elCanvasHost.getBoundingClientRect();
      const clientX=rect.left+stage.x()+mmToPx(x),clientY=rect.top+stage.y()+mmToPx(y);
      const before=new Set(state.fields);
      stage.setPointersPositions({clientX,clientY});
      const committed=tryCommitPendingCanvasPlacement({evt:{cancelable:true,preventDefault(){}}},inputType);
      return {committed,fields:state.fields.filter(field=>!before.has(field)).map(field=>({name:field.name,type:field.fldType,
        geom:{...field.geom},value:makePreviewText(field,new Date()),printed:field.printed})),
        active:!!placementPointerPreview,pending:!!pendingCanvasPlacement};
    };true;
  `);
  for (const type of types) {
    await test(type + ' detached preparation and synchronous pointer', async () => {
      const before = await evaluate('__previewSnapshot()');
      await begin(fieldRequest(type, type === 'Barcode' ? { symbolSize: '36X36', snValue: '0000000000000' } : undefined));
      const point = await move(7.3, 12.7);
      assert.equal(point.hidden, false);
      assert.equal(point.cursor, 'none');
      assertPointer(point);
      assert.deepEqual(await evaluate('__previewSnapshot()'), before, 'preparing/moving must not mutate document, history, existing pixels/nodes, or native cache');
      const result = await evaluate(`(()=>{
        const originals={renderObjects,makePreviewNode,preparePlacementPreviewFields};
        const calls={renderObjects:0,makePreviewNode:0,preparePlacementPreviewFields:0};
        renderObjects=(...args)=>{calls.renderObjects++;return originals.renderObjects(...args)};
        makePreviewNode=(...args)=>{calls.makePreviewNode++;return originals.makePreviewNode(...args)};
        preparePlacementPreviewFields=(...args)=>{calls.preparePlacementPreviewFields++;return originals.preparePlacementPreviewFields(...args)};
        try{
          let point;for(let i=0;i<100;i++)point=__previewMove(5+i/100,12+i/100);
          return {point,calls,transition:getComputedStyle(placementPointerPreview.element).transitionDuration,
            animation:getComputedStyle(placementPointerPreview.element).animationName,
            parent:placementPointerPreview.element.querySelector('.placementPointerPreview__pointer').parentElement===placementPointerPreview.items[0].canvas.parentElement};
        }finally{renderObjects=originals.renderObjects;makePreviewNode=originals.makePreviewNode;preparePlacementPreviewFields=originals.preparePlacementPreviewFields;}
      })()`);
      assertPointer(result.point, 'last of 100 pointer events must update synchronously before any animation frame');
      assert.deepEqual(result.calls, { renderObjects: 0, makePreviewNode: 0, preparePlacementPreviewFields: 0 });
      assert.equal(result.transition, '0s'); assert.equal(result.animation, 'none'); assert.equal(result.parent, true);
      if (type === 'Barcode') {
        assert.ok(point.dimensions[0].cssWidth >= 216, '36X36 at .5 mm is full 216 px width at 100%, without the former 128 px limit');
        await capture('datamatrix-36-full-size');
      }
      await evaluate("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true}))");
      assert.equal(await evaluate('!placementPointerPreview&&!pendingCanvasPlacement&&!elCanvasHost.classList.contains("canvasHost--placementPreviewActive")&&document.querySelectorAll(".placementPointerPreview").length===0'), true);
      assert.deepEqual(await evaluate('__previewSnapshot()'), before);
      return { dimensions: point.dimensions, events: 100 };
    });
  }
  await test('real toolbar and fixed text modal flow', async () => {
    await evaluate("document.getElementById('addFixedText').click()");
    assert.equal(await evaluate('!elTextFieldModal.classList.contains("hidden")'), true);
    await evaluate('elBtnConfirmTextField.click()');
    await waitFor('placementPointerPreview?.items.length===1');
    assert.equal((await move(8, 16)).hidden, false);
    assert.equal(await evaluate('pendingCanvasPlacement.fldType'), 'FixedText');
  });
  await test('preset group preview is detached and stacked', async () => {
    const before = await evaluate('__previewSnapshot()');
    const resolved = await evaluate("['PRODUCT_DATE','PACKING_DATE','PARTY'].map(name=>({preset:FIELD_CATALOG[name],value:FIELD_CATALOG[name].value}))");
    await begin({ kind: 'textPresets', toolButtonId: 'addFixedText', resolved }, 3);
    const point = await move(7.2, 15.2);
    assert.equal(point.hidden, false);
    assert.equal(point.geometry[1].y - point.geometry[0].y, 500);
    assert.equal(point.geometry[2].y - point.geometry[1].y, 500);
    assert.deepEqual(await evaluate('__previewSnapshot()'), before);
    await capture('preset-group');
  });
  await test('leave, blur, touch and panning restore the system cursor', async () => {
    await begin(fieldRequest('FixedText'));
    for (const event of ['leave', 'blur', 'touch', 'pan', 'space']) {
      assert.equal((await move(8, 14)).hidden, false);
      await evaluate(event === 'leave' ? "elCanvasHost.dispatchEvent(new PointerEvent('pointerleave',{pointerType:'mouse'}))"
        : event === 'blur' ? "window.dispatchEvent(new Event('blur'))"
        : event === 'touch' ? "__previewMove(8,14,'touch')"
        : event === 'pan' ? 'isPanning=true;__previewMove(8,14)'
        : "isSpaceDown=true;window.dispatchEvent(new KeyboardEvent('keydown',{code:'Space'}))");
      assert.equal(await evaluate('placementPointerPreview.element.hidden&&!elCanvasHost.classList.contains("canvasHost--placementPreviewActive")'), true, event);
      await evaluate('isPanning=false;isSpaceDown=false');
    }
    await move(8, 14);
    const committed = await evaluate("__previewCommit(8,14,'touch')");
    assert.equal(committed.committed, true); assert.equal(committed.active, false); assert.equal(committed.pending, false);
    assert.equal(committed.fields.length, 1);
    await settle();
    // The real touch handler intentionally suppresses synthetic mouse events
    // for 700 ms. Let that protection expire before independent mouse cases.
    await delay(725);
  });
  await test('zoom 25/100/400 rebuilds full-size artwork', async () => {
    await evaluate('setZoom(100)'); await settle();
    await begin(fieldRequest('Barcode', { symbolSize: '36X36', snValue: '0000000000000' }));
    const sizes = [];
    for (const zoom of [25, 100, 400]) {
      const generation = await evaluate('placementPointerPreview.generation');
      await evaluate(`setZoom(${zoom})`);
      await waitFor(`placementPointerPreview.generation>${generation}&&Math.abs(placementPointerPreview.items[0].bounds.width-${216 * zoom / 100})<0.01`);
      const point = await move(5, 5);
      assert.equal(point.hidden, false);
      assertPointer(point);
      assert.ok(Math.abs(point.dimensions[0].cssWidth - (216 * zoom / 100 + 4)) <= 2, JSON.stringify(point.dimensions));
      sizes.push({ zoom, ...point.dimensions[0] });
    }
    await evaluate('setZoom(100)'); await settle();
    return sizes;
  });
  await test('cancelled asynchronous preparation cannot resurrect preview', async () => {
    await evaluate(`globalThis.__originalPlacementPrepare=preparePlacementPreviewFields;
      globalThis.__releasePlacementPrepare=null;
      preparePlacementPreviewFields=async(...args)=>{await new Promise(resolve=>__releasePlacementPrepare=resolve);return __originalPlacementPrepare(...args)};
      beginCanvasPlacement({kind:'field',fldType:'DateText',toolButtonId:'addDateText'});`);
    await waitFor('typeof __releasePlacementPrepare === "function"');
    await evaluate('clearPendingCanvasPlacement();preparePlacementPreviewFields=__originalPlacementPrepare;__releasePlacementPrepare()');
    await delay(250);
    assert.equal(await evaluate('!placementPointerPreview&&!pendingCanvasPlacement&&document.querySelectorAll(".placementPointerPreview").length===0'), true);
  });
  await test('native failure uses detached browser artwork', async () => {
    await settle(); const before = await evaluate('__previewSnapshot()');
    await evaluate('globalThis.__originalPlacementNative=getPlacementNativeTextEntry;getPlacementNativeTextEntry=async()=>null;true');
    try {
      await begin(fieldRequest('FixedText')); assert.equal((await move(10, 15)).hidden, false);
      assert.equal(await evaluate('placementPointerPreview.items[0].nativeEntry==null'), true);
      assert.deepEqual(await evaluate('__previewSnapshot()'), before);
    } finally { await evaluate('getPlacementNativeTextEntry=__originalPlacementNative;true'); }
  });
  for (const type of types.filter(type => type !== 'Barcode')) {
    await test(type + ' cold native edge commit matches prepared artwork', async () => {
      await evaluate('clearPendingCanvasPlacement();setZoom(100);elToggleSnap.checked=true');
      await settle();
      await evaluate('nativeTextPreviewCache.clear()');
      await begin(fieldRequest(type));
      assert.equal(await evaluate('nativeTextPreviewCache.size'), 0, 'preparing artwork must not prime the live native cache');
      const point = await move(52.7, 49.6);
      const committed = await evaluate('__previewCommit(52.7,49.6)');
      assert.equal(committed.active, false); assert.equal(committed.pending, false);
      const target = committed.fields.find(field => field.type === type);
      assert.ok(target);
      assert.deepEqual(target.geom, point.geometry[0]);
      await settle();
      return { preview: point.geometry[0], committed: target.geom };
    });
  }
  for (const edge of [false, true]) {
    await test('preset group committed geometry ' + (edge ? 'edge+snap' : 'normal'), async () => {
      await evaluate('setZoom(100)'); await settle();
      const resolved = await evaluate(`['PRODUCT_DATE','PACKING_DATE','PARTY'].map(name=>({preset:{...FIELD_CATALOG[name],name:name+'_${edge ? 'EDGE' : 'NORMAL'}'},value:FIELD_CATALOG[name].value}))`);
      await begin({ kind: 'textPresets', toolButtonId: 'addFixedText', resolved }, 3);
      await evaluate(`elToggleSnap.checked=${edge}`);
      const [x, y] = edge ? [52.7, 49.6] : [8.31, 22.73];
      const point = await move(x, y);
      const committed = await evaluate(`__previewCommit(${x},${y})`);
      assert.equal(committed.fields.length, 3);
      assert.deepEqual(committed.fields.map(field => field.geom), point.geometry);
      await settle();
    });
  }
  // Warm the normal renderer cache outside the preview assertions. This checks
  // placement against its established native metrics, including the edge clamp.
  for (const type of types) {
    for (const edge of [false, true]) {
      await test(type + ' committed geometry matches preview ' + (edge ? 'edge+snap' : 'normal'), async () => {
        await evaluate('clearPendingCanvasPlacement();setZoom(100);elToggleSnap.checked=false');
        await settle();
        const request = fieldRequest(type, type === 'Barcode' ? { symbolSize: '36X36', snValue: '0000000000000' } : undefined);
        await evaluate(`(()=>{for(const field of createPlacementPreviewDrafts(${JSON.stringify(request)}))if(field.fldType!=='Barcode')requestNativeTextPreview(field,makePreviewText(field,new Date()))})()`);
        await settle();
        await begin(request);
        await evaluate(`elToggleSnap.checked=${edge}`);
        const [x, y] = edge ? [52.7, 49.6] : [8.31, 22.73];
        const point = await move(x, y);
        assert.equal(point.hidden, false);
        const committed = await evaluate(`__previewCommit(${x},${y})`);
        assert.equal(committed.active, false); assert.equal(committed.pending, false);
        const target = committed.fields.find(field => field.type === type);
        assert.ok(target);
        assert.deepEqual({ x: target.geom.x, y: target.geom.y }, { x: point.geometry[0].x, y: point.geometry[0].y });
        await settle();
        return { preview: point.geometry[0], committed: target.geom };
      });
    }
  }
  await test('Chromium mouse input moves preview and commits through the canvas', async () => {
    await begin(fieldRequest('FixedText'));
    const before = await evaluate('state.fields.length');
    const point = await evaluate('(()=>{const rect=elCanvasHost.getBoundingClientRect();return{x:Math.round(rect.left+stage.x()+mmToPx(12)),y:Math.round(rect.top+stage.y()+mmToPx(25))}})()');
    window.webContents.sendInputEvent({ type: 'mouseMove', ...point });
    await waitFor(`placementPointerPreview&&!placementPointerPreview.element.hidden&&placementPointerPreview.pointer.clientX===${point.x}&&placementPointerPreview.pointer.clientY===${point.y}`);
    const transform = await evaluate('(()=>{const rect=elCanvasHost.getBoundingClientRect();return{transform:placementPointerPreview.element.style.transform,expected:"translate3d("+(placementPointerPreview.pointer.clientX-rect.left)+"px, "+(placementPointerPreview.pointer.clientY-rect.top)+"px, 0px)"}})()');
    assertPointer(transform);
    window.webContents.sendInputEvent({ type: 'mouseDown', ...point, button: 'left', clickCount: 1 });
    window.webContents.sendInputEvent({ type: 'mouseUp', ...point, button: 'left', clickCount: 1 });
    await waitFor('!pendingCanvasPlacement&&!placementPointerPreview');
    assert.equal(await evaluate('state.fields.length'), before + 1);
    await settle();
  });
  if (webUrl) await test('static web without native fonts previews and commits browser text at the edge', async () => {
    await evaluate('globalThis.__savedPlacementGlyphFonts=globalThis.glyphFonts;globalThis.glyphFonts=undefined;true');
    try {
      assert.equal(await evaluate('globalThis.glyphFonts==null&&textFontCatalog.ready'), true);
      await evaluate("loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53,50));setZoom(100);elToggleSnap.checked=true");
      const before = await evaluate('__previewSnapshot()');
      await begin(fieldRequest('DateText'));
      const point = await move(52.7, 49.6);
      assert.equal(point.hidden, false);
      assert.equal(await evaluate('placementPointerPreview.items[0].nativeEntry==null'), true);
      assert.deepEqual(await evaluate('__previewSnapshot()'), before);
      const committed = await evaluate('__previewCommit(52.7,49.6)');
      assert.equal(committed.active, false); assert.equal(committed.pending, false);
      assert.equal(committed.fields.length, 1);
      assert.deepEqual(committed.fields[0].geom, point.geometry[0]);
      return { preview: point.geometry[0], committed: committed.fields[0].geom };
    } finally {
      await evaluate('clearPendingCanvasPlacement();globalThis.glyphFonts=__savedPlacementGlyphFonts;true');
      await evaluate("loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53,50))");
      await settle();
    }
  });
  await test('middle mouse panning permits up and left and reverses immediately at the bounds at every zoom', async () => {
    const origin = await evaluate('(()=>{const r=elCanvasHost.getBoundingClientRect();return{x:Math.round(r.left+300),y:Math.round(r.top+250)}})()');
    const mouse = (type, dx = 0, dy = 0) => window.webContents.sendInputEvent({
      type, x: origin.x + dx, y: origin.y + dy, button: 'middle', clickCount: 1
    });
    try {
      for (const zoom of [25, 100, 400]) {
        await evaluate(`setZoom(${zoom});stage.position({x:20,y:20});true`); await settle();
        const before = await evaluate('({model:snapshotState(),history:JSON.stringify(history)})');
        mouse('mouseMove'); mouse('mouseDown');
        await waitFor('isPanning');
        mouse('mouseMove', 200, 150);
        // The clamped position equals the initial position: also wait until
        // Chromium has delivered the movement and rebased the pan pointer.
        await waitFor('stage.x()===20&&stage.y()===20&&panStart.px>490&&panStart.py>390');
        mouse('mouseMove', 195, 143);
        await waitFor('stage.x()===15&&stage.y()===13');
        mouse('mouseMove', 95, 43);
        await waitFor('stage.x()===-85&&stage.y()===-87');
        mouse('mouseUp', 95, 43);
        await waitFor('!isPanning');
        assert.deepEqual(await evaluate('({model:snapshotState(),history:JSON.stringify(history)})'), before,
          'panning changes only the view, not CIFF fields or edit history');
      }
    } finally {
      mouse('mouseUp');
      await evaluate('stopStagePan();stage.position({x:20,y:20});setZoom(100)'); await settle();
    }
  });
  await test('touch pan uses the same bounds and permits up and left movement', async () => {
    window.setSize(800, 1000);
    await waitFor('isMobilePanControlAvailable()'); await settle();
    try {
      await evaluate(`stage.position({x:20,y:20});setMobilePanMode(true);
      globalThis.__panTouch=(type,dx,dy)=>{
        const target=stage.content,rect=elCanvasHost.getBoundingClientRect();
        const touch=new Touch({identifier:1,target,clientX:rect.left+300+dx,clientY:rect.top+250+dy});
        target.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,
          touches:type==='touchend'?[]:[touch],targetTouches:type==='touchend'?[]:[touch],changedTouches:[touch]}));
      };
      __panTouch('touchstart',0,0);__panTouch('touchmove',200,150);`);
      assert.deepEqual(await evaluate('({panning:isPanning,x:stage.x(),y:stage.y()})'), { panning: true, x: 20, y: 20 });
      await evaluate("__panTouch('touchmove',190,120)");
      assert.deepEqual(await evaluate('({x:stage.x(),y:stage.y()})'), { x: 10, y: -10 });
      await evaluate("__panTouch('touchend',190,120)");
      assert.equal(await evaluate('isPanning'), false);
    } finally {
      await evaluate('setMobilePanMode(false);stage.position({x:20,y:20});true');
      window.setSize(1600, 1100);
      await waitFor('!isMobilePanControlAvailable()'); await settle();
    }
  });
  await test('restored tabs and automatic field centering cannot bypass the view bounds', async () => {
    await evaluate("loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53,50));addField('FixedText',{position:{x:4400,y:4500}})");
    await settle();
    await evaluate('centerOnField(state.fields[0])');
    assert.equal(await evaluate('stage.x()<0&&stage.y()<0'), true);
    const before = await evaluate('snapshotState()');
    for (const [x, y, expected] of [[-200, 125, { x: -200, y: 20 }], [90, -400, { x: 20, y: -400 }]]) {
      assert.equal(await evaluate(`(()=>{const tab={templateState:captureCurrentTemplateState()};
        tab.templateState.view.stageX=${x};tab.templateState.view.stageY=${y};return restoreTemplateTabState(tab)})()`), true);
      assert.deepEqual(await evaluate('({x:stage.x(),y:stage.y()})'), expected);
      assert.equal(await evaluate('snapshotState()'), before);
      await settle();
    }
    await evaluate('stage.position({x:20,y:20});stage.batchDraw();renderRulers();true');
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    fs.writeFileSync(path.join(output, label + '-pan-boundary.png'), (await window.webContents.capturePage()).toPNG());
  });
  await test('tool switch and document replacement remove obsolete artwork', async () => {
    await begin(fieldRequest('FixedText')); await move(10, 15);
    await begin(fieldRequest('CounterText')); await move(10, 15);
    assert.equal(await evaluate('document.querySelectorAll(".placementPointerPreview").length'), 1);
    await evaluate("loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53,50))");
    assert.equal(await evaluate('!placementPointerPreview&&!pendingCanvasPlacement&&document.querySelectorAll(".placementPointerPreview").length===0'), true);
  });
  fs.writeFileSync(path.join(output, label + '-results.json'), JSON.stringify(results, null, 2));
  const failed = results.filter(result => !result.pass);
  console.log(JSON.stringify({ label, passed: results.length - failed.length, failed: failed.length, output }));
  if (inspectUi && !failed.length) {
    await evaluate("loadXml(buildEmptyTemplateXml('DataFlex 6530(53mm)','Continuous',53,50));setZoom(100);addField('FixedText',{position:{x:1000,y:1000}})");
    await settle();
    await begin(fieldRequest('Barcode', { symbolSize: '22X22', snValue: '000000' }));
    window.setTitle('Placement preview QA'); window.show();
    await delay(100); await move(24, 18); await capture('inspect-ui');
    console.log('READY Placement preview QA');
    return;
  }
  fontRenderer.dispose(); app.exit(failed.length ? 1 : 0);
}).catch(error => { console.error(error.stack); fontRenderer.dispose(); app.exit(1); });
