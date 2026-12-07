import { fieldBounds, type InspectionField } from './templateInspection';
import { printerWebUrl, validPrinterEndpoint, type PrinterProfile } from './printerWorkspace';

type Engine = { call(method: string, args: unknown): unknown; callUtf16?(method: string, args: unknown): unknown };
function transport(value: unknown, decode = false): unknown {
  if (!decode && typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))) return { __glyphPresentationNumber: Object.is(value, -0) ? '-0' : String(value) };
  if (decode && value && typeof value === 'object' && '__glyphPresentationNumber' in value) return Number((value as { __glyphPresentationNumber: string }).__glyphPresentationNumber);
  if (Array.isArray(value)) return value.map(item => transport(item, decode));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, transport(item, decode)]));
  return value;
}
const rust = () => {
  const core = (globalThis as typeof globalThis & { glyphRust?: Engine }).glyphRust;
  return core && { call: (method: string, args: unknown) => transport((core.callUtf16 ?? core.call).call(core, method, transport(args)), true) };
};
// Keep opaque XML nodes, font images and component references in the host.
const geometry = (field: InspectionField) => ({ x: field.x, y: field.y, width: field.width, height: field.height, orientation: field.orientation });
export function previewTransform(field: InspectionField): string {
  const core = rust();
  if (core) {
    const position = core.call('workspacePresentation.transform', { field: geometry(field) }) as { x: number; y: number };
    return `translate(${position.x} ${position.y}) rotate(${field.orientation})`;
  }
  const bounds = fieldBounds(field);
  const x = field.orientation === 90 || field.orientation === 180 ? bounds.width : 0;
  const y = field.orientation === 180 || field.orientation === 270 ? bounds.height : 0;
  return `translate(${field.x + x} ${field.y + y}) rotate(${field.orientation})`;
}
export function previewMatrix(field: InspectionField, result: (number | boolean)[][]) {
  const core = rust();
  if (core) {
    // Rust selects occupied modules; JS number formatting keeps SVG text identical.
    const plan = core.call('workspacePresentation.matrix', { field: { width: field.width, height: field.height, quiet: field.quiet }, matrix: result }) as { unit: number; cells: [number, number][] };
    return { unit: plan.unit, path: plan.cells.map(([x, y]) => `M${x},${y}h1v1h-1z`).join('') };
  }
  const quiet = Math.max(0, field.quiet), rows = result.length, cols = result[0]?.length ?? rows;
  const unit = Math.min(field.width / (cols + quiet * 2), field.height / (rows + quiet * 2));
  const path = result.flatMap((row, y) => row.flatMap((black, x) => black ? [`M${x + quiet},${y + quiet}h1v1h-1z`] : [])).join('');
  return { unit, path };
}
export function previewFields<T extends InspectionField>(fields: T[], mode: 'fonts' | 'printed'): T[] {
  const core = rust();
  if (core) return (core.call('workspacePresentation.fields', { fields: fields.map(field => ({ printed: field.printed, symbol: field.symbol, type: field.type, value: Boolean(field.value), subImage: field.subImage })), mode }) as number[]).map(index => fields[index]);
  return mode === 'fonts' ? fields.filter(field => field.printed && !field.symbol && field.type !== 'Barcode' && field.value).slice(0, 150) : fields.filter(field => field.printed && field.subImage === 0);
}
type FontSize = { width: number; height: number };
type Resolution = { xRes: number; yRes: number };
export function previewFontGeometry(field: InspectionField, font: FontSize, request: Resolution) {
  const core = rust();
  if (core) return core.call('workspacePresentation.fontGeometry', { field: geometry(field), font: { width: font.width, height: font.height }, request: { xRes: request.xRes, yRes: request.yRes } }) as { width: number; height: number; x: number; y: number; scaleX: number; scaleY: number };
  const quarter = field.orientation === 90 || field.orientation === 270;
  const width = font.width * 100 / (quarter ? request.yRes : request.xRes), height = font.height * 100 / (quarter ? request.xRes : request.yRes);
  const dot = (coordinate: number, resolution: number) => { const scaled = Math.fround(Math.fround(coordinate * 100) * Math.fround(resolution / 10000)); return Math.trunc(Math.fround(scaled + (scaled < 0 ? -.5 : .5))); };
  const dx = dot(field.x, request.xRes) * 100 / request.xRes - field.x, dy = dot(field.y, request.yRes) * 100 / request.yRes - field.y;
  const offset = field.orientation === 90 ? { x: dy, y: field.height - height - dx } : field.orientation === 180 ? { x: field.width - width - dx, y: field.height - height - dy } : field.orientation === 270 ? { x: field.width - width - dy, y: dx } : { x: dx, y: dy };
  return { width, height, scaleX: width / font.width, scaleY: height / font.height, ...offset };
}
export function previewPrintedViewBox(fields: InspectionField[], width: number, height: number) {
  const core = rust();
  if (core) return core.call('workspacePresentation.printedViewBox', { fields: fields.map(geometry), width, height }) as { x: number; y: number; width: number; height: number } | null;
  let left = width, top = height, right = 0, bottom = 0;
  for (const field of fields) {
    const bounds = fieldBounds(field);
    const x1 = Math.max(0, bounds.x), x2 = Math.min(width, bounds.x + bounds.width);
    const y1 = Math.max(0, bounds.y), y2 = Math.min(height, bounds.y + bounds.height);
    if (x1 >= x2 || y1 >= y2) continue;
    left = Math.min(left, x1); top = Math.min(top, y1);
    right = Math.max(right, x2); bottom = Math.max(bottom, y2);
  }
  if (left >= right || top >= bottom) return null;
  const padding = Math.max(1, Math.max(right - left, bottom - top) * .08);
  const x = Math.max(0, left - padding), y = Math.max(0, top - padding);
  return { x, y, width: Math.min(width, right + padding) - x, height: Math.min(height, bottom + padding) - y };
}
export type ConfigOperation = { bridge?: boolean; running: boolean; valid?: boolean; changes?: number; confirmed?: boolean; descriptions?: boolean; hasFile?: boolean; backup?: boolean; savedParam?: boolean; selectedParam?: boolean; liveCurrent?: boolean; current?: boolean };
export function configurationOperation(kind: 'read' | 'import' | 'restore' | 'restoreMany', state: ConfigOperation) {
  const core = rust();
  if (core) return core.call('workspacePresentation.configurationOperation', { kind, ...state }) as { allowed: boolean; replace: boolean; stale: boolean; read: boolean };
  const allowed = !state.running && (kind === 'import' ? Boolean(state.hasFile) : Boolean(state.bridge && state.valid && (kind === 'read' || state.backup && (kind === 'restoreMany' || state.savedParam && state.selectedParam))));
  return { allowed, replace: Boolean((kind === 'read' || kind === 'import' && !state.descriptions) && state.changes && !state.confirmed),
    stale: Boolean((kind === 'restore' || kind === 'restoreMany') && state.changes && !state.liveCurrent), read: !state.changes || !state.current };
}
export type ConfigStatus = { errorScope?: string; busy: string | null; error: boolean; notice: string; invalid: boolean; xmlPrimary: boolean; bridge: boolean; liveCurrent: boolean; live: boolean; changes: number };
export function configurationStatus(state: ConfigStatus) {
  const core = rust();
  if (core) return core.call('workspacePresentation.configurationStatus', state) as { errorLabel: string; busyStatus: string; noticeStatus: string; disabledReason: string };
  const errorLabel = state.errorScope === 'jobs' ? 'jobsReadError' : state.errorScope === 'apply' ? 'applyError' : state.errorScope === 'read' ? 'readError' : state.errorScope === 'restore' ? 'restoreError' : 'xmlError';
  const busyStatus = state.busy === 'apply' ? 'applying' : state.busy === 'restore' ? 'restoring' : state.busy === 'import' ? 'importing' : state.busy === 'read' ? 'reading' : '';
  const noticeStatus = !state.busy && !state.error && state.notice && !['loaded', 'xmlLoaded'].includes(state.notice) ? state.notice : '';
  const disabledReason = state.busy ? busyStatus : state.invalid ? 'fixErrors' : state.xmlPrimary ? '' : !state.bridge ? 'desktop' : !state.liveCurrent ? (state.live ? 'stale' : 'readFirst') : !state.changes ? 'noChanges' : 'notSent';
  return { errorLabel, busyStatus, noticeStatus, disabledReason };
}
export function jobsPresentation(state: { busy: boolean; valid: boolean; conflict: boolean; deleteCount: number; archive: boolean; previewKey: string; currentKey?: string; xml: boolean; previewError: string; error: string; refreshFailed: boolean; batch?: { stopped: boolean; completed: number; total: number } }) {
  const core = rust();
  if (core) return core.call('workspacePresentation.jobs', state) as { disabled: boolean; previewReady: boolean; batchPending: boolean; visiblePreviewError: string; showPreviewNotice: boolean; centerPreviewNotice: boolean };
  const disabled = state.busy || !state.valid || state.conflict || state.deleteCount > 0 || state.archive;
  const previewReady = state.currentKey === state.previewKey && state.xml;
  const batchPending = Boolean(state.batch && !state.batch.stopped && state.batch.completed < state.batch.total);
  const visiblePreviewError = state.currentKey === state.previewKey ? state.previewError : '';
  const showPreviewNotice = Boolean(state.error || state.refreshFailed);
  const centerPreviewNotice = showPreviewNotice && !previewReady && !visiblePreviewError;
  return { disabled, previewReady, batchPending, visiblePreviewError, showPreviewNotice, centerPreviewNotice };
}
export function profileDraftPlan(draft: { name: string; host: string; port: string }, editing: string, count: number): Omit<PrinterProfile, 'id'> | null {
  const core = rust();
  if (core) return core.call('workspacePresentation.profileDraft', { draft, editing, count, nameLength: draft.name.trim().length }) as Omit<PrinterProfile, 'id'> | null;
  const next = { host: draft.host.trim(), port: Number(draft.port) };
  if (!draft.name.trim() || draft.name.trim().length > 80 || !/^\d+$/.test(draft.port) || !validPrinterEndpoint(next) || (!editing && count >= 40)) return null;
  return { ...next, name: draft.name.trim(), webUrl: printerWebUrl(next.host) };
}
export function profileRecords(profiles: PrinterProfile[], id: string, profile?: PrinterProfile): PrinterProfile[] {
  const core = rust();
  if (core) return (core.call('workspacePresentation.profileRecords', { ids: profiles.map(item => item.id), id, replace: Boolean(profile) }) as number[]).map(index => index < 0 ? profile! : profiles[index]);
  return profile ? id ? profiles.map(item => item.id === id ? profile : item) : [...profiles, profile] : profiles.filter(item => item.id !== id);
}
type TestField = { name: string; kind: 'text' | 'counter'; value: string };
export function testDataInitial(source: { dateTime: boolean; fields: TestField[]; draft: { date: string; values: [string, string][] } | null }) {
  const core = rust();
  if (core) return core.call('workspacePresentation.testDataInitial', { dateTime: source.dateTime, names: source.fields.map(field => field.name), draft: source.draft }) as { date: string; values: [string, string][] };
  return { date: source.dateTime ? source.draft?.date ?? '' : '', values: source.draft?.values.filter(([name]) => source.fields.some(field => field.name === name)) ?? [] };
}
export function testDataValueAllowed(kind: TestField['kind'], value: string): boolean {
  const core = rust();
  if (core) return core.call('workspacePresentation.testDataAllowed', { kind, value }) as boolean;
  return !(kind === 'counter' && !/^\d*$/.test(value));
}
export function testDataDraft(previous: Map<string, string>, field: TestField, value: string): Map<string, string> {
  const core = rust();
  if (core) return new Map(core.call('workspacePresentation.testDataDraft', { previous: [...previous], field, value }) as [string, string][]);
  const next = new Map(previous);
  if (value === field.value) next.delete(field.name); else next.set(field.name, value);
  return next;
}
export function initialPrinterEndpoint(saved: unknown): { host: string; port: string } {
  const value = saved as { host?: unknown; port?: unknown } | null;
  const core = rust();
  if (core) return core.call('workspacePresentation.initialEndpoint', { host: value?.host, port: value?.port, portIsNumber: typeof value?.port === 'number' }) as { host: string; port: string };
  return value && typeof value.host === 'string' && Number.isInteger(value.port) ? { host: value.host, port: String(value.port) } : { host: '192.168.1.31', port: '3001' };
}
export function printerIpPlan(host: string): 'valid' | 'invalid' | 'browser' {
  const core = rust();
  if (core) return core.call('workspacePresentation.ipPlan', { host }) as 'valid' | 'invalid' | 'browser';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return host.split('.').every(part => /^(0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255) ? 'valid' : 'invalid';
  return host.includes(':') ? 'browser' : 'invalid';
}
export function validPrinterPort(value: string): boolean {
  const core = rust();
  if (core) return core.call('workspacePresentation.validPort', { value }) as boolean;
  return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65535;
}
