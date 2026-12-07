export type VersionRequest = { name: string; xml: string; label?: string; reason: 'manual' | 'send' | 'replace'; endpoint?: { host: string; port: number } };
export type TemplateVersion = Omit<VersionRequest, 'xml'> & { id: string; createdAt: string; bytes: number; sha256?: string };
const KEY = 'glyphXml.templateVersions.v1';
const changed = () => window.dispatchEvent(new Event('glyph:template-versions-changed'));
const rust = () => (globalThis as typeof globalThis & { glyphRust?: { call(method: string, args: unknown): unknown } }).glyphRust;
type Stored = TemplateVersion & { xml: string };
function localVersions(): Stored[] {
  const raw = localStorage.getItem(KEY);
  if (!raw) return [];
  const data: unknown = JSON.parse(raw);
  if (!Array.isArray(data) || data.some(r => !r || typeof r.id !== 'string' || typeof r.xml !== 'string' || typeof r.name !== 'string')) throw new Error('Invalid version storage.');
  return data;
}
export async function listTemplateVersions(): Promise<TemplateVersion[]> { return window.glyphVersions ? window.glyphVersions.list() : rust() ? rust()!.call('preferences.versionsList', { raw: localStorage.getItem(KEY) }) as TemplateVersion[] : localVersions().map(({ xml: _xml, ...meta }) => meta); }
export async function getTemplateVersion(id: string): Promise<Stored> {
  if (window.glyphVersions) return window.glyphVersions.get(id);
  if (rust()) return rust()!.call('preferences.versionsGet', { raw: localStorage.getItem(KEY), id }) as Stored;
  const result = localVersions().find(r => r.id === id);
  if (!result) throw new Error('Version not found.'); return result;
}
export async function recordTemplateVersion(request: VersionRequest): Promise<TemplateVersion> {
  let result: TemplateVersion;
  if (window.glyphVersions) result = await window.glyphVersions.save(request);
  else if (rust()) {
    const plan = rust()!.call('preferences.versionsSave', { raw: localStorage.getItem(KEY), request, id: crypto.randomUUID(), createdAt: new Date().toISOString() }) as { changed: boolean; result: TemplateVersion; records?: Stored[] };
    if (!plan.changed) return plan.result;
    localStorage.setItem(KEY, JSON.stringify(plan.records)); result = plan.result;
  }
  else {
    const records = localVersions();
    const same = records.find(r => r.xml === request.xml && r.name === request.name && r.reason === request.reason && r.label === request.label && JSON.stringify(r.endpoint) === JSON.stringify(request.endpoint));
    if (same) return same;
    if (records.length >= 100 || new Blob([request.xml]).size > 8 * 1024 * 1024) throw new Error('Version storage is full.');
    const record: Stored = { ...request, id: crypto.randomUUID(), createdAt: new Date().toISOString(), bytes: new Blob([request.xml]).size };
    localStorage.setItem(KEY, JSON.stringify([record, ...records])); result = record;
  }
  changed(); return result;
}
export async function renameTemplateVersion(id: string, label: string) {
  if (window.glyphVersions) await window.glyphVersions.rename({ id, label });
  else if (rust()) localStorage.setItem(KEY, JSON.stringify(rust()!.call('preferences.versionsRename', { raw: localStorage.getItem(KEY), id, label })));
  else localStorage.setItem(KEY, JSON.stringify(localVersions().map(r => r.id === id ? { ...r, label } : r)));
  changed();
}
export async function removeTemplateVersion(id: string) {
  if (window.glyphVersions) await window.glyphVersions.remove(id);
  else if (rust()) localStorage.setItem(KEY, JSON.stringify(rust()!.call('preferences.versionsRemove', { raw: localStorage.getItem(KEY), id })));
  else localStorage.setItem(KEY, JSON.stringify(localVersions().filter(r => r.id !== id)));
  changed();
}
export function versionError(error: unknown, ru: boolean) {
  const message = error instanceof Error ? error.message : String(error);
  if (rust()) return rust()!.call('preferences.versionError', { message, russian: ru }) as string;
  if (/full|quota/i.test(message)) return ru ? 'Хранилище версий заполнено.' : 'Version storage is full.';
  if (/integrity|invalid version index|Invalid version storage/i.test(message)) return ru ? 'Не удалось прочитать сохранённую версию.' : 'Could not read the saved version.';
  return ru ? 'Не удалось сохранить или открыть версию.' : 'Could not save or open the version.';
}
