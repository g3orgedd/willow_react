'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { decodeText, jobName, validateCiff } = require('./printer-files.cjs');
const { parseXml, escapeXml } = require('./printer-xml.cjs');

const MAX_FILES = 1000;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_BATCH_BYTES = 64 * 1024 * 1024;
const MAX_CHANGES = 2000;

const children = (node, tag) => node?.children.filter(child => child.tag === tag) ?? [];
function child(node, tag) {
  const matches = children(node, tag);
  return matches.length === 1 ? matches[0] : undefined;
}

function fileName(name) {
  try { return jobName(name); } catch { return ''; }
}

async function readSource(root, name) {
  const source = path.join(root, name);
  const expected = await fs.lstat(source);
  if (!expected.isFile() || expected.size < 1 || expected.size > MAX_FILE_BYTES ||
      await fs.realpath(source) !== source) throw new Error('LIBRARY_READ');
  const handle = await fs.open(source, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.dev !== expected.dev || stat.ino !== expected.ino || stat.size !== expected.size) throw new Error('LIBRARY_READ');
    const data = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < data.length) {
      const { bytesRead } = await handle.read(data, offset, data.length - offset, offset);
      if (!bytesRead) throw new Error('LIBRARY_READ');
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (after.mtimeMs !== stat.mtimeMs || after.size !== stat.size) throw new Error('LIBRARY_READ');
    return decodeText(data);
  } finally { await handle.close(); }
}

function metadata(xml) {
  const root = parseXml(xml, 'ImageDesign');
  const header = child(root, 'Header');
  const dimensions = child(children(root, 'SubImage')[0], 'SubHeader');
  if (!header || !dimensions) throw new Error('LIBRARY_READ');
  const size = axis => {
    const value = (child(dimensions, `MaxImage${axis}`) ?? child(dimensions, `Image${axis}`))?.text.trim() ?? '';
    return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) / 100 : null;
  };
  return { model: (header.attrs.DesignedFor ?? '').replace(/\s*-\s*(Continuous|Intermittent)$/i, '').slice(0, 160), width: size('Width'), height: size('Height') };
}

function validSearchText(value) {
  return typeof value === 'string' && value.length <= 256 && !/[\u0000-\u001f\ud800-\udfff\ufffe\uffff]/u.test(value);
}

function replaceFixedText(xml, find, replacement) {
  if (!find || !validSearchText(find) || !validSearchText(replacement)) throw new Error('LIBRARY_VALUE');
  const ranges = new WeakMap();
  const root = parseXml(xml, 'ImageDesign', ranges);
  const edits = [], changes = [];

  function textEdit(node, value) {
    const range = ranges.get(node);
    if (!range || node.children.length) return null;
    const previous = xml.slice(range.start, range.end);
    if (previous.startsWith('<![CDATA[') && previous.indexOf(']]>') === previous.length - 3) {
      return { ...range, text: `<![CDATA[${value.replaceAll(']]>', ']]]]><![CDATA[>')}]]>` };
    }
    return previous.includes('<') ? null : { ...range, text: escapeXml(value) };
  }

  for (const [index, image] of children(root, 'SubImage').entries()) {
    // Do not leave a linked field's stored calculated data stale.
    const referenced = new Set();
    const pending = [...image.children];
    while (pending.length) {
      const node = pending.pop();
      if (node.attrs.SrcFieldName) referenced.add(node.attrs.SrcFieldName);
      pending.push(...node.children);
    }
    for (const field of children(image, 'Field')) {
      const name = field.attrs.Name;
      if (!name || referenced.has(name) || child(field, 'FldType')?.text.trim() !== 'FixedText') continue;
      const data = child(field, 'Data');
      const object = child(data, 'Object');
      const source = child(object, 'Default');
      if (!source || child(object, 'DataType')?.text.trim() !== '0' || object.attrs.Static === '0' ||
          object.children.some(node => ['VarText', 'SrcField', 'SrcData', 'FixedLen', 'Encryption'].includes(node.tag)) ||
          !source.text.includes(find)) continue;
      if (source.text.length > 4096) throw new Error('LIBRARY_LIMIT');
      const after = source.text.replaceAll(find, () => replacement);
      if (after === source.text) continue;
      const max = child(object, 'MaxNoOfChars')?.text.trim() ?? '';
      if (after.length > 4096 || (/^[1-9]\d*$/.test(max) && after.length > Number(max))) throw new Error('LIBRARY_LENGTH');
      const defaults = textEdit(source, after);
      const calculatedNodes = children(field, 'CalcData');
      const calculated = calculatedNodes[0];
      if (!defaults || calculatedNodes.length !== 1 || calculated.text !== source.text) continue;
      const computed = textEdit(calculated, after);
      if (!computed) continue;
      edits.push(defaults, computed);
      changes.push({ field: name, image: index + 1, before: source.text, after });
      if (changes.length > MAX_CHANGES) throw new Error('LIBRARY_LIMIT');
    }
  }
  if (!edits.length) return { xml, changes };
  const parts = [];
  let position = 0;
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    parts.push(xml.slice(position, edit.start), edit.text);
    position = edit.end;
  }
  parts.push(xml.slice(position));
  return { xml: parts.join(''), changes };
}

function encodeCiff(xml) {
  const declaration = /^(\s*<\?xml\s[^?]*?\?>)/i.exec(xml);
  const output = declaration
    ? declaration[0].replace(/(encoding\s*=\s*['"])[^'"]+/i, '$1UTF-16') + xml.slice(declaration[0].length)
    : '<?xml version="1.0" encoding="UTF-16"?>\r\n' + xml;
  const data = Buffer.from('\uFEFF' + output.replace(/^\uFEFF/, ''), 'utf16le');
  validateCiff(data);
  return data;
}

function patchVersionInfo(xml, token) {
  if (typeof token !== 'string' || token.length < 72 || token.length > 2000 || token.length % 9 || !/^[0-9A-Za-z!_]+$/.test(token)) throw new Error('LIBRARY_VALUE');
  const ranges = new WeakMap();
  const root = parseXml(xml, 'ImageDesign', ranges);
  const header = child(root, 'Header');
  const elements = children(header, 'ClStVersionInfo');
  if (!header || elements.length > 1 || elements[0]?.children.length) throw new Error('LIBRARY_VALUE');
  const existing = elements[0];
  const range = ranges.get(existing ?? header);
  if (!range) throw new Error('LIBRARY_VALUE');
  return existing ? xml.slice(0, range.start) + token + xml.slice(range.end) :
    xml.slice(0, range.start) + `<ClStVersionInfo>${token}</ClStVersionInfo>` + xml.slice(range.start);
}

function createTemplateLibrary(pickFolder) {
  let directory, plan, working = false;
  async function exclusive(operation) {
    if (working) throw new Error('LIBRARY_BUSY');
    working = true;
    try { return await operation(); } finally { working = false; }
  }

  function getDirectory(id) {
    if (!directory || directory.id !== id) throw new Error('LIBRARY_FOLDER');
    return directory;
  }

  return {
    choose: () => exclusive(async () => {
      const selected = await pickFolder();
      if (!selected) return null;
      const root = await fs.realpath(selected);
      const entries = [];
      const stream = await fs.opendir(root);
      for await (const entry of stream) {
        if (!entry.isFile() || !fileName(entry.name)) continue;
        entries.push(entry.name);
        if (entries.length > MAX_FILES) throw new Error('LIBRARY_LIMIT');
      }
      entries.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
      const id = randomUUID();
      const files = [];
      for (const name of entries) {
        try { files.push({ name, ...metadata(await readSource(root, name)) }); }
        catch { files.push({ name, model: '', width: null, height: null, unreadable: true }); }
      }
      directory = { id, root, names: new Set(entries) };
      plan = undefined;
      return { id, path: root, files };
    }),

    async read({ id, name, previewId } = {}) {
      const folder = getDirectory(id);
      if (!folder.names.has(name)) throw new Error('LIBRARY_READ');
      if (previewId) {
        if (previewId !== plan?.id) throw new Error('LIBRARY_PREVIEW');
        const result = plan.outputs.get(name);
        if (result) return decodeText(result);
      }
      const xml = await readSource(folder.root, name);
      metadata(xml);
      return xml;
    },

    preview: ({ id, names, find, replacement } = {}) => exclusive(async () => {
      const folder = getDirectory(id);
      if (!Array.isArray(names) || !names.length || names.length > MAX_FILES || new Set(names).size !== names.length ||
          names.some(name => !folder.names.has(name)) || !find || !validSearchText(find) || !validSearchText(replacement)) throw new Error('LIBRARY_VALUE');
      plan = undefined;
      const outputs = new Map(), changes = [], skipped = [];
      let bytes = 0, count = 0;
      for (const name of names) {
        let result, data;
        try {
          result = replaceFixedText(await readSource(folder.root, name), find, replacement);
          if (!result.changes.length) continue;
          data = encodeCiff(result.xml);
        } catch (error) {
          skipped.push({ name, reason: error.message === 'LIBRARY_LENGTH' ? 'length' : 'invalid' });
          continue;
        }
        bytes += data.length; count += result.changes.length;
        if (bytes > MAX_BATCH_BYTES || count > MAX_CHANGES) throw new Error('LIBRARY_LIMIT');
        outputs.set(name, data);
        changes.push({ name, fields: result.changes });
      }
      plan = { id: randomUUID(), outputs, finalized: false };
      return { id: plan.id, changes, skipped };
    }),

    finalize: ({ id, versions } = {}) => exclusive(async () => {
      if (!plan || plan.id !== id || plan.finalized || !Array.isArray(versions) || versions.length > plan.outputs.size) throw new Error('LIBRARY_PREVIEW');
      const outputs = new Map(), skipped = [];
      const seen = new Set();
      for (const { name, token } of versions) {
        if (!plan.outputs.has(name) || seen.has(name)) throw new Error('LIBRARY_PREVIEW');
        seen.add(name);
        try { outputs.set(name, encodeCiff(patchVersionInfo(decodeText(plan.outputs.get(name)), token))); }
        catch { skipped.push(name); }
      }
      plan = { id, outputs, finalized: true };
      return skipped;
    }),

    save: (id) => exclusive(async () => {
      if (!plan || plan.id !== id || !plan.finalized || !plan.outputs.size) throw new Error('LIBRARY_PREVIEW');
      const selected = await pickFolder();
      if (!selected) return null;
      const root = await fs.realpath(selected);
      const destination = await fs.mkdtemp(path.join(root, 'Glyph Studio-'));
      const created = [];
      try {
        for (const [name, data] of plan.outputs) {
          const file = path.join(destination, name);
          const handle = await fs.open(file, 'wx');
          created.push(file);
          try { await handle.writeFile(data); } finally { await handle.close(); }
        }
      } catch (error) {
        await Promise.allSettled(created.map(file => fs.unlink(file)));
        await fs.rmdir(destination).catch(() => {});
        throw error;
      }
      return { path: destination, count: plan.outputs.size };
    }),
  };
}

module.exports = { createTemplateLibrary, replaceFixedText };
