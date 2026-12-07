const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');

const MAX_XML_BYTES = 8 * 1024 * 1024;
const MAX_RECORDS = 400;
const MAX_TOTAL_BYTES = 128 * 1024 * 1024;
const REASONS = new Set(['manual', 'send', 'replace']);
function validId(id) {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid version identifier.');
  return id;
}
function shortText(value, max) {
  if (typeof value !== 'string' || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) throw new Error('Invalid version metadata.');
  return value;
}
function createTemplateVersionStore(directory) {
  let pending = Promise.resolve();
  const catalog = path.join(directory, 'index.json');
  async function index() {
    try {
      const records = JSON.parse(await fs.readFile(catalog, 'utf8'));
      if (!Array.isArray(records) || records.length > MAX_RECORDS || records.some(r => !r || !/^[a-f0-9-]{36}$/.test(r.id) || typeof r.name !== 'string' || !Number.isFinite(r.bytes))) throw new Error('Invalid version index.');
      return records;
    } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  }
  async function writeIndex(records) {
    await fs.mkdir(directory, { recursive: true });
    const temp = path.join(directory, `index-${randomUUID()}.tmp`);
    try { await fs.writeFile(temp, JSON.stringify(records), { flag: 'wx' }); await fs.rename(temp, catalog); }
    finally { await fs.unlink(temp).catch(() => {}); }
  }
  function serial(action) {
    const result = pending.then(action); pending = result.catch(() => {}); return result;
  }
  return {
    list: () => serial(index),
    get: id => serial(async () => {
      validId(id); const record = (await index()).find(r => r.id === id);
      if (!record) throw new Error('Version not found.');
      const xml = await fs.readFile(path.join(directory, id + '.xml'), 'utf8');
      if (Buffer.byteLength(xml) !== record.bytes || createHash('sha256').update(xml).digest('hex') !== record.sha256) throw new Error('Version integrity check failed.');
      return { ...record, xml };
    }),
    save: request => serial(async () => {
      if (!request || typeof request.xml !== 'string' || !request.xml.trim() || Buffer.byteLength(request.xml) > MAX_XML_BYTES) throw new Error('Invalid version contents.');
      const name = shortText(request.name, 260), label = shortText(request.label ?? '', 100);
      if (!REASONS.has(request.reason)) throw new Error('Invalid version reason.');
      let endpoint;
      if (request.endpoint) {
        const host = shortText(request.endpoint.host, 100), port = request.endpoint.port;
        if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid endpoint.');
        endpoint = { host, port };
      }
      const records = await index(), bytes = Buffer.byteLength(request.xml);
      const sha256 = createHash('sha256').update(request.xml).digest('hex');
      const same = records.find(r => r.sha256 === sha256 && r.name === name && r.reason === request.reason && r.label === label && JSON.stringify(r.endpoint) === JSON.stringify(endpoint));
      if (same) return same;
      if (records.length >= MAX_RECORDS || records.reduce((sum, r) => sum + r.bytes, bytes) > MAX_TOTAL_BYTES) throw new Error('Version storage is full.');
      const record = { id: randomUUID(), name, label, reason: request.reason, endpoint, createdAt: new Date().toISOString(), bytes, sha256 };
      await fs.mkdir(directory, { recursive: true });
      const file = path.join(directory, record.id + '.xml');
      await fs.writeFile(file, request.xml, { flag: 'wx' });
      try { await writeIndex([record, ...records]); }
      catch (error) { await fs.unlink(file).catch(() => {}); throw error; }
      return record;
    }),
    rename: request => serial(async () => {
      validId(request?.id); const label = shortText(request.label, 100);
      const records = await index(), record = records.find(r => r.id === request.id);
      if (!record) throw new Error('Version not found.');
      record.label = label; await writeIndex(records); return record;
    }),
    remove: id => serial(async () => {
      validId(id); const records = await index();
      await writeIndex(records.filter(r => r.id !== id));
      await fs.unlink(path.join(directory, id + '.xml')).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }),
  };
}
module.exports = { createTemplateVersionStore };
