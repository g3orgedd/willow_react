const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const root=path.resolve(__dirname,'../..');
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  const window=new BrowserWindow({show:false,webPreferences:{sandbox:false,contextIsolation:false,nodeIntegration:true,offscreen:true}});
  window.webContents.on('console-message',(_event,details)=>{if(details.level==='error')console.error(details.message);});
  try {
    await window.loadURL('about:blank');
    const query=code=>window.webContents.executeJavaScript(code);
    await query(fs.readFileSync(path.join(root,'public/modules/rust-core.js'),'utf8'));
    await query(`(async()=>{globalThis.core=await createGlyphRust(new Uint8Array(require('node:fs').readFileSync(${JSON.stringify(path.join(root,'public/native/glyph_core.wasm'))})));})()`);
    const compiled=ts.transpileModule(fs.readFileSync(path.join(root,'src/utils/templateInspection.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    await query(`var exports={};${compiled};globalThis.inspection=exports;globalThis.assert=require('node:assert/strict');globalThis.checked=0;
      globalThis.plain=v=>JSON.parse(JSON.stringify(v,(key,value)=>['source','document'].includes(key)?undefined:value));
      globalThis.inspectPair=(xml,label)=>{
        glyphRust=undefined;let old,oldError;try{old=inspection.inspectTemplate(xml,label);}catch(e){oldError=e.message;}
        glyphRust=core;let actual,error;try{actual=inspection.inspectTemplate(xml,label);}catch(e){error=e.message;}
        assert.equal(error,oldError,label+' error');
        if(!error){assert.deepEqual(plain(actual),plain(old),label+' model');assert.equal(actual.fields[0]?.source,Array.from(actual.document.querySelectorAll('SubImage > Field'))[0],label+' DOM identity');}
        checked++;return {old,actual,error};
      };
      globalThis.comparePair=(a,b,label)=>{glyphRust=undefined;const old=inspection.compareTemplates(a,b);glyphRust=core;const actual=inspection.compareTemplates(a,b);assert.deepEqual(plain(actual),plain(old),label);checked++;};void 0;`);
    const files=[];const walk=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,entry.name);if(entry.isDirectory())walk(p);else if(/\.ciff$/i.test(p))files.push(p);}};
    walk(path.join(root,'tests/fixtures'));walk(path.join(root,'research'));
    for(let mode=0;mode<2;mode++){
      if(mode){for(const filename of ['00-core.js','clst/calculated-data.js','30-rendering.js'])await query(fs.readFileSync(path.join(root,'public/modules',filename),'utf8')+'\nvoid 0;');}
      for(let start=0;start<files.length;start+=30){const batch=files.slice(start,start+30).map(file=>[path.relative(root,file),[...fs.readFileSync(file)]]);
        await query(`for(const [name,bytes]of ${JSON.stringify(batch)}){const xml=inspection.decodeTemplateBytes(new Uint8Array(bytes));inspectPair(xml,${mode}+'/'+name);}void 0;`);}
    }
    const read=file=>{const bytes=fs.readFileSync(path.join(root,file));return bytes[0]===255&&bytes[1]===254?bytes.subarray(2).toString('utf16le'):bytes.toString('utf8');};
    const pairs=[['printer readback','tests/fixtures/printer-readback/16x16_31-printer.ciff','tests/fixtures/printer-readback/16x16_31-printer-after.ciff'],['source vs printer','tests/fixtures/printer-readback/16x16_31-source.ciff','tests/fixtures/printer-readback/16x16_31-printer.ciff']];
    for(const[label,a,b]of pairs)await query(`comparePair(${JSON.stringify(read(a))},${JSON.stringify(read(b))},${JSON.stringify(label)});void 0;`);
    await query(`globalThis.base='<ImageDesign><Header DesignedFor="DataFlex 6330(32mm) - Continuous"><Units>hmm</Units><DateOffset Name="offset"><Days>1</Days></DateOffset></Header><SubImage><SubHeader><ImageWidth>2000</ImageWidth><ImageHeight>1000</ImageHeight><MaxImageWidth>3200</MaxImageWidth><MaxImageHeight>2000</MaxImageHeight></SubHeader><Field Name="Text"><FldType>FixedText</FldType><X>100</X><Y>100</Y><W>500</W><H>200</H><Data><Object><Default>AB</Default></Object></Data><Text><Font><Pitch>10</Pitch><Face>Arial</Face></Font></Text></Field></SubImage></ImageDesign>';
      const mutations=[
        x=>x.replace('<X>100','<X>200'),x=>x.replace('<Default>AB','<Default>CD'),x=>x.replace('<Pitch>10','<Pitch>12'),
        x=>x.replace('</Font>','<CharSpace>100</CharSpace></Font>'),x=>x.replace('<W>500','<W>5000'),x=>x.replace('<X>100','<Orientation>-90</Orientation><X>100'),
        x=>x.replace('<Default>AB</Default>','<Default>AB</Default><SrcField SrcFieldName="missing"/>'),
        x=>x.replace('<Default>AB</Default>','<Default>AB</Default><MaxNoOfChars>1</MaxNoOfChars>'),
        x=>x.replace('<Default>AB</Default>','<Default>😀😀</Default><MaxNoOfChars>3</MaxNoOfChars>'),
        x=>x.replace('Name="Text"','Name="Other"'),x=>x.replace('<Field','<Field Extension="x"'),
        x=>x.replace('</Text>','<Unknown z="2" a="3"><Nested>p</Nested><Nested id="a">q</Nested></Unknown></Text>'),
        x=>x.replace('</Header>','<LastDownloaded>now</LastDownloaded><ClStVersionInfo>random</ClStVersionInfo></Header>'),
        x=>x.replace('<Field','<Field Reference=""').replace('</Field>','<CalcData>printer recomputed</CalcData></Field>'),
        x=>x.replace('<MaxImageWidth>3200','<MaxImageWidth>3100'),x=>x.replace('<Days>1','<Days>2'),
        x=>x.replace('</ImageDesign>',x.match(/<SubImage>[\\s\\S]*<\\/SubImage>/)[0]+'</ImageDesign>'),
        x=>x.replace('<Units>hmm','<Units>inch'),x=>x.replace('<ImageWidth>2000','<ImageWidth>-1'),
        x=>x.replace('<ImageWidth>2000','<ImageWidth>0x20'),x=>x.replace('<X>100','<X>0x20'),
        x=>x.replace('</Field>','<Barcode><QuietMargin>0</QuietMargin><DataMatrix><SymbolSize>14X14</SymbolSize><ModuleSize>35</ModuleSize></DataMatrix></Barcode></Field>').replace('<FldType>FixedText','<FldType>Barcode'),
        x=>x.replace('<Field Name="Text">','<Field Name="Text"><Displayed>0</Displayed>'),
        x=>x.replace('</Field>','<Opaque z="1" b="2" a="3">abc</Opaque></Field>'),
        x=>x.replace(/<Field[\\s\\S]*<\\/Field>/,''),
      ];
      for(const[index,mutate]of mutations.entries()){const xml=mutate(base);inspectPair(xml,'mutation '+index);comparePair(base,xml,'diff '+index);comparePair(xml,base,'reverse '+index);}
      for(const xml of ['', '<Wrong/>','<!DOCTYPE ImageDesign>'+base,'<!ENTITY x "x">'+base,base.replace('<ImageWidth>2000</ImageWidth>','')]){glyphRust=undefined;const old=inspection.validateTemplateForUpload(xml);glyphRust=core;assert.deepEqual(plain(inspection.validateTemplateForUpload(xml)),plain(old));checked++;}
      const parsed=inspectPair(base,'host geometry');for(const orientation of [0,45,90,180,270,360,-90]){const f={...parsed.old.fields[0],orientation};glyphRust=undefined;const old=inspection.fieldBounds(f),font=inspection.inspectionFontRequest(parsed.old,f);glyphRust=core;assert.deepEqual(inspection.fieldBounds(f),old);assert.deepEqual(inspection.inspectionFontRequest(parsed.old,f),font);checked+=2;}
      glyphRust={call(){throw new Error('native failure')}};assert.throws(()=>inspection.inspectTemplate(base),/native failure/);checked++;void 0;`);
    console.log(`PASS ${await query('checked')} Rust inspection checks`);window.destroy();app.exit(0);
  }catch(error){console.error(error);window.destroy();app.exit(1);}
});
