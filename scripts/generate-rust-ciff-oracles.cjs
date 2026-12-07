// Reference results are produced by the unmodified JavaScript algorithms.
// Regenerate deliberately after auditing an upstream algorithm change.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const core = fs.readFileSync(path.join(root, 'public/modules/00-core.js'), 'utf8');
const render = fs.readFileSync(path.join(root, 'public/modules/30-rendering.js'), 'utf8');
const save = fs.readFileSync(path.join(root, 'public/modules/60-history-save.js'), 'utf8');
const context = vm.createContext({ document: { getElementById: () => null, querySelectorAll: () => [] } });
vm.runInContext(core, context);
vm.runInContext(render, context);
vm.runInContext(fs.readFileSync(path.join(root, 'public/modules/clst/calculated-data.js'), 'utf8'), context);
vm.runInContext(save, context);
const api = vm.runInContext('({ tokenizeDataMatrixValue, encodeDataMatrixAscii, buildDataMatrixPreview, calculateImageBounds, calculateDataMatrixBcH })', context);
const values = ['', '1234567890', '~1010460123456789021ABC~d02993ABCD', 'éÿ\u0080', 'Привет😀', '~d999~d000~d029', '~d12x~~1', 'A'.repeat(8), 'A'.repeat(30), 'A'.repeat(86), 'A'.repeat(87)];
const sizes = ['14X14','16X16','18X18','20X20','22X22','24X24','26X26','32X32','36X36','Auto','8X18'];
const preview = [];
for (const value of values) for (const symbol of sizes) {
  const tokens = api.tokenizeDataMatrixValue(value);
  preview.push({ value, symbol, tokens, ascii: api.encodeDataMatrixAscii(tokens), result: api.buildDataMatrixPreview({barcode:{dataMatrix:{symbolSize:symbol}}}, undefined, tokens) });
}
const bounds = [];
for (const orientation of [0,90,180,270,360,-90]) for (const nativeType of [null,9,10,11,14,15]) for (const printed of [false,true]) {
  const fields = [{printed,orientation,fldType:'Barcode',geom:{x:-20,y:30,w:201,h:305},barcode:{nativeType}}, {printed:true,orientation:0,fldType:'FixedText',geom:{x:-100,y:-80,w:10,h:12}}];
  bounds.push({fields,result:api.calculateImageBounds(fields)});
}
const bch=[];
for (const symbol of ['22X22','36X36','8X18','Auto','bad']) for (const moduleSize of ['0.08','0.33','0.5','1','5','33','0','bad','0.5junk']) bch.push({symbol,moduleSize,result:api.calculateDataMatrixBcH(symbol,moduleSize)});
const hashes = Object.fromEntries(['00-core.js','30-rendering.js','60-history-save.js'].map(name => [name,crypto.createHash('sha256').update(fs.readFileSync(path.join(root,'public/modules',name))).digest('hex')]));
const writerOperations = {
  srcField:'buildCiffSrcFieldXml', fixedLen:'buildCiffFixedLenXml', objectAttributes:'buildCiffObjectAttributesXml',
  default:'buildCiffDefaultXml', varText:'buildCiffVarTextXml', nativeProperties:'buildCiffNativeObjectPropertiesXml',
  srcData:'buildSourceDataXml', dataMatrixObject:'buildCiffDataMatrixObjectXml',
};
const objectCases = [
  {}, {staticAttr:'1',parseAttr:'0',referenceAttr:null}, {staticAttr:'0',parseAttr:'1',referenceAttr:'a<&"'},
  {srcField:'GTIN',startChar:0,noOfChars:14,selectMode:1}, {srcField:'SN',startChar:'1',noOfChars:'0',selectMode:0},
  {fixedLen:true,padChar:' ',padMode:'Left'}, {fixedLen:true,padChar:48,padMode:1}, {padChar:0,padMode:'Right'},
  {padChar:97,padMode:'Unknown'}, {defaultValue:'ABC]]>D',mask:'####',userEnterData:''},
  {defaultValue:'Привет\r\n<>&',hasVarText:true}, {locale:'EN-GB',calendar:'CAL_GREGORIAN',encryption:''},
  {locale:'',calendar:0,encryption:'x&y'}, {locale:'RU-RU',calendar:1,encryption:null},
  {srcData:{connStr:'provider="x"',srcSQL:'SELECT <x>\r\nFROM t'}}, {srcData:{}},
  {dataType:5,srcField:'SN',maxChars:12,defaultValue:'0000000000',fixedLen:true,offsetRef:'Date'},
  {dataType:6,connStr:'connection',srcSQL:'query'}, {maxChars:0,offsetRef:'',hasVarText:true},
];
const writer=[];
for (const [operation,name] of Object.entries(writerOperations)) for (const data of operation==='default' ? ['',null,'ABC]]>\u0001text',false,0,1234] : objectCases) for (const index of [0,1,12]) {
  writer.push({operation,data,index,result:context[name](data,index)});
}
const destination=path.join(root,'native/glyph-core/tests/fixtures/ciff-oracles.json');
fs.mkdirSync(path.dirname(destination),{recursive:true});
fs.writeFileSync(destination,JSON.stringify({hashes,preview,bounds,bch,writer}));
process.stdout.write(`${preview.length} ECC200, ${bounds.length} bounds, ${bch.length} BcH, ${writer.length} object writer reference cases\n`);
