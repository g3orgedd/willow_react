// Detached draft models and pointer/layout decisions are Rust. This boundary
// owns DOM/Konva, font-service IO, cache references and async cancellation.
(function (root) {
  'use strict';
  root.installGlyphRustPlacement = function installGlyphRustPlacement() {
    if (!root.glyphRust || root.GLYPH_RUST_PLACEMENT_READY) return false;
    const wire = value => {
      if (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))) return { $placementNumber: String(value === 0 ? '-0' : value) };
      if (typeof value === 'string') {
        for (let index = 0; index < value.length; index++) {
          const unit = value.charCodeAt(index);
          if (unit >= 0xD800 && unit <= 0xDBFF) {
            const next = value.charCodeAt(++index);
            if (!(next >= 0xDC00 && next <= 0xDFFF)) return { units: Array.from({ length: value.length }, (_, position) => value.charCodeAt(position)) };
          } else if (unit >= 0xDC00 && unit <= 0xDFFF) return { units: Array.from({ length: value.length }, (_, position) => value.charCodeAt(position)) };
        }
      }
      if (Array.isArray(value)) return value.map(wire);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,item]) => [key,wire(item)]));
      return value;
    };
    const unwire = value => {
      if (!value || typeof value !== 'object') return value;
      if (!Array.isArray(value) && Object.keys(value).length === 1) {
        if (Object.hasOwn(value, '$placementNumber')) return Number(value.$placementNumber);
        if (Array.isArray(value.units)) {
          let result = '';
          for (let index = 0; index < value.units.length; index += 8192) result += String.fromCharCode(...value.units.slice(index,index+8192));
          return result;
        }
      }
      if (Array.isArray(value)) return value.map(unwire);
      return Object.fromEntries(Object.entries(value).map(([key,item]) => [key,unwire(item)]));
    };
    const call = (method,args) => unwire((root.glyphRust.callUtf16 || root.glyphRust.call)('placementPreview.' + method,wire(args)));
    const fieldModel = field => field && Object.fromEntries(['name','sourceName','fldType','calcData','data','barcode'].filter(key => Object.hasOwn(field,key)).map(key => [key,field[key]]));
    const draftContext = () => ({
      fields: state.fields.map(fieldModel), lookupEntries: Array.from(state.fieldByName,([name,field]) => [name,fieldModel(field)]),
      existingNames: Array.from(state.fieldByName.keys()), specs: DM_HELPER_SPECS, compositions: DM_COMPOSITIONS,
      resolveCalculated: typeof resolveCiffCalculatedData === 'function',
    });
    root.clearPlacementPreviewDraftFlags = field => {
      for (const key of call('clearFlags',{})) delete field[key];
      field._konva = null;
      return field;
    };
    root.getPlacementDataMatrixHelperValue = (name,fallbackValue,forceValue=false) => call('helperValue',{
      ...draftContext(),name,fallback:fallbackValue,force:forceValue,
    });
    root.createPlacementDataMatrixDraft = (options={}) => call('dmDraft',{...draftContext(),options});
    root.createPlacementPreviewDrafts = request => {
      if (request?.fldType === 'Barcode' && request.options?.barcodeType === 'Code128') {
        request = {...request, options: getCode128CreationOptions(request.options)};
      } else if (request?.fldType === 'Barcode' && request.options?.barcodeType === 'QR') {
        const options = getQrCreationOptions(request.options);
        if (!options) return [];
        request = {...request, options};
      }
      return call('drafts',{...draftContext(),request});
    };
    root.getPlacementNativeTextEntry = async (field,value) => {
      if (!root.glyphFonts?.render || typeof getNativeTextRequest !== 'function') return null;
      try {
        const request = getNativeTextRequest(field,value);
        if (!call('nativeRequestValid',{request})) return null;
        const key = JSON.stringify(request);
        const cached = typeof nativeTextPreviewCache !== 'undefined' ? nativeTextPreviewCache.get(key) : null;
        if (cached) {
          const entry = {...cached,request:{...cached.request}};
          delete entry.pathConstructor;
          return entry;
        }
        const result = await root.glyphFonts.render(request);
        if (!call('nativeResultValid',{result:result && {width:result.width,height:result.height}})) return null;
        let bitmap = result.image;
        if (typeof result.outlinePath !== 'string' && !bitmap) {
          if (!result.dataUrl) return null;
          bitmap = new Image(); bitmap.src = result.dataUrl; await bitmap.decode();
        }
        return {...result,image:bitmap,request};
      } catch (_) { return null; }
    };
    const nativeModel = entry => entry && ({width:entry.width,height:entry.height,request:entry.request});
    root.makePlacementNativeTextNode = (field,entry) => {
      const vector = typeof entry.outlinePath === 'string';
      const metrics = call('nativeMetrics',{entry:nativeModel(entry),vector,scale:mmToPx(1),field:{fldType:field.fldType,geom:field.geom,block:field.block}});
      Object.assign(field.geom,metrics.geom);
      const node = vector ? makeCachedNativeTextPath(entry,{
        name:'PlacementPreviewValue',data:entry.outlinePath,fill:'#000',x:0,y:0,
        scaleX:metrics.scaleX,scaleY:metrics.scaleY,listening:false,perfectDrawEnabled:false,
      }) : new Konva.Image({
        name:'PlacementPreviewValue',image:entry.image,x:0,y:0,width:metrics.width,height:metrics.height,listening:false,perfectDrawEnabled:false,
      });
      if (vector && (field.block || field.fldType === 'ComplexText')) clipNativeTextBlockPath(node,entry);
      node._ciffPreviewTextStyle = metrics.style;
      if (entry.request.face === undefined) delete node._ciffPreviewTextStyle.fontFamily;
      return node;
    };
    root.rasterizePlacementPreviewNode = (field,node,nativeEntry) => {
      const bounds = field.fldType === 'Barcode' || field.graphic || field.block || field.fldType === 'ComplexText'
        ? {x:0,y:0,width:mmToPx(internalToMm(field.geom.w)),height:mmToPx(internalToMm(field.geom.h))}
        : getTextPreviewSelectionRect(node,node._ciffPreviewTextStyle);
      const rect = call('rasterBounds',{bounds,ink:node.getClientRect({skipShadow:true,skipStroke:true}),dpr:root.devicePixelRatio});
      try {
        const canvas = node.toCanvas(rect);
        canvas.style.width = `${rect.width}px`; canvas.style.height = `${rect.height}px`;
        return {field,canvas,bounds,canvasOrigin:{x:rect.x,y:rect.y},...(nativeEntry?{nativeEntry}:{})};
      } finally { node.destroy(); }
    };
    const itemModel = item => ({
      field:{fldType:item.field.fldType,printed:item.field.printed,orientation:item.field.orientation,geom:item.field.geom,block:item.field.block},
      bounds:item.bounds,canvasOrigin:item.canvasOrigin,nativeEntry:nativeModel(item.nativeEntry),
    });
    const layoutContext = preview => ({
      items:preview.items.map(itemModel),stack:preview.request.kind==='textPresets',height:getCanvasInternalHeight(),
      scale:mmToPx(1),snap:!!elToggleSnap?.checked,snapMm:SNAP_MM,area:getPrintableAreaBoundsInternal(),
    });
    root.getPlacementPointerNativeOffset = item => call('nativeOffset',{item:itemModel(item),scale:mmToPx(1)});
    const applyPositions = (items,positions) => items.forEach((item,index) => Object.assign(item.field.geom,positions[index]));
    root.positionPlacementPointerPreviewFields = (preview,position) => applyPositions(preview.items,call('positions',{...layoutContext(preview),position}));
    root.updatePlacementPointerPreview = event => {
      const preview = placementPointerPreview;
      if (!preview) return;
      const decision = call('pointerDecision',{
        sameDocument:preview.document===state.xmlDoc,sameRequest:pendingCanvasPlacement===preview.request,
        event:event && {pointerType:event.pointerType,clientX:event.clientX,clientY:event.clientY},pointer:preview.pointer,count:preview.items.length,
        artworkZoom:preview.artworkZoom,zoom:zoomPct,artworkDpr:preview.artworkDpr,dpr:window.devicePixelRatio||1,
        panning:isPanning,space:isSpaceDown,mobilePan:isMobilePanMode,
      });
      if (decision.action==='stop') { stopPlacementPointerPreview(); return; }
      if (decision.updatePointer) preview.pointer=decision.pointer;
      if (decision.action==='hide') { setPlacementPointerPreviewVisible(preview,false); return; }
      const rect=elCanvasHost.getBoundingClientRect();
      const frame=call('pointerFrame',{
        ...layoutContext(preview),pointer:preview.pointer,rect:{left:rect.left,top:rect.top,width:rect.width,height:rect.height},
        stage:{x:stage.x(),y:stage.y()},width:getCanvasInternalWidth(),
      });
      if (!frame.visible) { setPlacementPointerPreviewVisible(preview,false); return; }
      applyPositions(preview.items,frame.positions);
      preview.element.style.transform=frame.transform;
      preview.items.forEach((item,index)=>{item.canvas.style.transform=frame.transforms[index];});
      setPlacementPointerPreviewVisible(preview,true);
    };
    root.getPlacementPointerPreviewKey = (request,now) => {
      const fields=createPlacementPreviewDrafts(request),values=[],keys=[];
      for (const field of fields) {
        const value=field.graphic ? String(field.calcData || field.data?.defaultValue || '') : makePreviewText(field,now);
        values.push(value); keys.push(field.graphic ? '' : getNativeTextCacheKey(field,value));
      }
      return call('key',{zoom:zoomPct,dpr:window.devicePixelRatio||1,fields,values,keys});
    };
    root.primePlacementPointerPreviewForCommit = request => {
      const preview=placementPointerPreview;
      if (!preview || preview.request!==request || preview.document!==state.xmlDoc) return;
      const now=new Date();
      const entries=preview.items.map(({field,nativeEntry})=>nativeEntry
        ? {native:true,key:JSON.stringify(nativeEntry.request),currentKey:getNativeTextCacheKey(field,makePreviewText(field,now))}
        : {native:false});
      const plan=call('cachePlan',{entries,existingKeys:Array.from(nativeTextPreviewCache.keys()),limit:NATIVE_TEXT_PREVIEW_CACHE_LIMIT});
      for (const index of plan.add) nativeTextPreviewCache.set(entries[index].key,preview.items[index].nativeEntry);
      for (const key of plan.remove) nativeTextPreviewCache.delete(key);
    };
    root.GLYPH_RUST_PLACEMENT_READY=true;
    return true;
  };
  if (root.glyphRust) root.installGlyphRustPlacement();
})(globalThis);
