'use strict';

// Native FRQ/FRU and FTX/FTU formats, verified against original ZBC2.dll.
// See research/printer-jobs-20261102/README.md and native localhost captures.
const { encodeMessage, decodeMessage } = require('./printer-protocol.cjs');
const { parseXml } = require('./printer-xml.cjs');
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const FILE_REPLIES = [0x5004, 0x5033, 0x5005];

function jobName(name) {
  if (typeof name !== 'string' || name.length > 240 || !name.trim() || name !== name.trim() ||
      /[\x00-\x1f\x7f\\/:*?"<>|]/.test(name) || !/\.ciff$/i.test(name) || /[. ]$/.test(name) ||
      /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name)) {
    throw new Error('Use a CIFF filename without folders or special characters.');
  }
  return name;
}

function wireString(value, unicode) {
  if (typeof value !== 'string' || value.includes('\0')) throw new Error('Invalid printer filename.');
  // Protocol <4 uses the Windows ANSI code page, not UTF-8. Keep ASCII exact
  // and map CP1251 explicitly; reject characters that cannot round-trip.
  let bytes;
  if (unicode) bytes = Buffer.from(value, 'utf16le');
  else {
    const decoder = new TextDecoder('windows-1251');
    const alphabet = decoder.decode(Uint8Array.from({ length: 256 }, (_, i) => i));
    bytes = Buffer.from(Array.from(value, c => {
      const index = alphabet.indexOf(c);
      if (index < 0) throw new Error('This printer protocol cannot represent the filename. Use an ASCII name.');
      return index;
    }));
  }
  const size = bytes.length ? bytes.length + 2 - (bytes.length & 1) : 0;
  if (!unicode && size > 65535) throw new Error('Printer filename is too long.');
  const result = Buffer.alloc((unicode ? 4 : 2) + size);
  if (unicode) result.writeUInt32LE(size); else result.writeUInt16LE(size);
  bytes.copy(result, unicode ? 4 : 2);
  return result;
}

function readString(body, offset, unicode) {
  const width = unicode ? 4 : 2;
  if (offset + width > body.length) throw new Error('Truncated printer filename.');
  const length = unicode ? body.readUInt32LE(offset) : body.readUInt16LE(offset);
  const end = offset + width + length;
  if (end > body.length || length > 65536 || (unicode && length % 2) ||
      (length && (unicode ? length < 2 || body.readUInt16LE(end - 2) !== 0 : body[end - 1] !== 0))) {
    throw new Error('Invalid printer filename length or terminator.');
  }
  const bytes = body.subarray(offset + width, end);
  const value = (unicode ? bytes.toString('utf16le') : new TextDecoder('windows-1251').decode(bytes)).replace(/\0+$/, '');
  if (value.includes('\0')) throw new Error('Invalid printer filename.');
  return { value, end };
}

function encodeFileRequest({ fileType = 1, name = '', flags = 0, directory }, protocolVersion) {
  const unicode = protocolVersion >= 4;
  const type = Buffer.alloc(2); type.writeUInt16LE(fileType);
  const options = Buffer.alloc(4); options.writeUInt32LE(flags);
  return encodeMessage(unicode ? 0x5032 : 0x5003, Buffer.concat([
    type, wireString(name, unicode), options,
    ...(directory === undefined ? [] : [wireString(directory, unicode)]),
  ]));
}

function encodeDeleteJob(name, protocolVersion) {
  const type = Buffer.alloc(2); type.writeUInt16LE(1);
  return encodeMessage(protocolVersion >= 4 ? 0x5031 : 0x500b,
    Buffer.concat([type, wireString(jobName(name), protocolVersion >= 4)]));
}

function encodeFileTransfer(name, data, protocolVersion, fileType = 1) {
  data = Buffer.from(data);
  if (!data.length || data.length > MAX_FILE_BYTES) throw new Error('CIFF files must be between 1 byte and 8 MiB.');
  const header = Buffer.alloc(6); header.writeUInt16LE(fileType); header.writeUInt32LE(data.length, 2);
  return encodeMessage(protocolVersion >= 4 ? 0x5033 : 0x5004, Buffer.concat([
    header, wireString(name, protocolVersion >= 4), data,
    ...(protocolVersion >= 4 && data.length % 2 ? [Buffer.alloc(1)] : []),
  ]));
}

function decodeFileTransfer(message, { fileType, name } = {}) {
  const { type, body } = decodeMessage(message);
  if (type === 0x5005) throw new Error('The printer could not provide or store this file' + (body.length >= 2 ? ` (code ${body.readUInt16LE(0)})` : '') + '.');
  if (![0x5004, 0x5033].includes(type) || body.length < 8) throw new Error('Expected a printer file response.');
  const actualType = body.readUInt16LE(0), size = body.readUInt32LE(2);
  const filename = readString(body, 6, type === 0x5033);
  const padding = body.length - filename.end - size;
  if (!size || size > MAX_FILE_BYTES || padding < 0 || padding > 1 ||
      (padding && (type !== 0x5033 || size % 2 !== 1 || body.at(-1) !== 0))) throw new Error('Invalid printer file size.');
  if (fileType !== undefined && fileType !== actualType) throw new Error('The printer returned a different file type.');
  if (name !== undefined && filename.value.toLowerCase() !== name.toLowerCase()) throw new Error('The printer returned a different filename.');
  return { fileType: actualType, name: filename.value, data: Buffer.from(body.subarray(filename.end, filename.end + size)) };
}

function decodeText(data) {
  data = Buffer.from(data);
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le', { fatal: true }).decode(data);
  if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be', { fatal: true }).decode(data);
  if (data[0] === 0x3c && data[1] === 0) return new TextDecoder('utf-16le', { fatal: true }).decode(data);
  if (data[0] === 0 && data[1] === 0x3c) return new TextDecoder('utf-16be', { fatal: true }).decode(data);
  const declaration = data.subarray(0, 200).toString('ascii');
  const encoding = /encoding\s*=\s*["']([^"']+)/i.exec(declaration)?.[1] || 'utf-8';
  if (!/^(?:utf-8|utf8|windows-1251|cp1251|windows-1252|iso-8859-1)$/i.test(encoding)) throw new Error('Unsupported CIFF text encoding.');
  return new TextDecoder(encoding, { fatal: true }).decode(data);
}

function parseCiff(data) {
  if (!data.length || data.length > MAX_FILE_BYTES) throw new Error('CIFF files must be between 1 byte and 8 MiB.');
  const text = decodeText(data);
  const root = parseXml(text, 'ImageDesign');
  if (!root.children.some(node => node.tag === 'Header') || !root.children.some(node => node.tag === 'SubImage')) {
    throw new Error('The file does not contain a CIFF template.');
  }
  return { text, root };
}

function validateCiff(data) {
  return parseCiff(data).text;
}

function compareCiffReadback(expected, actual) {
  const left = parseCiff(expected).root, right = parseCiff(actual).root;
  if (Buffer.from(expected).equals(Buffer.from(actual))) return { matches: true, normalized: false };

  // Real 16x16_31.ciff readback from the printer on 2026-11-02 proves these
  // particular serialization differences. Keep every printing value, child
  // order and unknown extension; do not accept arbitrary "valid CIFF" instead.
  function canonical(root) {
    const singleImage = root.children.filter(node => node.tag === 'SubImage').length === 1;
    let mixedContent = false;
    function visit(node, parentPath, parent, preserveSpace = false) {
      const path = parentPath + '/' + node.tag;
      const attrs = { ...node.attrs };
      const leaf = node.children.length === 0 && Object.keys(attrs).length === 0;
      if (leaf && parentPath === '/ImageDesign/Header' &&
          (node.tag === 'ClStVersionInfo' || (node.tag === 'LastDownloaded' && /^\d+(?:\.\d+)?$/.test(node.text)))) return null;
      if (leaf && path === '/ImageDesign/SubImage/Field/LoggedField' && node.text === '') return null;
      if (path === '/ImageDesign/SubImage' && singleImage && attrs.ImageReference === '1') delete attrs.ImageReference;
      if (path === '/ImageDesign/SubImage/SubHeader' && attrs.FormatName === 'Default' && attrs.PrinterFormatName === 'Default') delete attrs.FormatName;
      if (leaf && path === '/ImageDesign/SubImage/SubHeader/XRes' && parent.attrs.PrinterFormatName === 'Default' &&
          /^0\.120*$/.test(node.text)) return null;
      if (path === '/ImageDesign/SubImage/Field/Data/Object' && attrs.Reference === '') delete attrs.Reference;
      preserveSpace = attrs['xml:space'] === 'preserve' || (attrs['xml:space'] !== 'default' && preserveSpace);
      if (node.children.length && node.text.trim()) mixedContent = true;
      const text = !preserveSpace && node.children.length && !node.text.trim() ? '' : node.text;
      const attributes = Object.keys(attrs).sort().map(key => [key, attrs[key]]);
      return [node.tag, attributes, text, node.children.map(child => visit(child, path, node, preserveSpace)).filter(child => child !== null)];
    }
    const tree = visit(root, '', null);
    // The limited CIFF XML reader does not retain mixed-content positions.
    // Never infer equivalence for that case after the bytes have changed.
    return mixedContent ? null : JSON.stringify(tree);
  }
  const a = canonical(left), b = canonical(right);
  const matches = a !== null && b !== null && a === b;
  return { matches, normalized: matches };
}

function parseJobListing(data) {
  const root = parseXml(decodeText(data), 'Folder');
  const jobs = [], seen = new Set();
  function visit(node, depth) {
    for (const child of node.children) {
      if (child.tag === 'Folder') {
        // Jobs live in the root Jobs folder; nested folders are not flattened.
        if (depth === 0 && child.attrs.Name === 'Jobs') visit(child, depth + 1);
      } else if (child.tag === 'File' && /\.ciff$/i.test(child.attrs.Name || '')) {
        const name = jobName(child.attrs.Name), key = name.toLowerCase();
        if (seen.has(key)) throw new Error('Duplicate filename in printer directory.');
        seen.add(key);
        const size = /^\d+$/.test(child.attrs.Size || '') ? Number(child.attrs.Size) : null;
        if (size !== null && !Number.isSafeInteger(size)) throw new Error('Invalid printer directory size.');
        jobs.push({ name, size });
      }
    }
  }
  visit(root, 0);
  return jobs;
}

module.exports = { MAX_FILE_BYTES, FILE_REPLIES, jobName, wireString, readString,
  encodeFileRequest, encodeDeleteJob, encodeFileTransfer, decodeFileTransfer, decodeText, validateCiff, compareCiffReadback, parseJobListing };
