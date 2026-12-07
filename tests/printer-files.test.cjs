const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const files = require('../electron/printer-files.cjs');
const p = require('../electron/printer-protocol.cjs');
const { createPrinterService } = require('../electron/printer.cjs');
const ciff = Buffer.from('\ufeff' + '<?xml version="1.0" encoding="UTF-16"?><ImageDesign><Header/><SubImage/></ImageDesign>', 'utf16le');
const readbackSource = fs.readFileSync(path.join(__dirname, 'fixtures/printer-readback/16x16_31-source.ciff'));
const readbackPrinter = fs.readFileSync(path.join(__dirname, 'fixtures/printer-readback/16x16_31-printer.ciff'));

test('real printer readback preserves the template after native CIFF reserialization', () => {
  assert.equal(readbackSource.equals(readbackPrinter), false);
  assert.deepEqual(files.compareCiffReadback(readbackSource, readbackPrinter), { matches: true, normalized: true });
  const afterUpload = fs.readFileSync(path.join(__dirname, 'fixtures/printer-readback/16x16_31-printer-after.ciff'));
  assert.deepEqual(files.compareCiffReadback(readbackSource, afterUpload), { matches: true, normalized: true });
  assert.deepEqual(files.compareCiffReadback(readbackSource, readbackSource), { matches: true, normalized: false });
  const utf8 = Buffer.from(files.decodeText(readbackPrinter).replace('encoding="UTF-16"', 'encoding="UTF-8"').replace(/\r\n/g, '\n'));
  assert.deepEqual(files.compareCiffReadback(readbackSource, utf8), { matches: true, normalized: true });
});

for (const [name, rewrite] of [
  ['printed data', xml => xml.replace(/<Default>[\s\S]*?<\/Default>/, '<Default>CHANGED</Default>')],
  ['position', xml => xml.replace('<X>250</X>', '<X>251</X>')],
  ['orientation', xml => xml.replace('<CurrentOrientation>0</CurrentOrientation>', '<CurrentOrientation>1</CurrentOrientation>')],
  ['barcode settings', xml => xml.replace('<Barcode>', '<Barcode NewOption="1">')],
  ['field removal', xml => xml.replace(/<Field\b[^>]*>[\s\S]*?<\/Field>/, '')],
  ['field order', xml => xml.replace(/(<Field\b[^>]*>[\s\S]*?<\/Field>)(<Field\b[^>]*>[\s\S]*?<\/Field>)/, '$2$1')],
  ['unknown extensions', xml => xml.replace('</ImageDesign>', '<VendorOption>1</VendorOption></ImageDesign>')],
  ['text whitespace', xml => xml.replace(/<Default>[\s\S]*?<\/Default>/, '<Default><![CDATA[ ~101 ]]></Default>')],
]) test('reserialization cannot hide changed ' + name, () => {
  const text = files.decodeText(readbackPrinter), changed = rewrite(text);
  assert.ok(changed !== text, 'fixture must exercise the mutation');
  assert.equal(files.compareCiffReadback(readbackSource, Buffer.from(changed, 'utf16le')).matches, false);
});

for (const [name, rewrite] of [
  ['nonempty object references', xml => xml.replace('Reference=""', 'Reference="Binding"')],
  ['nonempty logging configuration', xml => xml.replace('<LoggedField></LoggedField>', '<LoggedField>Event</LoggedField>')],
  ['nondefault image reference', xml => xml.replace('ImageReference="1"', 'ImageReference="2"')],
  ['nondefault format', xml => xml.replace('FormatName="Default"', 'FormatName="Custom"')],
  ['nondefault resolution', xml => xml.replace('<XRes>0.120000</XRes>', '<XRes>0.130000</XRes>')],
]) test('omitted defaults cannot hide ' + name, () => {
  const text = files.decodeText(readbackSource), changed = rewrite(text);
  assert.ok(changed !== text, 'fixture must exercise the mutation');
  assert.equal(files.compareCiffReadback(Buffer.from(changed, 'utf16le'), readbackPrinter).matches, false);
});

test('mixed content, preserved whitespace and invalid readback cannot be normalized away', () => {
  const wrap = xml => Buffer.from('<ImageDesign><Header/><SubImage>' + xml + '</SubImage></ImageDesign>');
  assert.equal(files.compareCiffReadback(wrap('<Extension>a<Child/>b</Extension>'), wrap('<Extension>ab<Child/></Extension>')).matches, false);
  assert.equal(files.compareCiffReadback(wrap('<Extension xml:space="preserve"> <Child/></Extension>'), wrap('<Extension xml:space="preserve"><Child/></Extension>')).matches, false);
  assert.throws(() => files.compareCiffReadback(readbackSource, Buffer.from('<Params/>')));
});

test('file requests and transfers match all six original COM captures byte for byte', () => {
  for (const version of [2, 4]) for (const operation of ['list', 'read', 'send']) {
    const folder = path.join(__dirname, '../research/printer-jobs-20261102');
    const assembler = p.createMessageAssembler();
    const messages = p.createFrameDecoder().push(fs.readFileSync(path.join(folder, `native-v${version}-${operation}/client.bin`)))
      .map(frame => assembler.push(frame)).filter(Boolean).map(message => message.payload);
    const native = messages.find(message => [0x5003, 0x5032, 0x5004, 0x5033].includes(p.decodeMessage(message).type));
    const actual = operation === 'send' ? files.encodeFileTransfer('Glyph_Test.ciff', Buffer.from('native odd bytes!'), version)
      : files.encodeFileRequest({ fileType: operation === 'list' ? 7 : 1, name: operation === 'list' ? '*.ciff' : 'Glyph_Test.ciff', ...(operation === 'list' ? { directory: 'Jobs' } : {}) }, version);
    assert.deepEqual(actual, native, `${version} ${operation}`);
  }
});

test('downloaded bytes retain BOM, NULs, odd length and both filename encodings', () => {
  for (const version of [2, 4]) {
    const data = Buffer.from([0xff, 0xfe, 0x41, 0, 0x42]);
    const result = files.decodeFileTransfer(files.encodeFileTransfer('Имя.ciff', data, version), { fileType: 1, name: 'Имя.ciff' });
    assert.deepEqual(result.data, data); assert.equal(result.name, 'Имя.ciff');
  }
  assert.throws(() => files.encodeFileTransfer('😀.ciff', ciff, 2), /ASCII/);
  assert.equal(files.decodeFileTransfer(files.encodeFileTransfer('😀.ciff', ciff, 4)).name, '😀.ciff');
});

test('delete commands match original COM packets for legacy and Unicode protocols', () => {
  for (const version of [2, 4]) {
    const assembler = p.createMessageAssembler();
    const messages = p.createFrameDecoder().push(fs.readFileSync(path.join(__dirname, `../research/printer-jobs-20261102/native-v${version}-delete/client.bin`)))
      .map(frame => assembler.push(frame)).filter(Boolean).map(message => message.payload);
    const native = messages.find(message => [0x500b, 0x5031].includes(p.decodeMessage(message).type));
    assert.deepEqual(files.encodeDeleteJob('Glyph_Test.ciff', version), native);
  }
  assert.throws(() => files.encodeDeleteJob('*.ciff', 4));
});

test('malformed lengths, wrong file type/name and invalid CIFF fail before use', () => {
  const encoded = files.encodeFileTransfer('a.ciff', ciff, 4);
  const size = Buffer.from(encoded); size.writeUInt32LE(ciff.length + 10, 8);
  assert.throws(() => files.decodeFileTransfer(size), /size/);
  assert.throws(() => files.decodeFileTransfer(encoded, { fileType: 7 }), /type/);
  assert.throws(() => files.decodeFileTransfer(encoded, { name: 'b.ciff' }), /filename/);
  assert.throws(() => files.validateCiff(Buffer.from('<ImageDesign><Header/></ImageDesign>')), /template/);
  assert.throws(() => files.validateCiff(Buffer.from('<!DOCTYPE ImageDesign SYSTEM "file:///x"><ImageDesign/>')));
  for (const name of ['../x.ciff', 'x/y.ciff', 'x\\y.ciff', 'a.xml', 'con.ciff', ' x.ciff', 'x\0.ciff']) assert.throws(() => files.jobName(name));
  assert.match(files.validateCiff(ciff), /ImageDesign/);
});

test('directory parses native Folder/File XML, entities and sizes without flattening subfolders', () => {
  assert.deepEqual(files.parseJobListing(Buffer.from('<Folder Name=""><File Name="A&amp;B.ciff" Size="124" Type="Job File"/><Folder Name="Other"><File Name="hidden.ciff" Size="5"/></Folder><File Name="font.ttf" Size="1"/></Folder>')), [{ name: 'A&B.ciff', size: 124 }]);
  assert.deepEqual(files.parseJobListing(Buffer.from('<Folder Name=""><Folder Name="Jobs"><File Name="a.ciff" Size="0"/></Folder></Folder>')), [{ name: 'a.ciff', size: 0 }]);
  assert.throws(() => files.parseJobListing(Buffer.from('<Folder><File Name="x.ciff"/><File Name="X.ciff"/></Folder>')), /Duplicate/);
});

async function fixture(t, options = {}) {
  const sockets = new Set(), jobs = new Map([['existing.ciff', ciff]]), requests = [];
  const version = options.version || 4;
  // This server parses fields directly, independently of the request encoder.
  const server = net.createServer(socket => {
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
    const decoder = p.createFrameDecoder(), assembler = p.createMessageAssembler();
    function send(message, sequence) {
      const frames = [];
      for (let offset = 0, packet = 0; offset < message.length; offset += 91, packet++) {
        const payload = message.subarray(offset, offset + 91);
        frames.push(p.encodeFrame({ payload, sequence, packet, flags: 16 | (!offset ? 1 : 0) | (offset + payload.length === message.length ? 2 : 0) }));
      }
      socket.write(Buffer.concat(frames));
    }
    socket.on('data', chunk => {
      try { for (const frame of decoder.push(chunk)) {
        if (frame.flags & 12) continue;
        socket.write(p.encodeAck(frame, { protocolVersion: version }));
        const message = assembler.push(frame); if (!message) continue;
        const { type, body } = p.decodeMessage(message.payload);
        requests.push(type);
        if (type === 0x5001) { const info = Buffer.from('010007000a00040000000000', 'hex'); info.writeUInt16LE(version, 6); send(p.encodeMessage(0x5002, info), message.sequence); continue; }
        const unicode = version >= 4, width = unicode ? 4 : 2;
        assert.ok(type === (unicode ? 0x5032 : 0x5003) || type === (unicode ? 0x5033 : 0x5004) || type === (unicode ? 0x5031 : 0x500b));
        const fileType = body.readUInt16LE(0), offset = [0x5004, 0x5033].includes(type) ? 6 : 2;
        const length = unicode ? body.readUInt32LE(offset) : body.readUInt16LE(offset);
        const name = (unicode ? body.subarray(offset + width, offset + width + length).toString('utf16le') : body.subarray(offset + width, offset + width + length).toString('ascii')).replace(/\0+$/, '');
        if ([0x500b, 0x5031].includes(type)) {
          assert.equal(fileType, 1); assert.equal(body.length, offset + width + length);
          if (options.disconnectDelete) { socket.destroy(); continue; }
          if (!options.rejectDelete && !options.keepDeleted) jobs.delete(name);
          if (options.postDeleteListFailure) options.failListing = true;
          send(p.encodeMessage(options.rejectDelete ? 0x500d : 0, options.rejectDelete ? Buffer.from([30, 0]) : Buffer.alloc(0)), message.sequence);
        } else if ([0x5003, 0x5032].includes(type)) {
          if (fileType === 7) {
            if (options.failListing) { socket.destroy(); continue; }
            assert.equal(name, ''); assert.equal(body.readUInt32LE(offset + width + length), 0);
            const xml = '<Folder Name="">' + [...jobs].map(([n, b]) => `<File Name="${n}" Size="${b.length}"/>`).join('') + '</Folder>';
            send(files.encodeFileTransfer('DirectoryListing.xml', Buffer.from(xml), version, 7), message.sequence);
          } else if (jobs.has(name)) {
            const data = options.mismatch && requests.filter(n => [0x5004, 0x5033].includes(n)).length ? Buffer.from('<ImageDesign><Header/><SubImage><Field Name="Unexpected"><X>99</X></Field></SubImage></ImageDesign>') : jobs.get(name);
            send(files.encodeFileTransfer(name, data, version), message.sequence);
          } else send(p.encodeMessage(0x5005), message.sequence);
        } else {
          const size = body.readUInt32LE(2), data = Buffer.from(body.subarray(offset + width + length, offset + width + length + size));
          if (options.disconnectWrite) { socket.destroy(); continue; }
          if (!options.rejectWrite) jobs.set(name, options.storedData || data);
          // Native CSlaveMessageHandlerFTX ends with CMP (0), or ERR (500D)
          // carrying a uint16 error. 5006 is a separate file-transfer command.
          if (!options.ackOnlyWrite) {
            const reply = options.writeReply || (options.rejectWrite
              ? Buffer.from('0d50080000001e00', 'hex') : Buffer.from('000006000000', 'hex'));
            send(reply, message.sequence);
          }
        }
      } } catch (error) { socket.destroy(error); }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const service = createPrinterService({ timeoutMs: options.timeoutMs ?? 2000 });
  t.after(async () => { service.dispose(); for (const socket of sockets) socket.destroy(); await new Promise(resolve => server.close(resolve)); });
  return { service, endpoint: { host: '127.0.0.1', port: server.address().port }, requests, jobs };
}

for (const version of [2, 3, 4]) test(`protocol ${version}: native completion confirms a fragmented upload and preserves original bytes`, async t => {
  const { service, endpoint, jobs } = await fixture(t, { version });
  assert.equal((await service.listJobs(endpoint)).jobs[0].name, 'existing.ciff');
  assert.deepEqual(Buffer.from((await service.downloadJob({ ...endpoint, name: 'existing.ciff' })).data), ciff);
  const data = Buffer.concat([ciff, Buffer.from(' '.repeat(8192), 'utf16le')]);
  assert.equal((await service.uploadJob({ ...endpoint, name: 'new.ciff', data })).verified, true);
  assert.deepEqual(jobs.get('new.ciff'), data);
});

test('upload verifies actual normalized printer contents and reports the stored size', async t => {
  const { service, endpoint, jobs, requests } = await fixture(t, { storedData: readbackPrinter });
  const result = await service.uploadJob({ ...endpoint, name: '16x16_31.ciff', data: readbackSource });
  assert.equal(result.verified, true); assert.equal(result.normalized, true);
  assert.equal(result.size, readbackPrinter.length);
  assert.deepEqual(jobs.get('16x16_31.ciff'), readbackPrinter);
  assert.equal(requests.filter(type => type === 0x5033).length, 1);
  assert.equal(requests.filter(type => type === 0x5032).length, 2, 'directory and verified readback');
});

test('native storage refusal reports its error code instead of waiting for a timeout', async t => {
  const { service, endpoint, requests, jobs } = await fixture(t, { rejectWrite: true });
  await assert.rejects(service.uploadJob({ ...endpoint, name: 'new.ciff', data: ciff }), /rejected.*code 30/i);
  assert.equal(jobs.has('new.ciff'), false);
  assert.equal(requests.filter(type => type === 0x5033).length, 1);
  assert.equal(requests.filter(type => type === 0x5032).length, 1, 'no readback after refusal');
});

for (const writeReply of [Buffer.from('055006000000', 'hex'), Buffer.from('0000080000000000', 'hex'), Buffer.from('0d50070000001e', 'hex')]) {
  test('file-not-found and malformed storage replies never report success: ' + writeReply.toString('hex'), async t => {
    const { service, endpoint, requests } = await fixture(t, { rejectWrite: true, writeReply });
    await assert.rejects(service.uploadJob({ ...endpoint, name: 'new.ciff', data: ciff }), /provide or store|acknowledgement|error response/i);
    assert.equal(requests.filter(type => type === 0x5033).length, 1);
    assert.equal(requests.filter(type => type === 0x5032).length, 1, 'no readback after invalid reply');
  });
}

for (const options of [{ ackOnlyWrite: true }, { writeReply: Buffer.from('065006000000', 'hex') }]) {
  test('transport ACK or file-transfer command cannot confirm storage: ' + JSON.stringify(options), async t => {
    const { service, endpoint, requests } = await fixture(t, { ...options, timeoutMs: 150 });
    await assert.rejects(service.uploadJob({ ...endpoint, name: 'new.ciff', data: ciff }), /transfer was interrupted.*response timed out/i);
    assert.equal(requests.filter(type => type === 0x5033).length, 1);
    assert.equal(requests.filter(type => type === 0x5032).length, 1, 'no readback without completion');
  });
}

test('existing files require a fresh content fingerprint; stale confirmations never write', async t => {
  const { service, endpoint, requests, jobs } = await fixture(t);
  const request = { ...endpoint, name: 'existing.ciff', data: Buffer.concat([ciff, Buffer.from('  ', 'utf16le')]) };
  const conflict = await service.uploadJob(request);
  assert.equal(conflict.conflict, true); assert.equal(requests.includes(0x5033), false);
  jobs.set('existing.ciff', Buffer.concat([ciff, Buffer.from(' ', 'utf16le')]));
  const stale = await service.uploadJob({ ...request, expectedSha256: conflict.sha256 });
  assert.equal(stale.conflict, true); assert.notEqual(stale.sha256, conflict.sha256); assert.equal(requests.includes(0x5033), false);
  assert.equal((await service.uploadJob({ ...request, expectedSha256: stale.sha256 })).verified, true);
});

for (const options of [{ rejectWrite: true }, { mismatch: true }, { disconnectWrite: true }]) test('file rejection, disconnect and mismatched readback never retry uploads: ' + JSON.stringify(options), async t => {
  const { service, endpoint, requests } = await fixture(t, options);
  await assert.rejects(service.uploadJob({ ...endpoint, name: 'new.ciff', data: ciff }));
  assert.equal(requests.filter(type => type === 0x5033).length, 1);
});

test('invalid upload is rejected before opening a socket', () => {
  const service = createPrinterService();
  try { assert.throws(() => service.uploadJob({ host: '127.0.0.1', port: 1, name: 'x.ciff', data: Buffer.from('<Params/>') })); }
  finally { service.dispose(); }
});

for (const version of [2, 3, 4]) test(`protocol ${version}: deletion requires confirmation and verifies absence while retaining other jobs`, async t => {
  const { service, endpoint, jobs, requests } = await fixture(t, { version });
  const request = { ...endpoint, name: 'existing.ciff' };
  jobs.set('keep.ciff', ciff);
  assert.throws(() => service.deleteJob(request), /Confirm/);
  assert.equal(requests.length, 0);
  const result = await service.deleteJob({ ...request, confirmed: true });
  assert.equal(result.deleted, true); assert.equal(jobs.has('existing.ciff'), false);
  assert.deepEqual(result.jobs, [{ name: 'keep.ciff', size: ciff.length }]);
  assert.deepEqual(jobs.get('keep.ciff'), ciff);
  assert.equal(requests.filter(type => [0x500b, 0x5031].includes(type)).length, 1);
});

for (const options of [{ rejectDelete: true }, { keepDeleted: true }, { disconnectDelete: true }, { postDeleteListFailure: true }]) test('deletion errors never report success or retry: ' + JSON.stringify(options), async t => {
  const { service, endpoint, requests } = await fixture(t, options);
  await assert.rejects(service.deleteJob({ ...endpoint, name: 'existing.ciff', confirmed: true }), /rejected|still on|interrupted|verified/);
  assert.equal(requests.filter(type => type === 0x5031).length, 1);
});

test('missing or invalid filenames cannot issue a delete command', async t => {
  const { service, endpoint, requests } = await fixture(t);
  for (const name of ['../existing.ciff', '*.ciff', '']) assert.throws(() => service.deleteJob({ ...endpoint, name, confirmed: true }));
  await assert.rejects(service.deleteJob({ ...endpoint, name: 'missing.ciff', confirmed: true }), /no longer/);
  assert.equal(requests.includes(0x5031), false);
});
