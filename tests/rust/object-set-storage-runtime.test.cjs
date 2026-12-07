const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const root=path.resolve(__dirname,'../..');
const component=fs.readFileSync(path.join(root,'src/components/ObjectSets.tsx'),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));
let ready;
function rust(){return ready ||= (async()=>{const host=vm.createContext({Error,Response,TextEncoder,TextDecoder,WebAssembly});vm.runInContext(fs.readFileSync(path.join(root,'public/modules/rust-core.js'),'utf8'),host);return host.createGlyphRust(fs.readFileSync(path.join(root,'public/native/glyph_core.wasm')));})();}
function context(glyphRust){
  const storage=new Map(),events=[];
  const ctx=vm.createContext({Error,globalThis:undefined,window:{captureObjectSet:()=>({fields:[],offsets:[],selected:['A']})},glyphRust,require:()=>({}),exports:{},name:'',selected:null,dialog:{current:null},crypto:{randomUUID:()=> 'new-id'},
    localStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value)},
    messages:{duplicate:1,storage:1,selection:1},setSets:value=>events.push(['sets',plain(value)]),setSelectedId:value=>events.push(['selectedId',value]),setError:value=>events.push(['error',value]),cancelSave:()=>events.push(['cancel']),
  });ctx.globalThis=ctx;
  const prefix=component.slice(0,component.indexOf('const messages:'));
  const save=component.slice(component.indexOf('  function save()'),component.indexOf('  function insert()'));
  const code=ts.transpileModule(prefix+save+'\nObject.assign(exports,{readObjectSets,writeObjectSets,save,remove});',{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInContext(code,ctx);return{ctx,storage,events,api:ctx.exports};
}
const key='glyphXml.objectSets.v1';
const record=(id,name=id)=>({id,name,data:{fields:[],offsets:[],selected:['A']}});
function invoke(fn,...args){try{return{value:plain(fn(...args)??null)};}catch(error){return{error:error.message};}}
test('Object-set storage schema and exact UTF-16 quota use actual Rust through unchanged component flow',async()=>{
  const before=context(),after=context(await rust());
  const inputs=[null,'[]','null','{}','[null,false,5,"text",{},'+JSON.stringify(record('ok'))+']',JSON.stringify([record('1'),record('2','Набор'),{id:1,name:'bad',data:{fields:[],offsets:[],selected:[]}}])];
  for(const raw of inputs){for(const env of [before,after]){env.storage.clear();if(raw!==null)env.storage.set(key,raw);}assert.deepEqual(invoke(after.api.readObjectSets),invoke(before.api.readObjectSets));}
  for(const extra of ['', '😀'.repeat(499900),'x'.repeat(999922),'x'.repeat(999923),'x'.repeat(1000000)]){
    const records=[{...record('id'),extra,numbers:[1e20,1e-7,2.675]}];before.storage.clear();after.storage.clear();
    assert.deepEqual(invoke(after.api.writeObjectSets,records),invoke(before.api.writeObjectSets,records));assert.equal(after.storage.get(key),before.storage.get(key));
  }
});
test('Object-set save and removal preserve locale-folded duplicates, names, ordering and selection',async()=>{
  const before=context(),after=context(await rust());
  for(const name of ['', '   ','New','  New  ','\ufeffNew\u00a0','\u0085New\u0085','набор','НАБОР','İ','i\u0307','ß','SS']){
    for(const env of [before,after]){env.storage.set(key,JSON.stringify([record('a','Набор'),record('b','İ'),record('c','ß')]));env.events.length=0;env.ctx.name=name;env.api.save();}
    assert.deepEqual(after.events,before.events,name);assert.equal(after.storage.get(key),before.storage.get(key),name);
  }
  for(const selected of ['a','b','c','missing'])for(const records of [[record('a'),record('b'),record('c')],[record('a'),record('a'),record('b')],[]]){
    for(const env of [before,after]){env.storage.set(key,JSON.stringify(records));env.events.length=0;env.ctx.selected={id:selected};env.api.remove();}
    assert.deepEqual(after.events,before.events,selected);assert.equal(after.storage.get(key),before.storage.get(key));
  }
});
