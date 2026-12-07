'use strict';

// ZBC2 framing recovered from the installed CLARiTYConfig ZBC2.dll.
// Addresses and native packet vectors: research/clarityconfig-20261024/static/README.md.
const MESSAGE = Object.freeze({ INFORMATION_REQUEST: 0x5001, INFORMATION_RESPONSE: 0x5002,
  XML_REQUEST: 0x5012, XML_RESPONSE: 0x5013, UNICODE_XML_REQUEST: 0x5112, UNICODE_XML_RESPONSE: 0x5113 });
const FLAGS = Object.freeze({ FIRST: 1, LAST: 2, ACK: 4, NAK: 8, CRC: 16, CREDITS: 32, ASYNC: 64 });

function fail(message) {
  const error = new Error(message);
  error.code = 'E_PRINTER_PROTOCOL';
  throw error;
}
function uint(value, max, label) {
  if (!Number.isInteger(value) || value < 0 || value > max) fail(`Invalid ${label}`);
  return value;
}
function bytes(value) {
  if (!Buffer.isBuffer(value) && !(value instanceof Uint8Array)) fail('Expected a byte buffer');
  return Buffer.from(value);
}

// This is the original augmented CRC recurrence, NOT the common direct CCITT variant.
function crc16(data) {
  let crc = 0;
  for (const byte of bytes(data)) {
    let high = crc & 0xff00;
    for (let bit = 0; bit < 8; bit++) high = ((high << 1) ^ ((high & 0x8000) ? 0x1021 : 0)) & 0xffff;
    crc = (((crc & 0xff) << 8) ^ high ^ byte) & 0xffff;
  }
  return crc;
}

function encodeFrame({ payload = Buffer.alloc(0), sequence = 0, packet = 0, flags = 0x13, credits } = {}) {
  payload = bytes(payload);
  uint(sequence, 0xffff, 'sequence');
  uint(packet, 0xffff, 'packet number');
  uint(flags, 0x7f, 'frame flags');
  if (credits !== undefined) flags |= FLAGS.CREDITS;
  const headerBytes = (flags & FLAGS.CREDITS) ? 14 : 10;
  const crcBytes = (flags & FLAGS.CRC) && payload.length ? 2 : 0;
  const totalBytes = headerBytes + payload.length + crcBytes;
  if (totalBytes > 0xffff) fail('Frame exceeds the 16-bit wire length');
  const result = Buffer.alloc(totalBytes);
  result[0] = 0xa5;
  result[1] = flags;
  result.writeUInt16LE(totalBytes, 2);
  result.writeUInt16LE(sequence, 4);
  result.writeUInt16LE(packet, 6);
  if (headerBytes === 14) result.writeUInt32LE(uint(credits === undefined ? 0 : credits, 0xffffffff, 'credits'), 8);
  result[headerBytes - 2] = 0xe4;
  let sum = 0;
  for (let i = 0; i < headerBytes - 1; i++) sum += result[i];
  result[headerBytes - 1] = (~sum) & 0xff;
  payload.copy(result, headerBytes);
  if (crcBytes) result.writeUInt16LE(crc16(payload), totalBytes - 2);
  return result;
}

function createFrameDecoder({ maxFrameBytes = 0xffff } = {}) {
  uint(maxFrameBytes, 0xffff, 'frame limit');
  if (maxFrameBytes < 10) fail('Frame limit is too small');
  let pending = Buffer.alloc(0);
  return {
    push(chunk) {
      chunk = bytes(chunk);
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      const frames = [];
      while (pending.length >= 2) {
        if (pending[0] !== 0xa5 || (pending[1] & 0x80)) fail('Invalid ZBC2 frame prefix');
        const flags = pending[1];
        const headerBytes = (flags & FLAGS.CREDITS) ? 14 : 10;
        if (pending.length < 4) break;
        const totalBytes = pending.readUInt16LE(2);
        if (totalBytes < headerBytes || totalBytes > maxFrameBytes) fail('Invalid ZBC2 frame length');
        if (pending.length < headerBytes) break;
        if (pending[headerBytes - 2] !== 0xe4) fail('Invalid ZBC2 header marker');
        let sum = 0;
        for (let i = 0; i < headerBytes; i++) sum += pending[i];
        // Protocol >=4 omits the header checksum on frames without the CRC flag.
        if ((sum & 0xff) !== 0xff && ((flags & FLAGS.CRC) || pending[headerBytes - 1] !== 0)) {
          fail('ZBC2 header checksum mismatch');
        }
        if (pending.length < totalBytes) break;
        const hasCrc = Boolean(flags & FLAGS.CRC) && totalBytes > headerBytes;
        if (hasCrc && totalBytes < headerBytes + 2) fail('Missing ZBC2 payload CRC');
        const payloadEnd = totalBytes - (hasCrc ? 2 : 0);
        const payload = Buffer.from(pending.subarray(headerBytes, payloadEnd));
        if (hasCrc && pending.readUInt16LE(payloadEnd) !== crc16(payload)) fail('ZBC2 payload CRC mismatch');
        const frame = { flags, sequence: pending.readUInt16LE(4), packet: pending.readUInt16LE(6), payload,
          crcValid: true, byteLength: totalBytes };
        if (flags & FLAGS.CREDITS) frame.credits = pending.readUInt32LE(8);
        frames.push(frame);
        pending = pending.subarray(totalBytes);
      }
      if (pending.length > maxFrameBytes) fail('ZBC2 receive buffer limit exceeded');
      return frames;
    },
    finish() { if (pending.length) fail('Truncated ZBC2 frame'); },
  };
}

function encodeAck(frame, { protocolVersion = 2, negative = false } = {}) {
  let flags = frame.flags | (negative ? FLAGS.NAK : FLAGS.ACK);
  flags &= ~(negative ? FLAGS.ACK : FLAGS.NAK);
  if (protocolVersion < 4) flags &= ~FLAGS.CRC;
  let credits;
  if (frame.credits !== undefined) credits = ((frame.credits << 16) | (frame.credits >>> 16)) >>> 0;
  return encodeFrame({ flags, sequence: frame.sequence, packet: frame.packet, credits });
}

function encodeMessage(type, body = Buffer.alloc(0)) {
  uint(type, 0xffff, 'message type');
  body = bytes(body);
  const result = Buffer.alloc(6 + body.length);
  result.writeUInt16LE(type, 0);
  result.writeUInt32LE(result.length, 2);
  body.copy(result, 6);
  return result;
}

function decodeMessage(data) {
  data = bytes(data);
  if (data.length < 6 || data.readUInt32LE(2) !== data.length) fail('Invalid ZBC2 message length');
  return { type: data.readUInt16LE(0), body: data.subarray(6) };
}

function encodeInformationRequest(tags = [1, 7]) {
  if (!Array.isArray(tags) || tags.length > 0xffff) fail('Invalid information tags');
  const body = Buffer.alloc(2 + tags.length * 2);
  body.writeUInt16LE(tags.length);
  tags.forEach((tag, index) => body.writeUInt16LE(uint(tag, 0xffff, 'information tag'), 2 + index * 2));
  return encodeMessage(MESSAGE.INFORMATION_REQUEST, body);
}

function decodeInformationResponse(data) {
  const { type, body } = decodeMessage(data);
  if (type !== MESSAGE.INFORMATION_RESPONSE || body.length < 2) fail('Expected an information response');
  const count = body.readUInt16LE(0);
  const result = { tags: [], protocolVersion: 2, capabilityFlags: 0 };
  let offset = 2;
  for (let i = 0; i < count; i++) {
    if (offset + 4 > body.length) fail('Truncated information tag');
    const tag = body.readUInt16LE(offset);
    const length = body.readUInt16LE(offset + 2);
    if (length < 4 || offset + length > body.length) fail('Invalid information tag length');
    const value = Buffer.from(body.subarray(offset + 4, offset + length));
    result.tags.push({ tag, value });
    if (tag === 7) {
      if (length !== 10) fail('Invalid communications version tag');
      result.protocolVersion = value.readUInt16LE(0);
      result.capabilityFlags = value.readUInt32LE(2);
    }
    offset += length;
  }
  if (offset !== body.length) fail('Unexpected data after information tags');
  return result;
}

function encodeXmlMessage(xml, { unicode = false, response = false } = {}) {
  if (typeof xml !== 'string' || xml.includes('\0')) fail('Invalid XML string');
  // Byte XML is Windows-ACP on the original app. Numeric XML entities preserve
  // non-ASCII characters without depending on the printer/host active code page.
  const wireXml = unicode ? xml : xml.replace(/[^\x00-\x7f]/gu, character => `&#${character.codePointAt(0)};`);
  const value = Buffer.from(wireXml, unicode ? 'utf16le' : 'ascii');
  const padding = value.length ? 2 - (value.length & 1) : 0;
  const valueLength = value.length + padding;
  const lengthBytes = unicode ? 4 : 2;
  if (!unicode && valueLength > 0xffff) fail('Byte XML exceeds the 16-bit string length');
  const body = Buffer.alloc(lengthBytes + valueLength);
  if (unicode) body.writeUInt32LE(valueLength); else body.writeUInt16LE(valueLength);
  value.copy(body, lengthBytes);
  return encodeMessage(unicode ? (response ? MESSAGE.UNICODE_XML_RESPONSE : MESSAGE.UNICODE_XML_REQUEST)
    : (response ? MESSAGE.XML_RESPONSE : MESSAGE.XML_REQUEST), body);
}

function decodeXmlMessage(data, { legacyEncoding = 'windows-1251' } = {}) {
  const { type, body } = decodeMessage(data);
  const unicode = type === MESSAGE.UNICODE_XML_REQUEST || type === MESSAGE.UNICODE_XML_RESPONSE;
  if (!unicode && type !== MESSAGE.XML_REQUEST && type !== MESSAGE.XML_RESPONSE) fail('Expected an XML message');
  const lengthBytes = unicode ? 4 : 2;
  if (body.length < lengthBytes) fail('Missing XML string length');
  const length = unicode ? body.readUInt32LE(0) : body.readUInt16LE(0);
  if (length !== body.length - lengthBytes || (unicode && (length & 1))) fail('Invalid XML string length');
  const value = body.subarray(lengthBytes);
  if (length && (unicode ? value.readUInt16LE(length - 2) !== 0 : value[length - 1] !== 0)) {
    fail('Missing XML string terminator');
  }
  // A byte message is CP_ACP on the original DLL even when the wide XML BSTR
  // still declares UTF-16. The XML declaration does not describe the wire bytes.
  const text = unicode ? value.toString('utf16le')
    : new TextDecoder(legacyEncoding, { fatal: true }).decode(value);
  return text.replace(/\0+$/, '');
}

// One assembler can handle replies interleaved with asynchronous notifications.
// push returns { sequence, flags, payload } for a complete message, otherwise null.
function createMessageAssembler({ maxMessageBytes = 16 * 1024 * 1024, maxPendingMessages = 8 } = {}) {
  const active = new Map();
  return {
    push(frame) {
      if (frame.flags & (FLAGS.ACK | FLAGS.NAK)) return null;
      const key = `${frame.sequence}:${Boolean(frame.flags & FLAGS.ASYNC)}`;
      let entry = active.get(key);
      if (frame.flags & FLAGS.FIRST) {
        if (frame.packet !== 0) fail('First ZBC2 fragment has a nonzero packet number');
        if (entry && entry.lastPacket === 0 && entry.lastPayload.equals(frame.payload)) return null;
        if (entry) fail('Conflicting first ZBC2 fragment');
        if (active.size >= maxPendingMessages) fail('Too many pending ZBC2 messages');
        entry = { chunks: [], length: 0, nextPacket: 0, flags: frame.flags, lastPacket: -1, lastPayload: null };
        active.set(key, entry);
      }
      if (!entry) fail('ZBC2 fragment arrived before the first packet');
      if (frame.packet === entry.lastPacket && entry.lastPayload.equals(frame.payload)) return null;
      if (frame.packet !== entry.nextPacket) fail('ZBC2 fragment is out of order');
      entry.length += frame.payload.length;
      if (entry.length > maxMessageBytes) { active.delete(key); fail('ZBC2 message limit exceeded'); }
      entry.chunks.push(bytes(frame.payload));
      entry.lastPacket = frame.packet;
      entry.lastPayload = bytes(frame.payload);
      entry.nextPacket = (frame.packet + 1) & 0xffff;
      if (!(frame.flags & FLAGS.LAST)) return null;
      active.delete(key);
      const payload = Buffer.concat(entry.chunks, entry.length);
      decodeMessage(payload);
      return { sequence: frame.sequence, flags: entry.flags | FLAGS.LAST, payload };
    },
    finish() { if (active.size) fail('Truncated ZBC2 message'); },
  };
}

module.exports = { MESSAGE, FLAGS, crc16, encodeFrame, createFrameDecoder, encodeAck, encodeMessage,
  decodeMessage, encodeInformationRequest, decodeInformationResponse, encodeXmlMessage, decodeXmlMessage,
  createMessageAssembler };
