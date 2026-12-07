const {test}=require('node:test');
const assert=require('node:assert/strict');
const zlib=require('node:zlib');
const {createRustRuntime,createRustFontService}=require('../../electron/rust-runtime.cjs');
const {createFontRendererService,createFontCatalogService,normalizeFontFamilies}=require('../../electron/fonts.cjs');

function pixels(dataUrl) {
  const bytes=Buffer.from(dataUrl.split(',')[1],'base64');
  assert.equal(bytes.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  let width,height,color,depth,interlace;
  const parts=[];
  for(let offset=8;offset<bytes.length;) {
    const length=bytes.readUInt32BE(offset),type=bytes.toString('ascii',offset+4,offset+8),data=bytes.subarray(offset+8,offset+8+length);
    if(type==='IHDR'){width=data.readUInt32BE(0);height=data.readUInt32BE(4);depth=data[8];color=data[9];interlace=data[12];}
    if(type==='IDAT')parts.push(data);
    offset+=length+12;
  }
  assert.equal(depth,8);assert.equal(color,6);assert.equal(interlace,0);
  const encoded=zlib.inflateSync(Buffer.concat(parts)),stride=width*4,output=Buffer.alloc(stride*height);
  assert.equal(encoded.length,(stride+1)*height);
  const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
  for(let y=0;y<height;y++) {
    const filter=encoded[y*(stride+1)];assert.ok(filter<=4);
    for(let x=0;x<stride;x++) {
      const a=x>=4?output[y*stride+x-4]:0,b=y?output[(y-1)*stride+x]:0,c=y&&x>=4?output[(y-1)*stride+x-4]:0;
      const predictor=[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][filter];
      output[y*stride+x]=(encoded[y*(stride+1)+1+x]+predictor)&255;
    }
  }
  return {width,height,rgba:output};
}

test('Rust GDI/Uniscribe preserves every metric, outline path and printer raster against the current native worker',{skip:process.platform!=='win32'},async(t)=>{
  const rust=createRustRuntime(),oracle=createFontRendererService();
  t.after(()=>{rust.dispose();oracle.dispose();});
  const requests=['Arial','Courier New','Times New Roman','OCRB','Tahoma','Segoe UI','Calibri'].flatMap(face=>[
    {face,text:'ABOQy0123 Привет',pitch:13},
    {face,text:'ABOQy0123 Привет',pitch:13,bold:true,xMag:150},
  ]);
  requests.push(...['','   ','A&B','A&&B','A\tB','A\rB','A\nB','Привет, мир! 123','A😀B','A\u0301 Привет ABC','مرحبا ABC 123','שלום ABC 123','हिन्दी ABC 123','漢字 ABC'].map(text=>({text,pitch:13})));
  for(const charSpace of [-10,-1,1,50]) for(const text of ['IIII','A\u0301 Привет ABC','שלום ABC 123','A&B','A😀B'])requests.push({text,pitch:13,charSpace});
  for(const [xRes,yRes] of [[800,800],[800,1200],[1200,800],[1200,1200],[2400,2400]]) {
    for(const xMag of [50,100,200])requests.push({text:'AB0123 Привет',face:'Arial',pitch:13,xRes,yRes,xMag});
  }
  requests.push({text:'ITALIC YMAG',italic:true,yMag:200,pitch:13},{text:'PitchResolution',pitch:26,pitchResolution:2},
    {text:'ABCD',face:'Terminal'},{text:'ABCD',face:'System'},{text:'ABCD',face:'Missing Glyph Font Family'});
  for(const request of requests) {
    const [expected,actual]=await Promise.all([oracle.render(request),rust.call('fonts.render',request)]).catch(error=>{throw new Error(JSON.stringify(request),{cause:error});});
    const {dataUrl:expectedPng,...expectedMetrics}=expected,{dataUrl:actualPng,...actualMetrics}=actual;
    assert.deepEqual(actualMetrics,expectedMetrics,JSON.stringify(request));
    assert.deepEqual(pixels(actualPng),pixels(expectedPng),`RGBA pixels: ${JSON.stringify(request)}`);
  }
  assert.equal(requests.length,68);
});

test('Windows text outlines retain fractional curve coordinates for dates and mnemonics', { skip: process.platform !== 'win32' }, async (t) => {
  const rust = createRustRuntime();
  t.after(() => rust.dispose());
  for (const text of ['30.11.2026', 'A&B']) {
    const { outlinePath } = await rust.call('fonts.render', { face: 'Arial', pitch: 13, text });
    assert.match(outlinePath, /[CQ][\d .-]*\.\d/, text);
  }
});

test('Rust font catalog is identical to Windows enumeration after existing display sorting',{skip:process.platform!=='win32'},async(t)=>{
  const rust=createRustRuntime();t.after(()=>rust.dispose());
  const [expected,actual]=await Promise.all([createFontCatalogService().list(),rust.call('fonts.list')]);
  assert.deepEqual(normalizeFontFamilies(actual.families),expected.families);
});

test('Rust render rejects invalid requests without breaking subsequent native rendering',{skip:process.platform!=='win32'},async(t)=>{
  const rust=createRustRuntime();t.after(()=>rust.dispose());
  for(const request of [null,[],{text:'a\0b'},{text:'😀'.repeat(2049)},{face:''},{face:'a\nb'},{pitch:0},{pitch:1.5},{xRes:99},{yRes:10001},{xMag:0},{yMag:0},{charSpace:10001}]) {
    await assert.rejects(rust.call('fonts.render',request));
  }
  const result=await rust.call('fonts.render',{text:'Still working'});
  assert.ok(result.width>0);assert.equal(typeof result.outlinePath,'string');
});

test('Rust font service preserves isolated BSTR code units produced by CIFF source selections',{skip:process.platform!=='win32'},async(t)=>{
  const rust=createRustFontService(),oracle=createFontRendererService();
  t.after(()=>{rust.dispose();oracle.dispose();});
  for(const text of ['\ud83d','\ude00','A\ud83dB','A\ude00B','\ue000\ud83d\ue001','😀\ude00'])for(const charSpace of [0,5]){
    const request={text,charSpace,face:'Arial',pitch:13};
    const [expected,actual]=await Promise.all([oracle.render(request),rust.render(request)]);
    const {dataUrl:expectedPng,...expectedMetrics}=expected,{dataUrl:actualPng,...actualMetrics}=actual;
    assert.deepEqual(actualMetrics,expectedMetrics,JSON.stringify(request));
    assert.deepEqual(pixels(actualPng),pixels(expectedPng),JSON.stringify(request));
  }
});
