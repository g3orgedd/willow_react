// Development-only differential oracle; the shipped Rust runtime never executes Node.
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '../../..');
const p = require(path.join(root, 'electron/printer-protocol.cjs'));
const f = require(path.join(root, 'electron/printer-files.cjs'));
const x = require(path.join(root, 'electron/printer-xml.cjs'));
const cases = [];
const plain = value => Buffer.isBuffer(value) || value instanceof Uint8Array ? Array.from(value)
  : value instanceof Map ? Object.fromEntries([...value].map(([k, v]) => [k, plain(v)]))
  : Array.isArray(value) ? value.map(plain) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)])) : value;
function add(method, args, fn) {
  try { cases.push({ method, args: plain(args), expected: plain(fn()) }); }
  catch (error) { cases.push({ method, args: plain(args), rejects: true, reason: error.message }); }
}
for (let i = 0; i < 80; i++) {
  const payload = Buffer.from(Array.from({ length: i * 17 }, (_, n) => (n * 37 + i) & 255));
  const args = { payload, flags: (i % 4) | 16, sequence: i * 791, packet: i, ...(i % 2 ? { credits: i * 13423 } : {}) };
  add('crc16', { data: payload }, () => p.crc16(payload));
  add('encodeFrame', args, () => p.encodeFrame(args));
  const frame = p.encodeFrame(args);
  add('decodeFrames', { data: frame }, () => p.createFrameDecoder().push(frame));
  for (const protocolVersion of [2, 4]) add('encodeAck', { frame: p.createFrameDecoder().push(frame)[0], protocolVersion }, () => p.encodeAck(p.createFrameDecoder().push(frame)[0], { protocolVersion }));
}
for (const xml of ['', '<A/>', '<AB/>', '<Params><Str id="Имя">А&amp;Б 😀</Str></Params>']) for (const unicode of [false, true]) for (const response of [false, true]) {
  const args = { xml, unicode, response };
  add('encodeXmlMessage', args, () => p.encodeXmlMessage(xml, args));
  const data = p.encodeXmlMessage(xml, args); add('decodeXmlMessage', { data }, () => p.decodeXmlMessage(data));
}
for (const tags of [[], [1, 7], [0, 65535, 42]]) add('encodeInformationRequest', { tags }, () => p.encodeInformationRequest(tags));
for (const body of ['0000', '010007000a000b0002080000', '010007000300', '010007000a00']) {
  const data = p.encodeMessage(0x5002, Buffer.from(body, 'hex')); add('decodeInformationResponse', { data }, () => p.decodeInformationResponse(data));
}
for (const protocolVersion of [2, 3, 4, 11]) for (const name of ['', 'ascii.ciff', 'Имя & A.ciff', '😀.ciff']) {
  add('wireString', { value: name, unicode: protocolVersion >= 4 }, () => f.wireString(name, protocolVersion >= 4));
  add('encodeFileRequest', { fileType: 7, name, directory: 'Jobs', protocolVersion }, () => f.encodeFileRequest({ fileType: 7, name, directory: 'Jobs' }, protocolVersion));
  if (name) {
    add('encodeDeleteJob', { name, protocolVersion }, () => f.encodeDeleteJob(name, protocolVersion));
    for (const data of [Buffer.from([0xff, 0xfe, 0x41, 0, 0x42]), Buffer.from([0, 1, 2, 3])]) {
      add('encodeFileTransfer', { name, data, protocolVersion }, () => f.encodeFileTransfer(name, data, protocolVersion));
      try { const packet = f.encodeFileTransfer(name, data, protocolVersion); add('decodeFileTransfer', { data: packet, name, fileType: 1 }, () => f.decodeFileTransfer(packet, { name, fileType: 1 })); } catch {}
    }
  }
}
for (const name of ['a.ciff', 'CON.ciff', 'lpt9.ciff', 'com0.ciff', '../x.ciff', 'x.ciff ', ' x.ciff', 'a.xml', '*.ciff', 'x\0.ciff', 'Имя.ciff', '😀.ciff']) add('jobName', { name }, () => f.jobName(name));
for (const xml of [
  '<?xml version="1.0"?><Params><Col id="" flags="7"><Col id="Print" flags="7"><Num id="Speed" flags="7" min="10" max="100">50</Num><Str id="Name" flags="7" max="30">A&amp;B</Str><Sta id="Mode" flags="7" min="0" max="1">0</Sta><Evt id="Reset"/><Num id="ReadOnly" flags="263">10</Num><Num id="Deleted" flags="39">10</Num></Col></Col></Params>',
  '<Params><Col id=""><Str id="Multiline">A&#13;&#10;B<![CDATA[<c>]]></Str></Col></Params>',
  '<Params><Str id="A" a="x\r\ny\tz">A\r\nB\rC</Str></Params>',
  '<!DOCTYPE Params [<!ENTITY p SYSTEM "file:///private">]><Params/>', '<Params><Col></Params>', '<Params/><Params/>',
  '<Params><Str id="x">&unknown;</Str></Params>', '<Params><Str id="x">&</Str></Params>', '<Params><Str id="x" id="y"/></Params>', '<Params><Col id=""><Str id="x"/><Str id="x"/></Col></Params>',
]) add('parseParameters', { xml }, () => x.parseParameters(xml));
const source = cases.find(c => c.method === 'parseParameters').args.xml;
const change = (name, type, value, previousValue) => ({ path: ['Print', name], type, value, previousValue });
for (const changes of [
  [change('Speed', 'Num', '+060', '50')], [change('Name', 'Str', '<Q>"\r\n&😀', 'A&B')], [change('Speed', 'Num', '60', '40')],
  [change('Speed', 'Num', '101', '50')], [change('Speed', 'Str', '60', '50')], [change('Speed', 'Num', 'NaN', '50')],
  [change('Mode', 'Sta', '0.5', '0')], [change('Name', 'Str', 'x'.repeat(31), 'A&B')], [change('Reset', 'Evt', '1', '')],
  [change('Name', 'Str', 'x\0', 'A&B')], [change('ReadOnly', 'Num', '20', '10')], [change('Deleted', 'Num', '20', '10')],
  [change('Speed', 'Num', '60', '50'), change('Speed', 'Num', '70', '50')],
]) {
  add('validateChanges', { xml: source, changes }, () => x.validateChanges(changes, x.parseParameters(source)));
  if (cases.at(-1).expected) add('buildUpdateXml', { xml: source, changes }, () => x.buildUpdateXml(changes, x.parseParameters(source)));
}
for (const xml of ['<Folder><File Name="A&amp;B.ciff" Size="124"/><Folder Name="Other"><File Name="hidden.ciff" Size="5"/></Folder><File Name="font.ttf" Size="1"/></Folder>', '<Folder><Folder Name="Jobs"><File Name="a.ciff" Size="0"/></Folder></Folder>', '<Folder><File Name="x.ciff"/><File Name="X.ciff"/></Folder>', '<Folder><File Name="x.ciff" Size="9007199254740992"/></Folder>']) {
  add('parseJobListing', { data: Buffer.from(xml) }, () => f.parseJobListing(Buffer.from(xml)));
}
const fixture = name => fs.readFileSync(path.join(root, 'tests/fixtures/printer-readback', name));
const before = fixture('16x16_31-source.ciff'); const after = fixture('16x16_31-printer.ciff');
for (const data of [before, after, fixture('16x16_31-printer-after.ciff')]) add('validateCiff', { data }, () => f.validateCiff(data));
add('compareCiffReadback', { expected: before, actual: after }, () => f.compareCiffReadback(before, after));
for (const [from, to] of [['0.120000', '0.130000'], ['LoggedField', 'UnknownLoggedField'], ['<Field ', '<Field Unknown="yes" ']]) {
  const expected = Buffer.from(f.decodeText(before).replace(from, to), 'utf16le'); add('compareCiffReadback', { expected, actual: after }, () => f.compareCiffReadback(expected, after));
}
for (const [left, right] of [
  ['<Extension>a<Child/>b</Extension>', '<Extension>ab<Child/></Extension>'],
  ['<Extension xml:space="preserve"> <Child/></Extension>', '<Extension xml:space="preserve"><Child/></Extension>'],
]) {
  const wrap = s => Buffer.from('<ImageDesign><Header/><SubImage>' + s + '</SubImage></ImageDesign>');
  add('compareCiffReadback', { expected: wrap(left), actual: wrap(right) }, () => f.compareCiffReadback(wrap(left), wrap(right)));
}
// Original DLL captures, independent of the JavaScript encoders.
for (const protocolVersion of [2, 4]) for (const operation of ['list', 'read', 'send', 'delete']) {
  const bytes = fs.readFileSync(path.join(root, `research/printer-jobs-20261102/native-v${protocolVersion}-${operation}/client.bin`));
  const assembler = p.createMessageAssembler();
  const messages = p.createFrameDecoder().push(bytes).map(frame => assembler.push(frame)).filter(Boolean).map(m => m.payload);
  const expected = messages.find(m => [0x5003, 0x5032, 0x5004, 0x5033, 0x500b, 0x5031].includes(p.decodeMessage(m).type));
  const method = operation === 'send' ? 'encodeFileTransfer' : operation === 'delete' ? 'encodeDeleteJob' : 'encodeFileRequest';
  const args = { protocolVersion, name: operation === 'list' ? '*.ciff' : 'Glyph_Test.ciff', ...(operation === 'list' ? { fileType: 7, directory: 'Jobs' } : {}), ...(operation === 'send' ? { data: Array.from(Buffer.from('native odd bytes!')) } : {}) };
  cases.push({ method, args, expected: plain(expected), originalCom: true });
}
process.stdout.write(JSON.stringify(cases));
