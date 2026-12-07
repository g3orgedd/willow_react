/* Konva/DOM references stay in the host; layout/search/format policies run in Rust. */
(function(root) {
  'use strict';
  const call = (method, args) => {
    const encoded = JSON.parse(JSON.stringify(args, (_key, value) => typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))
      ? { __glyphRendererNumber: Object.is(value, -0) ? '-0' : String(value) } : value));
    const result = root.glyphRust.callUtf16('rendererRules.canvas.' + method, encoded);
    return JSON.parse(JSON.stringify(result), (_key, value) => value && typeof value === 'object' && '__glyphRendererNumber' in value ? Number(value.__glyphRendererNumber) : value);
  };
  const bounds = value => value && Object.fromEntries(['x','y','w','h'].map(key => [key,Number(value[key])]));
  const box = value => Object.fromEntries(['x','y','width','height'].map(key => [key,value[key]===undefined?NaN:value[key]]));
  root.normalizeMoveStep = value => call('moveStep', { value:Number(value), options:MOVE_STEP_OPTIONS, fallback:DEFAULT_MOVE_STEP });
  root.getMoveStepDelta = direction => call('moveDelta',{ direction, step:root.normalizeMoveStep(state.moveStep) });
  root.snapCanvasRotationDegrees = value => call('rotation',{value:Number(value)});
  root.getCanvasRotatedFieldResult = (field,group) => {
    if(!field?.geom||!group?.getTransform)return null;
    const metrics=call('rotationMetrics',{orientation:normalizeOrientation(field.orientation),rotation:Number(group.rotation?.()??0),geom:field.geom,scale:getPixelsPerMm()});
    const transform=group.getTransform();
    const corners=[transform.point({x:0,y:0}),transform.point({x:metrics.width,y:0}),transform.point({x:metrics.width,y:metrics.height}),transform.point({x:0,y:metrics.height})];
    return call('rotatedPosition',{...metrics,corners,scale:getPixelsPerMm()});
  };
  root.constrainStagePosition = position => call('pan',{
    x:Number(position?.x),y:Number(position?.y),
    width:stage.width(),height:stage.height(),scale:getPixelsPerMm()
  });
  root.getCanvasInternalWidth = () => call('dimension',{values:[state.subImage?.workspaceWidth,state.subImage?.maxWidth,state.subImage?.width]});
  root.getCanvasInternalHeight = () => call('dimension',{values:[state.subImage?.workspaceHeight,state.subImage?.maxHeight,state.subImage?.height]});
  root.getUsedImageInternalWidth = () => call('usedDimension',{value:Number(state.subImage?.width)});
  root.getUsedImageInternalHeight = () => call('usedDimension',{value:Number(state.subImage?.height)});
  root.normalizeEmptyTemplateDimensionMm = (value,maxInternal,fallbackInternal) => call('emptyDimension',{value:Number(value),max:Number(maxInternal),fallback:Number(fallbackInternal)});
  root.rectsIntersect = (a,b) => call('intersect',{a:box(a),b:box(b)});
  root.getUnionClientRect = nodes => call('union',{boxes:nodes.filter(node=>node?.getLayer?.()).map(node=>{
    const measured=node.getClientRect({relativeTo:objLayer});
    return {...box(measured),x:typeof measured.x==='number'?measured.x:NaN,y:typeof measured.y==='number'?measured.y:NaN};
  })});
  root.boundsOverlapWithGapInternal = (a,b,gap=0) => call('overlap',{a:bounds(a),b:bounds(b),gap});
  root.getHiddenFieldPlacementMetricsInternal = (field,now=new Date()) => {
    const candidate={...field,geom:{...(field?.geom||{}),x:0,y:0},_konva:null};
    return call('hiddenMetrics',{bounds:bounds(getFieldRenderedBoundsInternal(candidate,now,{forceFresh:true}))});
  };
  root.getHiddenPlacementRegionsInternal = (options={}) => call('regions',{hardware:getHardwareAreaBoundsInternal(options),
    width:Number(options.imageWidth??state.subImage?.width),height:Number(options.imageHeight??state.subImage?.height),gap:Number(options.outerGap??mmToInternal(1.5))});
  root.findHiddenFieldPlacementInternal = (field,occupiedFields=[],options={}) => {
    if(!field?.geom)return null;
    const now=options.now||new Date(),gap=call('nonnegative',{value:Number(options.gap??mmToInternal(1))});
    const metrics=root.getHiddenFieldPlacementMetricsInternal(field,now);
    const occupied=call('occupied',{bounds:(occupiedFields||[]).filter(item=>item&&item!==field&&item.geom)
      .map(item=>getFieldRenderedBoundsInternal(item,now,{forceFresh:true}))});
    for(const region of root.getHiddenPlacementRegionsInternal(options)) {
      const axes=call('candidates',{region,metrics,occupied,gap});
      for(const y of axes.ys) for(const x of axes.xs) {
        const position=call('candidatePosition',{x,y,metrics});
        if(!position)continue;
        const candidate={...field,geom:{...field.geom,...position},_konva:null};
        const rendered=getFieldRenderedBoundsInternal(candidate,now,{forceFresh:true});
        if(!isBoundsInsideArea(rendered,region))continue;
        if(!call('placementFree',{bounds:rendered,occupied,gap}))continue;
        return {...field.geom,...position};
      }
    }
    return null;
  };
  root.normalizePrintMode = value => call('printMode',{value:String(value??''),modes:EMPTY_TEMPLATE_PRINT_MODES});
  root.normalizePrinterModel = value => call('printerModel',{value:String(value??''),fallback:DEFAULT_TEMPLATE_TARGET_PRINTER_MODEL});
  root.normalizeTemplateTargetPrinterModel = value => call('targetPrinter',{value:String(value??''),models:TEMPLATE_TARGET_PRINTER_MODELS,legacy:EMPTY_TEMPLATE_PRINTER_MODELS,fallback:DEFAULT_TEMPLATE_TARGET_PRINTER_MODEL});
  root.formatPrinterModelDisplayLabel = value => call('printerLabel',{value:String(value??'')});
  root.getPrinterModelSelectOptions = (currentValue='') => call('printerOptions',{current:String(currentValue??''),models:TEMPLATE_TARGET_PRINTER_MODELS,widths:PRINTER_MODEL_GROUP_WIDTHS});
  root.readFileSmart = async file => {
    const buf=await file.arrayBuffer();
    const plan=call('fileEncoding',{bytes:Array.from(new Uint8Array(buf,0,Math.min(buf.byteLength,2000)))});
    const text=new TextDecoder(plan.decoder).decode(buf);
    appLogger.file('FILE_READ_COMPLETED','Файл шаблона прочитан в память.',{
      file:{name:file.name,sizeBytes:file.size,mimeType:file.type||null,lastModified:file.lastModified?new Date(file.lastModified).toISOString():null},
      decoding:{encoding:plan.encoding,characterCount:text.length,hasUtf16leBom:plan.hasUtf16leBom,hasUtf16beBom:plan.hasUtf16beBom}
    });
    return text;
  };
  root.GLYPH_RUST_CANVAS_INSTALLED=true;
})(globalThis);
