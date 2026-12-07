const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),ts=require('typescript');
const {replacements,hostClassic,hostTypeScript,withoutUnusedHelpers}=require('../../scripts/rust-production.cjs');
const root=path.resolve(__dirname,'../..');
test('production removes original algorithms and throws if a required Rust adapter is missing',()=>{
  const original='function algorithm(){return "legacy";} function bridge(){return algorithm();}';
  const compiled=hostClassic(original,'boundary.js',new Map([['algorithm','boundary.js']])).source;
  assert.ok(!compiled.includes('"legacy"'));const context=vm.createContext({});vm.runInContext(compiled,context);
  assert.throws(()=>context.bridge(),/Rust adapter is not installed/);
  context.algorithm=()=> 'rust';assert.equal(context.bridge(),'rust');
  assert.ok(replacements().size>270);
});
test('production removes overridden global function expressions and their dead ECC helpers',()=>{
  const source='function oldPreviewEncoderFixture(){return "legacy ECC";} globalThis.renderTemplateInspectionDataMatrix = function(){return oldPreviewEncoderFixture();};';
  const result=hostClassic(source,'preview.js',new Map([['renderTemplateInspectionDataMatrix','preview.js']]));
  assert.deepEqual(result.removed,['renderTemplateInspectionDataMatrix']);
  const ctx=vm.createContext({});vm.runInContext(result.source,ctx);
  assert.throws(()=>ctx.renderTemplateInspectionDataMatrix(),/Rust adapter is not installed/);
  assert.ok(replacements().has('renderTemplateInspectionDataMatrix'));
  const sources=new Map([['preview.js',result.source]]);
  const removed=withoutUnusedHelpers(sources,root);
  assert.ok(removed.some(item=>item.name==='oldPreviewEncoderFixture'));
  assert.ok(!sources.get('preview.js').includes('legacy ECC'));
});
test('production removes the Code 128 reference encoder and symbol table', () => {
  const file = 'public/modules/30-rendering.js';
  const original = fs.readFileSync(path.join(root, file), 'utf8');
  const compiled = hostClassic(original, file, replacements());
  assert.ok(compiled.removed.includes('encodeCode128'));
  assert.doesNotMatch(compiled.source, /CODE128_PATTERNS|2331112/);
});
test('reachability retains default parameter calls and public APIs named in template strings',()=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'glyph-rust-compiler-'));
  fs.mkdirSync(path.join(directory,'src/hooks'),{recursive:true});
  fs.writeFileSync(path.join(directory,'src/hooks/useCiffEditorRuntime.ts'),'');
  fs.writeFileSync(path.join(directory,'src/api.ts'),'window["publicFunction"]; window[`publicNamed`];');
  const sources=new Map([['public/modules/test.js','function helper(){return 42;} function publicFunction(x=helper()){return x;} function publicNamed(){return true;} function dead(){return "unused";}']]);
  const removed=withoutUnusedHelpers(sources,directory);
  assert.deepEqual(removed.map(v=>v.name),['dead']);
  const ctx=vm.createContext({});vm.runInContext(sources.values().next().value,ctx);assert.equal(ctx.publicFunction(),42);assert.equal(ctx.publicNamed(),true);
  // No recursive cleanup: remove only the exact fixture files/directories created here.
  for(const file of ['src/api.ts','src/hooks/useCiffEditorRuntime.ts'])fs.unlinkSync(path.join(directory,file));
  for(const dir of ['src/hooks','src',''])fs.rmdirSync(path.join(directory,dir));
});
test('Rust TypeScript specialization keeps side effects and removes JS fallbacks',()=>{
  const input=`const rust=()=>globalThis.glyphRust;export function run(x:number){const engine=rust();if(engine){globalThis.events.push(x);return engine.call('domain.method',{x});}throw new Error('legacy executed');}`;
  const result=hostTypeScript(input,'printerConfig.ts');assert.ok(!result.includes('legacy executed'));
  const compiled=ts.transpileModule(result,{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText;
  const ctx=vm.createContext({exports:{},events:[],glyphRust:{call:(_method,args)=>args.x*2}});vm.runInContext(compiled,ctx);
  assert.equal(ctx.exports.run(7),14);assert.deepEqual(Array.from(ctx.events),[7]);delete ctx.glyphRust;
  assert.throws(()=>ctx.exports.run(7));
});
test('compiler retains identical React element expressions in specialized components',()=>{
  for(const file of ['ObjectSets.tsx','PrinterJobsPanel.tsx']){
    const name=path.join(root,'src/components',file),before=fs.readFileSync(name,'utf8'),after=hostTypeScript(before,name);
    const shapes=source=>{
      const output=ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
      const ast=ts.createSourceFile('compiled.js',output,99,true,1),parts=[];
      const visit=node=>{if(ts.isCallExpression(node)&&node.expression.getText(ast)==='React.createElement'){parts.push(node.getText(ast).replace(/\s+/g,' '));return;}ts.forEachChild(node,visit);};visit(ast);return parts;
    };
    assert.deepEqual(shapes(after),shapes(before),file);
  }
});
