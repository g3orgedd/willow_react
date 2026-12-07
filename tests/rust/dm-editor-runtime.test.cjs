const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{createRequire}=require('node:module');
const root=path.resolve(__dirname,'../..'),adapter=fs.readFileSync(path.join(root,'public/modules/rust-dm-editor-adapter.js'),'utf8')+'\n'+fs.readFileSync(path.join(root,'public/modules/rust-snapshot-adapter.js'),'utf8');
const plain=value=>JSON.parse(JSON.stringify(value));
async function rust(){const c=vm.createContext({WebAssembly,Response,TextEncoder,TextDecoder});vm.runInContext(fs.readFileSync(path.join(root,'public/modules/rust-core.js'),'utf8'),c);return c.createGlyphRust(fs.readFileSync(path.join(root,'public/native/glyph_core.wasm')));}
function source(filename,core,register){const file=path.join(root,'tests',filename);const requireFile=createRequire(file);let src=fs.readFileSync(file,'utf8');
  const inject='context.glyphRust=__core;vm.runInContext(__adapter,context);';
  if(core)src=filename.startsWith('party')?src.replace('const api = vm.runInContext(',inject+'const api = vm.runInContext('):src.replace('return vm.runInContext(`({',inject+'return vm.runInContext(`({');
  src=src.replace('return { ...api, notifications };','return { ...api, notifications, context };');
  const context=vm.createContext({require:name=>name==='node:test'?register:requireFile(name),__dirname:path.dirname(file),console,__core:core,__adapter:adapter,Buffer,structuredClone});vm.runInContext(src,context,{filename:file});return context;
}
test('interactive DataMatrix production compatibility suites execute with actual Rust WASM',async t=>{const core=await rust();for(const file of ['party-dm-profile.test.cjs','ciff-canonical-generation.test.cjs']){const cases=[];source(file,core,(name,fn)=>cases.push([name,fn]));for(const[name,fn]of cases)await t.test(file+': '+name,fn);}});
test('Rust composition generation, detached new fields, rollback and alias migration match every legacy recipe',async()=>{const core=await rust(),oldSource=source('party-dm-profile.test.cjs',null,()=>{}),newSource=source('party-dm-profile.test.cjs',core,()=>{});
  for(const composition of ['short','long','party','party-box'])for(const detached of [false,true])for(const symbol of ['20X20','36X36','Auto'])for(const legacy of [false,true]){
    const old=oldSource.loadPartyProfileApi(),native=newSource.loadPartyProfileApi();const targets=[];
    for(const api of [old,native]){
      const field=api.createBaseField({name:'Code',fldType:'Barcode',barcode:{dataMatrix:{symbolSize:symbol,moduleSize:0.42,segments:[]}}});targets.push(field);
      const helper=api.createFixedTextField({name:legacy?'С1':'C1',value:'wrong',printed:false});helper.sourceName=helper.name;
      api.state.fields=detached?[helper]:[helper,field];api.state.fieldByName=new Map(api.state.fields.map(field=>[field.name,field]));api.state.selectedName=helper.name;api.state.selectedNames=[helper.name];
    }
    const before=old.applyDmComposition(targets[0],composition),after=native.applyDmComposition(targets[1],composition);
    const label=[composition,detached,symbol,legacy].join('/');assert.equal(after,before,label);assert.deepEqual(plain(targets[1]),plain(targets[0]),label+' target');assert.deepEqual(plain(native.state.fields),plain(old.state.fields),label+' fields');assert.deepEqual(plain(native.notifications),plain(old.notifications),label+' notifications');assert.equal(native.state.selectedName,old.state.selectedName,label+' selection');
  }
});
test('failed native helper placement rolls back created helpers before migrating imported aliases',async()=>{
  const core=await rust(),old=source('party-dm-profile.test.cjs',null,()=>{}).loadPartyProfileApi(),native=source('party-dm-profile.test.cjs',core,()=>{}).loadPartyProfileApi();
  const targets=[];for(const api of [old,native]){const field=api.createBaseField({name:'Code',fldType:'Barcode',barcode:{dataMatrix:{symbolSize:'22X22',segments:[]}}});targets.push(field);const helper=api.createFixedTextField({name:'С1',value:'old',printed:false});helper.sourceName='С1';api.state.fields=[helper,field];api.state.fieldByName=new Map(api.state.fields.map(f=>[f.name,f]));vm.runInContext('findHiddenFieldEditingPlacementInternal=(field,occupied)=>field.name==="C2"?null:({...field.geom,x:5500,y:occupied.length*500});',api.context);}
  assert.equal(old.applyDmComposition(targets[0],'short'),false);assert.equal(native.applyDmComposition(targets[1],'short'),false);
  assert.deepEqual(plain(native.state.fields),plain(old.state.fields));assert.deepEqual(plain(native.state.validation),plain(old.state.validation));assert.deepEqual(plain(native.notifications),plain(old.notifications));assert.ok(native.state.fieldByName.has('С1'));assert.ok(!native.state.fieldByName.has('C1'));
});
