export interface PrinterParam {
  key: string;
  path: string[];
  type: string;
  value: string;
  attributes: Record<string, string>;
  hasChildren: boolean;
}

export interface PrinterConfiguration {
  xml: string;
  params: PrinterParam[];
  groups: string[][];
  tree: PrinterConfigNode[];
}

export type PrinterConfigNode =
  | { kind: 'group'; key: string; path: string[]; children: PrinterConfigNode[] }
  | { kind: 'parameter'; key: string; path: string[]; param: PrinterParam };

export interface PrinterLanguage {
  labels: Record<string, string>;
  states: Record<string, { value: string; label: string }[]>;
}

export type PrinterValidationError = 'unsupported' | 'number' | 'integer' | 'interval' | 'minimum' | 'maximum' | 'state' | 'xml';

export interface PrinterRestoreEntry {
  key: string;
  path: string[];
  value: string;
  current: PrinterParam | null;
  issue: 'missing' | 'type' | 'readonly' | 'invalid' | null;
  validationError: PrinterValidationError | null;
}

export interface PrinterRestorePreview {
  entries: PrinterRestoreEntry[];
  unchangedCount: number;
}

const MAX_XML_LENGTH = 16 * 1024 * 1024;
const rust = () => (globalThis as typeof globalThis & { glyphRust?: { call(method: string, args: unknown): unknown } }).glyphRust;

function parseXml(xml: string, expectedRoot: string): XMLDocument {
  if (!xml || xml.length > MAX_XML_LENGTH || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Invalid configuration XML.');
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.getElementsByTagName('parsererror').length || document.documentElement?.localName !== expectedRoot) {
    throw new Error(`Expected ${expectedRoot} XML.`);
  }
  return document;
}

export function printerPathKey(path: readonly string[]): string {
  return JSON.stringify(path);
}

function elementChildren(element: Element): Element[] {
  return Array.from(element.childNodes).filter((node): node is Element => node.nodeType === 1);
}

export function parsePrinterConfiguration(xml: string): PrinterConfiguration {
  const engine = rust();
  if (engine) {
    const result = engine.call('printer.config.parseConfiguration', { xml }) as PrinterConfiguration;
    // Restore shared object identity after the JSON boundary; consumers keep
    // parameter selections by reference as well as by their stable path key.
    const params = new Map(result.params.map(param => [param.key, param]));
    const bind = (nodes: PrinterConfigNode[]) => nodes.forEach(node => {
      if (node.kind === 'group') bind(node.children);
      else node.param = params.get(node.key)!;
    });
    bind(result.tree);
    return result;
  }
  const document = parseXml(xml, 'Params');
  const params: PrinterParam[] = [];
  const groups = new Map<string, string[]>();
  const tree: PrinterConfigNode[] = [];
  const branches = new Map<string, Extract<PrinterConfigNode, { kind: 'group' }>>();
  const seen = new Set<string>();
  const visit = (parent: Element, path: string[], nodes: PrinterConfigNode[]) => {
    for (const child of elementChildren(parent)) {
      const id = child.getAttribute('id');
      if (id === null) continue;
      if (child.localName === 'Col') {
        const next = id ? [...path, id] : path;
        if (!id) { visit(child, next, nodes); continue; }
        const key = printerPathKey(next);
        groups.set(key, next);
        let branch = branches.get(key);
        if (!branch) {
          branch = { kind: 'group', key, path: next, children: [] };
          branches.set(key, branch); nodes.push(branch);
        }
        visit(child, next, branch.children);
      } else {
        if (!id) continue;
        const next = [...path, id];
        const key = printerPathKey(next);
        if (seen.has(key)) throw new Error(`Duplicate configuration path: ${next.join('/')}`);
        seen.add(key);
        const text = Array.from(child.childNodes)
          .filter(node => node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE)
          .map(node => node.nodeValue ?? '').join('');
        const param: PrinterParam = {
          key, path: next, type: child.localName,
          value: child.localName === 'Str' ? text : text.trim(),
          attributes: Object.fromEntries(Array.from(child.attributes, attribute => [attribute.name, attribute.value])),
          hasChildren: elementChildren(child).length > 0,
        };
        params.push(param);
        nodes.push({ kind: 'parameter', key, path: next, param });
      }
    }
  };
  visit(document.documentElement, [], tree);
  if (!params.length) throw new Error('Configuration contains no parameters.');
  return { xml, params, groups: Array.from(groups.values()), tree };
}

export interface PrinterConfigRow {
  node: PrinterConfigNode;
  depth: number;
  parent?: string;
  expanded?: boolean;
}

export function getPrinterParamDisplayValue(param: PrinterParam, value: string, language?: PrinterLanguage): string {
  const engine = rust();
  if (engine) return engine.call('printer.config.displayValue', { param, value, language }) as string;
  const label = param.type === 'Sta' ? language?.states[param.attributes.stateType]?.find(option => option.value === value)?.label : undefined;
  return label ? value + ': ' + label : value;
}

// Filter a view of the original tree, never the configuration or its drafts.
// While filtering, ancestors open temporarily; the user's collapsed set stays intact.
export function getPrinterConfigRows(tree: PrinterConfigNode[], options: {
  query: string; onlyChanges: boolean; drafts: Record<string, string>;
  collapsed: ReadonlySet<string>; filteredCollapsed?: ReadonlySet<string>; language?: PrinterLanguage;
}): PrinterConfigRow[] {
  const engine = rust();
  if (engine) {
    const nodes: PrinterConfigNode[] = [];
    const snapshot = (children: PrinterConfigNode[]): unknown[] => children.map(node => {
      const index = nodes.push(node) - 1;
      return node.kind === 'group'
        ? { index, kind: node.kind, key: node.key, children: snapshot(node.children) }
        : { index, kind: node.kind, key: node.key, param: node.param,
          foldedPath: node.path.join('/').toLocaleLowerCase(),
          foldedValue: node.param.value.toLocaleLowerCase(), labelKey: node.path.at(-1) ?? '' };
    });
    const folded = (values: Record<string, string>) => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.toLocaleLowerCase()]));
    const rows = engine.call('printer.config.rows', {
      tree: snapshot(tree), query: options.query.toLocaleLowerCase(), onlyChanges: options.onlyChanges,
      drafts: options.drafts, foldedDrafts: folded(options.drafts),
      collapsed: Array.from(options.collapsed), filteredCollapsed: Array.from(options.filteredCollapsed ?? []),
      language: { labels: folded(options.language?.labels ?? {}),
        states: Object.fromEntries(Object.entries(options.language?.states ?? {}).map(([key, states]) => [key, states.map(state => ({ value: state.value, label: state.label.toLocaleLowerCase() }))])) },
    }) as { index: number; depth: number; parent?: string; expanded?: boolean }[];
    return rows.map(row => ({ node: nodes[row.index], depth: row.depth, parent: row.parent,
      ...('expanded' in row ? { expanded: row.expanded } : {}) }));
  }
  const query = options.query.trim().toLocaleLowerCase();
  const filtering = Boolean(query || options.onlyChanges);
  function visit(nodes: PrinterConfigNode[], depth: number, parent?: string): PrinterConfigRow[] {
    const result: PrinterConfigRow[] = [];
    for (const node of nodes) {
      if (node.kind === 'parameter') {
        const value = options.drafts[node.key] ?? node.param.value;
        if (options.onlyChanges && value === node.param.value) continue;
        if (query && ![node.path.join('/'), node.param.value, getPrinterParamDisplayValue(node.param, value, options.language), options.language?.labels[node.path.at(-1)!] ?? '']
          .join(' ').toLocaleLowerCase().includes(query)) continue;
        result.push({ node, depth, parent });
      } else {
        const children = visit(node.children, depth + 1, node.key);
        if (filtering && !children.length) continue;
        const expanded = !(filtering ? options.filteredCollapsed?.has(node.key) : options.collapsed.has(node.key));
        result.push({ node, depth, parent, expanded });
        if (expanded) result.push(...children);
      }
    }
    return result;
  }
  return visit(tree, 0);
}

// The installed CLARiTY language format defines StateType/S[id,t] and T[id,t].
// Loading an optional language file does not infer enum meanings from numeric ranges.
export function parsePrinterLanguage(xml: string): PrinterLanguage {
  const engine = rust();
  if (engine) return engine.call('printer.config.parseLanguage', { xml }) as PrinterLanguage;
  const document = parseXml(xml, 'Language');
  const labels: Record<string, string> = Object.create(null);
  const states: PrinterLanguage['states'] = Object.create(null);
  for (const element of Array.from(document.getElementsByTagNameNS('*', 'T'))) {
    const id = element.getAttribute('id');
    const label = element.getAttribute('t');
    if (id && label !== null) labels[id] = label;
  }
  for (const element of Array.from(document.getElementsByTagNameNS('*', 'StateType'))) {
    const id = element.getAttribute('id');
    if (!id) continue;
    states[id] = elementChildren(element).filter(child => child.localName === 'S' && child.hasAttribute('id'))
      .map(child => ({ value: child.getAttribute('id')!, label: child.getAttribute('t') ?? child.getAttribute('id')! }));
  }
  return { labels, states };
}

export function isPrinterParamEditable(param: PrinterParam): boolean {
  const engine = rust();
  if (engine) return engine.call('printer.config.isEditable', { param }) as boolean;
  // Native parameter QueryInterface rejects writes for read-only (0x100) or
  // deleted (0x20) nodes. Missing access metadata never grants write access.
  const flags = Number(param.attributes.flags);
  return !param.hasChildren && ['Num', 'Str', 'Sta'].includes(param.type)
    && /^\d+$/.test(param.attributes.flags ?? '') && Number.isSafeInteger(flags) && flags <= 0xffffffff
    && (flags & 0x120) === 0 && (flags & 2) !== 0;
}

export function validatePrinterValue(param: PrinterParam, value: string, language?: PrinterLanguage): PrinterValidationError | null {
  const engine = rust();
  if (engine) return engine.call('printer.config.validateValue', { param, value, language }) as PrinterValidationError | null;
  if (param.hasChildren || !['Num', 'Str', 'Sta'].includes(param.type)) return 'unsupported';
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(value) || value.length > 65536) return 'xml';
  const { min, max, stateType } = param.attributes;
  const lower = min !== undefined && min.trim() !== '' ? Number(min) : NaN;
  const upper = max !== undefined && max.trim() !== '' ? Number(max) : NaN;
  let measured: number;
  if (param.type === 'Str') measured = value.length;
  else {
    if (!value.trim() || !Number.isFinite(Number(value))) return 'number';
    if (!/^[+-]?\d+$/.test(value)) return 'integer';
    measured = Number(value);
    if (!Number.isInteger(measured)) return 'integer';
    if (measured < -2147483648) return 'minimum';
    if (measured > 2147483647) return 'maximum';
  }
  if (Number.isFinite(lower) && measured < lower) return 'minimum';
  if (Number.isFinite(upper) && measured > upper) return 'maximum';
  const interval = Number(param.attributes.interval);
  if (param.type === 'Num' && Number.isInteger(interval) && interval > 0 && (measured - (Number.isFinite(lower) ? lower : 0)) % interval !== 0) return 'interval';
  const options = language?.states[stateType];
  if (param.type === 'Sta' && options?.length && !options.some(option => option.value === value)) return 'state';
  return null;
}

// A backup contributes values only. Access, type and range checks always come
// from a fresh printer snapshot; its attributes remain the write definitions.
export function previewPrinterRestore(backup: PrinterConfiguration, current: PrinterConfiguration, language?: PrinterLanguage): PrinterRestorePreview {
  const engine = rust();
  if (engine) {
    const result = engine.call('printer.config.previewRestore', { backup: { params: backup.params }, current: { params: current.params }, language }) as PrinterRestorePreview;
    const params = new Map(current.params.map(param => [printerPathKey(param.path), param]));
    for (const entry of result.entries) if (entry.current) entry.current = params.get(entry.key)!;
    return result;
  }
  const index = (configuration: PrinterConfiguration) => {
    const params = new Map<string, PrinterParam>();
    for (const param of configuration.params) {
      const key = printerPathKey(param.path);
      if (params.has(key)) throw new Error(`Duplicate configuration path: ${param.path.join('/')}`);
      params.set(key, param);
    }
    return params;
  };
  const backupParams = index(backup);
  const currentParams = index(current);
  const entries: PrinterRestoreEntry[] = [];
  let unchangedCount = 0;
  for (const [key, saved] of backupParams) {
    const live = currentParams.get(key) ?? null;
    if (live && live.type === saved.type && live.value === saved.value) {
      unchangedCount++;
      continue;
    }
    let issue: PrinterRestoreEntry['issue'] = null;
    let validationError: PrinterValidationError | null = null;
    if (!live) issue = 'missing';
    else if (live.type !== saved.type) issue = 'type';
    else if (saved.hasChildren || !isPrinterParamEditable(live)) issue = 'readonly';
    else {
      validationError = validatePrinterValue(live, saved.value, language);
      if (validationError) issue = 'invalid';
    }
    entries.push({ key, path: [...saved.path], value: saved.value, current: live, issue, validationError });
  }
  return { entries, unchangedCount };
}

// No values are staged by default. The caller must explicitly choose every
// path, and an incompatible choice fails the whole preparation before writing.
export function stagePrinterRestore(preview: PrinterRestorePreview, selectedKeys: readonly string[]): Record<string, string> {
  const engine = rust();
  if (engine) return engine.call('printer.config.stageRestore', { preview, selectedKeys }) as Record<string, string>;
  const entries = new Map<string, PrinterRestoreEntry>();
  for (const entry of preview.entries) {
    if (entries.has(entry.key)) throw new Error('Duplicate restore preview path.');
    entries.set(entry.key, entry);
  }
  const selected = new Set<string>();
  const drafts: Record<string, string> = {};
  for (const key of selectedKeys) {
    if (selected.has(key)) throw new Error('Duplicate restore selection.');
    selected.add(key);
    const entry = entries.get(key);
    if (!entry || entry.issue || !entry.current) throw new Error('The selected backup parameter cannot be restored.');
    drafts[key] = entry.value;
  }
  return drafts;
}

export function serializePrinterBackup(configuration: PrinterConfiguration, drafts: Readonly<Record<string, string>>, language?: PrinterLanguage): string {
  const engine = rust();
  if (engine) return engine.call('printer.config.serializeBackup', { configuration: { xml: configuration.xml, params: configuration.params }, drafts, language }) as string;
  const changes = configuration.params.filter(param => Object.hasOwn(drafts, param.key) && drafts[param.key] !== param.value);
  const known = new Set(configuration.params.map(param => param.key));
  if (Object.keys(drafts).some(key => !known.has(key))) throw new Error('Unknown backup parameter.');
  let xml = configuration.xml;
  if (changes.length) {
    const document = parseXml(xml, 'Params');
    const elements = new Map<string, Element>();
    const visit = (parent: Element, path: string[]) => {
      for (const child of elementChildren(parent)) {
        const id = child.getAttribute('id');
        if (id === null) continue;
        if (child.localName === 'Col') visit(child, id ? [...path, id] : path);
        else if (id) elements.set(printerPathKey([...path, id]), child);
      }
    };
    visit(document.documentElement, []);
    for (const param of changes) {
      const value = drafts[param.key];
      if (!isPrinterParamEditable(param) || validatePrinterValue(param, value, language)) throw new Error(`Invalid backup value: ${param.path.join('/')}`);
      const element = elements.get(param.key);
      if (!element) throw new Error('Missing backup parameter.');
      element.textContent = value;
    }
    xml = new XMLSerializer().serializeToString(document);
  }
  return xml.replace(/(<\?xml[^?]*encoding\s*=\s*)["'][^"']+["']/i, '$1"UTF-8"');
}

export async function readPrinterXmlFile(file: File): Promise<string> {
  if (file.size > MAX_XML_LENGTH) throw new Error('XML file is too large (16 MiB maximum).');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}
