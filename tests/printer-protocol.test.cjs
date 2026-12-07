const test = require('node:test');
const assert = require('node:assert/strict');
const p = require('../electron/printer-protocol.cjs');

// Independent golden vectors captured from the original x86 COM DLL to a localhost TCP server.
const nativeHandshake = Buffer.from('a513180000000000e44b01500c0000000200010007008cab', 'hex');
const nativeRead = Buffer.from('a513640001000000e4fe12505800000050003c3f786d6c2076657273696f6e3d22312e3022203f3e3c506172616d733e3c436f6c2069643d222220676574466c6167733d2237222067657444657074683d222d31222f3e3c2f506172616d733e0000d7cd', 'hex');
const nativeUnicodeRead = Buffer.from('a513b40001000000e4ae1251a80000009e0000003c003f0078006d006c002000760065007200730069006f006e003d00220031002e003000220020003f003e003c0050006100720061006d0073003e003c0043006f006c002000690064003d0022002200200067006500740046006c006100670073003d002200370022002000670065007400440065007000740068003d0022002d00310022002f003e003c002f0050006100720061006d0073003e000000aa1c', 'hex');
const nativeXml = '<?xml version="1.0" ?><Params><Col id="" getFlags="7" getDepth="-1"/></Params>';
const readFrame = buffer => p.createFrameDecoder().push(buffer)[0];

test('original COM handshake and XML packets match byte for byte', () => {
  assert.deepEqual(p.encodeFrame({ payload: p.encodeInformationRequest() }), nativeHandshake);
  assert.deepEqual(p.encodeFrame({ payload: p.encodeXmlMessage(nativeXml), sequence: 1 }), nativeRead);
  assert.deepEqual(p.encodeFrame({ payload: p.encodeXmlMessage(nativeXml, { unicode: true }), sequence: 1 }), nativeUnicodeRead);
  assert.equal(p.crc16(nativeHandshake.subarray(10, -2)), 0xab8c);
  assert.equal(p.decodeXmlMessage(readFrame(nativeRead).payload), nativeXml);
  assert.deepEqual(p.encodeAck(readFrame(nativeHandshake)), Buffer.from('a5070a0000000000e465', 'hex'));
});

test('TCP splits at every byte and coalesced packets preserve complete frames', () => {
  const wire = Buffer.concat([nativeHandshake, nativeRead]);
  const decoder = p.createFrameDecoder();
  const result = [];
  for (const byte of wire) result.push(...decoder.push(Buffer.from([byte])));
  decoder.finish();
  assert.equal(result.length, 2);
  assert.deepEqual(result[0].payload, p.encodeInformationRequest());
  assert.deepEqual(result[1].payload, p.encodeXmlMessage(nativeXml));
  assert.equal(p.createFrameDecoder().push(wire).length, 2);
});

test('corrupt headers, payloads, impossible lengths, and incomplete input fail explicitly', () => {
  const header = Buffer.from(nativeHandshake); header[5] ^= 1;
  assert.throws(() => readFrame(header), /header checksum/);
  const payload = Buffer.from(nativeRead); payload[20] ^= 1;
  assert.throws(() => readFrame(payload), /payload CRC/);
  assert.throws(() => readFrame(Buffer.from('a5130900', 'hex')), /frame length/);
  assert.throws(() => readFrame(Buffer.from('a5930900', 'hex')), /prefix/);
  assert.throws(() => p.encodeFrame({ payload: Buffer.alloc(65524) }), /wire length/);
  const decoder = p.createFrameDecoder();
  decoder.push(nativeRead.subarray(0, -1));
  assert.throws(() => decoder.finish(), /Truncated/);
});

test('extended credit headers and newer empty ACK frames decode', () => {
  const encoded = p.encodeFrame({ payload: p.encodeInformationRequest(), credits: 0x12345678, sequence: 65535 });
  const frame = readFrame(encoded);
  assert.equal(frame.credits, 0x12345678);
  assert.equal(frame.sequence, 65535);
  const ack = readFrame(p.encodeAck(frame, { protocolVersion: 4 }));
  assert.equal(ack.credits, 0x56781234);
  assert.equal(ack.payload.length, 0);
  assert.equal(ack.flags & p.FLAGS.ACK, p.FLAGS.ACK);
  const noChecksum = p.encodeFrame({ flags: 4 });
  noChecksum[9] = 0; // Native protocol >=4 omits this checksum when CRC flag is clear.
  assert.equal(readFrame(noChecksum).flags, 4);
});

test('information responses validate TLV boundaries and recover protocol capabilities', () => {
  const body = Buffer.from('010007000a000b0002080000', 'hex');
  const decoded = p.decodeInformationResponse(p.encodeMessage(0x5002, body));
  assert.equal(decoded.protocolVersion, 11);
  assert.equal(decoded.capabilityFlags, 0x802);
  assert.equal(decoded.tags[0].tag, 7);
  assert.deepEqual(p.decodeInformationResponse(p.encodeMessage(0x5002, Buffer.from('0000', 'hex'))),
    { tags: [], protocolVersion: 2, capabilityFlags: 0 });
  assert.throws(() => p.decodeInformationResponse(p.encodeMessage(0x5002, Buffer.from('010007000300', 'hex'))), /tag length/);
  assert.throws(() => p.decodeInformationResponse(p.encodeMessage(0x5002, Buffer.from('010007000a00', 'hex'))), /tag length/);
});

test('XML string lengths, byte encoding, Unicode, and NCRs preserve user values', () => {
  const xml = '<Params><Str id="Имя">А&amp;Б 😀</Str></Params>';
  const ncr = p.decodeXmlMessage(p.encodeXmlMessage(xml));
  assert.match(ncr, /&#1048;&#1084;&#1103;/);
  assert.match(ncr, /&#128512;/);
  assert.equal(ncr.includes('\ud83d'), false);
  assert.match(ncr, /&amp;/);
  assert.equal(p.decodeXmlMessage(p.encodeXmlMessage(xml, { unicode: true, response: true })), xml);
  for (const value of ['', '<A/>', '<AB/>']) {
    assert.equal(p.decodeXmlMessage(p.encodeXmlMessage(value)), value);
    assert.equal(p.decodeXmlMessage(p.encodeXmlMessage(value, { unicode: true })), value);
  }
  // Native COM capture established this machine's byte XML code page as CP1251.
  const cp1251 = Buffer.from('0c003c503ec8ecff3c2f503e0000', 'hex');
  assert.equal(p.decodeXmlMessage(p.encodeMessage(0x5013, cp1251)), '<P>Имя</P>');
  const utf8 = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><P>Имя</P>\0', 'utf8');
  const utf8Body = Buffer.alloc(2 + utf8.length); utf8Body.writeUInt16LE(utf8.length); utf8.copy(utf8Body, 2);
  assert.match(p.decodeXmlMessage(p.encodeMessage(0x5013, utf8Body), { legacyEncoding: 'utf-8' }), /<P>Имя<\/P>/);
  const utf16Declaration = Buffer.concat([Buffer.from('<?xml version="1.0" encoding="UTF-16"?><P>', 'ascii'),
    Buffer.from('c8ecff', 'hex'), Buffer.from('</P>\0', 'ascii')]);
  const nativeBody = Buffer.alloc(2 + utf16Declaration.length);
  nativeBody.writeUInt16LE(utf16Declaration.length); utf16Declaration.copy(nativeBody, 2);
  assert.match(p.decodeXmlMessage(p.encodeMessage(0x5013, nativeBody)), /encoding="UTF-16"\?><P>Имя<\/P>/);
  assert.throws(() => p.encodeXmlMessage('bad\0xml'), /Invalid XML/);
  const truncated = p.encodeXmlMessage('<A/>'); truncated.writeUInt16LE(100, 6);
  assert.throws(() => p.decodeXmlMessage(truncated), /string length/);
});

test('fragmented messages tolerate retransmits and interleaved asynchronous messages', () => {
  const message = p.encodeXmlMessage('<Params>' + 'x'.repeat(3000) + '</Params>');
  const assembler = p.createMessageAssembler();
  const first = readFrame(p.encodeFrame({ payload: message.subarray(0, 700), sequence: 2, flags: 0x11 }));
  const next = readFrame(p.encodeFrame({ payload: message.subarray(700, 1400), sequence: 2, packet: 1, flags: 0x10 }));
  assert.equal(assembler.push(first), null);
  assert.equal(assembler.push(first), null);
  const asyncFrame = readFrame(p.encodeFrame({ payload: p.encodeInformationRequest(), sequence: 2, flags: 0x53 }));
  assert.equal(assembler.push(asyncFrame).flags & 0x40, 0x40);
  assert.equal(assembler.push(next), null);
  assert.equal(assembler.push(next), null);
  const last = readFrame(p.encodeFrame({ payload: message.subarray(1400), sequence: 2, packet: 2, flags: 0x12 }));
  assert.deepEqual(assembler.push(last).payload, message);
  assembler.finish();
});

test('out-of-order fragments, unbounded messages, and incomplete messages are rejected', () => {
  const message = p.encodeXmlMessage('<Params/>');
  const frame = (packet, flags, payload) => readFrame(p.encodeFrame({ packet, flags, payload }));
  assert.throws(() => p.createMessageAssembler().push(frame(1, 0x12, message)), /before the first/);
  const assembler = p.createMessageAssembler();
  assembler.push(frame(0, 0x11, message.subarray(0, 8)));
  assert.throws(() => assembler.push(frame(2, 0x12, message.subarray(8))), /out of order/);
  assert.throws(() => assembler.finish(), /Truncated/);
  assert.throws(() => p.createMessageAssembler({ maxMessageBytes: 5 }).push(frame(0, 0x13, message)), /message limit/);
  const corrupted = Buffer.from(message); corrupted.writeUInt32LE(0, 2);
  assert.throws(() => p.decodeMessage(corrupted), /message length/);
});
