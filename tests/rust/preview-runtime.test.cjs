const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const root = path.resolve(__dirname, '../..');
const source = file => fs.readFileSync(path.join(root, file), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
async function engine() {
  const host = vm.createContext({ Response, TextEncoder, TextDecoder, WebAssembly });
  vm.runInContext(source('public/modules/rust-core.js'), host);
  return host.createGlyphRust(fs.readFileSync(path.join(root, 'public/native/glyph_core.wasm')));
}
function context(glyphRust, scale) {
  const host = vm.createContext({ glyphRust, state: { docMeta: {}, subImage: { xRes: 0.12, yRes: 0.12 } },
    mmToPx: value => value * scale, getPixelsPerMm: () => scale, getKnownPrinterCapabilities: () => null,
    getEffectiveTextPitch: (field, fallback) => Number(field.text?.pitch) || fallback });
  for (const file of ['02-fonts.js', '04-native-text-preview.js', '30-rendering.js']) vm.runInContext(source('public/modules/' + file), host);
  host.measurePreviewTextBounds = (text, options) => ({ x: -0.13, y: 0.25, width: String(text).length * options.fontSize * 0.521, height: options.fontSize * 1.17 });
  if (glyphRust) vm.runInContext(source('public/modules/rust-preview-adapter.js'), host);
  return host;
}
test('Rust preview keeps native dot rounding, font metrics, rotation offsets and selection geometry', async () => {
  const rust = await engine();
  for (const scale of [0.15, 1, 3.999, 4, 7.999, 8, 12, 37.79527559055118]) {
    const before = context(null, scale), after = context(rust, scale);
    for (const pitch of [3,8,10,13,18,48]) for (const xMag of [undefined, null, 0, 0.1, 50, 100, 237.5]) {
      const field = { fldType: 'Text', geom: { x: -10.5, y: 37.5, w: 940, h: 325 }, text: { face: ' Times New Roman ', pitch, xMag, yMag: 120, italic: true, bold: true } };
      for (const [name,args] of [['getNativeTextRequest',[field,'Привет😀']],['getPreviewTextStyle',[field,320.2,101.7,'Привет😀']],['getRulerConfig',[]]]) {
        assert.deepEqual(plain(after[name](...args)),plain(before[name](...args)),name + ' ' + scale + '/' + pitch + '/' + xMag);
      }
      const style = before.getPreviewTextStyle(field,320.2,101.7,'Привет😀');
      assert.deepEqual(plain(after.getTextPreviewSelectionRect(null,style)),plain(before.getTextPreviewSelectionRect(null,style)));
    }
    for (const x of [-9999.5,-37.5,-4.166667,-0.1,0,0.1,4.166667,37.5,9999.5]) for (const res of [800,1200,2400,1181]) {
      assert.equal(after.getNativeTextPositionDot(x,res),before.getNativeTextPositionDot(x,res));
      for (const orientation of [0,90,180,270,'90']) {
        const args = [{geom:{x,y:-x,w:1234,h:567},orientation},{request:{xRes:res,yRes:1200}},80.5,30.5];
        assert.deepEqual(plain(after.getNativeTextPreviewOffset(...args)),plain(before.getNativeTextPreviewOffset(...args)));
      }
    }
    for (const size of [0,5,100,999]) {
      const field={fldType:'Barcode',barcode:{dataMatrix:{}}};
      assert.deepEqual(plain(after.getPreviewTextStyle(field,size,size)),plain(before.getPreviewTextStyle(field,size,size)));
    }
  }
});
test('Rust geometry sync preserves object identity and ClariSoft font-family metadata', async () => {
  const before=context(null,12),after=context(await engine(),12);
  for (const family of [undefined,'Swiss','Modern']) for (const fontFamily of [0,16,32,48,64,80,99]) for (const fontDirty of [false,true]) {
    const field={_nativeTextGeometryDirty:true,_nativeTextFontDirty:fontDirty,text:{family,ttSize:0},geom:{w:1,h:1}};
    const entry={fontFamily,trueType:true,width:123,height:49,request:{xRes:1200,yRes:1181}};
    const a=plain(field),b=plain(field),identity=b.geom;
    assert.equal(after.syncNativeTextGeometry(b,entry),before.syncNativeTextGeometry(a,entry));
    assert.deepEqual(plain(b),plain(a)); assert.equal(b.geom,identity);
  }
});

test('block requests include the frame and retain exact CIFF dimensions after measuring', async () => {
  const before=context(null,12),after=context(await engine(),12);
  const field={fldType:'ComplexText',_nativeTextGeometryDirty:true,text:{pitch:10},
    geom:{x:225,y:142,w:2001,h:1999},block:{width:2001,height:1999,minFontSize:4,justification:2,hyphenation:1}};
  const a=plain(field),b=plain(field);
  const request=after.getNativeTextRequest(b,'Block Field\n1\n2');
  assert.deepEqual(plain(request),plain(before.getNativeTextRequest(a,'Block Field\n1\n2')));
  assert.equal(request.block.width,2001);
  for (const [name, value] of [['Left',0],['Centre',1],['Right',2],['Full',3]]) {
    const variant={...field,block:{...field.block,justification:name}};
    assert.equal(after.getNativeTextRequest(variant,'One\nTwo').block.justification,value);
  }
  const entry={fontFamily:32,trueType:true,width:240,height:240,request};
  assert.equal(after.syncNativeTextGeometry(b,entry),true);
  before.syncNativeTextGeometry(a,entry);
  assert.deepEqual(plain(b),plain(a));
  assert.deepEqual(b.geom,field.geom);
});
