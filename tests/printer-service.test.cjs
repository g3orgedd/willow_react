const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { createPrinterService, normalizeEndpoint } = require('../electron/printer.cjs');
const protocol = require('../electron/printer-protocol.cjs');
const { parseParameters, escapeXml } = require('../electron/printer-xml.cjs');

async function fixture(t, options = {}) {
  const sockets = new Set();
  const requests = [];
  const values = new Map([['Speed', '50'], ['Name', 'Принтер & A']]);
  const configuration = () => `<Params><Col id=""><Col id="Print"><Num id="Speed" flags="7" min="10" max="100">${values.get('Speed')}</Num><Str id="Name" flags="7" max="100">${escapeXml(values.get('Name'))}</Str></Col></Col></Params>`;
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    const decoder = protocol.createFrameDecoder();
    const assembler = protocol.createMessageAssembler();
    let sendQueue = Promise.resolve();
    const send = (message, sequence, flagsExtra = 0) => {
      const parts = [];
      for (let i = 0, packet = 0; i < message.length; i += 29, packet++) {
        const payload = message.subarray(i, i + 29);
        const flags = 0x10 | flagsExtra | (i === 0 ? 1 : 0) | (i + payload.length === message.length ? 2 : 0);
        parts.push(protocol.encodeFrame({ payload, sequence, packet, flags }));
      }
      const data = Buffer.concat(parts);
      sendQueue = sendQueue.then(() => new Promise(resolve => {
        if (!socket.destroyed) socket.write(data.subarray(0, 3));
        setImmediate(() => { if (!socket.destroyed) socket.write(data.subarray(3)); resolve(); });
      }));
    };
    socket.on('data', chunk => {
      try {
        for (const frame of decoder.push(chunk)) {
          if (frame.flags & 4) continue;
          if (options.silent) continue;
          if (options.disconnect) { socket.destroy(); return; }
          if (options.negativeAck) { socket.write(protocol.encodeAck(frame, { negative: true })); continue; }
          socket.write(protocol.encodeAck(frame));
          const message = assembler.push(frame);
          if (!message) continue;
          const decoded = protocol.decodeMessage(message.payload);
          if (decoded.type === 0x5001) {
            const body = Buffer.from('010007000a00020000000000', 'hex');
            send(protocol.encodeMessage(0x5002, body), message.sequence);
            continue;
          }
          const xml = protocol.decodeXmlMessage(message.payload);
          requests.push(xml);
          if (!xml.includes('getFlags=')) {
            const changes = parseParameters(xml).parameters;
            if (!options.rejectWrite) for (const change of changes.values()) values.set(change.path.at(-1), change.text);
            send(protocol.encodeXmlMessage(options.rejectWrite ? '<Params error="AccessDenied"/>' : options.emptyWriteAck ? '' : '<Params/>', { response: true }), message.sequence);
          } else {
            if (options.asyncNotification) send(protocol.encodeMessage(0x5002, Buffer.alloc(2)), message.sequence, 64);
            send(protocol.encodeXmlMessage(configuration(), { response: true }), message.sequence);
          }
        }
      } catch (error) { socket.destroy(error); }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const service = createPrinterService({ timeoutMs: 2000 });
  const endpoint = { host: '127.0.0.1', port: server.address().port };
  t.after(async () => {
    service.dispose(); sockets.forEach(socket => socket.destroy());
    await new Promise(resolve => server.close(resolve));
  });
  return { service, endpoint, requests, values };
}

test('network client reads fragmented configuration and ignores asynchronous notifications', async t => {
  const { service, endpoint, requests } = await fixture(t, { asyncNotification: true });
  const { xml } = await service.readConfiguration(endpoint);
  assert.equal(parseParameters(xml).parameters.get('["Print","Name"]').text, 'Принтер & A');
  assert.equal(requests.length, 1);
  assert.match(requests[0], /getFlags="32" getDepth="-1"/);
});

test('apply checks current values, sends only selected leaves, then verifies readback', async t => {
  const { service, endpoint, requests, values } = await fixture(t);
  const result = await service.applyChanges({ ...endpoint, changes: [
    { path: ['Print', 'Name'], type: 'Str', previousValue: 'Принтер & A', value: 'Имя <B>' },
    { path: ['Print', 'Speed'], type: 'Num', previousValue: '50', value: '60' },
  ] });
  assert.equal(result.applied, 2);
  assert.equal(values.get('Name'), 'Имя <B>');
  assert.equal(values.get('Speed'), '60');
  assert.equal(requests.length, 3);
  assert.match(requests[1], /&#1048;/);
  assert.equal(parseParameters(result.xml).parameters.get('["Print","Speed"]').text, '60');
});

test('stale values and invalid numeric changes never send a write', async t => {
  const { service, endpoint, requests } = await fixture(t);
  for (const [previousValue, value] of [['40', '60'], ['50', '200']]) {
    await assert.rejects(service.applyChanges({ ...endpoint, changes: [{ path: ['Print', 'Speed'], type: 'Num', previousValue, value }] }));
  }
  assert.equal(requests.length, 2);
  assert.ok(requests.every(xml => xml.includes('getFlags=')));
});

test('native empty write responses still require readback and numeric values use canonical form', async t => {
  const { service, endpoint, requests, values } = await fixture(t, { emptyWriteAck: true });
  const result = await service.applyChanges({ ...endpoint, changes: [{ path: ['Print', 'Speed'], type: 'Num', previousValue: '50', value: '+060' }] });
  assert.equal(result.applied, 1);
  assert.equal(values.get('Speed'), '60');
  assert.equal(requests.length, 3);
});

test('printer rejection is reported and never automatically retried', async t => {
  const { service, endpoint, requests } = await fixture(t, { rejectWrite: true });
  await assert.rejects(service.applyChanges({ ...endpoint, changes: [{ path: ['Print', 'Speed'], type: 'Num', previousValue: '50', value: '60' }] }), /AccessDenied/);
  assert.equal(requests.length, 2);
});

test('disconnect and negative acknowledgement reject promptly', async t => {
  for (const options of [{ disconnect: true }, { negativeAck: true }]) {
    const { service, endpoint } = await fixture(t, options);
    await assert.rejects(service.readConfiguration(endpoint), /connection|rejected/i);
  }
});

test('unresponsive devices time out and service disposal releases their sockets', async t => {
  const { endpoint } = await fixture(t, { silent: true });
  const service = createPrinterService({ timeoutMs: 50 });
  await assert.rejects(service.readConfiguration(endpoint), /timed out/);
  service.dispose();
  await assert.rejects(service.readConfiguration(endpoint), /closed/);
});

test('only structured IP endpoints can reach the TCP layer', () => {
  assert.deepEqual(normalizeEndpoint({ host: '192.168.1.31', port: '8887' }), { host: '192.168.1.31', port: 8887 });
  for (const endpoint of [{ host: 'example.com', port: 80 }, { host: '127.0.0.1/path', port: 80 }, { host: '127.0.0.1', port: 0 }, { host: '127.0.0.1', port: 1.5 }]) assert.throws(() => normalizeEndpoint(endpoint));
});
