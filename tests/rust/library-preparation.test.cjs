const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.resolve(__dirname,'../..');
test('library finalization preserves field eligibility, font fit limits and ClSt inputs through actual WASM',async()=>{
  const host=vm.createContext({Response,TextEncoder,TextDecoder,WebAssembly});vm.runInContext(fs.readFileSync(path.join(root,'public/modules/rust-core.js'),'utf8'),host);
  const glyphRust=await host.createGlyphRust(fs.readFileSync(path.join(root,'public/native/glyph_core.wasm')));
  const compiled=ts.transpileModule(fs.readFileSync(path.join(root,'src/utils/templateLibrary.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const node=(tagName,textContent='',children=[],name='')=>({tagName,textContent,children,getAttribute:()=>name});
  const request={text:'Новый',xRes:30000,yRes:30000};
  for(const printed of [false,true])for(const font of [false,true])for(const width of [0,20,300,301])for(const after of ['','Новый','mismatch']){
    const xml='<ImageDesign><Header><DateOffset Name="d"/><ClStVersionInfo>token</ClStVersionInfo></Header><SubImage><Field Name="F"><FldType>FixedText</FldType><CalcData>Новый</CalcData></Field></SubImage></ImageDesign>';
    const document={documentElement:node('ImageDesign','',[node('Header','',[node('DateOffset'),node('ClStVersionInfo','token')]),node('SubImage','',[node('Field','',[node('FldType','FixedText'),node('CalcData','Новый')],'F')])])};
    const inspection={document,fields:[{name:'F',subImage:0,printed,value:'Новый',width:1,height:1}],issues:[]};
    const execute=async core=>{
      const measured={width,height:20},ctx=vm.createContext({exports:{},window:{glyphRust:core,glyphFonts:font?{render:async()=>measured}:undefined},require:()=>({inspectTemplate:()=>inspection,inspectionFontRequest:()=>request}),
        decodeClStVersionInfo:(_token,counts)=>({includeFileMetadata:counts.fieldCount===1}),generateClStVersionInfo:(template,_date,options)=>JSON.stringify({template,options})});
      vm.runInContext(compiled,ctx);try{return{result:await ctx.exports.prepareTemplateLibraryCopy(xml,'Legacy.ciff',[{field:'F',image:1,after}])};}catch(error){return{error:error.message};}
    };
    assert.deepEqual(await execute(glyphRust),await execute(undefined),JSON.stringify({printed,font,width,after}));
  }
});
