const net = require('node:net');
const {
  encodeFrame, createFrameDecoder, createMessageAssembler, encodeInformationRequest,
  decodeInformationResponse, encodeXmlMessage, decodeXmlMessage, decodeMessage, encodeAck,
} = require('./printer-protocol.cjs');
const { MAX_XML_BYTES, parseParameters, validateChanges, buildUpdateXml } = require('./printer-xml.cjs');
const files = require('./printer-files.cjs');

const READ_CONFIGURATION_XML = '<?xml version="1.0" ?><Params><Col id="" getFlags="32" getDepth="-1"/></Params>';

function normalizeEndpoint(request) {
  const host = request?.host;
  const port = Number(request?.port);
  if (typeof host !== 'string' || !net.isIP(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Enter a valid printer IP address and port (1–65535).');
  }
  return { host, port };
}

class PrinterClient {
  constructor(endpoint, { timeoutMs = 15000 } = {}) {
    this.endpoint = endpoint;
    this.timeoutMs = timeoutMs;
    this.decoder = createFrameDecoder();
    this.assembler = createMessageAssembler({ maxMessageBytes: MAX_XML_BYTES + 1024 });
    this.protocolVersion = 2;
    this.unicode = false;
    this.sequence = 0;
    this.received = new Set();
    this.closed = false;
  }

  fail(error) {
    if (this.closed) return;
    this.closed = true;
    for (const pending of [this.pendingResponse, this.pendingAck, this.pendingConnect]) {
      if (pending) { clearTimeout(pending.timer); pending.reject(error); }
    }
    this.pendingResponse = this.pendingAck = this.pendingConnect = null;
    this.socket?.destroy();
  }

  waitFor(slot, matches, label) {
    if (this.closed) return Promise.reject(new Error('Printer connection is closed.'));
    if (this[slot]) throw new Error('Another printer request is still in progress.');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error(`Printer ${this.endpoint.host}:${this.endpoint.port}: ${label} timed out. Check the CLARiTY configuration port and other open connections.`)), this.timeoutMs);
      this[slot] = { matches, resolve, reject, timer };
    });
  }

  deliver(slot, value) {
    const pending = this[slot];
    if (pending && pending.matches(value)) {
      this[slot] = null;
      clearTimeout(pending.timer);
      pending.resolve(value);
    }
  }

  async connect() {
    const connected = this.waitFor('pendingConnect', () => true, 'connection');
    this.socket = net.createConnection(this.endpoint);
    this.socket.setNoDelay(true);
    this.socket.on('connect', () => this.deliver('pendingConnect', true));
    this.socket.on('error', error => this.fail(new Error(`Printer connection failed (${error.code || 'network error'}).`)));
    this.socket.on('end', () => this.fail(new Error('The printer closed the connection before completing the request.')));
    this.socket.on('close', () => this.fail(new Error('The printer connection was interrupted.')));
    this.socket.on('data', chunk => {
      try {
        for (const frame of this.decoder.push(chunk)) {
          if (frame.flags & 8) throw new Error('The printer rejected a protocol packet.');
          if (frame.flags & 4) { this.deliver('pendingAck', frame); continue; }
          this.socket.write(encodeAck(frame, { protocolVersion: this.protocolVersion }));
          const key = `${frame.sequence}:${frame.packet}:${Boolean(frame.flags & 64)}`;
          if (this.received.has(key)) continue;
          this.received.add(key);
          // A replacement can read an 8 MiB file twice (preflight + readback).
          if (this.received.size > 100000) throw new Error('Too many printer response packets.');
          const message = this.assembler.push(frame);
          if (message && !(message.flags & 64)) this.deliver('pendingResponse', { message: message.payload, sequence: message.sequence });
        }
      } catch (error) { this.fail(error); }
    });
    await connected;
    const response = await this.exchange(encodeInformationRequest(), message => decodeMessage(message).type === 0x5002);
    const information = decodeInformationResponse(response);
    this.protocolVersion = information.protocolVersion || 2;
    this.information = information;
    // Native IZBC2MasterSession::SendXML selects Unicode at protocol version 3.
    // The legacy path uses XML character references for non-ASCII input.
    this.unicode = this.protocolVersion >= 3;
  }

  async exchange(message, matches) {
    // No automatic retries: after a network failure the outcome of a write may be unknown.
    const sequence = this.sequence++ & 0xffff;
    const response = this.waitFor('pendingResponse', result => result.sequence === sequence && matches(result.message), 'response');
    const sending = (async () => {
      const payloadBytes = 512;
      for (let offset = 0, packet = 0; offset < message.length; offset += payloadBytes, packet++) {
        if (this.closed) throw new Error('Printer connection is closed.');
        const payload = message.subarray(offset, offset + payloadBytes);
        const flags = 0x10 | (offset === 0 ? 1 : 0) | (offset + payload.length === message.length ? 2 : 0);
        const acknowledged = this.waitFor('pendingAck', frame => frame.sequence === sequence && frame.packet === packet, 'acknowledgement');
        this.socket.write(encodeFrame({ payload, sequence, packet, flags }));
        await acknowledged;
      }
    })();
    const [, result] = await Promise.all([sending, response]);
    return result.message;
  }

  async xml(xml, { allowEmpty = false } = {}) {
    const message = encodeXmlMessage(xml, { unicode: this.unicode });
    const response = await this.exchange(message, buffer => [0x5013, 0x5113].includes(decodeMessage(buffer).type));
    const result = decodeXmlMessage(response);
    if (allowEmpty && !result.trim()) return { xml: result, parsed: null };
    const parsed = parseParameters(result);
    function check(node) {
      if (/^(?:Err|Error)$/i.test(node.tag)) throw new Error(`Printer rejected the parameter request: ${node.text.slice(0, 200)}`);
      for (const [name, value] of Object.entries(node.attrs)) {
        if (/^(?:err|error|errorCode)$/i.test(name) && value && value !== '0') throw new Error(`Printer rejected the parameter request (${value.slice(0, 120)}).`);
      }
      node.children.forEach(check);
    }
    check(parsed.root);
    return { xml: result, parsed };
  }

  close() {
    this.fail(new Error('Printer request finished.'));
  }
}

function createPrinterService(options = {}) {
  const queues = new Map();
  const clients = new Set();
  let disposed = false;
  async function run(request, action) {
    if (disposed) throw new Error('Printer service is closed.');
    const endpoint = normalizeEndpoint(request);
    const key = `${endpoint.host}:${endpoint.port}`;
    const previous = queues.get(key) || Promise.resolve();
    const operation = previous.catch(() => {}).then(async () => {
      if (disposed) throw new Error('Printer service is closed.');
      const client = new PrinterClient(endpoint, options);
      clients.add(client);
      try { await client.connect(); return await action(client); }
      finally { client.close(); clients.delete(client); }
    });
    queues.set(key, operation);
    try { return await operation; }
    finally { if (queues.get(key) === operation) queues.delete(key); }
  }
  async function readFile(client, fileType, name) {
    const reply = await client.exchange(files.encodeFileRequest({ fileType, name }, client.protocolVersion),
      buffer => files.FILE_REPLIES.includes(decodeMessage(buffer).type));
    return files.decodeFileTransfer(reply, { fileType, ...(fileType === 1 ? { name } : {}) });
  }
  async function listJobs(client) {
    const result = await readFile(client, 7, '');
    return files.parseJobListing(result.data);
  }
  return {
    async checkWebMonitor(request) {
      if (disposed) throw new Error('Printer service is closed.');
      const { host } = normalizeEndpoint({ host: request?.host, port: 80 });
      const url = `http://${host.includes(':') ? '[' + host + ']' : host}/`;
      const response = await (options.webFetch || globalThis.fetch)(url, {
        method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(5000),
      });
      try {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (/^(?:DENY|SAMEORIGIN)$/i.test(response.headers.get('x-frame-options')?.trim() || '')) {
          throw new Error('The printer does not allow embedding. Open its web interface in a browser.');
        }
        return { url };
      } finally { await response.body?.cancel(); }
    },
    listJobs(request) {
      return run(request, async client => ({ jobs: await listJobs(client) }));
    },
    downloadJob(request) {
      const name = files.jobName(request?.name);
      return run(request, async client => {
        const result = await readFile(client, 1, name);
        const text = files.validateCiff(result.data);
        return { name: result.name, data: new Uint8Array(result.data), text };
      });
    },
    deleteJob(request) {
      const name = files.jobName(request?.name);
      if (request?.confirmed !== true) throw new Error('Confirm deletion of this printer template.');
      return run(request, async client => {
        const existing = (await listJobs(client)).find(job => job.name.toLowerCase() === name.toLowerCase());
        if (!existing) throw new Error('The template is no longer on the printer. Refresh the directory.');
        let response;
        try {
          response = await client.exchange(files.encodeDeleteJob(existing.name, client.protocolVersion),
            buffer => [0, 0x5005, 0x500d].includes(decodeMessage(buffer).type));
        } catch (error) {
          throw new Error(`Deletion was interrupted; the file may already be deleted. Refresh the printer directory before retrying. ${error.message}`);
        }
        const result = decodeMessage(response);
        if (result.type !== 0) throw new Error('The printer rejected template deletion' +
          (result.body.length >= 2 ? ` (code ${result.body.readUInt16LE(0)})` : '') + '.');
        if (result.body.length) throw new Error('Unexpected printer deletion acknowledgement. Refresh the directory.');
        let jobs;
        try { jobs = await listJobs(client); }
        catch (error) { throw new Error(`Deletion was sent, but could not be verified. Refresh the printer directory before retrying. ${error.message}`); }
        if (jobs.some(job => job.name.toLowerCase() === existing.name.toLowerCase())) {
          throw new Error('The template is still on the printer. Deletion was not confirmed.');
        }
        return { name: existing.name, deleted: true, jobs };
      });
    },
    uploadJob(request) {
      const name = files.jobName(request?.name);
      if (!(request?.data instanceof Uint8Array) || !request.data.byteLength || request.data.byteLength > files.MAX_FILE_BYTES) throw new Error('Expected CIFF file bytes (8 MiB maximum).');
      const data = Buffer.from(request.data);
      files.validateCiff(data);
      return run(request, async client => {
        const existing = (await listJobs(client)).find(job => job.name.toLowerCase() === name.toLowerCase());
        if (existing) {
          const before = await readFile(client, 1, existing.name);
          const fingerprint = require('node:crypto').createHash('sha256').update(before.data).digest('hex');
          if (request.expectedSha256 !== fingerprint) return { conflict: true, name: existing.name, sha256: fingerprint };
        } else if (request.expectedSha256) {
          throw new Error('The printer file changed. Refresh the directory before replacing it.');
        }
        let response;
        try {
          // Native CSlaveMessageHandlerFTX (100286B7) finishes through
          // 1003108D: CMP (0), or 10031027: ERR (500D + uint16 code).
          // 5006 is a separate file-transfer command, not a storage reply.
          response = await client.exchange(files.encodeFileTransfer(name, data, client.protocolVersion),
            buffer => [0, 0x500d, 0x5005].includes(decodeMessage(buffer).type));
        } catch (error) {
          throw new Error(`The transfer was interrupted; the file may already be stored. Refresh the printer directory before retrying. ${error.message}`);
        }
        const result = decodeMessage(response);
        if (result.type === 0x5005) files.decodeFileTransfer(response);
        if (result.type === 0x500d) {
          if (result.body.length !== 2) throw new Error('Invalid printer transfer error response. Refresh the printer directory.');
          throw new Error(`The printer rejected template storage (code ${result.body.readUInt16LE(0)}).`);
        }
        if (result.body.length) throw new Error('Unexpected printer transfer acknowledgement.');
        let stored;
        try { stored = await readFile(client, 1, name); }
        catch (error) { throw new Error(`The file was sent, but readback failed. Refresh the printer directory before retrying. ${error.message}`); }
        const verification = files.compareCiffReadback(data, stored.data);
        if (!verification.matches) throw new Error('The printer returned different template content. Refresh the printer directory before retrying.');
        return { name, size: stored.data.length, verified: true, normalized: verification.normalized };
      });
    },
    readConfiguration(request) {
      return run(request, async client => {
        const result = await client.xml(READ_CONFIGURATION_XML);
        return { xml: result.xml };
      });
    },
    applyChanges(request) {
      return run(request, async client => {
        const before = await client.xml(READ_CONFIGURATION_XML);
        const changes = validateChanges(request.changes, before.parsed);
        await client.xml(buildUpdateXml(changes, before.parsed), { allowEmpty: true });
        let after;
        try { after = await client.xml(READ_CONFIGURATION_XML); }
        catch (error) { throw new Error(`Changes were sent, but readback failed. Reload the printer configuration before continuing. ${error.message}`); }
        const mismatch = changes.filter(change => after.parsed.parameters.get(JSON.stringify(change.path))?.text !== change.value);
        if (mismatch.length) throw new Error(`Readback did not confirm ${mismatch.length} parameter change(s). Reload the printer configuration before continuing.`);
        return { xml: after.xml, applied: changes.length };
      });
    },
    dispose() { disposed = true; clients.forEach(client => client.close()); },
  };
}

module.exports = { createPrinterService, normalizeEndpoint, PrinterClient, READ_CONFIGURATION_XML };
