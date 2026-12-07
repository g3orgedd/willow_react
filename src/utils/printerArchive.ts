export type ArchiveFile = { name: string; data: Uint8Array };
export type PrinterArchive = {
  endpoint: { host: string; port: number }; createdAt: string;
  configuration?: string; jobs: ArchiveFile[];
};
const MAX_FILE = 8 * 1024 * 1024;
const MAX_TOTAL = 128 * 1024 * 1024;
const MAX_ENTRIES = 2048;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const badArchive = () => new Error('Invalid printer archive.');
// The synchronous Rust engine shares the same public API in browser and desktop.
const rust = () => (globalThis as typeof globalThis & { glyphRust?: { call(method: string, args: unknown): unknown } }).glyphRust;
function base64(data: Uint8Array): string {
  const chunks: string[] = [];
  for (let offset = 0; offset < data.length; offset += 0x8000) chunks.push(String.fromCharCode(...data.subarray(offset, offset + 0x8000)));
  return btoa(chunks.join(''));
}
function unbase64(data: string): Uint8Array {
  const binary = atob(data), bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
const portableFiles = (files: ArchiveFile[]) => files.map(file => ({ name: file.name, data: base64(file.data) }));
const nativeFiles = (files: { name: string; data: string }[]): ArchiveFile[] => files.map(file => ({ name: file.name, data: unbase64(file.data) }));
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let value = n; for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
export function archiveCrc32(data: Uint8Array): number {
  if (rust()) return rust()!.call('archive.crc32', { data: base64(data) }) as number;
  let value = 0xffffffff; for (const byte of data) value = crcTable[(value ^ byte) & 255] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}
export function validArchiveJobName(name: string): boolean {
  if (rust()) return rust()!.call('archive.validJobName', { name }) as boolean;
  return name.length <= 240 && /\.ciff$/i.test(name) && !/[\\/:*?"<>|\x00-\x1f]/.test(name) && name === name.trim() && !/^\./.test(name);
}
function validPath(name: string): boolean {
  return name === 'manifest.json' || name === 'configuration.xml' || (name.startsWith('jobs/') && validArchiveJobName(name.slice(5)));
}
function concat(parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let offset = 0; for (const part of parts) { result.set(part, offset); offset += part.length; } return result;
}
export function createStoredZip(files: ArchiveFile[]): Uint8Array {
  if (rust()) return unbase64(rust()!.call('archive.createStoredZip', { files: portableFiles(files) }) as string);
  if (!files.length || files.length > MAX_ENTRIES) throw badArchive();
  const local: Uint8Array[] = [], central: Uint8Array[] = [], names = new Set<string>(); let offset = 0, total = 0;
  for (const file of files) {
    const key = file.name.toLocaleLowerCase(); total += file.data.length;
    if (!validPath(file.name) || names.has(key) || file.data.length > MAX_FILE || total > MAX_TOTAL) throw badArchive();
    names.add(key);
    const name = encoder.encode(file.name), crc = archiveCrc32(file.data), header = new Uint8Array(30), view = new DataView(header.buffer);
    view.setUint32(0, 0x04034b50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x800, true);
    view.setUint32(14, crc, true); view.setUint32(18, file.data.length, true); view.setUint32(22, file.data.length, true); view.setUint16(26, name.length, true);
    local.push(header, name, file.data);
    const record = new Uint8Array(46), cv = new DataView(record.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x800, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, file.data.length, true); cv.setUint32(24, file.data.length, true); cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true);
    central.push(record, name); offset += header.length + name.length + file.data.length;
  }
  const directory = concat(central), end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true); ev.setUint32(12, directory.length, true); ev.setUint32(16, offset, true);
  return concat([...local, directory, end]);
}
export async function readPrinterZip(data: Uint8Array): Promise<ArchiveFile[]> {
  if (rust()) return nativeFiles(rust()!.call('archive.readZip', { data: base64(data) }) as { name: string; data: string }[]);
  if (data.length < 22 || data.length > MAX_TOTAL + 1024 * 1024) throw badArchive();
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength); let end = data.length - 22;
  while (end >= Math.max(0, data.length - 65557) && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50 || end + 22 + view.getUint16(end + 20, true) !== data.length) throw badArchive();
  const count = view.getUint16(end + 10, true), directorySize = view.getUint32(end + 12, true), directoryOffset = view.getUint32(end + 16, true);
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true) || count !== view.getUint16(end + 8, true) || !count || count > MAX_ENTRIES || directoryOffset + directorySize !== end) throw badArchive();
  const files: ArchiveFile[] = [], names = new Set<string>(); let cursor = directoryOffset, total = 0;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50) throw badArchive();
    const flags = view.getUint16(cursor + 8, true), method = view.getUint16(cursor + 10, true), crc = view.getUint32(cursor + 16, true);
    const compressed = view.getUint32(cursor + 20, true), size = view.getUint32(cursor + 24, true), nameLength = view.getUint16(cursor + 28, true);
    const extraLength = view.getUint16(cursor + 30, true), commentLength = view.getUint16(cursor + 32, true), start = view.getUint32(cursor + 42, true);
    total += size;
    if (flags & ~0x808 || ![0, 8].includes(method) || size > MAX_FILE || total > MAX_TOTAL || compressed > MAX_TOTAL || cursor + 46 + nameLength + extraLength + commentLength > end || start + 30 > directoryOffset) throw badArchive();
    const name = decoder.decode(data.slice(cursor + 46, cursor + 46 + nameLength)); const key = name.toLocaleLowerCase();
    if (!validPath(name) || names.has(key) || view.getUint16(cursor + 34, true)) throw badArchive(); names.add(key);
    if (view.getUint32(start, true) !== 0x04034b50 || view.getUint16(start + 6, true) !== flags || view.getUint16(start + 8, true) !== method) throw badArchive();
    const localNameLength = view.getUint16(start + 26, true), localExtra = view.getUint16(start + 28, true);
    if (decoder.decode(data.slice(start + 30, start + 30 + localNameLength)) !== name) throw badArchive();
    const payloadStart = start + 30 + localNameLength + localExtra;
    if (payloadStart + compressed > directoryOffset || !(flags & 8) && (view.getUint32(start + 14, true) !== crc || view.getUint32(start + 18, true) !== compressed || view.getUint32(start + 22, true) !== size)) throw badArchive();
    let payload: Uint8Array = data.slice(payloadStart, payloadStart + compressed);
    if (method === 8) {
      // Bound the decompressed stream before accumulating it (ZIP bomb protection).
      const stream = new Blob([new Uint8Array(payload)]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      const reader = stream.getReader(), parts: Uint8Array[] = []; let inflated = 0;
      try { for (;;) { const part = await reader.read(); if (part.done) break; inflated += part.value.length; if (inflated > size) throw badArchive(); parts.push(part.value); } }
      finally { await reader.cancel(); }
      payload = concat(parts);
    }
    if (payload.length !== size || archiveCrc32(payload) !== crc) throw badArchive();
    files.push({ name, data: payload }); cursor += 46 + nameLength + extraLength + commentLength;
  }
  if (cursor !== end) throw badArchive(); return files;
}
export async function sha256(data: Uint8Array): Promise<string> {
  if (rust()) return rust()!.call('archive.sha256', { data: base64(data) }) as string;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(data))), byte => byte.toString(16).padStart(2, '0')).join('');
}
export async function createPrinterArchive(archive: PrinterArchive): Promise<Uint8Array> {
  if (rust()) return unbase64(rust()!.call('archive.create', { ...archive, jobs: portableFiles(archive.jobs) }) as string);
  const jobs = archive.jobs.map(file => ({ name: 'jobs/' + file.name, data: file.data }));
  const contents = archive.configuration === undefined ? jobs : [{ name: 'configuration.xml', data: encoder.encode(archive.configuration) }, ...jobs];
  const manifest = { format: 'glyph-printer-backup', version: 1, endpoint: archive.endpoint, createdAt: archive.createdAt,
    files: await Promise.all(contents.map(async file => ({ name: file.name, size: file.data.length, sha256: await sha256(file.data) }))) };
  return createStoredZip([{ name: 'manifest.json', data: encoder.encode(JSON.stringify(manifest, null, 2)) }, ...contents]);
}
export async function parsePrinterArchive(data: Uint8Array): Promise<PrinterArchive> {
  if (rust()) {
    const result = rust()!.call('archive.parse', { data: base64(data) }) as Omit<PrinterArchive, 'jobs'> & { jobs: { name: string; data: string }[] };
    return { ...result, jobs: nativeFiles(result.jobs) };
  }
  const files = await readPrinterZip(data), manifestFile = files.find(file => file.name === 'manifest.json');
  if (!manifestFile || manifestFile.data.length > 1024 * 1024) throw badArchive();
  const manifest = JSON.parse(decoder.decode(manifestFile.data));
  if (manifest.format !== 'glyph-printer-backup' || manifest.version !== 1 || !Array.isArray(manifest.files) || manifest.files.length !== files.length - 1 ||
      typeof manifest.endpoint?.host !== 'string' || manifest.endpoint.host.length > 255 || !Number.isInteger(manifest.endpoint?.port) || manifest.endpoint.port < 1 || manifest.endpoint.port > 65535 || typeof manifest.createdAt !== 'string' || !Number.isFinite(Date.parse(manifest.createdAt))) throw badArchive();
  const checked = new Set<string>();
  for (const entry of manifest.files) {
    const file = files.find(file => file.name === entry.name);
    if (!file || checked.has(entry.name) || entry.name === 'manifest.json' || entry.size !== file.data.length || entry.sha256 !== await sha256(file.data)) throw badArchive();
    checked.add(entry.name);
  }
  const configurationFile = files.find(file => file.name === 'configuration.xml');
  return { endpoint: { host: manifest.endpoint.host, port: manifest.endpoint.port }, createdAt: manifest.createdAt,
    ...(configurationFile ? { configuration: decoder.decode(configurationFile.data) } : {}),
    jobs: files.filter(file => file.name.startsWith('jobs/')).map(file => ({ name: file.name.slice(5), data: file.data })) };
}
