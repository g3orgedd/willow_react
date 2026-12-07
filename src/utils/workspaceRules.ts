import { validatePrinterValue, type PrinterConfiguration, type PrinterLanguage, type PrinterParam, type PrinterValidationError } from './printerConfig';

type WorkspaceEngine = { call(method: string, args: unknown): unknown; callUtf16?(method: string, args: unknown): unknown };
const rust = () => {
  const core = (globalThis as typeof globalThis & { glyphRust?: WorkspaceEngine }).glyphRust;
  return core && { call: (method: string, args: unknown) => (core.callUtf16 ?? core.call).call(core, method, args) };
};
const normalize = (value: string) => value.trim().toLocaleLowerCase();
type Named = { name: string };
type LibraryFile = Named & { model: string; width: number | null; height: number | null; unreadable?: boolean };
type ModelOption = { value: string; label: string };
export type WorkspaceChange = { param: PrinterParam; value: string; error: PrinterValidationError | null };

export function libraryModelOptions(files: LibraryFile[]): ModelOption[] {
  const engine = rust();
  if (engine) return engine.call('workspaceRules.libraryModels', { models: files.map(file => ({ label: file.model, folded: file.model.toLocaleLowerCase() })) }) as ModelOption[];
  const models = new Map<string, string>();
  for (const item of files) { const label = item.model.trim(); if (label) models.set(normalize(label), label); }
  return Array.from(models, ([value, label]) => ({ value, label }));
}

export function libraryView<T extends LibraryFile>(files: T[], query: string, model: string, size: string, checked: string[]) {
  const engine = rust();
  if (engine) {
    const result = engine.call('workspaceRules.libraryView', { files: files.map(file => ({ name: file.name,
      foldedName: file.name.toLocaleLowerCase(), foldedModel: file.model.toLocaleLowerCase(), unreadable: Boolean(file.unreadable),
      dimension: file.width === null || file.height === null ? '' : `${file.width} × ${file.height}` })),
      query: query.toLocaleLowerCase(), model, size: size.toLocaleLowerCase(), checked,
    }) as { visible: number[]; selectable: number[]; selectedVisible: number; all: boolean };
    return { ...result, visible: result.visible.map(index => files[index]), selectable: result.selectable.map(index => files[index]) };
  }
  const dimension = (entry: LibraryFile) => entry.width === null || entry.height === null ? '' : `${entry.width} × ${entry.height}`;
  const sizeKey = (value: string) => normalize(value).replace(/[xх]/g, '×').replace(/,/g, '.').replace(/\s/g, '');
  const visible = files.filter(item => normalize(item.name).includes(normalize(query)) && (!model || normalize(item.model) === model) && sizeKey(dimension(item)).includes(sizeKey(size)));
  const selectable = visible.filter(item => !item.unreadable), marked = new Set(checked);
  const selectedVisible = selectable.filter(item => marked.has(item.name)).length;
  return { visible, selectable, selectedVisible, all: selectable.length > 0 && selectedVisible === selectable.length };
}

export function jobsView<T extends Named>(jobs: T[], query: string, selected: string[]) {
  const engine = rust();
  if (engine) {
    const result = engine.call('workspaceRules.jobsView', { jobs: jobs.map(job => ({ name: job.name, folded: job.name.toLocaleLowerCase() })), query: query.toLocaleLowerCase(), selected }) as { visible: number[]; selectedVisible: number; all: boolean };
    return { ...result, visible: result.visible.map(index => jobs[index]) };
  }
  const visible = jobs.filter(job => job.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()));
  const selectedVisible = visible.filter(job => selected.includes(job.name)).length;
  return { visible, selectedVisible, all: visible.length > 0 && selectedVisible === visible.length };
}

export type SelectionPlan = { anchor: string; mode: 'range' | 'append' | 'ensure' | 'toggle' | 'single' | 'keep'; names: string[]; visible?: string[] };
export function selectionPlan(mode: 'library' | 'jobs', visible: string[], anchor: string | null, name: string, shift: boolean, toggle = false): SelectionPlan {
  const engine = rust();
  if (engine) return engine.call('workspaceRules.selectionPlan', { mode, visible, anchor, name, shift, toggle }) as SelectionPlan;
  const start = anchor === null ? -1 : visible.indexOf(anchor), end = visible.indexOf(name);
  if (shift && start >= 0 && end >= 0) return { anchor: anchor!, mode: mode === 'library' ? 'append' : 'range', names: visible.slice(Math.min(start, end), Math.max(start, end) + 1), ...(mode === 'jobs' ? { visible } : {}) };
  return { anchor: name, mode: shift ? mode === 'library' ? 'ensure' : 'append' : mode === 'library' || toggle ? 'toggle' : 'single', names: [name] };
}
export function applySelection(previous: string[], plan: SelectionPlan): string[] {
  const engine = rust();
  if (engine) {
    const result = engine.call('workspaceRules.selectionApply', { previous, plan }) as { selected: string[]; unchanged: boolean };
    return result.unchanged ? previous : result.selected;
  }
  if (plan.mode === 'range') return [...previous.filter(item => !plan.visible!.includes(item)), ...plan.names];
  if (plan.mode === 'append') return [...new Set([...previous, ...plan.names])];
  if (plan.mode === 'ensure') return previous.includes(plan.names[0]) ? previous : [...previous, plan.names[0]];
  if (plan.mode === 'toggle') return previous.includes(plan.names[0]) ? previous.filter(item => item !== plan.names[0]) : [...previous, plan.names[0]];
  if (plan.mode === 'keep') return previous;
  return plan.names;
}
export function toggleAllSelection(previous: string[], visible: string[], all: boolean): string[] {
  const engine = rust();
  if (engine) return engine.call('workspaceRules.selectionAll', { previous, visible, all }) as string[];
  const names = new Set(visible);
  return all ? previous.filter(name => !names.has(name)) : [...new Set([...previous, ...names])];
}
export function retainSelection(previous: string[], available: Named[]): string[] {
  const engine = rust();
  if (engine) return engine.call('workspaceRules.selectionRetain', { previous, names: available.map(item => item.name) }) as string[];
  return previous.filter(name => available.some(item => item.name === name));
}
export function selectedItems<T extends Named>(items: T[], selected: Iterable<string>): T[] {
  const names = Array.from(selected), engine = rust();
  if (engine) return (engine.call('workspaceRules.selectedIndices', { names: items.map(item => item.name), selected: names }) as number[]).map(index => items[index]);
  return items.filter(item => names.includes(item.name));
}

type Skipped = { name: string; reason: 'length' | 'geometry' | 'invalid' };
export function finalizedLibraryPlan<T extends Named>(changes: T[], skipped: Skipped[], rejected: string[], active: string) {
  const engine = rust();
  if (engine) {
    const result = engine.call('workspaceRules.libraryFinalize', { names: changes.map(item => item.name), skipped, rejected, active }) as { indices: number[]; skipped: Skipped[]; active: string };
    return { changes: result.indices.map(index => changes[index]), skipped: result.skipped, active: result.active };
  }
  const allSkipped = [...skipped, ...rejected.map(name => ({ name, reason: 'invalid' as const }))];
  const excluded = new Set(allSkipped.map(item => item.name)), retained = changes.filter(item => !excluded.has(item.name));
  return { changes: retained, skipped: allSkipped, active: retained.length && !retained.some(item => item.name === active) ? retained[0].name : active };
}

export function configurationChanges(configuration: PrinterConfiguration | undefined, drafts: Record<string, string>, language?: PrinterLanguage): WorkspaceChange[] {
  const params = configuration?.params ?? [], engine = rust();
  if (engine) {
    const result = engine.call('workspaceRules.configurationChanges', { params, drafts, language,
      draftLengths: Object.fromEntries(Object.entries(drafts).map(([key, value]) => [key, value.length])),
    }) as { index: number; value: string; error: PrinterValidationError | null }[];
    return result.map(change => ({ param: params[change.index], value: change.value, error: change.error }));
  }
  return params.filter(param => Object.hasOwn(drafts, param.key) && drafts[param.key] !== param.value)
    .map(param => ({ param, value: drafts[param.key], error: validatePrinterValue(param, drafts[param.key], language) }));
}
type ApplyState = { bridge: boolean; sourceKind: string; hasLive: boolean; liveTarget?: string; target: string; liveTrusted: boolean; busy: boolean; replacing: boolean };
export function configurationApplyPlan(changes: WorkspaceChange[], state: ApplyState) {
  const engine = rust();
  if (engine) return engine.call('workspaceRules.configurationApply', { changes, ...state }) as { invalid: boolean; liveCurrent: boolean; canApply: boolean; changes: { path: string[]; type: string; value: string; previousValue: string }[] };
  const invalid = changes.some(change => change.error), liveCurrent = Boolean(state.hasLive && state.liveTarget === state.target && state.liveTrusted);
  return { invalid, liveCurrent, canApply: Boolean(state.bridge && state.sourceKind === 'printer' && liveCurrent && changes.length && !invalid && !state.busy && !state.replacing),
    changes: changes.map(({ param, value }) => ({ path: param.path, type: param.type, value, previousValue: param.value })) };
}
export function updateConfigurationDraft(previous: Record<string, string>, param: Pick<PrinterParam, 'key' | 'value'>, value: string) {
  const engine = rust();
  if (engine) return engine.call('workspaceRules.configurationDraft', { previous, key: param.key, baseline: param.value, value }) as Record<string, string>;
  const next = { ...previous }; if (value === param.value) delete next[param.key]; else next[param.key] = value; return next;
}
export function mergeConfigurationDrafts(previous: Record<string, string>, staged: Record<string, string>, removeKey?: string) {
  const engine = rust();
  if (engine) return engine.call('workspaceRules.configurationMerge', { previous, staged, removeKey }) as Record<string, string>;
  const next = { ...previous }; if (removeKey !== undefined) delete next[removeKey]; return { ...next, ...staged };
}

type Version = { id: string; name: string; label?: string; endpoint?: { host: string } };
export function versionsView<T extends Version>(records: T[], query: string, selected: string, draft?: { id: string; label: string }) {
  const engine = rust();
  if (engine) {
    const result = engine.call('workspaceRules.versionsView', { records: records.map(record => ({ id: record.id, label: record.label, folded: `${record.name} ${record.label ?? ''} ${record.endpoint?.host ?? ''}`.toLocaleLowerCase() })), query: query.toLocaleLowerCase(), selected, draft }) as { visible: number[]; selected: number | null; canRename: boolean };
    return { visible: result.visible.map(index => records[index]), record: result.selected === null ? undefined : records[result.selected], canRename: result.canRename };
  }
  const record = records.find(item => item.id === selected);
  return { visible: records.filter(item => `${item.name} ${item.label ?? ''} ${item.endpoint?.host ?? ''}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())), record,
    canRename: Boolean(record && draft && draft.id === record.id && draft.label !== (record.label ?? '')) };
}
