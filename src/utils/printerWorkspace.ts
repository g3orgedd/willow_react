export type PrinterEndpoint = { host: string; port: number };
export type PrinterProfile = PrinterEndpoint & { id: string; name: string; webUrl: string };
export type PrinterActivity = {
  action: 'read' | 'apply' | 'list' | 'upload' | 'download' | 'delete' | 'backup' | 'restore';
  status: 'success' | 'error' | 'cancel'; endpoint: PrinterEndpoint; name?: string; detail?: string;
};
export type PrinterActivityEntry = PrinterActivity & { id: string; at: number };
const PROFILE_KEY = 'glyphXml.printerProfiles.v1', ACTIVITY_KEY = 'glyphXml.printerActivity.v1';
const CATALOG_KEY = 'glyphXml.printerCatalogs.v1';
const actions = new Set(['read', 'apply', 'list', 'upload', 'download', 'delete', 'backup', 'restore']);
const rust = () => (globalThis as typeof globalThis & { glyphRust?: { call(method: string, args: unknown): unknown } }).glyphRust;
function read(key: string): unknown { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } }
function write(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } }
export function validPrinterEndpoint(value: unknown): value is PrinterEndpoint {
  if (rust()) return rust()!.call('preferences.validEndpoint', { value }) as boolean;
  if (!value || typeof value !== 'object') return false;
  const endpoint = value as PrinterEndpoint;
  if (typeof endpoint.host !== 'string' || endpoint.host.length > 64 || !Number.isInteger(endpoint.port) || endpoint.port < 1 || endpoint.port > 65535) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(endpoint.host)) return endpoint.host.split('.').every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255);
  if (!endpoint.host.includes(':')) return false;
  try { return new URL(`http://[${endpoint.host}]/`).hostname.startsWith('['); } catch { return false; }
}
export function printerEndpointKey(endpoint: PrinterEndpoint) { return rust() ? rust()!.call('preferences.endpointKey', { endpoint }) as string : JSON.stringify([endpoint.host.trim(), endpoint.port]); }
export function printerWebUrl(host: string) { return rust() ? rust()!.call('preferences.webUrl', { host }) as string : `http://${host.includes(':') ? '[' + host + ']' : host}/`; }
export function listPrinterProfiles(): PrinterProfile[] {
  const stored = read(PROFILE_KEY);
  if (rust()) return rust()!.call('preferences.listProfiles', { stored }) as PrinterProfile[];
  if (!Array.isArray(stored)) return [];
  const seen = new Set<string>();
  return stored.slice(0, 40).filter((entry): entry is PrinterProfile => {
    if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string' || entry.id.length > 80 || !entry.id || seen.has(entry.id) || typeof entry.name !== 'string' || !entry.name.trim() || entry.name.length > 80 || !validPrinterEndpoint(entry)) return false;
    seen.add((entry as PrinterProfile).id); return true;
  }).map(entry => ({ ...entry, webUrl: printerWebUrl(entry.host) }));
}
export function savePrinterProfiles(profiles: PrinterProfile[]) { return write(PROFILE_KEY, rust() ? rust()!.call('preferences.saveProfiles', { profiles }) : profiles.slice(0, 40)); }
export function listPrinterOperations(): PrinterActivityEntry[] {
  const stored = read(ACTIVITY_KEY);
  if (rust()) return rust()!.call('preferences.listOperations', { stored }) as PrinterActivityEntry[];
  if (!Array.isArray(stored)) return [];
  return stored.filter((entry): entry is PrinterActivityEntry => Boolean(entry && actions.has(entry.action) && ['success', 'error', 'cancel'].includes(entry.status)
    && validPrinterEndpoint(entry.endpoint) && typeof entry.id === 'string' && Number.isFinite(entry.at)
    && (entry.name === undefined || typeof entry.name === 'string') && (entry.detail === undefined || typeof entry.detail === 'string'))).slice(-150);
}
export function acceptPrinterOperation(activity: PrinterActivity) {
  if (rust()) {
    if (!rust()!.call('preferences.validActivity', { activity })) return;
    const entries = rust()!.call('preferences.appendOperation', { stored: read(ACTIVITY_KEY), activity, at: Date.now(), id: crypto.randomUUID() });
    write(ACTIVITY_KEY, entries);
    window.dispatchEvent(new Event('glyph:printer-activity-changed'));
    return;
  }
  if (!activity || !actions.has(activity.action) || !['success', 'error', 'cancel'].includes(activity.status) || !validPrinterEndpoint(activity.endpoint)
    || (activity.name !== undefined && typeof activity.name !== 'string') || (activity.detail !== undefined && typeof activity.detail !== 'string')) return;
  const entries = listPrinterOperations();
  const entry = { ...activity, name: activity.name?.slice(0, 240), detail: activity.detail?.slice(0, 4000), at: Date.now(), id: crypto.randomUUID() };
  write(ACTIVITY_KEY, [...entries, entry].slice(-150));
  window.dispatchEvent(new Event('glyph:printer-activity-changed'));
}
export function recordPrinterOperation(activity: PrinterActivity) { window.dispatchEvent(new CustomEvent('glyph:printer-operation', { detail: activity })); }
export function clearPrinterOperations() { write(ACTIVITY_KEY, []); window.dispatchEvent(new Event('glyph:printer-activity-changed')); }
type Job = { name: string; size: number | null };
export function loadPrinterCatalog(endpoint: PrinterEndpoint): Job[] | undefined {
  const stored = read(CATALOG_KEY) as Record<string, unknown> | null;
  if (rust()) return rust()!.call('preferences.loadCatalog', { stored, endpoint }) as Job[] | null ?? undefined;
  if (!stored || Array.isArray(stored) || typeof stored !== 'object') return;
  const jobs = stored[printerEndpointKey(endpoint)];
  if (!Array.isArray(jobs) || jobs.length > 5000 || jobs.some(job => !job || typeof job.name !== 'string' || !/^[^\\/\u0000-\u001f]{1,240}\.ciff$/i.test(job.name) || (job.size !== null && (!Number.isFinite(job.size) || job.size < 0)))) return;
  return jobs;
}
export function savePrinterCatalog(endpoint: PrinterEndpoint, jobs: Job[]) {
  const stored = read(CATALOG_KEY);
  if (rust()) return write(CATALOG_KEY, rust()!.call('preferences.saveCatalog', { stored, endpoint, jobs }));
  const catalogs = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as Record<string, Job[]> : {};
  const key = printerEndpointKey(endpoint);
  delete catalogs[key];
  const recent = Object.entries(catalogs).slice(-19);
  return write(CATALOG_KEY, Object.fromEntries([...recent, [key, jobs.slice(0, 5000)]]));
}
export function formatPrinterError(detail: string, russian: boolean) {
  if (rust()) return rust()!.call('preferences.printerError', { detail, russian }) as string;
  if (/timed?\s*out|timeout|ETIMEDOUT/i.test(detail)) return russian ? 'Принтер не ответил. Проверьте адрес и подключение.' : 'The printer did not respond. Check the address and connection.';
  if (/ECONNREFUSED|ECONNRESET|unreachable|ENET|EHOST/i.test(detail)) return russian ? 'Нет подключения к принтеру.' : 'Cannot connect to the printer.';
  if (/readback differs|content.*differ|несовпад/i.test(detail)) return russian ? 'Проверка файла не пройдена. Обновите список шаблонов.' : 'File verification failed. Refresh the template list.';
  if (/denied|read.only|permission|отказ/i.test(detail)) return russian ? 'Принтер отклонил операцию.' : 'The printer rejected the operation.';
  if (/^Error invoking remote method/i.test(detail)) return russian ? 'Не удалось выполнить операцию.' : 'The operation failed.';
  return detail.replace(/^Error:\s*/i, '').slice(0, 400);
}
